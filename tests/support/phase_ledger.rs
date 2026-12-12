//! Test-owned, allocation-free certificate. See docs/private-phase-ledger.md.
use core::cmp::Ordering;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Error {
    Shape,
    Input,
    Boundary,
    Range,
    Cfl,
    Inventory,
    Ledger,
    Candidate,
    Budget(usize),
}
type Result<T> = core::result::Result<T, Error>;

// All operators here assume strict binary64 RN, including TwoSum's recovery
// operations. This is intentionally not an FP-mode detector.
fn checked(x: f64) -> Result<f64> {
    if x == 0.0 || x.is_normal() {
        Ok(x)
    } else {
        Err(Error::Range)
    }
}
fn two_sum(a: f64, b: f64) -> Result<(f64, f64)> {
    let x = checked(a + b)?;
    let bv = checked(x - a)?;
    let av = checked(x - bv)?;
    let br = checked(b - bv)?;
    let ar = checked(a - av)?;
    Ok((x, checked(ar + br)?))
}
fn up_add(a: f64, b: f64) -> Result<f64> {
    let (x, e) = two_sum(a, b)?;
    if e > 0.0 { checked(x.next_up()) } else { Ok(x) }
}

#[derive(Default, Clone, Copy)]
pub struct Expansion {
    terms: [f64; 16],
    len: usize,
}
impl Expansion {
    // Grow-expansion with zero elimination; no magnitude precondition.
    pub fn add(&mut self, mut x: f64) -> Result<()> {
        checked(x)?;
        let mut n = 0;
        for i in 0..self.len {
            let (s, e) = two_sum(x, self.terms[i])?;
            if e != 0.0 {
                self.terms[n] = e;
                n += 1;
            }
            x = s;
        }
        if x != 0.0 {
            *self.terms.get_mut(n).ok_or(Error::Range)? = x;
            n += 1;
        }
        self.len = n;
        Ok(())
    }
    pub fn sign(&self) -> Ordering {
        if self.len == 0 {
            Ordering::Equal
        } else if self.terms[self.len - 1] > 0.0 {
            Ordering::Greater
        } else {
            Ordering::Less
        }
    }
    pub fn abs_upper(&self) -> Result<f64> {
        // The exact sign is known from the nonoverlapping expansion. Orient
        // its signed terms, rather than summing magnitudes and destroying
        // cancellation between adjacent components. Every upward addition
        // encloses its signed exact partial sum, including negative terms.
        let negative = self.sign() == Ordering::Less;
        self.terms[..self.len]
            .iter()
            .rev()
            .try_fold(0., |s, &e| up_add(s, if negative { -e } else { e }))
    }
}
fn difference_upper(a: f64, b: f64) -> Result<f64> {
    let (s, e) = two_sum(a, -b)?;
    up_add(s.abs(), e.abs())
}

#[derive(Clone, Copy)]
struct Interval {
    lo: f64,
    hi: f64,
}
impl Interval {
    fn point(x: f64) -> Self {
        Self { lo: x, hi: x }
    }
    fn mul(self, x: f64) -> Result<Self> {
        Ok(Self {
            lo: product(self.lo, x)?.lo,
            hi: product(self.hi, x)?.hi,
        })
    }
}
fn pow2(x: f64) -> bool {
    x.is_normal() && (x.to_bits() & ((1u64 << 52) - 1)) == 0
}
fn enclosure(x: f64, exact_scale: bool) -> Result<Interval> {
    if !x.is_normal() {
        return Err(Error::Range);
    }
    // At MIN_POSITIVE a rounded subnormal exact product could round UP
    // to normal; don't assume that scaling was exact there.
    if exact_scale && x > f64::MIN_POSITIVE {
        return Ok(Interval::point(x));
    }
    Ok(Interval {
        lo: checked(x.next_down())?,
        hi: checked(x.next_up())?,
    })
}
fn product(a: f64, b: f64) -> Result<Interval> {
    if a == 0. || b == 1. {
        return Ok(Interval::point(a));
    }
    if b == 0. || a == 1. {
        return Ok(Interval::point(b));
    }
    enclosure(a * b, pow2(a) || pow2(b))
}
fn ratio(dt: f64, h: f64) -> Result<Interval> {
    if dt == 0. || h == 1. {
        return Ok(Interval::point(dt));
    }
    if dt == h {
        return Ok(Interval::point(1.));
    }
    enclosure(dt / h, pow2(h))
}
fn rn_mul(a: f64, b: f64) -> Result<f64> {
    let x = checked(a * b)?;
    if x == 0. && a != 0. && b != 0. {
        Err(Error::Range)
    } else {
        Ok(x)
    }
}

