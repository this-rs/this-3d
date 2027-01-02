//! Years do not pass at the same speed everywhere on a body. A nose has all the sun there is and thick, oily skin; a lid has the thinnest of all, and bends eleven million times a
//! year; what is under a chin sees no light and hangs from nothing. Here is a body told as places that hold places (`this_3d_surface::lots`), each with what it goes through that the
//! one around it does not. One law then makes of it how old that very place is, how firm its flesh still is and how much of it is left; and all that shows an age reads it there: the
//! skin (`wear`), the flesh (`age`), the eyes (`eyes`), the hair (`hair`).
//!
//! What a place goes through is told in orders of size, from what anatomy says of it, not from a table of measures: where flesh is held to bone (the ligaments of a face: D. Furnas,
//! 1989; B. Mendelson and C.-H. Wong, 2012), how thick it is, what sees the sun.

use crate::body::Line;
use crate::genes::{Dice, Genes, lisse};
use glam::Vec3;
use std::sync::OnceLock;
use this_3d_surface::{Drawn, Place};

/// How much of the light of a day it has (0 to 1), how much it is bent, its flesh over the bone (millimetres), how firmly that is held along the bone and off it once it is old
/// (ten thousand newtons per cubic metre), its dermis (millimetres), how much of what is under it goes by eighty (millimetres), and how oily it is.
pub const SUN: usize = 0;
pub const BENT: usize = 1;
pub const FLESH: usize = 2;
pub const HELD: usize = 3;
pub const BORNE: usize = 4;
pub const DERMIS: usize = 5;
pub const LOSES: usize = 6;
pub const OIL: usize = 7;
/// How many years later than elsewhere on a head its hair turns grey, and how much a man's hormones shrink that hair.
pub const LATER: usize = 8;
pub const SHEDS: usize = 9;
/// By what part of its length its skin can still be drawn out or gathered before it gives no more.
pub const GIVES: usize = 10;
pub const MANY: usize = 11;

/// What a place is that says nothing.
const PLAIN: [f32; MANY] = [0.35, 0.3, 8.0, 3.0, 400.0, 1.2, 0.0, 0.4, 3.0, 0.0, 0.30];

/// How far inside a stretched ball a point is: 1 up to `full` of the way to its edge. Both sides of a body are one (`x` is folded) unless `side` tells them apart.
fn ball(at: [f32; 3], wide: [f32; 3], full: f32) -> impl Fn(Vec3) -> f32 + Send + Sync {
    let (at, wide) = (Vec3::from(at) * 0.01, Vec3::from(wide) * 0.01);
    move |p: Vec3| {
        let d = ((Vec3::new(p.x.abs(), p.y, p.z) - at) / wide).length();
        lisse(1.0, full, d)
    }
}
/// The same, with no edge at all: what goes from under a skin leaves no rim.
fn mist(at: [f32; 3], wide: [f32; 3]) -> impl Fn(Vec3) -> f32 + Send + Sync {
    let (at, wide) = (Vec3::from(at) * 0.01, Vec3::from(wide) * 0.01);
    move |p: Vec3| (-((Vec3::new(p.x.abs(), p.y, p.z) - at) / wide).length_squared()).exp()
}
/// The same, along a line of points (centimetres).
fn band(line: &'static [[f32; 3]], wide: f32) -> impl Fn(Vec3) -> f32 + Send + Sync {
    move |p: Vec3| {
        let q = Vec3::new(p.x.abs(), p.y, p.z) * 100.0;
        let far = line
            .windows(2)
            .map(|w| {
                let (a, b) = (Vec3::from(w[0]), Vec3::from(w[1]));
                let t = ((q - a).dot(b - a) / (b - a).length_squared()).clamp(0.0, 1.0);
                q.distance(a.lerp(b, t))
            })
            .fold(f32::MAX, f32::min);
        lisse(wide, 0.45 * wide, far)
    }
}
type Lieu = Place<MANY>;
fn place(
    name: &'static str,
    wide: f32,
    within: impl Fn(Vec3) -> f32 + Send + Sync + 'static,
) -> Lieu {
    Place::new(name, wide * 0.01, within)
}

