//! Long hair. It leaves the head from a parting, falls, and rests on what it meets — the skull, the neck, the shoulders —, by locks: a few hundred of them find their way, and
//! the hairs of each follow it, spread at the root, gathered at the tip, curled as they are.

use crate::genes::{Dice, Genes, lisse};
use crate::hair::{Ground, dye};
use crate::noise::{cloud, draw};
use crate::rays::each;
use crate::zones;
use glam::{IVec3, Vec3};
use std::collections::HashMap;
use std::f32::consts::TAU;

/// How many points a long hair has.
pub const NODES: usize = 16;

/// A long hair: its points, from the root; its colour; how wide it is (metres); the triangle that holds it.
#[derive(Debug, Clone)]
pub struct Long {
    pub nodes: [Vec3; NODES],
    pub colour: Vec3,
    pub wide: f32,
    pub on: u32,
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
    let step = length / (NODES - 1) as f32;
    // From the parting to the side it falls on, and backwards: the more so near the brow.
    let side = if q.x > style.part * 5.0 { 1.0 } else { -1.0 };
    let front = lisse(1.0, 7.5, q.z);
    let mut way = (normal * 0.55
        + Vec3::X * side * (0.9 - 0.5 * style.back)
        + Vec3::NEG_Z * (0.35 + 0.75 * front + style.back)
        + Vec3::Y * 0.12 * front)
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
    let layer = 0.003 + style.full * (0.003 + 0.008 * draw(own, 1)) * lisse(-3.0, 9.0, q.y);
    let mut p = root;
    let mut nodes = [root; NODES];
    for (k, n) in nodes.iter_mut().enumerate().skip(1) {
        let t = k as f32 / (NODES - 1) as f32;
        // Its weight, its stiffness, the waves it goes by.
        let heavy = Vec3::NEG_Y * (0.2 + 0.5 * lisse(0.0, 0.35, t)) * (step / 0.012).min(2.2);
        // It clings: to the hair under it, and past the jaw to the neck, that hair hides.
        let far = around.read(p);
        let clings = if k < 2 {
            Vec3::ZERO
        } else if far < REACH * 0.95 {
            -around.slope(p) * lisse(0.0, 0.012, far - layer) * 0.45
        } else {
            Vec3::new(-p.x, 0.0, -0.02 - p.z).normalize_or_zero() * 0.5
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
        // It keeps out of the face.
        let c = p * 100.0;
        let out = lisse(6.0, 9.0, c.z) * lisse(6.4, 4.0, c.x.abs()) * lisse(-9.0, -6.0, c.y);
        let aside = Vec3::new(c.x.signum() * 0.55, 0.0, -0.45) * out;
        let tied = if style.back > 0.5 {
            (Vec3::new(0.0, 0.045, -0.112) - p).normalize_or_zero() * 0.5 * lisse(0.5, 0.1, t)
        } else {
            Vec3::ZERO
        };
        way = (way + heavy + waves + aside + tied + clings).normalize();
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
        *n = p;
    }
    nodes
}

/// All the long hair of a head.
pub fn grow(g: &Genes, ground: &Ground, kept: &[bool], salt: u64) -> Vec<Long> {
    let around = Around::new(ground.places, ground.normals, kept);
    let mut d = Dice(g.seed ^ 0x10C5);
    let style = Style {
        part: d.both() * 0.55,
        back: if g.hair.curl < 0.7 && d.one() < 0.3 {
            1.0
        } else {
            0.0
        },
        full: d.within(0.55, 1.15) * (1.0 + 0.9 * g.hair.curl),
    };
    let mut d = Dice(g.seed ^ 0x4A18 ^ salt);
    let tone = dye(g.hair.brown, g.hair.red);
    // The roots, one by one, each with the lock it belongs to.
    struct Root {
        place: Vec3,
        normal: Vec3,
        q: Vec3,
        on: u32,
        lock: IVec3,
        length: f32,
    }
    const LOCK: f32 = 0.0095;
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
        if thick < 0.05 {
            continue;
        }
        let many = (pb - pa).cross(pc - pa).length() * 0.5 * 1e4 * 82.0 * thick;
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
            // (Its lock: the nearest of points strewn over the head.)
            let cell = (q * 0.01 / LOCK).floor().as_ivec3();
            let lock = (0..27)
                .map(|i| cell + IVec3::new(i % 3 - 1, i / 3 % 3 - 1, i / 9 - 1))
                .min_by(|x, y| {
                    let far = |c: &IVec3| {
                        ((c.as_vec3() + Vec3::new(draw(*c, 11), draw(*c, 12), draw(*c, 13))) * LOCK)
                            .distance_squared(q * 0.01)
                    };
                    far(x).total_cmp(&far(y))
                })
                .unwrap_or(cell);
            let sides = g.hair.sides + (g.hair.top - g.hair.sides) * lisse(4.0, 9.0, q.y);
            roots.push(Root {
                place,
                normal,
                q,
                on: rank as u32,
                lock,
                length: sides * lisse(0.0, 0.35, thick).max(0.4),
            });
        }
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
    let salts: Vec<u64> = roots.iter().map(|_| d.bits()).collect();
    let all: Vec<Option<Long>> = each(roots.len(), |i| {
        let r = &roots[i];
        let k = rank[&r.lock];
        let (way, middle) = (&ways[k], keys[k].1.0 / keys[k].1.4);
        let mut d = Dice(salts[i]);
        let off = r.place - middle;
        // (Some hairs leave their lock; most gather towards its tip.)
        let stray = if d.one() < 0.09 { 1.0 } else { 0.0 };
        // (And a few stand off the whole of it: no head of hair has a clean outline.)
        let free = if d.one() < 0.03 {
            d.within(0.4, 1.0)
        } else {
            0.0
        };
        let gather = 0.62 * (1.0 - stray);
        let shorter = 1.0 - 0.34 * d.one().powf(1.6) - 0.2 * stray - 0.25 * free;
        let (radius, turns, phase) = (
            g.hair.curl.powf(1.4) * 0.0062 * d.within(0.7, 1.3),
            (0.55 + 2.6 * g.hair.curl) * way[0].distance(way[NODES - 1]).max(0.05) / 0.04,
            draw(r.lock, 3) * TAU + 0.9 * d.both(),
        );
        let wild = Vec3::new(d.both(), d.both(), d.both()) * (0.0026 + 0.011 * stray);
        let away = (r.normal + Vec3::new(d.both(), 0.5 * d.both(), d.both()) * 0.7) * 0.024 * free;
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
            let coil = (side * c + along.cross(side) * s) * radius * lisse(0.02, 0.3, t);
            let p = way[j].lerp(way[j + 1], f)
                + off * (1.0 - gather * lisse(0.0, 0.85, t)) * (1.0 + 0.5 * lisse(0.0, 0.5, t))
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
        let shade = 0.72 + 0.56 * draw(r.lock, 4);
        let grey = d.one() < g.hair.grey;
        let colour = if grey {
            Vec3::new(0.40, 0.39, 0.37) * d.within(0.7, 1.1)
        } else {
            tone * shade * d.within(0.65, 1.4)
        };
        Some(Long {
            nodes,
            colour,
            wide: d.within(0.000_1, 0.000_14),
            on: r.on,
        })
    });
    all.into_iter().flatten().collect()
}
