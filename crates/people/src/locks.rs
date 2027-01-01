//! Long hair. It leaves the head from a parting, falls, and rests on what it meets — the skull, the neck, the shoulders —, by locks: a few hundred of them find their way, and
//! the hairs of each follow it, spread at the root, gathered at the tip, curled as they are.

use crate::genes::{Dice, Genes, lisse};
use crate::hair::{Ground, dye};
use crate::hair_anchor::RootAnchor;
use crate::noise::{cloud, draw};
use crate::rays::each;
use crate::zones;
use glam::{IVec3, Vec3};
use std::collections::HashMap;
use std::f32::consts::TAU;

/// How many points a long hair has.
pub const NODES: usize = 24;

/// A long hair: its points, from the root; its colour; how wide it is (metres); the triangle that holds it.
#[derive(Debug, Clone)]
pub struct Long {
    pub nodes: [Vec3; NODES],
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
        + Vec3::NEG_Z * (0.30 + 0.30 * front + style.back)
        + Vec3::Y * 0.05 * front)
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

/// All the long hair of a head.
pub fn grow(g: &Genes, ground: &Ground, kept: &[bool], salt: u64) -> Vec<Long> {
    grow_core(g, ground, kept, salt, |_| (), |long, ()| long)
}
/// Same native generation, with source-root metadata kept separately.
pub fn grow_anchored(g: &Genes, ground: &Ground, kept: &[bool], salt: u64) -> Vec<AnchoredLong> {
    grow_core(
        g,
        ground,
        kept,
        salt,
        |sample| anchor_for(g, ground, sample),
        |long, anchor| AnchoredLong {
            long,
            anchor,
            admission_applied: false,
        },
    )
}

