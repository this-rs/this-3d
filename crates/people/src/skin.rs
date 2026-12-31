//! A skin, from its pigments to its pores. Its colour is what melanin and blood leave of the light, each where a face has more of it: the nose, the cheeks and the
//! ears are red, the lids and the hollow of the eyes brown or blue, freckles where the sun falls. Its relief is what age has made of it: pores, the net of fine
//! lines between them, and the folds where the muscles pull. All of it is told in metres on the body.

use crate::genes::{Genes, lisse};
use crate::model::{Part, Quad};
use crate::noise::{cells, cloud, spots};
use crate::rays::each;
use crate::zones::{self, Place, SIDE};
use glam::{Vec2, Vec3};
use image::{Rgb, RgbImage};

/// The colour of a skin with this much melanin (0 to 1) and this much blood (1 is ordinary): that of its tissue.
pub fn tone(melanin: f32, blood: f32) -> Vec3 {
    crate::tissue::colour(melanin, blood)
}

pub(crate) fn to_picture(c: f32) -> f32 {
    if c < 0.003_130_8 {
        c * 12.92
    } else {
        1.055 * c.max(0.0).powf(1.0 / 2.4) - 0.055
    }
}
fn byte(c: f32) -> u8 {
    (c.clamp(0.0, 1.0) * 255.0).round() as u8
}

/// A surface laid flat: for each pixel of its picture, the triangle that covers it and where in it.
pub struct Flat {
    pub side: usize,
    who: Vec<u32>,
    at: Vec<Vec2>,
    corners: Vec<[u32; 3]>,
}

/// What a point of the skin is.
#[derive(Debug, Clone, Copy, Default)]
pub struct Point {
    pub neutral: Vec3,
    pub place: Vec3,
    pub normal: Vec3,
    pub seen: f32,
    pub flesh: f32,
    pub stands: f32,
    pub raised: f32,
}

impl Flat {
    /// The pictures of the faces of this part, `side` pixels wide.
    pub fn of(part: Part, quads: &[Quad], uv: &[Vec2], side: usize) -> Self {
        Self::laid(
            &mut quads.iter().filter(|q| q.part == part).flat_map(|q| {
                [[0usize, 1, 2], [0, 2, 3]]
                    .into_iter()
                    .filter(|t| q.at[t[1]] != q.at[t[2]])
                    .map(|t| (t.map(|k| q.at[k]), t.map(|k| uv[q.uv[k] as usize])))
                    .collect::<Vec<_>>()
            }),
            side,
        )
    }
    /// The same, of triangles: their points, and where each lies on the picture.
    pub fn laid(triangles: &mut dyn Iterator<Item = ([u32; 3], [Vec2; 3])>, side: usize) -> Self {
        let mut f = Self {
            side,
            who: vec![u32::MAX; side * side],
            at: vec![Vec2::ZERO; side * side],
            corners: Vec::new(),
        };
        {
            for (points, on) in triangles {
                let [a, b, c] = on.map(|p| p * side as f32);
                let (e, g) = (b - a, c - a);
                let det = e.perp_dot(g);
                if det.abs() < 1e-9 {
                    continue;
                }
                let (low, high) = (
                    a.min(b).min(c).floor().max(Vec2::ZERO),
                    a.max(b).max(c).ceil().min(Vec2::splat(side as f32)),
                );
                let rank = f.corners.len() as u32;
                f.corners.push(points);
                for y in low.y as usize..high.y as usize {
                    for x in low.x as usize..high.x as usize {
                        let p = Vec2::new(x as f32 + 0.5, y as f32 + 0.5) - a;
                        let (u, v) = (p.perp_dot(g) / det, e.perp_dot(p) / det);
                        if u >= -1e-4 && v >= -1e-4 && u + v <= 1.0002 {
                            f.who[y * side + x] = rank;
                            f.at[y * side + x] = Vec2::new(u, v);
                        }
                    }
                }
            }
        }
        f
    }
    pub fn covered(&self, i: usize) -> bool {
        self.who[i] != u32::MAX
    }
    pub fn read<T: Copy + std::ops::Mul<f32, Output = T> + std::ops::Add<Output = T>>(
        &self,
        i: usize,
        v: &[T],
    ) -> T {
        let c = self.corners[self.who[i] as usize];
        let t = self.at[i];
        v[c[0] as usize] * (1.0 - t.x - t.y) + v[c[1] as usize] * t.x + v[c[2] as usize] * t.y
    }
}

/// The points of the drawn surface, and what each sees.
pub struct Body<'a> {
    pub neutral: &'a [Vec3],
    pub places: &'a [Vec3],
    pub normals: &'a [Vec3],
    pub seen: &'a [f32],
    pub flesh: &'a [f32],
    /// How much each stands out of what surrounds it (millimetres).
    pub stands: &'a [f32],
    /// How much the folds of an ear raised each already (metres).
    pub raised: &'a [f32],
}

