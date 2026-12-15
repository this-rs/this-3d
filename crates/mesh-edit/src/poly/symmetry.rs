//! Symétrie globale : un ou plusieurs plans `axe = at` partagés par les brosses, la peinture et
//! `symmetrize`. Les plans se composent (x et z : quatre exemplaires du coup).

use crate::poly::geo::V;
use crate::poly::{Code, Erreur, Maillage, Res};

#[derive(Clone, Copy, Debug, PartialEq, Default)]
pub struct Symmetry {
    pub axes: [bool; 3],
    pub at: V,
}

impl Symmetry {
    pub fn active(&self) -> bool {
        self.axes.iter().any(|a| *a)
    }

    /// Les combinaisons de réflexions (bit a = réfléchi autour de l'axe a), l'identité d'abord.
    pub fn variants(&self) -> Vec<u8> {
        (0u8..8)
            .filter(|m| (0..3).all(|a| m >> a & 1 == 0 || self.axes[a]))
            .collect()
    }

    pub fn point(&self, mut p: V, mask: u8) -> V {
        for a in 0..3 {
            if mask >> a & 1 == 1 {
                p[a] = 2.0 * self.at[a] - p[a];
            }
        }
        p
    }

    pub fn direction(&self, mut d: V, mask: u8) -> V {
        for (a, x) in d.iter_mut().enumerate() {
            if mask >> a & 1 == 1 {
                *x = -*x;
            }
        }
        d
    }
}

/// Rend la paire de sommets symétriques exacte : pour chaque sommet du côté `source`
/// (positif ou négatif selon `keep_positive`) le sommet de l'autre côté le plus proche de son
/// image, à moins de `tolerance`, est placé sur cette image. Les sommets sur le plan y sont
/// ramenés. Rend le nombre de sommets déplacés. Ne change pas la topologie.
pub fn symmetrize(
    m: &mut Maillage,
    axis: usize,
    at: f64,
    keep_positive: bool,
    tolerance: f64,
) -> Res<usize> {
    let sign = if keep_positive { 1.0 } else { -1.0 };
    let sym = Symmetry {
        axes: std::array::from_fn(|a| a == axis),
        at: [at; 3],
    };
    let mut moved = 0;
    let n = m.positions.len();
    let mut paired = vec![false; n];
    let source: Vec<usize> = (0..n)
        .filter(|i| sign * (m.positions[*i][axis] - at) > tolerance)
        .collect();
    let target: Vec<usize> = (0..n)
        .filter(|i| sign * (m.positions[*i][axis] - at) < -tolerance)
        .collect();
    for p in m.positions.iter_mut() {
        if (p[axis] - at).abs() <= tolerance && p[axis] != at {
            p[axis] = at;
            moved += 1;
        }
    }
    // Une grille de cellules de la taille de la tolérance : la recherche reste locale.
    let cell =
        |p: V| -> [i64; 3] { std::array::from_fn(|a| (p[a] / tolerance.max(1e-9)).floor() as i64) };
    let mut grid: std::collections::BTreeMap<[i64; 3], Vec<usize>> = Default::default();
    for &t in &target {
        grid.entry(cell(m.positions[t])).or_default().push(t);
    }
    for &s in &source {
        let image = sym.point(m.positions[s], 1 << axis);
        let c = cell(image);
        let mut best: Option<(f64, usize)> = None;
        for dx in -1..=1 {
            for dy in -1..=1 {
                for dz in -1..=1 {
                    for &t in grid
                        .get(&[c[0] + dx, c[1] + dy, c[2] + dz])
                        .into_iter()
                        .flatten()
                        .filter(|t| !paired[**t])
                    {
                        let d = crate::poly::geo::distance(m.positions[t], image);
                        if d <= tolerance && best.is_none_or(|b| (d, t) < b) {
                            best = Some((d, t));
                        }
                    }
                }
            }
        }
        if let Some((_, t)) = best {
            paired[t] = true;
            if m.positions[t] != image {
                m.positions[t] = image;
                moved += 1;
            }
        }
    }
    if source.is_empty() {
        return Err(Erreur::de(
            Code::Selection,
            format!(
                "symmetrize : aucun sommet du côté {} du plan à {at} ({} sommets) — change keep ou at",
                if keep_positive { "positif" } else { "négatif" },
                n
            ),
        ));
    }
    Ok(moved)
}
