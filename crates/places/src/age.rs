//! What time does to stone, worked out rather than drawn. Water gets in between the stones of a vault, runs down whatever it meets and leaves its lime
//! where it dries; damp rises from the ground as high as the air lets it; the smoke of the torches goes up and stays under the vault; feet keep clean
//! and polish the ways between the doors. Each is an equation, solved on the surface itself: a stain begins, turns and ends where the stones make it,
//! under a ledge, behind a pillar, at a joint, and nobody has to say so.
//!
//! The surface is told by cells of a few centimetres, each with its neighbours. Then:
//!
//! - **water**: a film that keeps its volume. From the highest cell to the lowest, each hands what it has not lost to the air to those under it, the more the
//!   steeper; one that hangs over the void lets it drop on what lies below;
//! - **damp**: `D Δw = e w`, held at one where the ground is wet: what a stone draws up is what it gives to the air (Hall and Hoff, "Rising damp:
//!   capillary rise dynamics in walls", 2007). Each stone draws in its own way, so its front goes in steps from one to the next;
//! - **smoke**: near its flame a plume as wide as 0.12 of its height, thinner as the power −5/3 of it (Morton, Taylor and Turner, 1956), that leans on the
//!   wall beside it; then, in the air of the whole room, what drifts up, spreads, and is lost to the draughts and to the stone;
//! - **feet**: whoever goes from one door to all others spreads as a current does in a sheet, around the pillars: `Δφ = 0`, and there are as many steps
//!   as `|∇φ|`.

use crate::everywhere;
use crate::noise::{hash, smoothstep, unit};
use crate::shapes::{Mesh, STRIDE};
use glam::{Vec3, Vec4};
use std::collections::HashMap;
use std::hash::{BuildHasherDefault, Hasher};

/// How far apart the cells of the surface are, those of the air, and those of the ground that feet choose between, in metres.
/// (Those of the surface are as large as it is told: six centimetres are enough for the stain under a drop; those of the air five times as large.)
pub const PITCH: f32 = 0.06;
const WALK: f32 = 0.2;
/// How many cells, or vertices, are looked at in one go.
const PART: usize = 4096;

/// For keys that are numbers.
#[derive(Default, Clone, Copy)]
pub struct Fold(u64);
impl Hasher for Fold {
    fn finish(&self) -> u64 {
        self.0
    }
    fn write(&mut self, bytes: &[u8]) {
        for b in bytes {
            self.write_u64(u64::from(*b));
        }
    }
    fn write_u64(&mut self, n: u64) {
        self.0 = (self.0.rotate_left(23) ^ n).wrapping_mul(0x9E37_79B9_7F4A_7C15);
        self.0 ^= self.0 >> 29;
    }
}
type Fast<K, V> = HashMap<K, V, BuildHasherDefault<Fold>>;

/// What a place has gone through.
pub struct Past<'a> {
    pub seed: u32,
    /// The flames that have burnt there.
    pub fires: Vec<Vec3>,
    /// Where people come in and go out, or stop: x and z.
    pub doors: Vec<[f32; 2]>,
    /// A hole that rain falls through: its middle, and how wide.
    pub open: Option<([f32; 2], f32)>,
    pub floor: &'a (dyn Fn(Vec3) -> f32 + Sync),
    /// How wet the ground, or water that stands there, keeps a point (0 to 1): its place, then its normal.
    pub wet: &'a (dyn Fn(Vec3, Vec3) -> f32 + Sync),
    /// What clean stone sends back there, of what it did the day it was cut.
    pub clean: Vec3,
    /// How much water gets in through a square metre of vault, for what a square metre of stone gives back to the air.
    pub leaks: f32,
    /// Whether it gets in anywhere, and not by the joints of a masonry.
    pub rock: bool,
}

/// A piece of the surface.
#[derive(Debug, Clone, Copy)]
struct Cell {
    p: Vec3,
    n: Vec3,
    area: f32,
    /// Which stone it is of, by the weight of its vertices; and whether a joint goes through it.
    stone: u32,
    joint: bool,
}

/// What has happened to a cell: a number from 0 to 1 for each, but the smoke, that goes on.
#[derive(Debug, Clone, Copy, Default, PartialEq)]
pub struct Marks {
    /// The film of water that runs there.
    pub runs: f32,
    /// The lime that it left as it dried.
    pub lime: f32,
    /// How damp the stone is; and the salt where that ends.
    pub damp: f32,
    pub salt: f32,
    /// Water that stands on the ground.
    pub pool: f32,
    pub soot: f32,
    /// How many feet go there, and the dirt where none do.
    pub feet: f32,
    pub dirt: f32,
}
/// Current optical moisture, distinct from historical erosion and deposits.
/// The legacy variant retains the simulated equilibrium of ground, rain and leaks.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub enum CurrentMoisture {
    #[default]
    LegacyEquilibrium,
    /// A maintained dry surface: retain historical wear, without implying a
    /// current film or standing water from the historical climate.
    Dry,
}
impl Marks {
    /// How much of the stone is gone, in metres. Salt grows in its pores where damp ends, and breaks it grain by grain; feet hollow a floor; and where water runs
    /// it takes a little of the lime away.
    pub fn gone(&self) -> f32 {
        0.014 * self.salt * (1.0 - self.runs) + 0.007 * self.feet.powi(3) + 0.004 * self.runs
    }
    /// What is left of the colour of the stone, then of its roughness.
    pub fn tint(&self, clean: Vec3) -> Vec4 {
        self.tint_with_moisture(clean, CurrentMoisture::LegacyEquilibrium)
    }
    pub fn tint_with_moisture(&self, clean: Vec3, current: CurrentMoisture) -> Vec4 {
        let (damp, film, pool) = match current {
            CurrentMoisture::LegacyEquilibrium => (self.damp, self.runs, self.pool),
            CurrentMoisture::Dry => (0.0, 0.0, 0.0),
        };
        let one = Vec3::ONE;
        // (Lime and salt are as white as stone that has just been cut.)
        let mut c = clean * one.lerp(Vec3::new(0.50, 0.45, 0.38), self.dirt);
        c *= one.lerp(Vec3::new(0.52, 0.49, 0.44), damp);
        c = c.lerp(Vec3::new(0.9, 0.88, 0.83), 0.6 * self.salt);
        // (Where water runs for years, something lives on it, dark and a little green.)
        c *= one.lerp(Vec3::new(0.27, 0.275, 0.225), self.runs);
        c = c.lerp(Vec3::new(1.0, 0.99, 0.95), 0.75 * self.lime);
        c *= one.lerp(Vec3::new(0.55, 0.54, 0.52), pool);
        c *= (self.soot * Vec3::new(-1.0, -1.03, -1.1)).exp();
        let left =
            (1.0 - 0.2 * damp) * (1.0 - 0.55 * film) * (1.0 - 0.42 * self.feet * (1.0 - self.dirt));
        c.extend(left + (0.13 - left) * pool)
    }
}

/// The surface of a place, by cells, from the highest to the lowest.
#[derive(Debug, Clone)]
pub struct Skin {
    pitch: f32,
    cells: Vec<Cell>,
    /// The cells by columns of the pitch, from the lowest of each to its highest: where the columns begin, how many there are along x and z, and where each begins.
    corner: [i32; 2],
    wide: [usize; 2],
    column: Vec<u32>,
    listed: Vec<(i32, u32)>,
    /// The neighbours of each, one list after the other.
    first: Vec<u32>,
    beside: Vec<u32>,
}

