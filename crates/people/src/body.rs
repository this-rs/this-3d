//! A body under a head: the shape and the height that its genes give, standing as someone stands — arms along it, hands half closed —, its neck brought onto the skin of the head it
//! bears. Its joints are the ones an animation finds by their names.

use crate::frame::{self, Bone, Follows, Frame, HEAD, JOINTS, NECK, joint};
use crate::genes::{Genes, Proportions, lisse};
use crate::neck;
use glam::{Quat, Vec2, Vec3};

/// The names of the joints in a file, as most animations call them.
pub fn name(k: usize) -> String {
    let n = JOINTS[k].0;
    let side = match &n[..2] {
        "l_" => "Left",
        "r_" => "Right",
        _ => {
            return match n {
                "hips" => "Hips".into(),
                "spine0" => "Spine".into(),
                "spine1" => "Spine1".into(),
                "spine2" => "Spine2".into(),
                "spine3" => "Spine3".into(),
                "neck" => "Neck".into(),
                _ => "Head".into(),
            };
        }
    };
    let of = match &n[2..] {
        "clavicle" => "Shoulder",
        "uparm" => "Arm",
        "lowarm" => "ForeArm",
        "wrist" => "Hand",
        "upleg" => "UpLeg",
        "lowleg" => "Leg",
        "foot" => "Foot",
        "ball" => "ToeBase",
        f => {
            let (f, k) = f.split_at(f.len() - 1);
            return format!("{side}Hand{}{}{k}", f[..1].to_uppercase(), &f[1..]);
        }
    };
    format!("{side}{of}")
}

/// A body that stands, in metres, in the frame of its head (the ground is at `ground`).
pub struct Stand {
    pub places: Vec<Vec3>,
    pub normals: Vec<Vec3>,
    pub triangles: Vec<[u32; 3]>,
    pub on: Vec<[u32; 3]>,
    pub uv: &'static [Vec2],
    pub follows: Vec<Follows>,
    pub joints: Vec<Vec3>,
    pub ground: f32,
    /// How much each point is on the skin of the head: 1 on its neck, 0 past the shoulders.
    pub neck: Vec<f32>,
    /// Where each point is on the ordinary body, arms out: what a place of the skin is known by.
    pub mean: &'static [Vec3],
    spread: Spread,
}

/// The same body before its arms came down: what cloth is put on.
struct Spread {
    long: Vec<Vec3>,
    rest: Vec<Vec3>,
    turns: Vec<(usize, Quat)>,
    hold: Vec3,
    size: f32,
    off: Vec<Vec3>,
}

/// From the frame of the ordinary head to the one of the ordinary body.
const LIFT: Vec3 = Vec3::new(0.0, 1.589_15, 0.021_02);
/// The middle of the neck, in the frame of the head: a taller body is taller from there down.
const HOLD: Vec3 = Vec3::new(0.0, -0.125, -0.020);

pub fn normals(p: &[Vec3], t: &[[u32; 3]]) -> Vec<Vec3> {
    let mut n = vec![Vec3::ZERO; p.len()];
    for t in t {
        let [a, b, c] = t.map(|i| p[i as usize]);
        let f = (b - a).cross(c - a);
        for i in t {
            n[*i as usize] += f;
        }
    }
    n.into_iter().map(|v| v.normalize_or(Vec3::Y)).collect()
}

