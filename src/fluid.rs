//! Two-dimensional incompressible flow on a staggered (MAC) grid, `no_std`.
//!
//! Units are SI and every quantity is `f64`: lengths in m, times in s, velocities
//! in m/s, mass in kg, forces in N. Dye is an areal concentration in kg/m², so the
//! dissolved mass of the grid is `Σ dye · h²` in kg. The projection solves for
//! step-integrated kinematic pressure (m²/s): its gradient is the velocity
//! correction (m/s).
//!
//! Staggered layout (index space, x fastest):
//! - `u(i, j)`, `0 ≤ i ≤ nx`, `0 ≤ j < ny`: the x-face at the left of cell `(i, j)`,
//!   physically at `(i·h, (j+½)·h)`. Storage is `(nx+1)·ny`: a periodic x-axis keeps
//!   `u(nx, j) = u(0, j)` as a mirror, and `u(nx, j)` is the right face of the last cell.
//! - `v(i, j)`, `0 ≤ i < nx`, `0 ≤ j ≤ ny`: the y-face below cell `(i, j)`, physically
//!   at `((i+½)·h, j·h)`. Storage is `nx·(ny+1)`, with the same mirror rule along y.
//! - `dye(i, j)`: cell-centred, at `((i+½)·h, (j+½)·h)`. Storage is `nx·ny`.
//!
//! Boundary conditions, per axis:
//! - [`Edge::Periodic`]: the axis wraps. Faces `0` and `nx` are the same face.
//! - [`Edge::Wall`]: the normal velocity on the two boundary faces is exactly zero and
//!   is never changed. Tangential velocity is free-slip (ghost values are clamped to
//!   the nearest interior node), and no dye crosses a wall.
//!
//! One [`Grid::step`] advects the velocity semi-Lagrangian (bilinear back-trace,
//! first order, not conservative and numerically diffusive), projects it onto the
//! divergence-free space with a conjugate-gradient solve of the 5-point Laplacian
//! that matches the boundary conditions, then advects the dye with conservative
//! donor-cell fluxes. Dye mass is conserved to rounding and dye stays nonnegative
//! for nonnegative input while the step's CFL number `dt·(max|u| + max|v|)/h` is at
//! most one.
//!
//! The step is atomic: candidate fields live in a caller-provided workspace and are
//! copied back only after every check (finite values, CFL, projection convergence)
//! passes. An error leaves all three fields unchanged.
//!
//! Not modelled: viscosity, turbulence, free surfaces, compressibility, 3D flow,
//! and any coupling to rigid bodies. [`aerodynamic_force`] evaluates a force from
//! caller-supplied coefficients; it does not feed that force back into the grid.

/// Minimum cells per axis (periodic wrapping needs three distinct neighbours).
pub const MIN_CELLS: usize = 3;
/// Maximum cells per axis, which bounds the workspace allocated by the host.
pub const MAX_CELLS: usize = 4096;
/// Maximum spacing in metres.
pub const MAX_SPACING: f64 = 10_000.0;
/// Upper bound on the CFL number accepted by [`StepOptions`].
pub const MAX_CFL: f64 = 1.0;
/// Upper bound on the projection iteration budget.
pub const MAX_ITERATIONS: u32 = 100_000;
/// Default residual tolerance for the pressure solve, in 1/s (RMS divergence).
pub const DEFAULT_TOLERANCE: f64 = 1.0e-8;
/// Default conjugate-gradient iteration budget.
pub const DEFAULT_MAX_ITERATIONS: u32 = 500;

/// Boundary behaviour of one axis.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Edge {
    /// The axis wraps around.
    Periodic,
    /// Solid no-penetration walls at both ends of the axis.
    Wall,
}

/// Failures reported by this module. Every failing call leaves its state unchanged.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum FluidError {
    /// Dimensions outside `[MIN_CELLS, MAX_CELLS]` or spacing outside `(0, MAX_SPACING]`.
    InvalidGrid,
    /// Time step negative or not finite.
    InvalidTimeStep,
    /// Tolerance, iteration budget or CFL limit outside its documented range.
    InvalidOptions,
    /// A scalar input (for example an aerodynamic coefficient) is invalid.
    InvalidInput(&'static str),
    /// A slice has the wrong length for this grid.
    InvalidLength {
        field: &'static str,
        expected: usize,
        found: usize,
    },
    /// A value is NaN or infinite.
    NonFinite(&'static str),
    /// A wall-normal velocity is nonzero, or a periodic mirror face disagrees with its twin.
    BoundaryViolation,
    /// The CFL number `dt·(max|u| + max|v|)/h` exceeds the configured limit.
    CflExceeded { cfl: f64 },
    /// The pressure solve did not reach the tolerance within its iteration budget.
    NotConverged { iterations: u32, residual: f64 },
}

/// Controls for one step.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct StepOptions {
    /// Target RMS divergence of the pressure solve, in 1/s. Must be positive.
    pub tolerance: f64,
    /// Conjugate-gradient iteration budget, in `1..=MAX_ITERATIONS`.
    pub max_iterations: u32,
    /// CFL limit in `(0, MAX_CFL]`. Above one, donor-cell nonnegativity is not guaranteed.
    pub max_cfl: f64,
}

impl Default for StepOptions {
    fn default() -> Self {
        Self {
            tolerance: DEFAULT_TOLERANCE,
            max_iterations: DEFAULT_MAX_ITERATIONS,
            max_cfl: MAX_CFL,
        }
    }
}

impl StepOptions {
    fn validate(&self) -> Result<(), FluidError> {
        // Written so that NaN fails every comparison.
        let ok = self.tolerance.is_finite()
            && self.tolerance > 0.0
            && self.max_iterations >= 1
            && self.max_iterations <= MAX_ITERATIONS
            && self.max_cfl > 0.0
            && self.max_cfl <= MAX_CFL;
        if ok {
            Ok(())
        } else {
            Err(FluidError::InvalidOptions)
        }
    }
}

