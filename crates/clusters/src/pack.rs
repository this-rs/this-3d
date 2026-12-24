//! What is drawn, as it is told to a graphics processor: numbers of 32 bits that are loaded as they stand, whoever loads them.
//! `docs/virtual-geometry.md` says what each is.
use crate::build::{Clusters, Told};
use crate::cluster::morton;
use crate::geometry::{P, Sphere, cross, dot, sub, unit};

/// `CLUS`, and the edition of what follows.
pub const MAGIC: u32 = u32::from_le_bytes(*b"CLUS");
pub const EDITION: u32 = 1;
/// How many children a node has.
pub const WIDE: usize = 8;
/// In numbers of 32 bits: what stands before all, a child of a node, and what is known of a cluster.
pub const HEAD: usize = 32;
pub const CHILD: usize = 12;
pub const CLUSTER: usize = 16;
/// How deep the tree may be: a view goes down one step after the other, so many at the most.
pub const DEEPEST: u32 = 12;

#[derive(Clone, Copy, Debug)]
struct Box3 {
    low: P,
    high: P,
}
impl Box3 {
    const NONE: Self = Self {
        low: [f32::INFINITY; 3],
        high: [f32::NEG_INFINITY; 3],
    };
    fn and(mut self, other: &Self) -> Self {
        for k in 0..3 {
            self.low[k] = self.low[k].min(other.low[k]);
            self.high[k] = self.high[k].max(other.high[k]);
        }
        self
    }
    fn point(self, p: P) -> Self {
        self.and(&Self { low: p, high: p })
    }
    /// Its middle, and how far it goes from there.
    fn middle(&self) -> (P, P) {
        let center = [0, 1, 2].map(|k| (self.low[k] + self.high[k]) * 0.5);
        let half = [0, 1, 2].map(|k| {
            let half = (self.high[k] - center[k]).max(center[k] - self.low[k]);
            // Nothing is to stand out of it for having been rounded.
            half.next_up()
        });
        (center, half)
    }
}

/// A child: where it is, when it is worth a look, and what it is.
#[derive(Clone, Copy, Debug)]
struct Child {
    bounds: Box3,
    told: Told,
    /// A node by its number, or clusters: how many, and the first.
    what: u32,
}
impl Child {
    fn write(&self, out: &mut Vec<u32>) {
        let (center, half) = self.bounds.middle();
        out.extend(center.map(f32::to_bits));
        out.push(self.told.error.to_bits());
        out.extend(half.map(f32::to_bits));
        out.push(self.what);
        out.extend(self.told.sphere.center.map(f32::to_bits));
        out.push(self.told.sphere.radius.to_bits());
    }
}

/// Clusters rather than a node, how many there are less one, and the first of them.
pub const LEAF: u32 = 1 << 31;
const MANY: u32 = 27;

/// A direction in twice eleven bits, on the eight faces of a diamond unfolded.
pub fn fold(n: P) -> u32 {
    let sum = n[0].abs() + n[1].abs() + n[2].abs();
    if sum == 0. {
        return fold([0., 0., 1.]);
    }
    let [mut x, mut y] = [n[0] / sum, n[1] / sum];
    let signed = |v: f32| if v < 0. { -1. } else { 1. };
    if n[2] < 0. {
        (x, y) = ((1. - y.abs()) * signed(x), (1. - x.abs()) * signed(y));
    }
    // The best of the four that are around it.
    let place = |v: f32| (v * 0.5 + 0.5) * 2046.;
    let (px, py) = (place(x), place(y));
    let mut best = (f32::NEG_INFINITY, 0);
    for a in [px.floor(), px.floor() + 1.] {
        for b in [py.floor(), py.floor() + 1.] {
            let (a, b) = (a.clamp(0., 2046.) as u32, b.clamp(0., 2046.) as u32);
            let code = a | (b << 11);
            let near = dot(unfold(code), n);
            if near > best.0 {
                best = (near, code);
            }
        }
    }
    best.1
}

pub fn unfold(code: u32) -> P {
    let back = |v: u32| v as f32 / 1023. - 1.;
    let (mut x, mut y) = (back(code & 2047), back((code >> 11) & 2047));
    let z = 1. - x.abs() - y.abs();
    let over = (-z).max(0.);
    x += if x >= 0. { -over } else { over };
    y += if y >= 0. { -over } else { over };
    unit([x, y, z])
}

/// The directions that the triangles of a cluster face: around which, and from how much of it on none is seen.
fn cone(normals: &[P]) -> (P, f32) {
    let axis = unit(normals.iter().fold([0.; 3], |s, n| [0, 1, 2].map(|k| s[k] + n[k])));
    let least = normals.iter().fold(1_f32, |m, &n| m.min(dot(axis, n)));
    if least <= 0.1 {
        return ([0., 0., 1.], 1.);
    }
    (axis, (1. - least * least).max(0.).sqrt())
}

