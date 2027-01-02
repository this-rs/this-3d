//! What tells one person from another: a few numbers. The same numbers give the same person, down to the last pore.

use crate::fit::{self, Conflict, Wish};
use crate::model::{MODES, Model};
use glam::Vec3;

/// Draws that are the same everywhere (splitmix64).
#[derive(Debug, Clone)]
pub struct Dice(pub u64);
impl Dice {
    pub fn bits(&mut self) -> u64 {
        self.0 = self.0.wrapping_add(0x9E37_79B9_7F4A_7C15);
        let mut z = self.0;
        z = (z ^ (z >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
        z ^ (z >> 31)
    }
    /// From zero up to one.
    pub fn one(&mut self) -> f32 {
        (self.bits() >> 40) as f32 / (1u64 << 24) as f32
    }
    /// From minus one to one.
    pub fn both(&mut self) -> f32 {
        self.one() * 2.0 - 1.0
    }
    pub fn within(&mut self, a: f32, b: f32) -> f32 {
        a + (b - a) * self.one()
    }
    /// A normal draw.
    pub fn normal(&mut self) -> f32 {
        let (a, b) = (self.one().max(1e-7), self.one());
        (-2.0 * a.ln()).sqrt() * (b * std::f32::consts::TAU).cos()
    }
}

/// The hair of a head: how long (metres) on top, at the temples and in the beard, how curly (0 straight, 1 tight), how far the brow has gained on it, how much
/// has turned grey, and its two pigments: the brown one and the red one.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Hair {
    pub top: f32,
    pub sides: f32,
    pub beard: f32,
    pub curl: f32,
    pub gone: f32,
    pub grey: f32,
    pub brown: f32,
    pub red: f32,
    pub brows: f32,
    /// How it is worn, and how much sun it has in a year (0 to 1: all there is).
    pub style: Style,
    pub sun: f32,
    /// How much of it grows on the body: 0 none, 1 much.
    pub body: f32,
    pub combed: Comb,
}

/// How hair is worn.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Style {
    /// It falls, or stands if it is short.
    Loose,
    /// It is combed out, and cut round: `top` and `sides` are how far it stands off the head.
    Afro,
    /// It is wound into ropes that are never undone.
    Locks,
}

impl Hair {
    /// Whether it is drawn point by point: it falls, or it coils.
    pub fn winds(&self) -> bool {
        self.top >= crate::hair::LONG
            || self.top > 0.0
                && (self.style != Style::Loose || self.curl > 0.45 && self.top >= 0.005)
    }
}

impl Hair {
    /// What someone does with it, and what their years did to it where a man would have lost it. (Chances of their own, so that they move no other.)
    fn kept(mut self, seed: u64, man: f32, age: f32) -> Self {
        let mut d = Dice(seed ^ 0x57F1);
        self.sun = 0.08 + 0.72 * d.one().powi(2);
        // (A woman's thins from its parting out, and keeps its line.)
        if man < 0.5 {
            self.gone = 0.75 * lisse(42.0, 88.0, age) * d.one().powf(1.3);
        }
        let how = d.one();
        if self.curl > crate::hairdo::COILS && self.top > 0.006 {
            if how < 0.36 {
                self.style = Style::Afro;
                self.top = if man > 0.5 {
                    d.within(0.022, 0.07)
                } else {
                    d.within(0.05, 0.12)
                };
                self.sides = self.top * d.within(0.55, 1.0);
            } else if how < 0.54 && self.gone < 0.4 {
                self.style = Style::Locks;
                self.top = d.within(0.12, 0.34);
                self.sides = self.top * d.within(0.9, 1.0);
            }
        }
        self
    }
}
/// How hair that is short, but long enough for a comb, goes on top: forward, over the brow; back; or to a side (1, its left; −1), from a parting on the other.
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Comb {
    Forward,
    Back,
    Aside(f32),
}

/// The ways faces differ that are only of one side against the other. (Two halves of a face are, on average, less than a millimetre apart.)
pub const LOPSIDED: [usize; 12] = [9, 20, 25, 28, 33, 37, 43, 45, 51, 53, 58, 60];

