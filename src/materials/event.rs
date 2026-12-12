//! Bounded first-hitting-time query for the constant-load axial IVP.
//! A floating-point sample does NOT certify absence of an excursion.
use super::{AxialError, AxialFailure, AxialSpec, exact};
use core::cmp::Ordering;

// Closed enclosures of real arithmetic from binary64 inputs. A range failure
// widens to the whole line, never to an optimistic finite bound.
#[derive(Clone, Copy)]
struct I(f64, f64);

impl I {
    fn pt(x: f64) -> Self {
        Self(x, x)
    }
    fn widen(lo: f64, hi: f64) -> Self {
        if lo.is_finite() && hi.is_finite() {
            Self(lo.next_down(), hi.next_up())
        } else {
            Self(f64::NEG_INFINITY, f64::INFINITY)
        }
    }
    fn add(self, b: Self) -> Self {
        Self::widen(self.0 + b.0, self.1 + b.1)
    }
    fn sub(self, b: Self) -> Self {
        Self::widen(self.0 - b.1, self.1 - b.0)
    }
    fn mul(self, b: Self) -> Self {
        if ![self.0, self.1, b.0, b.1].into_iter().all(f64::is_finite) {
            return Self(f64::NEG_INFINITY, f64::INFINITY);
        }
        let p = [self.0 * b.0, self.0 * b.1, self.1 * b.0, self.1 * b.1];
        Self::widen(
            p.into_iter().fold(f64::INFINITY, f64::min),
            p.into_iter().fold(f64::NEG_INFINITY, f64::max),
        )
    }
    fn div_pos(self, b: Self) -> Self {
        if b.0 <= 0. || !b.1.is_finite() {
            return Self(f64::NEG_INFINITY, f64::INFINITY);
        }
        self.mul(Self::widen(1. / b.1, 1. / b.0))
    }
}

// Reciprocal factorial Taylor coefficients for sinc and (1-cos z)/z²,
// respectively. Integer denominators below 2^53 are exact f64s.
const S: [f64; 7] = [1., 6., 120., 5040., 362880., 39916800., 6227020800.];
const C: [f64; 7] = [2., 24., 720., 40320., 3628800., 479001600., 87178291200.];
fn poly(x: f64, d: &[f64; 7]) -> f64 {
    d.iter().rev().fold(0., |p, &den| 1. / den - x * p)
}
fn poly_range(x: I, d: &[f64; 7]) -> I {
    let v = d.iter().rev().fold(I::pt(0.), |p, &den| {
        let c = 1. / den;
        I::widen(c, c).sub(x.mul(p))
    });
    // For z²<=0.041 the first omitted alternating term is at most
    // 0.041^7/15! < 2e-21, also for the second series (16!).
    v.add(I(-2e-21, 2e-21))
}

/// Increments on the analytical harmonic segment (no division by omega).
pub(super) fn increments(h: f64, w: f64, a: f64, omega2: f64) -> (f64, f64) {
    let z2 = (h * h) * omega2;
    let s = poly(z2, &S);
    let c = poly(z2, &C);
    ((h * w) * s + ((h * h) * a) * c, (h * a) * s - (w * z2) * c)
}

// A numerical zero is permitted only with an exact proof of the corresponding
// constant solution. Otherwise the entire real increment enclosure must fit
// within 2^-14 of the candidate. This is stricter than the unchanged 2^-12
// guard on the realized modal/nodal change, and is not a strength tolerance.
fn certify(value: f64, bound: I, zero_proven: bool) -> Result<(), AxialError> {
    if ![value, bound.0, bound.1].into_iter().all(f64::is_finite) {
        return Err(AxialError::NumericalRange);
    }
    if value == 0. {
        return if zero_proven {
            Ok(())
        } else {
            Err(AxialError::NumericalRange)
        };
    }
    const BUDGET: f64 = 1. / 16384.;
    if exact::sign(&[&[bound.1], &[-value], &[-value.abs(), BUDGET]]) == Ordering::Greater
        || exact::sign(&[&[value], &[-bound.0], &[-value.abs(), BUDGET]]) == Ordering::Greater
    {
        return Err(AxialError::NumericalRange);
    }
    Ok(())
}

