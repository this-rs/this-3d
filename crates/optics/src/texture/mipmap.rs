//! Linear-light CPU bitmap pyramid for the opaque primary-only native profile.
#[cfg(not(target_arch = "wasm32"))]
use super::{MAX_BITMAP_SIDE, Sampler, Usage};
use super::{Texels, V};
use glam::DVec2;
#[cfg(not(target_arch = "wasm32"))]
use std::mem::size_of;
use std::sync::Arc;

#[derive(Debug)]
struct Level {
    width: usize,
    height: usize,
    rgba: Vec<[f32; 4]>,
}

#[derive(Debug)]
pub(crate) struct MipPyramid {
    base: Arc<Texels>,
    levels: Vec<Level>,
    #[cfg(not(target_arch = "wasm32"))]
    charged: usize,
}

#[cfg(not(target_arch = "wasm32"))]
type Failure = &'static str;

#[cfg(not(target_arch = "wasm32"))]
fn next_size(w: usize, h: usize) -> (usize, usize) {
    ((w / 2).max(1), (h / 2).max(1))
}

/// Explicit allocation accounting, including native base storage and the
/// level descriptors. Allocator metadata is not charged here; the contract
/// is resident vector payload plus owning Rust records, not process RSS.
#[cfg(not(target_arch = "wasm32"))]
fn required_bytes(base: &Texels) -> Option<(usize, usize)> {
    let (mut w, mut h) = (base.width, base.height);
    if w == 0 || h == 0 || w > MAX_BITMAP_SIDE || h > MAX_BITMAP_SIDE {
        return None;
    }
    if base.bytes.len() != w.checked_mul(h)? {
        return None;
    }
    let mut bytes = size_of::<MipPyramid>()
        .checked_add(size_of::<Texels>())?
        .checked_add(base.bytes.capacity().checked_mul(size_of::<[u8; 4]>())?)?;
    let mut count = 0;
    while w > 1 || h > 1 {
        (w, h) = next_size(w, h);
        bytes = bytes
            .checked_add(size_of::<Level>())?
            .checked_add(w.checked_mul(h)?.checked_mul(size_of::<[f32; 4]>())?)?;
        count += 1;
    }
    Some((bytes, count))
}

/// Destination texel covers [i * source / target, (i+1) * source / target].
/// Use integer-coordinate overlap weights to integrate the original level,
/// not an already-resampled NPOT level. This preserves the base image's
/// box integral at every level. Coordinates are bounded to MAX_BITMAP_SIDE.
#[cfg(not(target_arch = "wasm32"))]
fn area_sample(base: &Texels, x: usize, y: usize, w: usize, h: usize) -> [f32; 4] {
    let (a, b) = (x * base.width, (x + 1) * base.width);
    let (c, d) = (y * base.height, (y + 1) * base.height);
    let mut sum = [0.; 4];
    for sy in c / h..d.div_ceil(h) {
        let wy = d.min((sy + 1) * h) - c.max(sy * h);
        for sx in a / w..b.div_ceil(w) {
            let wx = b.min((sx + 1) * w) - a.max(sx * w);
            let weight = (wx * wy) as f64;
            let (rgb, alpha) = base.read(sx, sy);
            for (s, v) in sum.iter_mut().zip([rgb.x, rgb.y, rgb.z, alpha]) {
                *s += v * weight;
            }
        }
    }
    let area = (base.width * base.height) as f64;
    sum.map(|v| (v / area) as f32)
}

fn mix((a, aa): (V, f64), (b, ba): (V, f64), t: f64) -> (V, f64) {
    (a.lerp(b, t), aa * (1. - t) + ba * t)
}

impl Level {
    fn sample(&self, u: f64, v: f64) -> (V, f64) {
        let axis = |q: f64, size: usize| {
            let x = (q - q.floor()) * size as f64 - 0.5;
            let floor = x.floor();
            let at = floor as isize;
            let wrap = |i: isize| i.rem_euclid(size as isize) as usize;
            (wrap(at), wrap(at + 1), x - floor)
        };
        let (x0, x1, tx) = axis(u, self.width);
        let (y0, y1, ty) = axis(v, self.height);
        let read = |x: usize, y: usize| {
            let [r, g, b, a] = self.rgba[y * self.width + x];
            (V::new(r.into(), g.into(), b.into()), a.into())
        };
        mix(
            mix(read(x0, y0), read(x1, y0), tx),
            mix(read(x0, y1), read(x1, y1), tx),
            ty,
        )
    }
}

