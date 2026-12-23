//! A lattice stepped, dressed and shown by Rust in a page, for a witness that does the same in JavaScript beside it.
use leptos::{mount::mount_to, prelude::*};
use this_3d_json::Value;
use this_3d_lattice::{Input, Lattice, Skin, SkinOptions, Spec, Surface};
use this_3d_leptos::{Eye, LatticeView};
use wasm_bindgen::prelude::*;
use web_sys::HtmlElement;

#[wasm_bindgen]
pub struct LatticeWitness {
    _owner: leptos::mount::UnmountHandle<<AnyView as Render>::State>,
    lattice: Lattice,
    skin: Skin,
    surface: ArcRwSignal<Surface>,
}
fn why(error: impl std::fmt::Display) -> JsError {
    JsError::new(&error.to_string())
}

#[wasm_bindgen]
impl LatticeWitness {
    /// `spec` and what a step is given are the documents that JavaScript has; `eye` is a place, another, and three numbers.
    #[wasm_bindgen(constructor)]
    pub fn new(
        host: HtmlElement,
        spec: &str,
        thickness: f64,
        eye: &[f64],
        width: u32,
        height: u32,
    ) -> Result<LatticeWitness, JsError> {
        let spec: Value = serde_json::from_str(spec).map_err(why)?;
        let lattice = Lattice::new(Spec::read(&spec).map_err(why)?);
        let mut skin = Skin::new(
            lattice.spec(),
            &SkinOptions {
                thickness: Some(thickness),
                ..SkinOptions::default()
            },
        )
        .map_err(why)?;
        skin.follow(&lattice).map_err(why)?;
        let &[ax, ay, az, bx, by, bz, fov, near, far] = eye else {
            return Err(JsError::new("nine numbers make an eye"));
        };
        let eye = Eye {
            position: [ax, ay, az],
            target: [bx, by, bz],
            fov,
            near,
            far,
        };
        let surface = ArcRwSignal::new(skin.surface().clone());
        let owner = mount_to(host, {
            let surface = surface.clone();
            move || {
                view! {
                    <LatticeView surface=surface eye=eye width=width height=height smooth=false label="Lattice" />
                }
                .into_any()
            }
        });
        Ok(LatticeWitness {
            _owner: owner,
            lattice,
            skin,
            surface,
        })
    }
    /// One tick; what broke in it.
    pub fn step(&mut self, input: &str) -> Result<Vec<u32>, JsError> {
        let input: Value = serde_json::from_str(input).map_err(why)?;
        let input = Input::read(&input).map_err(why)?;
        let broken = self.lattice.step(&input).map_err(why)?;
        Ok(broken.into_iter().map(|l| l as u32).collect())
    }
    /// Hand the view what the lattice now looks like. Whether its triangles are others.
    pub fn show(&mut self) -> Result<bool, JsError> {
        let others = self.skin.follow(&self.lattice).map_err(why)?;
        self.surface.set(self.skin.surface().clone());
        Ok(others)
    }
    pub fn positions(&self) -> Vec<f64> {
        self.lattice.positions().to_vec()
    }
    pub fn vertices(&self) -> Vec<f32> {
        self.skin.surface().positions.clone()
    }
    pub fn indices(&self) -> Vec<u32> {
        self.skin.surface().indices.clone()
    }
    /// The same surface in a document, for whoever draws documents.
    pub fn node(&self, material: &str) -> String {
        self.skin.surface().scene_node("lattice", Some(material))
    }
}
