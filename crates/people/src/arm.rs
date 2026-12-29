//! A shoulder and an arm, by what moves them. The bones: the ribs, the collarbone, the shoulder blade that slides over them, the arm, the forearm. The muscles, each from where it
//! holds to where it pulls, as anatomy has them. When an arm goes somewhere, its bones say how long each muscle is then, and the weight it holds how hard it pulls: one that shortens is
//! thicker, one that pulls gathers in its middle, one that is drawn is thin. So what stands higher under a skin as it moves is a muscle, there where that muscle is (`atlas`), and nothing
//! else: where the skin itself goes was learnt from people (`flesh`).
//!
//! All of it on the ordinary body, its left side.

use crate::frame::{Frame, joint};
use crate::genes::lisse;
use glam::{Quat, Vec3};

/// A muscle: its way, told on the skin over it, how deep its middle is there and how thick it is (its radius, millimetres), at each of these places.
struct Muscle {
    name: &'static str,
    way: &'static [([f32; 3], f32, f32)],
}
const fn muscle(name: &'static str, way: &'static [([f32; 3], f32, f32)]) -> Muscle {
    Muscle { name, way }
}
const MUSCLES: &[Muscle] = &[
    // The three heads of the shoulder: from the collarbone, from its point and from the spine of the blade, to half-way down the arm.
    muscle(
        "deltoid, front",
        &[
            ([0.135, 1.432, 0.02], 13.0, 10.0),
            ([0.192, 1.392, 0.03], 17.0, 17.0),
            ([0.258, 1.322, 0.02], 24.0, 7.0),
        ],
    ),
    muscle(
        "deltoid, side",
        &[
            ([0.180, 1.460, -0.03], 13.0, 11.0),
            ([0.226, 1.408, -0.03], 16.0, 18.0),
            ([0.266, 1.330, -0.02], 22.0, 7.0),
        ],
    ),
    muscle(
        "deltoid, back",
        &[
            ([0.120, 1.432, -0.09], 13.0, 10.0),
            ([0.196, 1.388, -0.08], 17.0, 17.0),
            ([0.260, 1.322, -0.05], 24.0, 7.0),
        ],
    ),
    // The chest: a fan, from the collarbone and the breastbone to the front of the arm.
    muscle(
        "chest, high",
        &[
            ([0.045, 1.392, 0.09], 10.0, 9.0),
            ([0.115, 1.385, 0.07], 17.0, 14.0),
            ([0.180, 1.365, 0.04], 26.0, 11.0),
            ([0.222, 1.350, 0.02], 36.0, 6.0),
        ],
    ),
    muscle(
        "chest, middle",
        &[
            ([0.014, 1.350, 0.10], 9.0, 10.0),
            ([0.095, 1.345, 0.09], 20.0, 16.0),
            ([0.170, 1.345, 0.04], 28.0, 12.0),
            ([0.220, 1.345, 0.02], 38.0, 6.0),
        ],
    ),
    muscle(
        "chest, low",
        &[
            ([0.014, 1.300, 0.11], 9.0, 10.0),
            ([0.090, 1.292, 0.12], 20.0, 17.0),
            ([0.160, 1.318, 0.05], 24.0, 12.0),
            ([0.216, 1.340, 0.01], 38.0, 6.0),
        ],
    ),
    // The back: the great wing, round the side and under the arm to its front; the round one over it; what turns the arm outwards; the slope of the neck in its three parts.
    muscle(
        "wing",
        &[
            ([0.040, 1.070, -0.08], 11.0, 8.0),
            ([0.110, 1.150, -0.08], 13.0, 12.0),
            ([0.155, 1.235, -0.06], 15.0, 14.0),
            ([0.183, 1.295, -0.05], 18.0, 12.0),
            ([0.214, 1.340, -0.02], 38.0, 6.0),
        ],
    ),
    muscle(
        "round",
        &[
            ([0.098, 1.272, -0.12], 18.0, 9.0),
            ([0.140, 1.300, -0.10], 20.0, 13.0),
            ([0.180, 1.330, -0.07], 24.0, 11.0),
            ([0.214, 1.345, -0.03], 38.0, 6.0),
        ],
    ),
    muscle(
        "under the spine",
        &[
            ([0.085, 1.335, -0.13], 14.0, 14.0),
            ([0.130, 1.355, -0.12], 15.0, 15.0),
            ([0.185, 1.405, -0.08], 20.0, 7.0),
        ],
    ),
    muscle(
        "neck, high",
        &[
            ([0.012, 1.440, -0.10], 11.0, 9.0),
            ([0.070, 1.445, -0.10], 13.0, 11.0),
            ([0.155, 1.455, -0.05], 11.0, 6.0),
        ],
    ),
    muscle(
        "neck, middle",
        &[
            ([0.012, 1.385, -0.12], 9.0, 8.0),
            ([0.060, 1.400, -0.12], 10.0, 9.0),
            ([0.130, 1.430, -0.09], 9.0, 5.0),
        ],
    ),
    muscle(
        "neck, low",
        &[
            ([0.012, 1.230, -0.12], 8.0, 7.0),
            ([0.040, 1.300, -0.12], 9.0, 8.0),
            ([0.078, 1.375, -0.12], 9.0, 5.0),
        ],
    ),
    muscle(
        "saw",
        &[
            ([0.160, 1.200, 0.02], 11.0, 10.0),
            ([0.168, 1.240, -0.01], 13.0, 12.0),
            ([0.150, 1.270, -0.06], 24.0, 8.0),
        ],
    ),
    // The arm: two heads in front, that bend an elbow, and what is under them; two behind, that hold it straight.
    muscle(
        "biceps",
        &[
            ([0.190, 1.385, 0.04], 30.0, 7.0),
            ([0.235, 1.325, 0.05], 20.0, 15.0),
            ([0.275, 1.285, 0.05], 19.0, 19.0),
            ([0.320, 1.245, 0.05], 17.0, 14.0),
            ([0.366, 1.210, 0.04], 24.0, 5.0),
        ],
    ),
    muscle(
        "under the biceps",
        &[
            ([0.255, 1.305, 0.05], 38.0, 8.0),
            ([0.310, 1.255, 0.05], 34.0, 12.0),
            ([0.355, 1.222, 0.04], 30.0, 6.0),
        ],
    ),
    muscle(
        "triceps, long",
        &[
            ([0.175, 1.360, -0.08], 30.0, 7.0),
            ([0.245, 1.285, -0.07], 17.0, 16.0),
            ([0.300, 1.240, -0.06], 13.0, 12.0),
            ([0.342, 1.225, -0.05], 7.0, 6.0),
        ],
    ),
    muscle(
        "triceps, side",
        &[
            ([0.232, 1.372, -0.07], 20.0, 7.0),
            ([0.280, 1.318, -0.06], 15.0, 15.0),
            ([0.315, 1.272, -0.06], 11.0, 11.0),
            ([0.342, 1.235, -0.05], 7.0, 6.0),
        ],
    ),
    // The forearm: what lifts the hand, outside; what closes it, inside.
    muscle(
        "forearm, thumb",
        &[
            ([0.3182, 1.275, 0.02], 16.0, 7.0),
            ([0.392, 1.222, 0.06], 15.0, 13.0),
            ([0.475, 1.160, 0.10], 11.0, 5.0),
        ],
    ),
    muscle(
        "forearm, back",
        &[
            ([0.355, 1.240, -0.03], 11.0, 7.0),
            ([0.420, 1.200, 0.02], 14.0, 13.0),
            ([0.500, 1.145, 0.09], 10.0, 5.0),
        ],
    ),
    muscle(
        "forearm, inside",
        &[
            ([0.332, 1.200, 0.00], 13.0, 8.0),
            ([0.388, 1.172, 0.05], 17.0, 16.0),
            ([0.490, 1.120, 0.11], 11.0, 6.0),
        ],
    ),
];
/// Their names, in the order in which what they pull with is told.
pub fn muscles() -> impl Iterator<Item = &'static str> {
    MUSCLES.iter().map(|m| m.name)
}

