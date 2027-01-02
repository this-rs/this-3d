#![no_std]
//! Fixed-tick simulation timing and allocation-free 3D pose sampling.
pub mod clockwork;
pub mod combustion;
pub mod field;
pub mod fluid;
pub mod fluid3d;
pub mod hydraulic;
pub mod materials;
pub mod planet;
pub mod porous;
pub mod sky_tiles;
pub mod structures;
pub mod swell;

pub const MOTION_STEP: f64 = 1.0 / 60.0;
pub const MAX_STEPS: u32 = 5;
pub const POSE_STRIDE: usize = 4;

#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct Frame {
    pub steps: u32,
    pub remainder: f64,
}

impl Frame {
    pub fn alpha(self) -> f64 {
        self.remainder / MOTION_STEP
    }
}

/// Convert elapsed seconds into bounded simulation ticks and a render fraction.
pub fn fixed_frame(accumulator: f64, elapsed: f64) -> Frame {
    let pending = if (0.0..MOTION_STEP).contains(&accumulator) {
        accumulator
    } else {
        0.0
    };
    let delta = if elapsed.is_finite() {
        elapsed.clamp(0.0, MOTION_STEP * f64::from(MAX_STEPS))
    } else {
        0.0
    };
    let total = pending + delta;
    let steps = (((total + 1.0e-12) / MOTION_STEP) as u32).min(MAX_STEPS);
    Frame {
        steps,
        remainder: (total - f64::from(steps) * MOTION_STEP).max(0.0),
    }
}

pub fn alpha_or_zero(alpha: f64) -> f64 {
    if alpha.is_finite() {
        alpha.clamp(0.0, 1.0)
    } else {
        0.0
    }
}

/// Interpolate packed x/y/z/yaw tuples (metres and radians) into caller storage.
/// Short buffers process only the common whole poses; the tail stays untouched.
pub fn interpolate_poses(
    previous: &[f64],
    current: &[f64],
    alpha: f64,
    output: &mut [f64],
) -> usize {
    let t = alpha_or_zero(alpha);
    let count = previous.len().min(current.len()).min(output.len()) / POSE_STRIDE;
    for i in 0..count * POSE_STRIDE {
        output[i] = blend(previous[i], current[i], t, i % POSE_STRIDE == 3);
    }
    count
}

use core::f64::consts::{PI, TAU};
fn blend(a: f64, b: f64, t: f64, heading: bool) -> f64 {
    if !a.is_finite() {
        return if b.is_finite() { b } else { 0.0 };
    }
    if !b.is_finite() || t == 0.0 {
        return a;
    }
    if t == 1.0 {
        return b;
    }
    if !heading {
        return a + (b - a) * t;
    }
    let mut delta = (b - a) % TAU;
    if delta > PI {
        delta -= TAU;
    }
    if delta < -PI {
        delta += TAU;
    }
    a + delta * t
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn bounds_catch_up_and_keeps_fraction() {
        let f = fixed_frame(MOTION_STEP / 2.0, 90.0);
        assert_eq!(f.steps, MAX_STEPS);
        assert!((f.alpha() - 0.5).abs() < 1e-12);
        assert_eq!(fixed_frame(f64::NAN, f64::INFINITY), Frame::default());
    }

    #[test]
    fn yaw_crosses_the_seam_and_output_tail_is_untouched() {
        let a = [1.0, 2.0, 3.0, 179f64.to_radians(), 0.0];
        let b = [3.0, 4.0, 5.0, -179f64.to_radians()];
        let mut out = [42.0; 5];
        assert_eq!(interpolate_poses(&a, &b, 0.5, &mut out), 1);
        assert_eq!(&out[..3], &[2.0, 3.0, 4.0]);
        assert!((out[3] - PI).abs() < 1e-12);
        assert_eq!(out[4], 42.0);
    }
}

pub mod chimie;

pub mod anchor_transfer;
