//! Where things are on a face: the lips, the lids, the brows, where a beard grows. All faces share one surface, so a place is told once, on its flat picture (a
//! thousand and twenty-four units a side) or on the neutral head, and is right for everyone.

use crate::genes::lisse;
use crate::model::Part;
use glam::{Vec2, Vec3};

/// The side of the flat picture, in the units of this file.
pub const SIDE: f32 = 1024.0;
/// The outline of the lips: from the right corner over the top to the left one, and back under.
const LIPS: [Vec2; 14] = [
    Vec2::new(394.0, 573.0),
    Vec2::new(408.0, 541.0),
    Vec2::new(434.0, 519.0),
    Vec2::new(479.0, 502.0),
    Vec2::new(512.0, 507.0),
    Vec2::new(545.0, 502.0),
    Vec2::new(590.0, 519.0),
    Vec2::new(616.0, 541.0),
    Vec2::new(630.0, 573.0),
    Vec2::new(608.0, 630.0),
    Vec2::new(569.0, 651.0),
    Vec2::new(512.0, 656.0),
    Vec2::new(455.0, 651.0),
    Vec2::new(416.0, 630.0),
];
/// The right brow, from the temple to the nose (the left one mirrors it), and how wide it is there.
const BROW: [(f32, f32, f32); 6] = [
    (243.0, 212.0, 3.0),
    (268.0, 199.0, 11.0),
    (304.0, 191.0, 16.0),
    (361.0, 192.0, 20.0),
    (420.0, 199.0, 20.0),
    (462.0, 209.0, 15.0),
];

fn along(p: Vec2, a: Vec2, b: Vec2) -> (f32, f32) {
    let d = b - a;
    let t = ((p - a).dot(d) / d.length_squared()).clamp(0.0, 1.0);
    (p.distance(a + d * t), t)
}

/// That outline, round.
fn outline() -> &'static [Vec2] {
    static LINE: std::sync::OnceLock<Vec<Vec2>> = std::sync::OnceLock::new();
    LINE.get_or_init(|| {
        let n = LIPS.len();
        (0..n * 8)
            .map(|k| {
                let (i, t) = (k / 8, (k % 8) as f32 / 8.0);
                let [a, b, c, d] = [i + n - 1, i, i + 1, i + 2].map(|k| LIPS[k % n]);
                // (The corners stay sharp.)
                let (s, e) = (
                    if i == 0 || i == 8 {
                        Vec2::ZERO
                    } else {
                        (c - a) * 0.5
                    },
                    if (i + 1) % n == 0 || i + 1 == 8 {
                        Vec2::ZERO
                    } else {
                        (d - b) * 0.5
                    },
                );
                let (u, v) = (t * t, t * t * t);
                b * (2.0 * v - 3.0 * u + 1.0)
                    + s * (v - 2.0 * u + t)
                    + c * (3.0 * u - 2.0 * v)
                    + e * (v - u)
            })
            .collect()
    })
}

/// How far inside the lips a point of the picture is (negative: outside).
pub fn lips(p: Vec2) -> f32 {
    if p.x < 340.0 || p.x > 684.0 || p.y < 450.0 || p.y > 710.0 {
        return -50.0;
    }
    let line = outline();
    let (mut near, mut inside) = (f32::MAX, false);
    for i in 0..line.len() {
        let (a, b) = (line[i], line[(i + 1) % line.len()]);
        near = near.min(along(p, a, b).0);
        if (a.y > p.y) != (b.y > p.y) && p.x < (b.x - a.x) * (p.y - a.y) / (b.y - a.y) + a.x {
            inside = !inside;
        }
    }
    if inside { near } else { -near }
}

/// How much a point belongs to a brow, and which way its hairs lie there, on the picture.
pub fn brow(p: Vec2) -> (f32, Vec2) {
    let left = p.x > SIDE * 0.5;
    let q = Vec2::new(if left { SIDE - p.x } else { p.x }, p.y);
    if q.y < 150.0 || q.y > 250.0 || q.x < 225.0 || q.x > 490.0 {
        return (0.0, Vec2::X);
    }
    let mut best = (0.0f32, Vec2::X, 0.0f32);
    for w in BROW.windows(2) {
        let (a, b) = (Vec2::new(w[0].0, w[0].1), Vec2::new(w[1].0, w[1].1));
        let (d, t) = along(q, a, b);
        let wide = w[0].2 + (w[1].2 - w[0].2) * t;
        let k = lisse(1.05, 0.35, d / wide);
        if k > best.0 {
            best = (
                k,
                (a - b).normalize(),
                (q.y - (a.y + (b.y - a.y) * t)) / wide,
            );
        }
    }
    // Near the nose they stand up; further, those above lie down and those below rise, to meet along its middle.
    let stands = lisse(415.0, 470.0, q.x);
    let way = (best.1 * (1.0 - 0.75 * stands)
        + Vec2::new(0.0, -1.0) * (0.95 * stands + 0.35 * best.2.max(0.0))
        + Vec2::new(0.0, 1.0) * 0.45 * (-best.2).max(0.0) * (1.0 - stands))
        .normalize_or(best.1);
    (
        best.0 * lisse(236.0, 262.0, q.x) * lisse(484.0, 436.0, q.x),
        if left { Vec2::new(-way.x, way.y) } else { way },
    )
}

