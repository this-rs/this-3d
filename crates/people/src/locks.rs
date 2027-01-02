//! Long hair, and hair that coils. It leaves the head from a parting, falls, and rests on what it meets — the skull, the neck, the shoulders —, by locks: a few hundred of them find their
//! way, and the hairs of each go along it, spread at the root, gathered at the tip, each coiling as its own weight lets it (`coil`). Combed out, it stands instead, and is cut round. Wound,
//! it goes by the ropes it is in (`ropes`).

use crate::coil::Coil;
use crate::fibre::{Grown, Shade};
use crate::genes::{Dice, Genes, Style as Worn, lisse};
use crate::hair::{Crown, Ground};
use crate::hair_anchor::RootAnchor;
use crate::noise::{cloud, draw};
use crate::rays::each;
use crate::ropes::{self, Rope, Seat};
use crate::zones;
use glam::{IVec3, Quat, Vec3};
use std::collections::HashMap;
use std::f32::consts::TAU;

/// How many points the way of a lock has. (A hair has as many as its turns ask for: `points`.)
pub const NODES: usize = 24;
/// The points of all the hair of a head, more or less: hair that needs more of them has fewer, thicker hairs.
const ALL: f32 = 2.7e6;
/// How much scalp there is (square centimetres).
const SCALP: f32 = 370.0;

/// From how curly on it goes round and round.
const CURLS: f32 = 0.28;

/// A long hair: its points, from the root; its colour where it leaves the skin; how wide it is (metres); the triangle that holds it. What it is further on is asked of who grew it
/// (`fibre::Grown`), by its root.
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
    /// How long it is (metres).
    pub fn length(&self) -> f32 {
        self.nodes.windows(2).map(|w| w[0].distance(w[1])).sum()
    }
    /// What it is, `t` of the way to its tip, on the head of `own`: its colour, how it bends light, how worn it is.
    pub fn at(&self, own: &Grown, t: f32) -> Shade {
        own.at(self.nodes[0]).at(t * self.length())
    }
    /// Where it is, `t` of the way to its tip: through its points, not from one to the next.
    pub fn place(&self, t: f32) -> Vec3 {
        let l = &self.nodes;
        let last = l.len() - 1;
        let x = t.clamp(0.0, 1.0) * last as f32;
        let j = (x as usize).min(last - 1);
        let [a, b, c, e] = [j.saturating_sub(1), j, j + 1, (j + 2).min(last)].map(|k| l[k]);
        let t = x - j as f32;
        0.5 * (2.0 * b
            + (c - a) * t
            + (2.0 * a - 5.0 * b + 4.0 * c - e) * t * t
            + (3.0 * b - a - 3.0 * c + e) * t * t * t)
    }
    /// The way it goes, its turns forgotten: the middle of what is around that place.
    pub fn way(&self, t: f32) -> Vec3 {
        let last = self.nodes.len() - 1;
        if last < NODES {
            return self.place(t);
        }
        let j = (t.clamp(0.0, 1.0) * last as f32).round() as usize;
        // (As many on each side: none at the root, nor at the tip.)
        let r = j.min(last - j).min(3);
        self.nodes[j - r..=j + r].iter().sum::<Vec3>() / (2 * r + 1) as f32
    }
}

/// How many points each hair of this head has: five or six to a turn, or enough to go round a skull.
pub fn points(g: &Genes) -> usize {
    let long = g.hair.top.max(g.hair.sides);
    let n = match g.hair.style {
        // (It goes round its rope every three centimetres.)
        Worn::Locks => long / 0.030 * 5.5,
        Worn::Afro => {
            let c = Coil::of(g.hair.curl);
            c.reach(c.uncoiled(long), true).1 * 5.5
        }
        Worn::Loose => {
            let (reach, turns) = Coil::of(g.hair.curl).reach(long, false);
            // (A wave needs no more than what a skull does.)
            if g.hair.curl < 0.12 { 0.0 } else { turns * 5.5 }.max(2.0 + reach / 0.012)
        }
    };
    if g.hair.curl < 0.12 && long >= crate::hair::LONG {
        return NODES;
    }
    (n.ceil() as usize + 1).clamp(if long < 0.05 { 9 } else { NODES }, 132)
}

/// How far the skin is, all around it, in a grid.
pub struct Around {
    low: Vec3,
    side: [usize; 3],
    far: Vec<f32>,
}
const CELL: f32 = 0.004;
const REACH: f32 = 0.024;

