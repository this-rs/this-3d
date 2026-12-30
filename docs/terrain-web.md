# Terrain tiles on the web

For the checked terrain path, scale descent, forest and projection selector,
see [Multi-scale generation in a worker](generation-web.md).

`@this-rs/3d/terrain` is the JavaScript entry point of the Rust terrain tile
kernel (`this_3d_world::terrain_tile`, over `chunks`, `terrain_relief` and
`terrain_lod`). A [relief recipe](terrain-relief.md) and a tile coordinate go
in; the position, normal, index and height buffers of that tile come out,
bit-identical to the ones the native kernel produces. It imports neither
Three nor a physics engine, fetches nothing and runs in a Worker.

```js
import {createTerrainTiles, terrainTileTransferList} from '@this-rs/3d/terrain';

const terrain = await createTerrainTiles(trustedWasmBytes); // or a WebAssembly.Module
const tile = terrain.generateTile({
  recipe: {seed: 7, amplitude: 240, wavelength: 900, ridge: 0.6, cliffHeight: 45},
  x: -3, z: 5,          // tile coordinates
  cells: 128,           // cells per tile side at level 0
  cellSize: 2,          // metres per cell at level 0
  lod: 0,               // 0 = full detail
  heightOrder: 'column-major',
});
// tile.key, tile.positions, tile.normals, tile.indices, tile.heights, …
```

## Build the module

The npm package ships JavaScript only; like `optics.wasm`, the module is built
from a checkout of this repository at the commit the host pins, then deployed
with the host's static resources:

```sh
rustup target add wasm32-unknown-unknown
bash wasm/build.sh --terrain            # writes web/build/terrain.wasm
bash wasm/build.sh --terrain out/terrain.wasm
```

The module is about 80 KiB, has no imports and exposes ABI version 1, which
`createTerrainTiles` checks. Its C ABI is private to `web/src/terrain.js`.
`createTerrainTiles` also accepts a compiled `WebAssembly.Module`, so several
Workers can share one compilation.

## Contract

**Request.** Unknown fields are refused, so a misspelt option is not ignored.

| Field | Range | Meaning |
|---|---|---|
| `recipe` | see below | The relief. Missing fields take `defaultReliefRecipe`. |
| `x`, `z` | integers, `\|v\| × cells + cells + 1 ≤ 1 048 576`, tile within ±1e9 m | The tile spans `x × size .. (x + 1) × size` metres along +x, likewise along +z, with `size = cells × cellSize`. |
| `cells` | integer 1..256, a multiple of `2 ** lod` | Cells per tile side at level 0. |
| `cellSize` | 0.001..10 000 m | Cell side at level 0. |
| `lod` | integer 0..8, `cellSize × 2 ** lod ≤ 10 000` | Level `n` keeps one sample out of `2 ** n` along each axis. Default 0. |
| `heightOrder` | `'row-major'` (default) or `'column-major'` | Order of `heights`. |
| `coarseView` | boolean, needs an even number of at least 4 cells at `lod` | Also return the seam-preserving 2:1 index buffer of [terrain view detail](terrain-view-lod.md). Default `false`. |

