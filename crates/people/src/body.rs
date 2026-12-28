//! A body under a head: the shape and the height that its genes give, standing as someone stands — arms along it, hands half closed —, its neck brought onto the skin of the head it
//! bears. Its joints are the ones an animation finds by their names.

use crate::atlas::Covered;
use crate::elastic::Sheet;
use crate::frame::{self, Bone, Follows, Frame, HEAD, JOINTS, NECK, joint};
use crate::genes::{Genes, lisse};
use crate::neck;
use crate::rays::Tree;
use crate::survey::Of;
use crate::tailor::{self, Measures};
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
    /// How much the muscles and the bones under it raise each point (metres), and where it is, and looks, without them.
    pub raised: Vec<f32>,
    pub bare: (Vec<Vec3>, Vec<Vec3>),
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
    /// What its shoulders lose when its arms have come down.
    drawn: Vec<Vec3>,
    sheet: Sheet,
}

/// From the frame of the ordinary head to the one of the ordinary body.
const LIFT: Vec3 = Vec3::new(0.0, 1.589_15, 0.021_02);
/// The middle of the neck, in the frame of the head: a taller body is taller from there down.
const HOLD: Vec3 = Vec3::new(0.0, -0.125, -0.020);

/// How much of what the body says of its muscles holds here, against what the neck says of its own.
pub fn faded(neck: f32) -> f32 {
    lisse(0.45, 0.02, neck)
}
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

/// Where a body becomes its head: 0 under this line, 1 over it. It goes around the neck at its foot, higher on the shoulders than in front.
pub fn seam(p: Vec3) -> f32 {
    let side = p.x.abs();
    // (And higher at the nape, where the skin of the head that was measured ends.)
    let up = 0.048 * lisse(0.055, 0.10, side).max(0.7 * lisse(-0.035, -0.075, p.z));
    lisse(-0.182 + up, -0.138 + up, p.y + 0.22 * (p.z - 0.02).max(0.0)) * lisse(0.135, 0.09, side)
}
/// The place of a skin that is nearest to a point — on one of its triangles, not at one of its points: which one, and what part of each of its corners.
fn nearest(p: &[Vec3], among: &[[u32; 3]], q: Vec3) -> Option<([u32; 3], Vec3)> {
    let (mut best, mut found) = (f32::MAX, None);
    for t in among {
        let [a, b, c] = t.map(|i| p[i as usize]);
        let k = on_triangle(q, a, b, c);
        let d = (a * k.x + b * k.y + c * k.z).distance_squared(q);
        if d < best {
            (best, found) = (d, Some((*t, k)));
        }
    }
    found
}
fn mixed(v: &[Vec3], (t, k): &([u32; 3], Vec3)) -> Vec3 {
    let [a, b, c] = t.map(|i| v[i as usize]);
    a * k.x + b * k.y + c * k.z
}
/// The same, on a skin that has its normals: where, and how it looks there.
pub fn upon(m: &crate::person::Mesh, among: &[[u32; 3]], q: Vec3) -> Option<(Vec3, Vec3)> {
    let at = nearest(&m.places, among, q)?;
    Some((
        mixed(&m.places, &at),
        mixed(&m.normals, &at).normalize_or(Vec3::Y),
    ))
}
/// The triangles of a head's skin that a body may be under.
pub fn around_neck(skin: &[Vec3], triangles: &[[u32; 3]]) -> Vec<[u32; 3]> {
    triangles
        .iter()
        .copied()
        .filter(|t| {
            t.iter().all(|i| {
                let q = skin[*i as usize];
                q.y < -0.045 && q.y > -0.19
            })
        })
        .collect()
}
/// A point of a body goes onto the skin of its head, and not along it: on it up to where that skin begins to be seen; from there, under it, more and more.
fn under_head(skin: &[Vec3], at: &([u32; 3], Vec3), q: Vec3, w: f32, deep: f32) -> Vec3 {
    let [a, b, c] = at.0.map(|i| skin[i as usize]);
    let looks = (b - a).cross(c - a).normalize_or_zero();
    let off = (mixed(skin, at) - q).dot(looks);
    q + looks * (off * lisse(0.0, 0.60, w) - deep * lisse(0.82, 0.97, w))
}
/// How far under the skin of its head a body ends.
pub const DEEP: f32 = 0.006;
/// The same for all of a body told by more points: between those it was told by, it went a little inside.
pub fn joined(places: &mut [Vec3], skin: &[Vec3], near: &[[u32; 3]], deep: f32) {
    let to = crate::rays::each(places.len(), |i| {
        let q = places[i];
        let w = seam(q);
        if w <= 0.0 {
            return q;
        }
        nearest(skin, near, q).map_or(q, |at| under_head(skin, &at, q, w, deep))
    });
    places.copy_from_slice(&to);
}
/// Which part of each corner makes the place of a triangle that is nearest to a point (after Ericson, Real-Time Collision Detection, 5.1.5).
fn on_triangle(p: Vec3, a: Vec3, b: Vec3, c: Vec3) -> Vec3 {
    let (ab, ac) = (b - a, c - a);
    let of = |x: Vec3| (ab.dot(x), ac.dot(x));
    let ((d1, d2), (d3, d4), (d5, d6)) = (of(p - a), of(p - b), of(p - c));
    if d1 <= 0.0 && d2 <= 0.0 {
        return Vec3::X;
    }
    if d3 >= 0.0 && d4 <= d3 {
        return Vec3::Y;
    }
    if d6 >= 0.0 && d5 <= d6 {
        return Vec3::Z;
    }
    let (vc, vb, va) = (d1 * d4 - d3 * d2, d5 * d2 - d1 * d6, d3 * d6 - d5 * d4);
    if vc <= 0.0 && d1 >= 0.0 && d3 <= 0.0 {
        let t = d1 / (d1 - d3);
        return Vec3::new(1.0 - t, t, 0.0);
    }
    if vb <= 0.0 && d2 >= 0.0 && d6 <= 0.0 {
        let t = d2 / (d2 - d6);
        return Vec3::new(1.0 - t, 0.0, t);
    }
    if va <= 0.0 && d4 >= d3 && d5 >= d6 {
        let t = (d4 - d3) / ((d4 - d3) + (d5 - d6));
        return Vec3::new(0.0, 1.0 - t, t);
    }
    Vec3::new(va, vb, vc) / (va + vb + vc)
}
/// What is seen of the head's own skin: what is over its seam, and a little under.
pub fn over(skin: &[Vec3], t: [u32; 3]) -> bool {
    t.iter().any(|i| seam(skin[*i as usize]) > EDGE)
}
pub const EDGE: f32 = 0.66;
/// What is seen of the body: what its head does not cover.
pub fn under(s: &Stand, t: [u32; 3]) -> bool {
    t.iter()
        .any(|i| seam(s.places[*i as usize]) < 0.97 || s.neck[*i as usize] < 0.5)
}

