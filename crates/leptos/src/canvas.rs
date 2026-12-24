use super::{Assets, Backend, ThreeMount};
use leptos::prelude::*;
use send_wrapper::SendWrapper;
use std::{cell::Cell, rc::Rc};
use this_3d_optics::{ColorRenderer, PreparedStaticAssets};
use wasm_bindgen::{Clamped, JsCast, JsValue};
use web_sys::{CanvasRenderingContext2d, HtmlCanvasElement, ImageData};

enum Driver {
    Rust(CanvasRenderingContext2d, Box<ColorRenderer>),
    #[cfg(feature = "gpu")]
    RustGpu(Box<crate::gpu::GpuView>),
    Three(Option<js_sys::Function>),
}

impl Driver {
    fn backend(&self) -> Backend {
        match self {
            Self::Rust(..) => Backend::Rust,
            #[cfg(feature = "gpu")]
            Self::RustGpu(..) => Backend::RustGpu,
            Self::Three(..) => Backend::Three,
        }
    }

    fn release_adapter(&mut self) {
        if let Self::Three(dispose) = self
            && let Some(dispose) = dispose.take()
        {
            // A host disposal exception must never prevent removal.
            let _ = dispose.call0(&JsValue::UNDEFINED);
        }
    }
}

// One lease per mounted view. Its owner outlives individual effect executions.
struct View {
    canvas: HtmlCanvasElement,
    driver: Driver,
    json: String,
    size: (u32, u32, u32),
    time: f64,
    assets: Assets,
}

impl View {
    fn new(
        host: &web_sys::HtmlDivElement,
        mode: Backend,
        status: RwSignal<Option<String>>,
    ) -> Result<Self, String> {
        #[cfg(not(feature = "gpu"))]
        let _ = status;
        let canvas = host
            .owner_document()
            .ok_or("Document indisponible.")?
            .create_element("canvas")
            .map_err(message)?
            .dyn_into::<HtmlCanvasElement>()
            .map_err(|_| "Canvas indisponible.")?;
        let driver = match mode {
            Backend::Three => Driver::Three(None),
            #[cfg(feature = "gpu")]
            Backend::RustGpu => {
                let mut gpu = Box::new(crate::gpu::GpuView::new(&canvas)?);
                gpu.on_restore(move |result| {
                    status.try_set(result.err());
                });
                Driver::RustGpu(gpu)
            }
            Backend::Rust => {
                let context = canvas
                    .get_context("2d")
                    .map_err(message)?
                    .ok_or("Contexte 2D indisponible.")?
                    .dyn_into::<CanvasRenderingContext2d>()
                    .map_err(|_| "Contexte 2D incompatible.")?;
                Driver::Rust(context, Box::default())
            }
        };
        host.append_child(&canvas).map_err(message)?;
        Ok(Self {
            canvas,
            driver,
            json: String::new(),
            size: (0, 0, 0),
            time: 0.,
            assets: Assets::default(),
        })
    }

    fn update(
        &mut self,
        source: Signal<String>,
        (width, height, samples): (u32, u32, u32),
        time: f64,
        assets: Assets,
        three: Option<&ThreeMount>,
    ) -> Result<bool, String> {
        let changed = source.with(|json| {
            if *json == self.json {
                return false;
            }
            // Reuse the backing allocation and release the signal lock
            // before calling a potentially re-entrant host adapter.
            self.json.clone_from(json);
            true
        });
        if !time.is_finite() {
            return Err("Le temps de la vue n'est pas un nombre.".into());
        }
        if !changed
            && self.size == (width, height, samples)
            && self.time == time
            && self.assets == assets
        {
            return Ok(false);
        }
        self.driver.release_adapter();
        // Assigning either canvas dimension clears the backing store.
        if self.size.0 != width {
            self.canvas.set_width(width);
        }
        if self.size.1 != height {
            self.canvas.set_height(height);
        }
        self.size = (width, height, samples);
        self.time = time;
        self.assets = assets;
        let assets = &self.assets.0;
        match &mut self.driver {
            #[cfg(feature = "gpu")]
            Driver::RustGpu(gpu) => {
                gpu.render(&self.json, (width, height, samples), time, assets)?;
            }
            Driver::Rust(ctx, renderer) => {
                renderer.set_time(time)?;
                let pixels =
                    renderer.render_with_assets(&self.json, width, height, samples, assets)?;
                // Borrow the current WASM buffer only through putImageData.
                // A cached view would become detached on WASM memory growth.
                let data =
                    ImageData::new_with_u8_clamped_array_and_sh(Clamped(pixels), width, height)
                        .map_err(message)?;
                ctx.put_image_data(&data, 0., 0.).map_err(message)?;
            }
            Driver::Three(dispose) => {
                *dispose = Some(mount_three(
                    three,
                    &self.canvas,
                    &self.json,
                    self.size,
                    time,
                    assets,
                )?);
            }
        }
        Ok(true)
    }
}