pub(super) fn certify_increments(
    spec: AxialSpec,
    q: f64,
    w: f64,
    h: f64,
    f: [f64; 2],
    intact: bool,
    delta: [f64; 2],
) -> Result<(), AxialError> {
    let m = spec.masses_kg.map(I::pt);
    let inverse = I::pt(1.).div_pos(m[0]).add(I::pt(1.).div_pos(m[1]));
    let omega2 = if intact {
        I::pt(spec.material.young_pa)
            .mul(I::pt(spec.area_m2))
            .div_pos(I::pt(spec.rest_length_m))
            .mul(inverse)
    } else {
        I::pt(0.)
    };
    let zero = exact::acceleration_zero(spec, q, f, intact);
    let external = if exact::acceleration_zero(spec, 0., f, false) {
        I::pt(0.)
    } else {
        I::pt(f[1]).div_pos(m[1]).sub(I::pt(f[0]).div_pos(m[0]))
    };
    let a = if zero {
        I::pt(0.)
    } else {
        external.sub(omega2.mul(I::pt(q)))
    };
    let t = I::pt(h);
    let z2 = t.mul(t).mul(omega2);
    if intact && (!z2.1.is_finite() || z2.1 > 0.041) {
        return Err(AxialError::NumericalRange);
    }
    let (s, c) = if intact {
        (poly_range(z2, &S), poly_range(z2, &C))
    } else {
        (I::pt(1.), I::pt(0.5))
    };
    let dq = t.mul(I::pt(w)).mul(s).add(t.mul(t.mul(a)).mul(c));
    let dw = t.mul(a).mul(s).sub(I::pt(w).mul(z2).mul(c));
    certify(delta[0], dq, zero && w == 0.)?;
    certify(delta[1], dw, zero && (!intact || w == 0.))
}

struct Flow {
    q: I,
    w: I,
    hw: I,
    ha: I,
    hha: I,
    z2: I,
    lo: I,
    hi: I,
}

#[derive(Clone, Copy)]
struct Bounds {
    q: I,
    w: I,
}

#[derive(Clone, Copy)]
pub(super) struct Hit {
    pub mode: AxialFailure,
    /// Relative to the start of this call, in seconds.
    pub bracket: [f64; 2],
    pub time: f64,
    pub velocity_range: [f64; 2],
}

impl Flow {
    fn at(&self, s: I) -> Bounds {
        if s.0 == 0. && s.1 == 0. {
            return Bounds {
                q: self.q,
                w: self.w,
            };
        }
        let ss = s.mul(s);
        let x = self.z2.mul(ss);
        let sinc = poly_range(x, &S);
        let cosc = poly_range(x, &C);
        Bounds {
            q: self
                .q
                .add(self.hw.mul(s).mul(sinc))
                .add(self.hha.mul(ss).mul(cosc)),
            w: self
                .w
                .add(self.ha.mul(s).mul(sinc))
                .sub(self.w.mul(x).mul(cosc)),
        }
    }
    fn inside(&self, q: I) -> bool {
        q.0 > self.lo.1 && q.1 < self.hi.0
    }
    // Definite pre/post crossing on a proven monotone stretch. An overlap
    // with the threshold interval never counts as equality or an event.
    fn side(&self, q: I, mode: AxialFailure) -> i8 {
        match mode {
            AxialFailure::Tension if q.0 >= self.hi.1 => 1,
            AxialFailure::Tension if q.1 < self.hi.0 => -1,
            AxialFailure::Compression if q.1 <= self.lo.0 => 1,
            AxialFailure::Compression if q.0 > self.lo.1 => -1,
            _ => 0,
        }
    }
    fn root(
        &self,
        mut l: f64,
        mut r: f64,
        mode: AxialFailure,
    ) -> Result<(AxialFailure, f64, f64), AxialError> {
        // l precedes contact, r has reached/passed it. Use both quarter
        // points if midpoint evaluation straddles the stress limit.
        for _ in 0..64 {
            let old = (l, r);
            for f in [0.5, 0.25, 0.75] {
                let t = old.0 + f * (old.1 - old.0);
                if t <= l || t >= r {
                    continue;
                }
                match self.side(self.at(I::pt(t)).q, mode) {
                    -1 => l = t,
                    1 => r = t,
                    _ => continue,
                }
                if f == 0.5 {
                    break;
                }
            }
            if (l, r) == old {
                break;
            }
        }
        if r - l > MAX_BRACKET {
            Err(AxialError::AmbiguousEvent)
        } else {
            Ok((mode, l, r))
        }
    }
    fn search(
        &self,
        l: f64,
        r: f64,
        depth: u8,
        budget: &mut u16,
    ) -> Result<Option<(AxialFailure, f64, f64)>, AxialError> {
        if *budget == 0 {
            return Err(AxialError::AmbiguousEvent);
        }
        *budget -= 1;
        let range = self.at(I(l, r));
        if self.inside(range.q) {
            return Ok(None);
        }
        let mode = if range.w.0 > 0. {
            Some(AxialFailure::Tension)
        } else if range.w.1 < 0. {
            Some(AxialFailure::Compression)
        } else {
            None
        };
        if let Some(mode) = mode {
            // Search visits left first. Its left endpoint is strictly intact
            // (initial check, or a preceding closed interval proved safe).
            match self.side(self.at(I::pt(r)).q, mode) {
                -1 => return Ok(None),
                1 => return self.root(l, r, mode).map(Some),
                _ => return Err(AxialError::AmbiguousEvent),
            }
        }
        if depth == 40 {
            return Err(AxialError::AmbiguousEvent);
        }
        let mid = 0.5 * (l + r);
        match self.search(l, mid, depth + 1, budget)? {
            Some(hit) => Ok(Some(hit)),
            None => self.search(mid, r, depth + 1, budget),
        }
    }
}

