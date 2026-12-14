# Profile a view of loaded GLBs

From `web/`, with the locked dependencies and a local Chrome already installed:

```sh
npm ci --ignore-scripts --offline # only needed if node_modules is absent; requires a warm npm cache
CHROME_PATH="/path/to/Google Chrome" node scripts/loaded-glb-profile.cjs
INSTANCES=192 CHROME_PATH="/path/to/Google Chrome" node scripts/loaded-glb-profile.cjs
RIGS=12 GPU_TIMING=1 GL_BACKEND=default CHROME_PATH="/path/to/Google Chrome" node scripts/loaded-glb-profile.cjs
GPU_TIMING=1 GL_BACKEND=default CHROME_PATH="/path/to/Google Chrome" node scripts/loaded-glb-profile.cjs
```

The runner starts an isolated loopback server and a fresh Chrome session. It
permits local JS module imports at bootstrap and no HTTP requests afterward.
With rigs enabled, the only later browser requests are the locally decoded
`blob:` images. The source GLBs are generated locally, not downloaded. If Chrome is
not installed, omit `CHROME_PATH` to use an already installed Playwright
Chromium. To see the workload, serve `web/` locally and visit
`/examples/loaded-glb-profile/`. It runs once and shows the results.

## Workload and what is measured

- Four original CC0 mesh families: capsule, spire, reactor and irregular stone.
  Each has two separately SHA-256-pinned GLBs. Indexed position and normal
  buffers describe volumetric mesh geometry. Detailed variants have two
  material primitives and 2,576–4,176 triangles; lite variants have one
  material primitive and 128–216 triangles. This is not an instanced box test.
- Each of 96 default placements decodes both variants independently through
  `buildSceneV2WithAssets`. The host composes 16 placements per SceneV2 shard
  (32 asset nodes) into one Three.js renderer; it does not raise schema budgets.
  Both variants stay resident. The optional upper run uses 192 placements.
- Compare all-detail against a fixed camera distance rule with the same layout,
  lights, camera and viewport (960×640, DPR 1, no antialiasing or shadows).
  The mixed profile uses the existing LOD controller. Pass order is
  all-detail, mixed, mixed, all-detail, with 8 warm-up and 24 sampled frames
  per pass by default. `INSTANCES` is a multiple of 4 from 32 to 192;
  `WARM_FRAMES` is 2–24 and `FRAMES` is 4–96.
- Draw calls and submitted triangles are read from `renderer.info.render`
  for every sampled frame and checked against independent fixture counts.
  CPU submission is wall time around `renderer.render()` on the JS thread;
  it includes driver backpressure if present, not GPU completion.
  Frame intervals use consecutive browser `requestAnimationFrame`
  timestamps within each pass. Percentiles use nearest rank.
- Memory reports original GLB bytes, unique retained CPU geometry
  `ArrayBuffer` bytes and active-subset bytes. Chrome's optional JS heap
  snapshot is for the page/process and depends on GC and browser internals.
  It is not a measurement of asset-exclusive heap or GPU memory. Because
  both LODs are preloaded, mixed rendering does **not** make resident asset
  buffers disappear.
- Default renderer is Chrome's ANGLE/SwiftShader software path to keep the
  setup reproducible. `GL_BACKEND=default` asks Chrome for its default path;
  check the reported renderer before interpreting timings. GPU memory
  is not measured.

## Optional mixed textured/skinned load

Set `RIGS=12` (range 4–24; default 0) or open
`/examples/loaded-glb-profile/?rigs=12`. The same four static families and
two-variant LOD rule share a view with independently decoded copies of an
approved cloth GLB. The cloth contributes 3,185 vertices, 6,144 triangles,
eight animated bones with blended neighboring weights, and one 128×128
embedded checker per rig. Rig placements have their own bounded SceneV2
shard and remain active in both profiles.

Both static LOD modes sample the same rig ticks and speeds. The CPU
`rigSamplingMs` series measures named clip sampling separately from
`renderer.render()` submission. Renderer submission still includes Three's
per-frame rig updates, and the optional GPU query includes the GPU work of
drawing the skinned mesh. The browser observes warm checker pixels changing
when only the rig pose changes, in an untimed check before the timed runs.
The reported rig texture pixels are a decoded workload size, not GPU bytes.

## Optional WebGL elapsed queries

Set `GPU_TIMING=1` or open `/examples/loaded-glb-profile/?gpu=1`.
The original CPU and frame-interval passes run first, without queries. A
separate warmed series in the same order wraps each measured render,
after any CPU rig pose sampling, in a
[`TIME_ELAPSED_EXT` query](https://registry.khronos.org/webgl/extensions/EXT_disjoint_timer_query_webgl2/).
The benchmark polls availability on later frames, gives unresolved queries
up to 24 extra frames after submission ends, and deletes all queries. A
disjoint timer or lost context discards that entire pass; pending, invalid
or unallocated queries never become timing values. The output distinguishes
disabled, unsupported, unavailable, partial and complete measurements. Each
profile's `gpuElapsedMs` is null if it had no valid samples. Timing is never
substituted with CPU or frame intervals.

The query covers commands issued by the measured scene render, not browser
compositing, display latency, resource memory, or end-to-end frame time.
With SwiftShader it is a software graphics-backend elapsed value, not
physical GPU work; use the reported renderer to interpret the number.

The runner asserts scene structure, counts, sample presence and resource
isolation, never a minimum FPS or maximum frame time. The mixed option
covers a small, preloaded rig and checker: it does not isolate first texture
upload cost or represent character materials, large textures, effects,
rapid LOD streaming, collisions, sandboxed pages without WebGL, or
production performance. See [local
results](RESULTS.md). The separate
[LOD witness](../asset-variant-lod/README.md) checks visible switching and
unchanged world receipts, not scale.

## Isolate backing-buffer density without changing the scene

```sh
PIXEL_PROBE=1 RIGS=12 GPU_TIMING=1 GL_BACKEND=default \
  CHROME_PATH="/path/to/Google Chrome" node scripts/loaded-glb-profile.cjs
```

The optional `pixelDensity` report measures the **same all-detail
scene** at backing-buffer ratios 1 and 2, in 1/2/2/1 order on the same
renderer. Each pass warms up after resizing and runs the same animation
ticks. Width and height are read from the actual WebGL backing buffer;
the runner rejects any change in draw count or submitted triangles and
checks the fourfold pixel count. CPU submit and frame-interval tails report
p50/p95/p99/worst, plus sample counts; when GPU queries are requested and
supported they run in a separate series. Short runs have coarse tails:
p99 is often the maximum. Use multiple repeats and report the renderer.

This isolates one potential cost in a consumer, not a graphics-quality
equivalence test or a model of terrain, shadows, postprocessing,
compositing, or the user's scene. It makes no production changes and
intentionally makes no latency threshold claim about SwiftShader.