/// What a muscle pulls with when it holds an arm out (kilopascals along its fibres).
const FULL: f32 = 26.0;

/// What a point of bone goes with.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Bone {
    Trunk,
    Blade,
    Arm,
    Fore,
    Collar,
}
const BONES: [Bone; 5] = [
    Bone::Trunk,
    Bone::Blade,
    Bone::Arm,
    Bone::Fore,
    Bone::Collar,
];
/// A rod: from here to there, and how thick.
pub type Rod = (Vec3, Vec3, f32);

/// How an arm is held: how the joint of the collarbone, that of the arm and that of the forearm have turned since the ordinary body, each in the frame of what bears it.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Held {
    pub collar: Quat,
    pub arm: Quat,
    pub elbow: Quat,
    /// How hard all its muscles pull, more than what holding it takes (0 to 1).
    pub tense: f32,
}
impl Held {
    pub const REST: Self = Self {
        collar: Quat::IDENTITY,
        arm: Quat::IDENTITY,
        elbow: Quat::IDENTITY,
        tense: 0.0,
    };
    /// An arm that has turned so in the frame of the trunk, with the collarbone that goes up with it, as anyone's does.
    pub fn raised(turn: Quat) -> Self {
        let collar = rhythm(turn);
        Self {
            collar,
            arm: collar.conjugate() * turn,
            ..Self::REST
        }
    }
}
/// How the left collarbone turns when its arm has turned so: a little more than a degree for five, once it is thirty out from hanging (Inman, Saunders and Abbott, 1944; Ludewig and
/// others, 2009). The rest of what a shoulder rises is the blade's.
pub fn rhythm(turn: Quat) -> Quat {
    let f = Frame::shipped();
    let rest = (f.joints[joint("l_lowarm")] - f.joints[joint("l_uparm")]).normalize();
    let rises = |u: Vec3| 0.22 * (high(u) - 30.0).max(0.0);
    let u = turn * rest;
    // (And forward, with one that goes forward.)
    let round = |u: Vec3| 10.0 * u.z.clamp(-0.6, 1.0) * lisse(20.0, 80.0, high(u));
    Quat::from_rotation_y(-(round(u) - round(rest)).to_radians())
        * Quat::from_rotation_z((rises(u) - rises(rest)).to_radians())
}
/// How far from hanging (degrees).
fn high(u: Vec3) -> f32 {
    (-u.y).clamp(-1.0, 1.0).acos().to_degrees()
}

