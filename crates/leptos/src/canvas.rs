use super::{Backend, ThreeMount};
use leptos::prelude::*;
use send_wrapper::SendWrapper;
use wasm_bindgen::{Clamped, JsCast, JsValue};
use web_sys::{CanvasRenderingContext2d, HtmlCanvasElement, ImageData};

type Frame = (Backend, HtmlCanvasElement);

pub(crate) fn bind(
    host: NodeRef<leptos::html::Div>,
    status: RwSignal<Option<String>>,
    source: Signal<String>,
    width: Signal<u32>,
    height: Signal<u32>,
    backend: Signal<Backend>,
    three: Option<ThreeMount>,
) {
    // Cleanup runs before the next effect or when the component's owner is disposed.
    // Reuse a canvas within one backend to avoid allocating WebGL contexts on edits.
    Effect::new(move |last: Option<Option<Frame>>| {
        let host = host.get()?;
        let (w, h, mode) = (width.get(), height.get(), backend.get());
        let json = source.get();
        let canvas = match last.flatten() {
            Some((prior, canvas)) if prior == mode => Some(canvas),
            _ => None,
        };
        let result = mount(&host, canvas, mode, &json, w, h, three.as_ref());
        match result {
            Ok(canvas) => {
                status.set(None);
                Some((mode, canvas))
            }
            Err(error) => {
                status.set(Some(error));
                None
            }
        }
    });
}

fn mount(
    host: &web_sys::HtmlDivElement,
    canvas: Option<HtmlCanvasElement>,
    mode: Backend,
    json: &str,
    width: u32,
    height: u32,
    three: Option<&ThreeMount>,
) -> Result<HtmlCanvasElement, String> {
    if !(1..=4096).contains(&width)
        || !(1..=4096).contains(&height)
        || (mode == Backend::Rust && width * height > 1_048_576)
    {
        return Err("Dimensions de la vue hors limites.".into());
    }
    let canvas = match canvas {
        Some(canvas) => canvas,
        None => host
            .owner_document()
            .ok_or("Document indisponible.")?
            .create_element("canvas")
            .map_err(message)?
            .dyn_into::<HtmlCanvasElement>()
            .map_err(|_| "Canvas indisponible.")?,
    };
    canvas.set_width(width);
    canvas.set_height(height);
    host.append_child(&canvas).map_err(message)?;
    let painted = match mode {
        Backend::Rust => paint(&canvas, json, width, height).map(|()| None),
        Backend::Three => mount_three(three, &canvas, json, width, height).map(Some),
    };
    let dispose = painted.inspect_err(|_| canvas.remove())?;
    // The local Leptos owner and DOM objects all live on the same WASM thread.
    let lease = SendWrapper::new((canvas.clone(), dispose));
    on_cleanup(move || {
        let (canvas, dispose) = lease.take();
        if let Some(dispose) = dispose {
            // A host disposal exception must never prevent removal.
            let _ = dispose.call0(&JsValue::UNDEFINED);
        }
        canvas.remove();
    });
    Ok(canvas)
}

fn paint(canvas: &HtmlCanvasElement, json: &str, width: u32, height: u32) -> Result<(), String> {
    let pixels = this_3d_optics::render_json(json, width, height)?;
    let data = ImageData::new_with_u8_clamped_array_and_sh(Clamped(&pixels), width, height)
        .map_err(message)?;
    let ctx = canvas
        .get_context("2d")
        .map_err(message)?
        .ok_or("Contexte 2D indisponible.")?
        .dyn_into::<CanvasRenderingContext2d>()
        .map_err(|_| "Contexte 2D incompatible.")?;
    ctx.put_image_data(&data, 0., 0.).map_err(message)
}

fn mount_three(
    three: Option<&ThreeMount>,
    canvas: &HtmlCanvasElement,
    json: &str,
    width: u32,
    height: u32,
) -> Result<js_sys::Function, String> {
    let mount = three.ok_or("Adaptateur Three.js manquant.")?;
    mount
        .call4(
            &JsValue::UNDEFINED,
            canvas,
            &json.into(),
            &width.into(),
            &height.into(),
        )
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
