//! Hair, one by one: on the head, the jaw and the brows, and the down that covers all skin. Each has a root on a triangle of the skin, and goes with it.

use crate::fibre::{Fibre, WHITE};
use crate::genes::{Comb, Dice, Genes, lisse};
use crate::model::Part;
use crate::skin::tone;
use crate::years::{LATER, SHEDS, Years};
use crate::zones::{self, SIDE};
use glam::{Vec2, Vec3};

/// The width of a hair of the down.
pub const DOWN: f32 = 0.000_02;

/// A hair: its root, the skin it stands on, which way it leaves, how long and how wide it is (metres), its colour (in light), and the triangle that holds it.
#[derive(Debug, Clone, Copy)]
pub struct Strand {
    pub root: Vec3,
    pub normal: Vec3,
    pub towards: Vec3,
    pub length: f32,
    pub wide: f32,
    pub colour: Vec3,
    pub on: u32,
    pub kind: Kind,
}

/// What a hair is of.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Kind {
    Head,
    Beard,
    Brow,
    Lash,
    Down,
}

/// The length from which hair falls instead of standing (metres).
pub const LONG: f32 = 0.065;

/// The colour of hair with this much brown and this much red pigment (each 0 to 1).
pub fn dye(brown: f32, red: f32) -> Vec3 {
    const BROWNS: [Vec3; 5] = [
        Vec3::new(0.55, 0.43, 0.27),
        Vec3::new(0.34, 0.22, 0.115),
        Vec3::new(0.14, 0.078, 0.04),
        Vec3::new(0.05, 0.028, 0.016),
        Vec3::new(0.013, 0.0105, 0.0095),
    ];
    let x = brown.clamp(0.0, 1.0) * 4.0;
    let i = (x as usize).min(3);
    let t = x - i as f32;
    let c = Vec3::from_array(std::array::from_fn(|k| {
        (BROWNS[i][k].ln() * (1.0 - t) + BROWNS[i + 1][k].ln() * t).exp()
    }));
    c * Vec3::ONE.lerp(Vec3::new(1.05, 0.5, 0.28), red * (1.0 - brown * brown))
}

/// What the years did to the hair of a head, root by root (`years`). It turns grey at the temples first and at the nape last. Roots are lost everywhere, slowly; what a man loses at his brow and
/// his crown is not lost at once: each hair that grows there is shorter and finer than the last, until it is down. A woman's goes from its parting out, and keeps its line. And a hair is at its
/// thickest at forty.
pub struct Crown<'a> {
    g: &'a Genes,
    years: Years<'static>,
}

/// What of the hairs that grew at a place.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Rooted {
    /// How many are left (1: all), and how thick they are beside what they were.
    pub left: f32,
    pub fine: f32,
    /// How many have become down, beside as many as there were.
    pub small: f32,
    /// How many are grey.
    pub grey: f32,
}

impl<'a> Crown<'a> {
    pub fn of(g: &'a Genes) -> Self {
        Self {
            g,
            years: Years::head(g),
        }
    }
    /// At this place of the neutral head (metres).
    pub fn at(&self, p: Vec3) -> Rooted {
        let a = self.years.at(p, 0.0);
        let (w, h) = (a.worn(), &self.g.hair);
        let sheds = h.gone * a.lot[SHEDS];
        let (went, thins) = if self.g.sex > 0.0 {
            // (Where his line was: what is there now is down.)
            let was = zones::scalp(p * 100.0, 0.0);
            let is = zones::scalp(p * 100.0, self.g.recedes());
            ((was - is).max(0.0), 0.35 * sheds)
        } else {
            (0.25 * sheds, 0.62 * sheds)
        };
        // (So many are grey in all: more where they turn sooner. The odds go by the year.)
        let grey = h.grey.clamp(0.0, 1.0);
        let grey = if grey <= 0.0 || grey >= 1.0 {
            grey
        } else {
            let odds = (grey / (1.0 - grey)).ln() - 0.13 * (a.lot[LATER] - 1.0);
            1.0 / (1.0 + (-odds).exp())
        };
        Rooted {
            left: (1.0 - thins) * (1.0 - 0.28 * lisse(0.45, 1.3, w)),
            fine: (1.0 - 0.45 * sheds) * (1.0 - 0.18 * lisse(0.45, 1.3, w)),
            small: went,
            grey,
        }
    }
}

