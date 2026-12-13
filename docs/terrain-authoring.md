# Author a height brush on a chunked terrain

The Rust `this_3d_world::terrain_edit` module is an authoring primitive. It
does not edit a live collider, overwrite a simulation checkpoint, or
regenerate an existing chunk cache in place.

```rust
use this_3d_world::chunks::{ChunkCoord, GridSpec};
use this_3d_world::terrain_edit::{HeightBrush, TerrainEdit, TerrainEditor};

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let grid = GridSpec::new(16, 1.0, 7, 1)?;
    let mut terrain = TerrainEditor::new(grid, |_: f64, _: f64| 0.0, 4096, 8)?;
    let receipt = terrain.apply(0, TerrainEdit::Raise(HeightBrush {
        x: 16, z: 2, radius: 2, delta: 1.25,
    }))?;
    let left = terrain.generate_chunk(ChunkCoord::new(0, 0))?;
    assert_eq!(left.revision, receipt.revision);
    let undone = terrain.apply(receipt.revision, TerrainEdit::Undo)?;
    terrain.apply(undone.revision, TerrainEdit::Redo)?;
    Ok(())
}
```

The brush centre and radius use **global integer grid coordinates**; the
signed delta is in metres. Radius zero edits one sample. A larger radius
weights samples by `1 − distance²/radius²` inside the circle. Samples on
its boundary have zero weight. The base height field must be deterministic.
Off-lattice calls to the editor's height field go to the base unchanged;
use regenerated triangles if you need the edited surface between samples.

- A click/edit can cover at most radius 16 and ±10,000 m per stroke. It scans
  at most 1,089 lattice locations. Submitted/accumulated heights must
  remain finite and within the existing terrain height limits.
- A host chooses up to 16,384 edited samples and up to 16 undo/redo entries
  total. A new accepted brush clears the redo branch. Revision is
  monotonic across edits, undo and redo. Invalid, stale or over-budget
  strokes leave the edited state and history intact.
- A receipt lists affected render chunks in row-major order, including
  chunks that read the changed sample only through the normal stencil.
  The conservative upper bound is 1,296 dirty chunk coordinates per stroke;
  the editor does not allocate those chunk buffers. Host terrain CPU
  budgets remain a separate concern.

Rebuild the dirty chunks into a staged world. Tag output by the host's
base/editor identity plus the returned revision and chunk key; the old
`ChunkKey` alone does not identify authored edits. Do not mix fields from
different revisions in a running `TerrainChunks` cache. To reproduce an
edit, retain the deterministic base, grid, limits and ordered accepted
commands in the host. This API adds no checkpoint or wire format.

The synthetic browser witness stages two edited chunks from actual Rust
WASM, then switches both render and collision surfaces. It checks matching
border height/normal bits, byte-identical old pixels while staged, the
+1.25 m contact rise on the seam, an unchanged nearby far-side control
sample, and resource disposal:

```sh
cargo build --locked --target wasm32-unknown-unknown --lib \
  --manifest-path examples/terrain-budget-consumer/Cargo.toml
TERRAIN_WITNESS=brush CHROME_PATH=/path/to/chrome node web/scripts/terrain-union.cjs
```

The fixture uses new colliders in detached worlds, not a dynamic topology
swap, and is not a general performance or large-world streaming benchmark.
