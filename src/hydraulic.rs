//! Reduced, bidirectional exchange between two vented, constant-area tanks.
//! These are isolated orifice laws, not a free-surface flow solver.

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
/// transfer computed by the step before binary64 rounding of the surfaces.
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

    fn instantaneous_submerged_discharge(self, gap: f64) -> f64 {
        (self.conductance * crate::fluid::sqrt(gap.abs())).copysign(gap)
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
        Ok(self.advance_wet(surfaces_m, dt_s))
    }

    // Internal callers may start with the receiver exactly at the lip.
    // The public SubmergedLink contract remains strictly above the lip.
    fn advance_wet(self, surfaces_m: &mut [f64; 2], dt_s: f64) -> Exchange {
        if surfaces_m[0] == surfaces_m[1] || self.conductance == 0. || dt_s == 0. {
            return Exchange {
                volume_0_to_1_m3: 0.,
            };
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
        Exchange {
            volume_0_to_1_m3: direction * (swept * reduced_area),
        }
    }
}

/// Fixed vertical rectangular slot with a common floor datum, same liquid
/// on both sides and equal atmospheric pressure. The wet part can vary
/// between dry, partly wetted, or fully submerged. No pipe/jet inertia.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct RectangularSlot {
    submerged: SubmergedLink,
    sill_m: f64,
    height_m: f64,
}

impl RectangularSlot {
    /// Tank plan areas (m²), sill and top elevations (m), slot width (m),
    /// dimensionless discharge coefficient and gravity (m/s²).
    /// The height must be at least 1e-8 m. A zero width closes the slot.
    pub fn new(
        areas_m2: [f64; 2],
        sill_m: f64,
        top_m: f64,
        width_m: f64,
        discharge_coefficient: f64,
        gravity_m_s2: f64,
    ) -> Result<Self, ExchangeError> {
        let height_m = top_m - sill_m;
        if !(0. ..=1e3).contains(&sill_m)
            || !(1e-8..=1e3).contains(&height_m)
            || !(0. ..=1e6).contains(&width_m)
        {
            return Err(ExchangeError::Configuration);
        }
        let submerged = SubmergedLink::new(
            areas_m2,
            top_m,
            width_m * height_m,
            discharge_coefficient,
            gravity_m_s2,
        )?;
        Ok(Self {
            submerged,
            sill_m,
            height_m,
        })
    }

    /// Instantaneous discharge in m³/s, positive from tank 0 to tank 1.
    pub fn discharge(self, surfaces_m: [f64; 2]) -> Result<f64, ExchangeError> {
        Self::validate_surfaces(surfaces_m)?;
        if surfaces_m[0] == surfaces_m[1] {
            return Ok(0.);
        }
        let high = surfaces_m[0].max(surfaces_m[1]);
        let low = surfaces_m[0].min(surfaces_m[1]);
        let q = self.ordered_discharge(high, low);
        Ok(if surfaces_m[0] > surfaces_m[1] { q } else { -q })
    }

