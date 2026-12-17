use std::cell::Cell;
use std::mem::size_of_val;
use this_3d_world::chunks::{
    ChunkCoord, ChunkDiff, ChunkError, GridSpec, TerrainByteLimits, TerrainChunk, TerrainChunks,
    TerrainWindow,
};

#[derive(Debug)]
pub struct Trace {
    pub resident_bytes: u64,
    pub halo_bytes: u64,
    pub admitted_peak_bytes: u64,
    pub rejected_peak_bytes: u64,
    pub first_samples: usize,
    pub shift_samples: usize,
    pub reused_chunks: usize,
    pub seam_vertices: usize,
    pub new_border_vertices: usize,
    pub rejected_samples: usize,
    pub count_only_jump_samples: usize,
    pub shifted_evicted_bytes: u64,
    pub cleared_bytes: u64,
    pub restart_samples: usize,
    pub restart_released_bytes: u64,
    pub final_resident_bytes: u64,
}

fn mesh_bytes(chunk: &TerrainChunk) -> u64 {
    (size_of_val(chunk.vertices.as_slice())
        + size_of_val(chunk.normals.as_slice())
        + size_of_val(chunk.uv.as_slice())
        + size_of_val(chunk.triangles.as_slice())) as u64
}

fn assert_same_vertex(a: &TerrainChunk, i: usize, b: &TerrainChunk, j: usize) {
    assert_eq!(
        a.vertices[i].map(f32::to_bits),
        b.vertices[j].map(f32::to_bits)
    );
    assert_eq!(
        a.normals[i].map(f32::to_bits),
        b.normals[j].map(f32::to_bits)
    );
    assert_eq!(a.uv[i].map(f32::to_bits), b.uv[j].map(f32::to_bits));
}

fn check_seams(cache: &TerrainChunks, fresh: &[ChunkCoord]) -> (usize, usize) {
    let side = cache.grid().cells() as usize + 1;
    let (mut all, mut crossing) = (0, 0);
    for a in cache.iter() {
        let c = a.key.coord;
        for (next, east) in [
            (ChunkCoord::new(c.x + 1, c.z), true),
            (ChunkCoord::new(c.x, c.z + 1), false),
        ] {
            let Some(b) = cache.get(next) else { continue };
            for i in 0..side {
                if east {
                    assert_same_vertex(a, i * side + side - 1, b, i * side);
                } else {
                    assert_same_vertex(a, (side - 1) * side + i, b, i);
                }
                all += 1;
                if fresh.contains(&c) != fresh.contains(&next) {
                    crossing += 1;
                }
            }
        }
    }
    (all, crossing)
}