impl Around {
    pub fn new(places: &[Vec3], normals: &[Vec3], kept: &[bool]) -> Self {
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
                // (Past the edge where a skin ends — a head stops at its shoulders —, one is beside it, not in it.)
                if along >= 0.0 || d.length() > 0.006 && -along < 0.75 * d.length() {
                    d.length()
                } else {
                    -d.length()
                }
            })
            .collect();
        Self { low, side, far }
    }
    /// How far the skin is from here (metres; inside it, less than nothing). Past two centimetres it is only known to be far.
    pub fn read(&self, p: Vec3) -> f32 {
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
    /// Which way is away from it.
    pub fn slope(&self, p: Vec3) -> Vec3 {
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

/// The way a lock takes, from its root. `q`: where the root is on the neutral head, in centimetres; `swept`: how much a hand combs it back off the brow (0: not at all).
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
    swept: f32,
) -> [Vec3; NODES] {
    // (Each stretch between two of its points in some steps: over a head, two centimetres are not straight.)
    const FINE: usize = 3;
    let step = length / ((NODES - 1) * FINE) as f32;
    // From the parting to the side it falls on, and backwards: the more so near the brow.
    let side = if q.x > style.part * 5.0 { 1.0 } else { -1.0 };
    let front = lisse(1.0, 7.5, q.z);
    // (It lies down as it leaves: what lifts it is the hair under it, not its root.)
    let mut way = (normal * (0.16 + 0.30 * g.hair.curl)
        + Vec3::X * side * (1.0 - 0.5 * style.back) / (1.0 + 1.5 * swept)
        // (What grows at the brow goes back over what is behind it, and hides it.)
        + Vec3::NEG_Z * (0.30 + 0.85 * front + style.back + swept)
        + Vec3::Y * (0.20 * front + 0.25 * swept))
        .normalize();
    // (A comb goes along a head, not into it.)
    let up = around.slope(root);
    way = (way - up * (way.dot(up) - 0.12).min(0.0)).normalize_or(way);
    // (At the temples and behind the ears it goes back and down from the root: nothing is parted there.)
    way = way
        .lerp(
            (normal * 0.22 + Vec3::NEG_Z * 0.75 * lisse(-2.0, 4.0, q.z) + Vec3::NEG_Y * 0.8)
                .normalize(),
            0.92 * lisse(9.5, 6.0, q.y) / (1.0 + swept),
        )
        .normalize_or(way);
    // (Hair on the outside lies on hair on the inside: each lock keeps off the skin by its own depth.)
    let layer = 0.003 + style.full * (0.003 + 0.006 * draw(own, 1)) * lisse(-4.0, 8.0, q.y);
    let mut p = root;
    let mut nodes = [root; NODES];
    for s in 1..=(NODES - 1) * FINE {
        let t = s as f32 / ((NODES - 1) * FINE) as f32;
        // Its weight, its stiffness, the waves it goes by.
        // (What coils is light for its size, and holds itself up.)
        let heavy = Vec3::NEG_Y
            * (0.2 + 0.5 * lisse(0.0, 0.35, t))
            * (step / 0.012).min(2.2)
            * (1.0 - 0.50 * lisse(0.35, 1.0, g.hair.curl));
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
        // (Combed back, it goes over the top of the head before it falls.)
        let combed = Vec3::new(0.12 * side, 0.30 * lisse(0.3, 0.0, t), -1.0)
            * (1.1 * swept * lisse(-3.0, 2.0, c.z));
        let combed = if far < 0.02 && swept > 0.0 {
            let up = around.slope(p);
            combed - up * combed.dot(up).min(0.0)
        } else {
            combed
        };
        way = (way + heavy + (waves + aside + tied + combed) / FINE as f32 + clings * holds)
            .normalize();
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
        // (What comes straight down on a shoulder does not turn back: it goes on along it, forwards or backwards as it came, and over its edge.)
        let (was, went) = (way, to - p);
        way = went.normalize_or(way);
        if went.length() < 0.75 * step || way.dot(was) < 0.35 {
            let up = around.slope(to);
            let aside = Vec3::new(1.3 * p.x, 0.0, p.z + 0.03).normalize_or(Vec3::NEG_Z);
            let along = was + aside * 0.7;
            way = (along - up * along.dot(up)).normalize_or(was);
            way = (way + was * 0.35).normalize_or(was);
        }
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

/// The way of a lock that stands: out from the head, a little its own way.
fn stand(around: &Around, root: Vec3, normal: Vec3, q: Vec3, length: f32, own: IVec3) -> Vec<Vec3> {
    let out = (q - Vec3::new(0.0, 6.5, -1.0)).normalize_or(normal);
    let mut way = (normal * 0.7 + out * 0.5).normalize_or(normal);
    let step = length / (NODES - 1) as f32;
    let mut p = root;
    let mut v = vec![root];
    for k in 1..NODES {
        let t = k as f32 / (NODES - 1) as f32;
        let astray = Vec3::new(
            cloud(p + own.as_vec3() * 0.37, 0.016, 15),
            cloud(p + own.as_vec3() * 0.37, 0.016, 16),
            cloud(p + own.as_vec3() * 0.37, 0.016, 17),
        );
        way = (way + out * 0.10 + astray * 0.34 + Vec3::NEG_Y * (0.9 * step * t)).normalize_or(way);
        p += way * step;
        let lacks = 0.001 - around.read(p);
        if lacks > 0.0 {
            p += around.slope(p) * lacks;
        }
        v.push(p);
    }
    v
}

/// A root of long hair. `A`: what is kept of where it is, if that is asked for.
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
/// How much a lock is combed back, from not at all to right over the head: the first that clears the face is the one.
const COMBS: [f32; 6] = [0.0, 0.25, 0.5, 0.8, 1.2, 1.8];
const BESIDE: usize = 3;
/// (A wisp: some tens of hairs that hold together, inside a lock.)
const WISP: f32 = 0.0034;

/// Where the point is that is strewn in this cell.
fn strewn_at(c: IVec3, size: f32, salt: u32) -> Vec3 {
    (c.as_vec3() + Vec3::new(draw(c, salt), draw(c, salt + 1), draw(c, salt + 2))) * size
}

/// Whether a hair that comes from `root` has come down on a cheek or a brow here: it would go in and out of them.
/// `off`: how far off the skin it is clear of it.
fn lies_on_the_face(p: Vec3, root: Vec3, around: &Around, off: f32) -> bool {
    p.z > 0.045
        && p.x.abs() < 0.071
        && (-0.078..0.088).contains(&p.y)
        && p.distance_squared(root) > 0.008 * 0.008
        // (Going back from its root along a temple, it lies where hair does.)
        && (p.y < root.y - 0.012 || p.z > root.z + 0.006)
        && around.read(p) < off
}

/// Where ropes can leave the head: some places of each of these triangles.
pub fn seats(g: &Genes, ground: &Ground) -> Vec<Seat> {
    let mut d = Dice(g.seed ^ 0x10C7 ^ ground.part as u64);
    let mut v = Vec::new();
    for (t, uv) in ground.triangles.iter().zip(ground.uv) {
        let [a, b, c] = t.map(|i| i as usize);
        let of = |v: &[Vec3]| (v[a] + v[b] + v[c]) / 3.0;
        let q = of(ground.neutral) * 100.0;
        let on = (uv[0] + uv[1] + uv[2]) / 3.0 * zones::SIDE;
        let thick = zones::place(ground.part, on, q, g.recedes()).scalp;
        let area = (ground.places[b] - ground.places[a])
            .cross(ground.places[c] - ground.places[a])
            .length()
            * 0.5e4;
        // (Two to the square centimetre are enough to choose from.)
        if thick < 0.45 || d.one() > 2.2 * area {
            continue;
        }
        v.push(Seat {
            place: of(ground.places),
            normal: of(ground.normals).normalize_or(Vec3::Y),
            neutral: q,
            thick,
            length: g.hair.sides + (g.hair.top - g.hair.sides) * lisse(4.0, 9.0, q.y),
        });
    }
    v
}

/// All the hair of a head that is drawn point by point, on its face and on its scalp: they fall together.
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
                gone,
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
                    gone,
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
    /// How far hair has receded for this root: not at all for one that is still there and makes but down.
    gone: f32,
}
fn grow_core<A: Copy + Send + Sync, O: Send + Clone>(
    g: &Genes,
    grounds: &[Ground; 2],
    kept: &[bool],
    capture: impl Fn(RootSample) -> A,
    finish: impl Fn(Long, A) -> O + Sync,
) -> [Vec<O>; 2] {
    let around = &Around::new(grounds[0].places, grounds[0].normals, kept);
    let mut d = Dice(g.seed ^ 0x10C5);
    let style = Style {
        part: d.both() * 0.55,
        back: if g.hair.curl < 0.7 && d.one() < 0.3 {
            1.0
        } else {
            0.0
        },
        full: d.within(0.7, 1.15) * (1.0 + 0.9 * g.hair.curl),
        // (The wave that an iron gives. What hair does by itself is in each hair: `coil`.)
        wave: 0.0045
            * lisse(0.02, 0.12, g.hair.curl)
            * lisse(0.40, 0.18, g.hair.curl)
            * d.within(0.8, 1.2),
        every: d.within(0.085, 0.125),
        first: d.one(),
    };
    let mut d = Dice(g.seed ^ 0x4A18);
    let (coil, n) = (Coil::of(g.hair.curl), points(g));
    let long = g.hair.top.max(g.hair.sides);
    let stands = g.hair.style == Worn::Afro
        || g.hair.style == Worn::Loose && g.hair.curl > 0.45 && coil.reach(long, true).0 < 0.045;
    // How many there are: a hundred and ten thousand on a brown head, a third more on a fair one, a little fewer on a red one or a black one, and each a little thicker there.
    // (To the square centimetre; and how wide they are, in metres.)
    let fair = lisse(0.45, 0.08, g.hair.brown);
    let red = g.hair.red * (1.0 - 0.5 * g.hair.brown);
    let dark = lisse(0.75, 1.0, g.hair.brown);
    let dense = 182.0 + 48.0 * fair - 36.0 * red - 22.0 * dark;
    let own_wide = 0.000_070 - 0.000_010 * fair + 0.000_006 * red + 0.000_010 * dark;
    // (As many of them as so many points allow, and wider if they are fewer: they hide what is under them all the same.)
    let per = dense.min(ALL / SCALP / n as f32);
    let wider = (dense / per).powf(0.62);
    // (Hair that coils keeps with those that coil as it does, a finger's breadth of them for a ringlet.)
    let ringlets = lisse(0.15, 0.35, g.hair.curl) * lisse(1.0, 0.75, g.hair.curl);
    let wisp_size = WISP * (1.0 + 1.3 * ringlets);
    let (crown, grown) = (Crown::of(g), Grown::of(g));
    // (Wound, it goes by its ropes, that go from one part of the skin to the other.)
    let ropes = if g.hair.style == Worn::Locks {
        let all: Vec<Seat> = grounds.iter().flat_map(|of| seats(g, of)).collect();
        ropes::hang(g, &all, around)
    } else {
        Vec::new()
    };
    // The nearest of points strewn over the head, one in each cell of a grid: which ones, and how far.
    let strewn = |q: Vec3, size: f32, salt: u32| -> [(IVec3, f32); 1 + BESIDE] {
        let cell = (q / size).floor().as_ivec3();
        let mut near = [(cell, f32::MAX); 1 + BESIDE];
        for i in 0..27 {
            let c = cell + IVec3::new(i % 3 - 1, i / 3 % 3 - 1, i / 9 - 1);
            let d = strewn_at(c, size, salt).distance(q);
            if d < near[BESIDE].1 {
                near[BESIDE] = (c, d);
                near.sort_by(|a, b| a.1.total_cmp(&b.1));
            }
        }
        near
    };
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
    // The roots, one by one, each with the lock it belongs to.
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
        let middle = (qa + qb + qc) / 3.0;
        let thick = zones::place(ground.part, on, middle, g.recedes()).scalp;
        let rooted = if thick >= 0.03 || g.recedes() > 0.1 && middle.y > 4.0 {
            crown.at(middle * 0.01)
        } else {
            continue;
        };
        // (At its edge there are as many as further in, but short and fine: that is what makes a hairline, not a row of long ones.)
        // (A narrow one: a finger's breadth of down where hair parts, and one sees a bald place there.)
        let edge = 1.0 - lisse(0.10, 0.42, thick);
        let area = (pb - pa).cross(pc - pa).length() * 0.5 * 1e4;
        let full = if thick < 0.03 {
            0.0
        } else {
            area * per * root_density(thick) * rooted.left
        };
        // (And those that have become down: `hair::Rooted`.)
        let small = area * per * 0.35 * rooted.small.min(1.0);
        let many = full + small;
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
            let wisp = strewn(q * 0.01, wisp_size, 21)[0].0;
            // (A ringlet goes by one way: all its hairs are of the lock that its middle is in.)
            let of = if ringlets > 0.0 && !stands {
                (q * 0.01).lerp(strewn_at(wisp, wisp_size, 21), ringlets)
            } else {
                q * 0.01
            };
            let near = strewn(of, LOCK, 11);
            let beside = std::array::from_fn(|k| {
                let (c, d) = near[k + 1];
                (c, (-(d - near[0].1) / (0.55 * LOCK)).exp())
            });
            let sides = g.hair.sides + (g.hair.top - g.hair.sides) * lisse(4.0, 9.0, q.y);
            // (Two thirds of what would make it end at one height: the rest is layers.)
            let hangs = 0.66 * (place.y - (high - 0.10)) * lisse(0.18, 0.34, sides);
            let sides = (sides + hangs).max(sides * 0.35);
            let down = d.one() * many < small;
            // (One that makes but down is where it was: it is the hair that left, not the root.)
            let gone = if down && thick < 0.03 {
                0.0
            } else {
                g.recedes()
            };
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
                    thick: if gone == g.recedes() {
                        thick
                    } else {
                        zones::place(ground.part, on, middle, gone).scalp
                    },
                    gone,
                }),
                normal,
                q,
                on: rank as u32,
                lock: near[0].0,
                beside,
                wisp,
                length: sides * lisse(0.0, 0.45, thick).max(0.25 + 0.3 * d.one()),
                fine: if down {
                    0.32
                } else {
                    diameter_fraction(thick) * rooted.fine
                },
                short: if down {
                    0.03 + 0.09 * d.one()
                } else if d.one() < 0.80 * edge {
                    0.06 + 0.20 * d.one()
                } else {
                    1.0
                },
            });
            many_of[part] += 1;
        }
    }
    // (One lock after the other, and in it one wisp after the other: hairs that are told one after the other are neighbours.)
    roots.sort_by_key(|r| (r.lock.to_array(), r.wisp.to_array()));
    let salts: Vec<u64> = roots.iter().map(|_| d.bits()).collect();
    let told = |r: &Root<A>, nodes: Vec<Vec3>, d: &mut Dice| {
        let long = Long {
            colour: grown.at(nodes[0]).at(0.0).colour,
            nodes,
            // (At the edge of the hair it is down that became hair: finer.)
            wide: own_wide * d.within(0.82, 1.18) * r.fine * wider,
            on: r.on,
        };
        finish(long, r.anchor)
    };
    let split = |all: Vec<Option<O>>| {
        let mut out = [Vec::new(), Vec::new()];
        for (r, l) in roots.iter().zip(all) {
            out[r.part].extend(l);
        }
        out
    };
    if g.hair.style == Worn::Locks {
        return split(each(roots.len(), |i| {
            let mut d = Dice(salts[i]);
            let (r, own) = (&roots[i], 0.92 + 0.16 * draw(roots[i].wisp, 6));
            let nodes = wind(&ropes, r, around, n, own, &mut d)?;
            // (One that would have to leap to its rope is not in it.)
            let length: f32 = nodes.windows(2).map(|w| w[0].distance(w[1])).sum();
            let most = 2.2 * length / (n - 1) as f32 + 0.004;
            if nodes.windows(2).any(|w| w[0].distance(w[1]) > most) {
                return None;
            }
            Some(told(r, nodes, &mut d))
        }));
    }
    // Each lock's way: from the middle of its roots.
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
    // (How long the hair of a lock is, and how far that goes: what coils looks shorter.)
    let cut: Vec<f32> = keys
        .iter()
        .map(|(own, l)| {
            let looks = l.3 / l.4;
            if g.hair.style == Worn::Afro {
                // (Cut round: by a hand, not by a machine.)
                coil.uncoiled(looks) * (0.95 + 0.07 * draw(*own, 2))
            } else {
                looks * (0.94 + 0.12 * draw(*own, 2) - 0.10 * ringlets * draw(*own, 8))
            }
        })
        .collect();
    let goes: Vec<f32> = cut
        .iter()
        .map(|l| coil.reach(*l, stands).0.max(0.001))
        .collect();
    let root = |i: usize| keys[i].1.0 / keys[i].1.4;
    let falls = |i: usize, swept: f32| {
        let (own, l) = &keys[i];
        let (normal, q) = (l.1.normalize_or(Vec3::Y), l.2 / l.4);
        fall(around, &style, g, root(i), normal, q, goes[i], *own, swept)
    };
    // (What would lie on the brow is combed back, no more than it takes, and what is beside it goes with it, less and less: cut out, it would leave a bare place.)
    let asks: Vec<f32> = each(keys.len(), |i| {
        if stands {
            return 0.0;
        }
        COMBS
            .into_iter()
            .find(|c| {
                let w = falls(i, *c);
                !w.iter().any(|p| lies_on_the_face(*p, w[0], around, 0.009))
            })
            .unwrap_or(COMBS[COMBS.len() - 1])
    });
    let mut ways: Vec<Vec<Vec3>> = each(keys.len(), |i| {
        if stands {
            let (own, l) = &keys[i];
            let normal = l.1.normalize_or(Vec3::Y);
            return stand(around, root(i), normal, l.2 / l.4, goes[i], *own);
        }
        let swept = (0..keys.len())
            .filter(|j| asks[*j] > 0.0)
            .map(|j| asks[j] * lisse(0.040, 0.010, root(i).distance(root(j))))
            .fold(asks[i], f32::max);
        falls(i, swept).to_vec()
    });
    let rank: HashMap<IVec3, usize> = keys.iter().enumerate().map(|(i, k)| (k.0, i)).collect();
    if !stands {
        let (low, top) = grounds[0]
            .places
            .iter()
            .fold((Vec3::MAX, Vec3::MIN), |(a, b), p| (a.min(*p), b.max(*p)));
        let middle = Vec3::new(0.0, top.y - 0.095, low.z + 0.095);
        // (A lock that lost the head and stands out in the air goes the way of the one beside it: one in some hundreds does. Without it, one would see the skin it grows on.)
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
        // (How much hair each is: all that grow there, as much longer than their way as they coil.)
        let thick: Vec<f32> = (0..keys.len())
            .map(|i| {
                let many = keys[i].1.4 * dense / per * cut[i] / goes[i];
                many * std::f32::consts::PI * (own_wide * 0.5).powi(2)
            })
            .collect();
        // (Hair on the outside lies on hair on the inside: over the skull each lock keeps off the skin by its own depth.)
        let layers: Vec<f32> = keys
            .iter()
            .map(|k| 0.001 + style.full * (0.002 + 0.008 * draw(k.0, 1)))
            .collect();
        let loose = LOOSE * (1.0 - 0.6 * g.hair.curl);
        settle(around, &mut ways, &thick, &layers, loose);
        found(&mut ways, 0.022 + 0.020 * g.hair.curl);
    }
    // (The middle of each wisp.)
    let mut wisps: HashMap<IVec3, (Vec3, f32)> = HashMap::new();
    for r in &roots {
        let w = wisps.entry(r.wisp).or_default();
        *w = (w.0 + r.place, w.1 + 1.0);
    }
    split(each(roots.len(), |i| {
        let r = &roots[i];
        let k = rank[&r.lock];
        let (way, middle) = (&ways[k], root(k));
        let mut d = Dice(salts[i]);
        // Between two locks, a hair goes by both of them, and less and less: near the head it is one sheet, that parts further down. (Not across a parting.)
        let mut by = [(k, 0.0f32); BESIDE];
        for (to, (c, much)) in by.iter_mut().zip(&r.beside) {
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
        let (gather, holds) = (
            if stands { 0.0 } else { 0.34 * (1.0 - stray) },
            // (Combed out, nothing holds them together.)
            if stands {
                0.18
            } else {
                (0.62 + 0.26 * ringlets) * (1.0 - stray)
            },
        );
        let shorter = (1.0
            - (0.16 + 0.10 * ringlets) * d.one().powf(2.6 - 0.4 * ringlets)
            - 0.1 * stray
            - 0.2 * free)
            * r.short;
        // (It is cut with its lock: none goes on past the end of it.)
        let length = cut[k] * (r.length / (keys[k].1.3 / keys[k].1.4)).min(1.0) * shorter;
        // How it coils: as those of its wisp do, more or less.
        let turned = coil.path(length, n, (!stands).then_some(cut[k]));
        let hand = if draw(r.wisp, 5) < 0.5 { -1.0 } else { 1.0 };
        // (A wisp whose turns are wider has fewer of them: it is no longer for it.)
        let wide = 0.80 + 0.40 * draw(r.wisp, 7);
        let (size, phase) = (
            wide * (1.0 + 0.12 * (1.0 - 0.7 * ringlets) * d.both()),
            draw(r.wisp, 3) * TAU + if stands { 2.4 } else { 1.2 - 0.85 * ringlets } * d.both(),
        );
        // (All that takes a hair off its lock is as long as it is: a short one has not the room.)
        let has = (length / 0.25).min(1.0);
        let wild = Vec3::new(d.both(), d.both(), d.both())
            * (0.0016 * (1.0 + 1.2 * g.hair.curl) * (1.0 - 0.6 * ringlets) + 0.009 * stray)
            * has;
        let away =
            (r.normal + Vec3::new(d.both(), 0.5 * d.both(), d.both()) * 0.7) * 0.024 * free * has;
        // (What it turns from: a way that it never goes. One that stands goes out from its root; one that falls hardly ever goes forwards.)
        let beside = if stands {
            keys[k].1.1.normalize_or(Vec3::Y).any_orthonormal_vector()
        } else {
            Vec3::new(0.3, 0.2, 0.93)
        };
        let nodes: Vec<Vec3> = turned
            .iter()
            .enumerate()
            .map(|(i, go)| {
                if i == 0 {
                    return r.place - r.normal * 0.0004;
                }
                let t = i as f32 / (n - 1) as f32;
                let x = (go.along / goes[k] * (NODES - 1) as f32).min((NODES - 1) as f32 - 1e-3);
                let (j, f) = (x as usize, x.fract());
                let along = (way[j + 1] - way[j]).normalize_or(Vec3::NEG_Y);
                let side = along.cross(beside).normalize_or(Vec3::X);
                let (s, c) = (phase + hand * go.round / wide * TAU).sin_cos();
                let coils = (side * c + along.cross(side) * s)
                    * (go.off * size * lisse(0.0, 0.007, go.along));
                let share = 1.0 - 0.72 * lisse(0.25, 1.0, t);
                let spread = (1.0 - gather * lisse(0.3, 1.0, t)) * (1.0 + 0.5 * lisse(0.0, 0.5, t));
                let on =
                    |w: &[Vec3], middle: Vec3| w[j].lerp(w[j + 1], f) + (r.place - middle) * spread;
                let (mut p, mut sum) = (on(way, middle), 1.0);
                for (o, much) in by.iter().filter(|g| g.1 > 0.0) {
                    p += on(&ways[*o], root(*o)) * (much * share);
                    sum += much * share;
                }
                let p = p / sum - in_wisp * (holds * lisse(0.05, 0.7, t))
                    + coils
                    + wild * t.powf(1.3)
                    + away * (t * std::f32::consts::PI * 0.62).sin();
                // (Never under the skin: nor between two of its points, that a coil sets further apart.)
                let d = around.read(p);
                let over = 0.001 + (0.12 * go.off).min(0.000_8);
                if d < over {
                    p + around.slope(p) * (over - d)
                } else {
                    p
                }
            })
            .collect();
        // (One that would lie across the throat, or over the face, was brushed away.)
        let across = |p: &Vec3| {
            p.y < -0.070 && p.y > -0.20 && p.x.abs() < 0.046 && p.z > 0.012
                || p.y > -0.10 && p.y < 0.050 && p.x.abs() < 0.060 && p.z > 0.050
                || lies_on_the_face(*p, r.place, around, 0.005)
        };
        // (And none is drawn out: where a head ends, over a body that is not there, what holds a hair off it throws it.)
        let step = length / (n - 1) as f32;
        let torn = |w: &[Vec3]| w[0].distance(w[1]) > 2.2 * step + 0.004;
        if !stands && nodes.iter().any(across) || nodes.windows(2).any(torn) {
            return None;
        }
        // (Nor does straight hair run along a chest: it falls down it. One that lies there by chance is brushed away too.)
        if !stands && g.hair.curl < CURLS && level(&nodes) > 0.025 {
            return None;
        }
        Some(told(r, nodes, &mut d))
    }))
}

