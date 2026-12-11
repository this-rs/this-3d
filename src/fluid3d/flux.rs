use super::fraction::FractionVelocity;
use super::{Grid, transport::Fields, transport::Physics};
use crate::fluid::{FluidError, StepOptions};

// Private fields: only this module can certify the output of balance_flux.
// The proof borrows the actual checked faces, not a mutable flag or an RMS.
pub(super) struct BalancedFlux<'a> {
    velocity: [&'a [f64]; 3],
    max_velocity_correction: f64,
}

impl<'a> BalancedFlux<'a> {
    pub(super) fn velocity(&self) -> [&'a [f64]; 3] {
        self.velocity
    }
}

/// Explicit contract for a passive fraction transported by a physical MAC step.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct FluxOptions {
    /// Existing momentum-step and pressure-solve controls.
    pub step: StepOptions,
    /// Largest permitted change to any projected face velocity (m/s).
    /// Includes dyadic quantization and conservative local equilibration.
    /// Must be finite and nonnegative. This absolute L-infinity budget does
    /// NOT bound relative energy/curl errors or preserve momentum/isotropy.
    /// It does not replace the fraction's local balance or CFL checks.
    pub max_velocity_correction: f64,
}

/// Diagnostics for the shared velocity/volume-flux contract.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct FluxReport {
    /// Conjugate-gradient iterations in the usual pressure projection.
    pub iterations: u32,
    /// RMS divergence (1/s) of rounded pressure-projected faces *before*
    /// conservative flux equilibration.
    pub projected_divergence_rms: f64,
    /// RMS divergence (1/s) of the published, scalar-transport faces.
    pub transported_divergence_rms: f64,
    /// Maximum absolute face-velocity change (m/s), including quantization.
    pub max_velocity_correction: f64,
}

impl Grid {
    /// Caller-owned `f64` entries needed by [`Self::step_with_fraction`].
    /// This is two complete MAC face sets plus five cell-scalar vectors.
    pub fn fraction_step_workspace_len(&self) -> usize {
        2 * (self.u_len() + self.v_len() + self.w_len()) + 5 * self.cell_count()
    }

    /// Advance the physical velocity and a **passive** liquid fraction with
    /// one shared, oriented volume flux per MAC face. Both outputs are atomic.
    ///
    /// The ordinary first-order momentum predictor and RMS pressure projection
    /// run on staged faces. A dyadic quantization followed by a conservative
    /// spanning-tree correction makes their rounded local face sums exactly zero
    /// without changing periodic mirrors or impermeable wall normals. The
    /// corrected faces are both published and used for donor-cell fraction
    /// transport. A correction above the explicit m/s budget rejects the whole
    /// step. This correction is **not** a pressure gradient or an orthogonal
    /// physical projection. It can change momentum/circulation, create curl
    /// and substantially increase relative energy even below the absolute cap.
    /// Its x-then-y-then-z tree is axis- and seam-dependent and may reject on
    /// integer range before testing that cap. Assess physical budgets separately.
    ///
    /// The fraction is a cell-average volume fraction in `0..=1`, not an
    /// interface reconstruction. This method adds no interface pressure or
    /// liquid feedback to momentum. Scratch has no postcondition on failure.
    pub fn step_with_fraction(
        &self,
        fields: Fields<'_>,
        fraction: &mut [f64],
        dt: f64,
        physics: Physics,
        scratch: &mut [f64],
        options: FluxOptions,
    ) -> Result<FluxReport, FluidError> {
        let Fields { u, v, w } = fields;
        self.validate_fields(u, v, w)?;
        if fraction.len() != self.cell_count() {
            return Err(FluidError::InvalidLength {
                field: "fraction",
                expected: self.cell_count(),
                found: fraction.len(),
            });
        }
        if !fraction.iter().all(|c| (0.0..=1.0).contains(c)) {
            return Err(FluidError::InvalidInput("fraction outside [0,1]"));
        }
        if !options.max_velocity_correction.is_finite() || options.max_velocity_correction < 0.0 {
            return Err(FluidError::InvalidOptions);
        }
        if scratch.len() != self.fraction_step_workspace_len() {
            return Err(FluidError::InvalidLength {
                field: "fraction step scratch",
                expected: self.fraction_step_workspace_len(),
                found: scratch.len(),
            });
        }

        let faces = self.u_len() + self.v_len() + self.w_len();
        let (projected, rest) = scratch.split_at_mut(faces);
        let (step_scratch, candidate) = rest.split_at_mut(self.step_workspace_len());
        let (pu, rest) = projected.split_at_mut(self.u_len());
        let (pv, pw) = rest.split_at_mut(self.v_len());
        pu.copy_from_slice(u);
        pv.copy_from_slice(v);
        pw.copy_from_slice(w);
        let iterations = self.step(
            Fields {
                u: pu,
                v: pv,
                w: pw,
            },
            dt,
            physics,
            step_scratch,
            options.step,
        )?;
        let projected_divergence_rms = self.divergence_rms(pu, pv, pw);
        // The ordinary step has finished with its scratch. Reuse its face
        // portion as the balanced integer lattice, then as output velocities.
        let (balanced, _) = step_scratch.split_at_mut(faces);
        let (bu, rest) = balanced.split_at_mut(self.u_len());
        let (bv, bw) = rest.split_at_mut(self.v_len());
        let balanced_flux = self.balance_flux(
            [pu, pv, pw],
            [&mut *bu, &mut *bv, &mut *bw],
            options.max_velocity_correction,
        )?;
        let max_velocity_correction = balanced_flux.max_velocity_correction;
        let [fu, fv, fw] = balanced_flux.velocity();
        let transported_divergence_rms = self.divergence_rms(fu, fv, fw);
        self.fraction_candidate(
            fraction,
            FractionVelocity::Balanced(balanced_flux),
            dt,
            options.step.max_cfl,
            candidate,
        )?;

        u.copy_from_slice(bu);
        v.copy_from_slice(bv);
        w.copy_from_slice(bw);
        fraction.copy_from_slice(candidate);
        Ok(FluxReport {
            iterations,
            projected_divergence_rms,
            transported_divergence_rms,
            max_velocity_correction,
        })
    }