/// A stretch of skin where hair grows: its triangles, in the points of the drawn surface.
pub struct Ground<'a> {
    pub part: Part,
    pub triangles: &'a [[u32; 3]],
    pub uv: &'a [[Vec2; 3]],
    pub places: &'a [Vec3],
    pub normals: &'a [Vec3],
    pub neutral: &'a [Vec3],
    pub seen: &'a [f32],
}

/// Everything that grows on it. `eyes`: where nothing does.
pub fn grow(g: &Genes, ground: &Ground, eyes: &[Vec3; 2], salt: u64) -> Vec<Strand> {
    let mut d = Dice(g.seed ^ 0x4A17 ^ salt);
    let mut v = Vec::new();
    let of_head = dye(g.hair.brown, g.hair.red);
    let crown = Crown::of(g);
    let whorl = Vec3::new(-0.4, 13.2, -4.5);
    let long_enough = lisse(0.018, 0.032, g.hair.top);
    for (rank, (t, uv)) in ground.triangles.iter().zip(ground.uv).enumerate() {
        let first = v.len();
        let [a, b, c] = t.map(|i| i as usize);
        let (pa, pb, pc) = (ground.places[a], ground.places[b], ground.places[c]);
        let q = (ground.neutral[a] + ground.neutral[b] + ground.neutral[c]) / 3.0 * 100.0;
        let on = (uv[0] + uv[1] + uv[2]) / 3.0 * SIDE;
        let area = (pb - pa).cross(pc - pa).length() * 0.5 * 1e4;
        let normal =
            (ground.normals[a] + ground.normals[b] + ground.normals[c]).normalize_or(Vec3::Y);
        let seen = (ground.seen[a] + ground.seen[b] + ground.seen[c]) / 3.0;
        let z = zones::place(ground.part, on, q, g.recedes());
        let near_eye = eyes
            .iter()
            .map(|e| {
                let p = q * 0.01 - *e;
                (p.x / 0.0165).hypot(p.y / 0.0095)
            })
            .fold(9.0, f32::min);
        // (In front: at the back of a head, at the height of its eyes, there are hairs.)
        if near_eye < 1.0 && q.z > 0.0 || z.lips > 0.4 {
            continue;
        }
        let hairy = z.scalp > 0.02 || z.beard > 0.02 || z.brow > 0.02;
        let rooted = if hairy || (g.recedes() > 0.0 && q.y > 4.0) {
            crown.at(q * 0.01)
        } else {
            Rooted {
                left: 1.0,
                fine: 1.0,
                small: 0.0,
                grey: g.hair.grey,
            }
        };
        // A point on it.
        let sow = |d: &mut Dice| {
            let (mut u, mut w) = (d.one(), d.one());
            if u + w > 1.0 {
                (u, w) = (1.0 - u, 1.0 - w);
            }
            (u, w)
        };
        let many = |d: &mut Dice, x: f32| x.floor() as usize + usize::from(d.one() < x.fract());
        // (Long hair grows elsewhere: `locks`.)
        let (scalp, beard) = (
            if g.hair.top > 0.0 && !g.hair.winds() {
                z.scalp
            } else {
                0.0
            },
            if g.sex > 0.0 && g.hair.beard > 0.0 {
                z.beard
            } else {
                0.0
            },
        );
        let busy = z.scalp.max(beard).max(z.brow);
        if busy < 0.12 && seen > 0.25 {
            // The down: a millimetre or two, almost without colour, that only a grazing light shows.
            for _ in 0..many(
                &mut d,
                area * 16.0 * (1.0 - z.lips) * (1.0 - 0.6 * z.ear) * lisse(1.0, 1.4, near_eye),
            ) {
                let (u, w) = sow(&mut d);
                let flows = Vec3::NEG_Y * (0.6 + d.one())
                    + Vec3::X * q.x.signum() * 0.7
                    + Vec3::new(d.both(), d.both(), d.both()) * 0.5;
                let towards = ((flows - normal * flows.dot(normal)).normalize_or(Vec3::NEG_Y)
                    + normal * 0.45)
                    .normalize();
                let pale = tone(g.melanin, 1.0);
                v.push(Strand {
                    root: pa + (pb - pa) * u + (pc - pa) * w - normal * 0.000_2,
                    normal,
                    towards,
                    length: (0.0007 + 0.0007 * d.one()) * (1.0 + 0.9 * z.ear),
                    wide: DOWN,
                    colour: pale.lerp(of_head, 0.35) * 1.15,
                    on: 0,
                    kind: Kind::Down,
                });
            }
        }
        // What was hair and is down: short, fine, almost without colour; it stands where the rest went from.
        if rooted.small > 0.02 && g.hair.top > 0.0 {
            for _ in 0..many(&mut d, area * 105.0 * rooted.small.min(1.0)) {
                let (u, w) = sow(&mut d);
                let towards = ((q - whorl).normalize_or_zero()
                    + Vec3::new(d.both(), d.both(), d.both()) * 0.8
                    + normal * 0.7)
                    .normalize_or(normal);
                let grey = d.one() < rooted.grey;
                v.push(Strand {
                    root: pa + (pb - pa) * u + (pc - pa) * w - normal * 0.000_2,
                    normal,
                    towards,
                    length: (0.002 + 0.010 * d.one().powi(2)).min(g.hair.top.max(0.003)),
                    wide: 0.000_026 + 0.000_016 * d.one(),
                    colour: if grey {
                        WHITE
                    } else {
                        of_head.lerp(WHITE, 0.10)
                    },
                    on: 0,
                    kind: Kind::Head,
                });
            }
        }
        // (The outer part of a brow goes first.)
        let outer = lisse(445.0, 330.0, on.x.min(SIDE - on.x));
        let aged = lisse(0.3, 1.25, crown.years.at(q * 0.01, 0.01).worn());
        // How far down from the top of the head this is, as an angle (degrees); and how much of the length of the top it has. It is cut as a barber cuts it: longer by a third of a
        // centimetre for each that one goes up, so that the ends lie one over the other from the ears to the crown, and no edge is seen where long ones stop. In front it is long from
        // the forehead on.
        let down = (q - Vec3::new(0.0, 4.5, -2.0))
            .angle_between(Vec3::Y)
            .to_degrees();
        let ahead = lisse(2.5, 6.0, q.z) * lisse(84.0, 66.0, down);
        let cut = {
            let up = ((98.0 - down) / 74.0).clamp(0.0, 1.0);
            up + (1.0 - up) * 0.62 * ahead
        };
        for (kind, thick, much, length) in [
            (
                0,
                scalp,
                // (As many as a head has: a hundred and eighty to a square centimetre, by twos and threes.)
                205.0 * rooted.left,
                // (Cut to the head.)
                (g.hair.sides + (g.hair.top - g.hair.sides) * cut)
                    * (1.0
                        - 0.72
                            * lisse(6.2, 4.6, q.y)
                            * lisse(6.2, 7.0, q.x.abs())
                            * lisse(-3.5, -1.0, q.z))
                    * (1.0 - 0.5 * lisse(1.5, -4.0, q.y) * lisse(-1.0, -4.0, q.z)),
            ),
            (
                1,
                beard,
                130.0,
                g.hair.beard
                    * (0.45 + 0.55 * lisse(-10.0, -7.0, q.y))
                    * (1.0 - 0.45 * lisse(5.0, 7.5, q.x.abs())),
            ),
            (
                2,
                // (A woman's are finer.)
                z.brow.powf(if g.sex < 0.0 { 1.6 } else { 1.1 }),
                170.0 * g.hair.brows * (1.0 - (0.30 + 0.50 * outer) * aged),
                // (Short by the nose, where they begin.)
                0.0072 * g.hair.brows * lisse(500.0, 420.0, on.x.min(SIDE - on.x)).max(0.5),
            ),
        ] {
            if thick <= 0.02 || length <= 0.0 {
                continue;
            }
            // (A head plants them by follicles: a root, one to three hairs.)
            let per = if kind == 0 { 1.85 } else { 1.0 };
            for _ in 0..many(&mut d, area * much * thick / per) {
                let (u, w) = sow(&mut d);
                let root = pa + (pb - pa) * u + (pc - pa) * w;
                let p = q * 0.01 + (root - (pa + pb + pc) / 3.0);
                let flows = match kind {
                    0 => {
                        let low = lisse(9.5, 4.0, q.y);
                        let falls = ((p * 100.0 - whorl).normalize_or_zero() * (1.2 - low)
                            + Vec3::NEG_Y * (0.25 + low)
                            + Vec3::Z * 0.3)
                            .normalize_or(Vec3::NEG_Y);
                        // (What is long enough on top is combed: to a side, from a parting, or back. At the crown it still goes round.)
                        let top = lisse(66.0, 48.0, down).max(ahead)
                            * lisse(-5.0, -1.0, q.z)
                            * long_enough;
                        let combed = match g.hair.combed {
                            Comb::Forward => falls,
                            Comb::Back => Vec3::new(0.05 * q.x, 0.05, -1.0),
                            Comb::Aside(side) => {
                                let from = (q.x * side + 3.6) * 0.8;
                                let over = lisse(-0.8, 0.8, from);
                                Vec3::new(-side, -0.55, -0.35)
                                    .lerp(Vec3::new(0.85 * side, 0.35, -0.60), over)
                            }
                        };
                        falls
                            .lerp(combed.normalize_or(falls), top)
                            .normalize_or(falls)
                    }
                    1 => (Vec3::NEG_Y * (1.0 - 0.45 * z.moustache)
                        + Vec3::X
                            * q.x.signum()
                            * (0.12 + 0.75 * z.moustache * lisse(0.2, 1.6, q.x.abs()))
                        + Vec3::Z * 0.3)
                        .normalize(),
                    // On a brow, the way is read on the picture, and brought back to the face.
                    _ => {
                        let way = zones::brow(on).1;
                        let (e, f) = (uv[1] - uv[0], uv[2] - uv[0]);
                        let det = e.perp_dot(f);
                        if det.abs() < 1e-12 {
                            continue;
                        }
                        let (s, r) = (way.perp_dot(f) / det, e.perp_dot(way) / det);
                        ((pb - pa) * s + (pc - pa) * r).normalize_or(Vec3::X)
                    }
                };
                for one in 0..if kind == 0 {
                    1 + (d.one() * 2.6) as usize
                } else {
                    1
                } {
                    let root = if one == 0 {
                        root
                    } else {
                        root + (pb - pa).normalize_or_zero() * (0.000_16 * d.both())
                            + (pc - pa).normalize_or_zero() * (0.000_16 * d.both())
                    };
                    let chance = Vec3::new(d.both(), d.both(), d.both());
                    // They go by locks of a few millimetres, that close at their end, each a little fairer or longer.
                    let lock_size = if kind == 0 { 0.0055 } else { 0.0035 };
                    let lock = (p / lock_size).floor();
                    let mut of_lock = Dice(
                        (lock.x as i64 as u64).wrapping_mul(73_856_093)
                            ^ (lock.y as i64 as u64).wrapping_mul(19_349_663)
                            ^ (lock.z as i64 as u64).wrapping_mul(83_492_791)
                            ^ g.seed,
                    );
                    let gathers = (lock + Vec3::new(of_lock.one(), of_lock.one(), of_lock.one()))
                        * lock_size
                        - p;
                    let (shade, longer) =
                        (0.78 + 0.44 * of_lock.one(), 0.86 + 0.28 * of_lock.one());
                    let chance = chance * 0.7
                        + gathers
                            * match kind {
                                0 => 110.0,
                                1 => 90.0,
                                _ => 40.0,
                            }
                        + Vec3::new(of_lock.both(), of_lock.both(), of_lock.both()) * 0.3;
                    let loose = match kind {
                        1 => 0.5,
                        0 => 0.24 + 0.6 * g.hair.curl,
                        _ => 0.14,
                    };
                    let lies =
                        (flows + chance * loose) - normal * (flows + chance * loose).dot(normal);
                    let stands = match kind {
                        // (Long enough to lie, it lies.)
                        0 => {
                            // (And where few are left, there are fewer to hold one another up.)
                            (0.75
                                - 0.45 * lisse(0.006, 0.024, length)
                                - 0.07 * lisse(0.022, 0.045, length))
                                * (0.6 + 0.4 * rooted.left)
                        }
                        1 => 0.55,
                        _ => 0.24,
                    } * (1.0 + if kind == 0 { 0.16 } else { 0.35 } * d.both())
                        // (Combed away from a forehead, it goes up from it first.)
                        + if kind == 0 && g.hair.combed != Comb::Forward {
                            0.30 * ahead * long_enough
                        } else {
                            0.0
                        };
                    let towards = (lies.normalize_or(Vec3::NEG_Y) + normal * stands).normalize();
                    // (What is told of a head is a hair for every two or three: as white as those are together, or a few white ones would be cords.)
                    let grey = match kind {
                        0 => (0..3).filter(|_| d.one() < rooted.grey).count() as f32 / 3.0,
                        _ => f32::from(u8::from(d.one() < (rooted.grey * 1.25).min(1.0))),
                    };
                    // (Without its pigment a hair is wiry. And some of an old man's brows forget to stop growing.)
                    let wiry = kind == 2 && g.sex > 0.0 && d.one() < 0.10 * aged;
                    // (A beard is often redder than the head, brows darker.)
                    let own = match kind {
                        1 => dye(g.hair.brown * 0.92, (g.hair.red + 0.2).min(1.0)),
                        2 => dye((g.hair.brown * 0.90 + 0.07).min(1.0), g.hair.red * 0.5),
                        _ => of_head,
                    };
                    // (A brow greys as one, or it would look torn: each of its hairs loses a part of its colour. And it does after the head: with one white hair in ten up there, hardly.)
                    let colour = if kind == 2 {
                        (own * shade * (0.75 + 0.5 * d.one())).lerp(
                            WHITE * 0.85,
                            (g.hair.grey.powi(2) * (0.35 + 0.9 * d.one())).min(0.95),
                        )
                    } else {
                        {
                            // (Halfway to its tip. A beard has as much sun as a head.)
                            let of = own * shade * (0.7 + 0.6 * d.one());
                            let f = Fibre::of(of).tanned(0.8 * g.hair.sun);
                            f.at(0.6 * length)
                                .colour
                                .lerp(WHITE * (0.88 + 0.16 * d.one()), grey)
                        }
                    };
                    let edge = if kind == 2 {
                        1.0
                    } else {
                        lisse(0.05, 0.8, thick)
                    };
                    v.push(Strand {
                        root: root - normal * 0.000_3,
                        normal,
                        towards,
                        length: length
                            * (0.55 + 0.45 * edge)
                            * longer
                            * if kind == 0 {
                                1.08 - 0.42 * d.one().powi(2)
                            } else if wiry {
                                1.7 + 0.9 * d.one()
                            } else {
                                0.6 + 0.7 * d.one()
                            },
                        wide: match kind {
                            1 => 0.000_085,
                            0 => 0.000_075 * rooted.fine,
                            _ if wiry => 0.000_095,
                            _ => 0.000_068 * (1.0 - 0.2 * aged),
                        },
                        colour,
                        on: 0,
                        kind: match kind {
                            0 => Kind::Head,
                            1 => Kind::Beard,
                            _ => Kind::Brow,
                        },
                    });
                }
            }
        }
        for s in &mut v[first..] {
            s.on = rank as u32;
        }
    }
    v
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_head_turns_grey_from_its_temples_and_thins_where_it_does() {
        let at = |sex: f32, gone: f32, p: [f32; 3]| {
            let mean = |f: &dyn Fn(&Rooted) -> f32| {
                (0..40)
                    .map(|s| {
                        let mut g = Genes::drawn(s, sex, 72.0, 0.1);
                        (g.hair.grey, g.hair.gone) = (0.5, gone);
                        f(&Crown::of(&g).at(Vec3::from(p) * 0.01))
                    })
                    .sum::<f32>()
                    / 40.0
            };
            [
                mean(&|r| r.grey),
                mean(&|r| r.left),
                mean(&|r| r.small),
                mean(&|r| r.fine),
            ]
        };
        let (temple, top, nape) = ([7.0, 5.0, 2.0], [1.5, 14.0, -1.0], [2.0, -2.0, -9.0]);
        let grey = |p| at(-1.0, 0.3, p)[0];
        assert!(grey(temple) > grey(top) + 0.08 && grey(top) > grey(nape) + 0.15);
        // A woman's crown thins and keeps its line; her nape keeps what it has.
        let (hers, kept) = (at(-1.0, 0.8, top), at(-1.0, 0.8, nape));
        assert!(
            hers[1] < 0.65 * kept[1] && hers[3] < 0.85 * kept[3],
            "{hers:?} {kept:?}"
        );
        let line = |sex: f32| {
            let mut g = Genes::drawn(3, sex, 72.0, 0.1);
            g.hair.gone = 0.8;
            zones::scalp(Vec3::new(3.6, 11.2, 7.0), g.recedes())
        };
        assert!(
            line(-1.0) > 0.5 && line(1.0) < 0.1,
            "{} {}",
            line(-1.0),
            line(1.0)
        );
        // A man's brow is not bare where it went from: down is left.
        assert!(at(1.0, 0.8, [3.6, 11.2, 7.0])[2] > 0.5);
    }

    #[test]
    fn hair_goes_from_flaxen_to_black_and_can_be_red() {
        let l = |c: Vec3| c.dot(Vec3::new(0.21, 0.72, 0.07));
        let (fair, brown, black, red) =
            (dye(0.08, 0.1), dye(0.5, 0.2), dye(1.0, 0.0), dye(0.25, 1.0));
        assert!(
            l(fair) > 0.25 && l(brown) < 0.6 * l(fair) && l(black) < 0.04,
            "{fair} {brown} {black}"
        );
        assert!(red.x / red.y > 1.6 * fair.x / fair.y);
    }
}
