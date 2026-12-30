//! CPU ray tracing for a closed subset of scene v2. No browser, GPU or model
//! is required. The same code produces the optional WebAssembly renderer.
mod color;
#[cfg(feature = "gpu")]
pub mod gpu;
#[cfg(feature = "gpu")]
mod scissor;
pub use color::{ColorRenderer, WaterSample, render_json_with_samples};
#[cfg(not(target_arch = "wasm32"))]
pub use scene::{PreparedCpuHighDetailAssets, PreparedCpuMipAssets};
pub use scene::{PreparedStaticAssets, StaticAsset};
pub use this_3d_cinematic::{check_cinematic, validate_cinematic};
mod air;
mod around;
mod authored;
mod caustics;
mod chart;
mod facets;
mod finish;
mod interface;
mod layers;
mod particles;
mod scene;
mod shade;
#[cfg(feature = "spectral")]
pub mod spectral;
pub mod temporal;
mod texture;
mod trace;
mod tree;
#[cfg(all(target_arch = "wasm32", feature = "web"))]
mod wasm;

/// Assets that a host approved, for tests.
#[cfg(test)]
#[path = "../tests/support/assets.rs"]
mod approved;

use scene::Scene;
use trace::Ray;

// Internal admission probe on the exact primary sample; no secondary-path claim.
type PrimaryCheck<'a> = dyn FnMut(&Scene, trace::Hit, [Ray; 2]) -> Result<(), String> + 'a;

// Only one opt-in renderer path can be active. A mip catalogue cannot
// accidentally enable emitter sampling or bypass its own admission checks.
enum RenderPath<'a, 'b> {
    Primary(Option<&'a mut PrimaryCheck<'b>>),
    #[cfg(not(target_arch = "wasm32"))]
    Mip(&'a texture::mipmap::MipPyramid),
    Direct {
        quality: u32,
        area: bool,
        max_secondary_rays: u64,
    },
}

/// Raw, unfiltered primary-surface evidence, row-major from the top left.
/// Linear RGB is the spatial sample average and can exceed one. Depth, IDs
/// and motion always follow the centre ray. Depth is camera-forward Z in metres.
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

impl Frame {
    fn empty(width: u32, height: u32) -> Self {
        let n = (width * height) as usize;
        Self {
            width,
            height,
            color: vec![[0.; 3]; n],
            depth: vec![0.; n],
            ids: vec![0; n],
            motion: vec![[0.; 2]; n],
            previous_depth: vec![0.; n],
        }
    }
}

// Each threshold is the first linear f32 rounding to the next sRGB byte.
// Invert the half-byte boundaries once, at compile time. On the curved branch
// compare linear^5 to normalized_sRGB^12 (2.4 = 12/5) to avoid platform powf
// variability, including in the last bit at rounding boundaries.
const SRGB_THRESHOLDS: [f32; 255] = {
    let mut result = [0.; 255];
    let mut i = 0;
    while i < 255 {
        let s = (i as f64 + 0.5) / 255.;
        let normalized = (s + 0.055) / 1.055;
        let cube = normalized * normalized * normalized;
        let boundary = cube * cube * cube * cube;
        let (mut lo, mut hi) = (0, 1_f32.to_bits());
        while lo < hi {
            let mid = lo + (hi - lo) / 2;
            let v = f32::from_bits(mid) as f64;
            let below = if s <= 0.04045 {
                v * 12.92 < s
            } else {
                v * v * v * v * v < boundary
            };
            if below {
                lo = mid + 1;
            } else {
                hi = mid;
            }
        }
        result[i] = f32::from_bits(lo);
        i += 1;
    }
    result
};

impl air::Look {
    /// Light as the bytes of a screen.
    fn bytes(&self, light: glam::DVec3) -> [u8; 4] {
        encode_pixel(self.show(light).as_vec3().to_array())
    }
}

/// Convert linear RGB into clamped sRGB RGBA8 for a canvas or image encoder.
pub fn rgba8(color: &[[f32; 3]]) -> Vec<u8> {
    color.iter().copied().flat_map(encode_pixel).collect()
}

#[inline]
fn encode_pixel([r, g, b]: [f32; 3]) -> [u8; 4] {
    let encode = |v: f32| SRGB_THRESHOLDS.partition_point(|&threshold| threshold <= v) as u8;
    [encode(r), encode(g), encode(b), 255]
}

fn validate_canvas(width: u32, height: u32) -> Result<(), String> {
    if !(1..=4096).contains(&width) || !(1..=4096).contains(&height) || width * height > 1_048_576 {
        return Err("unsupported viewport size".into());
    }
    Ok(())
}

/// Colours of the screen, from zero to one, as bytes.
fn screen_bytes(shown: &[[f64; 3]]) -> Vec<u8> {
    let byte = |v: f64| (v * 255.).round() as u8;
    let pixel = |[r, g, b]: &[f64; 3]| [byte(*r), byte(*g), byte(*b), 255];
    shown.iter().flat_map(pixel).collect()
}

/// Where the four samples of a pixel are, from its centre.
const QUARTERS: [[f64; 2]; 4] = [[-0.25, 0.25], [0.25, 0.25], [-0.25, -0.25], [0.25, -0.25]];

/// What a primary ray needs to know about the viewport.
#[derive(Clone, Copy)]
pub(crate) struct View {
    /// Half the viewport height in pixels.
    cy: f64,
    /// [`scene::Camera::fit`] for this viewport.
    fit: f64,
}

impl Scene {
    fn sample_water(&self, id: &str, x: f64, z: f64) -> Option<WaterSample> {
        self.sample_water_at(id, x, z, self.crossed.time)
    }

