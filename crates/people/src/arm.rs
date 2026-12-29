//! A shoulder and an arm, by what they are made of. The bones: the ribs, the collarbone, the shoulder blade that slides over them, the arm, the forearm. The muscles, each from
//! where it holds to where it pulls, as anatomy has them. The fat over them. The skin is the outside of all this: nothing says what shape it takes when an arm rises but what is
//! under it (`solid`): the muscles that raise it swell as they shorten, those of the chest and of the back are drawn into the two folds of an armpit, and what is between is hollow.
//!
//! All of it on the ordinary body, its left side.

use crate::body::on_triangle;
use crate::frame::{Frame, joint};
use crate::genes::lisse;
use crate::rays::{Tree, each};
use crate::solid::{Does, Matter, Solid, Touch};
use glam::{IVec3, Quat, Vec3};
use std::collections::HashMap;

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
            ([0.318, 1.275, 0.02], 16.0, 7.0),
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

/// The skin and the fat under it: how firm (kilopascals), and how much it draws back when it is cut.
const SKIN: (f32, f32) = (3.0, 0.75);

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
type Rod = (Vec3, Vec3, f32);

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

pub struct Arm {
    solid: Solid,
    held: Vec<bool>,
    bone: Vec<Option<Bone>>,
    /// How much each point goes with each bone when one moves, before the flesh says where it is.
    near: Vec<[f32; 5]>,
    /// The way of each muscle: its places, and how much each goes with each bone.
    ways: Vec<Vec<(Vec3, [f32; 5])>>,
    collar: Vec3,
    shoulder: Vec3,
    elbow: Vec3,
    /// The points of the ordinary body that it bears: which one, and what of the solid holds it.
    pub skin: Vec<(u32, [(u32, f32); 8])>,
    triangles: Vec<[u32; 3]>,
    /// Which of them are of the arm.
    of_arm: Vec<bool>,
}

fn rod(q: Vec3, (a, b, r): Rod) -> f32 {
    let e = b - a;
    let t = ((q - a).dot(e) / e.length_squared().max(1e-12)).clamp(0.0, 1.0);
    q.distance(a + e * t) - r
}