/// The pictures an engine reads: the colour, the slopes, what hides light with how rough it is, and the depth of the flesh with where pores and lines go on.
#[derive(Clone)]
pub struct Maps {
    pub colour: RgbImage,
    pub normal: RgbImage,
    pub sheet: RgbImage,
    pub flesh: RgbImage,
    #[cfg(test)]
    pub height_m: Vec<f32>,
    #[cfg(test)]
    pub height_valid: Vec<bool>,
}

/// Where the chance of this person is: the pores of one are not those of another.
pub(crate) fn grain(g: &Genes) -> Vec3 {
    let mut d = crate::genes::Dice(g.seed ^ 0x6A41);
    Vec3::new(d.both(), d.both(), d.both()) * 0.5
}

/// The height of the skin here, in metres, over its smooth shape: all but the folds that its life has left on it (`wear`).
fn height(g: &Genes, folds: &crate::ear::Folds, part: Part, p: Vec2, at: &Point, z: &Place) -> f32 {
    let q = at.place + grain(g);
    let old = ((g.age - 25.0) / 45.0).clamp(0.0, 1.2);
    let still = 1.0 - z.lips;
    // The pores: wide on the nose, round on the cheeks, small elsewhere; deeper with age.
    let (size, deep) = {
        let nose = z.nose * (1.0 - z.lid);
        let t = nose
            .max(0.75 * z.cheek)
            .max(0.5 * z.chin)
            .max(0.4 * z.forehead);
        (
            0.000_72 + 0.000_3 * t,
            (0.000_012 + 0.000_052 * t) * (0.8 + 0.6 * old),
        )
    };
    let mut h = 0.0;
    if still > 0.0 {
        let (a, _, who) = cells(q, size, 301);
        h -= deep
            * still
            * (1.0 - 0.8 * z.lid)
            * (1.0 - 0.7 * z.ear)
            * (0.35 + 0.65 * who)
            * lisse(0.36, 0.05, a);
        // The fine net: two sizes of plates, whose seams are the lines.
        let net = |size: f32, s: u32| {
            let (a, b, _) = cells(
                q + Vec3::splat(cloud(q, size * 3.0, s + 9) * size * 0.3),
                size,
                s,
            );
            (-((b - a) / 0.16).powi(2)).exp()
        };
        h -= (0.000_009 + 0.000_014 * old + 0.000_008 * z.lid + 0.000_010 * z.neck)
            * still
            * (0.6 + 0.4 * cloud(q, 0.004, 309))
            * net(0.001_05, 311);
        h -= 0.000_007 * still * net(0.000_55, 321);
        // Its waves, and what age slackens.
        // (And small bumps: a clogged pore, a mark.)
        h += 0.000_06
            * spots(
                q,
                0.0085,
                0.10 + 0.05 * z.cheek + 0.05 * z.forehead,
                [0.000_4, 0.000_9],
                335,
            )
            * (1.0 - z.lid);
        h += (0.000_016 + 0.000_034 * old) * cloud(q, 0.0021, 330)
            + 0.000_007 * cloud(q, 0.000_8, 332)
            + (0.000_02 + 0.000_05 * old) * cloud(q, 0.0055, 331) * (1.0 - z.lid);
    }
    // The lips: fine furrows across them.
    if z.lips > 0.0 {
        let x = p.x + 5.0 * cloud(q, 0.004, 341) + 2.0 * cloud(q, 0.0014, 342);
        let across = |step: f32, s: u32| {
            let k = x / step;
            let c = k.floor();
            let w = |c: f32| crate::noise::draw(glam::IVec3::new(c as i32, 0, 0), s);
            let t = k - c;
            let d = (t - 0.25 - 0.5 * w(c)).abs();
            (0.35 + 0.65 * w(c + 77.0)) * (-(d / 0.16).powi(2)).exp()
        };
        h -= z.lips
            * (0.000_055 * across(8.0, 343) + 0.000_032 * across(3.7, 344))
            * (1.0 + 0.8 * old);
        // (And, across those, the plates of a lip that dries.)
        let (a, b, _) = cells(q * Vec3::new(1.0, 1.8, 1.4), 0.001_35, 346);
        h -= z.lips * 0.000_022 * (-((b - a) / 0.12).powi(2)).exp();
        h += z.lips * 0.000_012 * cloud(q, 0.000_7, 345);
    }
    if part == Part::Face {
        // The folds of an ear, where they are finer than its points.
        if z.ear > 0.0 {
            h += (crate::ear::relief(
                folds,
                Vec3::new(-at.neutral.x.abs(), at.neutral.y, at.neutral.z),
                Vec2::new(p.x.min(SIDE - p.x), p.y),
            ) - at.raised)
                .clamp(-0.0006, 0.0006);
        }
        // The rim of the lips.
        h += 0.000_16 * (-((zones::lips(p) + 2.0) / 5.0).powi(2)).exp();
    }
    h
}