/// Run the same independent consumer on native or wasm32.
pub fn run() -> Trace {
    let grid = GridSpec::new(16, 1.0, 7, 1).unwrap();
    let chunk_bytes = grid.chunk_bytes() as u64;
    let halo_bytes = grid.halo_bytes() as u64;
    let resident_bytes = 9 * chunk_bytes;
    let admitted_peak_bytes = 12 * chunk_bytes + halo_bytes;
    let rejected_peak_bytes = 18 * chunk_bytes + halo_bytes;
    let mut terrain = TerrainChunks::with_byte_limits(
        grid,
        9,
        TerrainByteLimits {
            max_resident_bytes: resident_bytes,
            max_staged_peak_bytes: admitted_peak_bytes,
        },
    )
    .unwrap();
    let samples = Cell::new(0);
    let sample = |x: f64, z: f64| {
        samples.set(samples.get() + 1);
        0.125 * x + 0.25 * z + 0.0078125 * x * z
    };

    let first = terrain.update(-0.25, 0.25, 1, &sample).unwrap();
    assert_eq!((first.added.len(), first.removed.len()), (9, 0));
    let first_samples = samples.get();
    assert!(terrain.get(ChunkCoord::new(-2, 0)).is_some());
    let first_seams = check_seams(&terrain, &[]).0;

    // Retain pointer identities only, not copies or owning references.
    let retained: Vec<_> = terrain
        .iter()
        .filter(|v| v.key.coord.x >= -1)
        .map(|v| {
            (
                v.key.coord,
                v.vertices.as_ptr(),
                v.normals.as_ptr(),
                v.uv.as_ptr(),
                v.triangles.as_ptr(),
            )
        })
        .collect();
    let diff = terrain.update(0.25, 0.25, 1, &sample).unwrap();
    let shift_samples = samples.get() - first_samples;
    assert_eq!((diff.added.len(), diff.removed.len()), (3, 3));
    assert!(diff.added.iter().all(|c| c.x == 1));
    assert!(diff.removed.iter().all(|v| v.key.coord.x == -2));
    for (coord, vertices, normals, uv, indices) in &retained {
        let chunk = terrain.get(*coord).unwrap();
        assert_eq!(
            (
                chunk.vertices.as_ptr(),
                chunk.normals.as_ptr(),
                chunk.uv.as_ptr(),
                chunk.triangles.as_ptr()
            ),
            (*vertices, *normals, *uv, *indices)
        );
    }
    let (shift_seams, new_border_vertices) = check_seams(&terrain, &diff.added);
    let shifted_evicted_bytes = diff.removed.iter().map(mesh_bytes).sum();
    drop(diff); // host explicitly releases evicted geometry
    assert_eq!(terrain.iter().map(mesh_bytes).sum::<u64>(), resident_bytes);
    assert_eq!(terrain.resident_bytes(), resident_bytes);

    let before_denial: Vec<_> = terrain
        .iter()
        .map(|v| (v.key, v.vertices.as_ptr()))
        .collect();
    let before_samples = samples.get();
    assert_eq!(
        terrain.update(512.25, 0.25, 1, &sample),
        Err(ChunkError::Budget)
    );
    let rejected_samples = samples.get() - before_samples;
    assert_eq!(
        terrain
            .iter()
            .map(|v| (v.key, v.vertices.as_ptr()))
            .collect::<Vec<_>>(),
        before_denial
    );
    let cleared = terrain.clear();
    let cleared_bytes = cleared.iter().map(mesh_bytes).sum();
    drop(cleared); // releasing the cache hands ownership to the caller
    assert!(terrain.is_empty());
    assert_eq!(terrain.resident_bytes(), 0);

    // The identical remote request now fits without the previous window.
    let restarted = terrain.update(512.25, 0.25, 1, &sample).unwrap();
    assert_eq!((restarted.added.len(), restarted.removed.len()), (9, 0));
    let restart_samples = samples.get() - before_samples;
    assert_eq!(
        terrain.update(512.25, 0.25, 1, &sample),
        Ok(ChunkDiff::default())
    );
    assert_eq!(samples.get() - before_samples, restart_samples);
    let restarted_seams = check_seams(&terrain, &[]).0;
    let cleared = terrain.clear();
    let restart_released_bytes = cleared.iter().map(mesh_bytes).sum();
    drop(cleared);
    let final_resident_bytes = terrain.resident_bytes();

    // Negative control: count-only admission still accepts the disjoint jump.
    // The generation contrast is caused by the byte policy, not the chunk cap.
    let mut count_only = TerrainChunks::new(grid, 9).unwrap();
    count_only.update(0.25, 0.25, 1, &sample).unwrap();
    let before_control = samples.get();
    let jump = count_only.update(512.25, 0.25, 1, &sample).unwrap();
    let count_only_jump_samples = samples.get() - before_control;
    assert_eq!((jump.added.len(), jump.removed.len()), (9, 9));
    assert_eq!(count_only_jump_samples, 3_249);
    drop(jump);
    drop(count_only.clear());

    // Independent integer oracles for the known fixture, not the cache's counters.
    assert_eq!((chunk_bytes, halo_bytes), (15_392, 2_888));
    assert_eq!(
        (
            first_samples,
            shift_samples,
            restart_samples,
            rejected_samples
        ),
        (3_249, 1_083, 3_249, 0)
    );
    assert_eq!(
        (
            first_seams,
            shift_seams,
            restarted_seams,
            new_border_vertices
        ),
        (204, 204, 204, 51)
    );
    assert_eq!(
        (
            retained.len(),
            shifted_evicted_bytes,
            cleared_bytes,
            restart_released_bytes,
            final_resident_bytes
        ),
        (6, 46_176, 138_528, 138_528, 0)
    );

    Trace {
        resident_bytes,
        halo_bytes,
        admitted_peak_bytes,
        rejected_peak_bytes,
        first_samples,
        shift_samples,
        reused_chunks: retained.len(),
        seam_vertices: first_seams + shift_seams + restarted_seams,
        new_border_vertices,
        rejected_samples,
        count_only_jump_samples,
        shifted_evicted_bytes,
        cleared_bytes,
        restart_samples,
        restart_released_bytes,
        final_resident_bytes,
    }
}

