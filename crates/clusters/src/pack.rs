//! What is drawn, as it is told to a graphics processor: numbers of 32 bits that are loaded as they stand, whoever loads them.
//! `docs/virtual-geometry.md` says what each is.
use crate::cluster::{Table, morton};
use crate::cook::Told;
use crate::geometry::{Box3, P, Sphere, Tint, cross, dot, sub, unit};
use crate::skin::Skin;
use crate::weld::FACETS;
use std::collections::BTreeMap;

/// `CLUS`, and the edition of what follows. Whatever is read together lies on a line of four numbers: a graphics processor reads four in the time of
/// one, and most of what a picture costs is reading.
pub const MAGIC: u32 = u32::from_le_bytes(*b"CLUS");
pub const EDITION: u32 = 3;
/// How many children a node has.
pub const WIDE: usize = 8;
/// In numbers of 32 bits: what stands before all, a child of a node, and what is known of a cluster.
pub const HEAD: usize = 32;
pub const CHILD: usize = 12;
pub const CLUSTER: usize = 20;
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
    fn write(&self, step: f32, out: &mut Vec<u32>) {
        let (center, half) = self.bounds.middle();
        out.extend(center.map(f32::to_bits));
        out.push(off(&self.told, step));
        out.extend(half.map(f32::to_bits));
        out.push(self.what);
        out.extend(self.told.sphere.center.map(f32::to_bits));
        out.push(self.told.sphere.radius.to_bits());
    }
}

