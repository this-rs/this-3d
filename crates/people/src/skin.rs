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
}

/// A fold: the way it goes on the picture, how wide it is (metres), how deep a life makes it, from which age, and what pulls it.
struct Fold {
    line: &'static [(f32, f32)],
    wide: f32,
    deep: f32,
    from: f32,
}
/// The folds of the right half of a face; the left has the same, not quite.
const FOLDS: [Fold; 24] = [
    // The forehead, that lifts the brows.
    Fold {
        line: &[(300.0, 158.0), (400.0, 150.0), (512.0, 158.0)],
        wide: 0.0011,
        deep: 0.000_30,
        from: 28.0,
    },
    Fold {
        line: &[(285.0, 128.0), (400.0, 118.0), (512.0, 124.0)],
        wide: 0.0011,
        deep: 0.000_34,
        from: 26.0,
    },
    Fold {
        line: &[(300.0, 97.0), (410.0, 88.0), (512.0, 92.0)],
        wide: 0.0011,
        deep: 0.000_30,
        from: 30.0,
    },
    Fold {
        line: &[(330.0, 66.0), (420.0, 58.0), (512.0, 60.0)],
        wide: 0.001,
        deep: 0.000_2,
        from: 40.0,
    },
    // Between the brows.
    Fold {
        line: &[(489.0, 232.0), (485.0, 206.0), (482.0, 172.0)],
        wide: 0.0011,
        deep: 0.000_42,
        from: 30.0,
    },
    Fold {
        line: &[(505.0, 226.0), (504.0, 204.0), (500.0, 184.0)],
        wide: 0.001,
        deep: 0.000_16,
        from: 45.0,
    },
    // The corner of the eye.
    Fold {
        line: &[(314.0, 284.0), (290.0, 268.0), (262.0, 246.0)],
        wide: 0.0008,
        deep: 0.000_24,
        from: 30.0,
    },
    Fold {
        line: &[(312.0, 290.0), (284.0, 286.0), (250.0, 278.0)],
        wide: 0.0008,
        deep: 0.000_28,
        from: 28.0,
    },
    Fold {
        line: &[(312.0, 296.0), (286.0, 304.0), (252.0, 312.0)],
        wide: 0.0008,
        deep: 0.000_26,
        from: 29.0,
    },
    Fold {
        line: &[(318.0, 304.0), (296.0, 322.0), (264.0, 344.0)],
        wide: 0.0008,
        deep: 0.000_2,
        from: 36.0,
    },
    // Under the eye.
    Fold {
        line: &[(338.0, 308.0), (370.0, 314.0), (408.0, 308.0)],
        wide: 0.0007,
        deep: 0.000_16,
        from: 24.0,
    },
    Fold {
        line: &[(326.0, 316.0), (366.0, 327.0), (416.0, 316.0)],
        wide: 0.0008,
        deep: 0.000_18,
        from: 34.0,
    },
    Fold {
        line: &[(330.0, 334.0), (372.0, 344.0), (424.0, 326.0)],
        wide: 0.0014,
        deep: 0.000_26,
        from: 38.0,
    },
    // From the nose to the corner of the mouth, and down from there.
    Fold {
        line: &[
            (404.0, 424.0),
            (390.0, 462.0),
            (374.0, 512.0),
            (366.0, 560.0),
        ],
        wide: 0.0018,
        deep: 0.000_62,
        from: 24.0,
    },
    Fold {
        line: &[(386.0, 584.0), (376.0, 616.0), (372.0, 652.0)],
        wide: 0.0014,
        deep: 0.000_42,
        from: 40.0,
    },
    // Around the lips, late.
    Fold {
        line: &[(446.0, 512.0), (442.0, 494.0)],
        wide: 0.0006,
        deep: 0.000_2,
        from: 48.0,
    },
    Fold {
        line: &[(466.0, 505.0), (464.0, 488.0)],
        wide: 0.0006,
        deep: 0.000_2,
        from: 50.0,
    },
    Fold {
        line: &[(490.0, 502.0), (490.0, 486.0)],
        wide: 0.0006,
        deep: 0.000_18,
        from: 52.0,
    },
    Fold {
        line: &[(426.0, 522.0), (418.0, 506.0)],
        wide: 0.0006,
        deep: 0.000_2,
        from: 46.0,
    },
    // Under the lower lip.
    Fold {
        line: &[(446.0, 676.0), (480.0, 682.0), (512.0, 684.0)],
        wide: 0.0018,
        deep: 0.000_2,
        from: 30.0,
    },
    // The neck.
    Fold {
        line: &[(250.0, 846.0), (380.0, 872.0), (512.0, 880.0)],
        wide: 0.0014,
        deep: 0.000_42,
        from: 24.0,
    },
    Fold {
        line: &[(230.0, 912.0), (380.0, 938.0), (512.0, 944.0)],
        wide: 0.0014,
        deep: 0.000_4,
        from: 30.0,
    },
    // The cheeks, very late.
    Fold {
        line: &[(286.0, 420.0), (300.0, 480.0), (306.0, 540.0)],
        wide: 0.001,
        deep: 0.000_2,
        from: 58.0,
    },
    Fold {
        line: &[(256.0, 430.0), (266.0, 500.0), (276.0, 570.0)],
        wide: 0.001,
        deep: 0.000_2,
        from: 62.0,
    },
];

