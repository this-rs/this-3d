use crate::{Error, FaceKind, PlanarSlab, incidence};
use core::ops::{Add, Div, Mul, Neg, Sub};

/// Outward binary64 enclosure; endpoints describe a real closed interval.
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct Interval {
    pub lo: f64,
    pub hi: f64,
}
fn next(x: f64, up: bool) -> f64 {
    if !x.is_finite() {
        return x;
    }
    if x == 0.0 {
        return 0.0;
    }
    let bits = x.to_bits();
    f64::from_bits(if (x > 0.0) == up { bits + 1 } else { bits - 1 })
}
fn endpoint(x: f64, up: bool) -> f64 {
    if x != 0.0 && !x.is_normal() {
        f64::NAN
    } else {
        next(x, up)
    }
}
impl Interval {
    pub const ZERO: Self = Self { lo: 0.0, hi: 0.0 };
    pub const fn point(x: f64) -> Self {
        Self { lo: x, hi: x }
    }
    pub fn valid(self) -> bool {
        self.lo.is_finite()
            && self.hi.is_finite()
            && self.lo <= self.hi
            && (self.lo == 0.0 || self.lo.is_normal())
            && (self.hi == 0.0 || self.hi.is_normal())
    }
    pub fn abs_upper(self) -> f64 {
        if self.valid() {
            self.lo.abs().max(self.hi.abs())
        } else {
            f64::NAN
        }
    }
    pub fn contains(self, x: f64) -> bool {
        self.lo <= x && x <= self.hi
    }
    pub(crate) fn checked(self) -> Result<Self, Error> {
        if self.valid() {
            Ok(self)
        } else {
            Err(Error::Arithmetic)
        }
    }
    pub(crate) fn abs(self) -> Self {
        Self {
            lo: if self.lo <= 0.0 && self.hi >= 0.0 {
                0.0
            } else {
                self.lo.abs().min(self.hi.abs())
            },
            hi: self.abs_upper(),
        }
    }
    pub(crate) fn width(self) -> Self {
        Self::point(self.hi) - Self::point(self.lo)
    }
    pub(crate) fn square(self) -> Self {
        let a = self.abs();
        // Reuse product guards: a nonzero normal endpoint can square to zero.
        // Such underflow is rejection, never a false exact-zero enclosure.
        a * a
    }
}
impl Add for Interval {
    type Output = Self;
    fn add(self, b: Self) -> Self {
        if self == Self::ZERO {
            return b;
        }
        if b == Self::ZERO {
            return self;
        }
        Self {
            lo: endpoint(self.lo + b.lo, false),
            hi: endpoint(self.hi + b.hi, true),
        }
    }
}
impl Neg for Interval {
    type Output = Self;
    fn neg(self) -> Self {
        Self {
            lo: -self.hi,
            hi: -self.lo,
        }
    }
}
impl Sub for Interval {
    type Output = Self;
    fn sub(self, b: Self) -> Self {
        self + (-b)
    }
}
impl Mul for Interval {
    type Output = Self;
    fn mul(self, b: Self) -> Self {
        if !self.valid() || !b.valid() {
            return Self::point(f64::NAN);
        }
        if self == Self::ZERO || b == Self::ZERO {
            return Self::ZERO;
        }
        let pairs = [
            (self.lo, b.lo),
            (self.lo, b.hi),
            (self.hi, b.lo),
            (self.hi, b.hi),
        ];
        if pairs
            .iter()
            .any(|&(x, y)| x != 0.0 && y != 0.0 && x * y == 0.0)
        {
            return Self::point(f64::NAN);
        }
        let a = pairs.map(|(x, y)| x * y);
        if a.iter()
            .any(|v| !v.is_finite() || (*v != 0.0 && !v.is_normal()))
        {
            return Self::point(f64::NAN);
        }
        Self {
            lo: endpoint(a.iter().copied().fold(f64::INFINITY, f64::min), false),
            hi: endpoint(a.iter().copied().fold(f64::NEG_INFINITY, f64::max), true),
        }
    }
}
impl Div for Interval {
    type Output = Self;
    fn div(self, b: Self) -> Self {
        if !b.valid() || b.contains(0.0) {
            return Self::point(f64::NAN);
        }
        if self == Self::ZERO {
            return self;
        }
        let inv = Self {
            lo: endpoint(1.0 / b.hi, false),
            hi: endpoint(1.0 / b.lo, true),
        };
        self * inv
    }
}
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum PressureKind {
    #[default]
    FrozenGeometryMultiplier,
}
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct MomentumStageReport {
    pub geometry_epoch: u64,
    pub source_revision: u64,
    pub impulse_interval_dt: f64,
    pub pressure_kind: PressureKind,
    pub iterations: usize,
    pub volume_max: f64,
    pub impulse_max: f64,
    pub global_impulse_upper: [f64; 3],
    pub conversion_max: f64,
    pub energy_input: Interval,
    pub energy_star: Interval,
    pub energy_output: Interval,
    pub projection_loss: Interval,
    pub force_work: Interval,
    pub force_rounding_work: Interval,
    pub pressure_residual_work: Interval,
    pub boundary_work: Interval,
    pub projection_rounding_work: Interval,
    pub force_work_error_upper: f64,
    pub projection_work_error_upper: f64,
    pub resistance_sum_upper: f64,
    pub residual_squared_upper: f64,
    pub lambda_error_squared_upper: f64,
    pub velocity_error_squared_upper: f64,
}
pub(crate) struct Fields<'a> {
    pub input: &'a [f64],
    pub acceleration: &'a [f64],
    pub star: &'a [f64],
    pub j: &'a [f64],
    pub u: &'a [f64],
    pub body: &'a [f64],
    pub pressure: &'a [f64],
    pub wall: &'a [f64],
    pub atmosphere: &'a [f64],
    pub lambda: &'a [f64],
    pub pa: &'a [f64],
}
fn sum_scale(values: &[Interval]) -> Interval {
    values.iter().fold(Interval::ZERO, |a, &v| a + v.abs())
}
fn budget(scale: Interval, geom: Interval, eval: Interval) -> Result<f64, Error> {
    let e = Interval::point(32.0 * f64::EPSILON);
    Ok((scale * (e / (Interval::point(1.0) - e)) + geom + eval)
        .checked()?
        .hi)
}
#[allow(clippy::too_many_arguments)] // Explicit independent inputs and caller-owned certificate slices.
pub(crate) fn certify(
    g: &PlanarSlab<'_>,
    v: Fields<'_>,
    dt: f64,
    ps: f64,
    local: &mut [f64],
    volume: &mut [f64],
    conversion: &mut [f64],
    report: &mut MomentumStageReport,
) -> Result<(), Error> {
    type I = Interval;
    let t = I::point(dt);
    let datum = t * I::point(ps);
    let half = I::point(0.5);
    let mut correction2 = I::ZERO;
    let mut global = [I::ZERO; 3];
    let mut force_budget = I::ZERO;
    let mut projection_budget = I::ZERO;
    for (f, local_upper) in local.iter_mut().enumerate() {
        let x = g.face(f)?;
        let m = x.mass_exact;
        let j0 = I::point(v.input[f]);
        let u = I::point(v.u[f]);
        let star = I::point(v.star[f]);
        let a = I::point(v.acceleration[f]);
        let force = t * m * a;
        let pressure = x.bt_exact(v.lambda, datum);
        let ex = I::point(v.atmosphere[f]);
        let wall = I::point(v.wall[f]);
        let j = I::point(v.j[f]);
        let residual = j - j0 - force - pressure - ex - wall;
        let geom = (m - I::point(x.mass)).abs() * (t * a.abs() + u.abs() + star.abs())
            + (x.aperture_exact - I::point(x.aperture)).abs()
                * sum_scale(&[pressure / x.aperture_exact, datum]);
        let scale = sum_scale(&[j0, force, m * u, pressure, ex, wall]);
        let bound = budget(scale, geom, residual.width())?;
        *local_upper = residual.checked()?.abs_upper();
        if *local_upper > bound {
            return Err(Error::Impulse);
        }
        report.impulse_max = report.impulse_max.max(*local_upper);
        global[x.component] = global[x.component] + I::point(*local_upper);
        // Force and projection identities use actual stored star/u, exact M.
        let u0 = j0 / m;
        let du = u - star;
        let ef = m * star - j0 - force;
        let ep = m * du - pressure - ex - wall;
        let efb = budget(sum_scale(&[m * star, j0, force]), geom, ef.width())?;
        let epb = budget(
            sum_scale(&[m * u, m * star, pressure, ex, wall]),
            geom,
            ep.width(),
        )?;
        if ef.checked()?.abs_upper() > efb || ep.checked()?.abs_upper() > epb {
            return Err(Error::Work);
        }
        report.energy_input = report.energy_input + half * m * u0.square();
        report.energy_star = report.energy_star + half * m * star.square();
        report.energy_output = report.energy_output + half * m * u.square();
        report.projection_loss = report.projection_loss + half * m * du.square();
        report.force_work = report.force_work + half * (star + u0) * force;
        report.force_rounding_work = report.force_rounding_work + half * (star + u0) * ef;
        report.boundary_work = report.boundary_work + u * (ex + wall);
        report.projection_rounding_work = report.projection_rounding_work + u * ep;
        force_budget = force_budget + half * (star + u0).abs() * I::point(efb);
        projection_budget = projection_budget + u.abs() * I::point(epb);
        let ideal = if x.kind == FaceKind::Wall {
            I::ZERO
        } else {
            j0 / m + t * a + x.bt_exact(v.lambda, I::ZERO) / m
        };
        correction2 = correction2 + m * (u - ideal).square();
        // Explicit outputs body/pressure may not silently disagree with source problem.
        let br = I::point(v.body[f]) - force;
        let pr = I::point(v.pressure[f]) - pressure;
        if br.checked()?.abs_upper() > budget(force.abs(), geom, br.width())?
            || pr.checked()?.abs_upper() > budget(pressure.abs(), geom, pr.width())?
        {
            return Err(Error::Impulse);
        }
    }
    let mut residual2 = I::ZERO;
    for c in 0..g.cell_count() {
        let mut flux = I::ZERO;
        let mut ideal_flux = I::ZERO;
        for (f, s) in incidence::incident(g, c)? {
            let x = g.face(f)?;
            let area = I::point(s) * x.aperture_exact;
            flux = flux + area * I::point(v.u[f]);
            if x.kind != FaceKind::Wall {
                let ideal = I::point(v.input[f]) / x.mass_exact
                    + t * I::point(v.acceleration[f])
                    + x.bt_exact(v.lambda, I::ZERO) / x.mass_exact;
                ideal_flux = ideal_flux + area * ideal;
            }
        }
        volume[c] = (t * flux.abs()).checked()?.hi;
        let limit = (I::point(64.0 * f64::EPSILON) * g.cell(c)?.volume_exact)
            .checked()?
            .lo;
        if volume[c] > limit {
            return Err(Error::Volume);
        }
        report.volume_max = report.volume_max.max(volume[c]);
        report.pressure_residual_work =
            report.pressure_residual_work + (I::point(v.lambda[c]) + datum) * flux;
        conversion[c] = (t * (I::point(v.pa[c]) - I::point(ps)) - I::point(v.lambda[c]))
            .checked()?
            .abs_upper();
        report.conversion_max = report.conversion_max.max(conversion[c]);
        residual2 = residual2 + ideal_flux.square();
    }
    let mut resistance = I::ZERO;
    for k in 0..g.nc {
        for j in 0..g.nb {
            let mut path = I::ZERO;
            for i in (0..g.layers).rev() {
                let f = i + 1 + (g.layers + 1) * (j + g.nb * k);
                let x = g.face(f)?;
                path = path + x.mass_exact / x.aperture_exact.square();
                resistance = resistance + path;
            }
        }
    }
    report.resistance_sum_upper = resistance.checked()?.hi;
    report.residual_squared_upper = residual2.checked()?.hi;
    report.lambda_error_squared_upper = (resistance.square() * residual2).checked()?.hi;
    report.velocity_error_squared_upper = (I::point(2.0) * (resistance * residual2 + correction2))
        .checked()?
        .hi;
    for (a, value) in global.iter().enumerate() {
        report.global_impulse_upper[a] = value.checked()?.hi;
    }
    report.force_work_error_upper = force_budget.checked()?.hi;
    report.projection_work_error_upper = projection_budget.checked()?.hi;
    let force_def =
        report.energy_star - report.energy_input - report.force_work - report.force_rounding_work;
    let proj_def = report.energy_output - report.energy_star + report.projection_loss
        - report.pressure_residual_work
        - report.boundary_work
        - report.projection_rounding_work;
    if !force_def.checked()?.contains(0.0) || !proj_def.checked()?.contains(0.0) {
        return Err(Error::Work);
    }
    Ok(())
}

#[cfg(test)]
mod interval_regressions {
    use super::*;
    #[test]
    fn square_of_nonzero_normal_must_not_underflow_to_exact_zero() {
        assert_eq!(
            Interval::point(1e-200).square().checked(),
            Err(Error::Arithmetic)
        );
    }
}
