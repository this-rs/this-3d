//! A body: one topology for all of them, its mean, the ways bodies differ — how heavy, how much a woman's or a man's, how muscular, and seventeen more —, and the skeleton that
//! moves it. It is that of Momentum Human Rig (Meta, Apache 2.0: `data/NOTICE.md`), learnt from scans; its own head is left out, the face of `model` takes its place.

use crate::live::{Roll, STILL};
use glam::{Quat, Vec2, Vec3};
use std::sync::OnceLock;

/// How many ways bodies differ here: twenty for the body, five for the hands.
pub const WAYS: usize = 25;
/// The joints of the skeleton, each after the one that bears it (its rank in this list; the first bears all).
pub const JOINTS: [(&str, usize); 87] = [
    ("hips", 0),
    ("spine0", 0),
    ("spine1", 1),
    ("spine2", 2),
    ("spine3", 3),
    ("neck", 4),
    ("head", 5),
    ("l_clavicle", 4),
    ("l_uparm", 7),
    ("l_lowarm", 8),
    ("l_wrist", 9),
    ("l_thumb1", 10),
    ("l_thumb2", 11),
    ("l_thumb3", 12),
    ("l_index1", 10),
    ("l_index2", 14),
    ("l_index3", 15),
    ("l_middle1", 10),
    ("l_middle2", 17),
    ("l_middle3", 18),
    ("l_ring1", 10),
    ("l_ring2", 20),
    ("l_ring3", 21),
    ("l_pinky1", 10),
    ("l_pinky2", 23),
    ("l_pinky3", 24),
    ("l_upleg", 0),
    ("l_lowleg", 26),
    ("l_foot", 27),
    ("l_ball", 28),
    ("r_clavicle", 4),
    ("r_uparm", 30),
    ("r_lowarm", 31),
    ("r_wrist", 32),
    ("r_thumb1", 33),
    ("r_thumb2", 34),
    ("r_thumb3", 35),
    ("r_index1", 33),
    ("r_index2", 37),
    ("r_index3", 38),
    ("r_middle1", 33),
    ("r_middle2", 40),
    ("r_middle3", 41),
    ("r_ring1", 33),
    ("r_ring2", 43),
    ("r_ring3", 44),
    ("r_pinky1", 33),
    ("r_pinky2", 46),
    ("r_pinky3", 47),
    ("r_upleg", 0),
    ("r_lowleg", 49),
    ("r_foot", 50),
    ("r_ball", 51),
    // Those inside the limbs (`Roll`).
    ("l_uparm_roll1", 8),
    ("l_uparm_roll2", 8),
    ("l_uparm_roll3", 8),
    ("l_uparm_roll4", 8),
    ("l_lowarm_roll1", 9),
    ("l_lowarm_roll2", 9),
    ("l_lowarm_roll3", 9),
    ("l_lowarm_roll4", 9),
    ("l_lowarm_roll5", 9),
    ("l_upleg_roll1", 26),
    ("l_upleg_roll2", 26),
    ("l_upleg_roll3", 26),
    ("l_upleg_roll4", 26),
    ("l_lowleg_roll1", 27),
    ("l_lowleg_roll2", 27),
    ("l_lowleg_roll3", 27),
    ("l_lowleg_roll4", 27),
    ("r_uparm_roll1", 31),
    ("r_uparm_roll2", 31),
    ("r_uparm_roll3", 31),
    ("r_uparm_roll4", 31),
    ("r_lowarm_roll1", 32),
    ("r_lowarm_roll2", 32),
    ("r_lowarm_roll3", 32),
    ("r_lowarm_roll4", 32),
    ("r_lowarm_roll5", 32),
    ("r_upleg_roll1", 49),
    ("r_upleg_roll2", 49),
    ("r_upleg_roll3", 49),
    ("r_upleg_roll4", 49),
    ("r_lowleg_roll1", 50),
    ("r_lowleg_roll2", 50),
    ("r_lowleg_roll3", 50),
    ("r_lowleg_roll4", 50),
];
/// How many of them turn by themselves.
pub const MOVES: usize = 53;
pub const NECK: usize = 5;
pub const HEAD: usize = 6;
pub fn joint(name: &str) -> usize {
    JOINTS.iter().position(|j| j.0 == name).unwrap_or(0)
}

