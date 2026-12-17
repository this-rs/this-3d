use this_3d_world::{
    chunks::{ChunkCoord, ChunkError, GridSpec, HeightField, TerrainChunk},
    terrain_edit::TerrainEditor,
    terrain_relief::{Relief, ReliefRecipe},
    terrain_tile::*,
};

/// The recipe of `terrain_relief.rs`; `web/test/terrain.test.mjs` spells the
/// same one and pins the same fingerprint, key and digests on `wasm32`.
fn full() -> ReliefRecipe {
    ReliefRecipe {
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
    }
}

fn request(x: i32, z: i32, lod: u32) -> TileRequest {
    TileRequest {
        x,
        z,
        cells: 64,
        cell_size: 2.0,
        lod,
        height_order: HeightOrder::RowMajor,
        coarse_view: false,
    }
}

const FULL_FINGERPRINT: u64 = 0x2a5a_deed_5fb4_e403;
const DEFAULT_FINGERPRINT: u64 = 0x1e64_adbc_167b_eaa2;
const FULL_KEY: &str = "2a5adeed5fb4e403:0000000001352961:1:64:4000000000000000:-3:5";
const FINE_DIGEST: u64 = 9_676_054_228_811_187_739;
const COARSE_DIGEST: u64 = 7_843_264_431_106_407_427;

#[test]
fn a_recipe_has_one_fingerprint_on_every_target_and_it_is_part_of_the_key() {
    let relief = Relief::new(full()).unwrap();
    assert_eq!(full().fingerprint(), FULL_FINGERPRINT);
    assert_eq!(ReliefRecipe::default().fingerprint(), DEFAULT_FINGERPRINT);
    assert_eq!(relief.identity(), FULL_FINGERPRINT);
    let key = request(-3, 5, 0).key(&relief).unwrap();
    assert_eq!(key.to_string(), FULL_KEY);
    assert_eq!(key.field, FULL_FINGERPRINT);

    // Same seed, any other field changed: another fingerprint, another key.
    let variants = [
        ReliefRecipe {
            base: 12.5,
            ..full()
        },
        ReliefRecipe {
            amplitude: 241.0,
            ..full()
        },
        ReliefRecipe {
            wavelength: 901.0,
            ..full()
        },
        ReliefRecipe {
            octaves: 8,
            ..full()
        },
        ReliefRecipe {
            lacunarity: 2.1,
            ..full()
        },
        ReliefRecipe {
            gain: 0.55,
            ..full()
        },
        ReliefRecipe {
            ridge: 0.61,
            ..full()
        },
        ReliefRecipe {
            terrace_step: 19.0,
            ..full()
        },
        ReliefRecipe {
            terrace_strength: 0.71,
            ..full()
        },
        ReliefRecipe {
            cliff_height: 46.0,
            ..full()
        },
        ReliefRecipe {
            cliff_wavelength: 1_301.0,
            ..full()
        },
        ReliefRecipe {
            cliff_sharpness: 0.91,
            ..full()
        },
    ];
    let mut seen = vec![key.to_string()];
    for recipe in variants {
        assert_eq!(recipe.seed, full().seed);
        let other = request(-3, 5, 0)
            .key(&Relief::new(recipe).unwrap())
            .unwrap();
        assert_ne!(other, key);
        assert!(!seen.contains(&other.to_string()), "{recipe:?}");
        seen.push(other.to_string());
    }
    let reseeded = ReliefRecipe { seed: 2, ..full() };
    assert_ne!(reseeded.fingerprint(), FULL_FINGERPRINT);
    // The sign of a zero does not change a relief, nor its identity.
    let negative_zero = ReliefRecipe {
        ridge: -0.0,
        ..ReliefRecipe::default()
    };
    assert_eq!(negative_zero.fingerprint(), DEFAULT_FINGERPRINT);
}

#[test]
fn chunks_carry_the_identity_of_their_field() {
    let relief = Relief::new(full()).unwrap();
    let grid = GridSpec::new(8, 1.0, 7, 1).unwrap();
    let coord = ChunkCoord::new(2, -4);
    let plain = TerrainChunk::generate(grid, coord, &|x: f64, z: f64| x + z).unwrap();
    assert_eq!(plain.key.field, 0);
    let shaped = TerrainChunk::generate(grid, coord, &relief).unwrap();
    assert_eq!(shaped.key.field, FULL_FINGERPRINT);
    assert_ne!(plain.key, shaped.key);
    let editor = TerrainEditor::new(grid, relief, 16, 2).unwrap();
    assert_eq!(editor.generate_chunk(coord).unwrap().chunk.key, shaped.key);
}

