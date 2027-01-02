//! A surface as it is given, made fit to be worked on: every place on a grid, vertices that are the same told once, those that
//! stand at one place known, and triangles without an area gone.
use crate::cluster::Mix;
use crate::geometry::{P, Tint, cross, length, sub, unit};
use crate::skin::{Bone, Skin};
use std::collections::HashMap;
use std::hash::Hasher;

/// A surface as it is given: everything but the positions and the triangles may be left out.
#[derive(Clone, Copy, Debug, Default)]
pub struct Source<'a> {
    pub positions: &'a [P],
    pub normals: &'a [P],
    pub uvs: &'a [[f32; 2]],
    /// Which way its pictures go at a vertex, from their left to their right, for bumps that were made for it: else that goes by the
    /// triangles.
    pub tangents: &'a [P],
    /// What lies over its matter at a vertex, dirt, soot, water or paint: how much of its red, its green and its blue is left, then how much of its
    /// roughness, from none to all. A surface that is told which way its pictures go has none.
    pub tints: &'a [Tint],
    pub triangles: &'a [[u32; 3]],
    /// What each triangle is made of; and `FACETS` more where it is seen as it is.
    pub materials: &'a [u16],
    /// Of a surface that bends, what carries each vertex; and poses that its bones take, all with the same bones: how far a level is from
    /// what was given is measured in each of them, and not only as it is at rest.
    pub skins: &'a [Skin],
    pub poses: &'a [Vec<Bone>],
}

/// Added to the number of a matter: a triangle of it is seen as it is, flat, wherever the bones have it that its corners hang on. Of what does not bend
/// the normals of its corners say so by themselves.
pub const FACETS: u16 = 1 << 15;

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Refused {
    /// A triangle that names a vertex that is not there.
    Corner(usize),
    /// A number that is not one.
    NotANumber(usize),
    /// One list is not as long as the other.
    Length(&'static str),
    /// Nothing to draw.
    Empty,
    /// A grid that is no length.
    Step,
    /// A vertex that hangs on a bone that a pose does not have.
    Bone(usize),
}
impl std::fmt::Display for Refused {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Corner(t) => write!(f, "triangle {t} names a vertex that is not there"),
            Self::NotANumber(v) => write!(f, "vertex {v} is not made of finite numbers"),
            Self::Length(of) => write!(f, "there are not as many {of} as there should be"),
            Self::Empty => write!(f, "there is no triangle that has an area"),
            Self::Step => write!(f, "the step of the grid is not a length"),
            Self::Bone(v) => write!(f, "vertex {v} hangs on a bone that is not there"),
        }
    }
}
impl std::error::Error for Refused {}

/// Vertices, by what is known of them.
#[derive(Clone, Debug, Default)]
pub struct Vertices {
    pub positions: Vec<P>,
    /// The mean of the normals of what each stands for, as long as it is: shorter than one where they do not agree.
    pub normals: Vec<P>,
    /// How much of the surface that is.
    pub areas: Vec<f32>,
    pub uvs: Vec<[f32; 2]>,
    /// Which way its pictures go there, as the normals are, or nothing for all of them.
    pub tangents: Vec<P>,
    /// What lies over them, or nothing for all of them.
    pub tints: Vec<Tint>,
    /// The first vertex that stands where each does.
    pub place: Vec<u32>,
    /// What the triangles are made of that have it: it is of one matter only.
    pub materials: Vec<u16>,
    /// What carries it, or nothing for all of them.
    pub skins: Vec<Skin>,
}

impl Vertices {
    fn with_room(many: usize) -> Self {
        Self {
            positions: Vec::with_capacity(many),
            normals: Vec::with_capacity(many),
            areas: Vec::with_capacity(many),
            uvs: Vec::with_capacity(many),
            tangents: Vec::new(),
            tints: Vec::new(),
            place: Vec::with_capacity(many),
            materials: Vec::with_capacity(many),
            skins: Vec::new(),
        }
    }
    /// Room for as many more, and no more than that.
    pub fn reserve(&mut self, many: usize) {
        self.positions.reserve_exact(many);
        self.normals.reserve_exact(many);
        self.areas.reserve_exact(many);
        self.uvs.reserve_exact(many);
        if !self.tangents.is_empty() {
            self.tangents.reserve_exact(many);
        }
        if !self.tints.is_empty() {
            self.tints.reserve_exact(many);
        }
        self.place.reserve_exact(many);
        self.materials.reserve_exact(many);
        if !self.skins.is_empty() {
            self.skins.reserve_exact(many);
        }
    }
}

pub struct Welded {
    pub vertices: Vertices,
    pub triangles: Vec<[u32; 3]>,
    /// Every place is a whole number of these, a power of two; and the furthest that this has put a vertex.
    pub step: f32,
    pub rounded: f32,
}