/// Diagnostics of a successful step.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct StepReport {
    /// Conjugate-gradient iterations used by the pressure solve.
    pub iterations: u32,
    /// Measured RMS divergence of the final velocity, in 1/s.
    pub divergence_rms: f64,
    /// CFL number of the step, dimensionless.
    pub cfl: f64,
}

/// Mutable views of one grid's fields. Lengths are fixed by [`Grid`].
pub struct Fields<'a> {
    pub u: &'a mut [f64],
    pub v: &'a mut [f64],
    pub dye: &'a mut [f64],
}

/// A uniform staggered grid. Copy it freely; it holds no field data.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Grid {
    nx: usize,
    ny: usize,
    h: f64,
    edge_x: Edge,
    edge_y: Edge,
}

#[derive(Clone, Copy)]
struct Lattice {
    stride: usize,
    cols: usize,
    rows: usize,
    wrap_x: bool,
    wrap_y: bool,
}

impl Grid {
    /// Build a grid of `nx × ny` cells of side `spacing` metres.
    pub fn new(
        nx: usize,
        ny: usize,
        spacing: f64,
        edge_x: Edge,
        edge_y: Edge,
    ) -> Result<Self, FluidError> {
        let dims = (MIN_CELLS..=MAX_CELLS).contains(&nx) && (MIN_CELLS..=MAX_CELLS).contains(&ny);
        let h_ok = spacing.is_finite() && spacing > 0.0 && spacing <= MAX_SPACING;
        if !(dims && h_ok) {
            return Err(FluidError::InvalidGrid);
        }
        Ok(Self {
            nx,
            ny,
            h: spacing,
            edge_x,
            edge_y,
        })
    }

    /// Cells along x.
    pub fn cells_x(&self) -> usize {
        self.nx
    }

    /// Cells along y.
    pub fn cells_y(&self) -> usize {
        self.ny
    }

    /// Cell side in metres.
    pub fn spacing(&self) -> f64 {
        self.h
    }

    /// Boundary behaviour `(x, y)`.
    pub fn edges(&self) -> (Edge, Edge) {
        (self.edge_x, self.edge_y)
    }

    /// Number of cells.
    pub fn cell_count(&self) -> usize {
        self.nx * self.ny
    }

    /// Length of `u` (`(nx+1)·ny`).
    pub fn u_len(&self) -> usize {
        (self.nx + 1) * self.ny
    }

    /// Length of `v` (`nx·(ny+1)`).
    pub fn v_len(&self) -> usize {
        self.nx * (self.ny + 1)
    }

    /// Length of the workspace that [`Grid::step`] requires.
    pub fn workspace_len(&self) -> usize {
        self.u_len() + self.v_len() + 5 * self.cell_count()
    }

    /// Storage index of cell `(i, j)`, also the index of `dye` and `v`'s column.
    pub fn cell_index(&self, i: usize, j: usize) -> usize {
        j * self.nx + i
    }

    /// Storage index of x-face `(i, j)`.
    pub fn u_index(&self, i: usize, j: usize) -> usize {
        j * (self.nx + 1) + i
    }

    /// Storage index of y-face `(i, j)`.
    pub fn v_index(&self, i: usize, j: usize) -> usize {
        j * self.nx + i
    }

    /// Dissolved mass in kg: `Σ dye · h²`.
    pub fn dye_mass(&self, dye: &[f64]) -> f64 {
        dye.iter().fold(0.0, |acc, c| acc + c) * self.h * self.h
    }

    /// RMS of the discrete divergence `(du/dx + dv/dy)` over the cells, in 1/s.
    pub fn divergence_rms(&self, u: &[f64], v: &[f64]) -> f64 {
        let mut sum = 0.0;
        for j in 0..self.ny {
            for i in 0..self.nx {
                let d = self.divergence(u, v, i, j);
                sum += d * d;
            }
        }
        sqrt(sum / self.cell_count() as f64)
    }

    /// Project `(u, v)` onto the divergence-free space in place and return the
    /// number of conjugate-gradient iterations. `scratch` needs `4·cell_count()`
    /// entries. Fails with [`FluidError::NotConverged`] if the residual stays above
    /// `options.tolerance` within `options.max_iterations`; the fields are then
    /// partially updated, so use [`Grid::step`] for an atomic update.
    pub fn project(
        &self,
        u: &mut [f64],
        v: &mut [f64],
        scratch: &mut [f64],
        options: StepOptions,
    ) -> Result<u32, FluidError> {
        options.validate()?;
        self.check_velocity(u, v)?;
        let nc = self.cell_count();
        if scratch.len() != 4 * nc {
            return Err(FluidError::InvalidLength {
                field: "scratch",
                expected: 4 * nc,
                found: scratch.len(),
            });
        }
        let (p, rest) = scratch.split_at_mut(nc);
        let (r, rest) = rest.split_at_mut(nc);
        let (d, q) = rest.split_at_mut(nc);

        // Solve  A p = -div(u*)  with A = -∇² (positive semidefinite).
        for j in 0..self.ny {
            for i in 0..self.nx {
                r[self.cell_index(i, j)] = -self.divergence(u, v, i, j);
            }
        }
        p.fill(0.0);
        d.copy_from_slice(r);
        let mut rr = dot(r, r);
        let target = options.tolerance * options.tolerance * nc as f64;
        let inv_h2 = 1.0 / (self.h * self.h);
        let mut iterations = 0u32;
        while rr > target && iterations < options.max_iterations {
            self.apply_neg_laplacian(d, q, inv_h2);
            let dq = dot(d, q);
            if dq.is_nan() || dq <= 0.0 {
                break;
            }
            let a = rr / dq;
            for k in 0..nc {
                p[k] += a * d[k];
                r[k] -= a * q[k];
            }
            let next = dot(r, r);
            let b = next / rr;
            for k in 0..nc {
                d[k] = r[k] + b * d[k];
            }
            rr = next;
            iterations += 1;
        }
        if rr.is_nan() || rr > target {
            return Err(FluidError::NotConverged {
                iterations,
                residual: sqrt(rr / nc as f64),
            });
        }

        // u ← u − ∇p on the faces that carry a free normal velocity.
        let inv_h = self.h;
        let periodic_x = self.edge_x == Edge::Periodic;
        let periodic_y = self.edge_y == Edge::Periodic;
        let x_first = if periodic_x { 0 } else { 1 };
        for j in 0..self.ny {
            for i in x_first..self.nx {
                let right = self.cell_index(i, j);
                let left = self.cell_index((i + self.nx - 1) % self.nx, j);
                u[self.u_index(i, j)] -= (p[right] - p[left]) / inv_h;
            }
        }
        let y_first = if periodic_y { 0 } else { 1 };
        for j in y_first..self.ny {
            for i in 0..self.nx {
                let top = self.cell_index(i, j);
                let below = self.cell_index(i, (j + self.ny - 1) % self.ny);
                v[self.v_index(i, j)] -= (p[top] - p[below]) / inv_h;
            }
        }
        self.impose_boundaries(u, v);
        Ok(iterations)
    }