fn cube(p: Vec3, pitch: f32) -> [i32; 3] {
    (p / pitch).floor().as_ivec3().to_array()
}
fn key(c: [i32; 3]) -> u64 {
    c.iter()
        .fold(0, |k, x| (k << 21) | ((x + (1 << 20)) as u64 & 0x1F_FFFF))
}
/// Which of six ways it is turned the most.
fn side(n: Vec3) -> u64 {
    let a = n.abs();
    let k = if a.y >= a.x && a.y >= a.z {
        1
    } else if a.x >= a.z {
        0
    } else {
        2
    };
    2 * k as u64 + u64::from(n[k] < 0.0)
}
/// A number of a bell curve, from a hash.
fn bell(h: u32) -> f32 {
    let a = [1, 2, 3, 4].map(|k| unit(hash(h as i32, k, 0x6B)));
    (a.iter().sum::<f32>() - 2.0) * 1.732
}

impl Skin {
    pub fn new(meshes: &[&Mesh], pitch: f32) -> Self {
        // Points all over the triangles, nearer to one another than the cells are: in rows along their longest side.
        let mut points: Vec<(u64, Vec3, Vec3, f32, u32)> = Vec::new();
        for m in meshes {
            for t in m.indices.as_chunks::<3>().0 {
                let q = t.map(|i| m.place(i));
                let whole = (q[1] - q[0]).cross(q[2] - q[0]);
                let area = whole.length() / 2.0;
                if area < 1e-7 {
                    continue;
                }
                let told = Vec3::from_slice(&m.vertices[t[0] as usize * STRIDE + 3..]);
                let n = whole / (2.0 * area) * whole.dot(told).signum();
                let stone = m.vertices[t[0] as usize * STRIDE + 9].to_bits();
                let long = [0, 1, 2].map(|k| q[k].distance(q[(k + 1) % 3]));
                let k = (0..3).fold(0, |m, k| if long[k] > long[m] { k } else { m });
                let (a, b, c) = (q[k], q[(k + 1) % 3], q[(k + 2) % 3]);
                let of = |l: f32| (l / (0.7 * pitch)).ceil().max(1.0);
                let rows = of(2.0 * area / long[k]);
                for j in 0..rows as u32 {
                    let (from, v, to) = (
                        j as f32 / rows,
                        (j as f32 + 0.5) / rows,
                        (j as f32 + 1.0) / rows,
                    );
                    let many = of(long[k] * (1.0 - v));
                    let each = area * ((1.0 - from).powi(2) - (1.0 - to).powi(2)) / many;
                    for i in 0..many as u32 {
                        let p = a.lerp(b, (i as f32 + 0.5) / many * (1.0 - v)) + (c - a) * v;
                        points.push((key(cube(p, pitch)) << 1 ^ side(n) << 60, p, n, each, stone));
                    }
                }
            }
        }
        points.sort_unstable_by_key(|p| p.0);
        let mut cells: Vec<Cell> = Vec::new();
        for l in points.chunk_by(|a, b| a.0 == b.0) {
            let area: f32 = l.iter().map(|p| p.3).sum();
            // (A corner that only just comes into a cube is told by those beside it.)
            if area < 0.04 * pitch * pitch {
                continue;
            }
            let largest = l
                .iter()
                .max_by(|a, b| a.3.total_cmp(&b.3))
                .map_or(0, |p| p.4);
            cells.push(Cell {
                p: l.iter().map(|p| p.1 * p.3).sum::<Vec3>() / area,
                n: l.iter()
                    .map(|p| p.2 * p.3)
                    .sum::<Vec3>()
                    .normalize_or(Vec3::Y),
                area,
                stone: largest,
                joint: l
                    .iter()
                    .filter(|p| f32::from_bits(p.4) < -0.5)
                    .map(|p| p.3)
                    .sum::<f32>()
                    > 0.08 * area,
            });
        }
        drop(points);
        cells.sort_by(|a, b| {
            (b.p.y.total_cmp(&a.p.y))
                .then(a.p.x.total_cmp(&b.p.x))
                .then(a.p.z.total_cmp(&b.p.z))
        });
        let of = cells.iter().map(|c| cube(c.p, pitch));
        let (low, high) = of
            .clone()
            .fold(([i32::MAX; 2], [i32::MIN; 2]), |(l, h), [x, _, z]| {
                ([l[0].min(x), l[1].min(z)], [h[0].max(x), h[1].max(z)])
            });
        let wide = [0, 1].map(|k| (high[k].saturating_sub(low[k]).max(0) + 1) as usize);
        let at = |[x, _, z]: [i32; 3]| (x - low[0]) as usize * wide[1] + (z - low[1]) as usize;
        let mut column = vec![0_u32; wide[0] * wide[1] + 1];
        of.clone().for_each(|c| column[at(c) + 1] += 1);
        for k in 1..column.len() {
            column[k] += column[k - 1];
        }
        let mut next = column.clone();
        let mut listed = vec![(0, 0); cells.len()];
        // (They come from the highest to the lowest: taken backward, each column goes up.)
        for (i, c) in of.enumerate().rev() {
            let k = at(c);
            listed[next[k] as usize] = (c[1], i as u32);
            next[k] += 1;
        }
        let mut s = Skin {
            pitch,
            cells,
            corner: low,
            wide,
            column,
            listed,
            first: vec![0],
            beside: Vec::new(),
        };
        let all: Vec<usize> = (0..s.cells.len()).step_by(PART).collect();
        let near = everywhere(&all, |from| {
            let (mut many, mut near) = (Vec::with_capacity(PART), Vec::with_capacity(9 * PART));
            for i in *from..(from + PART).min(s.cells.len()) {
                let (own, before) = (s.cells[i], near.len());
                s.around(own.p, |j, c| {
                    let d2 = c.p.distance_squared(own.p);
                    if j as usize != i
                        && c.n.dot(own.n) > -0.3
                        && d2 < (1.7 * pitch) * (1.7 * pitch)
                    {
                        near.push(j);
                    }
                });
                many.push((near.len() - before) as u32);
            }
            (many, near)
        });
        for (many, near) in near {
            for n in many {
                s.first.push(s.first[s.first.len() - 1] + n);
            }
            s.beside.extend(near);
        }
        s
    }
    /// The cells of the cube that a point is in, and of those around it.
    fn around(&self, p: Vec3, mut f: impl FnMut(u32, &Cell)) {
        let [x, y, z] = cube(p, self.pitch);
        for x in x - 1..=x + 1 {
            for z in z - 1..=z + 1 {
                let (i, j) = (
                    x.wrapping_sub(self.corner[0]) as usize,
                    z.wrapping_sub(self.corner[1]) as usize,
                );
                if i >= self.wide[0] || j >= self.wide[1] {
                    continue;
                }
                let k = i * self.wide[1] + j;
                let l = &self.listed[self.column[k] as usize..self.column[k + 1] as usize];
                for (high, j) in &l[l.partition_point(|c| c.0 < y - 1)..] {
                    if *high > y + 1 {
                        break;
                    }
                    f(*j, &self.cells[*j as usize]);
                }
            }
        }
    }
    fn beside(&self, i: usize) -> &[u32] {
        &self.beside[self.first[i] as usize..self.first[i + 1] as usize]
    }
    /// How many cells there are.
    pub fn count(&self) -> usize {
        self.cells.len()
    }
}

/// What the water did: how much came in, how much went through each cell, how much dried there, how much was left on the ground.
struct Water {
    came: f32,
    through: Vec<f32>,
    dried: Vec<f32>,
    left: Vec<f32>,
}