The recipe fields are those of the [Rust recipe](terrain-relief.md#what-a-recipe-holds)
in camelCase (`terraceStep`, `cliffHeight`, …), with the same ranges. `seed`
is a non-negative safe integer or a `bigint` up to `2 ** 64 − 1`.

**Tile.**

| Field | Content |
|---|---|
| `key` | Identity of the data, see below. |
| `x`, `z`, `lod` | As requested. |
| `cells`, `cellSize` | Cells per side and cell side **at this level**: `cells / 2 ** lod`, `cellSize × 2 ** lod`. |
| `size` | Tile side in metres, the same at every level. |
| `positions` | `Float32Array`, world-space XYZ of `(cells + 1)²` vertices. Vertex `j × (cells + 1) + i` is `i` steps along +x and `j` along +z. |
| `normals` | `Float32Array`, one unit normal per vertex, from a centred stencil that reaches one sample into the neighbouring tiles. |
| `indices` | `Uint32Array`, `cells² × 6` indices, counter-clockwise seen from +y. Each cell is two triangles split along the diagonal from vertex `(i + 1, j)` to vertex `(i, j + 1)`: `(i, j) (i, j + 1) (i + 1, j)`, then `(i + 1, j) (i, j + 1) (i + 1, j + 1)`. This is the split of a Rapier or Parry height field, see below. |
| `heights` | `Float32Array`, the y of every vertex. Row-major follows the vertex order; column-major is index `i × (cells + 1) + j`, the matrix a Rapier height field takes. |
| `minHeight`, `maxHeight` | Lowest and highest vertex height, for bounds without a scan. |
| `coarseIndices`, `coarseError` | Only with `coarseView`: alternate indices into the same vertices and their conservative vertical error in metres. |

Every typed array owns its `ArrayBuffer` (offset 0, exact length), so a tile
can be transferred: `postMessage(tile, terrainTileTransferList(tile))`. One
call allocates the tile object, its key string and these arrays, and nothing
else: inside the module the buffers of the previous tile are reused, and the
WASM memory stops growing after the first tile of a given size (a coarse view
adds one index buffer per call). No UVs are returned: the kernel's UVs are
the lattice indices, `position.xz / cellSize`.

**Errors.** A malformed request (wrong type, unknown field) throws a
`TypeError`; a value outside its range throws a `RangeError`. The message
names the field and its range, for example
``relief recipe field `gain` must be a finite number in 0..=1`` or
``tile `lod` must be in 0..=8, `cells` a multiple of 2^lod, and cellSize × 2^lod at most 10000 metres``.
A refused request leaves the instance usable.

**One tile at a time.** An instance holds one recipe and one tile; calls are
synchronous. Use one instance per Worker.

## Tile keys

`tile.key`, also returned by `terrain.tileKey(request)` without generating
anything, is the text form of the Rust `ChunkKey`:

```text
2a5adeed5fb4e403:0000000001352961:1:64:4000000000000000:-3:5
recipe fingerprint : seed : relief version : cells : cellSize bits : x : z
```

- The **recipe fingerprint** (`terrain.recipeFingerprint(recipe)`,
  `ReliefRecipe::fingerprint` in Rust) is FNV-1a over the relief algorithm
  version, the seed and every recipe field, defaults applied. Two recipes
  with the same seed and any other field changed have different keys.
- `cells` and `cellSize` are those of the level, so level `n` of a tile and
  level 0 of the tile with `2 ** n` times larger cells share a key: they are
  the same data.
- The key is the same natively and on `wasm32`. Equal keys mean bit-identical
  positions, normals and heights on every target, for as long as the relief
  version is unchanged. `indices` are not terrain data: they depend only on
  `cells` and on the engine revision (see "One surface" below), so a host
  that stores tiles should store the vertex data and take the indices of the
  engine it runs.
- `heightOrder` and `coarseView` are not part of the key: they change the
  layout handed back, not the terrain.

`ChunkKey` gained the `field` member for this: `HeightField::identity()`
(zero by default, the recipe fingerprint for a `Relief`) is copied into the
key of every generated chunk.

## Guarantees and their tests

- **Native and `wasm32` agree bit for bit.** The native suite
  (`crates/world/tests/terrain_tile.rs`) and the web suite
  (`web/test/terrain.test.mjs`) pin the same fingerprint, the same key and
  the same two tile digests (FNV-1a over the bytes of positions, normals,
  indices and heights). The web digest is computed in JavaScript over the
  returned buffers, not inside the module.
- **Neighbours share their border.** Tiles generated separately, in any
  order, have bit-identical positions and normals along a shared border, at
  every level, far from the origin and across negative coordinates.
- **Levels nest.** A vertex of level `n` is a vertex of level 0, bit for bit:
  a coarser tile never floats off the fine surface at its own vertices.
- **One surface.** The rendered triangles and a height-field collider are
  the same surface inside every cell, not only at the vertices. A height
  field has no choice of diagonal: Rapier and Parry split each cell from
  `(i + 1, j)` to `(i, j + 1)`, so `indices` split it there too. The native
  suite samples the interior of the cells at levels 0 to 6 against that
  definition (agreement to 3e-14 m); the web suite casts rays into a Rapier
  0.21 height field built from the column-major `heights` and into a triangle
  mesh built from `positions` and `indices`, at cell centres, on lattice
  lines and on the seams between three neighbouring tiles, at levels 0 to 6,
  and holds the difference under 1 mm. Both check that their probes would
  see the other diagonal (0.8 to 3.7 m away on the test relief).

  Before this revision `indices` used the other diagonal, from `(i, j)` to
  `(i + 1, j + 1)`. Vertices, normals, heights and keys are unchanged; the
  index buffer and therefore the two pinned tile digests changed. A host that
  rendered `indices` over a height-field collider saw the ground and the
  contact surface part by up to the cell's twist (metres on rough relief); a
  host that built its own index buffer to work around it can drop it. The
  coarse view (`coarseIndices`) is a different, coarser surface by design:
  its distance to this one is bounded by `coarseError`.

## Tiles as colliders

`PhysicsWorld` takes such a tile as static ground at any time after the world
was created, under an ID the host chooses, and gives it back by that ID:

```js
const origin = [tile.x * tile.size, 0, tile.z * tile.size];   // minimum corner
physics.addTerrainTile(tile.key, {heights: tile.heights, cells: tile.cells, size: tile.size, origin});
physics.replaceTerrainTile(tile.key, {heights: finer.heights, cells: finer.cells, size: finer.size, origin});
physics.removeTerrainTile(tile.key);   // true, or false for an unknown ID
physics.hasTerrainTile(tile.key); physics.terrainTileCount;
```

| Field | Meaning |
|---|---|
| `heights` | `Float32Array` of `(cells + 1)²` metres above `origin[1]`, finite, within ±1e6. Copied: the caller keeps its buffer. |
| `cells` | Cells per side, 1 to 256. |
| `size` | Side in metres, 0.001 to 1e6. |
| `origin` | Minimum corner `[x, y, z]`, default `[0, 0, 0]`; the whole tile within ±32 768 m ([why](world-position-range.md)). |
| `heightOrder` | `'column-major'` (default, index `i * (cells + 1) + j`) or `'row-major'` (index `j * (cells + 1) + i`, transposed into a copy). |
| `friction` | 0 to 1, default 0.95, the friction of the creation-time floor. |
| `collisionGroups` | `[membership, filter]`, as for rigid bodies. |

- The tile is one fixed height-field collider with no body. Each cell is
  split from `(i + 1, j)` to `(i, j + 1)`: the surface of `indices`.
- A tile is validated whole before anything is created. A duplicate ID, an
  unknown ID given to `replaceTerrainTile` or an invalid tile throws and
  leaves the world, and the tile in place, as they were.
- `replaceTerrainTile` creates the new collider before it removes the old
  one, between two ticks: no tick ever sees a hole. A body resting on the old
  surface is woken; if the new surface is higher, the solver pushes it out
  over the following ticks, as for any overlap. Replace a tile with one whose
  surface is close (another level of detail), not as a lift.
- `removeTerrainTile` wakes what rested on the tile, which falls from the
  next tick.
- Rays, sweeps, `footContact` and the character controller see a change at
  the next `refreshQueries()`, `advanceFrame()` or `step()`; `advanceFrame`
  refreshes before it resolves movements, so a tile added before a frame
  carries the actors of that frame.
- To the character controller a tile is terrain exactly as the creation-time
  floor is: `terrainPermeable` moves pass through it, and the flat-ground
  recovery applies on it.
- Tiles are part of `checkpoint()` and come back from `PhysicsWorld.restore`
  under the same IDs. A checkpoint written before tiles existed restores
  with none.
- The suite adds, replaces and removes a thousand tiles and checks that the
  collider and body counts and the size of the serialized world end where
  they started.

Without `PhysicsWorld`, the same tile is this Rapier collider:

```js
const collider = RAPIER.ColliderDesc
  .heightfield(tile.cells, tile.cells, tile.heights, {x: tile.size, y: 1, z: tile.size})
  .setTranslation((tile.x + 0.5) * tile.size, 0, (tile.z + 0.5) * tile.size);
```

## Budgets

Two workloads, eight octaves with ridges, terraces and cliffs: a 128×128-cell
tile with its collider heights, and the same tile two levels coarser (32×32
cells) with its coarse view. Both suites fail beyond four times their target.

| | Target | Native (release) | `wasm32` (Node 24, V8) |
|---|---|---|---|
| 128×128 tile | 5 ms native, 8 ms wasm | 1.18 ms | 1.7 ms |
| Level 2 with coarse view | 2 ms | 0.10 ms | 0.17 ms |

Measured on an Apple M4 Max under an unrelated load (load average about 6),
best of nine, single-threaded. The `wasm32` time includes the copy of every
buffer out of the module. A 128×128 tile returns 859 KiB of buffers; the
module's memory is 2.2 MiB after the first such tile and was unchanged after
2,000 more (6.1 MiB for 256×256 cells). These are CPU generation times only:
no mesh upload, collider construction, transfer or frame time is measured,
and no browser other than Node's V8 was timed.

```sh
cargo test --locked -p this-3d-world --test terrain_tile
cargo test --locked --release -p this-3d-world --test terrain_tile_budget -- --nocapture
bash wasm/build.sh --terrain && (cd web && node --test test/terrain.test.mjs)
```

## A minimal host

The Worker owns the kernel; the page receives tiles and never blocks on them.

```js
// terrain-worker.js
import {createTerrainTiles, terrainTileTransferList} from '@this-rs/3d/terrain';

const ready = fetch(new URL('./terrain.wasm', import.meta.url))
  .then(response => response.arrayBuffer())
  .then(bytes => createTerrainTiles(new Uint8Array(bytes)));

self.onmessage = async ({data: request}) => {
  const terrain = await ready;
  try {
    const tile = terrain.generateTile(request);
    self.postMessage({tile}, terrainTileTransferList(tile));
  } catch (error) {
    self.postMessage({error: error.message, request});
  }
};
```

```js
// page
import * as THREE from 'three';

const worker = new Worker(new URL('./terrain-worker.js', import.meta.url), {type: 'module'});
worker.onmessage = ({data: {tile, error}}) => {
  if (error) throw new RangeError(error);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(tile.positions, 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(tile.normals, 3));
  geometry.setIndex(new THREE.BufferAttribute(tile.indices, 1));
  const [x0, z0] = [tile.x * tile.size, tile.z * tile.size];
  geometry.boundingBox = new THREE.Box3(
    new THREE.Vector3(x0, tile.minHeight, z0),
    new THREE.Vector3(x0 + tile.size, tile.maxHeight, z0 + tile.size));
  geometry.boundingSphere = geometry.boundingBox.getBoundingSphere(new THREE.Sphere());
  scene.add(new THREE.Mesh(geometry, material)); // keyed by tile.key in the host's cache
};
worker.postMessage({recipe: {seed: 7}, x: 0, z: 0, cells: 128, cellSize: 2,
  heightOrder: 'column-major'});
```

The web suite runs the same exchange with a Node worker and builds the same
Three geometry; no browser page is part of the tests.

## Not included

- **No tile loader.** Choosing which tiles to request around a camera,
  cancelling, caching by key and evicting are the host's work. The Rust
  `TerrainChunks` working set is not exposed to JavaScript.
- **No seam between different levels.** Two neighbours at the same level
  share their border bit for bit. Two neighbours at different `lod` do not:
  the coarser border skips vertices of the finer one, which leaves hairline
  gaps (T-junctions) wherever the ground is not flat between them. A loader
  must hide them (skirts, or stitched border indices); this module provides
  neither. `coarseView` is the one seam-safe reduction: it halves the
  interior of a tile and keeps every border vertex, so it can be mixed freely
  with the full index buffer of the same level.
- **Two ways to collide with it.** In a Rapier world of your own, as above; or in
  `@this-rs/3d/world`, where a tile is laid while the world runs as
  [a copy with its own heights](world-host-spawn.md#streamed-fixed-bodies).
  `heights` in column-major order is what it takes.
- **No terrain material**, texture coordinates, splat map or vegetation.
- **Positions are world-space `f32`**: at 10 km from the origin their
  resolution is about 1 mm, at 100 km about 8 mm. A [world](world-origin.md) can
  move its frame; a tile made here does not know of it, so make it about its own
  middle and place it.
- **No edits.** `terrain_edit` brushes are not reachable from this entry
  point; a tile is always the unedited relief.
