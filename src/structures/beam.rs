//! Static bending of a simply supported Euler–Bernoulli beam. All point loads
//! act downwards. See docs/beam-response.md for the influence functions.
use super::{CheckError, LoadN, PressurePa, RectangularBeam, nonnegative, positive};

/// Downward force at a distance from the left support, including either end.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct PointLoad {
    pub position_m: f64,
    pub force: LoadN,
}

/// One section of the span, with the two one-sided limits of transverse shear.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct BeamSection {
    pub shear_left_n: f64,
    pub shear_right_n: f64,
    pub moment_nm: f64,
    /// Downward displacement (m).
    pub deflection_m: f64,
    /// Derivative of downward displacement with respect to distance (m/m).
    pub slope: f64,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct BeamResponse {
    pub left_reaction_n: f64,
    pub right_reaction_n: f64,
    pub peak_shear_n: f64,
    pub peak_shear_stress_pa: f64,
    pub peak_moment_nm: f64,
    pub peak_moment_at_m: f64,
    pub peak_bending_stress_pa: f64,
    pub peak_deflection_m: f64,
    pub peak_deflection_at_m: f64,
}

// Compensate signed superposition. Equal, large loads on opposite sides of a
// cut can otherwise completely mask a small self-weight shear or slope.
#[derive(Default)]
struct Sum(f64, f64);
impl Sum {
    fn add(&mut self, x: f64) {
        let t = self.0 + x;
        self.1 += if self.0.abs() >= x.abs() {
            (self.0 - t) + x
        } else {
            (x - t) + self.0
        };
        self.0 = t;
    }
    fn total(&self) -> f64 {
        self.0 + self.1
    }
}

struct Span<'a> {
    length: f64,
    area: f64,
    weight: f64,
    compliance: f64,
    loads: &'a [PointLoad],
}

impl<'a> Span<'a> {
    fn new(
        beam: RectangularBeam,
        loads: &'a [PointLoad],
        young: PressurePa,
    ) -> Result<Self, CheckError> {
        let (area, weight) = beam.section_and_weight()?;
        let length = beam.span_m;
        if !positive(young.0) {
            return Err(CheckError::InvalidMaterial);
        }
        if loads
            .iter()
            .any(|p| !nonnegative(p.force.0) || !(0.0..=length).contains(&p.position_m))
        {
            return Err(CheckError::InvalidLoad);
        }
        // L²/(EI) for I = bh³/12, avoiding the fourth power of a length.
        let slender = length / beam.height_m;
        let compliance = 12.0 * slender * slender / (young.0 * area);
        if !positive(compliance) {
            return Err(CheckError::NumericalRange);
        }
        Ok(Self {
            length,
            area,
            weight,
            compliance,
            loads,
        })
    }

    fn section(&self, x: f64) -> Result<BeamSection, CheckError> {
        let l = self.length;
        let (t, r) = (x / l, (l - x) / l);
        let u = t * r;
        let mut left = Sum(self.weight * ((r - t) / 2.0), 0.0);
        let mut right = Sum(left.0, 0.0);
        let mut moment = Sum(self.weight * (u / 2.0), 0.0);
        let mut deflection = Sum(self.weight * (u * (1.0 + u) / 24.0), 0.0);
        let mut slope = Sum(self.weight * ((r - t) * (1.0 + 2.0 * u) / 24.0), 0.0);
        for load in self.loads {
            let p = load.position_m;
            if p == 0.0 || p == l {
                continue;
            }
            let (a, b) = (p / l, (l - p) / l);
            let force = load.force.0;
            left.add(force * if x <= p { b } else { -a });
            right.add(force * if x < p { b } else { -a });
            let (near, far) = if x <= p { (t, b) } else { (a, r) };
            let arm = near * far;
            // 1 - near² - far², factored to retain small end distances.
            let shape = 2.0 * arm + ((x - p).abs() / l) * (1.0 + near + far);
            moment.add(force * arm);
            deflection.add(force * (arm * shape / 6.0));
            slope.add(
                force
                    * if x <= p {
                        b * (a * (1.0 + b) - 3.0 * t * t) / 6.0
                    } else {
                        -a * (b * (1.0 + a) - 3.0 * r * r) / 6.0
                    },
            );
        }
        let result = BeamSection {
            shear_left_n: if x == 0.0 { 0.0 } else { left.total() },
            shear_right_n: if x == l { 0.0 } else { right.total() },
            moment_nm: moment.total() * l,
            deflection_m: deflection.total() * self.compliance * l,
            slope: slope.total() * self.compliance,
        };
        if ![
            result.shear_left_n,
            result.shear_right_n,
            result.moment_nm,
            result.deflection_m,
            result.slope,
        ]
        .into_iter()
        .all(f64::is_finite)
            || (x > 0.0 && x < l && !(positive(result.moment_nm) && positive(result.deflection_m)))
        {
            return Err(CheckError::NumericalRange);
        }
        Ok(result)
    }

