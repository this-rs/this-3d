//! Free gravity waves released by changes in motorboat speed.

use super::{SwellError, negative_exp, ramp, sin_cos, sqrt, trail, wake_height};
use core::f64::consts::TAU;

/// Number of cross-track samples.
pub const WIDTH: usize = 128;
/// Number of samples along the course.
pub const HEIGHT: usize = 256;
/// Number of samples in the elevation map.
pub const LEN: usize = WIDTH * HEIGHT;
/// Number of f64 elements needed for two complex profiles and a spectrum.
pub const SCRATCH: usize = LEN * 6;

type Complex = [f64; 2];

// Both axes are powers of two. The shorter transforms use a subset of
// the same roots, with the conjugates used for the inverse transform.
struct Fft {
    roots: [Complex; HEIGHT / 2],
}

impl Fft {
    fn new() -> Self {
        let roots = core::array::from_fn(|i| {
            let (s, c) = sin_cos(-TAU * i as f64 / HEIGHT as f64);
            [c, s]
        });
        Self { roots }
    }

    fn line(&self, values: &mut [Complex], inverse: bool) {
        let shift = usize::BITS - values.len().ilog2();
        for i in 1..values.len() {
            let j = i.reverse_bits() >> shift;
            if j > i {
                values.swap(i, j);
            }
        }
        let mut step = 2;
        while step <= values.len() {
            let stride = HEIGHT / step;
            for block in values.chunks_exact_mut(step) {
                let (left, right) = block.split_at_mut(step / 2);
                for (i, (a, b)) in left.iter_mut().zip(right).enumerate() {
                    let [c, s] = self.roots[i * stride];
                    let s = if inverse { -s } else { s };
                    let re = b[0] * c - b[1] * s;
                    let im = b[0] * s + b[1] * c;
                    *b = [a[0] - re, a[1] - im];
                    *a = [a[0] + re, a[1] + im];
                }
            }
            step *= 2;
        }
    }

    // Keep the order identical to the Web calculation. The caller handles
    // normalization when extracting real elevations from the inverse.
    fn transform(&self, field: &mut [Complex], inverse: bool) {
        let (rows, _) = field.as_chunks_mut::<WIDTH>();
        for row in rows.iter_mut() {
            self.line(row, inverse);
        }
        let mut column = [[0.0; 2]; HEIGHT];
        for x in 0..WIDTH {
            for (row, value) in rows.iter().zip(&mut column) {
                *value = row[x];
            }
            self.line(&mut column, inverse);
            for (row, value) in rows.iter_mut().zip(&column) {
                row[x] = *value;
            }
        }
    }
}

// The array samples 32 × 64 m. Frequencies after the Nyquist bin are
// negative. The deep-water gravity wave dispersion relation is ω² = g |k|.
fn wave_number(i: usize, n: usize) -> f64 {
    let signed = if i <= n / 2 {
        i as f64
    } else {
        i as f64 - n as f64
    };
    TAU * signed / (0.25 * n as f64)
}

fn mode(i: usize, kd: f64) -> (f64, f64) {
    let kx = wave_number(i, WIDTH);
    let k = sqrt(kx * kx + kd * kd);
    (k, sqrt(9.81 * k))
}

fn profile(fft: &Fft, field: &mut [Complex], speed: f64) -> Result<(), SwellError> {
    field.fill([0.0; 2]);
    if speed == 0.0 {
        return Ok(());
    }
    // Sample one half of the symmetric pressure profile and taper it to
    // zero away from the hull to leave room for the free waves to travel.
    for j in 52..=168 {
        let d = (j as f64 - 64.0) * 0.25;
        let centre = j * WIDTH + 64;
        for i in 0..=56 {
            let x = i as f64 * 0.25;
            let h = wake_height(x, d, speed)?
                * (1.0 - ramp(16.0, 26.0, d))
                * (1.0 - ramp(10.0, 14.0, x));
            field[centre - i][0] = h;
            field[centre + i][0] = h;
        }
    }
    fft.transform(field, false);

    // Store height and vertical velocity as H - i V/ω. Translating the
    // steady field gives V = i kd U H. Limit this term for modes far from
    // resonance, leaving the mean and self-conjugate axial bins alone.
    for (j, row) in field.as_chunks_mut::<WIDTH>().0.iter_mut().enumerate() {
        if j == 0 || j == HEIGHT / 2 {
            continue;
        }
        let kd = wave_number(j, HEIGHT);
        for (i, value) in row.iter_mut().enumerate() {
            let (_, omega) = mode(i, kd);
            let factor = 1.0 + (kd * speed / omega).clamp(-1.0, 1.0);
            value[0] *= factor;
            value[1] *= factor;
        }
    }
    Ok(())
}