/// What a muscle does: how long it is, against how long it was, and how hard it pulls (kilopascals).
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Does {
    pub long: f32,
    pub pull: f32,
}

#[derive(Clone)]
pub struct Arm {
    /// The way of each muscle: its places, how thick it is there, and how much each goes with each bone.
    ways: Vec<Vec<(Vec3, f32, [f32; 5])>>,
    /// The bones, each as rods.
    rods: Vec<(Bone, Rod)>,
    collar: Vec3,
    shoulder: Vec3,
    elbow: Vec3,
}

fn rod(q: Vec3, (a, b, r): Rod) -> f32 {
    let e = b - a;
    let t = ((q - a).dot(e) / e.length_squared().max(1e-12)).clamp(0.0, 1.0);
    q.distance(a + e * t) - r
}

impl Arm {
    fn new() -> Self {
        let f = Frame::shipped();
        let at = |n: &str| f.joints[joint(n)];
        let (shoulder, elbow, wrist) = (at("l_uparm"), at("l_lowarm"), at("l_wrist"));
        let looks = crate::body::normals(&f.mean, &f.triangles);
        // The nearest point of the skin, and which way it looks.
        let nearest = |q: Vec3| -> (Vec3, Vec3) {
            let i = (0..f.mean.len())
                .min_by(|a, b| {
                    f.mean[*a]
                        .distance_squared(q)
                        .total_cmp(&f.mean[*b].distance_squared(q))
                })
                .unwrap_or(0);
            (f.mean[i], looks[i])
        };
        // Each muscle, where its middle is.
        let ways: Vec<Vec<(Vec3, f32)>> = MUSCLES
            .iter()
            .map(|m| {
                m.way
                    .iter()
                    .map(|(at, deep, thick)| {
                        let q = Vec3::from(*at);
                        let (on, n) = nearest(q);
                        // (Over that place, not where the nearest point happens to be.)
                        let on = q + n * (on - q).dot(n);
                        (on - n * deep * 0.001, thick * 0.001)
                    })
                    .collect()
            })
            .collect();
        // The bones.
        let v = Vec3::new;
        let blade = [
            v(0.068, 1.392, -0.100),
            v(0.090, 1.258, -0.092),
            v(0.152, 1.405, -0.045),
        ];
        let way = (elbow - shoulder).normalize();
        let hinge = {
            let low = (wrist - elbow).normalize();
            way.cross(low).normalize()
        };
        let behind = (elbow - (shoulder + wrist) * 0.5).normalize();
        let blades: Vec<Rod> = vec![
            (v(0.070, 1.378, -0.106), v(0.125, 1.415, -0.094), 0.005),
            (v(0.125, 1.415, -0.094), v(0.172, 1.443, -0.058), 0.005),
            (v(0.172, 1.443, -0.058), v(0.186, 1.446, -0.030), 0.007),
            (v(0.146, 1.412, -0.035), v(0.152, 1.402, 0.004), 0.006),
        ];
        let collar: Vec<Rod> = crate::atlas::COLLARBONE
            .windows(2)
            .map(|w| {
                let deep = Vec3::new(0.0, -0.011, -0.003);
                (Vec3::from(w[0]) + deep, Vec3::from(w[1]) + deep, 0.006)
            })
            .collect();
        let arms: Vec<Rod> = vec![
            (shoulder, shoulder + way * 0.012, 0.022),
            (shoulder, elbow, 0.011),
            (elbow - hinge * 0.020, elbow + hinge * 0.020, 0.013),
        ];
        let fores: Vec<Rod> = vec![
            (
                elbow + behind * 0.014,
                elbow.lerp(wrist, 0.12) + behind * 0.010,
                0.011,
            ),
            (
                elbow.lerp(wrist, 0.05) + hinge * 0.010,
                wrist + hinge * 0.012,
                0.007,
            ),
            (
                elbow.lerp(wrist, 0.05) - hinge * 0.010,
                wrist - hinge * 0.012,
                0.007,
            ),
        ];
        let ribs = |q: Vec3| -> f32 {
            let d = (q - v(0.0, 1.21, 0.018)) / v(0.130, 0.235, 0.102);
            (d.length() - 1.0) * 0.11
        };
        let plate = |q: Vec3| -> f32 {
            let k = crate::body::on_triangle(q, blade[0], blade[1], blade[2]);
            q.distance(blade[0] * k.x + blade[1] * k.y + blade[2] * k.z) - 0.005
        };
        let least = |all: &[Rod], q: Vec3| all.iter().map(|r| rod(q, *r)).fold(f32::MAX, f32::min);
        let far = |b: Bone, q: Vec3| -> f32 {
            match b {
                Bone::Trunk => ribs(q).min(q.x - 0.012).min(q.y - 1.06),
                Bone::Blade => plate(q).min(least(&blades, q)),
                Bone::Collar => least(&collar, q),
                Bone::Arm => least(&arms, q),
                Bone::Fore => least(&fores, q).min(
                    elbow.distance(wrist) * 0.93 - (q - elbow).dot((wrist - elbow).normalize()),
                ),
            }
        };
        let goes = |q: Vec3| -> [f32; 5] {
            let w = BONES.map(|b| 1.0 / (far(b, q).max(0.0) + 0.004).powi(3));
            let sum: f32 = w.iter().sum();
            w.map(|w| w / sum)
        };
        // (Its ends hold on bones, whatever is around them.)
        let ways = ways
            .iter()
            .map(|w| {
                w.iter()
                    .enumerate()
                    .map(|(k, (q, thick))| {
                        let mut g = goes(*q);
                        if k == 0 || k == w.len() - 1 {
                            let most = (0..5).max_by(|a, b| g[*a].total_cmp(&g[*b])).unwrap_or(0);
                            g = std::array::from_fn(|b| f32::from(u8::from(b == most)));
                        }
                        (*q, *thick, g)
                    })
                    .collect()
            })
            .collect();
        let of = |b: Bone, r: &[Rod]| r.iter().map(|r| (b, *r)).collect::<Vec<_>>();
        // (The edge of a blade, under its spine: what stands out behind as it turns.)
        let edge = [(blade[0], blade[1], 0.004), (blade[1], blade[2], 0.004)];
        Self {
            ways,
            rods: [
                of(Bone::Blade, &blades),
                of(Bone::Blade, &edge),
                of(Bone::Collar, &collar),
                of(Bone::Arm, &arms),
                of(Bone::Fore, &fores),
            ]
            .concat(),
            collar: at("l_clavicle"),
            shoulder,
            elbow,
        }
    }

