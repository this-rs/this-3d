//! Seeded procedural relief: a [`HeightField`] that can be sampled anywhere.
//!
//! A [`ReliefRecipe`] is plain data. [`Relief::new`] validates it once and
//! returns a pure function of `(x, z)`: no global pass, no normalisation over
//! a finite extent, no state. Two chunks generated separately therefore agree
//! on every shared sample, and a recipe gives the same bits on every target:
//! the evaluation uses only IEEE-754 `+ - * /`, comparisons and integer
//! hashing — no platform maths, no fused multiply-add, no lookup table.
//!
//! The height is a sum of gradient-noise octaves (optionally folded into
//! ridges), reshaped into terraces, plus an escarpment layer for cliffs.
//! [`ReliefRecipe::fingerprint`] identifies a recipe; chunks generated from a
//! [`Relief`] carry it in [`ChunkKey::field`](crate::chunks::ChunkKey), so two
//! recipes never share a chunk key, even with the same seed.

use crate::chunks::{HeightField, MAX_HEIGHT};
use alloc::vec::Vec;
use core::fmt;

/// Most octaves one recipe may sum.
pub const MAX_OCTAVES: u32 = 12;
/// Largest [`Relief::sample_grid`] side, in samples.
pub const MAX_GRID_SIDE: usize = 4097;
/// Largest coordinate magnitude, in metres, a relief accepts.
pub const MAX_COORDINATE: f64 = 1.0e9;
/// Version of the relief algorithm, part of every recipe fingerprint. It
/// changes whenever a recipe would give different heights.
pub const RELIEF_VERSION: u32 = 1;

/// The settings of one relief. Every field is a finite number in the range
/// its documentation gives; [`Relief::new`] rejects anything else.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct ReliefRecipe {
    /// Any value; a different seed gives an unrelated relief.
    pub seed: u64,
    /// Height of the lowest ground, in metres, `-1e6..=1e6`.
    pub base: f64,
    /// Height span of the octave sum, in metres, `0..=20000`.
    pub amplitude: f64,
    /// Horizontal size of the largest features, in metres, `1..=1e6`.
    pub wavelength: f64,
    /// Number of octaves, `1..=`[`MAX_OCTAVES`].
    pub octaves: u32,
    /// Frequency ratio between two octaves, `1.5..=4`.
    pub lacunarity: f64,
    /// Amplitude ratio between two octaves, `0..=1`.
    pub gain: f64,
    /// `0` keeps rolling hills, `1` folds every octave into sharp ridges, `0..=1`.
    pub ridge: f64,
    /// Height of one terrace, in metres, `0..=10000`; `0` disables terraces.
    pub terrace_step: f64,
    /// `0` leaves the slope untouched, `1` gives flat treads and steep risers, `0..=1`.
    pub terrace_strength: f64,
    /// Height of the escarpments, in metres, `0..=10000`; `0` disables cliffs.
    pub cliff_height: f64,
    /// Horizontal size of the plateaus the cliffs bound, in metres, `1..=1e6`.
    pub cliff_wavelength: f64,
    /// `0` gives a gentle ramp, `1` a near-vertical face, `0..=1`.
    pub cliff_sharpness: f64,
}