/// A head, on the neutral one (metres, from between the ears; it looks at +z).
pub fn head() -> &'static Lieu {
    static ONE: OnceLock<Lieu> = OnceLock::new();
    ONE.get_or_init(|| {
        let eye = place(
            "around the eye",
            5.0,
            ball([3.2, 3.3, 9.0], [3.4, 2.7, 3.2], 0.72),
        )
        .says(&[
            (SUN, 0.7),
            (BENT, 0.95),
            (FLESH, 3.0),
            (HELD, 3.0),
            (DERMIS, 0.55),
            (OIL, 0.1),
            (LOSES, 0.8),
        ])
        .varies(0.10)
        .holds([
            place(
                "outer corner",
                2.0,
                ball([5.1, 3.1, 8.2], [1.5, 1.7, 1.8], 0.5),
            )
            .says(&[(SUN, 0.8), (BENT, 1.0), (DERMIS, 0.6), (HELD, 4.0)])
            .varies(0.12),
            // (Loose skin, and fat behind it that what held it in does not hold any more.)
            place(
                "upper lid",
                2.0,
                ball([3.4, 4.75, 9.2], [2.7, 1.0, 1.7], 0.5),
            )
            .says(&[
                (DERMIS, 0.34),
                (FLESH, 5.0),
                (HELD, 0.30),
                (BORNE, 6.0),
                (LOSES, 0.2),
            ])
            .varies(0.15),
            place(
                "lower lid",
                2.0,
                ball([3.1, 2.25, 9.2], [2.2, 0.95, 1.6], 0.5),
            )
            .says(&[
                (DERMIS, 0.38),
                (FLESH, 6.0),
                (HELD, 0.60),
                (BORNE, 40.0),
                (LOSES, -0.8),
            ])
            .varies(0.18),
            // (The edge of a lid is a blade of cartilage, held at both ends.)
            place(
                "edge of a lid",
                1.0,
                ball([3.18, 3.5, 9.1], [2.0, 0.72, 2.0], 0.82),
            )
            .says(&[(HELD, 220.0), (FLESH, 1.0), (LOSES, 0.0)]),
            // (Under it all, the ligament along the rim of the bone.)
            place(
                "rim of the orbit",
                0.8,
                band(
                    &[
                        [1.3, 2.3, 10.0],
                        [2.2, 1.45, 9.9],
                        [3.4, 1.2, 9.6],
                        [4.7, 1.6, 8.9],
                        [5.2, 2.5, 8.1],
                    ],
                    0.42,
                ),
            )
            .says(&[(HELD, 26.0), (FLESH, 3.0), (LOSES, 1.0)]),
        ]);
        let mouth = place(
            "around the mouth",
            5.0,
            ball([0.0, -3.1, 11.2], [3.1, 2.5, 3.4], 0.72),
        )
        .says(&[
            (SUN, 0.55),
            (BENT, 1.0),
            (FLESH, 7.0),
            (HELD, 6.0),
            (DERMIS, 0.95),
            (LOSES, 0.8),
            (OIL, 0.3),
        ])
        .varies(0.10)
        .holds([
            place(
                "corner of the mouth",
                1.2,
                ball([2.6, -3.6, 10.2], [1.0, 0.9, 1.5], 0.4),
            )
            .says(&[(HELD, 2.2), (FLESH, 8.0), (LOSES, 0.4)])
            .varies(0.12),
            // (A ring of muscle, that keeps them together.)
            place("lips", 2.0, ball([0.0, -3.4, 11.3], [2.35, 1.0, 2.2], 0.7)).says(&[
                (HELD, 9.0),
                (SUN, 0.6),
                (LOSES, 1.3),
            ]),
        ]);
        let cheek = place("cheek", 7.0, ball([5.0, -1.2, 7.8], [3.8, 5.4, 4.4], 0.6))
            .says(&[
                (SUN, 0.7),
                (BENT, 0.5),
                (FLESH, 13.0),
                (HELD, 0.68),
                (BORNE, 20.0),
                (DERMIS, 1.35),
                (OIL, 0.45),
            ])
            .varies(0.12)
            .holds([
                place(
                    "over the jaw",
                    3.0,
                    ball([5.0, -5.0, 7.0], [2.9, 2.8, 3.4], 0.15),
                )
                // (The thickest of its flesh, and the loosest: it gives a little more.)
                .says(&[
                    (FLESH, 13.0),
                    (HELD, 0.40),
                    (BORNE, 1.4),
                    (SUN, 0.45),
                    (GIVES, 0.36),
                ])
                .varies(0.14),
                // (What holds a cheek: to its bone, to the muscle that chews, and to the jaw, in front of what comes down.)
                place(
                    "ligament of the cheekbone",
                    1.0,
                    ball([5.3, 1.35, 7.8], [1.2, 0.6, 1.4], 0.4),
                )
                .says(&[(HELD, 30.0), (FLESH, 7.0)]),
                place(
                    "ligaments of the jaw muscle",
                    1.0,
                    band(&[[6.2, 0.2, 6.4], [6.1, -2.0, 6.0], [5.9, -3.6, 5.6]], 0.6),
                )
                .says(&[(HELD, 4.0)]),
            ]);
        place("head", 30.0, |_| 1.0)
            .says(&[(SUN, 0.45), (FLESH, 7.0), (HELD, 3.0)])
            .varies(0.12)
            .holds([
                place("scalp", 20.0, |p: Vec3| {
                    lisse(0.085, 0.105, p.y + 0.55 * (0.04 - p.z).max(0.0))
                })
                .says(&[
                    (SUN, 0.3),
                    (BENT, 0.1),
                    (FLESH, 5.0),
                    (HELD, 60.0),
                    (DERMIS, 1.7),
                    (LATER, 2.0),
                    (OIL, 0.8),
                ])
                .varies(0.10)
                .holds([
                    // (Temples turn first, then the front and the top; the nape last, and it is never shed.)
                    place("front", 8.0, ball([0.0, 11.0, 6.0], [7.0, 4.0, 5.0], 0.5)).says(&[
                        (SHEDS, 0.9),
                        (LATER, 0.0),
                        (SUN, 0.45),
                    ]),
                    place(
                        "receding corners",
                        4.0,
                        ball([4.6, 10.4, 5.6], [2.8, 3.0, 4.0], 0.4),
                    )
                    .says(&[(SHEDS, 1.0), (LATER, -2.0), (SUN, 0.45)])
                    .varies(0.15),
                    place("crown", 8.0, ball([0.0, 14.0, -3.0], [5.5, 4.0, 5.5], 0.35))
                        .says(&[(SHEDS, 0.95), (LATER, 3.0), (SUN, 0.6)])
                        .varies(0.15),
                ]),
                place(
                    "sides of the head",
                    8.0,
                    ball([7.6, 4.0, -0.5], [3.4, 6.0, 6.0], 0.6),
                )
                .says(&[(LATER, -4.0), (HELD, 40.0), (FLESH, 5.0), (SUN, 0.3)]),
                place("nape", 8.0, ball([0.0, -3.0, -8.0], [8.0, 6.5, 5.0], 0.5)).says(&[
                    (LATER, 8.0),
                    (HELD, 20.0),
                    (SUN, 0.4),
                ]),
                place(
                    "forehead",
                    10.0,
                    ball([0.0, 8.0, 9.0], [7.2, 2.9, 5.0], 0.72),
                )
                .says(&[
                    (SUN, 0.85),
                    (BENT, 0.7),
                    (FLESH, 4.0),
                    (HELD, 3.0),
                    (DERMIS, 1.1),
                    (OIL, 0.75),
                ])
                .varies(0.10),
                cheek,
                place("jaw", 6.0, ball([7.0, -1.8, 4.2], [2.2, 4.4, 3.4], 0.5)).says(&[
                    (SUN, 0.45),
                    (FLESH, 9.0),
                    (HELD, 3.0),
                    (DERMIS, 1.3),
                ]),
                place("temple", 4.0, mist([6.7, 5.0, 5.2], [2.6, 3.4, 3.4])).says(&[
                    (SUN, 0.6),
                    (BENT, 0.4),
                    (FLESH, 8.0),
                    (HELD, 6.0),
                    (DERMIS, 1.0),
                    (LOSES, 3.2),
                    (OIL, 0.3),
                ]),
                // (Under a cheekbone, along the muscle that chews.)
                place(
                    "under the cheekbone",
                    3.0,
                    mist([5.9, -1.4, 6.6], [1.9, 2.4, 2.6]),
                )
                .says(&[(LOSES, 2.6)]),
                // (Its outer half has nothing over it but skin: it comes down.)
                place("brow", 4.0, ball([4.0, 6.0, 9.1], [2.9, 1.1, 2.6], 0.4))
                    .says(&[
                        (FLESH, 8.0),
                        (HELD, 0.95),
                        (DERMIS, 1.5),
                        (BENT, 0.7),
                        (SUN, 0.7),
                    ])
                    .varies(0.10),
                eye,
                place("nose", 4.0, ball([0.0, 0.7, 11.4], [2.1, 3.4, 3.4], 0.72))
                    .says(&[
                        (SUN, 1.0),
                        (BENT, 0.4),
                        (FLESH, 3.0),
                        (HELD, 50.0),
                        (DERMIS, 1.8),
                        (OIL, 1.0),
                        (LOSES, 0.0),
                    ])
                    .holds([
                        // (Its cartilages come apart from the bone, and it goes down.)
                        place(
                            "tip of the nose",
                            2.0,
                            ball([0.0, -0.6, 13.0], [1.7, 1.7, 2.6], 0.3),
                        )
                        .says(&[(HELD, 1.5), (BORNE, 2.0), (FLESH, 5.0)]),
                    ]),
                mouth,
                place("chin", 4.0, ball([0.0, -6.0, 10.2], [2.7, 1.5, 3.0], 0.6)).says(&[
                    (SUN, 0.5),
                    (BENT, 0.6),
                    (FLESH, 9.0),
                    (HELD, 9.0),
                    (DERMIS, 1.3),
                    (OIL, 0.7),
                ]),
                // (A mouth moves under a skin that is sewn to it along this line: the cheek comes over it.)
                place(
                    "from the nose to the mouth",
                    0.8,
                    band(
                        &[
                            [1.95, -0.5, 10.6],
                            [2.5, -1.7, 10.4],
                            [3.1, -3.0, 9.9],
                            [3.3, -3.9, 9.6],
                        ],
                        0.65,
                    ),
                )
                .says(&[(HELD, 9.0), (FLESH, 5.0), (BENT, 1.0), (LOSES, 0.8)])
                .varies(0.12),
                // (In front of the jowl, the skin is sewn to the jaw.)
                place(
                    "ligament of the jaw",
                    1.0,
                    band(
                        &[[2.9, -4.7, 9.7], [2.95, -5.6, 9.5], [3.05, -6.6, 8.8]],
                        0.8,
                    ),
                )
                .says(&[(HELD, 22.0), (BORNE, 400.0), (FLESH, 5.0), (LOSES, 0.7)]),
                place(
                    "under the chin",
                    6.0,
                    ball([0.0, -8.2, 5.8], [7.2, 2.7, 5.0], 0.4),
                )
                .says(&[
                    (SUN, 0.12),
                    (BENT, 0.6),
                    (FLESH, 10.0),
                    (HELD, 1.0),
                    (BORNE, 1.1),
                    (DERMIS, 1.0),
                    (OIL, 0.3),
                ])
                .varies(0.12),
                place("neck", 12.0, |p: Vec3| {
                    lisse(-0.088, -0.103, p.y + 0.35 * (p.z - 0.06).clamp(-0.03, 0.03))
                })
                .says(&[
                    (SUN, 0.5),
                    (BENT, 0.85),
                    (FLESH, 6.0),
                    (HELD, 0.55),
                    (BORNE, 2.5),
                    (DERMIS, 0.85),
                    (OIL, 0.15),
                    (LOSES, 1.3),
                    // (One thin sheet from the jaw to the chest, on a flat muscle: no ligament stops it on its way, and all of it gives a little.)
                    (GIVES, 0.09),
                ])
                .varies(0.12)
                .holds([
                    // (It goes on into the skin of the body, which bears it: where one becomes the other, and no higher.)
                    place("foot of the neck", 12.0, |p: Vec3| {
                        lisse(1.0, 0.80, crate::body::seam(p, &Line::default()))
                    })
                    .says(&[(HELD, 300.0), (BORNE, 400.0), (LOSES, 0.0)]),
                ]),
                place("ear", 6.0, |p: Vec3| crate::ear::leaf(p, None)).says(&[
                    (SUN, 0.8),
                    (BENT, 0.1),
                    (HELD, 900.0),
                    (BORNE, 900.0),
                    (FLESH, 1.0),
                    (LOSES, 0.0),
                ]),
            ])
    })
}