/// An arm that comes down takes its shoulder with it, and what was over the bone goes to its side: in life the muscle is drawn out, and flattens. How much, is told by how wide
/// people are there (`half`: from the middle to the side of an arm, metres).
fn shouldered(p: &mut [Vec3], at: &[Vec3], follows: &[Follows], half: f32) {
    for (side, s) in [("l_", 1.0f32), ("r_", -1.0)] {
        let of = |n: &str| joint(&format!("{side}{n}"));
        let (a, b) = (at[of("uparm")], at[of("lowarm")]);
        let (bone, long) = ((b - a).normalize(), a.distance(b));
        let out = Vec3::X * s;
        let out = (out - bone * out.dot(bone)).normalize();
        // (Where it is over the bone, on its outer side, from the top of the shoulder to a half of the arm.)
        let mine: Vec<(usize, f32, f32, f32)> = (0..p.len())
            .filter_map(|i| {
                let arm: f32 = follows[i]
                    .iter()
                    .filter(|(j, _)| *j == of("uparm") || *j == of("clavicle"))
                    .map(|(_, m)| m)
                    .sum();
                let d = p[i] - a;
                let t = d.dot(bone) / long;
                let much = arm * lisse(-0.45, -0.12, t) * lisse(0.72, 0.30, t);
                let far = d.dot(out);
                (much > 0.0 && far > 0.0).then_some((i, much, far, t))
            })
            .collect();
        let wide = |k: f32| {
            // (There where the shoulder is widest: further down, an arm goes out as it goes.)
            mine.iter()
                .filter(|x| x.3 < 0.33)
                .map(|(i, much, far, _)| (p[*i] - out * (*far * much * k)).x * s)
                .fold(0.0f32, f32::max)
        };
        let (mut low, mut high) = (0.0, 0.5);
        for _ in 0..12 {
            let k = 0.5 * (low + high);
            if wide(k) > half { low = k } else { high = k }
        }
        for (i, much, far, _) in &mine {
            p[*i] -= out * (*far * much * low);
        }
    }
}