impl Arm {
    /// `size`: that of its cubes (metres).
    pub fn new(size: f32) -> Self {
        let f = Frame::shipped();
        let at = |n: &str| f.joints[joint(n)];
        let (shoulder, elbow, wrist) = (at("l_uparm"), at("l_lowarm"), at("l_wrist"));
        let skin = Tree::new(
            f.triangles
                .iter()
                .map(|t| t.map(|i| f.mean[i as usize]))
                .collect(),
        );
        let normals = crate::body::normals(&f.mean, &f.triangles);
        const CELL: f32 = 0.03;
        let cell = |q: Vec3| (q / CELL).floor().as_ivec3();
        let mut grid: HashMap<IVec3, Vec<u32>> = HashMap::new();
        for (i, q) in f.mean.iter().enumerate() {
            grid.entry(cell(*q)).or_default().push(i as u32);
        }
        let mut around = vec![Vec::new(); f.mean.len()];
        for t in &f.triangles {
            for i in t {
                around[*i as usize].push(*t);
            }
        }
        // The nearest place of the skin, and which way it looks.
        let nearest = |q: Vec3| -> Option<(Vec3, Vec3)> {
            let c = cell(q);
            for far in 1..5 {
                let best = (0..(2 * far + 1i32).pow(3))
                    .filter_map(|k| {
                        let n = 2 * far + 1;
                        grid.get(&(c + IVec3::new(k % n - far, k / n % n - far, k / n / n - far)))
                    })
                    .flatten()
                    .min_by(|a, b| {
                        f.mean[**a as usize]
                            .distance_squared(q)
                            .total_cmp(&f.mean[**b as usize].distance_squared(q))
                    });
                if let Some(i) = best {
                    return around[*i as usize]
                        .iter()
                        .map(|t| {
                            let [a, b, c] = t.map(|i| f.mean[i as usize]);
                            let k = on_triangle(q, a, b, c);
                            let n = t.map(|i| normals[i as usize]);
                            (
                                a * k.x + b * k.y + c * k.z,
                                (n[0] * k.x + n[1] * k.y + n[2] * k.z).normalize_or(Vec3::Y),
                            )
                        })
                        .min_by(|a, b| {
                            a.0.distance_squared(q).total_cmp(&b.0.distance_squared(q))
                        });
                }
            }
            None
        };
        // Each muscle, where its middle is.
        let ways: Vec<Vec<(Vec3, f32)>> = MUSCLES
            .iter()
            .map(|m| {
                m.way
                    .iter()
                    .map(|(at, deep, thick)| {
                        let q = Vec3::from(*at);
                        let (on, n) = nearest(q).unwrap_or((q, Vec3::Y));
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
            let k = on_triangle(q, blade[0], blade[1], blade[2]);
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
        let inside = |q: Vec3| -> bool {
            let (mut from, mut times) = (q.z, 0);
            while let Some(d) = skin.hit(Vec3::new(q.x, q.y, from), Vec3::Z, 1.0) {
                times += 1;
                from += d + 1e-5;
                if times > 20 {
                    break;
                }
            }
            times % 2 == 1
        };
        let solid = Solid::new(size, v(0.0, 1.045, -0.16), v(0.56, 1.462, 0.20), |q| {
            // (How much of the cube is flesh: of eight places in it.)
            let full = (0..8)
                .filter(|k| {
                    let c =
                        v((k & 1) as f32, (k >> 1 & 1) as f32, (k >> 2) as f32) - Vec3::splat(0.5);
                    inside(q + c * (0.5 * size))
                })
                .count() as f32
                / 8.0;
            if full < 0.2 {
                return None;
            }
            // (All bone, and none of its sides is flesh.)
            if BONES.iter().any(|b| far(*b, q) < -1.8 * size) {
                return None;
            }
            let (on, looks) = nearest(q)?;
            let deep = q.distance(on);
            let fat = 0.0065 + 0.004 * lisse(1.25, 1.10, q.y) * lisse(0.24, 0.18, q.x);
            let mut m = Matter {
                soft: 2.0,
                firm: 90.0,
                fibre: Vec3::ZERO,
                cord: 0.0,
                muscle: None,
                skin: 1.0,
                full,
            };
            if deep < fat {
                (m.soft, m.skin, m.fibre) = (SKIN.0, SKIN.1, looks);
                return Some(m);
            }
            let mut best = (f32::MAX, 0, Vec3::ZERO);
            for (k, w) in ways.iter().enumerate() {
                for p in w.windows(2) {
                    let ((a, r), (b, s)) = (p[0], p[1]);
                    let e = b - a;
                    let t = ((q - a).dot(e) / e.length_squared()).clamp(0.0, 1.0);
                    let near = q.distance(a + e * t) / (r + (s - r) * t);
                    if near < best.0 {
                        best = (near, k, e.normalize());
                    }
                }
            }
            if best.0 < 1.35 {
                (m.soft, m.firm) = (5.0, 160.0);
                (m.fibre, m.cord, m.muscle) = (best.2, 18.0, Some(best.1 as u8));
            }
            Some(m)
        });
        let bone: Vec<Option<Bone>> = solid
            .rest
            .iter()
            .map(|q| {
                BONES
                    .iter()
                    .map(|b| (far(*b, *q), *b))
                    .min_by(|a, b| a.0.total_cmp(&b.0))
                    .filter(|x| x.0 <= 0.0)
                    .map(|x| x.1)
            })
            .collect();
        let goes = |q: Vec3| -> [f32; 5] {
            let w = BONES.map(|b| 1.0 / (far(b, q).max(0.0) + 0.004).powi(3));
            let sum: f32 = w.iter().sum();
            w.map(|w| w / sum)
        };
        let near = solid.rest.iter().map(|q| goes(*q)).collect();
        // (Its ends hold on bones, whatever is around them.)
        let holds = ways
            .iter()
            .map(|w| {
                w.iter()
                    .enumerate()
                    .map(|(k, (q, _))| {
                        let mut g = goes(*q);
                        if k == 0 || k == w.len() - 1 {
                            let most = (0..5).max_by(|a, b| g[*a].total_cmp(&g[*b])).unwrap_or(0);
                            g = std::array::from_fn(|b| f32::from(u8::from(b == most)));
                        }
                        (*q, g)
                    })
                    .collect()
            })
            .collect();
        let arm_of = |i: usize| -> f32 {
            f.follows[i]
                .iter()
                .filter(|(j, _)| {
                    ["l_uparm", "l_lowarm", "l_wrist"]
                        .iter()
                        .any(|n| joint(n) == *j)
                })
                .map(|x| x.1)
                .sum()
        };
        let mut rank = vec![u32::MAX; f.mean.len()];
        let mut on = Vec::new();
        let mut of_arm = Vec::new();
        for (i, q) in f.mean.iter().enumerate() {
            let along = (*q - elbow).dot((wrist - elbow).normalize()) / elbow.distance(wrist);
            if q.x > 0.012
                && q.y > 1.06
                && q.y < 1.462
                && along < 0.93
                && let Some(h) = solid.holds(*q)
            {
                rank[i] = on.len() as u32;
                on.push((i as u32, h));
                of_arm.push(arm_of(i) > 0.5);
            }
        }
        let triangles = f
            .triangles
            .iter()
            .map(|t| t.map(|i| rank[i as usize]))
            .filter(|t| t.iter().all(|i| *i != u32::MAX))
            .collect();
        Self {
            held: bone.iter().map(Option::is_some).collect(),
            bone,
            near,
            ways: holds,
            solid,
            collar: at("l_clavicle"),
            shoulder,
            elbow,
            skin: on,
            triangles,
            of_arm,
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
        let does: Vec<Does> = MUSCLES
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
                        .map(|(q, w)| {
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
            .collect();
        does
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
    /// The same bones and muscles, without what it takes to find a skin.
    pub fn levers() -> &'static Self {
        static ONE: std::sync::OnceLock<Arm> = std::sync::OnceLock::new();
        ONE.get_or_init(|| Self::new(0.05))
    }

    /// Where its skin is, when it is held so: from how it was (`from`: how, and where all its points were then), by small steps.
    pub fn moved(&self, from: (&Held, &[Vec3]), to: &Held, turns: usize) -> Vec<Vec3> {
        const STEP: f32 = 10.0;
        let (a, mut x) = (from.0, from.1.to_vec());
        let far = a
            .arm
            .angle_between(to.arm)
            .max(a.elbow.angle_between(to.elbow))
            .max(a.collar.angle_between(to.collar))
            .to_degrees();
        let steps = ((far / STEP).ceil() as usize).max(1);
        let mut was = self.bones(a);
        for k in 1..=steps {
            let t = k as f32 / steps as f32;
            let now = Held {
                collar: a.collar.slerp(to.collar, t),
                arm: a.arm.slerp(to.arm, t),
                elbow: a.elbow.slerp(to.elbow, t),
                tense: a.tense + (to.tense - a.tense) * t,
            };
            let is = self.bones(&now);
            // (Each point goes first where the bones around it do, then where the flesh is at rest.)
            for (i, x) in x.iter_mut().enumerate() {
                if let Some(b) = self.bone[i] {
                    let (q, by) = is[b as usize];
                    *x = q * self.solid.rest[i] + by;
                    continue;
                }
                let mut to = Vec3::ZERO;
                for (b, w) in self.near[i].iter().enumerate() {
                    let ((q, p), (r, s)) = (was[b], is[b]);
                    to += (r * (q.conjugate() * (*x - p)) + s) * *w;
                }
                *x = to;
            }
            was = is;
            let does = self.does(&now);
            let turns = if k == steps { turns } else { turns / 2 };
            for _ in 0..turns.div_ceil(8) {
                let touches = self.touches(&x);
                self.solid.settle(&mut x, &self.held, &does, &touches, 8);
            }
        }
        x
    }
    pub fn rest(&self) -> Vec<Vec3> {
        self.solid.rest.clone()
    }
    /// The skin, of the points of the solid.
    pub fn outside(&self, x: &[Vec3]) -> Vec<Vec3> {
        each(self.skin.len(), |i| {
            self.skin[i]
                .1
                .iter()
                .map(|(k, w)| x[*k as usize] * *w)
                .sum()
        })
    }
    /// Where the skin of the arm is against that of the trunk.
    fn touches(&self, x: &[Vec3]) -> Vec<Touch> {
        const NEAR: f32 = 0.018;
        let p = self.outside(x);
        let n = crate::body::normals(&p, &self.triangles);
        let cell = |q: Vec3| (q / NEAR).floor().as_ivec3();
        let mut grid: HashMap<IVec3, Vec<u32>> = HashMap::new();
        for (i, q) in p.iter().enumerate().filter(|(i, _)| !self.of_arm[*i]) {
            grid.entry(cell(*q)).or_default().push(i as u32);
        }
        (0..p.len())
            .filter(|i| self.of_arm[*i])
            .filter_map(|i| {
                let c = cell(p[i]);
                let j = (0..27)
                    .filter_map(|k| {
                        grid.get(&(c + IVec3::new(k % 3 - 1, k / 3 % 3 - 1, k / 9 - 1)))
                    })
                    .flatten()
                    .map(|j| *j as usize)
                    .filter(|j| n[*j].dot(n[i]) < -0.3)
                    .min_by(|a, b| {
                        p[*a]
                            .distance_squared(p[i])
                            .total_cmp(&p[*b].distance_squared(p[i]))
                    })?;
                // (Only what is close to going in.)
                let way = n[j];
                let gap = (p[i] - p[j]).dot(way);
                if gap > 0.003 || p[i].distance(p[j]) > NEAR {
                    return None;
                }
                let mut of: Vec<(u32, f32)> = self.skin[i].1.to_vec();
                of.extend(self.skin[j].1.iter().map(|(k, w)| (*k, -w)));
                Some(Touch {
                    of,
                    way,
                    apart: 0.0005,
                })
            })
            .collect()
    }
    /// How much of the solid is of each muscle (cubic metres), and how many times its volume each has when its points are there.
    pub fn volumes(&self, x: &[Vec3]) -> Vec<(&'static str, f32, f32)> {
        let v = self.solid.volumes(x);
        MUSCLES
            .iter()
            .enumerate()
            .map(|(k, m)| {
                let own: Vec<(f32, f32)> = self
                    .solid
                    .matter
                    .iter()
                    .zip(&v)
                    .filter(|(m, _)| m.muscle == Some(k as u8))
                    .map(|(m, v)| (m.full * self.solid.size.powi(3), *v))
                    .collect();
                let all: f32 = own.iter().map(|x| x.0).sum();
                let is: f32 = own.iter().map(|x| x.0 * x.1).sum();
                (m.name, all, is / all.max(1e-12))
            })
            .collect()
    }
    pub fn size(&self) -> (usize, usize) {
        (self.solid.rest.len(), self.solid.cells.len())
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
        let arm = Arm::new(0.010);
        let all = arm.volumes(&arm.rest());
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
            ("triceps", 185.0, 550.0),
        ] {
            println!("{name}: {:.0} cm3", of(name));
            assert!((least..most).contains(&of(name)), "{name}: {}", of(name));
        }
    }

    /// An arm that rises: the muscle that lifts it shortens and swells, none loses its volume, the end of the shoulder blade comes out to the side, and between the two folds of the armpit there
    /// is a hollow. An elbow that bends has a biceps that stands higher.
    #[test]
    fn a_shoulder_moves_as_bones_and_muscles_do() {
        let arm = Arm::new(0.013);
        let rest = arm.rest();
        let still = arm.moved((&Held::REST, &rest), &Held::REST, 24);
        let level = Held::raised(turned(Vec3::Z, 48.0));
        let x = arm.moved((&Held::REST, &still), &level, 32);
        let of = |h: &Held, n: &str| {
            let k = muscles().position(|m| m == n).unwrap();
            arm.does(h)[k]
        };
        // (Some twenty-five millimetres from the middle of the joint, on a way of a hundred and fifty: that is by how much it shortens.)
        let up = Held::raised(turned(Vec3::Z, 110.0));
        assert!((0.80..0.93).contains(&of(&level, "deltoid, side").long));
        assert!((0.62..0.80).contains(&of(&up, "deltoid, side").long));
        assert!(of(&up, "wing").long > 1.1 && of(&up, "chest, low").long > 1.1);
        assert!(of(&level, "chest, low").long > 1.02);
        assert!(of(&level, "deltoid, side").pull > 2.0 * of(&Held::REST, "triceps, long").pull);
        for (name, _, is) in arm.volumes(&x) {
            assert!((is - 1.0).abs() < 0.12, "{name}: {is} of its volume");
        }
        // The blade: its lower end.
        let (turn, by) = arm.bones(&level)[Bone::Blade as usize];
        let end = Vec3::new(0.090, 1.258, -0.092);
        assert!((turn * end + by).x > end.x + 0.015, "{}", turn * end + by);
        // Higher over the point of the shoulder than bones alone have it, and hollow between the folds.
        let (skin, was) = (arm.outside(&x), arm.outside(&still));
        let f = Frame::shipped();
        let out = |at: [f32; 3]| -> usize {
            (0..arm.skin.len())
                .min_by(|a, b| {
                    let far = |i: usize| f.mean[arm.skin[i].0 as usize].distance(Vec3::from(at));
                    far(*a).total_cmp(&far(*b))
                })
                .unwrap()
        };
        let (before, behind, pit) = (
            skin[out([0.172, 1.325, 0.045])],
            skin[out([0.185, 1.310, -0.065])],
            skin[out([0.193, 1.314, -0.015])],
        );
        assert!(
            pit.y > 0.5 * (before.y + behind.y) + 0.004,
            "{before} {pit} {behind}"
        );
        assert!(
            was.iter()
                .zip(&skin)
                .all(|(a, b)| a.is_finite() && b.is_finite())
        );
        // An elbow.
        let hinge = {
            let j = |n: &str| f.joints[joint(n)];
            let (s, e, w) = (j("l_uparm"), j("l_lowarm"), j("l_wrist"));
            (e - s).cross(w - e).normalize()
        };
        let bent = Held {
            elbow: turned(hinge, 95.0),
            ..Held::REST
        };
        let y = arm.outside(&arm.moved((&Held::REST, &still), &bent, 32));
        let belly = out([0.275, 1.285, 0.055]);
        let way = (arm.elbow - arm.shoulder).normalize();
        let from = |p: Vec3| {
            let d = p - arm.shoulder;
            (d - way * d.dot(way)).length()
        };
        println!(
            "the biceps stands {:.1} mm higher",
            1000.0 * (from(y[belly]) - from(was[belly]))
        );
        assert!(from(y[belly]) > from(was[belly]) + 0.002);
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
                    .zip(&Arm::levers().ways)
                    .filter(|(o, _)| kin(o.name))
                    .flat_map(|(_, w)| w.windows(2))
                    .map(|w| rod(*q, (w[0].0, w[1].0, 0.0)))
                    .fold(f32::MAX, f32::min);
                sum += h * far;
                all += h;
            }
            if m.name == "saw" {
                assert_eq!(all, 0.0);
                continue;
            }
            println!("{}: {:.0} mm from its middle", m.name, 1000.0 * sum / all);
            assert!(sum / all < 0.045, "{}: {} m away", m.name, sum / all);
        }
    }
}
