//! A body under a head: the shape and the height that its genes give, standing as someone stands — arms along it, hands half closed —, its neck brought onto the skin of the head it
//! bears. Its joints are the ones an animation finds by their names.

use crate::arm;
use crate::atlas::Covered;
use crate::breast::{Breast, Held};
use crate::flesh;
use crate::frame::{self, Bone, Follows, Frame, HEAD, JOINTS, NECK, joint};
use crate::genes::{Build, Genes, lisse};
use crate::layers::{Lies, Zone};
use crate::live::{Bend, Live, TERMS, Way};
use crate::neck;
use crate::rays::Tree;
use crate::sheet;
use crate::survey::Of;
use crate::tailor::{self, Measures};
use glam::{Quat, Vec2, Vec3};
use std::f32::consts::PI;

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
        f if f.contains("_roll") => {
            let of = name(JOINTS[k].1);
            return format!("{of}Roll{}", &f[f.len() - 1..]);
        }
        f => {
            let (f, k) = f.split_at(f.len() - 1);
            return format!("{side}Hand{}{}{k}", f[..1].to_uppercase(), &f[1..]);
        }
    };
    format!("{side}{of}")
}

/// A body that stands, in metres, in the frame of its head (the ground is at `ground`).
pub struct Stand {
    /// Where it becomes its head (see `seam`).
    pub line: Line,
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
    pub breasts: Option<(Held, Vec<Vec3>)>,
    covered: Covered,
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
    /// What its shoulders lose when its arms have come down; and what of it is of the folds that they make there.
    drawn: Vec<Vec3>,
    creased: Vec<Vec3>,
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

/// What moves the line where a body becomes its head, from one neck to another.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Line {
    /// How much wider than most this neck is, where it ends: a shoulder begins that much further out.
    pub wide: f32,
    /// How high the skin of its head ends, all around, from the front (metres).
    ends: [f32; Self::AROUND],
}
impl Default for Line {
    fn default() -> Self {
        Self {
            wide: 1.0,
            ends: [-1.0; Self::AROUND],
        }
    }
}
impl Line {
    const AROUND: usize = 48;
    /// The one of the head that was measured, before it is anyone's.
    pub fn measured() -> &'static Self {
        static ONE: std::sync::OnceLock<Line> = std::sync::OnceLock::new();
        ONE.get_or_init(|| {
            let m = crate::model::Model::shipped();
            let mut sides: std::collections::HashMap<(u32, u32), u32> =
                std::collections::HashMap::new();
            for q in m
                .quads
                .iter()
                .filter(|q| matches!(q.part, crate::model::Part::Face | crate::model::Part::Scalp))
            {
                for k in 0..4 {
                    let (a, b) = (q.at[k], q.at[(k + 1) % 4]);
                    if a != b {
                        *sides.entry((a.min(b), a.max(b))).or_default() += 1;
                    }
                }
            }
            let mut line = Self::default();
            line.over(
                sides
                    .iter()
                    .filter(|(_, n)| **n == 1)
                    .flat_map(|(e, _)| [e.0, e.1])
                    .map(|i| m.neutral[i as usize])
                    .filter(|p| p.y < -0.09),
            );
            line
        })
    }
    fn place(p: Vec3) -> f32 {
        let d = p - axis(p.y);
        (d.x.atan2(d.z) / std::f32::consts::TAU).rem_euclid(1.0) * Self::AROUND as f32
    }
    /// For a skin whose last points are these.
    pub fn over(&mut self, last: impl Iterator<Item = Vec3>) {
        let mut ends = [f32::MIN; Self::AROUND];
        for p in last {
            let k = Self::place(p) as usize % Self::AROUND;
            // (Its points are further apart than that: each speaks for those beside it.)
            for i in [k + Self::AROUND - 1, k, k + 1] {
                let e = &mut ends[i % Self::AROUND];
                *e = e.max(p.y);
            }
        }
        for e in &mut ends {
            if *e == f32::MIN {
                *e = -1.0;
            }
        }
        // (Evened out, and never lower.)
        let first = ends;
        for _ in 0..4 {
            let was = ends;
            for k in 0..Self::AROUND {
                let (a, b) = (
                    was[(k + Self::AROUND - 1) % Self::AROUND],
                    was[(k + 1) % Self::AROUND],
                );
                ends[k] = ((a + 2.0 * was[k] + b) / 4.0).max(first[k]);
            }
        }
        self.ends = ends;
    }
    fn end(&self, p: Vec3) -> f32 {
        let a = Self::place(p);
        let (k, t) = (a as usize % Self::AROUND, a.fract());
        self.ends[k] * (1.0 - t) + self.ends[(k + 1) % Self::AROUND] * t
    }
}