    /// The same under the skin of someone else: `skin` and `joints`, theirs, their arms held out as those of the ordinary body are; `flesh`, how large their muscles are against those of who
    /// does not train. What is under a skin goes where the skin around it went.
    pub fn of(skin: &[Vec3], joints: &[Vec3], flesh: f32) -> Self {
        let f = Frame::shipped();
        let there = |q: Vec3| -> Vec3 {
            let (mut sum, mut all) = (Vec3::ZERO, 0.0);
            for (a, b) in f.mean.iter().zip(skin) {
                let d = a.distance_squared(q);
                if d < 0.15 * 0.15 {
                    let w = 1.0 / (d + 0.02 * 0.02).powi(2);
                    sum += (*b - *a) * w;
                    all += w;
                }
            }
            q + sum / all.max(1e-9)
        };
        let ordinary = Self::shipped();
        let j = |n: &str| (f.joints[joint(n)], joints[joint(n)]);
        let (shoulder, elbow, wrist) = (j("l_uparm"), j("l_lowarm"), j("l_wrist"));
        // (A bone of an arm goes with its joints: along it, as far as it is long.)
        let along = |q: Vec3, a: (Vec3, Vec3), b: (Vec3, Vec3)| -> Vec3 {
            let (was, is) = (b.0 - a.0, b.1 - a.1);
            let d = q - a.0;
            let t = d.dot(was) / was.length_squared();
            a.1 + is * t + Quat::from_rotation_arc(was.normalize(), is.normalize()) * (d - was * t)
        };
        let thick = flesh.max(0.2).sqrt();
        Self {
            ways: ordinary
                .ways
                .iter()
                .map(|w| {
                    w.iter()
                        .map(|(q, r, g)| (there(*q), r * thick, *g))
                        .collect()
                })
                .collect(),
            rods: ordinary
                .rods
                .iter()
                .map(|(b, (p, q, r))| {
                    let to = |q: Vec3| match b {
                        Bone::Arm => along(q, shoulder, elbow),
                        Bone::Fore => along(q, elbow, wrist),
                        _ => there(q),
                    };
                    (*b, (to(*p), to(*q), *r))
                })
                .collect(),
            collar: joints[joint("l_clavicle")],
            shoulder: shoulder.1,
            elbow: elbow.1,
        }
    }