fn blob(p: Vec2, c: Vec2, r: Vec2) -> f32 {
    lisse(1.0, 0.0, ((p - c) / r).length())
}
/// The same on both sides.
fn twice(p: Vec2, c: Vec2, r: Vec2) -> f32 {
    blob(p, c, r).max(blob(p, Vec2::new(SIDE - c.x, c.y), r))
}

/// The ears, on the picture of the face.
pub fn ear(p: Vec2) -> f32 {
    let x = p.x.min(SIDE - p.x);
    lisse(114.0, 100.0, x) * lisse(268.0, 290.0, p.y) * lisse(585.0, 560.0, p.y)
}

/// What is said of a place of the skin, each from zero to one.
#[derive(Debug, Clone, Copy, Default)]
pub struct Place {
    pub lips: f32,
    pub lower: f32,
    pub nose: f32,
    pub cheek: f32,
    pub lid: f32,
    pub hollow: f32,
    pub ear: f32,
    pub brow: f32,
    pub forehead: f32,
    pub chin: f32,
    pub beard: f32,
    pub scalp: f32,
    pub neck: f32,
    pub canthus: f32,
    pub moustache: f32,
}

/// A place: `p` on the picture, `c` on the neutral head, in centimetres.
pub fn place(part: Part, p: Vec2, c: Vec3, gone: f32) -> Place {
    let mut z = Place {
        scalp: scalp(c, gone),
        neck: lisse(-7.0, -9.5, c.y + 0.35 * (c.z - 6.0).clamp(-3.0, 3.0)),
        ..Place::default()
    };
    z.ear = crate::ear::leaf(
        c * 0.01,
        (part == Part::Face).then(|| Vec2::new(p.x.min(SIDE - p.x), p.y)),
    );
    if part != Part::Face {
        z.beard = beard(c) * (1.0 - z.ear);
        z.scalp *= 1.0 - z.ear;
        return z;
    }
    let inside = lips(p);
    z.lips = lisse(-2.5, 3.0, inside);
    z.lower = lisse(566.0, 582.0, p.y);
    z.nose = blob(p, Vec2::new(512.0, 405.0), Vec2::new(75.0, 95.0)).max(twice(
        p,
        Vec2::new(428.0, 440.0),
        Vec2::new(48.0, 55.0),
    ));
    z.cheek = twice(p, Vec2::new(318.0, 440.0), Vec2::new(130.0, 125.0));
    z.lid = twice(p, Vec2::new(366.0, 286.0), Vec2::new(92.0, 62.0));
    z.hollow = twice(p, Vec2::new(388.0, 318.0), Vec2::new(82.0, 42.0));
    z.canthus = twice(p, Vec2::new(420.0, 292.0), Vec2::new(22.0, 16.0));
    z.brow = brow(p).0;
    z.forehead = lisse(215.0, 165.0, p.y) * lisse(180.0, 300.0, p.x.min(SIDE - p.x));
    z.chin = blob(p, Vec2::new(512.0, 712.0), Vec2::new(95.0, 60.0));
    z.moustache = lisse(478.0, 486.0, p.y)
        * lisse(380.0, 410.0, p.x.min(SIDE - p.x))
        * lisse(585.0, 560.0, p.y);
    // (Nothing grows on a lip, right under the nose, in the groove above the lip as much, nor on an ear.)
    let bare = lisse(-1.0, -5.0, inside) * (1.0 - z.ear);
    let below = 1.0
        - 0.55 * blob(p, Vec2::new(512.0, 487.0), Vec2::new(16.0, 18.0))
        - 0.6 * twice(p, Vec2::new(452.0, 668.0), Vec2::new(30.0, 22.0));
    let under_nose = lisse(474.0, 480.0, p.y).max(lisse(415.0, 395.0, p.x.min(SIDE - p.x)));
    z.beard = beard(c) * bare * below.max(0.0) * under_nose;
    z.scalp *= 1.0 - z.ear;
    z
}

/// How far around the head a point is: zero in front, π behind.
fn around(c: Vec3) -> f32 {
    c.x.abs().atan2(c.z - 1.0)
}

fn read(line: &[(f32, f32)], x: f32) -> f32 {
    let k = line
        .windows(2)
        .position(|w| x <= w[1].0)
        .unwrap_or(line.len() - 2);
    let (a, b) = (line[k], line[k + 1]);
    a.1 + (b.1 - a.1) * lisse(a.0, b.0, x)
}

/// Where hair grows on the head: above a line that comes down before the ears, goes over them and dips to the nape; the brow and the crown lose it first.
pub fn scalp(c: Vec3, gone: f32) -> f32 {
    scalp_mask(c, gone, false)
}

