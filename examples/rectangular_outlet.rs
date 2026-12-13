//! Reduced ideal aperture witness. Coordinates are expressed as height above
//! the lower lip; this does not rasterize a mesh or evolve spatial momentum.
const WIDTH_M: f64 = 0.030;
const HEIGHT_M: f64 = 0.005;
const G: f64 = 9.81;
const AREA_M2: f64 = 0.010;

/// Integrate sqrt(2g times local pressure head) over the wetted portion of
/// a vertical rectangle. Width zero represents a sealed wall. This witness
/// uses known finite, nonnegative dimensions and imposed discharge factor 1.
fn rate(depth: f64, width: f64, height: f64, gravity: f64) -> f64 {
    if depth <= 0. || width == 0. || height == 0. || gravity == 0. {
        return 0.;
    }
    let wetted = depth.min(height);
    let far = depth.sqrt();
    let near = (depth - wetted).sqrt();
    // Difference of cubes factored for a small aperture under deep water.
    let strip_integral = (2. / 3.) * (wetted / (far + near)) * (depth + far * near + near * near);
    width * (2. * gravity).sqrt() * strip_integral
}

/// Well-mixed finite reservoir above a raised slit. The volume debited from
/// the reservoir is exactly the amount credited as outflow, to roundoff.
/// Implicit endpoint-rate step; the crossing is solved by monotone bisection.
fn step(depth: f64, dt: f64, width: f64) -> (f64, f64) {
    if dt == 0. || rate(depth, width, HEIGHT_M, G) == 0. {
        return (depth, 0.);
    }
    let (mut lo, mut hi) = (0., depth);
    for _ in 0..64 {
        let mid = lo + (hi - lo) * 0.5;
        if mid == lo || mid == hi {
            break;
        }
        let drained = (depth - mid) * AREA_M2;
        if dt * rate(mid, width, HEIGHT_M, G) > drained {
            hi = mid;
        } else {
            lo = mid;
        }
    }
    (lo, (depth - lo) * AREA_M2)
}

fn main() {
    let depth = HEIGHT_M / 4.;
    let (end, drained) = step(depth, 1. / 60., WIDTH_M);
    println!(
        "quarter-wet slit: {:.6} mL/s, next depth {:.9} m, drained this tick {:.6} mL",
        1e6 * rate(depth, WIDTH_M, HEIGHT_M, G),
        end,
        drained * 1e6
    );
}

#[cfg(test)]
mod tests {
    use super::*;

    // Numerically sum velocity over independent, equally spaced strips.
    // Avoid the implementation's antiderivative and its wet-area calculation.
    fn quadrature(depth: f64) -> f64 {
        let n = 1 << 17;
        let dy = HEIGHT_M / f64::from(n);
        WIDTH_M
            * dy
            * (0..n)
                .map(|i| {
                    let y = (f64::from(i) + 0.5) * dy;
                    (2. * G * (depth - y).max(0.)).sqrt()
                })
                .sum::<f64>()
    }

    #[test]
    fn resolves_a_quarter_wet_aperture_without_center_sampling() {
        let depth = HEIGHT_M / 4.;
        let q = rate(depth, WIDTH_M, HEIGHT_M, G);
        assert!((1e6 * q - 3.915115).abs() < 1e-6);
        assert!((q - quadrature(depth)).abs() < 5e-13);
        assert_eq!((2. * G * (depth - HEIGHT_M / 2.).max(0.)).sqrt(), 0.);
        for d in [1.01 * HEIGHT_M, 3. * HEIGHT_M] {
            assert!((rate(d, WIDTH_M, HEIGHT_M, G) - quadrature(d)).abs() < 5e-13);
        }
    }

    #[test]
    fn falls_toward_the_lip_and_converges_to_the_partial_depth_solution() {
        let depth = HEIGHT_M / 4.;
        let t = 4.;
        // In the partial domain dh/dt = -K h^(3/2). Separation gives
        // h(t)^(-1/2) = h(0)^(-1/2) + K t/2.
        let k = 2. * WIDTH_M * (2. * G).sqrt() / (3. * AREA_M2);
        let reference = (depth.sqrt().recip() + k * t / 2.).powi(-2);
        let errors = [32, 128, 512].map(|n| {
            let mut s = depth;
            let mut drained = 0.;
            for _ in 0..n {
                let (next, moved) = step(s, t / f64::from(n), WIDTH_M);
                assert!(0. < next && next < s && moved > 0.);
                s = next;
                drained += moved;
            }
            assert!((drained + AREA_M2 * s - AREA_M2 * depth).abs() < 5e-19);
            (s - reference).abs()
        });
        assert!(errors[1] < 0.4 * errors[0] && errors[2] < 0.4 * errors[1]);
        assert!(errors[2] < 2e-6);
        println!("reference depth={reference} m; errors={errors:?} m");
    }

    #[test]
    fn sealed_dry_and_weightless_have_zero_discharge() {
        assert_eq!(step(0.01, 1., 0.), (0.01, 0.));
        assert_eq!(step(0., 1., WIDTH_M), (0., 0.));
        assert_eq!(step(-1e-3, 1., WIDTH_M), (-1e-3, 0.));
        assert_eq!(rate(0.01, WIDTH_M, HEIGHT_M, 0.), 0.);
    }
}