/// Points that pass on to one another what they have, each held to something of its own: where all of it is at rest, `Σ k (x - y) + h x = g` at each of them.
#[derive(Default)]
struct Net {
    /// With whom each is joined, and how well: one list after the other.
    first: Vec<u32>,
    ways: Vec<(u32, f32)>,
    held: Vec<f64>,
    whole: Vec<f64>,
    gives: Vec<f64>,
}
impl Net {
    fn point(&mut self, ways: impl Iterator<Item = (u32, f32)>, held: f32, gives: f32) {
        self.first.push(self.ways.len() as u32);
        self.ways.extend(ways);
        let own = &self.ways[self.first[self.first.len() - 1] as usize..];
        let (held, sum) = (
            f64::from(held),
            own.iter().map(|w| f64::from(w.1)).sum::<f64>(),
        );
        self.held.push(held);
        self.whole.push(held + sum);
        self.gives.push(f64::from(gives));
    }
    /// What each point has of itself, less what comes from the others.
    fn applied(&self, p: &[f64]) -> Vec<f64> {
        let parts: Vec<usize> = (0..p.len()).step_by(8 * PART).collect();
        everywhere(&parts, |from| {
            (*from..(from + 8 * PART).min(p.len()))
                .map(|i| {
                    let end = self
                        .first
                        .get(i + 1)
                        .map_or(self.ways.len(), |x| *x as usize);
                    let ways = &self.ways[self.first[i] as usize..end];
                    self.whole[i] * p[i]
                        - ways
                            .iter()
                            .map(|(j, k)| f64::from(*k) * p[*j as usize])
                            .sum::<f64>()
                })
                .collect::<Vec<f64>>()
        })
        .concat()
    }
    /// How far from the solution any point may be, at the most, when this much is wrong. (Where all points have as much the net gives `h`, and no point has more than
    /// another that is given less: so what is wrong, over `h`, holds the error between its least and its most.)
    fn off(&self, wrong: &[f64]) -> f64 {
        wrong
            .iter()
            .zip(&self.held)
            .fold(0.0, |m, (r, h)| m.max((r / h).abs()))
    }
    /// By conjugate gradients (Hestenes and Stiefel, 1952), from `x` on, until no point is further off than `enough`.
    fn solve(&self, x: Vec<f32>, enough: f64) -> Vec<f32> {
        let mut x: Vec<f64> = x.into_iter().map(f64::from).collect();
        let dot = |a: &[f64], b: &[f64]| a.iter().zip(b).map(|(a, b)| a * b).sum::<f64>();
        let mut wrong: Vec<f64> = (self.gives.iter().zip(self.applied(&x)))
            .map(|(g, a)| g - a)
            .collect();
        let eased =
            |r: &[f64]| -> Vec<f64> { r.iter().zip(&self.whole).map(|(r, w)| r / w).collect() };
        let mut z = eased(&wrong);
        let mut way = z.clone();
        let mut left = dot(&wrong, &z);
        for _ in 0..4000 {
            if self.off(&wrong) <= enough {
                break;
            }
            let a = self.applied(&way);
            let far = left / dot(&way, &a);
            for i in 0..x.len() {
                x[i] += far * way[i];
                wrong[i] -= far * a[i];
            }
            z = eased(&wrong);
            let now = dot(&wrong, &z);
            for (w, z) in way.iter_mut().zip(&z) {
                *w = z + now / left * *w;
            }
            left = now;
        }
        x.into_iter().map(|x| x as f32).collect()
    }
}