    /// Advance the fields by `dt` seconds. `workspace` needs
    /// [`Grid::workspace_len`] entries and is scratch only.
    pub fn step(
        &self,
        fields: Fields<'_>,
        workspace: &mut [f64],
        dt: f64,
        options: StepOptions,
    ) -> Result<StepReport, FluidError> {
        options.validate()?;
        if !(dt.is_finite() && dt >= 0.0) {
            return Err(FluidError::InvalidTimeStep);
        }
        let Fields { u, v, dye } = fields;
        self.check_velocity(u, v)?;
        self.check_scalar(dye)?;
        if workspace.len() != self.workspace_len() {
            return Err(FluidError::InvalidLength {
                field: "workspace",
                expected: self.workspace_len(),
                found: workspace.len(),
            });
        }
        let (nu, rest) = workspace.split_at_mut(self.u_len());
        let (nv, rest) = rest.split_at_mut(self.v_len());
        let (nd, scratch) = rest.split_at_mut(self.cell_count());

        self.advect_velocity(u, v, dt, nu, nv);
        let iterations = self.project(nu, nv, scratch, options)?;
        check_finite(nu, "u")?;
        check_finite(nv, "v")?;
        let cfl = dt * (max_abs(nu) + max_abs(nv)) / self.h;
        if cfl.is_nan() || cfl > options.max_cfl {
            return Err(FluidError::CflExceeded { cfl });
        }
        nd.copy_from_slice(dye);
        self.advect_dye(dye, nu, nv, dt, nd);
        let divergence_rms = self.divergence_rms(nu, nv);

        // Commit only after every check has passed.
        u.copy_from_slice(nu);
        v.copy_from_slice(nv);
        dye.copy_from_slice(nd);
        Ok(StepReport {
            iterations,
            divergence_rms,
            cfl,
        })
    }

    fn check_velocity(&self, u: &[f64], v: &[f64]) -> Result<(), FluidError> {
        check_len("u", u.len(), self.u_len())?;
        check_len("v", v.len(), self.v_len())?;
        check_finite(u, "u")?;
        check_finite(v, "v")?;
        let (nx, ny) = (self.nx, self.ny);
        if self.edge_x == Edge::Periodic {
            for j in 0..ny {
                if u[self.u_index(nx, j)] != u[self.u_index(0, j)] {
                    return Err(FluidError::BoundaryViolation);
                }
            }
        } else {
            for j in 0..ny {
                if u[self.u_index(0, j)] != 0.0 || u[self.u_index(nx, j)] != 0.0 {
                    return Err(FluidError::BoundaryViolation);
                }
            }
        }
        if self.edge_y == Edge::Periodic {
            for i in 0..nx {
                if v[self.v_index(i, ny)] != v[self.v_index(i, 0)] {
                    return Err(FluidError::BoundaryViolation);
                }
            }
        } else {
            for i in 0..nx {
                if v[self.v_index(i, 0)] != 0.0 || v[self.v_index(i, ny)] != 0.0 {
                    return Err(FluidError::BoundaryViolation);
                }
            }
        }
        Ok(())
    }

    fn check_scalar(&self, dye: &[f64]) -> Result<(), FluidError> {
        check_len("dye", dye.len(), self.cell_count())?;
        check_finite(dye, "dye")
    }

    fn divergence(&self, u: &[f64], v: &[f64], i: usize, j: usize) -> f64 {
        let du = u[self.u_index(i + 1, j)] - u[self.u_index(i, j)];
        let dv = v[self.v_index(i, j + 1)] - v[self.v_index(i, j)];
        (du + dv) / self.h
    }

    /// Restore the periodic mirror faces and zero the wall-normal faces.
    fn impose_boundaries(&self, u: &mut [f64], v: &mut [f64]) {
        let (nx, ny) = (self.nx, self.ny);
        if self.edge_x == Edge::Periodic {
            for j in 0..ny {
                u[self.u_index(nx, j)] = u[self.u_index(0, j)];
            }
        } else {
            for j in 0..ny {
                u[self.u_index(0, j)] = 0.0;
                u[self.u_index(nx, j)] = 0.0;
            }
        }
        if self.edge_y == Edge::Periodic {
            for i in 0..nx {
                v[self.v_index(i, ny)] = v[self.v_index(i, 0)];
            }
        } else {
            for i in 0..nx {
                v[self.v_index(i, 0)] = 0.0;
                v[self.v_index(i, ny)] = 0.0;
            }
        }
    }

    fn lattice_u(&self) -> Lattice {
        let periodic = self.edge_x == Edge::Periodic;
        Lattice {
            stride: self.nx + 1,
            cols: if periodic { self.nx } else { self.nx + 1 },
            rows: self.ny,
            wrap_x: periodic,
            wrap_y: self.edge_y == Edge::Periodic,
        }
    }