#[derive(Clone, Copy)]
pub struct Inputs<'a> {
    pub dims: [usize; 3],
    pub periodic: [bool; 3],
    pub speed: [&'a [f64]; 3],
    pub dt: f64,
    pub h: f64,
    pub max_cfl: f64,
    // None means exactly one, never an implicit retry.
    pub theta: Option<&'a [f64]>,
    pub ceilings: [f64; 6],
}
#[derive(Default, Clone, Copy)]
pub struct Face {
    donor: usize,
    weight_hi: f64,
    pub(super) phi: f64,
    pub(super) q: f64,
}
#[derive(Default, Clone, Copy)]
pub struct Row {
    ids: [usize; 6],
    len: usize,
}
impl Row {
    fn push(&mut self, id: usize) -> Result<()> {
        *self.ids.get_mut(self.len).ok_or(Error::Shape)? = id;
        self.len += 1;
        Ok(())
    }
    fn faces<'a>(&'a self, faces: &'a [Face]) -> impl Iterator<Item = &'a Face> {
        self.ids[..self.len].iter().map(|&id| &faces[id])
    }
}
pub struct Scratch<'a> {
    pub faces: &'a mut [Face],
    pub rows: &'a mut [Row],
    pub staged: &'a mut [f64],
}
pub type Report = [f64; 6]; // W, Wmax, P, D, E, L (all m^3/step)

fn count(d: [usize; 3]) -> Result<usize> {
    d.into_iter()
        .try_fold(1usize, |s, v| s.checked_mul(v).ok_or(Error::Shape))
}
fn idx([i, j, k]: [usize; 3], d: [usize; 3]) -> usize {
    i + d[0] * (j + d[1] * k)
}

