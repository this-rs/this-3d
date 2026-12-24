//! The local textures of a scene, made here as the web package makes them
//! (`web/src/procedural-texture.js`): the same 128 × 128 bytes, so that what a
//! page wraps around a node is what the tracer finds there.
//!
//! Every type is a scalar field between 0 and 1 on a tile that repeats, mixed
//! from `colorA` to `colorB`. A material reads it as a colour, as plain
//! numbers (roughness in green, metal in blue) or as the slopes of a relief.
use glam::DVec3 as V;
use std::f64::consts::TAU;

pub(crate) const SIZE: usize = 128;
pub(crate) const MAX_BITMAP_SIDE: usize = 2048;
pub(crate) const MAX_BITMAP_PIXELS: usize = 8 * 1024 * 1024;

/// How a material reads a texture.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
pub(crate) enum Usage {
    Color,
    Data,
    Normal,
}
/// What the tile shows.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Kind {
    Solid,
    Checker,
    Gradient,
    Noise,
    Voronoi,
    Bricks,
    Stripes,
    Dots,
    Wood,
    Marble,
}
impl Kind {
    pub fn named(name: &str) -> Option<Self> {
        Some(match name {
            "solid" => Self::Solid,
            "checker" => Self::Checker,
            "gradient" => Self::Gradient,
            "noise" => Self::Noise,
            "voronoi" => Self::Voronoi,
            "bricks" => Self::Bricks,
            "stripes" => Self::Stripes,
            "dots" => Self::Dots,
            "wood" => Self::Wood,
            "marble" => Self::Marble,
            _ => return None,
        })
    }
}
/// A document's texture, its defaults filled in.
#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) struct Spec {
    pub kind: Kind,
    pub scale: u32,
    pub seed: u32,
    pub octaves: u32,
    pub jitter: f64,
    pub mortar: f64,
    pub radius: f64,
    /// Degrees.
    pub angle: f64,
    pub turbulence: f64,
    pub cutout: bool,
    /// Linear.
    pub colors: [V; 2],
}

fn hash(a: i64, b: i64, c: u32) -> u32 {
    let mut h = (a as u32).wrapping_mul(0x9e37_79b1)
        ^ (b as u32).wrapping_mul(0x85eb_ca6b)
        ^ c.wrapping_mul(0xc2b2_ae35);
    h ^= h >> 16;
    h = h.wrapping_mul(0x7feb_352d);
    h ^= h >> 15;
    h = h.wrapping_mul(0x846c_a68b);
    h ^ (h >> 16)
}
fn unit(a: i64, b: i64, c: u32) -> f64 {
    f64::from(hash(a, b, c)) / 4_294_967_296.
}
fn smooth(t: f64) -> f64 {
    t * t * (3. - 2. * t)
}
/// Value noise on `cells` cells a tile: it repeats without a seam.
fn value_noise(u: f64, v: f64, cells: u32, seed: u32) -> f64 {
    let (x, y) = (u * f64::from(cells), v * f64::from(cells));
    let (ix, iy) = (x.floor(), y.floor());
    let (fx, fy) = (smooth(x - ix), smooth(y - iy));
    let n = i64::from(cells);
    let at = |i: i64, j: i64| {
        unit(
            (ix as i64 + i).rem_euclid(n),
            (iy as i64 + j).rem_euclid(n),
            seed,
        )
    };
    let top = at(0, 0) * (1. - fx) + at(1, 0) * fx;
    let bottom = at(0, 1) * (1. - fx) + at(1, 1) * fx;
    top * (1. - fy) + bottom * fy
}
fn fbm(u: f64, v: f64, cells: u32, octaves: u32, seed: u32) -> f64 {
    let (mut sum, mut amplitude, mut total) = (0., 0.5, 0.);
    for o in 0..octaves {
        sum += amplitude * value_noise(u, v, cells << o, seed.wrapping_add(o));
        total += amplitude;
        amplitude /= 2.;
    }
    sum / total
}
fn voronoi(u: f64, v: f64, cells: u32, jitter: f64, seed: u32) -> f64 {
    let (x, y) = (u * f64::from(cells), v * f64::from(cells));
    let (ix, iy, n) = (x.floor() as i64, y.floor() as i64, i64::from(cells));
    let mut best = f64::INFINITY;
    for j in -1..=1 {
        for i in -1..=1 {
            let (cx, cy) = (ix + i, iy + j);
            let (px, py) = (cx.rem_euclid(n), cy.rem_euclid(n));
            let dx = cx as f64 + 0.5 + (unit(px, py, seed) - 0.5) * jitter - x;
            let dy = cy as f64 + 0.5 + (unit(px, py, seed.wrapping_add(7919)) - 0.5) * jitter - y;
            best = f64::min(best, dx * dx + dy * dy);
        }
    }
    (best.sqrt() * 1.2).clamp(0., 1.)
}
fn yes(answer: bool) -> f64 {
    f64::from(u8::from(answer))
}

