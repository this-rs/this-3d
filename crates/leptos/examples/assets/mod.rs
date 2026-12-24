//! Bodies that a document has by reference: one catalogue, that the page approves, and each backend of a `SceneView` draws from
//! it. A revision of an asset is drawn by the same document.
use leptos::{mount::mount_to, prelude::*};
use this_3d_leptos::{Assets, Backend, SceneView, StaticAsset};
use wasm_bindgen::prelude::*;
use web_sys::HtmlElement;

#[wasm_bindgen]
pub struct AssetView {
    _owner: leptos::mount::UnmountHandle<<AnyView as Render>::State>,
    source: ArcRwSignal<String>,
    assets: ArcRwSignal<Assets>,
    backend: ArcRwSignal<Backend>,
    time: ArcRwSignal<f64>,
}

/// A digest from its 64 digits.
fn digest(hex: &str) -> Option<[u8; 32]> {
    let mut bytes = [0; 32];
    for (k, byte) in bytes.iter_mut().enumerate() {
        *byte = u8::from_str_radix(hex.get(2 * k..2 * k + 2)?, 16).ok()?;
    }
    (hex.len() == 64).then_some(bytes)
}

#[wasm_bindgen]
impl AssetView {
    /// `three` is what the view mounts when it is told to draw by Three.
    #[wasm_bindgen(constructor)]
    pub fn new(
        host: HtmlElement,
        json: String,
        width: u32,
        height: u32,
        three: js_sys::Function,
    ) -> Self {
        let source = ArcRwSignal::new(json);
        let assets = ArcRwSignal::new(Assets::default());
        let backend = ArcRwSignal::new(Backend::Rust);
        let time = ArcRwSignal::new(0.);
        let owner = mount_to(host, {
            let (source, assets) = (source.clone(), assets.clone());
            let (backend, time) = (backend.clone(), time.clone());
            move || {
                view! {
                    <SceneView source=source assets=assets width=width height=height backend=backend time=time three=three label="Bodies by reference" />
                }
                .into_any()
            }
        });
        Self {
            _owner: owner,
            source,
            assets,
            backend,
            time,
        }
    }

    /// What the asset nodes show from now on: IDs, the SHA-256 that the page approved, in hexadecimal, and GLBs. Refused, it
    /// changes nothing.
    pub fn admit(
        &self,
        ids: Vec<String>,
        digests: Vec<String>,
        glbs: Vec<js_sys::Uint8Array>,
    ) -> Result<(), JsError> {
        let glbs: Vec<Vec<u8>> = glbs.iter().map(js_sys::Uint8Array::to_vec).collect();
        let records = ids.iter().zip(&digests).zip(&glbs);
        let records = records.map(|((id, hex), glb)| {
            let sha256 = digest(hex).ok_or_else(|| JsError::new("not a SHA-256"))?;
            Ok(StaticAsset { id, sha256, glb })
        });
        let records = records.collect::<Result<Vec<_>, JsError>>()?;
        let next = self.assets.with_untracked(|now| now.revised(&records));
        self.assets.set(next.map_err(|why| JsError::new(&why))?);
        Ok(())
    }

    /// The document that is shown, and the moment that the picture is of, in seconds.
    pub fn show(&self, json: String, time: f64) {
        self.time.set(time);
        self.source.set(json);
    }

    /// By the tracer, by its shader or by Three.
    pub fn draw(&self, way: &str) {
        self.backend.set(match way {
            "three" => Backend::Three,
            #[cfg(feature = "gpu")]
            "gpu" => Backend::RustGpu,
            _ => Backend::Rust,
        });
    }
}
