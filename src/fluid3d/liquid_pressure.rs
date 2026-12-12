//! Opt-in, frozen, full-cell liquid slab pressure projection (P0).
//!
//! Constant surface pressure only; no transport, interface update or F2 balance.
//! See `docs/liquid-pressure-3d.md` for the admitted geometry and numerical gates.

use super::{Axis, Grid, ScaledRms, sqrt};
use crate::fluid::{FluidError, MAX_ITERATIONS};

/// Separate public outputs. Inactive pressure/potential entries become +0.
/// `potential` is in m²/s relative to the report's constant pressure datum;
/// it is NOT absolute pressure or the historical projection's private scratch.
pub struct PressureFields<'a> {
    /// X velocities, including periodic twins (m/s).
    pub u: &'a mut [f64],
    /// Y velocities (m/s).
    pub v: &'a mut [f64],
    /// Z velocities, including periodic twins (m/s).
    pub w: &'a mut [f64],
    /// Liquid potential relative to `PressureReport::datum_pa` (m²/s).
    pub potential: &'a mut [f64],
    /// Rounded absolute liquid pressure (Pa); inactive entries are not gas pressure.
    pub pressure: &'a mut [f64],
}

/// Physical parameters and three distinct absolute stopping/publication gates.
#[derive(Clone, Copy, Debug)]
pub struct PressureOptions {
    /// Positive density (kg/m³), used only for the pressure conversion.
    pub density: f64,
    /// Positive time interval (s); the caller prepares the predictor once.
    pub dt: f64,
    /// Constant imposed surface pressure (Pa), ignored in the full-liquid gauge.
    pub surface_pressure: f64,
    /// Reference pressure (Pa); full-liquid pressure is mean-zero relative to it.
    pub reference_pressure: f64,
    /// Recomputed linear-system RMS target, in equivalent divergence (1/s).
    pub solver_tolerance: f64,
    /// Upper bound on RMS divergence of the actual rounded faces (1/s).
    pub rms_tolerance: f64,
    /// Upper bound on maximum absolute divergence of those faces (1/s).
    pub max_tolerance: f64,
    /// Fixed PCG work budget; a refusal never relaxes it.
    pub max_iterations: u32,
}

impl Default for PressureOptions {
    fn default() -> Self {
        Self {
            density: 1000.0,
            dt: 0.01,
            surface_pressure: 0.0,
            reference_pressure: 0.0,
            solver_tolerance: 1e-13,
            rms_tolerance: 1e-11,
            max_tolerance: 1e-10,
            max_iterations: 2000,
        }
    }
}

/// Diagnostics of this successful call, not a reusable transport certificate.
#[derive(Clone, Copy, Debug, Default)]
pub struct PressureReport {
    /// Number of active full liquid cells; zero means no liquid pressure.
    pub liquid_cells: usize,
    /// PCG iterations actually performed.
    pub iterations: u32,
    /// Constant datum for the returned relative potential and absolute pressure.
    pub datum_pa: f64,
    /// `dt*(datum_pa-reference_pressure)/density`; the total reference potential
    /// is represented by this constant PLUS the returned relative potential.
    pub datum_potential: f64,
    /// Recomputed b-Sq RMS divided by h² (1/s), not the recursive residual.
    pub algebraic_rms: f64,
    /// Conservative RMS enclosure of actual rounded six-face divergences (1/s).
    pub divergence_rms_upper: f64,
    /// Conservative Linf enclosure of those same divergences (1/s).
    pub divergence_max_upper: f64,
    /// Removed numerical mean of the full-liquid dimensionless RHS (m²/s).
    /// Physical compatibility is established from the paired faces/zero walls,
    /// not from a tolerance on a rounded sum of cell divergences.
    pub rhs_mean_removed: f64,
}

impl Grid {
    /// Exact f64 workspace count: all three staged face arrays + seven N arrays.
    /// Checked independently of other APIs' workspace formulas (also on wasm32).
    pub fn pressure_workspace_len(&self) -> Result<usize, FluidError> {
        self.u_len()
            .checked_add(self.v_len())
            .and_then(|n| n.checked_add(self.w_len()))
            .and_then(|n| {
                self.cell_count()
                    .checked_mul(7)
                    .and_then(|s| n.checked_add(s))
            })
            .ok_or(FluidError::InvalidGrid)
    }

