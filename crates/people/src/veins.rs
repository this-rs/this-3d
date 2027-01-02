//! The veins that are seen under a skin: those that bring the blood back from the hands, the arms and the feet, just over the muscles. They are where anatomy has them — the net on the back of
//! a hand, that drains between the knuckles into an arch, and from there up both sides of a wrist; the cephalic vein on the side of the thumb, the basilic one on the other, the median ones
//! inside the forearm, and what joins them over the fold of the elbow; the arch over a foot and the great saphenous vein before the inner ankle — and no two people have the same.
//! Each is a line over the skin of the ordinary body: whoever is made carries it.

use crate::frame::{Frame, joint};
use crate::genes::Dice;
use crate::noise::cloud;
use crate::rays::Tree;
use glam::{IVec3, Vec3};
use std::collections::HashMap;

/// A length of one: from here to there, how wide it is on each side, how much it shows.
struct Length {
    from: Vec3,
    to: Vec3,
    wide: f32,
    shows: [f32; 2],
}
pub struct Veins {
    all: Vec<Length>,
    near: HashMap<IVec3, Vec<u32>>,
}
const CELL: f32 = 0.012;

/// A line that a vein follows: places on a chart (along a limb, then around it in degrees or across it), and how much it shows at each.
type Way = Vec<[f32; 3]>;

/// Through all of them, in a round way (Catmull and Rom), so many times finer.
fn round(way: &[[f32; 3]], fine: usize) -> Way {
    let at = |i: isize| way[i.clamp(0, way.len() as isize - 1) as usize];
    let mut out = Vec::new();
    for i in 0..way.len() as isize - 1 {
        let [a, b, c, d] = [at(i - 1), at(i), at(i + 1), at(i + 2)];
        for s in 0..fine {
            let t = s as f32 / fine as f32;
            out.push(std::array::from_fn(|k| {
                0.5 * (2.0 * b[k]
                    + (c[k] - a[k]) * t
                    + (2.0 * a[k] - 5.0 * b[k] + 4.0 * c[k] - d[k]) * t * t
                    + (3.0 * b[k] - a[k] - 3.0 * c[k] + d[k]) * t * t * t)
            }));
        }
    }
    out.push(way[way.len() - 1]);
    out
}

impl Veins {
    pub fn of(seed: u64) -> Self {
        let f = Frame::shipped();
        let skin = Tree::new(
            f.triangles
                .iter()
                .map(|t| t.map(|i| f.mean[i as usize]))
                .collect(),
        );
        let mut me = Self {
            all: Vec::new(),
            near: HashMap::new(),
        };
        let mut d = Dice(seed ^ 0x5EED_B100D);
        for (side, s) in [("l_", 1.0f32), ("r_", -1.0)] {
            me.arm(&skin, side, s, &mut d);
            me.foot(&skin, side, s, &mut d);
        }
        for (k, l) in me.all.iter().enumerate() {
            let far = Vec3::splat(4.0 * l.wide);
            let (a, b) = (
                ((l.from.min(l.to) - far) / CELL).floor().as_ivec3(),
                ((l.from.max(l.to) + far) / CELL).floor().as_ivec3(),
            );
            for x in a.x..=b.x {
                for y in a.y..=b.y {
                    for z in a.z..=b.z {
                        me.near
                            .entry(IVec3::new(x, y, z))
                            .or_default()
                            .push(k as u32);
                    }
                }
            }
        }
        me
    }
    /// How much a vein raises the skin at a place of the ordinary body (1: all of a large one), and how much of it is seen through (wider, softer).
    pub fn at(&self, p: Vec3) -> [f32; 2] {
        let Some(near) = self.near.get(&(p / CELL).floor().as_ivec3()) else {
            return [0.0; 2];
        };
        let (mut high, mut blue) = (0.0f32, 0.0f32);
        for k in near {
            let l = &self.all[*k as usize];
            let e = l.to - l.from;
            let t = ((p - l.from).dot(e) / e.length_squared().max(1e-12)).clamp(0.0, 1.0);
            let far = p.distance(l.from + e * t) / (1.25 * l.wide);
            let shows = l.shows[0] + (l.shows[1] - l.shows[0]) * t;
            // (Those that are larger stand higher.)
            let size = (l.wide / 0.0019).clamp(0.35, 1.2);
            high = high.max(shows * size * (-far * far).exp());
            blue = blue.max(shows * size.sqrt() * (-(far / 1.35).powi(2)).exp());
        }
        [high, blue]
    }
    /// A line of places, none of which is far from the one before.
    fn put(&mut self, places: &[Option<(Vec3, f32)>], wide: f32, own: u32) {
        // (None goes straight: it wanders by a millimetre or two.)
        let told: Vec<Option<(Vec3, f32)>> = places
            .iter()
            .map(|p| {
                p.map(|(q, s)| {
                    let by = |k: u32| cloud(q, 0.017, own + k) + 0.5 * cloud(q, 0.007, own + 7 + k);
                    (q + Vec3::new(by(0), by(1), by(2)) * 0.0019, s)
                })
            })
            .collect();
        for w in told.windows(2) {
            if let [Some((a, x)), Some((b, y))] = w
                && a.distance(*b) < 0.025
            {
                self.all.push(Length {
                    from: *a,
                    to: *b,
                    wide,
                    shows: [*x, *y],
                });
            }
        }
    }