impl Spec {
    /// The field at a place of the tile, both coordinates from 0 to 1.
    fn field(&self, u: f64, v: f64) -> f64 {
        let (scale, seed) = (self.scale, self.seed);
        let s = f64::from(scale);
        match self.kind {
            Kind::Solid => 0.,
            Kind::Checker => ((u * s).floor() + (v * s).floor()) % 2.,
            Kind::Gradient => u * SIZE as f64 / (SIZE - 1) as f64,
            Kind::Noise => fbm(u, v, scale, self.octaves, seed),
            Kind::Voronoi => voronoi(u, v, scale, self.jitter, seed),
            Kind::Bricks => {
                let cols = f64::from((scale >> 1).max(1));
                let row = (v * s).floor();
                let x = u * cols + if row as u32 & 1 == 1 { 0.5 } else { 0. };
                let (fx, fy) = (x - x.floor(), v * s - row);
                let edge = (fx.min(1. - fx) / cols).min(fy.min(1. - fy) / s);
                yes(edge < self.mortar / s / 2.)
            }
            Kind::Stripes => {
                let turn = self.angle * std::f64::consts::PI / 180.;
                let t = (u * turn.cos() + v * turn.sin()) * s;
                yes(t - t.floor() >= 0.5)
            }
            Kind::Dots => {
                let (x, y, n) = (u * s, v * s, i64::from(scale));
                let (ix, iy) = (x.floor(), y.floor());
                let (px, py) = ((ix as i64).rem_euclid(n), (iy as i64).rem_euclid(n));
                let free = 1. - 2. * self.radius;
                let cx = 0.5 + (unit(px, py, seed) - 0.5) * self.jitter * free;
                let cy = 0.5 + (unit(px, py, seed.wrapping_add(7919)) - 0.5) * self.jitter * free;
                yes((x - ix - cx).hypot(y - iy - cy) < self.radius)
            }
            Kind::Wood => {
                let rough = fbm(u, v, (scale >> 1).max(1), self.octaves, seed);
                let ring = u * s * 0.5 + self.turbulence * rough;
                1. - (2. * (ring - ring.floor()) - 1.).abs()
            }
            Kind::Marble => {
                let k = f64::from((scale >> 2).max(1));
                let rough = fbm(u, v, (scale >> 1).max(1), self.octaves, seed);
                0.5 + 0.5 * (TAU * (k * (u + v) + self.turbulence * rough)).sin()
            }
        }
    }

