//! Shrinkwrap : colle les sommets retenus sur une surface cible — un autre maillage, un plan ou
//! une sphère — par le point le plus proche ou par projection le long d'une direction.

use crate::poly::geo::{self, V};
use crate::poly::{Code, Erreur, Maillage, Res};

pub enum Surface {
    Mesh(Vec<[V; 3]>),
    Plane { point: V, normal: V },
    Sphere { center: V, radius: f64 },
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Mode {
    Nearest,
    /// Le long de `direction` (défaut : la normale du sommet) ; `both` cherche aussi à rebours.
    Project {
        direction: Option<V>,
        both: bool,
    },
}

/// Les triangles d'un maillage cible (les polygones sont triangulés).
pub fn triangles_of(m: &Maillage) -> Vec<[V; 3]> {
    let mut out = Vec::with_capacity(m.triangles());
    for f in &m.faces {
        let p = m.points(f);
        out.extend(
            crate::poly::surface::triangles_de(&p)
                .into_iter()
                .map(|t| t.map(|k| p[k])),
        );
    }
    out
}

/// Le point du triangle `abc` le plus proche de `p`.
pub fn closest_on_triangle(p: V, triangle: [V; 3]) -> V {
    closest(p, triangle).0
}

/// Le point du triangle `abc` le plus proche de `p` (Ericson, Real-Time Collision Detection), et ce qu'il prend à chacun des trois
/// sommets : rien, exactement, à celui qui est en face quand il tombe sur un bord.
pub fn closest(p: V, [a, b, c]: [V; 3]) -> (V, [f64; 3]) {
    let (ab, ac, ap) = (geo::moins(b, a), geo::moins(c, a), geo::moins(p, a));
    let (d1, d2) = (geo::scalaire(ab, ap), geo::scalaire(ac, ap));
    if d1 <= 0.0 && d2 <= 0.0 {
        return (a, [1.0, 0.0, 0.0]);
    }
    let bp = geo::moins(p, b);
    let (d3, d4) = (geo::scalaire(ab, bp), geo::scalaire(ac, bp));
    if d3 >= 0.0 && d4 <= d3 {
        return (b, [0.0, 1.0, 0.0]);
    }
    let vc = d1 * d4 - d3 * d2;
    if vc <= 0.0 && d1 >= 0.0 && d3 <= 0.0 {
        let v = d1 / (d1 - d3);
        return (geo::plus(a, geo::fois(ab, v)), [1.0 - v, v, 0.0]);
    }
    let cp = geo::moins(p, c);
    let (d5, d6) = (geo::scalaire(ab, cp), geo::scalaire(ac, cp));
    if d6 >= 0.0 && d5 <= d6 {
        return (c, [0.0, 0.0, 1.0]);
    }
    let vb = d5 * d2 - d1 * d6;
    if vb <= 0.0 && d2 >= 0.0 && d6 <= 0.0 {
        let w = d2 / (d2 - d6);
        return (geo::plus(a, geo::fois(ac, w)), [1.0 - w, 0.0, w]);
    }
    let va = d3 * d6 - d5 * d4;
    if va <= 0.0 && d4 - d3 >= 0.0 && d5 - d6 >= 0.0 {
        let w = (d4 - d3) / ((d4 - d3) + (d5 - d6));
        return (
            geo::plus(b, geo::fois(geo::moins(c, b), w)),
            [0.0, 1.0 - w, w],
        );
    }
    let denom = 1.0 / (va + vb + vc);
    let (v, w) = (vb * denom, vc * denom);
    (
        geo::plus(a, geo::plus(geo::fois(ab, v), geo::fois(ac, w))),
        [1.0 - v - w, v, w],
    )
}

/// Le paramètre `t` où le rayon `o + t d` touche le triangle (Möller–Trumbore), t quelconque.
pub fn ray_triangle(o: V, d: V, [a, b, c]: [V; 3]) -> Option<f64> {
    let (e1, e2) = (geo::moins(b, a), geo::moins(c, a));
    let h = geo::vectoriel(d, e2);
    let det = geo::scalaire(e1, h);
    if det.abs() < 1e-18 {
        return None;
    }
    let s = geo::moins(o, a);
    let u = geo::scalaire(s, h) / det;
    if !(-1e-12..=1.0 + 1e-12).contains(&u) {
        return None;
    }
    let q = geo::vectoriel(s, e1);
    let v = geo::scalaire(d, q) / det;
    if v < -1e-12 || u + v > 1.0 + 1e-12 {
        return None;
    }
    Some(geo::scalaire(e2, q) / det)
}

fn tri_normal([a, b, c]: [V; 3]) -> V {
    geo::unite(geo::vectoriel(geo::moins(b, a), geo::moins(c, a)))
}

/// Colle les sommets retenus ; `offset` écarte le long de la normale de la surface (positif : au
/// dehors), `factor` (0 à 1) ne fait qu'une partie du chemin. Rend le nombre de sommets déplacés.
pub fn apply(
    m: &mut Maillage,
    sel: &[bool],
    surface: &Surface,
    mode: Mode,
    offset: f64,
    factor: f64,
) -> Res<usize> {
    if let Surface::Mesh(t) = surface {
        let cost = sel.iter().filter(|s| **s).count() as u128 * t.len() as u128;
        if t.is_empty() {
            return Err(Erreur::de(
                Code::Vide,
                "shrinkwrap : la cible n'a aucune face",
            ));
        }
        if cost > 60_000_000 {
            return Err(Erreur::de(
                Code::Plafond,
                format!(
                    "shrinkwrap : {} sommets × {} triangles de cible = {cost} tests (60 millions au plus) — décime la cible ({{op: \"decimate\"}}) ou restreins select",
                    sel.iter().filter(|s| **s).count(),
                    t.len()
                ),
            ));
        }
    }
    let normals = m.normales_des_sommets(None);
    let mut moved = 0;
    for i in (0..m.positions.len()).filter(|i| sel[*i]) {
        let p = m.positions[i];
        let hit: Option<(V, V)> = match (surface, mode) {
            (Surface::Plane { point, normal }, Mode::Nearest) => {
                let n = geo::unite(*normal);
                Some((
                    geo::moins(p, geo::fois(n, geo::scalaire(geo::moins(p, *point), n))),
                    n,
                ))
            }
            (Surface::Sphere { center, radius }, Mode::Nearest) => {
                let r = geo::unite(geo::moins(p, *center));
                let r = if r == [0.0; 3] { [0.0, 1.0, 0.0] } else { r };
                Some((geo::plus(*center, geo::fois(r, *radius)), r))
            }
            (Surface::Mesh(tris), Mode::Nearest) => tris
                .iter()
                .map(|t| {
                    let q = closest_on_triangle(p, *t);
                    (geo::distance(p, q), q, tri_normal(*t))
                })
                .min_by(|a, b| a.0.total_cmp(&b.0))
                .map(|(_, q, n)| (q, n)),
            (surface, Mode::Project { direction, both }) => {
                let dir = geo::unite(direction.unwrap_or(normals[i]));
                if dir == [0.0; 3] {
                    None
                } else {
                    let mut best: Option<(f64, V)> = None;
                    let mut consider = |t: f64, n: V| {
                        if (t >= 0.0 || both) && best.is_none_or(|b| t.abs() < b.0.abs()) {
                            best = Some((t, n));
                        }
                    };
                    match surface {
                        Surface::Mesh(tris) => tris.iter().for_each(|t| {
                            if let Some(h) = ray_triangle(p, dir, *t) {
                                consider(h, tri_normal(*t));
                            }
                        }),
                        Surface::Plane { point, normal } => {
                            let n = geo::unite(*normal);
                            let denom = geo::scalaire(dir, n);
                            if denom.abs() > 1e-12 {
                                consider(geo::scalaire(geo::moins(*point, p), n) / denom, n);
                            }
                        }
                        Surface::Sphere { center, radius } => {
                            let oc = geo::moins(p, *center);
                            let b = geo::scalaire(oc, dir);
                            let disc = b * b - (geo::scalaire(oc, oc) - radius * radius);
                            if disc >= 0.0 {
                                for t in [-b - disc.sqrt(), -b + disc.sqrt()] {
                                    consider(t, geo::unite(geo::plus(oc, geo::fois(dir, t))));
                                }
                            }
                        }
                    }
                    best.map(|(t, n)| (geo::plus(p, geo::fois(dir, t)), n))
                }
            }
        };
        if let Some((q, n)) = hit {
            let target = geo::plus(q, geo::fois(n, offset));
            let np = geo::entre(p, target, factor);
            if np != p {
                m.positions[i] = np;
                moved += 1;
            }
        }
    }
    Ok(moved)
}
