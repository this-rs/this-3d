//! Experimental liquid-masked pressure projection (F3a).
//!
//! Gas cells carry zero pressure (free surface); liquid cells are solved by
//! conjugate gradients. No interface transport, gravity or predictor.
//! See `docs/liquid-mask-pressure-3d.md` for the admitted system and gates.

use super::liquid_pressure::{UpperRms, exact_sum, up_div};
use super::{Axis, Grid, dot, sqrt};
use crate::fluid::{FluidError, StepOptions};

impl Grid {
    /// Projects velocities so that every liquid cell is divergence-free, with
    /// gas pressure fixed to zero. Returns the CG iteration count.
    ///
    /// Faces with both sides gas are left bitwise unchanged. On any error every
    /// velocity field is unchanged.
    pub fn project_masked(
        &self,
        u: &mut [f64],
        v: &mut [f64],
        w: &mut [f64],
        liquid: &[bool],
        scratch: &mut [f64],
        options: StepOptions,
    ) -> Result<u32, FluidError> {
        if !(options.tolerance.is_finite()
            && options.tolerance > 0.0
            && (1..=crate::fluid::MAX_ITERATIONS).contains(&options.max_iterations)
            && options.max_cfl > 0.0
            && options.max_cfl <= 1.0)
        {
            return Err(FluidError::InvalidOptions);
        }
        self.validate_fields(u, v, w)?;
        let n = self.cell_count();
        if liquid.len() != n {
            return Err(FluidError::InvalidLength {
                field: "liquid",
                expected: n,
                found: liquid.len(),
            });
        }
        if scratch.len() != self.workspace_len() {
            return Err(FluidError::InvalidLength {
                field: "scratch",
                expected: self.workspace_len(),
                found: scratch.len(),
            });
        }
        let liquid_count = liquid.iter().filter(|&&x| x).count();
        if liquid_count == 0 || liquid_count == n {
            return Err(FluidError::InvalidInput(
                "mask needs at least one liquid and one gas cell",
            ));
        }

        let (p, rest) = scratch.split_at_mut(n);
        let (r, rest) = rest.split_at_mut(n);
        let (d, q) = rest.split_at_mut(n);
        p.fill(0.0);
        for k in 0..self.nz {
            for j in 0..self.ny {
                for i in 0..self.nx {
                    let c = self.cell_index(i, j, k);
                    r[c] = if liquid[c] {
                        -self.divergence(u, v, w, i, j, k)
                    } else {
                        0.0
                    };
                }
            }
        }
        d.copy_from_slice(r);
        let mut rr = dot(r, r);
        let target = options.tolerance * options.tolerance * liquid_count as f64;
        let mut iterations = 0;
        while rr.is_finite() && rr > target && iterations < options.max_iterations {
            self.masked_operator(d, liquid, q);
            let dq = dot(d, q);
            if !dq.is_finite() || dq <= 0.0 {
                break;
            }
            let a = rr / dq;
            for c in 0..n {
                p[c] += a * d[c];
                r[c] -= a * q[c];
            }
            let next = dot(r, r);
            let beta = next / rr;
            for c in 0..n {
                d[c] = r[c] + beta * d[c];
            }
            rr = next;
            iterations += 1;
        }
        if !rr.is_finite() || rr > target || !p.iter().all(|x| x.is_finite()) {
            return Err(FluidError::NotConverged {
                iterations,
                residual: sqrt(rr / liquid_count as f64),
            });
        }

        // Stage the corrected low faces of every cell in the free CG vectors.
        let mut candidates = [r, d, q];
        for (axis, (input, candidate)) in [&*u, &*v, &*w]
            .into_iter()
            .zip(candidates.iter_mut())
            .enumerate()
        {
            for k in 0..self.nz {
                for j in 0..self.ny {
                    for i in 0..self.nx {
                        let pos = [i, j, k];
                        let c = self.cell_index(i, j, k);
                        let face = self.face_index(axis, pos);
                        candidate[c] = match self.masked_low_neighbour(pos, axis) {
                            Some(low) if liquid[low] || liquid[c] => {
                                let p_low = if liquid[low] { p[low] } else { 0.0 };
                                let p_here = if liquid[c] { p[c] } else { 0.0 };
                                let value = input[face] - (p_here - p_low) / self.h;
                                if !value.is_finite() {
                                    return Err(FluidError::NonFinite("projected velocity"));
                                }
                                value
                            }
                            _ => input[face],
                        };
                    }
                }
            }
        }

        // Measure the rounded output divergence on liquid cells only.
        let mut measured = UpperRms::default();
        for k in 0..self.nz {
            for j in 0..self.ny {
                for i in 0..self.nx {
                    let pos = [i, j, k];
                    let c = self.cell_index(i, j, k);
                    if !liquid[c] {
                        continue;
                    }
                    let upper = |axis: usize| match self.masked_high_neighbour(pos, axis) {
                        Some(cell) => candidates[axis][cell],
                        None => 0.0,
                    };
                    let (_, sum_bound) = exact_sum([
                        upper(0),
                        -candidates[0][c],
                        upper(1),
                        -candidates[1][c],
                        upper(2),
                        -candidates[2][c],
                    ])?;
                    measured.push(up_div(sum_bound, self.h)?)?;
                }
            }
        }
        let residual = measured.finish(liquid_count)?;
        if !residual.is_finite() || residual > options.tolerance {
            return Err(FluidError::NotConverged {
                iterations,
                residual,
            });
        }

        for (axis, (field, candidate)) in [&mut *u, &mut *v, &mut *w]
            .into_iter()
            .zip(candidates)
            .enumerate()
        {
            for k in 0..self.nz {
                for j in 0..self.ny {
                    for i in 0..self.nx {
                        field[self.face_index(axis, [i, j, k])] =
                            candidate[self.cell_index(i, j, k)];
                    }
                }
            }
        }
        self.copy_liquid_end_faces(u, v, w, liquid);
        Ok(iterations)
    }