/// The bone of a limb that one inside it is a part of; itself, for any other.
pub fn limb(joint: usize) -> usize {
    if joint < MOVES {
        joint
    } else {
        JOINTS[joint].1
    }
}
/// The bones inside the limbs of a body whose joints are there, as `posed` tells their turns: whose they are, how much of it, and how a limb lies — what it bends about, on the left.
pub fn rolls(joints: &[Vec3]) -> Vec<Roll> {
    const HALF: [f32; 4] = [-1.0, -0.75, -0.5, -0.25];
    // (A limb, the joint whose turn it shares and the one it goes to, the parts, the axis.)
    type Limb = (
        &'static str,
        &'static str,
        &'static str,
        &'static [f32],
        [f32; 3],
    );
    const OF: [Limb; 4] = [
        ("uparm", "uparm", "lowarm", &HALF, [-0.679, -0.582, 0.447]),
        (
            "lowarm",
            "wrist",
            "wrist",
            &[0.2, 0.4, 0.6, 0.8, 1.0],
            [0.420, -0.414, -0.807],
        ),
        ("upleg", "upleg", "lowleg", &HALF, [0.993, 0.121, -0.019]),
        (
            "lowleg",
            "foot",
            "foot",
            &[0.2, 0.4, 0.6, 0.8],
            [0.993, 0.116, -0.020],
        ),
    ];
    let mut all = Vec::new();
    for (side, s) in [("l_", 1.0), ("r_", -1.0)] {
        for (limb, of, to, parts, [x, y, z]) in OF {
            let at = |n: &str| joint(&format!("{side}{n}"));
            // (The right is the left in a mirror: the same turn goes the other way about it.)
            let along = (joints[at(to)] - joints[at(limb)]).normalize() * s;
            let across = Vec3::new(x, y * s, z * s);
            let bends = (across - along * across.dot(along)).normalize();
            let lies = Quat::from_mat3(&glam::Mat3::from_cols(along, bends.cross(along), bends));
            all.extend(parts.iter().enumerate().map(|(k, part)| Roll {
                joint: at(&format!("{limb}_roll{}", k + 1)),
                of: at(of),
                part: *part,
                end: of != limb,
                lies: lies.to_array(),
                between: [STILL; 2],
                axis: along.to_array(),
                still: 0.0,
            }));
        }
    }
    all
}

/// What a point follows: four joints, and its share of each (their sum is one).
#[derive(Debug, Clone, Copy, PartialEq, Default)]
pub struct Follows {
    pub who: [u8; 4],
    pub much: [f32; 4],
}

impl Follows {
    /// The four that count the most.
    pub fn of(mut all: Vec<(u8, f32)>) -> Self {
        all.sort_by_key(|a| a.0);
        let mut each: Vec<(u8, f32)> = Vec::new();
        for (j, w) in all {
            match each.last_mut() {
                Some(l) if l.0 == j => l.1 += w,
                _ => each.push((j, w)),
            }
        }
        each.sort_by(|a, b| b.1.total_cmp(&a.1).then(a.0.cmp(&b.0)));
        each.truncate(4);
        let sum: f32 = each.iter().map(|x| x.1).sum::<f32>().max(1e-9);
        let mut f = Self::default();
        for (k, (j, w)) in each.iter().enumerate() {
            f.who[k] = *j;
            f.much[k] = w / sum;
        }
        f
    }
    /// Between several points, each for its part.
    pub fn between<'a>(points: impl IntoIterator<Item = (&'a Self, f32)>) -> Self {
        Self::of(
            points
                .into_iter()
                .flat_map(|(f, k)| {
                    (0..4)
                        .filter(|i| f.much[*i] > 0.0)
                        .map(move |i| (f.who[i], f.much[i] * k))
                        .collect::<Vec<_>>()
                })
                .collect(),
        )
    }
    pub fn iter(&self) -> impl Iterator<Item = (usize, f32)> + '_ {
        (0..4)
            .filter(|i| self.much[*i] > 0.0)
            .map(|i| (self.who[i] as usize, self.much[i]))
    }
}

/// Where a joint goes: a turn and a place.
#[derive(Debug, Clone, Copy)]
pub struct Bone {
    pub turn: Quat,
    pub at: Vec3,
}

/// The whole body, in metres, its feet on the ground, looking along z.
pub struct Frame {
    pub mean: Vec<Vec3>,
    pub ways: Vec<Vec<Vec3>>,
    pub triangles: Vec<[u32; 3]>,
    pub on: Vec<[u32; 3]>,
    pub uv: Vec<Vec2>,
    pub follows: Vec<Follows>,
    pub joints: Vec<Vec3>,
}

const MAGIC: &[u8; 8] = b"THISBOD1";
const STEP: f32 = 2e-5;