    fn lattice_v(&self) -> Lattice {
        let periodic = self.edge_y == Edge::Periodic;
        Lattice {
            stride: self.nx,
            cols: self.nx,
            rows: if periodic { self.ny } else { self.ny + 1 },
            wrap_x: self.edge_x == Edge::Periodic,
            wrap_y: periodic,
        }
    }

    /// Semi-Lagrangian back-trace of both face components, in index space.
    fn advect_velocity(&self, u: &[f64], v: &[f64], dt: f64, nu: &mut [f64], nv: &mut [f64]) {
        let s = dt / self.h;
        let (lu, lv) = (self.lattice_u(), self.lattice_v());
        for j in 0..self.ny {
            for i in 0..=self.nx {
                let (x, y) = (i as f64, j as f64);
                let ux = u[self.u_index(i, j)];
                let uy = bilinear(v, lv, x - 0.5, y + 0.5);
                nu[self.u_index(i, j)] = bilinear(u, lu, x - s * ux, y - s * uy);
            }
        }
        for j in 0..=self.ny {
            for i in 0..self.nx {
                let (x, y) = (i as f64, j as f64);
                let vx = bilinear(u, lu, x + 0.5, y - 0.5);
                let vy = v[self.v_index(i, j)];
                nv[self.v_index(i, j)] = bilinear(v, lv, x - s * vx, y - s * vy);
            }
        }
        self.impose_boundaries(nu, nv);
    }

    /// Conservative donor-cell dye update. `out` must hold the old dye on entry.
    fn advect_dye(&self, old: &[f64], u: &[f64], v: &[f64], dt: f64, out: &mut [f64]) {
        let s = dt / self.h;
        let periodic_x = self.edge_x == Edge::Periodic;
        let periodic_y = self.edge_y == Edge::Periodic;
        let x_first = if periodic_x { 0 } else { 1 };
        for j in 0..self.ny {
            for i in x_first..self.nx {
                let right = self.cell_index(i, j);
                let left = self.cell_index((i + self.nx - 1) % self.nx, j);
                let f = u[self.u_index(i, j)];
                let flux = s * f * if f >= 0.0 { old[left] } else { old[right] };
                out[left] -= flux;
                out[right] += flux;
            }
        }
        let y_first = if periodic_y { 0 } else { 1 };
        for j in y_first..self.ny {
            for i in 0..self.nx {
                let top = self.cell_index(i, j);
                let below = self.cell_index(i, (j + self.ny - 1) % self.ny);
                let f = v[self.v_index(i, j)];
                let flux = s * f * if f >= 0.0 { old[below] } else { old[top] };
                out[below] -= flux;
                out[top] += flux;
            }
        }
    }

    /// `out = A x` with `A = -∇²` on cells. Missing wall neighbours are dropped,
    /// which imposes the zero-normal-gradient condition of the pressure.
    fn apply_neg_laplacian(&self, x: &[f64], out: &mut [f64], inv_h2: f64) {
        for j in 0..self.ny {
            for i in 0..self.nx {
                let (xl, xr) = self.neighbours_x(i);
                let (yd, yu) = self.neighbours_y(j);
                let mut count = 0usize;
                let mut sum = 0.0;
                for n in [
                    xl.map(|l| self.cell_index(l, j)),
                    xr.map(|r| self.cell_index(r, j)),
                    yd.map(|d| self.cell_index(i, d)),
                    yu.map(|u| self.cell_index(i, u)),
                ]
                .into_iter()
                .flatten()
                {
                    count += 1;
                    sum += x[n];
                }
                let c = self.cell_index(i, j);
                out[c] = (count as f64 * x[c] - sum) * inv_h2;
            }
        }
    }

    fn neighbours_x(&self, i: usize) -> (Option<usize>, Option<usize>) {
        match self.edge_x {
            Edge::Periodic => (Some((i + self.nx - 1) % self.nx), Some((i + 1) % self.nx)),
            Edge::Wall => (i.checked_sub(1), (i + 1 < self.nx).then_some(i + 1)),
        }
    }

    fn neighbours_y(&self, j: usize) -> (Option<usize>, Option<usize>) {
        match self.edge_y {
            Edge::Periodic => (Some((j + self.ny - 1) % self.ny), Some((j + 1) % self.ny)),
            Edge::Wall => (j.checked_sub(1), (j + 1 < self.ny).then_some(j + 1)),
        }
    }
}

/// Force on a body from its relative air velocity, in newtons.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Aerodynamics {
    /// Air velocity in the lab frame, m/s.
    pub air_velocity: [f64; 2],
    /// Body velocity in the lab frame, m/s.
    pub body_velocity: [f64; 2],
    /// Air density, kg/m³.
    pub density: f64,
    /// Reference area, m².
    pub area: f64,
    /// Drag coefficient along the relative flow, dimensionless.
    pub drag_coefficient: f64,
    /// Lift coefficient, positive for a 90° counter-clockwise rotation of the relative flow.
    pub lift_coefficient: f64,
}

/// `F = q·S·(Cd·v̂ + Cl·n̂)` with `q = ½ρ|v|²`, `v = v_air − v_body`, `v̂ = v/|v|`,
/// and `n̂` the counter-clockwise rotation of `v̂`. Zero relative speed gives zero
/// force. Coefficients are not fitted or limited by this function.
pub fn aerodynamic_force(input: &Aerodynamics) -> Result<[f64; 2], FluidError> {
    let velocities = input.air_velocity.iter().chain(input.body_velocity.iter());
    if !velocities.clone().all(|x| x.is_finite()) {
        return Err(FluidError::InvalidInput("velocity"));
    }
    if !(input.density.is_finite() && input.density >= 0.0) {
        return Err(FluidError::InvalidInput("density"));
    }
    if !(input.area.is_finite() && input.area >= 0.0) {
        return Err(FluidError::InvalidInput("area"));
    }
    if !(input.drag_coefficient.is_finite() && input.lift_coefficient.is_finite()) {
        return Err(FluidError::InvalidInput("coefficient"));
    }
    let vx = input.air_velocity[0] - input.body_velocity[0];
    let vy = input.air_velocity[1] - input.body_velocity[1];
    let speed = sqrt(vx * vx + vy * vy);
    if speed == 0.0 {
        return Ok([0.0, 0.0]);
    }
    let q = 0.5 * input.density * speed * speed;
    let (ux, uy) = (vx / speed, vy / speed);
    let scale = q * input.area;
    let fx = scale * (input.drag_coefficient * ux - input.lift_coefficient * uy);
    let fy = scale * (input.drag_coefficient * uy + input.lift_coefficient * ux);
    if fx.is_finite() && fy.is_finite() {
        Ok([fx, fy])
    } else {
        Err(FluidError::NonFinite("force"))
    }
}