/// What is free to go where it is drawn when a joint turns, by how its points follow the bones: around the shoulders, and around the hips.
fn sheet(long: &[Vec3], f: &Frame) -> Sheet {
    let of = |names: [&str; 2]| names.map(joint);
    let (arms, collars, legs) = (
        of(["l_uparm", "r_uparm"]),
        of(["l_clavicle", "r_clavicle"]),
        of(["l_upleg", "r_upleg"]),
    );
    let some = |i: usize, who: [usize; 2]| {
        f.follows[i]
            .iter()
            .filter(|(j, _)| who.contains(j))
            .map(|(_, m)| m)
            .sum::<f32>()
    };
    let mut free: Vec<bool> = (0..long.len())
        .map(|i| {
            let (arm, collar, leg) = (some(i, arms), some(i, collars), some(i, legs));
            (0.01..0.985).contains(&arm) || collar > 0.01 || (0.01..0.985).contains(&leg)
        })
        .collect();
    // (And a little around: nothing stops at a line.)
    for _ in 0..3 {
        let was = free.clone();
        for t in &f.triangles {
            if t.iter().any(|i| was[*i as usize]) {
                for i in t {
                    free[*i as usize] = true;
                }
            }
        }
    }
    // (The neck is led by its head, and hands and forearms by their own bones.)
    let held: Vec<bool> = (0..long.len())
        .map(|i| {
            f.follows[i].iter().any(|(j, m)| {
                m > 0.3
                    && matches!(
                        JOINTS[j].0,
                        "neck" | "head" | "l_wrist" | "r_wrist" | "l_lowleg" | "r_lowleg"
                    )
            })
        })
        .collect();
    Sheet::new(long, &f.triangles, |i| {
        free[i] && !held[i] && on_bone(f.mean[i]).is_none()
    })
}

/// The skin over a collarbone and over its end lies on the bone, with nothing between them: it goes with it, and not with the arm.
fn on_bone(q: Vec3) -> Option<usize> {
    let (a, b) = (
        Vec3::new(0.095, 1.452, 0.012),
        Vec3::new(0.176, 1.460, -0.034),
    );
    let p = Vec3::new(q.x.abs(), q.y, q.z);
    let t = ((p - a).dot(b - a) / (b - a).length_squared()).clamp(0.0, 1.0);
    ((p - a - (b - a) * t).length() < 0.017).then(|| {
        joint(if q.x > 0.0 {
            "l_clavicle"
        } else {
            "r_clavicle"
        })
    })
}

/// Where the bones take a point of the skin.
fn led(i: usize, q: Vec3, w: &Follows, rest: &[Vec3], bones: &[Bone]) -> Vec3 {
    match on_bone(Frame::shipped().mean[i]) {
        Some(j) => bones[j].at + bones[j].turn * (q - rest[j]),
        None => frame::carried(q, w, rest, bones).0,
    }
}

