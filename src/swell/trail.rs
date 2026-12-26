//! Straight-line motorboat motion and a local map of entrained air.
//!
//! The caller owns all storage. As in `web/presentation/sea-trail.js`, a
//! query reconstructs the recent wash from the course, independent of any
//! preceding query. The steady hull waves are available in [super::wake_height].

use super::{SwellError, floor_i32, negative_exp, sin_cos, sqrt};

const TICKS: f64 = 40.0;
const LIFE: f64 = 5.5;

/// Width and height in texels of the wash map for the chosen quality.
/// The physical footprint is 16 m across the course by 24 m along it.
pub const fn dimensions(high: bool) -> (usize, usize) {
    let scale = if high { 16 } else { 10 };
    (16 * scale, 24 * scale)
}

// Validate the full log, including future changes, even when seeking back.
fn locate(time: f64, course: &[(f64, f64)]) -> Result<(usize, f64), SwellError> {
    if !(0.0..=1e7).contains(&time) || course.first().map(|p| p.0) != Some(0.0) {
        return Err(SwellError::InvalidSample);
    }
    let mut previous = -1.0;
    let mut distance = 0.0;
    let mut index = 0;
    for (i, &(stamp, speed)) in course.iter().enumerate() {
        if !(0.0..=1e7).contains(&stamp) || stamp <= previous || !(0.0..=14.0).contains(&speed) {
            return Err(SwellError::InvalidSample);
        }
        if stamp <= time {
            distance += course[index].1 * (stamp - course[index].0);
            index = i;
        }
        previous = stamp;
    }
    Ok((index, distance + (time - course[index].0) * course[index].1))
}

/// Return the current speed in m/s and integrated distance since time zero
/// in metres. The course is a nonempty log of `(time_seconds, speed_mps)`
/// pairs. Each speed applies from its timestamp until the following change.
///
/// Returns [SwellError::InvalidSample] unless the first timestamp is zero,
/// timestamps strictly increase, all times are in 0..=10⁷ seconds and all
/// speeds are in 0..=14 m/s.
pub fn cruise(time: f64, course: &[(f64, f64)]) -> Result<(f64, f64), SwellError> {
    let (index, distance) = locate(time, course)?;
    Ok((course[index].1, distance))
}

struct Grid<'a> {
    width: usize,
    height: usize,
    cells: &'a mut [f32],
}

impl Grid<'_> {
    // Compact smooth kernel. JS does each multiply and add in binary64,
    // rounding to binary32 on every write to the Float32Array.
    fn deposit(&mut self, x: f64, z: f64, rx: f64, rz: f64, channels: [f64; 4]) {
        let scale = self.width as f64 / 16.0;
        let u = (x + 8.0) * scale - 0.5;
        let v = (z + 4.0) * scale - 0.5;
        let a = rx * scale;
        let b = rz * scale;
        let ia = 1.0 / (a * a);
        let ib = 1.0 / (b * b);
        let x0 = (-floor_i32(a - u)).max(0);
        let x1 = floor_i32(u + a).min(self.width as i32 - 1);
        let y0 = (-floor_i32(b - v)).max(0);
        let y1 = floor_i32(v + b).min(self.height as i32 - 1);
        for j in y0..=y1 {
            let dz = f64::from(j) - v;
            let radius = 1.0 - dz * dz * ib;
            for i in x0..=x1 {
                let dx = f64::from(i) - u;
                let edge = radius - dx * dx * ia;
                if edge <= 0.0 {
                    continue;
                }
                let weight = edge * edge;
                let k = (i as usize + j as usize * self.width) * 4;
                for (cell, amount) in self.cells[k..k + 4].iter_mut().zip(channels) {
                    *cell = (f64::from(*cell) + amount * weight) as f32;
                }
            }
        }
    }

    fn emit(&mut self, tick: i32, born: f64, age: f64, duration: f64, speed: f64, behind: f64) {
        // Signed pre-roll ticks use the same low 32 bits as Math.imul.
        let mut seed = ((tick as u32) ^ 0x2d53_1307).wrapping_mul(0x045d_9f3b);
        let mut random = || {
            seed = seed.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
            f64::from(seed) / 4_294_967_296.0
        };
        let smooth = |x: f64| super::ramp(0.0, 1.0, x);
        let drag = |tau: f64| tau * (1.0 - negative_exp(-age / tau));
        let energetic = speed * speed / (12.0 + speed * speed) * smooth((speed - 0.72) / 3.3);
        let pulse = smooth(age * 24.0) * smooth((LIFE - age) * 2.0);
        let flux = pulse * energetic * speed * duration;
        let shear = drag(0.46);
        let swirl = drag(0.85);
        let jet = drag(0.28);
        let expansion = sqrt(age + 0.012);
        let lift = negative_exp(-2.2 * age);
        let emulsion = negative_exp(-0.69 * age);
        let white = negative_exp(-1.32 * age);
        let start = negative_exp(-10.0 * age);
        let spread = 0.3535534 * (1.16 * sqrt(9.81 * 5.6) / speed).min(1.0);
        let turn = sin_cos(6.7 * born).0 + 0.47 * sin_cos(10.3 * born + 0.74).0;
        for side in [-1.0, 1.0] {
            // Correlated eddies on opposite sides of the propeller jet.
            let eddy = side * turn * swirl;
            let surge =
                sin_cos(4.3 * born + side * 0.84).0 + 0.53 * sin_cos(9.6 * born + side * 2.7).0;
            let phase = 2.6 * born + side * 5.8 * swirl;
            let (sin, cos) = sin_cos(phase);
            let x = side * (0.092 + 0.4 * expansion + 0.33 * eddy + 0.36 * swirl * cos);
            let z = behind + 2.89 + jet * speed * 0.36 + 0.21 * swirl * sin;
            let amount = flux * (1.0 + 0.19 * surge);
            let r = 0.23 + 0.63 * expansion;
            self.deposit(
                x,
                z,
                r * 1.48,
                r * 1.23,
                [0.0, 0.0, amount * 1.4 * emulsion / (r * r), 0.0],
            );
            for _ in 0..3 {
                let dx = (random() - 0.5) * (0.23 + 1.12 * expansion);
                let dz = (random() - 0.5) * (0.23 + 0.64 * expansion);
                let size = (0.135 + 0.245 * expansion) * (0.63 + 0.77 * random());
                let strength = amount / (size * size);
                self.deposit(
                    x + dx,
                    z + dz,
                    size,
                    size * 1.47,
                    [
                        0.66 * start * strength,
                        0.148 * white * strength,
                        0.0,
                        (random() - 0.34) * 0.65 * lift * strength,
                    ],
                );
            }

            // Chines shed parcels outward with some forward momentum.
            for _ in 0..4 {
                let aft = -0.44 + random() * 3.24;
                let chine = 0.96 + 0.084 * surge + 0.06 * random();
                let vx = speed * spread * (0.44 + 1.12 * random()) + 0.42 * surge;
                let sx = side
                    * (chine + vx * shear + 0.23 * eddy + 0.2 * swirl * sin_cos(phase + aft).0);
                let sz = behind + aft - jet * speed * (0.05 + 0.19 * random());
                let size = 0.16 + 0.18 * expansion + 0.095 * random();
                let strength = amount / (size * size);
                self.deposit(
                    sx,
                    sz,
                    size,
                    size * 1.35,
                    [
                        0.61 * start * strength,
                        0.055 * white * strength,
                        0.124 * emulsion * strength,
                        (random() - 0.38) * 0.59 * lift * strength,
                    ],
                );
            }
        }
    }
}