/// A body, on the ordinary one, arms held out (metres; its feet on the ground).
pub fn body() -> &'static Lieu {
    static ONE: OnceLock<Lieu> = OnceLock::new();
    ONE.get_or_init(|| {
        place("body", 200.0, |_| 1.0)
            .says(&[(SUN, 0.08), (BENT, 0.3), (DERMIS, 1.7), (OIL, 0.3)])
            .varies(0.12)
            .holds([
                place("top of the chest", 30.0, |p: Vec3| {
                    lisse(1.24, 1.36, p.y) * lisse(0.24, 0.16, p.x.abs())
                })
                .says(&[(SUN, 0.45), (DERMIS, 1.3)])
                .varies(0.10),
                place("arm", 60.0, |p: Vec3| lisse(0.20, 0.30, p.x.abs()))
                    .says(&[(SUN, 0.3), (DERMIS, 1.2)])
                    .varies(0.08)
                    .holds([
                        place("elbow", 8.0, |p: Vec3| {
                            (-((p.x.abs() - 0.43) / 0.035).powi(2)).exp()
                        })
                        .says(&[(BENT, 1.0), (OIL, 0.05)]),
                        place("forearm", 25.0, |p: Vec3| lisse(0.44, 0.52, p.x.abs()))
                            .says(&[(SUN, 0.6), (DERMIS, 1.0)])
                            .varies(0.08)
                            .holds([
                                // (Nothing of a body but a face sees more of the sun than a hand, and it has no fat to hide what goes.)
                                place("hand", 18.0, |p: Vec3| lisse(0.66, 0.70, p.x.abs()))
                                    .says(&[(SUN, 0.9), (BENT, 1.0), (DERMIS, 0.8), (OIL, 0.1)])
                                    .varies(0.12),
                            ]),
                    ]),
                place("leg", 90.0, |p: Vec3| lisse(0.88, 0.76, p.y))
                    .says(&[(SUN, 0.15), (DERMIS, 1.2)])
                    .varies(0.08)
                    .holds([
                        place("knee", 12.0, |p: Vec3| {
                            (-((p.y - 0.50) / 0.06).powi(2)).exp()
                        })
                        .says(&[(BENT, 1.0), (OIL, 0.05)]),
                        place("lower leg", 40.0, |p: Vec3| lisse(0.48, 0.40, p.y)).says(&[
                            (SUN, 0.25),
                            (OIL, 0.05),
                            (DERMIS, 1.0),
                        ]),
                    ]),
            ])
    })
}

