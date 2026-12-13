/// Integrate sqrt(2g times local pressure head) over the wetted portion of
/// a vertical rectangle. Width zero represents a sealed wall. This witness
/// uses known finite, nonnegative dimensions and imposed discharge factor 1.
pub(super) fn rate(depth: f64, width: f64, height: f64, gravity: f64) -> f64 {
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
pub(super) fn step(
    depth: f64,
    dt: f64,
    width: f64,
    height: f64,
    gravity: f64,
    area: f64,
) -> (f64, f64) {
    if dt == 0. || rate(depth, width, height, gravity) == 0. {
        return (depth, 0.);
    }
    let (mut lo, mut hi) = (0., depth);
    for _ in 0..64 {
        let mid = lo + (hi - lo) * 0.5;
        if mid == lo || mid == hi {
            break;
        }
        let drained = (depth - mid) * area;
        if dt * rate(mid, width, height, gravity) > drained {
            hi = mid;
        } else {
            lo = mid;
        }
    }
    (lo, (depth - lo) * area)
}
