# Orbite

A fifteen-second, three-shot flight through an imaginary planetary system.
The camera comes from the `this-3d` cinematic sampler. The model, the cloud
map, the radial ring profile, the star field and the crater normals are
generated locally. There are no remote assets.

![A moon casts its shadow onto the planet behind the spacecraft](anneaux.jpg)

[Lunar flyby](survol.jpg) · [Solar eclipse](eclipse.jpg)

With the dependencies installed, serve `web/` and open
`/examples/orbit/index.html`. The standalone version also works from disk.
JavaScript and WebGL 2 enable playback. The standalone HTML embeds three
stills for viewers without either capability. These are direct canvas
captures at ticks 165, 360 and 692, rendered at 1600 × 900. On context loss
the gallery returns until reload. Run these commands from `web/` to build
and check the example.

```sh
node examples/orbit/offline.mjs /tmp/orbite.html
node examples/orbit/check.mjs
```

**Lecture** starts playback. Select **Anneaux**, **Survol** or **Éclipse**
to jump to a shot. Drag on the image or focus it and use the arrow keys to
rotate around the probe. **Gros plan** moves in for inspection. **Recentrer**
returns to the camera track. **PNG** saves the current frame at canvas resolution.

## Rendering

Probe meshes are batched by material. The visible fraction of the solar
disc controls both glare and direct light on the spacecraft. The calculation
approximates the local limb by a tangent during partial eclipses. Camera and
shadow rays use an oblate planet with a polar radius of 0.925 equatorial
radii. A thin ring plane casts and receives shadows. The moon casts a
moving shadow onto the clouds and uses normal mapping on a sphere. The cloud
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
It also compares three exported frames against the gallery after reducing
both to 96 × 54 pixels. This catches large rendering regressions while
allowing for JPEG rounding, viewport size and antialiasing differences.

The sky uses two shader variants with shared textures. Only the flyby needs
the additional crater samples. Both variants run before playback. The second
variant draws a single pixel to warm up the driver.
The probe keeps the original triangle order and the solar panel UVs.
Untextured fittings omit UVs and share adjacent vertices only when their
positions and normals match exactly. The check covers the triangle count,
valid indices, textured UVs and a 1.03 MB budget for vertex and index data.
