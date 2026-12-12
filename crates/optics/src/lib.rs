//! CPU ray tracing for a closed subset of scene v2. No browser, GPU or model
//! is required. The same code produces the optional WebAssembly renderer.
mod scene;
pub mod temporal;
mod trace;
#[cfg(all(target_arch = "wasm32", feature = "web"))]
mod wasm;

use scene::Scene;
use trace::Ray;

/// Raw, unfiltered primary-surface evidence, row-major from the top left.
/// Linear RGB can exceed one. Depth is camera-forward Z in metres.
/// Motion is current-to-previous displacement in pixels (right and down).
/// IDs start at 1 in lexical visible-node order. Background ID and Z are zero.
/// Zero previous depth marks a missing or invalid reprojection.
pub struct Frame {
    pub width: u32,
    pub height: u32,
    pub color: Vec<[f32; 3]>,
    pub depth: Vec<f32>,
    pub ids: Vec<u32>,
    pub motion: Vec<[f32; 2]>,
    pub previous_depth: Vec<f32>,
}

/// Convert linear RGB into clamped sRGB RGBA8 for a canvas or image encoder.
pub fn rgba8(color: &[[f32; 3]]) -> Vec<u8> {
    let encode = |v: f32| {
        let srgb = if v <= 0.0031308 {
            12.92 * v
        } else {
            1.055 * v.min(1.).powf(1. / 2.4) - 0.055
        };
        (srgb * 255.).round() as u8
    };
    color
        .iter()
        .flat_map(|&[r, g, b]| [encode(r), encode(g), encode(b), 255])
        .collect()
}

fn validate_canvas(width: u32, height: u32) -> Result<(), String> {
    if !(1..=4096).contains(&width) || !(1..=4096).contains(&height) || width * height > 1_048_576 {
        return Err("unsupported viewport size".into());
    }
    Ok(())
}

impl Scene {
    fn compatible(&self, old: &Scene) -> bool {
        self.lights == old.lights
            && self.objects.len() == old.objects.len()
            && self.objects.iter().zip(&old.objects).all(|(a, b)| {
                a.name == b.name
                    && a.shape == b.shape
                    && a.surface == b.surface
                    && a.casts == b.casts
                    && a.receives == b.receives
            })
    }
    fn trace(&self, width: u32, height: u32, previous: Option<&Self>) -> Frame {
        let n = (width * height) as usize;
        let mut frame = Frame {
            width,
            height,
            color: vec![trace::sky().as_vec3().to_array(); n],
            depth: vec![0.; n],
            ids: vec![0; n],
            motion: vec![[0.; 2]; n],
            previous_depth: vec![0.; n],
        };
        let c = &self.camera;
        let cx = f64::from(width) * 0.5;
        let cy = f64::from(height) * 0.5;
        let focal = cy / c.tan;
        for y in 0..height {
            for x in 0..width {
                let px = f64::from(x) + 0.5 - cx;
                let py = cy - (f64::from(y) + 0.5);
                let direction = (c.forward * focal + c.right * px + c.up * py).normalize();
                let ray = Ray {
                    origin: c.eye,
                    direction,
                };
                let cosine = direction.dot(c.forward);
                let Some(hit) = self.hit(ray, c.near / cosine, c.far / cosine) else {
                    continue;
                };
                let i = (y * width + x) as usize;
                frame.color[i] = self.shade(ray, hit).as_vec3().to_array();
                frame.depth[i] = (hit.t * cosine) as f32;
                frame.ids[i] = hit.object as u32 + 1;
                if let Some(old) = previous {
                    // Follow a material point through both transforms and the
                    // previous camera. Occlusion is tested in History::resolve.
                    let local = self.objects[hit.object].local(hit.point);
                    let camera = &old.camera;
                    let delta = old.objects[hit.object].world(local) - camera.eye;
                    let z = delta.dot(camera.forward);
                    if z >= camera.near && z < camera.far {
                        let scale = cy / (camera.tan * z);
                        frame.motion[i] = [
                            (delta.dot(camera.right) * scale - px) as f32,
                            (py - delta.dot(camera.up) * scale) as f32,
                        ];
                        frame.previous_depth[i] = z as f32;
                    }
                }
            }
        }
        frame
    }
}

/// A single frame with no temporal state. Accepts scene v2 JSON directly.
pub fn render_json(source: &str, width: u32, height: u32) -> Result<Vec<u8>, String> {
    validate_canvas(width, height)?;
    let scene = Scene::parse(source)?;
    Ok(rgba8(&scene.trace(width, height, None).color))
}

/// Keep one renderer per independent camera or viewport.
#[derive(Default)]
pub struct Renderer {
    scene: Option<Scene>,
    last: Option<Frame>,
    history: temporal::History,
}
impl Renderer {
    /// Last successfully rendered raw image and motion guides.
    pub fn guides(&self) -> Option<&Frame> {
        self.last.as_ref()
    }

    /// Discard all stored frames, transforms and temporal evidence.
    pub fn clear(&mut self) {
        *self = Self::default();
    }

    /// Trace and optionally stabilize a frame. Set reset for a cut, teleport
    /// or reused object ID. Invalid input leaves the last frame available.
    pub fn render(
        &mut self,
        source: &str,
        width: u32,
        height: u32,
        history_weight: f32,
        reset: bool,
    ) -> Result<Vec<u8>, String> {
        validate_canvas(width, height)?;
        if !(0.0..=0.95).contains(&history_weight) {
            return Err("invalid history weight".into());
        }
        let scene = Scene::parse(source)?;
        let same_size = self
            .last
            .as_ref()
            .is_some_and(|f| f.width == width && f.height == height);
        let previous = self
            .scene
            .as_ref()
            .filter(|s| !reset && same_size && scene.compatible(s));
        let frame = scene.trace(width, height, previous);
        // Secondary paths do not follow the motion of the first surface.
        // Never reuse a previous image of glass or reflective metal there.
        let mask: Vec<_> = frame
            .ids
            .iter()
            .map(|&id| {
                if id == 0 {
                    return 0.;
                }
                let s = scene.objects[id as usize - 1].surface;
                if s.transmit > 0. || s.metal > 0. {
                    0.
                } else {
                    1.
                }
            })
            .collect();
        let resolved = self.history.resolve(&frame, history_weight, Some(&mask))?;
        self.scene = Some(scene);
        self.last = Some(frame);
        Ok(rgba8(&resolved))
    }
}
