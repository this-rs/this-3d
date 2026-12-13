use crate::{Error, Face, FaceKind, Interval as I, PlanarSlab, checked};
impl Face {
    pub(crate) fn bt(&self, p: &[f64]) -> Result<f64, Error> {
        let l = self.left.map_or(0.0, |i| p[i]);
        let r = self.right.map_or(0.0, |i| p[i]);
        checked(checked(l - r)? * (self.sign * self.aperture))
    }
    pub(crate) fn bt_exact(&self, p: &[f64], datum: I) -> I {
        let l = self.left.map_or(I::ZERO, |i| I::point(p[i]));
        let r = self.right.map_or(I::ZERO, |i| I::point(p[i]));
        let v = match (self.left, self.right) {
            (Some(_), None) => l + datum,
            (None, Some(_)) => -r - datum,
            _ => l - r,
        };
        v * (I::point(self.sign) * self.aperture_exact)
    }
}
pub(crate) fn b(g: &PlanarSlab<'_>, u: &[f64], out: &mut [f64]) -> Result<(), Error> {
    out.fill(0.0);
    for (f, &v) in u.iter().enumerate() {
        let x = g.face(f)?;
        if x.kind == FaceKind::Wall {
            continue;
        }
        let q = checked((x.sign * x.aperture) * v)?;
        if let Some(c) = x.left {
            out[c] = checked(out[c] + q)?;
        }
        if let Some(c) = x.right {
            out[c] = checked(out[c] - q)?;
        }
    }
    Ok(())
}
pub(crate) fn apply(g: &PlanarSlab<'_>, v: &[f64], out: &mut [f64]) -> Result<(), Error> {
    out.fill(0.0);
    for f in 0..g.face_count() {
        let x = g.face(f)?;
        if x.kind == FaceKind::Wall {
            continue;
        }
        let q = checked(checked(x.bt(v)? / x.mass)? * (x.sign * x.aperture))?;
        if let Some(c) = x.left {
            out[c] = checked(out[c] + q)?;
        }
        if let Some(c) = x.right {
            out[c] = checked(out[c] - q)?;
        }
    }
    Ok(())
}
/// Six unique incident face indices, with signed Cartesian incidence.
pub(crate) fn incident(g: &PlanarSlab<'_>, c: usize) -> Result<[(usize, f64); 6], Error> {
    let [i, j, k] = g.cell(c)?.local;
    let t = j + g.nb * k;
    let n = (g.layers + 1) * g.nb * g.nc;
    let p = g.cell_count();
    Ok([
        (i + (g.layers + 1) * t, -g.sign()),
        (i + 1 + (g.layers + 1) * t, g.sign()),
        (n + c, 1.0),
        (n + g.cell_index(i, (j + g.nb - 1) % g.nb, k)?, -1.0),
        (n + p + c, 1.0),
        (n + p + g.cell_index(i, j, (k + g.nc - 1) % g.nc)?, -1.0),
    ])
}
