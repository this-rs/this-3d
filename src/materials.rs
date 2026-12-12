//! Small-strain, two-node axial mechanics in SI units, independent of World.
//!
//! This is a 1D lumped-mass model, not a 3D deformable solid. See
//! `docs/axial-material-validation.md` for equations and validation limits.

mod event;
mod exact;
use core::cmp::Ordering;

/// Homogeneous linear elastic material with separate signed failure limits.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct AxialMaterial {
    pub young_pa: f64,
    pub tensile_strength_pa: f64,
    pub compressive_strength_pa: f64,
    /// Validity bound, positive and at most 0.01 (1% engineering strain).
    pub max_strain: f64,
}

/// Reference geometry and explicit nodal masses (including any lumped bar mass).
/// No density-derived mass, gravity, transverse motion or fixed node is implicit.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct AxialSpec {
    pub rest_length_m: f64,
    pub area_m2: f64,
    pub masses_kg: [f64; 2],
    pub material: AxialMaterial,
}

/// Displacements from reference positions [0, L], not absolute coordinates.
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct AxialState {
    pub displacement_m: [f64; 2],
    pub velocity_m_s: [f64; 2],
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum AxialError {
    InvalidSpec,
    InvalidState,
    InvalidLoad,
    InvalidTimeStep,
    /// Intact step requires dt * sqrt(k*(1/m0+1/m1)) <= 0.2 for accuracy.
    TimeStepTooLarge,
    StrainOutsideModel,
    InitiallyFailed,
    /// A signed threshold cannot be separated or timed within the event budget.
    AmbiguousEvent,
    NumericalRange,
}

/// Pure elastic trial response, including beyond a strength threshold, but
/// never beyond max_strain. Positive force/stress denotes tension. The forces
/// on nodes 0 and 1 are respectively +force_n and -force_n.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct AxialResponse {
    pub strain: f64,
    pub stress_pa: f64,
    pub force_n: f64,
    pub elastic_energy_j: f64,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum AxialFailure {
    Tension,
    Compression,
}

/// First signed strength hit of the local constant-load 1D trajectory.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct AxialBreak {
    pub mode: AxialFailure,
    /// Signed strength at disconnection (not the unbroken endpoint stress).
    pub trial_stress_pa: f64,
    /// Enclosure of the first hitting time in seconds from the start of the step.
    pub time_bracket_s: [f64; 2],
    /// Stored elastic energy transferred to an explicit irreversible sink.
    pub dissipated_energy_j: f64,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct AxialStep {
    pub external_work_j: f64,
    pub fracture: Option<AxialBreak>,
    /// E_after + dissipated_increment - E_before - external_work (joules).
    pub energy_residual_j: f64,
}

// A rigid shift and a relative coordinate are distinct degrees of freedom.
// Nodal f64s are a rounded projection, never the input to the next relative solve.
#[derive(Clone, Copy, Debug, PartialEq)]
struct Modes {
    center: f64,
    relative: f64, // node 1 minus node 0
}

impl Modes {
    fn from_nodes(nodes: [f64; 2], fraction: [f64; 2]) -> Result<Self, AxialError> {
        let relative = nodes[1] - nodes[0];
        let center = if fraction[0] >= fraction[1] {
            nodes[0] + fraction[1] * relative
        } else {
            nodes[1] - fraction[0] * relative
        };
        finite(&[center, relative])?;
        Ok(Self { center, relative })
    }

    fn nodes(self, fraction: [f64; 2]) -> Result<[f64; 2], AxialError> {
        let nodes = [
            self.center - fraction[1] * self.relative,
            self.center + fraction[0] * self.relative,
        ];
        finite(&nodes)?;
        Ok(nodes)
    }
}

// Compute m_i/(m0+m1) without overflowing the mass sum or rounding the
// smaller fraction to zero by subtracting the larger fraction from one.
fn mass_fractions(m: [f64; 2]) -> Result<[f64; 2], AxialError> {
    let light = usize::from(m[1] < m[0]);
    let heavy = 1 - light;
    let ratio = m[light] / m[heavy];
    let mut fraction = [0.0; 2];
    fraction[heavy] = 1.0 / (1.0 + ratio);
    fraction[light] = ratio * fraction[heavy];
    if fraction[light] == 0.0 {
        return Err(AxialError::NumericalRange);
    }
    Ok(fraction)
}

fn check_projection(nodes: [f64; 2], relative: f64) -> Result<(), AxialError> {
    // At least half the f64 significand (26 bits) must survive projection.
    // This is an additional range rejection on the public nodal view, NOT a
    // tolerance on integration, strain limits, energy or failure thresholds.
    const MAX_RELATIVE_ERROR: f64 = 1.0 / (1_u64 << 26) as f64;
    let projected = nodes[1] - nodes[0];
    if (projected - relative).abs() > MAX_RELATIVE_ERROR * relative.abs() {
        return Err(AxialError::NumericalRange);
    }
    Ok(())
}

// A resolved state alone does not imply a resolved step: q can round from
// q+0.6 ULP to q+1 ULP. Require twelve significant bits on each *nonzero*
// relative change as well as the separate 26-bit endpoint requirement.
fn check_increment(wanted: f64, actual: f64) -> Result<(), AxialError> {
    if wanted != 0. && (!actual.is_finite() || (actual - wanted).abs() > wanted.abs() / 4096.) {
        return Err(AxialError::NumericalRange);
    }
    Ok(())
}

/// Owned validated state. All rejected operations leave it bit-for-bit unchanged.
/// Once broken, the two masses move freely; there is no healing or contact.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct AxialMember {
    spec: AxialSpec,
    state: AxialState,
    displacement: Modes,
    velocity: Modes,
    mass_fraction: [f64; 2],
    stiffness_n_m: f64,
    omega_squared_s2: f64,
    failure: Option<AxialFailure>,
    dissipated_energy_j: f64,
}

