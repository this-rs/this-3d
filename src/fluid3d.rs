//! Constant-density incompressible flow on a uniform staggered 3D MAC grid.
//!
//! [`Grid::step`] advances face momenta using shared MUSCL-minmod fluxes
//! (second-order TVD reconstruction, donor fallback near walls), explicit
//! centred viscous diffusion,
//! a uniform body acceleration and a pressure projection. Time integration and
//! splitting are first order. This is not a turbulence or free-surface model.
//! A separate [passive fraction transport](Grid::advect_fraction) reads prescribed
//! MAC velocities. [`Grid::step_with_fraction`] stages the physical step, corrects
//! its rounded face fluxes to exact local balance under an explicit velocity
//! correction budget, and transports a passive fraction on those same faces.
//! Neither path models interface pressure. A separate experimental
//! [`Grid::project_liquid_slab`] projects pressure on a frozen full-cell slab
//! only, or [`Grid::project_liquid_interface`] uses bounded prescribed subcell
//! distances. Both are pressure-only, without transport, F2 correction or interface
//! motion. Neither supplies cut-cell volumes or wet apertures. No compressibility.
//! The optional, experimental sphere
//! penalty supports a single prescribed or dynamic sphere in a periodic box.
//!
//! SI: lengths in metres, time in seconds, velocity in m/s, kinematic viscosity
//! in m²/s. The projection potential is kinematic pressure integrated over time
//! (m²/s), not pressure in pascals. All buffers are provided by the caller.

mod flux;
mod fraction;
mod liquid_interface;
mod liquid_mask;
mod liquid_pressure;
pub use flux::{FluxOptions, FluxReport};
pub use liquid_interface::LiquidInterface;
pub use liquid_pressure::{PressureFields, PressureOptions, PressureReport};
mod moving_sphere;
pub use moving_sphere::{CoupledPhysics, MovingSphere, SphereBody, SphereImpulse, SphereLoad};
mod sphere;
pub use sphere::FixedSphere;
mod transport;
pub use transport::{Fields, Physics};

use crate::fluid::{FluidError, MAX_CELLS, MAX_ITERATIONS, MAX_SPACING, MIN_CELLS, StepOptions};

/// Tangential velocity condition at a stationary, impermeable wall.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum Slip {
    /// Zero normal derivative of tangential velocity.
    Free,
    /// Zero wall velocity (odd reflection about the wall).
    NoSlip,
}

/// A periodic axis or two stationary walls with independent slip conditions.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum Axis {
    /// Opposite faces coincide.
    Periodic,
    /// Lower and upper walls; normal velocity is zero on both.
    Walls { low: Slip, high: Slip },
}

/// Uniform three-dimensional MAC grid. X varies fastest in storage.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Grid {
    nx: usize,
    ny: usize,
    nz: usize,
    h: f64,
    axes: [Axis; 3],
}

impl Grid {
    /// Constructs a periodic grid of cubic cells. Dimensions must fit in `usize`.
    pub fn new(nx: usize, ny: usize, nz: usize, h: f64) -> Result<Self, FluidError> {
        Self::with_boundaries(nx, ny, nz, h, [Axis::Periodic; 3])
    }

    /// Constructs a grid with boundary conditions ordered x, y, z.
    pub fn with_boundaries(
        nx: usize,
        ny: usize,
        nz: usize,
        h: f64,
        axes: [Axis; 3],
    ) -> Result<Self, FluidError> {
        let dimensions_ok = [nx, ny, nz]
            .iter()
            .all(|n| (MIN_CELLS..=MAX_CELLS).contains(n));
        let spacing_ok = h > 0.0 && h <= MAX_SPACING;
        // The atomic velocity+fraction step needs at most 13N entries:
        // two sets of faces (each <= 4N) plus five scalar vectors.
        let capacity = nx
            .checked_mul(ny)
            .and_then(|n| n.checked_mul(nz))
            .and_then(|n| n.checked_mul(13));
        if !dimensions_ok || !spacing_ok || capacity.is_none() {
            return Err(FluidError::InvalidGrid);
        }
        Ok(Self {
            nx,
            ny,
            nz,
            h,
            axes,
        })
    }