impl MipPyramid {
    /// Native retained payload budget; underlying source Arc is shared.
    #[cfg(not(target_arch = "wasm32"))]
    pub(crate) fn build(
        base: impl Into<Arc<Texels>>,
        budget_bytes: usize,
    ) -> Result<Self, Failure> {
        let base = base.into();
        if base.spec.is_some() || base.sampler != Sampler::LinearRepeat {
            return Err("mips require explicit linear-repeat bitmap");
        }
        if base
            .bytes
            .iter()
            .any(|b| b[3] != 255 || (base.usage == Usage::Normal && b[2] < 128))
        {
            return Err("mips require opaque and positive-Z normal bitmap");
        }
        let (required, count) = required_bytes(&base).ok_or("invalid mipmap dimensions")?;
        if required > budget_bytes {
            return Err("mipmap memory budget exceeded");
        }
        let mut levels = Vec::new();
        levels
            .try_reserve_exact(count)
            .map_err(|_| "mipmap allocation failed")?;
        // Reserve can legally yield a larger capacity. Charge actual capacity.
        let mut charged = size_of::<Self>()
            + size_of::<Texels>()
            + base.bytes.capacity() * size_of::<[u8; 4]>()
            + levels.capacity() * size_of::<Level>();
        if charged > budget_bytes {
            return Err("mipmap descriptor allocation exceeds budget");
        }
        let (mut w, mut h) = (base.width, base.height);
        while w > 1 || h > 1 {
            (w, h) = next_size(w, h);
            let mut rgba = Vec::new();
            rgba.try_reserve_exact(w * h)
                .map_err(|_| "mipmap allocation failed")?;
            charged = charged
                .checked_add(
                    rgba.capacity()
                        .checked_mul(size_of::<[f32; 4]>())
                        .ok_or("mipmap allocation overflow")?,
                )
                .ok_or("mipmap allocation overflow")?;
            if charged > budget_bytes {
                return Err("mipmap allocation exceeds budget");
            }
            for y in 0..h {
                for x in 0..w {
                    rgba.push(area_sample(&base, x, y, w, h));
                }
            }
            levels.push(Level {
                width: w,
                height: h,
                rgba,
            });
        }
        Ok(Self {
            base,
            levels,
            charged,
        })
    }

    #[cfg(not(target_arch = "wasm32"))]
    pub(crate) fn resident_bytes(&self) -> usize {
        self.charged
    }

    pub(crate) fn is_base(&self, source: &Arc<Texels>) -> bool {
        Arc::ptr_eq(&self.base, source)
    }

    pub(crate) fn sample_uv(&self, uv: DVec2, delta: [DVec2; 2]) -> Option<(V, f64)> {
        let dimensions = DVec2::new(self.base.width as f64, self.base.height as f64);
        let radii = delta.map(|d| (d * dimensions).length());
        if radii.iter().any(|r| !r.is_finite()) {
            return None;
        }
        self.at(uv.x, uv.y, radii[0].max(radii[1]))
    }

    /// The caller supplies a finite footprint in base texels per pixel.
    /// No substitute level is selected when the footprint is unavailable.
    fn at(&self, u: f64, v: f64, rho: f64) -> Option<(V, f64)> {
        if !u.is_finite() || !v.is_finite() || !rho.is_finite() || rho < 0. {
            return None;
        }
        let lod = rho.max(1.).log2().min(self.levels.len() as f64);
        let lower = lod.floor() as usize;
        let upper = (lower + 1).min(self.levels.len());
        let sample = |i: usize| {
            if i == 0 {
                self.base.at(u, v)
            } else {
                self.levels[i - 1].sample(u, v)
            }
        };
        Some(mix(sample(lower), sample(upper), lod - lower as f64))
    }
}