    /// What is under a skin when an arm is held so: its bones where they are, and its muscles between them, each as long as its way is then and as thick as that leaves it, for a muscle
    /// keeps its volume. It goes round what it went round: a shoulder's lies on the head of the arm, and does not go through it when that turns.
    pub fn stands(&self, h: &Held) -> Under {
        let bones = self.bones(h);
        let moved = |b: Bone, q: Vec3| bones[b as usize].0 * q + bones[b as usize].1;
        let rods: Vec<(Bone, Rod)> = self
            .rods
            .iter()
            .map(|(b, (p, q, r))| (*b, (moved(*b, *p), moved(*b, *q), *r)))
            .collect();
        let far = |rods: &[(Bone, Rod)], b: Bone, q: Vec3| -> (f32, Vec3) {
            rods.iter()
                .filter(|r| r.0 == b)
                .map(|(_, (p, e, r))| {
                    let v = *e - *p;
                    let t = ((q - *p).dot(v) / v.length_squared().max(1e-12)).clamp(0.0, 1.0);
                    let d = q - (*p + v * t);
                    (d.length() - r, d.normalize_or_zero())
                })
                .min_by(|a, b| a.0.total_cmp(&b.0))
                .unwrap_or((f32::MAX, Vec3::ZERO))
        };
        const FINE: usize = 4;
        let does = self.does(h);
        let strings = self
            .ways
            .iter()
            .zip(&does)
            .map(|(way, does)| {
                let n = way.len();
                // (Told finer: round, through its places.)
                let still: Vec<(Vec3, f32, [f32; 5])> = (0..(n - 1) * FINE + 1)
                    .map(|i| {
                        let k = (i / FINE).min(n - 2);
                        let u = i as f32 / FINE as f32 - k as f32;
                        let p = |j: isize| way[(k as isize + j).clamp(0, n as isize - 1) as usize];
                        let (a, b, c, d) = (p(-1).0, p(0).0, p(1).0, p(2).0);
                        let at = 0.5
                            * (2.0 * b
                                + (c - a) * u
                                + (2.0 * a - 5.0 * b + 4.0 * c - d) * u * u
                                + (3.0 * b - a - 3.0 * c + d) * u * u * u);
                        let (x, y) = (p(0), p(1));
                        let s = lisse(0.0, 1.0, u);
                        (
                            at,
                            x.1 + (y.1 - x.1) * s,
                            std::array::from_fn(|c| x.2[c] + (y.2[c] - x.2[c]) * s),
                        )
                    })
                    .collect();
                let mut at: Vec<Vec3> = still
                    .iter()
                    .map(|(q, _, g)| {
                        BONES
                            .iter()
                            .zip(g)
                            .map(|(b, g)| moved(*b, *q) * *g)
                            .sum::<Vec3>()
                    })
                    .collect();
                let last = at.len() - 1;
                for _ in 0..6 {
                    // (Drawn: straight between its ends, but for what it goes round.)
                    let was = at.clone();
                    for i in 1..last {
                        at[i] = was[i].lerp((was[i - 1] + was[i + 1]) * 0.5, 0.35);
                    }
                    for (q, (from, _, _)) in at.iter_mut().zip(&still).take(last).skip(1) {
                        for b in [Bone::Arm, Bone::Blade, Bone::Collar, Bone::Fore] {
                            let keeps = far(&self.rods, b, *from).0;
                            if keeps > 0.045 {
                                continue;
                            }
                            let (is, out) = far(&rods, b, *q);
                            if is < keeps {
                                *q += out * (keeps - is);
                            }
                        }
                    }
                }
                let long = |p: &mut dyn Iterator<Item = Vec3>| {
                    let (mut sum, mut last) = (0.0, None);
                    for q in p {
                        if let Some(l) = last {
                            sum += q.distance(l);
                        }
                        last = Some(q);
                    }
                    sum
                };
                let (was, is) = (
                    long(&mut still.iter().map(|s| s.0)),
                    long(&mut at.iter().copied()),
                );
                // (Its tendons give for a part.)
                let wide = (was / is).clamp(0.6, 1.8).powf(0.4);
                // (One that pulls gathers in its middle: as much there as it leaves at its ends.)
                let pulls = 0.12 * (does.pull / FULL).min(1.2);
                at.iter()
                    .zip(&still)
                    .enumerate()
                    .map(|(i, (q, (_, r, _)))| {
                        let t = i as f32 / last as f32;
                        let belly = (std::f32::consts::PI * t).sin().powi(2) - 0.5;
                        (*q, r * wide * (1.0 + pulls * 2.0 * belly))
                    })
                    .collect()
            })
            .collect();
        // (Those of a forearm last, and the flat of a blade: an elbow that bends and a blade that slides were learnt from people, and a skin is not asked to go with these.)
        let mut blade = 0;
        let (fore, near): (Vec<_>, Vec<_>) = rods.into_iter().partition(|r| {
            blade += u8::from(r.0 == Bone::Blade);
            r.0 == Bone::Fore || r.0 == Bone::Blade && blade != 3
        });
        let few = fore.len();
        let bones = near.into_iter().chain(fore).map(|r| r.1).collect();
        Under {
            seen: few,
            ..Under::new(bones, strings)
        }
    }