#[derive(Debug, Clone, PartialEq)]
pub struct Genes {
    /// How far this face goes along each way faces differ, in the measure of how much they do.
    pub shape: [f32; MODES],
    /// From minus one, a woman, to one, a man.
    pub sex: f32,
    pub age: f32,
    /// The pigment of the skin, from the fairest (0) to the darkest (1), its blood (1 is ordinary) and how freckled it is.
    pub melanin: f32,
    pub blood: f32,
    pub freckles: f32,
    pub hair: Hair,
    /// The colour of the iris, in light.
    pub iris: Vec3,
    pub build: Build,
    pub seed: u64,
}

/// The build of a body: how tall it stands (metres), how heavy it is and how muscular, in deviations from the ordinary, and the other ways it differs from everyone's.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Build {
    pub height: f32,
    pub weight: f32,
    pub muscle: f32,
    /// How large a woman's breasts are, in deviations from the ordinary.
    pub bust: f32,
    /// How far apart they are set, and how far they have fallen, for their size and her age: likewise.
    pub set: f32,
    pub fall: f32,
    /// How wide its shoulders are, how big its waist, and its hips, for its height and its weight: likewise, where that is asked.
    pub outline: [Option<f32>; 3],
    /// How tall it holds itself: 0 as most people do, 1 straight, less than 0 bent. The young do, and age bends them.
    pub tall: f32,
    pub ways: [f32; crate::frame::WAYS],
}

impl Build {
    /// Someone's, of this sex and this age: people grow heavier until sixty and lose muscle after.
    fn drawn(seed: u64, sex: f32, age: f32) -> Self {
        let mut d = Dice(seed ^ 0xB0D1);
        let man = 0.5 + 0.5 * sex;
        let height = (1.652 + 0.128 * man + (0.062 + 0.008 * man) * d.normal().clamp(-2.4, 2.4)
            - 0.02 * lisse(50.0, 85.0, age))
        .clamp(1.45, 2.05);
        let weight =
            (0.75 * d.normal() + 0.5 * lisse(22.0, 58.0, age) - 0.2 - 0.3 * lisse(65.0, 88.0, age))
                .clamp(-1.6, 2.4);
        let muscle = (0.7 * d.normal() - 0.8 * lisse(48.0, 85.0, age)).clamp(-2.0, 2.0);
        Self {
            height,
            weight,
            muscle,
            bust: (0.9 * Dice(seed ^ 0xB057).normal()).clamp(-1.8, 2.5),
            set: (0.8 * Dice(seed ^ 0x5E7).normal()).clamp(-1.6, 1.6),
            fall: (0.7 * Dice(seed ^ 0xFA11).normal()).clamp(-1.4, 1.4),
            outline: [None; 3],
            tall: (1.0 - 1.3 * lisse(40.0, 85.0, age)
                + 0.18 * Dice(seed ^ 0x7A11).normal().clamp(-2.0, 2.0))
            .clamp(-0.8, 1.3),
            ways: std::array::from_fn(|_| (0.6 * d.normal()).clamp(-1.5, 1.5)),
        }
    }
}

/// A brown iris gives back three hundredths of the red that it gets.
pub const BROWN: Vec3 = Vec3::new(0.030, 0.0158, 0.0082);

impl Genes {
    /// Someone, out of everyone.
    pub fn anyone(seed: u64) -> Self {
        let mut d = Dice(seed ^ 0x5EED_FACE);
        let sex = if d.one() < 0.5 { -1.0 } else { 1.0 };
        let (age, melanin) = (d.within(19.0, 74.0), d.one().powf(1.25));
        Self::drawn(seed, sex, age, melanin)
    }

