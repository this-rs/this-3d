# Hybrid optics

The scene is the interface. One SceneV2 document can be rendered by Three.js,
a native Rust process or the Rust library compiled to WASM. The engine can run
headless without a GPU, a browser or a model. Physics ray queries still belong
to the collision world. They never supply optical hits.

![Native Rust output of the striped target viewed through a glass sphere](optics.png)

This is the native renderer's output at 672 × 448 with an index of 1.52. To
change one parameter at a time, open the [interactive comparison](../web/examples/optics/README.md).
The controls also show primary depth, motion and the change in displayed colour
after temporal filtering.

| Host | Entry | Use |
| --- | --- | --- |
| WebGL 2 | [SceneV2](../web/src/scene-v2.js) | Interactive rasterization, meshes, materials, lights, shadows, optional camera controls. |
| Rust | [this-3d-optics](../crates/optics/src/lib.rs) | Trace geometry on CPU, export pixels or inspect unfiltered buffers. |
| JS with WASM | [@this-rs/3d/optics](../web/src/optics.d.ts) | Same Rust algorithm with per-instance state. No Three.js import. |
| this-rs client | [Leptos 0.8 SceneView](../crates/leptos/README.md) | Bind a JSON signal and switch between Rust and a host-provided Three mount. |

## Run it

From the repository root, render to a fresh binary PPM file on the CPU.

```sh
cargo run --locked --release -p this-3d-optics --example render -- \
  web/examples/optics/scene.json 672 448 lens.ppm
```

For the browser example, install the WASM target, then run these commands.

```sh
rustup target add wasm32-unknown-unknown
cd web
npm ci --ignore-scripts
cargo install wasm-bindgen-cli --version 0.2.130 --locked
npm run optics
```

