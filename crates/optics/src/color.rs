//! Stateless colour evaluation and conservative reuse for a retained viewport.
//! Neither path allocates a temporal history, depth or motion buffers.
use crate::{PreparedStaticAssets, QUARTERS, Scene, validate_canvas};
use glam::DVec3;

#[derive(Default)]
pub struct ColorRenderer {
    prior: Option<Scene>,
    layout: (u32, u32, u32),
    pixels: Vec<u8>,
    secondary: Vec<bool>,
    traced: usize,
    meshes: crate::scene::MeshCache,
}

impl ColorRenderer {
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
        let scene = Scene::parse_with_assets(source, &mut self.meshes, assets)?;
        let n = (width * height) as usize;
        let layout = (width, height, samples);
        let dirty = self
            .prior
            .as_ref()
            .filter(|_| self.layout == layout)
            .and_then(|old| damage(old, &scene));
        self.traced = 0;
        if dirty == Some(EMPTY) {
            return Ok(());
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
                let Some(hit) = hit else {
                    return scene.air.sky.light(ray.direction);
                };
                secondary |= scene.relies(hit.object);
                let at = [i as u32 % width, i as u32 / width];
                scene.shade(ray, hit, [at[0], at[1], k], || {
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
            pixel.copy_from_slice(&scene.air.look.bytes(linear));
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
