//! Fewer triangles for the same shape: an edge at a time is folded onto one of its ends, the cheapest first, by the planes that are around it (quadrics). Only vertices that
//! were there stay, so that all they carry — normal, place on a picture, joints, expressions — stays their own. A vertex on the bound of a surface, or one whose place
//! another vertex has too (two pictures meet), stays: nothing opens where two parts meet, at the price of an outline as fine as it was.

use glam::{DVec3, Vec3};
use std::cmp::Reverse;
use std::collections::{BinaryHeap, HashMap};

#[derive(Clone, Copy, Default)]
struct Planes([f64; 10]);

impl Planes {
    fn of(n: DVec3, through: DVec3, weight: f64) -> Self {
        let d = -n.dot(through);
        Self(
            [
                n.x * n.x,
                n.x * n.y,
                n.x * n.z,
                n.x * d,
                n.y * n.y,
                n.y * n.z,
                n.y * d,
                n.z * n.z,
                n.z * d,
                d * d,
            ]
            .map(|v| v * weight),
        )
    }
    fn add(&mut self, o: &Self) {
        for (a, b) in self.0.iter_mut().zip(o.0) {
            *a += b;
        }
    }
    fn at(&self, p: DVec3) -> f64 {
        let q = &self.0;
        let (x, y, z) = (p.x, p.y, p.z);
        q[0] * x * x
            + 2.0 * (q[1] * x * y + q[2] * x * z + q[3] * x)
            + q[4] * y * y
            + 2.0 * (q[5] * y * z + q[6] * y)
            + q[7] * z * z
            + 2.0 * q[8] * z
            + q[9]
    }
}

struct Mesh<'a> {
    p: Vec<DVec3>,
    /// What each expression adds to each vertex: a vertex is not folded onto one that moves otherwise without that being paid.
    moves: &'a [Vec<Vec3>],
    faces: Vec<[u32; 3]>,
    alive: Vec<bool>,
    around: Vec<Vec<u32>>,
    planes: Vec<Planes>,
    locked: Vec<bool>,
    /// Which way the surface faced at each vertex, before anything was taken away.
    faced: Vec<DVec3>,
    /// The area of a triangle, on average: what turns a difference of movement or of length into the measure of the planes.
    grain: f64,
}

impl Mesh<'_> {
    fn neighbours(&self, u: u32) -> Vec<u32> {
        let mut n: Vec<u32> = self.around[u as usize]
            .iter()
            .flat_map(|f| self.faces[*f as usize])
            .filter(|v| *v != u)
            .collect();
        n.sort_unstable();
        n.dedup();
        n
    }
    fn shared(&self, u: u32, v: u32) -> Vec<u32> {
        self.around[u as usize]
            .iter()
            .copied()
            .filter(|f| self.faces[*f as usize].contains(&v))
            .collect()
    }
    /// What folding `u` onto `v` would cost, if it may be done at all.
    fn cost(&self, u: u32, v: u32) -> Option<f64> {
        let (a, b) = (u as usize, v as usize);
        if self.locked[a] {
            return None;
        }
        let shared = self.shared(u, v);
        if shared.is_empty() || shared.len() > 2 {
            return None;
        }
        // (Those that are beside both are those across the faces that go: otherwise the surface would pinch.)
        let (mine, theirs) = (self.neighbours(u), self.neighbours(v));
        if mine
            .iter()
            .filter(|n| theirs.binary_search(n).is_ok())
            .count()
            != shared.len()
        {
            return None;
        }
        for f in self.around[a].iter().filter(|f| !shared.contains(f)) {
            let t = self.faces[*f as usize];
            let was = t.map(|i| self.p[i as usize]);
            let is = t.map(|i| self.p[if i == u { b } else { i as usize }]);
            let (n, m) = (
                (was[1] - was[0]).cross(was[2] - was[0]),
                (is[1] - is[0]).cross(is[2] - is[0]),
            );
            if m.length() < 1e-14 || n.normalize_or_zero().dot(m.normalize_or_zero()) < 0.2 {
                return None;
            }
            // (Nor little by little: a triangle that turns by a few folds, each a small one, ends with its back to the outside.)
            let m = m.normalize_or_zero();
            let turned = |i: u32| self.faced[if i == u { b } else { i as usize }].dot(m) < 0.05;
            let was = |i: u32| self.faced[i as usize].dot(n.normalize_or_zero()) < 0.05;
            if t.iter().any(|i| turned(*i) && !was(*i)) {
                return None;
            }
        }
        let torn: f64 = self
            .moves
            .iter()
            .map(|m| f64::from((m[a] - m[b]).length_squared()))
            .sum();
        let far = (self.p[a] - self.p[b]).length_squared();
        let mut both = self.planes[a];
        both.add(&self.planes[b]);
        Some(both.at(self.p[b]).max(0.0) + self.grain * (torn + 2e-3 * far))
    }
    fn best(&self, u: u32) -> Option<(f64, u32)> {
        self.neighbours(u)
            .into_iter()
            .filter_map(|v| self.cost(u, v).map(|c| (c, v)))
            .min_by(|a, b| a.0.total_cmp(&b.0))
    }
}

