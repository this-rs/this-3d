//! Report d'attributs : ce que les sommets d'une surface portaient (couleurs, groupes, formes) est
//! rendu à ceux d'une autre qui la remplace, chacun d'après l'endroit le plus proche de la première.
//! Un sommet ne prend rien à une face qui lui tourne le dos : deux doigts qui se touchent
//! n'échangent pas leurs os.

use crate::poly::Maillage;
use crate::poly::attrs::Rule;
use crate::poly::geo::{self, V};
use crate::poly::shrinkwrap::closest;

/// Ce que chaque sommet prend aux trois d'une face de la surface d'avant.
pub struct Transfer {
    from: Vec<([u32; 3], [f64; 3])>,
    /// De combien le sommet le plus éloigné de la surface d'avant l'est.
    pub farthest: f64,
}

impl Transfer {
    /// De `before` à `now`. Un sommet que rien ne regarde du même côté, ou qu'aucune face n'a, prend l'endroit le plus proche de tous.
    pub fn between(before: &Maillage, now: &Maillage) -> Self {
        let faces = Faces::of(before);
        let normals = now.normales_des_sommets(None);
        let mut farthest = 0.0f64;
        let from = now
            .positions
            .iter()
            .zip(normals)
            .filter_map(|(&p, normal)| {
                let hit = faces
                    .nearest(p, Some(normal).filter(|n| *n != [0.0; 3]))
                    .or_else(|| faces.nearest(p, None))?;
                farthest = farthest.max(hit.squared.sqrt());
                let face = hit.face as usize;
                Some((faces.corners[face], closest(p, faces.points[face]).1))
            })
            .collect();
        Self { from, farthest }
    }
}

impl Rule for Transfer {
    fn carry<const N: usize>(&self, values: &[[f64; N]]) -> Vec<[f64; N]> {
        self.from
            .iter()
            .map(|(corners, weights)| {
                let [a, b, c] = corners.map(|i| values[i as usize]);
                std::array::from_fn(|i| weights[0] * a[i] + weights[1] * b[i] + weights[2] * c[i])
            })
            .collect()
    }
}

#[derive(Clone, Copy, Debug)]
struct Hit {
    squared: f64,
    face: u32,
}

/// Une boîte autour de faces : une feuille en a `count` à partir de `first` ; un nœud (`count` nul) a ses deux moitiés à la suite
/// de lui et en `first`.
struct Node {
    min: V,
    max: V,
    first: u32,
    count: u32,
}

const LEAF: usize = 4;

/// Les triangles d'une surface, rangés pour que le plus proche d'un point se trouve sans les voir tous.
struct Faces {
    corners: Vec<[u32; 3]>,
    points: Vec<[V; 3]>,
    normals: Vec<V>,
    nodes: Vec<Node>,
    order: Vec<u32>,
}

impl Faces {
    fn of(m: &Maillage) -> Self {
        let mut corners = Vec::with_capacity(m.triangles());
        for f in &m.faces {
            let polygon = m.points(f);
            corners.extend(
                crate::poly::surface::triangles_de(&polygon)
                    .into_iter()
                    .map(|t| t.map(|k| f.sommets[k])),
            );
        }
        let points: Vec<[V; 3]> = corners
            .iter()
            .map(|t| t.map(|s| m.positions[s as usize]))
            .collect();
        let normals = points
            .iter()
            .map(|[a, b, c]| geo::unite(geo::vectoriel(geo::moins(*b, *a), geo::moins(*c, *a))))
            .collect();
        let mut out = Self {
            order: (0..corners.len() as u32).collect(),
            corners,
            points,
            normals,
            nodes: Vec::new(),
        };
        if !out.order.is_empty() {
            out.split(0, out.order.len());
        }
        out
    }