    /// Cell-centred scalar count.
    pub fn cell_count(&self) -> usize {
        self.nx * self.ny * self.nz
    }
    /// X-face field length, including both end planes.
    pub fn u_len(&self) -> usize {
        (self.nx + 1) * self.ny * self.nz
    }
    /// Y-face field length, including both end planes.
    pub fn v_len(&self) -> usize {
        self.nx * (self.ny + 1) * self.nz
    }
    /// Z-face field length, including both end planes.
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
    /// X-face index; `i=nx` mirrors `i=0` if periodic.
    pub fn u_index(&self, i: usize, j: usize, k: usize) -> usize {
        (k * self.ny + j) * (self.nx + 1) + i
    }
    /// Y-face index; `j=ny` mirrors `j=0` if periodic.
    pub fn v_index(&self, i: usize, j: usize, k: usize) -> usize {
        (k * (self.ny + 1) + j) * self.nx + i
    }
    /// Z-face index; `k=nz` mirrors `k=0` if periodic.
    pub fn w_index(&self, i: usize, j: usize, k: usize) -> usize {
        (k * self.ny + j) * self.nx + i
    }

    fn divergence(&self, u: &[f64], v: &[f64], w: &[f64], i: usize, j: usize, k: usize) -> f64 {
        let dx = u[self.u_index(i + 1, j, k)] - u[self.u_index(i, j, k)];
        let dy = v[self.v_index(i, j + 1, k)] - v[self.v_index(i, j, k)];
        let dz = w[self.w_index(i, j, k + 1)] - w[self.w_index(i, j, k)];
        (dx + dy + dz) / self.h
    }

    /// RMS cell divergence in 1/s. Fields must have the documented lengths.
    pub fn divergence_rms(&self, u: &[f64], v: &[f64], w: &[f64]) -> f64 {
        let mut rms = ScaledRms::default();
        for k in 0..self.nz {
            for j in 0..self.ny {
                for i in 0..self.nx {
                    rms.push(self.divergence(u, v, w, i, j, k));
                }
            }
        }
        rms.finish(self.cell_count())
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
                if !self.valid_endpoints(
                    0,
                    u[self.u_index(0, j, k)],
                    u[self.u_index(self.nx, j, k)],
                ) {
                    return Err(FluidError::BoundaryViolation);
                }
            }
        }
        for k in 0..self.nz {
            for i in 0..self.nx {
                if !self.valid_endpoints(
                    1,
                    v[self.v_index(i, 0, k)],
                    v[self.v_index(i, self.ny, k)],
                ) {
                    return Err(FluidError::BoundaryViolation);
                }
            }
        }
        for j in 0..self.ny {
            for i in 0..self.nx {
                if !self.valid_endpoints(
                    2,
                    w[self.w_index(i, j, 0)],
                    w[self.w_index(i, j, self.nz)],
                ) {
                    return Err(FluidError::BoundaryViolation);
                }
            }
        }
        Ok(())
    }

    fn valid_endpoints(&self, axis: usize, low: f64, high: f64) -> bool {
        match self.axes[axis] {
            Axis::Periodic => low == high,
            Axis::Walls { .. } => low == 0.0 && high == 0.0,
        }
    }

    // Cell-centred pressure: periodic wrap or homogeneous Neumann wall.
    fn adjacent_cell(&self, mut pos: [usize; 3], axis: usize, plus: bool) -> usize {
        let n = [self.nx, self.ny, self.nz][axis];
        let i = pos[axis];
        pos[axis] = match (plus, i, self.axes[axis]) {
            (false, 0, Axis::Periodic) => n - 1,
            (false, 0, _) => 0,
            (false, _, _) => i - 1,
            (true, _, _) if i + 1 < n => i + 1,
            (true, _, Axis::Periodic) => 0,
            _ => i,
        };
        self.cell_index(pos[0], pos[1], pos[2])
    }

    /// Project velocities by conjugate gradients; returns iteration count.
    ///
    /// Failure leaves all velocity fields unchanged. On success, the rounded
    /// output faces satisfy `options.tolerance` (RMS divergence in 1/s).
    /// Tolerances not attainable at floating-point precision may be rejected.
    /// `max_cfl` is validated but projection does not use it.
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
        // Reuse the three CG work vectors to stage the exact rounded,
        // unique faces. The recursive residual only stops the iteration;
        // it does not certify the divergence of these rounded velocities.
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
                        let prev = self.adjacent_cell(pos, axis, false);
                        let value = input[self.face_index(axis, pos)] - (p[c] - p[prev]) / self.h;
                        if !value.is_finite() {
                            return Err(FluidError::NonFinite("projected velocity"));
                        }
                        candidate[c] = value;
                    }
                }
            }
        }
        let mut measured = ScaledRms::default();
        for k in 0..self.nz {
            for j in 0..self.ny {
                for i in 0..self.nx {
                    let pos = [i, j, k];
                    let c = self.cell_index(i, j, k);
                    let difference = |axis: usize| {
                        let upper = if pos[axis] + 1 == [self.nx, self.ny, self.nz][axis]
                            && matches!(self.axes[axis], Axis::Walls { .. })
                        {
                            0.0
                        } else {
                            candidates[axis][self.adjacent_cell(pos, axis, true)]
                        };
                        upper - candidates[axis][c]
                    };
                    measured.push((difference(0) + difference(1) + difference(2)) / self.h);
                }
            }
        }
        let residual = measured.finish(n);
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
        self.copy_end_faces(u, v, w);
        Ok(iterations)
    }

    // Both endpoints are zero for walls; otherwise copy the periodic twin.
    fn copy_end_faces(&self, u: &mut [f64], v: &mut [f64], w: &mut [f64]) {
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
    }

    fn laplacian(&self, x: &[f64], out: &mut [f64]) {
        if self.axes == [Axis::Periodic; 3] {
            self.periodic_laplacian(x, out);
            return;
        }
        self.wall_aware_laplacian(x, out);
    }

    fn wall_aware_laplacian(&self, x: &[f64], out: &mut [f64]) {
        for k in 0..self.nz {
            for j in 0..self.ny {
                for i in 0..self.nx {
                    let c = self.cell_index(i, j, k);
                    let pos = [i, j, k];
                    let mut sum = 0.0;
                    for a in 0..3 {
                        for plus in [false, true] {
                            sum += x[c] - x[self.adjacent_cell(pos, a, plus)];
                        }
                    }
                    out[c] = sum / (self.h * self.h);
                }
            }
        }
    }

    // Same stencil and summation order as the general operator. Resolve y/z
    // wrap once per row and keep the x-interior sweep contiguous: the CG
    // operator dominates the cost of resolving a sphere on finer grids.
    fn periodic_laplacian(&self, x: &[f64], out: &mut [f64]) {
        let scale = self.h * self.h;
        let width = self.nx;
        let last = width - 1;
        let row = |j, k| {
            let start = self.cell_index(0, j, k);
            &x[start..start + width]
        };
        for k in 0..self.nz {
            let km = if k == 0 { self.nz - 1 } else { k - 1 };
            let kp = if k + 1 == self.nz { 0 } else { k + 1 };
            for j in 0..self.ny {
                let jm = if j == 0 { self.ny - 1 } else { j - 1 };
                let jp = if j + 1 == self.ny { 0 } else { j + 1 };
                let (xc, ym, yp, zm, zp) =
                    (row(j, k), row(jm, k), row(jp, k), row(j, km), row(j, kp));
                let at = |i, im, ip| {
                    let c = xc[i];
                    (0.0 + (c - xc[im])
                        + (c - xc[ip])
                        + (c - ym[i])
                        + (c - yp[i])
                        + (c - zm[i])
                        + (c - zp[i]))
                        / scale
                };
                let start = self.cell_index(0, j, k);
                let out = &mut out[start..start + width];
                out[0] = at(0, last, 1);
                for (i, dst) in out.iter_mut().enumerate().take(last).skip(1) {
                    *dst = at(i, i - 1, i + 1);
                }
                out[last] = at(last, last - 1, 0);
            }
        }
    }
}

