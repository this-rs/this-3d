//! Explicit mineral plaster microfinish in physical metres.
//! This is an analytically parameterised trowel field, not a measured specimen
//! and not a displacement of the structural wall. Its normal is the derivative
//! of the same height everywhere. Geometry and collision remain untouched.

use super::{Picture, rows};
use glam::Vec3;
use std::f32::consts::TAU;

#[derive(Clone, Copy)]
struct Trowel {
    modes: [(f32, f32, f32, f32); 6],
    metres: f32,
}
impl Trowel {
    fn new(side: usize, metres: f32, seed: u32) -> Self {
        let k = |period: f32| (metres / period).round().clamp(1.0, (side / 8) as f32);
        let (a, b, c) = (k(0.09), k(0.027), k(0.008));
        let p = TAU * crate::noise::unit(crate::noise::hash(0, 0, seed));
        Self {
            metres,
            modes: [
                (a, 1.0, 0.00012, p),
                (2.0, a, 0.00009, p + 1.3),
                (b, (0.6 * b).round().max(1.0), 0.00008, 2.1 - p),
                (-(0.7 * b).round().max(1.0), b, 0.00007, 0.8 - p),
                (c, -(0.6 * c).round().max(1.0), 0.00005, 0.3 * p),
                ((0.8 * c).round().max(1.0), c, 0.00004, p + 2.4),
            ],
        }
    }
    // Height and its physical derivatives (metres, dh/dx, dh/dy).
    fn at(self, u: f32, v: f32) -> (f32, f32, f32) {
        let (u, v) = (u.rem_euclid(1.0), v.rem_euclid(1.0));
        self.modes
            .iter()
            .fold((0.0, 0.0, 0.0), |(h, dx, dy), &(k, l, a, p)| {
                let (s, c) = (TAU * (k * u + l * v) + p).sin_cos();
                let grad = TAU * a * c / self.metres;
                (h + a * s, dx + k * grad, dy + l * grad)
            })
    }
}

/// Like other dielectric finishes, this leaves the linear base color and
/// selected roughness under the caller's control. The map only modulates them.
pub fn finish(seed: u32, side: usize, metres: f32) -> Result<Picture, String> {
    if !super::wood::valid(side, metres) {
        return Err("invalid plaster finish dimensions".into());
    }
    let field = Trowel::new(side, metres, seed);
    let texel = 1.0 / side as f32;
    let byte = |x: f32| (x.clamp(0.0, 1.0) * 255.0 + 0.5) as u8;
    let mut texels = vec![[[0u8; 3]; 3]; side * side];
    rows(side, &mut texels, |j, row| {
        for (i, t) in row.iter_mut().enumerate() {
            let (h, dx, dy) = field.at((i as f32 + 0.5) * texel, 1.0 - (j as f32 + 0.5) * texel);
            let normal = Vec3::new(-dx, -dy, 1.0).normalize();
            // The six waves sum to at most 450 micrometres in absolute value.
            let high = (h / 0.00045).clamp(-1.0, 1.0);
            let linear = 0.965 + 0.035 * high;
            let colour = 1.055 * linear.powf(1.0 / 2.4) - 0.055;
            *t = [
                [byte(colour); 3],
                (normal * 0.5 + 0.5).to_array().map(byte),
                [byte(0.99 + 0.01 * high), byte(0.97 - 0.03 * high), 0],
            ];
        }
    });
    let part = |k: usize| texels.iter().map(|t| t[k]).collect();
    Ok(Picture {
        side,
        metres,
        colour: part(0),
        lean: part(1),
        grain: part(2),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn metric_height_derivatives_and_period_are_one_field() {
        for metres in [0.2, 0.6, 1.2] {
            for seed in [11, 17, 29] {
                let t = Trowel::new(2048, metres, seed);
                let q = 1.0 / 2048.0;
                for i in 0..31 {
                    for j in 0..31 {
                        let u = i as f32 / 31.0;
                        let v = j as f32 / 31.0;
                        let (h, dx, dy) = t.at(u, v);
                        assert!(h.abs() <= 0.000451);
                        for (a, b) in [(u + 1.0, v), (u, v + 1.0)] {
                            let (other, x, y) = t.at(a, b);
                            assert!((h - other).abs() < 2e-7);
                            assert!((dx - x).abs() < 2e-4 && (dy - y).abs() < 2e-4);
                        }
                        let delta_x = (t.at(u + q, v).0 - t.at(u - q, v).0) / (2.0 * q * metres);
                        let delta_y = (t.at(u, v + q).0 - t.at(u, v - q).0) / (2.0 * q * metres);
                        assert!((delta_x - dx).abs() < 0.004 && (delta_y - dy).abs() < 0.004);
                    }
                }
            }
        }
        let p = finish(17, 128, 0.6).unwrap();
        assert_eq!(p, finish(17, 128, 0.6).unwrap());
        assert_ne!(p, finish(29, 128, 0.6).unwrap());
        assert_ne!(p.colour, finish(17, 128, 1.2).unwrap().colour);
        assert!(p.lean.iter().any(|n| n[0] != 128 || n[1] != 128));
        assert!(p.grain.iter().all(|n| n[2] == 0 && n[1] >= 239));
        assert!(finish(0, 31, 0.6).is_err());
        assert!(finish(0, 128, f32::NAN).is_err());
        assert!(finish(0, 128, 0.0).is_err());
    }
}
