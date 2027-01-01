//! The colour of a skin, from what it is made of. Light crosses the epidermis, where melanin takes some of it, wanders in the dermis, where blood takes some more, and comes
//! back through the epidermis. How much each takes is known at each wavelength; what an eye makes of what is left is the colour. No colour of skin is written anywhere.
//!
//! Absorption and scattering: S. L. Jacques, « Optical properties of biological tissues » (2013) and « Skin optics » (1998); haemoglobin: S. Prahl's tables; what a half-space
//! gives back: diffusion theory (Farrell, Patterson and Wilson, 1992; Donner and Jensen, 2006); the eye: Wyman, Sloan and Shirley's fit of the CIE 1931 observer.

use glam::Vec3;
use std::sync::OnceLock;

/// From 400 to 700 nanometres, by ten.
const WAVES: usize = 31;
/// What a mole of haemoglobin takes in a litre, along a centimetre: with its oxygen, and without.
const BLOOD: [(f32, f32); WAVES] = [
    (266_232.0, 223_296.0),
    (466_840.0, 303_956.0),
    (480_360.0, 407_560.0),
    (246_072.0, 528_600.0),
    (102_580.0, 413_280.0),
    (62_816.0, 103_292.0),
    (44_480.0, 23_389.0),
    (33_209.0, 16_156.0),
    (26_629.0, 14_550.0),
    (23_684.0, 16_684.0),
    (20_933.0, 20_862.0),
    (20_035.0, 25_774.0),
    (24_202.0, 31_590.0),
    (39_957.0, 39_036.0),
    (53_236.0, 46_592.0),
    (43_016.0, 53_412.0),
    (32_613.0, 53_788.0),
    (44_496.0, 45_072.0),
    (50_104.0, 37_020.0),
    (14_401.0, 28_324.0),
    (3_200.0, 14_677.0),
    (1_506.0, 9_444.0),
    (942.0, 6_510.0),
    (610.0, 5_149.0),
    (442.0, 4_345.0),
    (368.0, 3_750.0),
    (320.0, 3_227.0),
    (294.0, 2_795.0),
    (278.0, 2_408.0),
    (276.0, 2_052.0),
    (290.0, 1_794.0),
];
/// Daylight (D65).
const DAY: [f32; WAVES] = [
    82.75, 91.49, 93.43, 86.68, 104.86, 117.01, 117.81, 114.86, 115.92, 108.81, 109.35, 107.80,
    104.79, 107.69, 104.41, 104.05, 100.0, 96.33, 95.79, 88.69, 90.01, 89.60, 87.70, 83.29, 83.70,
    80.03, 80.21, 82.28, 78.28, 69.72, 71.61,
];
/// How much the index of a skin turns back light that would leave it (index 1.4), and what is let in.
const INSIDE: f32 = 0.501;
const ENTERS: f32 = 0.972;
/// The epidermis, in millimetres; how much of the blood has its oxygen.
const EPIDERMIS: f32 = 0.08;
const OXYGEN: f32 = 0.75;

// (These five were set on 4.6 million photons sent one by one through the two layers, `tell_the_photons`: 3 % away from them on average, 9 % at worst.)
/// How much longer than its depth light goes in it, there and back; and how unevenly: some goes straight, some at a slant.
const PATH: f32 = 4.337;
const SPREAD: f32 = 3.536;
/// How much of what an epidermis scatters leaves it upwards, and what the diffusion theory gives too much.
const UPWARDS: f32 = 0.184;
const LESS: f32 = 0.891;

fn wave(k: usize) -> f32 {
    400.0 + 10.0 * k as f32
}

/// What a millimetre of each takes, at this wavelength: skin without pigment, melanosomes, whole blood; and how much it scatters (as if evenly).
fn taken(k: usize) -> [f32; 4] {
    let l = wave(k);
    let (with, without) = BLOOD[k];
    [
        0.0244 + 8.53 * (-(l - 154.0) / 66.2).exp(),
        6.6e10 * l.powf(-3.33),
        2.303 * 150.0 / 64_500.0 * (with * OXYGEN + without * (1.0 - OXYGEN)) * 0.1,
        4.6 * (l / 500.0).powf(-1.421),
    ]
}

/// What the dermis alone gives back of the light that enters it.
fn dermis(absorbs: f32, scatters: f32) -> f32 {
    let albedo = scatters / (scatters + absorbs);
    let k = (1.0 + INSIDE) / (1.0 - INSIDE);
    let s = (3.0 * (1.0 - albedo)).sqrt();
    0.5 * albedo * (1.0 + (-4.0 / 3.0 * k * s).exp()) * (-s).exp()
}

