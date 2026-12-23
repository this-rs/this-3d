//! A film that Rust runs down a tray and hands to a `SceneView`, frame by frame, as the document that its JavaScript twin
//! writes. The view draws it by the tracer or by Three.
use leptos::{mount::mount_to, prelude::*};
use this_3d_json::Value;
use this_3d_lattice::Network;
use this_3d_leptos::{Backend, SceneView};
use this_3d_liquid::scene::{Field, Liquid, film_volume};
use this_3d_liquid::thin_film::State as Film;
use this_3d_liquid::tray::{self, Tray};
use wasm_bindgen::prelude::*;
use web_sys::HtmlElement;

#[wasm_bindgen]
pub struct TrayView {
    _owner: leptos::mount::UnmountHandle<<AnyView as Render>::State>,
    tray: Tray,
    network: Network,
    source: ArcRwSignal<String>,
    backend: ArcRwSignal<Backend>,
}
fn why(error: impl std::fmt::Display) -> JsError {
    JsError::new(&error.to_string())
}

#[wasm_bindgen]
impl TrayView {
    /// A tray tilted by ten degrees and fed along its upper edge, still dry; or, `flooded`, level, 2 mm deep and not fed. `stage`
    /// is the document around the film. `three` is what the view mounts when it is told to draw by Three.
    #[wasm_bindgen(constructor)]
    pub fn new(
        host: HtmlElement,
        stage: String,
        flooded: bool,
        width: u32,
        height: u32,
        three: js_sys::Function,
    ) -> Result<TrayView, JsError> {
        let tray = if flooded {
            Tray {
                gravity: 0.,
                inflow: 0.,
                thickness: 2e-3,
                ..Tray::default()
            }
        } else {
            Tray::default()
        };
        let network = tray.network("page").map_err(why)?;
        let source = ArcRwSignal::new(stage);
        let backend = ArcRwSignal::new(Backend::Rust);
        let owner = mount_to(host, {
            let (source, backend) = (source.clone(), backend.clone());
            move || {
                view! {
                    <SceneView source=source width=width height=height backend=backend three=three label="A film on a tray" />
                }
                .into_any()
            }
        });
        Ok(TrayView {
            _owner: owner,
            tray,
            network,
            source,
            backend,
        })
    }
    /// Runs the tray to `seconds` after it was laid down; from there again, when it is past them.
    pub fn run(&mut self, seconds: f64) -> Result<(), JsError> {
        if self.network.time() > seconds + 1e-9 {
            self.network = self.tray.network("page").map_err(why)?;
        }
        while self.network.time() < seconds - 1e-9 {
            let tick = self.network.tick();
            self.network.advance(tick, &[], 1).map_err(why)?;
        }
        Ok(())
    }
    /// Hands the view the document `stage` with the film in it, if there is any left; and gives it back.
    pub fn show(&self, stage: &str) -> Result<String, JsError> {
        let mut document: Value = serde_json::from_str(stage).map_err(why)?;
        let film = self.network.peek("film").map_err(why)?;
        let film = film.downcast_ref::<Film>().expect("the film of the tray");
        let field = Field {
            nx: self.tray.nx,
            ny: self.tray.ny,
            dx: tray::LENGTH / self.tray.nx as f64,
            dy: tray::WIDTH / self.tray.ny as f64,
            thickness: &film.thickness,
            tick: Some(film.tick),
        };
        if let Some(volume) = film_volume(field, 1e-6, true).map_err(why)? {
            // Tinted: a quarter of the red is left after two millimetres.
            let liquid = Liquid {
                id: "liquid".to_owned(),
                attenuation_color: [0.25, 0.55, 0.9],
                attenuation_distance: 2e-3,
                thickness: 1.5e-3,
                ..Liquid::default()
            };
            let mut node = volume
                .node("c-film", tray::SLOPE, [0.; 3], Some("liquid"))
                .map_err(why)?;
            if let Value::Pairs(told) = &mut node {
                told.push(("castsShadow".to_owned(), Value::Bool(true)));
            }
            for (list, one) in [
                ("nodes", node),
                ("materials", liquid.material().map_err(why)?),
            ] {
                push(&mut document, list, one)?;
            }
        }
        let document = document.json(false);
        self.source.set(document.clone());
        Ok(document)
    }
    /// By Three, or by the tracer.
    pub fn draw(&self, three: bool) {
        self.backend
            .set(if three { Backend::Three } else { Backend::Rust });
    }
    /// Where the liquid is, in m³: on the tray, in the coupon, gone, come in; and what is unaccounted for.
    pub fn balance(&self) -> Result<Vec<f64>, JsError> {
        let told = self.tray.balance(&self.network).map_err(why)?;
        Ok(vec![
            told.contained,
            told.absorbed,
            told.exited,
            told.entered,
            told.error,
        ])
    }
}
fn push(document: &mut Value, list: &str, one: Value) -> Result<(), JsError> {
    if let Value::Pairs(pairs) = document
        && let Some((_, Value::List(list))) = pairs.iter_mut().find(|(name, _)| name == list)
    {
        list.push(one);
        return Ok(());
    }
    Err(JsError::new(&format!("the document has no list of {list}")))
}