/// A trap means an invariant failed. Used by the standalone wasm witness.
#[cfg(target_arch = "wasm32")]
#[unsafe(no_mangle)]
pub extern "C" fn verify_terrain_budget() -> u32 {
    run().seam_vertices as u32
}

#[test]
fn public_consumer_contract() {
    assert_eq!(run().seam_vertices, 612);
}

#[derive(Debug)]
pub struct UnionTrace {
    pub initial_chunks: usize,
    pub initial_samples: usize,
    pub moved_samples: usize,
    pub reused_chunks: usize,
    pub seam_comparisons: usize,
    pub new_border_comparisons: usize,
    pub admitted_bytes: u64,
    pub admitted_peak_bytes: u64,
    pub denied_required_peak_bytes: u64,
    pub denied_samples: usize,
    pub released_chunks: usize,
    pub final_resident_bytes: u64,
}

pub fn run_union() -> UnionTrace {
    let grid = GridSpec::new(16, 1.0, 7, 1).unwrap();
    let chunk = grid.chunk_bytes() as u64;
    let halo = grid.halo_bytes() as u64;
    let admitted_bytes = 15 * chunk;
    let admitted_peak_bytes = admitted_bytes + halo;
    let denied_required_peak_bytes = 27 * chunk + halo;
    let mut terrain = TerrainChunks::with_byte_limits(
        grid,
        15,
        TerrainByteLimits {
            max_resident_bytes: admitted_bytes,
            max_staged_peak_bytes: admitted_peak_bytes,
        },
    )
    .unwrap();
    let calls = Cell::new(0);
    let sample = |x: f64, z: f64| {
        calls.set(calls.get() + 1);
        0.125 * x + 0.25 * z + 0.0078125 * x * z
    };
    let w = |x, radius| TerrainWindow { x, z: 0.25, radius };
    let (a, b) = (w(-0.25, 1), w(0.25, 1));
    let first = terrain.update_windows(&[a, b, a], &sample).unwrap();
    let initial_chunks = first.added.len();
    let initial_samples = calls.get();
    assert_eq!((initial_chunks, initial_samples), (12, 4_332)); // not 18 chunks
    assert!(first.added.windows(2).all(|pair| pair[0] < pair[1]));
    let first_seams = check_seams(&terrain, &[]).0;
    let old: Vec<_> = terrain
        .iter()
        .map(|v| {
            (
                v.key.coord,
                v.vertices.as_ptr(),
                v.normals.as_ptr(),
                v.uv.as_ptr(),
                v.triangles.as_ptr(),
            )
        })
        .collect();
    let moved_b = w(16.25, 1);
    let moved = terrain.update_windows(&[moved_b, a], &sample).unwrap();
    let moved_samples = calls.get() - initial_samples;
    assert_eq!(
        (moved.added.len(), moved.removed.len(), moved_samples),
        (3, 0, 1_083)
    );
    for (coord, vertices, normals, uv, indices) in &old {
        let c = terrain.get(*coord).unwrap();
        assert_eq!(
            (
                c.vertices.as_ptr(),
                c.normals.as_ptr(),
                c.uv.as_ptr(),
                c.triangles.as_ptr()
            ),
            (*vertices, *normals, *uv, *indices)
        );
    }
    let (second_seams, new_border_comparisons) = check_seams(&terrain, &moved.added);
    assert_eq!(terrain.iter().map(mesh_bytes).sum::<u64>(), admitted_bytes);
    assert_eq!(terrain.resident_bytes(), admitted_bytes);

    let held = terrain
        .iter()
        .map(|v| (v.key, v.vertices.as_ptr()))
        .collect::<Vec<_>>();
    let before_denial = calls.get();
    assert_eq!(
        terrain.update_windows(&[w(512.25, 1), w(528.25, 1)], &sample),
        Err(ChunkError::Budget)
    );
    let denied_samples = calls.get() - before_denial;
    assert_eq!(denied_samples, 0);
    assert_eq!(
        terrain
            .iter()
            .map(|v| (v.key, v.vertices.as_ptr()))
            .collect::<Vec<_>>(),
        held
    );

    // Now A moves independently while B remains: shrink and evict without sampling.
    let moved_a = terrain.update_windows(&[b, moved_b, b], &sample).unwrap();
    assert_eq!((moved_a.added.len(), moved_a.removed.len()), (0, 3));
    assert_eq!(calls.get(), before_denial);
    let third_seams = check_seams(&terrain, &[]).0;
    let released = terrain.update_windows(&[], &sample).unwrap();
    assert_eq!(released.removed.len(), 12);
    assert!(
        released
            .removed
            .windows(2)
            .all(|pair| pair[0].key.coord < pair[1].key.coord)
    );
    assert_eq!(
        released.removed.iter().map(mesh_bytes).sum::<u64>(),
        12 * chunk
    );
    let released_chunks = moved_a.removed.len() + released.removed.len();
    drop((moved_a, released));
    assert_eq!(terrain.resident_bytes(), 0);

    // Two distant small windows fit; a union is not their enclosing rectangle.
    let disjoint = terrain
        .update_windows(&[w(-512.25, 0), w(512.25, 0)], &sample)
        .unwrap();
    assert_eq!((disjoint.added.len(), terrain.len()), (2, 2));
    assert_eq!(calls.get() - before_denial, 2 * 361);
    drop(terrain.clear());
    let final_resident_bytes = terrain.resident_bytes();
    assert_eq!(final_resident_bytes, 0);
    let seam_comparisons = first_seams + second_seams + third_seams;
    assert_eq!(
        (seam_comparisons, new_border_comparisons, released_chunks),
        (952, 51, 15)
    );

    UnionTrace {
        initial_chunks,
        initial_samples,
        moved_samples,
        reused_chunks: old.len(),
        seam_comparisons,
        new_border_comparisons,
        admitted_bytes,
        admitted_peak_bytes,
        denied_required_peak_bytes,
        denied_samples,
        released_chunks,
        final_resident_bytes,
    }
}