    // Both M' = V and y' decrease across the span. At a concentrated load,
    // V can jump across zero. Returning the first nonpositive right derivative
    // preserves that exact load coordinate, even between very close loads.
    fn peak(&self, derivative: fn(BeamSection) -> f64) -> Result<(f64, BeamSection), CheckError> {
        let (mut lo, mut hi) = (0.0, self.length);
        loop {
            let x = lo + (hi - lo) * 0.5;
            if x == lo || x == hi {
                break;
            }
            let d = derivative(self.section(x)?);
            if d > 0.0 {
                lo = x;
            } else if d < 0.0 {
                hi = x;
            } else {
                hi = x;
                break;
            }
        }
        if hi == self.length {
            return Err(CheckError::NumericalRange);
        }
        Ok((hi, self.section(hi)?))
    }
}

/// Evaluate shear, bending moment and elastic displacement at a section in
/// metres from the left support. Shear outside the span is zero.
pub fn beam_section(
    beam: RectangularBeam,
    loads: &[PointLoad],
    young: PressurePa,
    x_m: f64,
) -> Result<BeamSection, CheckError> {
    let span = Span::new(beam, loads, young)?;
    if !(0.0..=span.length).contains(&x_m) {
        return Err(CheckError::InvalidGeometry);
    }
    span.section(x_m)
}

/// Self-weight plus any set of nonnegative point loads. A load directly over
/// a support changes that support's reaction without stressing the span.
pub fn beam_response(
    beam: RectangularBeam,
    loads: &[PointLoad],
    young: PressurePa,
) -> Result<BeamResponse, CheckError> {
    let span = Span::new(beam, loads, young)?;
    let mut left = Sum(span.section(0.0)?.shear_right_n, 0.0);
    let mut right = Sum(-span.section(span.length)?.shear_left_n, 0.0);
    let peak_shear_n = left.total().max(right.total());
    for p in loads {
        if p.position_m == 0.0 {
            left.add(p.force.0);
        }
        if p.position_m == span.length {
            right.add(p.force.0);
        }
    }
    let (peak_moment_at_m, bending) = span.peak(|s| s.shear_right_n)?;
    let (peak_deflection_at_m, elastic) = span.peak(|s| s.slope)?;
    let peak_shear_stress_pa = 1.5 * (peak_shear_n / span.area);
    let peak_bending_stress_pa = bending.moment_nm / (span.area * beam.height_m / 6.0);
    if ![
        left.total(),
        right.total(),
        peak_shear_stress_pa,
        peak_bending_stress_pa,
    ]
    .into_iter()
    .all(positive)
    {
        return Err(CheckError::NumericalRange);
    }
    Ok(BeamResponse {
        left_reaction_n: left.total(),
        right_reaction_n: right.total(),
        peak_shear_n,
        peak_shear_stress_pa,
        peak_moment_nm: bending.moment_nm,
        peak_moment_at_m,
        peak_bending_stress_pa,
        peak_deflection_m: elastic.deflection_m,
        peak_deflection_at_m,
    })
}