    fn sample_water_at(&self, id: &str, x: f64, z: f64, seconds: f64) -> Option<WaterSample> {
        let effect = self.effects.iter().find(|e| e.id == id)?;
        let layers::Kind::Water(sea) = &effect.kind else {
            return None;
        };
        sea.sample(x, z, seconds)
    }

    /// The colours of the screen once every finish is on: `light` is what the pixels of `frame` send.
    fn finish(
        &self,
        frame: &Frame,
        light: &[[f32; 3]],
        seconds: f64,
        trail: &mut Vec<glam::DVec3>,
    ) -> Vec<[f64; 3]> {
        let water = self.afloat(frame);
        let picture = finish::Picture {
            width: frame.width,
            height: frame.height,
            light,
            deep: water.as_ref().unwrap_or(&frame.depth),
            eye: self.eye(frame.width, frame.height),
        };
        let look = &self.air.look;
        self.post.finish(&picture, look, seconds, trail)
    }
    /// How far what shows is at each pixel, where there is water before the surfaces.
    fn afloat(&self, frame: &Frame) -> Option<Vec<f32>> {
        let wet = self
            .effects
            .iter()
            .any(|e| matches!(e.kind, layers::Kind::Water(_)));
        let view = self.view(frame.width, frame.height);
        let (cx, cy) = (f64::from(frame.width) * 0.5, f64::from(frame.height) * 0.5);
        let away = |(i, &depth): (usize, &f32)| {
            let (x, y) = (i as u32 % frame.width, i as u32 / frame.width);
            let (px, py) = (f64::from(x) + 0.5 - cx, cy - (f64::from(y) + 0.5));
            let (ray, _) = self.through(px + self.aside[0], py + self.aside[1], view);
            let slant = ray.direction.dot(self.camera.forward);
            let end = if depth > 0. {
                f64::from(depth)
            } else {
                self.camera.far
            };
            let reach = [self.camera.near / slant, end / slant];
            let water = self.crossed.water(&self.effects, ray, reach);
            water.map_or(depth, |t| (t * slant) as f32)
        };
        wet.then(|| frame.depth.iter().enumerate().map(away).collect())
    }
    /// How a pixel of that viewport sees.
    pub(crate) fn eye(&self, width: u32, height: u32) -> finish::Eye {
        let c = &self.camera;
        let tall = c
            .ortho
            .map_or(c.tan, |[_, half]| half * c.fit(width, height));
        finish::Eye {
            near: c.near,
            far: c.far,
            unit: tall / (f64::from(height) * 0.5),
            level: c.ortho.is_some(),
        }
    }
    pub(crate) fn view(&self, width: u32, height: u32) -> View {
        View {
            cy: f64::from(height) * 0.5,
            fit: self.camera.fit(width, height),
        }
    }

