//! Analytical fit of a rigid, parallel cylindrical pin in a finite cylindrical envelope.
//! All lengths are in metres. This is a static shape check, not an insertion solver.

/// Dimensions and pose in the bore's local right-handed frame (Y is the bore axis).
///
/// The usable volume extends from `y = 0` to `y = depth_m`. The pin is a flat-ended
/// cylinder and its axis is parallel to the bore axis by construction. The host must
/// transform the pin pose into this frame and reject tilted configurations before use.
#[derive(Clone, Copy, Debug, PartialEq, serde::Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ParallelPinFit {
    pub bore_radius_m: f64,
    pub depth_m: f64,
    pub pin_radius_m: f64,
    pub pin_length_m: f64,
    /// Pin centerline offset from the bore centerline, in the local X and Z directions.
    pub offset_xz_m: [f64; 2],
    /// Local Y coordinate of the lower pin cap.
    pub lower_cap_y_m: f64,
}

/// Signed margins to the cylindrical side wall and both axial planes.
///
/// Positive is clearance, zero is contact with the specified envelope, negative
/// means the pin exceeds that boundary. In particular, axial protrusion from an
/// open bore is not in itself proof of a physical collision.
#[derive(Clone, Copy, Debug, PartialEq, serde::Serialize)]
pub struct FitMargins {
    pub radial_m: f64,
    pub lower_m: f64,
    pub upper_m: f64,
}

impl FitMargins {
    /// Whether all three boundaries have the requested clearance. Zero admits contact.
    /// No implicit tolerance or scale adjustment is applied.
    pub fn meets(self, radial_min_m: f64, axial_min_m: f64) -> Result<bool, FitError> {
        if !radial_min_m.is_finite()
            || !axial_min_m.is_finite()
            || radial_min_m < 0.0
            || axial_min_m < 0.0
        {
            return Err(FitError::InvalidClearance);
        }
        if !self.radial_m.is_finite() || !self.lower_m.is_finite() || !self.upper_m.is_finite() {
            return Err(FitError::NumericalRange);
        }
        Ok(self.radial_m >= radial_min_m
            && self.lower_m >= axial_min_m
            && self.upper_m >= axial_min_m)
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum FitError {
    InvalidDimensions,
    NonFinitePose,
    NumericalRange,
    InvalidClearance,
}

/// Measure signed envelope margins for a parallel pin in a bore.
///
/// Radial clearance is `bore_radius - pin_radius - hypot(offset_x, offset_z)`.
/// The two axial margins are evaluated separately so a caller can distinguish
/// shifting the pin from resizing it. No tessellation, materials, bevels, friction,
/// dynamic insertion, tilted cylinders, or manufacturing-tolerance model is implied.
/// Dimensions describe ideal cylinders: a tessellated pin or bore uses different
/// boundaries, so even positive nominal margins do not certify its mesh clearance.
///
/// ```
/// use this_3d_mesh_edit::mechanical_fit::{ParallelPinFit, measure_parallel_pin};
/// let fit = measure_parallel_pin(ParallelPinFit {
///     bore_radius_m: 0.0105,
///     depth_m: 0.025,
///     pin_radius_m: 0.010,
///     pin_length_m: 0.020,
///     offset_xz_m: [0.0003, 0.0004],
///     lower_cap_y_m: 0.002,
/// }).unwrap();
/// assert!(!fit.meets(0.0001, 0.001).unwrap());
/// ```
pub fn measure_parallel_pin(spec: ParallelPinFit) -> Result<FitMargins, FitError> {
    for x in [
        spec.bore_radius_m,
        spec.depth_m,
        spec.pin_radius_m,
        spec.pin_length_m,
    ] {
        if !x.is_finite() || x <= 0.0 {
            return Err(FitError::InvalidDimensions);
        }
    }
    let [x, z] = spec.offset_xz_m;
    if !x.is_finite() || !z.is_finite() || !spec.lower_cap_y_m.is_finite() {
        return Err(FitError::NonFinitePose);
    }
    // Normalize before squaring to avoid overflow or underflow of the offsets.
    let hi = x.abs().max(z.abs());
    let lo = x.abs().min(z.abs());
    let eccentricity = if hi == 0.0 {
        0.0
    } else {
        let q = lo / hi;
        hi * (1.0 + q * q).sqrt()
    };
    let radial_m = (spec.bore_radius_m - spec.pin_radius_m) - eccentricity;
    // Subtract terms with opposite signs first when the lower cap protrudes.
    // Avoid intermediate overflow when `depth + abs(lower)` is not representable,
    // but the final margin after subtracting the length is.
    let upper_m = (spec.depth_m - spec.pin_length_m) - spec.lower_cap_y_m;
    if !radial_m.is_finite() || !upper_m.is_finite() {
        return Err(FitError::NumericalRange);
    }
    Ok(FitMargins {
        radial_m,
        lower_m: spec.lower_cap_y_m,
        upper_m,
    })
}
