use crate::{Error, FaceKind, PlanarSlab, checked, incidence};
fn dot(a: &[f64], b: &[f64]) -> Result<f64, Error> {
    let mut s = 0.0;
    for (&x, &y) in a.iter().zip(b) {
        s = checked(s + checked(x * y)?)?;
    }
    Ok(s)
}
pub(crate) struct SolveWork<'a> {
    pub rhs: &'a mut [f64],
    pub r: &'a mut [f64],
    pub z: &'a mut [f64],
    pub d: &'a mut [f64],
    pub ad: &'a mut [f64],
    pub diag: &'a mut [f64],
    pub tmp: &'a mut [f64],
}
pub(crate) fn correct(
    g: &PlanarSlab<'_>,
    star: &[f64],
    lambda: &[f64],
    u: &mut [f64],
) -> Result<(), Error> {
    for f in 0..g.face_count() {
        let x = g.face(f)?;
        u[f] = if x.kind == FaceKind::Wall {
            0.0
        } else {
            checked(star[f] + checked(x.bt(lambda)? / x.mass)?)?
        };
    }
    Ok(())
}
pub(crate) fn solve(
    g: &PlanarSlab<'_>,
    star: &[f64],
    lambda: &mut [f64],
    u: &mut [f64],
    dt: f64,
    cap: usize,
    w: SolveWork<'_>,
) -> Result<usize, Error> {
    incidence::b(g, star, w.rhs)?;
    for v in w.rhs.iter_mut() {
        *v = -*v;
    }
    lambda.fill(0.0);
    w.diag.fill(0.0);
    for f in 0..g.face_count() {
        let x = g.face(f)?;
        if x.kind == FaceKind::Wall {
            continue;
        }
        let z = checked(checked(x.aperture * x.aperture)? / x.mass)?;
        if let Some(c) = x.left {
            w.diag[c] = checked(w.diag[c] + z)?;
        }
        if let Some(c) = x.right {
            w.diag[c] = checked(w.diag[c] + z)?;
        }
    }
    w.r.copy_from_slice(w.rhs);
    for c in 0..g.cell_count() {
        w.z[c] = checked(w.r[c] / w.diag[c])?;
    }
    w.d.copy_from_slice(w.z);
    let mut rz = dot(w.r, w.z)?;
    for it in 0..=cap {
        correct(g, star, lambda, u)?;
        incidence::b(g, u, w.tmp)?;
        let mut converged = true;
        for (c, &r) in w.tmp.iter().enumerate() {
            if checked(dt * r.abs())? > checked(f64::EPSILON * g.cell(c)?.volume)? {
                converged = false;
                break;
            }
        }
        if converged {
            return Ok(it);
        }
        if it == cap || rz <= 0.0 {
            return Err(Error::Solver);
        }
        incidence::apply(g, w.d, w.ad)?;
        let dad = dot(w.d, w.ad)?;
        if dad <= 0.0 {
            return Err(Error::Solver);
        }
        let a = checked(rz / dad)?;
        for c in 0..g.cell_count() {
            lambda[c] = checked(lambda[c] + checked(a * w.d[c])?)?;
            w.r[c] = checked(w.r[c] - checked(a * w.ad[c])?)?;
        }
        // Bounded residual replacement; no acceptance from recursive residual.
        if (it + 1) % 32 == 0 {
            incidence::apply(g, lambda, w.tmp)?;
            for c in 0..g.cell_count() {
                w.r[c] = checked(w.rhs[c] - w.tmp[c])?;
            }
        }
        for c in 0..g.cell_count() {
            w.z[c] = checked(w.r[c] / w.diag[c])?;
        }
        let next = dot(w.r, w.z)?;
        let beta = if (it + 1) % 32 == 0 {
            0.0
        } else {
            checked(next / rz)?
        };
        for c in 0..g.cell_count() {
            w.d[c] = checked(w.z[c] + checked(beta * w.d[c])?)?;
        }
        rz = next;
    }
    Err(Error::Solver)
}