/// The colour of the skin here, in light.
fn colour(g: &Genes, p: Vec2, at: &Point, z: &Place) -> Vec3 {
    let q = at.neutral;
    let own = (g.seed as u32).wrapping_mul(977) & 0xffff;
    let old = ((g.age - 25.0) / 45.0).clamp(0.0, 1.2);
    // What the sun has reached: what looks up and out.
    let sun = (0.45 + 0.4 * at.normal.y + 0.25 * at.normal.z.max(0.0)).clamp(0.05, 1.0)
        * lisse(-15.0, -8.0, q.y * 100.0).max(0.4)
        * (1.0 - 0.8 * z.scalp);
    let fair = 1.0 - lisse(0.1, 0.55, g.melanin);
    let mut m = g.melanin;
    let deep = 0.25 + g.melanin;
    m += deep
        * (0.05 * (sun - 0.5) + 0.08 * z.hollow + 0.05 * z.lid + 0.04 * z.forehead
            - 0.045 * z.cheek * (1.0 - z.beard)
            - 0.05 * z.neck);
    // What a real skin was measured to vary by, at each scale: in pigment, in blood, and in how light it is. (`matched`)
    let [dm, db, dw] = crate::matched::varies(q, z.cheek.max(z.nose).max(0.6 * z.chin), own);
    // (The pigment follows how much of it there is; it is a dark skin that has the most to lose or gain.)
    m += dm * (deep / 0.31).min(2.2) + 0.04 * deep * cloud(q, 0.03, own + 4);
    let freckles =
        g.freckles * fair * sun * lisse(0.25, 0.9, z.cheek.max(z.nose).max(0.5 * z.forehead) + 0.2);
    m += 0.5
        * freckles
        * spots(
            q,
            0.0034,
            0.8 * freckles.sqrt(),
            [0.000_45, 0.001_5],
            own + 10,
        )
        + 0.3
            * freckles
            * spots(
                q,
                0.0021,
                0.7 * freckles.sqrt(),
                [0.000_3, 0.000_8],
                own + 11,
            );
    m += sun * 0.11 * spots(q, 0.0036, 0.07 + 0.06 * old, [0.000_3, 0.000_9], own + 20)
        + sun
            * old
            * (0.17 * spots(q, 0.012, 0.03 + 0.2 * old, [0.0009, 0.0032], own + 30)
                + 0.05 * deep * cloud(q, 0.012, own + 31));
    let mole = spots(q, 0.027, 0.03, [0.000_45, 0.001_3], own + 40);
    // Its blood.
    let mut b = g.blood + crate::limbs::MORE;
    b += 0.55 * z.nose
        + 0.6 * z.cheek
        + z.ear * (0.75 + 0.55 * lisse(0.85, 0.25, at.seen))
        + 0.3 * z.chin
        + 0.35 * z.lid
        + 0.5 * z.canthus
        - 0.25 * z.forehead
        - 0.2 * z.neck
        - 0.25 * z.beard;
    b += db + 0.3 * cloud(q, 0.018, own + 52);
    b +=
        0.8 * spots(
            q,
            0.0085,
            0.10 + 0.05 * z.cheek + 0.05 * z.forehead,
            [0.000_4, 0.000_9],
            335,
        ) * (1.0 - z.lid);
    b += 1.3 * spots(q, 0.02, 0.05 + 0.05 * old, [0.000_4, 0.000_9], own + 60) * (1.0 - z.scalp);
    // (Small vessels, on a nose and cheeks that have lived.)
    let vessel = {
        let (a, c, _) = cells(
            q + Vec3::splat(0.0009 * cloud(q, 0.0016, own + 71)),
            0.0042,
            own + 70,
        );
        (-((c - a) / 0.028).powi(2)).exp()
    };
    b += 0.9
        * vessel
        * old
        * fair
        * z.nose.max(z.cheek)
        * lisse(0.0, 0.5, cloud(q, 0.011, own + 72));
    // Where it is drawn over a ridge — the cartilage of an ear, the bridge of a nose, a cheekbone — the blood is pressed out of it, and it is paler and yellower; it
    // gathers in the hollows.
    let ridge = lisse(0.05, 0.7, at.stands) - lisse(-0.05, -0.7, at.stands);
    b -= (0.32 + 0.3 * z.ear) * ridge * (1.0 - z.lips);
    m -= 0.02 * ridge * (0.4 + g.melanin) * (1.0 - z.lips);
    let mut c = tone(m.clamp(0.0, 1.0), b);
    // How light it is, from one part of a face to another: a forehead is lighter than its temples, the hollow under an eye darker. (The means of the same skin, zone by zone.)
    c *= (dw + 0.08 * z.forehead
        - 0.05 * z.hollow
        - 0.10
            * lisse(5.2, 7.2, q.x.abs() * 100.0)
            * lisse(-1.0, 2.0, q.y * 100.0)
            * (1.0 - z.ear)
        - 0.07 * z.neck
        + 0.03 * z.cheek)
        .exp();
    // Under thin skin, the veins: blue, and faint.
    let vein = {
        let (a, d, _) = cells(
            q * Vec3::new(1.0, 0.7, 1.0) + Vec3::splat(0.004 * cloud(q, 0.008, own + 81)),
            0.021,
            own + 80,
        );
        (-((d - a) / 0.05).powi(2)).exp()
    };
    c *= Vec3::ONE.lerp(
        Vec3::new(0.86, 0.95, 1.0),
        fair * vein
            * (0.4 * z.hollow
                + 0.3 * z.lid
                + 0.25 * lisse(5.5, 7.0, q.x.abs() * 100.0) * lisse(3.0, 5.0, q.y * 100.0)),
    );
    c *= Vec3::ONE.lerp(Vec3::new(0.9, 0.93, 1.0), 0.55 * z.hollow * fair);
    // Lips: blood under a skin that has almost no pigment; on dark people, brown above and rose inside.
    if z.lips > 0.0 {
        let inner = lisse(6.0, 40.0, zones::lips(p));
        let dark = lisse(0.45, 0.85, g.melanin);
        let rose = tone(
            (g.melanin * (0.86 + 0.16 * dark - (0.3 - 0.12 * dark) * inner * z.lower) + 0.015)
                .clamp(0.0, 1.0),
            1.0 + (1.35 + 0.45 * z.lower + 1.9 * inner) * (1.0 - 0.25 * old) * (1.0 - 0.45 * dark),
        );
        let patch = 1.0 + 0.09 * cloud(q, 0.0028, own + 90) + 0.07 * cloud(q, 0.000_9, own + 91);
        let ripe = rose * Vec3::new(0.76, 0.63, 0.70) * patch;
        // (The rim is not a line: it fades over a millimetre, unevenly.)
        c = c.lerp(
            ripe,
            lisse(0.0, 1.0, z.lips + 0.18 * cloud(q, 0.0011, own + 92))
                * (0.62 + 0.38 * lisse(0.0, 14.0, zones::lips(p))),
        );
    }
    c = c.lerp(tone((g.melanin * 0.55 + 0.52).min(1.0), 1.0), 0.8 * mole);
    // What was shaved is still there, under the skin: a blue shadow, and a dark point to each hair.
    let shaved = if g.sex > 0.0 {
        z.beard
            * (0.25 + 0.75 * g.hair.brown)
            * (1.0 - 0.75 * g.hair.grey)
            * if g.hair.beard < 0.002 { 1.0 } else { 0.6 }
    } else {
        0.0
    };
    let under = (shaved * 0.55)
        .max(z.scalp * (0.35 + 0.65 * g.hair.brown) * (1.0 - 0.7 * g.hair.grey) * 0.8);
    if under > 0.0 {
        let (a, _, who) = cells(q, 0.000_82, own + 100);
        c *= Vec3::ONE.lerp(Vec3::new(0.8, 0.86, 0.9), 0.75 * under)
            * (1.0 - 0.55 * under * (0.4 + 0.6 * who) * lisse(0.22, 0.08, a));
    }
    // Under hair that stands, the skin is in the shade of it, and takes its colour.
    let dye = crate::hair::dye(g.hair.brown, g.hair.red).lerp(Vec3::splat(0.4), g.hair.grey);
    let long = g.hair.sides + (g.hair.top - g.hair.sides) * lisse(6.5, 11.0, q.y * 100.0);
    let shade = (z.scalp * lisse(0.001, 0.010, long))
        .max(0.75 * z.brow * g.hair.brows.min(1.2) * (1.0 - 0.6 * g.hair.grey))
        .max(if g.sex > 0.0 {
            z.beard * lisse(0.002, 0.008, g.hair.beard)
        } else {
            0.0
        });
    c = c.lerp(
        c * (dye * 2.2 + Vec3::splat(0.16)).min(Vec3::ONE),
        0.8 * shade,
    );
    // The bottom of a pore holds shadow and grease.
    let (a, _, who) = cells(
        at.place + grain(g),
        0.000_72
            + 0.000_3
                * z.nose
                    .max(0.75 * z.cheek)
                    .max(0.5 * z.chin)
                    .max(0.4 * z.forehead),
        301,
    );
    c * (1.0
        - (0.12 + 0.36 * z.nose + 0.3 * z.cheek + 0.12 * z.forehead)
            * who
            * (1.0 - z.lips)
            * lisse(0.24, 0.04, a))
}

