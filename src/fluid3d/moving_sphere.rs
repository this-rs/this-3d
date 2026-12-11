use super::{Axis, Fields, Grid, Physics};
use crate::fluid::{FluidError, StepOptions};

/// Sharp immersed sphere sampled at MAC face centres. SI units throughout.
/// The entire sphere must remain strictly inside the triply periodic box.
/// Tangency to either boundary on any axis is rejected; the mask and lever
/// arms do not wrap across a periodic seam.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct MovingSphere {
    /// Centre from the box origin (m).
    pub center: [f64; 3],
    /// Geometric radius (m), at least one cell spacing.
    pub radius: f64,
    /// Positive Brinkman relaxation time (s).
    pub relaxation: f64,
    /// Positive constant fluid density (kg/m³).
    pub density: f64,
    /// Centre velocity (m/s).
    pub velocity: [f64; 3],
    /// Angular velocity (rad/s), in world axes.
    pub angular_velocity: [f64; 3],
}

/// Uniform dynamic sphere. Inertia is isotropic; orientation is not tracked.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct SphereBody {
    /// Current sphere kinematics and coupling parameters.
    pub sphere: MovingSphere,
    /// Body mass minus displaced fluid mass (kg), strictly positive.
    /// The grid already carries the fictitious inner fluid; its inertia
    /// must not be added again. Excess inertia is 2/5 times this mass times R².
    pub excess_mass: f64,
}

/// External loads on the excess-mass sphere, evaluated at the start of the step.
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct SphereLoad {
    /// Applied force (N). For uniform gravity supply excess_mass × gravity.
    pub force: [f64; 3],
    /// Applied torque about the sphere centre (N·m).
    pub torque: [f64; 3],
}

/// Forces applied to the fluid and the sphere, independently of the penalty.
#[derive(Clone, Copy, Debug, Default)]
pub struct CoupledPhysics {
    /// Viscosity and uniform acceleration of the entire fluid grid.
    pub fluid: Physics,
    /// External loads on the body.
    pub solid: SphereLoad,
}

/// Impulses **on the sphere** from the penalty alone. The negative values
/// are applied to the fluid predictor at the same faces and old pose.
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct SphereImpulse {
    /// Linear impulse (kg·m/s).
    pub linear: [f64; 3],
    /// Angular impulse about the old centre (kg·m²/s).
    pub angular: [f64; 3],
}

impl Grid {
    /// Take one fluid step with externally prescribed sphere kinematics.
    ///
    /// The predictor is relaxed implicitly towards `V + Ω × (x − centre)`
    /// at masked faces, followed by pressure projection. No drag law or
    /// confinement correction is used. Returns CG iterations and impulse.
    /// Tangency or crossing returns `InvalidInput("moving sphere")`.
    /// Caller velocities are unchanged on error; scratch need not be.
    pub fn step_with_moving_sphere(
        &self,
        fields: Fields<'_>,
        dt: f64,
        physics: Physics,
        sphere: MovingSphere,
        scratch: &mut [f64],
        options: StepOptions,
    ) -> Result<(u32, SphereImpulse), FluidError> {
        let penalty = Penalty::new(self, sphere, dt)?;
        self.step_with_predictor(fields, dt, physics, scratch, options, |u, v, w| {
            penalty.apply(self, [u, v, w], None)
        })
    }

    /// Take one first-order, two-way-coupled fluid and rigid sphere step.
    ///
    /// Apply external loads, exchange impulse explicitly with the body at
    /// the old pose, and project the fluid. The centre advances using the
    /// new body velocity (at most half a cell in each direction per step).
    /// A sufficient kinetic-energy bound rejects overly stiff exchanges;
    /// this is not a light-body/neutral-buoyancy integrator. Periodic
    /// transport conserves total linear momentum up to rounding and external
    /// loads, but a periodic box has no cut-independent angular momentum.
    /// Only the penalty's angular impulse is guaranteed to be reciprocal.
    /// Both old and new poses must have positive clearance on all box sides;
    /// touching a boundary is rejected, even when the velocity points inward.
    ///
    /// On error both `fields` and `body` are unchanged; scratch need not be.
    pub fn step_with_sphere_body(
        &self,
        fields: Fields<'_>,
        dt: f64,
        physics: CoupledPhysics,
        body: &mut SphereBody,
        scratch: &mut [f64],
        options: StepOptions,
    ) -> Result<(u32, SphereImpulse), FluidError> {
        let mut next = *body;
        if dt <= 0.0 || !dt.is_finite() {
            return Err(FluidError::InvalidTimeStep);
        }
        let mass = next.excess_mass;
        let inertia = 0.4 * mass * next.sphere.radius * next.sphere.radius;
        if !(mass > 0.0 && mass.is_finite() && inertia > 0.0 && inertia.is_finite()) {
            return Err(FluidError::InvalidInput("sphere excess mass or inertia"));
        }
        if !physics
            .solid
            .force
            .into_iter()
            .chain(physics.solid.torque)
            .all(f64::is_finite)
        {
            return Err(FluidError::InvalidInput("sphere load"));
        }
        for a in 0..3 {
            next.sphere.velocity[a] += (dt * physics.solid.force[a]) / mass;
            next.sphere.angular_velocity[a] += (dt * physics.solid.torque[a]) / inertia;
        }
        let penalty = Penalty::new(self, next.sphere, dt)?;
        let result =
            self.step_with_predictor(fields, dt, physics.fluid, scratch, options, |u, v, w| {
                let impulse = penalty.apply(self, [u, v, w], Some(mass))?;
                for a in 0..3 {
                    next.sphere.velocity[a] += impulse.linear[a] / mass;
                    next.sphere.angular_velocity[a] += impulse.angular[a] / inertia;
                    let shift = dt * next.sphere.velocity[a];
                    if shift.abs() > 0.5 * self.h {
                        return Err(FluidError::InvalidInput(
                            "sphere displacement exceeds half a cell",
                        ));
                    }
                    next.sphere.center[a] += shift;
                }
                if !next
                    .sphere
                    .velocity
                    .into_iter()
                    .chain(next.sphere.angular_velocity)
                    .all(f64::is_finite)
                {
                    return Err(FluidError::NonFinite("sphere velocity"));
                }
                if !self.sphere_is_strictly_inside(next.sphere.center, next.sphere.radius) {
                    return Err(FluidError::InvalidInput(
                        "new sphere pose touches or crosses box boundary",
                    ));
                }
                Ok(impulse)
            })?;
        *body = next;
        Ok(result)
    }
}

