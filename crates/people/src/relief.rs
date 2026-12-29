//! What a mean of many faces wears away: the ridges of an ear, the edge of a nostril, the groove above a lip. The shapes a face is made of are averages, and averages are
//! smooth. Here each fine part gets its relief back, more or less from one person to another, and an ear its own set, its lobe and its canal.

use crate::age::Aged;
use crate::ear::{self, Folds};
use crate::genes::{Dice, Genes, lisse};
use crate::model::{Part, Quad};
use crate::surface::{Surface, normals};
use crate::zones::{self, SIDE};
use glam::{DMat3, DVec3, Quat, Vec2, Vec3};

/// The points around each point of the skin.
pub struct Ring {
    first: Vec<u32>,
    who: Vec<u32>,
}

impl Ring {
    pub fn of(quads: &[Quad], points: usize) -> Self {
        let mut pairs: Vec<(u32, u32)> = quads
            .iter()
            .filter(|q| matches!(q.part, Part::Face | Part::Scalp | Part::Mouth))
            .flat_map(|q| {
                (0..4).flat_map(|i| {
                    let (a, b) = (q.at[i], q.at[(i + 1) % 4]);
                    [(a, b), (b, a)]
                })
            })
            .filter(|(a, b)| a != b)
            .collect();
        pairs.sort_unstable();
        pairs.dedup();
        let mut first = vec![0u32; points + 1];
        for (a, _) in &pairs {
            first[*a as usize + 1] += 1;
        }
        for i in 0..points {
            first[i + 1] += first[i];
        }
        Self {
            first,
            who: pairs.into_iter().map(|p| p.1).collect(),
        }
    }
    pub fn smooth(&self, p: &[Vec3], times: usize) -> Vec<Vec3> {
        let mut v = p.to_vec();
        for _ in 0..times {
            let a = v.clone();
            for (i, x) in v.iter_mut().enumerate() {
                let r = &self.who[self.first[i] as usize..self.first[i + 1] as usize];
                if !r.is_empty() {
                    *x = a[i] * 0.4
                        + r.iter().map(|k| a[*k as usize]).sum::<Vec3>() * (0.6 / r.len() as f32);
                }
            }
        }
        v
    }
}

/// For each point of the surface, where it is on the picture of the face (a point elsewhere has none).
pub fn on_picture(s: &Surface) -> Vec<Option<Vec2>> {
    let mut v = vec![None; s.sums.len()];
    for q in s.quads.iter().filter(|q| q.part == Part::Face) {
        for k in 0..4 {
            v[q.at[k] as usize] = Some(s.uv[q.uv[k] as usize] * SIDE);
        }
    }
    v
}

/// The mouth of the canal of the right ear on the neutral head, and the axis an ear turns about: a line down its root (metres).
const CANAL: Vec3 = Vec3::new(-0.0649, 0.0048, 0.0109);
const ROOT: Vec3 = Vec3::new(-0.0712, 0.008, 0.0165);

/// How much fuller a face is there (metres) for each deviation its body is heavier than the ordinary: `n`, on the neutral head. Fat goes to the hollow of a cheek, along a jaw and
/// under a chin; brows, nose, lips and skull keep none.
pub fn fullness(n: Vec3) -> f32 {
    let at = |c: [f32; 3], wide: [f32; 3]| {
        let d = (Vec3::new(n.x.abs(), n.y, n.z) - Vec3::from(c)) / Vec3::from(wide);
        (-d.length_squared()).exp()
    };
    0.0026 * at([0.046, -0.012, 0.082], [0.020, 0.023, 0.032])
        + 0.0026 * at([0.053, -0.046, 0.058], [0.021, 0.021, 0.028])
        + 0.0048 * at([0.0, -0.088, 0.054], [0.046, 0.022, 0.036])
}

