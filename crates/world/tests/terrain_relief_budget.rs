//! Time budgets of the procedural relief, measured in release only:
//! `cargo test --locked --release -p this-3d-world --test terrain_relief_budget -- --nocapture`.
//! A debug run only checks that the two workloads complete.

use std::time::{Duration, Instant};
use this_3d_world::{
    chunks::{ChunkCoord, GridSpec, TerrainChunk},
    terrain_relief::{Relief, ReliefRecipe},
};

/// Targets: 5 ms for one 128×128-cell chunk, 500 ms for a 1 025² overview.
/// The test fails beyond four times each, so a loaded machine does not flake.
const CHUNK_TARGET: Duration = Duration::from_millis(5);
const OVERVIEW_TARGET: Duration = Duration::from_millis(500);

fn best_of<T>(runs: usize, mut work: impl FnMut() -> T) -> Duration {
    (0..runs)
        .map(|_| {
            let start = Instant::now();
            std::hint::black_box(work());
            start.elapsed()
        })
        .min()
        .unwrap()
}

#[test]
fn a_chunk_and_an_overview_fit_their_time_budgets() {
    let relief = Relief::new(ReliefRecipe {
        octaves: 8,
        ridge: 0.5,
        terrace_step: 12.0,
        terrace_strength: 0.6,
        cliff_height: 30.0,
        ..ReliefRecipe::default()
    })
    .unwrap();
    let grid = GridSpec::new(128, 2.0, 1, 1).unwrap();
    let chunk = best_of(9, || {
        TerrainChunk::generate(grid, ChunkCoord::new(-3, 5), &relief).unwrap()
    });
    let overview = best_of(3, || {
        relief
            .sample_grid(-2048.0, -2048.0, 4.0, 1025, 1025)
            .unwrap()
    });
    println!(
        "relief budget: 128x128 chunk {chunk:?} (target {CHUNK_TARGET:?}), 1025x1025 overview {overview:?} (target {OVERVIEW_TARGET:?})"
    );
    if cfg!(debug_assertions) {
        return;
    }
    assert!(chunk <= 4 * CHUNK_TARGET, "chunk took {chunk:?}");
    assert!(
        overview <= 4 * OVERVIEW_TARGET,
        "overview took {overview:?}"
    );
}
