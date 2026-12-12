//! Bounded P1 centre-interface projection. Not a cut-cell or VOF method.
use super::liquid_pressure::{UpperRms, dot, exact_sum, remove_mean, up_div};
use super::{Axis, Grid, PressureFields, PressureOptions, PressureReport, ScaledRms};
use crate::fluid::{FluidError, MAX_ITERATIONS};

/// Frozen externally resolved centre signs and subcell intersections.
///
/// `liquid` has N entries; theta arrays have the corresponding MAC face lengths.
/// On EACH liquid/air link theta is the distance from the LIQUID centre to the
/// interface divided by h, with **1/16 <= theta < 1**, no clamping. Every other
/// entry (walls, liquid/liquid, air/air) must be +0. Periodic twins are identical.
/// Values mean the exact represented f64, not an internally rounded phi ratio.
///
/// The caller must supply resolved, nonambiguous signs and exactly one crossing
/// on each crossing link. This data does NOT certify topology, hidden double
/// crossings, films without liquid centres, cut volumes or wet face apertures.
/// No helper infers it from a fraction or linearly interpolates curved phi.
#[derive(Clone, Copy)]
pub struct LiquidInterface<'a> {
    /// Cell-centre phase mask, x fastest; immutable during projection.
    pub liquid: &'a [bool],
    /// Liquid-to-interface distances / h, x faces including periodic twins.
    pub theta_u: &'a [f64],
    /// Liquid-to-interface distances / h, y faces including periodic twins.
    pub theta_v: &'a [f64],
    /// Liquid-to-interface distances / h, z faces including periodic twins.
    pub theta_w: &'a [f64],
}

impl Grid {
    /// P1 scratch: F staged speeds + eight N f64 arrays, checked on target usize.
    pub fn interface_pressure_workspace_len(&self) -> Result<usize, FluidError> {
        self.pressure_workspace_len()?
            .checked_add(self.cell_count())
            .ok_or(FluidError::InvalidGrid)
    }