/// The pictures of one part of the skin of this person, `side` pixels wide.
pub fn paint(g: &Genes, part: Part, quads: &[Quad], uv: &[Vec2], body: &Body, side: usize) -> Maps {
    let flat = Flat::of(part, quads, uv, side);
    let unit = side as f32 / SIDE;
    let point = |i: usize| Point {
        neutral: flat.read(i, body.neutral),
        place: flat.read(i, body.places),
        normal: flat.read(i, body.normals).normalize_or(Vec3::Y),
        seen: flat.read(i, body.seen).clamp(0.0, 1.0),
        flesh: flat.read(i, body.flesh).clamp(0.0, 1.0),
        stands: flat.read(i, body.stands),
        raised: flat.read(i, body.raised),
    };
    let on = |i: usize| Vec2::new((i % side) as f32 + 0.5, (i / side) as f32 + 0.5) / unit;
    let worth = |i: usize, by: usize| worth(&flat, body.places, i, by);
    let (gone, folds) = (g.hair.gone, crate::ear::Folds::of(g));
    // (The picture of a face is a little over thirty centimetres wide.)
    let worn = (part == Part::Face)
        .then(|| crate::wear::folds(g, &crate::wear::Habits::of(g), 0.315 / side as f32));
    pictures(&flat, body.places, tone(g.melanin, g.blood), |i| {
        let (p, at) = (on(i), point(i));
        let z = zones::place(part, p, at.neutral * 100.0, gone);
        let fine = worth(i, 1)
            .unwrap_or(0.000_05)
            .max(worth(i, side).unwrap_or(0.000_05));
        let c = colour(g, p, &at, &z);
        // Inside a nostril it is a wet lining, red, and the light that comes through the wing of the nose keeps it from being black.
        let nostril =
            z.nose * lisse(0.34, 0.08, at.seen) * (1.0 - z.lips) * lisse(410.0, 430.0, p.y);
        let c = c.lerp(
            Vec3::new(0.26, 0.075, 0.05) * (1.0 - 0.45 * g.melanin),
            0.85 * nostril,
        );
        // How it shines: oily in the middle of the face, dry on the cheeks; the lips are moist.
        let oil = (z.nose + 0.7 * z.forehead + 0.35 * z.chin).min(1.0);
        let rough = (0.5 - 0.12 * oil
            + 0.06 * z.neck
            + 0.05 * cloud(at.place, 0.0016, 880)
            + 0.04 * cloud(at.place, 0.007, 881))
            * (1.0 - z.lips)
            + (0.36 + 0.05 * cloud(at.place, 0.0012, 882)) * z.lips;
        let keeps = 1.0 - z.lips;
        // (What its life has left on it, and the light that does not reach the bottom of that.)
        let (lifts, hides) = worn
            .as_ref()
            .map_or((0.0, 0.0), |w| w.carved(crate::wear::cell(p), fine));
        let high = height(g, &folds, part, p, &at, &z) + lifts * keeps;
        let hidden = hides * keeps;
        Texel {
            colour: c,
            high,
            seen: (at.seen * (1.0 - 0.85 * z.ear * lisse(0.3, 0.08, at.seen)) * (1.0 - hidden))
                .max(0.2 * nostril),
            rough,
            flesh: at.flesh,
            grain: (0.62 + 0.25 * oil + 0.15 * z.cheek + 0.2 * z.neck - 0.25 * z.lid) * keeps,
        }
    })
}

