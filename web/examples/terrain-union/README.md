# Terrain union through Rust WASM and an optional Three host

From the repository root with the usual web dependencies, Rust's
`wasm32-unknown-unknown` target, and Chromium installed:

```sh
cargo build --locked --target wasm32-unknown-unknown --lib \
  --manifest-path examples/terrain-budget-consumer/Cargo.toml
CHROME_PATH=/path/to/chrome node web/scripts/terrain-union.cjs
```

This runner serves a local, compiled WASM binary and reports its SHA-256.
Use `TERRAIN_WASM` to test an independently built/installed consumer module
and `TERRAIN_THREE_ROOT` to test a different local Three installation. The
runner rejects requests outside its loopback fixture. The browser canvas is
transient and deliberately blank after cleanup.

The standalone Cargo consumer calls the public Rust `TerrainChunks` API
and retains the union of two independently moving windows. Its private
demo ABI lends pointers to positions, normals, UVs and index slices only
until the next operation that may modify the cache. JS immediately copies
new chunks, never retaining views of WASM memory. It tracks retained chunk
IDs and verifies their four Rust allocation offsets stay unchanged. Three
is not required on the Rust side; the existing headless consumer still runs
without a renderer. This example does not introduce an engine WASM ABI.

| Phase | Generated chunks | Height calls | New bytes copied to Three | Resident bytes per side |
|---|---:|---:|---:|---:|
| Cold overlapping windows | 12 | 4,332 | 184,704 | 184,704 |
| Expand one window | 3 | 1,083 | 46,176 | 230,880 |
| Deny remote replacement | 0 | 0 | 0 | 230,880 |
| Shrink the other window | 0 | 0 | 0 | 184,704 |
| Clear the union | 0 | 0 | 0 | 0 |

The requested Rust staging peak at expansion is 233,768 bytes (geometry
plus one 2,888-byte height halo). The denied replacement would need 418,472
bytes while the old union remains present. The failure leaves the browser
framebuffer unchanged and transfers nothing. Before failure, expansion
rendered 7,680 triangles in 15 draws; then shrink and clear dispose all 15
geometry objects. Across expansion the transferred data has 374 bit-exact
shared-border comparisons, checked for position, normal and UV. CPU bytes
are checked separately in Rust and Three, not interpreted as one allocation.

Counts measure owned geometry payloads and Three object lifetimes, not
WASM linear-memory capacity, allocator reclamation to the OS, physical
VRAM or performance. The source fixture is synthetic. Browser CI checks
structural invariants with no timing or cross-device pixel thresholds.

## Collision and rendering at one shared border

Reuse the compiled consumer above, and run:

```sh
TERRAIN_WITNESS=contact CHROME_PATH=/path/to/chrome node web/scripts/terrain-union.cjs
```

This separate witness copies adjacent 16×16-cell chunks from Rust WASM
(30,784 bytes), checks all 17 shared vertices bit-for-bit across position,
normal and UV, then clears the Rust cache before using the owned copies.
Three renders two meshes. The public `@this-rs/3d/physics` adapter uses the
same positions and indices in one concatenated static trimesh; duplicate
border vertices are not welded. In an installed package, point
`TERRAIN_ENGINE_ROOT` at its `web/src` module directory and, if necessary,
`TERRAIN_RAPIER` at its pinned Rapier `dist/rapier.mjs`.

Five down-rays check the left, right and exact seam at x=16 m. Three's
geometry rays and Rapier contacts agree within 0.00001 m; sampled pixels on
both sides of the seam and at its center are terrain-colored. Under explicit
tick commands a capsule crosses without losing support or reporting a
block near the seam. The renderer moves a simple red marker bound to the
capsule pose, drawing it before, during and after crossing. All 110 steps
and support observations match an independent headless physics instance.

