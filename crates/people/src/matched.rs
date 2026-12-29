//! A skin that varies as a real one does. What was measured on skin — how much its colour changes at each scale, in each of red, green and blue — is what is asked; how much
//! pigment, blood and lightness must change at each scale to give it is what is solved for: a least-squares problem whose unknowns cannot be negative, with one best answer.
//! Nothing of a measured skin is copied here but fifteen numbers for each of two places: any number of skins come out of them.

use crate::noise::cloud;
use crate::skin::tone;
use glam::Vec3;
use std::sync::OnceLock;

/// The scales that are looked at, in metres: a band keeps what is between half of one and all of it.
pub const SCALES: [f32; 5] = [0.000_4, 0.000_8, 0.001_6, 0.003_2, 0.006_4];
const MANY: usize = SCALES.len();
/// How much the logarithm of light varies in each band, in red, green and blue, on a forehead and on a cheek. (Measured on « Infinite, 3D Head Scan » by Lee Perry-Smith,
/// CC BY 3.0. Its picture stops at half a millimetre: the finest band takes the word of the next one.)
pub const MEASURED: [[[f32; 3]; MANY]; 2] = [
    [
        [0.0059, 0.0073, 0.0077],
        [0.0059, 0.0073, 0.0077],
        [0.0046, 0.0064, 0.0064],
        [0.0042, 0.0081, 0.0081],
        [0.0062, 0.0062, 0.0062],
    ],
    [
        [0.0098, 0.0130, 0.0137],
        [0.0098, 0.0130, 0.0137],
        [0.0078, 0.0120, 0.0120],
        [0.0093, 0.0142, 0.0145],
        [0.0148, 0.0214, 0.0225],
    ],
];
/// The pigment of the skin that was measured.
const FAIR: f32 = 0.06;

/// How much pigment, blood and lightness change at each scale: what multiplies a cloud of `size(k)`.
#[derive(Debug, Clone, Copy, Default, PartialEq)]
pub struct Amounts(pub [[f32; 3]; MANY]);

/// The size of the cloud that answers a scale the most.
pub fn size(k: usize) -> f32 {
    SCALES[k] * 2.0
}

/// How much a picture `side` wide, of points `step` metres apart, varies in each band.
pub fn bands(picture: &[f32], side: usize, step: f32) -> [f32; MANY] {
    let blur = |wide: f32| -> Vec<f32> {
        let reach = (3.0 * wide).ceil() as isize;
        let w: Vec<f32> = (-reach..=reach)
            .map(|i| (-0.5 * (i as f32 / wide).powi(2)).exp())
            .collect();
        let whole: f32 = w.iter().sum();
        let pass = |from: &[f32], by: usize, along: usize| -> Vec<f32> {
            (0..side * side)
                .map(|i| {
                    let at = (i / by % side) as isize;
                    let base = i - at as usize * by;
                    debug_assert!(along == side);
                    w.iter()
                        .enumerate()
                        .map(|(k, w)| {
                            let j = (at + k as isize - reach).clamp(0, side as isize - 1) as usize;
                            w * from[base + j * by]
                        })
                        .sum::<f32>()
                        / whole
                })
                .collect()
        };
        pass(&pass(picture, 1, side), side, side)
    };
    SCALES.map(|s| {
        let (fine, coarse) = (blur(s / step / 2.0), blur(s / step));
        let edge = ((s / step) as usize + 1).min(side / 4);
        let kept: Vec<f32> = (0..side * side)
            .filter(|i| {
                let (x, y) = (i % side, i / side);
                x >= edge && y >= edge && x + edge < side && y + edge < side
            })
            .map(|i| fine[i] - coarse[i])
            .collect();
        let mean = kept.iter().sum::<f32>() / kept.len() as f32;
        (kept.iter().map(|v| (v - mean).powi(2)).sum::<f32>() / kept.len() as f32).sqrt()
    })
}

/// The `x` that is nowhere negative and brings `a x` the nearest to `b`; each row is weighed by `1 / b`, for a small number to count as much as a large one.
pub fn solve(a: &[Vec<f32>], b: &[f32]) -> Vec<f32> {
    let many = a[0].len();
    let row = |i: usize, k: usize| f64::from(a[i][k]) / f64::from(b[i].max(1e-12));
    let gram: Vec<Vec<f64>> = (0..many)
        .map(|j| {
            (0..many)
                .map(|k| (0..a.len()).map(|i| row(i, j) * row(i, k)).sum())
                .collect()
        })
        .collect();
    let to: Vec<f64> = (0..many)
        .map(|j| (0..a.len()).map(|i| row(i, j)).sum())
        .collect();
    let mut x = vec![0.0f64; many];
    // (One unknown at a time, each at its best: on a convex problem that cannot stop short.)
    for _ in 0..20_000 {
        let mut most = 0.0f64;
        for j in 0..many {
            if gram[j][j] <= 0.0 {
                continue;
            }
            let rest: f64 = (0..many).map(|k| gram[j][k] * x[k]).sum::<f64>() - to[j];
            let new = (x[j] - rest / gram[j][j]).max(0.0);
            most = most.max(((new - x[j]) * gram[j][j].sqrt()).abs());
            x[j] = new;
        }
        if most < 1e-10 {
            break;
        }
    }
    x.into_iter().map(|v| v as f32).collect()
}

