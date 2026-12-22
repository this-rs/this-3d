# Repeated admission and disposal of textured rigs

From `web/`, with locally installed dependencies and Chrome:

```sh
npm ci --ignore-scripts --offline # only if needed; requires a warm npm cache
CHROME_PATH="/path/to/Google Chrome" node scripts/textured-rig-lifetime.cjs
GL_BACKEND=default CHROME_PATH="/path/to/Google Chrome" node scripts/textured-rig-lifetime.cjs
```

Omit `CHROME_PATH` for an already installed Playwright Chromium. The runner
uses a new browser and a loopback server and blocks remote resource requests.
The default ANGLE backend is SwiftShader; `GL_BACKEND=default` asks Chrome for
its default renderer. `RIGS` accepts 4–24 and `CYCLES` accepts 2–12.
For a visual run, serve `web/` locally and open
`/examples/textured-rig-lifetime/`.

The checked-in, original CC0 GLB fixture combines a two-joint skin, a named
`wave` clip and an embedded 128×128 red/amber checker PNG. Every batch passes
catalog admission again, creates independently loaded rigs with
`buildSceneV2WithAssets`, renders them with real Three/WebGL and samples
each bone clip at its own speed. The default 12 rigs × 8 batches draw
248 animated frames in one persistent renderer. The camera, renderer and
gray backdrop stay alive while each batch comes and goes.

The assertions check:

- Skinning visibly moves both embedded texture colors and returns them to the
  initial pose. Independently sampled rigs use different joint positions in
  the middle. Renderer draw/object counts are stable within each batch.
- Removing the batch and calling its public disposer twice returns Three's
  reported live geometry and texture objects to the same warmed baseline.
  Every batch geometry, material, image texture and bone texture receives
  one disposal event; the shared renderer and backdrop stay alive.
- Each blob URL created by the loader is revoked. When the browser actually
  gives Three an `ImageBitmap`, the witness retains a reference long enough
  to confirm it was closed. A loader that uses a different image API reports
  bitmap closure as not observable, not as zero leak or failure.
- If the second asset's synthetic embedded PNG cannot decode, the rejected
  batch closes the bitmap of the first, successfully loaded asset and
  revokes both temporary URLs. It does not change the renderer baseline.
  This covers two separate GLBs, not a single GLB with both valid and
  invalid embedded textures.

These are object and API lifecycle observations, not proof of process heap
or physical GPU memory reclamation, shader-cache cleanup, absence of leaks
elsewhere, or long-run throughput. No GPU bytes, heap bytes, FPS or timing
threshold is reported. The synthetic model has two visible triangles and a
small PNG; this complements, not replaces, the
[loaded GLB scale profile](../loaded-glb-profile/README.md).

## Local observation

Chrome 158 and Three 0.187.0 passed the default run on both ANGLE Metal
(Apple M4 Max) and ANGLE/SwiftShader. In every cycle the renderer reported
1 geometry / 1 texture before loading, 13 / 25 with 12 drawn rigs, and
1 / 1 again after disposing. The retained baseline texture belongs to the
renderer, not one of the removed rigs. All 96 checker bitmaps closed.
Since then the rigs of a batch share the checker they all embed: 13 / 14
with 12 rigs drawn (one bone texture each, one checker), and one bitmap a
batch, decoded and closed. The runner asserts the counts of today.
An additional successful bitmap was closed when the next asset failed;
both of that batch's URLs were revoked. Chrome logged 98 page-local blob
requests including the failed batch and zero external requests. The Metal
run's first-batch textured pixel centroid moved 294.33 → 308.01 → 294.33
framebuffer pixels at ticks 0/60/120. These counts are not byte or
performance measurements.