// With A=(), the legacy path retains no root metadata in either vector and
// never evaluates the local barycentric scalp mask. Only the opt-in callback does.
struct RootSample {
    rank: usize,
    ordinal: usize,
    u: f32,
    w: f32,
    q: Vec3,
    normal: Vec3,
    thick: f32,
}
fn anchor_for(g: &Genes, ground: &Ground, sample: RootSample) -> RootAnchor {
    let RootSample {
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
}
// The roots, one by one, each with the lock it belongs to.
struct Root<A> {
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
const LOCK: f32 = 0.0095;
const BESIDE: usize = 3;
// (A wisp: some tens of hairs that hold together, inside a lock.)
const WISP: f32 = 0.0034;

fn grow_core<A: Copy + Send + Sync, O: Send + Clone>(
    g: &Genes,
    ground: &Ground,
    kept: &[bool],
    salt: u64,
    capture: impl Fn(RootSample) -> A,
    finish: impl Fn(Long, A) -> O + Sync,
) -> Vec<O> {
    let (roots, salts) = collect_roots(g, ground, salt, capture);
    solve_roots(g, ground, kept, roots, salts, finish)
        .0
        .into_iter()
        .flatten()
        .collect()
}

fn collect_roots<A: Copy>(
    g: &Genes,
    ground: &Ground,
    salt: u64,
    capture: impl Fn(RootSample) -> A,
) -> (Vec<Root<A>>, Vec<u64>) {
    let mut d = Dice(g.seed ^ 0x4A18 ^ salt);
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
    let mut roots = Vec::new();
    for (rank, (t, uv)) in ground.triangles.iter().zip(ground.uv).enumerate() {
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
        let edge = 1.0 - lisse(0.25, 0.75, thick);
        let many = (pb - pa).cross(pc - pa).length()
            * 0.5
            * 1e4
            * 74.0
            * thick.max(0.9 * lisse(0.03, 0.18, thick));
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
                (c, (-(d - near[0].1) / (0.45 * LOCK)).exp())
            });
            let sides = g.hair.sides + (g.hair.top - g.hair.sides) * lisse(4.0, 9.0, q.y);
            roots.push(Root {
                place,
                anchor: capture(RootSample {
                    rank,
                    ordinal: roots.len(),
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
                short: if d.one() < 0.88 * edge {
                    0.05 + 0.16 * d.one()
                } else {
                    1.0
                },
            });
        }
    }
    let salts: Vec<u64> = roots.iter().map(|_| d.bits()).collect();
    (roots, salts)
}

fn solve_roots<A: Copy + Send + Sync, O: Send + Clone>(
    g: &Genes,
    ground: &Ground,
    kept: &[bool],
    roots: Vec<Root<A>>,
    salts: Vec<u64>,
    finish: impl Fn(Long, A) -> O + Sync,
) -> (Vec<Option<O>>, [usize; 2]) {
    let around = Around::new(ground.places, ground.normals, kept);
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
    let tone = dye(g.hair.brown, g.hair.red);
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
    let ways: Vec<Vec<Vec3>> = each(keys.len(), |i| {
        let (own, l) = &keys[i];
        fall(
            &around,
            &style,
            g,
            l.0 / l.4,
            l.1.normalize_or(Vec3::Y),
            l.2 / l.4,
            l.3 / l.4 * (0.82 + 0.3 * draw(*own, 2)),
            *own,
        )
        .to_vec()
    });
    let rank: HashMap<IVec3, usize> = keys.iter().enumerate().map(|(i, k)| (k.0, i)).collect();
    // (A lock that lost the head and stands out in the air is not worn: one in some hundreds does.)
    let lost: Vec<bool> = ways
        .iter()
        .map(|w| {
            w.iter()
                .any(|p| p.y > -0.12 && Vec3::new(p.x, 0.0, p.z + 0.02).length() > 0.150)
        })
        .collect();
    // (The middle of each wisp.)
    let mut wisps: HashMap<IVec3, (Vec3, f32)> = HashMap::new();
    for r in &roots {
        let w = wisps.entry(r.wisp).or_default();
        *w = (w.0 + r.place, w.1 + 1.0);
    }
    let group_counts = [keys.len(), wisps.len()];
    let all = each(roots.len(), |i| {
        let r = &roots[i];
        let k = rank[&r.lock];
        if lost[k] {
            return None;
        }
        let (way, middle) = (&ways[k], keys[k].1.0 / keys[k].1.4);
        let mut d = Dice(salts[i]);
        // Between two locks, a hair goes by both of them, and less and less: near the head it is one sheet, that parts further down. (Not across a parting.)
        let mut goes = [(k, 0.0f32); BESIDE];
        for (to, (c, much)) in goes.iter_mut().zip(&r.beside) {
            if let Some(o) = rank.get(c).copied().filter(|o| !lost[*o]) {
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
        let shorter = (1.0 - 0.26 * d.one().powf(2.2) - 0.2 * stray - 0.25 * free) * r.short;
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
        let nodes = std::array::from_fn(|n| {
            let t = n as f32 / (NODES - 1) as f32;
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
            let coil =
                (side * c + along.cross(side) * s) * (radius * has.sqrt() * lisse(0.02, 0.3, t));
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
        });
        // (One that would lie across the throat was brushed away.)
        if nodes
            .iter()
            .any(|p: &Vec3| p.y < -0.070 && p.y > -0.20 && p.x.abs() < 0.046 && p.z > 0.012)
        {
            return None;
        }
        let shade = 0.84 + 0.32 * draw(r.lock, 4);
        let grey = d.one() < g.hair.grey;
        let colour = if grey {
            Vec3::new(0.40, 0.39, 0.37) * d.within(0.7, 1.1)
        } else {
            tone * shade * d.within(0.78, 1.24)
        };
        Some(finish(
            Long {
                nodes,
                colour,
                // (At the edge of the hair it is down that became hair: finer.)
                wide: d.within(0.000_11, 0.000_15) * r.fine,
                on: r.on,
            },
            r.anchor,
        ))
    });
    (all, group_counts)
}


/// Receipt of the shared aggregation of the *legacy source candidates*.
/// It does not certify a chart-free follicle sampler or new collision geometry.
#[derive(Clone, Debug)]
pub struct SharedGroupReceipt {
    pub candidates: [usize; 2],
    pub separate_locks: [usize; 2],
    pub separate_wisps: [usize; 2],
    pub common_locks: usize,
    pub common_wisps: usize,
    pub solved_locks: usize,
    pub solved_wisps: usize,
    pub rejected: Vec<RootAnchor>,
}

/// The original Face and Scalp proposal streams, solved together by the
/// exact same lock/wisp kernel. The local source identities, order and random
/// salts are retained; only one path and one middle exist per spatial cell.
/// No attempt is made here to reinterpret the original proposal population.
pub(crate) fn grow_shared_head(
    g: &Genes,
    grounds: [&Ground<'_>; 2],
    kept: &[bool],
) -> Result<([Vec<AnchoredLong>; 2], SharedGroupReceipt), &'static str> {
    use crate::model::Part;
    use std::collections::{BTreeSet, HashSet};
    let [face, scalp] = grounds;
    if face.part != Part::Face
        || scalp.part != Part::Scalp
        || !std::ptr::eq(face.places, scalp.places)
        || !std::ptr::eq(face.neutral, scalp.neutral)
        || !std::ptr::eq(face.normals, scalp.normals)
        || !std::ptr::eq(face.seen, scalp.seen)
        || kept.len() != face.places.len()
        || face.neutral.len() != face.places.len()
        || face.normals.len() != face.places.len()
    {
        return Err("unrelated source owners");
    }
    let mut triangles = BTreeSet::new();
    for ground in grounds {
        if ground.triangles.len() != ground.uv.len() {
            return Err("incomplete chart");
        }
        for &t in ground.triangles {
            if t.iter().any(|r| *r as usize >= face.places.len()) {
                return Err("invalid source rank");
            }
            if t[0] == t[1] || t[1] == t[2] || t[0] == t[2] {
                continue;
            }
            let mut k = t;
            k.sort_unstable();
            if !triangles.insert(k) {
                return Err("duplicate source triangle");
            }
        }
    }
    let (mut roots, mut salts) = collect_roots(g, face, Part::Face as u64, |s| anchor_for(g, face, s));
    let (mut head, head_salts) =
        collect_roots(g, scalp, Part::Scalp as u64, |s| anchor_for(g, scalp, s));
    let candidates = [roots.len(), head.len()];
    let cells = |rs: &[Root<RootAnchor>], f: fn(&Root<RootAnchor>) -> IVec3| -> HashSet<IVec3> {
        rs.iter().map(f).collect()
    };
    let a = cells(&roots, |r| r.lock);
    let b = cells(&head, |r| r.lock);
    let c = cells(&roots, |r| r.wisp);
    let d = cells(&head, |r| r.wisp);
    let separate_locks = [a.len(), b.len()];
    let separate_wisps = [c.len(), d.len()];
    let common_locks = a.intersection(&b).count();
    let common_wisps = c.intersection(&d).count();
    roots.append(&mut head);
    salts.extend(head_salts);
    let ids: Vec<_> = roots.iter().map(|r| r.anchor).collect();
    let unique: BTreeSet<_> = ids.iter().map(|r| (r.seed, r.part, r.ordinal)).collect();
    if unique.len() != ids.len() {
        return Err("duplicate source identity");
    }
    let (solved, [solved_locks, solved_wisps]) = solve_roots(
        g,
        face,
        kept,
        roots,
        salts,
        |long, anchor| AnchoredLong { long, anchor, admission_applied: false },
    );
    if solved.len() != ids.len()
        || solved_locks != separate_locks.iter().sum::<usize>() - common_locks
        || solved_wisps != separate_wisps.iter().sum::<usize>() - common_wisps
    {
        return Err("incomplete shared aggregation");
    }
    let mut guides = [Vec::new(), Vec::new()];
    let mut rejected = Vec::new();
    for (id, result) in ids.into_iter().zip(solved) {
        if let Some(result) = result {
            if result.anchor != id {
                return Err("source identity changed");
            }
            guides[id.part as usize].push(result);
        } else {
            rejected.push(id);
        }
    }
    Ok((guides, SharedGroupReceipt {
        candidates, separate_locks, separate_wisps, common_locks, common_wisps,
        solved_locks, solved_wisps, rejected,
    }))
}

#[cfg(test)]
mod shared_group_tests {
    use super::*;
    use crate::model::Part;

    #[test]
    fn unrelated_ground_owners_are_refused_before_sampling() {
        let g = Genes::drawn(31, -1.0, 26.0, 0.4);
        let points = [Vec3::ZERO, Vec3::X, Vec3::Y];
        let unrelated = points;
        let normal = [Vec3::Z; 3];
        let seen = [1.0; 3];
        let face = Ground {
            part: Part::Face,
            triangles: &[],
            uv: &[],
            places: &points,
            normals: &normal,
            neutral: &points,
            seen: &seen,
        };
        let scalp = Ground {
            part: Part::Scalp,
            triangles: &[],
            uv: &[],
            places: &unrelated,
            normals: &normal,
            neutral: &points,
            seen: &seen,
        };
        assert_eq!(
            grow_shared_head(&g, [&face, &scalp], &[true; 3]).unwrap_err(),
            "unrelated source owners"
        );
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
