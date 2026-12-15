//! Brosses de sculpture (smooth, inflate, pinch, flatten, grab, crease, clay) à courbe
//! d'atténuation réglable et symétrie, plus la peinture de sommets qui partage les mêmes
//! courbes. Les distances sont en mètres, les « force » sans unité sont des fractions (0 à 1).
//!
//! Toutes les brosses lisent l'état de départ (positions et normales) et additionnent leurs
//! déplacements : le résultat ne dépend pas de l'ordre des sommets, et il est exactement
//! symétrique quand le maillage et le coup le sont.

use crate::poly::geo::{self, V};
use crate::poly::symmetry::Symmetry;
use crate::poly::{Code, Erreur, Maillage, Res};
use std::collections::BTreeSet;

/// La courbe d'atténuation, de 1 au centre à 0 au rayon (`t = distance / rayon`).
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Falloff {
    /// Marche de Hermite : la courbe du pinceau radial historique du moteur.
    Smooth,
    Linear,
    Sharp,
    Root,
    Sphere,
    Constant,
}

impl Falloff {
    pub fn parse(name: &str) -> Option<Self> {
        Some(match name {
            "smooth" => Self::Smooth,
            "linear" => Self::Linear,
            "sharp" => Self::Sharp,
            "root" => Self::Root,
            "sphere" => Self::Sphere,
            "constant" => Self::Constant,
            _ => return None,
        })
    }