    /// The bytes that a page hands to its graphics processor, four a texel, the first row at v = 0.
    pub fn pixels(&self, usage: Usage) -> Vec<[u8; 4]> {
        let n = SIZE;
        let place = |k: usize| k as f64 / n as f64;
        // Single precision, as the page keeps them.
        let field: Vec<f64> = (0..n * n)
            .map(|k| f64::from(self.field(place(k % n), place(k / n)) as f32))
            .collect();
        let byte = |v: f64| (v * 255. + 0.5).floor() as u8;
        if usage == Usage::Normal {
            let high = |x: usize, y: usize| field[y % n * n + x % n];
            return (0..n * n)
                .map(|k| {
                    let (x, y) = (k % n, k / n);
                    let dx = (high(x + 1, y) - high(x + n - 1, y)) * 3.;
                    let dy = (high(x, y + 1) - high(x, y + n - 1)) * 3.;
                    let long = (dx * dx + dy * dy + 1.).sqrt();
                    let half = |v: f64| byte(v / long * 0.5 + 0.5);
                    [half(-dx), half(-dy), half(1.), 255]
                })
                .collect();
        }
        let [a, b] = self.colors;
        // The transfer of Three.js, whose power is rounded.
        let shown = |v: f64| {
            byte(if v < 0.003_130_8 {
                v * 12.92
            } else {
                1.055 * v.powf(0.41666) - 0.055
            })
        };
        field
            .iter()
            .map(|&f| {
                let c = a + (b - a) * f;
                let seen = !(self.cutout && f >= 0.5);
                [
                    shown(c.x),
                    shown(c.y),
                    shown(c.z),
                    if seen { 255 } else { 0 },
                ]
            })
            .collect()
    }
}

/// A texture as one of its readers finds it: linear colours, or plain numbers.
#[derive(PartialEq)]
pub(crate) struct Texels {
    spec: Option<Spec>,
    usage: Usage,
    width: usize,
    height: usize,
    bytes: Vec<[u8; 4]>,
    /// What a byte stands for.
    worth: [f64; 256],
}
impl std::fmt::Debug for Texels {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(
            f,
            "Texels({:?}, {:?}, {}x{})",
            self.spec.map(|s| s.kind),
            self.usage,
            self.width,
            self.height
        )
    }
}
impl Texels {
    fn worth(usage: Usage) -> [f64; 256] {
        std::array::from_fn(|byte| {
            let v = byte as f64 / 255.;
            match usage {
                Usage::Color if v <= 0.04045 => v / 12.92,
                Usage::Color => ((v + 0.055) / 1.055).powf(2.4),
                _ => v,
            }
        })
    }
    pub fn new(spec: Spec, usage: Usage) -> Self {
        Self {
            bytes: spec.pixels(usage),
            spec: Some(spec),
            usage,
            width: SIZE,
            height: SIZE,
            worth: Self::worth(usage),
        }
    }
    pub fn bitmap(width: usize, height: usize, bytes: Vec<[u8; 4]>, usage: Usage) -> Self {
        debug_assert_eq!(width * height, bytes.len());
        Self {
            spec: None,
            usage,
            width,
            height,
            bytes,
            worth: Self::worth(usage),
        }
    }
    pub fn pixels(&self) -> usize {
        self.bytes.len()
    }
    #[cfg(feature = "gpu")]
    pub fn bitmap_descriptor(&self) -> [usize; 3] {
        let usage = match self.usage {
            Usage::Color => 0,
            Usage::Data => 1,
            Usage::Normal => 2,
        };
        [self.width, self.height, usage]
    }
    #[cfg(feature = "gpu")]
    pub fn is_bitmap(&self) -> bool {
        self.spec.is_none()
    }
    /// The very bytes that a page hands to its graphics processor.
    #[cfg(feature = "gpu")]
    pub fn bytes(&self) -> &[[u8; 4]] {
        &self.bytes
    }
    pub fn is(&self, spec: &Spec, usage: Usage) -> bool {
        self.usage == usage && self.spec.as_ref() == Some(spec)
    }
    /// The texel that holds a place, on a tile that repeats: a page asks for the nearest. The fourth number is the alpha.
    pub fn at(&self, u: f64, v: f64) -> (V, f64) {
        let index = |x: f64, size: usize| ((x - x.floor()) * size as f64) as usize % size;
        let [r, g, b, a] = self.bytes[index(v, self.height) * self.width + index(u, self.width)];
        let worth = |byte: u8| self.worth[usize::from(byte)];
        (V::new(worth(r), worth(g), worth(b)), f64::from(a) / 255.)
    }
}