/// What a skin gives back at each wavelength: `melanosomes` and `blood`, the parts of the epidermis and of the dermis that they fill.
pub fn reflects(melanosomes: f32, blood: f32) -> [f32; WAVES] {
    std::array::from_fn(|k| {
        let [skin, melanin, red, scatters] = taken(k);
        // (Light goes through the epidermis twice, from everywhere at once: longer than straight.)
        let above = melanosomes * melanin + (1.0 - melanosomes) * skin;
        let through = (1.0 + above * EPIDERMIS * PATH / SPREAD).powf(-SPREAD);
        // The epidermis sends some back before its pigment has taken it: all that is left to see of a very dark skin.
        let own = UPWARDS * scatters * EPIDERMIS / (1.0 + 0.5 * PATH * above * EPIDERMIS);
        ENTERS
            * LESS
            * (own + through * (1.0 - own) * dermis(blood * red + (1.0 - blood) * skin, scatters))
    })
}

/// The colour that an eye sees of what is given back, in light (linear, the primaries of screens).
pub fn seen(gives: &[f32; WAVES]) -> Vec3 {
    let bell = |l: f32, at: f32, low: f32, high: f32| {
        let t = (l - at) / if l < at { low } else { high };
        (-0.5 * t * t).exp()
    };
    let eye = |l: f32| {
        Vec3::new(
            1.056 * bell(l, 599.8, 37.9, 31.0) + 0.362 * bell(l, 442.0, 16.0, 26.7)
                - 0.065 * bell(l, 501.1, 20.4, 26.2),
            0.821 * bell(l, 568.8, 46.9, 40.5) + 0.286 * bell(l, 530.9, 16.3, 31.1),
            1.217 * bell(l, 437.0, 11.8, 36.0) + 0.681 * bell(l, 459.0, 26.0, 13.8),
        )
    };
    let on_screen = |c: Vec3| {
        Vec3::new(
            3.2406 * c.x - 1.5372 * c.y - 0.4986 * c.z,
            -0.9689 * c.x + 1.8758 * c.y + 0.0415 * c.z,
            0.0557 * c.x - 0.2040 * c.y + 1.0570 * c.z,
        )
    };
    let (mut c, mut white) = (Vec3::ZERO, Vec3::ZERO);
    for k in 0..WAVES {
        let e = eye(wave(k)) * DAY[k];
        c += e * gives[k];
        white += e;
    }
    (on_screen(c) / on_screen(white)).max(Vec3::splat(1e-4))
}

/// The part of an epidermis that melanosomes fill, for a pigment from 0 (the fairest) to 1 (the darkest): from 1.3 % to where dark skins begin to be all alike, 18 %.
pub fn melanosomes(pigment: f32) -> f32 {
    0.013 * (0.18f32 / 0.013).powf(pigment)
}
/// The part of a dermis that blood fills (1 is ordinary).
pub fn blood(much: f32) -> f32 {
    0.012 * much.max(0.02)
}

const SIDE: usize = 64;
const MOST: f32 = 6.0;

/// The colour of a skin with this much pigment and this much blood.
pub fn colour(pigment: f32, much: f32) -> Vec3 {
    static ONCE: OnceLock<Vec<Vec3>> = OnceLock::new();
    let t = ONCE.get_or_init(|| {
        (0..SIDE * SIDE)
            .map(|i| {
                let (x, y) = (
                    (i % SIDE) as f32 / (SIDE - 1) as f32,
                    (i / SIDE) as f32 / (SIDE - 1) as f32,
                );
                let c = seen(&reflects(melanosomes(x), blood(MOST * y * y)));
                Vec3::new(c.x.ln(), c.y.ln(), c.z.ln())
            })
            .collect()
    });
    let at = |v: f32| {
        let v = v.clamp(0.0, 1.0) * (SIDE - 1) as f32;
        let k = (v as usize).min(SIDE - 2);
        (k, v - k as f32)
    };
    let ((x, fx), (y, fy)) = (at(pigment), at((much.max(0.0) / MOST).sqrt()));
    let row = |y: usize| t[y * SIDE + x].lerp(t[y * SIDE + x + 1], fx);
    let c = row(y).lerp(row(y + 1), fy);
    Vec3::new(c.x.exp(), c.y.exp(), c.z.exp())
}

