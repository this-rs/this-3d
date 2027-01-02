//! An eye: a ball under the lids, with a cornea that stands out and an iris behind it — the engine looks for it there by bending the gaze —, and, at each point, what the
//! lids, the lashes and the brow bone hide of the outside. That is what is missing from the eyes that glow in the shade: they reflect a sky that they do not see.

use crate::genes::{Dice, Genes, lisse};
use crate::hair::Strand;
use crate::rays::{Tree, each, sky};
use crate::years::Years;
use glam::{Vec2, Vec3};

/// The radius of the cornea and of the ball, where they meet, and how far the cornea stands out (millimetres).
const CORNEA: f32 = 7.8;
pub const BALL: f32 = 12.0;
const APEX: f32 = 2.7;
/// From the front of the cornea to the point the eye turns about, in metres.
pub const DEEP: f32 = 0.013_15;

/// What the lipids of a cornea, a worn lens and a patch of the white give back.
const LIPIDS: Vec3 = Vec3::new(0.30, 0.30, 0.285);
const HAZE: Vec3 = Vec3::new(0.011, 0.010, 0.007);
const STAIN: Vec3 = Vec3::new(0.40, 0.29, 0.125);

/// An iris whose fibres have thinned: less of its colour, and paler where it was dark.
fn dulled(iris: Vec3, faded: f32) -> Vec3 {
    let grey = Vec3::splat(iris.dot(Vec3::new(0.21, 0.72, 0.07)));
    iris.lerp(grey, 0.45 * faded) * (1.0 - 0.10 * faded) + Vec3::new(0.010, 0.010, 0.009) * faded
}

/// The surface of the ball, in millimetres, from the plane where the cornea meets the white.
fn relief(r: f32) -> f32 {
    let cornea = (CORNEA * CORNEA - (r * r).min(60.0)).sqrt() - (CORNEA - APEX);
    let white = (BALL * BALL - (r * r).min(143.0)).sqrt() - (BALL * BALL - 5.9 * 5.9).sqrt();
    cornea + (white - cornea) * lisse(5.2, 6.6, r)
}

/// What the years did to an eye (`years::eye`): where it was open to the sun, where nothing moves, where light goes through it.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Life {
    /// The white, in light: it turns yellow, and grey.
    pub white: Vec3,
    /// How much the vessels that run over it show (0 to 1).
    pub vessels: f32,
    /// The pale ring that lipids draw in the edge of the cornea, above and below, then on its sides (0: none; 1: whole).
    pub ring: [f32; 2],
    /// How dark the edge of the iris is (0 to 1): it fades.
    pub rim: f32,
    /// How much the iris itself has: its fibres thin and lose their pigment, so that it is duller, greyer, and of one tone (0 to 1).
    pub faded: f32,
    /// How wide the pupil is, in the dark and in the light (its radius, in millimetres). It opens less and less.
    pub pupil: [f32; 2],
    /// How much light the lens gives back, that should go through.
    pub haze: f32,
    /// A yellow patch on the white, by the nose and by the temple.
    pub stain: [f32; 2],
    /// How far it has gone back in its orbit, whose fat goes and whose bone gives way (metres).
    pub sinks: f32,
    /// How much its lids have come down: the one above over it, the one below away from it (metres).
    pub lids: [f32; 2],
    /// How many of its lashes are left, how long they still grow, and how many have turned grey.
    pub lashes: [f32; 3],
}

impl Life {
    /// An eye that nothing happened to.
    pub const NEW: Self = Self {
        white: Vec3::new(0.40, 0.335, 0.30),
        vessels: 0.45,
        ring: [0.0; 2],
        rim: 0.82,
        faded: 0.0,
        pupil: [2.15, 1.35],
        haze: 0.0,
        stain: [0.0; 2],
        sinks: 0.0,
        lids: [0.0; 2],
        lashes: [1.0, 1.0, 0.0],
    };

