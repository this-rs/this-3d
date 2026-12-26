//! Directional Gerstner surface with finite-depth dispersion, in SI units.
//! Wind controls an illustrative spectrum. The 24 modes do not exchange
//! energy with each other, break or interact with obstacles.
//!
//! The Web twin is `web/presentation/swell.js`. Both sides use the same
//! arithmetic, including argument reduction and the order of summation.
use crate::fluid::sqrt;
use core::f64::consts::{FRAC_PI_2, LN_2, TAU};

pub mod release;
pub mod trail;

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

/// Estimated foam coverage on a surface particle. The two fractions
/// occupy disjoint parts of the patch and sum to at most one.
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct FoamSample {
    /// Instantaneous production rate on uncovered water, in 1/s.
    pub source: f64,
    /// Area fraction covered by newly formed foam.
    pub fresh: f64,
    /// Area fraction covered by the decaying wake.
    pub residual: f64,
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
        validate_sample(x, z, time)?;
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

    /// Estimate foam at the same labels, time and input limits as [Self::sample].
    /// Reconstruct four seconds of the particle's history for each query,
    /// independent of the order or frame rate of earlier calls.
    pub fn foam(&self, x: f64, z: f64, time: f64) -> Result<FoamSample, SwellError> {
        validate_sample(x, z, time)?;
        const DT: f64 = 0.125;
        const STEPS: usize = 32;
        // Rows store the three components of I minus the horizontal
        // Jacobian and the downward acceleration in units of gravity.
        let mut history = [[0.0; 4]; STEPS + 1];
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
            let (s, c) = sin_cos(omega * DT);
            // Walking backwards increases phase by omega * DT each row.
            let mut a = amplitude * sin;
            let mut prior = a * c - amplitude * cos * s;
            for row in &mut history {
                row[0] += q * kx * kx * a;
                row[1] += q * kx * kz * a;
                row[2] += q * kz * kz * a;
                row[3] += omega * omega / 9.81 * a;
                (prior, a) = (a, 2.0 * c * a - prior);
            }
        }

        let mut foam = FoamSample::default();
        let area = |[xx, xz, zz, _]: [f64; 4]| (1.0 - xx) * (1.0 - zz) - xz * xz;
        let mut previous = area(history[STEPS]);
        for &row in history[..STEPS].iter().rev() {
            let [xx, xz, zz, down] = row;
            let current = area(row);
            let strain = 0.5 * (xx + zz + sqrt((xx - zz) * (xx - zz) + 4.0 * xz * xz));
            let convergence = ((previous - current) / (previous * DT)).max(0.0);
            previous = current;
            foam.source = 18.0
                * convergence
                * ramp(0.135, 0.30, strain)
                * ramp(0.22, 0.5, down)
                * down.max(0.0);
            // Transfer foam to the wake before applying implicit production
            // on the remaining uncovered fraction.
            foam.residual = (foam.residual + 0.25 * foam.fresh) / 1.16;
            foam.fresh *= 0.75;
            foam.fresh +=
                (1.0 - foam.fresh - foam.residual) * (DT * foam.source / (1.0 + DT * foam.source));
        }
        Ok(foam)
    }
}

fn validate_sample(x: f64, z: f64, time: f64) -> Result<(), SwellError> {
    if ![x, z, time].iter().all(|v| v.abs() <= 1e7) {
        return Err(SwellError::InvalidSample);
    }
    Ok(())
}

fn ramp(lo: f64, hi: f64, value: f64) -> f64 {
    let u = ((value - lo) / (hi - lo)).clamp(0.0, 1.0);
    u * u * (3.0 - 2.0 * u)
}

/// Vertical offset in metres due to a 5.6 m motorboat at steady speed.
/// Coordinates relative to the boat centre are in metres, positive aft,
/// with the same magnitude limit as [Swell::sample]. Speed is in [0, 14] m/s.
pub fn wake_height(cross_track: f64, aft: f64, speed: f64) -> Result<f64, SwellError> {
    validate_sample(cross_track, aft, speed)?;
    if !(0.0..=14.0).contains(&speed) {
        return Err(SwellError::InvalidSample);
    }
    if speed == 0.0 || !(-3.0..=90.0).contains(&aft) {
        return Ok(0.0);
    }
    let x = cross_track.abs();
    let froude = speed / sqrt(9.81 * 5.6);
    let spread = 0.3535534 * (1.16 / froude.max(0.01)).min(1.0);
    let front = 0.16 + (aft + 2.6).max(0.0) * spread;
    if x > front + 6.0 {
        return Ok(0.0);
    }

    // Near-field bow pressure and the closing hollow behind the transom.
    let flank = x - front;
    let d = aft.max(0.0);
    let s = (aft - 2.25).max(0.0);
    let bow = ramp(-2.75, -1.15, aft) * negative_exp(-0.30 * d);
    let width = 0.32 + 0.04 * d;
    let bell = |v: f64| negative_exp(-v * v);
    let mut h = bow * (0.32 * bell(flank / width) - 0.175 * bell((flank + 0.58) / (width * 1.6)));
    let release = ramp(1.95, 2.96, aft);
    let seam = 0.87 - 0.26 * s;
    h += release
        * bell(s / 4.0)
        * (0.12 * (bell((x - seam) / 0.39) + bell((x + seam) / 0.39))
            - 0.18 * bell(x / 0.65) * bell(s / 1.85));

    // Two divergent packets, each evaluated along its deep-water group ray.
    // For t = tan(theta), k_parallel = g*sqrt(1+t²)/U² and k_perp = t*k_parallel.
    let speed2 = speed * speed;
    let k = 9.81 / speed2.max(2.25);
    let packet = |a: f64, b: f64, t: f64| {
        let centre = a * t / (1.0 + 2.0 * t * t);
        let phase = k * sqrt(1.0 + t * t) * (a - b * t);
        sin_cos(phase).1 * bell((b - centre) / (0.74 + 0.089 * a))
    };
    let slope = (0.52 * speed).max(0.88);
    let wedge = ramp(-0.72, 0.45, -flank) * ramp(0.0, 0.84, x) * negative_exp(-0.052 * d);
    h += wedge
        * (0.161 * ramp(0.0, 3.8, d) * packet(d + 2.6, x - 0.24, slope)
            + 0.093 * release * packet(s, x - 0.86, 1.37 * slope));
    // Small-angle expansion of the transverse branch.
    let phase = k * (aft - 2.25 - 0.5 * x * x / (1.0 + s));
    h +=
        0.119 * sin_cos(phase).0 * bell(x / (1.0 + 0.145 * d)) * release * negative_exp(-0.091 * s);
    Ok(speed2 / (12.0 + speed2) * h)
}

// no_std counterpart of portable-math.js exponential for x <= 0. Both
// powers of two are normal even when the final result is subnormal.
fn negative_exp(x: f64) -> f64 {
    if x < -745.0 {
        return 0.0;
    }
    let n = floor_i32(x / LN_2 + 0.5);
    let r = x - f64::from(n) * 0.6931471803691238 - f64::from(n) * 1.9082149292705877e-10;
    let mut y = 1.0;
    for k in (1..=14).rev() {
        y = 1.0 + r * y / f64::from(k);
    }
    let half = n.div_euclid(2);
    let two_to = |e: i32| f64::from_bits(((e + 1023) as u64) << 52);
    y * two_to(half) * two_to(n - half)
}

fn floor_i32(x: f64) -> i32 {
    let n = x as i32;
    n - i32::from(x < f64::from(n))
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
    let n = floor_i32(x / FRAC_PI_2 + 0.5);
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