/// How far each joint is from the one that bears it, against the ordinary: a man's shoulders are wider, a woman's hips; legs are long or short.
fn stretch(g: &Genes) -> [Vec3; JOINTS.len()] {
    let b = &g.build;
    let legs = 1.0 + 0.022 * b.ways[23].clamp(-1.5, 1.5) + 0.10 * (b.height - 1.72);
    let mut s = [Vec3::ONE; JOINTS.len()];
    for side in ["l_", "r_"] {
        let of = |n: &str| joint(&format!("{side}{n}"));
        s[of("clavicle")] = Vec3::new(1.0 + 0.05 * g.sex, 1.0, 1.0);
        s[of("uparm")] = Vec3::new(1.0 + 0.055 * g.sex + 0.012 * b.muscle, 1.0, 1.0);
        s[of("uparm")].x += 0.19 * b.proportions.shoulders;
        s[of("upleg")] = Vec3::new(1.0 - 0.05 * g.sex, 1.0, 1.0);
        for n in ["lowleg", "foot"] {
            s[of(n)] = Vec3::splat(legs);
        }
        for n in ["lowarm", "wrist"] {
            s[of(n)] = Vec3::splat(1.0 + 0.6 * (legs - 1.0) + 0.095 * b.proportions.arm_length);
        }
    }
    s
}

/// Shape the body while its arms are still spread. Masks use the mean mesh in metres so
/// changing the weight or reach cannot move a vertex into another anatomical region.
/// The tailor measures this same surface, before the simulation lowers the arms.
fn shape(p: Proportions, f: &Frame, long: &mut [Vec3], rest: &mut [Vec3]) {
    // Change the ratio of leg to trunk by moving the pelvis and tapering that
    // displacement towards the ankles and shoulders. The feet and neck stay put.
    let frame = |q: Vec3| {
        let trunk = lisse(0.31, 0.21, q.x.abs());
        let rise = lisse(0.10, 0.91, q.y) * lisse(1.38, 0.92, q.y);
        let pelvis = lisse(0.45, 0.88, q.y) * lisse(1.11, 0.91, q.y);
        Vec3::new(
            0.024 * p.hips * pelvis * (q.x / 0.14).clamp(-1.0, 1.0),
            0.052 * p.leg_length * rise,
            0.0,
        ) * trunk
    };
    for (at, &q) in rest.iter_mut().zip(&f.joints) {
        *at += frame(q);
    }

    // Radial changes about a limb's own axis, fading at its joints.
    let limbs = ["l_", "r_"].map(|side| {
        let at = |name: &str| joint(&format!("{side}{name}"));
        [
            (at("uparm"), at("lowarm"), 0.25 * p.arms),
            (at("lowarm"), at("wrist"), 0.17 * p.arms),
            (at("upleg"), at("lowleg"), 0.21 * p.thighs),
            (at("lowleg"), at("foot"), 0.24 * p.calves),
        ]
    });
    for ((point, &q), follows) in long.iter_mut().zip(&f.mean).zip(&f.follows) {
        *point += frame(q);
        let mut trunk = 0.0;
        for (j, weight) in follows.iter() {
            if j <= HEAD || JOINTS[j].0.ends_with("clavicle") {
                trunk += weight;
                continue;
            }
            for &(a, b, amount) in &limbs[usize::from(q.x < 0.0)] {
                if j != a {
                    continue;
                }
                let axis = f.joints[b] - f.joints[a];
                let d = q - f.joints[a];
                let t = d.dot(axis) / axis.length_squared();
                let fullness = lisse(-0.14, 0.27, t) * lisse(1.0, 0.56, t);
                let mut radial = d - t * axis;
                // Keep the inner thighs from growing through one another.
                radial.x *= lisse(0.0, 0.055, q.x.abs());
                *point += radial * (weight * amount * fullness);
            }
        }
        let band = |centre: f32, radius: f32| lisse(radius, 0.0, (q.y - centre).abs());
        let chest = p.chest * band(1.28, 0.17) * trunk;
        let waist = p.waist * band(1.10, 0.17) * trunk;
        let belly = p.belly * band(1.045, 0.19) * lisse(0.0, 0.115, q.z) * trunk;
        let seat = p.hips * band(0.925, 0.18) * lisse(0.25, 0.20, q.x.abs());
        point.x += q.x * (0.13 * chest + 0.20 * waist + 0.045 * seat);
        point.z += q.z * (0.19 * chest + 0.14 * waist + 0.14 * seat) + 0.055 * belly;
    }
}

