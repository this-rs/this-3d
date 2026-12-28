//! Stateless colour evaluation and conservative reuse for a retained viewport.
//! Neither path allocates a temporal history or motion buffers, nor light and
//! depth but for a scene that has finishes: these are drawn over the whole of it.
use crate::{Frame, PreparedStaticAssets, QUARTERS, Scene, screen_bytes, validate_canvas};
use glam::DVec3;

/// Water mesh at a point in the effect's local XZ plane.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct WaterSample {
    /// Metres above the local mean level.
    pub height: f64,
    /// Rate of change of the height in metres per second.
    pub vertical_velocity: f64,
    /// Unit shading normal in the same frame.
    pub normal: [f64; 3],
}

#[derive(Default)]
pub struct ColorRenderer {
    prior: Option<Scene>,
    layout: (u32, u32, u32),
    pixels: Vec<u8>,
    secondary: Vec<bool>,
    traced: usize,
    meshes: crate::scene::MeshCache,
    /// The picture before its finishes, and the moment that it was last shown at.
    raw: Option<(Frame, f64)>,
    trail: Vec<DVec3>,
    seconds: f64,
    memory: crate::layers::Memory,
}

impl ColorRenderer {
    /// Sample the last successfully rendered frame, before any pending
    /// time change. Returns None outside the grid or for absent or hidden water.
    pub fn sample_water(&self, id: &str, x: f64, z: f64) -> Option<WaterSample> {
        self.prior.as_ref()?.sample_water(id, x, z)
    }

    /// Use the same mesh at an absolute time without advancing the frame.
    pub fn sample_water_at(&self, id: &str, x: f64, z: f64, seconds: f64) -> Option<WaterSample> {
        self.prior.as_ref()?.sample_water_at(id, x, z, seconds)
    }

    /// The moment that the pictures to come are of, in seconds: a `grain` changes with it, and so do most `effects`.
    pub fn set_time(&mut self, seconds: f64) -> Result<(), String> {
        if !seconds.is_finite() {
            return Err("expected a time in seconds".into());
        }
        self.seconds = seconds;
        Ok(())
    }

    /// Borrow the RGBA8 output until the next render. Invalid input leaves it intact.
    pub fn render(&mut self, source: &str, width: u32, height: u32) -> Result<&[u8], String> {
        self.render_with_samples(source, width, height, 1)
    }

    /// The same linear samples as Renderer, without retaining its optional guides.
    pub fn render_with_samples(
        &mut self,
        source: &str,
        width: u32,
        height: u32,
        samples: u32,
    ) -> Result<&[u8], String> {
        self.draw(source, width, height, samples, true, None)?;
        Ok(&self.pixels)
    }

    /// Render local static assets prepared by the host, without reading files,
    /// resolving URLs, hashing bytes or rebuilding the asset hierarchies.
    pub fn render_with_assets(
        &mut self,
        source: &str,
        width: u32,
        height: u32,
        samples: u32,
        assets: &PreparedStaticAssets,
    ) -> Result<&[u8], String> {
        self.draw(source, width, height, samples, true, Some(assets))?;
        Ok(&self.pixels)
    }

    /// Fields of the last rendered scene that this path did not draw. See
    /// [`crate::unrendered`].
    pub fn unrendered(&self) -> &[String] {
        self.prior.as_ref().map_or(&[], |s| &s.unrendered)
    }

    /// Number of fully recomputed pixels in the latest successful frame.
    pub fn traced_pixels(&self) -> usize {
        self.traced
    }

