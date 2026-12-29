//! What lies under trees: a piece of the ground of a wood, that goes on in itself at its four sides.
//!
//! Nothing of it is painted. Leaves and needles come down one after the other, and each comes to rest on what lies there: at the tilt at which its middle can get
//! no lower, that is on three points that have its middle between them. Then it goes limp, as wet leaves do. Their height is what the light sees, what the ground
//! is moved by, and what its colour comes from.

use crate::Dice;
use crate::leaf::Picture;
use glam::{Vec2, Vec3};
use std::f32::consts::TAU;

/// `side` by `side` places, `across` metres from one side to the other.
pub struct Floor {
    pub side: usize,
    pub across: f32,
    /// How high it is there, in metres. 0 is the lowest.
    pub rise: Vec<f32>,
    /// How pale what lies there is, from 0 to 1, with the shade that it is in.
    pub tone: Vec<f32>,
    /// How many came down.
    pub fallen: usize,
    /// Which one covers a place, and how high it is there: for one that has two parts in a place.
    last: Vec<(u32, f32)>,
}

/// A place that a thing covers: from its middle, along it and across, in metres; how far that is over its plane; its tone.
#[derive(Clone, Copy)]
struct Part {
    at: Vec2,
    over: f32,
    tone: f32,
}

/// Where between `-most` and `most` something that has one hollow is lowest, and how low.
fn lowest(most: f32, times: usize, of: impl Fn(f32) -> f32) -> (f32, f32) {
    const PART: f32 = 0.618_034;
    let (mut a, mut b) = (-most, most);
    let (mut p, mut q) = (b - PART * (b - a), a + PART * (b - a));
    let (mut at_p, mut at_q) = (of(p), of(q));
    for _ in 0..times {
        if at_p < at_q {
            (b, q, at_q) = (q, p, at_p);
            p = b - PART * (b - a);
            at_p = of(p);
        } else {
            (a, p, at_p) = (p, q, at_q);
            q = a + PART * (b - a);
            at_q = of(q);
        }
    }
    if at_p < at_q { (p, at_p) } else { (q, at_q) }
}

/// How a thing lies that nothing holds: how high its middle is, and how much it goes up along and across. `on`: where its parts are, and how high it has to be there at least.
///
/// The highest of `need − tilt · at` is what its middle needs. That has one hollow only, whichever way it is turned, and there it lies.
fn rest(on: &[(Vec2, f32)], steep: f32) -> (f32, Vec2) {
    let need = |tilt: Vec2| {
        on.iter()
            .map(|(p, need)| need - tilt.dot(*p))
            .fold(f32::MIN, f32::max)
    };
    let across = |x: f32| lowest(steep, 13, |y| need(Vec2::new(x, y)));
    let (x, low) = lowest(steep, 13, |x| across(x).1);
    (low, Vec2::new(x, across(x).0))
}

impl Floor {
    fn soil(side: usize, across: f32, dice: &mut Dice) -> Floor {
        // Crumbs of earth, by waves that go on over the sides.
        let mut rise = vec![0.0f32; side * side];
        for k in 0..40 {
            let turn = dice.between(0.0, TAU);
            let long = 1.0 + 17.0 * (k as f32 / 39.0).powf(1.6);
            let (u, v) = ((long * turn.cos()).round(), (long * turn.sin()).round());
            let (phase, high) = (dice.between(0.0, TAU), 0.0042 / long.max(1.0).powf(0.85));
            for (c, r) in rise.iter_mut().enumerate() {
                let (x, y) = ((c % side) as f32, (c / side) as f32);
                *r += high * (TAU * (u * x + v * y) / side as f32 + phase).sin();
            }
        }
        Floor {
            side,
            across,
            tone: vec![0.12; side * side],
            rise,
            fallen: 0,
            last: vec![(u32::MAX, 0.0); side * side],
        }
    }

