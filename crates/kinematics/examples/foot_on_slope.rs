//! A foot planted on sloped ground given by a height function: the leg is a
//! two-bone chain, the foot is then tilted onto the ground by an aim.
//! The JavaScript twin of this example is `web/examples/inverse-kinematics.mjs`.
use this_3d_kinematics::{Aim, IDENTITY, TwoBone, rotate, solve_aim, solve_two_bone};

const ANKLE: f64 = 0.08;

/// The host's ground: any pure function of the horizontal position.
fn height(x: f64, z: f64) -> f64 {
    0.25 * x + 0.1 * (2.0 * x).sin() + 0.05 * z
}

fn normal(x: f64, z: f64) -> [f64; 3] {
    let step = 1e-4;
    let dx = (height(x + step, z) - height(x - step, z)) / (2.0 * step);
    let dz = (height(x, z + step) - height(x, z - step)) / (2.0 * step);
    let size = (dx * dx + 1.0 + dz * dz).sqrt();
    [-dx / size, 1.0 / size, -dz / size]
}

fn main() -> Result<(), Box<dyn std::error::Error>> {
    for step in 0..8 {
        // The animated pose, as a clip would give it on flat ground: the hip
        // 0.9 above the ground, the knee slightly forward, the foot below.
        let x = step as f64 * 0.4;
        let hip = [x, height(x, 0.0) + 0.9, 0.0];
        let knee = [x + 0.08, hip[1] - 0.46, 0.0];
        let foot = [x + 0.15, hip[1] - 0.92, 0.0];

        // 1. Plant the ankle above the ground under the animated foot.
        let ground = height(foot[0], foot[2]);
        let mut leg = TwoBone::new(hip, knee, foot, [foot[0], ground + ANKLE, foot[2]]);
        leg.pole = Some([1.0, 0.0, 0.0]); // the knee bends forward
        leg.max_bend = 2.6;
        let planted = solve_two_bone(&leg)?;

        // 2. Tilt the foot so that its up axis follows the ground normal.
        let slope = normal(foot[0], foot[2]);
        let mut sole = Aim::new(
            planted.tip,
            IDENTITY,
            [
                planted.tip[0] + slope[0],
                planted.tip[1] + slope[1],
                planted.tip[2] + slope[2],
            ],
        );
        sole.forward = [0.0, 1.0, 0.0];
        sole.up = [1.0, 0.0, 0.0];
        sole.max_angle = 0.6;
        let tilted = solve_aim(&sole)?;
        let up = rotate(tilted.rotation, [0.0, 1.0, 0.0]);

        println!(
            "x={x:.1} ground={ground:.4} ankle={:.4} reached={} bend={:.3} sole_up=[{:.3}, {:.3}, {:.3}] tilt={:.3}{}",
            planted.tip[1],
            planted.reached,
            planted.bend,
            up[0],
            up[1],
            up[2],
            tilted.angle,
            if tilted.clamped { " (clamped)" } else { "" }
        );
        assert!(planted.reached);
        assert!((planted.tip[1] - ground - ANKLE).abs() < 1e-12);
    }
    Ok(())
}