/// What a point of a picture is: its colour (in light), its height (metres) over the shape, how much of the outside it sees, how rough it is, how deep the flesh under it is (1:
/// nothing goes through), and how much of the grain of a skin goes on in it.
#[derive(Clone, Copy, Default)]
pub struct Texel {
    pub colour: Vec3,
    pub high: f32,
    pub seen: f32,
    pub rough: f32,
    pub flesh: f32,
    pub grain: f32,
}

/// What a pixel of the picture is worth on the body, along each of its sides.
fn worth(flat: &Flat, places: &[Vec3], i: usize, by: usize) -> Option<f32> {
    let side = flat.side;
    let unit = side as f32 / SIDE;
    let step = (unit * 2.0).max(1.0) as usize;
    let (x, y) = (i % side, i / side);
    let (a, b) = if by == 1 {
        (i.wrapping_sub(step), i + step)
    } else {
        (i.wrapping_sub(step * side), i + step * side)
    };
    if (by == 1 && (x < step || x + step >= side))
        || (by != 1 && (y < step || y + step >= side))
        || !flat.covered(a)
        || !flat.covered(b)
    {
        return None;
    }
    let d = flat.read(a, places).distance(flat.read(b, places)) / (2 * step) as f32;
    (d < 0.0032 / unit).then_some(d.max(1e-6))
}

