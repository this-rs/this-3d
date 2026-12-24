//! What is drawn, as it is told to a graphics processor: numbers of 32 bits that are loaded as they stand, whoever loads them.
//! `docs/virtual-geometry.md` says what each is.
use crate::cluster::{Table, morton};
use crate::cook::Told;
use crate::geometry::{Box3, P, Sphere, cross, dot, sub, unit};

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

/// A cluster as it is kept until all are there.
pub struct Cluster {
    bounds: Box3,
    own: Told,
    parent: Told,
    level: u32,
    material: u16,
    /// In how many bits its corners, places and looks are told, and those.
    how: u32,
    cone: u32,
    geometry: Box<[u32]>,
}

/// The finest that a picture of 4096 across needs: a quarter of its points.
const UV_STEP: f32 = 1. / 16384.;

/// The corners, the places and the looks of a cluster, one after the other.
pub fn tell(
    triangles: &[[u32; 3]],
    vertex: impl Fn(u32) -> (P, P, [f32; 2]),
    step: f32,
    textured: bool,
    (own, parent, level, material): (Told, Told, u32, u16),
) -> Cluster {
    // Vertices in the order in which they are met.
    let mut names: Vec<u32> = Vec::with_capacity(128);
    let mut bytes: Vec<u8> = Vec::with_capacity(3 * 128 + 4);
    let mut known: Table<u32, u8> = Table::default();
    for &v in triangles.iter().flatten() {
        bytes.push(*known.entry(v).or_insert_with(|| {
            names.push(v);
            names.len() as u8 - 1
        }));
    }
    let told: Vec<(P, P, [f32; 2])> = names.iter().map(|&v| vertex(v)).collect();
    let bounds = told.iter().fold(Box3::NONE, |held, v| held.point(v.0));
    let place = |p: P| [0, 1, 2].map(|k| ((p[k] - bounds.low[k]) / step).round() as u32);
    let wide = place(bounds.high).map(bits);
    let long = wide.iter().sum::<u32>() > 32;
    let mut out = Vec::with_capacity(3 * 128 / 4 + 4 * names.len() + 2);
    let uv = |v: [f32; 2]| v.map(|x| (x / UV_STEP).round() as i32);
    let mut low = [0; 2];
    if textured {
        low = told.iter().fold([i32::MAX; 2], |m, v| {
            let t = uv(v.2);
            [m[0].min(t[0]), m[1].min(t[1])]
        });
        out.extend(low.map(|x| x as u32));
    }
    bytes.resize(bytes.len().next_multiple_of(4), 0);
    out.extend(
        bytes
            .chunks_exact(4)
            .map(|b| u32::from_le_bytes([b[0], b[1], b[2], b[3]])),
    );
    for v in &told {
        let p = place(v.0).map(u64::from);
        let told = p[0] | (p[1] << wide[0]) | (p[2] << (wide[0] + wide[1]));
        out.push(told as u32);
        if long {
            out.push((told >> 32) as u32);
        }
    }
    for v in &told {
        let normal = fold(v.1);
        if textured {
            // A picture that is repeated more often than this tells within one cluster is told as well as it can be.
            let t = uv(v.2);
            let [a, b] =
                [0, 1].map(|k| u64::from((t[k].wrapping_sub(low[k]) as u32).min((1 << 21) - 1)));
            let told = u64::from(normal) | (a << 22) | (b << 43);
            out.push(told as u32);
            out.push((told >> 32) as u32);
        } else {
            out.push(normal);
        }
    }
    let faces: Vec<P> = triangles
        .iter()
        .map(|corners| {
            let [a, b, c] = corners.map(|v| told[usize::from(known[&v])].0);
            unit(cross(sub(b, a), sub(c, a)))
        })
        .collect();
    let (axis, cut) = cone(&faces);
    Cluster {
        bounds,
        own,
        parent,
        level,
        material,
        how: (triangles.len() as u32 - 1)
            | ((names.len() as u32 - 1) << 7)
            | (wide[0] << 14)
            | (wide[1] << 19)
            | (wide[2] << 24)
            | (u32::from(long) << 29),
        cone: cone_bits(axis, cut),
        geometry: out.into(),
    }
}

/// The surface, ready to be drawn.
#[derive(Clone, Debug)]
pub struct Packed {
    pub words: Vec<u32>,
}

/// Where the nodes, the clusters and their geometry are among the words.
pub struct Parts {
    pub nodes: std::ops::Range<usize>,
    pub clusters: std::ops::Range<usize>,
    pub geometry: std::ops::Range<usize>,
}

