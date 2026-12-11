use std::cell::Cell;
use this_3d_world::chunks::*;

fn field(x: f64, z: f64) -> f64 {
    libm::sin(x * 0.31) * 3.0 + libm::cos(z * 0.27) + x * z * 0.013
}

fn grid(cells: u32, cell_size: f64) -> GridSpec {
    GridSpec::new(cells, cell_size, 7, 1).unwrap()
}

fn chunk(g: GridSpec, x: i32, z: i32) -> TerrainChunk {
    TerrainChunk::generate(g, ChunkCoord::new(x, z), &field).unwrap()
}

fn bits(c: &TerrainChunk, i: usize, j: usize) -> [u32; 8] {
    let n = j * (c.key.grid.cells() as usize + 1) + i;
    let [x, y, z] = c.vertices[n];
    let [a, b, d] = c.normals[n];
    let [u, v] = c.uv[n];
    [x, y, z, a, b, d, u, v].map(f32::to_bits)
}

#[test]
fn borders_are_bit_identical_including_negative_coordinates_and_corners() {
    for cells in [1, 3, 8] {
        for size in [0.3, 1.0, 3.7] {
            let g = grid(cells, size);
            let m = cells as usize;
            for x in [-1000, -3, -1, 0, 2] {
                for z in [-700, -2, -1, 0, 5] {
                    // Independently generated, in an arbitrary order.
                    let d = chunk(g, x + 1, z + 1);
                    let c = chunk(g, x, z + 1);
                    let b = chunk(g, x + 1, z);
                    let a = chunk(g, x, z);
                    for n in 0..=m {
                        assert_eq!(bits(&a, m, n), bits(&b, 0, n), "x {cells} {size} {x} {z}");
                        assert_eq!(bits(&a, n, m), bits(&c, n, 0), "z {cells} {size} {x} {z}");
                    }
                    let corner = bits(&a, m, m);
                    assert_eq!(corner, bits(&b, 0, m));
                    assert_eq!(corner, bits(&c, m, 0));
                    assert_eq!(corner, bits(&d, 0, 0));
                }
            }
        }
    }
}

#[test]
fn plane_normals_are_analytic_and_winding_faces_up() {
    let plane = |x: f64, z: f64| 2.0 * x + 3.0 * z + 7.0;
    let c = TerrainChunk::generate(grid(4, 0.5), ChunkCoord::new(-2, 3), &plane).unwrap();
    assert_eq!((c.vertices.len(), c.triangles.len()), (25, 96));
    let length = libm::sqrt(14.0);
    let expected = [-2.0 / length, 1.0 / length, -3.0 / length];
    for n in &c.normals {
        for (got, want) in n.iter().zip(expected) {
            assert!((f64::from(*got) - want).abs() < 1e-7);
        }
    }
    for t in c.triangles.chunks(3) {
        let [a, b, d] = [t[0], t[1], t[2]].map(|i| c.vertices[i as usize]);
        assert!((b[2] - a[2]) * (d[0] - a[0]) - (b[0] - a[0]) * (d[2] - a[2]) > 0.0);
    }
    assert_eq!(c.key.grid.chunk_bytes(), 25 * 32 + 96 * 4);
}

#[test]
fn negative_positions_use_floor() {
    let g = grid(4, 1.0);
    let at = |x, z| g.chunk_at(x, z).unwrap();
    assert_eq!(at(-0.01, -4.0), ChunkCoord::new(-1, -1));
    assert_eq!(at(-4.001, 0.0), ChunkCoord::new(-2, 0));
    assert_eq!(at(0.0, 3.999), ChunkCoord::new(0, 0));
    assert_eq!(at(-0.0, 4.0), ChunkCoord::new(0, 1));
}

#[test]
fn terrain_is_sampled_on_demand_and_resident_chunks_are_reused() {
    let calls = Cell::new(0);
    let counted = |x, z| {
        calls.set(calls.get() + 1);
        field(x, z)
    };
    let mut cache = TerrainChunks::new(grid(2, 1.0), 9).unwrap();
    assert!(cache.is_empty());
    assert_eq!(calls.get(), 0);
    let first = cache.update(0.2, 0.2, 0, &counted).unwrap();
    assert_eq!(first.added, [ChunkCoord::new(0, 0)]);
    assert_eq!(calls.get(), 25);
    assert_eq!(
        cache.update(1.9, 1.9, 0, &counted).unwrap(),
        ChunkDiff::default()
    );
    assert_eq!(calls.get(), 25);
}

