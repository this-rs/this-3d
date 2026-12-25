# Orbite

A fifteen-second, three-shot flight through an imaginary planetary system.
The camera comes from the `this-3d` cinematic sampler. The model, the cloud
map, the radial ring profile, the star field and the crater normals are
generated locally. There are no remote assets.

With the dependencies installed, serve `web/` and open
`/examples/orbit/index.html`. The standalone version also works from disk.
It needs WebGL 2. Run these commands from `web/` to build and check it.

```sh
node examples/orbit/offline.mjs /tmp/orbite.html
node examples/orbit/check.mjs
```

**Lecture** starts playback. Select **Anneaux**, **Survol** or **Éclipse**
to jump to a shot. Drag on the image or focus it and use the arrow keys to
rotate around the probe. **Gros plan** moves in for inspection. **Recentrer**
returns to the camera track. **PNG** saves the current frame at canvas resolution.

## Rendering

Probe meshes are batched by material. Direct light on the spacecraft is
attenuated when the planet eclipses the star. The background shader intersects
spheres and a thin ring plane, and traces shadows in both directions between
the planet and rings. The moon uses normal mapping on a sphere. The cloud
swirls and star glare are artistic approximations. The probe moves in a local
tracking frame with authored camera cuts. Distances and time are compressed
for the composition. This example does not solve orbital dynamics.

## Camera parity

Build the Rust workspace example from the repository root, then sample
both implementations at every half tick. The check covers the original
camera track including the exact cuts. It excludes user-controlled offsets
and WebGL pixels.

```sh
cargo build -p this-3d-cinematic --example sample_batch
node web/examples/orbit/compare.mjs --input | target/debug/examples/sample_batch | node web/examples/orbit/compare.mjs
```

## Performance checks

Run a complete offline playback in Chromium with SwiftShader from `web/`.

```sh
node examples/orbit/benchmark.mjs 1280
node examples/orbit/benchmark.mjs 1280 /tmp/previous-orbit.html
```

Use the same width, browser and machine for both builds. The benchmark reports
time to the first completed frame, the actual drawing buffer, MSAA samples and
the number of player updates during playback. A one-pixel read synchronizes
the start and finish. The 60 Hz timeline and the frame rate of an exported
movie are independent of this measurement. SwiftShader runs on the CPU.

The cloud bake is submitted before building the lunar map. Both retain their
original dimensions. The sky renders last at far depth to let the probe mask
covered samples. Paused camera changes reuse the light's shadow map. The
player batches inputs before a paint, and still redraws synchronously for
PNG export. The browser check counts actual draw calls for those cases.

The sky uses two shader variants with shared textures. Only the flyby needs
the additional crater samples. Both variants run before playback. The second
variant draws a single pixel to warm up the driver.
The probe keeps the original triangle order and the solar panel UVs.
Untextured fittings omit UVs and share adjacent vertices only when their
positions and normals match exactly. The check covers the triangle count,
valid indices, textured UVs and a 1.03 MB budget for vertex and index data.