impl Frame {
    pub fn shipped() -> &'static Self {
        static ONE: OnceLock<Frame> = OnceLock::new();
        ONE.get_or_init(|| {
            Self::read(include_bytes!("../data/body.bin"))
                .expect("the body that ships with this crate reads")
        })
    }
    pub fn write(&self) -> Vec<u8> {
        let mut o: Vec<u8> = Vec::new();
        for x in [
            self.mean.len(),
            self.ways.len(),
            self.triangles.len(),
            self.uv.len(),
            self.joints.len(),
        ] {
            o.extend((x as u32).to_le_bytes());
        }
        let mut axis = |v: &mut dyn Iterator<Item = i32>| {
            let mut last = 0;
            let d: Vec<u32> = v
                .map(|x| {
                    let e = x - last;
                    last = x;
                    ((e << 1) ^ (e >> 31)) as u32
                })
                .collect();
            for b in 0..3 {
                o.extend(d.iter().map(|x| (x >> (8 * b)) as u8));
            }
        };
        let steps = |v: f32| (v / STEP).round() as i32;
        for s in std::iter::once(&self.mean)
            .chain(&self.ways)
            .chain(std::iter::once(&self.joints))
        {
            for k in 0..3 {
                axis(&mut s.iter().map(|p| steps(p[k])));
            }
        }
        for list in [&self.triangles, &self.on] {
            for k in 0..3 {
                axis(&mut list.iter().map(|t| t[k] as i32));
            }
        }
        for k in 0..2 {
            axis(&mut self.uv.iter().map(|p| (p[k] * 1e6).round() as i32));
        }
        for k in 0..4 {
            axis(&mut self.follows.iter().map(|f| i32::from(f.who[k])));
            axis(
                &mut self
                    .follows
                    .iter()
                    .map(|f| (f.much[k] * 1000.0).round() as i32),
            );
        }
        let mut file = MAGIC.to_vec();
        file.extend((o.len() as u32).to_le_bytes());
        file.extend(miniz_oxide::deflate::compress_to_vec(&o, 9));
        file
    }

    pub fn read(file: &[u8]) -> Result<Self, String> {
        if file.len() < 12 || &file[..8] != MAGIC {
            return Err("not a body of this edition".into());
        }
        let size = u32::from_le_bytes([file[8], file[9], file[10], file[11]]) as usize;
        let o = miniz_oxide::inflate::decompress_to_vec_with_limit(&file[12..], size.min(1 << 28))
            .map_err(|e| format!("the body does not unpack: {e}"))?;
        if o.len() != size || size < 20 {
            return Err("the body is cut short".into());
        }
        let count = |k: usize| {
            u32::from_le_bytes([o[4 * k], o[4 * k + 1], o[4 * k + 2], o[4 * k + 3]]) as usize
        };
        let [points, ways, triangles, uvs, joints] = std::array::from_fn(count);
        let mut at = 20usize;
        let mut axis = |n: usize| -> Result<Vec<i32>, String> {
            let b = o.get(at..at + 3 * n).ok_or("the body is cut short")?;
            at += 3 * n;
            let mut last = 0i32;
            Ok((0..n)
                .map(|i| {
                    let z =
                        u32::from(b[i]) | u32::from(b[n + i]) << 8 | u32::from(b[2 * n + i]) << 16;
                    last += (z >> 1) as i32 ^ -((z & 1) as i32);
                    last
                })
                .collect())
        };
        let mut three = |n: usize, by: f32| -> Result<Vec<Vec3>, String> {
            let (x, y, z) = (axis(n)?, axis(n)?, axis(n)?);
            Ok((0..n)
                .map(|i| Vec3::new(x[i] as f32, y[i] as f32, z[i] as f32) * by)
                .collect())
        };
        let mean = three(points, STEP)?;
        let ways = (0..ways)
            .map(|_| three(points, STEP))
            .collect::<Result<Vec<_>, _>>()?;
        let joints = three(joints, STEP)?;
        let mut lists: Vec<Vec<[u32; 3]>> = Vec::new();
        for most in [points, uvs] {
            let v = three(triangles, 1.0)?;
            if v.iter()
                .any(|p| p.min_element() < 0.0 || p.max_element() >= most as f32)
            {
                return Err("a triangle of the body has no such point".into());
            }
            lists.push(
                v.iter()
                    .map(|p| [p.x as u32, p.y as u32, p.z as u32])
                    .collect(),
            );
        }
        let (u, v) = (axis(uvs)?, axis(uvs)?);
        let uv = (0..uvs)
            .map(|i| Vec2::new(u[i] as f32, v[i] as f32) * 1e-6)
            .collect();
        let mut follows = vec![Follows::default(); points];
        for k in 0..4 {
            let (w, m) = (axis(points)?, axis(points)?);
            for i in 0..points {
                if !(0..JOINTS.len() as i32).contains(&w[i]) {
                    return Err("the body follows a joint that is not there".into());
                }
                follows[i].who[k] = w[i] as u8;
                follows[i].much[k] = m[i] as f32 / 1000.0;
            }
        }
        for f in &mut follows {
            let s: f32 = f.much.iter().sum();
            if s <= 0.0 {
                return Err("a point of the body follows nothing".into());
            }
            for m in &mut f.much {
                *m /= s;
            }
        }
        let on = lists.pop().unwrap_or_default();
        Ok(Self {
            mean,
            ways,
            triangles: lists.pop().unwrap_or_default(),
            on,
            uv,
            follows,
            joints,
        })
    }
}