fn check_len(field: &'static str, found: usize, expected: usize) -> Result<(), FluidError> {
    if found == expected {
        Ok(())
    } else {
        Err(FluidError::InvalidLength {
            field,
            expected,
            found,
        })
    }
}

fn check_finite(values: &[f64], field: &'static str) -> Result<(), FluidError> {
    if values.iter().all(|x| x.is_finite()) {
        Ok(())
    } else {
        Err(FluidError::NonFinite(field))
    }
}

fn dot(a: &[f64], b: &[f64]) -> f64 {
    a.iter().zip(b).fold(0.0, |acc, (x, y)| acc + x * y)
}

fn max_abs(values: &[f64]) -> f64 {
    values
        .iter()
        .fold(0.0, |m, x| if x.abs() > m { x.abs() } else { m })
}

/// Largest integer not above `x` (finite `x`; saturating beyond the i64 range).
fn floor_i64(x: f64) -> i64 {
    let t = x as i64;
    if (t as f64) > x {
        t.saturating_sub(1)
    } else {
        t
    }
}

fn node(count: usize, wrap: bool, k: i64) -> usize {
    if wrap {
        k.rem_euclid(count as i64) as usize
    } else {
        k.clamp(0, count as i64 - 1) as usize
    }
}

/// Bilinear sample at index-space coordinates `(x, y)`.
fn bilinear(buf: &[f64], l: Lattice, x: f64, y: f64) -> f64 {
    let i0 = floor_i64(x);
    let j0 = floor_i64(y);
    let fx = x - i0 as f64;
    let fy = y - j0 as f64;
    let a = node(l.cols, l.wrap_x, i0);
    let b = node(l.cols, l.wrap_x, i0.saturating_add(1));
    let c = node(l.rows, l.wrap_y, j0);
    let d = node(l.rows, l.wrap_y, j0.saturating_add(1));
    let v00 = buf[c * l.stride + a];
    let v10 = buf[c * l.stride + b];
    let v01 = buf[d * l.stride + a];
    let v11 = buf[d * l.stride + b];
    (1.0 - fy) * ((1.0 - fx) * v00 + fx * v10) + fy * ((1.0 - fx) * v01 + fx * v11)
}

/// Square root by Heron's iteration, for `core` only (no `f64::sqrt` in `no_std`).
/// Negative and NaN inputs return zero; callers validate their inputs.
pub(crate) fn sqrt(x: f64) -> f64 {
    if x.is_nan() || x <= 0.0 {
        return 0.0;
    }
    let mut g = if x > 1.0 { x } else { 1.0 };
    loop {
        let next = 0.5 * (g + x / g);
        if next.is_nan() || next >= g {
            break;
        }
        g = next;
    }
    g
}

#[cfg(test)]
mod tests {
    extern crate std;
    use super::*;
    use std::vec;
    use std::vec::Vec;

    struct Owned {
        u: Vec<f64>,
        v: Vec<f64>,
        dye: Vec<f64>,
        ws: Vec<f64>,
    }

    impl Owned {
        fn new(grid: &Grid) -> Self {
            Self {
                u: vec![0.0; grid.u_len()],
                v: vec![0.0; grid.v_len()],
                dye: vec![0.0; grid.cell_count()],
                ws: vec![0.0; grid.workspace_len()],
            }
        }
        fn step(
            &mut self,
            grid: &Grid,
            dt: f64,
            options: StepOptions,
        ) -> Result<StepReport, FluidError> {
            let fields = Fields {
                u: &mut self.u,
                v: &mut self.v,
                dye: &mut self.dye,
            };
            grid.step(fields, &mut self.ws, dt, options)
        }
    }

    fn near(a: f64, b: f64, tol: f64) {
        assert!((a - b).abs() <= tol, "{a} vs {b} (tol {tol})");
    }

    fn tight() -> StepOptions {
        StepOptions {
            tolerance: 1e-11,
            ..StepOptions::default()
        }
    }

    fn periodic(nx: usize, ny: usize, h: f64) -> Grid {
        Grid::new(nx, ny, h, Edge::Periodic, Edge::Periodic).unwrap()
    }

    /// Relative error of the periodic steady mode after t = 0.2 s on an n×n unit box.
    fn periodic_eigen_error(n: usize, dt: f64) -> f64 {
        let h = 1.0 / n as f64;
        let grid = periodic(n, n, h);
        let k = 2.0 * core::f64::consts::PI;
        let a = 0.1;
        let u_exact = |x: f64, y: f64| a * k * (k * x).sin() * (k * y).cos();
        let v_exact = |x: f64, y: f64| -a * k * (k * x).cos() * (k * y).sin();
        let mut s = Owned::new(&grid);
        for j in 0..n {
            for i in 0..n {
                s.u[grid.u_index(i, j)] = u_exact(i as f64 * h, (j as f64 + 0.5) * h);
                s.v[grid.v_index(i, j)] = v_exact((i as f64 + 0.5) * h, j as f64 * h);
            }
        }
        grid.impose_boundaries(&mut s.u, &mut s.v);
        for _ in 0..(0.2 / dt).round() as usize {
            s.step(&grid, dt, StepOptions::default()).unwrap();
        }
        let mut worst = 0.0f64;
        for j in 0..n {
            for i in 0..n {
                let eu =
                    (s.u[grid.u_index(i, j)] - u_exact(i as f64 * h, (j as f64 + 0.5) * h)).abs();
                let ev =
                    (s.v[grid.v_index(i, j)] - v_exact((i as f64 + 0.5) * h, j as f64 * h)).abs();
                worst = worst.max(eu).max(ev);
            }
        }
        worst / (a * k)
    }