    /// Lets something come down there, turned so. `limp`: how much it gives way under its own weight, from 0 to 1. Says how it lies.
    fn fall(
        &mut self,
        middle: Vec2,
        turn: f32,
        parts: &[Part],
        thick: f32,
        limp: f32,
    ) -> (f32, Vec2) {
        let (s, c) = turn.sin_cos();
        let by = self.side as f32 / self.across;
        let cell = |p: Vec2| {
            let q = (middle + Vec2::new(c * p.x - s * p.y, s * p.x + c * p.y)) * by;
            let of = |v: f32| (v.floor() as i64).rem_euclid(self.side as i64) as usize;
            of(q.y) * self.side + of(q.x)
        };
        let cells: Vec<usize> = parts.iter().map(|p| cell(p.at)).collect();
        // Every one of a stick, and of a leaf as many as say how it lies.
        let every = (parts.len() / 220).max(1);
        let on: Vec<(Vec2, f32)> = (parts.iter().zip(&cells))
            .step_by(every)
            .map(|(p, &k)| (p.at, self.rise[k] - p.over))
            .collect();
        let (low, tilt) = rest(&on, 0.75);
        let own = self.fallen as u32;
        for (p, &k) in parts.iter().zip(&cells) {
            let y = low + tilt.dot(p.at) + p.over;
            let (whose, high) = &mut self.last[k];
            let under = if *whose == own { *high } else { self.rise[k] };
            let lies = under + (y - under).max(0.0) * (1.0 - limp) + thick;
            if *whose != own || lies > self.rise[k] {
                (*whose, *high) = (own, under);
                self.rise[k] = lies;
                self.tone[k] = p.tone;
            }
        }
        self.fallen += 1;
        (low, tilt)
    }

    /// What a winter of rain and snow does to it.
    fn settle(&mut self) {
        self.rise.iter_mut().for_each(|r| *r *= 0.62);
    }

    /// The shade that each place is in, from the heights around it, goes into its tone; and the lowest is put at 0.
    fn done(mut self) -> Floor {
        let side = self.side;
        let by = self.across / side as f32;
        let mut open = vec![1.0f32; side * side];
        for (c, o) in open.iter_mut().enumerate() {
            let (x, y) = (c % side, c / side);
            let mut shut = 0.0;
            for k in 0..12 {
                let (s, co) = (TAU * k as f32 / 12.0).sin_cos();
                let mut up = 0.0f32;
                for far in [1.5f32, 3.0, 6.0, 11.0, 18.0] {
                    let i = (x as f32 + co * far).round() as i64;
                    let j = (y as f32 + s * far).round() as i64;
                    let of = |v: i64| v.rem_euclid(side as i64) as usize;
                    let more = self.rise[of(j) * side + of(i)] - self.rise[c];
                    up = up.max(more / (far * by));
                }
                shut += up / (1.0 + up * up).sqrt() / 12.0;
            }
            *o = 1.0 - shut;
        }
        for (t, o) in self.tone.iter_mut().zip(&open) {
            *t *= (o * o * 1.15).min(1.0);
        }
        let low = self.rise.iter().copied().fold(f32::MAX, f32::min);
        self.rise.iter_mut().for_each(|r| *r -= low);
        self
    }

    /// Which way each place looks: how much it goes up along the two sides.
    pub fn lean(&self, k: usize) -> [f32; 2] {
        let (n, x, y) = (self.side, k % self.side, k / self.side);
        let by = 0.5 * n as f32 / self.across;
        [
            (self.rise[y * n + (x + n - 1) % n] - self.rise[y * n + (x + 1) % n]) * by,
            (self.rise[(y + n - 1) % n * n + x] - self.rise[(y + 1) % n * n + x]) * by,
        ]
    }
}