    // Periodic seam twins are copied only where the seam face touches liquid.
    // A gas-gas seam keeps both of its input representations (admission
    // accepts `+0.0 == -0.0`, so an unconditional copy would change bits).
    // Wall faces have no twin and are never written.
    fn copy_liquid_end_faces(&self, u: &mut [f64], v: &mut [f64], w: &mut [f64], liquid: &[bool]) {
        if self.axes[0] == Axis::Periodic {
            for k in 0..self.nz {
                for j in 0..self.ny {
                    if liquid[self.cell_index(0, j, k)]
                        || liquid[self.cell_index(self.nx - 1, j, k)]
                    {
                        u[self.u_index(self.nx, j, k)] = u[self.u_index(0, j, k)];
                    }
                }
            }
        }
        if self.axes[1] == Axis::Periodic {
            for k in 0..self.nz {
                for i in 0..self.nx {
                    if liquid[self.cell_index(i, 0, k)]
                        || liquid[self.cell_index(i, self.ny - 1, k)]
                    {
                        v[self.v_index(i, self.ny, k)] = v[self.v_index(i, 0, k)];
                    }
                }
            }
        }
        if self.axes[2] == Axis::Periodic {
            for j in 0..self.ny {
                for i in 0..self.nx {
                    if liquid[self.cell_index(i, j, 0)]
                        || liquid[self.cell_index(i, j, self.nz - 1)]
                    {
                        w[self.w_index(i, j, self.nz)] = w[self.w_index(i, j, 0)];
                    }
                }
            }
        }
    }

    // Cell across the low face of `pos` along `axis`, if that face is interior
    // or periodic. Wall boundary faces have no neighbour.
    fn masked_low_neighbour(&self, pos: [usize; 3], axis: usize) -> Option<usize> {
        let n = [self.nx, self.ny, self.nz][axis];
        let mut other = pos;
        if pos[axis] > 0 {
            other[axis] = pos[axis] - 1;
        } else if self.axes[axis] == Axis::Periodic {
            other[axis] = n - 1;
        } else {
            return None;
        }
        Some(self.cell_index(other[0], other[1], other[2]))
    }

    // Cell across the high face of `pos` along `axis`, if any.
    fn masked_high_neighbour(&self, pos: [usize; 3], axis: usize) -> Option<usize> {
        let n = [self.nx, self.ny, self.nz][axis];
        let mut other = pos;
        if pos[axis] + 1 < n {
            other[axis] = pos[axis] + 1;
        } else if self.axes[axis] == Axis::Periodic {
            other[axis] = 0;
        } else {
            return None;
        }
        Some(self.cell_index(other[0], other[1], other[2]))
    }

    // (A x)_c = (1/h^2) sum over existing faces of (x_c - x_n), with x_gas = 0.
    fn masked_operator(&self, x: &[f64], liquid: &[bool], out: &mut [f64]) {
        let inv = 1.0 / (self.h * self.h);
        for k in 0..self.nz {
            for j in 0..self.ny {
                for i in 0..self.nx {
                    let pos = [i, j, k];
                    let c = self.cell_index(i, j, k);
                    if !liquid[c] {
                        out[c] = 0.0;
                        continue;
                    }
                    let mut sum = 0.0;
                    for axis in 0..3 {
                        for neighbour in [
                            self.masked_low_neighbour(pos, axis),
                            self.masked_high_neighbour(pos, axis),
                        ]
                        .into_iter()
                        .flatten()
                        {
                            let other = if liquid[neighbour] { x[neighbour] } else { 0.0 };
                            sum += x[c] - other;
                        }
                    }
                    out[c] = sum * inv;
                }
            }
        }
    }
}
