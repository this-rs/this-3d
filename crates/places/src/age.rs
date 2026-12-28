//! What time does to stone, worked out rather than drawn. Water gets in between the stones of a vault, runs down whatever it meets and leaves its lime
//! where it dries; damp rises from the ground as high as the air lets it; the smoke of the torches goes up and stays under the vault; feet keep clean
//! and polish the ways between the doors. Each is an equation, solved on the surface itself: a stain begins, turns and ends where the stones make it,
//! under a ledge, behind a pillar, at a joint, and nobody has to say so.
//!
//! The surface is told by cells of [`PITCH`], each with its neighbours. Then:
//!
//! - **water**: a film that keeps its volume. From the highest cell to the lowest, each hands what it has not lost to the air to those under it, the more the
//!   steeper; one that hangs over the void lets it drop on what lies below;
//! - **damp**: `D Δw = e w`, held at one where the ground is wet: what a stone draws up is what it gives to the air (Hall and Hoff, "Rising damp:
//!   capillary rise dynamics in walls", 2007). Each stone draws in its own way, so its front goes in steps from one to the next;
//! - **smoke**: near its flame a plume as wide as 0.12 of its height, thinner as the power −5/3 of it (Morton, Taylor and Turner, 1956), that leans on the
//!   wall beside it; then, in the air of the whole room, what drifts up, spreads, and is lost to the draughts and to the stone;
//! - **feet**: whoever goes from one door to all others spreads as a current does in a sheet, around the pillars: `Δφ = 0`, and there are as many steps
//!   as `|∇φ|`.

use crate::noise::{hash, smoothstep, unit};
use crate::shapes::{Mesh, STRIDE};
use glam::{Vec3, Vec4};
use std::collections::HashMap;
use std::hash::{BuildHasherDefault, Hasher};

/// How far apart the cells of the surface are, those of the air, and those of the ground that feet choose between, in metres.
pub const PITCH: f32 = 0.06;
const AIR: f32 = 0.3;
const WALK: f32 = 0.2;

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
    /// How much water gets in through a square metre of vault, for what a square metre of stone gives back to the air.
    pub leaks: f32,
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
impl Marks {
    /// How much of the stone is gone, in metres. Salt grows in its pores where damp ends, and breaks it grain by grain; feet hollow a floor; and where water runs
    /// it takes a little of the lime away.
    pub fn gone(&self) -> f32 {
        0.014 * self.salt * (1.0 - self.runs) + 0.007 * self.feet.powi(3) + 0.004 * self.runs
    }
    /// What is left of the colour of the stone, then of its roughness.
    pub fn tint(&self) -> Vec4 {
        let one = Vec3::ONE;
                // (Stone that has stood for centuries sends back about half of what it did the day it was cut. Lime and salt are as white as that.)
        let mut c = Vec3::new(0.56, 0.545, 0.52) * one.lerp(Vec3::new(0.50, 0.45, 0.38), self.dirt);
        c *= one.lerp(Vec3::new(0.52, 0.49, 0.44), self.damp);
        c = c.lerp(Vec3::new(0.9, 0.88, 0.83), 0.6 * self.salt);
        // (Where water runs for years, something lives on it, dark and a little green.)
        c *= one.lerp(Vec3::new(0.27, 0.275, 0.225), self.runs);
        c = c.lerp(Vec3::new(1.0, 0.99, 0.95), 0.75 * self.lime);
        c *= one.lerp(Vec3::new(0.55, 0.54, 0.52), self.pool);
        c *= (self.soot * Vec3::new(-1.0, -1.03, -1.1)).exp();
        let left = (1.0 - 0.2 * self.damp)
            * (1.0 - 0.55 * self.runs)
            * (1.0 - 0.42 * self.feet * (1.0 - self.dirt));
        c.extend(left + (0.13 - left) * self.pool)
    }
}

/// The surface of a place, by cells, from the highest to the lowest.
#[derive(Debug, Clone)]
pub struct Skin {
    cells: Vec<Cell>,
    /// The cells of each cube of the pitch.
    held: Fast<u64, (u32, u32)>,
    listed: Vec<u32>,
    /// The neighbours of each, one list after the other.
    first: Vec<u32>,
    beside: Vec<u32>,
}

