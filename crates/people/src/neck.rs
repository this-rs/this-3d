//! What holds a head: three joints — the chest, that bears it, the neck, and the head at the top of its spine — and how much each point of the skin follows each of them.

use crate::genes::lisse;
use glam::Vec3;

pub const NAMES: [&str; 3] = ["chest", "neck", "head"];

/// Where they are on the neutral head: the last vertebra of the neck, its middle one, and the first, under the skull.
pub const JOINTS: [Vec3; 3] = [
    Vec3::new(0.0, -0.140, -0.058),
    Vec3::new(0.0, -0.080, -0.034),
    Vec3::new(0.0, -0.018, -0.014),
];

/// How high a head ends there: at a line that goes from under the chin, up to the ears, and level to the nape.
pub fn edge(p: Vec3) -> f32 {
    -0.083 + 0.048 * lisse(0.085, 0.012, p.z)
}

/// How much this point of the neutral skin follows the chest, the neck and the head (their sum is one).
pub fn follows(p: Vec3) -> [f32; 3] {
    let head = lisse(-0.050, 0.004, p.y - edge(p));
    // The chest begins higher behind and on the sides, where the shoulders rise, than at the throat.
    let base = -0.128 + 0.020 * lisse(0.03, -0.05, p.z) + 0.018 * lisse(0.055, 0.10, p.x.abs());
    let chest = lisse(0.030, -0.030, p.y - base) * (1.0 - head);
    [chest, 1.0 - head - chest, head]
}

/// How a head that turns by so much shares it between its neck and itself.
pub const SHARES: [f32; 2] = [0.42, 0.58];

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_jaw_follows_the_head_and_the_shoulders_stay() {
        for (p, k) in [
            (Vec3::new(0.0, -0.076, 0.104), 2),
            (Vec3::new(0.069, -0.005, 0.045), 2),
            (Vec3::new(0.0, 0.05, -0.08), 2),
            (Vec3::new(0.11, -0.16, 0.0), 0),
            (Vec3::new(0.0, -0.18, 0.05), 0),
        ] {
            assert!(follows(p)[k] > 0.95, "{p}: {:?}", follows(p));
        }
        assert!(follows(Vec3::new(0.055, -0.10, 0.02))[1] > 0.4);
        for i in 0..200 {
            let f = follows(Vec3::new(0.05, 0.05 - 0.0013 * i as f32, 0.02));
            assert!((f.iter().sum::<f32>() - 1.0).abs() < 1e-5 && f.iter().all(|x| *x >= -1e-6));
        }
    }
}
