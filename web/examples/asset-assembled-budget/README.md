# Budget one assembled candidate before touching the canvas

Call `buildSceneV2WithAssets` or `mountSceneV2WithAssets` with
`{assetCatalog, limits:{geometryBufferBytes, materials, textures, sourceTexels}}`.
Each limit is optional; use non-negative safe integers. Both APIs return a
frozen `footprint` snapshot, and exact limits are inclusive. Primitive and
inline-only candidates can use these asynchronous APIs without a catalog.
The original synchronous APIs are unchanged.

- `geometryBufferBytes`: allocated CPU backing ArrayBuffer capacity for
  geometry attributes (including interleaved), index and morph attributes,
  deduplicated by buffer identity. May include unused bytes in a shared buffer.
- `materials` and `textures`: distinct Three objects at assembly, including
  procedural authoring objects and the fallback material even if unused.
- `sourceTexels`: sum of base width × height, deduplicated by decoded image
  or procedural image container identity. An unmeasurable image is rejected.

This check runs after local decoding and assembly but before WebGL renderer
creation, overlay mutation or returning a candidate. It disposes the
candidate on rejection; the host retains ownership of any prior view.
It does not cap transient staging, aggregate concurrent views, mutated
post-admission scenes, skin/matrix/animation buffers, render targets,
mipmaps, physical GPU memory or latency. Coordinate with catalog limits,
host overlap policy and the decode pool where those are needed.

Run from the repository root with installed web dependencies:
`CHROME_PATH=/path/to/chrome node web/scripts/asset-assembled-budget.cjs`.
The offline browser witness combines an approved synthetic textured GLB
with a generated plane and checker texture, rejects each applicable limit
one unit below the observed footprint, verifies the prior view remains
visible and candidate bitmaps close, then mounts at the exact limits.
No external asset requests are allowed.