    #[test]
    fn grid_rejects_invalid_geometry() {
        assert_eq!(
            Grid::new(2, 4, 1.0, Edge::Wall, Edge::Wall),
            Err(FluidError::InvalidGrid)
        );
        assert_eq!(
            Grid::new(4, 4, 0.0, Edge::Wall, Edge::Wall),
            Err(FluidError::InvalidGrid)
        );
        assert_eq!(
            Grid::new(4, 4, f64::NAN, Edge::Wall, Edge::Wall),
            Err(FluidError::InvalidGrid)
        );
        assert_eq!(
            Grid::new(4, 4, 1e5, Edge::Wall, Edge::Wall),
            Err(FluidError::InvalidGrid)
        );
        let g = periodic(12, 10, 0.5);
        assert_eq!(
            (g.u_len(), g.v_len(), g.cell_count()),
            (13 * 10, 12 * 11, 120)
        );
        assert_eq!(g.workspace_len(), 130 + 132 + 5 * 120);
    }

    #[test]
    fn invalid_steps_and_options_are_rejected_without_mutation() {
        let grid = periodic(6, 6, 1.0);
        let mut s = Owned::new(&grid);
        s.dye[3] = 1.0;
        let before = (s.u.clone(), s.v.clone(), s.dye.clone());
        assert_eq!(
            s.step(&grid, f64::NAN, StepOptions::default()),
            Err(FluidError::InvalidTimeStep)
        );
        assert_eq!(
            s.step(&grid, -1.0, StepOptions::default()),
            Err(FluidError::InvalidTimeStep)
        );
        let bad = [
            StepOptions {
                tolerance: 0.0,
                ..StepOptions::default()
            },
            StepOptions {
                max_iterations: 0,
                ..StepOptions::default()
            },
            StepOptions {
                max_cfl: 1.5,
                ..StepOptions::default()
            },
            StepOptions {
                max_cfl: f64::NAN,
                ..StepOptions::default()
            },
        ];
        for o in bad {
            assert_eq!(s.step(&grid, 0.1, o), Err(FluidError::InvalidOptions));
        }
        assert_eq!((s.u, s.v, s.dye), before);
    }

    #[test]
    fn wall_penetration_and_length_mismatch_are_rejected() {
        let grid = Grid::new(6, 6, 1.0, Edge::Wall, Edge::Periodic).unwrap();
        let mut s = Owned::new(&grid);
        s.u[grid.u_index(0, 2)] = 0.5;
        assert_eq!(
            s.step(&grid, 0.1, StepOptions::default()),
            Err(FluidError::BoundaryViolation)
        );
        let mut s = Owned::new(&grid);
        s.dye.pop();
        s.dye.push(f64::INFINITY);
        assert_eq!(
            s.step(&grid, 0.1, StepOptions::default()),
            Err(FluidError::NonFinite("dye"))
        );
        let mut s = Owned::new(&grid);
        s.ws.pop();
        assert!(matches!(
            s.step(&grid, 0.1, StepOptions::default()),
            Err(FluidError::InvalidLength {
                field: "workspace",
                ..
            })
        ));
    }

    /// Analytic: a periodic field `c + ∇_h p` projects to `c`, with `p` removed exactly.
    #[test]
    fn projection_removes_the_discrete_gradient_of_a_periodic_mode() {
        let (nx, ny, h) = (24usize, 16usize, 0.25);
        let grid = periodic(nx, ny, h);
        let p = |i: i64, j: i64| {
            let x = i.rem_euclid(nx as i64) as f64 / nx as f64;
            let y = j.rem_euclid(ny as i64) as f64 / ny as f64;
            (2.0 * core::f64::consts::PI * x).sin() * (2.0 * core::f64::consts::PI * y).cos()
        };
        let mut u = vec![0.0; grid.u_len()];
        let mut v = vec![0.0; grid.v_len()];
        for j in 0..ny {
            for i in 0..nx {
                u[grid.u_index(i, j)] =
                    1.25 + (p(i as i64, j as i64) - p(i as i64 - 1, j as i64)) / h;
                v[grid.v_index(i, j)] =
                    -0.3 + (p(i as i64, j as i64) - p(i as i64, j as i64 - 1)) / h;
            }
        }
        grid.impose_boundaries(&mut u, &mut v);
        let mut ws = vec![0.0; 4 * grid.cell_count()];
        let iters = grid
            .project(
                &mut u,
                &mut v,
                &mut ws,
                StepOptions {
                    tolerance: 1e-11,
                    ..StepOptions::default()
                },
            )
            .unwrap();
        assert!(iters > 0);
        assert!(grid.divergence_rms(&u, &v) < 1e-10);
        for j in 0..ny {
            for i in 0..nx {
                near(u[grid.u_index(i, j)], 1.25, 1e-9);
                near(v[grid.v_index(i, j)], -0.3, 1e-9);
            }
        }
    }

