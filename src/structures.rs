//! Static, analytical diagnostics only: these functions do not step the
//! simulation, measure joint reactions, deform a body, or break a joint.

use core::f64::consts::PI;

mod beam;
pub use beam::{BeamResponse, BeamSection, PointLoad, beam_response, beam_section};

/// Constant downward acceleration used for beam self-weight (m/s²).
pub const GRAVITY_M_S2: f64 = 9.81;

/// Nonnegative external load in newtons (not mass in kilograms).
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct LoadN(pub f64);

/// Material strength or elastic modulus in pascals (not MPa or GPa).
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct PressurePa(pub f64);

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct RectangularBeam {
    pub span_m: f64,
    pub width_m: f64,
    pub height_m: f64,
    pub density_kg_m3: f64,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct SquareColumn {
    pub side_m: f64,
    pub height_m: f64,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum CheckError {
    InvalidGeometry,
    InvalidMaterial,
    InvalidLoad,
    /// Intermediate or final magnitude outside the representable range.
    NumericalRange,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct StressCheck {
    pub stress_pa: f64,
    pub strength_pa: f64,
}

impl StressCheck {
    pub fn margin_pa(self) -> f64 {
        self.strength_pa - self.stress_pa
    }

    pub fn passes(self) -> bool {
        self.stress_pa <= self.strength_pa
    }
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct ShearCheck {
    pub support_force_n: f64,
    pub stress: StressCheck,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ColumnMode {
    Crushing,
    Buckling,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct ColumnCheck {
    pub force_n: f64,
    pub limit_n: f64,
    pub mode: ColumnMode,
}

impl ColumnCheck {
    pub fn margin_n(self) -> f64 {
        self.limit_n - self.force_n
    }

    pub fn passes(self) -> bool {
        self.force_n <= self.limit_n
    }
}

fn positive(v: f64) -> bool {
    v.is_finite() && v > 0.0
}

fn nonnegative(v: f64) -> bool {
    v.is_finite() && v >= 0.0
}

impl RectangularBeam {
    fn section_and_weight(self) -> Result<(f64, f64), CheckError> {
        if ![self.span_m, self.width_m, self.height_m]
            .into_iter()
            .all(positive)
        {
            return Err(CheckError::InvalidGeometry);
        }
        if !positive(self.density_kg_m3) {
            return Err(CheckError::InvalidMaterial);
        }
        let area = self.width_m * self.height_m;
        let weight = self.density_kg_m3 * self.span_m * area * GRAVITY_M_S2;
        if !positive(area) || !positive(weight) {
            return Err(CheckError::NumericalRange);
        }
        Ok((area, weight))
    }
}

/// Simply supported beam: self-weight uniformly distributed, point load at
/// midspan. Maximum bending moment W·L/8 + F·L/4; section modulus b·h²/6.
/// A zero flexural strength explicitly represents no bending capacity.
pub fn beam_check(
    beam: RectangularBeam,
    midspan_load: LoadN,
    flexural_strength: PressurePa,
) -> Result<StressCheck, CheckError> {
    let (area, weight) = beam.section_and_weight()?;
    if !nonnegative(midspan_load.0) {
        return Err(CheckError::InvalidLoad);
    }
    if !nonnegative(flexural_strength.0) {
        return Err(CheckError::InvalidMaterial);
    }
    let modulus = area * beam.height_m / 6.0;
    let moment = (weight / 8.0 + midspan_load.0 / 4.0) * beam.span_m;
    let stress_pa = moment / modulus;
    if !positive(modulus) || !positive(stress_pa) {
        return Err(CheckError::NumericalRange);
    }
    Ok(StressCheck {
        stress_pa,
        strength_pa: flexural_strength.0,
    })
}

/// Pinned-pinned, straight square column, top load only (no self-weight).
/// Compare crushing strength times area with Euler's π²EI/L² (I = b⁴/12).
/// At equal limits, return Buckling, matching the reference law.
pub fn column_check(
    column: SquareColumn,
    top_load: LoadN,
    compressive_strength: PressurePa,
    young: PressurePa,
) -> Result<ColumnCheck, CheckError> {
    if !positive(column.side_m) || !positive(column.height_m) {
        return Err(CheckError::InvalidGeometry);
    }
    if !nonnegative(top_load.0) {
        return Err(CheckError::InvalidLoad);
    }
    if !nonnegative(compressive_strength.0) || !nonnegative(young.0) {
        return Err(CheckError::InvalidMaterial);
    }
    let area = column.side_m * column.side_m;
    let crush = compressive_strength.0 * area;
    let slender = area / column.height_m;
    let buckle = PI * PI / 12.0 * young.0 * slender * slender;
    if !positive(area)
        || !positive(slender)
        || !nonnegative(crush)
        || !nonnegative(buckle)
        || (crush == 0.0 && compressive_strength.0 > 0.0)
        || (buckle == 0.0 && young.0 > 0.0)
    {
        return Err(CheckError::NumericalRange);
    }
    let (limit_n, mode) = if crush < buckle {
        (crush, ColumnMode::Crushing)
    } else {
        (buckle, ColumnMode::Buckling)
    };
    Ok(ColumnCheck {
        force_n: top_load.0,
        limit_n,
        mode,
    })
}

/// Peak transverse shear in the same simply supported beam. Each support
/// carries V=(W+F)/2; a rectangular solid section has τmax=3V/(2A).
pub fn shear_check(
    beam: RectangularBeam,
    midspan_load: LoadN,
    shear_strength: PressurePa,
) -> Result<ShearCheck, CheckError> {
    let (area, weight) = beam.section_and_weight()?;
    if !nonnegative(midspan_load.0) {
        return Err(CheckError::InvalidLoad);
    }
    if !positive(shear_strength.0) {
        return Err(CheckError::InvalidMaterial);
    }
    let support_force_n = weight / 2.0 + midspan_load.0 / 2.0;
    let stress_pa = 1.5 * (support_force_n / area);
    if !positive(support_force_n) || !positive(stress_pa) {
        return Err(CheckError::NumericalRange);
    }
    Ok(ShearCheck {
        support_force_n,
        stress: StressCheck {
            stress_pa,
            strength_pa: shear_strength.0,
        },
    })
}