    /// Projects a prescribed predictor on a frozen horizontal slab of `layers`
    /// full liquid cells, with one constant surface pressure at y=layers*h.
    ///
    /// Mixed slabs require periodic x/z and exterior y walls (either slip).
    /// Full liquid additionally permits periodic y. No other mask/geometry is
    /// accepted. Air-air faces remain bitwise unchanged. Periodic input twins
    /// must be bit-identical, including signed zeros; wall normals must be zero.
    /// On ANY error all five public arrays are bitwise unchanged, scratch unspecified.
    /// No predictor, gravity, F2, scalar transport or body coupling is performed.
    pub fn project_liquid_slab(
        &self,
        fields: PressureFields<'_>,
        layers: usize,
        scratch: &mut [f64],
        options: PressureOptions,
    ) -> Result<PressureReport, FluidError> {
        let PressureFields {
            u,
            v,
            w,
            potential,
            pressure,
        } = fields;
        let o = options;
        if !(o.density.is_finite()
            && o.density > 0.0
            && o.dt.is_finite()
            && o.dt > 0.0
            && o.surface_pressure.is_finite()
            && o.reference_pressure.is_finite()
            && o.solver_tolerance.is_finite()
            && o.solver_tolerance > 0.0
            && o.rms_tolerance.is_finite()
            && o.rms_tolerance > 0.0
            && o.max_tolerance.is_finite()
            && o.max_tolerance > 0.0
            && o.solver_tolerance <= o.rms_tolerance
            && (1..=MAX_ITERATIONS).contains(&o.max_iterations))
        {
            return Err(FluidError::InvalidOptions);
        }
        if layers > self.ny
            || self.axes[0] != Axis::Periodic
            || self.axes[2] != Axis::Periodic
            || (layers < self.ny && !matches!(self.axes[1], Axis::Walls { .. }))
        {
            return Err(FluidError::InvalidInput(
                "unsupported pressure slab geometry",
            ));
        }
        self.validate_fields(u, v, w)?;
        self.pressure_twins(u, v, w)?;
        let n = self.cell_count();
        for (name, len) in [("potential", potential.len()), ("pressure", pressure.len())] {
            if len != n {
                return Err(FluidError::InvalidLength {
                    field: name,
                    expected: n,
                    found: len,
                });
            }
        }
        let expected = self.pressure_workspace_len()?;
        if scratch.len() != expected {
            return Err(FluidError::InvalidLength {
                field: "pressure scratch",
                expected,
                found: scratch.len(),
            });
        }
        let mut report = PressureReport {
            liquid_cells: self.nx * layers * self.nz,
            ..PressureReport::default()
        };
        if layers == 0 {
            // No iteration, pressure conversion, or velocity writes, including -0.
            potential.fill(0.0);
            pressure.fill(0.0);
            return Ok(report);
        }
        let h2 = self.h * self.h;
        let h3 = h2 * self.h;
        if !h2.is_normal() || !h3.is_normal() || !(1.0 / h2).is_normal() {
            return Err(FluidError::InvalidInput("unrepresentable pressure metric"));
        }
        let anchored = layers < self.ny;
        report.datum_pa = if anchored {
            o.surface_pressure
        } else {
            o.reference_pressure
        };
        report.datum_potential = o.dt * (report.datum_pa - o.reference_pressure) / o.density;
        let pa_scale = o.density / o.dt;
        if !pa_scale.is_normal()
            || !report.datum_potential.is_finite()
            || (report.datum_pa != o.reference_pressure && report.datum_potential == 0.0)
        {
            return Err(FluidError::InvalidInput(
                "unrepresentable pressure conversion",
            ));
        }
        let (cu, rest) = scratch.split_at_mut(self.u_len());
        let (cv, rest) = rest.split_at_mut(self.v_len());
        let (cw, rest) = rest.split_at_mut(self.w_len());
        cu.copy_from_slice(u);
        cv.copy_from_slice(v);
        cw.copy_from_slice(w);
        let (q, rest) = rest.split_at_mut(n);
        let (b, rest) = rest.split_at_mut(n);
        let (r, rest) = rest.split_at_mut(n);
        let (z, rest) = rest.split_at_mut(n);
        let (d, rest) = rest.split_at_mut(n);
        let (ad, candidate_pressure) = rest.split_at_mut(n);
        let slab = Slab { grid: self, layers };
        let count = report.liquid_cells;
        let (q, b, r, z, d, ad) = (
            &mut q[..count],
            &mut b[..count],
            &mut r[..count],
            &mut z[..count],
            &mut d[..count],
            &mut ad[..count],
        );
        q.fill(0.0);
        let mut scale: f64 = 0.0;
        for k in 0..self.nz {
            for j in 0..layers {
                for i in 0..self.nx {
                    let sum = exact_sum(self.pressure_incidence(u, v, w, i, j, k))?;
                    let value = -self.h * sum.0;
                    if !value.is_finite() || (value == 0.0 && sum.1 != 0.0) {
                        return Err(FluidError::InvalidInput("unrepresentable pressure rhs"));
                    }
                    b[slab.index(i, j, k)] = value;
                    scale = scale.max(value.abs());
                }
            }
        }
        if scale > 0.0 {
            for x in b.iter_mut() {
                *x /= scale;
            }
            if !anchored {
                // The admitted graph is ONE connected closed component. Every
                // physical face has two opposite incidences and each wall is 0.
                // Only local formation/multiplication roundoff is removed here.
                report.rhs_mean_removed = remove_mean(b) * scale;
            }
            r.copy_from_slice(b);
            slab.precondition(r, z);
            d.copy_from_slice(z);
            let mut rz = dot(r, z);
            let target = o.solver_tolerance * h2 / scale;
            if !target.is_normal() {
                return Err(FluidError::InvalidInput("unrepresentable pressure target"));
            }
            loop {
                // True residual, independently recomputed; no success from a
                // recursive CG residual alone, or a squared norm underflow.
                slab.apply(q, ad);
                for c in 0..count {
                    r[c] = b[c] - ad[c];
                }
                report.algebraic_rms = rms(r) * scale / h2;
                if !report.algebraic_rms.is_finite() {
                    return Err(FluidError::NonFinite("pressure residual"));
                }
                if report.algebraic_rms <= o.solver_tolerance {
                    break;
                }
                if report.iterations == o.max_iterations {
                    return Err(FluidError::NotConverged {
                        iterations: report.iterations,
                        residual: report.algebraic_rms,
                    });
                }
                // A fixed restart interval bounds recursive drift. At a restart
                // use the actual residual and projected Jacobi, not an F2 field.
                if report.iterations > 0 && report.iterations.is_multiple_of(32) {
                    slab.precondition(r, z);
                    d.copy_from_slice(z);
                    rz = dot(r, z);
                }
                slab.apply(d, ad);
                let curvature = dot(d, ad);
                if !(rz.is_finite() && rz > 0.0 && curvature.is_finite() && curvature > 0.0) {
                    return Err(FluidError::NotConverged {
                        iterations: report.iterations,
                        residual: report.algebraic_rms,
                    });
                }
                let alpha = rz / curvature;
                for c in 0..count {
                    q[c] += alpha * d[c];
                    r[c] -= alpha * ad[c];
                }
                if !anchored {
                    remove_mean(q);
                    remove_mean(r);
                }
                slab.precondition(r, z);
                let next = dot(r, z);
                let beta = next / rz;
                for c in 0..count {
                    d[c] = z[c] + beta * d[c];
                }
                if !anchored {
                    remove_mean(d);
                }
                rz = next;
                report.iterations += 1;
            }
            for x in q.iter_mut() {
                let scaled = *x * scale;
                if *x != 0.0 && scaled == 0.0 {
                    return Err(FluidError::InvalidInput(
                        "unrepresentable pressure potential",
                    ));
                }
                *x = scaled;
            }
        }
        if !q.iter().all(|x| x.is_finite()) {
            return Err(FluidError::NonFinite("pressure potential"));
        }
        // Re-form the ORIGINAL (not mean-projected) RHS and recompute S*q.
        // This diagnostic therefore includes the reported numerical mean.
        slab.apply(q, ad);
        for k in 0..self.nz {
            for j in 0..layers {
                for i in 0..self.nx {
                    let c = slab.index(i, j, k);
                    let sum = exact_sum(self.pressure_incidence(u, v, w, i, j, k))?.0;
                    r[c] = (-self.h * sum - ad[c]) / h2;
                }
            }
        }
        report.algebraic_rms = rms(r);
        if !report.algebraic_rms.is_finite() || report.algebraic_rms > o.solver_tolerance {
            return Err(FluidError::NotConverged {
                iterations: report.iterations,
                residual: report.algebraic_rms,
            });
        }
        // Correction and S use exactly the same h (LL), h/2 (surface), wall
        // elimination, periodic wrap and relative surface datum (zero).
        for k in 0..self.nz {
            for j in 0..layers {
                for i in 0..self.nx {
                    let c = slab.index(i, j, k);
                    let im = if i == 0 { self.nx - 1 } else { i - 1 };
                    let km = if k == 0 { self.nz - 1 } else { k - 1 };
                    cu[self.u_index(i, j, k)] -= (q[c] - q[slab.index(im, j, k)]) / self.h;
                    cw[self.w_index(i, j, k)] -= (q[c] - q[slab.index(i, j, km)]) / self.h;
                    if j > 0 {
                        cv[self.v_index(i, j, k)] -= (q[c] - q[slab.index(i, j - 1, k)]) / self.h;
                    } else if self.axes[1] == Axis::Periodic {
                        cv[self.v_index(i, 0, k)] -=
                            (q[c] - q[slab.index(i, layers - 1, k)]) / self.h;
                    }
                    if anchored && j + 1 == layers {
                        cv[self.v_index(i, layers, k)] += 2.0 * q[c] / self.h;
                    }
                    let increment = pa_scale * q[c];
                    if q[c] != 0.0 && increment == 0.0 {
                        return Err(FluidError::InvalidInput(
                            "unrepresentable pressure increment",
                        ));
                    }
                    let p = report.datum_pa + increment;
                    if !p.is_finite() {
                        return Err(FluidError::NonFinite("absolute pressure"));
                    }
                    candidate_pressure[self.cell_index(i, j, k)] = p;
                }
            }
        }
        // Only active periodic mirrors; never rewrite an inactive air twin.
        for k in 0..self.nz {
            for j in 0..layers {
                cu[self.u_index(self.nx, j, k)] = cu[self.u_index(0, j, k)];
            }
        }
        for j in 0..layers {
            for i in 0..self.nx {
                cw[self.w_index(i, j, self.nz)] = cw[self.w_index(i, j, 0)];
            }
        }
        if self.axes[1] == Axis::Periodic {
            for k in 0..self.nz {
                for i in 0..self.nx {
                    cv[self.v_index(i, self.ny, k)] = cv[self.v_index(i, 0, k)];
                }
            }
        }
        self.validate_fields(cu, cv, cw)?;
        self.pressure_twins(cu, cv, cw)?;
        // Each six-input incidence is summed BEFORE division/differencing,
        // with error-free expansions, then enclosed upward. This catches the
        // false-zero binary witness that ordinary dx+dy+dz cannot see.
        let mut div_rms = UpperRms::default();
        for k in 0..self.nz {
            for j in 0..layers {
                for i in 0..self.nx {
                    let (_, upper) = exact_sum(self.pressure_incidence(cu, cv, cw, i, j, k))?;
                    let upper = up_div(upper, self.h)?;
                    report.divergence_max_upper = report.divergence_max_upper.max(upper);
                    div_rms.push(upper)?;
                }
            }
        }
        report.divergence_rms_upper = div_rms.finish(count)?;
        if report.divergence_rms_upper > o.rms_tolerance
            || report.divergence_max_upper > o.max_tolerance
        {
            return Err(FluidError::NotConverged {
                iterations: report.iterations,
                residual: report.divergence_rms_upper.max(report.divergence_max_upper),
            });
        }
        // No fallible operation after publication starts.
        u.copy_from_slice(cu);
        v.copy_from_slice(cv);
        w.copy_from_slice(cw);
        potential.fill(0.0);
        pressure.fill(0.0);
        for k in 0..self.nz {
            for j in 0..layers {
                for i in 0..self.nx {
                    let c = self.cell_index(i, j, k);
                    potential[c] = q[slab.index(i, j, k)];
                    pressure[c] = candidate_pressure[c];
                }
            }
        }
        Ok(report)
    }