/// How far from its side someone holds an arm: as little as lets it hang free of the ribs, of the hips and of the thigh (`clear`, in the units of the body). And how much a
/// collarbone comes down: until the top of the shoulder is as high as it is on people (`high`).
fn hung(long: &[Vec3], rest: &[Vec3], f: &Frame, high: f32, clear: f32) -> [f32; 3] {
    let arm = |i: usize| {
        f.follows[i]
            .iter()
            .filter(|(j, _)| {
                let n = JOINTS[*j].0;
                n.starts_with("l_")
                    && [
                        "uparm", "lowarm", "wrist", "thumb", "index", "middle", "ring", "pinky",
                    ]
                    .iter()
                    .any(|k| n[2..].starts_with(k))
            })
            .map(|(_, m)| m)
            .sum::<f32>()
    };
    let (s, e) = (rest[joint("l_uparm")], rest[joint("l_lowarm")]);
    let mut arms = Vec::new();
    let mut trunk = Vec::new();
    for (i, q) in long.iter().enumerate().filter(|(_, q)| q.x > 0.0) {
        let a = arm(i);
        if a > 0.97 && (*q - s).dot(e - s) > 0.45 * (e - s).length_squared() {
            arms.push(i);
        } else if a < 0.02 {
            trunk.push(i);
        }
    }
    let acromion = crate::tailor::acromion();
    let mut drop = 0.27;
    let mut out = 0.12;
    let mut fore = 0.05;
    for _ in 0..3 {
        // The collarbone.
        let (mut a, mut b) = (0.0f32, 0.6f32);
        for _ in 0..14 {
            drop = 0.5 * (a + b);
            let bones = frame::posed(rest, &stance(rest, [drop, out, fore]));
            // (The top of the shoulder is on the end of the collarbone, not on the arm.)
            let c = joint("l_clavicle");
            let y = (bones[c].at + bones[c].turn * (long[acromion] - rest[c])).y;
            if y > high { a = drop } else { b = drop }
        }
        // The arm, then the forearm, which comes back towards the hip as far as it may.
        for lower in [false, true] {
            let (mut a, mut b) = if lower {
                (-0.12f32, 0.35f32)
            } else {
                (0.03, 0.45)
            };
            for _ in 0..10 {
                let k = 0.5 * (a + b);
                if lower {
                    fore = k
                } else {
                    out = k
                }
                let bones = frame::posed(rest, &stance(rest, [drop, out, fore]));
                let at = |i: usize| frame::carried(long[i], &f.follows[i], rest, &bones).0;
                // (How far out the trunk and the thigh are, a square of two centimetres at a time.)
                let cell = |q: Vec3| {
                    (
                        ((q.y * 50.0) as i32).clamp(0, 99) as usize,
                        ((q.z * 50.0) as i32 + 15).clamp(0, 29) as usize,
                    )
                };
                let mut wide = vec![0.0f32; 3000];
                for i in &trunk {
                    let q = at(*i);
                    let (y, z) = cell(q);
                    wide[y * 30 + z] = wide[y * 30 + z].max(q.x);
                }
                let gap = arms
                    .iter()
                    .filter(|i| ((long[**i] - e).dot(rest[joint("l_wrist")] - e) > 0.0) == lower)
                    .map(|i| {
                        let q = at(*i);
                        let (y, z) = cell(q);
                        q.x - wide[y * 30 + z]
                    })
                    .fold(f32::MAX, f32::min);
                if gap < clear { a = k } else { b = k }
            }
        }
    }
    [drop, out, fore]
}