As a negative control the browser renders the same two chunks, but the
physics world omits the right chunk. The initial framebuffer matches
byte-for-byte, the right-side physical rays miss, and the capsule loses
support despite the visible right-hand surface. There is no collision
hot-swap here: the full and control colliders are each built once from
the transferred arrays. This checks one synthetic height field, one
crossing and one software raster backend, not general terrain collision
robustness, GPU memory, or mobile/Safari behavior.

## Host-only atomic replacement recipe

```sh
TERRAIN_WITNESS=replacement CHROME_PATH=/path/to/chrome node web/scripts/terrain-union.cjs
```

This recipe does not modify a live Rapier collider. The host keeps one
active pair of independent physics and Three scenes and prepares at most
one candidate offscreen from two immutable local WASM chunks. Each
generation has at most two terrain chunks and one marker. The witness
keeps a separate old-terrain control world only after commit.

Before publication, the candidate replays from a known origin. Receipts,
poses and support observations must exactly match the old run. The example
stores at most 128 commands and refuses preparation at later ticks. The old
pair must remain active at the staged tick, both when preparation completes
and at commit. A synchronous reference switch publishes both scenes; the
caller receives the old pair and disposes it separately.

The witness compares actual framebuffers byte for byte after a divergent
candidate, rollback, stale commit and exhausted history. A valid commit
preserves the actor pose and tick while adding right-hand pixels and a
collider together. The capsule then crosses with support; the old-terrain
control loses support. Every rejected, retired and final generation is
disposed. No active renderer or physics scene is modified in place.

This is a fixed synthetic host recipe, not general terrain streaming, live
topology replacement, checkpoint migration or a performance claim. The
host must own mutation, scheduling and the replay source.

### Three / Leptos raster comparison

From the checkout root, with the locked web dependencies, Rust's
`wasm32-unknown-unknown` target, the version of `wasm-bindgen` noted in
`crates/leptos/build.sh`, and Chromium available:

```sh
cargo build --locked --target wasm32-unknown-unknown \
  --manifest-path examples/terrain-budget-consumer/Cargo.toml
bash crates/leptos/build.sh
TERRAIN_WITNESS=lod-iso CHROME_PATH=/path/to/chromium node web/scripts/terrain-union.cjs
```

Set `TERRAIN_WASM` if the consumer uses a different Cargo target directory.
The page is `web/examples/terrain-union/lod.html?leptos` on a local server with
the routes in the runner. It executes five poses, then disposes both renderers;
it is an acceptance fixture, not a persistent terrain viewer.

One Rust terrain instance produces both grids and their sewn index streams.
Each pose calls its hysteretic selector once per tile and passes the same
orthographic clip matrix and selected indices to both views. The Leptos
component owns a canvas rendered by Rust/WebGL2, not by an injected Three
mount. Both views disable MSAA and use depth testing. The comparison checks two-color
tile coverage/IDs (not RGB or numeric depth), actual submitted triangle
counts, interior tile ID lookups in both readbacks, and disposal. Rapier is
built once from the original fine streams; independent Three full-mesh rays
at five seam coordinates are compared against Rapier, then its samples are
checked unchanged through all visual choices.

This is parity under an unlit color-ID raster contract, not parity for
lighting, post-processing, optics, or perspective, and not a production
Leptos terrain API. Picking here identifies the visible tile only, not a
world-space intersection. The witness measures no speedup, GPU memory
savings, or runtime mesh LOD on colliders. Vertex positions and buffers do
not change between levels; only the view’s index selection changes.

Observed with headless Chromium 158 / SwiftShader and Three r183 and r187:
both views submitted 1,024 triangles in the two fine/fine frames and 728
in each mixed frame (two draws in either case). Across the ten comparisons
(five poses times two index configurations) there were zero differing
coverage/tile classifications for either Three release. The five Rapier
seam hits stayed unchanged across all choices and differed from full
Three mesh rays by less than 0.000003 m. This is a fixed fixture result,
not a portability guarantee of pixel-for-pixel agreement.