#[cfg(target_arch = "wasm32")]
#[unsafe(no_mangle)]
pub extern "C" fn verify_terrain_union() -> u32 {
    run_union().seam_comparisons as u32
}

#[test]
fn public_window_union_contract() {
    assert_eq!(run_union().seam_comparisons, 952);
}

/// FNV-1a over the bits of 4,096 procedural heights spread over ±65 km. The
/// engine test suite pins the same value natively; `check-wasm.mjs` compares
/// it on `wasm32`, so a recipe is shown to give the same bits on both.
pub fn relief_digest() -> u64 {
    use this_3d_world::terrain_relief::{Relief, ReliefRecipe};
    let relief = Relief::new(ReliefRecipe {
        seed: 20_261_217,
        base: 12.0,
        amplitude: 240.0,
        wavelength: 900.0,
        octaves: 7,
        ridge: 0.6,
        terrace_step: 18.0,
        terrace_strength: 0.7,
        cliff_height: 45.0,
        cliff_wavelength: 1_300.0,
        cliff_sharpness: 0.9,
        ..ReliefRecipe::default()
    })
    .unwrap();
    let mut hash = 0xCBF2_9CE4_8422_2325_u64;
    for k in 0..4096_i64 {
        let x = ((k * 7919) % 131_071 - 65_535) as f64 * 1.03125;
        let z = ((k * 104_729) % 131_071 - 65_535) as f64 * 0.96875;
        for byte in relief.sample(x, z).to_bits().to_le_bytes() {
            hash = (hash ^ u64::from(byte)).wrapping_mul(0x0000_0100_0000_01B3);
        }
    }
    hash
}

#[cfg(target_arch = "wasm32")]
#[unsafe(no_mangle)]
pub extern "C" fn verify_terrain_relief() -> u64 {
    relief_digest()
}

#[test]
fn public_relief_contract() {
    assert_eq!(relief_digest(), 15_284_747_399_647_863_715);
}

#[cfg(target_arch = "wasm32")]
mod browser;
