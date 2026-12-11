use std::cell::Cell;
use std::mem::size_of_val;
use this_3d_world::chunks::{
    ChunkCoord, ChunkDiff, ChunkError, GridSpec, TerrainByteLimits, TerrainChunk, TerrainChunks,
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