/// The grid: fine enough for the edges that the source has, and no finer than numbers of 24 bits can tell.
pub(crate) fn grid(source: &Source<'_>, asked: f32) -> Result<f32, Refused> {
    if !asked.is_finite() || asked < 0. {
        return Err(Refused::Step);
    }
    let (mut low, mut high, mut most) = ([f32::INFINITY; 3], [f32::NEG_INFINITY; 3], 0_f32);
    let mut edges = 0_f64;
    for corners in source.triangles {
        let [a, b, c] = corners.map(|v| source.positions[v as usize]);
        for p in [a, b, c] {
            for k in 0..3 {
                low[k] = low[k].min(p[k]);
                high[k] = high[k].max(p[k]);
                most = most.max(p[k].abs());
            }
        }
        edges += f64::from(length(sub(b, a)) + length(sub(c, b)) + length(sub(a, c)));
    }
    let across = (0..3).fold(0_f32, |m, k| m.max(high[k] - low[k]));
    if across.partial_cmp(&0.) != Some(std::cmp::Ordering::Greater) || !across.is_finite() {
        return Err(Refused::Empty);
    }
    let mean = (edges / (3 * source.triangles.len()) as f64) as f32;
    // What has few triangles is looked at from as near as what has many: its corners are put no further off than one part in sixteen
    // thousand of the whole.
    let asked = if asked > 0. {
        asked
    } else {
        (mean / 32.).min(across / 8192.)
    };
    let least = (across / (1 << 20) as f32).max(most / (1 << 22) as f32);
    // Down to a power of two, but not under the least, which goes up to one.
    let down = |x: f32| f32::from_bits(x.max(f32::MIN_POSITIVE).to_bits() & 0x7f80_0000);
    let floor = down(least);
    Ok(down(asked).max(if floor < least { floor * 2. } else { floor }))
}