/// Continuous root admission only. Existing skin and short-hair sampling keep
/// their original field; root provenance records this version explicitly.
pub fn root_scalp(part: Part, p: Vec2, c: Vec3, gone: f32) -> f32 {
    let ear = crate::ear::leaf(
        c * 0.01,
        (part == Part::Face).then(|| Vec2::new(p.x.min(SIDE - p.x), p.y)),
    );
    (scalp_mask(c, gone, true) * (1.0 - ear)).clamp(0.0, 1.0)
}

fn scalp_mask(c: Vec3, gone: f32, continuous: bool) -> f32 {
    let a = around(c).to_degrees();
    const LINE: [(f32, f32); 11] = [
        (0.0, 9.60),
        (20.0, 9.55),
        (36.0, 8.95),
        (50.0, 7.5),
        (60.0, 5.9),
        (66.0, 3.2),
        (74.0, 1.4),
        (88.0, 1.6),
        (112.0, 1.4),
        (135.0, -2.2),
        (180.0, -4.6),
    ];
    let line = |a: f32| {
        read(&LINE, a)
            + gone
                * lisse(58.0, 38.0, a)
                * (4.6 + 2.0 * (1.0 - ((a - 32.0) / 26.0).powi(2)).max(0.0))
    };
    // (How far a point is from that line, not how high over it: where hair has left the temples the line goes straight up, and it is no edge there either.)
    let steep = (line(a + 2.0) - line(a - 2.0)) / (4.0 * 0.14);
    let far = 1.0 / (1.0 + steep * steep).sqrt();
    // (No line: it comes and goes by a few millimetres, and thins out over a centimetre, into hairs as fine as a child's.)
    let c5 = c * 0.01;
    let ragged =
        0.30 * crate::noise::cloud(c5, 0.011, 31) + 0.16 * crate::noise::cloud(c5, 0.0045, 32);
    let on = (c.y - line(a)) * far.max(0.25) + ragged;
    // (And who loses it has less of it, for two centimetres more.)
    let thins = 0.95 + 1.7 * gone * lisse(80.0, 60.0, a);
    let front =
        0.22 * lisse(-0.75, -0.15, on) * lisse(80.0, 60.0, a) + 0.78 * lisse(-0.30, thins, on);
    let front = if continuous {
        // Blend over existing neighbouring angular landmarks (74°, 88°).
        let blend = lisse(74.0, 88.0, a);
        front * (1.0 - blend) + lisse(-0.35, 0.75, on) * blend
    } else if a > 80.0 {
        lisse(-0.35, 0.75, on)
    } else {
        front
    };
    let crown =
        1.0 - lisse(0.35, 0.9, gone) * lisse(7.5, 3.5, (c - Vec3::new(0.0, 14.0, -2.5)).length());
    front * crown
}

/// Where a beard grows: under a line from the ear to the corner of the mouth, around it, and down to the throat.
pub fn beard(c: Vec3) -> f32 {
    let x = c.x.abs();
    if c.z < -0.5 {
        return 0.0;
    }
    let cheek = read(
        &[
            (0.0, -0.9),
            (1.9, -0.9),
            (2.9, -1.9),
            (4.4, -2.0),
            (5.8, -0.9),
            (7.0, 1.6),
            (9.0, 2.2),
        ],
        x,
    );
    let line = lisse(0.55, -1.1, c.y - cheek);
    let throat = lisse(-11.2, -9.4, c.y - 0.12 * (x - 2.0).max(0.0)) * lisse(-0.5, 1.4, c.z);
    line * throat * (1.0 - 0.55 * lisse(-8.6, -10.8, c.y))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::{LANDMARKS, Model};

    #[test]
    fn places_are_where_a_hand_finds_them() {
        let m = Model::shipped();
        let at = |k: usize| {
            let i = LANDMARKS[k];
            let q = m
                .quads
                .iter()
                .find(|q| q.part == Part::Face && q.at.contains(&i))
                .unwrap();
            let c = q.at.iter().position(|a| *a == i).unwrap();
            (m.uv[q.uv[c] as usize] * SIDE, m.neutral[i as usize] * 100.0)
        };
        for k in 48..68 {
            assert!(lips(at(k).0) > -6.0, "lip {k}: {}", lips(at(k).0));
        }
        for k in [18, 19, 20, 23, 24, 25] {
            assert!(brow(at(k).0).0 > 0.6, "brow {k}");
        }
        for k in [27, 30, 33, 8, 36, 45] {
            assert!(lips(at(k).0) < -4.0 && brow(at(k).0).0 == 0.0 && scalp(at(k).1, 0.0) == 0.0);
        }
        assert!(beard(at(8).1) > 0.9 && beard(at(30).1) == 0.0 && beard(at(27).1) == 0.0);
        let top = m
            .neutral
            .iter()
            .copied()
            .max_by(|a, b| a.y.total_cmp(&b.y))
            .unwrap()
            * 100.0;
        assert!(
            scalp(top, 0.0) > 0.99 && scalp(top, 1.0) < 0.2,
            "the crown goes bald"
        );
    }
}