/// Scale before squaring so a small nonzero divergence does not become zero,
/// and large finite values need not overflow just to compute their RMS.
#[derive(Default)]
struct ScaledRms {
    scale: f64,
    squares: f64,
}

impl ScaledRms {
    fn push(&mut self, value: f64) {
        let abs = value.abs();
        if !abs.is_finite() {
            self.scale = abs;
        } else if abs > self.scale {
            let ratio = self.scale / abs;
            self.squares = 1.0 + self.squares * ratio * ratio;
            self.scale = abs;
        } else if abs > 0.0 && self.scale.is_finite() {
            let ratio = abs / self.scale;
            self.squares += ratio * ratio;
        }
    }

    fn finish(self, count: usize) -> f64 {
        if self.scale == 0.0 || !self.scale.is_finite() {
            self.scale
        } else {
            self.scale * sqrt(self.squares / count as f64)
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn periodic_laplacian_matches_general_operator() {
        let grid = Grid::new(4, 5, 6, 0.13).unwrap();
        let mut x = [0.; 120];
        for (i, value) in x.iter_mut().enumerate() {
            *value = ((i * 13 + 7) % 31) as f64 / 11.;
        }
        let (mut expected, mut actual) = ([0.; 120], [0.; 120]);
        grid.wall_aware_laplacian(&x, &mut expected);
        grid.periodic_laplacian(&x, &mut actual);
        assert_eq!(expected.map(f64::to_bits), actual.map(f64::to_bits));
    }
}
