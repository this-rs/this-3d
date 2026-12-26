# this-3d-leptos

`SceneView` embeds a SceneV2 document in a Leptos 0.8 application. This crate
owns a separate Cargo workspace, like `this-ui`. Adding the view to the client
does not add Leptos or Three.js to the engine's server workspace.

## Using the view

Add `this-3d-leptos` as a path dependency in your client and use its existing
Leptos 0.8 dependency. For a Rust-only view, omit `backend` and `three`.

```rust
use leptos::prelude::*;
use this_3d_leptos::SceneView;

#[component]
fn Preview(source: RwSignal<String>) -> impl IntoView {
    view! { <SceneView source=source width=256u32 height=144u32 label="Preview" /> }
}
```

A `this-ui` client can compose the same view in a section. Supply the callback
from the browser entry point, as in [examples/scene.rs](examples/scene.rs).

```rust
use leptos::prelude::*;
use this_3d_leptos::{Backend, SceneView, ThreeMount};

#[cfg(target_arch = "wasm32")]
pub fn scene(
    source: RwSignal<String>,
    backend: RwSignal<Backend>,
    three: ThreeMount,
) -> AnyView {
    this_ui::section("Optique", view! {
        <SceneView source=source width=256u32 height=144u32
            backend=backend label="Prisme" three=three />
    })
}
```

Set `backend.set(Backend::Three)` or `backend.set(Backend::Rust)` to switch
renderers. Width, height, `samples` and `time` also accept signals: `time`, in seconds, is
the moment that the picture is of, for a document that has `effects` or whose `post` has a
`grain`; a trail goes through where its node was in the pictures before. The host supplies
the JSON string, for example from a scene selected in a `this-rs` app. The
component does not subscribe to a particular data source or register descriptor
types.

### Renderer contract

- **Rust** runs [this-3d-optics](../optics) synchronously in WASM and copies the
  RGBA image to Canvas 2D. Use small previews. The maximum is 1,048,576 pixels,
  with each dimension between 1 and 4096. Use the supported SceneV2 subset
  for switching, for example a perspective camera and a sphere with hex color.