    pub fn of(g: &Genes) -> Self {
        let (eye, head) = (Years::eye(g), Years::head(g));
        let on = |x: f32, y: f32| {
            eye.at(
                Vec3::new(x, y, (144.0 - x * x - y * y).max(0.0).sqrt()) * 0.001,
                0.0,
            )
            .worn()
        };
        let skin = |p: [f32; 3]| head.at(Vec3::from(p) * 0.01, 0.0).worn();
        let mut d = Dice(g.seed ^ 0xE1E5);
        let open = on(6.8, 3.0);
        // (One in five never has the ring, whatever their age; it comes sooner to dark people.)
        let rings = lisse(0.12, 0.45, d.one()) * (0.75 + 0.35 * d.one());
        let sooner = 0.18 * lisse(0.3, 0.8, g.melanin);
        let ring = |w: f32, from: f32| rings * lisse(from, from + 0.75, w + sooner);
        // (B. Winn and others, 1994: a pupil loses four hundredths of a millimetre a year in the shade, half as much in the sun.)
        let years = (g.age - 30.0).max(-12.0);
        let (above, below, around) = (
            skin([3.4, 4.75, 9.2]),
            skin([3.1, 2.25, 9.2]),
            skin([3.2, 4.3, 9.4]),
        );
        let lost = lisse(0.25, 1.35, around);
        Self {
            white: Self::NEW
                .white
                .lerp(Vec3::new(0.355, 0.285, 0.200), lisse(0.05, 1.25, open)),
            vessels: Self::NEW.vessels + 0.40 * lisse(0.2, 1.3, open),
            ring: [ring(on(0.0, 4.9), 0.50), ring(on(4.9, 0.0), 0.62)],
            rim: Self::NEW.rim * (1.0 - 0.45 * lisse(0.1, 1.2, on(3.4, 3.4))),
            faded: lisse(0.15, 1.30, on(3.4, 0.5)),
            pupil: [
                (Self::NEW.pupil[0] - 0.0185 * years).clamp(1.05, 2.5),
                (Self::NEW.pupil[1] - 0.0080 * years).clamp(0.85, 1.5),
            ],
            haze: lisse(0.45, 1.35, on(0.0, 0.0)),
            stain: [on(-7.5, 0.0), on(7.5, 0.0)].map(|w| d.within(0.4, 1.0) * lisse(0.45, 1.35, w)),
            sinks: 0.0018 * lisse(0.2, 1.3, around),
            lids: [
                0.0008 * lisse(0.3, 1.35, above),
                0.0007 * lisse(0.45, 1.35, below),
            ],
            lashes: [
                1.0 - 0.50 * lost,
                1.0 - 0.28 * lost,
                0.14 * g.hair.grey * lost,
            ],
        }
    }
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
    /// that turns pink towards the corners. What the lids hide is darker. (`side`: 1 on the left of a face, -1 on its right: where its temple is.)
    pub fn colours(&self, iris: Vec3, life: &Life, side: f32) -> Vec<Vec3> {
        let open = self.seen.iter().map(|s| s[3]).fold(1e-6, f32::max);
        let pupil = 0.5 * (life.pupil[0] + life.pupil[1]);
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
                let of_iris = dulled(iris, life.faded)
                    * (1.25 + (1.1 - 0.55 * life.faded) * (fibres - 0.5))
                    * (1.35 - 0.5 * lisse(2.6, 5.5, r))
                    * (1.0 - life.rim * lisse(4.5, 5.8, r));
                let deep = Vec3::splat(0.0015).lerp(HAZE, life.haze);
                let of_iris = deep.lerp(of_iris, lisse(pupil - 0.2, pupil + 0.2, r));
                // (The ring stands a little inside the edge, that stays clear.)
                let upright = lisse(0.35, 0.9, (q.y / r.max(1e-3)).abs());
                let ring = life.ring[1] + (life.ring[0] - life.ring[1]) * upright;
                let of_iris = of_iris.lerp(
                    LIPIDS,
                    0.46 * ring * lisse(4.65, 5.05, r) * lisse(5.55, 5.25, r),
                );
                let mut white = life.white.lerp(
                    Vec3::new(0.42, 0.24, 0.20),
                    (0.45 + 0.45 * life.vessels) * lisse(7.5, 11.0, r),
                );
                for (x, much) in [(-side, life.stain[0]), (side, life.stain[1])] {
                    let far = Vec2::new(q.x * x - 7.6, q.y) / Vec2::new(1.5, 1.7);
                    white = white.lerp(STAIN, 0.7 * much * (-far.length_squared()).exp());
                }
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
/// below, down). `life`: what is left of them.
pub fn lashes(
    rim: &[(Vec3, u32)],
    above: bool,
    side: f32,
    colour: Vec3,
    long: f32,
    life: &Life,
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
    let [left, grown, grey] = life.lashes;
    let long = long * grown;
    for _ in 0..(if above { 190.0 } else { 70.0 } * left) as usize {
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
            colour: if grey > 0.0 && dice.one() < grey {
                Vec3::new(0.40, 0.39, 0.37)
            } else {
                colour * (0.7 + 0.5 * dice.one())
            },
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
    fn an_eye_shows_how_long_it_has_seen() {
        let at = |age: f32, seed: u64| Life::of(&Genes::drawn(seed, -1.0, age, 0.1));
        let mean = |age: f32, f: &dyn Fn(&Life) -> f32| {
            (0..40).map(|s| f(&at(age, s))).sum::<f32>() / 40.0
        };
        // At twenty, as new.
        let young = at(20.0, 3);
        assert!(
            young.ring == [0.0; 2]
                && young.sinks == 0.0
                && young.haze == 0.0
                && young.lashes[0] == 1.0
        );
        let yellow = |l: &Life| l.white.z / l.white.x;
        assert!(mean(80.0, &yellow) < 0.9 * mean(25.0, &yellow));
        // Its pupil opens less: by some two millimetres across, between twenty and eighty, in the shade.
        let lost = 2.0 * (mean(20.0, &|l| l.pupil[0]) - mean(80.0, &|l| l.pupil[0]));
        assert!((1.5..3.0).contains(&lost), "{lost}");
        // The ring comes above and below before it is whole; most have it at eighty, and not all.
        assert!(mean(62.0, &|l| l.ring[0]) > 1.5 * mean(62.0, &|l| l.ring[1]));
        let ringed = (0..100).filter(|s| at(82.0, *s).ring[0] > 0.25).count();
        assert!((50..95).contains(&ringed), "{ringed} in a hundred");
        // The ring is a thread in the edge of the cornea, that lets the iris through: an eye has one iris, not a small one in a large one.
        let mut life = Life::NEW;
        let iris = Vec3::new(0.05, 0.025, 0.012);
        let ball = {
            let mut b = ball(Vec3::ZERO);
            b.seen = vec![[0.0, 0.0, 1.0, 1.0]; b.places.len()];
            b
        };
        let at = |life: &Life, from: f32, to: f32| {
            let c = ball.colours(iris, life, 1.0);
            let of: Vec<f32> = (0..c.len())
                .filter(|i| (from..to).contains(&(ball.plane[*i].length() * BALL)))
                .map(|i| c[i].dot(Vec3::new(0.21, 0.72, 0.07)))
                .collect();
            of.iter().sum::<f32>() / of.len() as f32
        };
        let (inner, edge) = (at(&life, 3.4, 4.6), at(&life, 4.85, 5.4));
        life.ring = [1.0, 1.0];
        assert!(
            (at(&life, 3.4, 4.6) / inner - 1.0).abs() < 0.01,
            "it stays off the iris"
        );
        let ringed = at(&life, 4.85, 5.4);
        assert!(
            ringed > 2.0 * edge && ringed < 0.5 * at(&life, 7.0, 9.0),
            "{edge} {ringed}"
        );
        // And the iris has the age of its eye: duller, of one tone.
        assert!(mean(25.0, &|l| l.faded) < 0.1 && mean(80.0, &|l| l.faded) > 0.6);
        // It goes back, one lid comes down and the other away.
        assert!(mean(80.0, &|l| l.sinks) > 0.001 && mean(80.0, &|l| l.lids[0]) > 0.0004);
        assert!(mean(80.0, &|l| l.lashes[0]) < 0.75);
    }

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