    #[test]
    fn projection_removes_divergence_and_keeps_walls_closed() {
        let grid = Grid::new(16, 12, 0.1, Edge::Wall, Edge::Wall).unwrap();
        let mut u = vec![0.0; grid.u_len()];
        let mut v = vec![0.0; grid.v_len()];
        for j in 0..grid.cells_y() {
            for i in 1..grid.cells_x() {
                u[grid.u_index(i, j)] = 1.0 + (i as f64).sin();
            }
        }
        let mut ws = vec![0.0; 4 * grid.cell_count()];
        assert!(grid.divergence_rms(&u, &v) > 1.0);
        grid.project(&mut u, &mut v, &mut ws, tight()).unwrap();
        assert!(grid.divergence_rms(&u, &v) < 1e-9);
        for j in 0..grid.cells_y() {
            assert_eq!(u[grid.u_index(0, j)], 0.0);
            assert_eq!(u[grid.u_index(grid.cells_x(), j)], 0.0);
        }
        for i in 0..grid.cells_x() {
            assert_eq!(v[grid.v_index(i, 0)], 0.0);
            assert_eq!(v[grid.v_index(i, grid.cells_y())], 0.0);
        }
    }

    #[test]
    fn unconverged_projection_reports_its_residual() {
        let grid = periodic(12, 12, 1.0);
        let mut u = vec![0.0; grid.u_len()];
        let mut v = vec![0.0; grid.v_len()];
        for j in 0..12 {
            for i in 0..12 {
                u[grid.u_index(i, j)] = ((i * 7 + j * 3) % 5) as f64;
            }
        }
        grid.impose_boundaries(&mut u, &mut v);
        let mut ws = vec![0.0; 4 * grid.cell_count()];
        let options = StepOptions {
            tolerance: 1e-12,
            max_iterations: 1,
            ..StepOptions::default()
        };
        match grid.project(&mut u, &mut v, &mut ws, options) {
            Err(FluidError::NotConverged {
                iterations,
                residual,
            }) => {
                assert_eq!(iterations, 1);
                assert!(residual > 1e-12);
            }
            other => panic!("expected NotConverged, got {other:?}"),
        }
    }

    #[test]
    fn uniform_flow_shifts_dye_exactly_and_conserves_mass() {
        let grid = periodic(32, 16, 1.0);
        let mut s = Owned::new(&grid);
        s.u.iter_mut().for_each(|x| *x = 1.0);
        for j in 0..16 {
            for i in 0..32 {
                s.dye[grid.cell_index(i, j)] =
                    1.0 + 0.5 * (2.0 * core::f64::consts::PI * i as f64 / 32.0).sin();
            }
        }
        let initial = s.dye.clone();
        let mass = grid.dye_mass(&initial);
        for _ in 0..10 {
            let report = s.step(&grid, 1.0, tight()).unwrap();
            assert!(report.divergence_rms < 1e-10);
            assert_eq!(report.cfl, 1.0);
            near(grid.dye_mass(&s.dye), mass, 1e-10 * mass);
        }
        for j in 0..16 {
            for i in 0..32 {
                near(
                    s.dye[grid.cell_index(i, j)],
                    initial[grid.cell_index((i + 32 - 10) % 32, j)],
                    1e-12,
                );
            }
        }
    }

    #[test]
    fn cfl_violation_is_rejected_without_mutation() {
        let grid = periodic(8, 8, 1.0);
        let mut s = Owned::new(&grid);
        s.u.iter_mut().for_each(|x| *x = 2.0);
        s.dye[5] = 1.0;
        let before = (s.u.clone(), s.v.clone(), s.dye.clone());
        match s.step(&grid, 1.0, StepOptions::default()) {
            Err(FluidError::CflExceeded { cfl }) => assert!(cfl > 1.0),
            other => panic!("expected CflExceeded, got {other:?}"),
        }
        assert_eq!((s.u, s.v, s.dye), before);
    }

    /// Analytic: ψ = a·sin(kx)·sin(ky) on a periodic unit box is a steady inviscid
    /// solution. The discrete scheme is not exact: bilinear semi-Lagrangian
    /// back-trace adds a numerical viscosity of order h·|u|, so the mode decays
    /// at a rate linear in h. This test pins that measured behaviour rather than
    /// claiming second-order accuracy: the error is independent of dt, falls with h,
    /// and stays under the documented bound.
    #[test]
    fn periodic_steady_eigenmode_decays_only_by_numerical_viscosity() {
        let e16 = periodic_eigen_error(16, 0.0025);
        let e32 = periodic_eigen_error(32, 0.0025);
        let e64 = periodic_eigen_error(64, 0.0025);
        let e32_coarse_dt = periodic_eigen_error(32, 0.01);
        std::println!(
            "periodic eigenmode err/(a·k): n16 {e16:e}, n32 {e32:e}, n64 {e64:e}, n32@dt0.01 {e32_coarse_dt:e}"
        );
        assert!(e32 < 0.08, "n=32 error {e32}");
        assert!(e64 < e32 && e32 < e16, "error must fall with resolution");
        // dt-independence: the same error at four times the step (a first-order-in-dt
        // splitting error would have quadrupled).
        assert!(
            (e32_coarse_dt - e32).abs() < 0.01,
            "dt sensitivity {e32_coarse_dt} vs {e32}"
        );
    }

    /// Analytic: ψ = a·sin(πx)·sin(πy) in a closed unit box is a steady inviscid
    /// solution with zero normal velocity on the walls.
    #[test]
    fn walled_steady_eigenmode_is_preserved_within_tolerance() {
        let n = 32usize;
        let h = 1.0 / n as f64;
        let grid = Grid::new(n, n, h, Edge::Wall, Edge::Wall).unwrap();
        let pi = core::f64::consts::PI;
        let a = 0.1;
        let mut s = Owned::new(&grid);
        // ψ_x = ∂ψ/∂x and ψ_y = ∂ψ/∂y for ψ = a·sin(πx)·sin(πy); u = ψ_y, v = −ψ_x.
        let psi_x = |x: f64, y: f64| a * pi * (pi * x).cos() * (pi * y).sin();
        let psi_y = |x: f64, y: f64| a * pi * (pi * x).sin() * (pi * y).cos();
        let u_exact = |x: f64, y: f64| psi_y(x, y);
        let v_exact = |x: f64, y: f64| -psi_x(x, y);
        for j in 0..n {
            for i in 0..=n {
                s.u[grid.u_index(i, j)] = u_exact(i as f64 * h, (j as f64 + 0.5) * h);
            }
        }
        for j in 0..=n {
            for i in 0..n {
                s.v[grid.v_index(i, j)] = v_exact((i as f64 + 0.5) * h, j as f64 * h);
            }
        }
        grid.impose_boundaries(&mut s.u, &mut s.v);
        let dt = 0.01;
        for _ in 0..20 {
            let r = s.step(&grid, dt, StepOptions::default()).unwrap();
            assert!(r.divergence_rms < 1e-7, "divergence {}", r.divergence_rms);
        }
        let mut worst = 0.0f64;
        for j in 0..n {
            for i in 1..n {
                let e =
                    (s.u[grid.u_index(i, j)] - u_exact(i as f64 * h, (j as f64 + 0.5) * h)).abs();
                worst = worst.max(e);
            }
        }
        for j in 1..n {
            for i in 0..n {
                let e =
                    (s.v[grid.v_index(i, j)] - v_exact((i as f64 + 0.5) * h, j as f64 * h)).abs();
                worst = worst.max(e);
            }
        }
        let relative = worst / (a * pi);
        std::println!("walled eigenmode: max error relative to a·π = {relative:e}");
        assert!(relative < 0.05, "relative error {relative}");
    }