    fn draw(
        &mut self,
        source: &str,
        width: u32,
        height: u32,
        samples: u32,
        retain: bool,
        assets: Option<&PreparedStaticAssets>,
    ) -> Result<(), String> {
        validate_canvas(width, height)?;
        if !matches!(samples, 1 | 4) {
            return Err("samples must be 1 or 4".into());
        }
        let mut scene = Scene::parse_with_assets(source, &mut self.meshes, assets)?;
        scene.moment(self.seconds, &mut self.memory);
        let n = (width * height) as usize;
        let layout = (width, height, samples);
        let dirty = self
            .prior
            .as_ref()
            // Under a finish it is light that is kept, and bytes without.
            .filter(|_| self.layout == layout && self.raw.is_some() == scene.post.draws())
            .and_then(|old| damage(old, &scene))
            // An effect is over what is around it, and changes by itself: it is all looked at again, or it is the same.
            .filter(|dirty| {
                let old = self.prior.as_ref();
                old.is_some_and(|old| {
                    old.crossed.none() && scene.crossed.none()
                        || *dirty == EMPTY && scene.goes_through_the_same(old)
                })
            });
        self.traced = 0;
        if dirty == Some(EMPTY) {
            // A trail fades from a picture to the next, and a grain from a moment to the next.
            let same = |old: &Scene| old.post == scene.post && scene.post.trail.is_none();
            let shown = |(_, at): &(Frame, f64)| at.to_bits() == self.seconds.to_bits();
            if self.prior.as_ref().is_some_and(same) && self.raw.as_ref().is_none_or(shown) {
                return Ok(());
            }
        }
        if !scene.post.draws() || self.layout != layout {
            self.raw = None;
        }
        if scene.post.draws() && self.raw.is_none() {
            self.trail.clear();
            self.raw = Some((Frame::empty(width, height), 0.));
        }
        self.layout = layout;
        self.pixels.resize(n * 4, 0);
        if retain {
            self.secondary.resize(n, false);
        }
        let (cx, cy) = (f64::from(width) * 0.5, f64::from(height) * 0.5);
        // Expand by a pixel for subpixel coverage and outward rounding.
        let view = scene.view(width, height);
        // Projected bounds are in authored half heights; `fit` is 1 in perspective.
        let half = cy / scene.camera.fit(width, height);
        let bounds = dirty.map(|[x0, y0, x1, y1]| {
            [
                cx + x0 * half - 1.,
                cy - y1 * half - 1.,
                cx + x1 * half + 1.,
                cy - y0 * half + 1.,
            ]
        });
        for (i, pixel) in self.pixels.as_chunks_mut::<4>().0.iter_mut().enumerate() {
            let x = f64::from(i as u32 % width) + 0.5;
            let y = f64::from(i as u32 / width) + 0.5;
            if let Some([l, t, r, b]) = bounds
                && (x < l || x > r || y < t || y > b)
                && !self.secondary[i]
            {
                continue;
            }
            self.traced += 1;
            let mut secondary = false;
            let mut sample = |[dx, dy]: [f64; 2], k: u32| {
                let (ray, _, hit) = scene.primary((x - cx) + dx, (cy - y) + dy, view);
                secondary |= hit.is_some_and(|hit| scene.relies(hit.object));
                let at = [i as u32 % width, i as u32 / width];
                scene.sees(ray, hit, [at[0], at[1], k], || {
                    scene.beside((x - cx) + dx, (cy - y) + dy, at, view)
                })
            };
            let linear = if samples == 1 {
                sample([0.; 2], 0)
            } else {
                let mut sum = DVec3::ZERO;
                for (k, at) in QUARTERS.into_iter().enumerate() {
                    sum += sample(at, k as u32 + 1);
                }
                sum * 0.25
            };
            if retain {
                self.secondary[i] = secondary;
            }
            if let Some((raw, _)) = &mut self.raw {
                raw.color[i] = linear.as_vec3().to_array();
                let (_, cosine, hit) = scene.primary(x - cx, cy - y, view);
                raw.depth[i] = hit.map_or(0., |hit| (hit.t * cosine) as f32);
            } else {
                pixel.copy_from_slice(&scene.air.look.bytes(linear));
            }
        }
        if let Some((raw, at)) = &mut self.raw {
            *at = self.seconds;
            let shown = scene.finish(raw, &raw.color, self.seconds, &mut self.trail);
            self.pixels = screen_bytes(&shown);
        }
        self.prior = Some(scene);
        Ok(())
    }
}

pub(crate) const EMPTY: [f64; 4] = [
    f64::INFINITY,
    f64::INFINITY,
    f64::NEG_INFINITY,
    f64::NEG_INFINITY,
];

// An opaque non-metallic primary hit depends on the viewer, direct lights and
// their shadow casters. A changed non-caster can only affect this ray where
// its old or new volume projects. Re-evaluate ALL pixels involving secondary
// paths, even when the changed object itself remains entirely off camera.
// Any change with global reach (including a shadow caster) forces a full pass.
pub(crate) fn damage(old: &Scene, scene: &Scene) -> Option<[f64; 4]> {
    if old.camera != scene.camera
        || old.lights != scene.lights
        || old.skins != scene.skins
        || old.air != scene.air
        || old.objects.len() != scene.objects.len()
    {
        return None;
    }
    let mut dirty = EMPTY;
    for (a, b) in old.objects.iter().zip(&scene.objects) {
        if a == b {
            continue;
        }
        if a.casts || b.casts || a.name != b.name {
            return None;
        }
        for obj in [a, b] {
            let [l, b, r, t] = obj.projected_bounds(&scene.camera);
            dirty[0] = dirty[0].min(l);
            dirty[1] = dirty[1].min(b);
            dirty[2] = dirty[2].max(r);
            dirty[3] = dirty[3].max(t);
        }
    }
    Some(dirty)
}

/// Single RGBA8 frame with one or four colour samples and no history.
pub fn render_json_with_samples(
    source: &str,
    width: u32,
    height: u32,
    samples: u32,
) -> Result<Vec<u8>, String> {
    let mut view = ColorRenderer::default();
    view.draw(source, width, height, samples, false, None)?;
    Ok(view.pixels)
}
