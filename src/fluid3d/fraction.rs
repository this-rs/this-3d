use super::Grid;
use super::flux::BalancedFlux;
use crate::fluid::FluidError;

// Prescribed faces never acquire a certificate from a rounded zero reduction.
// Only flux::balance_flux can construct BalancedFlux; its immutable borrow
// keeps the certified faces unchanged until the candidate has been staged.
pub(super) enum FractionVelocity<'a> {
    Prescribed([&'a [f64]; 3]),
    Balanced(BalancedFlux<'a>),
}

impl Grid {
    /// Advect a passive cell-average liquid volume fraction (dimensionless) by one
    /// unsplit, first-order donor-cell step on prescribed MAC faces (x,y,z in m/s).
    /// This does not evolve an interface pressure, velocity or body.
    ///
    /// Both scalar slices must have exactly `cell_count()` entries. On failure
    /// `fraction` is unchanged; `scratch` may be overwritten. No heap allocation.
    /// Opposite periodic normal faces must match; both wall normals must be zero.
    /// In **each cell** the absolute net outward face speed must not exceed
    /// `16 * f64::EPSILON * max_abs_face_speed` (m/s; roundoff, not an RMS solve
    /// tolerance). An approximately projected field can therefore be rejected.
    ///
    /// `dt` (s) is finite and nonnegative; for positive steps `dt/h` must be
    /// normal and finite. The sum of *outgoing* cell Courant numbers must not
    /// exceed `max_cfl` in (0,1]. Inputs and rounded candidates must lie in
    /// `[0,1]`; no clipping, renormalization or subcycling. Mathematically balanced
    /// fluxes conserve volume on this closed grid, up to floating-point roundoff.
    pub fn advect_fraction(
        &self,
        fraction: &mut [f64],
        velocity: [&[f64]; 3],
        dt: f64,
        max_cfl: f64,
        scratch: &mut [f64],
    ) -> Result<(), FluidError> {
        self.fraction_candidate(
            fraction,
            FractionVelocity::Prescribed(velocity),
            dt,
            max_cfl,
            scratch,
        )?;
        fraction.copy_from_slice(scratch);
        Ok(())
    }

    // Stage without publishing so an integrated velocity+fraction step can
    // keep both fields atomic. The caller owns the single scalar candidate.
    pub(super) fn fraction_candidate(
        &self,
        fraction: &[f64],
        faces: FractionVelocity<'_>,
        dt: f64,
        max_cfl: f64,
        scratch: &mut [f64],
    ) -> Result<(), FluidError> {
        self.donor_cell::<true>(fraction, faces, dt, max_cfl, scratch)
    }

    pub(crate) fn matches_closed_box(&self, size: [usize; 3], spacing: f64) -> bool {
        size == [self.nx, self.ny, self.nz]
            && spacing == self.h
            && self
                .axes
                .iter()
                .all(|axis| matches!(axis, super::Axis::Walls { .. }))
    }

    // The field solver validates concentration bounds on input and again on
    // the staged values before diffusion. Concentrations need not lie in [0,1].
    pub(crate) fn concentration_candidate(
        &self,
        concentration: &[f64],
        velocity: [&[f64]; 3],
        dt: f64,
        max_cfl: f64,
        scratch: &mut [f64],
    ) -> Result<(), FluidError> {
        self.donor_cell::<false>(
            concentration,
            FractionVelocity::Prescribed(velocity),
            dt,
            max_cfl,
            scratch,
        )
    }

    fn donor_cell<const FRACTION: bool>(
        &self,
        scalar: &[f64],
        faces: FractionVelocity<'_>,
        dt: f64,
        max_cfl: f64,
        scratch: &mut [f64],
    ) -> Result<(), FluidError> {
        let (velocity, exact_balance) = match faces {
            FractionVelocity::Prescribed(velocity) => (velocity, false),
            FractionVelocity::Balanced(proof) => (proof.velocity(), true),
        };
        if !dt.is_finite() || dt < 0.0 {
            return Err(FluidError::InvalidTimeStep);
        }
        let scale = dt / self.h;
        if dt > 0.0 && !scale.is_normal() {
            return Err(FluidError::InvalidInput("unrepresentable fraction dt/h"));
        }
        if !(max_cfl > 0.0 && max_cfl <= 1.0) {
            return Err(FluidError::InvalidOptions);
        }
        self.validate_fields(velocity[0], velocity[1], velocity[2])?;
        for (field, found) in [
            ("fraction", scalar.len()),
            ("fraction scratch", scratch.len()),
        ] {
            if found != self.cell_count() {
                return Err(FluidError::InvalidLength {
                    field,
                    expected: self.cell_count(),
                    found,
                });
            }
        }
        if FRACTION && !scalar.iter().all(|c| (0.0..=1.0).contains(c)) {
            return Err(FluidError::InvalidInput("fraction outside [0,1]"));
        }

        for k in 0..self.nz {
            for j in 0..self.ny {
                for i in 0..self.nx {
                    let pos = [i, j, k];
                    let idx = self.cell_index(i, j, k);
                    let center = scalar[idx];
                    let mut net_speed = 0.0;
                    let mut peak: f64 = 0.0;
                    let mut outgoing = 0.0;
                    let mut incoming = 0.0;
                    let mut incoming_void = 0.0;
                    for (axis, face) in velocity.iter().enumerate() {
                        let mut high = pos;
                        high[axis] += 1;
                        let lo = face[self.face_index(axis, pos)];
                        let hi = face[self.face_index(axis, high)];
                        net_speed += hi - lo;
                        peak = peak.max(lo.abs()).max(hi.abs());
                        let (l, r) = (scale * lo, scale * hi);
                        outgoing += (-l).max(0.0) + r.max(0.0);
                        // The donor loses this same Courant weight. Keep the
                        // retained and received liquid separate: at unit CFL
                        // a tiny incoming fraction must survive a full donor.
                        if l > 0.0 {
                            let donor = scalar[self.adjacent_cell(pos, axis, false)];
                            incoming += l * donor;
                            if exact_balance {
                                incoming_void += l * (1.0 - donor);
                            }
                        }
                        if r < 0.0 {
                            let donor = scalar[self.adjacent_cell(pos, axis, true)];
                            incoming += -r * donor;
                            if exact_balance {
                                incoming_void += -r * (1.0 - donor);
                            }
                        }
                    }
                    if !net_speed.is_finite() || net_speed.abs() > (16.0 * f64::EPSILON) * peak {
                        return Err(FluidError::InvalidInput("unbalanced fraction face flux"));
                    }
                    if outgoing > max_cfl {
                        return Err(FluidError::CflExceeded { cfl: outgoing });
                    }
                    let retained = 1.0 - outgoing;
                    let liquid = retained * center + incoming;
                    // Preserve historical F1 evaluation/rejection for ALL
                    // prescribed faces, even when net_speed rounds to zero.
                    // Only F2's exact dyadic certificate licenses the void
                    // identity near full cells; no clipping or tolerance change.
                    let next = if liquid <= 0.5 || !exact_balance {
                        liquid
                    } else {
                        1.0 - (retained * (1.0 - center) + incoming_void)
                    };
                    if FRACTION && !(0.0..=1.0).contains(&next) {
                        return Err(FluidError::InvalidInput("unbounded fraction candidate"));
                    }
                    scratch[idx] = next;
                }
            }
        }
        Ok(())
    }
}
