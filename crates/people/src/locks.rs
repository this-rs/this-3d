//! Long hair. It leaves the head from a parting, falls, and rests on what it meets — the skull, the neck, the shoulders —, by locks: a few hundred of them find their way, and
//! the hairs of each follow it, spread at the root, gathered at the tip, curled as they are.

use crate::genes::{Dice, Genes, lisse};
use crate::hair::{Ground, dye};
use crate::hair_anchor::RootAnchor;
use crate::noise::{cloud, draw};
use crate::rays::each;
use crate::zones;
use glam::{IVec3, Quat, Vec3};
use std::collections::HashMap;
use std::f32::consts::TAU;

/// How many points the way of a lock has.
pub const NODES: usize = 24;
/// How many a hair of it has: as many, or enough to tell its curls.
pub fn points(curl: f32) -> usize {
    if curl < CURLS { NODES } else { 40 }
}
/// From how curly on it goes round and round.
const CURLS: f32 = 0.28;

/// A long hair: its points, from the root; its colour; how wide it is (metres); the triangle that holds it.
#[derive(Debug, Clone, Default)]
pub struct Long {
    pub nodes: Vec<Vec3>,
    pub colour: Vec3,
    pub wide: f32,
    pub on: u32,
}

/// Opt-in source-root record, separate from the source-compatible render guide.
#[derive(Debug, Clone)]
pub struct AnchoredLong {
    pub(crate) long: Long,
    pub anchor: RootAnchor,
    pub(crate) admission_applied: bool,
}
impl std::ops::Deref for AnchoredLong {
    type Target = Long;
    fn deref(&self) -> &Long {
        &self.long
    }
}
impl AnchoredLong {
    pub fn into_long(self) -> Long {
        self.long
    }
}

impl Long {
    /// Its colour, `t` of the way to its tip: the sun and the comb have had more time there.
    pub fn at(&self, t: f32) -> Vec3 {
        let worn = 0.84 + 0.46 * t * t;
        self.colour * Vec3::new(worn, worn.powf(0.94), worn.powf(0.8))
    }
}

/// How far the skin is, all around it, in a grid.
struct Around {
    low: Vec3,
    side: [usize; 3],
    far: Vec<f32>,
}
const CELL: f32 = 0.004;
const REACH: f32 = 0.024;

impl Around {
    fn new(places: &[Vec3], normals: &[Vec3], kept: &[bool]) -> Self {
        let (a, b) = places
            .iter()
            .zip(kept)
            .filter(|x| *x.1)
            .fold((Vec3::MAX, Vec3::MIN), |(a, b), (p, _)| {
                (a.min(*p), b.max(*p))
            });
        let low = a - Vec3::splat(REACH + CELL);
        let side = ((b + Vec3::splat(REACH + CELL) - low) / CELL)
            .ceil()
            .to_array()
            .map(|x| x as usize + 1);
        let mut near = vec![(f32::MAX, u32::MAX); side.iter().product()];
        for (i, p) in places.iter().enumerate().filter(|(i, _)| kept[*i]) {
            let (from, to) = (
                ((*p - Vec3::splat(REACH) - low) / CELL).ceil(),
                ((*p + Vec3::splat(REACH) - low) / CELL).floor(),
            );
            for z in from.z as usize..=to.z as usize {
                for y in from.y as usize..=to.y as usize {
                    for x in from.x as usize..=to.x as usize {
                        let d = (low + Vec3::new(x as f32, y as f32, z as f32) * CELL)
                            .distance_squared(*p);
                        let c = &mut near[(z * side[1] + y) * side[0] + x];
                        if d < c.0 {
                            *c = (d, i as u32);
                        }
                    }
                }
            }
        }
        // Inside or outside: which side of the nearest point. (What no point is near is outside, but for what lies deep in.)
        let far = near
            .iter()
            .enumerate()
            .map(|(k, (_, i))| {
                if *i == u32::MAX {
                    return REACH;
                }
                let p = low
                    + Vec3::new(
                        (k % side[0]) as f32,
                        (k / side[0] % side[1]) as f32,
                        (k / side[0] / side[1]) as f32,
                    ) * CELL;
                let d = p - places[*i as usize];
                let along = d.dot(normals[*i as usize]);
                if along >= 0.0 {
                    d.length()
                } else {
                    -d.length()
                }
            })
            .collect();
        Self { low, side, far }
    }
    fn read(&self, p: Vec3) -> f32 {
        let q = (p - self.low) / CELL;
        if q.min_element() < 0.0
            || q.x >= (self.side[0] - 1) as f32
            || q.y >= (self.side[1] - 1) as f32
            || q.z >= (self.side[2] - 1) as f32
        {
            return REACH;
        }
        let c = q.floor();
        let f = q - c;
        let v = |x: usize, y: usize, z: usize| {
            self.far[((c.z as usize + z) * self.side[1] + c.y as usize + y) * self.side[0]
                + c.x as usize
                + x]
        };
        let l = |a: f32, b: f32, t: f32| a + (b - a) * t;
        l(
            l(
                l(v(0, 0, 0), v(1, 0, 0), f.x),
                l(v(0, 1, 0), v(1, 1, 0), f.x),
                f.y,
            ),
            l(
                l(v(0, 0, 1), v(1, 0, 1), f.x),
                l(v(0, 1, 1), v(1, 1, 1), f.x),
                f.y,
            ),
            f.z,
        )
    }
    fn slope(&self, p: Vec3) -> Vec3 {
        let e = CELL * 0.75;
        Vec3::new(
            self.read(p + Vec3::X * e) - self.read(p - Vec3::X * e),
            self.read(p + Vec3::Y * e) - self.read(p - Vec3::Y * e),
            self.read(p + Vec3::Z * e) - self.read(p - Vec3::Z * e),
        )
        .normalize_or(Vec3::Y)
    }
}

/// How a head wears it: where it parts (from one ear, −1, to the other, 1), whether it is pulled back, and how full it is.
struct Style {
    part: f32,
    back: f32,
    full: f32,
    /// How far its waves go from side to side, in how much of its length one goes by (metres), and where on the head they begin.
    wave: f32,
    every: f32,
    first: f32,
}

