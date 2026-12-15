//! Édition des normales de nuance : recalcul, angle de lissage, normales à plat, normales
//! personnalisées. Les normales sont par coin de face (`Attributes::normals`) : une arête vive
//! ou un angle supérieur au seuil coupe le lissage sans dédoubler un seul sommet.

use crate::poly::geo::{self, V};
use crate::poly::{Code, Erreur, Maillage, Res};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Weighting {
    /// Chaque face pèse son aire.
    Area,
    /// Chaque face pèse l'angle qu'elle ouvre au sommet.
    Angle,
    Uniform,
}

impl Weighting {
    pub fn parse(name: &str) -> Option<Self> {
        Some(match name {
            "area" => Self::Area,
            "angle" => Self::Angle,
            "uniform" => Self::Uniform,
            _ => return None,
        })
    }
}

/// Les normales de chaque coin de chaque face : la moyenne des faces du même sommet qui lui sont
/// reliées par des arêtes non vives et dont la normale s'écarte de moins de `angle` degrés.
/// À 180 degrés, c'est la normale de sommet classique (coupée aux seules arêtes vives).
pub fn shading(m: &Maillage, angle: f64, weighting: Weighting) -> Vec<Vec<V>> {
    let cos = angle.to_radians().cos() - 1e-12;
    let unit: Vec<V> = (0..m.faces.len()).map(|f| m.normale(f)).collect();
    let mut at: Vec<Vec<usize>> = vec![Vec::new(); m.positions.len()];
    for (f, face) in m.faces.iter().enumerate() {
        for s in &face.sommets {
            at[*s as usize].push(f);
        }
    }
    let weight = |f: usize, v: u32| -> f64 {
        match weighting {
            Weighting::Area => geo::norme(m.normale_aire(f)),
            Weighting::Uniform => 1.0,
            Weighting::Angle => {
                let s = &m.faces[f].sommets;
                let k = s.iter().position(|x| *x == v).unwrap_or(0);
                let (p, a, b) = (
                    m.positions[v as usize],
                    m.positions[s[(k + s.len() - 1) % s.len()] as usize],
                    m.positions[s[(k + 1) % s.len()] as usize],
                );
                geo::scalaire(geo::unite(geo::moins(a, p)), geo::unite(geo::moins(b, p)))
                    .clamp(-1.0, 1.0)
                    .acos()
            }
        }
    };
    // Les deux voisins de `v` le long de la face `f`.
    let around = |f: usize, v: u32| -> [u32; 2] {
        let s = &m.faces[f].sommets;
        let k = s.iter().position(|x| *x == v).unwrap_or(0);
        [s[(k + s.len() - 1) % s.len()], s[(k + 1) % s.len()]]
    };
    // f et g se touchent par une arête issue de v qui n'est pas vive.
    let shares_open_edge = |f: usize, g: usize, v: u32| -> bool {
        let (a, b) = (around(f, v), around(g, v));
        a.iter()
            .any(|x| b.contains(x) && !m.vives.contains_key(&crate::poly::arete(v, *x)))
    };
    m.faces
        .iter()
        .enumerate()
        .map(|(f, face)| {
            face.sommets
                .iter()
                .map(|&v| {
                    let mut reached = vec![f];
                    let mut queue = vec![f];
                    while let Some(x) = queue.pop() {
                        for &g in &at[v as usize] {
                            if !reached.contains(&g)
                                && geo::scalaire(unit[f], unit[g]) >= cos
                                && shares_open_edge(x, g, v)
                            {
                                reached.push(g);
                                queue.push(g);
                            }
                        }
                    }
                    reached.sort_unstable();
                    let sum = reached.iter().fold([0.0; 3], |s, g| {
                        geo::plus(s, geo::fois(unit[*g], weight(*g, v)))
                    });
                    let n = geo::unite(sum);
                    if n == [0.0; 3] { unit[f] } else { n }
                })
                .collect()
        })
        .collect()
}

/// Les normales à plat : chaque coin prend la normale de sa face.
pub fn flat(m: &Maillage) -> Vec<Vec<V>> {
    (0..m.faces.len())
        .map(|f| vec![m.normale(f); m.faces[f].sommets.len()])
        .collect()
}

/// Où pointer une normale personnalisée.
pub enum Target {
    /// Un vecteur fixe.
    Vector(V),
    /// Du point vers le sommet (radiale : feuillages, sphères de bruit).
    From(V),
    /// Du sommet vers le point.
    Toward(V),
}

/// Remplace la normale des coins des sommets retenus (mélange `blend`, 0 à 1). Part des normales
/// déjà figées, ou à défaut d'un lissage à 30 degrés.
pub fn set_custom(m: &mut Maillage, sel: &[bool], target: &Target, blend: f64) -> Res<usize> {
    let mut normals = match m.attrs.normals.take() {
        Some(n) if n.len() == m.faces.len() => n,
        _ => shading(m, 30.0, Weighting::Area),
    };
    let mut changed = 0;
    for (f, face) in m.faces.iter().enumerate() {
        for (k, &v) in face.sommets.iter().enumerate() {
            if !sel[v as usize] {
                continue;
            }
            let p = m.positions[v as usize];
            let wanted = geo::unite(match target {
                Target::Vector(d) => *d,
                Target::From(c) => geo::moins(p, *c),
                Target::Toward(c) => geo::moins(*c, p),
            });
            if wanted == [0.0; 3] {
                return Err(Erreur::de(
                    Code::Parametre,
                    format!(
                        "normals : la normale demandée est nulle au sommet {v} (autour de {}) — le point visé est confondu avec lui",
                        crate::poly::dit(p)
                    ),
                ));
            }
            let old = normals[f][k];
            let mixed = geo::unite(geo::entre(old, wanted, blend));
            normals[f][k] = if mixed == [0.0; 3] { wanted } else { mixed };
            changed += 1;
        }
    }
    m.attrs.normals = Some(normals);
    Ok(changed)
}