    /// Someone of this sex, this age and this skin.
    pub fn drawn(seed: u64, sex: f32, age: f32, melanin: f32) -> Self {
        let mut d = Dice(seed.wrapping_mul(0x2545_F491_4F6C_DD1D) ^ 0xFACE);
        // (Nearer to each other than the scans are: what is far from everyone at once in many ways is what one calls an odd face. A sheet can ask for it.)
        let mut shape = std::array::from_fn(|k| {
            let much = if LOPSIDED.contains(&k) { 0.42 } else { 0.78 };
            (d.normal() * much).clamp(-2.0, 2.0)
        });
        lean(&mut shape, sex, age, melanin);
        let dark = lisse(0.28, 0.55, melanin);
        // Hair: nearly black where skin is dark; anything else elsewhere.
        let brown = (d.one().powf(0.7) * (1.0 - dark) + dark * d.within(0.9, 1.0)).clamp(0.08, 1.0);
        let red = (1.0 - dark)
            * if d.one() < 0.08 {
                d.within(0.6, 1.0)
            } else {
                d.one() * 0.35
            };
        let grey = (lisse(32.0, 74.0, age + 9.0 * d.normal()) * 1.05).clamp(0.0, 1.0);
        let man = lisse(-0.2, 0.4, sex);
        let gone = man * (lisse(24.0, 78.0, age) * d.one().powf(0.7) * 1.3).min(1.0);
        let short = d.within(0.004, 0.028);
        let long = d.within(0.14, 0.36);
        let hair = Hair {
            top: if man > 0.5 {
                if gone > 0.6 { 0.004 } else { short }
            } else {
                long
            },
            sides: if man > 0.5 {
                short.min(0.012) * d.within(0.4, 1.0)
            } else {
                long * 0.92
            },
            beard: man
                * match (d.one() * 4.0) as u32 {
                    0 => 0.0,
                    1 => 0.0007,
                    2 => 0.0022,
                    _ => d.within(0.004, 0.014),
                },
            curl: (dark * 0.9 + (1.0 - dark) * d.one().powi(3) * 0.6).clamp(0.0, 1.0),
            gone,
            grey,
            brown,
            red,
            brows: d.within(0.75, 1.2) * if man > 0.5 { 1.15 } else { 0.85 },
            style: Style::Loose,
            sun: 0.0,
            // (It comes until thirty-five.)
            body: {
                let mut d = Dice(seed ^ 0xD0_4E5);
                d.bits();
                if man > 0.5 {
                    (0.55 + 0.22 * d.normal().clamp(-2.0, 2.0))
                        * (0.65 + 0.35 * lisse(17.0, 34.0, age))
                } else {
                    (0.40 + 0.20 * d.normal().clamp(-1.8, 1.8)).max(0.0)
                }
            },
            combed: {
                let mut d = Dice(seed ^ 0x00C0_4B00);
                d.bits();
                let (which, side) = (d.one(), if d.one() < 0.7 { 1.0 } else { -1.0 });
                if which < 0.6 {
                    Comb::Aside(side)
                } else if which < 0.9 {
                    Comb::Back
                } else {
                    Comb::Forward
                }
            },
        }
        .kept(seed, man, age);
        // An iris is brown but for a third of fair people.
        let iris = if melanin > 0.33 || d.one() < 0.45 {
            BROWN * d.within(0.35, 1.4)
        } else if d.one() < 0.6 {
            Vec3::new(0.052, 0.076, 0.102) * d.within(0.6, 1.3)
        } else {
            Vec3::new(0.05, 0.055, 0.031) * d.within(0.6, 1.2)
        };
        Self {
            shape,
            sex,
            age,
            melanin,
            blood: d.within(0.8, 1.25),
            freckles: (1.0 - lisse(0.05, 0.4, melanin)) * d.one().powi(2),
            hair,
            iris,
            build: Build::drawn(seed, sex, age),
            seed,
        }
    }

    /// How far its hairline goes back on this head: a man's by how much he has lost; a woman's hardly.
    pub fn recedes(&self) -> f32 {
        if self.sex > 0.0 {
            self.hair.gone
        } else {
            0.12 * self.hair.gone
        }
    }