/// A hair of a rope: from its root to the rope that holds it, then round and round it, in it or on it.
fn wind<A>(
    ropes: &[Rope],
    r: &Root<A>,
    around: &Around,
    n: usize,
    own: f32,
    d: &mut Dice,
) -> Option<Vec<Vec3>> {
    let (rank, rope) = ropes.iter().enumerate().min_by(|a, b| {
        a.1.root
            .distance_squared(r.place)
            .total_cmp(&b.1.root.distance_squared(r.place))
    })?;
    // (What no rope is near was left out of them: at the nape and before the ears, short hairs.)
    if rope.root.distance(r.place) > 0.024 {
        return None;
    }
    let last = rope.points.len() - 1;
    let step = rope.points[last].distance(rope.points[last - 1]).max(1e-4);
    let long = step * last as f32;
    let goes = long * (0.90 + 0.10 * d.one()) * r.short.max(0.12);
    // (The further it comes from, the longer it takes to join the others.)
    let reach = 0.007 + 1.3 * rope.root.distance(r.place);
    let deep = d.one().sqrt();
    let every = 0.030 * d.within(0.75, 1.5);
    let hand = if d.one() < 0.75 { 1.0 } else { -1.0 };
    let first = d.one() * TAU;
    // (Some come out of it and go back in: it was never combed.)
    let loose = if d.one() < 0.16 {
        d.within(0.25, 1.1)
    } else {
        0.0
    };
    let (often, begin) = (d.within(0.012, 0.03), d.one() * TAU);
    let mut nodes = Vec::with_capacity(n);
    let mut side = Vec3::new(0.3, 0.2, 0.93);
    let mut before = 0usize;
    for i in 0..n {
        let s = goes * i as f32 / (n - 1) as f32;
        if i == 0 {
            nodes.push(r.place - r.normal * 0.0004);
            continue;
        }
        let x = (s / step).min(last as f32 - 1e-3);
        let (j, f) = (x as usize, x.fract());
        let (a, b) = (rope.points[j], rope.points[j + 1]);
        let e = (rope.points[(j + 2).min(last)] - a).normalize_or(Vec3::NEG_Y);
        let c = (b - rope.points[j.saturating_sub(1)]).normalize_or(Vec3::NEG_Y);
        let along = c.lerp(e, f).normalize_or(e);
        // (Carried along the rope, so that it turns by its own turns alone.)
        for _ in before..=j {
            side = (side - along * side.dot(along)).normalize_or(along.any_orthonormal_vector());
        }
        before = j + 1;
        let side = (side - along * side.dot(along)).normalize_or(along.any_orthonormal_vector());
        // It is not a cable: thicker here, thinner there, and blunt at its end.
        let lump = 1.0
            + 0.20 * cloud(Vec3::new(rank as f32 * 0.31, s, 0.0), 0.013, 51)
            + 0.10 * cloud(Vec3::new(rank as f32 * 0.31, s, 0.0), 0.005, 52);
        let thick = rope.thick * lump * own * (0.55 + 0.45 * lisse(0.0, 0.016, long - s));
        let turn = first
            + hand * TAU * s / every
            + 0.9 * cloud(Vec3::new(first, s, rank as f32), 0.010, 53);
        let out = side * turn.cos() + along.cross(side) * turn.sin();
        let off = thick * (0.30 + 0.66 * deep)
            + thick * 0.55 * loose * (0.5 + 0.5 * (TAU * s / often + begin).sin());
        let on = a.lerp(b, f) + out * off;
        // From its root it lies on the head towards the rope, then goes up in it.
        let joins = lisse(0.0, reach, s);
        let near = r.place
            + r.normal * (0.0012 + 0.25 * s)
            + (rope.root - r.place) * lisse(0.0, 1.2 * reach, s);
        let p = near.lerp(on, joins);
        let lacks = 0.000_8 - around.read(p);
        nodes.push(if lacks > 0.0 {
            p + around.slope(p) * lacks
        } else {
            p
        });
    }
    Some(nodes)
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
    mask.max(0.95 * lisse(0.03, 0.16, mask))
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

#[cfg(test)]
mod tests {
    use super::*;
    use std::f32::consts::PI;

    /// Of the roots sown in each piece of this head a centimetre wide, how many have a hair: the worst piece of those that have hair, where it is (centimetres), and the share of all.
    fn worst(g: &Genes) -> (f32, IVec3, f32) {
        use crate::model::{Model, Part};
        let m = Model::shipped();
        let normals = crate::surface::normals(&m.neutral, &m.quads);
        let of = |parts: &[Part]| {
            let mut kept = vec![false; m.neutral.len()];
            for q in m.quads.iter().filter(|q| parts.contains(&q.part)) {
                for i in q.at {
                    kept[i as usize] = true;
                }
            }
            kept
        };
        let seen = vec![1.0; m.neutral.len()];
        let kept = of(&[Part::Face, Part::Scalp]);
        let drawn = [Part::Face, Part::Scalp].map(|part| {
            let (mut triangles, mut uv) = (Vec::new(), Vec::new());
            for q in m.quads.iter().filter(|q| q.part == part) {
                for t in [[0, 1, 2], [0, 2, 3]] {
                    if q.at[t[1]] != q.at[t[2]] {
                        triangles.push(t.map(|j| q.at[j]));
                        uv.push(t.map(|j| m.uv[q.uv[j] as usize]));
                    }
                }
            }
            (part, triangles, uv)
        });
        let grounds = drawn.each_ref().map(|(part, triangles, uv)| Ground {
            part: *part,
            triangles,
            uv,
            places: &m.neutral,
            normals: &normals,
            neutral: &m.neutral,
            seen: &seen,
        });
        let sown = std::cell::RefCell::new(Vec::new());
        let has = grow_core(
            g,
            &grounds,
            &kept,
            |r| {
                // (Only where hair is full: a hairline thins out by itself.)
                if r.thick > 0.9 {
                    sown.borrow_mut().push(r.q);
                }
                (r.q, r.thick > 0.9)
            },
            |_, at| at,
        );
        let of = |q: Vec3| (q / 1.4).floor().as_ivec3();
        let mut cells: HashMap<IVec3, [u32; 2]> = HashMap::new();
        for q in sown.borrow().iter() {
            cells.entry(of(*q)).or_default()[0] += 1;
        }
        for (q, _) in has.iter().flatten().filter(|h| h.1) {
            cells.entry(of(*q)).or_default()[1] += 1;
        }
        let all = cells
            .values()
            .fold([0, 0], |a, c| [a[0] + c[0], a[1] + c[1]]);
        let (at, c) = cells
            .iter()
            .filter(|c| c.1[0] > 40)
            .min_by(|a, b| {
                let r = |c: &[u32; 2]| c[1] as f32 / c[0] as f32;
                r(a.1).total_cmp(&r(b.1))
            })
            .unwrap();
        (
            c[1] as f32 / c[0] as f32,
            *at,
            all[1] as f32 / all[0] as f32,
        )
    }

    #[test]
    fn a_head_of_hair_has_no_hole() {
        // Hair of a finger's length to a hand's, that hangs, waves or coils: it all came down over the brow, where it was cut out with its root.
        for top in [0.02, 0.05, 0.09, 0.14, 0.2, 0.34] {
            for curl in [0.05, 0.3, 0.5, 0.9] {
                for seed in [11, 31] {
                    let mut g = Genes::drawn(seed, -1.0, 30.0, 0.3);
                    (g.hair.top, g.hair.sides, g.hair.curl) = (top, top * 0.93, curl);
                    (g.hair.style, g.hair.gone) = (Worn::Loose, 0.0);
                    if !g.hair.winds() {
                        continue;
                    }
                    let (least, at, all) = worst(&g);
                    // (Past a hand, some of what grows before an ear or at the nape would lie on a cheek or across a throat, on a head without shoulders.)
                    let asked = if top > 0.3 { 0.15 } else { 0.3 };
                    assert!(
                        least > asked && all > 0.88,
                        "{top} m, curl {curl}, seed {seed}: {least} of its hair in the piece {at}, {all} in all"
                    );
                }
            }
        }
    }

    #[test]
    fn a_hair_that_coils_has_the_points_it_needs() {
        let of = |curl: f32, top: f32, style: Worn| {
            let mut g = Genes::drawn(1, -1.0, 30.0, 0.1);
            (g.hair.curl, g.hair.top, g.hair.sides, g.hair.style) = (curl, top, top, style);
            points(&g)
        };
        assert_eq!(of(0.0, 0.3, Worn::Loose), NODES);
        assert!(of(0.5, 0.3, Worn::Loose) > 40);
        assert!(of(1.0, 0.09, Worn::Afro) > 50);
        assert!(of(1.0, 0.012, Worn::Loose) < 16);
        assert!((24..=88).contains(&of(1.0, 0.3, Worn::Locks)));
    }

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