/// How far light wanders in the dermis before blood takes it, in millimetres, in red, green and blue.
pub fn wanders(much: f32) -> Vec3 {
    let far = |k: usize| {
        let [skin, _, red, scatters] = taken(k);
        let a = blood(much) * red + skin;
        1.0 / (3.0 * a * (a + scatters)).sqrt()
    };
    Vec3::new(far(22), far(14), far(6))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::genes::Dice;

    /// An independent account of the same thing: photons, one by one, through two layers.
    fn photons(k: usize, melanosomes: f32, blood: f32, many: u32) -> f32 {
        let [skin, melanin, red, scatters] = taken(k);
        let above = melanosomes * melanin + (1.0 - melanosomes) * skin;
        let below = blood * red + (1.0 - blood) * skin;
        let mut d = Dice(77 + k as u64);
        let mut out = 0.0f64;
        for _ in 0..many {
            let (mut z, mut down, mut w) = (0.0f32, 1.0f32, 1.0f32);
            for _ in 0..4000 {
                let step = (-(1.0 - d.one()).max(1e-9).ln()).max(1e-6) / scatters;
                // (Along the way, each layer takes its own.)
                let to = z + down * step;
                let cut = |z: f32| z.clamp(0.0, EPIDERMIS);
                let part = if (to - z).abs() < 1e-6 {
                    f32::from(z < EPIDERMIS)
                } else {
                    ((cut(to) - cut(z)) / (to - z)).clamp(0.0, 1.0)
                };
                if to <= 0.0 {
                    let far = z / (-down).max(1e-6);
                    let part = ((cut(z)) / z.max(1e-9)).clamp(0.0, 1.0);
                    w *= (-(above * part + below * (1.0 - part)) * far).exp();
                    // (Out, or turned back by the surface.)
                    let c = (-down).max(1e-5);
                    let sine = 1.4 * (1.0 - c * c).sqrt();
                    let back = if sine >= 1.0 {
                        1.0
                    } else {
                        let o = (1.0 - sine * sine).sqrt();
                        0.5 * (((1.4 * c - o) / (1.4 * c + o)).powi(2)
                            + ((c - 1.4 * o) / (c + 1.4 * o)).powi(2))
                    };
                    if d.one() >= back {
                        out += f64::from(w);
                        break;
                    }
                    (z, down) = (0.0, c);
                    continue;
                }
                w *= (-(above * part + below * (1.0 - part)) * step).exp();
                z = to;
                if w < 1e-4 {
                    break;
                }
                down = 2.0 * d.one() - 1.0;
            }
        }
        ENTERS * (out / f64::from(many)) as f32
    }

    #[test]
    fn photons_sent_one_by_one_say_the_same() {
        for (p, b) in [(0.0, 1.0), (0.25, 1.0), (0.6, 1.0), (0.1, 3.0)] {
            let all = reflects(melanosomes(p), blood(b));
            for k in [4, 9, 14, 19, 25] {
                let (is, told) = (photons(k, melanosomes(p), blood(b), 20_000), all[k]);
                assert!(
                    (is - told).abs() < 0.006 + 0.10 * is,
                    "pigment {p}, blood {b}, {} nm: {is} by photons, {told} by the formula",
                    wave(k)
                );
            }
        }
    }

    #[test]
    #[ignore = "prints what the constants were set on"]
    fn tell_the_photons() {
        for (p, b) in [
            (0.0, 1.0),
            (0.25, 1.0),
            (0.5, 1.0),
            (0.75, 1.0),
            (1.0, 1.0),
            (0.1, 3.0),
            (0.6, 3.0),
        ] {
            for k in [3, 5, 7, 9, 12, 14, 17, 19, 22, 25, 28] {
                println!(
                    "P {p} {b} {k} {}",
                    photons(k, melanosomes(p), blood(b), 60_000)
                );
            }
        }
    }

    #[test]
    fn skins_are_those_of_people() {
        let c = colour(0.05, 1.0);
        assert!(c.x > c.y && c.y > c.z && c.x > 0.40 && colour(1.0, 1.0).x < 0.2);
        let (pale, red) = (colour(0.1, 1.0), colour(0.1, 3.0));
        assert!(
            red.y / pale.y < 0.85 && red.x / pale.x > 0.85,
            "blood takes green, not red"
        );
        assert!(
            (colour(0.33, 1.7) - seen(&reflects(melanosomes(0.33), blood(1.7))))
                .abs()
                .max_element()
                < 0.004
        );
        let w = wanders(1.0);
        assert!(w.x > 2.5 * w.y && w.y >= w.z * 0.8);
    }
}
