//! Experimental three-dimensional MAC pressure projection.
//!
//! This module is **not a fluid solver**: it only projects a given velocity
//! field on a periodic grid. It does not advect velocity or dye, model
//! viscosity or walls, or account for immersed solids or their forces.
//! Lengths are metres, velocity is m/s, and the projection potential is
//! kinematic pressure integrated over time (m²/s), not pressure in pascals.
//! All buffers are provided by the caller; no allocator is required.

use crate::fluid::{FluidError, MAX_CELLS, MAX_ITERATIONS, MAX_SPACING, MIN_CELLS, StepOptions};

/// Periodic, uniform three-dimensional MAC grid. X varies fastest in storage.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Grid {
    nx: usize,
    ny: usize,
    nz: usize,
    h: f64,
}

impl Grid {
    /// Constructs a periodic grid of cubic cells. Dimensions must fit in `usize`.
    pub fn new(nx: usize, ny: usize, nz: usize, h: f64) -> Result<Self, FluidError> {
        if ![nx, ny, nz]
            .iter()
            .all(|n| (MIN_CELLS..=MAX_CELLS).contains(n))
            || !(h.is_finite() && h > 0.0 && h <= MAX_SPACING)
            || nx
                .checked_add(1)
                .and_then(|n| n.checked_mul(ny))
                .and_then(|n| n.checked_mul(nz))
                .is_none()
            || ny
                .checked_add(1)
                .and_then(|n| n.checked_mul(nx))
                .and_then(|n| n.checked_mul(nz))
                .is_none()
            || nz
                .checked_add(1)
                .and_then(|n| n.checked_mul(nx))
                .and_then(|n| n.checked_mul(ny))
                .is_none()
            || nx
                .checked_mul(ny)
                .and_then(|n| n.checked_mul(nz))
                .and_then(|n| n.checked_mul(4))
                .is_none()
        {
            return Err(FluidError::InvalidGrid);
        }
        Ok(Self { nx, ny, nz, h })
    }

    /// Cell-centred scalar count.
    pub fn cell_count(&self) -> usize {
        self.nx * self.ny * self.nz
    }
    /// X-face field length, including the periodic mirror plane.
    pub fn u_len(&self) -> usize {
        (self.nx + 1) * self.ny * self.nz
    }
    /// Y-face field length, including the periodic mirror plane.
    pub fn v_len(&self) -> usize {
        self.nx * (self.ny + 1) * self.nz
    }
    /// Z-face field length, including the periodic mirror plane.
    pub fn w_len(&self) -> usize {
        self.nx * self.ny * (self.nz + 1)
    }
    /// Workspace entries required by [`Self::project`].
    pub fn workspace_len(&self) -> usize {
        4 * self.cell_count()
    }
    /// Cell scalar index.
    pub fn cell_index(&self, i: usize, j: usize, k: usize) -> usize {
        (k * self.ny + j) * self.nx + i
    }
    /// X-face index; `i=nx` mirrors `i=0`.
    pub fn u_index(&self, i: usize, j: usize, k: usize) -> usize {
        (k * self.ny + j) * (self.nx + 1) + i
    }
    /// Y-face index; `j=ny` mirrors `j=0`.
    pub fn v_index(&self, i: usize, j: usize, k: usize) -> usize {
        (k * (self.ny + 1) + j) * self.nx + i
    }
    /// Z-face index; `k=nz` mirrors `k=0`.
    pub fn w_index(&self, i: usize, j: usize, k: usize) -> usize {
        (k * self.ny + j) * self.nx + i
    }

    fn divergence(&self, u: &[f64], v: &[f64], w: &[f64], i: usize, j: usize, k: usize) -> f64 {
        (u[self.u_index(i + 1, j, k)] - u[self.u_index(i, j, k)] + v[self.v_index(i, j + 1, k)]
            - v[self.v_index(i, j, k)]
            + w[self.w_index(i, j, k + 1)]
            - w[self.w_index(i, j, k)])
            / self.h
    }

    /// RMS cell divergence in 1/s. Fields must have the documented lengths.
    pub fn divergence_rms(&self, u: &[f64], v: &[f64], w: &[f64]) -> f64 {
        let mut sum = 0.0;
        for k in 0..self.nz {
            for j in 0..self.ny {
                for i in 0..self.nx {
                    let d = self.divergence(u, v, w, i, j, k);
                    sum += d * d;
                }
            }
        }
        sqrt(sum / self.cell_count() as f64)
    }

    fn validate_fields(&self, u: &[f64], v: &[f64], w: &[f64]) -> Result<(), FluidError> {
        for (name, field, expected) in [
            ("u", u, self.u_len()),
            ("v", v, self.v_len()),
            ("w", w, self.w_len()),
        ] {
            if field.len() != expected {
                return Err(FluidError::InvalidLength {
                    field: name,
                    expected,
                    found: field.len(),
                });
            }
            if !field.iter().all(|x| x.is_finite()) {
                return Err(FluidError::NonFinite(name));
            }
        }
        for k in 0..self.nz {
            for j in 0..self.ny {
                if u[self.u_index(0, j, k)] != u[self.u_index(self.nx, j, k)] {
                    return Err(FluidError::BoundaryViolation);
                }
            }
        }
        for k in 0..self.nz {
            for i in 0..self.nx {
                if v[self.v_index(i, 0, k)] != v[self.v_index(i, self.ny, k)] {
                    return Err(FluidError::BoundaryViolation);
                }
            }
        }
        for j in 0..self.ny {
            for i in 0..self.nx {
                if w[self.w_index(i, j, 0)] != w[self.w_index(i, j, self.nz)] {
                    return Err(FluidError::BoundaryViolation);
                }
            }
        }
        Ok(())
    }

