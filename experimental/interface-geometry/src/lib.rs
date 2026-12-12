#![no_std]
#![forbid(unsafe_code)]
//! Isolated unit-cube/plane volume geometry. Not an interface transport solver.
//!
//! See the adjacent README for the reflected-corner offset convention, derivation,
//! fixed validation gates, precision limits and integration deliberately deferred.

/// Maximum accepted absolute *forward* fraction residual of reconstruction.
pub const INVERSE_VOLUME_TOLERANCE: f64 = 64.0 * f64::EPSILON;
/// Hard bound, including subnormal lower-tail offsets; no unbounded iteration.
pub const MAX_INVERSE_ITERATIONS: u16 = 1100;

/// Failure is explicit: neither inputs nor computed fractions are clipped.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Error {
    /// At least one normal component is NaN or infinite.
    NonFiniteNormal,
    /// All normal components are zero (including signed zero).
    ZeroNormal,
    /// Rescaling would silently erase a nonzero component by underflow.
    UnrepresentableNormal,
    /// The corner offset is NaN or infinite.
    NonFiniteOffset,
    /// The requested fraction is not finite and in [0, 1].
    InvalidFraction,
    /// An interior evaluation produced a numerical endpoint, or the inverse residual failed.
    UnresolvedVolume,
    /// A finite-arithmetic geometry invariant failed; no repair is attempted.
    Arithmetic,
    /// The bisection did not terminate within the fixed iteration budget.
    NoConvergence,
}

/// A direction for cutting [0, 1]^3; its largest absolute component is one.
///
/// For returned `m = scaled_normal()`, use `r_i = u_i` if `m_i >= 0`, and
/// `r_i = 1-u_i` otherwise. The retained half-space is
/// `sum(abs(m_i) * r_i) <= offset`. Offset is dimensionless, **not** a signed
/// Euclidean distance, and is measured from the minimum-projection corner.
#[derive(Clone, Copy, Debug)]
pub struct CubePlane {
    normal: [f64; 3],
    sorted: [f64; 3],
    support: f64,
}

/// Reconstruction certificate in the same reflected-corner convention.
#[derive(Clone, Copy, Debug)]
pub struct Reconstruction {
    /// Offset in the max-normalized projection coordinates of [`CubePlane`].
    pub offset: f64,
    /// Re-evaluated by the public forward method at the *returned* offset.
    pub achieved_fraction: f64,
    /// `achieved_fraction - requested_fraction`, not a relative error bound.
    pub fraction_residual: f64,
    /// Number of lower-tail bisection evaluations (zero for 0, 1/2, 1).
    pub iterations: u16,
}

impl CubePlane {
    /// Accept any finite nonzero scale, even wholly subnormal directions.
    /// No epsilon threshold removes small components; see [`Error`].
    pub fn new(normal: [f64; 3]) -> Result<Self, Error> {
        let mut scale: f64 = 0.0;
        for value in normal {
            if !value.is_finite() {
                return Err(Error::NonFiniteNormal);
            }
            scale = scale.max(value.abs());
        }
        if scale == 0.0 {
            return Err(Error::ZeroNormal);
        }
        let mut scaled = [0.0; 3];
        for i in 0..3 {
            scaled[i] = normal[i] / scale;
            if normal[i] != 0.0 && scaled[i] == 0.0 {
                return Err(Error::UnrepresentableNormal);
            }
        }
        let mut sorted = scaled.map(f64::abs);
        if sorted[0] > sorted[1] {
            sorted.swap(0, 1);
        }
        if sorted[1] > sorted[2] {
            sorted.swap(1, 2);
        }
        if sorted[0] > sorted[1] {
            sorted.swap(0, 1);
        }
        // sorted[2] is exactly 1: the maximum component divided by itself.
        let support = (sorted[0] + sorted[1]) + 1.0;
        Ok(Self {
            normal: scaled,
            sorted,
            support,
        })
    }

    /// Signed normal divided by its largest absolute component, in input order.
    pub fn scaled_normal(self) -> [f64; 3] {
        self.normal
    }

    /// Rounded sum of absolute scaled components; the numerical full-volume endpoint.
    /// It can differ from the exact sum even for an exactly representable normal.
    pub fn support(self) -> f64 {
        self.support
    }

    /// Approximate retained volume fraction, not an exact plane/cube intersection test.
    /// For finite offsets, `offset <= 0` returns zero and `offset >= self.support()`
    /// returns one. The latter uses the rounded support, so a geometrically
    /// partial cut can return one. Strictly between these numerical endpoints,
    /// a computed zero or one gives [`Error::UnresolvedVolume`], even if the
    /// exact volume would round to an interior value.
    pub fn fraction(self, offset: f64) -> Result<f64, Error> {
        if !offset.is_finite() {
            return Err(Error::NonFiniteOffset);
        }
        if offset <= 0.0 {
            return Ok(0.0);
        }
        if offset >= self.support {
            return Ok(1.0);
        }
        let half = 0.5 * self.support;
        let volume = if offset == half {
            0.5
        } else if offset < half {
            self.lower_fraction(offset)?
        } else {
            1.0 - self.lower_fraction(self.support - offset)?
        };
        if !volume.is_finite() || !(0.0..=1.0).contains(&volume) {
            return Err(Error::Arithmetic);
        }
        if volume == 0.0 || volume == 1.0 {
            return Err(Error::UnresolvedVolume);
        }
        Ok(volume)
    }