impl Past<'_> {
    /// How high above the floor.
    fn high(&self, p: Vec3) -> f32 {
        p.y - (self.floor)(p)
    }
    fn water(&self, s: &Skin) -> Water {
        let many = s.count();
        let mut w = Water {
            came: 0.0,
            through: vec![0.0; many],
            dried: vec![0.0; many],
            left: vec![0.0; many],
        };
        // What lies under a cell that lets go of its water, by columns.
        let mut under: Fast<u64, Vec<u32>> = Fast::default();
        // (On what is level around it as well: the edge of a stone that stands out by two millimetres stops no drop.)
        let level = |i: usize| {
            let l = s.beside(i);
            l.iter().map(|j| s.cells[*j as usize].n.y).sum::<f32>() > 0.3 * l.len() as f32
        };
        for (i, c) in (s.cells.iter().enumerate()).filter(|(i, c)| c.n.y > 0.3 && level(*i)) {
            let [x, _, z] = cube(c.p, s.pitch);
            under.entry(key([x, 0, z])).or_default().push(i as u32);
        }
        // Rain on the back of a vault runs to where the vault springs, and most of it gets in there.
        let hangs = |i: usize| {
            let l = s.beside(i);
            // (Not the lower edge of a stone in a wall: what is around it hangs as well.)
            s.cells[i].n.y < -0.15
                && self.high(s.cells[i].p) > 2.0
                && l.iter().map(|j| s.cells[*j as usize].n.y).sum::<f32>() < -0.15 * l.len() as f32
        };
        let (low, high) = (s.cells.iter().enumerate())
            .filter(|(i, _)| hangs(*i))
            .fold((f32::INFINITY, f32::NEG_INFINITY), |b, (_, c)| {
                (b.0.min(c.p.y), b.1.max(c.p.y))
            });
        for i in 0..many {
            let c = &s.cells[i];
            // It gets in by the joints, here much and there nothing, as cracks in the mortar have it.
            let own = hash(i as i32, 31, self.seed);
            if (c.joint || self.rock) && unit(own) < 0.85 * c.area && hangs(i) {
                let runs = 1.0 + 5.0 * (1.0 - (c.p.y - low) / (high - low).max(0.1)).powi(3);
                let comes = self.leaks * runs * (1.2 * bell(own)).exp();
                w.through[i] += comes;
                w.came += comes;
            }
            if let Some((o, r)) = self.open {
                let off = (c.p.x - o[0]).hypot(c.p.z - o[1]);
                if (off - r).abs() < 0.12 && self.high(c.p) > 3.0 && unit(own) < 0.25 {
                    let comes = 0.5 * self.leaks * (0.9 * bell(own)).exp();
                    w.through[i] += comes;
                    w.came += comes;
                }
            }
            let comes = w.through[i];
            if comes < 1e-6 {
                continue;
            }
            // A thin film dries from all of the cell, a thinner one from the part that it covers.
            let covers = (comes / (0.067 * s.pitch)).min(1.0);
            let dries = (covers * c.area).min(comes);
            w.dried[i] = dries;
            let goes = comes - dries;
            if goes < 1e-6 {
                continue;
            }
            let mut to: [(u32, f32); 32] = [(0, 0.0); 32];
            let (mut ways, mut sum) = (0, 0.0);
            for j in s.beside(i) {
                let d = s.cells[*j as usize].p - c.p;
                let steep = -d.y / d.length();
                // (Nothing runs up, nor back to a cell that has had its turn.)
                if (*j as usize) <= i || steep < 0.02 || ways == to.len() {
                    continue;
                }
                // Water goes where stone is already wet, or rough in its favour: one way in three is much easier than the others.
                let easy = (1.1 * bell(hash(*j as i32, 7, self.seed))).exp()
                    * (1.0 + 6.0 * (w.through[*j as usize] / (0.33 * s.pitch)).min(1.0));
                let part = steep.powi(5) * easy;
                to[ways] = (*j, part);
                ways += 1;
                sum += part;
            }
            // Under a stone it clings, as long as there is little of it; a drop falls from wherever nothing is lower.
            let falls = if ways == 0 {
                1.0
            } else if c.n.y < -0.3 {
                0.25 * goes / (goes + 0.8 * s.pitch)
            } else {
                0.0
            };
            if falls > 0.0 {
                let [x, _, z] = cube(c.p, s.pitch);
                let on = (under.get(&key([x, 0, z]))).and_then(|l| {
                    l.iter()
                        .find(|j| s.cells[**j as usize].p.y < c.p.y - s.pitch)
                });
                if let Some(j) = on {
                    w.through[*j as usize] += falls * goes;
                } else {
                    w.left[i] += falls * goes;
                }
            }
            for (j, part) in &to[..ways] {
                w.through[*j as usize] += (1.0 - falls) * goes * part / sum;
            }
        }
        w
    }
    /// `D Δw = e w`: `long` is how far it goes in a middling stone, `fed` how wet each cell is kept, and how strongly.
    fn damp(&self, s: &Skin, long: f32, fed: &[(f32, f32)]) -> Vec<f32> {
        let draws: Vec<f32> = (s.cells.iter())
            .map(|c| (0.9 * bell(c.stone ^ self.seed)).exp())
            .collect();
        // (Eight neighbours, joined by 1/1.5 each: over all of them half the sum of the squares of how far they are up or down is twice that of the pitch.)
        let lost = 2.0 * (s.pitch / long).powi(2);
        // Only as far as it gets: beyond six times how far it goes, less than a four hundredth of it is left.
        let mut near: Vec<bool> = fed.iter().map(|f| f.1 > 1e-3).collect();
        let mut next: Vec<u32> = (0..s.count() as u32)
            .filter(|i| near[*i as usize])
            .collect();
        for _ in 0..(6.0 * long / s.pitch) as u32 {
            let mut beyond = Vec::new();
            for j in next.iter().flat_map(|i| s.beside(*i as usize)) {
                if !near[*j as usize] {
                    near[*j as usize] = true;
                    beyond.push(*j);
                }
            }
            next = beyond;
        }
        let mut net = Net::default();
        for i in 0..s.count() {
            let (wet, held) = fed[i];
            let ways = s.beside(i).iter().filter(|_| near[i]).map(|j| {
                let (a, b) = (draws[i], draws[*j as usize]);
                (*j, 2.0 * a * b / (a + b) / 1.5)
            });
            net.point(ways, lost + held, wet * held);
        }
        net.solve(
            fed.iter().map(|(wet, held)| wet * held.min(1.0)).collect(),
            0.01,
        )
    }
    /// The smoke at the surface.
    fn smoke(&self, s: &Skin) -> Vec<f32> {
        let mut out = vec![0.0; s.count()];
        if self.fires.is_empty() {
            return out;
        }
        let (low, high) = (s.cells.iter()).fold((Vec3::INFINITY, Vec3::NEG_INFINITY), |b, c| {
            (b.0.min(c.p), b.1.max(c.p))
        });
        let air = 5.0 * s.pitch;
        let (low, size) = (low - air, ((high - low) / air).ceil().as_uvec3() + 2);
        let (nx, ny, nz) = (size.x as usize, size.y as usize, size.z as usize);
        let at = |p: Vec3| {
            let c = ((p - low) / air).floor().as_ivec3();
            let inside = c.min_element() >= 0 && c.cmplt(size.as_ivec3()).all();
            inside.then(|| (c.y as usize * nz + c.z as usize) * nx + c.x as usize)
        };
        let mut stone = vec![false; nx * ny * nz];
        for c in &s.cells {
            // (Just behind the surface: the air that touches it is still air.)
            if let Some(k) = at(c.p - c.n * 0.35 * air) {
                stone[k] = true;
            }
        }
        let mut gives = vec![0.0f32; stone.len()];
        for f in &self.fires {
            for k in 0..8 {
                if let Some(k) = at(*f + Vec3::Y * (0.3 + air * k as f32)) {
                    gives[k] += 1.0 / 8.0;
                }
            }
        }
        // Turbulent air spreads what it carries (m²/s); warm air drifts up (m/s); draughts take it away (1/s); and stone keeps what touches it (m/s).
        let (spreads, drifts, taken, kept) = (0.03, 0.045, 0.004, 0.004);
        let (by, up) = (spreads / (air * air), drifts / air);
        let mut c = vec![0.0f32; stone.len()];
        for _ in 0..400 {
            let mut moved = 0.0f32;
            for y in 1..ny - 1 {
                for z in 1..nz - 1 {
                    for x in 1..nx - 1 {
                        let k = (y * nz + z) * nx + x;
                        if stone[k] {
                            continue;
                        }
                        let (mut sum, mut all) = (gives[k], taken);
                        for j in [k - 1, k + 1, k - nx, k + nx, k - nx * nz, k + nx * nz] {
                            if stone[j] {
                                all += kept / air;
                            } else {
                                sum += by * c[j];
                                all += by;
                            }
                        }
                        if !stone[k - nx * nz] {
                            sum += up * c[k - nx * nz];
                        }
                        if !stone[k + nx * nz] {
                            all += up;
                        }
                        // (Past what it needs, so that it gets there in fewer goes.)
                        let d = 1.5 * (sum / all - c[k]);
                        c[k] += d;
                        moved = moved.max(d.abs());
                    }
                }
            }
            if moved < 2e-4 {
                break;
            }
        }
        // Which way the wall is that a plume leans on.
        let leans: Vec<Vec3> = (self.fires.iter())
            .map(|f| {
                let near = (s.cells.iter())
                    .filter(|c| (c.p.y - f.y).abs() < 0.3 && c.n.y.abs() < 0.5)
                    .min_by(|a, b| {
                        a.p.distance_squared(*f)
                            .total_cmp(&b.p.distance_squared(*f))
                    });
                near.map_or(Vec3::ZERO, |c| {
                    let d = c.p - *f;
                    if d.length() < 1.0 {
                        Vec3::new(d.x, 0.0, d.z)
                    } else {
                        Vec3::ZERO
                    }
                })
            })
            .collect();
        for (own, cell) in out.iter_mut().zip(&s.cells) {
            // Between the eight cells of the air in front of it, of which those that are stone say nothing.
            let q = (cell.p + cell.n * 0.9 * air - low) / air - 0.5;
            let (first, t) = (q.floor(), q - q.floor());
            let (mut sum, mut all) = (0.0, 1e-6);
            for k in 0..8 {
                let o = Vec3::new((k & 1) as f32, (k >> 1 & 1) as f32, (k >> 2) as f32);
                let by = (o * t + (1.0 - o) * (1.0 - t)).element_product();
                if let Some(k) = at(low + (first + o + 0.5) * air).filter(|k| !stone[*k]) {
                    sum += by * c[k];
                    all += by;
                }
            }

            // What rises comes against a ceiling, and goes along a wall.
            *own = 4.0 * sum / all * (0.75 - 0.45 * cell.n.y).max(0.1);
            for (f, lean) in self.fires.iter().zip(&leans) {
                let d = cell.p - *f;
                if d.y < -0.1 || d.x.hypot(d.z) > 1.6 {
                    continue;
                }
                let high = d.y + 0.35;
                let axis = *lean * (1.0 - (-high / 0.55).exp());
                let off = (Vec3::new(d.x, 0.0, d.z) - axis).length_squared();
                let wide = 0.16 * high + 0.07;
                *own += 1.5
                    * (0.7 / high).powf(5.0 / 3.0).min(2.2)
                    * (-off / (wide * wide)).exp()
                    * (0.8 - 0.4 * cell.n.y).max(0.1);
            }
        }
        out
    }
    /// How many feet go over each cell of the ground.
    fn feet(&self, s: &Skin) -> Vec<f32> {
        let mut out = vec![0.0; s.count()];
        let ground = |c: &Cell| c.n.y > 0.8 && self.high(c.p).abs() < 0.25;
        let (mut low, mut high) = ([f32::INFINITY; 2], [f32::NEG_INFINITY; 2]);
        for c in s.cells.iter().filter(|c| ground(c)) {
            low = [low[0].min(c.p.x), low[1].min(c.p.z)];
            high = [high[0].max(c.p.x), high[1].max(c.p.z)];
        }
        if low[0] > high[0] || self.doors.len() < 2 {
            return out;
        }
        let [nx, nz] = [0, 1].map(|k| ((high[k] - low[k]) / WALK).ceil() as usize + 3);
        let at = |x: f32, z: f32| {
            let c = [(x - low[0]) / WALK + 1.0, (z - low[1]) / WALK + 1.0].map(|x| x as usize);
            c[1].min(nz - 1) * nx + c[0].min(nx - 1)
        };
        let mut free = vec![false; nx * nz];
        for c in s.cells.iter().filter(|c| ground(c)) {
            free[at(c.p.x, c.p.z)] = true;
        }
        for c in &s.cells {
            if (0.35..1.7).contains(&self.high(c.p)) {
                free[at(c.p.x, c.p.z)] = false;
            }
        }
        // (No one walks along the edge of the ground, that is under the walls.)
        for x in 0..nx {
            free[x] = false;
            free[(nz - 1) * nx + x] = false;
        }
        for z in 0..nz {
            free[z * nx] = false;
            free[z * nx + nx - 1] = false;
        }
        let doors: Vec<Vec<usize>> = (self.doors.iter())
            .map(|d| {
                (0..nx * nz)
                    .filter(|k| {
                        let p = [low[0], low[1]];
                        let (x, z) = ((k % nx) as f32 - 0.5, (k / nx) as f32 - 0.5);
                        free[*k] && (p[0] + x * WALK - d[0]).hypot(p[1] + z * WALK - d[1]) < 0.75
                    })
                    .collect()
            })
            .collect();
        let mut steps = vec![0.0f32; nx * nz];
        for (i, from) in doors.iter().enumerate() {
            let others: usize = doors
                .iter()
                .enumerate()
                .filter(|(j, _)| *j != i)
                .map(|(_, l)| l.len())
                .sum();
            if from.is_empty() || others == 0 {
                continue;
            }
            let mut gives = vec![0.0f32; nx * nz];
            for (j, l) in doors.iter().enumerate() {
                for k in l {
                    gives[*k] += if i == j {
                        1.0 / from.len() as f32
                    } else {
                        -1.0 / others as f32
                    };
                }
            }
            let mut net = Net::default();
            for k in 0..nx * nz {
                // (Held to nothing by next to nothing, or it could be as high as one likes everywhere.)
                let ways = [(-1, 0), (1, 0), (0, -1), (0, 1)]
                    .into_iter()
                    .filter_map(|(x, z)| {
                        let j = k as i32 + x + z * nx as i32;
                        (free[k] && free[j as usize]).then_some((j as u32, 1.0))
                    });
                net.point(
                    ways,
                    if free[k] { 1e-4 } else { 1.0 },
                    if free[k] { gives[k] } else { 0.0 },
                );
            }
            let f = net.solve(vec![0.0; nx * nz], 0.02);
            for k in nx..nx * (nz - 1) {
                if free[k] {
                    let along = |a: usize, b: usize| {
                        let l = if free[a] { f[k] - f[a] } else { 0.0 };
                        let r = if free[b] { f[b] - f[k] } else { 0.0 };
                        (l + r) / 2.0
                    };
                    steps[k] += along(k - 1, k + 1).hypot(along(k - nx, k + nx));
                }
            }
        }
        for (own, c) in out.iter_mut().zip(&s.cells) {
            if !ground(c) {
                continue;
            }
            // Between the four around it.
            let (x, z) = ((c.p.x - low[0]) / WALK + 0.5, (c.p.z - low[1]) / WALK + 0.5);
            let (i, j) = ((x as usize).min(nx - 2), (z as usize).min(nz - 2));
            let (u, v) = (x - i as f32, z - j as f32);
            *own = [(0, 0), (1, 0), (0, 1), (1, 1)]
                .iter()
                .map(|(a, b)| {
                    let by =
                        (if *a == 1 { u } else { 1.0 - u }) * (if *b == 1 { v } else { 1.0 - v });
                    by * steps[(j + b) * nx + i + a]
                })
                .sum();
        }
        out
    }
    /// All of it.
    pub fn marks(&self, s: &Skin) -> Vec<Marks> {
        let water = self.water(s);
        // A film is a few centimetres wide: what goes through a cell is seen on those beside it.
        let film: Vec<f32> = (0..s.count())
            .map(|i| {
                let l = s.beside(i);
                let near: f32 = l.iter().map(|j| water.through[*j as usize]).sum();
                0.4 * water.through[i] + 0.6 * near / l.len().max(1) as f32
            })
            .collect();
        let wet = |i: usize| 1.0 - (-film[i] / (0.58 * s.pitch)).exp();
        // The ground is wet where the walls stand in it, and where water ends.
        let fed: Vec<(f32, f32)> = (0..s.count())
            .map(|i| {
                let c = &s.cells[i];
                let high = self.high(c.p);
                let rain = self.open.map_or(0.0, |(o, r)| {
                    let off = (c.p.x - o[0]).hypot(c.p.z - o[1]);
                    smoothstep(1.25 * r, 0.4 * r, off)
                        * f32::from(u8::from(high < 0.6 && c.n.y > 0.4))
                });
                let held = (self.wet)(c.p, c.n);
                if held > 0.0 {
                    (1.0, 0.6 * held)
                } else if rain > 0.0 {
                    (1.0, 0.25 * rain)
                } else {
                    (1.0, 0.5 * wet(i))
                }
            })
            .collect();
        let damp = self.damp(s, 0.45, &fed);
        let smoke = self.smoke(s);
        let feet = self.feet(s);
        // A place that many feet go over has as many as the mean of those that some do.
        let (sum, some) =
            (feet.iter().filter(|x| **x > 1e-6)).fold((0.0, 0), |(s, n), x| (s + x, n + 1));
        let mean = sum / some.max(1) as f32;
        (0..s.count())
            .map(|i| {
                let c = &s.cells[i];
                let high = self.high(c.p);
                let ground = c.n.y > 0.8 && high.abs() < 0.25;
                // (Fine pores are dark with less water than wide ones: each stone has its own.)
                let front = 0.21 * (0.45 * bell(c.stone ^ self.seed ^ 0x3D)).exp();
                let m = damp[i];
                let runs = wet(i);
                let trodden = if ground {
                    feet[i] / mean.max(1e-9)
                } else {
                    0.0
                };
                let walked = 1.0 - (-0.9 * trodden).exp();
                // What stands on the ground fills what is low first: the stones lie a little higher or lower than one another.
                let pool = if ground {
                    smoothstep(0.62, 0.72, m - 45.0 * high)
                } else {
                    0.0
                };
                Marks {
                    runs: runs * (1.0 - pool) * if ground { 0.4 } else { 1.0 },
                    lime: (water.dried[i] / c.area.max(1e-6)).min(1.0) * (1.0 - runs).powi(2),
                    damp: smoothstep(0.6 * front, 1.8 * front, m),
                    salt: (-((m / front - 0.55) / 0.16).powi(2)).exp()
                        * unit(hash(c.stone as i32, 3, self.seed))
                        * f32::from(u8::from(high < 2.0 && !ground)),
                    pool,
                    soot: smoke[i],
                    feet: walked,
                    dirt: if ground && self.doors.len() < 2 {
                        0.0
                    } else if ground {
                        0.75 * (1.0 - walked).powi(2)
                    } else if c.n.y > 0.5 {
                        // Dust lies where no one goes.
                        0.5
                    } else {
                        0.45 * (-high.max(0.0) / 0.22).exp()
                    },
                }
            })
            .collect()
    }
}