fn positive(x: f64) -> bool {
    x.is_finite() && x > 0.0
}

fn finite(values: &[f64]) -> Result<(), AxialError> {
    if values.iter().all(|v| v.is_finite()) {
        Ok(())
    } else {
        Err(AxialError::NumericalRange)
    }
}

fn check_roundoff(residual: f64, scale: f64) -> Result<(), AxialError> {
    finite(&[residual, scale])?;
    if residual.abs() > 512.0 * f64::EPSILON * scale {
        return Err(AxialError::NumericalRange);
    }
    Ok(())
}

// Do not accept nonzero motion rounded entirely away in either mode.
fn advance(x: f64, dx: f64) -> Result<f64, AxialError> {
    let y = x + dx;
    if !y.is_finite() || (dx != 0. && y == x) {
        return Err(AxialError::NumericalRange);
    }
    Ok(y)
}

#[derive(Clone, Copy)]
struct Load {
    forces: [f64; 2],
    net: f64,
    relative: f64,
    center_accel: f64,
    reduced_mass: f64,
}

impl AxialSpec {
    fn coefficients(self) -> Result<(f64, f64), AxialError> {
        let m = self.material;
        if ![
            self.rest_length_m,
            self.area_m2,
            self.masses_kg[0],
            self.masses_kg[1],
            m.young_pa,
            m.tensile_strength_pa,
            m.compressive_strength_pa,
            m.max_strain,
        ]
        .into_iter()
        .all(positive)
            || m.max_strain > 0.01
        {
            return Err(AxialError::InvalidSpec);
        }
        // Both failure thresholds must lie inside the declared elastic regime.
        let max_stress = m.young_pa * m.max_strain;
        let stiffness = (m.young_pa * self.area_m2) / self.rest_length_m;
        let omega2 = stiffness * (1.0 / self.masses_kg[0] + 1.0 / self.masses_kg[1]);
        if ![max_stress, stiffness, omega2].into_iter().all(positive) {
            return Err(AxialError::NumericalRange);
        }
        if [m.tensile_strength_pa, m.compressive_strength_pa]
            .into_iter()
            .any(|strength| {
                exact::sign(&[&[strength], &[-m.young_pa, m.max_strain]]) == Ordering::Greater
            })
        {
            return Err(AxialError::InvalidSpec);
        }
        Ok((stiffness, omega2))
    }

