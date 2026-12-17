use this_3d_world::{
    chunks::{ChunkCoord, GridSpec, TerrainChunk},
    terrain_relief::*,
};

/// Hills, ridges, terraces and cliffs together: every code path is sampled.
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

/// FNV-1a over the bits of 4 096 heights spread over ±65 km. The standalone
/// consumer computes the same digest on `wasm32`.
fn digest(relief: &Relief) -> u64 {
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

#[test]
fn a_recipe_gives_the_same_bits_on_every_run_and_every_target() {
    let relief = Relief::new(full()).unwrap();
    assert_eq!(digest(&relief), digest(&Relief::new(full()).unwrap()));
    assert_eq!(digest(&relief), RELIEF_DIGEST);
    assert_eq!(
        digest(&Relief::new(ReliefRecipe::default()).unwrap()),
        DEFAULT_DIGEST
    );
    let other = Relief::new(ReliefRecipe { seed: 2, ..full() }).unwrap();
    assert_ne!(digest(&relief), digest(&other));
}

const RELIEF_DIGEST: u64 = 15_284_747_399_647_863_715;
const DEFAULT_DIGEST: u64 = 6_797_581_340_401_875_928;

#[test]
fn separately_generated_neighbours_share_bit_identical_borders() {
    let relief = Relief::new(full()).unwrap();
    let grid = GridSpec::new(32, 2.0, 7, 1).unwrap();
    let side = 33;
    let bits = |c: &TerrainChunk, i: usize| {
        (
            c.vertices[i].map(f32::to_bits),
            c.normals[i].map(f32::to_bits),
        )
    };
    let (mut pairs, mut vertices) = (0, 0);
    for k in 0..50_i32 {
        // Far from the origin, on both sides of it, and across both axes.
        let coord = ChunkCoord::new((k * 37) % 4001 - 2000, (k * 91) % 3001 - 1500);
        let here = TerrainChunk::generate(grid, coord, &relief).unwrap();
        let east =
            TerrainChunk::generate(grid, ChunkCoord::new(coord.x + 1, coord.z), &relief).unwrap();
        let south =
            TerrainChunk::generate(grid, ChunkCoord::new(coord.x, coord.z + 1), &relief).unwrap();
        for i in 0..side {
            assert_eq!(bits(&here, i * side + side - 1), bits(&east, i * side));
            assert_eq!(bits(&here, (side - 1) * side + i), bits(&south, i));
            vertices += 2;
        }
        pairs += 2;
    }
    assert_eq!((pairs, vertices), (100, 3300));
}

#[test]
fn every_sample_stays_inside_the_declared_bounds() {
    let recipes = [
        ReliefRecipe::default(),
        full(),
        ReliefRecipe {
            ridge: 1.0,
            gain: 1.0,
            octaves: MAX_OCTAVES,
            ..full()
        },
        ReliefRecipe {
            amplitude: 0.0,
            cliff_height: 0.0,
            base: -40.0,
            ..full()
        },
    ];
    for recipe in recipes {
        let relief = Relief::new(recipe).unwrap();
        let (low, high) = relief.bounds();
        let heights = relief
            .sample_grid(-9_000.0, -7_000.0, 37.5, 257, 257)
            .unwrap();
        let (mut min, mut max) = (f32::MAX, f32::MIN);
        for h in heights {
            assert!(h.is_finite());
            (min, max) = (min.min(h), max.max(h));
        }
        assert!(f64::from(min) >= low - 1e-3 && f64::from(max) <= high + 1e-3);
        if recipe.amplitude > 0.0 {
            // No global normalisation, yet the relief uses a real share of its span.
            assert!(f64::from(max - min) > 0.4 * recipe.amplitude, "{min} {max}");
        } else {
            assert_eq!((min, max), (-40.0, -40.0));
        }
    }
}

#[test]
fn ridges_terraces_and_cliffs_each_reshape_the_relief() {
    let plain = ReliefRecipe {
        seed: 9,
        amplitude: 200.0,
        ..ReliefRecipe::default()
    };
    let flat_share = |recipe: ReliefRecipe| {
        let relief = Relief::new(recipe).unwrap();
        let h = relief.sample_grid(0.0, 0.0, 1.0, 513, 513).unwrap();
        let flat = (0..512 * 513)
            .filter(|i| i % 513 != 512 && (h[i + 1] - h[*i]).abs() < 0.01)
            .count();
        flat as f64 / (512.0 * 512.0)
    };
    // Terraces: most of the ground becomes a flat tread.
    let stepped = ReliefRecipe {
        terrace_step: 10.0,
        terrace_strength: 1.0,
        ..plain
    };
    assert!(flat_share(plain) < 0.15, "{}", flat_share(plain));
    assert!(flat_share(stepped) > 0.6, "{}", flat_share(stepped));

    // Cliffs: a face rises by most of `cliff_height` within a few metres.
    let steepest = |recipe: ReliefRecipe| {
        let relief = Relief::new(recipe).unwrap();
        let h = relief.sample_grid(-4_000.0, 300.0, 2.0, 4001, 1).unwrap();
        h.windows(2)
            .map(|w| (w[1] - w[0]).abs())
            .fold(0.0, f32::max)
    };
    let cliffs = ReliefRecipe {
        cliff_height: 80.0,
        cliff_wavelength: 700.0,
        cliff_sharpness: 1.0,
        ..plain
    };
    assert!(steepest(plain) < 4.0, "{}", steepest(plain));
    assert!(steepest(cliffs) > 20.0, "{}", steepest(cliffs));

    // Ridges: folding moves the mass of the heights towards the top or bottom.
    let mean = |recipe: ReliefRecipe| {
        let relief = Relief::new(recipe).unwrap();
        let h = relief.sample_grid(0.0, 0.0, 16.0, 257, 257).unwrap();
        h.iter().map(|v| f64::from(*v)).sum::<f64>() / h.len() as f64
    };
    let ridged = ReliefRecipe {
        ridge: 1.0,
        ..plain
    };
    assert!((mean(plain) - 100.0).abs() < 15.0, "{}", mean(plain));
    assert!(
        (mean(ridged) - mean(plain)).abs() > 15.0,
        "{}",
        mean(ridged)
    );
}

#[test]
fn a_grid_reads_the_same_bits_as_point_samples_wherever_it_starts() {
    let relief = Relief::new(full()).unwrap();
    let whole = relief.sample_grid(-64.0, 128.0, 0.5, 65, 33).unwrap();
    assert_eq!(whole.len(), 65 * 33);
    for (i, j) in [(0, 0), (64, 0), (17, 21), (64, 32)] {
        let point = relief.sample(-64.0 + i as f64 * 0.5, 128.0 + j as f64 * 0.5) as f32;
        assert_eq!(whole[j * 65 + i].to_bits(), point.to_bits());
    }
    // A second grid starting on a sample of the first one shares its bits.
    let part = relief.sample_grid(-56.0, 132.0, 0.5, 9, 9).unwrap();
    for j in 0..9 {
        for i in 0..9 {
            assert_eq!(
                part[j * 9 + i].to_bits(),
                whole[(j + 8) * 65 + i + 16].to_bits()
            );
        }
    }
    for (x0, step, columns, rows) in [
        (0.0, 1.0, 0, 4),
        (0.0, 1.0, 4, MAX_GRID_SIDE + 1),
        (0.0, 0.0, 4, 4),
        (0.0, f64::NAN, 4, 4),
        (f64::INFINITY, 1.0, 4, 4),
        (MAX_COORDINATE, 1.0, 4, 4),
    ] {
        assert_eq!(
            relief.sample_grid(x0, 0.0, step, columns, rows),
            Err(ReliefError::InvalidGrid)
        );
    }
}

#[test]
fn an_out_of_range_recipe_is_refused_by_the_name_of_its_field() {
    assert_eq!(RECIPE_RANGES.len(), 11);
    let refused = |recipe: ReliefRecipe| Relief::new(recipe).unwrap_err();
    let d = ReliefRecipe::default();
    for (recipe, field) in [
        (
            ReliefRecipe {
                base: f64::NAN,
                ..d
            },
            "base",
        ),
        (
            ReliefRecipe {
                amplitude: -1.0,
                ..d
            },
            "amplitude",
        ),
        (
            ReliefRecipe {
                amplitude: 20_001.0,
                ..d
            },
            "amplitude",
        ),
        (
            ReliefRecipe {
                wavelength: 0.5,
                ..d
            },
            "wavelength",
        ),
        (ReliefRecipe { octaves: 0, ..d }, "octaves"),
        (
            ReliefRecipe {
                octaves: MAX_OCTAVES + 1,
                ..d
            },
            "octaves",
        ),
        (
            ReliefRecipe {
                lacunarity: 1.0,
                ..d
            },
            "lacunarity",
        ),
        (ReliefRecipe { gain: 1.5, ..d }, "gain"),
        (ReliefRecipe { ridge: -0.1, ..d }, "ridge"),
        (
            ReliefRecipe {
                terrace_step: f64::INFINITY,
                ..d
            },
            "terrace_step",
        ),
        (
            ReliefRecipe {
                terrace_strength: 2.0,
                ..d
            },
            "terrace_strength",
        ),
        (
            ReliefRecipe {
                cliff_height: -3.0,
                ..d
            },
            "cliff_height",
        ),
        (
            ReliefRecipe {
                cliff_wavelength: 0.0,
                ..d
            },
            "cliff_wavelength",
        ),
        (
            ReliefRecipe {
                cliff_sharpness: 1.01,
                ..d
            },
            "cliff_sharpness",
        ),
    ] {
        assert_eq!(refused(recipe), ReliefError::InvalidField(field));
    }
    // Every documented bound is itself accepted.
    for (min, max) in [(true, false), (false, true)] {
        let edge = |i: usize| {
            if min {
                RECIPE_RANGES[i].1
            } else {
                RECIPE_RANGES[i].2
            }
        };
        let recipe = ReliefRecipe {
            seed: u64::MAX,
            base: edge(0),
            amplitude: edge(1),
            wavelength: edge(2),
            octaves: if max { MAX_OCTAVES } else { 1 },
            lacunarity: edge(3),
            gain: edge(4),
            ridge: edge(5),
            terrace_step: edge(6),
            terrace_strength: edge(7),
            cliff_height: edge(8),
            cliff_wavelength: edge(9),
            cliff_sharpness: edge(10),
        };
        let relief = Relief::new(recipe).unwrap();
        assert!(relief.sample(123.0, -456.0).is_finite());
        assert!(relief.sample(f64::MAX, f64::MIN).is_finite());
    }
}