    fn pressure_twins(&self, u: &[f64], v: &[f64], w: &[f64]) -> Result<(), FluidError> {
        for k in 0..self.nz {
            for j in 0..self.ny {
                if u[self.u_index(0, j, k)].to_bits() != u[self.u_index(self.nx, j, k)].to_bits() {
                    return Err(FluidError::BoundaryViolation);
                }
            }
        }
        for j in 0..self.ny {
            for i in 0..self.nx {
                if w[self.w_index(i, j, 0)].to_bits() != w[self.w_index(i, j, self.nz)].to_bits() {
                    return Err(FluidError::BoundaryViolation);
                }
            }
        }
        if self.axes[1] == Axis::Periodic {
            for k in 0..self.nz {
                for i in 0..self.nx {
                    if v[self.v_index(i, 0, k)].to_bits()
                        != v[self.v_index(i, self.ny, k)].to_bits()
                    {
                        return Err(FluidError::BoundaryViolation);
                    }
                }
            }
        }
        Ok(())
    }
    fn pressure_incidence(
        &self,
        u: &[f64],
        v: &[f64],
        w: &[f64],
        i: usize,
        j: usize,
        k: usize,
    ) -> [f64; 6] {
        [
            u[self.u_index(i + 1, j, k)],
            -u[self.u_index(i, j, k)],
            v[self.v_index(i, j + 1, k)],
            -v[self.v_index(i, j, k)],
            w[self.w_index(i, j, k + 1)],
            -w[self.w_index(i, j, k)],
        ]
    }
}