/// Seven bits and a sign, for the axis; what is lost is given to the cone, which is told in as many, and one when it is all.
fn cone_bits(axis: P, cut: f32) -> u32 {
    if cut >= 1. {
        return 127 << 24;
    }
    let told = axis.map(|x| (x * 127.).round());
    let back = told.map(|x| x / 127.);
    let off = [0, 1, 2]
        .map(|k| (back[k] - axis[k]).abs())
        .iter()
        .sum::<f32>();
    let cut = ((cut + off) * 127.).ceil();
    if cut >= 127. {
        return 127 << 24;
    }
    let bits = told.map(|x| (x as i32 as u32) & 0xff);
    bits[0] | (bits[1] << 8) | (bits[2] << 16) | ((cut as u32) << 24)
}

/// How many bits tell numbers up to `most`.
fn bits(most: u32) -> u32 {
    32 - most.leading_zeros()
}

/// The surface, ready to be drawn.
#[derive(Clone, Debug)]
pub struct Packed {
    pub words: Vec<u32>,
}

pub struct Parts {
    pub nodes: std::ops::Range<usize>,
    pub clusters: std::ops::Range<usize>,
    pub geometry: std::ops::Range<usize>,
}

impl Packed {
    pub fn new(from: &Clusters) -> Self {
        let step = from.step;
        let textured = from.uvs.iter().any(|uv| *uv != [0.; 2]);
        // The finest that a picture of 4096 across needs: a quarter of its points.
        let uv_step = 1. / 16384_f32;
        let bounds: Vec<Box3> = from
            .clusters
            .iter()
            .map(|c| {
                c.triangles
                    .iter()
                    .flatten()
                    .fold(Box3::NONE, |b, &v| b.point(from.positions[v as usize]))
            })
            .collect();
        // Those that are drawn from far come first; of a level, those that are near one another are.
        let of_group: Vec<Box3> = from
            .groups
            .iter()
            .map(|g| g.iter().fold(Box3::NONE, |b, &c| b.and(&bounds[c as usize])))
            .collect();
        let whole = of_group.iter().fold(Box3::NONE, Box3::and);
        let across = (0..3).fold(0_f32, |m, k| m.max(whole.high[k] - whole.low[k]));
        let scale = if across > 0. { 2_097_151. / across } else { 0. };
        let level = |g: usize| from.clusters[from.groups[g][0] as usize].level;
        let mut order: Vec<(u32, u64, u32)> = (0..from.groups.len())
            .map(|g| {
                let (center, _) = of_group[g].middle();
                (level(g), morton(center, whole.low, scale), g as u32)
            })
            .collect();
        order.sort_unstable_by(|a, b| b.0.cmp(&a.0).then(a.1.cmp(&b.1)).then(a.2.cmp(&b.2)));
        // A leaf for each group, then nodes over them, one level of detail after the other, and one node over all.
        let mut nodes: Vec<Vec<Child>> = vec![Vec::new()];
        let mut roots = Vec::new();
        let mut at = 0;
        for same in order.chunk_by(|a, b| a.0 == b.0) {
            let leaves = same
                .iter()
                .flat_map(|&(_, _, g)| {
                    let group = &from.groups[g as usize];
                    let first = at;
                    at += group.len() as u32;
                    // A leaf tells of sixteen at the most.
                    group.chunks(16).enumerate().map(move |(k, part)| (first + 16 * k as u32, g, part))
                })
                .map(|(first, _, part)| Child {
                    bounds: part.iter().fold(Box3::NONE, |b, &c| b.and(&bounds[c as usize])),
                    told: from.clusters[part[0] as usize].parent,
                    what: LEAF | ((part.len() as u32 - 1) << MANY) | first,
                })
                .collect();
            roots.push(over(leaves, &mut nodes));
        }
        // The first node is where every view begins.
        while roots.len() > WIDE {
            roots = roots
                .chunks(WIDE)
                .map(|some| if some.len() == 1 { some[0] } else { node(some.to_vec(), &mut nodes) })
                .collect();
        }
        nodes[0] = roots;
        let deep = depth(&nodes, 0);
        // Where it is said what would take the place of each cluster: in the leaf that has it.
        let mut leaf = vec![0; from.clusters.len()];
        for (n, held) in nodes.iter().enumerate() {
            for (k, child) in held.iter().enumerate().filter(|(_, child)| child.what & LEAF != 0) {
                let first = (child.what & ((1 << MANY) - 1)) as usize;
                let many = ((child.what & !LEAF) >> MANY) as usize + 1;
                leaf[first..first + many].fill(((n * WIDE + k) * CHILD) as u32);
            }
        }

        let mut geometry = Vec::new();
        let mut clusters = Vec::with_capacity(from.clusters.len() * CLUSTER);
        for &(_, _, g) in &order {
            for &c in &from.groups[g as usize] {
                let held = &from.clusters[c as usize];
                let offset = geometry.len() as u32;
                let packed = tell(from, c, &bounds[c as usize], step, textured.then_some(uv_step), &mut geometry);
                let (center, half) = bounds[c as usize].middle();
                let own = &held.own;
                clusters.extend(center.map(f32::to_bits));
                clusters.push(own.error.to_bits());
                clusters.extend(half.map(f32::to_bits));
                clusters.push(offset);
                clusters.extend(own.sphere.center.map(f32::to_bits));
                clusters.push(own.sphere.radius.to_bits());
                clusters.push(packed);
                let faces: Vec<P> = held
                    .triangles
                    .iter()
                    .map(|t| {
                        let [a, b, c] = t.map(|v| from.positions[v as usize]);
                        unit(cross(sub(b, a), sub(c, a)))
                    })
                    .collect();
                let (axis, cut) = cone(&faces);
                clusters.push(cone_bits(axis, cut));
                clusters.push(u32::from(held.material) | (held.level << 16));
                clusters.push(leaf[clusters.len() / CLUSTER]);
            }
        }
        let (center, half) = whole.middle();
        let ball = Sphere::around(
            from.clusters
                .iter()
                .filter(|c| c.level == 0)
                .flat_map(|c| &c.triangles)
                .flatten()
                .map(|&v| from.positions[v as usize]),
        );
        let children: usize = nodes.len() * WIDE;
        let mut words = vec![0; HEAD];
        let parts = [
            HEAD as u32,
            nodes.len() as u32,
            (HEAD + children * CHILD) as u32,
            from.clusters.len() as u32,
            (HEAD + children * CHILD + clusters.len()) as u32,
            geometry.len() as u32,
        ];
        words[0] = MAGIC;
        words[1] = EDITION;
        words[2..8].copy_from_slice(&parts);
        words[8] = step.to_bits();
        words[9] = from.rounded.to_bits();
        words[10] = if textured { uv_step.to_bits() } else { 0 };
        words[11] = deep;
        words[12] = from.levels;
        words[13] = from.given as u32;
        words[14] = from.clusters.iter().map(|c| c.triangles.len() as u32).sum();
        words[15] = 1 + u32::from(from.clusters.iter().map(|c| c.material).max().unwrap_or(0));
        words[16..19].copy_from_slice(&center.map(f32::to_bits));
        words[20..23].copy_from_slice(&half.map(f32::to_bits));
        words[24..27].copy_from_slice(&ball.center.map(f32::to_bits));
        words[27] = ball.radius.to_bits();
        for held in &nodes {
            for child in held {
                child.write(&mut words);
            }
            // A child that is not there is worth no look, from wherever.
            words.extend(std::iter::repeat_n(0, (WIDE - held.len()) * CHILD));
        }
        words.extend(clusters);
        words.extend(geometry);
        Self { words }
    }