    /// The same person as someone who casts for a film would want them, by so much (0: as people are; 1). What people find beautiful, everywhere, is known: a face near to the mean of all
    /// faces, whose two halves are alike, and that is of its sex a little more than most [Langlois and Roggman 1990; Perrett and others 1994, 1998; Rhodes 2006]; and a body that is lean,
    /// with a narrow waist. The people that a tape was put around were soldiers: a model weighs fifteen kilograms less for the same height.
    pub fn graced(mut self, much: f32) -> Self {
        const WOMAN: [(&str, f32); 13] = [
            ("eye opening", 0.05),
            ("eye width", 0.35),
            ("jaw width", -0.10),
            ("nose width", -0.45),
            ("nose length", -0.10),
            ("nose bridge", 0.35),
            ("upper lip", 0.20),
            ("lower lip", 0.20),
            ("mouth width", 0.20),
            ("mouth corners", 0.35),
            ("philtrum", -0.20),
            ("chin forward", 0.45),
            ("neck width", -0.10),
        ];
        const MAN: [(&str, f32); 9] = [
            ("jaw width", 0.45),
            ("chin width", 0.3),
            ("chin forward", 0.6),
            ("nose bridge", 0.45),
            ("nose width", -0.35),
            ("brow height", -0.15),
            ("philtrum", -0.25),
            ("mouth corners", 0.25),
            ("neck width", 0.3),
        ];
        let m = much.clamp(0.0, 1.0);
        let mut plain = [0.0; MODES];
        lean(&mut plain, self.sex, self.age, self.melanin);
        for (k, (s, p)) in self.shape.iter_mut().zip(plain).enumerate() {
            let near = if LOPSIDED.contains(&k) { 0.85 } else { 0.35 };
            *s = p + (*s - p) * (1.0 - near * m);
        }
        let man = lisse(-0.5, 0.5, self.sex);
        told(&mut self.shape, &WOMAN, m * (1.0 - man));
        told(&mut self.shape, &MAN, m * man);
        let b = &mut self.build;
        let to = |x: &mut f32, woman: f32, man_: f32, by: f32| {
            let aim = woman + (man_ - woman) * man;
            *x += (aim - *x) * by * m;
        };
        // (Age keeps its due: nobody has at sixty the weight of their twenties.)
        let old = lisse(35.0, 75.0, self.age);
        to(&mut b.weight, -2.2 + 1.6 * old, -0.9 + 1.0 * old, 0.85);
        to(&mut b.muscle, -1.1, 1.7 - 1.2 * old, 0.7);
        to(&mut b.bust, 0.8, 0.0, 0.6);
        to(&mut b.fall, -0.4, 0.0, 0.6);
        if man < 0.5 {
            let long = 0.34 + 0.14 * Dice(self.seed ^ 0x10E6).one();
            let h = &mut self.hair;
            // (What stands is as large as it is: nobody is cast for hair that touches the ceiling.)
            if h.style != Style::Afro {
                h.top += (long - h.top) * m;
                h.sides += (long - h.sides) * m;
            }
            h.curl += (h.curl.max(0.16) - h.curl) * m;
            h.brows += (1.0 - h.brows) * m;
        }
        for w in &mut b.ways {
            *w *= 1.0 - 0.6 * m;
        }
        for (k, (woman, man_)) in [(-1.5, 0.9), (-1.1, -0.9), (0.1, -0.3)]
            .into_iter()
            .enumerate()
        {
            b.outline[k] = (m > 0.0).then_some(m * (woman + (man_ - woman) * man));
        }
        self
    }

    /// The nearest face to this one that is anatomically sound and is all that is wished. Says what cannot be had together.
    pub fn settled(mut self, model: &Model, wishes: &[Wish]) -> Result<Self, Conflict> {
        self.shape = fit::settle(model, &self.shape, wishes)?;
        Ok(self)
    }