/// How the logarithm of light answers to a little more pigment, blood and lightness.
fn answers() -> [Vec3; 3] {
    let ln = |c: Vec3| Vec3::new(c.x.ln(), c.y.ln(), c.z.ln());
    let d = 0.02;
    [
        (ln(tone(FAIR + d, 1.0)) - ln(tone(FAIR - d, 1.0))) / (2.0 * d),
        (ln(tone(FAIR, 1.0 + d)) - ln(tone(FAIR, 1.0 - d))) / (2.0 * d),
        Vec3::ONE,
    ]
}

/// What gives a forehead, and a cheek, their measured variety.
pub fn amounts() -> &'static [Amounts; 2] {
    static ONCE: OnceLock<[Amounts; 2]> = OnceLock::new();
    ONCE.get_or_init(|| {
        const SIDE: usize = 160;
        let step = 0.000_2;
        // What each cloud alone gives in each band.
        let own: Vec<[f32; MANY]> = (0..MANY)
            .map(|k| {
                // (Over several places: one alone has too few of the large spots to be believed.)
                const PLACES: usize = 12;
                let mut whole = [0.0f32; MANY];
                for place in 0..PLACES {
                    let p: Vec<f32> = (0..SIDE * SIDE)
                        .map(|i| {
                            let q = Vec3::new((i % SIDE) as f32, (i / SIDE) as f32, 7.0) * step;
                            cloud(q + Vec3::Z * 0.05 * place as f32, size(k), 90 + k as u32)
                        })
                        .collect();
                    for (w, b) in whole.iter_mut().zip(bands(&p, SIDE, step)) {
                        *w += b * b / PLACES as f32;
                    }
                }
                whole.map(f32::sqrt)
            })
            .collect();
        let answers = answers();
        MEASURED.map(|to| {
            // (Clouds know nothing of one another: it is their squares that add up.)
            let mut a = Vec::new();
            let mut b = Vec::new();
            for (band, to) in to.iter().enumerate() {
                for (c, to) in to.iter().enumerate() {
                    a.push(
                        (0..3 * MANY)
                            .map(|u| (own[u / 3][band] * answers[u % 3][c]).powi(2))
                            .collect::<Vec<f32>>(),
                    );
                    b.push(to * to);
                }
            }
            let x = solve(&a, &b);
            Amounts(std::array::from_fn(|k| {
                std::array::from_fn(|u| x[3 * k + u].sqrt())
            }))
        })
    })
}

/// What pigment, blood and lightness add here, for a skin that is `cheek` a cheek and the rest a forehead.
pub fn varies(q: Vec3, cheek: f32, own: u32) -> [f32; 3] {
    let [brow, full] = amounts();
    let mut out = [0.0; 3];
    for k in 0..MANY {
        for (u, out) in out.iter_mut().enumerate() {
            let much = brow.0[k][u] + (full.0[k][u] - brow.0[k][u]) * cheek;
            if much > 0.0 {
                *out += much * cloud(q, size(k), own + 200 + (3 * k + u) as u32);
            }
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_solver_finds_what_is_there_and_refuses_what_is_negative() {
        let a = vec![vec![1.0, 2.0], vec![3.0, 1.0], vec![0.5, 0.5]];
        let x = solve(&a, &[5.0, 5.0, 1.5]);
        assert!(
            (x[0] - 1.0).abs() < 1e-4 && (x[1] - 2.0).abs() < 1e-4,
            "{x:?}"
        );
        let x = solve(&[vec![1.0, -1.0], vec![0.0, 1.0]], &[2.0, 1e-3]);
        assert!(x.iter().all(|v| *v >= 0.0), "{x:?}");
    }

    /// The skin that comes out, measured as the real one was, varies as it does: at each scale and in each colour, within a fifth.
    #[test]
    fn a_skin_varies_as_the_one_that_was_measured() {
        const SIDE: usize = 200;
        let step = 0.000_2;
        for (place, to) in MEASURED.iter().enumerate() {
            let mut found = [[0.0f32; 3]; MANY];
            const DRAWS: u32 = 12;
            for draw in 0..DRAWS {
                let light: Vec<Vec3> = (0..SIDE * SIDE)
                    .map(|i| {
                        let q = Vec3::new((i % SIDE) as f32, (i / SIDE) as f32, 31.0) * step;
                        let [m, b, w] = varies(q, place as f32, 1000 * draw);
                        let c = tone(FAIR + m, 1.0 + b) * w.exp();
                        Vec3::new(c.x.ln(), c.y.ln(), c.z.ln())
                    })
                    .collect();
                for c in 0..3 {
                    let one: Vec<f32> = light.iter().map(|l| l[c]).collect();
                    for (f, v) in found.iter_mut().zip(bands(&one, SIDE, step)) {
                        f[c] += v * v / DRAWS as f32;
                    }
                }
            }
            for (k, (f, to)) in found.iter().zip(to).enumerate() {
                for c in 0..3 {
                    let r = f[c].sqrt() / to[c];
                    assert!(
                        (0.8..1.25).contains(&r),
                        "place {place}, scale {}, colour {c}: {r} of what was measured",
                        SCALES[k]
                    );
                }
            }
        }
    }
}