#[cfg(all(test, not(target_arch = "wasm32")))]
mod tests {
    use super::*;
    fn bitmap(w: usize, h: usize, bytes: Vec<[u8; 4]>, usage: Usage) -> Texels {
        Texels::bitmap(w, h, bytes, usage, Sampler::LinearRepeat)
    }
    #[test]
    fn mipmap_checkerboard_stabilizes_linear_colour_and_data() {
        let bytes: Vec<_> = (0..64)
            .map(|i| {
                let b = if (i / 8 + i % 8) % 2 == 0 { 0 } else { 255 };
                [b, b, b, 255]
            })
            .collect();
        for usage in [Usage::Color, Usage::Data] {
            let base = bitmap(8, 8, bytes.clone(), usage);
            let budget = required_bytes(&base).unwrap().0;
            let p = MipPyramid::build(base, budget).unwrap();
            assert_eq!(p.base.bytes, bytes);
            for i in -8..=8 {
                let u = i as f64 / 64.;
                for rho in [2., 4., 8., 16.] {
                    assert_eq!(p.at(u, 0.0625, rho), Some((V::splat(0.5), 1.)));
                }
                assert_eq!(p.at(u, 0.0625, 1.), Some(p.base.at(u, 0.0625)));
            }
            assert!(
                (p.at(0.0625, 0.0625, 2_f64.sqrt()).unwrap().0 - V::splat(0.25)).length() < 1e-12
            );
        }
    }
    #[test]
    fn mipmap_npot_levels_integrate_the_original_box() {
        let base = bitmap(
            5,
            3,
            (0..15)
                .map(|i| {
                    let b = if i < 7 { 255 } else { 0 };
                    [b, b, b, 255]
                })
                .collect(),
            Usage::Data,
        );
        let p = MipPyramid::build(base, 65536).unwrap();
        assert_eq!((p.levels[0].width, p.levels[0].height), (2, 1));
        assert_eq!((p.levels[1].width, p.levels[1].height), (1, 1));
        // Left footprint includes first two columns and half of column 2:
        // first row 2.5 white, second row 2 white -> 4.5 / 7.5 = .6.
        assert!((f64::from(p.levels[0].rgba[0][0]) - 0.6).abs() < 1e-7);
        assert!((f64::from(p.levels[0].rgba[1][0]) - 1. / 3.).abs() < 1e-7);
        assert!((p.at(0., 0., 8.).unwrap().0.x - 7. / 15.).abs() < 1e-7);
        let p = MipPyramid::build(
            bitmap(
                3,
                1,
                vec![[0, 0, 0, 255], [0, 0, 0, 255], [255, 255, 255, 255]],
                Usage::Color,
            ),
            65536,
        )
        .unwrap();
        assert!((p.at(-1., 0.5, 2.).unwrap().0.x - 1. / 3.).abs() < 1e-7);
    }
    #[test]
    fn mipmap_memory_and_invalid_footprint_are_explicit() {
        let base = bitmap(
            2,
            1,
            vec![[255, 128, 255, 255], [0, 128, 255, 255]],
            Usage::Normal,
        );
        let required = required_bytes(&base).unwrap().0;
        assert!(MipPyramid::build(base, required - 1).is_err());
        let base = bitmap(
            2,
            1,
            vec![[255, 128, 255, 255], [0, 128, 255, 255]],
            Usage::Normal,
        );
        let p = MipPyramid::build(base, 65536).unwrap();
        assert!(p.at(0., 0., f64::NAN).is_none());
        assert!(p.at(0., 0., f64::INFINITY).is_none());
        assert!(p.at(0., 0., -1.).is_none());
        assert!(p.at(f64::NAN, 0., 1.).is_none());
        let encoded = p.at(0., 0., 2.).unwrap().0;
        assert!((encoded * 2. - 1. - V::new(0., 1. / 255., 1.)).length() < 1e-7);
        assert!(
            MipPyramid::build(bitmap(1, 1, vec![[0, 0, 127, 255]], Usage::Normal), 65536).is_err()
        );
        assert!(
            MipPyramid::build(bitmap(1, 1, vec![[0, 0, 0, 254]], Usage::Color), 65536).is_err()
        );
    }
}