#[test]
fn moving_loads_and_evicts_within_the_budget() {
    let mut cache = TerrainChunks::new(grid(4, 2.0), 9).unwrap();
    assert_eq!(cache.update(0.0, 0.0, 1, &field).unwrap().added.len(), 9);
    let retained = cache.get(ChunkCoord::new(0, 0)).unwrap().vertices.as_ptr();
    let diff = cache.update(8.0, 0.0, 1, &field).unwrap();
    assert_eq!(
        (diff.added.len(), diff.removed.len(), cache.len()),
        (3, 3, 9)
    );
    assert!(diff.removed.iter().all(|c| c.key.coord.x == -1));
    // The overlap is the same allocation, not a regeneration.
    assert_eq!(
        cache.get(ChunkCoord::new(0, 0)).unwrap().vertices.as_ptr(),
        retained
    );
    assert!(cache.get(ChunkCoord::new(-1, 0)).is_none());
    // A long walk through negative space never exceeds the budget.
    for step in 0..200 {
        let t = f64::from(step);
        cache.update(-t * 5.0, t * 3.0 - 100.0, 1, &field).unwrap();
        assert_eq!(cache.len(), 9);
    }
    assert_eq!(cache.clear().len(), 9);
    assert!(cache.is_empty());
}

#[test]
fn eviction_and_reload_reproduce_the_same_chunk() {
    let mut cache = TerrainChunks::new(grid(3, 1.0), 1).unwrap();
    cache.update(-0.5, -0.5, 0, &field).unwrap();
    let first = cache.get(ChunkCoord::new(-1, -1)).unwrap().clone();
    cache.update(300.0, 300.0, 0, &field).unwrap();
    cache.update(-0.5, -0.5, 0, &field).unwrap();
    assert_eq!(cache.get(ChunkCoord::new(-1, -1)), Some(&first));
}

#[test]
fn a_failing_height_field_changes_nothing() {
    let mut cache = TerrainChunks::new(grid(2, 1.0), 9).unwrap();
    cache.update(0.0, 0.0, 1, &field).unwrap();
    let before: Vec<_> = cache.iter().cloned().collect();
    // Fails only on the last chunks of the next window.
    let broken = |x: f64, z| if x > 6.0 { f64::NAN } else { field(x, z) };
    assert!(matches!(
        cache.update(4.0, 0.0, 1, &broken),
        Err(ChunkError::InvalidHeight { .. })
    ));
    assert_eq!(cache.iter().cloned().collect::<Vec<_>>(), before);
    let huge = |_, _| 1.0e15;
    assert!(cache.update(50.0, 0.0, 0, &huge).is_err());
    assert_eq!(cache.len(), 9);
}

#[test]
fn budgets_limits_and_bad_specs_fail_before_sampling() {
    let never = |_, _| -> f64 { panic!("sampled") };
    let mut cache = TerrainChunks::new(grid(32, 1.0), 9).unwrap();
    let cases = [
        (0.0, 0.0, 2, ChunkError::Budget),
        (0.0, 0.0, 32, ChunkError::InvalidRequest),
        (f64::INFINITY, 0.0, 0, ChunkError::InvalidRequest),
        (0.0, f64::NAN, 0, ChunkError::InvalidRequest),
        (1.0e12, 0.0, 0, ChunkError::OutOfGrid),
        (-1.0e300, 0.0, 0, ChunkError::OutOfGrid),
        // The centre fits but its neighbours do not.
        (f64::from((1 << 20) - 64), 0.0, 1, ChunkError::OutOfGrid),
    ];
    for (x, z, radius, error) in cases {
        assert_eq!(cache.update(x, z, radius, &never), Err(error));
    }
    assert!(cache.is_empty());
    for (cells, size) in [(0, 1.0), (257, 1.0), (1, 0.0), (1, f64::NAN), (1, 1e5)] {
        assert_eq!(
            GridSpec::new(cells, size, 0, 0),
            Err(ChunkError::InvalidSpec)
        );
    }
    assert!(TerrainChunks::new(grid(1, 1.0), 0).is_err());
    assert!(TerrainChunks::new(grid(1, 1.0), 4097).is_err());
    let far = ChunkCoord::new(i32::MIN, 0);
    assert_eq!(
        TerrainChunk::generate(grid(256, 1.0), far, &never),
        Err(ChunkError::OutOfGrid)
    );
}

#[test]
fn the_key_records_what_generated_the_chunk() {
    let a = chunk(GridSpec::new(2, 1.0, 1, 1).unwrap(), 0, 0);
    let b = chunk(GridSpec::new(2, 1.0, 2, 1).unwrap(), 0, 0);
    let c = chunk(GridSpec::new(2, 1.0, 1, 2).unwrap(), 0, 0);
    assert_ne!(a.key, b.key);
    assert_ne!(a.key, c.key);
}

