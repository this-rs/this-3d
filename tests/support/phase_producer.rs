//! Private, allocation-free partial producer. Not a runtime/public phase API.
//! All scratch is caller-owned; see docs/private-phase-producer.md.
use super::phase_ledger as cert;
use core::{cmp::Ordering, mem::size_of};

pub const DELTA: f64 = f64::EPSILON;
pub const M: u64 = 1 << 52;
const NONE: u32 = u32::MAX;
const INF: i64 = i64::MAX;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Error {
    Certificate(cert::Error),
    Shape,
    Workspace,
    Input,
    Overflow,
    Index,
    Augmentations,
    GraphWork,
    HeapWork,
    AuditWork,
    Infeasible,
    Nonprogress,
    Audit,
    ThetaImage(usize),
    Reconstruction,
    Injected,
}
type Result<T> = core::result::Result<T, Error>;
impl From<cert::Error> for Error {
    fn from(e: cert::Error) -> Self {
        Self::Certificate(e)
    }
}
#[derive(Default, Debug, Clone, Copy, PartialEq, Eq)]
pub enum Fault {
    #[default]
    None,
    Index,
    Overflow,
    Primal,
    Residual,
    Reconstruction,
    Late,
}
#[derive(Clone, Copy)]
pub struct Caps {
    pub augmentations: u32,
    pub graph: u64,
    pub heap: u64,
    pub audit: u64,
    pub fault: Fault,
}
impl Default for Caps {
    fn default() -> Self {
        Self {
            augmentations: 1024,
            graph: 5_242_880,
            heap: 24_000_000,
            audit: 2_631_680,
            fault: Fault::None,
        }
    }
}
#[derive(Default, Debug, Clone, Copy)]
pub struct Stats {
    pub augmentations: u32,
    pub graph: u64,
    pub heap: u64,
    pub audit: u64,
    pub products: u64,
    pub heap_peak: usize,
    pub flow: u64,
    pub cost: i128,
    pub certificate_calls: u32,
}
#[derive(Default, Clone, Copy)]
pub struct Arc {
    pub to: u32,
    pub rev: u32,
    pub next: u32,
    pub cost: i32,
    pub cap: u64,
}
// Slices rather than padded aggregate structs keep the payload bound portable.
pub struct Workspace<'a> {
    pub arcs: &'a mut [Arc],
    pub head: &'a mut [u32],
    pub prev: &'a mut [u32],
    pub heap: &'a mut [u32],
    pub position: &'a mut [u32],
    pub dist: &'a mut [i64],
    pub potential: &'a mut [i64],
    pub settled: &'a mut [u8],
    pub k: &'a mut [u64],
    pub h: &'a mut [u64],
    pub demand: &'a mut [u64],
    pub source: &'a mut [u32],
    pub phi: &'a mut [f64],
    pub q: &'a mut [f64],
    pub theta: &'a mut [f64],
    pub face_arc: &'a mut [u32],
    pub outer: &'a mut [f64],
    pub certificate: cert::Scratch<'a>,
}
fn add(a: u64, b: u64) -> Result<u64> {
    a.checked_add(b).ok_or(Error::Overflow)
}
fn sub(a: u64, b: u64) -> Result<u64> {
    a.checked_sub(b).ok_or(Error::Overflow)
}
fn signed_add(a: i64, b: i64) -> Result<i64> {
    a.checked_add(b).ok_or(Error::Overflow)
}
fn signed_sub(a: i64, b: i64) -> Result<i64> {
    a.checked_sub(b).ok_or(Error::Overflow)
}
fn wide_add(a: i128, b: i128) -> Result<i128> {
    a.checked_add(b).ok_or(Error::Overflow)
}
fn tick(value: &mut u64, limit: u64, error: Error) -> Result<()> {
    *value = add(*value, 1)?;
    if *value > limit { Err(error) } else { Ok(()) }
}
fn count(d: [usize; 3]) -> Result<usize> {
    d.into_iter()
        .try_fold(1usize, |x, y| x.checked_mul(y).ok_or(Error::Shape))
}
fn idx(x: [usize; 3], d: [usize; 3]) -> Result<usize> {
    if x.iter().zip(d).any(|(&i, n)| i >= n) {
        return Err(Error::Index);
    }
    d[1].checked_mul(x[2])
        .and_then(|v| v.checked_add(x[1]))
        .and_then(|v| v.checked_mul(d[0]))
        .and_then(|v| v.checked_add(x[0]))
        .ok_or(Error::Overflow)
}
pub fn payload_bytes(n: usize) -> Result<usize> {
    if !(8..=512).contains(&n) {
        return Err(Error::Shape);
    }
    let cell = 3 * size_of::<u64>()
        + size_of::<u32>()
        + 3 * (3 * size_of::<f64>() + size_of::<u32>())
        + 3 * size_of::<cert::Face>()
        + size_of::<cert::Row>()
        + 2 * size_of::<f64>();
    let node = 4 * size_of::<u32>() + 2 * size_of::<i64>() + size_of::<u8>();
    n.checked_mul(10 * size_of::<Arc>() + cell)
        .and_then(|x| (n + 2).checked_mul(node).and_then(|y| x.checked_add(y)))
        .filter(|&x| x <= 288 * 1024)
        .ok_or(Error::Workspace)
}
fn checked(x: f64) -> Result<f64> {
    if x == 0. || x.is_normal() {
        Ok(x)
    } else {
        Err(cert::Error::Range.into())
    }
}
fn rn_mul(a: f64, b: f64) -> Result<f64> {
    let x = checked(a * b)?;
    if x == 0. && a != 0. && b != 0. {
        Err(cert::Error::Range.into())
    } else {
        Ok(x)
    }
}
// Same conservative interval rules as the frozen certifier, for the precheck.
fn pow2(x: f64) -> bool {
    x.is_normal() && x.to_bits() & (M - 1) == 0
}
fn upper(x: f64, exact: bool) -> Result<f64> {
    if !x.is_normal() {
        return Err(cert::Error::Range.into());
    }
    if exact && x > f64::MIN_POSITIVE {
        Ok(x)
    } else {
        checked(x.next_down())?;
        checked(x.next_up())
    }
}
fn product_upper(a: f64, b: f64) -> Result<f64> {
    if a == 0. || b == 1. {
        Ok(a)
    } else if b == 0. || a == 1. {
        Ok(b)
    } else {
        upper(a * b, pow2(a) || pow2(b))
    }
}
fn ratio_upper(dt: f64, h: f64) -> Result<f64> {
    if dt == 0. || h == 1. {
        Ok(dt)
    } else if dt == h {
        Ok(1.)
    } else {
        upper(dt / h, pow2(h))
    }
}
fn up_add(a: f64, b: f64) -> Result<f64> {
    let mut e = cert::Expansion::default();
    e.add(a)?;
    e.add(b)?;
    Ok(e.abs_upper()?)
}
/// Exact decomposition, no rounded quotient. The subtraction is exact by
/// Sterbenz (or subtracts zero); all integers <=M convert exactly to f64.
pub fn split(x: f64) -> Result<(u64, f64)> {
    if !(0. ..=1.).contains(&checked(x)?) {
        return Err(Error::Input);
    }
    if x == 0. {
        return Ok((0, 0.));
    }
    let bits = x.to_bits();
    let exponent = ((bits >> 52) & 2047) as i32 - 1023;
    let significand = (bits & (M - 1)) | M;
    let shift = -exponent;
    let k = if shift >= 64 {
        0
    } else {
        significand
            .checked_shr(u32::try_from(shift).map_err(|_| Error::Overflow)?)
            .ok_or(Error::Overflow)?
    };
    Ok((k, checked(x - (k as f64) * DELTA)?))
}
pub fn theta_image(phi: f64, q: f64, products: &mut u64) -> Result<f64> {
    if q == 0. {
        return Ok(0.);
    }
    if q > phi || q < 0. || !q.is_normal() || !phi.is_normal() {
        return Err(Error::Input);
    }
    let (mut lo, mut hi) = (0u64, 1_f64.to_bits());
    let mut evaluations = 0;
    while lo < hi {
        let mid = lo + (hi - lo) / 2;
        let value = rn_mul(f64::from_bits(mid), phi)?;
        evaluations += 1;
        *products = add(*products, 1)?;
        if value < q {
            lo = mid.checked_add(1).ok_or(Error::Overflow)?;
        } else {
            hi = mid;
        }
    }
    *products = add(*products, 1)?;
    if evaluations >= 63 {
        return Err(Error::Nonprogress);
    }
    let theta = f64::from_bits(lo);
    if rn_mul(theta, phi)?.to_bits() != q.to_bits() {
        return Err(Error::ThetaImage(0));
    }
    checked(theta)?;
    Ok(theta)
}
impl Workspace<'_> {
    fn validate(&self, n: usize) -> Result<()> {
        let f = n.checked_mul(3).ok_or(Error::Overflow)?;
        let v = n.checked_add(2).ok_or(Error::Overflow)?;
        let a = n.checked_mul(10).ok_or(Error::Overflow)?;
        payload_bytes(n)?;
        if self.arcs.len() != a
            || [
                self.head.len(),
                self.prev.len(),
                self.heap.len(),
                self.position.len(),
                self.dist.len(),
                self.potential.len(),
                self.settled.len(),
            ]
            .iter()
            .any(|&x| x != v)
            || [
                self.k.len(),
                self.h.len(),
                self.demand.len(),
                self.source.len(),
                self.outer.len(),
                self.certificate.rows.len(),
                self.certificate.staged.len(),
            ]
            .iter()
            .any(|&x| x != n)
            || [
                self.phi.len(),
                self.q.len(),
                self.theta.len(),
                self.face_arc.len(),
                self.certificate.faces.len(),
            ]
            .iter()
            .any(|&x| x != f)
        {
            return Err(Error::Workspace);
        }
        Ok(())
    }
    fn arc(&self, id: u32) -> Result<Arc> {
        self.arcs.get(id as usize).copied().ok_or(Error::Index)
    }
    fn push(&mut self, used: &mut usize, u: usize, v: usize, cap: u64, cost: i32) -> Result<u32> {
        let i = *used;
        let j = i.checked_add(1).ok_or(Error::Overflow)?;
        let u32u = u32::try_from(u).map_err(|_| Error::Index)?;
        let u32v = u32::try_from(v).map_err(|_| Error::Index)?;
        let a = u32::try_from(i).map_err(|_| Error::Index)?;
        let b = u32::try_from(j).map_err(|_| Error::Index)?;
        let unext = *self.head.get(u).ok_or(Error::Index)?;
        let vnext = *self.head.get(v).ok_or(Error::Index)?;
        *self.arcs.get_mut(i).ok_or(Error::Workspace)? = Arc {
            to: u32v,
            rev: b,
            next: unext,
            cost,
            cap,
        };
        *self.arcs.get_mut(j).ok_or(Error::Workspace)? = Arc {
            to: u32u,
            rev: a,
            next: vnext,
            cost: cost.checked_neg().ok_or(Error::Overflow)?,
            cap: 0,
        };
        self.head[u] = a;
        self.head[v] = b;
        *used = j.checked_add(1).ok_or(Error::Overflow)?;
        Ok(a)
    }
    fn less(&self, a: u32, b: u32, stats: &mut Stats, caps: Caps) -> Result<bool> {
        tick(&mut stats.heap, caps.heap, Error::HeapWork)?;
        let da = *self.dist.get(a as usize).ok_or(Error::Index)?;
        let db = *self.dist.get(b as usize).ok_or(Error::Index)?;
        Ok((da, a) < (db, b))
    }
    fn swap(&mut self, a: usize, b: usize, stats: &mut Stats, caps: Caps) -> Result<()> {
        tick(&mut stats.heap, caps.heap, Error::HeapWork)?;
        self.heap.swap(a, b);
        self.position[self.heap[a] as usize] = u32::try_from(a).map_err(|_| Error::Index)?;
        self.position[self.heap[b] as usize] = u32::try_from(b).map_err(|_| Error::Index)?;
        Ok(())
    }
    fn decrease(
        &mut self,
        node: u32,
        len: &mut usize,
        stats: &mut Stats,
        caps: Caps,
    ) -> Result<()> {
        let mut i = self.position[node as usize] as usize;
        if self.position[node as usize] == NONE {
            i = *len;
            *self.heap.get_mut(i).ok_or(Error::Workspace)? = node;
            self.position[node as usize] = u32::try_from(i).map_err(|_| Error::Index)?;
            *len = len.checked_add(1).ok_or(Error::Overflow)?;
            stats.heap_peak = stats.heap_peak.max(*len);
        }
        while i > 0 {
            let parent = (i - 1) / 2;
            if !self.less(self.heap[i], self.heap[parent], stats, caps)? {
                break;
            }
            self.swap(i, parent, stats, caps)?;
            i = parent;
        }
        Ok(())
    }
    fn pop(&mut self, len: &mut usize, stats: &mut Stats, caps: Caps) -> Result<u32> {
        if *len == 0 {
            return Err(Error::Nonprogress);
        }
        let root = self.heap[0];
        *len -= 1;
        self.position[root as usize] = NONE;
        if *len == 0 {
            return Ok(root);
        }
        self.heap[0] = self.heap[*len];
        self.position[self.heap[0] as usize] = 0;
        let mut i: usize = 0;
        loop {
            let left = i
                .checked_mul(2)
                .and_then(|v| v.checked_add(1))
                .ok_or(Error::Overflow)?;
            if left >= *len {
                break;
            }
            let right = left + 1;
            let best =
                if right < *len && self.less(self.heap[right], self.heap[left], stats, caps)? {
                    right
                } else {
                    left
                };
            if !self.less(self.heap[best], self.heap[i], stats, caps)? {
                break;
            }
            self.swap(i, best, stats, caps)?;
            i = best;
        }
        Ok(root)
    }
    fn solve(&mut self, target: u64, caps: Caps, stats: &mut Stats) -> Result<()> {
        let v = self.head.len();
        let source = v - 2;
        let sink = v - 1;
        while stats.flow < target {
            if stats.augmentations >= caps.augmentations {
                return Err(Error::Augmentations);
            }
            self.dist.fill(INF);
            self.prev.fill(NONE);
            self.position.fill(NONE);
            self.settled.fill(0);
            self.dist[source] = 0;
            let mut len = 0;
            self.decrease(source as u32, &mut len, stats, caps)?;
            while len > 0 {
                let u = self.pop(&mut len, stats, caps)? as usize;
                if self.settled[u] != 0 {
                    return Err(Error::Audit);
                }
                self.settled[u] = 1;
                let mut id = self.head[u];
                let mut steps = 0;
                while id != NONE {
                    tick(&mut stats.graph, caps.graph, Error::GraphWork)?;
                    steps += 1;
                    if steps > self.arcs.len() {
                        return Err(Error::Index);
                    }
                    let a = self.arc(id)?;
                    let to = a.to as usize;
                    if to >= v {
                        return Err(Error::Index);
                    }
                    if a.cap > 0 {
                        let reduced = signed_add(
                            a.cost as i64,
                            signed_sub(self.potential[u], self.potential[to])?,
                        )?;
                        if reduced < 0 {
                            return Err(Error::Audit);
                        }
                        let distance = signed_add(self.dist[u], reduced)?;
                        if distance < self.dist[to] {
                            if self.settled[to] != 0 {
                                return Err(Error::Audit);
                            }
                            self.dist[to] = distance;
                            self.prev[to] = id;
                            self.decrease(a.to, &mut len, stats, caps)?;
                        }
                    }
                    id = a.next;
                }
            }
            if self.dist[sink] == INF {
                return Err(Error::Infeasible);
            }
            let maxdist = self
                .dist
                .iter()
                .filter(|&&d| d != INF)
                .copied()
                .max()
                .ok_or(Error::Nonprogress)?;
            for i in 0..v {
                self.potential[i] = signed_add(
                    self.potential[i],
                    if self.dist[i] == INF {
                        maxdist
                    } else {
                        self.dist[i]
                    },
                )?;
            }
            let mut amount = sub(target, stats.flow)?;
            let mut node = sink;
            let mut hops = 0;
            let mut cost = 0i64;
            while node != source {
                hops += 1;
                if hops >= v {
                    return Err(Error::Nonprogress);
                }
                let a = self.arc(self.prev[node])?;
                amount = amount.min(a.cap);
                cost = signed_add(cost, a.cost as i64)?;
                node = self.arc(a.rev)?.to as usize;
                if node >= v {
                    return Err(Error::Index);
                }
            }
            if amount == 0 {
                return Err(Error::Nonprogress);
            }
            node = sink;
            hops = 0;
            while node != source {
                hops += 1;
                if hops >= v {
                    return Err(Error::Nonprogress);
                }
                let id = self.prev[node];
                let a = self.arc(id)?;
                let r = self.arc(a.rev)?;
                self.arcs[id as usize].cap = sub(a.cap, amount)?;
                self.arcs[a.rev as usize].cap = add(r.cap, amount)?;
                node = r.to as usize;
            }
            stats.flow = add(stats.flow, amount)?;
            stats.cost = wide_add(
                stats.cost,
                (amount as i128)
                    .checked_mul(cost as i128)
                    .ok_or(Error::Overflow)?,
            )?;
            stats.augmentations = stats.augmentations.checked_add(1).ok_or(Error::Overflow)?;
        }
        Ok(())
    }
    fn audit(&self, target: u64, caps: Caps, stats: &mut Stats) -> Result<()> {
        let n = self.k.len();
        let v = n + 2;
        let mut objective = 0i128;
        for u in 0..v {
            let mut net = 0i128;
            let mut id = self.head[u];
            let mut steps = 0;
            while id != NONE {
                tick(&mut stats.audit, caps.audit, Error::AuditWork)?;
                steps += 1;
                if steps > self.arcs.len() {
                    return Err(Error::Index);
                }
                let a = self.arc(id)?;
                let r = self.arc(a.rev)?;
                if a.to as usize >= v
                    || r.to as usize != u
                    || r.rev != id
                    || a.rev != (id ^ 1)
                    || a.cost.checked_neg() != Some(r.cost)
                {
                    return Err(Error::Audit);
                }
                if a.cap > 0
                    && signed_add(
                        a.cost as i64,
                        signed_sub(self.potential[u], self.potential[a.to as usize])?,
                    )? < 0
                {
                    return Err(Error::Audit);
                }
                if id.is_multiple_of(2) {
                    net = wide_add(net, -(r.cap as i128))?;
                    objective = wide_add(
                        objective,
                        (r.cap as i128)
                            .checked_mul(a.cost as i128)
                            .ok_or(Error::Overflow)?,
                    )?;
                } else {
                    net = wide_add(net, a.cap as i128)?;
                }
                id = a.next;
            }
            let expected = if u == n {
                -(target as i128)
            } else if u == n + 1 {
                target as i128
            } else {
                0
            };
            if net != expected {
                return Err(Error::Audit);
            }
        }
        if objective != stats.cost || stats.flow != target {
            return Err(Error::Audit);
        }
        for i in 0..n {
            tick(&mut stats.audit, caps.audit, Error::AuditWork)?;
            let a = self.arc(self.source[i])?;
            let r = self.arc(a.rev)?;
            let sink = self.arc(self.source[i].checked_add(2).ok_or(Error::Overflow)?)?;
            if add(a.cap, r.cap)? != self.h[i]
                || sink.cap != 0
                || self.arc(sink.rev)?.cap != self.demand[i]
            {
                return Err(Error::Audit);
            }
        }
        Ok(())
    }
}