struct Slab<'a> {
    grid: &'a Grid,
    layers: usize,
}
impl Slab<'_> {
    fn index(&self, i: usize, j: usize, k: usize) -> usize {
        (k * self.layers + j) * self.grid.nx + i
    }
    // S=K/h: positive shared edge weights 1 (LL) or 2 (top Dirichlet).
    fn apply(&self, x: &[f64], out: &mut [f64]) {
        let g = self.grid;
        let m = self.layers;
        for k in 0..g.nz {
            for j in 0..m {
                for i in 0..g.nx {
                    let c = self.index(i, j, k);
                    let a = x[c];
                    let mut y = (a - x[self.index(if i == 0 { g.nx - 1 } else { i - 1 }, j, k)])
                        + (a - x[self.index(if i + 1 == g.nx { 0 } else { i + 1 }, j, k)])
                        + (a - x[self.index(i, j, if k == 0 { g.nz - 1 } else { k - 1 })])
                        + (a - x[self.index(i, j, if k + 1 == g.nz { 0 } else { k + 1 })]);
                    if j > 0 {
                        y += a - x[self.index(i, j - 1, k)];
                    } else if g.axes[1] == Axis::Periodic {
                        y += a - x[self.index(i, m - 1, k)];
                    }
                    if j + 1 < m {
                        y += a - x[self.index(i, j + 1, k)];
                    } else if m < g.ny {
                        y += 2.0 * a;
                    } else if g.axes[1] == Axis::Periodic {
                        y += a - x[self.index(i, 0, k)];
                    }
                    out[c] = y;
                }
            }
        }
    }
    fn precondition(&self, r: &[f64], z: &mut [f64]) {
        let g = self.grid;
        let m = self.layers;
        for k in 0..g.nz {
            for j in 0..m {
                for i in 0..g.nx {
                    let diagonal = 4
                        + (j > 0 || g.axes[1] == Axis::Periodic) as u32
                        + (j + 1 < m || g.axes[1] == Axis::Periodic) as u32
                        + 2 * (j + 1 == m && m < g.ny) as u32;
                    let c = self.index(i, j, k);
                    z[c] = r[c] / diagonal as f64;
                }
            }
        }
        if m == g.ny {
            remove_mean(z);
        }
    }
}

