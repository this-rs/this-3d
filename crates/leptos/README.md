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
renderers. Width and height also accept signals. The host supplies the JSON
string, for example from a scene selected in a `this-rs` app. The component
does not subscribe to a particular data source or register descriptor types.

### Renderer contract

- **Rust** runs [this-3d-optics](../optics) synchronously in WASM and copies the
  RGBA image to Canvas 2D. Use small previews. The maximum is 1,048,576 pixels,
  with each dimension between 1 and 4096. Use the supported SceneV2 subset
  for switching, for example a perspective camera and a sphere with hex color.
- **Three** calls a synchronous JavaScript function
  `(canvas, jsonString, width, height) => dispose`. The [adapter](three.js)
  uses `@this-rs/3d/scene-v2` and `three` from the web package and renders one
  frame at pixel ratio 1. A bundler or the [example import map](examples/scene.html)
  resolves the modules. Asynchronous catalog assets need a separate host
  integration. No JavaScript renderer is loaded by the Rust-only view.
- Changes to source, dimensions or backend release the previous mount. Reusing
  a canvas within one backend preserves the context type. A backend switch
  creates a new canvas. The component also disposes the mount on unmount.
  An invalid document or failed mount clears the frame and displays an error as
  text. A custom mount that throws must free resources it allocated.
- Native SSR emits a labeled placeholder without embedding the scene JSON.
  The included browser example uses client-side mounting (CSR).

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
Playwright request interception. It checks Rust pixels, WebGL context creation,
resize, invalid input, recovery, switching and disposal. To inspect it manually
after building, serve the repository root over local HTTP and open
`/crates/leptos/examples/scene.html`.