    /// The ray of a place of the picture, in pixels from its middle, and where it is in the screen bins.
    #[inline]
    fn through(&self, px: f64, py: f64, view: View) -> (Ray, [f64; 2]) {
        let c = &self.camera;
        let (u, v) = (px / view.cy, py / view.cy);
        if let Some([_, half]) = c.ortho {
            // Parallel rays from the camera plane. The screen bins are in
            // authored half heights, independent of the viewport shape.
            let (u, v) = (u * view.fit, v * view.fit);
            let ray = Ray {
                origin: c.eye + c.right * (u * half) + c.up * (v * half),
                direction: c.forward,
            };
            return (ray, [u, v]);
        }
        let direction = (c.forward * (view.cy / c.tan) + c.right * px + c.up * py).normalize();
        let ray = Ray {
            origin: c.eye,
            direction,
        };
        (ray, [u, v])
    }

    #[inline]
    fn primary(&self, px: f64, py: f64, view: View) -> (Ray, f64, Option<trace::Hit>) {
        let c = &self.camera;
        let (ray, [u, v]) = self.through(px, py, view);
        let cosine = if c.ortho.is_some() {
            1.
        } else {
            ray.direction.dot(c.forward)
        };
        let hit = self.primary_hit(ray, c.near / cosine, c.far / cosine, u, v);
        (ray, cosine, hit)
    }

    /// The rays of the pixels that a graphics processor shades with this one, of any length: it takes them two by two, from
    /// the bottom left.
    fn beside(&self, px: f64, py: f64, [x, y]: [u32; 2], view: View) -> [Ray; 2] {
        let step = |k: u32| if k.is_multiple_of(2) { 1. } else { -1. };
        let up = (view.cy * 2.) as u32 - 1 - y;
        let c = &self.camera;
        [(step(x), 0.), (0., step(up))].map(|(dx, dy)| {
            if c.ortho.is_some() {
                return self.through(px + dx, py + dy, view).0;
            }
            Ray {
                origin: c.eye,
                direction: c.forward * (view.cy / c.tan) + c.right * (px + dx) + c.up * (py + dy),
            }
        })
    }

    fn compatible(&self, old: &Scene) -> bool {
        self.lights == old.lights
            && self.air == old.air
            && self.skins == old.skins
            && self.objects.len() == old.objects.len()
            && self.objects.iter().zip(&old.objects).all(|(a, b)| {
                a.name == b.name
                    && a.shape == b.shape
                    && a.mesh == b.mesh
                    && a.surface == b.surface
                    && a.casts == b.casts
                    && a.receives == b.receives
            })
    }
    fn trace(
        &self,
        width: u32,
        height: u32,
        previous: Option<&Self>,
        samples: u32,
        mut check: Option<&mut PrimaryCheck<'_>>,
        bindings: Option<&trace::PrimaryMipBindings<'_>>,
    ) -> Result<(Frame, Vec<f32>), String> {
        let n = (width * height) as usize;
        let mut frame = Frame::empty(width, height);
        let mut history_mask = vec![0.; n];
        let cx = f64::from(width) * 0.5;
        let cy = f64::from(height) * 0.5;
        let view = self.view(width, height);
        let primary = |px, py| self.primary(px, py, view);
        let mut sees = |ray: Ray, hit: Option<trace::Hit>, place: [u32; 3], px, py| {
            let beside = || self.beside(px, py, [place[0], place[1]], view);
            // Evaluate the same native neighbours at most once for this checked sample.
            let mip = match (hit, bindings) {
                (Some(h), Some(bindings)) => bindings.select(self, h)?,
                _ => None,
            };
            if let Some(h) = hit.filter(|_| check.is_some() || mip.is_some()) {
                let neighbours = beside();
                if let Some(probe) = check.as_deref_mut() {
                    probe(self, h, neighbours)?;
                }
                let primary = mip
                    .map(|m| self.primary_mip_seen(h, ray.direction, neighbours, m))
                    .transpose()?;
                Ok::<_, String>(self.sees_with_primary_surface(
                    ray,
                    hit,
                    place,
                    || neighbours,
                    primary,
                ))
            } else {
                Ok(self.sees(ray, hit, place, beside))
            }
        };
        for y in 0..height {
            for x in 0..width {
                let px = f64::from(x) + 0.5 - cx + self.aside[0];
                let py = cy - (f64::from(y) + 0.5) + self.aside[1];
                let i = (y * width + x) as usize;
                let (ray, cosine, hit) = primary(px, py);
                let mut uniform = true;
                if samples == 4 {
                    // Independent 2×2 stratified colour samples, even if the
                    // centre ray misses. Average radiance before sRGB encoding.
                    let mut sum = glam::DVec3::ZERO;
                    for (k, [dx, dy]) in QUARTERS.into_iter().enumerate() {
                        let (subray, _, subhit) = primary(px + dx, py + dy);
                        uniform &= hit.map(|h| h.object) == subhit.map(|h| h.object);
                        let place = [x, y, k as u32 + 1];
                        sum += sees(subray, subhit, place, px + dx, py + dy)?;
                    }
                    frame.color[i] = (sum * 0.25).as_vec3().to_array();
                }
                if samples == 1 {
                    let light = sees(ray, hit, [x, y, 0], px, py)?;
                    frame.color[i] = light.as_vec3().to_array();
                }
                let Some(hit) = hit else {
                    continue;
                };
                // Secondary paths and mixed coverage do not track a single
                // surface. Exclude these pixels from both halves of reprojection.
                if self.direct_emissive_samples == 0
                    && uniform
                    && self.crossed.none()
                    && !self.relies(hit.object)
                {
                    history_mask[i] = 1.;
                }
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
                        // Pixels per world unit at that depth.
                        let scale = match camera.ortho {
                            Some([_, half]) => cy / (half * camera.fit(width, height)),
                            None => cy / (camera.tan * z),
                        };
                        frame.motion[i] = [
                            (delta.dot(camera.right) * scale - px) as f32,
                            (py - delta.dot(camera.up) * scale) as f32,
                        ];
                        frame.previous_depth[i] = z as f32;
                    }
                }
            }
        }
        Ok((frame, history_mask))
    }
}