    /// Where each bone goes: a turn, and a move after it.
    fn bones(&self, h: &Held) -> [(Quat, Vec3); 5] {
        let about = |q: Quat, c: Vec3| (q, c - q * c);
        let rest = (self.elbow - self.shoulder).normalize();
        let turn = h.collar * h.arm;
        let to = turn * rest;
        // The blade goes with an arm that rises: a degree for three, once it is thirty out, in its own plane, of which the collarbone does a part; and round the ribs with one that goes
        // forward.
        let rises = |u: Vec3| 48.0 * lisse(15.0, 180.0, high(u));
        let forward = |u: Vec3| 20.0 * (u.z * lisse(20.0, 80.0, high(u))).clamp(-0.6, 1.0);
        let plane = Vec3::new(-0.5, 0.0, 0.866);
        let blade = Quat::from_axis_angle(plane, (rises(to) - rises(rest)).to_radians())
            * Quat::from_rotation_y(-(forward(to) - forward(rest)).to_radians());
        // (Where the joint of the arm is, on the collarbone that bears it.)
        let root = h.collar * (self.shoulder - self.collar) + self.collar;
        let on = |q: Quat| (q, root - q * self.shoulder);
        let arm = on(turn);
        let elbow = arm.0 * self.elbow + arm.1;
        let fore = turn * h.elbow;
        [
            (Quat::IDENTITY, Vec3::ZERO),
            on(blade),
            arm,
            (fore, elbow - fore * self.elbow),
            about(h.collar, self.collar),
        ]
    }

    /// What each muscle does to hold it so: as long as its bones leave it, and pulling where a load of its own weight asks for it, more as it is further from hanging.
    pub fn does(&self, h: &Held) -> Vec<Does> {
        let rest = (self.elbow - self.shoulder).normalize();
        let u = h.collar * h.arm * rest;
        let out = Vec3::new(u.x, 0.0, u.z);
        let load = out.length();
        let side = out.normalize_or(Vec3::X);
        let up = lisse(-0.95, 0.6, u.y);
        let (front, lateral, back) = (side.z.max(0.0), side.x.max(0.0), (-side.z).max(0.0));
        let bent = 2.0 * h.elbow.w.abs().clamp(0.0, 1.0).acos();
        let bones = self.bones(h);
        MUSCLES
            .iter()
            .zip(&self.ways)
            .map(|(m, way)| {
                let holds = match m.name {
                    "deltoid, front" => load * (0.25 + 0.75 * front) + 0.3 * up,
                    "deltoid, side" => load * (0.35 + 0.65 * lateral) + 0.3 * up,
                    "deltoid, back" => load * (0.15 + 0.85 * back),
                    "chest, high" => 0.45 * load * front + 0.4 * (-u.x).max(0.0),
                    "chest, middle" | "chest, low" => 0.6 * (-u.x + 0.2).max(0.0),
                    "neck, high" => 0.6 * up,
                    "neck, middle" | "neck, low" => 0.35 * up + 0.3 * back,
                    "saw" => 0.5 * up + 0.3 * front,
                    "under the spine" => 0.35 * load,
                    "wing" | "round" => 0.4 * back * load,
                    "biceps" => 0.75 * lisse(0.3, 2.2, bent),
                    "under the biceps" => 0.7 * lisse(0.3, 2.2, bent),
                    "triceps, long" | "triceps, side" => 0.10,
                    _ => 0.1,
                };
                // (How long its way is now, against how long it was.)
                let length = |moved: bool| -> f32 {
                    let at: Vec<Vec3> = way
                        .iter()
                        .map(|(q, _, w)| {
                            if !moved {
                                return *q;
                            }
                            bones
                                .iter()
                                .zip(w)
                                .map(|((r, s), w)| (*r * *q + *s) * *w)
                                .sum()
                        })
                        .collect();
                    at.windows(2).map(|p| p[0].distance(p[1])).sum()
                };
                let drawn = length(true) / length(false);
                Does {
                    // (One that is drawn gives way by a part; one that shortens does it by itself.)
                    long: if drawn > 1.0 {
                        1.0 + 0.4 * (drawn - 1.0)
                    } else {
                        drawn.max(0.45)
                    },
                    pull: FULL * (holds.clamp(0.0, 1.0) + h.tense).min(1.2),
                }
            })
            .collect()
    }

