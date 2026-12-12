#![cfg(target_arch = "wasm32")]
use leptos::{mount::mount_to, prelude::*};
use this_3d_leptos::{Backend, SceneView};
use wasm_bindgen::prelude::*;

/// Expose the same kernel that SceneView uses for its direct Rust backend.
#[wasm_bindgen(js_name = traceScene)]
pub fn trace_scene(json: &str, width: u32, height: u32) -> Result<Vec<u8>, JsError> {
    this_3d_optics::render_json(json, width, height).map_err(|why| JsError::new(&why))
}

/// Return a one-shot unmount function, so the page can test ownership explicitly.
#[wasm_bindgen]
pub fn mount(root: web_sys::HtmlElement, json: String, three: js_sys::Function) -> JsValue {
    let owner = mount_to(root, move || {
        let source = RwSignal::new(json.clone());
        let backend = RwSignal::new(Backend::Rust);
        let width = RwSignal::new(160u32);
        view! {
            <button on:click=move |_| backend.set(Backend::Rust)>"Rust"</button>
            <button on:click=move |_| backend.set(Backend::Three)>"Three"</button>
            <button on:click=move |_| width.set(200)>"Resize"</button>
            <button on:click=move |_| source.set("{}".to_string())>"Invalid"</button>
            <button on:click=move |_| source.set(json.clone())>"Reset"</button>
            <SceneView source=source width=width height=120u32 backend=backend
                label="Glass sphere" three=three />
        }
    });
    Closure::once_into_js(move || drop(owner))
}