/// Gives a skin its fine relief back. `p`: its points; `neutral`: the same on the neutral head. Says how much the folds of the ears raised each point (metres): what is finer
/// than the points themselves is for the picture of the slopes.
pub fn carve(g: &Genes, s: &Surface, ring: &Ring, neutral: &[Vec3], p: &mut [Vec3]) -> Vec<f32> {
    let folds = Folds::of(g);
    let mut d = Dice(g.seed ^ 0xEA45);
    let at = on_picture(s);
    let old = ((g.age - 25.0) / 45.0).clamp(0.0, 1.2);
    // How much of what is finer than a few millimetres each place gains.
    let own: [f32; 4] = [
        d.within(0.15, 0.4),
        d.within(0.35, 0.8),
        d.within(0.25, 0.7),
        d.within(0.15, 0.4),
    ];
    let folded = |q: Vec2| Vec2::new(q.x.min(SIDE - q.x), q.y);
    let leaf: Vec<f32> = at
        .iter()
        .zip(neutral)
        .map(|(at, n)| ear::leaf(*n, at.map(folded)))
        .collect();
    ears_keep_their_rim(neutral, &leaf, p);
    let gain: Vec<f32> = at
        .iter()
        .zip(&leaf)
        .map(|(at, ear)| {
            at.map_or(own[0] * ear, |q| {
                let m = q.x.min(SIDE - q.x);
                let nose = lisse(1.0, 0.4, ((m - 430.0) / 70.0).hypot((q.y - 445.0) / 50.0));
                let lips = lisse(-34.0, -6.0, zones::lips(q));
                let eyes = lisse(1.0, 0.5, ((m - 366.0) / 92.0).hypot((q.y - 262.0) / 42.0));
                (own[0] * ear)
                    .max(own[1] * nose)
                    .max(own[2] * lips)
                    .max(own[3] * eyes)
            })
        })
        .collect();
    let (fine, broad) = (ring.smooth(p, 2), ring.smooth(p, 14));
    for (i, x) in p.iter_mut().enumerate() {
        if gain[i] > 0.0 {
            let more = (fine[i] - broad[i]) * gain[i];
            *x += more * (0.0016 / more.length().max(0.0016));
        }
    }
    let (aged, n) = (Aged::of(g), normals(p, &s.quads));
    for (i, x) in p.iter_mut().enumerate() {
        if let Some(q) = at[i] {
            // (Not on an ear: it is thin, and what sinks on both its sides comes out through itself.)
            *x += n[i] * aged.rises(folded(q), usize::from(neutral[i].x > 0.0)) * (1.0 - leaf[i]);
        }
    }
    // Over each eye, the fold a lid opens by: some have it deep, some hardly.
    let open = Dice(g.seed ^ 0xF01D).within(0.55, 1.15);
    for (i, x) in p.iter_mut().enumerate() {
        if let Some(q) = at[i] {
            *x += n[i] * open * crease(folded(q));
        }
    }
    let raised: Vec<f32> = at
        .iter()
        .zip(neutral)
        .map(|(at, n)| {
            at.map_or(0.0, |q| {
                ear::relief(&folds, Vec3::new(-n.x.abs(), n.y, n.z), folded(q))
            })
        })
        .collect();
    for (i, x) in p.iter_mut().enumerate() {
        if raised[i] != 0.0 {
            *x += ear::outwards(neutral[i].x.signum()) * raised[i];
        }
    }
    // (Where a slope is steeper than the points are close, they settle among their neighbours.)
    let settled = ring.smooth(p, 2);
    for (i, x) in p.iter_mut().enumerate() {
        *x = x.lerp(settled[i], (raised[i].abs() / 0.0015).min(1.0));
    }
    // Each ear, its own way.
    let (out, large, lobe, point) = (
        d.within(-0.07, 0.14),
        d.within(0.94, 1.07) + 0.05 * old,
        d.within(-0.002, 0.0035) + 0.003 * old,
        if d.one() < 0.3 {
            d.within(0.0008, 0.0018)
        } else {
            0.0
        },
    );
    for side in [-1.0f32, 1.0] {
        let flip = Vec3::new(-side, 1.0, 1.0);
        let turn = Quat::from_rotation_y(-side * (out + 0.03 * d.both()));
        // (Where its root is on this head: how far this head is from the neutral one, there.)
        let near = |c: Vec3| {
            let c = c * flip;
            (0..neutral.len())
                .filter(|i| at[*i].is_some())
                .min_by(|a, b| {
                    neutral[*a]
                        .distance_squared(c)
                        .total_cmp(&neutral[*b].distance_squared(c))
                })
                .unwrap_or(0)
        };
        let (r, hole) = (near(ROOT), near(CANAL));
        let root = p[r] + (ROOT * flip - neutral[r]);
        let way = Vec3::new(-side, -0.05, 0.12).normalize();
        let mouth = p[hole];
        for i in 0..p.len() {
            if (neutral[i].x > 0.0) != (side > 0.0) {
                continue;
            }
            let ear = leaf[i];
            if ear <= 0.0 {
                continue;
            }
            let c = neutral[i] * flip;
            // How far out of the head it is: the leaf turns, its root does not.
            let free = lisse(
                0.001,
                0.014,
                (ROOT.x - c.x) + 0.35 * (ROOT.z - c.z).max(0.0),
            ) * ear;
            let v = p[i] - root;
            p[i] = root + v.lerp(turn * v * large, free);
            p[i].y -= lobe * lisse(0.004, -0.012, c.y) * free;
            // (A small point on its rim, that some have.)
            p[i] += Vec3::new(0.0, 0.2, 1.0)
                * point
                * lisse(0.006, 0.0, c.distance(Vec3::new(-0.0915, 0.029, -0.0107)))
                * free;
            // Its canal: skin that turns in and goes, darker and darker.
            let near = p[i].distance(mouth);
            p[i] += way * 0.0125 * (1.0 - near / 0.0088).max(0.0).powi(2) * lisse(0.0, 0.3, ear);
        }
    }
    raised
}