    fn arm(&mut self, skin: &Tree, side: &str, s: f32, d: &mut Dice) {
        let f = Frame::shipped();
        let at = |n: &str| f.joints[joint(&format!("{side}{n}"))];
        let (shoulder, elbow, wrist) = (at("uparm"), at("lowarm"), at("wrist"));
        let knuckles = ["index1", "middle1", "ring1", "pinky1"].map(at);
        let along = (knuckles[1] - wrist).normalize();
        let first = {
            let v = knuckles[0] - knuckles[3];
            (v - along * v.dot(along)).normalize()
        };
        let back = {
            let n = along.cross(first);
            if n.y > 0.0 { n } else { -n }
        };
        let own = 7000 + if s > 0.0 { 0 } else { 100 };
        // From the bone out to the skin, less a little.
        let out = |from: Vec3, way: Vec3, far: f32| -> Option<Vec3> {
            skin.hit(from, way, far).map(|l| from + way * l)
        };
        // A forearm, from the elbow (0) to the wrist (1), around it from the middle of its back towards the thumb. Held out palm down its two bones are crossed: at the elbow, what is
        // its back looks behind, a quarter of a turn from that of the hand.
        let way = (wrist - elbow).normalize();
        let flat = |v: Vec3| (v - way * v.dot(way)).normalize();
        let (up, thumb) = (flat(back), flat(first));
        let forearm = |t: f32, turn: f32| -> Option<Vec3> {
            let a = (turn - 90.0 * (1.0 - t).clamp(0.0, 1.0)).to_radians();
            out(elbow.lerp(wrist, t), up * a.cos() + thumb * a.sin(), 0.09)
        };
        // An upper arm, from the elbow (0) up: around it from the front towards the outside.
        let way = (shoulder - elbow).normalize();
        let flat = |v: Vec3| (v - way * v.dot(way)).normalize();
        let (front, high) = (flat(Vec3::Z), flat(Vec3::Y));
        let upper = |t: f32, turn: f32| -> Option<Vec3> {
            let a = turn.to_radians();
            out(
                elbow.lerp(shoulder, t),
                front * a.cos() + high * a.sin(),
                0.11,
            )
        };
        // The back of a hand: from the wrist (0) to the knuckles (1), across from the first finger (0) to the last (3).
        let hand = |t: f32, across: f32| -> Option<Vec3> {
            let k = across.clamp(0.0, 2.999);
            let i = k as usize;
            let end =
                knuckles[i].lerp(knuckles[i + 1], k - i as f32) + first * 0.018 * (k - across);
            let start = wrist + first * (0.013 - 0.0095 * across);
            out(start.lerp(end, t) - back * 0.004, back, 0.05)
        };
        let mut j = |much: f32| d.both() * much;
        // What drains between the knuckles, the arch, and what goes up from it.
        let arch = [
            [0.63 + j(0.05), 0.40 + j(0.15), 0.9],
            [0.53 + j(0.05), 1.05 + j(0.15), 1.0],
            [0.52 + j(0.05), 1.75 + j(0.15), 1.0],
            [0.62 + j(0.05), 2.55 + j(0.15), 0.9],
        ];
        let hands: Vec<(Way, f32)> = vec![
            (arch.to_vec(), 0.0015),
            (
                vec![[1.02, 0.5, 0.2], [0.84, 0.5 + j(0.12), 0.8], arch[0]],
                0.0013,
            ),
            (
                vec![
                    [1.02, 1.5, 0.3],
                    [0.82, 1.45 + j(0.2), 0.9],
                    [0.525, 1.35, 1.0],
                ],
                0.0014,
            ),
            (
                vec![[1.02, 2.5, 0.2], [0.84, 2.55 + j(0.12), 0.8], arch[3]],
                0.0013,
            ),
            // (Up the side of the thumb, and up the other.)
            (
                vec![
                    arch[0],
                    [0.42, -0.05 + j(0.2), 1.0],
                    [0.20, -0.45 + j(0.15), 1.0],
                    [0.0, -0.55, 1.0],
                    [-0.16, -0.60, 1.0],
                ],
                0.0018,
            ),
            (
                vec![
                    arch[3],
                    [0.38, 2.85 + j(0.15), 1.0],
                    [0.14, 3.0 + j(0.15), 0.9],
                    [-0.10, 3.1, 0.8],
                ],
                0.0016,
            ),
            // (One in the middle, that not everyone has.)
            (
                vec![
                    [0.525, 1.45, 0.9],
                    [0.34, 1.7 + j(0.3), 0.8 + j(0.3)],
                    [0.12, 1.35 + j(0.3), 0.7 + j(0.3)],
                    [-0.12, 1.0, 0.6],
                ],
                0.0013,
            ),
            // (And small ones, that go from one to the other.)
            (
                vec![
                    [0.40, 2.8, 0.7],
                    [0.30, 2.2 + j(0.3), 0.6],
                    [0.24, 1.55, 0.6],
                ],
                0.0009,
            ),
            (
                vec![
                    [0.34, 0.1, 0.7],
                    [0.44, 0.7 + j(0.2), 0.6],
                    [0.38, 1.6, 0.5],
                ],
                0.0009,
            ),
        ];
        for (k, (w, wide)) in hands.iter().enumerate() {
            let on: Vec<_> = round(w, 6)
                .iter()
                .map(|p| hand(p[0], p[1]).map(|q| (q, p[2])))
                .collect();
            self.put(&on, *wide, own + 10 * k as u32);
        }
        let (c, b, m) = (j(8.0), j(8.0), j(10.0));
        let cephalic = |t: f32| 70.0 + 78.0 * (1.0 - t).powf(0.8) + c;
        let basilic = |t: f32| -50.0 - 100.0 * (1.0 - t).powf(0.85) + b;
        let median = |t: f32| 178.0 + 9.0 * (7.0 * t).sin() + m;
        let cross = [
            0.60 + j(0.05),
            0.46 + j(0.05),
            0.66 + j(0.05),
            0.50 + j(0.05),
        ];
        let line = |from: f32, to: f32, of: &dyn Fn(f32) -> f32, shows: [f32; 2]| -> Way {
            (0..=10)
                .map(|k| {
                    let x = k as f32 / 10.0;
                    let t = from + (to - from) * x;
                    [t, of(t), shows[0] + (shows[1] - shows[0]) * x]
                })
                .collect()
        };
        let arms: Vec<(Way, f32)> = vec![
            (line(0.98, 0.0, &cephalic, [1.0, 0.9]), 0.0020),
            (line(0.98, 0.0, &basilic, [0.75, 0.75]), 0.0018),
            (line(0.94, 0.12, &median, [0.55, 0.65]), 0.0014),
            // (Over the fold of the elbow, aslant: the one that blood is taken from.)
            (
                vec![
                    [0.16, cephalic(0.16), 0.9],
                    [0.08, 172.0, 1.0],
                    [0.0, 192.0, 1.0],
                    [-0.05, 208.0, 0.8],
                ],
                0.0020,
            ),
            (vec![[0.12, median(0.12), 0.6], [0.06, 176.0, 0.8]], 0.0014),
            // (From the back of the wrist to the side of the thumb.)
            (
                vec![
                    [0.96, 12.0 + j(8.0), 0.8],
                    [0.76, 30.0 + j(8.0), 0.8],
                    [0.58, 62.0, 0.8],
                    [0.42, cephalic(0.42), 0.9],
                ],
                0.0015,
            ),
            (
                vec![
                    [0.92, -18.0, 0.7],
                    [0.72, -46.0 + j(8.0), 0.7],
                    [0.55, basilic(0.55), 0.8],
                ],
                0.0013,
            ),
            // (Those that join them inside.)
            (
                vec![
                    [cross[0], cephalic(cross[0]), 0.7],
                    [cross[0] - 0.05, 142.0 + j(8.0), 0.6],
                    [cross[1], median(cross[1]), 0.6],
                ],
                0.0011,
            ),
            (
                vec![
                    [cross[2], median(cross[2]), 0.5],
                    [cross[2] - 0.06, 205.0 + j(8.0), 0.6],
                    [cross[3], 360.0 + basilic(cross[3]), 0.6],
                ],
                0.0011,
            ),
            (
                vec![
                    [1.02, 160.0, 0.6],
                    [0.90, 150.0 + j(10.0), 0.6],
                    [0.80, median(0.80), 0.5],
                ],
                0.0010,
            ),
            (
                vec![
                    [0.30, cephalic(0.30), 0.6],
                    [0.24, 106.0 + j(8.0), 0.5],
                    [0.12, 96.0, 0.2],
                ],
                0.0011,
            ),
        ];
        for (k, (w, wide)) in arms.iter().enumerate() {
            let on: Vec<_> = round(w, 5)
                .iter()
                .map(|p| forearm(p[0], p[1]).map(|q| (q, p[2])))
                .collect();
            self.put(&on, *wide, own + 400 + 10 * k as u32);
        }
        // Along the outer edge of the biceps, up to the shoulder; and inside, until it dives.
        for (k, (w, wide)) in [
            (
                vec![
                    [-0.02, 58.0, 0.9],
                    [0.15, 50.0 + j(6.0), 1.0],
                    [0.40, 46.0 + j(6.0), 0.9],
                    [0.65, 40.0, 0.6],
                    [0.88, 30.0, 0.15],
                ],
                0.0020,
            ),
            (
                vec![
                    [-0.03, -38.0, 0.8],
                    [0.14, -58.0 + j(6.0), 0.8],
                    [0.32, -76.0, 0.5],
                    [0.45, -88.0, 0.0],
                ],
                0.0018,
            ),
            (
                vec![
                    [0.20, 49.0, 0.6],
                    [0.32, 20.0 + j(8.0), 0.5],
                    [0.50, 6.0 + j(8.0), 0.4],
                    [0.66, 12.0, 0.0],
                ],
                0.0012,
            ),
        ]
        .iter()
        .enumerate()
        {
            let on: Vec<_> = round(w, 7)
                .iter()
                .map(|p| upper(p[0], p[1]).map(|q| (q, p[2])))
                .collect();
            self.put(&on, *wide, own + 600 + 10 * k as u32);
        }
    }