/// Where a body becomes its head: 0 under this line, 1 over it. It goes around the neck at its foot, higher on the shoulders than in front.
pub fn seam(p: Vec3, line: &Line) -> f32 {
    let side = p.x.abs() / line.wide;
    // (And higher at the nape, where the skin of the head that was measured ends.)
    let up = 0.048 * lisse(0.055, 0.10, side).max(0.7 * lisse(-0.035, -0.075, p.z));
    // (And everywhere over the end of that skin, by a finger's breadth: a body goes onto it before.)
    let up = up.max(line.end(p) + 0.176);
    lisse(-0.182 + up, -0.138 + up, p.y + 0.22 * (p.z - 0.02).max(0.0))
        // (What is as far out as that is a shoulder; but higher up it is an ear, on a wide head.)
        * lisse(0.135, 0.09, side).max(lisse(-0.080, -0.055, p.y))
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
/// The same, on a skin of which each point is told a number: where, and that number there.
pub fn told(
    m: &crate::person::Mesh,
    among: &[[u32; 3]],
    q: Vec3,
    much: &[f32],
) -> Option<(Vec3, f32)> {
    let at = nearest(&m.places, among, q)?;
    let [a, b, c] = at.0.map(|i| much[i as usize]);
    Some((mixed(&m.places, &at), Vec3::new(a, b, c).dot(at.1)))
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
/// A point of a body goes onto the skin of its head: on it a little before that begins to be seen, and not much sooner — lower still that skin ends, and its end is nowhere to go to —;
/// from there, under it, more and more. (To the place that is nearest, whatever its triangle faces: where a shoulder was drawn in to a neck, they are thin, and face any way.)
fn under_head(skin: &[Vec3], at: &([u32; 3], Vec3), q: Vec3, w: f32, deep: f32) -> Vec3 {
    let to = mixed(skin, at);
    let out = ((to - axis(to.y)) * Vec3::new(1.0, 0.0, 1.0)).normalize_or(Vec3::Z);
    // (Not from afar: over a shoulder, what is nearest of that skin is where it ends.)
    let goes = lisse(0.25, 0.60, w) * lisse(0.030, 0.014, to.distance(q));
    q + (to - q) * goes - out * (deep * lisse(0.82, 0.97, w))
}
/// How far under the skin of its head a body ends.
pub const DEEP: f32 = 0.006;
/// The same for all of a body told by more points: between those it was told by, it went a little inside.
pub fn joined(places: &mut [Vec3], skin: &[Vec3], near: &[[u32; 3]], deep: f32, line: &Line) {
    let to = crate::rays::each(places.len(), |i| {
        let q = places[i];
        // (Told by the place of that skin it goes to, since that is what is cut: a little further in, or out, the line is higher or lower.)
        if seam(q + Vec3::Y * 0.03, line).max(seam(q, line)) <= 0.0 {
            return q;
        }
        nearest(skin, near, q).map_or(q, |at| {
            under_head(skin, &at, q, seam(mixed(skin, &at), line), deep)
        })
    });
    places.copy_from_slice(&to);
}
/// Which part of each corner makes the place of a triangle that is nearest to a point (after Ericson, Real-Time Collision Detection, 5.1.5).
pub fn on_triangle(p: Vec3, a: Vec3, b: Vec3, c: Vec3) -> Vec3 {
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
pub fn over(skin: &[Vec3], t: [u32; 3], line: &Line) -> bool {
    t.iter().any(|i| seam(skin[*i as usize], line) > EDGE)
}
pub const EDGE: f32 = 0.66;
/// What is seen of the body: what its head does not cover.
pub fn under(s: &Stand, t: [u32; 3]) -> bool {
    t.iter()
        .any(|i| seam(s.places[*i as usize], &s.line) < 0.97 || s.neck[*i as usize] < 0.5)
}

/// How far from its side someone holds an arm, and a forearm: as little as lets it hang free of the ribs, of the hips and of the thigh (`clear`, in the units of the body).
/// (`least`: how far out an arm hangs on its own, for the muscles it lies on.)
fn hung(
    long: &[Vec3],
    rest: &[Vec3],
    f: &Frame,
    clear: [f32; 2],
    least: f32,
    back: [f32; 2],
) -> [f32; 2] {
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
    let w = rest[joint("l_wrist")] - e;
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
    // The arm goes as far out as lets all of it hang free, with a forearm that goes on out by as much as one does (a dozen degrees: an elbow is not straight, seen from before); then
    // the forearm comes back towards the hip as far as it may.
    let mut out = 0.12;
    let mut fore = 0.21;
    {
        for lower in [false, true] {
            let (mut a, mut b) = if lower {
                (-0.12f32, 0.22f32)
            } else {
                (least, 0.45)
            };
            for step in 0..10 {
                // (The last is one that is known to do.)
                let k = if step == 9 { b } else { 0.5 * (a + b) };
                if lower {
                    fore = k
                } else {
                    out = k
                }
                let turns = stance(rest, [out, fore], back);
                // (Standing; and as its arms swing when it walks, one way and the other.)
                let still = frame::posed(rest, &turns);
                let swung = |by: f32| -> Vec<(usize, Quat)> {
                    let of = |j: usize| -> f32 {
                        match JOINTS[j].0 {
                            "l_uparm" => 0.34 * by,
                            "l_lowarm" => -0.22 - 0.16 * (1.0 - by),
                            _ => 0.0,
                        }
                    };
                    turns
                        .iter()
                        .map(|(j, q)| {
                            let from = still[JOINTS[*j].1].turn;
                            let more = from.conjugate() * Quat::from_rotation_x(of(*j)) * from;
                            (*j, if of(*j) == 0.0 { *q } else { more * *q })
                        })
                        .collect()
                };
                // (Of what is that far down the forearm, in parts of it: from here to there.)
                let gap_of = |turns: &[(usize, Quat)], [from, to]: [f32; 2]| -> f32 {
                    let bones = frame::posed(rest, turns);
                    let flesh = flesh::told(long, turns);
                    let at = |i: usize| frame::carried(flesh[i], &f.follows[i], rest, &bones).0;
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
                    arms.iter()
                        .filter(|i| {
                            let t = (long[**i] - e).dot(w) / w.length_squared();
                            t > from && t <= to
                        })
                        .map(|i| {
                            let q = at(*i);
                            let (y, z) = cell(q);
                            q.x - wide[y * 30 + z]
                        })
                        .fold(f32::MAX, f32::min)
                };
                // (An arm lies against the ribs; a hand hangs free of the thigh.)
                // (And not a thumb in it: what muscles, fat and cloth will raise there is not counted yet.)
                let over = clear[1].max(0.0);
                let free = [
                    (clear[0], [f32::MIN, 0.0]),
                    (over + 0.003, [0.0, 0.4]),
                    ((clear[1] + 0.006).max(0.016), [0.4, f32::MAX]),
                ]
                .into_iter()
                .all(|(need, of)| gap_of(&turns, of) >= need)
                    && [1.0, -1.0]
                        .into_iter()
                        .all(|by| gap_of(&swung(by), [0.0, f32::MAX]) >= over + 0.006);
                if free { b = k } else { a = k }
            }
        }
    }
    [out, fore]
}

/// How someone stands: what each joint turns by, from arms held out. Each bone is told where it points, the hands and the feet how they lie.
/// (How far out each arm goes, and each forearm; how far its trunk leans back, and how tall it holds itself.)
///
/// Who is measured for a shape stands to be measured. Who just stands has the hips over the front of the feet and the head over the hips: 6.2 cm before the ankle, the knee 2.4 of them
/// (136 people on a force plate, X-rayed: Hasegawa and others, Journal of Anatomy 230, 2017), and the ear over the hip joint, which age slowly undoes. Those who are photographed keep
/// their hips two centimetres further back: so do these.
///
/// The bodies that were measured are those of everyone: their backs, on the skin, are bent by 55 degrees over the ribs and by 47 in the loins, as those of 800 people of 21 to 60 are (56 and
/// 49 for women: Scientific Reports 13, 2023). Who stands tall has ten less of the first, and the ribs come forward under the head instead of standing out behind it: the chest opens, the
/// loins are a little less hollow, and the head stays where it was.
fn stance(rest: &[Vec3], [out, fore]: [f32; 2], [back, tall]: [f32; 2]) -> Vec<(usize, Quat)> {
    let mut v: Vec<(usize, Quat)> = Vec::new();
    // (The hollow of the back does it; the neck comes back from it, for the eyes to stay level.)
    let mut trunk = 0.0;
    for (name, part, rises) in [
        ("spine0", 0.40, 0.0),
        ("spine1", 0.35, 0.055),
        ("spine2", 0.25, 0.005),
        ("spine3", 0.0, -0.175),
        ("neck", -1.0, 0.115),
    ] {
        let own = rises * tall - back * part;
        v.push((joint(name), Quat::from_rotation_x(own)));
        if name != "neck" {
            trunk += own;
        }
    }
    for (side, s) in [("l_", 1.0f32), ("r_", -1.0)] {
        let of = |n: &str| joint(&format!("{side}{n}"));
        // (The upper arm falls along the ribs, the elbow stays a little bent, the hand goes on, close to the thigh.)
        // (Its collarbone does not turn: where it goes when an arm hangs is how a body is made, and no body was measured that brings it lower.)
        let mut turned = Quat::from_rotation_x(trunk);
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
            ("upleg", "lowleg", Vec3::new(0.030, -1.0, -0.052)),
            ("lowleg", "foot", Vec3::new(0.030, -1.0, -0.050)),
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

/// What a body can become, and be seen to become: what each way is called, and what it is then like.
pub fn ways(b: &Build) -> Vec<(&'static str, Build)> {
    vec![
        (
            "heavier",
            Build {
                weight: (b.weight + 1.8).min(3.0),
                ..*b
            },
        ),
        (
            "lighter",
            Build {
                weight: (b.weight - 1.3).max(-2.2),
                ..*b
            },
        ),
        (
            "stronger",
            Build {
                muscle: (b.muscle + 2.4).min(4.4),
                ..*b
            },
        ),
    ]
}

/// A body that stands and bears nothing yet: a neck and shoulders, for a head to be put on.
pub struct Posed {
    covered: Covered,
    places: Vec<Vec3>,
    /// A woman's, and how far they move each point.
    breasts: Option<(Held, Vec<Vec3>)>,
    joints: Vec<Vec3>,
    spread: Spread,
    /// Where it becomes its head (see `seam`).
    pub line: Line,
}

/// The shape of a body that measures this, whose muscles raise its skin by `lift` (metres); and what it measures. `near`: the points around each; `neck`, `over`: see `tailor::fitted`.
pub fn shaped(
    g: &Genes,
    measures: &Measures,
    lift: &[f32],
    near: &[Vec<u32>],
    neck: f32,
    over: f32,
) -> (tailor::Shape, [f32; crate::survey::MANY]) {
    let f = Frame::shipped();
    let bare: Vec<Vec3> = normals(&f.mean, &f.triangles)
        .iter()
        .zip(lift)
        .map(|(n, h)| *n * *h)
        .collect();
    let mut fit = tailor::fitted(g, measures, &bare, neck, over);
    let Some(b) = Breast::of(g) else {
        return fit;
    };
    // (A chest is measured over its breasts, and they are laid on what is left of it: each is told of the other, three times.)
    for _ in 0..3 {
        let shape = fit.0;
        let own: Vec<Vec3> = shape
            .places(0..f.mean.len(), &shape.joints())
            .iter()
            .map(|q| *q * shape.size)
            .collect();
        let on = b.held(&own, &normals(&own, &f.triangles), near, tailor::notch());
        let raised: Vec<Vec3> = on
            .moves()
            .into_iter()
            .enumerate()
            .map(|(i, d)| bare[i] + on.wall[i] + d - own[i])
            .collect();
        fit = tailor::fitted(g, measures, &raised, neck, over);
    }
    fit
}

impl Posed {
    /// The body of these genes, under a head whose top is at `top`.
    pub fn new(g: &Genes, top: f32) -> Self {
        Self::with_room(g, top, [0.0; 2])
    }
    /// The same, whose arms hang that much further from it (metres): what falls around a hip has to go between.
    pub fn with_room(g: &Genes, top: f32, room: [f32; 2]) -> Self {
        let f = Frame::shipped();
        // Its height: the head keeps its size, the rest takes what is left; and it measures what someone like this does.
        let mut hold = LIFT + HOLD;
        let measures = Measures::drawn(g);
        let covered = Covered::of(g);
        let neck = g.build.height - (top - HOLD.y);
        let looks = normals(&f.mean, &f.triangles);
        let lift = covered.over(&f.mean, &looks);
        let breast = Breast::of(g);
        let near = sheet::around(f.mean.len(), &f.triangles);
        let mut shape = shaped(g, &measures, &lift, &near, neck, hold.y).0;
        let size = shape.size;
        // (What its muscles will raise there is left out of what its shoulders may be wide.)
        // (And under them there is the head of a bone, five centimetres across, and a muscle on it that nobody is without: 5106 people of the ANSUR II survey have, on the mean, 4.7 cm more
        // on each side over their deltoids than between the ends of their shoulder blades, women 4.3; two and a half more go to the middle of the joint. Who works has more of it.)
        let least = (0.5 * measures.read(Of::Shoulders) - 0.025)
            + (0.044 - 0.006 * covered.woman)
            + 0.010 * covered.flesh;
        let half = (0.5 * measures.read(Of::Deltoids)).max(least) - 0.0045 * covered.flesh;
        // Its arms come down. Once they are, they are not further apart than on people: the joint gives most of what is too much, the flesh over it the rest.
        let back = [0.048 * (1.0 - lisse(35.0, 85.0, g.age)), g.build.tall];
        let mut turn = 0;
        let (rest, long, turns, bones, mut places) = loop {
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
                    room.map(|r| (r - 0.004 - 1.6 * covered.fat * lisse(0.03, 0.0, r)) / size),
                    (0.09 + 0.045 * (covered.flesh - 1.0)).clamp(0.07, 0.17),
                    back,
                ),
                back,
            );
            let bones = frame::posed(&rest, &turns);
            let places: Vec<Vec3> = flesh::told(&long, &turns)
                .iter()
                .zip(&f.follows)
                .map(|(q, w)| frame::carried(*q, w, &rest, &bones).0)
                .collect();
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
                        && w.iter()
                            .filter(|x| frame::limb(x.0) == arm)
                            .map(|x| x.1)
                            .sum::<f32>()
                            > 0.3
                })
                .map(|(q, _)| q.x)
                .fold(0.0f32, f32::max);
            let over = wide - half / size;
            // (Never further in than its bones: the joint is two centimetres and a half inside the end of the shoulder.)
            let spare = a.x - (0.5 * measures.read(Of::Shoulders) - 0.025) / size;
            let give = (0.62 * over).min(spare).max(0.0);
            // (And what is seen there of a shoulder is as high as its bone.)
            let end = 0.5 * measures.read(Of::Shoulders) / size;
            // (With its muscles on; and a skin goes over the end of that bone already on its way down. The more there is of that muscle, the more it hangs beside the bone:
            // it does not go up.)
            let looks = normals(&places, &f.triangles);
            let whole: Vec<Vec3> = places
                .iter()
                .zip(looks.iter().zip(&lift))
                .map(|(q, (n, h))| *q + *n * (*h / size))
                .collect();
            let above = skyline(&whole, 1.0 / size)(end)
                - (high - (0.008 + 0.0075 * (covered.flesh - 1.0).max(0.0)) / size);
            shape.low += above;
            turn += 1;
            // (What the joint cannot give, the flesh on it does: someone thin has thin shoulders.)
            let left = over - give;
            if turn == 8 || (give < 0.002 && above.abs() < 0.003 && left.abs() < 0.002) {
                break (rest, long, turns, bones, places);
            }
            shape.caps = (shape.caps + (1.0 - 0.8 * left / (wide - a.x)).clamp(0.7, 1.2).ln())
                .clamp(-0.55, 0.10);
            shape.shoulders -= give / (f.joints[arm].x - f.joints[joint("l_clavicle")].x);
        };
        // (Its trunk leans under its head: where its neck went, the rest goes back by.)
        hold += bones[NECK].at - rest[NECK];
        let place = |q: Vec3| (q - hold) * size + HOLD;
        for q in &mut places {
            *q = place(*q);
        }
        let at: Vec<Vec3> = bones.iter().map(|b: &Bone| place(b.at)).collect();
        let was = places.clone();
        // (An arm that comes down keeps the flesh it had when it was out: what was learnt of skins alone draws in the inside of an arm by two centimetres under the armpit, and it looked
        // pinched there. It goes out until it lies on the ribs.)
        for (side, left) in [("l_", true), ("r_", false)] {
            let arm = arm::Arm::of(&long, &rest, covered.flesh);
            let of = |n: &str| {
                let k = joint(&format!("{side}{n}"));
                let q = turns
                    .iter()
                    .filter(|t| t.0 == k)
                    .fold(Quat::IDENTITY, |q, t| t.1 * q);
                if left {
                    q
                } else {
                    Quat::from_xyzw(q.x, -q.y, -q.z, q.w)
                }
            };
            let hangs = arm::Held {
                collar: of("clavicle"),
                arm: of("uparm"),
                elbow: of("lowarm"),
                tense: 0.0,
            };
            let share: Vec<f32> = f
                .follows
                .iter()
                .map(|w| {
                    w.iter()
                        .filter(|x| {
                            let n = JOINTS[frame::limb(x.0)].0;
                            n.starts_with(side) && (n.contains("arm") || n.contains("wrist"))
                        })
                        .map(|x| x.1)
                        .sum()
                })
                .collect();
            let k = joint(&format!("{side}uparm"));
            let who: Vec<usize> = (0..long.len())
                .filter(|i| share[*i] > 0.12 && long[*i].distance(rest[k]) < 0.27)
                .collect();
            let may = who.iter().map(|i| lisse(0.12, 0.45, share[*i])).collect();
            let zone = Zone::new(who, &long, &f.triangles, may);
            let mirror = |q: Vec3| Vec3::new(if left { q.x } else { -q.x }, q.y, q.z);
            let fat = zone.fat(&arm.stands(&arm::Held::REST), &mirror);
            let trunk = joint("spine3");
            let inwards = |q: Vec3| {
                let q = (q - HOLD) / size + hold;
                mirror(bones[trunk].turn.conjugate() * (q - bones[trunk].at) + rest[trunk])
            };
            let ribs = Tree::new(
                f.triangles
                    .iter()
                    .filter(|t| t.iter().all(|i| share[*i as usize] < 0.35))
                    .map(|t| t.map(|i| places[i as usize]))
                    .filter(|t| t.iter().all(|q| q.distance(at[k]) < 0.35))
                    .collect(),
            );
            let mut to: Vec<Vec3> = zone.who.iter().map(|i| places[*i]).collect();
            let from = to.clone();
            let on = |q: Vec3| lisse(0.26, 0.19, q.distance(rest[k]));
            let deep = 2.2 * covered.fat;
            let lies = Lies {
                under: &arm.stands(&hangs),
                at: &inwards,
                size,
            };
            zone.laid(&mut to, &fat, deep, &on, &lies);
            // (And around its own bone it is as thick as it was.)
            let round = |q: Vec3, a: Vec3, b: Vec3| {
                let way = (b - a).normalize();
                let d = q - a;
                (d - way * d.dot(way), d.dot(way))
            };
            let e = joint(&format!("{side}lowarm"));
            // (With an arm out, the vault of its armpit is far from its bone, and is none of it: turned down with the bone, it hung under the armpit as a lump, up to three centimetres into
            // the ribs. There an arm is as thick, on each of its sides, as it is half-way down.)
            let long_bone = at[k].distance(at[e]);
            let side_of = |d: Vec3| {
                let way = (at[e] - at[k]).normalize();
                let front = (Vec3::Z - way * way.z).normalize();
                d.dot(front.cross(way)).atan2(d.dot(front))
            };
            let half: Vec<(f32, f32)> = zone
                .who
                .iter()
                .zip(&to)
                .filter(|(i, _)| share[**i] > 0.95)
                .map(|(_, q)| round(*q, at[k], at[e]))
                .filter(|(_, down)| (0.62..0.76).contains(&(down / long_bone)))
                .map(|(d, _)| (side_of(d), d.length()))
                .collect();
            let own = |d: Vec3| {
                let a = side_of(d);
                let (mut all, mut sum) = (1e-9, 0.0);
                for (b, r) in &half {
                    let off = (a - b + PI).rem_euclid(2.0 * PI) - PI;
                    let w = (-(off / 0.35).powi(2)).exp();
                    all += w;
                    sum += w * r;
                }
                sum / all
            };
            let mut out: Vec<f32> = zone
                .who
                .iter()
                .zip(&to)
                .map(|(i, q)| {
                    let (was, down) = round(long[*i], rest[k], rest[e]);
                    let (is, now) = round(*q, at[k], at[e]);
                    let most = own(is) * (1.03 + 0.17 * lisse(0.70, 0.25, now / long_bone));
                    let more = (0.97 * was.length() * size).min(most) - is.length();
                    let less = (most - is.length()).min(0.0) * lisse(0.12, 0.22, now / long_bone);
                    (more.clamp(0.0, 0.03) + less.max(-0.045))
                        * lisse(0.30, 0.75, share[*i])
                        * lisse(0.02, 0.06, down)
                })
                .collect();
            zone.evened(&mut out, 3, 0.5);
            for (q, by) in to.iter_mut().zip(&out) {
                *q += round(*q, at[k], at[e]).0.normalize_or_zero() * *by;
            }
            // (What was turned down with the vault is as even as the arm that it goes on with.)
            let mut turned: Vec<f32> = out.iter().map(|by| lisse(0.001, 0.006, by.abs())).collect();
            zone.evened(&mut turned, 3, 0.5);
            for by in [0.5, -0.52].repeat(8) {
                let was = to.clone();
                for (r, q) in to.iter_mut().enumerate() {
                    let a = &zone.beside[r];
                    if turned[r] > 0.01 && !a.is_empty() {
                        let sum: Vec3 = a.iter().map(|j| was[*j as usize]).sum();
                        *q += (sum / a.len() as f32 - was[r]) * (by * turned[r]);
                    }
                }
            }
            for (r, i) in zone.who.iter().enumerate() {
                let by = to[r] - from[r];
                let far = by.length();
                if far > 1e-5 {
                    let way = by / far;
                    let most = ribs
                        .hit(from[r], way, far + 0.002)
                        .map_or(far, |t| (t - 0.001).max(0.0));
                    places[*i] = from[r] + way * far.min(most);
                }
            }
        }
        // (Between an arm, a collarbone and the chest, skin that follows all three folds a little as they come down: those folds are finer than any flesh.)
        {
            let who = ["l_uparm", "r_uparm", "l_clavicle", "r_clavicle"].map(joint);
            let mut much: Vec<f32> = f
                .follows
                .iter()
                .map(|w| {
                    let s: f32 = w
                        .iter()
                        .filter(|x| who.contains(&frame::limb(x.0)))
                        .map(|x| x.1)
                        .sum();
                    (8.0 * s * (1.0 - s)).min(1.0)
                })
                .collect();
            for _ in 0..5 {
                let was = much.clone();
                for (i, m) in much.iter_mut().enumerate() {
                    let of = near[i].iter().map(|j| was[*j as usize]).sum::<f32>()
                        / near[i].len().max(1) as f32;
                    *m = m.max(of);
                }
            }
            sheet::faired(&mut places, &near, &much, 14);
            // (And none is so narrow that its two sides are one behind the other: the skin of an armpit is a fold with a round bottom, a few millimetres across.)
            sheet::unfolded(&mut places, &f.triangles, &near, &much, 60);
        }
        // (That is of arms that hang: once they are out, the skin of an armpit is drawn, and none of it stays.)
        let creased: Vec<Vec3> = places.iter().zip(&was).map(|(a, b)| *a - *b).collect();
        sloped(&mut places, &measures, &f.triangles, &lift, covered.flesh);
        sheet::faired(&mut places, &near, &yoke(), 10);
        let breasts = breast.map(|b| {
            let on = b.held(
                &places,
                &normals(&places, &f.triangles),
                &near,
                tailor::notch(),
            );
            let by = on.moves();
            for (q, (w, d)) in places.iter_mut().zip(on.wall.iter().zip(&by)) {
                *q = *w + *d;
            }
            (on, by)
        });
        let drawn = places.iter().zip(&was).map(|(a, b)| *a - *b).collect();
        collared(&mut places, &f.triangles, measures.read(Of::Neck));
        // (From its middle to its side, a little over where it begins to spread into the shoulders; six centimetres on most.)
        let wide = {
            let near = Tree::new(
                f.triangles
                    .iter()
                    .map(|t| t.map(|i| places[i as usize]))
                    .filter(|t| {
                        t.iter()
                            .all(|q| q.y > -0.25 && q.y < -0.02 && q.x.abs() < 0.24)
                    })
                    .collect(),
            );
            let mut half: Vec<f32> = [-0.110, -0.118, -0.126, -0.134]
                .into_iter()
                .flat_map(|y| [Vec3::X, Vec3::NEG_X].map(|way| near.hit(axis(y), way, 0.2)))
                .flatten()
                .collect();
            half.sort_by(f32::total_cmp);
            (half.get(half.len() / 2).copied().unwrap_or(0.06) / 0.060).clamp(0.9, 1.6)
        };
        Self {
            line: Line {
                wide,
                ..Line::default()
            },
            covered,
            places,
            breasts,
            joints: at,
            spread: Spread {
                long,
                rest,
                turns,
                hold,
                size,
                off: Vec::new(),
                drawn,
                creased,
            },
        }
    }

    /// The skin of a head goes onto this neck and these shoulders, up to its jaw and its skull: a head was measured on its own, and its neck is the one of no one.
    /// (`settles`: these points among their neighbours, once moved from where they were.)
    pub fn bears(
        &self,
        neutral: &[Vec3],
        skin: &mut [Vec3],
        settles: impl Fn(&[Vec3], &mut [Vec3]),
    ) {
        let f = Frame::shipped();
        let near = Tree::new(
            f.triangles
                .iter()
                .map(|t| t.map(|i| self.places[i as usize]))
                .filter(|t| t.iter().all(|q| q.y > -0.30 && q.x.abs() < 0.24))
                .collect(),
        );
        // (How high this body goes, all around, going up its neck: over that there is nothing to go onto, and the skin of the head comes back to itself, up to its jaw and its skull.)
        const AROUND: usize = 60;
        let turn =
            |k: usize| Quat::from_rotation_y(std::f32::consts::TAU * k as f32 / AROUND as f32);
        let mut rim: Vec<f32> = (0..AROUND)
            .map(|k| {
                let hits = |y: f32| near.hit(axis(y), turn(k) * Vec3::Z, 0.26).is_some();
                // (From over it, down to where there is a neck: lower, on its sides, there are only shoulders, and they are far.)
                let mut y = 0.02;
                while y > -0.20 && !(hits(y) && hits(y - 0.010)) {
                    y -= 0.003;
                }
                y
            })
            .collect();
        for _ in 0..6 {
            let was = rim.clone();
            for k in 0..AROUND {
                let (a, b) = (was[(k + AROUND - 1) % AROUND], was[(k + 1) % AROUND]);
                rim[k] = was[k].min((a + was[k] + b) / 3.0);
            }
        }
        let rim_at = |d: Vec3| {
            let a = (d.x.atan2(d.z) / std::f32::consts::TAU).rem_euclid(1.0) * AROUND as f32;
            let (k, t) = (a as usize % AROUND, a.fract());
            rim[k] * (1.0 - t) + rim[(k + 1) % AROUND] * t
        };
        let was = skin.to_vec();
        for (q, n) in skin.iter_mut().zip(neutral) {
            // (Its throat, under the chin, is its own a little further down.)
            let throat = lisse(0.0, 0.060, n.z) * lisse(-0.150, -0.080, n.y);
            let much = lisse(-0.012, 0.045, neck::edge(*n) - n.y) * (1.0 - throat);
            if much <= 0.0 {
                continue;
            }
            let from = axis(q.y);
            let d = (*q - from) * Vec3::new(1.0, 0.0, 1.0);
            let high = rim_at(d) - 0.017;
            let much = much * lisse(0.120, 0.0, q.y - high);
            // (Seen through a finger's breadth: this skin is told by many more points than that body, and must not show its facets.)
            let (mut sum, mut far) = (0.0, 0.0);
            for a in -3i32..=3 {
                for b in -3i32..=3 {
                    let k = (-((a * a + b * b) as f32) / 5.0).exp();
                    let from = axis(q.y.min(high) + 0.005 * b as f32);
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
        settles(&was, skin);
    }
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

/// The top of both shoulders, from a neck to the point of the bone, on the ordinary body (0 to 1).
fn yoke() -> Vec<f32> {
    let f = Frame::shipped();
    f.mean
        .iter()
        .map(|q| {
            let x = q.x.abs();
            lisse(1.385, 1.425, q.y) * lisse(0.060, 0.095, x) * lisse(0.235, 0.205, x)
        })
        .collect()
}

/// From the side of a neck to the end of a shoulder goes the edge of a muscle, the trapezius. Arms held out draw it up, and a body is known arms out: here it comes down with them,
/// to where the length of people's shoulders says it starts.
fn sloped(
    places: &mut [Vec3],
    measures: &Measures,
    triangles: &[[u32; 3]],
    lift: &[f32],
    flesh: f32,
) {
    let end = 0.5 * measures.read(Of::Shoulders);
    let start = (1.1 * measures.read(Of::Neck) / std::f32::consts::TAU).max(0.062);
    // (The end of a shoulder is two centimetres behind the side of the neck.)
    let rise = (measures.read(Of::Slope).powi(2) - (end - start).powi(2) - 0.02f32.powi(2))
        .max(0.0)
        .sqrt()
        .clamp(0.030, 0.075)
        // (It is a muscle: it stands higher on who works it.)
        * (1.08 + 0.18 * (flesh - 1.0)).clamp(1.0, 1.30);
    let near = sheet::around(places.len(), triangles);
    let first = places.to_vec();
    for _ in 0..2 {
        let looks = normals(places, triangles);
        let whole: Vec<Vec3> = places
            .iter()
            .zip(looks.iter().zip(lift))
            .map(|(q, (n, h))| *q + *n * *h)
            .collect();
        let is = skyline(&whole, 1.0);
        let line = is(end);
        // The edge itself is asked to go there: the highest points of a shoulder, from the side of the neck to near its end.
        let mut asked = Vec::new();
        for (i, q) in whole.iter().enumerate() {
            let x = q.x.abs();
            if !(start + 0.008..end - 0.012).contains(&x) || is(x) - q.y > 0.006 {
                continue;
            }
            // (Almost straight, and a little hollow where it leaves the neck.)
            let t = ((end - x) / (end - start)).clamp(0.0, 1.0);
            let to = line + rise * (0.80 * t + 0.20 * t * t * t);
            asked.push((
                i as u32,
                Vec3::Y * (to - is(x)).clamp(-0.030, 0.015),
                0.02f32,
            ));
        }
        let free: Vec<bool> = places
            .iter()
            .map(|q| {
                let x = q.x.abs();
                // (The throat and the breastbone stay; so do the arms, the chest further down, and what is under the jaw.)
                q.y > line - 0.17 && q.y < -0.062 && x < end + 0.02 && !(q.z > 0.015 && x < 0.035)
            })
            .collect();
        let by = sheet::bent(&near, &free, &asked);
        for (q, d) in places.iter_mut().zip(by) {
            *q += d;
        }
    }
    // (Each of the highest points was asked for its own height: what goes there goes as one, or a shoulder would be crumpled where it was only lowered.)
    let mut by: Vec<Vec3> = places.iter().zip(&first).map(|(a, b)| *a - *b).collect();
    for _ in 0..8 {
        let was = by.clone();
        for (d, a) in by.iter_mut().zip(&near) {
            let sum: Vec3 = a.iter().map(|j| was[*j as usize]).sum();
            *d = d.lerp(sum / a.len().max(1) as f32, 0.6);
        }
    }
    for ((q, from), d) in places.iter_mut().zip(&first).zip(by) {
        *q = *from + d;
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
            breasts,
            joints: mut at,
            mut spread,
            line,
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
            if seam(*q + Vec3::Y * 0.03, &line).max(seam(*q, &line)) <= 0.0 {
                continue;
            }
            let Some(at) = nearest(skin, &near, *q) else {
                continue;
            };
            let w = seam(mixed(skin, &at), &line);
            if w <= 0.0 {
                continue;
            }
            let n = mixed(neutral, &at);
            // (On it, not under it yet: what is worn around a neck lies on the skin that is seen.)
            *q = under_head(skin, &at, *q, w, 0.0);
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
        // (Muscles end, and bones are, in less than its points are apart: told by one point here and none there, a belly of the arm had a corner, and the top of a shoulder was a crumple.
        // What is finer than its points, the skin that is seen has.)
        let raised: Vec<f32> = {
            let on: Vec<f32> = yoke().iter().map(|y| y.max(0.6)).collect();
            let near = sheet::around(f.mean.len(), &f.triangles);
            let mut raised = raised;
            for _ in 0..3 {
                let was = raised.clone();
                for (i, h) in raised.iter_mut().enumerate().filter(|(i, _)| on[*i] > 0.0) {
                    let sum: f32 = near[i].iter().map(|j| was[*j as usize]).sum();
                    *h += 0.6 * on[i] * (sum / near[i].len().max(1) as f32 - *h);
                }
            }
            raised
        };
        let bare = (places.clone(), bare);
        for (q, (n, h)) in places.iter_mut().zip(bare.1.iter().zip(&raised)) {
            *q += *n * *h;
        }
        let normals = normals(&places, &f.triangles);
        Self {
            line,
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
            breasts,
            covered,
            spread,
        }
    }

    /// How much each muscle of an arm, in the order of `arm::muscles`, raises each point of the skin (metres) when it stands twice as high as it does at rest: much on who has much of it, and
    /// little under fat.
    fn swells(&self) -> Vec<Vec<f32>> {
        let f = Frame::shipped();
        let looks = normals(&f.mean, &f.triangles);
        arm::muscles()
            .map(|m| {
                crate::rays::each(f.mean.len(), |i| {
                    if f.mean[i].y < 0.98 || self.neck[i] > 0.99 {
                        return 0.0;
                    }
                    10.0 * self.covered.swells(f.mean[i], looks[i], m)
                        * self.spread.size
                        * faded(self.neck[i])
                })
            })
            .collect()
    }

    /// What is under the skin of its left arm.
    pub fn arm(&self) -> arm::Arm {
        arm::Arm::of(&self.spread.long, &self.spread.rest, self.covered.flesh)
    }

    /// The same when it is held so, where it is in the file: to be looked at, and measured.
    pub fn beneath(&self, h: &arm::Held) -> arm::Under {
        let s = &self.spread;
        let trunk = joint("spine3");
        let b = frame::posed(&s.rest, &s.turns)[trunk];
        let to = |q: Vec3| (b.turn * (q - s.rest[trunk]) + b.at - s.hold) * s.size + HOLD;
        self.arm().stands(h).moved(&to, s.size)
    }

    /// All the muscles of its arms and of its shoulders drawn tight, and nothing that moves: how far each point then goes. (Half as high again as at rest.)
    pub fn tense(&self) -> Way {
        let looks = normals(&self.places, &self.triangles);
        let swells = self.swells();
        let moves = (0..self.places.len())
            .map(|i| (i, 0.5 * swells.iter().map(|s| s[i]).sum::<f32>()))
            .filter(|(_, high)| *high > 2e-5)
            .map(|(i, high)| (i as u32, (looks[i] * high).to_array()))
            .collect();
        Way {
            name: "tense".into(),
            moves,
            joints: Vec::new(),
            lift: 0.0,
        }
    }

    /// How each of its points has turned since its arms were out.
    pub fn turned_skin(&self) -> Vec<Quat> {
        let (f, s) = (Frame::shipped(), &self.spread);
        let first = frame::posed(&s.rest, &s.turns);
        s.long
            .iter()
            .zip(&f.follows)
            .map(|(p, w)| frame::carried(*p, w, &s.rest, &first).1)
            .collect()
    }

    /// How far its skin is closed on itself at each of its points (0 to 1), as it stands, and how it looks there. An arm that hangs lies on the ribs, and what is between is a crease whose
    /// triangles look anywhere: how it looks is told by its bones, from how it looks with its arms out.
    pub fn folds(&self) -> Vec<(f32, Vec3)> {
        let f = Frame::shipped();
        let open = normals(&f.mean, &f.triangles);
        let is = normals(&self.places, &self.triangles);
        let mut shut = sheet::shut(&self.places, &self.triangles);
        // (And a little around it.)
        let near = sheet::around(f.mean.len(), &f.triangles);
        for turn in 0..3 {
            let was = shut.clone();
            for (s, a) in shut.iter_mut().zip(&near) {
                let of = a.iter().map(|j| was[*j as usize]);
                *s = if turn == 0 {
                    of.fold(*s, f32::max)
                } else {
                    0.5 * (*s + of.sum::<f32>() / a.len().max(1) as f32)
                };
            }
        }
        let s = &self.spread;
        let first = frame::posed(&s.rest, &s.turns);
        (0..is.len())
            .map(|i| {
                // (Fingers and toes stay as they are: nothing opens there that is not as it was.)
                let shut = if self.neck[i] > 0.0 { 0.0 } else { shut[i] };
                if shut <= 0.001 {
                    return (0.0, is[i]);
                }
                let turn = frame::carried(s.long[i], &f.follows[i], &s.rest, &first).1;
                let n = is[i].lerp(turn * open[i], shut).normalize_or(is[i]);
                (shut, n)
            })
            .collect()
    }

    /// What an engine needs to keep its flesh right when it moves: the file holds it standing, its arms along it, and its bones carry it from there. For each joint, over the
    /// turns that people do: where its skin should go, against where the bones of the file take it.
    pub fn live(&self) -> Live {
        let f = Frame::shipped();
        let s = &self.spread;
        let place = |q: Vec3| (q - s.hold) * s.size + HOLD;
        let first = frame::posed(&s.rest, &s.turns);
        let still: Vec<Vec3> = flesh::told(&s.long, &s.turns)
            .iter()
            .zip(&f.follows)
            .map(|(q, w)| place(frame::carried(*q, w, &s.rest, &first).0))
            .collect();
        // (Told before the bones carry it, what lacks where they all but cancel each other is large, and what is rough in it is seen: each point goes a little as those around it.)
        let near = sheet::around(f.mean.len(), &f.triangles);
        let evened = |who: &[usize], moves: Vec<Vec3>| -> Vec<Vec3> {
            let mut by = vec![Vec3::ZERO; f.mean.len()];
            for (i, d) in who.iter().zip(&moves) {
                by[*i] = *d;
            }
            for _ in 0..2 {
                let was = by.clone();
                for i in who {
                    let a = &near[*i];
                    let mean = a.iter().map(|j| was[*j as usize]).sum::<Vec3>();
                    by[*i] = was[*i].lerp(mean / a.len().max(1) as f32, 0.5);
                }
            }
            who.iter().map(|i| by[*i]).collect()
        };
        // What is under the skin of an arm: bones, and muscles between them; and how it is held when one of its joints has turned so. (Told on the left: the right is its mirror.)
        let arm = self.arm();
        let held = |k: usize, own: Option<Quat>| -> arm::Held {
            let (side, name) = JOINTS[k].0.split_at(2);
            let left = side == "l_";
            let there = |q: Quat| {
                if left {
                    q
                } else {
                    Quat::from_xyzw(q.x, -q.y, -q.z, q.w)
                }
            };
            let of = |n: &str| {
                let k = joint(&format!("{side}{n}"));
                there(
                    s.turns
                        .iter()
                        .filter(|t| t.0 == k)
                        .fold(Quat::IDENTITY, |q, t| t.1 * q),
                )
            };
            let mut h = arm::Held {
                collar: of("clavicle"),
                arm: of("uparm"),
                elbow: of("lowarm"),
                tense: 0.0,
            };
            if let Some(own) = own {
                *(match name {
                    "uparm" => &mut h.arm,
                    "lowarm" => &mut h.elbow,
                    _ => &mut h.collar,
                }) = there(own);
            }
            h
        };
        // (From the file to where that is told: the trunk as it is in the ordinary body.)
        let trunk = joint("spine3");
        let inwards = |q: Vec3, bones: &[Bone], left: bool| -> Vec3 {
            let q = (q - HOLD) / s.size + s.hold;
            let q = bones[trunk].turn.conjugate() * (q - bones[trunk].at) + s.rest[trunk];
            Vec3::new(if left { q.x } else { -q.x }, q.y, q.z)
        };
        let bends = flesh::shipped()
            .iter()
            .map(|b| {
                let k = b.joint;
                // (Those it moves, and those that go with it for a part.)
                let under: Vec<bool> = (0..JOINTS.len())
                    .map(|mut j| {
                        while j != k && j != 0 {
                            j = JOINTS[j].1;
                        }
                        j == k
                    })
                    .collect();
                let mut who: Vec<bool> = f
                    .follows
                    .iter()
                    .map(|w| {
                        let part: f32 = w.iter().filter(|x| under[x.0]).map(|x| x.1).sum();
                        part > 0.001 && part < 0.999
                    })
                    .collect();
                for (i, _) in b.shapes.iter().flatten() {
                    who[*i as usize] = true;
                }
                if JOINTS[k].0.ends_with("uparm") {
                    let left = JOINTS[k].0.starts_with('l');
                    for (i, w) in who.iter_mut().enumerate() {
                        *w |= (f.mean[i].x > 0.0) == left && s.creased[i].length() > 1e-4;
                    }
                }
                let who: Vec<usize> = (0..who.len())
                    .filter(|i| who[*i] && self.neck[*i] < 0.99)
                    .collect();
                // (Around a joint, a skin that lies on its muscles, that folds, that presses: which of its points may go, and which of `who` each is.)
                const REACH: f32 = 0.32;
                let (left, kind) = (JOINTS[k].0.starts_with('l'), &JOINTS[k].0[2..]);
                let (armed, folded) = (
                    ["uparm", "lowarm"].contains(&kind),
                    ["lowarm", "lowleg"].contains(&kind),
                );
                let zone: Vec<usize> = (0..self.places.len())
                    .filter(|i| {
                        (armed || folded) && self.places[*i].distance(self.joints[k]) < REACH
                    })
                    .collect();
                let of_who: Vec<Option<usize>> =
                    zone.iter().map(|i| who.binary_search(i).ok()).collect();
                let may = of_who
                    .iter()
                    .map(|w| f32::from(u8::from(w.is_some())))
                    .collect();
                let zone = Zone::new(zone, &self.places, &self.triangles, may);
                let fat = if armed {
                    zone.fat(&arm.stands(&held(k, None)), &|q| inwards(q, &first, left))
                } else {
                    Vec::new()
                };
                // (Where muscles go over that joint: around a shoulder, down to where its own ends, half-way along the arm; and along an arm whose elbow bends, not where it folds: that was
                // learnt from people, and no muscle is thick there.)
                let on = |q: Vec3| {
                    let far = q.distance(self.joints[k]);
                    if folded {
                        lisse(0.045, 0.085, far) * lisse(REACH, REACH - 0.07, far)
                    } else {
                        lisse(0.225, 0.145, far)
                    }
                };
                // (How far each goes with what is beyond the joint.)
                let beyond: Vec<f32> = zone
                    .who
                    .iter()
                    .map(|i| {
                        f.follows[*i]
                            .iter()
                            .filter(|x| under[x.0])
                            .map(|x| x.1)
                            .sum()
                    })
                    .collect();
                // (Some four hundred turns say as much as all of them.)
                let some: Vec<[f32; 4]> = b
                    .seen
                    .iter()
                    .copied()
                    .step_by((b.seen.len() / 400).max(1))
                    .collect();
                let (turns, seen): (Vec<Quat>, Vec<Vec<Vec3>>) =
                    crate::rays::each(some.len(), |n| {
                        let own = Quat::from_array(some[n]);
                        // (How far an arm has gone from where it hangs: the folds that are under it then are drawn out.)
                        let hangs = s
                            .turns
                            .iter()
                            .filter(|t| t.0 == k)
                            .fold(Quat::IDENTITY, |q, t| t.1 * q);
                        let opens = if JOINTS[k].0.ends_with("uparm") {
                            lisse(8.0, 50.0, own.angle_between(hangs).to_degrees())
                        } else {
                            0.0
                        };
                        let turns: Vec<(usize, Quat)> = s
                            .turns
                            .iter()
                            .filter(|t| t.0 != k)
                            .copied()
                            .chain([(k, own)])
                            .collect();
                        let bones = frame::posed(&s.rest, &turns);
                        let flesh = flesh::told(&s.long, &turns);
                        let by: Vec<Bone> = bones
                            .iter()
                            .zip(&first)
                            .map(|(to, from)| {
                                let turn = to.turn * from.turn.conjugate();
                                Bone {
                                    turn,
                                    at: place(to.at) - turn * place(from.at),
                                }
                            })
                            .collect();
                        let by_of = |j: usize| by[j];
                        let carries = |i: usize| {
                            let (mut m, mut t) = (glam::Mat3::ZERO, Vec3::ZERO);
                            for (j, much) in f.follows[i].iter() {
                                m += glam::Mat3::from_quat(by[j].turn) * much;
                                t += by[j].at * much;
                            }
                            (m, t)
                        };
                        let before = |m: glam::Mat3, miss: Vec3| {
                            let own =
                                m.transpose() * m + glam::Mat3::from_diagonal(Vec3::splat(1e-3));
                            own.inverse() * (m.transpose() * miss)
                        };
                        let moves = who
                            .iter()
                            .map(|i| {
                                let w = &f.follows[*i];
                                let to = place(frame::carried(flesh[*i], w, &s.rest, &bones).0);
                                let (m, t) = carries(*i);
                                let miss = to - (m * still[*i] + t);
                                (before(m, miss) - s.creased[*i] * opens) * (1.0 - self.neck[*i])
                            })
                            .collect();
                        let mut moves = if b.hinge == [0.0; 3] {
                            evened(&who, moves)
                        } else {
                            moves
                        };
                        if !zone.who.is_empty() {
                            let by: Vec<(glam::Mat3, Vec3)> =
                                zone.who.iter().map(|i| carries(*i)).collect();
                            let is: Vec<Vec3> = (0..by.len())
                                .map(|r| {
                                    let d = of_who[r].map_or(Vec3::ZERO, |w| moves[w]);
                                    by[r].0 * (self.places[zone.who[r]] + d) + by[r].1
                                })
                                .collect();
                            let mut to = is.clone();
                            if armed {
                                let under = arm.stands(&held(k, Some(own)));
                                let at = |q: Vec3| inwards(q, &bones, left);
                                let lies = Lies {
                                    under: &under,
                                    at: &at,
                                    size: s.size,
                                };
                                zone.laid(&mut to, &fat, 2.2 * self.covered.fat, &on, &lies);
                                zone.slid(&mut to);
                                zone.drawn(&mut to);
                            }
                            if folded {
                                // (Where its two bones go from there: the one that bears it, and the one it bears.)
                                let next = (0..JOINTS.len())
                                    .find(|j| JOINTS[*j].1 == k && JOINTS[*j].0.len() < 10)
                                    .unwrap_or(k);
                                let hinge = self.joints[k];
                                let ways = [
                                    self.joints[JOINTS[k].1] - hinge,
                                    by_of(k).turn * (self.joints[next] - hinge),
                                ];
                                zone.pressed(&mut to, hinge, ways, &beyond);
                            } else {
                                // (With its muscles on: none of its folds is so narrow that one side is behind the other.)
                                sheet::unfolded(
                                    &mut to,
                                    &zone.triangles,
                                    &zone.beside,
                                    &zone.may,
                                    30,
                                );
                            }
                            for (r, w) in of_who.iter().enumerate() {
                                if let Some(w) = w
                                    && to[r] != is[r]
                                {
                                    moves[*w] += before(by[r].0, to[r] - is[r]);
                                }
                            }
                        }
                        // (How the joint of the file has turned: its frame is the one of the body as it stands.)
                        let p = JOINTS[k].1;
                        let turn = first[p].turn * own * first[k].turn.conjugate();
                        (turn, moves)
                    })
                    .into_iter()
                    .unzip();
                let p = JOINTS[k].1;
                let own = Bend {
                    joint: k,
                    hinge: b.hinge,
                    between: [
                        first[p].turn.conjugate().to_array(),
                        first[k].turn.to_array(),
                    ],
                    ..Bend::default()
                };
                let t: Vec<[f32; TERMS]> = turns.iter().map(|q| own.told(q.to_array())).collect();
                let (shapes, by) = flesh::few(&flesh::learnt(&t, &seen, 1e-4), &t, 0.0007);
                let shapes = shapes
                    .iter()
                    .zip(&by)
                    .map(|(s, by)| {
                        let most = t
                            .iter()
                            .map(|t| by.iter().zip(t).map(|(a, b)| a * b).sum::<f32>().abs())
                            .fold(0.0, f32::max);
                        s.iter()
                            .zip(&who)
                            .filter(|(d, _)| d.length() * most > 1.5 * flesh::LEAST)
                            .map(|(d, i)| (*i as u32, d.to_array()))
                            .collect()
                    })
                    .collect();
                let seen: Vec<[f32; 4]> = turns.iter().map(|q| q.to_array()).collect();
                Bend { shapes, by, ..own }.bounded(&seen)
            })
            .collect();
        // (As the file has them: its limbs hang.)
        let rolls = frame::rolls(&s.rest)
            .into_iter()
            .map(|r| {
                let (p, limb) = (JOINTS[r.of].1, JOINTS[r.joint].1);
                let r = crate::live::Roll {
                    between: [
                        first[p].turn.conjugate().to_array(),
                        first[r.of].turn.to_array(),
                    ],
                    axis: (first[limb].turn * Vec3::from(r.axis)).to_array(),
                    ..r
                };
                crate::live::Roll {
                    still: r.about(crate::live::STILL),
                    ..r
                }
            })
            .collect();
        Live {
            places: self.places.iter().map(|q| q.to_array()).collect(),
            triangles: self.triangles.clone(),
            bends,
            ways: Vec::new(),
            rolls,
            folds: self
                .folds()
                .iter()
                .enumerate()
                .filter(|(_, f)| f.0 > 0.001)
                .map(|(i, f)| (i as u32, f.1.to_array()))
                .collect(),
            bears: self
                .follows
                .iter()
                .map(|f| {
                    let [_, b, c, d] = f.much.map(|w| (w * 255.0).round() as u8);
                    (f.who, [255 - b - c - d, b, c, d])
                })
                .collect(),
        }
    }
    /// The way from this body to that one, of the same person: where each of its points and of its joints goes. (`skin`: the head it bears, its triangles, and where each of its points
    /// goes. A point of a neck that is on that skin goes with the place of it where it is: on another body it would be on another place, and seem to run along the skin.)
    pub fn towards(
        &self,
        to: &Self,
        name: &str,
        (skin, triangles, by): (&[Vec3], &[[u32; 3]], &[Vec3]),
    ) -> Way {
        let near = around_neck(skin, triangles);
        let moves = crate::rays::each(self.places.len(), |i| {
            let own = to.places[i] - self.places[i];
            let w = lisse(0.2, 0.7, self.neck[i]);
            if w <= 0.0 {
                return own;
            }
            nearest(skin, &near, self.places[i]).map_or(own, |at| own.lerp(mixed(by, &at), w))
        });
        Way {
            name: name.to_owned(),
            moves: moves
                .iter()
                .enumerate()
                .map(|(i, d)| (i as u32, d.to_array()))
                .filter(|(_, d)| Vec3::from(*d).length() > flesh::LEAST)
                .collect(),
            joints: self
                .joints
                .iter()
                .zip(&to.joints)
                .map(|(a, b)| (*b - *a).to_array())
                .collect(),
            lift: self.ground - to.ground,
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
        let mut p: Vec<Vec3> = flesh::told(&s.long, &turns)
            .iter()
            .zip(&Frame::shipped().follows)
            .map(|(q, w)| frame::carried(*q, w, &s.rest, &bones).0)
            .collect();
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
    /// How each of its bones is turned as it stands, since its arms were out.
    pub fn turned(&self) -> Vec<Quat> {
        frame::posed(&self.spread.rest, &self.spread.turns)
            .iter()
            .map(|b| b.turn)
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
        posed.bears(&m.neutral, &mut skin, |_, _| ());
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

    /// A file holds a body standing, and an engine turns its bones from there: with what its flesh does (`live`), its skin is where the body says it goes when its joints turn,
    /// though the two take different ways to it. (Around an arm its muscles have their say: there it is never further in than what was learnt.)
    #[test]
    fn a_file_that_moves_keeps_the_flesh_of_its_body() {
        let (s, _) = stand(&Genes::drawn(5, 1.0, 30.0, 0.3));
        let live = s.live();
        let j = joint;
        let q = |a: Vec3, t: f32| Quat::from_axis_angle(a, t.to_radians());
        let mut all = Vec::new();
        for (name, more, was, least) in [
            (
                "an arm out",
                vec![(j("l_uparm"), q(Vec3::Z, 70.0))],
                0.012,
                0.006,
            ),
            (
                "an arm forward",
                vec![(j("r_uparm"), q(Vec3::X, -60.0))],
                0.01,
                0.0048,
            ),
            (
                "an elbow",
                vec![(j("l_lowarm"), q(Vec3::X, -100.0))],
                0.008,
                0.004,
            ),
            (
                "a step",
                vec![
                    (j("l_upleg"), q(Vec3::X, -50.0)),
                    (j("l_lowleg"), q(Vec3::X, 60.0)),
                    (j("r_upleg"), q(Vec3::X, 20.0)),
                ],
                0.01,
                0.003,
            ),
        ] {
            let (to, still) = (s.moved(1.0, &more), s.moved(1.0, &[]));
            // (The bones of the file, from how it stands; and how each has turned in the frame of what bears it.)
            let bones = s.moves(1.0, &more);
            let turns: Vec<[f32; 4]> = (0..JOINTS.len())
                .map(|k| {
                    if k == 0 {
                        bones[0].turn
                    } else {
                        bones[JOINTS[k].1].turn.conjugate() * bones[k].turn
                    }
                    .to_array()
                })
                .collect();
            let by = live.moved(&turns, &[]);
            let looks = normals(&to, &s.triangles);
            let far = |with: bool| {
                let mut d: Vec<f32> = (0..still.len())
                    .filter(|i| s.neck[*i] < 0.01)
                    .map(|i| {
                        let more = if with {
                            Vec3::new(by[i][0], by[i][1], by[i][2])
                        } else {
                            Vec3::ZERO
                        };
                        let p = still[i] + more;
                        let at: Vec3 = Frame::shipped().follows[i]
                            .iter()
                            .map(|(b, w)| (bones[b].at + bones[b].turn * p) * w)
                            .sum();
                        // (What stands further out than it was learnt is what is under it.)
                        if with && name != "a step" {
                            (to[i] - at).dot(looks[i]).max(0.0)
                        } else {
                            at.distance(to[i])
                        }
                    })
                    .collect();
                d.sort_by(f32::total_cmp);
                d[d.len() * 995 / 1000]
            };
            let (without, with) = (far(false), far(true));
            println!(
                "{name}: {:.1} mm without, {:.1} with",
                without * 1000.0,
                with * 1000.0
            );
            all.push((name, without > was, with < least, without, with));
        }
        assert!(all.iter().all(|a| a.1 && a.2), "{all:?}");
    }

    /// The left arm of someone, as an engine moves it: how high, how far round, about itself, its elbow, its hand about the forearm (degrees). Where its skin is, and its bones.
    fn arm_held(
        s: &Stand,
        live: &Live,
        [high, round, about, bent, hand]: [f32; 5],
    ) -> (Vec<Vec3>, Vec<Bone>) {
        let f = Frame::shipped();
        let at = |n: &str| f.joints[joint(n)];
        let (upper, lower) = (
            (at("l_lowarm") - at("l_uparm")).normalize(),
            (at("l_wrist") - at("l_lowarm")).normalize(),
        );
        let hinge = upper.cross(lower).normalize();
        let first: Vec<Quat> = frame::posed(&s.spread.rest, &s.spread.turns)
            .iter()
            .map(|b| b.turn)
            .collect();
        let (up, out) = high.to_radians().sin_cos();
        let (z, x) = round.to_radians().sin_cos();
        let to = Vec3::new(up * x, -out, up * z);
        let turn =
            Quat::from_axis_angle(to, about.to_radians()) * Quat::from_rotation_arc(upper, to);
        let h = arm::Held::raised(turn);
        let mut turns = vec![crate::live::STILL; JOINTS.len()];
        for (n, own) in [
            ("l_clavicle", h.collar),
            ("l_uparm", h.arm),
            ("l_lowarm", Quat::from_axis_angle(hinge, bent.to_radians())),
            ("l_wrist", Quat::from_axis_angle(lower, hand.to_radians())),
        ] {
            let k = joint(n);
            turns[k] = (first[JOINTS[k].1] * own * first[k].conjugate()).to_array();
        }
        live.roll(&mut turns);
        let by = live.moved(&turns, &[]);
        let all: Vec<(usize, Quat)> = turns
            .iter()
            .enumerate()
            .map(|(k, q)| (k, Quat::from_array(*q)))
            .collect();
        let bones = frame::turned(&s.joints, &all);
        let p = (0..s.places.len())
            .map(|i| {
                let q = s.places[i] + Vec3::new(by[i][0], by[i][1], by[i][2]);
                frame::carried(q, &s.follows[i], &s.joints, &bones).0
            })
            .collect();
        (p, bones)
    }

    /// Over the head of an arm bone there is a muscle, and it does not go away when that muscle works. On people five to six centimetres go from the middle of the joint to the skin, away from
    /// the arm; and as many wherever the arm goes. (Told by what skins were seen to do alone, a shoulder whose arm was level had half of it left, and one whose arm was up a third: a tent
    /// drawn from a neck to an elbow.)
    #[test]
    fn a_shoulder_is_as_thick_wherever_its_arm_goes() {
        for (sex, muscle, weight) in [(1.0, 3.0, -0.9), (1.0, 0.0, 1.2), (-1.0, -0.4, 0.0)] {
            let mut g = Genes::drawn(5, sex, 30.0, 0.3);
            (g.build.muscle, g.build.weight) = (muscle, weight);
            let (s, _) = stand(&g);
            let live = s.live();
            // How far the skin is from the bone, away from the arm, at the joint and on to where that muscle ends.
            let over = |high: f32| -> Vec<f32> {
                let (p, bones) = arm_held(&s, &live, [high, 0.0, 0.0, 10.0, 0.0]);
                let (a, b) = (bones[joint("l_uparm")].at, bones[joint("l_lowarm")].at);
                let along = (b - a).normalize();
                let up = Vec3::Z.cross(along).normalize();
                let skin = Tree::new(
                    s.triangles
                        .iter()
                        .map(|t| t.map(|i| p[i as usize]))
                        .filter(|t| t.iter().all(|q| q.distance(a) < 0.25))
                        .collect(),
                );
                [0.0, 0.02, 0.04, 0.06, 0.08]
                    .map(|x| skin.hit(a + along * x, up, 0.2).unwrap_or(0.0))
                    .to_vec()
            };
            let hangs = over(12.0);
            println!("hanging: {hangs:.3?}");
            assert!((0.040..0.072).contains(&hangs[0]), "{hangs:?}");
            for high in [45.0, 70.0, 90.0, 110.0, 135.0, 155.0] {
                let is = over(high);
                println!("{high}: {is:.3?}");
                // (Upright, a skin folds between a shoulder and a neck: what is over the joint there is the bottom of that.)
                let (least, first) = if high > 140.0 { (0.65, 1) } else { (0.80, 0) };
                for (is, was) in is.iter().zip(&hangs).skip(first) {
                    assert!(
                        (least..1.45).contains(&(is / was)),
                        "{high}: {is} m, {was} as it hung"
                    );
                }
            }
        }
    }

    /// An arm is as thick wherever it goes. Cut across, slice after slice from the shoulder to the wrist, while it hangs, rises, goes forward, behind, turns about itself as far as arms do,
    /// and bends: each slice keeps its size but for the muscle that works in it, and so does the whole of what is between them — flesh is not pressed into less. (With one bone for all
    /// of an arm, one that turns by a right angle had a third of its shoulder left.)
    #[test]
    fn an_arm_keeps_its_flesh_wherever_it_goes() {
        for (sex, muscle) in [(1.0, 1.5), (-1.0, -0.4)] {
            let mut g = Genes::drawn(5, sex, 30.0, 0.3);
            g.build.muscle = muscle;
            let (s, _) = stand(&g);
            let live = s.live();
            let f = Frame::shipped();
            let held = |pose: [f32; 5]| -> Vec<f32> {
                let (p, bones) = arm_held(&s, &live, pose);
                let mut out = Vec::new();
                for (a, b, from) in [("l_uparm", "l_lowarm", 0.38), ("l_lowarm", "l_wrist", 0.22)] {
                    let (a, b) = (bones[joint(a)].at, bones[joint(b)].at);
                    let along = (b - a).normalize();
                    let mine = |i: u32| {
                        let w: f32 = f.follows[i as usize]
                            .iter()
                            .filter(|(j, _)| {
                                JOINTS[*j].0.starts_with("l_") && {
                                    let n = JOINTS[*j].0;
                                    n.contains("arm") || n.contains("wrist")
                                }
                            })
                            .map(|x| x.1)
                            .sum();
                        w > 0.5
                    };
                    let own: Vec<[u32; 3]> = s
                        .triangles
                        .iter()
                        .copied()
                        .filter(|t| t.iter().all(|i| mine(*i)))
                        .collect();
                    for k in 0..8 {
                        let c = a.lerp(b, from + (0.90 - from) * k as f32 / 7.0);
                        out.push(tailor::section(&p, &own, c, along).expect("an arm goes round"));
                    }
                }
                out
            };
            let rest = held([20.0, 10.0, 0.0, 10.0, 0.0]);
            let mut worst = (1.0f32, 1.0f32);
            for pose in [
                [45.0, 0.0, 0.0, 10.0, 0.0],
                [90.0, 0.0, 0.0, 10.0, 0.0],
                [90.0, 80.0, 0.0, 10.0, 0.0],
                [130.0, 10.0, 0.0, 10.0, 0.0],
                [160.0, 20.0, 30.0, 10.0, 0.0],
                [90.0, 0.0, -80.0, 20.0, 0.0],
                [90.0, 0.0, 60.0, 20.0, 0.0],
                [40.0, -60.0, 0.0, 10.0, 0.0],
                [20.0, 10.0, 60.0, 10.0, 60.0],
                [20.0, 10.0, -60.0, 10.0, -90.0],
            ] {
                let is = held(pose);
                let each: Vec<f32> = is.iter().zip(&rest).map(|(a, b)| a / b).collect();
                let whole = is.iter().sum::<f32>() / rest.iter().sum::<f32>();
                println!("{pose:?}: {whole:.2}, {each:.2?}");
                for e in &each {
                    worst = (worst.0.min(*e), worst.1.max(*e));
                }
                assert!((whole - 1.0).abs() < 0.10, "{pose:?}: {whole} of its flesh");
            }
            println!("each slice: {worst:?}");
            // (The largest is the first, where the muscle of a shoulder that works gathers.)
            assert!(worst.0 > 0.80 && worst.1 < 1.25, "{worst:?}");
        }
    }

    /// How big around a part of an arm is, that far down its bone, on a body that stands.
    fn ring(s: &Stand, bone: [&str; 2], t: f32) -> f32 {
        let [a, b] = bone.map(|n| s.joints[joint(n)]);
        let way = (b - a).normalize();
        let x = way.any_orthonormal_vector();
        let y = way.cross(x);
        let limb = |i: u32| {
            s.follows[i as usize]
                .iter()
                .filter(|(j, _)| {
                    let n = JOINTS[*j].0;
                    n.starts_with("l_") && (n.contains("arm") || n.contains("wrist"))
                })
                .map(|w| w.1)
                .sum::<f32>()
        };
        let mut cut = Vec::new();
        for tri in s
            .triangles
            .iter()
            .filter(|t| t.iter().all(|i| limb(*i) > 0.5))
        {
            for k in 0..3 {
                let [p, q] = [tri[k], tri[(k + 1) % 3]].map(|i| s.places[i as usize]);
                let [d, e] = [p, q].map(|p| (p - a.lerp(b, t)).dot(way));
                if d * e < 0.0 {
                    let on = p.lerp(q, d / (d - e)) - a;
                    cut.push(Vec2::new(on.dot(x), on.dot(y)));
                }
            }
        }
        tailor::tight(cut)
    }

    /// An arm is one of people's all along: as long between its joints as was measured on them (de Leva 1996: 0.162 of their height for men, 0.159 for women; the man of BodyParts3D: 0.161),
    /// and it goes down to its elbow as theirs do (four bodies that are none of ours: over it, it has 80 to 93 hundredths of what it has half-way down). It was a ninth too long, and drawn in
    /// over its elbow: 69 hundredths.
    #[test]
    fn a_crotch_is_where_a_trunk_ends_and_not_where_thighs_touch() {
        for (seed, sex, weight) in [(49u64, 1.0f32, 1.9f32), (5, -1.0, 1.9), (12, 1.0, 0.0)] {
            let mut g = Genes::drawn(seed, sex, 50.0, 0.3);
            g.build.weight = weight;
            let (s, _) = stand(&g);
            let m = crate::cut::Measures::of(&s);
            // (Under the heads of the thighs by a little less than a hand, in everyone.)
            let under = (m.joints[joint("l_upleg")].y - m.fork()) / g.build.height;
            println!("{seed}: {under:.3}");
            assert!((0.03..0.085).contains(&under), "{seed}: {under}");
        }
    }

    #[test]
    fn an_arm_is_one_of_people_s_all_along() {
        let mut long = Vec::new();
        for (seed, sex, height, weight, muscle) in [
            (1u64, 1.0f32, 1.76f32, 0.0f32, 0.0f32),
            (12, 1.0, 1.83, -0.5, 1.1),
            (4, 1.0, 1.72, 1.6, -0.3),
            (1, -1.0, 1.63, 0.0, 0.0),
            (9, -1.0, 1.70, -1.0, 0.6),
        ] {
            let mut g = Genes::drawn(seed, sex, 30.0, 0.3);
            (g.build.height, g.build.weight, g.build.muscle) = (height, weight, muscle);
            let (s, _) = stand(&g);
            let j = |n: &str| s.joints[joint(n)];
            long.push(j("l_uparm").distance(j("l_lowarm")) / height);
            let at = |t: f32| ring(&s, ["l_uparm", "l_lowarm"], t);
            let fore = ring(&s, ["l_lowarm", "l_wrist"], 0.25);
            let half = at(0.55);
            let down = [0.7, 0.8, 0.9, 1.0].map(|t| at(t) / half);
            println!(
                "{seed} {sex}: bone {:.3}, half-way {:.0} mm, then {down:.2?}, forearm {:.2}",
                long[long.len() - 1],
                1000.0 * half,
                fore / at(1.0)
            );
            for (is, (least, most)) in
                down.iter()
                    .zip([(0.88, 1.0), (0.83, 0.99), (0.78, 0.96), (0.77, 0.98)])
            {
                assert!((least..most).contains(is), "{seed}: {down:?}");
            }
            assert!((0.90..1.10).contains(&(fore / at(1.0))), "{seed}: {fore}");
        }
        let mean = long.iter().sum::<f32>() / long.len() as f32;
        assert!((0.156..0.169).contains(&mean), "{long:?}");
        assert!(long.iter().all(|l| (0.147..0.178).contains(l)), "{long:?}");
    }

    /// Under an armpit an arm is an arm: the skin that is a vault when it is out does not hang from it as a lump once it is down.
    #[test]
    fn nothing_hangs_under_an_armpit() {
        for (seed, sex, muscle) in [(12u64, 1.0f32, 1.1f32), (1, 1.0, 0.0), (1, -1.0, 0.0)] {
            let mut g = Genes::drawn(seed, sex, 30.0, 0.3);
            g.build.muscle = muscle;
            let (s, _) = stand(&g);
            let [a, b] = ["l_uparm", "l_lowarm"].map(|n| s.joints[joint(n)]);
            let long = a.distance(b);
            let way = (b - a) / long;
            // (Its side towards the ribs.)
            let inner = (Vec3::NEG_X - way * way.dot(Vec3::NEG_X)).normalize();
            let most = |from: f32, to: f32| {
                (0..s.places.len())
                    .filter(|i| {
                        s.follows[*i]
                            .iter()
                            .filter(|(j, _)| JOINTS[*j].0.starts_with("l_uparm"))
                            .map(|w| w.1)
                            .sum::<f32>()
                            > 0.8
                    })
                    .map(|i| s.places[i] - a)
                    .filter(|d| (from..to).contains(&(d.dot(way) / long)))
                    .map(|d| d.dot(inner))
                    .fold(0.0f32, f32::max)
            };
            let (under, down) = (most(0.40, 0.58), most(0.62, 0.76));
            println!(
                "{seed}: {:.1} mm, {:.1} further down",
                1e3 * under,
                1e3 * down
            );
            assert!(under < 1.22 * down, "{seed}: {under} {down}");
        }
    }

    /// A shoulder that opens is as smooth as one at rest: what its flesh does was measured, and the noise of a measure is not skin.
    #[test]
    fn a_shoulder_that_opens_shows_no_facet() {
        let (s, _) = stand(&Genes::drawn(5, 1.0, 30.0, 0.3));
        let mut around: Vec<Vec<u32>> = vec![Vec::new(); s.places.len()];
        for t in &s.triangles {
            for k in 0..3 {
                around[t[k] as usize].push(t[(k + 1) % 3]);
            }
        }
        let still = s.moved(1.0, &[]);
        let near: Vec<usize> = (0..still.len())
            .filter(|i| still[*i].distance(s.joints[joint("l_uparm")]) < 0.16)
            .collect();
        // How each point goes out of the mean of those around it, against how they do.
        let rough = |p: &[Vec3]| -> f32 {
            let mean = |i: usize, of: &dyn Fn(usize) -> Vec3| {
                let a = &around[i];
                a.iter().map(|k| of(*k as usize)).sum::<Vec3>() / a.len().max(1) as f32
            };
            let out = |i: usize| mean(i, &|k| p[k]) - p[i];
            let all: f32 = near
                .iter()
                .map(|i| (out(*i) - mean(*i, &out)).length_squared())
                .sum();
            (all / near.len() as f32).sqrt()
        };
        let at_rest = rough(&still);
        for (axis, turn) in [(Vec3::Z, 80.0f32), (Vec3::X, -80.0)] {
            let more = [(
                joint("l_uparm"),
                Quat::from_axis_angle(axis, turn.to_radians()),
            )];
            let open = rough(&s.moved(1.0, &more));
            println!(
                "{:.2} mm at rest, {:.2} open",
                at_rest * 1000.0,
                open * 1000.0
            );
            assert!(open < 1.5 * at_rest && open < 0.0031, "{open} {at_rest}");
        }
    }

    /// Small and large, close and far apart, young and old: on the body that was made, the tips are as far apart and as far under the notch as was drawn for her, they stand out as far, and
    /// there is a chest between them. Her tape measures are still hers.
    #[test]
    fn breasts_are_where_women_have_them() {
        let top = 0.114;
        let f = Frame::shipped();
        let mut spans = Vec::new();
        for (weight, bust, set, fall, age, height) in [
            (-0.6f32, 0.0f32, 0.0f32, 0.0f32, 29.0f32, 1.68f32),
            (-1.2, -1.0, -1.0, -0.5, 24.0, 1.74),
            (0.3, 1.3, 1.2, 0.3, 34.0, 1.66),
            (1.0, 1.0, 0.0, 1.0, 58.0, 1.62),
        ] {
            let mut g = Genes::drawn(7, -1.0, age, 0.2);
            let b = &mut g.build;
            (b.weight, b.bust, b.set, b.fall) = (weight, bust, set, fall);
            (b.height, b.muscle) = (height, 0.0);
            let p = Posed::new(&g, top);
            let Some((on, by)) = &p.breasts else {
                unreachable!()
            };
            let (b, notch) = (on.of, p.places[tailor::notch()]);
            for (tip, out) in on.tips() {
                // (The skin goes there, and stands out nowhere further.)
                let near = p
                    .places
                    .iter()
                    .map(|q| q.distance(tip))
                    .fold(f32::MAX, f32::min);
                let further = (0..by.len())
                    .filter(|i| by[*i].length() > 0.3 * b.deep && p.places[*i].x * tip.x > 0.0)
                    .map(|i| (p.places[i] - tip).dot(out))
                    .fold(f32::MIN, f32::max);
                // Between them, the breastbone.
                let between = (0..by.len())
                    .filter(|i| {
                        let q = p.places[*i];
                        q.x.abs() < 0.012 && (q.y - tip.y).abs() < 0.012 && q.z > 0.0
                    })
                    .map(|i| p.places[i].z)
                    .fold(f32::MIN, f32::max);
                println!(
                    "{:.0} cm3, looks {out:.2}: {:.1} mm from the skin, which goes {:.1} further; {:.1} cm from the middle, {:.1} from the notch, {:.1} before the breastbone",
                    b.volume * 1e6,
                    near * 1000.0,
                    further * 1000.0,
                    tip.x.abs() * 100.0,
                    tip.distance(notch) * 100.0,
                    (tip.z - between) * 100.0
                );
                assert!(near < 0.018 && further.abs() < 0.006);
                assert!((tip.x.abs() - b.span).abs() < 0.004);
                assert!((tip.distance(notch) / b.notch - 0.96).abs() < 0.02);
                assert!(tip.z - between > 0.2 * b.deep);
                spans.push((tip.x.abs(), notch.y - tip.y));
            }
            // A tape over them says what it says of women like her.
            let y = p.places[tailor::notch()].y - spans[spans.len() - 1].1;
            let arm = |i: usize| {
                f.follows[i]
                    .iter()
                    .filter(|(j, _)| JOINTS[*j].0.contains("arm"))
                    .map(|x| x.1)
                    .sum::<f32>()
                    > 0.4
            };
            let trunk: Vec<[u32; 3]> = f
                .triangles
                .iter()
                .copied()
                .filter(|t| !t.iter().any(|i| arm(*i as usize)))
                .collect();
            let is = tailor::girth(&p.places, &trunk, Vec3::new(0.0, y, 0.0), Vec3::Y, |_| true);
            let to = Measures::drawn(&g).read(Of::Chest);
            let under = y - b.lower - 0.012;
            let ribs = tailor::girth(
                &p.places,
                &trunk,
                Vec3::new(0.0, under, 0.0),
                Vec3::Y,
                |_| true,
            );
            println!("  {:.1} cm more over them than under", (is - ribs) * 100.0);
            println!("  chest {is:.3} for {to:.3}");
            assert!((is / to - 1.0).abs() < 0.06, "{is} {to}");
        }
        assert!(spans[4].0 > spans[2].0 + 0.015, "{spans:?}");
        assert!(spans[6].1 > spans[0].1 + 0.02, "{spans:?}");
    }

    /// Hips over the front of the feet, ears over the hips, hands by the thighs.
    #[test]
    fn people_stand_as_they_do_when_nobody_measures_them() {
        for (sex, weight) in [(1.0, 0.0), (-1.0, -0.6), (-1.0, 1.0)] {
            let mut g = Genes::drawn(3, sex, 30.0, 0.3);
            (g.build.height, g.build.weight) = (1.72, weight);
            let (s, _) = stand(&g);
            let at = |n: &str| s.joints[joint(n)];
            let (hip, knee, foot) = (at("l_upleg"), at("l_lowleg"), at("l_foot"));
            let hand = at("l_wrist");
            let wide = (0..s.places.len())
                .filter(|i| (s.places[*i].y - hand.y).abs() < 0.03)
                .filter(|i| {
                    Frame::shipped().follows[*i].iter().all(|(j, w)| {
                        w < 0.1 || !JOINTS[j].0.contains("wrist") && !JOINTS[j].0.contains("arm")
                    })
                })
                .map(|i| s.places[i].x)
                .fold(0.0f32, f32::max);
            println!(
                "hip {:.1} cm before the ankle, knee {:.1}; ear {:.1} before the hip; wrist {:.1} out of a hip {:.1} wide",
                (hip.z - foot.z) * 100.0,
                (knee.z - foot.z) * 100.0,
                -hip.z * 100.0,
                hand.x * 100.0,
                wide * 100.0
            );
            // (On the X-rays, 6.2 and 2.4 on average; 4 or so on photographs of people who hold themselves well.)
            assert!((0.032..0.072).contains(&(hip.z - foot.z)));
            assert!((0.010..0.036).contains(&(knee.z - foot.z)));
            // (The middle of an ear is within a centimetre of nought in the frame of a head.)
            assert!(hip.z.abs() < 0.020, "{hip}");
            // (From the middle of a wrist to a hip: half a hand, the finger's breadth that keeps it out of the thigh, and an elbow that leaves an arm fifteen degrees out.)
            assert!(hand.x - wide < 0.100, "{} {wide}", hand.x);
        }
    }

    /// Who stands tall has a back that is bent by ten degrees less, and the head where it was.
    #[test]
    fn a_back_that_stands_tall_is_straighter_and_the_head_stays() {
        let back = |tall: f32| {
            let mut g = Genes::drawn(3, -1.0, 26.0, 0.3);
            g.build.tall = tall;
            let (s, _) = stand(&g);
            // (Its line, between the shoulder blades and down to the loins: the furthest back of what is near the middle, a centimetre at a time; and which way it goes, in degrees.)
            let line: Vec<(f32, f32)> = (0..60)
                .filter_map(|k| {
                    let y = s.joints[0].y - 0.02 + 0.01 * k as f32;
                    let z = (0..s.places.len())
                        .map(|i| s.places[i])
                        .filter(|q| (q.y - y).abs() < 0.012 && q.x.abs() < 0.020)
                        .map(|q| q.z)
                        .fold(f32::MAX, f32::min);
                    (z < 0.0).then_some((y, z))
                })
                .collect();
            let way = |k: usize| {
                let (a, b) = (line[k - 4], line[k + 4]);
                ((b.1 - a.1) / (b.0 - a.0)).atan().to_degrees()
            };
            let all: Vec<f32> = (4..line.len() - 4).map(way).collect();
            // (Backwards at the most over the loins; forwards at the most over that.)
            let (low, least) = all
                .iter()
                .enumerate()
                .take(35)
                .min_by(|a, b| a.1.total_cmp(b.1))
                .unwrap();
            let most = all[low..].iter().copied().fold(f32::MIN, f32::max);
            println!("{tall}: bent by {:.1} over the ribs", most - least);
            (most - least, s.joints[joint("head")])
        };
        let ((plain, was), (tall, is)) = (back(0.0), back(1.0));
        assert!(tall < plain - 5.0, "{plain} {tall}");
        assert!(was.distance(is) < 0.012, "{was} {is}");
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
