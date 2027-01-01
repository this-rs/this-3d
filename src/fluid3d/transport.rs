use super::{Axis, Grid, Slip};
use crate::fluid::{FluidError, StepOptions};

/// Mutable x-, y- and z-face velocities (m/s), including the end planes.
pub struct Fields<'a> {
    pub u: &'a mut [f64],
    pub v: &'a mut [f64],
    pub w: &'a mut [f64],
}

/// Constant material and force inputs for one step.
#[derive(Clone, Copy, Debug, Default)]
pub struct Physics {
    /// Kinematic viscosity (m²/s); zero removes physical, not numerical, diffusion.
    pub nu: f64,
    /// Body force per unit mass (m/s²).
    pub acceleration: [f64; 3],
}

impl Grid {
    /// Workspace entries for one complete physical step.
    pub fn step_workspace_len(&self) -> usize {
        self.u_len() + self.v_len() + self.w_len() + self.workspace_len()
    }

    pub(super) fn face_index(&self, component: usize, [i, j, k]: [usize; 3]) -> usize {
        match component {
            0 => self.u_index(i, j, k),
            1 => self.v_index(i, j, k),
            _ => self.w_index(i, j, k),
        }
    }

    // Neighbour on a component's own staggered lattice, plus its contribution
    // to the diffusive loss coefficient. Tangential walls are half a cell away.
    fn neighbour(
        &self,
        field: &[f64],
        c: usize,
        mut q: [usize; 3],
        a: usize,
        plus: bool,
    ) -> (f64, f64) {
        let n = [self.nx, self.ny, self.nz][a];
        let edge = if plus { q[a] + 1 == n } else { q[a] == 0 };
        if edge {
            match self.axes[a] {
                Axis::Periodic => q[a] = if plus { 0 } else { n - 1 },
                Axis::Walls { low, high } if c != a => {
                    let center = field[self.face_index(c, q)];
                    return match if plus { high } else { low } {
                        Slip::Free => (center, 0.0),
                        Slip::NoSlip => (-center, 2.0),
                    };
                }
                // Only an active normal face can get here: its upper neighbour
                // is the stored zero boundary face. The lower wall is skipped.
                Axis::Walls { .. } => q[a] = n,
            }
        } else if plus {
            q[a] += 1;
        } else {
            q[a] -= 1;
        }
        (field[self.face_index(c, q)], 1.0)
    }

    // Advecting normal speed on a transverse side of a face control volume:
    // average the two normal MAC velocities straddling this component face.
    fn transverse_speed(
        &self,
        normal: &[f64],
        c: usize,
        mut q: [usize; 3],
        a: usize,
        plus: bool,
    ) -> f64 {
        q[a] += usize::from(plus);
        let right = normal[self.face_index(a, q)];
        let n = [self.nx, self.ny, self.nz][c];
        // An active component face at index zero is always periodic.
        q[c] = if q[c] == 0 { n - 1 } else { q[c] - 1 };
        0.5 * (right + normal[self.face_index(a, q)])
    }

    // Value of component `c` at `q` shifted by `offset` along axis `a`.
    // Periodic axes wrap; wall axes return `None` outside the active range
    // so the caller falls back to the donor value there.
    fn offset_value(
        &self,
        field: &[f64],
        c: usize,
        mut q: [usize; 3],
        a: usize,
        offset: isize,
    ) -> Option<f64> {
        let n = [self.nx, self.ny, self.nz][a] as isize;
        let coord = q[a] as isize + offset;
        q[a] = match self.axes[a] {
            // `offset` is in -2..=2, so at most two conditional wraps
            // replace the integer division of `rem_euclid`.
            Axis::Periodic => {
                let mut wrapped = coord;
                if wrapped < 0 {
                    wrapped += n;
                    if wrapped < 0 {
                        wrapped += n;
                    }
                } else if wrapped >= n {
                    wrapped -= n;
                    if wrapped >= n {
                        wrapped -= n;
                    }
                }
                wrapped as usize
            }
            Axis::Walls { .. } => {
                if !(0..n).contains(&coord) {
                    return None;
                }
                coord as usize
            }
        };
        Some(field[self.face_index(c, q)])
    }

    // MUSCL face value with the minmod limiter (second order, TVD) for the
    // side of the control volume at `q` facing `plus` along axis `a`, where
    // `nb` is the neighbour across that side and `outward` the signed
    // outward advecting speed. Falls back to the donor value near walls.
    // The neighbouring control volume reconstructs the identical face value
    // from the same three stencil values, so the flux stays shared.
    #[allow(clippy::too_many_arguments)]
    fn face_value(
        &self,
        field: &[f64],
        c: usize,
        q: [usize; 3],
        a: usize,
        plus: bool,
        center: f64,
        nb: f64,
        outward: f64,
    ) -> f64 {
        let (up, down, behind_offset) = if outward >= 0.0 {
            (center, nb, if plus { -1 } else { 1 })
        } else {
            (nb, center, if plus { 2 } else { -2 })
        };
        let Some(behind) = self.offset_value(field, c, q, a, behind_offset) else {
            return up;
        };
        let slope = up - behind;
        let denom = down - up;
        if slope == 0.0 || slope * denom <= 0.0 {
            return up;
        }
        // Minmod-limited slope: minmod(slope, denom), so the face value
        // never extrapolates past the downwind value.
        let psi = (denom / slope).clamp(0.0, 1.0);
        up + 0.5 * psi * slope
    }