impl Inputs<'_> {
    fn validate(&self, c: &[f64], scratch: &Scratch) -> Result<()> {
        let d = self.dims;
        let n = count(d)?;
        let slots = n.checked_mul(3).ok_or(Error::Shape)?;
        if d.iter().any(|&v| v < 2)
            || c.len() != n
            || scratch.rows.len() != n
            || scratch.staged.len() != n
            || scratch.faces.len() != slots
            || self.theta.is_some_and(|t| t.len() != slots)
        {
            return Err(Error::Shape);
        }
        for a in 0..3 {
            let mut fd = d;
            fd[a] = fd[a].checked_add(1).ok_or(Error::Shape)?;
            if self.speed[a].len() != count(fd)? {
                return Err(Error::Shape);
            }
        }
        for &x in c.iter().chain(self.theta.unwrap_or_default()) {
            if !(0.0..=1.0).contains(&checked(x)?) {
                return Err(Error::Input);
            }
        }
        if checked(self.dt)? < 0.
            || checked(self.h)? <= 0.
            || checked(self.max_cfl)? <= 0.
            || self.max_cfl > 1.
        {
            return Err(Error::Input);
        }
        for x in self.ceilings {
            if checked(x)? < 0. {
                return Err(Error::Input);
            }
        }
        Ok(())
    }

    fn build(&self, c: &[f64], faces: &mut [Face], rows: &mut [Row]) -> Result<[f64; 3]> {
        let scale = ratio(self.dt, self.h)?;
        let s = checked(self.dt / self.h)?;
        let mut totals = [0_f64; 3];
        rows.fill(Row::default());
        let d = self.dims;
        for cell in 0..c.len() {
            let xyz = [cell % d[0], cell / d[0] % d[1], cell / d[0] / d[1]];
            for a in 0..3 {
                let mut fd = d;
                fd[a] += 1;
                let mut next = xyz;
                next[a] += 1;
                let u = checked(self.speed[a][idx(next, fd)])?;
                if next[a] == d[a] {
                    next[a] = 0;
                    let twin = checked(self.speed[a][idx(next, fd)])?;
                    if self.periodic[a] {
                        if u.to_bits() != twin.to_bits() {
                            return Err(Error::Boundary);
                        }
                    } else if u != 0. || twin != 0. {
                        return Err(Error::Boundary);
                    }
                }
                if u == 0. {
                    faces[3 * cell + a] = Face::default();
                    continue;
                }
                let other = idx(next, d);
                let donor = if u > 0. { cell } else { other };
                let id = 3 * cell + a;
                let wi = scale.mul(u.abs())?;
                let pi = wi.mul(c[donor])?;
                let w = rn_mul(s, u.abs())?;
                let phi = rn_mul(w, c[donor])?;
                let q = rn_mul(self.theta.map_or(1., |t| t[id]), phi)?;
                if !(0.0..=phi).contains(&q) {
                    return Err(Error::Range);
                }
                faces[id] = Face {
                    donor,
                    weight_hi: wi.hi,
                    phi,
                    q,
                };
                rows[cell].push(id)?;
                rows[other].push(id)?;
                let delta = difference_upper(phi, q)?;
                totals[0] = up_add(totals[0], delta)?;
                totals[1] = totals[1].max(delta);
                let p = difference_upper(phi, pi.lo)?.max(difference_upper(phi, pi.hi)?);
                totals[2] = up_add(totals[2], p)?;
            }
        }
        Ok(totals)
    }
}
fn precheck(i: usize, c: f64, row: &Row, faces: &[Face], max_cfl: f64) -> Result<()> {
    let mut weights = 0.;
    let mut excess = Expansion::default();
    excess.add(-c)?;
    for f in row.faces(faces).filter(|f| f.donor == i) {
        weights = up_add(weights, f.weight_hi)?;
        excess.add(f.phi)?;
    }
    if weights > max_cfl {
        Err(Error::Cfl)
    } else if excess.sign() == Ordering::Greater {
        Err(Error::Inventory)
    } else {
        Ok(())
    }
}
fn candidate(i: usize, mut x: f64, row: &Row, faces: &[Face]) -> Result<f64> {
    for outgoing in [true, false] {
        for f in row
            .faces(faces)
            .filter(|f| (f.donor == i) == outgoing && f.q != 0.)
        {
            x = checked(if outgoing { x - f.q } else { x + f.q })?;
        }
    }
    Ok(x)
}
// Rebuild both exact rows from incidences; do not use partial sums or
// bounds returned by the candidate evaluator.
fn certify(i: usize, c: f64, x: f64, row: &Row, faces: &[Face]) -> Result<(f64, f64)> {
    let mut rq = Expansion::default();
    rq.add(c)?;
    let mut rp = rq;
    for f in row.faces(faces) {
        rq.add(if f.donor == i { -f.q } else { f.q })?;
        rp.add(if f.donor == i { -f.phi } else { f.phi })?;
    }
    let mut over = rq;
    over.add(-1.)?;
    if rq.sign() == Ordering::Less || over.sign() == Ordering::Greater {
        return Err(Error::Ledger);
    }
    if !(0.0..=1.0).contains(&x) {
        return Err(Error::Candidate);
    }
    rq.add(-x)?;
    rp.add(-x)?;
    Ok((rq.abs_upper()?, rp.abs_upper()?))
}

pub fn apply(p: Inputs, c: &mut [f64], published: &mut Report, scratch: Scratch) -> Result<()> {
    p.validate(c, &scratch)?;
    let Scratch {
        faces,
        rows,
        staged,
    } = scratch;
    let [w, wm, reference] = p.build(c, faces, rows)?;
    for (i, &v) in c.iter().enumerate() {
        precheck(i, v, &rows[i], faces, p.max_cfl)?;
    }
    for (i, &v) in c.iter().enumerate() {
        staged[i] = candidate(i, v, &rows[i], faces)?;
    }
    let (mut e, mut l) = (0., 0.);
    for (i, &v) in c.iter().enumerate() {
        let (ei, li) = certify(i, v, staged[i], &rows[i], faces)?;
        e = up_add(e, ei)?;
        l = up_add(l, li)?;
    }
    // A validated zero total needs no volume arithmetic at all.
    let mut report = [w, wm, reference, up_add(w, reference)?, e, l];
    if report.iter().any(|&x| x != 0.) {
        let volume = product(p.h, p.h)?.mul(p.h)?;
        for x in &mut report {
            *x = product(volume.hi, *x)?.hi;
        }
    }
    for (k, (&upper, limit)) in report.iter().zip(p.ceilings).enumerate() {
        if upper > limit {
            return Err(Error::Budget(k));
        }
    }
    c.copy_from_slice(staged);
    *published = report;
    Ok(())
}