// Match Uint8ClampedArray, including round-to-nearest, ties-to-even.
fn byte(value: f64) -> u8 {
    let value = value.clamp(0.0, 255.0);
    let whole = value as u8;
    let fraction = value - f64::from(whole);
    whole + u8::from(fraction > 0.5 || (fraction == 0.5 && whole & 1 != 0))
}

/// Reconstruct up to 5.5 seconds of wash using the speed log from [cruise].
/// The first speed extends before t = 0. Returns whether the history contains
/// an active emission. Even when inactive, the entire output is refreshed.
///
/// Both buffers must contain exactly `width * height * 4` elements, where
/// [dimensions] gives the size at the selected quality. `cells` is scratch
/// storage. `rgba` contains production, fresh foam, submerged air and surface
/// lift (neutral 128). Rows run from 4 m forward to 20 m aft, with columns
/// spanning −8 to +8 m across the track.
///
/// Returns [SwellError::InvalidSample] for invalid time, course or buffer
/// lengths, leaving both buffers unchanged.
pub fn wash(
    time: f64,
    course: &[(f64, f64)],
    high: bool,
    cells: &mut [f32],
    rgba: &mut [u8],
) -> Result<bool, SwellError> {
    let (width, height) = dimensions(high);
    if cells.len() != width * height * 4 || rgba.len() != cells.len() {
        return Err(SwellError::InvalidSample);
    }
    let (mut index, _) = locate(time, course)?;
    cells.fill(0.0);
    let mut grid = Grid {
        width,
        height,
        cells,
    };
    let mut next = time;
    let mut behind = 0.0;
    let mut active = false;
    let mut tick = floor_i32(time * TICKS);
    while f64::from(tick) > (time - LIFE) * TICKS {
        // Split each 40 Hz interval at speed changes, including short pulses
        // wholly contained between two ticks.
        if index > 0 && course[index].0 == next {
            index -= 1;
        }
        let (stamp, speed) = course[index];
        let boundary = f64::from(tick) / TICKS;
        let born = if index > 0 {
            boundary.max(stamp)
        } else {
            boundary
        };
        let duration = next - born;
        let age = time - born;
        if born == boundary {
            tick -= 1;
        }
        if duration <= 0.0 {
            continue;
        }
        behind += speed * duration;
        next = born;
        if behind > 26.0 {
            break;
        }
        if speed <= 0.72 {
            continue;
        }
        active = true;
        grid.emit(tick + 1, born, age, duration, speed, behind);
    }
    let (samples, _) = grid.cells.as_chunks::<4>();
    let (pixels, _) = rgba.as_chunks_mut::<4>();
    for (sample, pixel) in samples.iter().zip(pixels) {
        for channel in 0..3 {
            let value = f64::from(sample[channel]);
            pixel[channel] = byte(255.0 * value / (1.0 + value));
        }
        let lift = f64::from(sample[3]);
        pixel[3] = byte(128.0 + 127.0 * lift / (1.0 + lift.abs()));
    }
    Ok(active)
}