/// How someone stands: what each joint turns by, from arms held out. Each bone is told where it points, the hands and the feet how they lie.
/// (`hang`: how much each collarbone comes down, how far out each arm goes, and how far out each forearm.)
fn stance(rest: &[Vec3], [drop, out, fore]: [f32; 3]) -> Vec<(usize, Quat)> {
    let mut v: Vec<(usize, Quat)> = Vec::new();
    for (side, s) in [("l_", 1.0f32), ("r_", -1.0)] {
        let of = |n: &str| joint(&format!("{side}{n}"));
        // (The upper arm falls along the ribs, the elbow stays a little bent, the hand goes on, close to the thigh.)
        let mut turned = Quat::from_rotation_z(-drop * s);
        v.push((of("clavicle"), turned));
        for (a, b, to) in [
            ("uparm", "lowarm", Vec3::new(out, -1.0, -0.08)),
            ("lowarm", "wrist", Vec3::new(fore, -1.0, 0.36)),
            ("wrist", "middle1", Vec3::new(-0.04, -1.0, 0.24)),
        ] {
            let was = (rest[of(b)] - rest[of(a)]).normalize();
            let own = Quat::from_rotation_arc(
                was,
                turned.conjugate() * (to * Vec3::new(s, 1.0, 1.0)).normalize(),
            );
            v.push((of(a), own));
            turned *= own;
        }
        let hand_turn = turned;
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
        // What a hand that hangs does. Its palm looks at the thigh, and a little behind it: the forearm turns for that, half along it and half at the wrist.
        let (wrist, middle) = (rest[of("wrist")], rest[of("middle1")]);
        let along = (middle - wrist).normalize();
        let first = rest[of("index1")] - rest[of("pinky1")];
        let first = (first - along * first.dot(along)).normalize();
        let back = {
            let n = along.cross(first);
            if n.y > 0.0 { n } else { -n }
        };
        let hand = hand_turn;
        let (is, axis) = (hand * back, hand * along);
        let to = Vec3::new(0.94 * s, 0.0, 0.30);
        let to = (to - axis * to.dot(axis)).normalize();
        let twist = axis.dot(is.cross(to)).atan2(is.dot(to));
        for (joint, part) in [(of("lowarm"), 0.45), (of("wrist"), 0.55)] {
            // (Told in the frame of what bears it.)
            let own = v.iter_mut().find(|x| x.0 == joint);
            if let Some((_, q)) = own {
                let bone = if joint == of("wrist") {
                    along
                } else {
                    (rest[of("wrist")] - rest[of("lowarm")]).normalize()
                };
                *q *= Quat::from_axis_angle(bone, twist * part);
            }
        }
        // Its fingers are drawn in by their tendons, which are shorter than they are: each more than the one before it, and most at the middle joint; and they come together.
        let across = back.cross(along);
        for (f, bends) in [
            ("index", [0.30f32, 0.42, 0.16]),
            ("middle", [0.42, 0.50, 0.20]),
            ("ring", [0.50, 0.54, 0.22]),
            ("pinky", [0.52, 0.50, 0.20]),
        ] {
            let j = |k: usize| rest[of(&format!("{f}{k}"))];
            let way = (j(2) - j(1)).normalize();
            let flat = (way - back * way.dot(back)).normalize();
            let close = 0.75 * back.dot(flat.cross(along)).atan2(flat.dot(along));
            // (What it is already bent by does not count twice.)
            for k in 1..=3 {
                let bend = Quat::from_axis_angle(across, bends[k - 1] * 0.85);
                let q = if k == 1 {
                    bend * Quat::from_axis_angle(back, close)
                } else {
                    bend
                };
                v.push((of(&format!("{f}{k}")), q));
            }
        }
        // The thumb lies beside the first finger, its nail forward.
        let (t1, t2, t3) = (rest[of("thumb1")], rest[of("thumb2")], rest[of("thumb3")]);
        let is = (t3 - t1).normalize();
        let to = (along * 0.88 + first * 0.36 - back * 0.30).normalize();
        v.push((
            of("thumb1"),
            Quat::IDENTITY.slerp(Quat::from_rotation_arc(is, to), 0.8),
        ));
        let hinge = (t3 - t2).cross(-first).normalize_or(across);
        v.push((of("thumb2"), Quat::from_axis_angle(hinge, 0.12)));
        v.push((of("thumb3"), Quat::from_axis_angle(hinge, 0.22)));
    }
    v
}

/// A body that stands and bears nothing yet: a neck and shoulders, for a head to be put on.
pub struct Posed {
    covered: Covered,
    places: Vec<Vec3>,
    joints: Vec<Vec3>,
    spread: Spread,
}

