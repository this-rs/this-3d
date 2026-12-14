//! Reduced, bidirectional exchange between two vented, constant-area tanks.
//! This is an isolated submerged-orifice law, not a free-surface flow solver.

/// Geometry and discharge law of two tanks with bottoms at the same datum.
/// The entire opening must be below both liquid surfaces. Both tanks hold
/// the same incompressible liquid and are vented to the same pressure.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct SubmergedLink {
    areas_m2: [f64; 2],
    port_top_m: f64,
    conductance: f64,
}

/// Volume transfer is positive from tank 0 to tank 1, in m³. It is the
/// integrated orifice-law volume before binary64 rounding of the surfaces.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Exchange {
    pub volume_0_to_1_m3: f64,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ExchangeError {
    Configuration,
    Surface,
    UnsubmergedPort,
    TimeStep,
}

impl SubmergedLink {
    /// Areas in m², port top in m, dimensionless discharge coefficient
    /// and gravity in m/s². Zero aperture, coefficient or gravity is a
    /// closed/undriven control. Geometry is caller-supplied; this operator
    /// does not infer a hole from a mesh.
    pub fn new(
        areas_m2: [f64; 2],
        port_top_m: f64,
        aperture_m2: f64,
        discharge_coefficient: f64,
        gravity_m_s2: f64,
    ) -> Result<Self, ExchangeError> {
        if !areas_m2.iter().all(|a| (1e-8..=1e6).contains(a))
            || !(0. ..=1e3).contains(&port_top_m)
            || !(0. ..=areas_m2[0].min(areas_m2[1])).contains(&aperture_m2)
            || !(0. ..=1.).contains(&discharge_coefficient)
            || !(0. ..=1e3).contains(&gravity_m_s2)
        {
            return Err(ExchangeError::Configuration);
        }
        Ok(Self {
            areas_m2,
            port_top_m,
            conductance: discharge_coefficient
                * aperture_m2
                * crate::fluid::sqrt(2. * gravity_m_s2),
        })
    }

    /// Take an exact (up to floating-point rounding) constant-coefficient
    /// step. After equalization no flow remains: a large step cannot reverse
    /// the head or produce overshoot. On rejection neither surface changes.
    pub fn advance(self, surfaces_m: &mut [f64; 2], dt_s: f64) -> Result<Exchange, ExchangeError> {
        if !(0. ..=3600.).contains(&dt_s) {
            return Err(ExchangeError::TimeStep);
        }
        if !surfaces_m.iter().all(|h| (0. ..=1e3).contains(h)) {
            return Err(ExchangeError::Surface);
        }
        if surfaces_m.iter().any(|h| *h <= self.port_top_m) {
            return Err(ExchangeError::UnsubmergedPort);
        }
        if surfaces_m[0] == surfaces_m[1] || self.conductance == 0. || dt_s == 0. {
            return Ok(Exchange {
                volume_0_to_1_m3: 0.,
            });
        }
        let hi = usize::from(surfaces_m[1] > surfaces_m[0]);
        let lo = 1 - hi;
        let a = self.areas_m2[hi];
        let b = self.areas_m2[lo];
        let low = surfaces_m[lo];
        let high = surfaces_m[hi];
        let gap = high - low;
        let root = crate::fluid::sqrt(gap);
        let reduced_area = a * b / (a + b);
        // d√gap/dt = -conductance/(2*reduced_area) while gap > 0.
        let u = (self.conductance * dt_s / (2. * reduced_area * root)).min(1.);
        let swept = gap * (u * (2. - u));
        let equilibrium = (low + gap * (a / (a + b))).clamp(low, high);
        let mut next = *surfaces_m;
        // Forming both rounded heights against the same equilibrium avoids
        // a spurious reversal even for a step at the limit of precision.
        next[hi] = (high - swept * (b / (a + b))).clamp(equilibrium, high);
        next[lo] = (low + swept * (a / (a + b))).clamp(low, equilibrium);
        if u == 1. {
            next = [equilibrium; 2];
        }
        *surfaces_m = next;
        let direction = if hi == 0 { 1. } else { -1. };
        Ok(Exchange {
            volume_0_to_1_m3: direction * (swept * reduced_area),
        })
    }
}