    /// Diagnostic only; does not change mechanical state or break anything.
    pub fn elastic_response(self, extension_m: f64) -> Result<AxialResponse, AxialError> {
        self.coefficients()?;
        self.response(extension_m)
    }

    fn response(self, extension_m: f64) -> Result<AxialResponse, AxialError> {
        if !extension_m.is_finite() {
            return Err(AxialError::InvalidState);
        }
        let strain = extension_m / self.rest_length_m;
        if !strain.is_finite() {
            return Err(AxialError::NumericalRange);
        }
        if exact::sign(&[
            &[extension_m.abs()],
            &[-self.rest_length_m, self.material.max_strain],
        ]) == Ordering::Greater
        {
            return Err(AxialError::StrainOutsideModel);
        }
        let stress_pa = self.material.young_pa * strain;
        let force_n = stress_pa * self.area_m2;
        let elastic_energy_j = (0.5 * force_n) * extension_m;
        finite(&[stress_pa, force_n, elastic_energy_j])?;
        if extension_m != 0.0 && (strain == 0.0 || force_n == 0.0 || elastic_energy_j == 0.0) {
            return Err(AxialError::NumericalRange);
        }
        Ok(AxialResponse {
            strain,
            stress_pa,
            force_n,
            elastic_energy_j,
        })
    }

    // Decide from exact dyadic products, not the rounded diagnostic stress.
    // The node version retains even a nonrepresentable subtraction u1-u0.
    fn failure_at_nodes(self, nodes: [f64; 2]) -> Option<AxialFailure> {
        let e = self.material.young_pa;
        let l = self.rest_length_m;
        if exact::sign(&[
            &[e, nodes[1]],
            &[-e, nodes[0]],
            &[-self.material.tensile_strength_pa, l],
        ]) != Ordering::Less
        {
            Some(AxialFailure::Tension)
        } else if exact::sign(&[
            &[e, nodes[1]],
            &[-e, nodes[0]],
            &[self.material.compressive_strength_pa, l],
        ]) != Ordering::Greater
        {
            Some(AxialFailure::Compression)
        } else {
            None
        }
    }

    fn failure_at_extension(self, q: f64) -> Option<AxialFailure> {
        self.failure_at_nodes([0., q])
    }

    fn boundary(self, mode: AxialFailure) -> Result<f64, AxialError> {
        let stress = match mode {
            AxialFailure::Tension => self.material.tensile_strength_pa,
            AxialFailure::Compression => -self.material.compressive_strength_pa,
        };
        let mut q = (stress / self.material.young_pa) * self.rest_length_m;
        finite(&[q])?;
        // Use the nearest representable boundary on the failed side. Prove
        // adjacency as well as classification; underflow cannot overshoot it.
        if self.failure_at_extension(q) != Some(mode) {
            q = match mode {
                AxialFailure::Tension => q.next_up(),
                AxialFailure::Compression => q.next_down(),
            };
        }
        finite(&[q])?;
        let inside = match mode {
            AxialFailure::Tension => q.next_down(),
            AxialFailure::Compression => q.next_up(),
        };
        if !inside.is_finite()
            || self.failure_at_extension(q) != Some(mode)
            || self.failure_at_extension(inside).is_some()
        {
            return Err(AxialError::NumericalRange);
        }
        Ok(q)
    }
}