impl Drop for View {
    fn drop(&mut self) {
        self.driver.release_adapter();
        self.canvas.remove();
    }
}

pub(crate) fn bind(
    host: NodeRef<leptos::html::Div>,
    status: RwSignal<Option<String>>,
    source: Signal<String>,
    (width, height): (Signal<u32>, Signal<u32>),
    (samples, time): (Signal<u32>, Signal<f64>),
    assets: Signal<Assets>,
    backend: Signal<Backend>,
    three: Option<ThreeMount>,
) {
    let active = Rc::new(Cell::new(None::<View>));
    let lease = SendWrapper::new(active.clone());
    on_cleanup(move || drop(lease.take().take()));

    // Leptos schedules one effect for synchronous signal writes. Read their
    // latest values together, then skip an unchanged input before tracing.
    Effect::new(move |_| {
        let Some(host) = host.get() else {
            active.take();
            return;
        };
        let (w, h, mode) = (width.get(), height.get(), backend.get());
        if !(1..=4096).contains(&w)
            || !(1..=4096).contains(&h)
            || (mode != Backend::Three && w * h > 1_048_576)
        {
            active.take();
            status.set(Some("Dimensions de la vue hors limites.".into()));
            return;
        }
        let n = samples.get();
        if !matches!(n, 1 | 4) {
            active.take();
            status.set(Some("Choisissez 1 ou 4 échantillons par pixel.".into()));
            return;
        }
        let current = active.take().filter(|v| v.driver.backend() == mode);
        let result = current
            .map_or_else(|| View::new(&host, mode, status), Ok)
            .and_then(|mut view| {
                let size = (w, h, n);
                let changed =
                    view.update(source, size, time.get(), assets.get(), three.as_ref())?;
                Ok((view, changed))
            });
        match result {
            Ok((view, changed)) => {
                active.set(Some(view));
                if changed && status.with_untracked(Option::is_some) {
                    status.set(None);
                }
            }
            Err(error) => status.set(Some(error)),
        }
    });
}

fn mount_three(
    three: Option<&ThreeMount>,
    canvas: &HtmlCanvasElement,
    json: &str,
    (width, height, samples): (u32, u32, u32),
    time: f64,
    assets: &PreparedStaticAssets,
) -> Result<js_sys::Function, String> {
    let mount = three.ok_or("Adaptateur Three.js manquant.")?;
    let json = JsValue::from_str(json);
    // What is left at its default is left out.
    let told = js_sys::Array::of4(canvas, &json, &width.into(), &height.into());
    let digests = js_sys::Object::new();
    for (id, digest) in assets.revisions() {
        let digest: String = digest.iter().map(|byte| format!("{byte:02x}")).collect();
        js_sys::Reflect::set(&digests, &id.into(), &digest.into()).map_err(message)?;
    }
    let shows = assets.revisions().next().is_some();
    if samples != 1 || time != 0. || shows {
        told.push(&samples.into());
    }
    if time != 0. || shows {
        told.push(&time.into());
    }
    if shows {
        told.push(&digests);
    }
    mount
        .apply(&JsValue::UNDEFINED, &told)
        .map_err(message)?
        .dyn_into::<js_sys::Function>()
        .map_err(|_| "Three.js doit fournir une fonction de libération.".into())
}

fn message(value: JsValue) -> String {
    if let Some(error) = value.dyn_ref::<js_sys::Error>() {
        error.message().into()
    } else {
        value
            .as_string()
            .unwrap_or_else(|| "Échec du rendu 3D.".into())
    }
}