/// Inputs.theta MUST be None: this routine computes candidates from fresh fields.
/// Attempt stats are deliberately separate from the transactional success report.
pub fn produce(
    p: cert::Inputs,
    c: &mut [f64],
    report: &mut cert::Report,
    eta: f64,
    mut w: Workspace<'_>,
    caps: Caps,
    stats: &mut Stats,
) -> Result<()> {
    *stats = Stats::default();
    // After these checked shape products, bounded dimensions (2..=128),
    // N<=512 and validated exact slice lengths prove the small loop/index
    // arithmetic below fits even on 32-bit WASM. Untrusted graph IDs and all
    // capacity, distance, potential and objective arithmetic remain checked.
    let d = p.dims;
    let n = count(d)?;
    if d.iter().any(|&x| x < 2) || n > 512 || c.len() != n {
        return Err(Error::Shape);
    }
    w.validate(n)?;
    if caps.augmentations > 1024
        || caps.graph > 5_242_880
        || caps.heap > 24_000_000
        || caps.audit > 2_631_680
        || p.theta.is_some()
    {
        return Err(Error::Input);
    }
    for a in 0..3 {
        let mut fd = d;
        fd[a] = fd[a].checked_add(1).ok_or(Error::Shape)?;
        if p.speed[a].len() != count(fd)? {
            return Err(Error::Shape);
        }
    }
    let (t, s) = split(eta)?;
    if checked(p.dt)? < 0. || checked(p.h)? <= 0. || checked(p.max_cfl)? <= 0. || p.max_cfl > 1. {
        return Err(Error::Input);
    }
    for value in p.ceilings {
        if checked(value)? < 0. {
            return Err(Error::Input);
        }
    }
    w.head.fill(NONE);
    w.potential.fill(0);
    w.face_arc.fill(NONE);
    let mut target = 0;
    for (i, &value) in c.iter().enumerate() {
        let (k, r) = split(value)?;
        w.k[i] = k;
        w.h[i] = if r == 0. { M } else { M - 1 };
        w.demand[i] = k;
        target = add(target, k)?;
    }
    let scale = checked(p.dt / p.h)?;
    let scale_hi = ratio_upper(p.dt, p.h)?;
    let mut used = 0;
    for cell in 0..n {
        let xyz = [cell % d[0], cell / d[0] % d[1], cell / d[0] / d[1]];
        for a in 0..3 {
            let mut fd = d;
            fd[a] += 1;
            let mut next = xyz;
            next[a] += 1;
            let speed = checked(p.speed[a][idx(next, fd)?])?;
            if next[a] == d[a] {
                next[a] = 0;
                let twin = checked(p.speed[a][idx(next, fd)?])?;
                if (p.periodic[a] && speed.to_bits() != twin.to_bits())
                    || (!p.periodic[a] && (speed != 0. || twin != 0.))
                {
                    return Err(cert::Error::Boundary.into());
                }
            }
            let other = idx(next, d)?;
            let (donor, receiver) = if speed >= 0. {
                (cell, other)
            } else {
                (other, cell)
            };
            let f = 3 * cell + a;
            let phi = if speed == 0. {
                0.
            } else {
                rn_mul(rn_mul(scale, speed.abs())?, c[donor])?
            };
            w.phi[f] = phi;
            // q holds the outgoing weight bound only until solving.
            w.q[f] = if speed == 0. {
                0.
            } else {
                product_upper(scale_hi, speed.abs())?
            };
            let (p, r) = split(phi)?;
            let cap = p.min(t.checked_sub(u64::from(s < r)).ok_or(Error::Infeasible)?);
            w.face_arc[f] = w.push(&mut used, donor, receiver, cap, 1)?;
        }
    }
    // Exact donor inventory and physical CFL, at most six face slots per cell.
    for (cell, &value) in c.iter().enumerate() {
        let xyz = [cell % d[0], cell / d[0] % d[1], cell / d[0] / d[1]];
        let mut excess = cert::Expansion::default();
        excess.add(-value)?;
        let mut weights = 0.;
        let mut out = 0u64;
        let mut incoming = 0u64;
        for axis in 0..3 {
            let mut prev = xyz;
            prev[axis] = if prev[axis] == 0 {
                d[axis] - 1
            } else {
                prev[axis] - 1
            };
            for f in [3 * cell + axis, 3 * idx(prev, d)? + axis] {
                let arc = w.arc(w.face_arc[f])?;
                let donor = w.arc(arc.rev)?.to as usize;
                let (p, _) = split(w.phi[f])?;
                if donor == cell {
                    weights = up_add(weights, w.q[f])?;
                    excess.add(w.phi[f])?;
                    out = add(out, p)?;
                } else {
                    incoming = add(incoming, p)?;
                }
            }
        }
        if weights > p.max_cfl {
            return Err(cert::Error::Cfl.into());
        }
        if excess.sign() == Ordering::Greater {
            return Err(cert::Error::Inventory.into());
        }
        w.demand[cell] = add(sub(w.k[cell], out)?, incoming)?;
    }
    for i in 0..n {
        w.source[i] = w.push(&mut used, n, i, w.h[i], 0)?;
        w.push(&mut used, i, n + 1, w.demand[i], 0)?;
    }
    if used != w.arcs.len() {
        return Err(Error::Audit);
    }
    if caps.fault == Fault::Index {
        w.arcs[0].to = NONE;
    }
    if caps.fault == Fault::Overflow {
        add(u64::MAX, 1)?;
    }
    w.solve(target, caps, stats)?;
    if caps.fault == Fault::Primal {
        w.arcs[1].cap = add(w.arcs[1].cap, 1)?;
    }
    if caps.fault == Fault::Residual {
        w.potential[0] = i64::MAX;
    }
    w.audit(target, caps, stats)?;
    for f in 0..3 * n {
        let arc = w.arc(w.face_arc[f])?;
        let withheld = w.arc(arc.rev)?.cap;
        let (p, r) = split(w.phi[f])?;
        let cap = p.min(t.checked_sub(u64::from(s < r)).ok_or(Error::Infeasible)?);
        if add(arc.cap, withheld)? != cap {
            return Err(Error::Audit);
        }
        let m = sub(p, withheld)?;
        w.q[f] = if m == 0 {
            0. * w.phi[f]
        } else {
            (m as f64) * DELTA
        };
        if split(w.q[f])? != (m, 0.) {
            return Err(Error::Audit);
        }
    }
    for f in 0..3 * n {
        // Complete realization of this one fixed target, not a division heuristic.
        w.theta[f] = theta_image(w.phi[f], w.q[f], &mut stats.products).map_err(|e| match e {
            Error::ThetaImage(_) => Error::ThetaImage(f),
            other => other,
        })?;
    }
    w.outer.copy_from_slice(c);
    let mut local = [0.; 6];
    stats.certificate_calls = 1;
    cert::apply(
        cert::Inputs {
            theta: Some(w.theta),
            ..p
        },
        w.outer,
        &mut local,
        cert::Scratch {
            faces: &mut *w.certificate.faces,
            rows: &mut *w.certificate.rows,
            staged: &mut *w.certificate.staged,
        },
    )?;
    if caps.fault == Fault::Reconstruction {
        w.q[0] = w.q[0].next_up();
    }
    for f in 0..3 * n {
        if w.certificate.faces[f].phi.to_bits() != w.phi[f].to_bits()
            || w.certificate.faces[f].q.to_bits() != w.q[f].to_bits()
        {
            return Err(Error::Reconstruction);
        }
    }
    if caps.fault == Fault::Late {
        return Err(Error::Injected);
    }
    c.copy_from_slice(w.outer);
    *report = local;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn checked_limits_and_actual_payload() {
        assert_eq!(add(u64::MAX, 1), Err(Error::Overflow));
        assert_eq!(sub(0, 1), Err(Error::Overflow));
        assert_eq!(signed_add(i64::MAX, 1), Err(Error::Overflow));
        assert_eq!(signed_sub(i64::MIN, 1), Err(Error::Overflow));
        assert_eq!(wide_add(i128::MAX, 1), Err(Error::Overflow));
        assert_eq!(count([usize::MAX, 2, 2]), Err(Error::Shape));
        assert_eq!(idx([2, 0, 0], [2, 2, 2]), Err(Error::Index));
        assert_eq!(size_of::<Arc>(), 24);
        assert!(payload_bytes(512).unwrap() <= 288 * 1024);
        assert!(payload_bytes(513).is_err());
    }
    #[test]
    fn image_regressions_and_lattice_residues() {
        let mut products = 0;
        assert_eq!(
            theta_image(22. * 2_f64.powi(-40), 15. * 2_f64.powi(-40), &mut products),
            Err(Error::ThetaImage(0))
        );
        assert!(products <= 63);
        products = 0;
        let phi = 49. * 2_f64.powi(-36);
        let q = 2_f64.powi(-36);
        let theta = theta_image(phi, q, &mut products).unwrap();
        assert_eq!(rn_mul(theta, phi).unwrap().to_bits(), q.to_bits());
        assert!(products <= 63);
        assert_eq!(split(1.).unwrap(), (M, 0.));
        assert_eq!(split(-0.).unwrap(), (0, 0.));
        let c = 0.5_f64.next_down();
        let (k, r) = split(c).unwrap();
        assert_eq!(r, 3. * DELTA / 4.);
        let label = k + 1;
        let candidate = c + DELTA;
        assert_eq!(candidate, (label + 1) as f64 * DELTA);
        assert_eq!(candidate - label as f64 * DELTA, DELTA); // do not relabel
    }
}