/// First-surface evidence for a GPU comparison, without tracing colour, shadows
/// or secondary paths. The first width × height words are IDs and the rest
/// store the bits of the corresponding f32 camera depths.
pub fn primary_surfaces(source: &str, width: u32, height: u32) -> Result<Vec<u32>, String> {
    validate_canvas(width, height)?;
    let scene = Scene::parse(source)?;
    let mut buffer = vec![0; (width * height) as usize * 2];
    let (ids, depth) = buffer.split_at_mut((width * height) as usize);
    let (cx, cy) = (f64::from(width) * 0.5, f64::from(height) * 0.5);
    let view = scene.view(width, height);
    for y in 0..height {
        for x in 0..width {
            let px = f64::from(x) + 0.5 - cx;
            let py = cy - (f64::from(y) + 0.5);
            if let (_, cosine, Some(hit)) = scene.primary(px, py, view) {
                let i = (y * width + x) as usize;
                ids[i] = hit.object as u32 + 1;
                depth[i] = ((hit.t * cosine) as f32).to_bits();
            }
        }
    }
    Ok(buffer)
}

/// What the scene asks for that the CPU tracer does not draw: one
/// `path: reason` line per authored field, grouped by block, such as
/// `environment.fog: accepted by the format, not rendered by this path`.
/// Empty when the traced image misses nothing it was asked. The scene is
/// validated; an invalid one is an error, as for a render.
pub fn unrendered(source: &str) -> Result<Vec<String>, String> {
    Ok(Scene::parse(source)?.unrendered)
}

/// A single frame with no temporal state. Accepts scene v2 JSON directly.
pub fn render_json(source: &str, width: u32, height: u32) -> Result<Vec<u8>, String> {
    render_json_with_samples(source, width, height, 1)
}

/// Keep one renderer per independent camera or viewport.
#[derive(Default)]
pub struct Renderer {
    scene: Option<Scene>,
    last: Option<Frame>,
    history: temporal::History,
    last_samples: u32,
    meshes: scene::MeshCache,
    facets: Option<u32>,
    aside: [f64; 2],
    seconds: f64,
    /// What a `motionBlur` leaves from a picture to the next.
    trail: Vec<glam::DVec3>,
    /// The colours of the screen, once its finishes are on, for a scene that asks for some.
    finished: Vec<[f64; 3]>,
    memory: layers::Memory,
    assets: Option<PreparedStaticAssets>,
}
impl Renderer {
    /// Sample visible water at local XZ coordinates of the last rendered frame.
    pub fn sample_water(&self, id: &str, x: f64, z: f64) -> Option<WaterSample> {
        self.scene.as_ref()?.sample_water(id, x, z)
    }