/// A surface and what has happened to it, that can be asked for at any point.
pub struct Aged {
    skin: Skin,
    tints: Vec<Vec4>,
    /// Optional optical state, leaving historical refinement topology unchanged.
    current_tints: Option<Vec<Vec4>>,
    /// How much of each cell is gone, in metres.
    gone: Vec<f32>,
    /// Whether the surface is round between its vertices.
    round: bool,
}
impl Aged {
    pub fn new(meshes: &[&Mesh], past: &Past, pitch: f32) -> Self {
        Self::new_with_current_moisture(meshes, past, pitch, CurrentMoisture::LegacyEquilibrium)
    }
    pub fn new_with_current_moisture(
        meshes: &[&Mesh],
        past: &Past,
        pitch: f32,
        current: CurrentMoisture,
    ) -> Self {
        let skin = Skin::new(meshes, pitch);
        let marks = past.marks(&skin);
        let tints = marks.iter().map(|m| m.tint(past.clean)).collect();
        let current_tints = (current != CurrentMoisture::LegacyEquilibrium).then(|| {
            marks
                .iter()
                .map(|m| m.tint_with_moisture(past.clean, current))
                .collect()
        });
        // (Next to one another they wear as one: what a grain loses its neighbour lacks.)
        let own: Vec<f32> = marks.iter().map(Marks::gone).collect();
        let gone = (0..skin.count())
            .map(|i| {
                let l = skin.beside(i);
                let near: f32 = l.iter().map(|j| own[*j as usize]).sum();
                (own[i] + near) / (1 + l.len()) as f32
            })
            .collect();
        Aged {
            skin,
            tints,
            current_tints,
            gone,
            round: past.rock,
        }
    }
    /// What is left there of the colour, then of the roughness; `n`: only by cells that are turned as it is.
    pub fn at(&self, p: Vec3, n: Option<Vec3>) -> Vec4 {
        self.at_from(p, n, self.current_tints.as_deref().unwrap_or(&self.tints))
    }
    fn at_from(&self, p: Vec3, n: Option<Vec3>, tints: &[Vec4]) -> Vec4 {
        let (mut sum, mut all) = (Vec4::ZERO, 0.0);
        self.skin.around(p, |j, c| {
            let mut by = (-c.p.distance_squared(p) / (0.55 * self.skin.pitch * self.skin.pitch))
                .exp()
                * c.area;
            if let Some(n) = n {
                by *= (0.15 + c.n.dot(n)).max(0.0).powi(2);
            }
            sum += tints[j as usize] * by;
            all += by;
        });
        if all > 1e-12 {
            return sum / all;
        }
        match n {
            Some(_) => self.at_from(p, None, tints),
            None => Vec4::ONE,
        }
    }
    /// How far a point has gone, and which way: into the stone. (By the point alone, so that two stones that meet there still do.)
    fn worn(&self, p: Vec3) -> Vec3 {
        let (mut sum, mut out, mut all) = (0.0, Vec3::ZERO, 0.0);
        self.skin.around(p, |j, c| {
            let by = (-c.p.distance_squared(p) / (0.55 * self.skin.pitch * self.skin.pitch)).exp()
                * c.area;
            sum += self.gone[j as usize] * by;
            out += c.n * by;
            all += by;
        });
        if all > 1e-12 {
            -out.normalize_or_zero() * (sum / all)
        } else {
            Vec3::ZERO
        }
    }
    /// Cuts the triangles of a mesh wherever this changes along one of their sides and nobody would see it, then lays it on them. (Whether a side is cut goes
    /// by its two ends alone: the triangles on both sides of it agree, even those of two stones.)
    pub fn lay_on(&self, m: &mut Mesh, finer: bool) {
        // The sides that are known to stay whole.
        let mut whole = Fast::default();
        for _ in 0..if finer { 4 } else { 0 } {
            if !self.cut(m, &mut whole) {
                break;
            }
        }
        let parts: Vec<&[[f32; STRIDE]]> =
            m.vertices.as_chunks::<STRIDE>().0.chunks(PART).collect();
        let told = everywhere(&parts, |part| {
            part.iter()
                .map(|v| {
                    let (p, n) = (Vec3::from_slice(v), Vec3::from_slice(&v[3..]));
                    (self.at(p, Some(n)).to_array(), p + self.worn(p))
                })
                .collect::<Vec<_>>()
        });
        m.over = Vec::with_capacity(m.count() as usize);
        for (v, (over, p)) in
            (m.vertices.as_chunks_mut::<STRIDE>().0.iter_mut()).zip(told.into_iter().flatten())
        {
            v[..3].copy_from_slice(&p.to_array());
            m.over.push(over);
        }
    }
    /// Whether what lies on a side changes along it otherwise than from one end to the other.
    fn changes(&self, a: Vec3, b: Vec3) -> bool {
        let n = (a.distance(b) / self.skin.pitch).ceil() as u32;
        // Historical refinement is independent of the current optical state.
        let (from, to) = (
            self.at_from(a, None, &self.tints),
            self.at_from(b, None, &self.tints),
        );
        let gone = (self.worn(a), self.worn(b));
        (1..n).any(|k| {
            let t = k as f32 / n as f32;
            let p = a.lerp(b, t);
            let d = (self.at_from(p, None, &self.tints) - from.lerp(to, t)).abs();
            d.x.max(d.y).max(0.6 * d.w) > 0.045
                || self.worn(p).distance(gone.0.lerp(gone.1, t)) > 0.0015
        })
    }
    fn cut(&self, m: &mut Mesh, whole: &mut Fast<u64, ()>) -> bool {
        let old = std::mem::take(&mut m.indices);
        let side = |a: u32, b: u32| u64::from(a.min(b)) << 32 | u64::from(a.max(b));
        let mut sides: Vec<u64> = (old.as_chunks::<3>().0.iter())
            .flat_map(|t| [side(t[0], t[1]), side(t[1], t[2]), side(t[2], t[0])])
            .filter(|k| !whole.contains_key(k))
            .collect();
        sides.sort_unstable();
        sides.dedup();
        let normal = |i: u32| Vec3::from_slice(&m.vertices[i as usize * STRIDE + 3..]);
        let parts: Vec<&[u64]> = sides.chunks(PART).collect();
        let told = everywhere(&parts, |part| {
            part.iter()
                .map(|k| {
                    let (mut a, mut b) = ((k >> 32) as u32, *k as u32);
                    // (From the same end for all who share it, or the last bit could differ.)
                    let order = m.place(a).to_array().partial_cmp(&m.place(b).to_array());
                    if order == Some(std::cmp::Ordering::Greater) {
                        (a, b) = (b, a);
                    }
                    let (p, q) = (m.place(a), m.place(b));
                    let long = p.distance(q);
                    let middle = (p + q) / 2.0;
                    if !self.round {
                        let cut = long > 1.5 * self.skin.pitch && self.changes(p, q);
                        return cut.then_some(middle);
                    }
                    // Rock has no edges but where it broke: its surface goes on round from one end to the other, as the normals there say (Boubekeur and
                    // Alexa, "Phong tessellation", 2008), and where it turns by more than some fourteen degrees it is told by more triangles.
                    let (n, o) = (normal(a), normal(b));
                    let turns = n.dot(o) < 0.97 && long > 0.7 * self.skin.pitch;
                    if !turns && !(long > 1.5 * self.skin.pitch && self.changes(p, q)) {
                        return None;
                    }
                    let onto = n * (middle - p).dot(n) + o * (middle - q).dot(o);
                    Some(middle - 0.75 * onto / 2.0)
                })
                .collect::<Vec<Option<Vec3>>>()
        });
        let mut middles: Fast<u64, u32> = Fast::default();
        for (k, middle) in sides.iter().zip(told.into_iter().flatten()) {
            let Some(middle) = middle else {
                whole.insert(*k, ());
                continue;
            };
            let [x, y] = [(k >> 32) as usize, *k as u32 as usize].map(|i| i * STRIDE);
            let mut own: [f32; STRIDE] =
                std::array::from_fn(|k| (m.vertices[x + k] + m.vertices[y + k]) / 2.0);
            let n = Vec3::from_slice(&own[3..]).normalize_or(Vec3::Y);
            own[..3].copy_from_slice(&middle.to_array());
            own[3..6].copy_from_slice(&n.to_array());
            m.vertices.extend(own);
            middles.insert(*k, m.count() - 1);
        }
        m.indices.reserve(old.len() + 6 * middles.len());
        for [a, b, c] in old.as_chunks::<3>().0.iter().copied() {
            let middle = |a: u32, b: u32| middles.get(&side(a, b)).copied();
            match (middle(a, b), middle(b, c), middle(c, a)) {
                (None, None, None) => m.indices.extend([a, b, c]),
                (Some(x), None, None) => m.indices.extend([a, x, c, x, b, c]),
                (None, Some(x), None) => m.indices.extend([b, x, a, x, c, a]),
                (None, None, Some(x)) => m.indices.extend([c, x, b, x, a, b]),
                (Some(x), Some(y), None) => m.indices.extend([x, b, y, a, x, y, a, y, c]),
                (None, Some(x), Some(y)) => m.indices.extend([x, c, y, b, x, y, b, y, a]),
                (Some(y), None, Some(x)) => m.indices.extend([x, a, y, c, x, y, c, y, b]),
                (Some(x), Some(y), Some(z)) => {
                    m.indices.extend([a, x, z, x, b, y, z, y, c, x, y, z])
                }
            }
        }
        !middles.is_empty()
    }
}
#[cfg(test)]
mod tests {
    use super::*;