impl AxialMember {
    pub fn new(spec: AxialSpec, state: AxialState) -> Result<Self, AxialError> {
        let (stiffness_n_m, omega_squared_s2) = spec.coefficients()?;
        if !state
            .displacement_m
            .iter()
            .chain(&state.velocity_m_s)
            .all(|v| v.is_finite())
        {
            return Err(AxialError::InvalidState);
        }
        let mass_fraction = mass_fractions(spec.masses_kg)?;
        let displacement = Modes::from_nodes(state.displacement_m, mass_fraction)?;
        let velocity = Modes::from_nodes(state.velocity_m_s, mass_fraction)?;
        spec.response(displacement.relative)?;
        if spec.failure_at_nodes(state.displacement_m).is_some()
            || spec.failure_at_extension(displacement.relative).is_some()
        {
            return Err(AxialError::InitiallyFailed);
        }
        let member = Self {
            spec,
            state,
            displacement,
            velocity,
            mass_fraction,
            stiffness_n_m,
            omega_squared_s2,
            failure: None,
            dissipated_energy_j: 0.0,
        };
        member.mechanical_energy_j()?;
        member.momentum_kg_m_s()?;
        Ok(member)
    }

    /// Nodal f64 projection. For intact material strain use `response()`,
    /// which reads the separately integrated relative coordinate.
    pub fn state(&self) -> AxialState {
        self.state
    }

    pub fn spec(&self) -> AxialSpec {
        self.spec
    }

    pub fn failure(&self) -> Option<AxialFailure> {
        self.failure
    }

    pub fn dissipated_energy_j(&self) -> f64 {
        self.dissipated_energy_j
    }

    /// No strain/stress is assigned to the disconnected pair after breakage.
    pub fn response(&self) -> Result<Option<AxialResponse>, AxialError> {
        if self.failure.is_some() {
            Ok(None)
        } else {
            self.spec.response(self.displacement.relative).map(Some)
        }
    }

    pub fn momentum_kg_m_s(&self) -> Result<f64, AxialError> {
        let p = self.spec.masses_kg[0] * self.state.velocity_m_s[0]
            + self.spec.masses_kg[1] * self.state.velocity_m_s[1];
        finite(&[p])?;
        Ok(p)
    }

    pub fn mechanical_energy_j(&self) -> Result<f64, AxialError> {
        let mut energy = 0.0;
        for i in 0..2 {
            let v = self.state.velocity_m_s[i];
            let kinetic = (0.5 * self.spec.masses_kg[i] * v) * v;
            if v != 0.0 && kinetic == 0.0 {
                return Err(AxialError::NumericalRange);
            }
            energy += kinetic;
        }
        energy += self.response()?.map_or(0.0, |r| r.elastic_energy_j);
        finite(&[energy])?;
        Ok(energy)
    }