    pub fn parts(&self) -> Parts {
        let w = |k: usize| self.words[k] as usize;
        Parts {
            nodes: w(2)..w(2) + w(3) * WIDE * CHILD,
            clusters: w(4)..w(4) + w(5) * CLUSTER,
            geometry: w(6)..w(6) + w(7),
        }
    }

    pub fn bytes(&self) -> Vec<u8> {
        self.words.iter().flat_map(|w| w.to_le_bytes()).collect()
    }
}

fn depth(nodes: &[Vec<Child>], from: u32) -> u32 {
    1 + nodes[from as usize]
        .iter()
        .filter(|c| c.what & LEAF == 0)
        .map(|c| depth(nodes, c.what))
        .max()
        .unwrap_or(0)
}

/// A node over some children, as a child of whoever is above.
fn node(held: Vec<Child>, nodes: &mut Vec<Vec<Child>>) -> Child {
    let bounds = held.iter().fold(Box3::NONE, |b, c| b.and(&c.bounds));
    let sphere = held
        .iter()
        .map(|c| c.told.sphere)
        .reduce(Sphere::with)
        .expect("a node that has a child");
    let error = held.iter().fold(0_f32, |m, c| m.max(c.told.error));
    nodes.push(held);
    Child {
        bounds,
        told: Told { sphere, error },
        what: nodes.len() as u32 - 1,
    }
}