    /// Exact fully submerged step where possible, otherwise a bounded
    /// backward-Euler partial segment up to the lip, then an exact wet
    /// remainder when the receiver crosses it. Refuses invalid
    /// input atomically; neither dry sill nor equal levels can be overshot.
    pub fn advance(self, surfaces_m: &mut [f64; 2], dt_s: f64) -> Result<Exchange, ExchangeError> {
        if !(0. ..=3600.).contains(&dt_s) {
            return Err(ExchangeError::TimeStep);
        }
        Self::validate_surfaces(*surfaces_m)?;
        let hi = usize::from(surfaces_m[1] > surfaces_m[0]);
        let lo = 1 - hi;
        let (high, low) = (surfaces_m[hi], surfaces_m[lo]);
        let top = self.submerged.port_top_m;
        if low >= top {
            return Ok(self.submerged.advance_wet(surfaces_m, dt_s));
        }
        let initial_discharge = self.ordered_discharge(high, low);
        if dt_s == 0. || initial_discharge == 0. {
            return Ok(Exchange {
                volume_0_to_1_m3: 0.,
            });
        }

        let [a, b] = [self.submerged.areas_m2[hi], self.submerged.areas_m2[lo]];
        let gap = high - low;
        let equilibrium = (low + gap * (a / (a + b))).clamp(low, high);
        let floor = equilibrium.max(self.sill_m);
        let bound = (gap * (a * b / (a + b))).min((high - self.sill_m) * a);
        let depths = |v: f64| {
            (
                (high - v / a).clamp(floor, high),
                (low + v / b).clamp(low, equilibrium),
            )
        };
        // Find when the existing implicit segment reaches the lip:
        // v_lip = t_lip * Q(depths(v_lip)). If equilibrium is at/below
        // the lip, the receiver cannot enter fully submerged flow.
        if equilibrium > top {
            let at_lip = (top - low) * b;
            let (donor_at_lip, _) = depths(at_lip);
            let q_lip = self.ordered_discharge(donor_at_lip, top);
            if q_lip > 0. && at_lip < bound {
                let t_lip = at_lip / q_lip;
                if dt_s >= t_lip {
                    let mut lip_surfaces = *surfaces_m;
                    lip_surfaces[hi] = donor_at_lip;
                    lip_surfaces[lo] = top;
                    let wet = self.submerged.advance_wet(&mut lip_surfaces, dt_s - t_lip);
                    let volume = (at_lip + wet.volume_0_to_1_m3.abs()).min(bound);
                    // Reconstruct from the original inventory rather than
                    // committing two separately rounded surface updates.
                    let (h, l) = depths(volume);
                    surfaces_m[hi] = h;
                    surfaces_m[lo] = l;
                    return Ok(Exchange {
                        volume_0_to_1_m3: if hi == 0 { volume } else { -volume },
                    });
                }
            }
        }
        // Along fixed total inventory, Q decreases with exchanged volume
        // because donor pressure decreases and receiver pressure increases.
        // Retain the lower root bracket of v = dt*Q(h(v)), never an upper
        // bracket that would overdraw. Runtime is bounded independent of dt.
        // Inventory alone is an excessively wide bracket on tiny steps:
        // with 64 halvings, a positive transfer can then round down to
        // zero in the receipt even though the flow law is nonzero.
        // Q is non-increasing, so dt*Q(initial) also bounds the solution.
        // Leave the ordinary bracket unchanged; use two times the flow
        // bound in the extreme regime to allow for floating-point rounding.
        let flow_bound = dt_s * initial_discharge;
        let upper_bound = if flow_bound < bound / 4_294_967_296. {
            2. * flow_bound
        } else {
            bound
        };
        let (mut lower, mut upper) = (0., upper_bound);
        for _ in 0..64 {
            let v = lower + (upper - lower) * 0.5;
            if v == lower || v == upper {
                break;
            }
            let (h, l) = depths(v);
            if dt_s * self.ordered_discharge(h, l) >= v {
                lower = v;
            } else {
                upper = v;
            }
        }
        let (h, l) = depths(lower);
        surfaces_m[hi] = h;
        surfaces_m[lo] = l;
        Ok(Exchange {
            volume_0_to_1_m3: if hi == 0 { lower } else { -lower },
        })
    }

    fn validate_surfaces(surfaces_m: [f64; 2]) -> Result<(), ExchangeError> {
        if !surfaces_m.iter().all(|h| (0. ..=1e3).contains(h)) {
            return Err(ExchangeError::Surface);
        }
        Ok(())
    }

    fn ordered_discharge(self, high: f64, low: f64) -> f64 {
        use crate::fluid::sqrt;
        let top = self.submerged.port_top_m;
        if high <= self.sill_m || high <= low || self.submerged.conductance == 0. {
            return 0.;
        }
        if low >= top {
            return self.submerged.conductance * sqrt(high - low);
        }

        // Below both surfaces the head jump is constant. Between them only
        // the donor is wet; above both there is no contribution.
        let immersed_len = (low.min(top) - self.sill_m).max(0.);
        let exposed_start = self.sill_m.max(low);
        let exposed_end = top.min(high);
        let exposed_len = (exposed_end - exposed_start).max(0.);
        let exposed_from_receiver = low >= self.sill_m;
        let gap_root = if exposed_from_receiver {
            sqrt(high - low)
        } else {
            0.
        };
        let submerged = (immersed_len / self.height_m) * gap_root;
        let exposed = if exposed_len > 0. {
            let x = if exposed_from_receiver {
                gap_root
            } else {
                sqrt(high - exposed_start)
            };
            let y = sqrt(high - exposed_end);
            // Stable difference of (high-z)^(3/2) at the endpoints.
            (2. / 3.) * (exposed_len / self.height_m) * ((x * x + x * y + y * y) / (x + y))
        } else {
            0.
        };
        self.submerged.conductance * (submerged + exposed)
    }
}

/// Three constant-area tanks, with submerged ports oriented 0→1 and 0→2.
/// All have a common floor datum, liquid and atmospheric pressure.
/// This is a reduced hydraulic stencil, not a pipe or free-surface solver.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct SubmergedJunction {
    areas_m2: [f64; 3],
    links: [SubmergedLink; 2],
}

impl SubmergedJunction {
    /// Each port uses the same units and geometric bounds as SubmergedLink.
    pub fn new(
        areas_m2: [f64; 3],
        port_tops_m: [f64; 2],
        apertures_m2: [f64; 2],
        discharge_coefficients: [f64; 2],
        gravity_m_s2: f64,
    ) -> Result<Self, ExchangeError> {
        let link = |i: usize| {
            SubmergedLink::new(
                [areas_m2[0], areas_m2[i + 1]],
                port_tops_m[i],
                apertures_m2[i],
                discharge_coefficients[i],
                gravity_m_s2,
            )
        };
        Ok(Self {
            areas_m2,
            links: [link(0)?, link(1)?],
        })
    }