    fn foot(&mut self, skin: &Tree, side: &str, s: f32, d: &mut Dice) {
        let f = Frame::shipped();
        let at = |n: &str| f.joints[joint(&format!("{side}{n}"))];
        let (knee, ankle, ball) = (at("lowleg"), at("foot"), at("ball"));
        let own = 8000 + if s > 0.0 { 0 } else { 100 };
        let mut j = |much: f32| d.both() * much;
        // The back of a foot: from the ankle (0) to the toes (1), across from the big one (0) to the last (3).
        let way = ((ball - ankle) * Vec3::new(1.0, 0.0, 1.0)).normalize();
        let aside = Vec3::new(way.z, 0.0, -way.x) * if way.z * s > 0.0 { 1.0 } else { -1.0 };
        let long = ((ball - ankle) * Vec3::new(1.0, 0.0, 1.0)).length();
        let on_foot = |t: f32, across: f32| -> Option<Vec3> {
            let wide = 0.055 + 0.030 * t;
            let from = Vec3::new(ankle.x, 0.0, ankle.z)
                + way * long * t
                + aside * (across / 3.0 - 0.45) * wide
                + Vec3::Y * 0.22;
            skin.hit(from, Vec3::NEG_Y, 0.24)
                .map(|l| from - Vec3::Y * l)
        };
        let arch = [
            [0.72 + j(0.05), 0.15, 0.9],
            [0.86 + j(0.04), 1.0 + j(0.2), 1.0],
            [0.83 + j(0.04), 2.0 + j(0.2), 1.0],
            [0.62 + j(0.05), 2.95, 0.9],
        ];
        let feet: Vec<(Way, f32)> = vec![
            (arch.to_vec(), 0.0016),
            (vec![[1.10, 0.75, 0.3], arch[1]], 0.0012),
            (vec![[1.10, 1.6, 0.3], [0.85, 1.55, 0.9]], 0.0012),
            (vec![[1.08, 2.4, 0.3], arch[2]], 0.0012),
            (
                vec![
                    arch[0],
                    [0.50, -0.05 + j(0.15), 1.0],
                    [0.28, 0.0 + j(0.15), 0.9],
                ],
                0.0019,
            ),
            (
                vec![
                    [0.85, 1.4, 0.8],
                    [0.60, 1.1 + j(0.3), 0.8],
                    [0.36, 1.3 + j(0.3), 0.7],
                    [0.18, 1.0, 0.4],
                ],
                0.0014,
            ),
            (
                vec![[0.60, 1.1, 0.6], [0.52, 0.5, 0.6], [0.44, 0.0, 0.7]],
                0.0010,
            ),
        ];
        for (k, (w, wide)) in feet.iter().enumerate() {
            let on: Vec<_> = round(w, 6)
                .iter()
                .map(|p| on_foot(p[0], p[1]).map(|q| (q, p[2])))
                .collect();
            self.put(&on, *wide, own + 10 * k as u32);
        }
        // The leg: from the ankle (0) to the knee (1), around it from its front towards the other leg.
        let up = (knee - ankle).normalize();
        let flat = |v: Vec3| (v - up * v.dot(up)).normalize();
        let (front, inner) = (flat(Vec3::Z), flat(Vec3::X * -s));
        for (k, (w, wide)) in [
            (
                vec![
                    [0.02, 40.0, 0.8],
                    [0.12, 66.0, 0.8],
                    [0.40, 84.0 + j(6.0), 0.5],
                    [0.75, 104.0 + j(6.0), 0.35],
                    [0.96, 122.0, 0.2],
                ],
                0.0018,
            ),
            (
                vec![
                    [0.30, 78.0, 0.4],
                    [0.42, 112.0 + j(8.0), 0.4],
                    [0.60, 138.0 + j(8.0), 0.25],
                ],
                0.0013,
            ),
        ]
        .iter()
        .enumerate()
        {
            let on: Vec<_> = round(w, 10)
                .iter()
                .map(|p| {
                    let a = p[1].to_radians();
                    let (from, to) = (ankle.lerp(knee, p[0]), front * a.cos() + inner * a.sin());
                    skin.hit(from, to, 0.12).map(|l| (from + to * l, p[2]))
                })
                .collect();
            self.put(&on, *wide, own + 200 + 10 * k as u32);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// They are on the skin, where they are looked for — inside an elbow, on the back of a hand and not in its palm —, and they are not the same on two people.
    #[test]
    fn veins_are_where_blood_is_taken_and_not_in_a_palm() {
        let f = Frame::shipped();
        let v = Veins::of(5);
        let far = |v: &Veins, p: Vec3, within: f32| {
            v.all
                .iter()
                .filter(|l| l.from.distance(p) < within)
                .map(|l| l.from.distance(l.to))
                .sum::<f32>()
        };
        for s in ["l_", "r_"] {
            let at = |n: &str| f.joints[joint(&format!("{s}{n}"))];
            let fold = at("lowarm") + Vec3::new(0.0, 0.0, 0.040);
            assert!(far(&v, fold, 0.045) > 0.06, "{s}: {}", far(&v, fold, 0.045));
            let (wrist, middle) = (at("wrist"), at("middle1"));
            let back = wrist.lerp(middle, 0.6) + Vec3::Y * 0.014;
            assert!(far(&v, back, 0.035) > 0.12, "{s}: {}", far(&v, back, 0.035));
            // (None is on the other side of a hand: under it as it lies, and it does not lie level.)
            let over = (middle - wrist).cross(at("index1") - at("pinky1"));
            let over = over.normalize() * over.y.signum();
            let under = v.all.iter().filter(|l| {
                let d = l.from - wrist.lerp(middle, 0.6);
                d.length() < 0.045 && d.dot(over) < -0.008
            });
            assert_eq!(under.count(), 0);
            assert!(far(&v, at("foot") + Vec3::new(0.0, -0.02, 0.08), 0.05) > 0.10);
        }
        // On the skin: a point of it is as near as its points are to one another.
        for l in &v.all {
            let near = f
                .mean
                .iter()
                .map(|q| q.distance_squared(l.from))
                .fold(f32::MAX, f32::min)
                .sqrt();
            assert!(near < 0.016, "{near} m off the skin at {}", l.from);
        }
        let other = Veins::of(6);
        let moved = v
            .all
            .iter()
            .zip(&other.all)
            .map(|(a, b)| a.from.distance(b.from))
            .sum::<f32>()
            / v.all.len() as f32;
        assert!(moved > 0.001, "{moved}");
    }
}