/// Where a body becomes its head: 0 under this line, 1 over it. It goes around the neck at its foot, higher on the shoulders than in front.
pub fn seam(p: Vec3) -> f32 {
    let side = p.x.abs();
    let up = 0.048 * lisse(0.055, 0.10, side);
    lisse(-0.182 + up, -0.138 + up, p.y + 0.22 * (p.z - 0.02).max(0.0)) * lisse(0.135, 0.09, side)
}
/// What is seen of the head's own skin: what is over its seam, and a little under.
pub fn over(skin: &[Vec3], t: [u32; 3]) -> bool {
    t.iter().any(|i| seam(skin[*i as usize]) > EDGE)
}
pub const EDGE: f32 = 0.86;
/// What is seen of the body: what its head does not cover.
pub fn under(s: &Stand, t: [u32; 3]) -> bool {
    t.iter()
        .any(|i| seam(s.places[*i as usize]) < 0.97 || s.neck[*i as usize] < 0.5)
}

/// How someone stands: what each joint turns by, from arms held out. Each bone is told where it points, the hands and the feet how they lie.
fn stance(rest: &[Vec3]) -> Vec<(usize, Quat)> {
    let mut v: Vec<(usize, Quat)> = Vec::new();
    for (side, s) in [("l_", 1.0f32), ("r_", -1.0)] {
        let of = |n: &str| joint(&format!("{side}{n}"));
        // (The upper arm falls along the ribs, the elbow stays a little bent, the hand goes on, close to the thigh.)
        let mut turned = Quat::from_rotation_z(-0.15 * s);
        v.push((of("clavicle"), turned));
        for (a, b, to) in [
            ("uparm", "lowarm", Vec3::new(0.155, -0.98, -0.075)),
            ("lowarm", "wrist", Vec3::new(0.085, -0.955, 0.265)),
            ("wrist", "middle1", Vec3::new(-0.03, -0.97, 0.20)),
        ] {
            let was = (rest[of(b)] - rest[of(a)]).normalize();
            let own = Quat::from_rotation_arc(
                was,
                turned.conjugate() * (to * Vec3::new(s, 1.0, 1.0)).normalize(),
            );
            v.push((of(a), own));
            turned *= own;
        }
        let mut turned = Quat::IDENTITY;
        for (a, b, to) in [
            ("upleg", "lowleg", Vec3::new(0.065, -1.0, -0.02)),
            ("lowleg", "foot", Vec3::new(0.065, -1.0, -0.075)),
        ] {
            let own = Quat::from_rotation_arc(
                (rest[of(b)] - rest[of(a)]).normalize(),
                turned.conjugate() * (to * Vec3::new(s, 1.0, 1.0)).normalize(),
            );
            v.push((of(a), own));
            turned *= own;
        }
        v.push((of("foot"), turned.conjugate()));
        // The fingers close about the line of the knuckles, one more than the one before it.
        let across = (rest[of("pinky1")] - rest[of("index1")]).normalize_or(Vec3::Z) * s;
        for (k, f) in ["index", "middle", "ring", "pinky"].into_iter().enumerate() {
            for (j, a) in [(1, 0.26f32), (2, 0.40), (3, 0.22)] {
                v.push((
                    of(&format!("{f}{j}")),
                    Quat::from_axis_angle(across, (a + 0.06 * k as f32) * s),
                ));
            }
        }
        for (n, a) in [("thumb1", 0.10), ("thumb2", 0.10), ("thumb3", 0.18)] {
            v.push((
                of(n),
                Quat::from_axis_angle(
                    (rest[of("thumb3")] - rest[of("thumb2")])
                        .cross(Vec3::new(s, 0.35, 0.0))
                        .normalize_or(Vec3::X),
                    a,
                ),
            ));
        }
    }
    v
}