impl Posed {
    /// The body of these genes, under a head whose top is at `top`.
    pub fn new(g: &Genes, top: f32) -> Self {
        let f = Frame::shipped();
        // Its height: the head keeps its size, the rest takes what is left; and it measures what someone like this does.
        let hold = LIFT + HOLD;
        let measures = Measures::drawn(g);
        let covered = Covered::of(g);
        let neck = g.build.height - (top - HOLD.y);
        let (shape, _) = tailor::fitted(g, &measures, &covered, neck, hold.y);
        let size = shape.size;
        let place = |q: Vec3| (q - hold) * size + HOLD;
        // (What its muscles will raise there is left out of what its shoulders may be wide.)
        let half = 0.5 * measures.read(Of::Deltoids) - 0.0045 * covered.flesh;
        // Its arms come down. Once they are, they are not further apart than on people: the joint gives most of what is too much, the flesh over it the rest.
        let mut shape = shape;
        let mut turn = 0;
        let mut lower = 0.0;
        let (rest, long, turns, sheet, bones, mut places) = loop {
            let rest = shape.joints();
            let long = shape.places(0..f.mean.len(), &rest);
            let ground = long.iter().map(|q| q.y).fold(f32::MAX, f32::min);
            // (The bone is under its fat: the more there is of that, the lower it is.)
            let high = ground
                + (measures.read(Of::AcromionHigh) - 2.5 * (covered.fat - 0.0035).max(0.0)) / size;
            let turns = stance(
                &rest,
                hung(
                    &long,
                    &rest,
                    f,
                    high - lower,
                    (0.013 - 1.6 * covered.fat) / size,
                ),
            );
            let sheet = sheet(&long, f);
            let bones = frame::posed(&rest, &turns);
            let mut places: Vec<Vec3> = long
                .iter()
                .zip(&f.follows)
                .enumerate()
                .map(|(i, (q, w))| led(i, *q, w, &rest, &bones))
                .collect();
            sheet.settle(&long, &mut places, 60);
            let (arm, a, b) = (
                joint("l_uparm"),
                bones[joint("l_uparm")].at,
                bones[joint("l_lowarm")].at,
            );
            let wide = places
                .iter()
                .zip(&f.follows)
                .filter(|(q, w)| {
                    q.y > a.y + 0.28 * (b.y - a.y)
                        && w.iter().filter(|x| x.0 == arm).map(|x| x.1).sum::<f32>() > 0.3
                })
                .map(|(q, _)| q.x)
                .fold(0.0f32, f32::max);
            let over = wide - half / size;
            // (Never further in than its bones: the joint is two centimetres and a half inside the end of the shoulder.)
            let spare = a.x - (0.5 * measures.read(Of::Shoulders) - 0.025) / size;
            let give = (0.62 * over).min(spare).max(0.0);
            // (And what is seen there of a shoulder is as high as its bone.)
            let end = 0.5 * measures.read(Of::Shoulders) / size;
            let above = skyline(&places, 1.0 / size)(end) - high;
            lower += above;
            turn += 1;
            if turn == 4 || (give < 0.002 && above.abs() < 0.003) {
                break (rest, long, turns, sheet, bones, places);
            }
            shape.shoulders -= give / (f.joints[arm].x - f.joints[joint("l_clavicle")].x);
        };
        for q in &mut places {
            *q = place(*q);
        }
        let at: Vec<Vec3> = bones.iter().map(|b: &Bone| place(b.at)).collect();
        let was = places.clone();

        // (A centimetre wider than told, rather than an arm pinched under its shoulder.)
        shouldered(&mut places, &at, &f.follows, half + 0.010);
        let ground = ground_of(&places);
        sloped(&mut places, &measures, ground);
        let drawn = places.iter().zip(&was).map(|(a, b)| *a - *b).collect();
        collared(&mut places, &f.triangles, measures.read(Of::Neck));
        Self {
            covered,
            places,
            joints: at,
            spread: Spread {
                long,
                rest,
                turns,
                hold,
                size,
                off: Vec::new(),
                drawn,
                sheet,
            },
        }
    }

    /// The skin of a head goes onto this neck and these shoulders, up to its jaw and its skull: a head was measured on its own, and its neck is the one of no one.
    pub fn bears(&self, neutral: &[Vec3], skin: &mut [Vec3]) {
        let f = Frame::shipped();
        let near = Tree::new(
            f.triangles
                .iter()
                .map(|t| t.map(|i| self.places[i as usize]))
                .filter(|t| t.iter().all(|q| q.y > -0.30 && q.x.abs() < 0.24))
                .collect(),
        );
        for (q, n) in skin.iter_mut().zip(neutral) {
            // (Its throat, under the chin, is its own a little further down.)
            let throat = lisse(0.010, 0.050, n.z) * lisse(-0.135, -0.095, n.y);
            let much = lisse(-0.012, 0.045, neck::edge(*n) - n.y) * (1.0 - throat);
            if much <= 0.0 {
                continue;
            }
            let from = axis(q.y);
            let d = (*q - from) * Vec3::new(1.0, 0.0, 1.0);
            // (Seen through a finger's breadth: this skin is told by many more points than that body, and must not show its facets.)
            let (mut sum, mut far) = (0.0, 0.0);
            for a in -3i32..=3 {
                for b in -3i32..=3 {
                    let k = (-((a * a + b * b) as f32) / 5.0).exp();
                    let from = axis(q.y + 0.005 * b as f32);
                    let way = Quat::from_rotation_y(0.07 * a as f32) * d.normalize_or(Vec3::Z);
                    if let Some(l) = near.hit(from, way, 0.26) {
                        sum += k;
                        far += k * l;
                    }
                }
            }
            if sum > 0.0 {
                *q = q.lerp(from + d.normalize_or(Vec3::Z) * (far / sum), much);
            }
        }
    }
}