    /// Advance with constant signed external nodal forces in newtons over dt.
    /// Enclose the first signed strength hit of the analytic intact trajectory,
    /// or reject an undecidable step without publishing any part of it.
    /// On a hit, remove stored energy without an impulse and finish the step
    /// with the disconnected masses. See the validation document for budgets.
    pub fn step(&mut self, dt_s: f64, forces_n: [f64; 2]) -> Result<AxialStep, AxialError> {
        if !positive(dt_s) {
            return Err(AxialError::InvalidTimeStep);
        }
        if !forces_n.into_iter().all(f64::is_finite) {
            return Err(AxialError::InvalidLoad);
        }
        let m = self.spec.masses_kg;
        let fraction = self.mass_fraction;
        let heavy = usize::from(m[1] > m[0]);
        let reduced_mass = m[1 - heavy] * fraction[heavy];
        let net_force = forces_n[0] + forces_n[1];
        let acceleration = [forces_n[0] / m[0], forces_n[1] / m[1]];
        finite(&acceleration)?;
        let relative_force = if net_force == 0.0 {
            forces_n[1] // Exact, including a balanced elastic equilibrium.
        } else {
            // A rounded difference is only a numerical candidate. Exact zero
            // proofs and interval increment checks below validate its use.
            reduced_mass * (acceleration[1] - acceleration[0])
        };
        let center_accel = if acceleration[0] == acceleration[1] {
            acceleration[0]
        } else {
            (net_force / m[heavy]) * fraction[heavy]
        };
        finite(&[center_accel, relative_force])?;
        let load = Load {
            forces: forces_n,
            net: net_force,
            relative: relative_force,
            center_accel,
            reduced_mass,
        };
        let hit = if self.failure.is_none() {
            let z2 = (dt_s * dt_s) * self.omega_squared_s2;
            if !positive(z2) {
                return Err(AxialError::NumericalRange);
            }
            if !exact::within_domain(self.spec, dt_s) {
                return Err(AxialError::TimeStepTooLarge);
            }
            event::first_hit(
                self.spec,
                self.displacement.relative,
                self.velocity.relative,
                dt_s,
                forces_n,
            )?
        } else {
            None
        };
        let mut next = *self;
        let mut report = next.segment(hit.map_or(dt_s, |v| v.time), load, hit)?;
        if let Some(hit) = hit {
            let remaining = dt_s - hit.time;
            if remaining == dt_s {
                return Err(AxialError::NumericalRange);
            }
            if remaining > 0. {
                let tail = next.segment(remaining, load, None)?;
                report.external_work_j += tail.external_work_j;
                let before = self.mechanical_energy_j()?;
                let after = next.mechanical_energy_j()?;
                let loss = next.dissipated_energy_j;
                report.energy_residual_j = (after - before) + loss - report.external_work_j;
                check_roundoff(
                    report.energy_residual_j,
                    before + after + loss + report.external_work_j.abs(),
                )?;
            }
        }
        *self = next;
        Ok(report)
    }