    /// Use the same mesh at an absolute time without advancing the frame.
    pub fn sample_water_at(&self, id: &str, x: f64, z: f64, seconds: f64) -> Option<WaterSample> {
        self.scene.as_ref()?.sample_water_at(id, x, z, seconds)
    }

    /// What the `asset` nodes of the scenes to come are: the catalogue that a host prepared. It holds until another is given.
    pub fn set_assets(&mut self, assets: PreparedStaticAssets) {
        self.assets = Some(assets);
    }

    /// The catalogue that was given last, if any was.
    pub fn assets(&self) -> Option<&PreparedStaticAssets> {
        self.assets.as_ref()
    }

    /// Whether a scene can be drawn with the assets that were given: refused as a render of it is, and nothing is drawn.
    pub fn admit(&self, source: &str) -> Result<(), String> {
        let mut meshes = scene::MeshCache::default();
        Scene::parse_with_assets(source, &mut meshes, self.assets.as_ref()).map(drop)
    }

    /// The moment that the pictures to come are of, in seconds: a `grain` changes with it, and so do most `effects`.
    pub fn set_time(&mut self, seconds: f64) -> Result<(), String> {
        if !seconds.is_finite() {
            return Err("expected a time in seconds".into());
        }
        self.seconds = seconds;
        Ok(())
    }

    /// Look at another place of each pixel than its centre, this far from it to
    /// the right and up: what shows within reach of it.
    #[doc(hidden)]
    pub fn look_aside(&mut self, by: [f64; 2]) {
        self.aside = by;
    }

    /// How many facets of a rough clear body each sample looks through: a
    /// power of two up to 1024, 16 unless told otherwise. More of them, less
    /// grain, and as much more time on the pixels that show such a body.
    pub fn set_facets(&mut self, facets: u32) -> Result<(), String> {
        if !facets.is_power_of_two() || facets > 1024 {
            return Err("facets must be a power of two up to 1024".into());
        }
        self.facets = Some(facets);
        Ok(())
    }

    /// Last successfully rendered raw image and motion guides.
    pub fn guides(&self) -> Option<&Frame> {
        self.last.as_ref()
    }

    /// The last picture as a screen shows it, from zero to one, before it is
    /// rounded to bytes.
    #[doc(hidden)]
    pub fn shown(&self) -> Vec<[f64; 3]> {
        let (Some(scene), Some(frame)) = (&self.scene, &self.last) else {
            return Vec::new();
        };
        if scene.post.draws() {
            return self.finished.clone();
        }
        let look = scene.air.look;
        let shown = |light: &[f32; 3]| look.show(light.map(f64::from).into()).to_array();
        frame
            .color
            .iter()
            .map(|c| shown(c).map(finish::transfer))
            .collect()
    }

    /// Fields of the last rendered scene that this path did not draw. See
    /// [`unrendered`].
    pub fn unrendered(&self) -> &[String] {
        self.scene.as_ref().map_or(&[], |s| &s.unrendered)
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
        self.render_with_samples(source, width, height, history_weight, reset, 1)
    }

    /// Trace one centre sample or four stratified samples per pixel.
    /// A sampling change automatically discards incompatible temporal history.
    pub fn render_with_samples(
        &mut self,
        source: &str,
        width: u32,
        height: u32,
        history_weight: f32,
        reset: bool,
        samples: u32,
    ) -> Result<Vec<u8>, String> {
        self.render_with_primary_check(source, width, height, history_weight, reset, samples, None)
    }