    #[test]
    fn dye_mass_is_conserved_and_nonnegative_across_walls_and_periodic_axes() {
        // Walls in x, periodic in y. ψ = 0.2·sin(πx/Lx)·sin(2πy/Ly) vanishes on the
        // walls and is periodic in y, so u = ψ_y and v = −ψ_x are admissible.
        let grid = Grid::new(20, 18, 0.05, Edge::Wall, Edge::Periodic).unwrap();
        let mut s = Owned::new(&grid);
        let h = grid.spacing();
        let pi = core::f64::consts::PI;
        let (lx, ly) = (grid.cells_x() as f64 * h, grid.cells_y() as f64 * h);
        for j in 0..grid.cells_y() {
            for i in 0..=grid.cells_x() {
                let (x, y) = (i as f64 * h, (j as f64 + 0.5) * h);
                s.u[grid.u_index(i, j)] =
                    0.2 * (2.0 * pi / ly) * (pi * x / lx).sin() * (2.0 * pi * y / ly).cos();
            }
        }
        for j in 0..=grid.cells_y() {
            for i in 0..grid.cells_x() {
                let (x, y) = ((i as f64 + 0.5) * h, j as f64 * h);
                s.v[grid.v_index(i, j)] =
                    -0.2 * (pi / lx) * (pi * x / lx).cos() * (2.0 * pi * y / ly).sin();
            }
        }
        grid.impose_boundaries(&mut s.u, &mut s.v);
        for j in 0..grid.cells_y() {
            for i in 0..grid.cells_x() {
                s.dye[grid.cell_index(i, j)] = 1.0 + 0.5 * (i as f64 * h).sin().abs();
            }
        }
        let mass = grid.dye_mass(&s.dye);
        for _ in 0..40 {
            let report = s
                .step(
                    &grid,
                    0.005,
                    StepOptions {
                        tolerance: 1e-10,
                        ..StepOptions::default()
                    },
                )
                .unwrap();
            assert!(report.divergence_rms < 1e-9);
            near(grid.dye_mass(&s.dye), mass, 1e-10 * mass);
            assert!(s.dye.iter().all(|c| *c >= -1e-12));
        }
    }

    #[test]
    fn a_zero_velocity_field_does_not_move_dye() {
        let grid = periodic(5, 4, 0.3);
        let mut s = Owned::new(&grid);
        for (k, c) in s.dye.iter_mut().enumerate() {
            *c = k as f64;
        }
        let before = s.dye.clone();
        s.step(&grid, 0.5, StepOptions::default()).unwrap();
        assert_eq!(s.dye, before);
    }

    #[test]
    fn aerodynamic_force_matches_q_s_c_and_its_symmetries() {
        let base = Aerodynamics {
            air_velocity: [10.0, 0.0],
            body_velocity: [0.0, 0.0],
            density: 1.2,
            area: 2.0,
            drag_coefficient: 0.1,
            lift_coefficient: 0.5,
        };
        // q = ½·1.2·10² = 60 Pa; drag = q·S·Cd = 12 N along +x; lift = q·S·Cl = 60 N along +y.
        let f = aerodynamic_force(&base).unwrap();
        near(f[0], 12.0, 1e-12);
        near(f[1], 60.0, 1e-12);
        let reversed = aerodynamic_force(&Aerodynamics {
            air_velocity: [-10.0, 0.0],
            ..base
        })
        .unwrap();
        near(reversed[0], -12.0, 1e-12);
        near(reversed[1], -60.0, 1e-12);
        let comoving = aerodynamic_force(&Aerodynamics {
            body_velocity: [10.0, 0.0],
            ..base
        })
        .unwrap();
        assert_eq!(comoving, [0.0, 0.0]);
        let pure_drag = aerodynamic_force(&Aerodynamics {
            air_velocity: [0.0, 3.0],
            lift_coefficient: 0.0,
            ..base
        })
        .unwrap();
        near(pure_drag[0], 0.0, 1e-12);
        near(pure_drag[1], 0.5 * 1.2 * 9.0 * 2.0 * 0.1, 1e-12);
        assert_eq!(
            aerodynamic_force(&Aerodynamics {
                density: f64::NAN,
                ..base
            }),
            Err(FluidError::InvalidInput("density"))
        );
    }

    #[test]
    fn local_sqrt_agrees_with_std_on_a_wide_range() {
        for k in -30..=30 {
            let x = 10f64.powi(k) * 1.37;
            let got = sqrt(x);
            let want = x.sqrt();
            assert!(
                (got - want).abs() <= 4.0 * f64::EPSILON * want,
                "x={x}: {got} vs {want}"
            );
        }
        assert_eq!(sqrt(0.0), 0.0);
        assert_eq!(sqrt(-4.0), 0.0);
    }
}