    // Only called on a scratch copy. Never expose an intermediate event state
    // if the free tail, its projection, or either ledger fails.
    fn segment(
        &mut self,
        dt_s: f64,
        load: Load,
        hit: Option<event::Hit>,
    ) -> Result<AxialStep, AxialError> {
        let before = self.mechanical_energy_j()?;
        let m = self.spec.masses_kg;
        let fraction = self.mass_fraction;
        let q = self.displacement.relative;
        let w = self.velocity.relative;
        let intact = self.failure.is_none();
        let k = if intact { self.stiffness_n_m } else { 0. };
        let a = if exact::acceleration_zero(self.spec, q, load.forces, intact) {
            0.
        } else {
            (load.relative - k * q) / load.reduced_mass
        };
        let (dq, dw) = if intact {
            event::increments(dt_s, w, a, self.omega_squared_s2)
        } else {
            (dt_s * (w + 0.5 * dt_s * a), dt_s * a)
        };
        event::certify_increments(self.spec, q, w, dt_s, load.forces, intact, [dq, dw])?;
        // Zero after an underflow/cancellation is not proof of no change.
        // Accept an identically stationary relative mode (and free constant
        // velocity), but decline an unresolved nontrivial zero increment.
        if (dq == 0. && (w != 0. || a != 0.)) || (dw == 0. && (a != 0. || (intact && w != 0.))) {
            return Err(AxialError::NumericalRange);
        }
        let old_u = self.state.displacement_m;
        let old_v = self.state.velocity_m_s;
        let dv_center = dt_s * load.center_accel;
        let dx_center = dt_s * (self.velocity.center + 0.5 * dv_center);
        self.displacement.center = advance(self.displacement.center, dx_center)?;
        self.velocity.center = advance(self.velocity.center, dv_center)?;
        let q1 = advance(q, dq)?;
        self.velocity.relative = advance(w, dw)?;
        let mut signed_strength = 0.;
        let dq = if let Some(hit) = hit {
            signed_strength = match hit.mode {
                AxialFailure::Tension => self.spec.material.tensile_strength_pa,
                AxialFailure::Compression => -self.spec.material.compressive_strength_pa,
            };
            // Store the extension at the boundary, not the overshot endpoint.
            let boundary = self.spec.boundary(hit.mode)?;
            if boundary == q
                || !positive(dt_s)
                || !(hit.velocity_range[0]..=hit.velocity_range[1])
                    .contains(&self.velocity.relative)
            {
                return Err(AxialError::NumericalRange);
            }
            self.displacement.relative = boundary;
            boundary - q
        } else {
            self.displacement.relative = q1;
            dq
        };
        let trial = self.response()?;
        self.state.displacement_m = self.displacement.nodes(fraction)?;
        self.state.velocity_m_s = self.velocity.nodes(fraction)?;
        if (dx_center != 0. && self.state.displacement_m == old_u)
            || (dv_center != 0. && self.state.velocity_m_s == old_v)
        {
            return Err(AxialError::NumericalRange);
        }
        check_increment(dq, self.displacement.relative - q)?;
        check_increment(dw, self.velocity.relative - w)?;
        check_increment(
            dq,
            (self.state.displacement_m[1] - self.state.displacement_m[0]) - (old_u[1] - old_u[0]),
        )?;
        check_increment(
            dw,
            (self.state.velocity_m_s[1] - self.state.velocity_m_s[0]) - (old_v[1] - old_v[0]),
        )?;
        check_projection(self.state.displacement_m, self.displacement.relative)?;
        check_projection(self.state.velocity_m_s, self.velocity.relative)?;
        let mut u0 = 0.;
        let mut u1 = 0.;
        let mut fracture = None;
        if let Some(trial) = trial {
            let nodes = self.state.displacement_m;
            self.spec
                .response(nodes[1] - nodes[0])
                .map_err(|_| AxialError::NumericalRange)?;
            let mode = hit.map(|hit| hit.mode);
            if self.spec.failure_at_extension(self.displacement.relative) != mode
                || self.spec.failure_at_nodes(nodes) != mode
            {
                return Err(AxialError::NumericalRange);
            }
            u0 = self.spec.response(q)?.elastic_energy_j;
            u1 = trial.elastic_energy_j;
            if let Some(hit) = hit {
                self.failure = Some(hit.mode);
                self.dissipated_energy_j = u1;
                fracture = Some(AxialBreak {
                    mode: hit.mode,
                    trial_stress_pa: signed_strength,
                    time_bracket_s: hit.bracket,
                    dissipated_energy_j: u1,
                });
            }
        }
        let rel_before = (0.5 * load.reduced_mass * w) * w + u0;
        let w1 = self.velocity.relative;
        let rel_after = (0.5 * load.reduced_mass * w1) * w1 + u1;
        let rel_work = load.relative * dq;
        check_roundoff(
            (rel_after - rel_before) - rel_work,
            rel_before + rel_after + rel_work.abs(),
        )?;
        let external_work_j = load.net * dx_center + rel_work;
        let after = self.mechanical_energy_j()?;
        let loss = fracture.map_or(0., |b| b.dissipated_energy_j);
        let energy_residual_j = (after - before) + loss - external_work_j;
        check_roundoff(
            energy_residual_j,
            before + after + loss + external_work_j.abs(),
        )?;
        let p0 = m[0] * old_v[0] + m[1] * old_v[1];
        let spring_impulse = if intact {
            dt_s * load.relative - load.reduced_mass * dw
        } else {
            0.
        };
        let p_scale = m[0] * (old_v[0].abs() + self.state.velocity_m_s[0].abs())
            + m[1] * (old_v[1].abs() + self.state.velocity_m_s[1].abs())
            + dt_s * (load.forces[0].abs() + load.forces[1].abs())
            + 2. * spring_impulse.abs();
        check_roundoff((self.momentum_kg_m_s()? - p0) - dt_s * load.net, p_scale)?;
        Ok(AxialStep {
            external_work_j,
            fracture,
            energy_residual_j,
        })
    }
}