    /// Range les faces de `from` à `to` sous un nœud, par moitiés le long du plus grand côté de leurs milieux.
    fn split(&mut self, from: usize, to: usize) {
        let around = |faces: &[u32], points: &[[V; 3]]| {
            geo::boite(faces.iter().flat_map(|f| points[*f as usize]))
        };
        let (min, max) = around(&self.order[from..to], &self.points);
        let at = self.nodes.len();
        self.nodes.push(Node {
            min,
            max,
            first: from as u32,
            count: (to - from) as u32,
        });
        if to - from <= LEAF {
            return;
        }
        let middle = |f: u32| geo::centre(&self.points[f as usize]);
        let (low, high) = geo::boite(self.order[from..to].iter().map(|f| middle(*f)));
        let wide = geo::moins(high, low);
        let axis = (0..3)
            .max_by(|a, b| wide[*a].total_cmp(&wide[*b]).then(b.cmp(a)))
            .unwrap_or(0);
        let half = (to - from) / 2;
        let mut order = std::mem::take(&mut self.order);
        order[from..to].select_nth_unstable_by(half, |a, b| {
            middle(*a)[axis].total_cmp(&middle(*b)[axis]).then(a.cmp(b))
        });
        self.order = order;
        self.split(from, from + half);
        self.nodes[at].first = self.nodes.len() as u32;
        self.nodes[at].count = 0;
        self.split(from + half, to);
    }

    /// La face la plus proche de `p`, parmi celles dont la normale va du côté de `facing` s'il est donné. De deux aussi proches, la
    /// première dans l'ordre du maillage.
    fn nearest(&self, p: V, facing: Option<V>) -> Option<Hit> {
        let outside = |node: &Node| -> f64 {
            (0..3)
                .map(|a| (node.min[a] - p[a]).max(p[a] - node.max[a]).max(0.0))
                .map(|d| d * d)
                .sum()
        };
        let mut best: Option<Hit> = None;
        let mut waiting = Vec::with_capacity(48);
        if let Some(root) = self.nodes.first() {
            waiting.push((outside(root), 0usize));
        }
        while let Some((far, at)) = waiting.pop() {
            if best.is_some_and(|b| far > b.squared) {
                continue;
            }
            let node = &self.nodes[at];
            if node.count > 0 {
                let first = node.first as usize;
                for &face in &self.order[first..first + node.count as usize] {
                    if facing.is_some_and(|n| geo::scalaire(n, self.normals[face as usize]) <= 0.0)
                    {
                        continue;
                    }
                    let away = geo::moins(p, closest(p, self.points[face as usize]).0);
                    let squared = geo::scalaire(away, away);
                    if best.is_none_or(|b| {
                        squared < b.squared || squared == b.squared && face < b.face
                    }) {
                        best = Some(Hit { squared, face });
                    }
                }
                continue;
            }
            let (left, right) = (at + 1, node.first as usize);
            let (l, r) = (outside(&self.nodes[left]), outside(&self.nodes[right]));
            // La plus proche des deux en dernier : elle est vue d'abord.
            if l <= r {
                waiting.extend([(r, right), (l, left)]);
            } else {
                waiting.extend([(l, left), (r, right)]);
            }
        }
        best
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::poly::Face;

    /// Des nombres qui se suivent sans se ressembler, les mêmes à chaque fois.
    fn drawn(seed: u64) -> impl FnMut() -> f64 {
        let mut state = seed;
        move || {
            state = state
                .wrapping_mul(6_364_136_223_846_793_005)
                .wrapping_add(1_442_695_040_888_963_407);
            (state >> 11) as f64 / (1u64 << 53) as f64
        }
    }

    #[test]
    fn the_nearest_face_is_the_one_that_looking_at_them_all_finds() {
        let mut draw = drawn(7);
        let mut point = || [draw() * 2.0 - 1.0, draw() * 2.0 - 1.0, draw() * 2.0 - 1.0];
        let mut m = Maillage::default();
        for k in 0..700u32 {
            let at = point();
            for _ in 0..3 {
                m.positions.push(geo::plus(at, geo::fois(point(), 0.15)));
            }
            m.faces.push(Face::de(vec![3 * k, 3 * k + 1, 3 * k + 2]));
        }
        let faces = Faces::of(&m);
        assert!(faces.nodes.len() > 300);
        for _ in 0..500 {
            let (p, n) = (geo::fois(point(), 1.5), geo::unite(point()));
            for facing in [None, Some(n)] {
                let all = (0..700usize)
                    .filter(|f| facing.is_none_or(|n| geo::scalaire(n, faces.normals[*f]) > 0.0))
                    .map(|f| {
                        let away = geo::moins(p, closest(p, faces.points[f]).0);
                        (geo::scalaire(away, away), f as u32)
                    })
                    .min_by(|a, b| a.0.total_cmp(&b.0).then(a.1.cmp(&b.1)))
                    .unwrap();
                let hit = faces.nearest(p, facing).unwrap();
                assert_eq!((hit.squared, hit.face), all);
            }
        }
    }
}