/// Both errors of something in one word, in steps of the grid: the exponent and eleven bits of the fraction of a number of 32, from
/// a quarter of a step on, rounded up. Nought is nought, and all ones are further than anything.
fn off(told: &Told, step: f32) -> u32 {
    let short = |x: f32| {
        if x == 0. {
            return 0;
        }
        if x == f32::INFINITY {
            return 0xffff;
        }
        let bits = (x / step).max(0.25).to_bits();
        ((bits.div_ceil(1 << 12)) - (125 << 11)).clamp(1, 0xfffe)
    };
    short(told.far) | (short(told.lit) << 16)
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

/// A way across a normal, that whoever has the normal finds too; and how far another one is turned from it around that normal, in 65,536ths
/// of a whole turn.
fn aside(n: P) -> P {
    unit(if n[0].abs() < 0.5 {
        [0., -n[2], n[1]]
    } else {
        [-n[1], n[0], 0.]
    })
}
fn turn(n: P, way: P) -> u32 {
    let side = aside(n);
    let angle = dot(way, cross(n, side)).atan2(dot(way, side)) / std::f32::consts::TAU;
    (angle * 65536.).round() as i32 as u32 & 0xffff
}

/// The directions that the triangles of a cluster face: around which, and from how much of it on none is seen.
fn cone(normals: &[P]) -> (P, f32) {
    let axis = unit(
        normals
            .iter()
            .fold([0.; 3], |s, n| [0, 1, 2].map(|k| s[k] + n[k])),
    );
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
    /// How many times its steps in the picture are doubled, and how many of its vertices no triangle begins with.
    coarser: u32,
    unled: u32,
    /// Where its vertices are in the picture: the least of them, in its steps.
    uv_low: [i32; 2],
    /// Of what bends, on how many bones it hangs, and with the highest bit that each of its triangles is seen as it is, flat.
    hangs: u32,
    /// Between which two tints those of its vertices lie, if there are any.
    tinted: u32,
    geometry: Box<[u32]>,
    /// Of what bends, which bones carry some of it, and where at rest that is.
    bones: Vec<(u16, Box3)>,
}

/// The finest that a picture of 4096 across needs: a quarter of its points. A cluster over which it is repeated many times has
/// steps that are twice as long, or four times, and so on.
const UV_STEP: f32 = 1. / 16384.;
const UV_BITS: u32 = 17;

/// The vertices of a cluster and its triangles, in an order where triangle `k` begins with vertex `k`, as far as there is one for
/// each: a corner that several triangles have is then named by one of them, which is all that a drawing needs to work it out
/// once. What comes last is how many vertices no triangle begins with; those come last.
fn led(triangles: &[[u32; 3]]) -> (Vec<u32>, Vec<[u8; 3]>, u32) {
    let mut names: Vec<u32> = Vec::with_capacity(128);
    let mut known: Table<u32, u8> = Table::default();
    let local: Vec<[u8; 3]> = triangles
        .iter()
        .map(|corners| {
            corners.map(|v| {
                *known.entry(v).or_insert_with(|| {
                    names.push(v);
                    names.len() as u8 - 1
                })
            })
        })
        .collect();
    let mut around = vec![Vec::new(); names.len()];
    for (t, corners) in local.iter().enumerate() {
        for &v in corners {
            around[usize::from(v)].push(t as u8);
        }
    }
    // Who begins each triangle. One that finds all of its own taken asks those that took them to begin another.
    const NOBODY: u8 = u8::MAX;
    fn settle(v: u8, around: &[Vec<u8>], first: &mut [u8], asked: &mut [bool]) -> bool {
        for &t in &around[usize::from(v)] {
            if first[usize::from(t)] == NOBODY {
                first[usize::from(t)] = v;
                return true;
            }
        }
        for &t in &around[usize::from(v)] {
            let t = usize::from(t);
            if !std::mem::replace(&mut asked[t], true) && settle(first[t], around, first, asked) {
                first[t] = v;
                return true;
            }
        }
        false
    }
    let mut first = vec![NOBODY; local.len()];
    let mut last = Vec::new();
    for v in 0..names.len() as u8 {
        if !settle(v, &around, &mut first, &mut vec![false; local.len()]) {
            last.push(v);
        }
    }
    let mut order: Vec<usize> = (0..local.len()).filter(|&t| first[t] != NOBODY).collect();
    let mut to = vec![0; names.len()];
    for (k, &t) in order.iter().enumerate() {
        to[usize::from(first[t])] = k as u8;
    }
    for (k, &v) in last.iter().enumerate() {
        to[usize::from(v)] = (order.len() + k) as u8;
    }
    order.extend((0..local.len()).filter(|&t| first[t] == NOBODY));
    let own = order
        .iter()
        .map(|&t| {
            let corners = local[t].map(|v| to[usize::from(v)]);
            // Turned, not turned over.
            let from = local[t].iter().position(|&v| v == first[t]).unwrap_or(0);
            [0, 1, 2].map(|k| corners[(from + k) % 3])
        })
        .collect();
    let mut out = vec![0; names.len()];
    for (v, &name) in names.iter().enumerate() {
        out[usize::from(to[v])] = name;
    }
    (out, own, last.len() as u32)
}

/// The triangles of a cluster in an order where eight that follow one another lie as close together as can be: whoever looks for what a straight way meets first looks at
/// the box around eight of them, and at these only if it goes through that. Halves again and again, across the side where the two boxes come out the smallest.
fn by_eight(triangles: &[[P; 3]]) -> Vec<u8> {
    fn size(triangles: &[[P; 3]], some: &[u8]) -> f32 {
        let all = some.iter().flat_map(|&t| triangles[usize::from(t)]);
        let (_, [x, y, z]) = all.fold(Box3::NONE, |held, p| held.point(p)).middle();
        (x * y + y * z + z * x) * some.len() as f32
    }
    fn halve(triangles: &[[P; 3]], some: &mut [u8]) {
        if some.len() <= 8 {
            return;
        }
        let half = some.len().div_ceil(8).div_ceil(2) * 8;
        let sort = |some: &mut [u8], k: usize| {
            let at = |t: u8| triangles[usize::from(t)].iter().map(|p| p[k]).sum::<f32>();
            some.sort_unstable_by(|&a, &b| at(a).total_cmp(&at(b)).then(a.cmp(&b)));
        };
        let whole = |some: &mut [u8], k: usize| {
            sort(some, k);
            let (a, b) = some.split_at(half);
            size(triangles, a) + size(triangles, b)
        };
        let sizes = [0, 1, 2].map(|k| whole(some, k));
        let best = (1..3).fold(0, |best, k| if sizes[k] < sizes[best] { k } else { best });
        sort(some, best);
        let (a, b) = some.split_at_mut(half);
        halve(triangles, a);
        halve(triangles, b);
    }
    let mut out: Vec<u8> = (0..triangles.len() as u8).collect();
    halve(triangles, &mut out);
    out
}

/// What a cluster is told of a vertex: where it is, how it is lit, where it is in its picture and which way that goes there, and what carries
/// it, if it bends.
pub type Vertex = (P, P, [f32; 2], P, Option<Skin>, Option<Tint>);

/// How many bits a place may take that shares two numbers with its look, or four; one that takes more goes on in four of its own.
const SHORT: u32 = 34;
const LONG: u32 = 48;
/// How many bits the parts of a tint have in the two that those of a cluster lie between; and how many tell where each lies between those.
const ENDS: [u32; 4] = [5, 4, 4, 3];
const PARTS: [u32; 4] = [5, 5, 3, 3];
/// Between which two tints those of a cluster lie, by the roots of their parts, the darker told finer: the lower one in the lower half.
fn between(tints: impl Iterator<Item = Tint>) -> u32 {
    let (mut low, mut high) = (ENDS.map(|b| (1_u32 << b) - 1), [1_u32; 4]);
    for own in tints {
        for k in 0..4 {
            let x = own[k].clamp(0., 1.).sqrt() * ((1 << ENDS[k]) - 1) as f32;
            low[k] = low[k].min(x.floor() as u32);
            high[k] = high[k].max(x.ceil() as u32);
        }
    }
    let told = |c: [u32; 4]| (0..4).rev().fold(0, |told, k| (told << ENDS[k]) | c[k]);
    told(low) | (told(high) << 16)
}
/// A tint in 16 bits: how far each of its parts lies from the one to the other.
fn tint(own: Tint, between: u32) -> u32 {
    let (mut told, mut at, mut to) = (0, 0, 0);
    for k in 0..4 {
        let most = (1_u32 << ENDS[k]) - 1;
        let end = |half: u32| ((between >> (half + at)) & most) as f32 / most as f32;
        let (low, high) = (end(0), end(16));
        let far = (own[k].clamp(0., 1.).sqrt() - low) / (high - low).max(1e-3);
        told |= ((far.clamp(0., 1.) * ((1 << PARTS[k]) - 1) as f32).round() as u32) << to;
        (at, to) = (at + ENDS[k], to + PARTS[k]);
    }
    told
}

/// The vertices of a cluster and its corners, one after the other, and what carries them, if it bends.
pub fn tell(
    triangles: &[[u32; 3]],
    vertex: impl Fn(u32) -> Vertex,
    step: f32,
    textured: bool,
    (own, parent, level, material): (Told, Told, u32, u16),
) -> Cluster {
    let (names, local, unled) = led(triangles);
    let told: Vec<_> = names.iter().map(|&v| vertex(v)).collect();
    let bounds = told.iter().fold(Box3::NONE, |held, v| held.point(v.0));
    let place = |p: P| [0, 1, 2].map(|k| ((p[k] - bounds.low[k]) / step).round() as u32);
    let wide = place(bounds.high).map(bits);
    let all: u32 = wide.iter().sum();
    // How much of its colour there is at each vertex, where a picture that is told its way has nothing to say.
    let laid = textured && told.iter().all(|v| v.3 != [0.; 3]);
    let tinted = if !laid && told.iter().any(|v| v.5.is_some_and(|t| t != [1.; 4])) {
        between(told.iter().map(|v| v.5.unwrap_or([1.; 4])))
    } else {
        0
    };
    let long = textured || tinted != 0 || all > SHORT;
    let mut out = Vec::with_capacity(5 * names.len() + triangles.len() + 8);
    let (mut low, mut coarser) = ([0; 2], 0);
    let uv = |v: [f32; 2], coarser: u32| {
        v.map(|x| (x / (UV_STEP * (1_u32 << coarser) as f32)).round() as i32)
    };
    if textured {
        loop {
            let (least, most) = told.iter().fold(([i32::MAX; 2], [i32::MIN; 2]), |m, v| {
                let t = uv(v.2, coarser);
                (
                    [m.0[0].min(t[0]), m.0[1].min(t[1])],
                    [m.1[0].max(t[0]), m.1[1].max(t[1])],
                )
            });
            low = least;
            let across = (0..2).fold(0, |m, k| m.max(most[k].saturating_sub(least[k])));
            if across >> UV_BITS == 0 || coarser == 15 {
                break;
            }
            coarser += 1;
        }
    }
    for v in &told {
        let p = place(v.0).map(u64::from);
        let spot = p[0] | (p[1] << wide[0]) | (p[2] << (wide[0] + wide[1]));
        let agree = (v.1.iter().map(|x| x * x).sum::<f32>().sqrt().min(1.) * 255.).round() as u32;
        let look = fold(v.1);
        out.push(spot as u32);
        if !long {
            out.push((spot >> 32) as u32 | (look << 2) | (agree << 24));
            continue;
        }
        // Which way the picture goes there lies between where that is and how it is lit.
        let way = if laid {
            turn(unfold(look), v.3)
        } else if tinted != 0 {
            tint(v.5.unwrap_or([1.; 4]), tinted)
        } else {
            0
        };
        out.push(((spot >> 32) & 0xffff) as u32 | (way << 16));
        let more = if textured {
            let t = uv(v.2, coarser);
            let [a, b] = [0, 1].map(|k| {
                let off = t[k].wrapping_sub(low[k]) as u32;
                u64::from(off.min((1 << UV_BITS) - 1))
            });
            (a << 22) | (b << (22 + UV_BITS))
        } else {
            0
        };
        let look = u64::from(look) | more | (u64::from(agree) << 56);
        out.extend([look as u32, (look >> 32) as u32]);
        if all > LONG {
            out.extend([(spot >> LONG) as u32, 0, 0, 0]);
        }
    }
    let line = |out: &mut Vec<u32>| out.resize(out.len().next_multiple_of(4), 0);
    line(&mut out);
    let spots: Vec<[P; 3]> = (local.iter())
        .map(|corners| corners.map(|v| told[usize::from(v)].0))
        .collect();
    let by_eight = by_eight(&spots);
    out.extend(
        (local.iter().zip(&by_eight)).map(|(&[a, b, c], &k)| u32::from_le_bytes([a, b, c, k])),
    );
    line(&mut out);
    // What carries each vertex: four bones, two to a word, and how much of it each.
    let bent = told.iter().all(|v| v.4.is_some());
    let mut bones: BTreeMap<u16, Box3> = BTreeMap::new();
    if bent {
        for (skin, at) in told.iter().filter_map(|v| Some((v.4?, v.0))) {
            let [a, b, c, d] = skin.bones.map(u32::from);
            out.extend([
                a | (b << 16),
                c | (d << 16),
                u32::from_le_bytes(skin.weights),
                0,
            ]);
            for (bone, _) in skin.held() {
                let own = bones.entry(bone).or_insert(Box3::NONE);
                *own = own.point(at);
            }
        }
    }
    // Where what each of them carries is at rest: a cluster is within all that these boxes become, wherever its bones go. And whether each of its
    // triangles is seen as it is: coarser levels are lit as the mean of theirs.
    let facets = bent && level == 0 && material & FACETS != 0;
    for (bone, own) in &bones {
        let (center, half) = own.middle();
        out.extend(center.map(f32::to_bits));
        out.push(u32::from(*bone));
        out.extend(half.map(f32::to_bits));
        out.push(0);
    }
    let faces: Vec<P> = (spots.iter())
        .map(|&[a, b, c]| unit(cross(sub(b, a), sub(c, a))))
        .collect();
    // The faces of what bends go every way.
    let (axis, cut) = if bent { ([0.; 3], 1.) } else { cone(&faces) };
    Cluster {
        bounds,
        own,
        parent,
        level,
        material: material & !FACETS,
        how: (triangles.len() as u32 - 1)
            | ((names.len() as u32 - 1) << 7)
            | (wide[0] << 14)
            | (wide[1] << 19)
            | (wide[2] << 24)
            | (u32::from(long) << 29)
            | (u32::from(laid) << 30)
            | (u32::from(bent) << 31),
        cone: cone_bits(axis, cut),
        coarser,
        unled,
        uv_low: low,
        hangs: bones.len() as u32 | u32::from(facets) << 31,
        tinted,
        geometry: out.into(),
        bones: bones.into_iter().collect(),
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

/// Everything in its place: a tree over the groups, the clusters, group after group, and their geometry; and of a surface that bends, where
/// what each of its bones carries is at rest.
pub fn assemble(
    mut groups: Vec<Vec<Cluster>>,
    step: f32,
    rounded: f32,
    (textured, closed): (bool, bool),
    given: usize,
    bones: u32,
) -> Packed {
    groups.retain(|held| !held.is_empty());
    let bounds = |held: &[Cluster]| held.iter().fold(Box3::NONE, |b, c| b.and(&c.bounds));
    let whole = groups
        .iter()
        .fold(Box3::NONE, |b, held| b.and(&bounds(held)));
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
            .map(|some| {
                if some.len() == 1 {
                    some[0]
                } else {
                    node(some.to_vec(), &mut nodes)
                }
            })
            .collect();
    }
    nodes[0] = roots;
    let deep = depth(&nodes, 0);
    // Where it is said what would take the place of each cluster: in the leaf that has it.
    let many = first as usize;
    let mut leaf = vec![0; many];
    for (n, held) in nodes.iter().enumerate() {
        for (k, child) in held
            .iter()
            .enumerate()
            .filter(|(_, child)| child.what & LEAF != 0)
        {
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
    words[23] = u32::from(closed);
    words[24] = bones;
    words[25] = if bones > 0 {
        (clusters + many * CLUSTER + geometry) as u32
    } else {
        0
    };
    let mut carried = vec![Box3::NONE; bones as usize];
    for (bone, own) in all().flat_map(|c| &c.bones) {
        let held = &mut carried[usize::from(*bone)];
        *held = held.and(own);
    }
    for held in &nodes {
        for child in held {
            child.write(step, &mut words);
        }
        // A child that is not there is worth no look, from wherever.
        words.extend(std::iter::repeat_n(0, (WIDE - held.len()) * CHILD));
    }
    let mut offset = 0;
    for (cluster, leaf) in order
        .iter()
        .flat_map(|&(_, _, g)| &groups[g as usize])
        .zip(leaf)
    {
        let (center, half) = cluster.bounds.middle();
        words.extend(center.map(f32::to_bits));
        words.push(off(&cluster.own, step));
        words.extend(half.map(f32::to_bits));
        words.push(offset);
        words.extend(cluster.own.sphere.center.map(f32::to_bits));
        words.push(cluster.own.sphere.radius.to_bits());
        words.extend([
            cluster.how,
            cluster.cone,
            u32::from(cluster.material)
                | (cluster.level.min(31) << 16)
                | (cluster.coarser << 21)
                | (cluster.unled << 25),
            leaf,
        ]);
        words.extend(cluster.uv_low.map(|x| x as u32));
        words.extend([cluster.hangs, cluster.tinted]);
        offset += cluster.geometry.len() as u32;
    }
    // What is written is let go: it is never held twice.
    for &(_, _, g) in &order {
        for cluster in std::mem::take(&mut groups[g as usize]) {
            words.extend_from_slice(&cluster.geometry);
        }
    }
    for own in carried {
        // One that carries nothing is half as wide as less than nothing.
        let (center, half) = if own.low[0] <= own.high[0] {
            own.middle()
        } else {
            ([0.; 3], [-1.; 3])
        };
        words.extend(center.iter().chain(&half).map(|x| x.to_bits()));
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
    let far = held.iter().fold(0_f32, |m, c| m.max(c.told.far));
    let lit = held.iter().fold(0_f32, |m, c| m.max(c.told.lit));
    nodes.push(held);
    Child {
        bounds,
        told: Told { sphere, far, lit },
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
        let span = some
            .iter()
            .fold(Box3::NONE, |b, c| b.point(c.bounds.middle().0));
        let axis = (0..3)
            .max_by(|&a, &b| (span.high[a] - span.low[a]).total_cmp(&(span.high[b] - span.low[b])))
            .unwrap_or(0);
        let half = ((to - from).div_ceil(2))
            .next_multiple_of(WIDE)
            .min(to - from - 1);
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