/// The height a Rapier or Parry height field gives inside a cell: two
/// triangles split along the diagonal from `(i + 1, j)` to `(i, j + 1)`.
fn height_field(tile: &TerrainTile, x: f64, z: f64) -> f64 {
    let grid = tile.chunk().key.grid;
    let (cells, size) = (grid.cells() as usize, grid.cell_size());
    let origin = tile.chunk().vertices[0];
    let (u, w) = (
        (x - f64::from(origin[0])) / size,
        (z - f64::from(origin[2])) / size,
    );
    let (i, j) = ((u as usize).min(cells - 1), (w as usize).min(cells - 1));
    let (fx, fz) = (u - i as f64, w - j as f64);
    let h = |i: usize, j: usize| f64::from(tile.heights()[j * (cells + 1) + i]);
    let (a, b, c, d) = (h(i, j), h(i + 1, j), h(i, j + 1), h(i + 1, j + 1));
    if fx + fz <= 1.0 {
        a + (b - a) * fx + (c - a) * fz
    } else {
        d + (c - d) * (1.0 - fx) + (b - d) * (1.0 - fz)
    }
}

/// The height of the rendered mesh: the triangle of `triangles` over the point.
fn rendered(tile: &TerrainTile, x: f64, z: f64) -> f64 {
    let chunk = tile.chunk();
    let grid = chunk.key.grid;
    let (cells, size) = (grid.cells() as usize, grid.cell_size());
    let origin = chunk.vertices[0];
    let i = (((x - f64::from(origin[0])) / size) as usize).min(cells - 1);
    let j = (((z - f64::from(origin[2])) / size) as usize).min(cells - 1);
    let cell = &chunk.triangles[(j * cells + i) * 6..][..6];
    let mut best = (f64::INFINITY, 0.0);
    for t in cell.chunks(3) {
        let [p, q, r] = [t[0], t[1], t[2]].map(|n| chunk.vertices[n as usize].map(f64::from));
        let det = (q[2] - r[2]) * (p[0] - r[0]) + (r[0] - q[0]) * (p[2] - r[2]);
        let l0 = ((q[2] - r[2]) * (x - r[0]) + (r[0] - q[0]) * (z - r[2])) / det;
        let l1 = ((r[2] - p[2]) * (x - r[0]) + (p[0] - r[0]) * (z - r[2])) / det;
        let l2 = 1.0 - l0 - l1;
        // How far outside this triangle the point is; 0 inside.
        let outside = (-l0).max(-l1).max(-l2).max(0.0);
        if outside < best.0 {
            best = (outside, l0 * p[1] + l1 * q[1] + l2 * r[1]);
        }
    }
    assert!(
        best.0 < 1e-9,
        "the point is over one of the two triangles of its cell"
    );
    best.1
}

#[test]
fn the_triangles_and_a_height_field_are_one_surface_inside_every_cell_at_every_level() {
    let relief = Relief::new(full()).unwrap();
    let mut tile = TerrainTile::new();
    let mut state = 0x9E37_79B9_7F4A_7C15_u64;
    let mut random = || {
        state = state
            .wrapping_mul(6_364_136_223_846_793_005)
            .wrapping_add(1_442_695_040_888_963_407);
        (state >> 11) as f64 / (1u64 << 53) as f64
    };
    for lod in 0..=6 {
        tile.generate(&relief, request(-3, 5, lod)).unwrap();
        let (mut worst, mut apart) = (0.0_f64, 0.0_f64);
        for n in 0..4_000 {
            // Strictly inside the tile; one point in four on the cell centre,
            // where the two possible diagonals differ most.
            let cell = 2.0 * f64::from(1u32 << lod);
            let (mut x, mut z) = (-384.0 + 128.0 * random(), 640.0 + 128.0 * random());
            if n % 4 == 0 {
                x = -384.0 + ((x + 384.0) / cell).floor() * cell + cell / 2.0;
                z = 640.0 + ((z - 640.0) / cell).floor() * cell + cell / 2.0;
            }
            let (mesh, field) = (rendered(&tile, x, z), height_field(&tile, x, z));
            worst = worst.max((mesh - field).abs());
            // The other diagonal, for scale: what the mesh used to be.
            let h = |dx: f64, dz: f64| height_field(&tile, x + dx, z + dz);
            if n % 4 == 0 {
                let half = cell / 2.0 - 1e-9;
                let other = (h(-half, -half) + h(half, half)) / 2.0;
                apart = apart.max((other - field).abs());
            }
        }
        assert!(
            worst < 1e-4,
            "lod {lod}: mesh and height field differ by {worst} m"
        );
        assert!(
            apart > 0.05,
            "lod {lod}: the test can tell the diagonals apart ({apart} m)"
        );
    }
    // The first cell, spelled out: (0,0) (0,1) (1,0), then (1,0) (0,1) (1,1).
    tile.generate(&relief, request(-3, 5, 0)).unwrap();
    assert_eq!(tile.chunk().triangles[..6], [0, 65, 1, 1, 65, 66]);
}