/// A bit of a stick, or a needle: bent a little.
fn stick(long: f32, wide: f32, bent: f32, tone: f32, texel: f32) -> Vec<Part> {
    let (n, m) = (
        ((long / texel).ceil() as usize).max(2),
        ((wide / texel).round() as usize).max(1),
    );
    (0..n * m)
        .map(|k| {
            let (t, s) = (
                ((k / m) as f32 + 0.5) / n as f32 * 2.0 - 1.0,
                ((k % m) as f32 + 0.5) / m as f32 * 2.0 - 1.0,
            );
            let round = (1.0 - s * s).max(0.0).sqrt();
            Part {
                at: Vec2::new(
                    0.5 * long * t,
                    0.5 * wide * s + bent * long * (t * t - 0.33),
                ),
                over: 0.5 * wide * round,
                tone: tone * (0.72 + 0.28 * round),
            }
        })
        .collect()
}

/// Under beeches: the leaves of some autumns, and the twigs that came down with them.
pub fn leaves(pictures: &[Picture], side: usize, across: f32, seed: u64) -> Floor {
    let mut dice = Dice::new(seed);
    let mut floor = Floor::soil(side, across, &mut dice);
    let texel = across / side as f32;
    let many = (across * across * 2300.0) as usize;
    for k in 0..many {
        if k % (many / 6) == many / 6 - 1 && k < many * 5 / 6 {
            floor.settle();
        }
        let middle = Vec2::new(dice.draw(), dice.draw()) * across;
        let turn = dice.between(0.0, TAU);
        let late = k as f32 / many as f32;
        if dice.draw() < 0.035 {
            let (long, wide) = (dice.between(0.03, 0.17), dice.between(0.0016, 0.0042));
            let tone = dice.between(0.20, 0.42);
            let bent = 0.09 * dice.sign();
            floor.fall(
                middle,
                turn,
                &stick(long, wide, bent, tone, 0.7 * texel),
                0.0006,
                0.1,
            );
            continue;
        }
        let picture = &pictures[k % pictures.len()];
        let long = dice.between(0.052, 0.092);
        let wide = long * dice.between(0.27, 0.33);
        // It has dried from above: its edges come up, one more than the other, and so does its tip. The last are the driest.
        let dry = 0.35 + 0.65 * late;
        let roll = dry * (0.06 + 0.34 * dice.draw().powi(2));
        let curl = dry * (0.02 + 0.26 * dice.draw().powi(2));
        let (skew, twist) = (0.6 * dice.sign(), 0.10 * dice.sign());
        let over = if dice.draw() < 0.45 { -1.0 } else { 1.0 };
        let own = (0.20 + 0.80 * dice.draw().powf(1.3)) * (0.55 + 0.45 * late);
        let spot = (dice.between(0.0, TAU), dice.between(5.0, 12.0));
        let (n, m) = (
            (long / (0.66 * texel)) as usize,
            (2.0 * wide / (0.66 * texel)) as usize,
        );
        let mut parts = Vec::with_capacity(n * m);
        for i in 0..n * m {
            let t = ((i / m) as f32 + 0.5) / n as f32;
            let x = ((i % m) as f32 + 0.5) / m as f32 * 2.0 - 1.0;
            let q = picture.at(x, t);
            if picture.cover[q] < 0.5 {
                continue;
            }
            let s = 2.0 * t - 1.0;
            let bend = 0.5 * roll * x.abs() * (1.0 + skew * x) + curl * s * s + twist * x * s;
            let bulge = 0.001 * picture.rise[q] * long / 0.075;
            let stain = (spot.1 * x + spot.0).sin() * (1.7 * spot.1 * t + 2.0 * spot.0).cos();
            parts.push(Part {
                at: Vec2::new(0.5 * long * s, x * wide * (1.0 - 0.3 * roll)),
                over: over * (bend * long + bulge),
                tone: (own * (1.0 + 0.09 * stain) + 0.10 * picture.vein[q].min(1.0)
                    - 0.10 * (1.0 - picture.cover[q].min(1.0)))
                .clamp(0.05, 1.0),
            });
        }
        floor.fall(middle, turn, &parts, 0.0003, dice.between(0.25, 0.7));
    }
    floor.done()
}