const LIFETIME: f64 = 6.0;
const RANGE: f64 = 34.0;

// Work backwards over actual speed changes. Once a whole interval has
// erased the spectrum, all earlier history drops out of the recurrence.
fn recent(time: f64, course: &[(f64, f64)]) -> Option<&[(f64, f64)]> {
    let end = course.partition_point(|&(stamp, _)| stamp <= time);
    let mut next = time;
    let mut first = None;
    for i in (1..end).rev() {
        let (stamp, speed) = course[i];
        if speed == course[i - 1].1 {
            continue;
        }
        let dt = next - stamp;
        if dt >= LIFETIME || dt * speed >= RANGE {
            break;
        }
        next = stamp;
        first = Some(i - 1);
    }
    first.map(|start| &course[start..end])
}

fn propagate(spectrum: &mut [Complex], dt: f64, distance: f64) {
    if dt == 0.0 {
        return;
    }
    let fade = (1.0 - ramp(4.5, LIFETIME, dt)) * (1.0 - ramp(24.0, RANGE, distance));
    for (j, row) in spectrum.as_chunks_mut::<WIDTH>().0.iter_mut().enumerate() {
        let kd = wave_number(j, HEIGHT);
        for (i, value) in row.iter_mut().enumerate() {
            let (k, omega) = mode(i, kd);
            // Translation by the boat's displacement keeps the free wave
            // in the water frame even as the sampling grid follows the boat.
            let (s, c) = sin_cos(omega * dt - kd * distance);
            let amp = fade * negative_exp(-(0.38 + 0.024 * k * k) * dt - 0.094 * distance);
            let [re, im] = *value;
            *value = [(re * c - im * s) * amp, (re * s + im * c) * amp];
        }
    }
}

/// Reconstruct the free-wave correction to [super::wake_height] at `time`
/// seconds using the speed history accepted by [trail::cruise].
///
/// Pass exactly [SCRATCH] f64 working elements and [LEN] f32 output elements.
/// The row-major output is in metres with 0.25 m spacing. Column 64, row 64
/// marks the hull centre, with increasing rows pointing aft. The steady hull
/// profile and the aerated layer from [trail::wash] are separate contributions.
///
/// Returns false and clears the output when no recent change contributes.
/// Invalid time, course or buffer lengths yield [SwellError::InvalidSample]
/// without modifying either buffer.
pub fn release(
    time: f64,
    course: &[(f64, f64)],
    scratch: &mut [f64],
    heights: &mut [f32],
) -> Result<bool, SwellError> {
    if scratch.len() != SCRATCH || heights.len() != LEN {
        return Err(SwellError::InvalidSample);
    }
    trail::cruise(time, course)?;
    let Some(history) = recent(time, course) else {
        heights.fill(0.0);
        return Ok(false);
    };

    let fft = Fft::new();
    let (spectrum, profiles) = scratch.as_chunks_mut::<2>().0.split_at_mut(LEN);
    let (mut current, mut next) = profiles.split_at_mut(LEN);
    spectrum.fill([0.0; 2]);
    let mut speed = history[0].1;
    let mut previous = history[1].0;
    profile(&fft, current, speed)?;
    for &(stamp, new_speed) in &history[1..] {
        if new_speed == speed {
            continue;
        }
        let dt = stamp - previous;
        propagate(spectrum, dt, dt * speed);
        profile(&fft, next, new_speed)?;
        // The disappearing steady displacement becomes a free wave. At
        // the change itself the total elevation stays continuous.
        for ((value, old), new) in spectrum.iter_mut().zip(current.iter()).zip(next.iter()) {
            value[0] += old[0] - new[0];
            value[1] += old[1] - new[1];
        }
        core::mem::swap(&mut current, &mut next);
        previous = stamp;
        speed = new_speed;
    }
    let dt = time - previous;
    propagate(spectrum, dt, dt * speed);
    fft.transform(spectrum, true);
    for (h, value) in heights.iter_mut().zip(spectrum) {
        *h = (value[0] / LEN as f64) as f32;
    }
    Ok(true)
}
