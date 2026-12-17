//! Time budget of one terrain tile, measured in release only:
//! `cargo test --locked --release -p this-3d-world --test terrain_tile_budget -- --nocapture`.
//! A debug run only checks that the workloads complete. The same tiles are
//! timed on `wasm32` by `web/test/terrain.test.mjs`.

use std::time::{Duration, Instant};
use this_3d_world::{
    terrain_relief::{Relief, ReliefRecipe},
    terrain_tile::{HeightOrder, TerrainTile, TileRequest},
};

/// Targets: 5 ms for a 128×128-cell tile with its collider heights, 2 ms for
/// the same tile two levels coarser with its seam-preserving view. The test
/// fails beyond four times each, so a loaded machine does not flake.
const FINE_TARGET: Duration = Duration::from_millis(5);
const COARSE_TARGET: Duration = Duration::from_millis(2);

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
fn a_tile_fits_its_time_budget() {
    let relief = Relief::new(ReliefRecipe {
        octaves: 8,
        ridge: 0.5,
        terrace_step: 12.0,
        terrace_strength: 0.6,
        cliff_height: 30.0,
        ..ReliefRecipe::default()
    })
    .unwrap();
    let request = TileRequest {
        x: -3,
        z: 5,
        cells: 128,
        cell_size: 2.0,
        lod: 0,
        height_order: HeightOrder::ColumnMajor,
        coarse_view: false,
    };
    let mut tile = TerrainTile::new();
    let fine = best_of(9, || tile.generate(&relief, request).unwrap());
    let coarser = TileRequest {
        lod: 2,
        coarse_view: true,
        ..request
    };
    let coarse = best_of(9, || tile.generate(&relief, coarser).unwrap());
    println!(
        "tile budget: 128x128 tile {fine:?} (target {FINE_TARGET:?}), lod 2 with coarse view {coarse:?} (target {COARSE_TARGET:?})"
    );
    if cfg!(debug_assertions) {
        return;
    }
    assert!(fine <= 4 * FINE_TARGET, "tile took {fine:?}");
    assert!(coarse <= 4 * COARSE_TARGET, "coarse tile took {coarse:?}");
}