struct Penalty {
    sphere: MovingSphere,
    mass_per_face: f64,
    blend: f64,
}

impl Penalty {
    fn new(grid: &Grid, sphere: MovingSphere, dt: f64) -> Result<Self, FluidError> {
        if dt <= 0.0 || !dt.is_finite() {
            return Err(FluidError::InvalidTimeStep);
        }
        let mass_per_face = sphere.density * grid.h * grid.h * grid.h;
        if grid.axes != [Axis::Periodic; 3]
            || !sphere.radius.is_finite()
            || sphere.radius < grid.h
            || !grid.sphere_is_strictly_inside(sphere.center, sphere.radius)
            || !sphere.relaxation.is_finite()
            || sphere.relaxation <= 0.0
            || !mass_per_face.is_finite()
            || mass_per_face <= 0.0
            || !sphere
                .velocity
                .into_iter()
                .chain(sphere.angular_velocity)
                .all(f64::is_finite)
        {
            return Err(FluidError::InvalidInput("moving sphere"));
        }
        // dt / (eta + dt), without overflowing the sum or subtracting two
        // nearly equal numbers when the coupling is weak.
        let blend = if dt <= sphere.relaxation {
            let x = dt / sphere.relaxation;
            x / (1.0 + x)
        } else {
            1.0 / (1.0 + sphere.relaxation / dt)
        };
        Ok(Self {
            sphere,
            mass_per_face,
            blend,
        })
    }

    fn apply(
        &self,
        grid: &Grid,
        fields: [&mut [f64]; 3],
        excess_mass: Option<f64>,
    ) -> Result<SphereImpulse, FluidError> {
        let sphere = self.sphere;
        let sizes = [grid.nx, grid.ny, grid.nz];
        let mut impulse = SphereImpulse::default();
        let mut trace_sum = 0.0;
        for (c, field) in fields.into_iter().enumerate() {
            let offset = core::array::from_fn::<_, 3, _>(|a| if a == c { 0.0 } else { 0.5 });
            let bounds = core::array::from_fn::<_, 3, _>(|a| {
                let lo = (((sphere.center[a] - sphere.radius) / grid.h) as usize).saturating_sub(1);
                let hi = ((sphere.center[a] + sphere.radius) / grid.h) as usize;
                // Conservative box including a rounding margin; the mask is
                // still checked at each actual face. Never count mirror planes.
                lo..hi.saturating_add(2).min(sizes[a])
            });
            for k in bounds[2].clone() {
                for j in bounds[1].clone() {
                    for i in bounds[0].clone() {
                        let q = [i, j, k];
                        let r: [f64; 3] = core::array::from_fn(|a| {
                            (q[a] as f64 + offset[a]) * grid.h - sphere.center[a]
                        });
                        let unit = r.map(|x| x / sphere.radius);
                        if unit.iter().map(|x| x * x).sum::<f64>() > 1.0 {
                            continue;
                        }
                        let a = (c + 1) % 3;
                        let b = (c + 2) % 3;
                        let omega = sphere.angular_velocity;
                        let target = sphere.velocity[c] + (omega[a] * r[b] - omega[b] * r[a]);
                        let value = &mut field[grid.face_index(c, q)];
                        let before = *value;
                        *value = before + self.blend * (target - before);
                        let dp = self.mass_per_face * (before - *value);
                        impulse.linear[c] += dp;
                        impulse.angular[a] += r[b] * dp;
                        impulse.angular[b] -= r[a] * dp;
                        if excess_mass.is_some() {
                            trace_sum += 1.0 + (unit[a] * unit[a] + unit[b] * unit[b]) / 0.4;
                        }
                    }
                }
            }
        }
        if !impulse
            .linear
            .into_iter()
            .chain(impulse.angular)
            .all(f64::is_finite)
        {
            return Err(FluidError::NonFinite("sphere impulse"));
        }
        // For each face row B=(e_c, r×e_c), the trace of the mass-scaled
        // response is 1/m + |r×e_c|²/I. The exchange is a forward step on
        // the slip energy with spectral bound blend*(1 + m_face*trace).
        if let Some(mass) = excess_mass {
            let bound = self.blend * (1.0 + (self.mass_per_face / mass) * trace_sum);
            if !bound.is_finite() || bound > 2.0 {
                return Err(FluidError::InvalidInput(
                    "unstable explicit sphere exchange",
                ));
            }
        }
        Ok(impulse)
    }
}