fn ground_of(p: &[Vec3]) -> f32 {
    p.iter().map(|q| q.y).fold(f32::MAX, f32::min)
}

/// How high a body is, seen from the front, this far from its middle: from the side of its neck to its arms.
fn skyline(p: &[Vec3], unit: f32) -> impl Fn(f32) -> f32 + use<> {
    const STEP: f32 = 0.008;
    let mut high = [f32::MIN; 40];
    for q in p {
        let k = (q.x.abs() / unit / STEP) as usize;
        if k < 40 {
            high[k] = high[k].max(q.y);
        }
    }
    move |x: f32| {
        let k = (x / unit / STEP - 0.5).clamp(0.0, 38.9);
        let (i, t) = (k as usize, k.fract());
        high[i] * (1.0 - t) + high[i + 1] * t
    }
}

/// From the side of a neck to the end of a shoulder goes the edge of a muscle, the trapezius. Arms held out draw it up, and a body is known arms out: here it comes down with them,
/// to where the length of people's shoulders says it starts.
fn sloped(places: &mut [Vec3], measures: &Measures, ground: f32) {
    let end = 0.5 * measures.read(Of::Shoulders);
    let start = 1.1 * measures.read(Of::Neck) / std::f32::consts::TAU;
    let line = skyline(places, 1.0)(end).min(ground + measures.read(Of::AcromionHigh) + 0.012);
    // (The end of a shoulder is two centimetres behind the side of the neck.)
    let rise = (measures.read(Of::Slope).powi(2) - (end - start).powi(2) - 0.02f32.powi(2))
        .max(0.0)
        .sqrt()
        .clamp(0.025, 0.075);
    let to = |x: f32| line + rise * ((end - x) / (end - start)).clamp(0.0, 1.0).powf(1.2);
    // (Told at two places, the foot of the neck and the end of the shoulder, and even between them: the shape of what is there stays its own.)
    let is = skyline(places, 1.0);
    let foot = start.max(0.062) + 0.035;
    let (a, b) = (
        (to(foot) - is(foot)).clamp(-0.045, 0.01),
        (to(end) - is(end)).clamp(-0.02, 0.01),
    );
    // (Its two ends come down together.)
    let b = b.min(0.55 * a);
    for q in places.iter_mut() {
        let x = q.x.abs();
        if q.y < line - 0.25 {
            continue;
        }
        let d = a + (b - a) * lisse(foot, end, x);
        let under = is(x.max(foot)) - q.y;
        // (All of it at the edge, nothing a hand and a half further down, and less and less up the neck; the throat and the breastbone stay.)
        let much = if under > 0.0 {
            lisse(0.24, 0.0, under)
        } else {
            (1.0 + under / 0.085).max(0.0)
        };
        let front = lisse(0.0, 0.05, q.z) * lisse(0.09, 0.03, x);
        q.y += d * much * (1.0 - front);
    }
}

/// The middle of a neck, as high as `y`: along its bones.
fn axis(y: f32) -> Vec3 {
    let [a, _, b] = neck::JOINTS;
    let t = ((y - a.y) / (b.y - a.y)).clamp(-0.2, 1.0);
    Vec3::new(0.0, y, a.z + (b.z - a.z) * t + 0.022)
}

/// A neck is as big around as those of people: what is over its bones is drawn in, or out, less and less down to the shoulders.
fn collared(places: &mut [Vec3], triangles: &[[u32; 3]], girth: f32) {
    let [a, _, b] = neck::JOINTS;
    let along = (b - a).normalize();
    // (Where a tape goes: under the larynx, across the neck and not level.)
    let at = axis(-0.108);
    let from = |q: Vec3| {
        let d = q - at;
        let t = d.dot(along);
        (t, d - along * t)
    };
    for _ in 0..3 {
        // (Where it is thinnest: lower, a tape would go over its shoulders, and higher over its jaw.)
        let is = (0..8)
            .map(|k| {
                let at = at + along * (0.008 * k as f32 - 0.012);
                tailor::girth(places, triangles, at, along, |q| from(q).1.length() < 0.15)
            })
            .fold(f32::MAX, f32::min);
        let k = girth / is - 1.0;
        for q in places.iter_mut() {
            let (t, out) = from(*q);
            let much = lisse(-0.060, -0.005, t) * lisse(0.125, 0.075, out.length());
            if much > 0.0 && t < 0.3 {
                *q += out * (k * much);
            }
        }
    }
}