/// Nodes over children that stand in an order where neighbours are near, each as full as can be.
fn over(mut held: Vec<Child>, nodes: &mut Vec<Vec<Child>>) -> Child {
    if held.len() == 1 {
        return held[0];
    }
    if held.len() <= WIDE {
        return node(held, nodes);
    }
    // As many as each of the eight has when all but the last are full to the bottom.
    let mut each = WIDE;
    while each * WIDE < held.len() {
        each *= WIDE;
    }
    // Cut across the longest side, in halves, until there are eight or fewer.
    let mut parts = vec![(0, held.len())];
    while parts.len() < WIDE {
        let Some(k) = (0..parts.len()).max_by_key(|&k| parts[k].1 - parts[k].0) else {
            break;
        };
        let (from, to) = parts[k];
        if to - from <= each.min(WIDE) {
            break;
        }
        let some = &mut held[from..to];
        let span = some.iter().fold(Box3::NONE, |b, c| b.point(c.bounds.middle().0));
        let axis = (0..3)
            .max_by(|&a, &b| (span.high[a] - span.low[a]).total_cmp(&(span.high[b] - span.low[b])))
            .unwrap_or(0);
        let half = ((to - from).div_ceil(2)).next_multiple_of(WIDE).min(to - from - 1);
        some.sort_by(|a, b| a.bounds.middle().0[axis].total_cmp(&b.bounds.middle().0[axis]));
        parts[k] = (from, from + half);
        parts.push((from + half, to));
    }
    parts.sort_unstable();
    let children = parts
        .iter()
        .map(|&(from, to)| over(held[from..to].to_vec(), nodes))
        .collect();
    node(children, nodes)
}

/// The corners, the places and the looks of a cluster, one after the other. What comes back is how they are told.
fn tell(
    from: &Clusters,
    c: u32,
    bounds: &Box3,
    step: f32,
    uv_step: Option<f32>,
    out: &mut Vec<u32>,
) -> u32 {
    let triangles = &from.clusters[c as usize].triangles;
    // Vertices in the order in which they are met.
    let mut names: Vec<(u32, u32)> = Vec::new();
    let mut own = Vec::with_capacity(triangles.len());
    let mut known = std::collections::HashMap::new();
    for t in triangles {
        own.push(t.map(|v| {
            *known.entry(v).or_insert_with(|| {
                names.push((v, 0));
                names.len() as u32 - 1
            })
        }));
    }
    let place = |v: u32| {
        [0, 1, 2].map(|k| ((from.positions[v as usize][k] - bounds.low[k]) / step).round() as u32)
    };
    let most = names.iter().fold([0; 3], |m, &(v, _)| {
        let p = place(v);
        [0, 1, 2].map(|k| m[k].max(p[k]))
    });
    let wide = most.map(bits);
    let long = wide.iter().sum::<u32>() > 32;
    let uvs = uv_step.map(|step| {
        let told = move |v: u32| from.uvs[v as usize].map(|x| (x / step).round() as i32);
        let low = names.iter().fold([i32::MAX; 2], |m, &(v, _)| {
            let t = told(v);
            [m[0].min(t[0]), m[1].min(t[1])]
        });
        (low, move |v: u32| {
            let t = told(v);
            // Pictures that are repeated more often than this within one cluster are told as well as that allows.
            [0, 1].map(|k| (t[k].wrapping_sub(low[k]) as u32).min((1 << 21) - 1))
        })
    });
    if let Some((low, _)) = &uvs {
        out.extend(low.map(|x| x as u32));
    }
    let mut bytes = own.iter().flatten().map(|&v| v as u8).collect::<Vec<_>>();
    bytes.resize(bytes.len().next_multiple_of(4), 0);
    out.extend(bytes.chunks_exact(4).map(|b| u32::from_le_bytes([b[0], b[1], b[2], b[3]])));
    for &(v, _) in &names {
        let p = place(v);
        let told = u64::from(p[0]) | (u64::from(p[1]) << wide[0]) | (u64::from(p[2]) << (wide[0] + wide[1]));
        out.push(told as u32);
        if long {
            out.push((told >> 32) as u32);
        }
    }
    for &(v, _) in &names {
        let normal = fold(from.normals[v as usize]);
        if let Some((_, uv)) = &uvs {
            let [a, b] = uv(v);
            let told = u64::from(normal) | (u64::from(a) << 22) | (u64::from(b) << 43);
            out.push(told as u32);
            out.push((told >> 32) as u32);
        } else {
            out.push(normal);
        }
    }
    (triangles.len() as u32 - 1)
        | ((names.len() as u32 - 1) << 7)
        | (wide[0] << 14)
        | (wide[1] << 19)
        | (wide[2] << 24)
        | (u32::from(long) << 29)
}
