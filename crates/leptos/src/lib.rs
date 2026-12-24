//! A reactive SceneV2 view. The host chooses a rendering backend and owns Three.js.
//! Native builds can render the accessible fallback without instantiating a browser.

use leptos::prelude::*;

#[cfg(target_arch = "wasm32")]
mod canvas;
#[cfg(all(target_arch = "wasm32", feature = "gpu"))]
mod gpu;
#[cfg(feature = "lattice")]
mod lattice;

#[cfg(feature = "lattice")]
pub use lattice::{Eye, LatticeView};

/// Select the renderer without changing the source document.
#[derive(Clone, Copy, Default, PartialEq, Eq, Debug)]
pub enum Backend {
    /// Trace the supported SceneV2 subset directly in Rust, then paint RGBA8 pixels.
    #[default]
    Rust,
    /// Run the analytical WebGL 2 shader directly from Rust/WASM.
    #[cfg(feature = "gpu")]
    RustGpu,
    /// Hand off to a host-provided synchronous JavaScript mount function.
    Three,
}

/// `(canvas, sceneJson, width, height) => dispose`. Use `three.js` for
/// rasterization or `three-optics.js` for a shared Rust kernel and a WebGL display.
/// Four-sample rendering passes the sample count as a fifth argument, and a view of
/// another moment than zero its time, in seconds, as a sixth.
#[cfg(target_arch = "wasm32")]
pub type ThreeMount = js_sys::Function;

/// Server rendering never invokes a client callback.
#[cfg(not(target_arch = "wasm32"))]
pub enum ThreeMount {}

/// Display one versioned SceneV2 JSON string. Width and height are physical pixels.
/// Set `samples` to 1 (default) or 4 for spatial antialiasing. `time` is the moment
/// that the view is of, in seconds: a grain changes with it, and most effects. Repeated inputs
/// preserve the last frame. An error clears it and shows a message instead.
///
/// ```
/// use leptos::prelude::*;
/// use this_3d_leptos::{Backend, SceneView};
/// # let owner = Owner::new(); owner.set();
/// let source = RwSignal::new(r#"{"version":"2","nodes":[{"id":"ball","primitive":{"kind":"sphere"}}]}"#.to_string());
/// let backend = RwSignal::new(Backend::Rust);
/// let scene = view! { <SceneView source=source width=256u32 height=144u32 backend=backend label="Ball" /> };
/// ```
#[component]
pub fn SceneView(
    #[prop(into)] source: Signal<String>,
    #[prop(into)] width: Signal<u32>,
    #[prop(into)] height: Signal<u32>,
    #[prop(optional, into)] backend: Signal<Backend>,
    #[prop(default = Signal::from(1u32), into)] samples: Signal<u32>,
    #[prop(default = Signal::from(0f64), into)] time: Signal<f64>,
    #[prop(optional)] three: Option<ThreeMount>,
    #[prop(default = "Vue 3D".to_owned(), into)] label: String,
) -> impl IntoView {
    let host = NodeRef::<leptos::html::Div>::new();
    let status = RwSignal::new(Some(label.clone()));

    #[cfg(target_arch = "wasm32")]
    canvas::bind(
        host,
        status,
        source,
        (width, height),
        (samples, time),
        backend,
        three,
    );
    #[cfg(not(target_arch = "wasm32"))]
    let _ = (source, width, height, samples, time, backend, three);

    view! {
        <div class="vw-scene3d">
            <div node_ref=host role="img" aria-label=label></div>
            <div role="status">{move || status.get()}</div>
        </div>
    }
}