    /// A child, a brother or a sister of these two: each way of differing from one or the other, or in between.
    pub fn born_of(a: &Self, b: &Self, seed: u64, sex: f32, age: f32) -> Self {
        let mut d = Dice(seed ^ 0xB0B0);
        let mut c = Self::drawn(
            seed,
            sex,
            age,
            (a.melanin + b.melanin) * 0.5 + 0.06 * d.normal() * a.melanin.max(0.1),
        );
        // (What a parent's sex and age did to them is not handed down.)
        let bare = |g: &Self| {
            let mut s = g.shape;
            let mut l = [0.0; MODES];
            lean(&mut l, g.sex, g.age, g.melanin);
            for (s, l) in s.iter_mut().zip(l) {
                *s -= l;
            }
            s
        };
        let (p, q) = (bare(a), bare(b));
        for (k, x) in c.shape.iter_mut().enumerate() {
            let t = d.one();
            *x = if t < 0.4 {
                p[k]
            } else if t < 0.8 {
                q[k]
            } else {
                (p[k] + q[k]) * 0.5
            } + 0.25 * d.normal();
        }
        lean(&mut c.shape, sex, age, c.melanin);
        c.hair.brown = if d.one() < 0.5 {
            a.hair.brown
        } else {
            b.hair.brown
        };
        c.hair.red = if d.one() < 0.5 {
            a.hair.red
        } else {
            b.hair.red
        };
        c.hair.curl = (a.hair.curl + b.hair.curl) * 0.5;
        if c.hair.curl < crate::hairdo::COILS && c.hair.style != Style::Loose {
            c.hair.style = Style::Loose;
        }
        c.iris = if d.one() < 0.5 { a.iris } else { b.iris };
        // (As tall as its parents, each beside the others of their sex.)
        let own = |g: &Self| g.build.height - 0.064 * g.sex;
        c.build.height = 0.3 * c.build.height + 0.7 * ((own(a) + own(b)) * 0.5 + 0.064 * sex);
        for (k, w) in c.build.ways.iter_mut().enumerate() {
            *w = 0.5 * *w + 0.35 * (a.build.ways[k] + b.build.ways[k]);
        }
        c
    }
}

pub(crate) fn lisse(a: f32, b: f32, x: f32) -> f32 {
    let t = ((x - a) / (b - a)).clamp(0.0, 1.0);
    t * t * (3.0 - 2.0 * t)
}

/// What sex, age and origin do to a face, on average, each trait by so many of its own deviations: a man's jaw is wider and longer and his brow comes further
/// out; a nose and ears keep growing, lips thin and lids come down.
fn lean(shape: &mut [f32; MODES], sex: f32, age: f32, melanin: f32) {
    const SEX: [(&str, f32); 10] = [
        ("jaw width", 0.85),
        ("face height", 0.55),
        ("nose width", 0.5),
        ("nose length", 0.4),
        ("brow height", -0.75),
        ("eye opening", -0.45),
        ("upper lip", -0.35),
        ("lower lip", -0.35),
        ("chin height", 0.6),
        ("neck width", 0.9),
    ];
    const AGE: [(&str, f32); 7] = [
        ("nose length", 0.4),
        ("nose width", 0.35),
        ("upper lip", -0.6),
        ("lower lip", -0.5),
        ("eye opening", -0.5),
        ("philtrum", 0.55),
        ("jaw width", 0.25),
    ];
    const DARK: [(&str, f32); 4] = [
        ("nose width", 0.9),
        ("upper lip", 0.7),
        ("lower lip", 0.75),
        ("nose length", -0.25),
    ];
    let old = ((age - 30.0) / 35.0).clamp(-0.4, 1.4);
    for (list, by) in [
        (&SEX[..], sex),
        (&AGE[..], old),
        (&DARK[..], lisse(0.25, 0.9, melanin)),
    ] {
        told(shape, list, by);
    }
}
/// Moves a face along these traits, each by so many of its own deviations.
fn told(shape: &mut [f32; MODES], list: &[(&str, f32)], by: f32) {
    let model = Model::shipped();
    for (name, k) in list {
        if let Some(t) = fit::trait_of(name) {
            let row = t.row(model);
            let n = row.iter().map(|x| x * x).sum::<f32>().sqrt().max(1e-9);
            for (s, r) in shape.iter_mut().zip(row) {
                *s += k * by * r / n;
            }
        }
    }
}
