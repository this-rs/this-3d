//! Directional Gerstner surface with finite-depth dispersion, in SI units.
//! Wind controls an illustrative spectrum. The 24 modes do not exchange
//! energy with each other, break or interact with obstacles.
//!
//! The Web twin is `web/presentation/swell.js`. Both sides use the same
//! arithmetic, including argument reduction and the order of summation.
use crate::fluid::sqrt;
use core::f64::consts::{FRAC_PI_2, TAU};

pub const MODES: usize = 24;

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Wave {
    /// Horizontal wave vector in radians per metre.
    pub kx: f64,
    pub kz: f64,
    pub amplitude: f64,
    /// Angular frequency in radians per second.
    pub omega: f64,
    /// Initial phase in radians.
    pub phase: f64,
    /// Ratio of horizontal to vertical excursion.
    pub steepness: f64,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Sample {
    pub position: [f64; 3],
    pub normal: [f64; 3],
    pub velocity: [f64; 3],
    /// Local horizontal area ratio. Values below one indicate compression.
    pub jacobian: f64,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum SwellError {
    InvalidWind,
    InvalidDirection,
    InvalidDepth,
    InvalidSample,
}

#[derive(Clone, Debug)]
pub struct Swell {
    waves: [Wave; MODES],
    horizontal: [f64; MODES],
}

impl Swell {
    /// Wind speed in [0, 30] m/s, direction from +Z towards +X in radians,
    /// depth in [0.1, 11000] m. The studio defaults are (10, 0.42, 80, 1).
    pub fn new(wind: f64, direction: f64, depth: f64, seed: u32) -> Result<Self, SwellError> {
        if !(0.0..=30.0).contains(&wind) {
            return Err(SwellError::InvalidWind);
        }
        if !direction.is_finite() {
            return Err(SwellError::InvalidDirection);
        }
        if !(0.1..=11_000.0).contains(&depth) {
            return Err(SwellError::InvalidDepth);
        }
        let mut state = seed;
        let mut random = || {
            state = state.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
            f64::from(state) / 4_294_967_296.0
        };

        // Logarithmic wavelength bands and a secondary crossing train.
        let mut band = 31.0;
        let mut height = 0.0;
        let mut slope = 0.0;
        let u = wind / 10.0;
        let strength = u * u / (0.55 + 0.45 * u);
        let mut waves = core::array::from_fn(|i| {
            let length = band * (0.93 + 0.14 * random());
            let k = TAU / length;
            let angle = direction % TAU + (0.35 + 0.029 * i as f64) * (2.0 * random() - 1.0)
                - if i % 5 == 3 { 0.89 } else { 0.0 };
            let amplitude = strength * length * (0.0045 + 0.0058 * random());
            let omega = sqrt(9.81 * k * depth_factor(k * depth));
            let (sin, cos) = sin_cos(angle);
            height += amplitude;
            slope += amplitude * k;
            band *= 0.844;
            Wave {
                kx: k * sin,
                kz: k * cos,
                amplitude,
                omega,
                phase: TAU * random(),
                steepness: 1.0,
            }
        });

        // Respect the bottom even if all troughs align. Keep the sum of
        // horizontal derivative norms below one to prevent overturning.
        let scale = if height > 0.42 * depth {
            0.42 * depth / height
        } else {
            1.0
        };
        let limit = 0.959 * wind / (wind + 1.0);
        let steepness = if slope * scale > limit {
            limit / (slope * scale)
        } else {
            1.0
        };
        let mut horizontal = [0.0; MODES];
        for (i, wave) in waves.iter_mut().enumerate() {
            wave.amplitude *= scale;
            wave.steepness = steepness;
            horizontal[i] = steepness / sqrt(wave.kx * wave.kx + wave.kz * wave.kz);
        }
        Ok(Self { waves, horizontal })
    }

    pub fn waves(&self) -> &[Wave; MODES] {
        &self.waves
    }

    /// Undisplaced particle labels x, z in metres and absolute time in
    /// seconds. Each argument must be finite with magnitude at most 10^7.
    pub fn sample(&self, x: f64, z: f64, time: f64) -> Result<Sample, SwellError> {
        if ![x, z, time].iter().all(|v| v.abs() <= 1e7) {
            return Err(SwellError::InvalidSample);
        }
        let (mut px, mut py, mut pz) = (x, 0.0, z);
        let (mut vx, mut vy, mut vz) = (0.0, 0.0, 0.0);
        // dP/dx = (xx,yx,xz) and dP/dz = (xz,yz,zz).
        let (mut xx, mut xz, mut zz, mut yx, mut yz) = (1.0, 0.0, 1.0, 0.0, 0.0);
        for (w, &q) in self.waves.iter().zip(&self.horizontal) {
            let Wave {
                kx,
                kz,
                amplitude,
                omega,
                phase,
                ..
            } = *w;
            let (sin, cos) = sin_cos(kx * x + kz * z - omega * time + phase);
            let a = amplitude * sin;
            let b = amplitude * cos;
            px += q * kx * b;
            py += a;
            pz += q * kz * b;
            vx += q * kx * a * omega;
            vy -= b * omega;
            vz += q * kz * a * omega;
            xx -= q * kx * kx * a;
            xz -= q * kx * kz * a;
            zz -= q * kz * kz * a;
            yx += kx * b;
            yz += kz * b;
        }

        let nx = yz * xz - zz * yx;
        let ny = zz * xx - xz * xz;
        let nz = xz * yx - xx * yz;
        let length = sqrt(nx * nx + ny * ny + nz * nz);
        Ok(Sample {
            position: [px, py, pz],
            normal: [nx / length, ny / length, nz / length],
            velocity: [vx, vy, vz],
            jacobian: ny,
        })
    }
}

// `no_std` twin of web/src/portable-math.js's turn. The sample limits and
// shortest wavelength keep the nearest quarter-turn well inside i32.
fn sin_cos(x: f64) -> (f64, f64) {
    // At long playback times, reduce whole turns in two exact products
    // before applying the ordinary quarter-turn reduction.
    let x = if x.abs() > 1e5 {
        let turns = (x / TAU) as i32;
        let lo = turns % 8192;
        let hi_tau = 6.2831853069365025;
        x - f64::from(turns - lo) * hi_tau
            - f64::from(lo) * hi_tau
            - f64::from(turns) * 2.430840202602477e-10
    } else {
        x
    };
    let v = x / FRAC_PI_2 + 0.5;
    let n = v as i32;
    let n = n - i32::from(v < f64::from(n));
    let k = f64::from(n);
    let r = x - k * 1.5707963267341256 - k * 6.077100506506192e-11;
    let z = r * r;
    let (mut s, mut c) = (1.0, 1.0);
    for i in (1..=9).rev() {
        let j = 2.0 * f64::from(i);
        s = 1.0 - z * s / (j * (j + 1.0));
        c = 1.0 - z * c / ((j - 1.0) * j);
    }
    s *= r;
    match n & 3 {
        0 => (s, c),
        1 => (c, -s),
        2 => (-s, -c),
        _ => (-c, s),
    }
}

// tanh(kh) via Lambert's continued fraction on [0, 1/4], then repeated
// doubling. At kh >= 20 the binary64 result rounds to exactly one.
fn depth_factor(mut x: f64) -> f64 {
    if x >= 20.0 {
        return 1.0;
    }
    let mut halves = 0;
    while x > 0.25 {
        x *= 0.5;
        halves += 1;
    }
    let mut denominator = 13.0;
    for n in [11, 9, 7, 5, 3, 1] {
        denominator = f64::from(n) + x * x / denominator;
    }
    let mut v = x / denominator;
    for _ in 0..halves {
        v = 2.0 * v / (1.0 + v * v);
    }
    v
}