/// The skeleton with some of its joints turned (each in the frame of the body, about itself), the others following: where each bone is.
pub fn posed(joints: &[Vec3], turns: &[(usize, Quat)]) -> Vec<Bone> {
    let inside: Vec<(usize, Quat)> = rolls(joints)
        .iter()
        .filter(|r| turns.iter().any(|t| t.0 == r.of))
        .map(|r| {
            let of = turns
                .iter()
                .filter(|t| t.0 == r.of)
                .fold(Quat::IDENTITY, |q, t| t.1 * q);
            (r.joint, Quat::from_array(r.turn(of.to_array())))
        })
        .collect();
    turned(joints, &[turns, &inside].concat())
}
/// The same, when those inside its limbs are told with the others.
pub fn turned(joints: &[Vec3], turns: &[(usize, Quat)]) -> Vec<Bone> {
    let mut out: Vec<Bone> = Vec::with_capacity(joints.len());
    for (k, at) in joints.iter().enumerate() {
        let own = turns
            .iter()
            .filter(|t| t.0 == k)
            .fold(Quat::IDENTITY, |q, t| t.1 * q);
        let b = if k == 0 {
            Bone { turn: own, at: *at }
        } else {
            let p = JOINTS[k].1;
            Bone {
                turn: out[p].turn * own,
                at: out[p].at + out[p].turn * (*at - joints[p]),
            }
        };
        out.push(b);
    }
    out
}
/// Where these bones take a point of the resting body, and how they turn it.
pub fn carried(p: Vec3, f: &Follows, rest: &[Vec3], bones: &[Bone]) -> (Vec3, Quat) {
    let mut to = Vec3::ZERO;
    let mut turn = Quat::from_xyzw(0.0, 0.0, 0.0, 0.0);
    for (j, w) in f.iter() {
        let b = &bones[j];
        to += (b.at + b.turn * (p - rest[j])) * w;
        let q = if turn.dot(b.turn) < 0.0 {
            -b.turn
        } else {
            b.turn
        };
        turn = Quat::from_xyzw(
            turn.x + q.x * w,
            turn.y + q.y * w,
            turn.z + q.z * w,
            turn.w + q.w * w,
        );
    }
    (to, turn.normalize())
}
#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_body_reads_as_it_was_written_and_stands() {
        let f = Frame::shipped();
        assert!(f.mean.len() > 13_000 && f.ways.len() == WAYS && f.joints.len() == JOINTS.len());
        let g = Frame::read(&f.write()).unwrap();
        assert!(
            f.mean
                .iter()
                .zip(&g.mean)
                .all(|(a, b)| a.distance(*b) < 1e-5)
                && f.triangles == g.triangles
                && f.follows
                    .iter()
                    .zip(&g.follows)
                    .all(|(a, b)| a.who == b.who)
        );
        assert!(Frame::read(b"THISBOD1").is_err());
        assert!(f.mean.iter().map(|p| p.y).fold(f32::MAX, f32::min).abs() < 0.005);
        assert!(
            f.joints[joint("l_wrist")].x > 0.4
                && f.joints[joint("r_wrist")].x < -0.4
                && f.joints[HEAD].y > f.joints[NECK].y
        );
    }

    #[test]
    fn an_arm_that_comes_down_takes_its_hand_with_it() {
        let f = Frame::shipped();
        let (arm, hand) = (joint("l_uparm"), joint("l_wrist"));
        let b = posed(&f.joints, &[(arm, Quat::from_rotation_z(-0.5))]);
        assert!(
            b[hand].at.y < f.joints[hand].y - 0.1
                && b[hand].at.x < f.joints[hand].x
                && b[joint("r_wrist")].at.distance(f.joints[joint("r_wrist")]) < 1e-6
        );
        assert!(
            (b[hand].at.distance(b[arm].at) - f.joints[hand].distance(f.joints[arm])).abs() < 1e-5
        );
        let tip = (0..f.mean.len())
            .max_by(|a, b| f.mean[*a].x.total_cmp(&f.mean[*b].x))
            .unwrap();
        let (p, _) = carried(f.mean[tip], &f.follows[tip], &f.joints, &b);
        assert!(p.y < f.mean[tip].y - 0.1);
    }
}
