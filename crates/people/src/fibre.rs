//! What one hair is, along its length. Its tip is older than its root: a hair grows by a centimetre a month, and never mends. So a hair of twenty-five centimetres has had two summers at its
//! tip and none at its root, which is where all that varies along it comes from: the sun takes its pigments, water and combs lift its scales, and one that turned white last year is still
//! dark further down.
//!
//! Its colour is that of two pigments, a brown and a red, by what each takes of the light (S. Marschner and others, 2003; the way from there to a colour: M. Chiang and others, 2016). A
//! white hair has neither: nothing in it stops the light, which goes through, and comes out again from all of them.
//!
//! How fast the sun takes each pigment, and how much a worn scale changes the way it bends light, are orders of size, set by eye: no table of measures is behind them.

use crate::genes::{Dice, Genes, lisse};
use crate::hair::{Crown, dye};
use crate::noise::draw;
use glam::Vec3;

/// What each pigment takes of the red, the green and the blue.
const BROWN: Vec3 = Vec3::new(0.419, 0.697, 1.37);
const RED: Vec3 = Vec3::new(0.187, 0.4, 1.05);
/// From what one hair takes to what a head of them gives back.
const TAKES: f32 = 5.888;
/// What hair with no pigment gives back: horn is a little yellow.
pub const WHITE: Vec3 = Vec3::new(0.66, 0.645, 0.595);
/// How much a hair grows (metres a year).
pub const GROWS: f32 = 0.125;
/// How much horn bends light when it is new, and what a worn one has lost of that: its scales are lifted, and there is air under them.
pub const INDEX: f32 = 1.55;
const LOST: f32 = 0.075;

/// A hair, from its root to its tip.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Fibre {
    /// Its two pigments, as it was made.
    pub brown: f32,
    pub red: f32,
    /// What it gives back beside what these say (air in its core, dust, dye).
    rest: Vec3,
    /// How long (metres, from the root) it has grown without pigment.
    pub white: f32,
    /// How much sun it has in a year (0 to 1: all there is).
    pub sun: f32,
    /// How many of those it stands for have no pigment, where one is drawn for several (1: it is one, and `white` says it all).
    pub among: f32,
}

/// What a hair is at one place.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Shade {
    pub colour: Vec3,
    /// How much it bends light.
    pub index: f32,
    /// How worn its scales are (0 to 1): it shines less, and wider.
    pub worn: f32,
    /// How much of the light that comes in goes out on the other side (0 to 1).
    pub clear: f32,
}

/// What a head of such hair gives back.
fn gives(brown: f32, red: f32) -> Vec3 {
    let s = BROWN * brown + RED * red;
    (-TAKES * Vec3::new(s.x.sqrt(), s.y.sqrt(), s.z.sqrt())).exp()
}

impl Fibre {
    /// One that is of this colour where it is new.
    pub fn of(colour: Vec3) -> Self {
        // The pigments that say it best: two unknowns, three equations, none of them negative.
        let l = colour.max(Vec3::splat(1e-4)).min(Vec3::splat(0.98));
        let s = Vec3::new(l.x.ln(), l.y.ln(), l.z.ln()) / TAKES;
        let s = s * s;
        let (bb, br, rr) = (BROWN.dot(BROWN), BROWN.dot(RED), RED.dot(RED));
        let (b, r) = (BROWN.dot(s), RED.dot(s));
        let det = bb * rr - br * br;
        let (mut brown, mut red) = ((b * rr - r * br) / det, (r * bb - b * br) / det);
        if red < 0.0 {
            (brown, red) = ((b / bb).max(0.0), 0.0);
        } else if brown < 0.0 {
            (brown, red) = (0.0, (r / rr).max(0.0));
        }
        Self {
            brown,
            red,
            rest: colour / gives(brown, red),
            white: 0.0,
            sun: 0.0,
            among: 1.0,
        }
    }
    /// The same, that has made no pigment for so long (metres it has grown since).
    pub fn whitened(mut self, since: f32) -> Self {
        self.white = since;
        self
    }
    /// The same, drawn for several, of which so many have made none (0 to 1).
    pub fn among(mut self, share: f32) -> Self {
        self.among = share.clamp(0.0, 1.0);
        self
    }
    /// The same, that has had so much sun a year.
    pub fn tanned(mut self, sun: f32) -> Self {
        self.sun = sun.clamp(0.0, 1.0);
        self
    }

