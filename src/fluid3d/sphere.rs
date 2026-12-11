use super::{Axis, Fields, Grid, Physics};
use crate::fluid::{FluidError, StepOptions};

/// A stationary Brinkman obstacle inside a periodic domain. The binary mask
/// is sampled at actual MAC face centres (staircase geometry, first order).
/// The sphere must be strictly inside the box: tangency to either boundary
/// on any axis is rejected, because the mask does not wrap across a seam.
#[derive(Clone, Copy, Debug)]
pub struct FixedSphere {
    /// Centre in metres from the box origin; positive clearance on all sides.
    pub center: [f64; 3],
    /// Geometric radius in metres (at least one cell).
    pub radius: f64,
    /// Positive relaxation time in seconds. Finite permeability permits slip.
    pub relaxation: f64,
    /// Positive constant fluid density in kg/m³, for the reaction force only.
    pub density: f64,
}

impl Grid {
    // Shared by fixed, prescribed-moving and dynamic (old AND new pose)
    // spheres. The terminal MAC plane aliases plane zero, but our mask and
    // lever arms do not wrap: inclusive containment would count a tangent
    // low face and omit the equivalent high face. Require resolved clearance
    // at both ends rather than accepting either tangent configuration.
    pub(super) fn sphere_is_strictly_inside(&self, center: [f64; 3], radius: f64) -> bool {
        [self.nx, self.ny, self.nz]
            .into_iter()
            .zip(center)
            .all(|(n, x)| x > radius && x + radius < n as f64 * self.h)
    }

    /// Advance one physical step with a stationary sphere in a periodic box.
    /// Returns CG iterations and force **on the sphere** (N). Inside the solid,
    /// the first-order implicit Brinkman source is du/dt = -u/relaxation; its
    /// reaction is the integral of the removed predictor momentum divided by dt.
    /// Periodic mirror planes are excluded. There is no prescribed drag law,
    /// moving-body dynamics, surface-stress quadrature or torque calculation.
    /// Tangency or crossing on either side of any axis returns
    /// `InvalidInput("fixed sphere")` without changing caller fields.
    pub fn step_with_fixed_sphere(
        &self,
        fields: Fields<'_>,
        dt: f64,
        physics: Physics,
        sphere: FixedSphere,
        scratch: &mut [f64],
        options: StepOptions,
    ) -> Result<(u32, [f64; 3]), FluidError> {
        if dt <= 0.0 || !dt.is_finite() {
            return Err(FluidError::InvalidTimeStep);
        }
        if self.axes != [Axis::Periodic; 3]
            || !self.sphere_is_strictly_inside(sphere.center, sphere.radius)
            || !sphere.radius.is_finite()
            || sphere.radius < self.h
            || !sphere.relaxation.is_finite()
            || sphere.relaxation <= 0.0
            || !sphere.density.is_finite()
            || sphere.density <= 0.0
        {
            return Err(FluidError::InvalidInput("fixed sphere"));
        }
        let remaining = 1.0 / (1.0 + dt / sphere.relaxation);
        let cell_mass = sphere.density * self.h * self.h * self.h;
        self.step_with_predictor(fields, dt, physics, scratch, options, |u, v, w| {
            let mut force = [0.0; 3];
            for (c, field) in [u, v, w].into_iter().enumerate() {
                for k in 0..self.nz {
                    for j in 0..self.ny {
                        for i in 0..self.nx {
                            let q = [i, j, k];
                            let mut r2 = 0.0;
                            for (a, index) in q.into_iter().enumerate() {
                                let offset = if a == c { 0.0 } else { 0.5 };
                                let delta = ((index as f64 + offset) * self.h - sphere.center[a])
                                    / sphere.radius;
                                r2 += delta * delta;
                            }
                            if r2 <= 1.0 {
                                let value = &mut field[self.face_index(c, q)];
                                let before = *value;
                                *value = before * remaining;
                                force[c] += cell_mass * ((before - *value) / dt);
                            }
                        }
                    }
                }
            }
            if !force.iter().all(|f| f.is_finite()) {
                return Err(FluidError::NonFinite("sphere force"));
            }
            Ok(force)
        })
    }
}