/// Under spruces and pines: needles, bits of bark and dead twigs.
pub fn needles(side: usize, across: f32, seed: u64) -> Floor {
    let mut dice = Dice::new(seed);
    let mut floor = Floor::soil(side, across, &mut dice);
    let texel = across / side as f32;
    let many = (across * across * 150_000.0) as usize;
    for k in 0..many {
        if k % (many / 6) == many / 6 - 1 && k < many * 5 / 6 {
            floor.settle();
        }
        let middle = Vec2::new(dice.draw(), dice.draw()) * across;
        let turn = dice.between(0.0, TAU);
        let late = 0.7 + 0.3 * k as f32 / many as f32;
        let (pick, bent) = (dice.draw(), dice.sign());
        let parts = if pick < 0.0012 {
            let (long, wide) = (dice.between(0.03, 0.16), dice.between(0.002, 0.005));
            stick(
                long,
                wide,
                0.07 * bent,
                dice.between(0.22, 0.42),
                0.7 * texel,
            )
        } else if pick < 0.012 {
            // A plate of bark.
            let (long, wide) = (dice.between(0.008, 0.024), dice.between(0.006, 0.013));
            let mut plate = stick(long, wide, 0.0, dice.between(0.30, 0.62), 0.7 * texel);
            plate.iter_mut().for_each(|p| p.over *= 0.18);
            plate
        } else if pick < 0.16 {
            // Two of a pine, out of one foot.
            let (long, tone) = (dice.between(0.040, 0.058), late * dice.between(0.45, 0.95));
            let mut two = stick(long, 0.0012, 0.05 * bent, tone, 0.8 * texel);
            let (s, c) = dice.between(0.10, 0.5).sin_cos();
            let foot = Vec2::new(-0.5 * long, 0.0);
            for i in 0..two.len() {
                let (p, q) = (two[i], two[i].at - foot);
                two.push(Part {
                    at: foot + Vec2::new(c * q.x - s * q.y, s * q.x + c * q.y),
                    ..p
                });
            }
            two
        } else {
            let tone = late * dice.between(0.30, 0.88);
            stick(
                dice.between(0.010, 0.018),
                0.0011,
                0.05 * bent,
                tone,
                0.8 * texel,
            )
        };
        floor.fall(middle, turn, &parts, 0.0002, 0.35);
    }
    floor.done()
}

/// Moss, as it grows on damp ground, on the feet of trees and on stones: a pile of shoots like small feathers, each year's over the last's.
pub fn moss(side: usize, across: f32, seed: u64) -> Floor {
    let mut dice = Dice::new(seed);
    let mut floor = Floor::soil(side, across, &mut dice);
    // It grows into cushions.
    floor.rise.iter_mut().for_each(|r| *r *= 1.9);
    let texel = across / side as f32;
    let many = (across * across * 95_000.0) as usize;
    for k in 0..many {
        if k % (many / 6) == many / 6 - 1 && k < many * 5 / 6 {
            floor.settle();
        }
        let middle = Vec2::new(dice.draw(), dice.draw()) * across;
        let turn = dice.between(0.0, TAU);
        let late = k as f32 / many as f32;
        let (long, bent) = (dice.between(0.010, 0.024), 0.16 * dice.sign());
        let wide = long * dice.between(0.13, 0.20);
        let own = (0.45 + 0.55 * late) * dice.between(0.62, 1.0);
        let twigs = dice.between(5.0, 8.0);
        let (n, m) = (
            (long / (0.66 * texel)).ceil() as usize,
            ((2.0 * wide / (0.66 * texel)).ceil() as usize).max(3),
        );
        let parts: Vec<Part> = (0..n * m)
            .filter_map(|c| {
                let t = ((c / m) as f32 + 0.5) / n as f32;
                let x = ((c % m) as f32 + 0.5) / m as f32 * 2.0 - 1.0;
                // Its side shoots get shorter to the tip, and stand off it one after the other.
                let edge = (1.0 - t).powf(0.7) * (0.35 + 0.65 * (t * 3.0).min(1.0));
                let comb = (TAU * (twigs * t - 0.8 * x.abs())).sin();
                (x.abs() < edge * (0.86 + 0.14 * comb)).then(|| {
                    let s = 2.0 * t - 1.0;
                    Part {
                        at: Vec2::new(0.5 * long * s, x * wide + bent * long * (s * s - 0.33)),
                        over: 0.10 * long * s + 0.0011 * (1.0 - x * x) + 0.0003 * comb,
                        // Green in the light, and brown underneath. This year's tips are pale.
                        tone: own * (0.42 + 0.45 * t + 0.13 * comb),
                    }
                })
            })
            .collect();
        if !parts.is_empty() {
            floor.fall(middle, turn, &parts, 0.0002, 0.45);
        }
    }
    floor.done()
}