Open [the local comparison](http://127.0.0.1:8031/examples/optics/).
For an application build, run `bash wasm/build.sh --optics` at the repository
root and deploy `web/build/optics.wasm` with your own static resources. The npm
entry takes bytes explicitly and never loads code named by a scene.

```js
import {createOpticsRenderer} from '@this-rs/3d/optics';

const view = await createOpticsRenderer(trustedWasmBytes);
try {
  const pixels = view.render(scene, 336, 224, {reset:true});
  ctx.putImageData(new ImageData(pixels, 336, 224), 0, 0);
  const updated = view.render(nextScene, 336, 224, {historyWeight:0.7});
  const {color, depth, ids, motion, previousDepth} = view.guides();
  ctx.putImageData(new ImageData(updated, 336, 224), 0, 0);
} finally {
  view.dispose();
}
```

The Leptos view invokes the Rust crate directly in its WASM application.
It needs no separate optics binary. The direct Rust CPU view keeps one
colour buffer, skips unchanged inputs and avoids computing motion and depth
guides. On local edits it retraces the old and new projected bounds and
all pixels with secondary rays. Camera, light and shadow caster changes
force a full update. The optional `gpu` feature adds `Backend::RustGpu`,
which drives the same WebGL 2 shader as `mountGpuOptics` directly from
Rust. It limits work to up to four disjoint bands for local edits and
repaints the complete frame on context restoration. The optional Three
adapter owns a separate WebGL context. A backend switch replaces the canvas.
Server rendering emits an accessible placeholder.
See [the this-ui integration example](../crates/leptos/README.md).

## Matching a live Three scene and a Rust scene

The default comparison uses two independent WASM instances and two histories.
The left path reads a live Three scene including camera orientation, transforms,
analytic geometry parameters, materials and lights. The right path reads the
document directly. Both use the same Rust transport and display encoding.
A raw Three shader transfers the first result to WebGL without resampling or
a second colour transform. The demo reads the WebGL framebuffer and Canvas 2D
bytes. One unequal channel counts as one changed pixel. The comparison ends
before browser compositing, CSS scaling and monitor colour management.

```js
import {buildSceneV2} from '@this-rs/3d/scene-v2';
import {mountThreeOptics} from '@this-rs/3d/optics/three';
import {createOpticsRenderer} from '@this-rs/3d/optics';

const built = buildSceneV2(source);
const tracer = await createOpticsRenderer(trustedWasmBytes);
const display = mountThreeOptics(canvas, built, source, tracer);
try {
  built.objects.get('lens').material.ior = 2.11;
  display.render(600, 400, {samples:4});
  const actual = display.readPixels();
} finally {
  display.dispose();
  tracer.dispose();
  built.dispose();
}
```

Keep the original source for capture. The viewport determines camera aspect
(an orthographic frustum is grown to it, never cropped).
Unsupported edits such as custom vertex buffers, shader materials, scene
hierarchies or procedural textures are rejected. The example uses
`captureOpticsScene` and `mountOpticsDisplay` separately to run the expensive
trace in a worker. For a strict Leptos switch, use `createThreeOpticsMount`
with the same native Rust function linked into the app.

## Independent GPU rendering

```js
import {mountGpuOptics} from '@this-rs/3d/optics/gpu';

const gpu = mountGpuOptics(canvas);
try {
  gpu.render(scene, 600, 400, {samples:4});
  const actual = gpu.readPixels();
} finally {
  gpu.dispose();
}
```

The WebGL 2 fragment program is the law of the Rust tracer (`web/src/rays-shader.js`):
its intersections, matters, textures, shadows, mirrors, clear bodies, skies and fogs, in
single precision. No Rust runtime or CPU image is needed. It draws the tracer's
picture within a byte, on every pixel of 56 scenes
([same-picture.md](same-picture.md#by-the-law-of-rays)). It refuses `shadow.caustics`
and clear sheets, and uses no temporal history or hardware
ray-tracing extensions. The same law draws the surfaces that Three rasterises, with
`mountSceneV2(canvas, scene, {light: 'traced'})`.
The GPU comparison runs the common ray shader in two WebGL 2 contexts.
The page writes the document for the left one, Leptos and Rust for the right one.
Both raster views use Three.js, with the right one hosted by Leptos.
Select **Comparer au CPU Rust** to compare either method with the CPU trace
at the same resolution. The demo never patches GPU output.
For interactive rasterization pass `{quality:'high'}` to `mountSceneV2` to
increase tessellation, shadow resolution and texture filtering. Its glass
still uses the screen-space material model.

## Ray paths and limits

Earlier releases passed an IOR to a physical material with zero transmission.
Positive `transmission` now opts in to glass. In Three.js, `thickness` approximates
the path used to sample a rendered background. Objects outside the view may
be missing. Its rasterized shadows and layering differ from the CPU path.

Rust intersects the seven SceneV2 primitives as analytic surfaces (see
[scene-primitives.md](scene-primitives.md)), planes and quads being finite and
never clear, and the triangles of inline `mesh` nodes (see
[scene-materials.md](scene-materials.md#triangle-meshes) for the rules, bounds
and measured budgets; `renderer.unrendered()` lists what a scene asks for that
the tracer does not draw). A quad is centered in local XY, front normal +Z,
width on X and height on Y; a plane is XZ/+Y. Positions and distances are metres. Local XYZ rotations are degrees,
quaternions are XYZW, and nonuniform scales transform both rays and normals.
The camera is in perspective or orthographic ([scene-camera.md](scene-camera.md)).
Colours are hex sRGB or linear RGB triples. Only one directional light
can cast shadows. Labels are metadata. `asset` nodes show what a host's catalogue
has of them ([same-picture.md](same-picture.md#bodies-by-reference)); without one, and
for custom geometry and clear planes, there is an error. What the tracer draws of each field, and what it leaves to
Three, is in [scene-materials.md](scene-materials.md).

* The default casts a ray through the centre. Set `samples:4` in JavaScript
  or use Rust `Renderer::render_with_samples` with a final argument of 4 for
  four quarter-pixel offsets averaged in linear light. The centre ray still
  supplies geometric guides. Mixed coverage excludes temporal reuse.
  Both Rust targets use the same inverse sRGB thresholds for byte decisions. Smooth dielectric boundaries use
  Snell refraction, unpolarized Fresnel reflectance and total internal reflection.
  The exterior has index 1. The smallest containing volume supplies the medium
  in nested solids. Use disjoint or strictly nested volumes. Arbitrary overlaps,
  coincident surfaces and sub-bias geometry are outside the model.
* Transmission mixes direct shading and dielectric transport per interface.
  Base colour tints entry. The Rust tracer uses actual interior distances,
  regardless of the Three thickness hint. A linear attenuation colour C over
  distance D multiplies radiance by C raised per channel to path length / D.
  The camera near plane starts the visible path. An internal reflection starts
  a fresh segment. Testable examples include a clear bubble and an internal
  emitter in tinted glass.
* Metals reflect scene rays with roughness-dependent strength. Local shading
  is approximate. Shadow rays use straight paths with blocker tint and
  attenuation, without bending or Fresnel loss; a directional lamp with
  `shadow.caustics` has its light followed through clear bodies instead, and
  gathered where it falls. A clear body rougher than 0.045 is looked through
  facet by facet. See [clear bodies](clear-bodies.md). The WebGL 2 ray shader
  does the same, but for `shadow.caustics`. There is no spectral dispersion, diffuse global
  illumination, volumetric scattering or RTX dispatch. Above three primitives the CPU uses
  a stackless bounding volume hierarchy (BVH) with exact shape intersections.
  Candidate hits remain in lexical order to preserve equal-distance ties.
* Light is followed through thirteen faces of clear bodies at most, a mirror
  counting for two, and a path worth less than 0.00001 is dropped. Use this for
  small previews and comparisons.
  Work scales with pixels, primitives, lights and ray branches. The synchronous
  call can block the UI. Prefer a worker for expensive scenes and Three.js
  for continuous interaction. The hard limits of 512 KiB per scene, 256 nodes,
  64 materials, 16 lights, 4096 per side and 1,048,576 pixels limit input and
  memory. They do not guarantee a frame time.

## What carries over from DLSS 5

[NVIDIA's research description](https://research.nvidia.com/labs/adlr/DLSS5/)
describes an image-space diffusion model conditioned on the rendered image,
motion, temporal state and art direction. [NVIDIA's developer reply](https://forums.developer.nvidia.com/t/official-dlss-5-neural-rendering-plugin-access-for-unreal-engine-5-8-2/382731)
reported restricted SDK access in November 2026. This project implements a
portable way to produce and consume frame data and a deterministic filter.
It contains no NVIDIA SDK, trained model, neural appearance synthesis, frame
generation, super resolution or vendor-specific inference.

* `Renderer::guides()` exposes unfiltered scene-linear RGB, primary camera Z,
  surface ID, current-to-previous XY displacement in pixels and the previous
  camera Z predicted from the same material point. Buffers are row-major
  from top left. Positive XY means right and down. Background depth and
  ID are zero. IDs are one-based lexical slots in the visible node list.
  Linear colour can exceed 1. The displayed bytes are clamped sRGB RGBA8.
* [History](../crates/optics/src/temporal.rs) reprojects, tests surface ID and
  depth, samples surviving taps and clamps history to the current local colour
  range. It accepts a per-pixel mask. The built-in renderer excludes glass
  and metal because first-hit motion cannot describe a secondary ray path.
  Keep a separate renderer per view. Pass `reset` on cuts, teleports and ID
  reuse. Size, visibility, shape kind, material and lighting changes invalidate
  history automatically. The default weight is zero. The renderer caps it at
  0.95. The filter keeps the original resolution.
* For scientific comparisons use the unfiltered data. Keep any future learned
  presentation stage separate from solver state, measurements, agent memory,
  UI and labels. A future accelerator would require an explicit mapping to
  the target runtime, licences and validation on supported hardware.

## Checks

```sh
cargo test --locked -p this-3d-optics
cargo test --locked --manifest-path crates/leptos/Cargo.toml
npm --prefix web test
npm --prefix web run test:browser
npm --prefix web run optics:offline
bash crates/leptos/smoke.sh
```

Browser checks need Chromium. The Leptos fixture also needs the matching
wasm-bindgen CLI. [Setup instructions](../crates/leptos/README.md) include
the pinned version. The JS runtime fingerprint changes with the new source.
Replay existing checkpoints with their original producer.
