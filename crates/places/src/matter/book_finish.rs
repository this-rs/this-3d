//! Periodic analytical microfinish at explicit physical metres. These are
//! illustrative paper, woven binding, leather-like and board fields, not scans
//! or specimen measurements. The same field drives relief gradient, colour
//! modulation and dielectric roughness. No structural displacement.
use super::{Picture, rows};
use crate::dress::Surface;
use glam::Vec3;
use std::f64::consts::TAU;

pub fn is_book(s: Surface) -> bool {
    matches!(
        s,
        Surface::Paper | Surface::BookCloth | Surface::BookLeather | Surface::BookBoard
    )
}
#[derive(Clone, Copy)]
struct Mode {
    k: f64,
    l: f64,
    a: f64,
    phase: f64,
}
struct Field {
    modes: [Mode; 5],
    metres: f64,
}
fn sinc(x: f64) -> f64 {
    if x.abs() < 1e-10 { 1. } else { x.sin() / x }
}
impl Field {
    fn new(kind: Surface, seed: u32, side: usize, metres: f32) -> Result<Self, String> {
        if !is_book(kind) || !super::wood::valid(side, metres) {
            return Err("invalid physical book finish".into());
        }
        // Reference repeat is 40mm. Frequency follows physical metre scale,
        // never the size of the image. Pixel box-filtering reduces unresolved
        // amplitudes instead of silently turning fibres into giant waves.
        let reference: [[f64; 3]; 5] = match kind {
            Surface::Paper => [
                [18., 2., 5e-6],
                [3., 21., 3e-6],
                [36., 7., 1.5e-6],
                [10., 13., 2e-6],
                [5., 31., 1.2e-6],
            ],
            Surface::BookCloth => [
                [30., 0., 12e-6],
                [0., 30., 12e-6],
                [30., 30., 7e-6],
                [29., -29., 4e-6],
                [14., 15., 3e-6],
            ],
            Surface::BookLeather => [
                [9., 15., 15e-6],
                [21., 7., 10e-6],
                [17., -11., 8e-6],
                [3., 23., 6e-6],
                [28., -19., 3e-6],
            ],
            Surface::BookBoard => [
                [4., 28., 8e-6],
                [31., 3., 5e-6],
                [7., 17., 4e-6],
                [21., 21., 2e-6],
                [14., -4., 2e-6],
            ],
            _ => unreachable!(),
        };
        let ratio = f64::from(metres) / 0.04;
        let modes = std::array::from_fn(|i| {
            let [k, l, a] = reference[i];
            let k = (k * ratio).round();
            let l = (l * ratio).round();
            let phase = TAU * f64::from(crate::noise::unit(crate::noise::hash(i as i32, 0, seed)));
            let filter = |n: f64| {
                if n.abs() >= side as f64 / 2. {
                    0.
                } else {
                    sinc(std::f64::consts::PI * n / side as f64)
                }
            };
            Mode {
                k,
                l,
                a: a * filter(k) * filter(l),
                phase,
            }
        });
        Ok(Self {
            modes,
            metres: f64::from(metres),
        })
    }
    fn at(&self, u: f64, v: f64) -> (f64, f64, f64) {
        let (u, v) = (u.rem_euclid(1.), v.rem_euclid(1.));
        self.modes.iter().fold((0., 0., 0.), |(h, dx, dy), m| {
            let (s, c) = (TAU * (m.k * u + m.l * v) + m.phase).sin_cos();
            let grad = TAU * m.a * c / self.metres;
            (h + m.a * s, dx + m.k * grad, dy + m.l * grad)
        })
    }
}
/// Same neutral dielectric Picture format as wood/plaster, preserving caller
/// linear colour and roughness factors. One physical repeat per Surface cache.
pub fn finish(kind: Surface, seed: u32, side: usize, metres: f32) -> Result<Picture, String> {
    let f = Field::new(kind, seed, side, metres)?;
    let byte = |x: f64| (x.clamp(0., 1.) * 255. + 0.5) as u8;
    let mut texels = vec![[[0u8; 3]; 3]; side * side];
    let span = f.modes.iter().map(|m| m.a.abs()).sum::<f64>().max(1e-12);
    rows(side, &mut texels, |j, row| {
        for (i, t) in row.iter_mut().enumerate() {
            let (h, dx, dy) = f.at(
                (i as f64 + 0.5) / side as f64,
                1. - (j as f64 + 0.5) / side as f64,
            );
            let n = Vec3::new(-dx as f32, -dy as f32, 1.).normalize();
            let k = (h / span).clamp(-1., 1.);
            let linear = (0.955 + 0.04 * k).clamp(0., 1.);
            let srgb = 1.055 * linear.powf(1. / 2.4) - 0.055;
            *t = [
                [byte(srgb); 3],
                n.to_array().map(|x| byte(0.5 + 0.5 * f64::from(x))),
                [byte(0.98 + 0.02 * k), byte(0.94 - 0.045 * k), 0],
            ];
        }
    });
    let channel = |i: usize| texels.iter().map(|t| t[i]).collect();
    Ok(Picture {
        side,
        metres,
        colour: channel(0),
        lean: channel(1),
        grain: channel(2),
    })
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn metric_derivative_period_and_book_material_distinctions() {
        let kinds = [
            Surface::Paper,
            Surface::BookCloth,
            Surface::BookLeather,
            Surface::BookBoard,
        ];
        for kind in kinds {
            let f = Field::new(kind, 17, 256, 0.04).unwrap();
            for i in 0..17 {
                let u = i as f64 / 17.;
                let v = 0.37;
                let (h, x, y) = f.at(u, v);
                let (h2, x2, y2) = f.at(u + 1., v - 1.);
                assert!(
                    h.abs() < 60e-6
                        && (h - h2).abs() < 1e-15
                        && (x - x2).abs() < 1e-12
                        && (y - y2).abs() < 1e-12
                );
                let d = 1e-6;
                let dx = (f.at(u + d, v).0 - f.at(u - d, v).0) / (2. * d * f.metres);
                let dy = (f.at(u, v + d).0 - f.at(u, v - d).0) / (2. * d * f.metres);
                assert!((dx - x).abs() < 1e-7 && (dy - y).abs() < 1e-7);
            }
            let p = finish(kind, 17, 128, 0.04).unwrap();
            assert_eq!(p, finish(kind, 17, 128, 0.04).unwrap());
            assert!(p.lean.iter().any(|n| n[0] != 128 || n[1] != 128));
            assert!(p.grain.iter().all(|n| n[2] == 0));
        }
        let pics = kinds.map(|kind| finish(kind, 17, 128, 0.04).unwrap());
        for i in 0..pics.len() {
            for j in i + 1..pics.len() {
                assert_ne!(pics[i], pics[j]);
            }
        }
        assert!(finish(Surface::Wood, 17, 128, 0.04).is_err());
    }
}