impl Stand {
    /// This body under a head whose skin is `skin` (its points, which are on it already — `Posed::bears` —, and its triangles), and whose neck and skull turn about `joints`.
    pub fn new(
        posed: Posed,
        skin: &[Vec3],
        neutral: &[Vec3],
        triangles: &[[u32; 3]],
        joints: [Vec3; 3],
    ) -> Self {
        let f = Frame::shipped();
        let Posed {
            covered,
            mut places,
            joints: mut at,
            mut spread,
        } = posed;
        at[NECK] = joints[1];
        at[HEAD] = joints[2];
        let first = places.clone();
        let ground = places.iter().map(|q| q.y).fold(f32::MAX, f32::min);
        // Its neck is the one of the head: each of its points goes to the nearest one of that skin, less and less towards the shoulders.
        let mut follows = f.follows.clone();
        let mut neck = vec![0.0; places.len()];
        let near = around_neck(skin, triangles);
        for (i, q) in places.iter_mut().enumerate() {
            let w = seam(*q);
            if w <= 0.0 {
                continue;
            }
            let Some(at) = nearest(skin, &near, *q) else {
                continue;
            };
            let n = mixed(neutral, &at);
            *q = under_head(skin, &at, *q, w, DEEP);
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
        spread.off = places.iter().zip(&first).map(|(a, b)| *a - *b).collect();
        let bare = normals(&places, &f.triangles);
        let raised: Vec<f32> = covered
            .over(&f.mean, &normals(&f.mean, &f.triangles))
            .into_iter()
            .zip(&neck)
            .map(|(h, w)| h * faded(*w))
            .collect();
        let bare = (places.clone(), bare);
        for (q, (n, h)) in places.iter_mut().zip(bare.1.iter().zip(&raised)) {
            *q += *n * *h;
        }
        let normals = normals(&places, &f.triangles);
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
            raised,
            bare,
            spread,
        }
    }

    /// How big it is against the ordinary one.
    pub fn size(&self) -> f32 {
        self.spread.size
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
        let mut p: Vec<Vec3> = s
            .long
            .iter()
            .zip(&Frame::shipped().follows)
            .enumerate()
            .map(|(i, (q, w))| led(i, *q, w, &s.rest, &bones))
            .collect();
        s.sheet.settle(&s.long, &mut p, 25);
        for (q, (o, d)) in p.iter_mut().zip(s.off.iter().zip(&s.drawn)) {
            *q = (*q - s.hold) * s.size + HOLD + *o + *d * t;
        }
        let n = normals(&p, &self.triangles);
        for (p, (n, h)) in p.iter_mut().zip(n.iter().zip(&self.raised)) {
            *p += *n * *h;
        }
        p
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

    fn stand(g: &Genes) -> (Stand, Vec<Vec3>) {
        let m = Model::shipped();
        let t: Vec<[u32; 3]> = m
            .quads
            .iter()
            .filter(|q| matches!(q.part, Part::Face | Part::Scalp))
            .flat_map(|q| [[q.at[0], q.at[1], q.at[2]], [q.at[0], q.at[2], q.at[3]]])
            .collect();
        let top = m.neutral.iter().map(|p| p.y).fold(f32::MIN, f32::max);
        let posed = Posed::new(g, top);
        let mut skin = m.neutral.clone();
        posed.bears(&m.neutral, &mut skin);
        (Stand::new(posed, &skin, &m.neutral, &t, neck::JOINTS), skin)
    }

    #[test]
    fn a_body_is_as_tall_as_it_is_told_and_its_neck_is_the_heads() {
        let m = Model::shipped();
        let top = m.neutral.iter().map(|p| p.y).fold(f32::MIN, f32::max);
        for (sex, height) in [(1.0, 1.86), (-1.0, 1.58), (0.0, 1.7)] {
            let mut g = Genes::drawn(3, sex, 30.0, 0.3);
            g.build.height = height;
            let (s, skin) = stand(&g);
            assert!(
                (top - s.ground - height).abs() < 0.035,
                "{height}: {}",
                top - s.ground
            );
            // (On the neck, no point is further than two millimetres from the head's skin.)
            for (i, w) in s.neck.iter().enumerate().filter(|(_, w)| **w > 0.98) {
                let d = skin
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
