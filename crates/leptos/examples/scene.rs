#![cfg(target_arch = "wasm32")]
use leptos::{mount::mount_to, prelude::*};
use this_3d_leptos::{Backend, SceneView};
use wasm_bindgen::prelude::*;

mod assets;
#[cfg(feature = "lattice")]
mod lattice;
mod liquid;
#[cfg(feature = "gpu")]
mod terrain;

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

/// One word per pixel for surface IDs followed by the corresponding f32 depth bits.
#[wasm_bindgen(js_name = primarySurfaces)]
pub fn primary_surfaces(json: &str, width: u32, height: u32) -> Result<Vec<u32>, JsError> {
    this_3d_optics::primary_surfaces(json, width, height).map_err(|why| JsError::new(&why))
}

/// Retain a real SceneView for the comparison page. JS free() unmounts it.
#[cfg(feature = "gpu")]
#[wasm_bindgen]
pub struct OpticsView {
    _owner: leptos::mount::UnmountHandle<<AnyView as Render>::State>,
    source: ArcRwSignal<String>,
    width: ArcRwSignal<u32>,
    height: ArcRwSignal<u32>,
    samples: Option<ArcRwSignal<u32>>,
    time: ArcRwSignal<f64>,
}

#[cfg(feature = "gpu")]
#[wasm_bindgen]
impl OpticsView {
    /// `time` is the moment that the picture is of, in seconds, zero unless it is told.
    #[wasm_bindgen(constructor)]
    #[expect(
        clippy::too_many_arguments,
        reason = "what a view is told, one by one, from JavaScript"
    )]
    pub fn new(
        host: web_sys::HtmlElement,
        json: String,
        width: u32,
        height: u32,
        samples: u32,
        raster: bool,
        three: js_sys::Function,
        time: Option<f64>,
    ) -> Self {
        let backend = if raster {
            Backend::Three
        } else {
            Backend::RustGpu
        };
        let source = ArcRwSignal::new(json);
        let width = ArcRwSignal::new(width);
        let height = ArcRwSignal::new(height);
        let samples = ArcRwSignal::new(if raster { 1 } else { samples });
        let time = ArcRwSignal::new(time.unwrap_or(0.));
        let owner = mount_to(host, {
            let source = source.clone();
            let width = width.clone();
            let height = height.clone();
            let samples = samples.clone();
            let time = time.clone();
            move || {
                view! {
                    <SceneView source=source width=width height=height samples=samples time=time
                        backend=backend three=three />
                }
                .into_any()
            }
        });
        Self {
            _owner: owner,
            source,
            width,
            height,
            samples: (!raster).then_some(samples),
            time,
        }
    }

    /// SceneView coalesces these writes. Read its canvas in the next browser task.
    pub fn update(&self, json: String, width: u32, height: u32, samples: u32, time: Option<f64>) {
        self.source.set(json);
        self.width.set(width);
        self.height.set(height);
        if let Some(signal) = &self.samples {
            signal.set(samples);
        }
        self.time.set(time.unwrap_or(0.));
    }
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