    /// A sheet of squares of this many metres, from a corner along two ways: its stones as wide as `wide` squares, each with a weight of its own.
    #[test]
    fn current_moisture_removes_only_current_optical_water() {
        let history = Marks {
            runs: 0.6,
            lime: 0.2,
            damp: 0.7,
            salt: 0.3,
            pool: 1.0,
            soot: 0.4,
            feet: 0.8,
            dirt: 0.1,
        };
        let clean = Vec3::new(0.56, 0.545, 0.52);
        let legacy = history.tint(clean);
        assert_eq!(
            legacy,
            history.tint_with_moisture(clean, CurrentMoisture::LegacyEquilibrium)
        );
        assert!((legacy.w - 0.13).abs() < 1e-6);
        let dry = history.tint_with_moisture(clean, CurrentMoisture::Dry);
        assert!((dry.w - (1.0 - 0.42 * history.feet * (1.0 - history.dirt))).abs() < 1e-6);
        assert!(dry.w > 0.58 && dry.truncate().cmpgt(legacy.truncate()).all());
        // Dry is not a single matte clamp: different historical foot polish
        // and deposits remain visible, independent of the current film.
        let untouched = Marks {
            feet: 0.0,
            ..history
        }
        .tint_with_moisture(clean, CurrentMoisture::Dry);
        let washed = Marks {
            runs: 0.0,
            ..history
        }
        .tint_with_moisture(clean, CurrentMoisture::Dry);
        assert!(untouched.w > dry.w && untouched.w == 1.0);
        assert_ne!(washed.truncate(), dry.truncate());
    }