    #[expect(
        clippy::too_many_arguments,
        reason = "internal checked renderer entry, same parameters and one probe"
    )]
    fn render_with_primary_check(
        &mut self,
        source: &str,
        width: u32,
        height: u32,
        history_weight: f32,
        reset: bool,
        samples: u32,
        check: Option<&mut PrimaryCheck<'_>>,
    ) -> Result<Vec<u8>, String> {
        self.render_primary_impl(
            source,
            width,
            height,
            history_weight,
            reset,
            samples,
            RenderPath::Primary(check),
        )
    }

    #[cfg(not(target_arch = "wasm32"))]
    fn render_with_primary_mip(
        &mut self,
        source: &str,
        width: u32,
        height: u32,
        samples: u32,
        mip: &texture::mipmap::MipPyramid,
    ) -> Result<Vec<u8>, String> {
        // A fresh prepared catalogue renderer is the only public caller.
        self.render_primary_impl(
            source,
            width,
            height,
            0.,
            true,
            samples,
            RenderPath::Mip(mip),
        )
    }

    /// Direct illumination by visible emitting surfaces, counted on the
    /// processor, natively or under WebAssembly. Opt-in only; zero selects
    /// the historical renderer.
    /// `quality`: 32,64,128,256 or 512 hemisphere samples per colour sample.
    /// `max_secondary_rays`: caller's worst-case additional nearest-hit budget,
    /// at most 16,777,216 per frame. The WebGL path does not have this mode.
    /// Temporal reuse and post effects are not qualified for this mode.
    pub fn render_with_direct_emissive(
        &mut self,
        source: &str,
        width: u32,
        height: u32,
        samples: u32,
        quality: u32,
        max_secondary_rays: u64,
    ) -> Result<Vec<u8>, String> {
        self.render_direct_emissive_options(
            source,
            width,
            height,
            samples,
            quality,
            max_secondary_rays,
            false,
        )
    }

    /// Native CPU direct illumination by rectangular surface emitters.
    /// Same receiving BRDF and renderer; area quadrature replaces hemisphere
    /// sampling. Quality is the number of cells PER emitting rectangle per
    /// colour sample. Other emitting shapes are refused, not silently lost.
    pub fn render_with_direct_emissive_area(
        &mut self,
        source: &str,
        width: u32,
        height: u32,
        samples: u32,
        quality: u32,
        max_secondary_rays: u64,
    ) -> Result<Vec<u8>, String> {
        self.render_direct_emissive_options(
            source,
            width,
            height,
            samples,
            quality,
            max_secondary_rays,
            true,
        )
    }

    #[expect(
        clippy::too_many_arguments,
        reason = "explicit sampling mode and budget"
    )]
    fn render_direct_emissive_options(
        &mut self,
        source: &str,
        width: u32,
        height: u32,
        samples: u32,
        quality: u32,
        max_secondary_rays: u64,
        area: bool,
    ) -> Result<Vec<u8>, String> {
        validate_canvas(width, height)?;
        if !matches!(samples, 1 | 4) {
            return Err("samples must be 1 or 4".into());
        }
        if quality != 0 {
            let cost =
                u64::from(width) * u64::from(height) * u64::from(samples) * u64::from(quality);
            if !(32..=512).contains(&quality)
                || !quality.is_power_of_two()
                || max_secondary_rays > 16_777_216
                || (!area && cost > max_secondary_rays)
            {
                return Err("direct emissive quality/ray budget exceeded".into());
            }
        }
        self.render_primary_impl(
            source,
            width,
            height,
            0.,
            false,
            samples,
            RenderPath::Direct {
                quality,
                area: area && quality != 0,
                max_secondary_rays,
            },
        )
    }

    #[expect(
        clippy::too_many_arguments,
        reason = "same native renderer options and primary checks"
    )]
    fn render_primary_impl(
        &mut self,
        source: &str,
        width: u32,
        height: u32,
        history_weight: f32,
        reset: bool,
        samples: u32,
        path: RenderPath<'_, '_>,
    ) -> Result<Vec<u8>, String> {
        validate_canvas(width, height)?;
        if !matches!(samples, 1 | 4) {
            return Err("samples must be 1 or 4".into());
        }
        if !(0.0..=0.95).contains(&history_weight) {
            return Err("invalid history weight".into());
        }
        let mut scene = Scene::parse_with_assets(source, &mut self.meshes, self.assets.as_ref())?;
        let (check, mip, direct_emissive_samples, direct_emissive_area, max_secondary_rays) =
            match path {
                RenderPath::Primary(check) => {
                    (check, None::<&texture::mipmap::MipPyramid>, 0, false, 0)
                }
                #[cfg(not(target_arch = "wasm32"))]
                RenderPath::Mip(mip) => (None, Some(mip), 0, false, 0),
                RenderPath::Direct {
                    quality,
                    area,
                    max_secondary_rays,
                } => (None, None, quality, area, max_secondary_rays),
            };
        if direct_emissive_samples != 0 {
            // Exclude paths for which the new BRDF integral would overlap
            // an existing reflected/refracted secondary path or a coating.
            // Opaque base/emissive textures keep the ordinary material path.
            if !scene.unrendered.is_empty()
                || scene.air.fog.is_some()
                || !scene.effects.is_empty()
                || scene.post.draws()
                || scene.objects.iter().any(|o| {
                    let m = &o.surface;
                    m.transmit != 0.
                        || m.opacity != 1.
                        || m.metal != 0.
                        || m.roughness < 0.25
                        || m.skin.is_some_and(|k| {
                            let skin = &scene.skins[usize::from(k)];
                            skin.holed()
                                || skin.fades()
                                || skin.relief.is_some()
                                || skin.metallic.is_some()
                                || skin.roughness.is_some()
                                || skin.layers.coat.is_some()
                                || skin.layers.sheen.is_some()
                        })
                })
            {
                return Err("direct emissive mode requires opaque rough uncoated dielectric surfaces, no normal/roughness/metal textures, fog, effects or post".into());
            }
        }
        if direct_emissive_area {
            let emitters: Vec<usize> = scene
                .objects
                .iter()
                .enumerate()
                // Texture emission multiplies the base term; a zero base
                // cannot create an emitter by itself.
                .filter(|(_, o)| o.surface.emission != glam::DVec3::ZERO)
                .map(|(i, _)| i)
                .collect();
            if emitters
                .iter()
                .any(|&i| scene.objects[i].shape != scene::Shape::Plane)
            {
                return Err("direct emissive area mode requires rectangular emitters".into());
            }
            let cost = u64::from(width)
                * u64::from(height)
                * u64::from(samples)
                * u64::from(direct_emissive_samples)
                * emitters.len() as u64;
            if cost > max_secondary_rays {
                return Err("direct emissive area total ray budget exceeded".into());
            }
            scene.direct_emissive_planes = Some(emitters);
        }
        // Switching quality invalidates old motion/colour history; while
        // enabled, any moving external occluder can change any pixel.
        let reset = reset
            || self.scene.as_ref().is_some_and(|s| {
                s.direct_emissive_samples != direct_emissive_samples
                    || s.direct_emissive_planes.is_some() != direct_emissive_area
            });
        scene.direct_emissive_samples = direct_emissive_samples;
        scene.facets = self.facets.unwrap_or(scene.facets);
        scene.aside = self.aside;
        let bindings = mip.map(|m| scene.admit_primary_mip(m)).transpose()?;
        // Only a checked path can refuse within trace. Stage effects memory so
        // that a rejected sample cannot partially commit a trail or reset.
        let mut staged = (check.is_some() || mip.is_some()).then(|| {
            if reset {
                layers::Memory::default()
            } else {
                self.memory.clone()
            }
        });
        if let Some(memory) = &mut staged {
            scene.moment(self.seconds, memory);
        } else {
            if reset {
                self.memory.clear();
            }
            scene.moment(self.seconds, &mut self.memory);
        }
        let same_size = self
            .last
            .as_ref()
            .is_some_and(|f| f.width == width && f.height == height);
        let previous = self
            .scene
            .as_ref()
            .filter(|s| !reset && same_size && self.last_samples == samples && scene.compatible(s));
        let (frame, mask) =
            scene.trace(width, height, previous, samples, check, bindings.as_ref())?;
        let resolved = self.history.resolve(&frame, history_weight, Some(&mask))?;
        if let Some(memory) = staged {
            self.memory = memory;
        }
        self.last_samples = samples;
        let look = scene.air.look;
        let bytes = if scene.post.draws() {
            if reset || !same_size {
                self.trail.clear();
            }
            self.finished = scene.finish(&frame, &resolved, self.seconds, &mut self.trail);
            screen_bytes(&self.finished)
        } else {
            let bytes = |light: [f32; 3]| look.bytes(light.map(f64::from).into());
            resolved.into_iter().flat_map(bytes).collect()
        };
        self.scene = Some(scene);
        self.last = Some(frame);
        Ok(bytes)
    }
}

#[cfg(test)]
mod primary_footprint_tests;