    /// How much higher each muscle stands when an arm is held so than when it is held as `from` (a tenth: 0.1): one that shortens is thicker, one that pulls gathers in its middle.
    pub fn swells(&self, h: &Held, from: &Held) -> Vec<(&'static str, f32)> {
        let high = |h: &Held| -> Vec<f32> {
            self.does(h)
                .iter()
                .map(|d| 0.9 * (1.0 / d.long - 1.0) + 0.55 * d.pull / FULL)
                .collect()
        };
        MUSCLES
            .iter()
            .zip(high(h).into_iter().zip(high(from)))
            .map(|(m, (a, b))| (m.name, (a - b).clamp(-0.5, 1.2)))
            .collect()
    }
    /// Those of the ordinary body.
    pub fn shipped() -> &'static Self {
        static ONE: std::sync::OnceLock<Arm> = std::sync::OnceLock::new();
        ONE.get_or_init(Self::new)
    }
    /// How large each muscle is (cubic metres): each part of its way, as round as it is thick.
    pub fn volumes(&self) -> Vec<(&'static str, f32)> {
        MUSCLES
            .iter()
            .zip(&self.ways)
            .map(|(m, w)| {
                let v = w
                    .windows(2)
                    .map(|p| {
                        let (r, s) = (p[0].1, p[1].1);
                        std::f32::consts::PI / 3.0
                            * (r * r + r * s + s * s)
                            * p[0].0.distance(p[1].0)
                    })
                    .sum();
                (m.name, v)
            })
            .collect()
    }
}

/// What is under the skin of an arm, as it stands: bones and muscles.
pub struct Under {
    /// Bones, and muscles: each as places and how thick it is there.
    pub bones: Vec<Rod>,
    pub muscles: Vec<Vec<(Vec3, f32)>>,
    /// How many of its last bones no skin is measured from.
    seen: usize,
    /// A ball around each of them.
    balls: Vec<(Vec3, f32)>,
}

/// How far two of them melt into one another (metres): what fills between muscles.
const MELTS: f32 = 0.007;

