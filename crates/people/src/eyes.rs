//! An eye: a ball under the lids, with a cornea that stands out and an iris behind it — the engine looks for it there by bending the gaze —, and, at each point, what the
//! lids, the lashes and the brow bone hide of the outside. That is what is missing from the eyes that glow in the shade: they reflect a sky that they do not see.

use crate::genes::{Dice, lisse};
use crate::hair::Strand;
use crate::rays::{Tree, each, sky};
use glam::{Vec2, Vec3};

/// The radius of the cornea and of the ball, where they meet, and how far the cornea stands out (millimetres).
const CORNEA: f32 = 7.8;
pub const BALL: f32 = 12.0;
const APEX: f32 = 2.7;
/// From the front of the cornea to the point the eye turns about, in metres.
pub const DEEP: f32 = 0.013_15;

/// The surface of the ball, in millimetres, from the plane where the cornea meets the white.
fn relief(r: f32) -> f32 {
    let cornea = (CORNEA * CORNEA - (r * r).min(60.0)).sqrt() - (CORNEA - APEX);
    let white = (BALL * BALL - (r * r).min(143.0)).sqrt() - (BALL * BALL - 5.9 * 5.9).sqrt();
    cornea + (white - cornea) * lisse(5.2, 6.6, r)
}

/// A ball: its points, turned outwards, and what each sees between the lids (`xyz`: whereto, on average; `w`: how much).
#[derive(Clone)]
pub struct Ball {
    pub places: Vec<Vec3>,
    pub normals: Vec<Vec3>,
    pub plane: Vec<Vec2>,
    pub seen: Vec<[f32; 4]>,
    pub indices: Vec<u32>,
}

/// The eye that turns about `centre`.
pub fn ball(centre: Vec3) -> Ball {
    ball_of(centre, 72, 44)
}

/// The same, cut in `turns` around and `rings` from its front.
pub fn ball_of(centre: Vec3, turns: u32, rings: u32) -> Ball {
    let front = |r: f32| centre.z + DEEP + (relief(r) - APEX) * 0.001;
    let mut b = Ball {
        places: vec![Vec3::new(centre.x, centre.y, front(0.0))],
        normals: vec![Vec3::Z],
        plane: vec![Vec2::ZERO],
        seen: Vec::new(),
        indices: Vec::new(),
    };
    for k in 1..=rings {
        let r = 11.4 * k as f32 / rings as f32;
        for i in 0..turns {
            let (s, c) = (i as f32 / turns as f32 * std::f32::consts::TAU).sin_cos();
            let q = Vec2::new(c, s) * r;
            let slope = (relief(r + 0.02) - relief(r - 0.02)) / 0.04;
            b.places
                .push((centre.truncate() + q * 0.001).extend(front(r)));
            b.normals
                .push(Vec3::new(-c * slope, -s * slope, 1.0).normalize());
            b.plane.push(q / BALL);
            let (here, next) = (
                1 + (k - 1) * turns + i,
                1 + (k - 1) * turns + (i + 1) % turns,
            );
            if k == 1 {
                b.indices.extend([0, here, next]);
            } else {
                b.indices
                    .extend([here - turns, here, next, here - turns, next, next - turns]);
            }
        }
    }
    // Behind its edge it goes on round, out of sight but for the corners of the lids, which open on it from the side.
    let last = b.places.len() as u32 - turns;
    for k in 1..=3u32 {
        let (s, c) = (0.32 - 0.36 * k as f32).sin_cos();
        for i in 0..turns {
            let (y, x) = (i as f32 / turns as f32 * std::f32::consts::TAU).sin_cos();
            let out = Vec3::new(x * c, y * c, s);
            b.places.push(centre + out * BALL * 0.001);
            b.normals.push(out);
            b.plane.push(Vec2::new(x, y) * 0.99);
            let (here, next) = (last + k * turns + i, last + k * turns + (i + 1) % turns);
            b.indices
                .extend([here - turns, here, next, here - turns, next, next - turns]);
        }
    }
    b
}

impl Ball {
    pub fn triangles(&self) -> impl Iterator<Item = [Vec3; 3]> + '_ {
        self.indices
            .as_chunks::<3>()
            .0
            .iter()
            .map(|t| [t[0], t[1], t[2]].map(|i| self.places[i as usize]))
    }
    /// The colour of each of its points, for a reader that does not look for the iris behind the cornea: the pupil, the iris with its fibres and its dark rim, the white
    /// that turns pink towards the corners. What the lids hide is darker.
    pub fn colours(&self, iris: Vec3) -> Vec<Vec3> {
        let open = self.seen.iter().map(|s| s[3]).fold(1e-6, f32::max);
        self.plane
            .iter()
            .zip(&self.seen)
            .map(|(p, seen)| {
                let q = *p * BALL;
                let r = q.length();
                let turn = q.y.atan2(q.x);
                let fibres = 0.5
                    + 0.25 * (turn * 23.0 + 3.0 * (turn * 7.0).sin()).sin()
                    + 0.25 * (turn * 41.0 + r * 1.7).sin();
                let of_iris = iris
                    * (0.7 + 1.1 * fibres)
                    * (1.35 - 0.5 * lisse(2.6, 5.5, r))
                    * (1.0 - 0.8 * lisse(4.5, 5.8, r));
                let of_iris = Vec3::splat(0.0015).lerp(of_iris, lisse(1.55, 1.95, r));
                let white = Vec3::new(0.40, 0.335, 0.30)
                    .lerp(Vec3::new(0.42, 0.24, 0.20), 0.65 * lisse(7.5, 11.0, r));
                of_iris.lerp(white, lisse(5.3, 6.3, r))
                    * (0.3 + 0.7 * lisse(0.05, 0.75, seen[3] / open))
            })
            .collect()
    }
    /// What the lids and the brow bone hide from each of its points.
    pub fn look(&mut self, face: &Tree) {
        self.seen = each(self.places.len(), |i| {
            let (v, to) = sky(face, self.places[i], self.normals[i], 220, 0.05, i as f32);
            [to.x, to.y, to.z, v]
        });
        // (A point hidden under a lid sees nothing, and its black would run over what shows of its triangles: it takes the word of the others.)
        // (And what a lid hides at rest, a gaze to the side uncovers: the corner of an eye that turns is no darker than the rest. What the lids do shade there, the engine sees.)
        let least = 0.3 * self.seen.iter().map(|s| s[3]).fold(0.0, f32::max);
        for _ in 0..18 {
            let mut s = vec![[0.0f32; 5]; self.seen.len()];
            for t in self.indices.as_chunks::<3>().0 {
                for k in 0..3 {
                    let (a, b) = (t[k] as usize, t[(k + 1) % 3] as usize);
                    for (a, b) in [(a, b), (b, a)] {
                        if self.seen[b][3] > least {
                            for (x, y) in s[a].iter_mut().zip(self.seen[b].iter().chain([&1.0])) {
                                *x += y;
                            }
                        }
                    }
                }
            }
            for (v, s) in self.seen.iter_mut().zip(s) {
                if v[3] <= least && s[4] > 0.0 {
                    *v = std::array::from_fn(|q| s[q] / s[4] * if q == 3 { 0.985 } else { 1.0 });
                }
            }
        }
    }
}