/// The way a lock takes, from its root. `q`: where the root is on the neutral head, in centimetres.
#[allow(clippy::too_many_arguments)]
fn fall(
    around: &Around,
    style: &Style,
    g: &Genes,
    root: Vec3,
    normal: Vec3,
    q: Vec3,
    length: f32,
    own: IVec3,
) -> [Vec3; NODES] {
    // (Each stretch between two of its points in some steps: over a head, two centimetres are not straight.)
    const FINE: usize = 3;
    let step = length / ((NODES - 1) * FINE) as f32;
    // From the parting to the side it falls on, and backwards: the more so near the brow.
    let side = if q.x > style.part * 5.0 { 1.0 } else { -1.0 };
    let front = lisse(1.0, 7.5, q.z);
    // (It lies down as it leaves: what lifts it is the hair under it, not its root.)
    let mut way = (normal * (0.16 + 0.30 * g.hair.curl)
        + Vec3::X * side * (1.0 - 0.5 * style.back)
        // (What grows at the brow goes back over what is behind it, and hides it.)
        + Vec3::NEG_Z * (0.30 + 0.85 * front + style.back)
        + Vec3::Y * 0.20 * front)
        .normalize();
    // (At the temples and behind the ears it goes back and down from the root: nothing is parted there.)
    way = way
        .lerp(
            (normal * 0.22 + Vec3::NEG_Z * 0.75 * lisse(-2.0, 4.0, q.z) + Vec3::NEG_Y * 0.8)
                .normalize(),
            0.92 * lisse(9.5, 6.0, q.y),
        )
        .normalize_or(way);
    // (Hair on the outside lies on hair on the inside: each lock keeps off the skin by its own depth.)
    let layer = 0.003 + style.full * (0.003 + 0.006 * draw(own, 1)) * lisse(-4.0, 8.0, q.y);
    let mut p = root;
    let mut nodes = [root; NODES];
    for s in 1..=(NODES - 1) * FINE {
        let t = s as f32 / ((NODES - 1) * FINE) as f32;
        // Its weight, its stiffness, the waves it goes by.
        let heavy = Vec3::NEG_Y * (0.2 + 0.5 * lisse(0.0, 0.35, t)) * (step / 0.012).min(2.2);
        // (On a head it is held by the hair around it; on a shoulder it only lies.)
        let holds = 0.10 + 0.50 * lisse(-0.13, -0.06, p.y);
        // It clings: to the hair under it, and past the jaw to the neck, that hair hides.
        let far = around.read(p);
        let clings = if s < 2 {
            Vec3::ZERO
        } else if far < REACH * 0.95 {
            -around.slope(p) * lisse(-0.001, 0.007, far - layer) * 0.85
        } else {
            // (Past it, it hangs: a little towards the back, where the shoulders let it through.)
            Vec3::new(-0.35 * p.x, 0.0, -0.05 - p.z).normalize_or_zero()
                * 0.12
                * lisse(0.0, 0.06, p.z + 0.05)
        };
        // (Those of a whole side of the head, those of each lock.)
        let waves = Vec3::new(
            cloud(p + own.as_vec3(), 0.045, 5),
            0.0,
            cloud(p + own.as_vec3(), 0.045, 6),
        ) * (0.07 + 0.16 * g.hair.curl)
            + Vec3::new(cloud(p, 0.085, 7), 0.0, cloud(p, 0.085, 8))
                * (0.20 + 0.25 * g.hair.curl)
                * lisse(0.15, 0.5, t);
        // (And the wave it was given, by an iron or by its nature: locks that are neighbours go by it together, a little apart. It begins under the cheekbones.)
        let gone = t * length;
        let phase = TAU * (gone / (style.every * (0.88 + 0.24 * draw(own, 5))) + style.first)
            + 2.2 * cloud(q * 0.01, 0.06, 9)
            + 1.1 * (draw(own, 6) - 0.5);
        let across = way.cross(Vec3::new(p.x, 0.0, p.z + 0.02).normalize_or(Vec3::Z));
        let out_ = Vec3::new(p.x, 0.0, p.z + 0.02).normalize_or(Vec3::Z);
        let waves = waves
            + (across * phase.sin() * 0.8 + out_ * phase.cos() * 0.6)
                * (style.wave * TAU / style.every)
                * lisse(0.05, 0.17, gone);
        // It keeps out of the face.
        let c = p * 100.0;
        let out = lisse(6.0, 9.0, c.z) * lisse(6.4, 4.0, c.x.abs()) * lisse(-9.0, -6.0, c.y);
        // (And off the throat, where nothing holds it.)
        let throat = lisse(-1.0, 2.0, c.z)
            * lisse(7.0, 4.5, c.x.abs())
            * lisse(-7.0, -9.0, c.y)
            * lisse(-34.0, -24.0, c.y);
        let aside = Vec3::new(c.x.signum() * 0.55, 0.0, -0.45) * out
            + Vec3::new(c.x.signum() * 1.6, 0.0, -0.3) * throat;
        let tied = if style.back > 0.5 {
            (Vec3::new(0.0, 0.045, -0.112) - p).normalize_or_zero() * 0.5 * lisse(0.5, 0.1, t)
        } else {
            Vec3::ZERO
        };
        way = (way + heavy + (waves + aside + tied) / FINE as f32 + clings * holds).normalize();
        // (Near the head it lies on it, and does not leave it by its own stiffness.)
        if far < 0.02 {
            let up = around.slope(p);
            way = (way - up * way.dot(up).max(0.0) * 0.5 * lisse(0.0, 0.003, far - 0.4 * layer))
                .normalize_or(way);
        }
        let mut to = p + way * step;
        // On the skin it slides.
        let over = layer * lisse(0.0, 0.12, t) + 0.001;
        for _ in 0..3 {
            let d = around.read(to);
            if d >= over {
                break;
            }
            to += around.slope(to) * (over - d);
        }
        way = (to - p).normalize_or(way);
        p += way * step;
        if s % FINE == 0 {
            nodes[s / FINE] = p;
        }
    }
    nodes
}

/// How much of a room is hair, where it is loose (the rest is air): a head of a hundred thousand of them, forty centimetres long, is a sheet a centimetre thick over the ears.
const LOOSE: f32 = 0.075;
/// The cells of the grid that tells how much there is (metres).
const ROOM: f32 = 0.005;