/// All bounds refer to the real IVP from the *stored* q,w and the input SI
/// coefficients, not an enclosure of accumulated error from previous calls.
pub(super) fn first_hit(
    spec: AxialSpec,
    q: f64,
    w: f64,
    h: f64,
    f: [f64; 2],
) -> Result<Option<Hit>, AxialError> {
    let m = spec.masses_kg.map(I::pt);
    let inv_mass = I::pt(1.).div_pos(m[0]).add(I::pt(1.).div_pos(m[1]));
    let e = I::pt(spec.material.young_pa);
    let len = I::pt(spec.rest_length_m);
    let omega2 = e.mul(I::pt(spec.area_m2)).div_pos(len).mul(inv_mass);
    // Exact cross multiplication can prove equal specific forces, including
    // unequal masses. Independent widened quotients would lose that identity.
    let external = if exact::acceleration_zero(spec, 0., f, false) {
        I::pt(0.)
    } else {
        I::pt(f[1]).div_pos(m[1]).sub(I::pt(f[0]).div_pos(m[0]))
    };
    let accel = if exact::acceleration_zero(spec, q, f, true) {
        I::pt(0.)
    } else {
        external.sub(omega2.mul(I::pt(q)))
    };
    let t = I::pt(h);
    let ha = t.mul(accel);
    let flow = Flow {
        q: I::pt(q),
        w: I::pt(w),
        hw: t.mul(I::pt(w)),
        ha,
        hha: t.mul(ha),
        z2: t.mul(t).mul(omega2),
        lo: I::pt(-spec.material.compressive_strength_pa)
            .div_pos(e)
            .mul(len),
        hi: I::pt(spec.material.tensile_strength_pa).div_pos(e).mul(len),
    };
    if flow.z2.1 > 0.041 {
        return Err(AxialError::NumericalRange);
    }
    if !flow.inside(flow.q) {
        return Err(AxialError::AmbiguousEvent);
    }
    let Some((mode, l, r)) = flow.search(0., 1., 0, &mut 128)? else {
        return Ok(None);
    };
    let bracket = [(h * l).next_down().max(0.), (h * r).next_up().min(h)];
    if bracket[1] - bracket[0] > h * MAX_BRACKET || bracket[1] == 0. {
        return Err(AxialError::AmbiguousEvent);
    }
    let velocity = flow.at(I(l, r)).w;
    Ok(Some(Hit {
        mode,
        bracket,
        velocity_range: [velocity.0, velocity.1],
        time: h * (0.5 * (l + r)),
    }))
}
const MAX_BRACKET: f64 = 1. / 4294967296.; // 2^-32 step widths, before publication
