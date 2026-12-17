//! Cost per solve. Run in release with `--nocapture` to read the numbers:
//! `cargo test --release -p this-3d-kinematics --test budget -- --nocapture`.
use std::hint::black_box;
use std::time::Instant;
use this_3d_kinematics::{Aim, Chain, IDENTITY, TwoBone, solve_aim, solve_chain, solve_two_bone};

/// Best time per call in nanoseconds over several rounds, so that a busy
/// machine does not inflate it.
fn cost(mut solve: impl FnMut(f64) -> f64) -> f64 {
    let rounds = 20_000;
    let mut best = f64::INFINITY;
    let mut sum = 0.0;
    for _ in 0..8 {
        let start = Instant::now();
        for i in 0..rounds {
            sum += solve(black_box(i as f64 * 1e-5));
        }
        best = best.min(start.elapsed().as_nanos() as f64 / rounds as f64);
    }
    assert!(sum.is_finite());
    best
}

#[test]
fn a_frame_of_one_hundred_chains_fits_its_budget() {
    let two_bone = cost(|shift| {
        let mut leg = TwoBone::new(
            [0.0, 1.0, 0.0],
            [0.1, 0.5, 0.05],
            [0.0, 0.0, 0.0],
            [0.3 + shift, 0.2, 0.1],
        );
        leg.pole = Some([0.0, 0.0, 1.0]);
        solve_two_bone(&leg).unwrap().residual
    });
    let aim = cost(|shift| {
        let mut head = Aim::new([0.0, 1.6, 0.0], IDENTITY, [1.0 + shift, 2.0, 3.0]);
        head.world_up = Some([0.0, 1.0, 0.0]);
        solve_aim(&head).unwrap().angle
    });
    let joints = [
        [0.0, 0.0, 0.0],
        [0.0, 1.0, 0.0],
        [0.0, 2.0, 0.0],
        [0.0, 3.0, 0.0],
    ];
    let chain = cost(|shift| {
        solve_chain(&Chain {
            joints: &joints,
            target: [1.0 + shift, 1.0, 1.0],
            weight: 1.0,
            iterations: 16,
            tolerance: 1e-4,
        })
        .unwrap()
        .residual
    });
    println!(
        "inverse kinematics cost: two-bone {two_bone:.0} ns, aim {aim:.0} ns, 4-joint chain {chain:.0} ns; \
         100 two-bone chains {:.4} ms",
        two_bone / 1e4
    );
    // Only optimized builds are held to the budget: 100 limbs in a frame must
    // stay far below a millisecond.
    if !cfg!(debug_assertions) {
        assert!(
            two_bone * 100.0 < 250_000.0,
            "100 two-bone chains took {} ns",
            two_bone * 100.0
        );
    }
}
