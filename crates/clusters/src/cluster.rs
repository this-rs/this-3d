//! Triangles gathered into clusters: as many as a cluster may have, near one another, with as short a border as can be.
use crate::geometry::P;
use crate::partition::{Graph, split};
use std::collections::HashMap;
use std::hash::{BuildHasherDefault, Hasher};

/// How many triangles a cluster has at the most, and how many vertices: a corner is told in seven bits.
pub const MOST_TRIANGLES: usize = 128;
pub const MOST_VERTICES: usize = 128;

/// For keys that are numbers already.
#[derive(Default)]
pub struct Mix(u64);
impl Hasher for Mix {
    fn finish(&self) -> u64 {
        self.0
    }
    fn write(&mut self, bytes: &[u8]) {
        for &b in bytes {
            self.write_u64(u64::from(b));
        }
    }
    fn write_u32(&mut self, n: u32) {
        self.write_u64(u64::from(n));
    }
    fn write_u64(&mut self, n: u64) {
        self.0 = (self.0.rotate_left(23) ^ n).wrapping_mul(0x9e37_79b9_7f4a_7c15);
        self.0 ^= self.0 >> 29;
    }
}
pub type Table<K, V> = HashMap<K, V, BuildHasherDefault<Mix>>;

pub fn edge(a: u32, b: u32) -> u64 {
    (u64::from(a.min(b)) << 32) | u64::from(a.max(b))
}

/// Interleaves the bits of a place, so that numbers which are near are places which are.
pub fn morton(p: P, low: P, scale: f32) -> u64 {
    let spread = |v: f32| {
        let mut x = (v.max(0.) as u64).min((1 << 21) - 1);
        x = (x | (x << 32)) & 0x001f_0000_0000_ffff;
        x = (x | (x << 16)) & 0x001f_0000_ff00_00ff;
        x = (x | (x << 8)) & 0x100f_00f0_0f00_f00f;
        x = (x | (x << 4)) & 0x10c3_0c30_c30c_30c3;
        (x | (x << 2)) & 0x1249_2492_4924_9249
    };
    spread((p[0] - low[0]) * scale)
        | (spread((p[1] - low[1]) * scale) << 1)
        | (spread((p[2] - low[2]) * scale) << 2)
}

/// Pieces that hold to nothing are tied to who is near, by the least that a tie can weigh, so that they are not gathered with
/// others from the far end.
fn tie(edges: &mut Vec<(u32, u32, u32)>, centers: &[P], held: &[u32]) {
    let (mut low, mut high) = ([f32::INFINITY; 3], [f32::NEG_INFINITY; 3]);
    for c in centers {
        for k in 0..3 {
            low[k] = low[k].min(c[k]);
            high[k] = high[k].max(c[k]);
        }
    }
    let long = (0..3).fold(0_f32, |m, k| m.max(high[k] - low[k]));
    let scale = if long > 0. { 2_097_151. / long } else { 0. };
    let mut order: Vec<(u64, u32)> = centers
        .iter()
        .enumerate()
        .map(|(k, &c)| (morton(c, low, scale), k as u32))
        .collect();
    order.sort_unstable();
    for pair in order.windows(2) {
        let (a, b) = (pair[0].1, pair[1].1);
        if held[a as usize] != held[b as usize] {
            edges.push((a, b, 1));
        }
    }
}

/// Which piece each node is of.
fn pieces(count: usize, edges: &[(u32, u32, u32)]) -> (Vec<u32>, bool) {
    let mut above: Vec<u32> = (0..count as u32).collect();
    fn root(above: &mut [u32], mut k: u32) -> u32 {
        while above[k as usize] != k {
            above[k as usize] = above[above[k as usize] as usize];
            k = above[k as usize];
        }
        k
    }
    for &(a, b, _) in edges {
        let (a, b) = (root(&mut above, a), root(&mut above, b));
        if a != b {
            above[a.max(b) as usize] = a.min(b);
        }
    }
    let of: Vec<u32> = (0..count as u32).map(|k| root(&mut above, k)).collect();
    let one = of.iter().all(|&r| r == of[0]);
    (of, one)
}