fn dot(a: &[f64], b: &[f64]) -> f64 {
    compensated(a.iter().zip(b).map(|(x, y)| x * y))
}
fn compensated(values: impl Iterator<Item = f64>) -> f64 {
    let (mut sum, mut error) = (0.0_f64, 0.0_f64);
    for value in values {
        let next = sum + value;
        error += if sum.abs() >= value.abs() {
            (sum - next) + value
        } else {
            (value - next) + sum
        };
        sum = next;
    }
    sum + error
}
fn remove_mean(x: &mut [f64]) -> f64 {
    let mean = compensated(x.iter().copied()) / x.len() as f64;
    for v in x {
        *v -= mean;
    }
    mean
}
fn rms(x: &[f64]) -> f64 {
    let mut r = ScaledRms::default();
    for &v in x {
        r.push(v);
    }
    r.finish(x.len())
}

// Grow-expansion using general TwoSum, NOT pre-rounded pair differences.
// IEEE binary64 round-to-nearest, gradual underflow; reject any overflow.
// At most six terms; the expansion represents the exact real input sum.
fn exact_sum(values: [f64; 6]) -> Result<(f64, f64), FluidError> {
    let mut e = [0.0; 6];
    let mut len = 0;
    for mut q in values {
        let mut next = [0.0; 6];
        let mut n = 0;
        for &a in &e[..len] {
            let sum = q + a;
            if !sum.is_finite() {
                return Err(FluidError::NonFinite("pressure incidence"));
            }
            let bv = sum - q;
            let av = sum - bv;
            let error = (q - av) + (a - bv);
            if error != 0.0 {
                next[n] = error;
                n += 1;
            }
            q = sum;
        }
        if q != 0.0 {
            next[n] = q;
            n += 1;
        }
        e = next;
        len = n;
    }
    let mut estimate = 0.0;
    let mut upper = 0.0;
    for &a in &e[..len] {
        estimate += a;
        upper = up_add(upper, a.abs())?;
    }
    Ok((estimate, upper))
}
fn up_add(a: f64, b: f64) -> Result<f64, FluidError> {
    let r = a + b;
    up_nonzero(r, a != 0.0 || b != 0.0)
}
fn up_div(a: f64, b: f64) -> Result<f64, FluidError> {
    up_nonzero(a / b, a != 0.0)
}
fn up_mul(a: f64, b: f64) -> Result<f64, FluidError> {
    up_nonzero(a * b, a != 0.0 && b != 0.0)
}
fn up_nonzero(x: f64, nonzero: bool) -> Result<f64, FluidError> {
    if !x.is_finite() || (nonzero && x == 0.0) {
        return Err(FluidError::InvalidInput(
            "unrepresentable pressure diagnostic",
        ));
    }
    let upper = if nonzero { x.next_up() } else { 0.0 };
    if !upper.is_finite() {
        return Err(FluidError::NonFinite("pressure diagnostic bound"));
    }
    Ok(upper)
}
#[derive(Default)]
struct UpperRms {
    scale: f64,
    squares: f64,
}
impl UpperRms {
    fn push(&mut self, a: f64) -> Result<(), FluidError> {
        if a > self.scale {
            let r = up_div(self.scale, a)?;
            self.squares = up_add(1.0, up_mul(self.squares, up_mul(r, r)?)?)?;
            self.scale = a;
        } else if a > 0.0 {
            let r = up_div(a, self.scale)?;
            self.squares = up_add(self.squares, up_mul(r, r)?)?;
        }
        Ok(())
    }
    fn finish(self, n: usize) -> Result<f64, FluidError> {
        if self.scale == 0.0 {
            return Ok(0.0);
        }
        // Newton sqrt starts above root. Round-to-nearest can undershoot by at
        // most one ulp at termination; two successors keep this an upper bound.
        let root = sqrt(up_div(self.squares, n as f64)?).next_up().next_up();
        up_mul(self.scale, root)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn exact_six_term_sum_does_not_inherit_the_false_zero() {
        let e = f64::from_bits((1023 - 54) << 52);
        assert_eq!(((1.0 - 0.0) + (e - 0.0)) + (-1.0 - 0.0), 0.0);
        let (value, bound) = exact_sum([1.0, 0.0, e, 0.0, -1.0, 0.0]).unwrap();
        assert_eq!(value, e);
        assert!(bound >= e && bound < e * 1.00001);
    }
}

#[cfg(test)]
mod dense_oracle {
    use super::super::Slip;
    use super::*;
    #[test]
    fn b0_independent_edge_matrix_symmetry_rank_and_jacobi_gauge() {
        let wall = Axis::Walls {
            low: Slip::Free,
            high: Slip::Free,
        };
        for (m, periodic) in [(1, false), (2, false), (3, false), (3, true)] {
            let g = Grid::with_boundaries(
                3,
                3,
                3,
                0.125,
                [
                    Axis::Periodic,
                    if periodic { Axis::Periodic } else { wall },
                    Axis::Periodic,
                ],
            )
            .unwrap();
            let slab = Slab {
                grid: &g,
                layers: m,
            };
            let n = 9 * m;
            let idx = |i: usize, j: usize, k: usize| i + 3 * j + 3 * m * k;
            let mut a = [[0.0_f64; 27]; 27];
            // Dense oracle enumerates each physical edge once, unlike the
            // matrix-free row-neighbor implementation. No production stencil.
            let edge = |a: &mut [[f64; 27]; 27], l: usize, r: usize| {
                a[l][l] += 1.;
                a[r][r] += 1.;
                a[l][r] -= 1.;
                a[r][l] -= 1.;
            };
            for k in 0..3 {
                for j in 0..m {
                    for i in 0..3 {
                        let l = idx(i, j, k);
                        edge(&mut a, l, idx((i + 1) % 3, j, k));
                        edge(&mut a, l, idx(i, j, (k + 1) % 3));
                        if j + 1 < m {
                            edge(&mut a, l, idx(i, j + 1, k));
                        } else if m < 3 {
                            a[l][l] += 2.;
                        } else if periodic {
                            edge(&mut a, l, idx(i, 0, k));
                        }
                    }
                }
            }
            let mut x = [0.0; 27];
            for (c, v) in x[..n].iter_mut().enumerate() {
                *v = ((c * 13 + 7) % 31) as f64 / 8.;
            }
            let mut actual = [0.0; 27];
            slab.apply(&x[..n], &mut actual[..n]);
            for i in 0..n {
                let expected: f64 = (0..n).map(|j| a[i][j] * x[j]).sum();
                let scale: f64 = (0..n).map(|j| (a[i][j] * x[j]).abs()).sum();
                assert!((expected - actual[i]).abs() <= 256. * f64::EPSILON * scale);
                for j in 0..n {
                    assert_eq!(a[i][j], a[j][i]);
                }
            }
            // Constant is a null vector ONLY for a full component.
            slab.apply(&[1.; 27][..n], &mut actual[..n]);
            assert_eq!(actual[..n].iter().sum::<f64>() == 0., m == 3);
            let mut rank = 0;
            for col in 0..n {
                let pivot = (rank..n).find(|&r| a[r][col].abs() > 1e-10);
                if let Some(p) = pivot {
                    a.swap(rank, p);
                    let d = a[rank][col];
                    for value in a[rank].iter_mut().take(n).skip(col) {
                        *value /= d;
                    }
                    for r in 0..n {
                        if r != rank {
                            let c = a[r][col];
                            for j in col..n {
                                a[r][j] -= c * a[rank][j];
                            }
                        }
                    }
                    rank += 1;
                }
            }
            assert_eq!(rank, if m == 3 { n - 1 } else { n });
            if m == 3 {
                remove_mean(&mut x[..n]);
                slab.precondition(&x[..n], &mut actual[..n]);
                assert!(compensated(actual[..n].iter().copied()).abs() < 1e-13);
            }
        }
        // Future graph-source oracle: a global zero sum does NOT imply two
        // closed components are individually compatible. Not P0 mask support.
        let component_sources = [1e-6, -1e-6];
        assert_eq!(component_sources.iter().sum::<f64>(), 0.);
        assert!(component_sources.iter().all(|&b| b != 0.));
    }
}