    /// Take one first-order step: both signed transfers use the same old
    /// surfaces. Return volumes in m³, in port order, before rounding heights.
    /// No time is accepted on failure. Retry with a smaller step on TimeStep.
    /// A step may not leave the old range of surfaces, increase potential
    /// energy, or take an open port outside the submerged domain.
    pub fn advance(self, surfaces_m: &mut [f64; 3], dt_s: f64) -> Result<[f64; 2], ExchangeError> {
        if !(0. ..=3600.).contains(&dt_s) {
            return Err(ExchangeError::TimeStep);
        }
        if !surfaces_m.iter().all(|h| (0. ..=1e3).contains(h)) {
            return Err(ExchangeError::Surface);
        }
        let admitted = |h: [f64; 3]| {
            self.links
                .iter()
                .enumerate()
                .all(|(i, link)| link.conductance == 0. || h[0].min(h[i + 1]) > link.port_top_m)
        };
        let old = *surfaces_m;
        if !admitted(old) {
            return Err(ExchangeError::UnsubmergedPort);
        }
        let gap = [old[0] - old[1], old[0] - old[2]];
        let v = core::array::from_fn(|i| {
            dt_s * self.links[i].instantaneous_submerged_discharge(gap[i])
        });
        let next = simultaneous_heights(old, self.areas_m2, v)?;
        if !admitted(next) {
            return Err(ExchangeError::UnsubmergedPort);
        }
        *surfaces_m = next;
        Ok(v)
    }
}

/// Three constant-area tanks with fixed vertical rectangular ports 0→1 and
/// 0→2. A port can start dry, partly wetted, or fully submerged. Each uses
/// the same old head state and both publish as one bounded, explicit step.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct RectangularJunction {
    areas_m2: [f64; 3],
    slots: [RectangularSlot; 2],
}

impl RectangularJunction {
    /// Plan areas, sill and top elevations, slot widths, discharge
    /// coefficients and gravity; see RectangularSlot for geometric ranges.
    pub fn new(
        areas_m2: [f64; 3],
        sills_m: [f64; 2],
        tops_m: [f64; 2],
        widths_m: [f64; 2],
        coefficients: [f64; 2],
        gravity_m_s2: f64,
    ) -> Result<Self, ExchangeError> {
        let slot = |i: usize| {
            RectangularSlot::new(
                [areas_m2[0], areas_m2[i + 1]],
                sills_m[i],
                tops_m[i],
                widths_m[i],
                coefficients[i],
                gravity_m_s2,
            )
        };
        Ok(Self {
            areas_m2,
            slots: [slot(0)?, slot(1)?],
        })
    }

    /// Return signed volumes per port in m³ before height rounding. Like
    /// SubmergedJunction, this is first-order (not either exact pair step).
    /// Reject a step that overdraws a flowing donor past its sill, grows
    /// potential energy, or exceeds the old height range. A failure changes
    /// no height; after TimeStep the caller may retry with a smaller step.
    pub fn advance(self, surfaces_m: &mut [f64; 3], dt_s: f64) -> Result<[f64; 2], ExchangeError> {
        if !(0. ..=3600.).contains(&dt_s) {
            return Err(ExchangeError::TimeStep);
        }
        let old = *surfaces_m;
        let v = [
            dt_s * self.slots[0].discharge([old[0], old[1]])?,
            dt_s * self.slots[1].discharge([old[0], old[2]])?,
        ];
        let next = simultaneous_heights(old, self.areas_m2, v)?;
        for (i, volume) in v.iter().copied().enumerate() {
            let donor = if volume > 0. { 0 } else { i + 1 };
            if volume != 0. && next[donor] < self.slots[i].sill_m {
                return Err(ExchangeError::TimeStep);
            }
        }
        *surfaces_m = next;
        Ok(v)
    }
}

fn simultaneous_heights(
    old: [f64; 3],
    areas: [f64; 3],
    v: [f64; 2],
) -> Result<[f64; 3], ExchangeError> {
    let net = [-(v[0] + v[1]), v[0], v[1]];
    let dh: [f64; 3] = core::array::from_fn(|i| net[i] / areas[i]);
    let next: [f64; 3] = core::array::from_fn(|i| old[i] + dh[i]);
    let min = old.into_iter().fold(f64::INFINITY, f64::min);
    let max = old.into_iter().fold(f64::NEG_INFINITY, f64::max);
    // Compare the change of potential energy divided by rho*g without
    // subtracting totals: delta E = -sum(v_i*gap_i) + sum(net_i*dh_i)/2.
    let loss = v[0] * (old[0] - old[1]) + v[1] * (old[0] - old[2]);
    let correction = 0.5 * (net[0] * dh[0] + (net[1] * dh[1] + net[2] * dh[2]));
    if correction > loss || !next.iter().all(|h| (min..=max).contains(h)) {
        return Err(ExchangeError::TimeStep);
    }
    Ok(next)
}