/// How far a point is from a fold, in units of the picture, and how far along it.
fn from_line(p: Vec2, line: &[(f32, f32)]) -> (f32, f32) {
    let mut best = (f32::MAX, 0.0);
    let n = (line.len() - 1) as f32;
    for (i, w) in line.windows(2).enumerate() {
        let (a, b) = (Vec2::from(w[0]), Vec2::from(w[1]));
        let d = b - a;
        let t = ((p - a).dot(d) / d.length_squared()).clamp(0.0, 1.0);
        let l = p.distance(a + d * t);
        if l < best.0 {
            best = (l, (i as f32 + t) / n);
        }
    }
    best
}

/// The height of the skin here, in metres, over its smooth shape. `metres`: what one unit of the picture is worth here.
fn height(
    g: &Genes,
    folds: &crate::ear::Folds,
    part: Part,
    p: Vec2,
    at: &Point,
    z: &Place,
    metres: f32,
) -> f32 {
    let q = at.place;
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
        // The folds. (Each side has its own.)
        let left = p.x > SIDE * 0.5;
        let m = Vec2::new(if left { SIDE - p.x } else { p.x }, p.y);
        let middle = lisse(512.0, 470.0, m.x);
        let wander = (Vec2::new(cloud(q, 0.011, 500) * middle, cloud(q, 0.009, 501)) * 0.0014
            + Vec2::new(cloud(q, 0.0033, 502) * middle, cloud(q, 0.003, 503)) * 0.000_4)
            / metres.max(1e-6);
        for (k, f) in FOLDS.iter().enumerate() {
            // (A fold begins a little earlier for some.)
            let whole = f.line[f.line.len() - 1].0 > 511.0;
            let begins = f.from
                + 9.0
                    * (crate::noise::draw(
                        glam::IVec3::new(k as i32, g.seed as i32, (left && !whole) as i32),
                        9,
                    ) - 0.5);
            let life = ((g.age - begins) / 45.0).clamp(0.0, 1.1).powf(0.8);
            if life <= 0.0 {
                continue;
            }
            let (d, t) = from_line(m + wander, f.line);
            let d = d * metres;
            if d > f.wide * 5.0 {
                continue;
            }
            let ends = lisse(0.0, 0.16, t) * (if whole { 1.0 } else { lisse(1.0, 0.8, t) });
            let broken = 0.66 + 0.34 * cloud(q, 0.006, 700 + k as u32);
            h += f.deep
                * life
                * ends
                * broken
                * (-(-(d / f.wide).powf(1.5)).exp()
                    + 0.3 * (-((d - 2.2 * f.wide) / (1.3 * f.wide)).powi(2)).exp());
        }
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
        at.place,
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
    let net = crate::limbs::network::Cranial::new(g);
    vascular_pictures(&flat, body.places, tone(g.melanin, g.blood), 0, |i| {
        let (p, at) = (on(i), point(i));
        let z = zones::place(part, p, at.neutral * 100.0, gone);
        let metres = worth(i, 1)
            .unwrap_or(0.000_05)
            .max(worth(i, side).unwrap_or(0.000_05))
            * unit;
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
        let vena = net.at(at.place, at.flesh) * keeps * (1. - 0.8 * nostril) * (1. - 0.58 * z.lid);
        let fair = 1. - lisse(0.1, 0.55, g.melanin);
        let absorb = 0.62 * vena * (0.35 + 0.65 * fair);
        (
            Texel {
                colour: c * Vec3::ONE.lerp(Vec3::new(0.80, 0.93, 0.98), absorb),
                high: height(g, &folds, part, p, &at, &z, metres)
                    + vena * (0.000_08 + 0.000_16 * z.neck),
                seen: (at.seen * (1.0 - 0.85 * z.ear * lisse(0.3, 0.08, at.seen)))
                    .max(0.2 * nostril),
                rough,
                flesh: at.flesh,
                grain: (0.62 + 0.25 * oil + 0.15 * z.cheek + 0.2 * z.neck - 0.25 * z.lid) * keeps,
            },
            vena,
        )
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
    vascular_pictures(flat, places, plain, 255, |i| (make(i), 1.))
}

// Non-metallic body skin uses the otherwise unused blue channel of the
// packed sheet for superficial perfusion. Other materials keep their
// existing sheet byte and public Texel layout.
pub(crate) fn vascular_pictures(
    flat: &Flat,
    places: &[Vec3],
    plain: Vec3,
    padding: u8,
    make: impl Fn(usize) -> (Texel, f32) + Sync,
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
        let (t, vascular) = make(i);
        Kept {
            colour: t.colour.to_array().map(|x| byte(to_picture(x))),
            high: t.high,
            sheet: [byte(t.seen), byte(t.rough), byte(vascular)],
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
        sheet: picture(side / 2, &|i| texels[i].sheet, [255, 130, padding]),
        flesh: picture(side / 4, &|i| texels[i].flesh, [255, 0, 80]),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_skin_encodes_perfusion_in_the_sheet() {
        let triangle = ([0, 1, 2], [Vec2::ZERO, Vec2::X, Vec2::Y]);
        let flat = Flat::laid(&mut std::iter::once(triangle), 16);
        let places = [Vec3::ZERO, Vec3::X, Vec3::Y];
        let texel = Texel {
            seen: 0.75,
            rough: 0.5,
            ..Default::default()
        };
        let skin = vascular_pictures(&flat, &places, Vec3::ZERO, 0, |_| (texel, 0.25));
        let cloth = pictures(&flat, &places, Vec3::ZERO, |_| texel);
        assert_eq!(skin.sheet.get_pixel(0, 0).0, [191, 128, 64]);
        assert_eq!(cloth.sheet.get_pixel(0, 0).0, [191, 128, 255]);
        assert_eq!(skin.sheet.get_pixel(7, 7).0[2], 0);
        assert_eq!(cloth.sheet.get_pixel(7, 7).0[2], 255);
    }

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