/// Gathers `triangles`, whose corners are at `place(corner)`, a number for each place, and at `spot(corner)`. What comes back says,
/// for each cluster, which of them it has.
pub fn gather(
    triangles: &[[u32; 3]],
    place: impl Fn(u32) -> u32,
    spot: impl Fn(u32) -> P,
) -> Vec<Vec<u32>> {
    if triangles.len() <= MOST_TRIANGLES {
        let all: Vec<u32> = (0..triangles.len() as u32).collect();
        return fits(triangles, all);
    }
    let mut open: Vec<(u64, u32)> = Vec::with_capacity(3 * triangles.len());
    for (t, corners) in triangles.iter().enumerate() {
        let at = corners.map(&place);
        for k in 0..3 {
            open.push((edge(at[k], at[(k + 1) % 3]), t as u32));
        }
    }
    open.sort_unstable();
    let mut edges = Vec::with_capacity(open.len() / 2);
    for (k, &(key, t)) in open.iter().enumerate() {
        if let Some(&(next, other)) = open.get(k + 1)
            && next == key
        {
            edges.push((t, other, 16));
        }
    }
    drop(open);
    let (held, one) = pieces(triangles.len(), &edges);
    if !one {
        let centers: Vec<P> = triangles
            .iter()
            .map(|corners| {
                let [a, b, c] = corners.map(&spot);
                [0, 1, 2].map(|k| (a[k] + b[k] + c[k]) / 3.)
            })
            .collect();
        tie(&mut edges, &centers, &held);
    }
    let graph = Graph::from_edges(vec![1; triangles.len()], edges);
    let (part, many) = split(&graph, MOST_TRIANGLES as u32);
    let mut out = vec![Vec::with_capacity(MOST_TRIANGLES); many as usize];
    for (t, &p) in part.iter().enumerate() {
        out[p as usize].push(t as u32);
    }
    out.retain(|held| !held.is_empty());
    out.into_iter()
        .flat_map(|held| fits(triangles, held))
        .collect()
}

/// A cluster that has more vertices than it may, which triangles that do not hold to one another can have, is cut in two.
fn fits(triangles: &[[u32; 3]], held: Vec<u32>) -> Vec<Vec<u32>> {
    let mut seen: Vec<u32> = held.iter().flat_map(|&t| triangles[t as usize]).collect();
    seen.sort_unstable();
    seen.dedup();
    if seen.len() <= MOST_VERTICES {
        return vec![held];
    }
    let (a, b) = held.split_at(held.len() / 2);
    let mut out = fits(triangles, a.to_vec());
    out.extend(fits(triangles, b.to_vec()));
    out
}

/// Clusters gathered into groups of `most` at the most, by how many edges they share. `borders` has, for each cluster, the edges
/// that it has on one side only; `centers` where it is.
pub fn groups(mut borders: Vec<(u64, u32)>, centers: &[P], most: u32) -> Vec<Vec<u32>> {
    borders.sort_unstable();
    let mut edges: Vec<(u32, u32, u32)> = borders
        .windows(2)
        .filter(|pair| pair[0].0 == pair[1].0 && pair[0].1 != pair[1].1)
        .map(|pair| (pair[0].1, pair[1].1, 16))
        .collect();
    drop(borders);
    let (held, one) = pieces(centers.len(), &edges);
    if !one {
        tie(&mut edges, centers, &held);
    }
    let graph = Graph::from_edges(vec![1; centers.len()], edges);
    let (part, many) = split(&graph, most);
    let mut out = vec![Vec::new(); many as usize];
    for (c, &p) in part.iter().enumerate() {
        out[p as usize].push(c as u32);
    }
    out.retain(|held| !held.is_empty());
    out
}