trait Turns {
    /// This way, turned by a part of what is between it and another.
    fn slerp_to(self, to: Self, part: f32) -> Self;
}
impl Turns for Vec3 {
    fn slerp_to(self, to: Self, part: f32) -> Self {
        Quat::IDENTITY.slerp(Quat::from_rotation_arc(self, to), part) * self
    }
}

/// A lock while it settles: where it is, how fast it goes, how long each of its stretches is, which way each goes on from the one before it when nothing pulls on it, and how much hair
/// it is (square metres, across).
#[derive(Clone, Default)]
struct Falling {
    p: Vec<Vec3>,
    v: Vec<Vec3>,
    long: f32,
    rest: Vec<Vec3>,
    thick: f32,
}

/// All the locks fall together, for two seconds: each has its weight, keeps its length and, as far as it is stiff, its own shape; it lies on the skin and holds to it; and where there
/// is more hair than loose hair takes room, it is pushed to where there is less. That is what makes a head of hair as thick as it is, and what spreads it over a shoulder.
/// (Positions first, one pass from the root: Müller, Kim and Chentanez, "Fast Simulation of Inextensible Hair and Fur", 2012; how much there is, on a grid: Petrovic, Henne and
/// Anderson, "Volumetric Methods for Simulation and Rendering of Hair", 2005.)
fn settle(around: &Around, ways: &mut [Vec<Vec3>], thick: &[f32], layers: &[f32], loose: f32) {
    const DT: f32 = 1.0 / 150.0;
    const TIMES: usize = 360;
    let mut all: Vec<Falling> = ways
        .iter()
        .zip(thick)
        .map(|(w, thick)| {
            let long = w.windows(2).map(|w| w[0].distance(w[1])).sum::<f32>() / (NODES - 1) as f32;
            let mut turn = Quat::IDENTITY;
            let mut before = Vec3::Y;
            let rest = w
                .windows(2)
                .map(|w| {
                    let to = (w[1] - w[0]).normalize_or(before);
                    let own = turn.conjugate() * to;
                    turn = Quat::from_rotation_arc(before, to) * turn;
                    before = to;
                    own
                })
                .collect();
            Falling {
                p: w.clone(),
                v: vec![Vec3::ZERO; NODES],
                long,
                rest,
                thick: *thick,
            }
        })
        .collect();
    let (a, b) = all
        .iter()
        .flat_map(|l| &l.p)
        .fold((Vec3::MAX, Vec3::MIN), |(a, b), p| (a.min(*p), b.max(*p)));
    let low = a - Vec3::splat(0.05);
    let side = ((b + Vec3::splat(0.05) - low) / ROOM)
        .ceil()
        .to_array()
        .map(|x| x as usize + 2);
    let cell = |p: Vec3| -> Option<(usize, Vec3)> {
        let q = (p - low) / ROOM;
        let c = q.floor();
        (c.min_element() >= 0.0
            && c.x < (side[0] - 1) as f32
            && c.y < (side[1] - 1) as f32
            && c.z < (side[2] - 1) as f32)
            .then(|| {
                (
                    (c.z as usize * side[1] + c.y as usize) * side[0] + c.x as usize,
                    q - c,
                )
            })
    };
    let corners = |at: usize, f: Vec3| -> [(usize, f32); 8] {
        std::array::from_fn(|k| {
            let (x, y, z) = (k & 1, k >> 1 & 1, k >> 2);
            let of = |n: usize, f: f32| if n == 1 { f } else { 1.0 - f };
            (
                at + x + (y + z * side[1]) * side[0],
                of(x, f.x) * of(y, f.y) * of(z, f.z),
            )
        })
    };
    let whole = side[0] * side[1] * side[2];
    let mut much = vec![0.0f32; whole];
    let mut goes = vec![Vec3::ZERO; whole];
    let mut lies = vec![Vec3::ZERO; whole];
    for time in 0..TIMES {
        if time % 3 == 0 {
            // How much hair is where, and how it goes there.
            much.fill(0.0);
            goes.fill(Vec3::ZERO);
            lies.fill(Vec3::ZERO);
            for l in &all {
                let parts = (l.long / ROOM).ceil().max(1.0) as usize;
                let own = l.thick * l.long / parts as f32 / (ROOM * ROOM * ROOM);
                for n in 0..NODES - 1 {
                    let way = (l.p[n + 1] - l.p[n]).normalize_or(Vec3::NEG_Y);
                    for k in 0..parts {
                        let t = (k as f32 + 0.5) / parts as f32;
                        if let Some((at, f)) = cell(l.p[n].lerp(l.p[n + 1], t)) {
                            let v = l.v[n].lerp(l.v[n + 1], t);
                            for (c, w) in corners(at, f) {
                                much[c] += own * w;
                                goes[c] += v * (own * w);
                                lies[c] += way * (own * w);
                            }
                        }
                    }
                }
            }
            for (v, m) in goes.iter_mut().zip(&much) {
                *v /= m.max(1e-6);
            }
            // (A lock is a centimetre wide: what it is made of is around its line.)
            for step in [1, side[0], side[0] * side[1]] {
                let was = much.clone();
                for i in step..whole - step {
                    much[i] = 0.5 * was[i] + 0.25 * (was[i - step] + was[i + step]);
                }
            }
        }
        let read = |p: Vec3| -> (f32, Vec3) {
            cell(p).map_or((0.0, Vec3::ZERO), |(at, f)| {
                corners(at, f)
                    .iter()
                    .fold((0.0, Vec3::ZERO), |(m, v), (c, w)| {
                        (m + much[*c] * w, v + goes[*c] * *w)
                    })
            })
        };
        let calm = lisse(0.0, 60.0, time as f32);
        let next: Vec<Falling> = {
            let all = &all;
            each(all.len(), |i| {
                let l = &all[i];
                let mut to = l.p.clone();
                for (n, to) in to.iter_mut().enumerate().skip(2) {
                    let (p, v) = (l.p[n], l.v[n]);
                    let (m, with) = read(p);
                    // It goes with the hair around it, and slowly: air holds it.
                    let mut v = v.lerp(with, if m > 0.01 { 0.35 } else { 0.0 }) * 0.94;
                    let press = |p: Vec3| (read(p).0 / loose - 1.0).max(0.0);
                    let e = ROOM;
                    let push = Vec3::new(
                        press(p - Vec3::X * e) - press(p + Vec3::X * e),
                        press(p - Vec3::Y * e) - press(p + Vec3::Y * e),
                        press(p - Vec3::Z * e) - press(p + Vec3::Z * e),
                    ) / (2.0 * e);
                    v += (Vec3::NEG_Y * 9.81 + (push * 0.16).clamp_length_max(60.0)) * DT;
                    *to = p + (v * DT * (0.3 + 0.7 * calm)).clamp_length_max(0.004);
                }
                // Its own shape, stiff where it leaves the head, soft further on; and it lies as the hair around it does.
                let mut turn = Quat::IDENTITY;
                let mut before = Vec3::Y;
                for n in 0..NODES - 1 {
                    let is = (to[n + 1] - to[n]).normalize_or(before);
                    let own = turn * l.rest[n];
                    let stiff = 0.05 + 0.42 * lisse(6.0, 0.0, n as f32);
                    if n > 0 {
                        let beside = cell(to[n].lerp(to[n + 1], 0.5))
                            .map_or(Vec3::ZERO, |(at, f)| {
                                corners(at, f).iter().map(|(c, w)| lies[*c] * *w).sum()
                            });
                        let mut way = is
                            .lerp(own, stiff)
                            .lerp(beside.normalize_or(is), 0.18)
                            .normalize_or(is);
                        // (No hair folds: over two centimetres it turns by a quarter of a right angle, or a little more.)
                        let most = (l.long / 0.045).clamp(0.12, 0.70);
                        let turns = before.angle_between(way);
                        if n > 1 && turns > most {
                            way = before.slerp_to(way, most / turns);
                        }
                        to[n + 1] = to[n] + way * to[n + 1].distance(to[n]);
                    }
                    let is = (to[n + 1] - to[n]).normalize_or(before);
                    turn = Quat::from_rotation_arc(before, is) * turn;
                    before = is;
                }
                // As long as it is, and out of the skin.
                let mut v = vec![Vec3::ZERO; NODES];
                for n in 2..NODES {
                    to[n] = to[n - 1] + (to[n] - to[n - 1]).normalize_or(Vec3::NEG_Y) * l.long;
                    let over = 0.0015
                        + layers[i] * lisse(1.0, 4.0, n as f32) * lisse(-0.10, 0.02, to[n].y);
                    let far = around.read(to[n]);
                    let mut touches = false;
                    if far < over {
                        let out = around.slope(to[n]) * (over - far);
                        to[n] += out;
                        to[n] = to[n - 1] + (to[n] - to[n - 1]).normalize_or(Vec3::NEG_Y) * l.long;
                        touches = true;
                    }
                    // (It falls before a shoulder or behind it, from as wide as a head: hair that is combed, and that moves with who wears it, does not stay out on the round of an arm.)
                    let past = to[n].x.abs() - (0.085 + 5.0 * layers[i]);
                    if past > 0.0 && to[n].y < -0.09 {
                        to[n].x -= to[n].x.signum() * (past * 0.10).min(0.001_5);
                    }
                    // It keeps out of the face.
                    let c = to[n];
                    if c.z > 0.045 && c.x.abs() < 0.058 && c.y > -0.10 && c.y < 0.055 {
                        to[n].x += c.x.signum() * 0.000_6;
                    }
                    v[n] = (to[n] - l.p[n]) / DT;
                    if touches {
                        let up = around.slope(to[n]);
                        let along = v[n] - up * v[n].dot(up);
                        v[n] -= along * 0.10;
                    }
                }
                Falling {
                    p: to,
                    v,
                    long: l.long,
                    rest: l.rest.clone(),
                    thick: l.thick,
                }
            })
        };
        all = next;
    }
    for (w, l) in ways.iter_mut().zip(all) {
        *w = l.p;
    }
}