impl Stand {
    /// The body of these genes, under a head whose skin is `skin` (its points, and its triangles), whose top is at `top`, and whose neck and skull turn about `joints`.
    pub fn new(
        g: &Genes,
        skin: &[Vec3],
        neutral: &[Vec3],
        triangles: &[[u32; 3]],
        top: f32,
        joints: [Vec3; 3],
    ) -> Self {
        let f = Frame::shipped();
        let b = &g.build;
        let mut p = f.mean.clone();
        let mut ways = b.ways.map(|w| 0.5 * w);
        ways[0] = b.weight;
        ways[1] = -1.15 * g.sex;
        ways[2] = -0.6 * b.muscle;
        for (w, way) in ways.iter().zip(&f.ways) {
            for (p, d) in p.iter_mut().zip(way) {
                *p += *d * *w;
            }
        }
        // Its height: the head keeps its size, the rest takes what is left.
        let hold = LIFT + HOLD;
        let size = ((b.height - (top - HOLD.y)) / hold.y).clamp(0.75, 1.3);
        let far = stretch(g);
        // Longer bones: what is around one is drawn out with it.
        let mut rest = f.joints.clone();
        for k in 1..rest.len() {
            rest[k] = rest[JOINTS[k].1] + (f.joints[k] - f.joints[JOINTS[k].1]) * far[k];
        }
        let child: Vec<Option<usize>> = (0..rest.len())
            .map(|k| {
                (0..rest.len()).find(|c| {
                    *c != k
                        && JOINTS[*c].1 == k
                        && !matches!(k, NECK | HEAD | 0..=4)
                        && JOINTS[k].0[2..].parse::<u8>().is_err()
                })
            })
            .collect();
        let mut long: Vec<Vec3> = p
            .iter()
            .zip(&f.follows)
            .map(|(q, w)| {
                w.iter()
                    .map(|(j, much)| {
                        let d = *q - f.joints[j];
                        let more = child[j].map_or(Vec3::ZERO, |c| {
                            let (was, is) = (f.joints[c] - f.joints[j], rest[c] - rest[j]);
                            (is - was)
                                * (d.dot(was) / was.length_squared().max(1e-9)).clamp(0.0, 1.0)
                        });
                        (rest[j] + d + more) * much
                    })
                    .sum()
            })
            .collect();
        if b.proportions != Proportions::default() {
            shape(b.proportions, f, &mut long, &mut rest);
        }
        let turns = stance(&rest);
        let bones = frame::posed(&rest, &turns);
        let place = |q: Vec3| (q - hold) * size + HOLD;
        let mut places: Vec<Vec3> = long
            .iter()
            .zip(&f.follows)
            .map(|(q, w)| place(frame::carried(*q, w, &rest, &bones).0))
            .collect();
        let mut at: Vec<Vec3> = bones.iter().map(|b: &Bone| place(b.at)).collect();
        at[NECK] = joints[1];
        at[HEAD] = joints[2];
        let first = places.clone();
        let ground = places.iter().map(|q| q.y).fold(f32::MAX, f32::min);
        // Its neck is the one of the head: each of its points goes to the nearest one of that skin, less and less towards the shoulders.
        let mut follows = f.follows.clone();
        let mut neck = vec![0.0; places.len()];
        let near: Vec<u32> = {
            let mut k: Vec<u32> = triangles
                .iter()
                .flatten()
                .copied()
                .filter(|i| {
                    let q = skin[*i as usize];
                    q.y < -0.045 && q.y > -0.172
                })
                .collect();
            k.sort_unstable();
            k.dedup();
            k
        };
        for (i, q) in places.iter_mut().enumerate() {
            let w = seam(*q);
            if w <= 0.0 {
                continue;
            }
            let mut best = [(f32::MAX, 0u32); 4];
            for k in &near {
                let d = skin[*k as usize].distance_squared(*q);
                if d < best[3].0 {
                    best[3] = (d, *k);
                    best.sort_by(|a, b| a.0.total_cmp(&b.0));
                }
            }
            let sum: f32 = best.iter().map(|b| 1.0 / (b.0 + 1e-7)).sum();
            let of = |v: &[Vec3]| {
                best.iter()
                    .map(|b| v[b.1 as usize] / (b.0 + 1e-7))
                    .sum::<Vec3>()
                    / sum
            };
            let (to, n) = (of(skin), of(neutral));
            // (On it up to where the head's own skin begins to be seen; from there, under it, more and more.)
            let axis = Vec3::new(0.0, to.y, -0.035);
            *q = q.lerp(
                to - (to - axis).normalize_or(Vec3::Z) * (0.000_2 + 0.005 * lisse(0.84, 1.0, w)),
                lisse(0.0, 0.84, w),
            );
            neck[i] = w;
            let [chest, mid, head] = neck::follows(n);
            follows[i] = Follows::between([
                (&follows[i], 1.0 - w),
                (&follows[i], w * chest),
                (
                    &Follows {
                        who: [NECK as u8, 0, 0, 0],
                        much: [1.0, 0.0, 0.0, 0.0],
                    },
                    w * mid,
                ),
                (
                    &Follows {
                        who: [HEAD as u8, 0, 0, 0],
                        much: [1.0, 0.0, 0.0, 0.0],
                    },
                    w * head,
                ),
            ]);
        }
        // What lies between the two — the slope from the neck to the shoulders — is drawn even: neither knew of the other.
        let near: Vec<f32> = places
            .iter()
            .map(|q| lisse(-0.225, -0.17, q.y) * lisse(0.17, 0.10, q.x.abs()))
            .collect();
        let mut around: Vec<Vec<u32>> = vec![Vec::new(); places.len()];
        for t in &f.triangles {
            for k in 0..3 {
                if near[t[k] as usize] > 0.0 {
                    around[t[k] as usize].push(t[(k + 1) % 3]);
                }
            }
        }
        for _ in 0..40 {
            let was = places.clone();
            for (i, q) in places.iter_mut().enumerate() {
                let k = near[i] * lisse(0.98, 0.6, neck[i]);
                if k > 0.0 && !around[i].is_empty() {
                    let mean = around[i].iter().map(|j| was[*j as usize]).sum::<Vec3>()
                        / around[i].len() as f32;
                    *q = q.lerp(mean, 0.5 * k);
                }
            }
        }
        let normals = normals(&places, &f.triangles);
        let off = places.iter().zip(&first).map(|(a, b)| *a - *b).collect();
        Self {
            places,
            normals,
            triangles: f.triangles.clone(),
            on: f.on.clone(),
            uv: &f.uv,
            follows,
            joints: at,
            ground,
            neck,
            mean: &f.mean,
            spread: Spread {
                long,
                rest,
                turns,
                hold,
                size,
                off,
            },
        }
    }

