# Profile a view of loaded GLBs

From `web/`, with the locked dependencies and a local Chrome already installed:

```sh
npm ci --ignore-scripts --offline # only needed if node_modules is absent; requires a warm npm cache
CHROME_PATH="/path/to/Google Chrome" node scripts/loaded-glb-profile.cjs
INSTANCES=192 CHROME_PATH="/path/to/Google Chrome" node scripts/loaded-glb-profile.cjs
```

The runner starts an isolated loopback server and a fresh Chrome session. It
permits local JS module imports at bootstrap and denies all further page
requests. The source GLBs are generated locally, not downloaded. If Chrome is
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
  check the reported renderer before interpreting timings. No GPU timer
  query is used, and GPU time and GPU memory are reported as unmeasured.

The runner asserts scene structure, counts, sample presence and resource
isolation, never a minimum FPS or maximum frame time. It does not cover
texture uploads, skinned characters, effects, rapid LOD streaming, collisions,
sandboxed pages without WebGL, or production performance. See [local
results](RESULTS.md). The separate
[LOD witness](../asset-variant-lod/README.md) checks visible switching and
unchanged world receipts, not scale.