    /// What it is, so far from its root (metres).
    pub fn at(&self, from_root: f32) -> Shade {
        let years = from_root.max(0.0) / GROWS;
        let dose = self.sun * years;
        // (It stops making pigment over some weeks, not in a night.)
        let has = if self.white > 0.0 {
            crate::genes::lisse(self.white - 0.004, self.white + 0.004, from_root)
        } else {
            1.0
        };
        let worn = 1.0 - (-(0.24 * years + 0.55 * dose)).exp();
        // Those that have it, and those that do not.
        let (with, bare) = (self.pigmented(dose), (WHITE, 1.0));
        let share = self.among * (1.0 - has);
        // (Dark ones drink what white ones send them: a head that is a quarter white is much darker than a quarter of the way. By their square roots, which is between what the first of them
        // shows and what goes from one to the next.)
        let root = |c: Vec3| Vec3::new(c.x.sqrt(), c.y.sqrt(), c.z.sqrt());
        let mixed = root(with.0).lerp(root(bare.0), share);
        let (colour, clear) = (mixed * mixed, with.1 + (bare.1 - with.1) * share * share);
        Shade {
            // (Where scales are lifted, light is scattered at once: paler, a little.)
            colour: colour * (1.0 + 0.16 * worn),
            index: INDEX - LOST * worn,
            worn,
            clear: clear * (1.0 - 0.35 * worn),
        }
    }

    /// What is left of its colour after so much sun, and how much light goes through that.
    fn pigmented(&self, dose: f32) -> (Vec3, f32) {
        // (What is left of the brown one once it is broken is yellow, as the red one is.)
        let left = (-0.95 * dose).exp();
        let (brown, red) = (
            self.brown * left,
            (self.red * (-0.35 * dose).exp()
                + 0.80 * self.brown * (1.0 - left) * (-0.35 * dose).exp()),
        );
        let all = self.brown + self.red;
        let kept = if all > 1e-6 {
            ((brown + red) / all).min(1.0)
        } else {
            1.0
        };
        (
            gives(brown, red) * WHITE.lerp(self.rest, kept.powf(0.3)),
            (-3.2 * (brown + 0.6 * red)).exp(),
        )
    }
}

/// What the hair of one person is of, wherever it leaves their head: its pigments, a little its own, the sun it gets up there or under the others, and for how long it has made no
/// colour. A root says it all: the same root is asked again, and is the same hair.
pub struct Grown<'a> {
    crown: Crown<'a>,
    tone: Vec3,
    sun: f32,
    grey: f32,
    seed: u64,
}

/// The middle of a head, that its hair leaves (metres).
const MIDDLE: Vec3 = Vec3::new(0.0, 0.045, -0.010);
/// Hairs that leave so near one another are of one lock, and have its colour (metres).
const LOCK: f32 = 0.0068;
/// How many hairs one that is told stands for: as white as they are together, or a few white ones would be cords.
const TOGETHER: usize = 5;