    // Work on dimensionless integer coefficients stored exactly in f64. The
    // source contains projected velocities; output is caller-owned staging.
    fn balance_flux<'a>(
        &self,
        source: [&[f64]; 3],
        mut output: [&'a mut [f64]; 3],
        max_correction: f64,
    ) -> Result<BalancedFlux<'a>, FluidError> {
        let peak = source
            .iter()
            .flat_map(|field| field.iter())
            .fold(0.0_f64, |v, x| v.max(x.abs()));
        if peak == 0.0 {
            for field in &mut output {
                field.fill(0.0);
            }
            return Ok(BalancedFlux {
                velocity: output.map(|field| &*field),
                max_velocity_correction: 0.0,
            });
        }
        // q = 2^(floor(log2(peak))-45). Scaled inputs are < 2^46;
        // rounding may reach 2^46, corrected ones stay strictly < 2^48.
        // Six signed face coefficients
        // therefore sum exactly as f64 integers, well below 2^53.
        let exponent = (peak.to_bits() >> 52) & 0x7ff;
        if exponent <= 45 || exponent == 0x7ff {
            return Err(FluidError::InvalidInput("unrepresentable flux quantum"));
        }
        let quantum = f64::from_bits((exponent - 45) << 52);
        const LIMIT: f64 = (1_u64 << 48) as f64;
        for axis in 0..3 {
            for k in 0..self.nz {
                for j in 0..self.ny {
                    for i in 0..self.nx {
                        let pos = [i, j, k];
                        let idx = self.face_index(axis, pos);
                        let scaled = source[axis][idx] / quantum;
                        if !scaled.is_finite() || scaled.abs() >= LIMIT {
                            return Err(FluidError::InvalidInput("unrepresentable discrete flux"));
                        }
                        let rounded = (scaled + if scaled < 0.0 { -0.5 } else { 0.5 }) as i64;
                        output[axis][idx] = rounded as f64;
                    }
                }
            }
        }
        {
            let [u, v, w] = &mut output;
            self.copy_end_faces(u, v, w);
        }

        // Descending lexicographic traversal is a spanning tree rooted at
        // (0,0,0). A cell sends its *integer* net outward flux to an interior
        // face shared with its parent. The parent sees the equal/opposite
        // change later. No seam or wall face is ever adjusted. The root must
        // balance because the global sum of unique oriented edges is zero.
        for k in (0..self.nz).rev() {
            for j in (0..self.ny).rev() {
                for i in (0..self.nx).rev() {
                    let r = (output[0][self.u_index(i + 1, j, k)]
                        - output[0][self.u_index(i, j, k)])
                        + (output[1][self.v_index(i, j + 1, k)] - output[1][self.v_index(i, j, k)])
                        + (output[2][self.w_index(i, j, k + 1)] - output[2][self.w_index(i, j, k)]);
                    let parent = if i > 0 {
                        Some((0, self.u_index(i, j, k)))
                    } else if j > 0 {
                        Some((1, self.v_index(i, j, k)))
                    } else if k > 0 {
                        Some((2, self.w_index(i, j, k)))
                    } else {
                        None
                    };
                    if let Some((axis, idx)) = parent {
                        let value = output[axis][idx] + r;
                        if !value.is_finite() || value.abs() >= LIMIT {
                            return Err(FluidError::InvalidInput("discrete flux range exceeded"));
                        }
                        output[axis][idx] = value;
                    } else if r != 0.0 {
                        return Err(FluidError::InvalidInput("discrete flux root imbalance"));
                    }
                }
            }
        }

        let mut correction = 0.0_f64;
        for axis in 0..3 {
            for k in 0..self.nz {
                for j in 0..self.ny {
                    for i in 0..self.nx {
                        let idx = self.face_index(axis, [i, j, k]);
                        let value = output[axis][idx] * quantum;
                        if !value.is_finite() {
                            return Err(FluidError::InvalidInput("unrepresentable balanced flux"));
                        }
                        let change = (value - source[axis][idx]).abs();
                        if change > max_correction {
                            return Err(FluidError::InvalidInput("flux correction exceeds budget"));
                        }
                        correction = correction.max(change);
                        output[axis][idx] = value;
                    }
                }
            }
        }
        {
            let [u, v, w] = &mut output;
            self.copy_end_faces(u, v, w);
        }
        // Exact equality is deliberate, not a relaxed tolerance: all values
        // share one power-of-two quantum and integer coefficients stayed below
        // 2^48 throughout the six-face reductions.
        for k in 0..self.nz {
            for j in 0..self.ny {
                for i in 0..self.nx {
                    let r = (output[0][self.u_index(i + 1, j, k)]
                        - output[0][self.u_index(i, j, k)])
                        + (output[1][self.v_index(i, j + 1, k)] - output[1][self.v_index(i, j, k)])
                        + (output[2][self.w_index(i, j, k + 1)] - output[2][self.w_index(i, j, k)]);
                    if r != 0.0 {
                        return Err(FluidError::InvalidInput("rounded flux lost balance"));
                    }
                }
            }
        }
        Ok(BalancedFlux {
            velocity: output.map(|field| &*field),
            max_velocity_correction: correction,
        })
    }
}
