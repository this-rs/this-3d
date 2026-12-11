//! Small-strain, two-node axial mechanics in SI units, independent of World.
//!
//! This is a 1D lumped-mass model, not a 3D deformable solid. See
//! `docs/axial-material-validation.md` for equations and validation limits.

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

/// End-of-step sampled failure, not a resolved crack or a threshold event time.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct AxialBreak {
    pub mode: AxialFailure,
    pub trial_stress_pa: f64,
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
        if m.tensile_strength_pa > max_stress || m.compressive_strength_pa > max_stress {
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
        if strain.abs() > self.material.max_strain {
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

    fn failure_at(self, stress: f64) -> Option<AxialFailure> {
        if stress >= self.material.tensile_strength_pa {
            Some(AxialFailure::Tension)
        } else if stress <= -self.material.compressive_strength_pa {
            Some(AxialFailure::Compression)
        } else {
            None
        }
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
        let response = spec.response(displacement.relative)?;
        if spec.failure_at(response.stress_pa).is_some() {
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
    /// Uses an implicit midpoint linear solve, then samples the failure limit
    /// (inclusive). Removes elastic energy into the sink with NO velocity jump.
    /// The sample may overshoot a limit; within-step crossings are not located.
    /// A step beyond max_strain is rejected even if it would have broken.
    pub fn step(&mut self, dt_s: f64, forces_n: [f64; 2]) -> Result<AxialStep, AxialError> {
        if !positive(dt_s) {
            return Err(AxialError::InvalidTimeStep);
        }
        if !forces_n.into_iter().all(f64::is_finite) {
            return Err(AxialError::InvalidLoad);
        }
        let before = self.mechanical_energy_j()?;
        let mut next = *self;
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
            // Difference of specific loads: exactly equal accelerations
            // produce no relative force, also for non-binary mass fractions.
            reduced_mass * (acceleration[1] - acceleration[0])
        };
        let center_accel = if acceleration[0] == acceleration[1] {
            acceleration[0]
        } else {
            (net_force / m[heavy]) * fraction[heavy]
        };
        finite(&[center_accel, relative_force])?;
        let q = self.displacement.relative;
        let w = self.velocity.relative;
        let intact = self.failure.is_none();
        let mut denominator = 1.0;
        if intact {
            let z2 = (dt_s * dt_s) * self.omega_squared_s2;
            if !positive(z2) {
                return Err(AxialError::NumericalRange);
            }
            if z2 > 0.2 * 0.2 {
                return Err(AxialError::TimeStepTooLarge);
            }
            denominator += 0.25 * z2;
        }
        // Solve for midpoint relative velocity, so dq never subtracts large
        // positions or velocities. Free masses use the same solve with k=0.
        let stiffness = if intact { self.stiffness_n_m } else { 0.0 };
        // A common acceleration has no elastic effect. Subtract the spring
        // force from the relative load, not from either (possibly huge) node load.
        let relative_accel =
            |extension: f64| (relative_force - stiffness * extension) / reduced_mass;
        let w_mid = (w + (0.5 * dt_s) * relative_accel(q)) / denominator;
        let dq = dt_s * w_mid;
        let q_mid = q + 0.5 * dq;
        let dv_center = dt_s * center_accel;
        let dx_center = dt_s * (self.velocity.center + 0.5 * dv_center);
        finite(&[dq, q_mid, dx_center])?;
        next.displacement.center += dx_center;
        next.displacement.relative += dq;
        next.velocity.center += dv_center;
        next.velocity.relative += dt_s * relative_accel(q_mid);
        let trial = next.response()?; // Check the physical domain before nodal projection.
        next.state.displacement_m = next.displacement.nodes(fraction)?;
        next.state.velocity_m_s = next.velocity.nodes(fraction)?;
        if (dx_center != 0.0
            && (next.displacement.center == self.displacement.center
                || next.state.displacement_m == self.state.displacement_m))
            || (dv_center != 0.0 && next.velocity.center == self.velocity.center)
        {
            return Err(AxialError::NumericalRange);
        }
        let external_work_j = net_force * dx_center + relative_force * dq;
        let mut fracture = None;
        let mut impulse = 0.0;
        if let Some(trial) = trial {
            check_projection(next.state.displacement_m, next.displacement.relative)?;
            check_projection(next.state.velocity_m_s, next.velocity.relative)?;
            let nodes = next.state.displacement_m;
            let projected = self
                .spec
                .response(nodes[1] - nodes[0])
                .map_err(|_| AxialError::NumericalRange)?;
            let mode = self.spec.failure_at(trial.stress_pa);
            if self.spec.failure_at(projected.stress_pa) != mode {
                return Err(AxialError::NumericalRange);
            }
            // A large rigid kinetic energy must not finance an internal-mode
            // imbalance. The trial potential includes the energy of any break.
            let relative_before =
                (0.5 * reduced_mass * w) * w + self.spec.response(q)?.elastic_energy_j;
            let w_next = next.velocity.relative;
            let relative_after = (0.5 * reduced_mass * w_next) * w_next + trial.elastic_energy_j;
            let relative_work = relative_force * dq;
            let residual = (relative_after - relative_before) - relative_work;
            let scale = relative_before + relative_after + relative_work.abs();
            check_roundoff(residual, scale)?;
            impulse = dt_s * (self.stiffness_n_m * q_mid);
            if let Some(mode) = mode {
                next.failure = Some(mode);
                next.dissipated_energy_j += trial.elastic_energy_j;
                fracture = Some(AxialBreak {
                    mode,
                    trial_stress_pa: trial.stress_pa,
                    dissipated_energy_j: trial.elastic_energy_j,
                });
            }
        }
        let v = self.state.velocity_m_s;
        let loss = fracture.map_or(0.0, |b| b.dissipated_energy_j);
        let after = next.mechanical_energy_j()?;
        let energy_residual_j = (after - before) + loss - external_work_j;
        let momentum_residual = (next.momentum_kg_m_s()? - self.momentum_kg_m_s()?)
            - dt_s * (forces_n[0] + forces_n[1]);
        // Retain the whole-system ledger in addition to the relative-mode
        // checks; neither budget is a modeling/energy-loss tolerance.
        let energy_scale = before.abs() + after.abs() + loss.abs() + external_work_j.abs();
        let momentum_scale = m[0] * (v[0].abs() + next.state.velocity_m_s[0].abs())
            + m[1] * (v[1].abs() + next.state.velocity_m_s[1].abs())
            + dt_s * (forces_n[0].abs() + forces_n[1].abs())
            + 2.0 * impulse.abs();
        check_roundoff(energy_residual_j, energy_scale)?;
        check_roundoff(momentum_residual, momentum_scale)?;
        finite(&[next.dissipated_energy_j])?;
        *self = next;
        Ok(AxialStep {
            external_work_j,
            fracture,
            energy_residual_j,
        })
    }
}