/// How far a point is inside the ball that turns about `centre` (positive: inside), in metres.
pub fn inside(centre: Vec3, p: Vec3) -> f32 {
    let d = p - centre;
    let r = d.x.hypot(d.y) * 1000.0;
    // (Past the cornea it is a plain ball.)
    if d.z <= 0.0 || r > 6.6 {
        return BALL * 0.001 - d.length();
    }
    ((relief(r) - APEX) * 0.001 + DEEP - d.z) * (1.0 - (r / BALL).powi(2)).sqrt()
}

/// The lashes of a lid: `rim`, its edge, from the nose to the temple, each point with a triangle of the skin that holds it. They leave forward and curl up (those
/// below, down).
pub fn lashes(
    rim: &[(Vec3, u32)],
    above: bool,
    side: f32,
    colour: Vec3,
    long: f32,
    dice: &mut Dice,
) -> Vec<Strand> {
    let mut v = Vec::new();
    if rim.len() < 4 {
        return v;
    }
    // (The points of the mesh zigzag along the edge of a lid; its lashes do not.)
    let mut rim = rim.to_vec();
    for _ in 0..30 {
        let a = rim.clone();
        for i in 1..rim.len() - 1 {
            rim[i].0 = a[i].0 * 0.5 + (a[i - 1].0 + a[i + 1].0) * 0.25;
        }
    }
    let whole: Vec<f32> = rim
        .windows(2)
        .scan(0.0, |s, w| {
            *s += w[0].0.distance(w[1].0);
            Some(*s)
        })
        .collect();
    let length = whole[whole.len() - 1];
    for _ in 0..if above { 190 } else { 70 } {
        let t = 0.09 + 0.87 * dice.one();
        let k = whole
            .iter()
            .position(|l| *l >= t * length)
            .unwrap_or(whole.len() - 1);
        let from = if k == 0 { 0.0 } else { whole[k - 1] };
        let f = ((t * length - from) / (whole[k] - from).max(1e-9)).clamp(0.0, 1.0);
        // (Two or three rows, on the thickness of the lid.)
        let root = rim[k].0.lerp(rim[k + 1].0, f)
            + Vec3::new(
                0.0,
                if above { 1.0 } else { -1.0 } * 0.000_3 * dice.one(),
                0.000_15,
            );
        let apart = side * (t - 0.35) * 0.9 + 0.3 * dice.both();
        let leaves = Vec3::new(apart * 0.7, if above { 0.42 } else { -0.45 }, 1.0).normalize();
        let ends = Vec3::new(apart, if above { 1.6 } else { -0.7 }, 0.7).normalize();
        let normal = (leaves - ends * leaves.dot(ends)).normalize_or(Vec3::Y);
        let far = if above { 0.0078 } else { 0.0040 } * long;
        v.push(Strand {
            root,
            normal,
            towards: leaves,
            length: far
                * (0.55 + 0.5 * (t * std::f32::consts::PI * 0.62).sin())
                * (0.55 + 0.6 * dice.one()),
            wide: if above { 0.000_11 } else { 0.000_05 },
            colour: colour * (0.7 + 0.5 * dice.one()),
            on: rim[k].1,
            kind: crate::hair::Kind::Lash,
        });
    }
    v
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_ball_is_smooth_and_its_cornea_stands_out() {
        let b = ball(Vec3::ZERO);
        assert!((relief(0.0) - APEX).abs() < 1e-3 && relief(5.9).abs() < 0.35);
        // Its triangles look outwards, those in front and those that go on round behind.
        assert!(
            b.triangles()
                .all(|[p, q, r]| (q - p).cross(r - p).dot(p + q + r) > 0.0)
        );
        assert!(
            (0..b.places.len())
                .filter(|i| b.places[*i].z > 0.004)
                .all(|i| b.normals[i].z > 0.2)
        );
        assert!((b.places[0].z - DEEP).abs() < 1e-6);
        assert!(
            inside(Vec3::ZERO, Vec3::Z * 0.0125) > 0.0
                && inside(Vec3::ZERO, Vec3::Z * 0.0135) < 0.0
        );
    }
}