pub fn weld(source: &Source<'_>, asked: f32) -> Result<Welded, Refused> {
    let many = source.positions.len();
    for (list, of) in [
        (source.normals.len(), "normals"),
        (source.uvs.len(), "texture coordinates"),
        (source.tangents.len(), "tangents"),
        (source.tints.len(), "tints"),
        (source.skins.len(), "skins"),
    ] {
        if list != 0 && list != many {
            return Err(Refused::Length(of));
        }
    }
    if !source.materials.is_empty() && source.materials.len() != source.triangles.len() {
        return Err(Refused::Length("materials"));
    }
    if let Some(t) = source
        .triangles
        .iter()
        .position(|t| t.iter().any(|&c| c as usize >= many))
    {
        return Err(Refused::Corner(t));
    }
    let finite = |v: &[f32]| v.iter().all(|x| x.is_finite());
    if let Some(v) = (0..many).find(|&v| {
        !finite(&source.positions[v])
            || source.normals.get(v).is_some_and(|n| !finite(n))
            || source.uvs.get(v).is_some_and(|u| !finite(u))
            || source.tangents.get(v).is_some_and(|t| !finite(t))
            || source
                .tints
                .get(v)
                .is_some_and(|t| t.iter().any(|x| !x.is_finite()))
    }) {
        return Err(Refused::NotANumber(v));
    }
    if source.triangles.is_empty() {
        return Err(Refused::Empty);
    }
    if let Some(first) = source.poses.first() {
        if source.poses.iter().any(|pose| pose.len() != first.len()) {
            return Err(Refused::Length("bones"));
        }
        let there = |skin: &Skin| skin.held().all(|(bone, _)| usize::from(bone) < first.len());
        if let Some(v) = source.skins.iter().position(|skin| !there(skin)) {
            return Err(Refused::Bone(v));
        }
    }
    let step = grid(source, asked)?;
    let mut rounded = 0_f32;
    let positions: Vec<P> = source
        .positions
        .iter()
        .map(|&p| {
            // −0 is where 0 is.
            let q = p.map(|x| (x / step).round() * step + 0.);
            rounded = rounded.max(length(sub(q, p)));
            q
        })
        .collect();
    // Two that bones carry elsewhere are not at one place, however near they are at rest.
    let skin = |v: u32| source.skins.get(v as usize).copied().unwrap_or_default();
    let bits = |v: u32| (positions[v as usize].map(f32::to_bits), skin(v));
    // Those of one place side by side, by a number that they have in common; others may have it too.
    let mut order: Vec<(u64, u32)> = (0..many as u32)
        .map(|v| {
            let mut mix = Mix::default();
            let (at, skin) = bits(v);
            at.into_iter().for_each(|x| mix.write_u32(x));
            let [a, b, c, d] = skin.bones.map(u32::from);
            if !source.skins.is_empty() {
                [
                    a | (b << 16),
                    c | (d << 16),
                    u32::from_le_bytes(skin.weights),
                ]
                .into_iter()
                .for_each(|x| mix.write_u32(x));
            }
            (mix.finish(), v)
        })
        .collect();
    order.sort_unstable();
    let mut spot = vec![u32::MAX; many];
    for same in order.chunk_by(|a, b| a.0 == b.0) {
        for (k, &(_, v)) in same.iter().enumerate() {
            let first = same[..k].iter().find(|&&(_, w)| bits(w) == bits(v));
            spot[v as usize] = first.map_or(v, |&(_, w)| spot[w as usize]);
        }
    }
    let made: Vec<P>;
    let normals = if source.normals.is_empty() {
        made = shade(source, &spot);
        &made
    } else {
        source.normals
    };
    // Of those, the ones that are lit alike and are at one place of their picture are the same.
    let look = |v: u32| {
        let n = unit(normals[v as usize]).map(|x| (x + 0.).to_bits());
        let uv = source.uvs.get(v as usize).copied().unwrap_or([0.; 2]);
        let way = source.tangents.get(v as usize).copied().unwrap_or([0.; 3]);
        let bits = |x: f32| (x + 0.).to_bits();
        let tint = source.tints.get(v as usize).copied().unwrap_or_default();
        (n, uv.map(bits), unit(way).map(bits), tint.map(bits))
    };
    let mut same = spot.clone();
    for held in order
        .chunk_by(|a, b| a.0 == b.0)
        .filter(|held| held.len() > 1)
    {
        for (k, &(_, v)) in held.iter().enumerate() {
            let first = held[..k]
                .iter()
                .find(|&&(_, w)| spot[w as usize] == spot[v as usize] && look(w) == look(v));
            same[v as usize] = first.map_or(v, |&(_, w)| same[w as usize]);
        }
    }
    drop(order);
    let mut out = Vertices::with_room(same.iter().zip(0..).filter(|&(&s, v)| s == v).count());
    let mut triangles = Vec::with_capacity(source.triangles.len());
    // The name that a vertex has for the first matter that asked for it, and those that it has for others.
    let mut names = vec![(u32::MAX, 0_u16); many];
    let mut others: HashMap<(u32, u16), u32> = HashMap::new();
    let mut home = vec![u32::MAX; many];
    for (t, corners) in source.triangles.iter().enumerate() {
        let at = corners.map(|c| spot[c as usize]);
        if at[0] == at[1] || at[1] == at[2] || at[2] == at[0] {
            continue;
        }
        let [a, b, c] = at.map(|c| positions[c as usize]);
        let across = cross(sub(b, a), sub(c, a));
        if across == [0.; 3] {
            continue;
        }
        let material = source.materials.get(t).copied().unwrap_or(0);
        let named = corners.map(|c| {
            let c = same[c as usize];
            let mut new = || {
                let name = out.positions.len() as u32;
                let here = spot[c as usize] as usize;
                out.positions.push(positions[here]);
                out.normals.push(unit(normals[c as usize]));
                out.areas.push(0.);
                out.uvs
                    .push(source.uvs.get(c as usize).copied().unwrap_or([0.; 2]));
                if let Some(way) = source.tangents.get(c as usize) {
                    out.tangents.push(unit(*way));
                }
                if let Some(tint) = source.tints.get(c as usize) {
                    out.tints.push(tint.map(|x| x.clamp(0., 1.)));
                }
                out.materials.push(material);
                if let Some(skin) = source.skins.get(c as usize) {
                    out.skins.push(*skin);
                }
                if home[here] == u32::MAX {
                    home[here] = name;
                }
                out.place.push(home[here]);
                name
            };
            let known = &mut names[c as usize];
            if known.0 == u32::MAX {
                *known = (new(), material);
            }
            if known.1 == material {
                known.0
            } else {
                *others.entry((c, material)).or_insert_with(new)
            }
        });
        for v in named {
            out.areas[v as usize] += length(across) / 6.;
        }
        triangles.push(named);
    }
    if triangles.is_empty() {
        return Err(Refused::Empty);
    }
    Ok(Welded {
        vertices: out,
        triangles,
        step,
        rounded,
    })
}

/// Normals for a surface that came without: those of the triangles around, by their areas.
fn shade(source: &Source<'_>, spot: &[u32]) -> Vec<P> {
    let mut sum = vec![[0.; 3]; source.positions.len()];
    for corners in source.triangles {
        let [a, b, c] = corners.map(|c| source.positions[c as usize]);
        let n = cross(sub(b, a), sub(c, a));
        for &c in corners {
            let to: &mut P = &mut sum[spot[c as usize] as usize];
            for k in 0..3 {
                to[k] += n[k];
            }
        }
    }
    (0..sum.len())
        .map(|v| unit(sum[spot[v] as usize]))
        .collect()
}