impl Packed {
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

/// Everything in its place: a tree over the groups, the clusters, group after group, and their geometry.
pub fn assemble(mut groups: Vec<Vec<Cluster>>, step: f32, rounded: f32, textured: bool, given: usize) -> Packed {
    groups.retain(|held| !held.is_empty());
    let bounds = |held: &[Cluster]| held.iter().fold(Box3::NONE, |b, c| b.and(&c.bounds));
    let whole = groups.iter().fold(Box3::NONE, |b, held| b.and(&bounds(held)));
    let scale = whole.scale();
    // Those that are drawn from far come first; of a level, those that are near one another are.
    let mut order: Vec<(u32, u64, u32)> = groups
        .iter()
        .zip(0..)
        .map(|(held, g)| {
            let (center, _) = bounds(held).middle();
            let level = held.iter().map(|c| c.level).max().unwrap_or(0);
            (level, morton(center, whole.low, scale), g)
        })
        .collect();
    order.sort_unstable_by(|a, b| b.0.cmp(&a.0).then(a.1.cmp(&b.1)).then(a.2.cmp(&b.2)));
    // A leaf for each group, then nodes over them, one level of detail after the other, and one node over all.
    let mut nodes: Vec<Vec<Child>> = vec![Vec::new()];
    let mut roots = Vec::new();
    let mut first = 0;
    for same in order.chunk_by(|a, b| a.0 == b.0) {
        let mut leaves = Vec::with_capacity(same.len());
        for &(_, _, g) in same {
            // A leaf tells of sixteen at the most.
            for part in groups[g as usize].chunks(16) {
                leaves.push(Child {
                    bounds: bounds(part),
                    told: part[0].parent,
                    what: LEAF | ((part.len() as u32 - 1) << MANY) | first,
                });
                first += part.len() as u32;
            }
        }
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
    let many = first as usize;
    let mut leaf = vec![0; many];
    for (n, held) in nodes.iter().enumerate() {
        for (k, child) in held.iter().enumerate().filter(|(_, child)| child.what & LEAF != 0) {
            let first = (child.what & ((1 << MANY) - 1)) as usize;
            let many = ((child.what & !LEAF) >> MANY) as usize + 1;
            leaf[first..first + many].fill(((n * WIDE + k) * CHILD) as u32);
        }
    }
    let all = || groups.iter().flatten();
    let geometry: usize = all().map(|c| c.geometry.len()).sum();
    let children = nodes.len() * WIDE * CHILD;
    let clusters = HEAD + children;
    let mut words = Vec::with_capacity(clusters + many * CLUSTER + geometry);
    words.resize(HEAD, 0);
    words[..16].copy_from_slice(&[
        MAGIC,
        EDITION,
        HEAD as u32,
        nodes.len() as u32,
        clusters as u32,
        many as u32,
        (clusters + many * CLUSTER) as u32,
        geometry as u32,
        step.to_bits(),
        rounded.to_bits(),
        if textured { UV_STEP.to_bits() } else { 0 },
        deep,
        1 + all().map(|c| c.level).max().unwrap_or(0),
        given as u32,
        all().map(|c| (c.how & 127) + 1).sum(),
        1 + u32::from(all().map(|c| c.material).max().unwrap_or(0)),
    ]);
    let (center, half) = whole.middle();
    let radius = half.iter().map(|x| x * x).sum::<f32>().sqrt().next_up();
    words[16..19].copy_from_slice(&center.map(f32::to_bits));
    words[19] = radius.to_bits();
    words[20..23].copy_from_slice(&half.map(f32::to_bits));
    for held in &nodes {
        for child in held {
            child.write(&mut words);
        }
        // A child that is not there is worth no look, from wherever.
        words.extend(std::iter::repeat_n(0, (WIDE - held.len()) * CHILD));
    }
    let mut offset = 0;
    for (cluster, leaf) in order.iter().flat_map(|&(_, _, g)| &groups[g as usize]).zip(leaf) {
        let (center, half) = cluster.bounds.middle();
        words.extend(center.map(f32::to_bits));
        words.push(cluster.own.error.to_bits());
        words.extend(half.map(f32::to_bits));
        words.push(offset);
        words.extend(cluster.own.sphere.center.map(f32::to_bits));
        words.push(cluster.own.sphere.radius.to_bits());
        words.extend([
            cluster.how,
            cluster.cone,
            u32::from(cluster.material) | (cluster.level << 16),
            leaf,
        ]);
        offset += cluster.geometry.len() as u32;
    }
    // What is written is let go: it is never held twice.
    for &(_, _, g) in &order {
        for cluster in std::mem::take(&mut groups[g as usize]) {
            words.extend_from_slice(&cluster.geometry);
        }
    }
    Packed { words }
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