    /// Projects a predictor with constant Dirichlet pressure at prescribed,
    /// frozen subcell intersections. No transport, F2, gravity, or bodies.
    ///
    /// Corrects the usual MAC-face DOFs using centre/interface quotients, which
    /// approximate the gradient at those faces even if the crossing is displaced
    /// from the face. No second-order gradient accuracy is promised. Incidence
    /// uses full h² faces and h³ cells, NOT geometric liquid apertures/volumes.
    /// Each proper nonempty liquid component is Dirichlet-anchored (the whole
    /// solid-free rectangular lattice is connected). Full liquid has one gauge.
    /// Any error leaves all five public output arrays bitwise unchanged.
    pub fn project_liquid_interface(
        &self,
        fields: PressureFields<'_>,
        geometry: LiquidInterface<'_>,
        scratch: &mut [f64],
        options: PressureOptions,
    ) -> Result<PressureReport, FluidError> {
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
        let n = self.cell_count();
        let PressureFields {
            u,
            v,
            w,
            potential,
            pressure,
        } = fields;
        self.validate_fields(u, v, w)?;
        for (name, found, expected) in [
            ("interface mask", geometry.liquid.len(), n),
            ("theta u", geometry.theta_u.len(), self.u_len()),
            ("theta v", geometry.theta_v.len(), self.v_len()),
            ("theta w", geometry.theta_w.len(), self.w_len()),
            ("potential", potential.len(), n),
            ("pressure", pressure.len(), n),
            (
                "interface pressure scratch",
                scratch.len(),
                self.interface_pressure_workspace_len()?,
            ),
        ] {
            if found != expected {
                return Err(FluidError::InvalidLength {
                    field: name,
                    found,
                    expected,
                });
            }
        }
        let graph = Graph {
            g: self,
            geo: geometry,
        };
        let count = geometry.liquid.iter().filter(|&&b| b).count();
        let mut report = PressureReport {
            liquid_cells: count,
            ..PressureReport::default()
        };
        let theta = [geometry.theta_u, geometry.theta_v, geometry.theta_w];
        // Validate ALL geometry and twins, even air-only input. Faces at an
        // exterior wall have no pressure edge. No fractional near-threshold
        // comparison, inferred phi ratio, or silent distance displacement.
        for (a, speed) in [&*u, &*v, &*w].into_iter().enumerate() {
            graph.faces(a, |f, l, r, twin| {
                let t = theta[a][f];
                let crossing =
                    matches!((l,r), (Some(l),Some(r)) if geometry.liquid[l] != geometry.liquid[r]);
                if crossing {
                    if !(1.0 / 16.0..1.0).contains(&t) {
                        return Err(FluidError::InvalidInput("unsupported interface distance"));
                    }
                    if !(self.h * t).is_normal() {
                        return Err(FluidError::InvalidInput(
                            "unrepresentable interface distance",
                        ));
                    }
                } else if t.to_bits() != 0 {
                    return Err(FluidError::InvalidInput("theta on noncrossing face"));
                }
                if let Some(b) = twin
                    && (t.to_bits() != theta[a][b].to_bits()
                        || speed[f].to_bits() != speed[b].to_bits())
                {
                    return Err(FluidError::BoundaryViolation);
                }
                Ok(())
            })?;
        }
        if count == 0 {
            potential.fill(0.0);
            pressure.fill(0.0);
            return Ok(report);
        }
        let h2 = self.h * self.h;
        if !h2.is_normal() || !(h2 * self.h).is_normal() || !(1.0 / h2).is_normal() {
            return Err(FluidError::InvalidInput("unrepresentable pressure metric"));
        }
        let full = count == n;
        report.datum_pa = if full {
            o.reference_pressure
        } else {
            o.surface_pressure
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
        let (q, rest) = rest.split_at_mut(n);
        let (b, rest) = rest.split_at_mut(n);
        let (r, rest) = rest.split_at_mut(n);
        let (z, rest) = rest.split_at_mut(n);
        let (d, rest) = rest.split_at_mut(n);
        let (ad, rest) = rest.split_at_mut(n);
        let (cp, diagonal) = rest.split_at_mut(n);
        cu.copy_from_slice(u);
        cv.copy_from_slice(v);
        cw.copy_from_slice(w);
        q.fill(0.0);
        b.fill(0.0);
        diagonal.fill(0.0);
        for a in 0..3 {
            graph.faces(a, |f, l, r, _| {
                if let (Some(l), Some(r)) = (l, r) {
                    let weight = graph.weight(a, f, l, r);
                    if geometry.liquid[l] {
                        diagonal[l] += weight;
                    }
                    if geometry.liquid[r] {
                        diagonal[r] += weight;
                    }
                }
                Ok(())
            })?;
        }
        let mut scale = 0.0_f64;
        for k in 0..self.nz {
            for j in 0..self.ny {
                for i in 0..self.nx {
                    let c = self.cell_index(i, j, k);
                    if geometry.liquid[c] {
                        let sum = exact_sum(self.pressure_incidence(u, v, w, i, j, k))?;
                        b[c] = -self.h * sum.0;
                        if !b[c].is_finite() || (b[c] == 0.0 && sum.1 != 0.0) {
                            return Err(FluidError::InvalidInput("unrepresentable pressure rhs"));
                        }
                        scale = scale.max(b[c].abs());
                    }
                }
            }
        }
        if full {
            report.rhs_mean_removed =
                super::liquid_pressure::compensated(b.iter().copied()) / n as f64;
        }
        d.fill(0.0);
        let mut previous_rz = 0.0;
        loop {
            graph.apply(q, ad);
            for c in 0..n {
                r[c] = (b[c] - ad[c]) / h2;
            }
            let mut norm = ScaledRms::default();
            for &value in r.iter() {
                norm.push(value);
            }
            report.algebraic_rms = norm.finish(count);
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
            let target = o.solver_tolerance * h2 / scale;
            if !target.is_normal() {
                return Err(FluidError::InvalidInput("unrepresentable pressure target"));
            }
            for c in 0..n {
                r[c] = (b[c] - ad[c]) / scale;
            }
            if full {
                remove_mean(r);
            }
            for c in 0..n {
                z[c] = if geometry.liquid[c] {
                    r[c] / diagonal[c]
                } else {
                    0.0
                };
            }
            if full {
                remove_mean(z);
            }
            let rz = dot(r, z);
            let beta = if report.iterations.is_multiple_of(128) {
                0.0
            } else {
                rz / previous_rz
            };
            for c in 0..n {
                d[c] = z[c] + beta * d[c];
            }
            if full {
                remove_mean(d);
            }
            graph.apply(d, ad);
            let curvature = dot(d, ad);
            if !(rz.is_finite() && rz > 0.0 && curvature.is_finite() && curvature > 0.0) {
                return Err(FluidError::NotConverged {
                    iterations: report.iterations,
                    residual: report.algebraic_rms,
                });
            }
            let alpha = rz / curvature;
            for c in 0..n {
                q[c] += scale * (alpha * d[c]);
            }
            if full {
                remove_mean(q);
            }
            previous_rz = rz;
            report.iterations += 1;
        }
        if !q.iter().all(|v| v.is_finite()) {
            return Err(FluidError::NonFinite("pressure potential"));
        }
        // Recompute original b-Sq on the ACTUAL potential (not a scaled proxy).
        graph.apply(q, ad);
        let mut norm = ScaledRms::default();
        for c in 0..n {
            norm.push((b[c] - ad[c]) / h2);
        }
        report.algebraic_rms = norm.finish(count);
        if !report.algebraic_rms.is_finite() || report.algebraic_rms > o.solver_tolerance {
            return Err(FluidError::NotConverged {
                iterations: report.iterations,
                residual: report.algebraic_rms,
            });
        }
        for (a, candidate) in [&mut *cu, &mut *cv, &mut *cw].into_iter().enumerate() {
            graph.faces(a, |f, l, r, twin| {
                if let (Some(l), Some(r)) = (l, r)
                    && (geometry.liquid[l] || geometry.liquid[r])
                {
                    candidate[f] -= graph.weight(a, f, l, r) * (q[r] - q[l]) / self.h;
                    if let Some(t) = twin {
                        candidate[t] = candidate[f];
                    }
                }
                Ok(())
            })?;
        }
        for c in 0..n {
            let increment = pa_scale * q[c];
            if q[c] != 0.0 && increment == 0.0 {
                return Err(FluidError::InvalidInput(
                    "unrepresentable pressure increment",
                ));
            }
            cp[c] = if geometry.liquid[c] {
                report.datum_pa + increment
            } else {
                0.0
            };
            if !cp[c].is_finite() {
                return Err(FluidError::NonFinite("absolute pressure"));
            }
        }
        self.validate_fields(cu, cv, cw)?;
        let mut measured = UpperRms::default();
        for k in 0..self.nz {
            for j in 0..self.ny {
                for i in 0..self.nx {
                    if geometry.liquid[self.cell_index(i, j, k)] {
                        let upper = up_div(
                            exact_sum(self.pressure_incidence(cu, cv, cw, i, j, k))?.1,
                            self.h,
                        )?;
                        measured.push(upper)?;
                        report.divergence_max_upper = report.divergence_max_upper.max(upper);
                    }
                }
            }
        }
        report.divergence_rms_upper = measured.finish(count)?;
        if report.divergence_rms_upper > o.rms_tolerance
            || report.divergence_max_upper > o.max_tolerance
        {
            return Err(FluidError::NotConverged {
                iterations: report.iterations,
                residual: report.divergence_rms_upper.max(report.divergence_max_upper),
            });
        }
        // All fallible operations precede all public writes.
        u.copy_from_slice(cu);
        v.copy_from_slice(cv);
        w.copy_from_slice(cw);
        potential.copy_from_slice(q);
        pressure.copy_from_slice(cp);
        Ok(report)
    }
}

struct Graph<'a> {
    g: &'a Grid,
    geo: LiquidInterface<'a>,
}
impl Graph<'_> {
    // One oriented physical edge, l -> r, including periodic wrap of length h.
    // Walls have one None endpoint; no pressure edge is assembled there.
    #[inline]
    fn faces(
        &self,
        a: usize,
        mut visit: impl FnMut(
            usize,
            Option<usize>,
            Option<usize>,
            Option<usize>,
        ) -> Result<(), FluidError>,
    ) -> Result<(), FluidError> {
        let g = self.g;
        let dims = [g.nx, g.ny, g.nz];
        for k in 0..g.nz {
            for j in 0..g.ny {
                for i in 0..g.nx {
                    let pos = [i, j, k];
                    let c = g.cell_index(i, j, k);
                    let prev = if pos[a] == 0 && g.axes[a] != Axis::Periodic {
                        None
                    } else {
                        Some(g.adjacent_cell(pos, a, false))
                    };
                    let twin = if pos[a] == 0 && g.axes[a] == Axis::Periodic {
                        let mut p = pos;
                        p[a] = dims[a];
                        Some(g.face_index(a, p))
                    } else {
                        None
                    };
                    visit(g.face_index(a, pos), prev, Some(c), twin)?;
                    if pos[a] + 1 == dims[a] && g.axes[a] != Axis::Periodic {
                        let mut p = pos;
                        p[a] += 1;
                        visit(g.face_index(a, p), Some(c), None, None)?;
                    }
                }
            }
        }
        Ok(())
    }
    #[inline]
    fn weight(&self, a: usize, f: usize, l: usize, r: usize) -> f64 {
        let mask = self.geo.liquid;
        match (mask[l], mask[r]) {
            (true, true) => 1.0,
            (false, false) => 0.0,
            _ => 1.0 / [self.geo.theta_u, self.geo.theta_v, self.geo.theta_w][a][f],
        }
    }
    fn apply(&self, x: &[f64], out: &mut [f64]) {
        let g = self.g;
        let theta = [self.geo.theta_u, self.geo.theta_v, self.geo.theta_w];
        for k in 0..g.nz {
            for j in 0..g.ny {
                for i in 0..g.nx {
                    let pos = [i, j, k];
                    let c = g.cell_index(i, j, k);
                    let mut sum = 0.0;
                    if self.geo.liquid[c] {
                        for (a, t) in theta.iter().enumerate() {
                            for plus in [false, true] {
                                let other = g.adjacent_cell(pos, a, plus);
                                // A wall maps to self: no pressure edge there.
                                if other == c {
                                    continue;
                                }
                                if self.geo.liquid[other] {
                                    sum += x[c] - x[other];
                                } else {
                                    let mut face = pos;
                                    face[a] += plus as usize;
                                    sum += (1.0 / t[g.face_index(a, face)]) * x[c];
                                }
                            }
                        }
                    }
                    out[c] = sum;
                }
            }
        }
    }
}