    /// Where its points are when its arms have come down by this much: from held out (0) to along the body (1).
    pub fn lowered(&self, t: f32) -> Vec<Vec3> {
        self.moved(t, &[])
    }
    /// The same, some of its joints turned by so much more.
    pub fn moved(&self, t: f32, more: &[(usize, Quat)]) -> Vec<Vec3> {
        let s = &self.spread;
        let turns: Vec<(usize, Quat)> = s
            .turns
            .iter()
            .map(|(k, q)| (*k, Quat::IDENTITY.slerp(*q, t)))
            .chain(more.iter().copied())
            .collect();
        let bones = frame::posed(&s.rest, &turns);
        s.long
            .iter()
            .zip(&Frame::shipped().follows)
            .zip(&s.off)
            .map(|((q, w), o)| {
                (frame::carried(*q, w, &s.rest, &bones).0 - s.hold) * s.size + HOLD + *o
            })
            .collect()
    }
    /// What takes each joint from where it is, standing, to where it is in another pose: what is worn on a bone goes with it.
    pub fn moves(&self, t: f32, more: &[(usize, Quat)]) -> Vec<Bone> {
        let s = &self.spread;
        let place = |q: Vec3| (q - s.hold) * s.size + HOLD;
        let turns: Vec<(usize, Quat)> = s
            .turns
            .iter()
            .map(|(k, q)| (*k, Quat::IDENTITY.slerp(*q, t)))
            .chain(more.iter().copied())
            .collect();
        frame::posed(&s.rest, &turns)
            .iter()
            .zip(frame::posed(&s.rest, &s.turns))
            .map(|(to, from)| {
                let turn = to.turn * from.turn.conjugate();
                Bone {
                    turn,
                    at: place(to.at) - turn * place(from.at),
                }
            })
            .collect()
    }
    /// Where its joints are when its arms are held out.
    pub fn spread_joints(&self) -> Vec<Vec3> {
        self.spread
            .rest
            .iter()
            .map(|q| (*q - self.spread.hold) * self.spread.size + HOLD)
            .collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::{Model, Part};

    fn stand(g: &Genes) -> Stand {
        let m = Model::shipped();
        let t: Vec<[u32; 3]> = m
            .quads
            .iter()
            .filter(|q| matches!(q.part, Part::Face | Part::Scalp))
            .flat_map(|q| [[q.at[0], q.at[1], q.at[2]], [q.at[0], q.at[2], q.at[3]]])
            .collect();
        let top = m.neutral.iter().map(|p| p.y).fold(f32::MIN, f32::max);
        Stand::new(g, &m.neutral, &m.neutral, &t, top, neck::JOINTS)
    }

    #[test]
    fn proportions_are_optional_and_move_the_measured_part() {
        use crate::cut::{Limb, Measures};
        use crate::design::Design;
        use serde_json::json;

        let base = Design::read(r#"{"seed":3}"#).unwrap().genes;
        let ordinary = stand(&base);
        for key in [
            "shoulders",
            "chest",
            "waist",
            "belly",
            "hips",
            "thighs",
            "calves",
            "arms",
            "leg_length",
            "arm_length",
        ] {
            let recipe = |x: f32| Design::from_value(&json!({"seed":3, "build":{(key):x}}));
            assert_eq!(base, recipe(0.0).unwrap().genes);
            for x in [-1.01, 1.01] {
                assert!(recipe(x).unwrap_err().contains(&format!("build.{key}")));
            }
            let measure = |s: &Stand| {
                let m = Measures::of(s);
                let at = |n: &str| m.joints[joint(n)];
                let hips = at("hips");
                let shoulder = at("l_uparm");
                let elbow = at("l_lowarm");
                let leg = at("l_upleg");
                let knee = at("l_lowleg");
                let ankle = at("l_foot");
                let trunk = |y| m.level(Limb::Trunk, hips.y + y).unwrap();
                match key {
                    "shoulders" => shoulder.x - at("r_uparm").x,
                    "chest" => trunk(0.35).round(),
                    "waist" => trunk(0.17).round(),
                    "belly" => trunk(0.12).at.iter().map(|q| q.y).fold(f32::MIN, f32::max),
                    "hips" => trunk(0.0).round(),
                    "thighs" => m
                        .level(Limb::Leg(false), leg.lerp(knee, 0.44).y)
                        .unwrap()
                        .round(),
                    "calves" => m
                        .level(Limb::Leg(false), knee.lerp(ankle, 0.4).y)
                        .unwrap()
                        .round(),
                    "arms" => {
                        let axis = (elbow - shoulder).normalize();
                        m.ring(
                            Limb::Arm(false),
                            shoulder.lerp(elbow, 0.5),
                            axis.cross(Vec3::Z).normalize(),
                            Vec3::Z,
                        )
                        .unwrap()
                        .round()
                    }
                    "leg_length" => leg.y - ankle.y,
                    "arm_length" => shoulder.distance(elbow) + elbow.distance(at("l_wrist")),
                    _ => unreachable!(),
                }
            };
            let a = stand(&recipe(-1.0).unwrap().genes);
            let b = stand(&recipe(1.0).unwrap().genes);
            let (lo, mid, hi) = (measure(&a), measure(&ordinary), measure(&b));
            assert!(lo + 0.01 < mid && mid + 0.01 < hi, "{key}: {lo} {mid} {hi}");
            for s in [&a, &b] {
                assert!((s.ground - ordinary.ground).abs() < 0.002, "{key}");
                assert!(
                    s.places
                        .iter()
                        .zip(&ordinary.places)
                        .any(|(x, y)| x.distance(*y) > 0.005),
                    "{key}"
                );
            }
        }
    }

    #[test]
    fn the_tailor_can_cut_both_extremes() {
        use crate::{attire, cut, design::Design};
        use serde_json::json;
        for v in [-1, 1] {
            let d = Design::from_value(&json!({"seed":3,"build":{
                "shoulders":v, "chest":v, "waist":v, "belly":v, "hips":v,
                "thighs":v, "calves":v, "arms":v, "leg_length":v, "arm_length":v
            }}))
            .unwrap();
            let s = stand(&d.genes);
            let m = cut::Measures::of(&s);
            assert!(s.normals.iter().all(|n| n.is_finite()));
            for garment in [
                cut::top(&m, attire::TOPS[2].1, cut::JERSEY),
                cut::trousers(&m, attire::BOTTOMS[0].1, s.ground, cut::DENIM),
            ] {
                let g = garment.expect("a pattern");
                assert!(!g.cloth.places.is_empty() && g.cloth.places.iter().all(|p| p.is_finite()));
            }
        }
    }

    #[test]
    fn a_body_is_as_tall_as_it_is_told_and_its_neck_is_the_heads() {
        let m = Model::shipped();
        let top = m.neutral.iter().map(|p| p.y).fold(f32::MIN, f32::max);
        for (sex, height) in [(1.0, 1.86), (-1.0, 1.58), (0.0, 1.7)] {
            let mut g = Genes::drawn(3, sex, 30.0, 0.3);
            g.build.height = height;
            let s = stand(&g);
            assert!(
                (top - s.ground - height).abs() < 0.035,
                "{height}: {}",
                top - s.ground
            );
            // (On the neck, no point is further than two millimetres from the head's skin.)
            for (i, w) in s.neck.iter().enumerate().filter(|(_, w)| **w > 0.98) {
                let d = m
                    .neutral
                    .iter()
                    .map(|q| q.distance(s.places[i]))
                    .fold(f32::MAX, f32::min);
                assert!(d < 0.014, "{w}: {d}");
            }
            // Arms along the body, hands under the hips, not in them.
            let (hand, hip) = (s.joints[joint("l_wrist")], s.joints[joint("l_upleg")]);
            assert!(
                hand.x > hip.x + 0.07 && hand.x < 0.42 && hand.y < s.joints[0].y + 0.08,
                "{hand} {hip}"
            );
        }
    }

    #[test]
    fn joints_have_the_names_animations_look_for() {
        let n: Vec<String> = (0..JOINTS.len()).map(name).collect();
        for x in [
            "Hips",
            "Spine",
            "Neck",
            "Head",
            "LeftArm",
            "RightForeArm",
            "LeftHand",
            "RightHandIndex1",
            "LeftHandThumb3",
            "RightUpLeg",
            "LeftLeg",
            "RightFoot",
            "LeftToeBase",
        ] {
            assert!(n.iter().any(|k| k == x), "{x}: {n:?}");
        }
        let mut k = n.clone();
        k.sort();
        k.dedup();
        assert_eq!(k.len(), n.len());
    }
}