/// The pictures of a surface laid flat, each of their points made by `make`; what no triangle covers and is far from any is `plain`.
pub fn pictures(
    flat: &Flat,
    places: &[Vec3],
    plain: Vec3,
    make: impl Fn(usize) -> Texel + Sync,
) -> Maps {
    #[derive(Clone, Copy, Default)]
    struct Kept {
        colour: [u8; 3],
        high: f32,
        sheet: [u8; 3],
        flesh: [u8; 3],
    }
    let side = flat.side;
    let unit = side as f32 / SIDE;
    let worth = |i: usize, by: usize| worth(flat, places, i, by);
    let texels: Vec<Kept> = each(side * side, |i| {
        if !flat.covered(i) {
            return Kept::default();
        }
        let t = make(i);
        Kept {
            colour: t.colour.to_array().map(|x| byte(to_picture(x))),
            high: t.high,
            sheet: [byte(t.seen), byte(t.rough), 255],
            flesh: [t.flesh, 0.0, t.grain].map(|x| byte(to_picture(x))),
        }
    });
    let slope = |i: usize, by: usize| -> f32 {
        let (x, y) = (i % side, i / side);
        if (by == 1 && (x == 0 || x + 1 == side))
            || (by != 1 && (y == 0 || y + 1 == side))
            || !flat.covered(i - by)
            || !flat.covered(i + by)
        {
            return 0.0;
        }
        worth(i, by).map_or(0.0, |w| {
            ((texels[i + by].high - texels[i - by].high) / (2.0 * w)).clamp(-1.5, 1.5)
        })
    };
    let normals: Vec<[u8; 3]> = each(side * side, |i| {
        if flat.covered(i) {
            (Vec3::new(-slope(i, 1), slope(i, side), 1.0).normalize() * 127.5 + 127.5)
                .to_array()
                .map(|c| c.round() as u8)
        } else {
            [128, 128, 255]
        }
    });
    // Past its edges, each picture goes on a little: a smaller copy of it, read from afar, must not find black there.
    let mut from: Vec<u32> = (0..side * side)
        .map(|i| if flat.covered(i) { i as u32 } else { u32::MAX })
        .collect();
    for turn in 0..(8.0 * unit) as usize {
        let was = from.clone();
        for i in 0..side * side {
            if was[i] == u32::MAX {
                let (x, y) = (i % side, i / side);
                let near = [
                    (x > 0).then(|| i - 1),
                    (x + 1 < side).then(|| i + 1),
                    (y > 0).then(|| i - side),
                    (y + 1 < side).then(|| i + side),
                ];
                if let Some(k) = near
                    .iter()
                    .cycle()
                    .skip(turn % 4)
                    .take(4)
                    .flatten()
                    .find(|k| was[**k] != u32::MAX)
                {
                    from[i] = was[*k];
                }
            }
        }
    }
    let plain = plain.to_array().map(|x| byte(to_picture(x)));
    let picture = |of: usize, get: &(dyn Fn(usize) -> [u8; 3] + Sync), otherwise: [u8; 3]| {
        let k = side / of;
        RgbImage::from_fn(of as u32, of as u32, |x, y| {
            let (mut s, mut n) = ([0u32; 3], 0);
            for j in 0..k {
                for i in 0..k {
                    let f = from[(y as usize * k + j) * side + x as usize * k + i];
                    if f != u32::MAX {
                        let c = get(f as usize);
                        for q in 0..3 {
                            s[q] += u32::from(c[q]);
                        }
                        n += 1;
                    }
                }
            }
            Rgb(if n == 0 {
                otherwise
            } else {
                s.map(|v| ((v + n / 2) / n) as u8)
            })
        })
    };
    Maps {
        colour: picture(side, &|i| texels[i].colour, plain),
        normal: picture(side, &|i| normals[i], [128, 128, 255]),
        sheet: picture(side / 2, &|i| texels[i].sheet, [255, 130, 255]),
        flesh: picture(side / 4, &|i| texels[i].flesh, [255, 0, 80]),
        #[cfg(test)]
        height_m: texels.iter().map(|t| t.high).collect(),
        #[cfg(test)]
        height_valid: (0..side * side).map(|i| flat.covered(i)).collect(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tones_darken_and_redden_as_they_should() {
        for i in 0..20 {
            let (a, b) = (tone(i as f32 / 20.0, 1.0), tone((i + 1) as f32 / 20.0, 1.0));
            assert!(a.cmpgt(b).all(), "more pigment, less light");
            assert!(a.x > a.y && a.y > a.z);
        }
        let (pale, flush) = (tone(0.1, 0.7), tone(0.1, 2.0));
        assert!(flush.x / flush.y > pale.x / pale.y * 1.2);
        assert!(
            tone(1.0, 2.0).x / tone(1.0, 2.0).y / (tone(1.0, 0.7).x / tone(1.0, 0.7).y)
                < flush.x / flush.y / (pale.x / pale.y),
            "blood shows less on a dark skin"
        );
    }
}

// Append this qualification test to crates/people/src/skin.rs in a disposable branch.
// Add sha2 = "0.11.3" to that crate's dev-dependencies (already locked in workspace).
// In Maps, add test-only fields:
//   #[cfg(test)] pub height_m: Vec<f32>,
//   #[cfg(test)] pub height_valid: Vec<bool>,
// In pictures() return Maps literal, add:
//   #[cfg(test)] height_m: texels.iter().map(|t| t.high).collect(),
//   #[cfg(test)] height_valid: (0..side*side).map(|i| flat.covered(i)).collect(),
#[test]
#[ignore = "expensive native qualification; run explicitly in isolated cloud/CI"]
fn iris_skin_native_v55_identity_and_maps() {
    use crate::{design::Design, glb, skin::Maps};
    use serde_json::Value;
    use sha2::{Digest, Sha256};
    use std::{collections::BTreeMap, path::Path};
    const RECIPE: &str = r###"{"seed":31,"sex":"woman","age":26,"height":1.72,"skin":0.30,"eyes":"hazel","face":{"jaw width":-0.07,"chin width":-0.02,"chin forward":0.26,"eye opening":0.24,"eye width":0.30,"mouth corners":0.30,"nose width":-0.39},"hair":{"top":0.42,"sides":0.32,"curl":0.14,"grey":0,"red":0.19,"brown":0.61},"wears":{"top":"sports top","top_colour":"#23242b","bottom":"leggings","bottom_colour":"#232329","shoes":"trainers","shoes_colour":"#efece8"},"for":"lead"}"###;
    // Exact V55 bytes are private. Compare strict SHA256 geometry fingerprints, not an uploaded GLB.
    const EXPECT: [(&str, &str); 3] = [
        (
            "face",
            "8f5f63b1e8eb84e83b212031f092bfe902158674817a91ba54771a73c255ed93",
        ),
        (
            "head",
            "140bd13ab566326c3e348f8f75e7ef7307fe4e1df0f353b4ae19fc32df3961ae",
        ),
        (
            "body",
            "7cf1d414356a1e5543083653e9c22bf9480095cc212fff6c17545991306a5694",
        ),
    ];
    fn u32le(b: &[u8]) -> usize {
        u32::from_le_bytes(b.try_into().unwrap()) as usize
    }
    fn val(v: &Value) -> usize {
        v.as_u64().unwrap() as usize
    }
    fn opt(v: &Value, key: &str) -> usize {
        v.get(key).map(val).unwrap_or(0)
    }
    fn fingerprints(glb: &[u8]) -> BTreeMap<String, String> {
        assert_eq!(&glb[..4], b"glTF");
        let size = u32le(&glb[12..16]);
        assert_eq!(&glb[16..20], b"JSON");
        let doc: Value = serde_json::from_slice(&glb[20..20 + size]).unwrap();
        assert_eq!(&glb[24 + size..28 + size], b"BIN\0");
        let bin = &glb[28 + size..];
        let mut out = BTreeMap::new();
        for mesh in doc["meshes"].as_array().unwrap() {
            for primitive in mesh["primitives"].as_array().unwrap() {
                let name = doc["materials"][val(&primitive["material"])]["name"]
                    .as_str()
                    .unwrap();
                if !["face", "head", "body"].contains(&name) {
                    continue;
                }
                let mut fields = BTreeMap::new();
                fields.insert("indices".to_owned(), val(&primitive["indices"]));
                for (key, idx) in primitive["attributes"].as_object().unwrap() {
                    fields.insert(key.clone(), val(idx));
                }
                if let Some(targets) = primitive["targets"].as_array() {
                    for (t, target) in targets.iter().enumerate() {
                        for (key, idx) in target.as_object().unwrap() {
                            fields.insert(format!("target{t}.{key}"), val(idx));
                        }
                    }
                }
                let mut digest = Sha256::new();
                for (key, index) in fields {
                    let a = &doc["accessors"][index];
                    assert!(
                        a.get("sparse").is_none(),
                        "sparse identity needs separate decoder"
                    );
                    let v = &doc["bufferViews"][val(&a["bufferView"])];
                    let scalar = match val(&a["componentType"]) {
                        5120 | 5121 => 1,
                        5122 | 5123 => 2,
                        5125 | 5126 => 4,
                        _ => panic!("scalar"),
                    };
                    let cols = match a["type"].as_str().unwrap() {
                        "SCALAR" => 1,
                        "VEC2" => 2,
                        "VEC3" => 3,
                        "VEC4" => 4,
                        "MAT4" => 16,
                        _ => panic!("shape"),
                    };
                    let width = scalar * cols;
                    let count = val(&a["count"]);
                    let start = opt(v, "byteOffset") + opt(a, "byteOffset");
                    let stride = v.get("byteStride").map(val).unwrap_or(width);
                    if key == "POSITION" {
                        let mut profile = [None::<f32>; 17];
                        assert_eq!(width, 12);
                        for i in 0..count {
                            let b = &bin[start + i * stride..start + i * stride + width];
                            let f = |k| f32::from_le_bytes(b[k..k + 4].try_into().unwrap());
                            let (x, y, z) = (f(0), f(4), f(8));
                            if x.abs() < 0.006 && (1.43..1.60).contains(&y) {
                                let j = ((y - 1.43) / 0.01).floor() as usize;
                                if j < profile.len() {
                                    profile[j] = Some(profile[j].map_or(z, |old| old.max(z)));
                                }
                            }
                        }
                        println!(
                            "{name} exported sagittal front profile 10mm bins [1.43,1.60)m z(m): {profile:?}"
                        );
                    }
                    digest.update(key.as_bytes());
                    digest.update([0]);
                    digest.update(((width * count) as u64).to_le_bytes());
                    let mut component = Sha256::new();
                    for i in 0..count {
                        let bytes = &bin[start + i * stride..start + i * stride + width];
                        digest.update(bytes);
                        component.update(bytes);
                    }
                    let component: String = component
                        .finalize()
                        .iter()
                        .map(|x| format!("{x:02x}"))
                        .collect();
                    println!("{name}.{key} count={count} sha256={component}");
                }
                assert!(
                    out.insert(
                        name.to_owned(),
                        digest
                            .finalize()
                            .iter()
                            .map(|x| format!("{x:02x}"))
                            .collect()
                    )
                    .is_none()
                );
            }
        }
        out
    }
    fn quant(mut v: Vec<f32>, p: f32) -> f32 {
        assert!(!v.is_empty() && v.iter().all(|v| v.is_finite()));
        v.sort_unstable_by(f32::total_cmp);
        v[((v.len() - 1) as f32 * p).round() as usize]
    }
    fn metrics(name: &str, m: &Maps, side: usize) {
        assert_eq!(m.height_m.len(), m.height_valid.len());
        let h: Vec<_> = m
            .height_m
            .iter()
            .zip(&m.height_valid)
            .filter_map(|(&h, &ok)| ok.then_some(h))
            .collect();
        assert!(h.iter().all(|h| h.is_finite()));
        let angle: Vec<_> = m
            .normal
            .pixels()
            .map(|p| {
                let x = p[0] as f32 / 127.5 - 1.;
                let y = p[1] as f32 / 127.5 - 1.;
                let z = p[2] as f32 / 127.5 - 1.;
                (x * x + y * y).sqrt().atan2(z).to_degrees()
            })
            .collect();
        let rough: Vec<_> = m.sheet.pixels().map(|p| p[1] as f32 / 255.).collect();
        let hq = [
            quant(h.clone(), 0.05),
            quant(h.clone(), 0.5),
            quant(h, 0.95),
        ]
        .map(|x| x * 1_000_000.);
        println!(
            "{name} finish={side} normal={}x{} height_um={hq:?} tilt_deg_med_q95=[{},{}] rough_med_q95=[{},{}]",
            m.normal.width(),
            m.normal.height(),
            quant(angle.clone(), 0.5),
            quant(angle, 0.95),
            quant(rough.clone(), 0.5),
            quant(rough, 0.95)
        );
        if let Some(path) = std::env::var_os("IRIS_SKIN_OUT") {
            let dir = Path::new(&path);
            std::fs::create_dir_all(dir).unwrap();
            for (tag, img) in [
                ("colour", &m.colour),
                ("normal", &m.normal),
                ("sheet", &m.sheet),
                ("flesh", &m.flesh),
            ] {
                img.save(dir.join(format!("{name}-{side}-{tag}.png")))
                    .unwrap();
            }
            let mut raw = Vec::with_capacity(m.height_m.len() * 5);
            for (&h, &ok) in m.height_m.iter().zip(&m.height_valid) {
                raw.extend(h.to_le_bytes());
                raw.push(u8::from(ok));
            }
            std::fs::write(
                dir.join(format!("{name}-{side}-height-f32le-plus-valid.u8")),
                raw,
            )
            .unwrap();
        }
    }
    let mut verified = None;
    for side in [2048, 4096] {
        let mut design = Design::read(RECIPE).unwrap();
        design.finish.side = side;
        let person = design.person().unwrap();
        let clips = design.plays(&person);
        let glb = glb::write_as(
            &person,
            &clips
                .iter()
                .map(|(n, p)| (n.as_str(), p.clone()))
                .collect::<Vec<_>>(),
            design.form,
        )
        .unwrap();
        let signatures = fingerprints(&glb);
        println!("V55 identity candidate {side}: {signatures:?}");
        metrics("face", &person.skins[0].1, side);
        metrics("head", &person.skins[1].1, side);
        metrics("body", &person.body.as_ref().unwrap().skin.2, side);
        if let Some(old) = verified.as_ref() {
            assert_eq!(old, &signatures, "map resolution changed geometry");
        }
        verified = Some(signatures);
    }
    let final_sig = verified.unwrap();
    for (name, expected) in EXPECT {
        assert_eq!(
            final_sig.get(name).map(String::as_str),
            Some(expected),
            "V55 exact identity refusal; recipe/native pipeline not equivalent"
        );
    }
}