/// An eye, from the point it turns about (metres; `x` towards its temple, `y` up, `z` out of it). What the lids cover has no sun; the cornea throws what comes from the side on
/// the edge by the nose, which has the most of all (M. Coroneo, 1993); lipids settle first in the edge of the cornea, above and below, where its vessels are.
pub fn eye() -> &'static Lieu {
    static ONE: OnceLock<Lieu> = OnceLock::new();
    ONE.get_or_init(|| {
        // (From the axis of the iris, in millimetres.)
        let far = |p: Vec3| p.x.hypot(p.y) * 1000.0;
        place("eye", 2.4, |_| 1.0)
            .says(&[(SUN, 0.35), (BENT, 0.2)])
            .varies(0.12)
            .holds([
                place("white", 2.4, move |p: Vec3| lisse(5.6, 6.2, far(p)))
                    .says(&[(SUN, 0.1)])
                    .varies(0.08)
                    .holds([place("between the lids", 0.9, |p: Vec3| {
                        lisse(0.0065, 0.0040, p.y.abs())
                    })
                    .says(&[(SUN, 0.8)])
                    .varies(0.10)
                    .holds([
                        place("by the nose", 0.4, |p: Vec3| {
                            lisse(-0.0055, -0.0068, p.x) * lisse(-0.0105, -0.0085, p.x)
                        })
                        .says(&[(SUN, 1.5)])
                        .varies(0.20),
                        place("by the temple", 0.4, |p: Vec3| {
                            lisse(0.0055, 0.0068, p.x) * lisse(0.0105, 0.0085, p.x)
                        })
                        .says(&[(SUN, 1.0)])
                        .varies(0.20),
                    ])]),
                place("cornea", 1.2, move |p: Vec3| lisse(6.0, 5.4, far(p)))
                    .says(&[(SUN, 0.7)])
                    .holds([
                        place("edge of the cornea", 1.2, move |p: Vec3| {
                            lisse(3.6, 4.4, far(p))
                        })
                        .says(&[(SUN, 0.35)])
                        .varies(0.16)
                        .holds([place(
                            "above and below",
                            0.8,
                            |p: Vec3| lisse(0.55, 0.85, p.y.abs() / p.x.hypot(p.y).max(1e-6)),
                        )
                        .says(&[(SUN, 0.75)])]),
                        place("lens", 0.9, move |p: Vec3| lisse(2.6, 2.0, far(p)))
                            .says(&[(SUN, 0.7)])
                            .varies(0.14),
                    ]),
            ])
    })
}