/// How much of a hair (metres) runs along a chest, or over the round of a shoulder, instead of down it.
fn level(nodes: &[Vec3]) -> f32 {
    nodes
        .windows(2)
        .filter(|w| {
            let (p, way) = (w[0], w[1] - w[0]);
            let chest = p.y < -0.16 && p.z > -0.01 && p.x.abs() < 0.13;
            let shoulder = p.y < -0.15 && p.x.abs() > 0.105;
            (chest || shoulder) && way.y > -0.62 * way.length()
        })
        .map(|w| w[0].distance(w[1]))
        .sum()
}

/// All the long hair of a head, on its face and on its scalp.
pub fn grow(g: &Genes, grounds: &[Ground; 2], kept: &[bool]) -> [Vec<Long>; 2] {
    grow_core(g, grounds, kept, |_| (), |long, ()| long)
}
/// Same native generation, with source-root metadata kept separately.
pub fn grow_anchored(g: &Genes, grounds: &[Ground; 2], kept: &[bool]) -> [Vec<AnchoredLong>; 2] {
    grow_core(
        g,
        grounds,
        kept,
        |sample| {
            let RootSample {
                ground,
                rank,
                ordinal,
                u,
                w,
                q,
                normal,
                thick,
            } = sample;
            let uv = ground.uv[rank];
            RootAnchor {
                part: match ground.part {
                    crate::model::Part::Face => 0,
                    crate::model::Part::Scalp => 1,
                    _ => u32::MAX,
                },
                triangle: rank as u32,
                vertices: ground.triangles[rank],
                seed: g.seed,
                ordinal: ordinal as u32,
                bary: [1.0 - u - w, u, w],
                normal: normal.to_array(),
                scalp_mask: thick,
                root_mask: zones::root_scalp(
                    ground.part,
                    (uv[0] * (1.0 - u - w) + uv[1] * u + uv[2] * w) * zones::SIDE,
                    q,
                    g.hair.gone,
                ),
            }
        },
        |long, anchor| AnchoredLong {
            long,
            anchor,
            admission_applied: false,
        },
    )
}