impl<'a> Grown<'a> {
    pub fn of(g: &'a Genes) -> Self {
        Self {
            crown: Crown::of(g),
            tone: dye(g.hair.brown, g.hair.red),
            sun: g.hair.sun,
            grey: g.hair.grey,
            seed: g.seed,
        }
    }
    /// The hair that leaves the head here.
    pub fn at(&self, root: Vec3) -> Fibre {
        let lock = (root / LOCK).floor().as_ivec3();
        let up = (root - MIDDLE).normalize_or(Vec3::Y).y;
        let open = (0.20 + 0.80 * draw(lock, 1)) * (0.45 + 0.55 * lisse(-0.3, 0.8, up));
        let shade = 0.84 + 0.32 * draw(lock, 4);
        let [x, y, z] = root.to_array().map(|v| u64::from(v.to_bits()));
        let mut d = Dice(self.seed ^ x ^ (y << 21) ^ (z << 42) ^ (z >> 22));
        let f = Fibre::of(self.tone * shade * d.within(0.78, 1.24)).tanned(self.sun * open);
        // (They turned one after the other, over twenty years: the last ones are still dark at their tips.)
        let odds = self.crown.at(root).grey;
        let white = (0..TOGETHER).filter(|_| d.one() < odds).count();
        if white == 0 {
            return f;
        }
        let since = 20.0 * GROWS * d.one() + 0.01 + if self.grey >= 1.0 { 9.0 } else { 0.0 };
        f.whitened(since).among(white as f32 / TOGETHER as f32)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::hair::dye;

    fn light(c: Vec3) -> f32 {
        c.dot(Vec3::new(0.21, 0.72, 0.07))
    }

    #[test]
    fn a_new_hair_is_of_the_colour_that_was_asked() {
        for k in 0..=10 {
            for red in [0.0, 0.5, 1.0] {
                let c = dye(k as f32 / 10.0, red);
                let f = Fibre::of(c);
                let got = f.at(0.0).colour;
                assert!(
                    (got - c).abs().max_element() < 0.002 + 0.01 * c.max_element(),
                    "{c} {got}"
                );
                assert!(f.brown >= 0.0 && f.red >= 0.0);
            }
        }
        // More brown is more of the brown pigment; red hair has more of the other.
        let all: Vec<f32> = (0..=10)
            .map(|k| Fibre::of(dye(k as f32 / 10.0, 0.0)).brown)
            .collect();
        assert!(all.windows(2).all(|w| w[1] > w[0]), "{all:?}");
        let (r, b) = (Fibre::of(dye(0.3, 1.0)), Fibre::of(dye(0.3, 0.0)));
        assert!(
            r.red / (r.brown + r.red) > 2.0 * b.red / (b.brown + b.red),
            "{r:?} {b:?}"
        );
    }

    #[test]
    fn the_sun_takes_more_of_what_is_older() {
        let f = Fibre::of(dye(0.6, 0.1)).tanned(0.8);
        let all: Vec<Shade> = (0..=8).map(|k| f.at(0.05 * k as f32)).collect();
        for w in all.windows(2) {
            assert!(light(w[1].colour) > light(w[0].colour), "paler: {w:?}");
            assert!(
                w[1].index < w[0].index && w[1].worn > w[0].worn,
                "it bends light less: {w:?}"
            );
            assert!(w[1].clear > w[0].clear);
        }
        let (root, tip) = (all[0], all[8]);
        assert!(
            light(tip.colour) > 2.5 * light(root.colour),
            "{root:?} {tip:?}"
        );
        // It goes to gold, not to grey: as warm as hair that grew as light.
        let warm = |c: Vec3| c.x / c.z;
        let alike = (0..100)
            .map(|k| dye(k as f32 / 100.0, 0.1))
            .min_by(|a, b| {
                let far = |c: &Vec3| (light(*c) - light(all[4].colour)).abs();
                far(a).total_cmp(&far(b))
            })
            .unwrap();
        assert!(warm(all[4].colour) > 0.80 * warm(alike), "{all:?} {alike}");
        // Kept in the shade, it only wears.
        let kept = Fibre::of(dye(0.6, 0.1));
        assert!(light(kept.at(0.4).colour) < 1.2 * light(root.colour));
        assert!(kept.at(0.4).worn > 0.3 && kept.at(0.4).worn < tip.worn);
    }

    #[test]
    fn a_hair_that_turned_white_is_still_dark_further_down() {
        let f = Fibre::of(dye(0.9, 0.0)).whitened(0.06);
        let (new, old) = (f.at(0.02), f.at(0.12));
        assert!((new.colour - WHITE).abs().max_element() < 0.03, "{new:?}");
        assert!(
            new.clear > 0.9 && old.clear < 0.3,
            "nothing in it stops the light: {new:?} {old:?}"
        );
        assert!(light(old.colour) < 0.1 * light(new.colour));
    }
}
