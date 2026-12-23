//! A lattice as it moves: what [`Skin`](this_3d_lattice::Skin) makes of it, drawn
//! by WebGL 2 straight from Rust. No Three.js, and no document to write and read
//! again for each frame.
use leptos::prelude::*;
use this_3d_lattice::Surface;

#[cfg(target_arch = "wasm32")]
mod draw;

/// From where one looks, at what, and how wide. Up is up.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Eye {
    pub position: [f64; 3],
    pub target: [f64; 3],
    /// Degrees, from the bottom of the view to its top.
    pub fov: f64,
    pub near: f64,
    pub far: f64,
}
impl Default for Eye {
    fn default() -> Eye {
        Eye {
            position: [0., 1., 4.],
            target: [0., 1., 0.],
            fov: 45.,
            near: 0.05,
            far: 100.,
        }
    }
}
impl Eye {
    /// From places to a view `aspect` times as wide as it is high, column by column: what a vertex shader takes.
    #[must_use]
    #[allow(clippy::cast_possible_truncation)]
    pub fn clip(&self, aspect: f64) -> [f32; 16] {
        let minus = |a: [f64; 3], b: [f64; 3]| [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
        let dot = |a: [f64; 3], b: [f64; 3]| a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
        let cross = |a: [f64; 3], b: [f64; 3]| {
            [
                a[1] * b[2] - a[2] * b[1],
                a[2] * b[0] - a[0] * b[2],
                a[0] * b[1] - a[1] * b[0],
            ]
        };
        let unit = |v: [f64; 3], other: [f64; 3]| {
            let long = dot(v, v).sqrt();
            if long > 1e-9 {
                v.map(|v| v / long)
            } else {
                other
            }
        };
        let back = unit(minus(self.position, self.target), [0., 0., 1.]);
        let right = unit(cross([0., 1., 0.], back), [1., 0., 0.]);
        let up = cross(back, right);
        let tall = 1. / (self.fov.to_radians() / 2.).tan();
        let deep = 1. / (self.near - self.far);
        // Of a place: across, up, and how deep, then what the three are divided by.
        let across = right.map(|v| v * tall / aspect);
        let high = up.map(|v| v * tall);
        let depth = back.map(|v| v * (self.near + self.far) * deep);
        let from = |row: [f64; 3]| -dot(row, self.position);
        let mut out = [0.; 16];
        for k in 0..3 {
            out[4 * k] = across[k];
            out[4 * k + 1] = high[k];
            out[4 * k + 2] = depth[k];
            out[4 * k + 3] = -back[k];
        }
        out[12] = from(across);
        out[13] = from(high);
        out[14] = from(depth) + 2. * self.near * self.far * deep;
        out[15] = dot(back, self.position);
        out.map(|v| v as f32)
    }
}

/// The surface of a lattice, or of a piece of one, on a canvas of its own that lets the page through.
///
/// Give `surface` a new value for each frame: writes in between are drawn once, at the last. The vertices are sent
/// each time and the triangles when they change. After a lost context the last frame is drawn again.
///
/// ```
/// use leptos::prelude::*;
/// use this_3d_lattice::{Common, Input, Lattice, Skin, SkinOptions, rope};
/// use this_3d_leptos::{Eye, LatticeView};
/// # let owner = Owner::new(); owner.set();
/// let common = Common { gravity: [0., -9.81, 0.], pinned: vec![0], spacing: 0.1, mass: 0.05, stiffness: 500., ..Common::default() };
/// let mut lattice = Lattice::new(rope(&common, 10, [0., 2., 0.], [1., 0., 0.]).unwrap());
/// let mut skin = Skin::new(lattice.spec(), &SkinOptions { radius: Some(0.02), ..SkinOptions::default() }).unwrap();
/// skin.follow(&lattice).unwrap();
/// let surface = RwSignal::new(skin.surface().clone());
/// let view = view! { <LatticeView surface=surface eye=Eye::default() width=320u32 height=180u32 label="Rope" /> };
/// // Then, before each frame:
/// lattice.step(&Input::default()).unwrap();
/// skin.follow(&lattice).unwrap();
/// surface.set(skin.surface().clone());
/// ```
#[component]
pub fn LatticeView(
    #[prop(into)] surface: Signal<Surface>,
    #[prop(into)] eye: Signal<Eye>,
    /// Physical pixels, 1 to 4096.
    #[prop(into)]
    width: Signal<u32>,
    #[prop(into)] height: Signal<u32>,
    /// Red, green and blue as a page has them, 0 to 1.
    #[prop(default = Signal::from([0.85, 0.27, 0.18]), into)]
    color: Signal<[f32; 3]>,
    /// Several samples to a pixel along the edges.
    #[prop(default = true)]
    smooth: bool,
    #[prop(default = "Vue 3D".to_owned(), into)] label: String,
) -> impl IntoView {
    let canvas = NodeRef::<leptos::html::Canvas>::new();
    let status = RwSignal::new(None::<String>);

    #[cfg(target_arch = "wasm32")]
    draw::bind(
        canvas,
        status,
        draw::Asked {
            surface,
            eye,
            width,
            height,
            color,
        },
        smooth,
    );
    #[cfg(not(target_arch = "wasm32"))]
    let _ = (surface, eye, width, height, color, smooth);

    view! {
        <div class="vw-lattice">
            <canvas node_ref=canvas role="img" aria-label=label></canvas>
            <div role="status">{move || status.get()}</div>
        </div>
    }
}