impl Under {
    fn new(bones: Vec<Rod>, muscles: Vec<Vec<(Vec3, f32)>>) -> Self {
        let ball = |p: &mut dyn Iterator<Item = (Vec3, f32)>| {
            let all: Vec<(Vec3, f32)> = p.collect();
            let c = all.iter().map(|x| x.0).sum::<Vec3>() / all.len().max(1) as f32;
            (
                c,
                all.iter()
                    .map(|x| x.0.distance(c) + x.1)
                    .fold(0.0, f32::max),
            )
        };
        let balls = bones
            .iter()
            .map(|(a, b, r)| ball(&mut [(*a, *r), (*b, *r)].into_iter()))
            .chain(muscles.iter().map(|m| ball(&mut m.iter().copied())))
            .collect();
        Self {
            bones,
            muscles,
            seen: 0,
            balls,
        }
    }
    /// The same, elsewhere.
    pub fn moved(&self, to: &dyn Fn(Vec3) -> Vec3, size: f32) -> Self {
        Self {
            seen: self.seen,
            ..Self::new(
                self.bones
                    .iter()
                    .map(|(a, b, r)| (to(*a), to(*b), r * size))
                    .collect(),
                self.muscles
                    .iter()
                    .map(|m| m.iter().map(|(q, r)| (to(*q), r * size)).collect())
                    .collect(),
            )
        }
    }
    /// How far a place is from all of it (metres; under 0: in it).
    pub fn far(&self, q: Vec3) -> f32 {
        let mut sum = 0.0f32;
        let mut least = f32::MAX;
        let mut add = |d: f32| {
            least = least.min(d);
            if d < 0.06 {
                sum += (-d.max(-0.08) / MELTS).exp();
            }
        };
        for ((c, r), i) in self.balls.iter().zip(0..) {
            if (self.bones.len() - self.seen..self.bones.len()).contains(&i) {
                continue;
            }
            let near = q.distance(*c) - r;
            if near > 0.05 {
                add(near);
                continue;
            }
            match self.bones.get(i) {
                Some(b) => add(rod(q, *b)),
                None => {
                    // (One muscle is one: its parts do not add up.)
                    add(self.muscles[i - self.bones.len()]
                        .windows(2)
                        .map(|w| {
                            let e = w[1].0 - w[0].0;
                            let t = ((q - w[0].0).dot(e) / e.length_squared().max(1e-12))
                                .clamp(0.0, 1.0);
                            q.distance(w[0].0 + e * t) - (w[0].1 + (w[1].1 - w[0].1) * t)
                        })
                        .fold(f32::MAX, f32::min));
                }
            }
        }
        if sum > 0.0 { -MELTS * sum.ln() } else { least }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn turned(axis: Vec3, degrees: f32) -> Quat {
        Quat::from_axis_angle(axis, degrees.to_radians())
    }

    /// As large as they were measured on people (Holzbaur, Murray, Gold and Delp, 2007, on ten of them, by magnetic resonance: 380 cubic centimetres of deltoid, 262 of the great wing,
    /// 143 of biceps, 372 of triceps with its third head, give or take a half).
    #[test]
    fn muscles_are_as_large_as_on_people() {
        let all = Arm::shipped().volumes();
        let of = |n: &str| {
            1e6 * all
                .iter()
                .filter(|m| m.0.starts_with(n))
                .map(|m| m.1)
                .sum::<f32>()
        };
        for (name, least, most) in [
            ("deltoid", 220.0, 540.0),
            ("wing", 115.0, 410.0),
            ("biceps", 75.0, 215.0),
            // (Its third head is under the two that are here.)
            ("triceps", 140.0, 550.0),
        ] {
            println!("{name}: {:.0} cm3", of(name));
            assert!((least..most).contains(&of(name)), "{name}: {}", of(name));
        }
    }

    /// An arm that rises: the muscle that lifts it shortens, swells and pulls, those that hold it down are drawn, and the lower end of the shoulder blade comes out to the side. An elbow
    /// that bends has a biceps that stands higher, and nothing of the shoulder does.
    #[test]
    fn a_shoulder_moves_as_bones_and_muscles_do() {
        let arm = Arm::shipped();
        let of = |h: &Held, n: &str| arm.does(h)[muscles().position(|m| m == n).unwrap()];
        let swells = |h: &Held, n: &str| {
            let all = arm.swells(h, &Held::REST);
            all.iter().find(|m| m.0 == n).unwrap().1
        };
        let [level, up] = [48.0, 110.0].map(|z| Held::raised(turned(Vec3::Z, z)));
        // (Some twenty-five millimetres from the middle of the joint, on a way of a hundred and fifty: that is by how much it shortens.)
        assert!((0.80..0.93).contains(&of(&level, "deltoid, side").long));
        assert!((0.62..0.80).contains(&of(&up, "deltoid, side").long));
        assert!(of(&up, "wing").long > 1.1 && of(&up, "chest, low").long > 1.1);
        assert!(of(&level, "deltoid, side").pull > 2.0 * of(&Held::REST, "triceps, long").pull);
        assert!(swells(&up, "deltoid, side") > 0.25 && swells(&up, "chest, low") < 0.0);
        // The blade: its lower end.
        let (turn, by) = arm.bones(&level)[Bone::Blade as usize];
        let end = Vec3::new(0.090, 1.258, -0.092);
        assert!((turn * end + by).x > end.x + 0.015, "{}", turn * end + by);
        // An elbow.
        let j = |n: &str| Frame::shipped().joints[joint(n)];
        let (s, e, w) = (j("l_uparm"), j("l_lowarm"), j("l_wrist"));
        let bent = Held {
            elbow: turned((e - s).cross(w - e).normalize(), 95.0),
            ..Held::REST
        };
        println!(
            "a biceps that bends an elbow: {:.2}",
            swells(&bent, "biceps")
        );
        assert!(swells(&bent, "biceps") > 0.4 && swells(&bent, "deltoid, side").abs() < 0.02);
    }

    /// The collarbone stays where it is while an arm hangs, and has gone up by some twenty-five degrees when it is upright.
    #[test]
    fn a_collarbone_goes_up_with_its_arm() {
        let up = |z: f32| {
            let q = rhythm(turned(Vec3::Z, z));
            (q * Vec3::X).y.asin().to_degrees()
        };
        assert!(up(-30.0).abs() < 4.0, "{}", up(-30.0));
        assert!((22.0..34.0).contains(&up(120.0)), "{}", up(120.0));
        assert!(up(48.0) > up(10.0) && up(120.0) > up(48.0));
    }

    /// Where the atlas raises a skin for a muscle is over the muscle of that name.
    #[test]
    fn the_atlas_and_the_arm_speak_of_the_same_muscles() {
        let f = Frame::shipped();
        let n = crate::body::normals(&f.mean, &f.triangles);
        let man = crate::atlas::Covered {
            flesh: 1.4,
            fat: 0.003,
            woman: 0.0,
        };
        for m in MUSCLES {
            let (mut sum, mut all) = (0.0, 0.0);
            for (q, n) in f.mean.iter().zip(&n).filter(|(q, _)| q.x > 0.0) {
                let h = man.swells(*q, *n, m.name).max(0.0);
                // (Those that are one body are looked at as one.)
                let kin = |n: &str| n.split(',').next() == m.name.split(',').next();
                let far = MUSCLES
                    .iter()
                    .zip(&Arm::shipped().ways)
                    .filter(|(o, _)| kin(o.name))
                    .flat_map(|(_, w)| w.windows(2))
                    .map(|w| rod(*q, (w[0].0, w[1].0, 0.0)))
                    .fold(f32::MAX, f32::min);
                sum += h * far;
                all += h;
            }
            println!("{}: {:.0} mm from its middle", m.name, 1000.0 * sum / all);
            // (It is told on the skin: the lowest part of a chest goes up under the rest of it. A great wing, or what goes from a neck to a shoulder, is a sheet as wide as a hand is
            // long, of which one edge is told here.)
            let sheet = matches!(m.name, "wing" | "saw") || m.name.starts_with("neck");
            let most = if sheet { 0.075 } else { 0.055 };
            assert!(sum / all < most, "{}: {} m away", m.name, sum / all);
        }
    }
}