    #[test]
    fn current_moisture_keeps_actual_historical_mesh() {
        let mut wet = Mesh::default();
        sheet(&mut wet, Vec3::ZERO, [Vec3::X, Vec3::Y], [4, 3], 1);
        let mut dry = wet.clone();
        let original = wet.clone();
        let wet_at = |p: Vec3, _| f32::from(u8::from(p.distance(Vec3::new(1.4, 0.5, 0.0)) < 0.25));
        let historical = Past {
            rock: false,
            ..past(&wet_at)
        };
        Aged::new(&[&original], &historical, PITCH).lay_on(&mut wet, true);
        Aged::new_with_current_moisture(&[&original], &historical, PITCH, CurrentMoisture::Dry)
            .lay_on(&mut dry, true);
        assert_eq!(wet.vertices, dry.vertices);
        assert_eq!(wet.indices, dry.indices);
        assert!(wet.triangles() > original.triangles());
        assert_eq!(wet.over.len(), dry.over.len());
        assert_ne!(wet.over, dry.over);
        assert!(dry.over.iter().all(|t| t[3] >= 0.58 - 1e-6));
    }

    fn sheet(m: &mut Mesh, corner: Vec3, ways: [Vec3; 2], many: [u32; 2], wide: u32) {
        let n = ways[0].cross(ways[1]).normalize();
        for j in 0..many[1] {
            for i in 0..many[0] {
                let weight = -0.05 - 0.4 * unit(hash((i / wide) as i32, (j / wide) as i32, 77));
                let k = [(0, 0), (1, 0), (1, 1), (0, 1)].map(|(a, b)| {
                    let p = corner + ways[0] * (i + a) as f32 + ways[1] * (j + b) as f32;
                    m.vertex(p, n, Vec3::ONE, weight)
                });
                m.indices.extend([k[0], k[1], k[2], k[0], k[2], k[3]]);
            }
        }
    }
    /// A room of 6 metres by 4, 3 high: its floor, four walls, a ceiling that leans.
    fn room(wide: u32) -> Mesh {
        let (x, y, z, s) = (Vec3::X, Vec3::Y, Vec3::Z, 0.25);
        let mut m = Mesh::default();
        sheet(&mut m, Vec3::ZERO, [z * s, x * s], [16, 24], wide);
        sheet(&mut m, Vec3::ZERO, [x * s, y * s], [24, 12], wide);
        sheet(&mut m, x * 6.0 + z * 4.0, [-x * s, y * s], [24, 12], wide);
        sheet(&mut m, z * 4.0, [-z * s, y * s], [16, 12], wide);
        sheet(&mut m, x * 6.0, [z * s, y * s], [16, 14], wide);
        sheet(
            &mut m,
            y * 3.0,
            [x * s + y * s / 12.0, z * s],
            [24, 16],
            wide,
        );
        m
    }
    fn past<'a>(wet: &'a (dyn Fn(Vec3, Vec3) -> f32 + Sync)) -> Past<'a> {
        Past {
            seed: 3,
            fires: Vec::new(),
            doors: Vec::new(),
            open: None,
            floor: &|_| 0.0,
            wet,
            clean: Vec3::ONE,
            leaks: 0.2,
            rock: true,
        }
    }
    const DRY: &(dyn Fn(Vec3, Vec3) -> f32 + Sync) = &|_, _| 0.0;

    /// What comes in dries somewhere or stays on the ground: none is lost, and none is made. And it goes down: none stands on the wall above where it came in.
    #[test]
    fn water_keeps_its_volume() {
        let s = Skin::new(&[&room(3)], PITCH);
        let area: f32 = s.cells.iter().map(|c| c.area).sum();
        assert!((area - 111.0).abs() < 1.5, "{area} square metres");
        let w = past(DRY).water(&s);
        let sum = |l: &[f32]| l.iter().sum::<f32>();
        assert!(w.came > 1.0, "{} came in", w.came);
        let out = sum(&w.dried) + sum(&w.left);
        assert!(
            (out / w.came - 1.0).abs() < 1e-3,
            "{} came in, {out} is there",
            w.came
        );
        let on_walls = (s.cells.iter().zip(&w.through))
            .filter(|(c, w)| c.n.y.abs() < 0.3 && **w > 0.01)
            .count();
        assert!(on_walls > 200, "{on_walls} cells of the walls are wet");
    }

    /// In a wall whose stones are all alike, damp falls as the exponential of the height, that goes as far as it is told: this is the solution on paper.
    #[test]
    fn damp_rises_as_the_equation_says() {
        let mut m = Mesh::default();
        sheet(
            &mut m,
            Vec3::ZERO,
            [Vec3::X * 0.25, Vec3::Y * 0.25],
            [16, 16],
            100,
        );
        let s = Skin::new(&[&m], PITCH);
        let mut p = past(DRY);
        // (A stone that draws as the middling one does.)
        p.seed = (0..10_000)
            .find(|k| bell(s.cells[0].stone ^ k).abs() < 0.003)
            .expect("a middling stone");
        let fed: Vec<(f32, f32)> = s
            .cells
            .iter()
            .map(|c| (1.0, f32::from(u8::from(c.p.y < 0.05)) * 50.0))
            .collect();
        for long in [0.3, 0.45] {
            let w = p.damp(&s, long, &fed);
            let at = |y: f32| {
                let l: Vec<f32> = (s.cells.iter().zip(&w))
                    .filter(|(c, _)| (c.p.y - y).abs() < PITCH / 2.0 && (1.0..3.0).contains(&c.p.x))
                    .map(|(_, w)| *w)
                    .collect();
                l.iter().sum::<f32>() / l.len() as f32
            };
            let goes = 0.6 / (at(0.3) / at(0.9)).ln();
            let on = 0.6 / (at(0.9) / at(1.5)).ln();
            assert!(
                (goes / long - 1.0).abs() < 0.08 && (on / long - 1.0).abs() < 0.12,
                "{long} told: {goes}, then {on}"
            );
        }
    }

    /// From a door to another there are as many steps through one line as through any other, and where the way is narrow each place has more of them.
    #[test]
    fn as_many_go_out_as_come_in() {
        let mut m = Mesh::default();
        sheet(
            &mut m,
            Vec3::ZERO,
            [Vec3::Z * 0.25, Vec3::X * 0.25],
            [16, 48],
            3,
        );
        // Two walls that leave 1.4 metres between them, half way.
        for [from, to] in [[0.0, 1.3], [2.7, 4.0]] {
            sheet(
                &mut m,
                Vec3::new(6.0, 0.0, to),
                [Vec3::Z * (from - to) / 8.0, Vec3::Y * 0.25],
                [8, 8],
                3,
            );
        }
        let s = Skin::new(&[&m], PITCH);
        let mut p = past(DRY);
        p.doors = vec![[0.6, 2.0], [11.4, 2.0]];
        let feet = p.feet(&s);
        let through = |x: f32| {
            let l: Vec<(f32, f32)> = (s.cells.iter().zip(&feet))
                .filter(|(c, _)| c.n.y > 0.8 && (c.p.x - x).abs() < 0.1)
                .map(|(c, f)| (*f * c.area, *f))
                .collect();
            (
                l.iter().map(|x| x.0).sum::<f32>(),
                l.iter().fold(0.0f32, |m, x| m.max(x.1)),
            )
        };
        let (wide, other, narrow) = (through(3.0), through(9.0), through(6.3));
        assert!(
            (wide.0 / other.0 - 1.0).abs() < 0.03,
            "{} on the one side, {} on the other",
            wide.0,
            other.0
        );
        assert!(
            narrow.1 > 1.8 * wide.1,
            "{} where it is narrow, {} where it is wide",
            narrow.1,
            wide.1
        );
    }

    /// Smoke goes up: over a torch the wall is black, beside it and under it hardly; and there is more of it under the vault than half way up.
    #[test]
    fn smoke_goes_up() {
        let s = Skin::new(&[&room(3)], PITCH);
        let mut p = past(DRY);
        p.fires = vec![Vec3::new(3.0, 1.4, 0.4)];
        let smoke = p.smoke(&s);
        let mean = |f: &dyn Fn(&Cell) -> bool| {
            let l: Vec<f32> = (s.cells.iter().zip(&smoke))
                .filter(|(c, _)| f(c))
                .map(|x| *x.1)
                .collect();
            l.iter().sum::<f32>() / l.len() as f32
        };
        let near = |x: f32, y: f32| {
            move |c: &Cell| c.p.z < 0.1 && (c.p.x - x).abs() < 0.15 && (c.p.y - y).abs() < 0.15
        };
        let (over, beside, under) = (
            mean(&near(3.0, 2.0)),
            mean(&near(4.5, 2.0)),
            mean(&near(3.0, 0.8)),
        );
        assert!(
            over > 5.0 * beside && over > 20.0 * under,
            "{over} over it, {beside} beside, {under} under"
        );
        let (high, half) = (
            mean(&|c| c.p.z > 3.9 && c.p.y > 2.6),
            mean(&|c| c.p.z > 3.9 && (1.2..1.8).contains(&c.p.y)),
        );
        assert!(
            high > 1.5 * half,
            "{high} under the vault, {half} half way up"
        );
    }

    /// A mesh that is cut where a stain needs it, and worn, stays whole: each side of a triangle is that of another, but at the border; its stones still follow one
    /// another, and a stain is where it is, not where the corners of the stones are.
    #[test]
    fn a_surface_is_cut_where_a_stain_needs_it() {
        let mut m = Mesh::default();
        sheet(&mut m, Vec3::ZERO, [Vec3::X, Vec3::Y], [4, 3], 1);
        let before = m.clone();
        let aged = Aged::new(
            &[&m],
            &Past {
                rock: false,
                ..past(&|p, _| f32::from(u8::from(p.distance(Vec3::new(1.4, 0.5, 0.0)) < 0.25)))
            },
            PITCH,
        );
        aged.lay_on(&mut m, true);
        assert_eq!(m.over.len(), m.count() as usize);
        assert!(
            m.triangles() > 10 * before.triangles(),
            "{} triangles",
            m.triangles()
        );
        let key = |i: u32| m.place(i).to_array().map(|x| (x + 0.0).to_bits());
        let mut sides: HashMap<_, [u32; 2]> = HashMap::new();
        for t in m.indices.as_chunks::<3>().0 {
            for (a, b) in [(t[0], t[1]), (t[1], t[2]), (t[2], t[0])] {
                let (a, b) = (key(a), key(b));
                sides.entry((a.min(b), a.max(b))).or_default()[usize::from(b < a)] += 1;
            }
        }
        let border = |k: [u32; 3]| {
            let [x, y, _] = k.map(f32::from_bits);
            x < 1e-4 || x > 4.0 - 1e-4 || y < 1e-4 || y > 3.0 - 1e-4
        };
        let open = (sides.iter())
            .filter(|((a, b), n)| **n != [1, 1] && !(border(*a) && border(*b)))
            .count();
        assert_eq!(open, 0, "of {} sides", sides.len());
        let weight = |t: &[u32; 3]| m.vertices[t[0] as usize * STRIDE + 9].to_bits();
        let stones = m
            .indices
            .as_chunks::<3>()
            .0
            .chunk_by(|a, b| weight(a) == weight(b))
            .count();
        assert_eq!(stones, 12);
        let light = |x: f32, y: f32| {
            let p = Vec3::new(x, y, 0.0);
            let near = (0..m.count()).min_by(|a, b| {
                m.place(*a)
                    .distance_squared(p)
                    .total_cmp(&m.place(*b).distance_squared(p))
            });
            m.over[near.expect("a vertex") as usize]
        };
        let (wet, dry) = (light(1.4, 0.5), light(3.6, 2.6));
        assert!(
            wet[1] < 0.6 * dry[1] && wet[3] < 0.95 * dry[3],
            "{wet:?} there, {dry:?} where it is dry"
        );
    }
}
