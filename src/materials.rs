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

/// Owned validated state. All rejected operations leave it bit-for-bit unchanged.
/// Once broken, the two masses move freely; there is no healing or contact.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct AxialMember {
    spec: AxialSpec,
    state: AxialState,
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
        let response = spec.response(state.displacement_m[1] - state.displacement_m[0])?;
        if spec.failure_at(response.stress_pa).is_some() {
            return Err(AxialError::InitiallyFailed);
        }
        let member = Self {
            spec,
            state,
            stiffness_n_m,
            omega_squared_s2,
            failure: None,
            dissipated_energy_j: 0.0,
        };
        member.mechanical_energy_j()?;
        member.momentum_kg_m_s()?;
        Ok(member)
    }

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
            self.spec
                .response(self.state.displacement_m[1] - self.state.displacement_m[0])
                .map(Some)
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
        let u = self.state.displacement_m;
        let v = self.state.velocity_m_s;
        let acceleration = [forces_n[0] / m[0], forces_n[1] / m[1]];
        finite(&acceleration)?;
        let mut impulse = 0.0;
        if self.failure.is_none() {
            let h2 = dt_s * dt_s;
            let z2 = h2 * self.omega_squared_s2;
            if !positive(h2) || !positive(z2) {
                return Err(AxialError::NumericalRange);
            }
            // Written as (0.2)^2 to include exactly dt=0.2 when omega=1.
            if z2 > 0.2 * 0.2 {
                return Err(AxialError::TimeStepTooLarge);
            }
            let free_mid_extension = (u[1] - u[0])
                + (0.5 * dt_s) * (v[1] - v[0])
                + (0.25 * h2) * (acceleration[1] - acceleration[0]);
            let mid_force = self.stiffness_n_m * free_mid_extension / (1.0 + 0.25 * z2);
            impulse = dt_s * mid_force;
            finite(&[free_mid_extension, mid_force, impulse])?;
        }
        for i in 0..2 {
            let internal_impulse = if i == 0 { impulse } else { -impulse };
            next.state.velocity_m_s[i] = v[i] + dt_s * acceleration[i] + internal_impulse / m[i];
            next.state.displacement_m[i] =
                u[i] + dt_s * (0.5 * v[i] + 0.5 * next.state.velocity_m_s[i]);
        }
        finite(&next.state.displacement_m)?;
        finite(&next.state.velocity_m_s)?;
        let mut fracture = None;
        if let Some(trial) = next.response()?
            && let Some(mode) = self.spec.failure_at(trial.stress_pa)
        {
            next.failure = Some(mode);
            next.dissipated_energy_j += trial.elastic_energy_j;
            fracture = Some(AxialBreak {
                mode,
                trial_stress_pa: trial.stress_pa,
                dissipated_energy_j: trial.elastic_energy_j,
            });
        }
        let external_work_j = forces_n[0] * (next.state.displacement_m[0] - u[0])
            + forces_n[1] * (next.state.displacement_m[1] - u[1]);
        let loss = fracture.map_or(0.0, |b| b.dissipated_energy_j);
        let after = next.mechanical_energy_j()?;
        let energy_residual_j = (after - before) + loss - external_work_j;
        let momentum_residual = (next.momentum_kg_m_s()? - self.momentum_kg_m_s()?)
            - dt_s * (forces_n[0] + forces_n[1]);
        // Finite is insufficient: large offsets can swallow motion and break
        // the work identity. Relative roundoff budgets cover <100 operations,
        // not a modeling/energy-loss tolerance; reject before publication.
        let energy_scale = before.abs() + after.abs() + loss.abs() + external_work_j.abs();
        let momentum_scale = m[0] * (v[0].abs() + next.state.velocity_m_s[0].abs())
            + m[1] * (v[1].abs() + next.state.velocity_m_s[1].abs())
            + dt_s * (forces_n[0].abs() + forces_n[1].abs())
            + 2.0 * impulse.abs();
        finite(&[energy_scale, momentum_scale, momentum_residual])?;
        if energy_residual_j.abs() > 512.0 * f64::EPSILON * energy_scale
            || momentum_residual.abs() > 512.0 * f64::EPSILON * momentum_scale
        {
            return Err(AxialError::NumericalRange);
        }
        finite(&[next.dissipated_energy_j, external_work_j, energy_residual_j])?;
        *self = next;
        Ok(AxialStep {
            external_work_j,
            fracture,
            energy_residual_j,
        })
    }
}
