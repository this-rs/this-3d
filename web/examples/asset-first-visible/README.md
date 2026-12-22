# Approved GLB load to first visible pixel

With local dependencies and Chrome already installed, run from `web/`:

```sh
CHROME_PATH="/path/to/Google Chrome" node scripts/asset-first-visible.cjs
GL_BACKEND=default CHROME_PATH="/path/to/Google Chrome" node scripts/asset-first-visible.cjs
```

Omit `CHROME_PATH` for an installed Playwright Chromium. Default backend
is ANGLE/SwiftShader; `GL_BACKEND=default` asks Chrome for its default
renderer. `REPEATS` accepts 3–12 pairs (6 by default). For a single local
visual run, serve `web/` and open `/examples/asset-first-visible/`. Its
image-decode timing instrumentation is available only in the runner.
The manual canvas is transient and cleared after both passes; it is not a persistent viewer.

## Workload and correctness budget

The 16 placements use six approved synthetic GLBs: four static model
families, four copies of the 3,185-vertex eight-bone cloth and four copies
of the small two-bone banner. There are 51,208 submitted triangles,
24 draws and two PNG decodes per pass: the picture of an asset is decoded
once for all its placements. The fixture generates local bytes pinned by
SHA-256. No remote asset, texture or model is fetched.

Before loading the view, the host enforces fixture ceilings of 16
instances, 1,400,000 declared decoded accessor bytes and 70,000
texture pixels. The witness separately checks a 1,400,000-byte ceiling
on actual retained mesh typed-array backing buffers, with buffer identity
deduplication. These are not limits on process heap, temporary decode
allocations or GPU memory. The runner asserts source footprint, draw
counts, cleanup, four available render attempts and real checker pixels,
not performance thresholds.

## What the timer means

- **Cold:** the first loaded asset scene in a fresh page and WebGL
  renderer. Modules, the context and the immutable catalog are already
  initialized. It is not a cold OS, GPU process, startup or network load.
- **Reload:** same catalog, renderer, camera and placement, after disposing
  the first scene. Decodes fresh geometry, skin and texture objects.
  Renderer-owned state and shader programs may be warm; no scene or
  decoded asset cache is assumed. The runner checks distinct object IDs,
  closed decoded bitmaps, local URL revocation and warmed renderer baseline.
- Fixture generation and catalog hash/admission are reported separately.
  Measured decode/build time includes the public SceneV2 build request:
  it is not pure decoding time. The runner also measures the native
  `createImageBitmap` promise by PNG size, when observed. That measurement
  excludes earlier blob fetch and is not total GLB loading time.
- The **load-to-first-visible** interval starts just before the public
  build and ends when the first rendered frame has read-back checker pixels.
  It includes frame scheduling, render submission, and any completion
  waiting in `readPixels`. It is not compositor presentation or display
  latency. The region is blank before load, and hides only the targeted
  cloth in a separate untimed negative-control frame. Sky, lights and
  other meshes stay fixed when the checker disappears.
- Each pair uses a fresh browser page/context but shares the Chrome process.
  Medians and p95 use nearest rank; p95 for six pairs is the largest sample.
  The paired difference is reported separately. See [local results](RESULTS.md).

No timing assertion is added to CI. Texture upload duration, GPU memory,
long-run throughput, production models, mobile and Safari are not measured.