#[test]
fn a_tile_digest_is_pinned_for_every_target() {
    let relief = Relief::new(full()).unwrap();
    let mut tile = TerrainTile::new();
    let key = tile.generate(&relief, request(-3, 5, 0)).unwrap();
    assert_eq!(key.to_string(), FULL_KEY);
    assert_eq!(tile.digest(), FINE_DIGEST);
    let coarse = TileRequest {
        height_order: HeightOrder::ColumnMajor,
        coarse_view: true,
        ..request(40, -17, 2)
    };
    tile.generate(&relief, coarse).unwrap();
    assert_eq!(tile.digest(), COARSE_DIGEST);
}

#[test]
fn a_reused_tile_equals_a_fresh_chunk_and_keeps_its_buffers() {
    let relief = Relief::new(full()).unwrap();
    let mut tile = TerrainTile::new();
    tile.generate(&relief, request(0, 0, 0)).unwrap();
    let addresses = |t: &TerrainTile| {
        let c = t.chunk();
        (
            c.vertices.as_ptr(),
            c.normals.as_ptr(),
            c.triangles.as_ptr(),
            t.heights().as_ptr(),
            c.vertices.capacity(),
            c.triangles.capacity(),
            t.heights().len(),
        )
    };
    let first = addresses(&tile);
    for (x, z) in [(-3, 5), (1999, -1500), (7, 7)] {
        let key = tile.generate(&relief, request(x, z, 0)).unwrap();
        // Same storage: generating another tile of that size allocated nothing.
        assert_eq!(addresses(&tile), first);
        let fresh = TerrainChunk::generate(key.grid, key.coord, &relief).unwrap();
        assert_eq!(tile.chunk(), &fresh);
        let (mut low, mut high) = (f32::MAX, f32::MIN);
        for (vertex, height) in fresh.vertices.iter().zip(tile.heights()) {
            assert_eq!(vertex[1].to_bits(), height.to_bits());
            (low, high) = (low.min(*height), high.max(*height));
        }
        assert_eq!(tile.height_range(), (low, high));
    }
    // A refused request leaves nothing of the previous tile behind.
    let refused = tile.generate(&relief, request(0, 0, 9));
    assert_eq!(refused, Err(TileError::Lod));
    assert!(tile.chunk().vertices.is_empty() && tile.chunk().triangles.is_empty());
    assert!(tile.heights().is_empty() && tile.coarse_view().is_none());
}

#[test]
fn a_coarser_level_keeps_the_samples_of_level_zero() {
    let relief = Relief::new(full()).unwrap();
    let (mut fine, mut coarse) = (TerrainTile::new(), TerrainTile::new());
    for (x, z) in [(-3, 5), (1200, -900)] {
        fine.generate(&relief, request(x, z, 0)).unwrap();
        for lod in 1..=6 {
            let key = coarse.generate(&relief, request(x, z, lod)).unwrap();
            let step = 1usize << lod;
            let side = 64 / step + 1;
            assert_eq!(key.grid.cells() as usize, side - 1);
            assert_eq!(key.grid.width(), 128.0);
            // Level n of a tile is level 0 of the tile with 2^n times larger cells.
            let same = TileRequest {
                cells: 64 >> lod,
                cell_size: 2.0 * step as f64,
                ..request(x, z, 0)
            };
            assert_eq!(same.key(&relief).unwrap(), key);
            for j in 0..side {
                for i in 0..side {
                    let a = coarse.chunk().vertices[j * side + i].map(f32::to_bits);
                    let b = fine.chunk().vertices[j * step * 65 + i * step].map(f32::to_bits);
                    assert_eq!(a, b, "lod {lod} ({i}, {j})");
                }
            }
        }
    }
}

#[test]
fn neighbouring_tiles_share_their_border_at_every_level() {
    let relief = Relief::new(full()).unwrap();
    let bits = |t: &TerrainTile, i: usize| {
        let c = t.chunk();
        (
            c.vertices[i].map(f32::to_bits),
            c.normals[i].map(f32::to_bits),
        )
    };
    let (mut here, mut east, mut south) =
        (TerrainTile::new(), TerrainTile::new(), TerrainTile::new());
    let mut compared = 0;
    for lod in [0, 1, 3] {
        let side = (64 >> lod) + 1;
        for k in 0..6_i32 {
            let (x, z) = ((k * 37) % 4001 - 2000, (k * 91) % 3001 - 1500);
            here.generate(&relief, request(x, z, lod)).unwrap();
            east.generate(&relief, request(x + 1, z, lod)).unwrap();
            south.generate(&relief, request(x, z + 1, lod)).unwrap();
            for i in 0..side {
                assert_eq!(bits(&here, i * side + side - 1), bits(&east, i * side));
                assert_eq!(bits(&here, (side - 1) * side + i), bits(&south, i));
                compared += 2;
            }
        }
    }
    assert_eq!(compared, 6 * 2 * (65 + 33 + 9));
}