    /// Reconstruct an offset for a known direction and fraction.
    ///
    /// Fractions zero and one choose offsets zero and the rounded support,
    /// respectively; these are numerical conventions, not interface certificates.
    /// Bisection stops at an exact lower-tail fraction hit, or an offset bracket
    /// no wider than `16*EPSILON*midpoint`, or adjacent representable offsets.
    /// The returned offset is independently re-evaluated by [`Self::fraction`].
    /// Only the absolute residual is certified, not relative tail accuracy.
    pub fn reconstruct(self, fraction: f64) -> Result<Reconstruction, Error> {
        if !fraction.is_finite() || !(0.0..=1.0).contains(&fraction) {
            return Err(Error::InvalidFraction);
        }
        if fraction == 0.0 || fraction == 1.0 || fraction == 0.5 {
            let offset = self.support * fraction;
            return self.certificate(offset, fraction, 0);
        }
        let complement = fraction > 0.5;
        let target = if complement { 1.0 - fraction } else { fraction };
        let mut lo = 0.0;
        let mut hi = self.support * 0.5;
        for iteration in 1..=MAX_INVERSE_ITERATIONS {
            let mid = lo + 0.5 * (hi - lo);
            // Raw lower evaluation may underflow to zero during bracketing.
            // It is never published as a successful interior reconstruction.
            let value = self.lower_fraction(mid)?;
            if value == target || mid == lo || mid == hi || hi - lo <= 16.0 * f64::EPSILON * mid {
                let offset = if complement { self.support - mid } else { mid };
                return self.certificate(offset, fraction, iteration);
            }
            if value < target {
                lo = mid;
            } else {
                hi = mid;
            }
        }
        Err(Error::NoConvergence)
    }

    fn certificate(
        self,
        offset: f64,
        requested: f64,
        iterations: u16,
    ) -> Result<Reconstruction, Error> {
        let achieved_fraction = self.fraction(offset)?;
        let fraction_residual = achieved_fraction - requested;
        if fraction_residual.abs() > INVERSE_VOLUME_TOLERANCE {
            return Err(Error::UnresolvedVolume);
        }
        Ok(Reconstruction {
            offset,
            achieved_fraction,
            fraction_residual,
            iterations,
        })
    }

    fn lower_fraction(self, offset: f64) -> Result<f64, Error> {
        let [a, b, _] = self.sorted;
        // The largest normalized component is 1. Integrate along that axis:
        // V = integral_square clamp(offset-a*x-b*y, 0, 1) dxdy.
        let volume =
            positive_height_integral(offset, a, b)? - positive_height_integral(offset - 1.0, a, b)?;
        if !volume.is_finite() || !(0.0..=1.0).contains(&volume) {
            return Err(Error::Arithmetic);
        }
        Ok(volume)
    }
}

#[derive(Clone, Copy, Default)]
struct Vertex {
    x: f64,
    y: f64,
    height: f64,
}

/// Integral of max(q-a*x-b*y,0) over the unit square. One half-plane clip,
/// <=5 vertices, <=3 triangles, and no division by a or b.
fn positive_height_integral(q: f64, a: f64, b: f64) -> Result<f64, Error> {
    if q <= 0.0 {
        return Ok(0.0);
    }
    if q >= a + b {
        return Ok(q - 0.5 * (a + b));
    }
    let square = [
        Vertex {
            x: 0.0,
            y: 0.0,
            height: q,
        },
        Vertex {
            x: 1.0,
            y: 0.0,
            height: q - a,
        },
        Vertex {
            x: 1.0,
            y: 1.0,
            height: (q - a) - b,
        },
        Vertex {
            x: 0.0,
            y: 1.0,
            height: q - b,
        },
    ];
    let mut polygon = [Vertex::default(); 5];
    let mut len = 0;
    for i in 0..4 {
        let p = square[i];
        let next = square[(i + 1) % 4];
        if p.height >= 0.0 {
            polygon[len] = p;
            len += 1;
        }
        // Strict crossings only: zero-height corners are already included once.
        if (p.height > 0.0 && next.height < 0.0) || (p.height < 0.0 && next.height > 0.0) {
            let (inside, outside) = if p.height > 0.0 { (p, next) } else { (next, p) };
            let t = inside.height / (inside.height - outside.height);
            polygon[len] = Vertex {
                x: inside.x + t * (outside.x - inside.x),
                y: inside.y + t * (outside.y - inside.y),
                // Analytic height on the clipping line; no approximate re-test.
                height: 0.0,
            };
            len += 1;
        }
    }
    let origin = polygon[0];
    let mut six_integral = 0.0;
    for i in 1..len.saturating_sub(1) {
        let p = polygon[i];
        let next = polygon[i + 1];
        let twice_area =
            (p.x - origin.x) * (next.y - origin.y) - (p.y - origin.y) * (next.x - origin.x);
        if twice_area < 0.0 {
            return Err(Error::Arithmetic);
        }
        // Affine height integral = area * mean(vertex heights).
        six_integral += twice_area * (origin.height + p.height + next.height);
    }
    Ok(six_integral / 6.0)
}