    /// Le poids à la distance relative `t` ; `power` (> 0) durcit (> 1) ou adoucit (< 1).
    pub fn weight(self, t: f64, power: f64) -> f64 {
        if !(0.0..1.0).contains(&t) {
            return 0.0;
        }
        let s = 1.0 - t;
        let base = match self {
            Self::Smooth => s * s * (3.0 - 2.0 * s),
            Self::Linear => s,
            Self::Sharp => s * s * s,
            Self::Root => s.sqrt(),
            Self::Sphere => (1.0 - t * t).sqrt(),
            Self::Constant => 1.0,
        };
        if power == 1.0 { base } else { base.powf(power) }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Kind {
    Smooth,
    Inflate,
    Pinch,
    Flatten,
    Grab,
    Crease,
    Clay,
}

impl Kind {
    pub const NAMES: [&'static str; 7] = [
        "smooth", "inflate", "pinch", "flatten", "grab", "crease", "clay",
    ];

    pub fn parse(name: &str) -> Option<Self> {
        Some(match name {
            "smooth" => Self::Smooth,
            "inflate" => Self::Inflate,
            "pinch" => Self::Pinch,
            "flatten" => Self::Flatten,
            "grab" => Self::Grab,
            "crease" => Self::Crease,
            "clay" => Self::Clay,
            _ => return None,
        })
    }
}

#[derive(Clone, Debug, PartialEq)]
pub struct Brush {
    pub kind: Kind,
    pub center: V,
    pub radius: f64,
    /// smooth, pinch, flatten : fraction (négatif : accentue pour smooth, écarte pour pinch).
    /// inflate, crease, clay : mètres le long de la normale (négatif : creuse).
    /// grab : facteur appliqué à `direction` (défaut 1).
    pub strength: f64,
    pub falloff: Falloff,
    pub power: f64,
    /// Le déplacement de `grab`, en mètres.
    pub direction: Option<V>,
    /// La normale du coup (défaut : moyenne des normales sous la brosse, pondérées).
    pub normal: Option<V>,
    pub iterations: usize,
    pub symmetry: Symmetry,
}

/// Les voisins de chaque sommet, triés, sans doublon.
pub fn neighbors(m: &Maillage) -> Vec<Vec<u32>> {
    let mut sets: Vec<BTreeSet<u32>> = vec![BTreeSet::new(); m.positions.len()];
    for f in &m.faces {
        for (a, b) in f.aretes() {
            sets[a as usize].insert(b);
            sets[b as usize].insert(a);
        }
    }
    sets.into_iter().map(|s| s.into_iter().collect()).collect()
}

/// Les arêtes qui portent une forme : les bords ouverts et les arêtes vives.
fn feature_edges(m: &Maillage) -> BTreeSet<(u32, u32)> {
    let topo = m.topo_tolerante();
    let mut set: BTreeSet<_> = m.vives.keys().copied().collect();
    for f in &m.faces {
        for (a, b) in f.aretes() {
            if topo.bord(a, b) {
                set.insert(crate::poly::arete(a, b));
            }
        }
    }
    set
}

/// La moyenne des voisins pour chaque sommet. Un sommet de bord ou d'arête vive ne se lisse que
/// le long de ces arêtes : le contour et les arêtes marquées restent en place.
pub fn smoothed(m: &Maillage) -> Vec<V> {
    let near = neighbors(m);
    let feature = feature_edges(m);
    let mut on_feature = vec![false; m.positions.len()];
    for (a, b) in &feature {
        on_feature[*a as usize] = true;
        on_feature[*b as usize] = true;
    }
    (0..m.positions.len())
        .map(|i| {
            let p = m.positions[i];
            let list: Vec<u32> = near[i]
                .iter()
                .copied()
                .filter(|j| !on_feature[i] || feature.contains(&crate::poly::arete(i as u32, *j)))
                .collect();
            if list.is_empty() {
                return p;
            }
            // Un sommet de forme ne glisse que le long d'une chaîne presque droite : les coins
            // (bord anguleux, arêtes vives qui se rejoignent) restent en place.
            if on_feature[i] {
                let straight = list.len() == 2 && {
                    let (a, b) = (
                        geo::unite(geo::moins(m.positions[list[0] as usize], p)),
                        geo::unite(geo::moins(m.positions[list[1] as usize], p)),
                    );
                    geo::scalaire(a, b) < -0.866
                };
                if !straight {
                    return p;
                }
            }
            let sum = list
                .iter()
                .fold([0.0; 3], |s, j| geo::plus(s, m.positions[*j as usize]));
            geo::fois(sum, 1.0 / list.len() as f64)
        })
        .collect()
}

fn refuse(motif: String) -> Erreur {
    Erreur::de(Code::Parametre, motif)
}

/// Applique la brosse (toutes les itérations, tous les exemplaires symétriques). `mask` limite
/// les sommets touchés. Rend le nombre de sommets sous la brosse (même si le lissage les laisse en place).
pub fn apply(m: &mut Maillage, b: &Brush, mask: Option<&[bool]>) -> Res<usize> {
    if !(b.radius.is_finite() && b.radius > 0.0)
        || !b.strength.is_finite()
        || !b.center.iter().all(|x| x.is_finite())
    {
        return Err(refuse(
            "sculpt : center, radius (> 0) et strength doivent être des nombres finis".into(),
        ));
    }
    if b.kind == Kind::Grab && b.direction.is_none() {
        return Err(refuse(
            "sculpt : grab demande « direction » [x, y, z] (le déplacement, en mètres)".into(),
        ));
    }
    let n = m.positions.len();
    let mut touched = vec![false; n];
    for _ in 0..b.iterations.max(1) {
        let p0 = m.positions.clone();
        let normals = m.normales_des_sommets(None);
        let target = (b.kind == Kind::Smooth).then(|| smoothed(m));
        let mut delta = vec![[0.0; 3]; n];
        let mut seen: Vec<(V, V)> = Vec::new();
        for bits in b.symmetry.variants() {
            let center = b.symmetry.point(b.center, bits);
            let direction = b.direction.map(|d| b.symmetry.direction(d, bits));
            let given = b.normal.map(|d| geo::unite(b.symmetry.direction(d, bits)));
            // Le coup au plan de symétrie est le même que son image : une fois.
            let key = (center, direction.unwrap_or([0.0; 3]));
            if seen
                .iter()
                .any(|k| geo::distance(k.0, key.0) < 1e-12 && geo::distance(k.1, key.1) < 1e-12)
            {
                continue;
            }
            seen.push(key);
            let weight: Vec<f64> = (0..n)
                .map(|i| {
                    if mask.is_some_and(|k| !k[i]) {
                        0.0
                    } else {
                        b.falloff
                            .weight(geo::distance(p0[i], center) / b.radius, b.power)
                    }
                })
                .collect();
            let (mut total, mut mean, mut avg_n) = (0.0, [0.0; 3], [0.0; 3]);
            for i in (0..n).filter(|i| weight[*i] > 0.0) {
                total += weight[i];
                mean = geo::plus(mean, geo::fois(p0[i], weight[i]));
                avg_n = geo::plus(avg_n, geo::fois(normals[i], weight[i]));
            }
            if total <= 0.0 {
                continue;
            }
            let plane_center = geo::fois(mean, 1.0 / total);
            let stroke_n = given.filter(|d| *d != [0.0; 3]).unwrap_or_else(|| {
                let u = geo::unite(avg_n);
                if u == [0.0; 3] { [0.0, 1.0, 0.0] } else { u }
            });
            let s = b.strength;
            for i in (0..n).filter(|i| weight[*i] > 0.0) {
                touched[i] = true;
                let w = weight[i];
                let to_center = geo::moins(center, p0[i]);
                let tangent = geo::moins(
                    to_center,
                    geo::fois(stroke_n, geo::scalaire(to_center, stroke_n)),
                );
                let d = match b.kind {
                    Kind::Smooth => geo::fois(
                        geo::moins(target.as_ref().map_or(p0[i], |t| t[i]), p0[i]),
                        (w * s).clamp(-1.0, 1.0),
                    ),
                    Kind::Inflate => geo::fois(normals[i], w * s),
                    Kind::Pinch => geo::fois(tangent, (w * s).clamp(-1.0, 1.0)),
                    Kind::Flatten => geo::fois(
                        stroke_n,
                        -geo::scalaire(geo::moins(p0[i], plane_center), stroke_n)
                            * (w * s).clamp(0.0, 1.0),
                    ),
                    Kind::Grab => geo::fois(direction.unwrap_or([0.0; 3]), w * s),
                    Kind::Crease => geo::plus(
                        geo::fois(stroke_n, -w * s),
                        geo::fois(tangent, (w * s.abs()).min(1.0) * 0.5),
                    ),
                    Kind::Clay => {
                        let height = geo::scalaire(geo::moins(p0[i], plane_center), stroke_n);
                        let gap = s - height;
                        if (s >= 0.0 && gap > 0.0) || (s < 0.0 && gap < 0.0) {
                            geo::fois(stroke_n, gap * w)
                        } else {
                            [0.0; 3]
                        }
                    }
                };
                delta[i] = geo::plus(delta[i], d);
            }
        }
        for i in 0..n {
            if delta[i] != [0.0; 3] {
                m.positions[i] = geo::plus(m.positions[i], delta[i]);
            }
        }
    }
    if m.positions.iter().any(|p| {
        p.iter()
            .any(|x| !x.is_finite() || x.abs() > crate::poly::BORNE)
    }) {
        return Err(refuse(
            "sculpt : un sommet sortirait des bornes du document — réduis strength ou radius"
                .into(),
        ));
    }
    Ok(touched.iter().filter(|t| **t).count())
}

/// Comment une peinture combine sa valeur avec l'existante.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum PaintMode {
    /// Mélange vers la valeur, au poids de la brosse.
    Blend,
    Add,
    Subtract,
    Multiply,
}

impl PaintMode {
    pub fn parse(name: &str) -> Option<Self> {
        Some(match name {
            "blend" | "set" => Self::Blend,
            "add" => Self::Add,
            "subtract" => Self::Subtract,
            "multiply" => Self::Multiply,
            _ => return None,
        })
    }