// With A=(), the legacy path retains no root metadata in either vector and
// never evaluates the local barycentric scalp mask. Only the opt-in callback does.
struct RootSample<'a> {
    ground: &'a Ground<'a>,
    rank: usize,
    ordinal: usize,
    u: f32,
    w: f32,
    q: Vec3,
    normal: Vec3,
    thick: f32,
}
fn grow_core<A: Copy + Send + Sync, O: Send + Clone>(
    g: &Genes,
    grounds: &[Ground; 2],
    kept: &[bool],
    capture: impl Fn(RootSample) -> A,
    finish: impl Fn(Long, A) -> O + Sync,
) -> [Vec<O>; 2] {
    let around = Around::new(grounds[0].places, grounds[0].normals, kept);
    let mut d = Dice(g.seed ^ 0x10C5);
    let style = Style {
        part: d.both() * 0.55,
        back: if g.hair.curl < 0.7 && d.one() < 0.3 {
            1.0
        } else {
            0.0
        },
        full: d.within(0.7, 1.15) * (1.0 + 0.9 * g.hair.curl),
        wave: 0.0045 * lisse(0.02, 0.35, g.hair.curl) * d.within(0.8, 1.2),
        every: d.within(0.085, 0.125),
        first: d.one(),
    };
    let mut d = Dice(g.seed ^ 0x4A18);
    let tone = dye(g.hair.brown, g.hair.red);
    // The roots, one by one, each with the lock it belongs to.
    struct Root<A> {
        part: usize,
        place: Vec3,
        anchor: A,
        normal: Vec3,
        q: Vec3,
        on: u32,
        lock: IVec3,
        /// The locks beside it, and how much each counts; the wisp it is of.
        beside: [(IVec3, f32); BESIDE],
        wisp: IVec3,
        length: f32,
        fine: f32,
        /// What part of its lock's length it has: down that has just become hair is short.
        short: f32,
    }
    const LOCK: f32 = 0.0068;
    const BESIDE: usize = 3;
    // (A wisp: some tens of hairs that hold together, inside a lock.)
    const WISP: f32 = 0.0034;
    // The nearest of points strewn over the head, one in each cell of a grid: which ones, and how far.
    let strewn = |q: Vec3, size: f32, salt: u32| -> [(IVec3, f32); 1 + BESIDE] {
        let cell = (q / size).floor().as_ivec3();
        let mut near = [(cell, f32::MAX); 1 + BESIDE];
        for i in 0..27 {
            let c = cell + IVec3::new(i % 3 - 1, i / 3 % 3 - 1, i / 9 - 1);
            let at = (c.as_vec3() + Vec3::new(draw(c, salt), draw(c, salt + 1), draw(c, salt + 2)))
                * size;
            let d = at.distance(q);
            if d < near[BESIDE].1 {
                near[BESIDE] = (c, d);
                near.sort_by(|a, b| a.1.total_cmp(&b.1));
            }
        }
        near
    };
    // How many there are: a hundred and ten thousand on a brown head, a third more on a fair one, a little fewer on a red one or a black one, and each a little thicker there.
    // (To the square centimetre; and how wide they are, in metres.)
    let fair = lisse(0.45, 0.08, g.hair.brown);
    let red = g.hair.red * (1.0 - 0.5 * g.hair.brown);
    let dark = lisse(0.75, 1.0, g.hair.brown);
    let dense = 182.0 + 48.0 * fair - 36.0 * red - 22.0 * dark;
    let own_wide = 0.000_070 - 0.000_010 * fair + 0.000_006 * red + 0.000_010 * dark;
    // How far down it was cut: hair that hangs from the top and hair that hangs from the nape end together, or almost: what grows higher is longer.
    let high = grounds
        .iter()
        .flat_map(|g| {
            g.triangles
                .iter()
                .flatten()
                .map(|i| g.places[*i as usize].y)
        })
        .fold(f32::MIN, f32::max);
    let mut roots = Vec::new();
    let mut many_of = [0usize; 2];
    for (part, ground, rank, (t, uv)) in grounds.iter().enumerate().flat_map(|(part, ground)| {
        ground
            .triangles
            .iter()
            .zip(ground.uv)
            .enumerate()
            .map(move |(rank, t)| (part, ground, rank, t))
    }) {
        let [a, b, c] = t.map(|i| i as usize);
        let (pa, pb, pc) = (ground.places[a], ground.places[b], ground.places[c]);
        let (qa, qb, qc) = (
            ground.neutral[a] * 100.0,
            ground.neutral[b] * 100.0,
            ground.neutral[c] * 100.0,
        );
        let on = (uv[0] + uv[1] + uv[2]) / 3.0 * zones::SIDE;
        let thick = zones::place(ground.part, on, (qa + qb + qc) / 3.0, g.hair.gone).scalp;
        if thick < 0.03 {
            continue;
        }
        // (At its edge there are as many as further in, but short and fine: that is what makes a hairline, not a row of long ones.)
        // (A narrow one: a finger's breadth of down where hair parts, and one sees a bald place there.)
        let edge = 1.0 - lisse(0.10, 0.42, thick);
        let many = (pb - pa).cross(pc - pa).length()
            * 0.5
            * 1e4
            * dense
            * thick.max(0.95 * lisse(0.03, 0.16, thick));
        for _ in 0..many as usize + usize::from(d.one() < many.fract()) {
            let (mut u, mut w) = (d.one(), d.one());
            if u + w > 1.0 {
                (u, w) = (1.0 - u, 1.0 - w);
            }
            let (place, q) = (
                pa + (pb - pa) * u + (pc - pa) * w,
                qa + (qb - qa) * u + (qc - qa) * w,
            );
            let normal =
                (ground.normals[a] * (1.0 - u - w) + ground.normals[b] * u + ground.normals[c] * w)
                    .normalize_or(Vec3::Y);
            let near = strewn(q * 0.01, LOCK, 11);
            let beside = std::array::from_fn(|k| {
                let (c, d) = near[k + 1];
                (c, (-(d - near[0].1) / (0.55 * LOCK)).exp())
            });
            let sides = g.hair.sides + (g.hair.top - g.hair.sides) * lisse(4.0, 9.0, q.y);
            // (Two thirds of what would make it end at one height: the rest is layers.)
            let hangs = 0.66 * (place.y - (high - 0.10)) * lisse(0.18, 0.34, sides);
            let sides = (sides + hangs).max(sides * 0.35);
            roots.push(Root {
                part,
                place,
                anchor: capture(RootSample {
                    ground,
                    rank,
                    ordinal: many_of[part],
                    u,
                    w,
                    q,
                    normal,
                    thick,
                }),
                normal,
                q,
                on: rank as u32,
                lock: near[0].0,
                beside,
                wisp: strewn(q * 0.01, WISP, 21)[0].0,
                length: sides * lisse(0.0, 0.45, thick).max(0.25 + 0.3 * d.one()),
                fine: 0.40 + 0.60 * lisse(0.0, 0.7, thick),
                short: if d.one() < 0.80 * edge {
                    0.06 + 0.20 * d.one()
                } else {
                    1.0
                },
            });
            many_of[part] += 1;
        }
    }
    // Each lock's way: from the middle of its roots.
    // (One lock after the other, and in it one wisp after the other: hairs that are told one after the other are neighbours.)
    roots.sort_by_key(|r| (r.lock.to_array(), r.wisp.to_array()));
    // (Of each lock: the sums of the places, the normals, the places on the neutral head and the lengths of its hairs, and how many they are.)
    type Sums = (Vec3, Vec3, Vec3, f32, f32);
    let mut locks: HashMap<IVec3, Sums> = HashMap::new();
    for r in &roots {
        let l = locks.entry(r.lock).or_default();
        l.0 += r.place;
        l.1 += r.normal;
        l.2 += r.q;
        l.3 += r.length;
        l.4 += 1.0;
    }
    let mut keys: Vec<(IVec3, Sums)> = locks.into_iter().collect();
    keys.sort_by_key(|k| k.0.to_array());
    // Curls: how wide each is, how far apart, and so how much longer a hair is than the way it goes.
    let coil = 0.0105 * lisse(CURLS - 0.08, 0.85, g.hair.curl);
    let pitch = 0.080 + (0.032 - 0.080) * lisse(CURLS, 0.95, g.hair.curl);
    let round = if g.hair.curl < CURLS { 0.0 } else { coil };
    let winds = (1.0 + (TAU * round / pitch).powi(2)).sqrt();
    let points = points(g.hair.curl);
    let mut ways: Vec<Vec<Vec3>> = each(keys.len(), |i| {
        let (own, l) = &keys[i];
        fall(
            &around,
            &style,
            g,
            l.0 / l.4,
            l.1.normalize_or(Vec3::Y),
            l.2 / l.4,
            l.3 / l.4 * (0.94 + 0.12 * draw(*own, 2)) / winds,
            *own,
        )
        .to_vec()
    });
    let rank: HashMap<IVec3, usize> = keys.iter().enumerate().map(|(i, k)| (k.0, i)).collect();
    let (low, top) = grounds[0]
        .places
        .iter()
        .fold((Vec3::MAX, Vec3::MIN), |(a, b), p| (a.min(*p), b.max(*p)));
    let middle = Vec3::new(0.0, top.y - 0.095, low.z + 0.095);
    // (A lock that lost the head and stands out in the air goes the way of the one beside it: one in some hundreds does. Without it, one would see the skin it grows on.)
    let root = |i: usize| keys[i].1.0 / keys[i].1.4;
    let found = |ways: &mut Vec<Vec<Vec3>>, high: f32| {
        let lost: Vec<bool> = each(ways.len(), |i| {
            let w = &ways[i];
            // (Nor does straight hair leave the head to come back to it lower down: over the ears, what is three centimetres long there is on it, or on what is.)
            let loose = w
                .windows(2)
                .filter(|p| p[0].y > -0.025 && around.read(p[0]) > REACH * 0.96)
                .map(|p| p[0].distance(p[1]))
                .sum::<f32>();
            let alone = g.hair.curl < CURLS && loose > 0.030;
            let most = root(i).distance(middle).max(0.096) + high;
            // (A head is longer than it is wide, and hair stands higher over a brow.)
            alone
                || w.iter().any(|p| {
                    let far =
                        Vec3::new(p.x, 0.0, (p.z + 0.02) * if p.z > 0.0 { 0.86 } else { 1.0 });
                    // (Nor does it stand over the skull further than hair is thick, or go over the face.)
                    p.y > -0.12 && far.length() > 0.152
                        || p.y > middle.y && p.distance(middle) > most
                        || p.y > -0.09 && p.y < 0.045 && p.x.abs() < 0.056 && p.z > 0.050
                })
        });
        let taken: Vec<Option<usize>> = each(keys.len(), |i| {
            if !lost[i] {
                return None;
            }
            (0..keys.len()).filter(|j| !lost[*j]).min_by(|a, b| {
                root(*a)
                    .distance_squared(root(i))
                    .total_cmp(&root(*b).distance_squared(root(i)))
            })
        });
        for (i, from) in taken.iter().enumerate() {
            if let Some(j) = *from {
                let off = root(i) - root(j);
                ways[i] = ways[j]
                    .iter()
                    .enumerate()
                    // (Beside it at first, and less and less.)
                    .map(|(n, p)| *p + off * (1.0 - 0.6 * n as f32 / (NODES - 1) as f32))
                    .collect();
            }
        }
    };
    found(&mut ways, 0.029 + 0.014 * g.hair.curl);
    let thick: Vec<f32> = keys
        .iter()
        .map(|k| k.1.4 * winds * std::f32::consts::PI * (own_wide * 0.5).powi(2))
        .collect();
    // (Hair on the outside lies on hair on the inside: over the skull each lock keeps off the skin by its own depth.)
    let layers: Vec<f32> = keys
        .iter()
        .map(|k| 0.001 + style.full * (0.002 + 0.008 * draw(k.0, 1)))
        .collect();
    settle(
        &around,
        &mut ways,
        &thick,
        &layers,
        LOOSE * (1.0 - 0.6 * g.hair.curl),
    );
    found(&mut ways, 0.022 + 0.020 * g.hair.curl);
    // (The middle of each wisp.)
    let mut wisps: HashMap<IVec3, (Vec3, f32)> = HashMap::new();
    for r in &roots {
        let w = wisps.entry(r.wisp).or_default();
        *w = (w.0 + r.place, w.1 + 1.0);
    }
    let salts: Vec<u64> = roots.iter().map(|_| d.bits()).collect();
    let all: Vec<Option<O>> = each(roots.len(), |i| {
        let r = &roots[i];
        let k = rank[&r.lock];
        let (way, middle) = (&ways[k], keys[k].1.0 / keys[k].1.4);
        let mut d = Dice(salts[i]);
        // Between two locks, a hair goes by both of them, and less and less: near the head it is one sheet, that parts further down. (Not across a parting.)
        let mut goes = [(k, 0.0f32); BESIDE];
        for (to, (c, much)) in goes.iter_mut().zip(&r.beside) {
            if let Some(o) = rank.get(c).copied() {
                let w = &ways[o];
                let apart = |n: usize| w[n].distance(way[n]);
                if apart(NODES / 3) < 0.024 && apart(NODES / 6) < 0.020 {
                    *to = (o, *much);
                }
            }
        }
        let (wisp, many) = wisps[&r.wisp];
        let in_wisp = r.place - wisp / many;
        // (Some hairs leave their lock; most gather towards its tip.)
        let stray = if d.one() < 0.035 { 1.0 } else { 0.0 };
        // (And a few stand off the whole of it: no head of hair has a clean outline.)
        let free = if d.one() < 0.012 {
            d.within(0.3, 0.8)
        } else {
            0.0
        };
        let (gather, holds) = (0.34 * (1.0 - stray), 0.62 * (1.0 - stray));
        let shorter = (1.0 - 0.16 * d.one().powf(2.6) - 0.1 * stray - 0.2 * free) * r.short;
        let (radius, turns, phase) = (
            g.hair.curl.powf(1.4) * 0.0062 * d.within(0.7, 1.3),
            (0.55 + 2.6 * g.hair.curl) * way[0].distance(way[NODES - 1]).max(0.05) / 0.04,
            draw(r.lock, 3) * TAU + 0.9 * d.both(),
        );
        // (All that takes a hair off its lock is as long as it is: a short one has not the room.)
        let has = (r.length * r.short / 0.25).min(1.0);
        let wild = Vec3::new(d.both(), d.both(), d.both()) * (0.0016 + 0.009 * stray) * has;
        let away =
            (r.normal + Vec3::new(d.both(), 0.5 * d.both(), d.both()) * 0.7) * 0.024 * free * has;
        let turned = 0.45 * d.both();
        let nodes: Vec<Vec3> = (0..points)
            .map(|n| {
                let t = n as f32 / (points - 1) as f32;
                if n == 0 {
                    return r.place - r.normal * 0.0004;
                }
                let x = t * shorter * (NODES - 1) as f32;
                let (j, f) = (
                    (x as usize).min(NODES - 2),
                    x - (x as usize).min(NODES - 2) as f32,
                );
                let along = (way[j + 1] - way[j]).normalize_or(Vec3::NEG_Y);
                let side = along.cross(Vec3::new(0.3, 0.2, 0.93)).normalize_or(Vec3::X);
                let (s, c) = (phase + turns * t * TAU).sin_cos();
                // (The hairs of a lock go round together: that is a curl.)
                let gone = x * way[0].distance(way[1]);
                let (s, c, wide) = if round > 0.0 {
                    let (s, c) = (draw(r.lock, 3) * TAU + turned + TAU * gone / pitch).sin_cos();
                    (
                        s,
                        c,
                        round * (0.8 + 0.4 * draw(r.lock, 7)) * lisse(0.008, 0.050, gone),
                    )
                } else {
                    (s, c, radius * has.sqrt() * lisse(0.02, 0.3, t))
                };
                let coil = (side * c + along.cross(side) * s) * wide;
                let share = 1.0 - 0.72 * lisse(0.25, 1.0, t);
                let spread = (1.0 - gather * lisse(0.3, 1.0, t)) * (1.0 + 0.5 * lisse(0.0, 0.5, t));
                let on =
                    |w: &[Vec3], middle: Vec3| w[j].lerp(w[j + 1], f) + (r.place - middle) * spread;
                let (mut p, mut sum) = (on(way, middle), 1.0);
                for (o, much) in goes.iter().filter(|g| g.1 > 0.0) {
                    let l = &keys[*o].1;
                    p += on(&ways[*o], l.0 / l.4) * (much * share);
                    sum += much * share;
                }
                let p = p / sum - in_wisp * (holds * lisse(0.05, 0.7, t))
                    + coil
                    + wild * t.powf(1.3)
                    + away * (t * std::f32::consts::PI * 0.62).sin();
                // (Never under the skin.)
                let d = around.read(p);
                if d < 0.001 {
                    p + around.slope(p) * (0.001 - d)
                } else {
                    p
                }
            })
            .collect();
        // (One that would lie across the throat, or over the face, was brushed away.)
        if nodes.iter().any(|p: &Vec3| {
            p.y < -0.070 && p.y > -0.20 && p.x.abs() < 0.046 && p.z > 0.012
                || p.y > -0.10 && p.y < 0.050 && p.x.abs() < 0.060 && p.z > 0.050
        }) {
            return None;
        }
        // (Nor does straight hair run along a chest: it falls down it. One that lies there by chance is brushed away too.)
        if g.hair.curl < CURLS && level(&nodes) > 0.025 {
            return None;
        }
        let shade = 0.84 + 0.32 * draw(r.lock, 4);
        // (One that is told stands for four or five: it is as white as those are together, or a few white ones would be cords.)
        let grey = (0..5).filter(|_| d.one() < g.hair.grey).count() as f32 / 5.0;
        let colour = (tone * shade * d.within(0.78, 1.24))
            .lerp(Vec3::new(0.40, 0.39, 0.37) * d.within(0.7, 1.1), grey);
        Some(finish(
            Long {
                nodes,
                colour,
                // (At the edge of the hair it is down that became hair: finer.)
                wide: own_wide * d.within(0.82, 1.18) * r.fine,
                on: r.on,
            },
            r.anchor,
        ))
    });
    let mut out = [Vec::new(), Vec::new()];
    for (r, l) in roots.iter().zip(all) {
        out[r.part].extend(l);
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::f32::consts::PI;

    /// A ball as large as a head, and locks that are laid down on it, from its upper half to under it, all as near to it.
    fn fallen(thick: f32) -> (Around, Vec<Vec<Vec3>>, f32) {
        let mut places = Vec::new();
        for i in 0..160 {
            for j in 0..320 {
                let (a, b) = (i as f32 / 159.0 * PI, j as f32 / 320.0 * TAU);
                places.push(Vec3::new(a.sin() * b.cos(), a.cos(), a.sin() * b.sin()));
            }
        }
        let normals = places.clone();
        let places: Vec<Vec3> = places.iter().map(|p| *p * 0.09).collect();
        let around = Around::new(&places, &normals, &vec![true; places.len()]);
        const MANY: usize = 500;
        let long = 0.30;
        let mut ways: Vec<Vec<Vec3>> = (0..MANY)
            .map(|k| {
                // (Strewn evenly over the upper half.)
                let (y, b) = (1.0 - k as f32 / MANY as f32, k as f32 * 2.399_963);
                let from = y.acos();
                (0..NODES)
                    .map(|j| {
                        let s = long * j as f32 / (NODES - 1) as f32;
                        let a = from + s / 0.092;
                        let (a, down) = (a.min(PI * 0.5), (a - PI * 0.5).max(0.0) * 0.092);
                        Vec3::new(a.sin() * b.cos(), a.cos(), a.sin() * b.sin()) * 0.092
                            - Vec3::Y * down
                    })
                    .collect()
            })
            .collect();
        settle(
            &around,
            &mut ways,
            &vec![thick; MANY],
            &vec![0.001; MANY],
            LOOSE,
        );
        (around, ways, long)
    }

    /// Hair that falls down a chest, or on a neck, is left where it is; one that runs along it, or off over a shoulder, is found.
    #[test]
    fn a_hair_that_runs_along_a_chest_is_told_from_one_that_falls_down_it() {
        let line = |from: Vec3, way: Vec3| -> Vec<Vec3> {
            (0..12).map(|k| from + way * (0.01 * k as f32)).collect()
        };
        let front = Vec3::new(0.07, -0.20, 0.08);
        assert!(level(&line(front, Vec3::NEG_Y)) < 1e-6);
        assert!(level(&line(front, Vec3::new(-0.9, -0.3, 0.1))) > 0.09);
        let shoulder = Vec3::new(0.12, -0.17, -0.05);
        assert!(level(&line(shoulder, Vec3::new(0.8, -0.4, 0.0))) > 0.09);
        // (Over a head it goes as it likes.)
        assert!(level(&line(Vec3::new(0.0, 0.10, 0.05), Vec3::NEG_Z)) < 1e-6);
    }

    #[test]
    fn locks_fall_keep_their_length_and_make_room_for_one_another() {
        let stands = |ways: &[Vec<Vec3>]| {
            // (How far from the ball they are, where they pass its middle.)
            let far: Vec<f32> = ways
                .iter()
                .flatten()
                .filter(|p| p.y.abs() < 0.02)
                .map(|p| Vec3::new(p.x, 0.0, p.z).length() - 0.09)
                .collect();
            far.iter().sum::<f32>() / far.len() as f32
        };
        // (A thousand hairs to a lock: as much as there is where those of a whole head come together, at a nape; then a twentieth of that.)
        let area = 1000.0 * std::f32::consts::PI * 0.000_035f32.powi(2);
        let (around, full, long) = fallen(area);
        let (_, few, _) = fallen(area * 0.05);
        for w in &full {
            let l: f32 = w.windows(2).map(|w| w[0].distance(w[1])).sum();
            assert!((l / long - 1.0).abs() < 0.01, "{l} m");
            assert!(
                w[1..].iter().all(|p| around.read(*p) > -0.001),
                "in the ball"
            );
        }
        // They hang, under the ball.
        let hang = full.iter().filter(|w| w[NODES - 1].y < -0.05).count();
        assert!(hang * 100 > full.len() * 95, "{hang} of {}", full.len());
        // And a head of hair is thick: several millimetres on average, that a few hairs do not have.
        let (much, little) = (stands(&full), stands(&few));
        println!("{much:.4} m thick, and {little:.4} with a twentieth of it");
        assert!(much > little + 0.002 && much < 0.03, "{much} {little}");
    }
}

// A root's stable source identity never depends on which other roots are kept.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum RootRejection {
    InvalidAnchor,
    OutsideMask,
    DensityTransition,
}
#[derive(Clone, Debug)]
pub struct AdmissionReceipt {
    /// Number of real long guides after the original finish thinning.
    pub source_count: usize,
    pub kept_count: usize,
    pub rejected: Vec<(RootAnchor, RootRejection)>,
    pub width_adjusted: usize,
}
fn root_density(mask: f32) -> f32 {
    mask.max(0.9 * lisse(0.03, 0.18, mask))
}
fn diameter_fraction(mask: f32) -> f32 {
    0.40 + 0.60 * lisse(0.0, 0.7, mask)
}
fn acceptance(a: &RootAnchor) -> f32 {
    (root_density(a.root_mask) / root_density(a.scalp_mask)).min(1.0)
}
fn independent_draw(a: &RootAnchor) -> f32 {
    // Separate deterministic draw from the original generation/thinning RNG.
    let mut d = Dice(
        a.seed
            ^ (a.part as u64).wrapping_mul(0x9E3779B97F4A7C15)
            ^ (a.ordinal as u64).wrapping_mul(0xBF58476D1CE4E5B9)
            ^ 0x983BE29A7646CD05,
    );
    d.one()
}
/// Post-generation admission: preserve all retained guide coordinates,
/// colours, source IDs, ordering and seed. Never invent missing guides where
/// the local density exceeds the legacy proposal (undercoverage is explicit).
/// Call only after original finish.hair thinning; no change to draw sequence.
pub fn admit_long(roots: &mut Vec<AnchoredLong>) -> AdmissionReceipt {
    let mut report = AdmissionReceipt {
        source_count: roots.len(),
        kept_count: 0,
        rejected: Vec::new(),
        width_adjusted: 0,
    };
    roots.retain_mut(|r| {
        let a = &r.anchor;
        let reject = if !a.valid() || !r.wide.is_finite() || r.wide <= 0.0 {
            Some(RootRejection::InvalidAnchor)
        } else if !a.locally_eligible() {
            Some(RootRejection::OutsideMask)
        } else if independent_draw(a) >= acceptance(a) {
            Some(RootRejection::DensityTransition)
        } else {
            None
        };
        if let Some(reason) = reject {
            report.rejected.push((*a, reason));
            return false;
        }
        let before = diameter_fraction(a.scalp_mask);
        let after = diameter_fraction(a.root_mask);
        if !r.admission_applied && before.to_bits() != after.to_bits() {
            r.long.wide *= after / before;
            report.width_adjusted += 1;
        }
        r.admission_applied = true;
        true
    });
    report.kept_count = roots.len();
    report
}