    /// Advance velocity through one physical step. Conservative MUSCL-minmod
    /// (second-order TVD) advection and second-order central diffusion use
    /// the old field in one forward Euler
    /// predictor. The projection follows. No density or scalar is advected.
    ///
    /// The local outgoing advective Courant number may not exceed `max_cfl`;
    /// adding the explicit viscous loss coefficient (including wall ghosts)
    /// must keep the sum ≤ 1. Reduce `dt` if either bound fails. Errors, including
    /// a failed pressure solve, leave all input velocities unchanged. Returns
    /// the CG iteration count.
    pub fn step(
        &self,
        fields: Fields<'_>,
        dt: f64,
        physics: Physics,
        scratch: &mut [f64],
        options: StepOptions,
    ) -> Result<u32, FluidError> {
        self.step_with_predictor(fields, dt, physics, scratch, options, |_, _, _| Ok(()))
            .map(|(iterations, ())| iterations)
    }

    // Apply optional solid forcing to the predictor, before the one pressure
    // projection. Work stays in scratch until all checks succeed.
    pub(super) fn step_with_predictor<T>(
        &self,
        fields: Fields<'_>,
        dt: f64,
        physics: Physics,
        scratch: &mut [f64],
        options: StepOptions,
        apply: impl FnOnce(&mut [f64], &mut [f64], &mut [f64]) -> Result<T, FluidError>,
    ) -> Result<(u32, T), FluidError> {
        if !dt.is_finite() || dt < 0.0 {
            return Err(FluidError::InvalidTimeStep);
        }
        if !physics.nu.is_finite()
            || physics.nu < 0.0
            || !physics.acceleration.iter().all(|x| x.is_finite())
        {
            return Err(FluidError::InvalidInput("viscosity or acceleration"));
        }
        self.validate_fields(fields.u, fields.v, fields.w)?;
        if scratch.len() != self.step_workspace_len() {
            return Err(FluidError::InvalidLength {
                field: "step scratch",
                expected: self.step_workspace_len(),
                found: scratch.len(),
            });
        }
        let (u, rest) = scratch.split_at_mut(self.u_len());
        let (v, rest) = rest.split_at_mut(self.v_len());
        let (w, cg) = rest.split_at_mut(self.w_len());
        let old: [&[f64]; 3] = [fields.u, fields.v, fields.w];
        let dh = dt / self.h;
        let visc = physics.nu * dh / self.h;
        for (c, out) in [&mut *u, &mut *v, &mut *w].into_iter().enumerate() {
            for k in 0..self.nz {
                for j in 0..self.ny {
                    for i in 0..self.nx {
                        let q = [i, j, k];
                        let idx = self.face_index(c, q);
                        if q[c] == 0 && self.axes[c] != Axis::Periodic {
                            out[idx] = 0.0;
                            continue;
                        }
                        let center = old[c][idx];
                        let mut transport = 0.0;
                        let mut lap = 0.0;
                        let mut outgoing = 0.0;
                        let mut loss = 0.0;
                        for (a, normal) in old.iter().enumerate() {
                            for plus in [false, true] {
                                let (nb, weight) = self.neighbour(old[c], c, q, a, plus);
                                let speed = if a == c {
                                    0.5 * (center + nb)
                                } else {
                                    self.transverse_speed(normal, c, q, a, plus)
                                };
                                let outward = if plus { speed } else { -speed };
                                transport += outward
                                    * self.face_value(old[c], c, q, a, plus, center, nb, outward);
                                outgoing += outward.max(0.0);
                                lap += nb - center;
                                loss += weight;
                            }
                        }
                        let adv = dh * outgoing;
                        let combined = adv + visc * loss;
                        if adv > options.max_cfl || !combined.is_finite() || combined > 1.0 {
                            return Err(FluidError::CflExceeded {
                                cfl: if adv > options.max_cfl { adv } else { combined },
                            });
                        }
                        out[idx] =
                            center - dh * transport + visc * lap + dt * physics.acceleration[c];
                    }
                }
            }
        }
        let report = apply(u, v, w)?;
        self.copy_end_faces(u, v, w);
        let iterations = self.project(u, v, w, cg, options)?;
        fields.u.copy_from_slice(u);
        fields.v.copy_from_slice(v);
        fields.w.copy_from_slice(w);
        Ok((iterations, report))
    }
}