impl Default for ReliefRecipe {
    /// Rolling hills 120 m high with 600 m features, no terraces, no cliffs.
    fn default() -> Self {
        Self {
            seed: 1,
            base: 0.0,
            amplitude: 120.0,
            wavelength: 600.0,
            octaves: 6,
            lacunarity: 2.0,
            gain: 0.5,
            ridge: 0.0,
            terrace_step: 0.0,
            terrace_strength: 0.0,
            cliff_height: 0.0,
            cliff_wavelength: 800.0,
            cliff_sharpness: 0.8,
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ReliefError {
    /// The named recipe field is not finite or leaves its documented range.
    InvalidField(&'static str),
    /// A grid side is zero or above [`MAX_GRID_SIDE`], or its step or origin
    /// is not finite, not positive or beyond [`MAX_COORDINATE`].
    InvalidGrid,
}

impl fmt::Display for ReliefError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::InvalidField(name) => {
                write!(f, "relief recipe field `{name}` must be ")?;
                match RECIPE_RANGES.iter().find(|range| range.0 == *name) {
                    Some((_, min, max)) => write!(f, "a finite number in {min}..={max}"),
                    None if *name == "latitude" => f.write_str("a finite number in -90..=90"),
                    None if *name == "longitude" => f.write_str("a finite number in -180..=180"),
                    None => write!(f, "an integer in 1..={MAX_OCTAVES}"),
                }
            }
            Self::InvalidGrid => f.write_str("invalid relief sample grid"),
        }
    }
}

impl core::error::Error for ReliefError {}

/// The documented range of every numeric recipe field, in declaration order:
/// `(name, min, max)`. Hosts can build their own validation messages or
/// editors from it instead of copying the numbers.
pub const RECIPE_RANGES: [(&str, f64, f64); 11] = [
    ("base", -1.0e6, 1.0e6),
    ("amplitude", 0.0, 20_000.0),
    ("wavelength", 1.0, 1.0e6),
    ("lacunarity", 1.5, 4.0),
    ("gain", 0.0, 1.0),
    ("ridge", 0.0, 1.0),
    ("terrace_step", 0.0, 10_000.0),
    ("terrace_strength", 0.0, 1.0),
    ("cliff_height", 0.0, 10_000.0),
    ("cliff_wavelength", 1.0, 1.0e6),
    ("cliff_sharpness", 0.0, 1.0),
];

impl ReliefRecipe {
    fn numbers(&self) -> [f64; 11] {
        [
            self.base,
            self.amplitude,
            self.wavelength,
            self.lacunarity,
            self.gain,
            self.ridge,
            self.terrace_step,
            self.terrace_strength,
            self.cliff_height,
            self.cliff_wavelength,
            self.cliff_sharpness,
        ]
    }

    /// A stable 64-bit identity of the recipe: FNV-1a over
    /// [`RELIEF_VERSION`], the seed, the bits of every number in declaration
    /// order (`-0.0` counted as `0.0`) and the octave count. The same recipe
    /// gives the same value on every target and in every release that keeps
    /// [`RELIEF_VERSION`]; any changed field gives another, barring a 64-bit
    /// collision. It is never `0`, the "not identified" value of
    /// [`HeightField::identity`].
    pub fn fingerprint(&self) -> u64 {
        let mut hash = 0xCBF2_9CE4_8422_2325_u64;
        let mut feed = |word: u64| {
            for byte in word.to_le_bytes() {
                hash = (hash ^ u64::from(byte)).wrapping_mul(0x0000_0100_0000_01B3);
            }
        };
        feed(u64::from(RELIEF_VERSION));
        feed(self.seed);
        for value in self.numbers() {
            feed((value + 0.0).to_bits());
        }
        feed(u64::from(self.octaves));
        hash.max(1)
    }