/// Each ear is that of the model, as large, as long and as turned as this head has it, and a millimetre at the most of what else the shapes of a head do to it: they were told on the
/// whole of heads, where an ear is a few points, and some of them turn its rim inside out.
fn ears_keep_their_rim(neutral: &[Vec3], leaf: &[f32], p: &mut [Vec3]) {
    for side in [-1.0f32, 1.0] {
        let who: Vec<usize> = (0..p.len())
            .filter(|i| leaf[*i] > 0.0 && neutral[*i].x * side > 0.0)
            .collect();
        // The straight map that brings the one nearest to the other: least squares, each point as much as it is of the ear.
        let sum: f64 = who.iter().map(|i| f64::from(leaf[*i])).sum();
        if sum <= 0.0 {
            continue;
        }
        let mean = |v: &[Vec3]| -> DVec3 {
            who.iter()
                .map(|i| v[*i].as_dvec3() * f64::from(leaf[*i]))
                .sum::<DVec3>()
                / sum
        };
        let (from, to) = (mean(neutral), mean(p));
        let (mut a, mut b) = (DMat3::ZERO, DMat3::ZERO);
        for i in &who {
            let (x, y) = (neutral[*i].as_dvec3() - from, p[*i].as_dvec3() - to);
            let w = f64::from(leaf[*i]);
            a += DMat3::from_cols(x * x.x, x * x.y, x * x.z) * w;
            b += DMat3::from_cols(y * x.x, y * x.y, y * x.z) * w;
        }
        let map = b * a.inverse();
        for i in who {
            let on = (map * (neutral[i].as_dvec3() - from) + to).as_vec3();
            let off = p[i] - on;
            let kept = on + off * (0.001 / off.length().max(0.001));
            p[i] = p[i].lerp(kept, lisse(0.1, 0.6, leaf[i]));
        }
    }
}

/// How much the skin rises around the fold of an upper lid, in metres, on the picture folded on the right: a groove eight millimetres over the middle of the eye, and over it
/// the skin that hangs on it.
fn crease(q: Vec2) -> f32 {
    const LINE: [(f32, f32); 7] = [
        (298.0, 273.0),
        (318.0, 265.0),
        (340.0, 261.0),
        (366.0, 260.0),
        (395.0, 262.0),
        (415.0, 267.0),
        (430.0, 274.0),
    ];
    if q.x < LINE[0].0 || q.x > LINE[6].0 || q.y < 225.0 || q.y > 290.0 {
        return 0.0;
    }
    let k = LINE
        .windows(2)
        .position(|w| q.x <= w[1].0)
        .unwrap_or(LINE.len() - 2);
    let (a, b) = (LINE[k], LINE[k + 1]);
    let over = a.1 + (b.1 - a.1) * (q.x - a.0) / (b.0 - a.0) - q.y;
    let ends = lisse(298.0, 322.0, q.x) * lisse(430.0, 408.0, q.x);
    let sinks = (-(over / 3.4).powi(2)).exp();
    let hangs = (-((over - 9.0) / 6.5).powi(2)).exp();
    ends * (0.000_75 * hangs - 0.001 * sinks)
}

/// How much the skin stands out at each point (positive: a ridge; negative: a hollow), in millimetres over its neighbourhood.
pub fn stands(ring: &Ring, p: &[Vec3], n: &[Vec3]) -> Vec<f32> {
    let broad = ring.smooth(p, 10);
    let v: Vec<Vec3> = p
        .iter()
        .zip(&broad)
        .zip(n)
        .map(|((p, b), n)| Vec3::new((*p - *b).dot(*n) * 1000.0, 0.0, 0.0))
        .collect();
    ring.smooth(&v, 2).into_iter().map(|v| v.x).collect()
}