#[cfg(test)]
mod dense_tests {
    extern crate std;
    use super::*;
    use std::{vec, vec::Vec};
    #[test]
    fn independent_edge_matrix_rank_quadratic_form_and_action() {
        let g = Grid::new(3, 3, 3, 0.125).unwrap();
        for case in 0..4 {
            let mask: [bool; 27] = core::array::from_fn(|c| match case {
                0 => c == 0 || c == 13,
                1 => c == 0 || c == 2,
                2 => c % 5 < 2,
                _ => true,
            });
            let mut theta = [
                vec![0.; g.u_len()],
                vec![0.; g.v_len()],
                vec![0.; g.w_len()],
            ];
            let mut dense = [[0.0_f64; 27]; 27];
            let mut edge_energy = 0.0;
            let x: [f64; 27] = core::array::from_fn(|c| {
                if mask[c] {
                    ((c * 13 + 3) % 23) as f64 / 8.
                } else {
                    0.
                }
            });
            for k in 0..3 {
                for j in 0..3 {
                    for i in 0..3 {
                        for a in 0..3 {
                            let c = i + 3 * (j + 3 * k);
                            let mut next = [i, j, k];
                            next[a] = (next[a] + 1) % 3;
                            let r = next[0] + 3 * (next[1] + 3 * next[2]);
                            let mut face = [i, j, k];
                            face[a] += 1;
                            let f = g.face_index(a, face);
                            let crossing = mask[c] != mask[r];
                            let t = if crossing {
                                [1. / 16., 1. / 4., 3. / 4.][(c + a) % 3]
                            } else {
                                0.
                            };
                            theta[a][f] = t;
                            if face[a] == 3 {
                                face[a] = 0;
                                theta[a][g.face_index(a, face)] = t;
                            }
                            if mask[c] || mask[r] {
                                let weight = if crossing { 1. / t } else { 1. };
                                if mask[c] {
                                    dense[c][c] += weight;
                                }
                                if mask[r] {
                                    dense[r][r] += weight;
                                }
                                if mask[c] && mask[r] {
                                    dense[c][r] -= weight;
                                    dense[r][c] -= weight;
                                }
                                edge_energy += weight * (x[c] - x[r]).powi(2);
                            }
                        }
                    }
                }
            }
            let graph = Graph {
                g: &g,
                geo: LiquidInterface {
                    liquid: &mask,
                    theta_u: &theta[0],
                    theta_v: &theta[1],
                    theta_w: &theta[2],
                },
            };
            let mut out = [0.; 27];
            graph.apply(&x, &mut out);
            for i in 0..27 {
                let expected: f64 = (0..27).map(|j| dense[i][j] * x[j]).sum();
                let scale: f64 = (0..27).map(|j| (dense[i][j] * x[j]).abs()).sum();
                assert!((expected - out[i]).abs() <= 256. * f64::EPSILON * scale);
                for j in 0..27 {
                    assert_eq!(dense[i][j], dense[j][i]);
                }
            }
            let form: f64 = x.iter().zip(out).map(|(x, y)| x * y).sum();
            assert!((form - edge_energy).abs() <= 256. * f64::EPSILON * edge_energy);
            let active: Vec<_> = (0..27).filter(|&c| mask[c]).collect();
            let n = active.len();
            let mut a: Vec<Vec<_>> = active
                .iter()
                .map(|&i| active.iter().map(|&j| dense[i][j]).collect())
                .collect();
            let mut rank = 0;
            for col in 0..n {
                if let Some(p) = (rank..n).find(|&r| a[r][col].abs() > 1e-10) {
                    a.swap(rank, p);
                    let d = a[rank][col];
                    for v in &mut a[rank][col..] {
                        *v /= d;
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
            assert_eq!(rank, if case == 3 { n - 1 } else { n });
        }
    }
}