- **RustGpu** is opt-in. Enable `features = ["gpu"]` on the Leptos crate and
  select `Backend::RustGpu` to run a WebGL 2 shader directly from Rust/WASM
  without Three.js. The shader is the law of the tracer: it draws what the CPU path
  draws, to a byte ([same picture](../../docs/same-picture.md#by-the-law-of-rays)), but
  for `shadow.caustics`, which it refuses. It retains the frame and redraws up to four
  affected bands when safe. After context restoration it redraws the
  latest valid scene. Errors appear in the view status.
- **Three** calls a synchronous JavaScript function
  `(canvas, jsonString, width, height) => dispose`. Choose the [raster adapter](three.js)
  for Three.js materials at pixel ratio 1 or the [optical adapter](three-optics.js)
  for matching glass and reflections. The raster adapter follows light through clear
  bodies like the Rust view, unless `createThreeMount({light: 'screen'})` asks for
  Three's own, cheaper way. A bundler or the
  [example import map](examples/scene.html) resolves the modules. No
  JavaScript renderer is loaded by the Rust-only view.
- Synchronous signal writes are coalesced by the effect. Identical JSON,
  size, sample count, assets and backend skip rendering. A change to one of these
  inputs releases the previous adapter mount. The Rust view retains its
  Canvas 2D context and the tracer's colour buffer between updates. The optical
  Three adapter reuses its WebGL display across synchronous remounts on the
  same canvas and frees it at the next microtask if left unmounted. A backend
  switch replaces the canvas. Unmounting releases the view.
  An invalid document or failed mount clears the frame and displays an error as
  text. A custom mount that throws must free resources it allocated.
- Native SSR emits a labeled placeholder without embedding the scene JSON.
  The included browser example uses client-side mounting (CSR).

## Bodies by reference

A document whose nodes show an `asset` has none of its points. The host brings the GLBs
that its cooker wrote ([mesh authoring](../../docs/mesh-authoring.md)), each with the
SHA-256 that it approved, and the three backends draw them:

```rust
use this_3d_leptos::{Assets, SceneView, StaticAsset};

let first = Assets::new(&[StaticAsset { id: "figure", sha256: approved, glb: &bytes }])?;
let assets = RwSignal::new(first);
view! { <SceneView source=source assets=assets width=480u32 height=300u32 label="Figure" /> }
// Another revision, for the same document: only what changed is decoded.
assets.set(assets.get_untracked().revised(&[StaticAsset { id: "figure", sha256: next, glb: &edited }])?);
```

- They are verified and decoded where `Assets` is made, off the way of the view, or refused
  there with a reason. A clone shares them, and an equal catalogue draws nothing again.
- A mount of Three cannot wait for its loader. The page decodes the catalogue first,
  `createThreeMount({assets: () => prepared})` with `prepared = await
  prepareSceneAssets(catalog)`, then sets the signal. The view tells the mount which digests
  it draws: one that the page has not decoded is an error, never another revision.
- `examples/assets.html` shows three nodes and two revisions of one figure.
  `examples/assets.html?witness` draws the scenes of [the same
  picture](../../docs/same-picture.md#bodies-by-reference) by each backend: the browser check
  holds them to what the native tracer stored, and a revision of a body to all three; then
  [a figure of 200,832 triangles](../../docs/detailed-figure.md) in six assets, each backend
  to the others.
- The [optical adapter](three-optics.js) and `traceScene` take no assets.

## A lattice as it moves

With `features = ["lattice"]` the crate has `<LatticeView>`: ropes, sheets and
cloth of [this-3d-lattice](../lattice), drawn by WebGL 2 straight from Rust. No
Three.js, and no document to write and read again for each frame.

```rust
use leptos::prelude::*;
use this_3d_lattice::{Input, Lattice, Skin};
use this_3d_leptos::{Eye, LatticeView};

let surface = RwSignal::new(skin.surface().clone());
view! { <LatticeView surface=surface eye=Eye::default() width=640u32 height=360u32
    color=[0.85, 0.27, 0.18] label="Flag" /> }
// Before each frame:
lattice.step(&Input::default())?;
skin.follow(&lattice)?;
surface.set(skin.surface().clone());
```

- Writes in between are drawn once, at the last. The vertices are sent each
  time, the triangles when they change. After a lost context the last frame is
  drawn again.
- `eye` is where one looks from, at what and how wide. The canvas lets the page
  through where there is nothing.
- `examples/lattice.html` is a flag in the wind that tears.
  `examples/lattice.html?witness` draws three moments of it by this view, by
  Three.js and by the tracer of `../optics`, and counts the pixels each covers:
  the browser check wants the same ones.

See [what is drawn, and how](../../docs/lattice-drawing.md).

## A film as it runs

`examples/liquid.html` runs a [film down a tray](../../docs/native-liquids.md) in
Rust, in the page: a slider for the time, one for the eye, and a button for each
renderer. The film of each moment is handed to a `SceneView` as a document, like any
other scene:

```rust
let volume = film_volume(field, 1e-6, true)?.expect("wet somewhere");
source.set(document_with(volume.node("film", tray::SLOPE, [0.; 3], Some("liquid"))?));
```

- The Rust view follows the light through the film and gathers it on the tray under
  the lamp. `mountThree`, the raster adapter, does the same. See
  [clear bodies](../../docs/clear-bodies.md).
- `Backend::RustGpu` refuses `shadow.caustics`, which this document asks for.
- `examples/liquid.html?witness` runs the same tray in JavaScript beside it. The
  browser check wants the same document, character for character, and the same
  picture by both renderers, to a few bytes away from the edges.

## Switch without changing optical rendering

The optical adapter builds the Three.js scene, captures its live camera, lights,
geometry and materials, then traces that snapshot with Rust. It displays
the newly computed RGBA frame through WebGL 2. Both optical paths
support one sample per pixel (default) or four spatial samples per pixel
(`samples=4u32`), with no temporal history and the same physical dimensions.
The four-sample option passes `4` as a fifth argument to the mount callback, and the
moment as a sixth.
Custom adapters must honor the requested count or throw if unsupported.
The Rust view reuses pixels outside the region affected by a change when
the tracer can prove they are unchanged. The Three fixture recomputes its
whole frame. Both paths share a CPU tracer. The separate raster adapter works from
pictures of the scene: [clear bodies](../../docs/clear-bodies.md) says where its
colours are the tracer's and where they are not.

Expose `traceScene` as in [examples/scene.rs](examples/scene.rs) from the
Leptos app. Use `this-3d-optics` as a direct path dependency in that client.
The trace function reuses the WASM application, with no second binary to load.
Pass the generated callback as the `three` prop.

```js
import init, {mount, traceScene} from '../target/browser/scene.js';
import {createThreeOpticsMount} from '../three-optics.js';

await init();
// The example's last two arguments configure its Step button and demo size.
const unmount = mount(root, JSON.stringify(doc), createThreeOpticsMount(traceScene),
  JSON.stringify(moved), false);
```

The [optical subset](../../docs/hybrid-optics.md) applies to both paths. A
failed capture or unsupported scene surfaces as a view error. The host can
choose the raster adapter explicitly for a wider set of primitives.

## Run the fixture

Run these commands from the repository root with a stable Rust toolchain and
Node installed. The CLI version below matches this crate's lockfile.

```sh
cargo test --locked --manifest-path crates/leptos/Cargo.toml
rustup target add wasm32-unknown-unknown
cargo install wasm-bindgen-cli --version 0.2.130 --locked
npm ci --prefix web
web/node_modules/.bin/playwright-core install chromium
bash crates/leptos/smoke.sh
```

Alternatively, set `CHROME_PATH` to an installed Chrome executable. The smoke
script builds the WASM fixture and serves only its local files through
Playwright request interception. It compares every RGBA byte read from Canvas 2D
and the WebGL framebuffer for a glass sphere at index 2.11, at 160 × 120 and
200 × 120. It also checks resize, invalid input, recovery, switching and disposal
with both adapters. To inspect it manually after building, serve the repository
root over local HTTP and open `/crates/leptos/examples/scene.html`. Append
`?mode=raster` to try conventional Three.js rasterization at one sample.
Append `?mode=demo` for the [striped lens](../../web/examples/optics/scene.json)
at 600 × 400 with four samples. The smoke script builds the release WASM
application with the optional `gpu` and `lattice` features. Use Step to move the lens, Repeat to issue an unchanged update
and 1× / 4× to switch the spatial sampling count. Compare the direct and
optical paths with the same resolution, sample count and signal sequence.
Results for these CPU paths do not measure throughput for GPU ray tracing
or rasterization.

## Compare the two CPU and two GPU paths

In `?mode=demo`, choose **Run benchmark**. This resets the scene to its
initial resolution and sampling settings. Keep the tab visible. The table
reports elapsed milliseconds including pixel readback for eight lens moves
per path, after warm-up. It also shows the largest number of different
pixels observed in one frame for each comparison.

- CPU compares the direct Rust view against Three scene capture, a full
  Rust CPU trace and WebGL presentation.
- The GPU rows verify pixels with the same analytic ray shader, not equivalent
  UI latency. Each host tells it where things are by its own arithmetic: a pixel
  in ten thousand may be on the other side of an edge. Rust uses the visible Step control; Three draws directly to a
  detached canvas. Do not rank the live UIs using those two timings. For the
  actual paired controls, use the [live optics diagnostic](../../web/examples/optics/README.md#measure-the-live-paired-gpu-controls).
  The conventional Three.js material in `?mode=raster` is a different method.

Each pair has its own reference. The benchmark makes no CPU-to-GPU
pixel equivalence claim. Results depend on the scene, WebGL driver, machine
and browser. The CI browser uses SwiftShader software rendering.
After building the example with the smoke script, run
`node web/scripts/leptos-offline.mjs` from the repository root to bundle
the demo and benchmark as `web/build/Leptos.html`.