    fn mix(self, old: f64, value: f64, w: f64) -> f64 {
        let r = match self {
            Self::Blend => old + (value - old) * w,
            Self::Add => old + value * w,
            Self::Subtract => old - value * w,
            Self::Multiply => old * (1.0 + (value - 1.0) * w),
        };
        r.clamp(0.0, 1.0)
    }
}

pub const MAX_GROUPS: usize = 16;

/// Où et comment peindre : un poids par sommet (`weights`), déjà atténué et symétrisé.
pub struct Paint<'a> {
    pub weights: &'a [f64],
    pub mode: PaintMode,
    pub color: Option<[f64; 4]>,
    pub group: Option<(&'a str, f64)>,
}

/// Les poids d'une brosse de peinture : la courbe autour de chaque centre (symétrie comprise),
/// au maximum entre les exemplaires.
pub fn brush_weights(
    m: &Maillage,
    center: V,
    radius: f64,
    falloff: Falloff,
    power: f64,
    symmetry: &Symmetry,
) -> Vec<f64> {
    let mut w = vec![0.0f64; m.positions.len()];
    for bits in symmetry.variants() {
        let c = symmetry.point(center, bits);
        for (i, p) in m.positions.iter().enumerate() {
            w[i] = w[i].max(falloff.weight(geo::distance(*p, c) / radius, power));
        }
    }
    w
}

pub fn paint(m: &mut Maillage, p: &Paint) -> Res<usize> {
    let n = m.positions.len();
    if let Some(c) = p.color {
        let colors = m.attrs.colors.get_or_insert_with(|| vec![[1.0; 4]; n]);
        for i in (0..n).filter(|i| p.weights[*i] > 0.0) {
            for k in 0..4 {
                colors[i][k] = p.mode.mix(colors[i][k], c[k], p.weights[i]);
            }
        }
    }
    if let Some((name, value)) = p.group {
        if !m.attrs.groups.contains_key(name) && m.attrs.groups.len() >= MAX_GROUPS {
            return Err(refuse(format!(
                "paint : {MAX_GROUPS} groupes au plus par maillage"
            )));
        }
        let g = m
            .attrs
            .groups
            .entry(name.to_owned())
            .or_insert_with(|| vec![0.0; n]);
        for i in (0..n).filter(|i| p.weights[*i] > 0.0) {
            g[i] = p.mode.mix(g[i], value, p.weights[i]);
        }
    }
    Ok(p.weights.iter().filter(|w| **w > 0.0).count())
}