/// The colour of what lies there, for its tone: wet and dark, then copper, then dry and pale; and moss.
pub const DEAD: [[[f32; 3]; 3]; 3] = [
    [
        [0.040, 0.030, 0.022],
        [0.180, 0.112, 0.062],
        [0.375, 0.278, 0.180],
    ],
    [
        [0.038, 0.028, 0.021],
        [0.165, 0.100, 0.058],
        [0.300, 0.205, 0.125],
    ],
    [
        [0.014, 0.017, 0.007],
        [0.062, 0.088, 0.018],
        [0.175, 0.205, 0.045],
    ],
];
pub fn colour(kind: usize, tone: f32) -> [f32; 3] {
    let [a, b, c] = DEAD[kind].map(Vec3::from);
    if tone < 0.5 {
        a.lerp(b, 2.0 * tone)
    } else {
        b.lerp(c, 2.0 * tone - 1.0)
    }
    .to_array()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn what_comes_down_lies_on_three_points() {
        let mut dice = Dice::new(5);
        for _ in 0..60 {
            let on: Vec<(Vec2, f32)> = (0..90)
                .map(|_| {
                    let p = Vec2::new(dice.sign(), dice.sign()) * 0.04;
                    (p, 0.004 * dice.draw() + 0.1 * p.x * dice.sign())
                })
                .collect();
            let (low, tilt) = rest(&on, 0.75);
            let gap = |p: &(Vec2, f32)| low + tilt.dot(p.0) - p.1;
            // It is in nothing, and it could not lie lower whichever way it is turned from there.
            assert!(on.iter().all(|p| gap(p) > -1e-6));
            for k in 0..12 {
                let more = Vec2::from_angle(TAU * k as f32 / 12.0) * 0.02;
                let other =
                    (on.iter().map(|p| p.1 - (tilt + more).dot(p.0))).fold(f32::MIN, f32::max);
                assert!(other > low - 1e-4, "{other} {low}");
            }
        }
    }

    #[test]
    fn it_covers_the_ground_and_goes_on_over_its_sides() {
        let kinds: Vec<Picture> = crate::twig::leaves()
            .iter()
            .map(|l| l.picture(64, 128))
            .collect();
        for floor in [
            leaves(&kinds, 128, 0.3, 1),
            needles(128, 0.15, 2),
            moss(128, 0.15, 3),
        ] {
            let n = floor.side;
            // Of the soil itself nothing is seen any more.
            assert!(floor.fallen > 100);
            let mean = floor.rise.iter().sum::<f32>() / (n * n) as f32;
            assert!((0.004..0.05).contains(&mean), "{mean}");
            // From the last column to the first it is as steep as anywhere else.
            let step = |x: usize| {
                (0..n)
                    .map(|y| (floor.rise[y * n + (x + 1) % n] - floor.rise[y * n + x]).abs())
                    .sum::<f32>()
            };
            let all: f32 = (0..n).map(step).sum::<f32>() / n as f32;
            assert!(step(n - 1) < 2.0 * all);
        }
    }
}
