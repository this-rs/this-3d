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