fn cube(p: Vec3) -> [i32; 3] {
    (p / PITCH).floor().as_ivec3().to_array()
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
    pub fn new(meshes: &[&Mesh]) -> Self {
        // Points all over the triangles, nearer to one another than the cells are.
        let mut points: Vec<(u64, Vec3, Vec3, f32, u32)> = Vec::new();
        for m in meshes {
            for t in m.indices.as_chunks::<3>().0 {
                let [a, b, c] = t.map(|i| m.place(i));
                let whole = (b - a).cross(c - a);
                let area = whole.length() / 2.0;
                if area < 1e-7 {
                    continue;
                }
                let told = Vec3::from_slice(&m.vertices[t[0] as usize * STRIDE + 3..]);
                let n = whole / (2.0 * area) * whole.dot(told).signum();
                let stone = m.vertices[t[0] as usize * STRIDE + 9].to_bits();
                let long = a.distance(b).max(b.distance(c)).max(c.distance(a));
                let many = (long / (0.7 * PITCH)).ceil().clamp(1.0, 400.0) as u32;
                let each = area / (many * many) as f32;
                for i in 0..many {
                    for j in 0..many - i {
                        for turned in 0..=u32::from(i + j + 1 < many) {
                            let third = (1 + turned) as f32 / 3.0;
                            let (u, v) = (
                                (i as f32 + third) / many as f32,
                                (j as f32 + third) / many as f32,
                            );
                            let p = a + (b - a) * u + (c - a) * v;
                            points.push((key(cube(p)) << 1 ^ side(n) << 60, p, n, each, stone));
                        }
                    }
                }
            }
        }
        points.sort_unstable_by_key(|p| p.0);
        let mut cells: Vec<Cell> = Vec::new();
        for l in points.chunk_by(|a, b| a.0 == b.0) {
            let area: f32 = l.iter().map(|p| p.3).sum();
            // (A corner that only just comes into a cube is told by those beside it.)
            if area < 0.04 * PITCH * PITCH {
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
        let mut listed: Vec<u32> = (0..cells.len() as u32).collect();
        listed.sort_by_key(|i| key(cube(cells[*i as usize].p)));
        let mut held = Fast::default();
        let mut at = 0;
        for l in listed
            .chunk_by(|a, b| key(cube(cells[*a as usize].p)) == key(cube(cells[*b as usize].p)))
        {
            held.insert(key(cube(cells[l[0] as usize].p)), (at, l.len() as u32));
            at += l.len() as u32;
        }
        let mut s = Skin {
            cells,
            held,
            listed,
            first: vec![0],
            beside: Vec::new(),
        };
        for i in 0..s.cells.len() {
            let own = s.cells[i];
            let mut near = Vec::with_capacity(16);
            s.around(own.p, 1, |j, c| {
                let d2 = c.p.distance_squared(own.p);
                if j as usize != i && c.n.dot(own.n) > -0.3 && d2 < (1.7 * PITCH) * (1.7 * PITCH) {
                    near.push(j);
                }
            });
            s.beside.extend(near);
            s.first.push(s.beside.len() as u32);
        }
        s
    }
    /// The cells of the cubes around a point.
    fn around(&self, p: Vec3, far: i32, mut f: impl FnMut(u32, &Cell)) {
        let c = cube(p);
        for x in -far..=far {
            for y in -far..=far {
                for z in -far..=far {
                    let Some((at, many)) = self.held.get(&key([c[0] + x, c[1] + y, c[2] + z]))
                    else {
                        continue;
                    };
                    for j in &self.listed[*at as usize..(at + many) as usize] {
                        f(*j, &self.cells[*j as usize]);
                    }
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

/// What the water did: how much went through each cell, how much dried there, how much was left on the ground.
struct Water {
    through: Vec<f32>,
    dried: Vec<f32>,
    left: Vec<f32>,
}

impl Past<'_> {
    /// How high above the floor.
    fn high(&self, p: Vec3) -> f32 {
        p.y - (self.floor)(p)
    }
    fn water(&self, s: &Skin) -> Water {
        let many = s.count();
        let mut w = Water {
            through: vec![0.0; many],
            dried: vec![0.0; many],
            left: vec![0.0; many],
        };
        // What lies under a cell that lets go of its water, by columns.
        let mut under: Fast<u64, Vec<u32>> = Fast::default();
        for (i, c) in s.cells.iter().enumerate().filter(|(_, c)| c.n.y > 0.3) {
            let [x, _, z] = cube(c.p);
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
            if c.joint && unit(own) < 0.003 && hangs(i) {
                let runs = 1.0 + 5.0 * (1.0 - (c.p.y - low) / (high - low).max(0.1)).powi(3);
                w.through[i] += self.leaks * runs * (1.2 * bell(own)).exp();
            }
            if let Some((o, r)) = self.open {
                let off = (c.p.x - o[0]).hypot(c.p.z - o[1]);
                if (off - r).abs() < 0.12 && self.high(c.p) > 3.0 && unit(own) < 0.25 {
                    w.through[i] += 0.5 * self.leaks * (0.9 * bell(own)).exp();
                }
            }
            let comes = w.through[i];
            if comes < 1e-6 {
                continue;
            }
            // A thin film dries from all of the cell, a thinner one from the part that it covers.
            let covers = (comes / 0.004).min(1.0);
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
                    * (1.0 + 6.0 * (w.through[*j as usize] / 0.02).min(1.0));
                let part = steep.powi(5) * easy;
                to[ways] = (*j, part);
                ways += 1;
                sum += part;
            }
            // Under a stone it clings, as long as there is little of it; a drop falls from wherever nothing is lower.
            let falls = if ways == 0 {
                1.0
            } else if c.n.y < -0.3 {
                0.25 * goes / (goes + 0.05)
            } else {
                0.0
            };
            if falls > 0.0 {
                let [x, _, z] = cube(c.p);
                let on = (under.get(&key([x, 0, z])))
                    .and_then(|l| l.iter().find(|j| s.cells[**j as usize].p.y < c.p.y - PITCH));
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
    /// `D Δw = e w`, by going over the cells down and up again until nothing moves: `fed` says how wet each is kept, and how strongly.
    fn damp(&self, s: &Skin, long: f32, fed: &[(f32, f32)], sweeps: usize) -> Vec<f32> {
        let draws: Vec<f32> = (s.cells.iter())
            .map(|c| (0.9 * bell(c.stone ^ self.seed)).exp())
            .collect();
        let mut w: Vec<f32> = fed.iter().map(|(x, k)| x * k.min(1.0)).collect();
        let lost = (PITCH / long).powi(2) * 6.0 / 4.0;
        let mut go = |i: usize| {
            let (mut sum, mut all) = (fed[i].0 * fed[i].1, lost + fed[i].1);
            for j in s.beside(i) {
                let j = *j as usize;
                let k = 2.0 * draws[i] * draws[j] / (draws[i] + draws[j]) / 1.5;
                sum += k * w[j];
                all += k;
            }
            // (Past what it needs, so that it gets there in fewer goes.)
            w[i] += 1.6 * (sum / all - w[i]);
        };
        for _ in 0..sweeps {
            (0..s.count()).rev().for_each(&mut go);
            (0..s.count()).for_each(&mut go);
        }
        w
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
        let (low, size) = (low - AIR, ((high - low) / AIR).ceil().as_uvec3() + 2);
        let (nx, ny, nz) = (size.x as usize, size.y as usize, size.z as usize);
        let at = |p: Vec3| {
            let c = ((p - low) / AIR).floor().as_ivec3();
            let inside = c.min_element() >= 0 && c.cmplt(size.as_ivec3()).all();
            inside.then(|| (c.y as usize * nz + c.z as usize) * nx + c.x as usize)
        };
        let mut stone = vec![false; nx * ny * nz];
        for c in &s.cells {
            // (Just behind the surface: the air that touches it is still air.)
            if let Some(k) = at(c.p - c.n * 0.35 * AIR) {
                stone[k] = true;
            }
        }
        let mut gives = vec![0.0f32; stone.len()];
        for f in &self.fires {
            for k in 0..8 {
                if let Some(k) = at(*f + Vec3::Y * (0.3 + AIR * k as f32)) {
                    gives[k] += 1.0 / 8.0;
                }
            }
        }
        // Turbulent air spreads what it carries (m²/s); warm air drifts up (m/s); draughts take it away (1/s); and stone keeps what touches it (m/s).
        let (spreads, drifts, taken, kept) = (0.03, 0.045, 0.004, 0.004);
        let (by, up) = (spreads / (AIR * AIR), drifts / AIR);
        let mut c = vec![0.0f32; stone.len()];
        for _ in 0..70 {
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
                                all += kept / AIR;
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
                        c[k] = sum / all;
                    }
                }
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
            let q = (cell.p + cell.n * 0.9 * AIR - low) / AIR - 0.5;
            let (first, t) = (q.floor(), q - q.floor());
            let (mut sum, mut all) = (0.0, 1e-6);
            for k in 0..8 {
                let o = Vec3::new((k & 1) as f32, (k >> 1 & 1) as f32, (k >> 2) as f32);
                let by = (o * t + (1.0 - o) * (1.0 - t)).element_product();
                if let Some(k) = at(low + (first + o + 0.5) * AIR).filter(|k| !stone[*k]) {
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
            let mut f = vec![0.0f32; nx * nz];
            for turn in 0..500 {
                let mut moved = 0.0f32;
                for k in nx..nx * (nz - 1) {
                    if !free[k] {
                        continue;
                    }
                    let (mut sum, mut all) = (gives[k], 1e-4);
                    for j in [k - 1, k + 1, k - nx, k + nx] {
                        if free[j] {
                            sum += f[j];
                            all += 1.0;
                        }
                    }
                    let d = 1.85 * (sum / all - f[k]);
                    f[k] += d;
                    moved = moved.max(d.abs());
                }
                if turn > 20 && moved < 1e-4 {
                    break;
                }
            }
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
        let wet = |i: usize| 1.0 - (-film[i] / 0.035).exp();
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
                if c.n.y.abs() < 0.7 && high < 1.2 * PITCH {
                    (1.0, 0.6)
                } else if rain > 0.0 {
                    (1.0, 0.25 * rain)
                } else {
                    (1.0, 0.5 * wet(i))
                }
            })
            .collect();
        let damp = self.damp(s, 0.7, &fed, 28);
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
                    dirt: if ground {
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
    /// How much of each cell is gone, in metres.
    gone: Vec<f32>,
}
impl Aged {
    pub fn new(meshes: &[&Mesh], past: &Past) -> Self {
        let skin = Skin::new(meshes);
        let marks = past.marks(&skin);
        if let Ok(d) = std::env::var("AGED") {
            let mut o = Vec::new();
            for (c, m) in skin.cells.iter().zip(&marks) {
                let t = m.tint();
                for x in [
                    c.p.x, c.p.y, c.p.z, c.n.x, c.n.y, c.n.z, t.x, t.y, t.z, t.w, m.runs, m.lime,
                    m.damp, m.salt, m.pool, m.soot, m.feet, m.dirt,
                ] {
                    o.extend(x.to_le_bytes());
                }
            }
            std::fs::write(format!("{d}/{}.f32", past.seed), o).unwrap();
        }
                let tints = marks.iter().map(Marks::tint).collect();
        // (Next to one another they wear as one: what a grain loses its neighbour lacks.)
        let own: Vec<f32> = marks.iter().map(Marks::gone).collect();
        let gone = (0..skin.count())
            .map(|i| {
                let l = skin.beside(i);
                let near: f32 = l.iter().map(|j| own[*j as usize]).sum();
                (own[i] + near) / (1 + l.len()) as f32
            })
            .collect();
        Aged { skin, tints, gone }
    }
    /// What is left there of the colour, then of the roughness; `n`: only by cells that are turned as it is.
    pub fn at(&self, p: Vec3, n: Option<Vec3>) -> Vec4 {
        let (mut sum, mut all) = (Vec4::ZERO, 0.0);
        self.skin.around(p, 1, |j, c| {
            let mut by = (-c.p.distance_squared(p) / (0.55 * PITCH * PITCH)).exp() * c.area;
            if let Some(n) = n {
                by *= (0.15 + c.n.dot(n)).max(0.0).powi(2);
            }
            sum += self.tints[j as usize] * by;
            all += by;
        });
        if all > 1e-12 {
            return sum / all;
        }
        match n {
            Some(_) => self.at(p, None),
            None => Vec4::ONE,
        }
    }
        /// How far a point has gone, and which way: into the stone. (By the point alone, so that two stones that meet there still do.)
    fn worn(&self, p: Vec3) -> Vec3 {
        let (mut sum, mut out, mut all) = (0.0, Vec3::ZERO, 0.0);
        self.skin.around(p, 1, |j, c| {
            let by = (-c.p.distance_squared(p) / (0.55 * PITCH * PITCH)).exp() * c.area;
            sum += self.gone[j as usize] * by;
            out += c.n * by;
            all += by;
        });
        if all > 1e-12 { -out.normalize_or_zero() * (sum / all) } else { Vec3::ZERO }
    }
    /// Cuts the triangles of a mesh wherever this changes along one of their sides and nobody would see it, then lays it on them. (Whether a side is cut goes
    /// by its two ends alone: the triangles on both sides of it agree, even those of two stones.)
    pub fn lay_on(&self, m: &mut Mesh, finer: bool) {
        for _ in 0..if finer { 4 } else { 0 } {
            if !self.cut(m) {
                break;
            }
        }
        m.over = (m.vertices.as_chunks::<STRIDE>().0.iter())
            .map(|v| {
                                let (p, n) = (Vec3::from_slice(v), Vec3::from_slice(&v[3..]));
                self.at(p, Some(n)).to_array()
            })
            .collect();
        for v in m.vertices.as_chunks_mut::<STRIDE>().0 {
            let p = Vec3::from_slice(v);
            v[..3].copy_from_slice(&(p + self.worn(p)).to_array());
        }
    }
    fn cut(&self, m: &mut Mesh) -> bool {
        let wide = |a: Vec3, b: Vec3| {
            let l = a.distance(b);
            if l < 1.5 * PITCH {
                return false;
            }
            let (from, to) = (self.at(a, None), self.at(b, None));
            let gone = (self.worn(a), self.worn(b));
            let n = (l / PITCH).ceil() as u32;
            (1..n).any(|k| {
                let t = k as f32 / n as f32;
                let p = a.lerp(b, t);
                let d = (self.at(p, None) - from.lerp(to, t)).abs();
                d.x.max(d.y).max(0.6 * d.w) > 0.045
                    || self.worn(p).distance(gone.0.lerp(gone.1, t)) > 0.0015
            })
        };
        let mut middles: Fast<u64, Option<u32>> = Fast::default();
        let old = std::mem::take(&mut m.indices);
        let mut some = false;
        for t in old.as_chunks::<3>().0 {
            let mut middle = |a: u32, b: u32| -> Option<u32> {
                let (a, b) = (a.min(b), a.max(b));
                *middles
                    .entry(u64::from(a) << 32 | u64::from(b))
                    .or_insert_with(|| {
                        let (p, q) = (m.place(a), m.place(b));
                        // (From the same end for all who share it, or the last bit could differ.)
                        let from = p.to_array().partial_cmp(&q.to_array());
                        let (p, q) = if from == Some(std::cmp::Ordering::Greater) {
                            (q, p)
                        } else {
                            (p, q)
                        };
                        wide(p, q).then(|| {
                            let [x, y] = [a, b].map(|i| i as usize * STRIDE);
                            let mut own: [f32; STRIDE] = std::array::from_fn(|k| {
                                (m.vertices[x + k] + m.vertices[y + k]) / 2.0
                            });
                            let n = Vec3::from_slice(&own[3..]).normalize_or(Vec3::Y);
                            own[3..6].copy_from_slice(&n.to_array());
                            m.vertices.extend(own);
                            m.count() - 1
                        })
                    })
            };
            let [a, b, c] = *t;
            let (ab, bc, ca) = (middle(a, b), middle(b, c), middle(c, a));
            some |= ab.or(bc).or(ca).is_some();
            match (ab, bc, ca) {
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
        some
    }
}
#[cfg(test)]
mod tests {
    #[test]
    fn times() {
        use crate::{dress, halls::Halls};
        let b = Halls::read(&serde_json::from_str(include_str!("../examples/halls.json")).unwrap());
        let t = std::time::Instant::now();
        let d = dress::halls::dress(&[b.unwrap()], &[]);
        println!(
            "{:?} {} triangles",
            t.elapsed(),
            d.parts.iter().map(|p| p.mesh.triangles()).sum::<usize>()
        );
    }
}