/// How the years went, on this person: read it at a place.
pub struct Years<'a> {
    places: Drawn<'a, MANY>,
    age: f32,
    /// How much of the sun their pigment stops.
    shade: f32,
    /// How much more light one side has had than the other: a window, a car.
    side: f32,
}

/// What the years made of a place.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Aged {
    /// What it goes through.
    pub lot: [f32; MANY],
    /// How old it is, in years: the age of its owner, had they had the lot of a cheek.
    pub age: f32,
}

impl Aged {
    /// How far it has come from what it was at twenty-five, to what it is at seventy (0 to 1, and some more).
    pub fn worn(&self) -> f32 {
        ((self.age - 25.0) / 45.0).clamp(0.0, 1.35)
    }
    /// How much of its spring it has lost (0 at twenty, nearly 1 when it is old): what it was bent to stays.
    pub fn slack(&self) -> f32 {
        (10.0 - self.firm()) / 9.0
    }
    /// How many times firmer than when it is old its flesh still is: ten at twenty. (Elastic fibres are not made again: what the sun and the years cut stays cut.)
    pub fn firm(&self) -> f32 {
        1.0 + 9.0 * (-(((self.age - 18.0).max(0.0)) / 27.0).powf(1.6)).exp()
    }
}

impl Years<'static> {
    pub fn head(g: &Genes) -> Self {
        Self::of(g, head())
    }
    pub fn body(g: &Genes) -> Self {
        Self::of(g, body())
    }
    /// Of an eye: one tells the nose from the temple there, not the left from the right.
    pub fn eye(g: &Genes) -> Self {
        Self {
            side: 0.0,
            ..Self::of(g, eye())
        }
    }
    fn of(g: &Genes, places: &'static Lieu) -> Self {
        // (The first draw is that of the whole person: their face and their hands share it.)
        let mut d = Dice(g.seed ^ 0xA6E5);
        let side = 0.09 * d.normal().clamp(-2.0, 2.0);
        Self {
            places: places.drawn(&mut || d.normal()),
            age: g.age,
            shade: 0.62 * lisse(0.2, 0.85, g.melanin),
            side,
        }
    }
}
impl Years<'_> {
    /// `p`: on the neutral head, or the ordinary body; `fine`: how small a place is worth looking into (metres).
    pub fn at(&self, p: Vec3, fine: f32) -> Aged {
        let lot = self.places.at(p, PLAIN, fine);
        // One part of ageing is the same for all that lives; the other is what light does, and there is twice as much of it on a nose as on a neck.
        let sun = lot.has[SUN] * (1.0 - self.shade) * (1.0 + self.side * p.x.signum());
        let usual = lot.own * (0.72 + 0.28 * sun / 0.7);
        // (Chances add up from place to place, and nobody ages twice as fast: past a fifth more than usual, it counts less and less.)
        let over = (usual - 1.0).max(0.0);
        let speed = usual.min(1.0) + 0.26 * (1.0 - (-over / 0.26).exp());
        // (Before twenty-five or so a body still builds: nothing of this shows.)
        let lived = (self.age - 18.0).max(0.0);
        Aged {
            lot: lot.has,
            age: self.age.min(18.0) + lived * speed,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn someone(seed: u64, age: f32, melanin: f32) -> Genes {
        Genes::drawn(seed, -1.0, age, melanin)
    }
    const NOSE: Vec3 = Vec3::new(0.0, 0.004, 0.128);
    const CHIN: Vec3 = Vec3::new(0.0, -0.086, 0.06);

    #[test]
    fn what_sees_the_sun_is_older_than_what_does_not() {
        let mean = |melanin: f32, p: Vec3| {
            (0..60)
                .map(|s| Years::head(&someone(s, 70.0, melanin)).at(p, 0.0).age)
                .sum::<f32>()
                / 60.0
        };
        let (nose, under) = (mean(0.1, NOSE), mean(0.1, CHIN));
        assert!(nose > under + 12.0, "{nose} {under}");
        // Pigment stops that light, not the years.
        let (dark, hidden) = (mean(0.9, NOSE), mean(0.9, CHIN));
        assert!(
            dark < nose - 8.0 && (hidden - under).abs() < 4.0,
            "{dark} {hidden}"
        );
        // A hand is older than a thigh.
        let at = |p: Vec3| {
            (0..60)
                .map(|s| Years::body(&someone(s, 70.0, 0.1)).at(p, 0.0).age)
                .sum::<f32>()
                / 60.0
        };
        assert!(at(Vec3::new(0.75, 1.4, 0.0)) > at(Vec3::new(0.1, 0.7, 0.0)) + 10.0);
    }

    #[test]
    fn an_eye_ages_where_its_lids_leave_it_open() {
        let mean = |p: [f32; 3]| {
            (0..60)
                .map(|s| {
                    Years::eye(&someone(s, 70.0, 0.1))
                        .at(Vec3::from(p) * 0.001, 0.0)
                        .age
                })
                .sum::<f32>()
                / 60.0
        };
        let (nose, temple) = (mean([-7.5, 0.0, 9.0]), mean([7.5, 0.0, 9.0]));
        let (open, covered) = (mean([5.0, 4.0, 10.0]), mean([0.0, 9.5, 7.0]));
        assert!(
            nose > temple + 4.0 && temple > open && open > covered + 4.0,
            "{nose} {temple} {open} {covered}"
        );
        // The edge of a cornea, above before beside.
        assert!(mean([0.0, 4.9, 11.0]) > mean([4.9, 0.0, 11.0]) + 4.0);
    }

    #[test]
    fn a_place_is_told_by_the_smallest_place_it_is_in() {
        let y = Years::head(&someone(1, 60.0, 0.2));
        let lid = Vec3::new(0.032, 0.0465, 0.093);
        let (near, far) = (y.at(lid, 0.0), y.at(lid, 0.1));
        assert!(
            near.lot[DERMIS] < 0.4 && far.lot[DERMIS] > 1.0,
            "{near:?} {far:?}"
        );
        // The ligament that holds a cheek, in the cheek that hangs from it.
        let hold = |x: f32, y_: f32, z: f32| y.at(Vec3::new(x, y_, z) * 0.01, 0.0).lot[HELD];
        assert!(hold(5.3, 1.35, 7.8) > 15.0 * hold(5.4, -1.6, 7.6));
    }

    #[test]
    fn nobody_ages_the_same_everywhere_nor_as_another_does() {
        // How much older than their chin a nose is: from one to another, and from one eye to the other.
        let spread = |f: &dyn Fn(u64) -> f32| {
            let v: Vec<f32> = (0..200).map(f).collect();
            let m = v.iter().sum::<f32>() / 200.0;
            (v.iter().map(|x| (x - m).powi(2)).sum::<f32>() / 200.0).sqrt()
        };
        let at = |s: u64, p: Vec3| Years::head(&someone(s, 65.0, 0.1)).at(p, 0.0).age;
        let lid = |x: f32| Vec3::new(x, 0.0225, 0.092);
        let (whole, own, sides) = (
            spread(&|s| at(s, NOSE)),
            spread(&|s| at(s, lid(0.031)) - at(s, NOSE)),
            spread(&|s| at(s, lid(0.031)) - at(s, lid(-0.031))),
        );
        assert!((3.0..14.0).contains(&whole), "from one to another: {whole}");
        assert!((3.0..14.0).contains(&own), "from place to place: {own}");
        assert!((0.8..5.0).contains(&sides), "from side to side: {sides}");
    }

    #[test]
    fn flesh_is_firm_at_twenty_and_ten_times_less_when_old() {
        let at = |age: f32| Aged { lot: PLAIN, age }.firm();
        assert!(at(20.0) > 9.8 && at(45.0) < 5.5 && at(45.0) > 3.5 && at(85.0) < 1.4);
    }
}