#[test]
fn heights_come_in_the_requested_order_and_the_coarse_view_keeps_the_border() {
    let relief = Relief::new(full()).unwrap();
    let (mut rows, mut columns) = (TerrainTile::new(), TerrainTile::new());
    rows.generate(&relief, request(2, -9, 1)).unwrap();
    let wanted = TileRequest {
        height_order: HeightOrder::ColumnMajor,
        coarse_view: true,
        ..request(2, -9, 1)
    };
    columns.generate(&relief, wanted).unwrap();
    assert_eq!(rows.chunk(), columns.chunk());
    assert!(rows.coarse_view().is_none());
    let side = 33;
    for j in 0..side {
        for i in 0..side {
            let row_major = rows.heights()[j * side + i];
            assert_eq!(
                row_major.to_bits(),
                columns.heights()[i * side + j].to_bits()
            );
            assert_eq!(row_major, rows.chunk().vertices[j * side + i][1]);
        }
    }
    let view = columns.coarse_view().unwrap();
    assert!(view.triangles.len() < columns.chunk().triangles.len());
    assert!(view.max_vertical_error.is_finite() && view.max_vertical_error > 0.0);
    // Every border vertex of the fine mesh is still referenced.
    let mut used = vec![false; side * side];
    view.triangles.iter().for_each(|i| used[*i as usize] = true);
    for k in 0..side {
        for n in [k, (side - 1) * side + k, k * side, k * side + side - 1] {
            assert!(used[n], "border vertex {n}");
        }
    }
}

#[test]
fn out_of_range_requests_are_refused_with_the_input_to_correct() {
    let relief = Relief::new(full()).unwrap();
    let ok = request(0, 0, 0);
    let cases = [
        (TileRequest { cells: 0, ..ok }, TileError::Cells, "`cells`"),
        (
            TileRequest { cells: 257, ..ok },
            TileError::Cells,
            "`cells`",
        ),
        (
            TileRequest {
                cell_size: 0.0,
                ..ok
            },
            TileError::CellSize,
            "`cellSize`",
        ),
        (
            TileRequest {
                cell_size: f64::NAN,
                ..ok
            },
            TileError::CellSize,
            "`cellSize`",
        ),
        (
            TileRequest {
                cell_size: 10_000.5,
                ..ok
            },
            TileError::CellSize,
            "`cellSize`",
        ),
        (TileRequest { lod: 9, ..ok }, TileError::Lod, "`lod`"),
        (TileRequest { lod: 40, ..ok }, TileError::Lod, "`lod`"),
        (
            TileRequest {
                cells: 100,
                lod: 3,
                ..ok
            },
            TileError::Lod,
            "`lod`",
        ),
        (
            TileRequest {
                cell_size: 5_000.0,
                lod: 2,
                ..ok
            },
            TileError::Lod,
            "`lod`",
        ),
        (
            TileRequest { x: 16_384, ..ok },
            TileError::Coordinate,
            "`x`/`z`",
        ),
        (
            TileRequest { z: i32::MIN, ..ok },
            TileError::Coordinate,
            "`x`/`z`",
        ),
        (
            TileRequest {
                cell_size: 10_000.0,
                x: 1_600,
                ..ok
            },
            TileError::Coordinate,
            "±1e9",
        ),
        (
            TileRequest {
                cells: 2,
                coarse_view: true,
                ..ok
            },
            TileError::CoarseView,
            "`coarseView`",
        ),
        (
            TileRequest {
                lod: 5,
                coarse_view: true,
                ..ok
            },
            TileError::CoarseView,
            "`coarseView`",
        ),
    ];
    let mut tile = TerrainTile::new();
    for (request, error, named) in cases {
        assert_eq!(request.key(&relief), Err(error), "{request:?}");
        assert_eq!(tile.generate(&relief, request), Err(error));
        assert!(error.to_string().contains(named), "{error}");
    }
    // The farthest tiles on both sides are still served.
    for x in [16_382, -16_382] {
        let edge = TileRequest { x, z: x, ..ok };
        tile.generate(&relief, edge).unwrap();
    }
    assert_eq!(
        TileError::Chunk(ChunkError::OutOfGrid).to_string(),
        "terrain kernel: chunk coordinate exceeds the supported grid"
    );
    assert!(
        Relief::new(ReliefRecipe {
            gain: 2.0,
            ..full()
        })
        .unwrap_err()
        .to_string()
        .ends_with("`gain` must be a finite number in 0..=1")
    );
    assert!(
        Relief::new(ReliefRecipe {
            octaves: 0,
            ..full()
        })
        .unwrap_err()
        .to_string()
        .ends_with("`octaves` must be an integer in 1..=12")
    );
}