/// `indices` with about `aim` triangles, or with as few as it can: over the same vertices.
pub fn fewer(places: &[Vec3], indices: &[u32], moves: &[Vec<Vec3>], aim: usize) -> Vec<u32> {
    let faces: Vec<[u32; 3]> = indices
        .as_chunks::<3>()
        .0
        .iter()
        .map(|t| [t[0], t[1], t[2]])
        .collect();
    if faces.len() <= aim {
        return indices.to_vec();
    }
    let p: Vec<DVec3> = places.iter().map(|p| p.as_dvec3()).collect();
    let mut around = vec![Vec::new(); p.len()];
    let mut planes = vec![Planes::default(); p.len()];
    let mut edges: HashMap<(u32, u32), u32> = HashMap::new();
    let mut whole = 0.0;
    let mut faced = vec![DVec3::ZERO; p.len()];
    for (f, t) in faces.iter().enumerate() {
        let [a, b, c] = t.map(|i| p[i as usize]);
        let n = (b - a).cross(c - a);
        let area = n.length() / 2.0;
        whole += area;
        let q = Planes::of(n.normalize_or_zero(), a, area);
        for k in 0..3 {
            around[t[k] as usize].push(f as u32);
            faced[t[k] as usize] += n;
            planes[t[k] as usize].add(&q);
            let (i, j) = (t[k], t[(k + 1) % 3]);
            *edges.entry((i.min(j), i.max(j))).or_default() += 1;
        }
    }
    let mut twins: HashMap<[u32; 3], u32> = HashMap::new();
    let key = |p: &Vec3| p.to_array().map(|x| (x + 0.0).to_bits());
    for q in places {
        *twins.entry(key(q)).or_default() += 1;
    }
    let mut locked: Vec<bool> = places.iter().map(|q| twins[&key(q)] > 1).collect();
    for ((i, j), times) in &edges {
        if *times == 1 {
            locked[*i as usize] = true;
            locked[*j as usize] = true;
        }
    }
    let grain = whole / faces.len() as f64;
    let many = faces.len();
    let mut mesh = Mesh {
        p,
        moves,
        alive: vec![true; many],
        faces,
        around,
        planes,
        locked,
        faced: faced.into_iter().map(DVec3::normalize_or_zero).collect(),
        grain,
    };
    let mut left = many;
    let mut told = vec![0u32; places.len()];
    let mut heap: BinaryHeap<Reverse<(u64, u32, u32, u32)>> = (0..places.len() as u32)
        .filter_map(|u| mesh.best(u).map(|(c, v)| Reverse((c.to_bits(), u, v, 0))))
        .collect();
    while left > aim {
        let Some(Reverse((_, u, v, stamp))) = heap.pop() else {
            break;
        };
        if stamp != told[u as usize] || mesh.around[u as usize].is_empty() {
            continue;
        }
        if mesh.cost(u, v).is_none() {
            told[u as usize] += 1;
            if let Some((c, w)) = mesh.best(u) {
                heap.push(Reverse((c.to_bits(), u, w, told[u as usize])));
            }
            continue;
        }
        let gone = mesh.shared(u, v);
        for f in std::mem::take(&mut mesh.around[u as usize]) {
            if gone.contains(&f) {
                mesh.alive[f as usize] = false;
                left -= 1;
                for i in mesh.faces[f as usize] {
                    mesh.around[i as usize].retain(|g| *g != f);
                }
            } else {
                for i in &mut mesh.faces[f as usize] {
                    if *i == u {
                        *i = v;
                    }
                }
                mesh.around[v as usize].push(f);
            }
        }
        let q = mesh.planes[u as usize];
        mesh.planes[v as usize].add(&q);
        let mut again = mesh.neighbours(v);
        again.push(v);
        for w in again {
            told[w as usize] += 1;
            if let Some((c, to)) = mesh.best(w) {
                heap.push(Reverse((c.to_bits(), w, to, told[w as usize])));
            }
        }
    }
    mesh.faces
        .iter()
        .zip(&mesh.alive)
        .filter(|(_, a)| **a)
        .flat_map(|(f, _)| *f)
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A square cut in 20 by 20, with a bump: fewer triangles keep its outline and stay near it.
    #[test]
    fn keeps_the_outline_and_the_shape() {
        const N: u32 = 20;
        let height = |x: f32, y: f32| 0.1 * (-((x - 0.5).powi(2) + (y - 0.5).powi(2)) * 20.0).exp();
        let places: Vec<Vec3> = (0..=N)
            .flat_map(|j| (0..=N).map(move |i| (i, j)))
            .map(|(i, j)| {
                let (x, y) = (i as f32 / N as f32, j as f32 / N as f32);
                Vec3::new(x, y, height(x, y))
            })
            .collect();
        let mut indices = Vec::new();
        for j in 0..N {
            for i in 0..N {
                let a = j * (N + 1) + i;
                indices.extend([a, a + 1, a + N + 2, a, a + N + 2, a + N + 1]);
            }
        }
        let less = fewer(&places, &indices, &[], 200);
        assert!(
            less.len() / 3 <= 200 && less.len() / 3 > 150,
            "{} triangles of {}",
            less.len() / 3,
            indices.len() / 3
        );
        // Seen from above, what is left still covers the whole square, without overlap: the areas in the plane add up to it.
        let area: f32 = less
            .as_chunks::<3>()
            .0
            .iter()
            .map(|t| {
                let [a, b, c] = [t[0], t[1], t[2]].map(|i| places[i as usize].truncate());
                (b - a).perp_dot(c - a) / 2.0
            })
            .sum();
        assert!((area - 1.0).abs() < 1e-4, "{area}");
        let far = less
            .as_chunks::<3>()
            .0
            .iter()
            .map(|t| {
                let m = t.iter().map(|i| places[*i as usize]).sum::<Vec3>() / 3.0;
                (m.z - height(m.x, m.y)).abs()
            })
            .fold(0.0f32, f32::max);
        assert!(far < 0.012, "{far}");
    }
}
