#![cfg(target_arch = "wasm32")]
use leptos::{mount::mount_to, prelude::*};
use this_3d_leptos::{Backend, SceneView};
use wasm_bindgen::prelude::*;

/// Expose the same kernel that SceneView uses for its direct Rust backend.
#[wasm_bindgen(js_name = traceScene)]
pub fn trace_scene(
    json: &str,
    width: u32,
    height: u32,
    samples: Option<u32>,
) -> Result<Vec<u8>, JsError> {
    this_3d_optics::render_json_with_samples(json, width, height, samples.unwrap_or(1))
        .map_err(|why| JsError::new(&why))
}

/// Return a one-shot unmount function, so the page can test ownership explicitly.
#[wasm_bindgen]
pub fn mount(
    root: web_sys::HtmlElement,
    json: String,
    three: js_sys::Function,
    moved: String,
    demo: bool,
) -> JsValue {
    let owner = mount_to(root, move || {
        let source = RwSignal::new(json.clone());
        let backend = RwSignal::new(Backend::Rust);
        let width = RwSignal::new(if demo { 600u32 } else { 160 });
        let height = if demo { 400u32 } else { 120 };
        let samples = RwSignal::new(if demo { 4u32 } else { 1 });
        let home = json.clone();
        let step = move |_| {
            source.update(|s| {
                let next = if *s == home { &moved } else { &home };
                s.clone_from(next);
            })
        };
        #[cfg(feature = "gpu")]
        let gpu = view! {
            <button id="gpu" aria-pressed=move || (backend.get() == Backend::RustGpu).to_string() on:click=move |_| backend.set(Backend::RustGpu)>"Rust GPU"</button>
        };
        #[cfg(not(feature = "gpu"))]
        let gpu = ();
        view! {
            <button aria-pressed=move || (backend.get() == Backend::Rust).to_string() on:click=move |_| backend.set(Backend::Rust)>"Rust"</button>
            {gpu}
            <button aria-pressed=move || (backend.get() == Backend::Three).to_string() on:click=move |_| backend.set(Backend::Three)>"Three"</button>
            <button on:click=move |_| width.set(if demo { 720 } else { 200 })>"Resize"</button>
            <button id="fine" aria-pressed=move || (samples.get() == 4).to_string() on:click=move |_| samples.update(|n| *n = if *n == 1 {4} else {1})>"1× / 4×"</button>
            <button id="step" on:click=step>"Step"</button>
            <button id="repeat" on:click=move |_| source.set(source.get_untracked())>"Repeat"</button>
            <button on:click=move |_| source.set("{}".to_string())>"Invalid"</button>
            <button on:click=move |_| source.set(json.clone())>"Reset"</button>
            <SceneView source=source width=width height=height samples=samples backend=backend
                label="Glass sphere" three=three />
        }
    });
    Closure::once_into_js(move || drop(owner))
}