#[test]
fn byte_caps_count_only_new_geometry_and_one_halo_at_the_exact_peak() {
    let grid = grid(2, 1.0);
    let bytes = grid.chunk_bytes() as u64;
    let halo = grid.halo_bytes() as u64;
    assert_eq!((bytes, halo), (384, 200));
    let calls = Cell::new(0);
    let counted = |x, z| {
        calls.set(calls.get() + 1);
        field(x, z)
    };

    let make = |resident, staged_peak| {
        TerrainChunks::with_byte_limits(
            grid,
            9,
            TerrainByteLimits {
                max_resident_bytes: resident,
                max_staged_peak_bytes: staged_peak,
            },
        )
        .unwrap()
    };
    let mut resident_short = make(9 * bytes - 1, u64::MAX);
    assert_eq!(
        resident_short.update(0.0, 0.0, 1, &counted),
        Err(ChunkError::Budget)
    );
    let mut halo_short = make(9 * bytes, 9 * bytes + halo - 1);
    assert_eq!(
        halo_short.update(0.0, 0.0, 1, &counted),
        Err(ChunkError::Budget)
    );
    assert_eq!(calls.get(), 0);

    let mut peak_short = make(9 * bytes, 12 * bytes + halo - 1);
    peak_short.update(0.0, 0.0, 1, &counted).unwrap();
    let before = calls.get();
    assert_eq!(
        peak_short.update(2.0, 0.0, 1, &counted),
        Err(ChunkError::Budget)
    );
    assert_eq!(calls.get(), before);

    let mut exact = make(9 * bytes, 12 * bytes + halo);
    exact.update(0.0, 0.0, 1, &counted).unwrap();
    let retained = exact.get(ChunkCoord::new(0, 0)).unwrap().vertices.as_ptr();
    let before = calls.get();
    let shifted = exact.update(2.0, 0.0, 1, &counted).unwrap();
    assert_eq!((shifted.added.len(), shifted.removed.len()), (3, 3));
    assert_eq!(calls.get() - before, 3 * 25);
    assert_eq!(exact.resident_bytes(), 9 * bytes);
    assert_eq!(
        exact.get(ChunkCoord::new(0, 0)).unwrap().vertices.as_ptr(),
        retained
    );
    let before = calls.get();
    assert_eq!(
        exact.update(2.0, 0.0, 1, &counted),
        Ok(ChunkDiff::default())
    );
    assert_eq!(calls.get(), before);
    let keys: Vec<_> = exact.iter().map(|chunk| chunk.key).collect();
    assert_eq!(
        exact.update(24.0, 0.0, 1, &counted),
        Err(ChunkError::Budget)
    );
    assert_eq!(calls.get(), before);
    assert_eq!(
        exact.iter().map(|chunk| chunk.key).collect::<Vec<_>>(),
        keys
    );
    assert_eq!(
        exact.get(ChunkCoord::new(0, 0)).unwrap().vertices.as_ptr(),
        retained
    );
    assert_eq!(exact.clear().len(), 9);
    assert_eq!(exact.resident_bytes(), 0);
}

#[test]
fn exact_disjoint_staging_admits_and_a_later_bad_height_keeps_the_old_cache() {
    let grid = grid(2, 1.0);
    let bytes = grid.chunk_bytes() as u64;
    let halo = grid.halo_bytes() as u64;
    let mut cache = TerrainChunks::with_byte_limits(
        grid,
        9,
        TerrainByteLimits {
            max_resident_bytes: 9 * bytes,
            max_staged_peak_bytes: 18 * bytes + halo,
        },
    )
    .unwrap();
    cache.update(0.0, 0.0, 1, &field).unwrap();
    let old = cache.get(ChunkCoord::new(0, 0)).unwrap().vertices.as_ptr();
    let calls = Cell::new(0);
    let invalid = |x, z| {
        calls.set(calls.get() + 1);
        if calls.get() > 25 {
            f64::NAN
        } else {
            field(x, z)
        }
    };
    assert!(matches!(
        cache.update(24.0, 0.0, 1, &invalid),
        Err(ChunkError::InvalidHeight { .. })
    ));
    assert_eq!(calls.get(), 26);
    assert_eq!(
        cache.get(ChunkCoord::new(0, 0)).unwrap().vertices.as_ptr(),
        old
    );
    let changed = cache.update(24.0, 0.0, 1, &field).unwrap();
    assert_eq!(
        (changed.added.len(), changed.removed.len(), cache.len()),
        (9, 9, 9)
    );
    assert_eq!(cache.resident_bytes(), 9 * bytes);
}

#[test]
fn legal_chunk_count_can_exceed_wasm32_byte_range_and_is_rejected_without_allocation() {
    let grid = grid(MAX_CELLS, 1.0);
    let count = u64::from(2 * MAX_RADIUS + 1).pow(2);
    assert!(count <= MAX_CHUNKS as u64);
    assert!(count * grid.chunk_bytes() as u64 > u64::from(u32::MAX));
    let limit32 = u64::from(u32::MAX);
    let never = |_, _| -> f64 { panic!("sampled a rejected request") };
    for (resident, staged) in [(limit32, u64::MAX), (u64::MAX, limit32)] {
        let mut cache = TerrainChunks::with_byte_limits(
            grid,
            MAX_CHUNKS,
            TerrainByteLimits {
                max_resident_bytes: resident,
                max_staged_peak_bytes: staged,
            },
        )
        .unwrap();
        assert_eq!(
            cache.update(0.0, 0.0, MAX_RADIUS, &never),
            Err(ChunkError::Budget)
        );
        assert_eq!(cache.resident_bytes(), 0);
    }
}
