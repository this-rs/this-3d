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

## Several live assemblies under one host ceiling

Create one `createAssembledSceneResidency({sourceTexels: budget})` per host
domain and pass it as `residency` to both async entry points. It accepts all
four limit fields above and exposes `stats()` (current admitted `views` plus
the four totals). Candidate admission is synchronous after assembly and
individual checks, so overlapping async callers cannot both commit the
same remaining budget. An admitted detached build counts, as does a mounted
view, until its owner disposes it. Admission or renderer/overlay setup failure
does not leave an admission behind. Dispose the old view only when the host
is ready to replace it; if the host requires both simultaneously, the budget
must allow their actual overlap.

Identical resource objects count once; separately decoded copies of the same
GLB consume separate capacity. This is ownership accounting over resources
assembled by these entry points, not asset sharing, eviction, enforcement on
host mutations, or protection for borrowed Three objects added after assembly.
No decode-time reservation, GPU byte estimate or cross-host global state.

The same browser command also runs a resident case: two separate builds pass
the 4-texel per-view ceiling; a shared 4-texel residency refuses the second
while the first stays visible. Then a synthetic host overlay exception rolls
back two partially attached labels, native bitmap ownership and restore
listeners, and a fresh mount after disposal renders at the exact limit.