    /// Checks every field against [`RECIPE_RANGES`] and the octave limit.
    pub fn validate(&self) -> Result<(), ReliefError> {
        for (value, (name, min, max)) in self.numbers().into_iter().zip(RECIPE_RANGES) {
            if !value.is_finite() || value < min || value > max {
                return Err(ReliefError::InvalidField(name));
            }
        }
        if !(1..=MAX_OCTAVES).contains(&self.octaves) {
            return Err(ReliefError::InvalidField("octaves"));
        }
        Ok(())
    }
}

/// Sixteen unit gradients, 22.5° apart, written as literals so that no
/// trigonometric function is ever evaluated.
const GRADIENTS: [[f64; 2]; 16] = {
    const A: f64 = 0.923_879_532_511_286_7;
    const B: f64 = 0.382_683_432_365_089_8;
    const C: f64 = core::f64::consts::FRAC_1_SQRT_2;
    [
        [1.0, 0.0],
        [A, B],
        [C, C],
        [B, A],
        [0.0, 1.0],
        [-B, A],
        [-C, C],
        [-A, B],
        [-1.0, 0.0],
        [-A, -B],
        [-C, -C],
        [-B, -A],
        [0.0, -1.0],
        [B, -A],
        [C, -C],
        [A, -B],
    ]
};

/// Largest integer not above `v`, for `|v| < 2^53`.
#[inline]
fn floor(v: f64) -> i64 {
    let i = v as i64;
    if (i as f64) > v { i - 1 } else { i }
}

#[inline]
fn mix(mut z: u64) -> u64 {
    z = (z ^ (z >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
    z = (z ^ (z >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
    z ^ (z >> 31)
}

#[inline]
fn gradient(key: u64, ix: i64, iz: i64) -> [f64; 2] {
    let h = mix(key
        ^ (ix as u64).wrapping_mul(0x9E37_79B9_7F4A_7C15)
        ^ (iz as u64).wrapping_mul(0xC2B2_AE3D_27D4_EB4F));
    GRADIENTS[(h >> 60) as usize]
}

#[inline]
fn fade(t: f64) -> f64 {
    t * t * t * (t * (t * 6.0 - 15.0) + 10.0)
}

/// Gradient noise in `[-1, 1]`: with unit gradients the raw value stays
/// within `±√2/2`, so the `√2` factor is a strict bound, not an estimate.
#[inline]
fn noise(key: u64, x: f64, z: f64) -> f64 {
    let (ix, iz) = (floor(x), floor(z));
    let (fx, fz) = (x - ix as f64, z - iz as f64);
    let dot = |dx: i64, dz: i64| {
        let g = gradient(key, ix + dx, iz + dz);
        g[0] * (fx - dx as f64) + g[1] * (fz - dz as f64)
    };
    let (u, v) = (fade(fx), fade(fz));
    let near = dot(0, 0) + u * (dot(1, 0) - dot(0, 0));
    let far = dot(0, 1) + u * (dot(1, 1) - dot(0, 1));
    let value = (near + v * (far - near)) * core::f64::consts::SQRT_2;
    value.clamp(-1.0, 1.0)
}

#[inline]
fn smoothstep(edge0: f64, edge1: f64, v: f64) -> f64 {
    let t = ((v - edge0) / (edge1 - edge0)).clamp(0.0, 1.0);
    t * t * (3.0 - 2.0 * t)
}

#[derive(Clone, Copy, Debug, PartialEq)]
struct Octave {
    key: u64,
    frequency: f64,
    weight: f64,
    offset: [f64; 2],
}

/// A validated relief, ready to sample. Cheap to copy; holds no heap data.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Relief {
    recipe: ReliefRecipe,
    octaves: [Octave; MAX_OCTAVES as usize],
    cliff_key: u64,
    cliff_half_band: f64,
}

impl Relief {
    pub fn new(recipe: ReliefRecipe) -> Result<Self, ReliefError> {
        recipe.validate()?;
        let mut octaves = [Octave {
            key: 0,
            frequency: 0.0,
            weight: 0.0,
            offset: [0.0; 2],
        }; MAX_OCTAVES as usize];
        let (mut frequency, mut weight, mut total) = (1.0 / recipe.wavelength, 1.0, 0.0);
        for (i, octave) in octaves.iter_mut().take(recipe.octaves as usize).enumerate() {
            let key = mix(recipe.seed ^ (i as u64 + 1).wrapping_mul(0xD6E8_FEB8_6659_FD93));
            // A per-octave lattice offset in [0, 1): octaves never share their zeros.
            let offset = [
                (mix(key ^ 1) >> 11) as f64 / (1u64 << 53) as f64,
                (mix(key ^ 2) >> 11) as f64 / (1u64 << 53) as f64,
            ];
            *octave = Octave {
                key,
                frequency,
                weight,
                offset,
            };
            total += weight;
            frequency *= recipe.lacunarity;
            weight *= recipe.gain;
        }
        for octave in &mut octaves {
            octave.weight /= total;
        }
        Ok(Self {
            recipe,
            octaves,
            cliff_key: mix(recipe.seed ^ 0xA076_1D64_78BD_642F),
            // Sharpness 0 spreads the face over the whole mask range; 1 over 2 % of it.
            cliff_half_band: 0.5 - 0.49 * recipe.cliff_sharpness,
        })
    }

    pub fn recipe(&self) -> ReliefRecipe {
        self.recipe
    }

    /// Bounds no sample can leave: `(lowest, highest)` in metres. A terrace
    /// riser may overshoot the octave sum by less than one step.
    pub fn bounds(&self) -> (f64, f64) {
        let r = &self.recipe;
        (
            r.base,
            r.base + r.amplitude + r.terrace_step * r.terrace_strength + r.cliff_height,
        )
    }

    /// Height in metres at a world-space point. Points beyond
    /// [`MAX_COORDINATE`] are clamped to it.
    pub fn sample(&self, x: f64, z: f64) -> f64 {
        let r = &self.recipe;
        let x = x.clamp(-MAX_COORDINATE, MAX_COORDINATE);
        let z = z.clamp(-MAX_COORDINATE, MAX_COORDINATE);
        let mut sum = 0.0;
        for octave in &self.octaves[..r.octaves as usize] {
            let n = noise(
                octave.key,
                x * octave.frequency + octave.offset[0],
                z * octave.frequency + octave.offset[1],
            );
            let folded = 1.0 - n.abs();
            let ridged = 2.0 * folded * folded - 1.0;
            sum += octave.weight * (n + r.ridge * (ridged - n));
        }
        let mut height = r.amplitude * (0.5 + 0.5 * sum).clamp(0.0, 1.0);
        if r.terrace_step > 0.0 && r.terrace_strength > 0.0 {
            let steps = height / r.terrace_step;
            let whole = floor(steps) as f64;
            let t = steps - whole;
            // Flat tread over three quarters of a step, then the riser.
            let riser = smoothstep(0.75, 1.0, t);
            height = r.terrace_step * (whole + t + r.terrace_strength * (riser - t));
        }
        if r.cliff_height > 0.0 {
            let mask = noise(
                self.cliff_key,
                x / r.cliff_wavelength,
                z / r.cliff_wavelength,
            );
            height +=
                r.cliff_height * smoothstep(-self.cliff_half_band, self.cliff_half_band, mask);
        }
        r.base + height
    }

    /// Row-major heights of a regular grid: `rows` rows from `z0` towards
    /// `+z`, each of `columns` samples from `x0` towards `+x`, `step` metres
    /// apart. Sample `(i, j)` is taken at `(x0 + i·step, z0 + j·step)`
    /// exactly, so grids that share those points share their bits.
    pub fn sample_grid(
        &self,
        x0: f64,
        z0: f64,
        step: f64,
        columns: usize,
        rows: usize,
    ) -> Result<Vec<f32>, ReliefError> {
        let side = |n: usize| (1..=MAX_GRID_SIDE).contains(&n);
        let reach = |origin: f64, n: usize| origin.abs() + step * n as f64 <= MAX_COORDINATE;
        if !side(columns)
            || !side(rows)
            || !(step.is_finite() && step > 0.0)
            || !(x0.is_finite() && z0.is_finite())
            || !reach(x0, columns)
            || !reach(z0, rows)
        {
            return Err(ReliefError::InvalidGrid);
        }
        let mut heights = Vec::with_capacity(columns * rows);
        for j in 0..rows {
            let z = z0 + j as f64 * step;
            for i in 0..columns {
                heights.push(self.sample(x0 + i as f64 * step, z) as f32);
            }
        }
        Ok(heights)
    }
}

impl HeightField for Relief {
    fn height(&self, x: f64, z: f64) -> f64 {
        self.sample(x, z)
    }

    fn identity(&self) -> u64 {
        self.recipe.fingerprint()
    }
}

// Every accepted recipe stays far inside the chunk height limit.
const _: () = assert!(1.0e6 + 20_000.0 + 10_000.0 + 10_000.0 < MAX_HEIGHT);
