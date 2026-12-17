# Seeded procedural relief for chunked terrain

The Rust `this_3d_world::terrain_relief` module turns a small recipe into a
`HeightField`: a pure function of `(x, z)` in metres that the chunk generator,
the terrain editor and a host overview can all sample.

```rust
use this_3d_world::chunks::{ChunkCoord, GridSpec, TerrainChunk};
use this_3d_world::terrain_relief::{Relief, ReliefRecipe};

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let relief = Relief::new(ReliefRecipe {
        seed: 7,
        amplitude: 240.0,
        wavelength: 900.0,
        ridge: 0.6,
        terrace_step: 18.0,
        terrace_strength: 0.7,
        cliff_height: 45.0,
        ..ReliefRecipe::default()
    })?;
    let grid = GridSpec::new(128, 2.0, 7, 1)?;
    let chunk = TerrainChunk::generate(grid, ChunkCoord::new(-3, 5), &relief)?;
    let overview = relief.sample_grid(-2048.0, -2048.0, 4.0, 1025, 1025)?;
    assert_eq!(chunk.vertices.len(), 129 * 129);
    assert_eq!(overview.len(), 1025 * 1025);
    Ok(())
}
```

## What a recipe holds

| Field | Range | Effect |
|---|---|---|
| `seed` | any `u64` | A different seed gives an unrelated relief. |
| `base` | −1e6..1e6 m | Height of the lowest ground. |
| `amplitude` | 0..20 000 m | Height span of the octave sum. |
| `wavelength` | 1..1e6 m | Size of the largest features. |
| `octaves` | 1..12 | Detail levels summed. |
| `lacunarity` | 1.5..4 | Frequency ratio between two octaves. |
| `gain` | 0..1 | Amplitude ratio between two octaves. |
| `ridge` | 0..1 | 0: rolling hills. 1: every octave folded into sharp crests. |
| `terrace_step` | 0..10 000 m | Height of one terrace; 0 disables terraces. |
| `terrace_strength` | 0..1 | 1: flat treads over three quarters of a step, then a riser. |
| `cliff_height` | 0..10 000 m | Height of the escarpments; 0 disables them. |
| `cliff_wavelength` | 1..1e6 m | Size of the plateaus the cliffs bound. |
| `cliff_sharpness` | 0..1 | 0: a gentle ramp. 1: a near-vertical face. |

`RECIPE_RANGES` exposes the same ranges as data, so a host validator or editor
does not copy the numbers. `Relief::new` rejects a field that is not finite or
leaves its range and names it (`ReliefError::InvalidField("gain")`).
`Relief::bounds` returns limits no sample can leave.

## Guarantees

- **No global pass.** The height at a point depends only on the recipe and the
  point. There is no normalisation over a finite extent, so a map can be
  generated chunk by chunk, in any order, on several machines. Features that
  need the whole map (erosion, rivers, lakes) are not part of this module.
- **Bit-identical borders.** `TerrainChunk::generate` derives positions and
  normals from global grid indices; with this height field, 100 pairs of
  separately generated neighbours (far from the origin, negative coordinates
  included) share their border positions and normals bit for bit.
- **Same bits on every target.** The evaluation uses only IEEE-754
  `+ − × ÷`, comparisons and integer hashing: no platform maths, no fused
  multiply-add, no lookup table, no dependency. A digest of 4,096 heights is
  pinned in the test suite and recomputed on `wasm32` by the standalone
  consumer.
- **Grids agree with points.** `sample_grid` evaluates sample `(i, j)` at
  `(x0 + i·step, z0 + j·step)` exactly; two grids that share those points
  share their bits. A grid side is at most 4,097 samples.

Coordinates beyond ±1e9 m are clamped. The recipe is not part of a
`ChunkKey`: bump `GridSpec::generator_version` (or tag chunks with the
host's own recipe identity) whenever the recipe changes.

## Budgets

`cargo test --locked --release -p this-3d-world --test terrain_relief_budget -- --nocapture`
times one 128×128-cell chunk (eight octaves, ridges, terraces and cliffs) and
a 1,025×1,025 overview. Targets are 5 ms and 500 ms; the test fails beyond
four times each. On an Apple M4 Max under an unrelated load (load average 7
to 9), best of nine and best of three: 1.15 ms and 66 ms, single-threaded.
These are CPU generation times only: no mesh upload, collider construction,
streaming or frame time is measured.

```sh
cargo test --locked -p this-3d-world --test terrain_relief
cd examples/terrain-budget-consumer
cargo build --locked --target wasm32-unknown-unknown --lib && node check-wasm.mjs
```

## Not included

No JavaScript binding ships with this module: the web package does not export
the chunk kernel, and a browser host reaches it only by compiling its own
WebAssembly module, as the standalone consumer does. No erosion, hydrology,
biome, material layer, vegetation or path generation. The relief is a height
field: it cannot describe overhangs, caves or tunnels.