    /// Project periodic velocities by conjugate gradients; returns iteration count.
    ///
    /// Failure leaves all velocity fields unchanged. `options.tolerance` is RMS
    /// divergence in 1/s. `max_cfl` is validated but projection does not use it.
    pub fn project(
        &self,
        u: &mut [f64],
        v: &mut [f64],
        w: &mut [f64],
        scratch: &mut [f64],
        options: StepOptions,
    ) -> Result<u32, FluidError> {
        if !(options.tolerance.is_finite()
            && options.tolerance > 0.0
            && (1..=MAX_ITERATIONS).contains(&options.max_iterations)
            && options.max_cfl > 0.0
            && options.max_cfl <= 1.0)
        {
            return Err(FluidError::InvalidOptions);
        }
        self.validate_fields(u, v, w)?;
        if scratch.len() != self.workspace_len() {
            return Err(FluidError::InvalidLength {
                field: "scratch",
                expected: self.workspace_len(),
                found: scratch.len(),
            });
        }
        let n = self.cell_count();
        let (p, rest) = scratch.split_at_mut(n);
        let (r, rest) = rest.split_at_mut(n);
        let (d, q) = rest.split_at_mut(n);
        p.fill(0.0);
        for k in 0..self.nz {
            for j in 0..self.ny {
                for i in 0..self.nx {
                    r[self.cell_index(i, j, k)] = -self.divergence(u, v, w, i, j, k);
                }
            }
        }
        d.copy_from_slice(r);
        let mut rr = dot(r, r);
        let target = options.tolerance * options.tolerance * n as f64;
        let mut iterations = 0;
        while rr.is_finite() && rr > target && iterations < options.max_iterations {
            self.laplacian(d, q);
            let dq = dot(d, q);
            if !dq.is_finite() || dq <= 0.0 {
                break;
            }
            let a = rr / dq;
            for i in 0..n {
                p[i] += a * d[i];
                r[i] -= a * q[i];
            }
            let next = dot(r, r);
            let beta = next / rr;
            for i in 0..n {
                d[i] = r[i] + beta * d[i];
            }
            rr = next;
            iterations += 1;
        }
        if !rr.is_finite() || rr > target || !p.iter().all(|x| x.is_finite()) {
            return Err(FluidError::NotConverged {
                iterations,
                residual: sqrt(rr / n as f64),
            });
        }
        // Preflight arithmetic before mutating any field.
        for k in 0..self.nz {
            for j in 0..self.ny {
                for i in 0..self.nx {
                    let c = self.cell_index(i, j, k);
                    let dx =
                        (p[c] - p[self.cell_index((i + self.nx - 1) % self.nx, j, k)]) / self.h;
                    let dy =
                        (p[c] - p[self.cell_index(i, (j + self.ny - 1) % self.ny, k)]) / self.h;
                    let dz =
                        (p[c] - p[self.cell_index(i, j, (k + self.nz - 1) % self.nz)]) / self.h;
                    if !(u[self.u_index(i, j, k)] - dx).is_finite()
                        || !(v[self.v_index(i, j, k)] - dy).is_finite()
                        || !(w[self.w_index(i, j, k)] - dz).is_finite()
                    {
                        return Err(FluidError::NonFinite("projected velocity"));
                    }
                }
            }
        }
        for k in 0..self.nz {
            for j in 0..self.ny {
                for i in 0..self.nx {
                    let c = self.cell_index(i, j, k);
                    u[self.u_index(i, j, k)] -=
                        (p[c] - p[self.cell_index((i + self.nx - 1) % self.nx, j, k)]) / self.h;
                    v[self.v_index(i, j, k)] -=
                        (p[c] - p[self.cell_index(i, (j + self.ny - 1) % self.ny, k)]) / self.h;
                    w[self.w_index(i, j, k)] -=
                        (p[c] - p[self.cell_index(i, j, (k + self.nz - 1) % self.nz)]) / self.h;
                }
            }
        }
        for k in 0..self.nz {
            for j in 0..self.ny {
                u[self.u_index(self.nx, j, k)] = u[self.u_index(0, j, k)];
            }
        }
        for k in 0..self.nz {
            for i in 0..self.nx {
                v[self.v_index(i, self.ny, k)] = v[self.v_index(i, 0, k)];
            }
        }
        for j in 0..self.ny {
            for i in 0..self.nx {
                w[self.w_index(i, j, self.nz)] = w[self.w_index(i, j, 0)];
            }
        }
        Ok(iterations)
    }

    fn laplacian(&self, x: &[f64], out: &mut [f64]) {
        for k in 0..self.nz {
            for j in 0..self.ny {
                for i in 0..self.nx {
                    let c = self.cell_index(i, j, k);
                    let s = x[self.cell_index((i + self.nx - 1) % self.nx, j, k)]
                        + x[self.cell_index((i + 1) % self.nx, j, k)]
                        + x[self.cell_index(i, (j + self.ny - 1) % self.ny, k)]
                        + x[self.cell_index(i, (j + 1) % self.ny, k)]
                        + x[self.cell_index(i, j, (k + self.nz - 1) % self.nz)]
                        + x[self.cell_index(i, j, (k + 1) % self.nz)];
                    out[c] = (6.0 * x[c] - s) / (self.h * self.h);
                }
            }
        }
    }
}

fn dot(a: &[f64], b: &[f64]) -> f64 {
    a.iter().zip(b).map(|(x, y)| x * y).sum()
}
fn sqrt(x: f64) -> f64 {
    if x == 0.0 || !x.is_finite() {
        return x;
    }
    let mut t = if x >= 1.0 { x } else { 1.0 };
    for _ in 0..1100 {
        let next = 0.5 * (t + x / t);
        if next >= t {
            break;
        }
        t = next;
    }
    t
}
