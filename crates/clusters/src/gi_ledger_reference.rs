//! Candidate independent GI sample-ledger primitive; no GPU integration.
use std::collections::BTreeMap;
const VERSION: u32 = 2;
type Rgb = [f64; 3];
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Token {
    epoch: u64,
    id: u64,
}
#[derive(Clone, Copy, Debug, PartialEq)]
struct Sample {
    direct: Rgb,
    indirect: Option<Rgb>,
}
#[derive(Clone, Debug, PartialEq)]
pub struct Ledger {
    version: u32,
    epoch: u64,
    next: u64,
    cap: usize,
    samples: BTreeMap<u64, Sample>,
}
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Fault {
    Format,
    Epoch,
    Capacity,
    Invalid,
    Unknown,
    Conflict,
    Overflow,
}
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Completion {
    New,
    Duplicate,
}
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Estimate {
    pub direct: Rgb,
    pub indirect: Option<Rgb>,
    pub n: u64,
    pub completed: u64,
}
fn valid(x: Rgb) -> bool {
    x.into_iter().all(|v| v.is_finite() && v >= 0.)
}
fn sum(a: Rgb, b: Rgb) -> Result<Rgb, Fault> {
    let c = std::array::from_fn(|i| a[i] + b[i]);
    if valid(c) {
        Ok(c)
    } else {
        Err(Fault::Overflow)
    }
}
impl Ledger {
    pub fn new(epoch: u64, cap: usize) -> Result<Self, Fault> {
        if cap == 0 {
            return Err(Fault::Invalid);
        }
        Ok(Self {
            version: VERSION,
            epoch,
            next: 0,
            cap,
            samples: BTreeMap::new(),
        })
    }
    /// A sampled direction is assigned *once*, independent of cache state.
    /// Importance weight belongs in amplitude, never denominator.
    pub fn begin(&mut self, expected_epoch: u64, direct: Rgb) -> Result<Token, Fault> {
        if expected_epoch != self.epoch {
            return Err(Fault::Epoch);
        }
        if !valid(direct) {
            return Err(Fault::Invalid);
        }
        if self.samples.len() == self.cap {
            return Err(Fault::Capacity);
        }
        let id = self.next;
        self.next = self.next.checked_add(1).ok_or(Fault::Overflow)?;
        self.samples.insert(
            id,
            Sample {
                direct,
                indirect: None,
            },
        );
        Ok(Token {
            epoch: self.epoch,
            id,
        })
    }
    /// An unresolved contribution is not zero. The continuation must carry the
    /// same identity until a finite radiance contribution is certified complete.
    pub fn finish(&mut self, t: Token, indirect: Rgb) -> Result<Completion, Fault> {
        if t.epoch != self.epoch {
            return Err(Fault::Epoch);
        }
        if !valid(indirect) {
            return Err(Fault::Invalid);
        }
        let s = self.samples.get_mut(&t.id).ok_or(Fault::Unknown)?;
        if let Some(old) = s.indirect {
            return if old == indirect {
                Ok(Completion::Duplicate)
            } else {
                Err(Fault::Conflict)
            };
        }
        s.indirect = Some(indirect);
        Ok(Completion::New)
    }
    pub fn estimate(&self) -> Result<Estimate, Fault> {
        let mut d = [0.; 3];
        let mut r = [0.; 3];
        let mut m = 0u64;
        let n = self.samples.len() as u64;
        for s in self.samples.values() {
            d = sum(d, s.direct)?;
            if let Some(x) = s.indirect {
                r = sum(r, x)?;
                m += 1;
            }
        }
        let norm = |a: Rgb| a.map(|v| v / (n.max(1) as f64));
        Ok(Estimate {
            direct: norm(d),
            indirect: if n > 0 && n == m { Some(norm(r)) } else { None },
            n,
            completed: m,
        })
    }
    /// Fixed little-endian v2 layout; version is required, old bytes refuse.
    pub fn checkpoint(&self) -> Vec<u8> {
        let mut out = b"GILD".to_vec();
        out.extend(VERSION.to_le_bytes());
        out.extend(self.epoch.to_le_bytes());
        out.extend(self.next.to_le_bytes());
        out.extend((self.cap as u64).to_le_bytes());
        out.extend((self.samples.len() as u64).to_le_bytes());
        for (&id, s) in &self.samples {
            out.extend(id.to_le_bytes());
            out.extend(u64::from(s.indirect.is_some()).to_le_bytes());
            for x in s.direct {
                out.extend(x.to_bits().to_le_bytes());
            }
            for x in s.indirect.unwrap_or([0.; 3]) {
                out.extend(x.to_bits().to_le_bytes());
            }
        }
        out
    }
    pub fn restore(bytes: &[u8], expected_epoch: u64, max_cap: usize) -> Result<Self, Fault> {
        if bytes.len() < 40
            || &bytes[..4] != b"GILD"
            || u32::from_le_bytes(bytes[4..8].try_into().unwrap()) != VERSION
        {
            return Err(Fault::Format);
        }
        let w = |at: usize| u64::from_le_bytes(bytes[at..at + 8].try_into().unwrap());
        let epoch = w(8);
        if epoch != expected_epoch {
            return Err(Fault::Epoch);
        }
        let next = w(16);
        let cap = usize::try_from(w(24)).map_err(|_| Fault::Capacity)?;
        let n = usize::try_from(w(32)).map_err(|_| Fault::Capacity)?;
        if cap == 0 || cap > max_cap || n > cap || next != n as u64 {
            return Err(Fault::Capacity);
        }
        if n.checked_mul(64).and_then(|v| v.checked_add(40)) != Some(bytes.len()) {
            return Err(Fault::Format);
        }
        let mut samples = BTreeMap::new();
        for k in 0..n {
            let at = 40 + k * 64;
            let id = w(at);
            let state = w(at + 8);
            if id != k as u64 || state > 1 {
                return Err(Fault::Format);
            }
            let d = std::array::from_fn(|j| f64::from_bits(w(at + 16 + j * 8)));
            let r = std::array::from_fn(|j| f64::from_bits(w(at + 40 + j * 8)));
            if !valid(d) || !valid(r) || (state == 0 && r != [0.; 3]) {
                return Err(Fault::Invalid);
            }
            samples.insert(
                id,
                Sample {
                    direct: d,
                    indirect: (state == 1).then_some(r),
                },
            );
        }
        Ok(Self {
            version: VERSION,
            epoch,
            next,
            cap,
            samples,
        })
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    fn mono(x: f64) -> Rgb {
        [x; 3]
    }
    #[test]
    fn exact_counts_pending_resume_duplicates() {
        let mut l = Ledger::new(54, 2).unwrap();
        let a = l.begin(54, mono(0.8)).unwrap();
        let b = l.begin(54, mono(0.1)).unwrap();
        assert_eq!(l.finish(b, mono(0.2)), Ok(Completion::New));
        let e = l.estimate().unwrap();
        assert!((e.direct[0] - 0.45).abs() < 1e-14);
        assert_eq!((e.indirect, e.n, e.completed), (None, 2, 1));
        assert_eq!(l.begin(54, mono(0.6)), Err(Fault::Capacity));
        let bytes = l.checkpoint();
        let mut r = Ledger::restore(&bytes, 54, 2).unwrap();
        assert_eq!(r.checkpoint(), bytes);
        assert_eq!(r.finish(b, mono(0.2)), Ok(Completion::Duplicate));
        assert_eq!(r.finish(b, mono(0.4)), Err(Fault::Conflict));
        assert_eq!(
            r.finish(
                Token {
                    epoch: 53,
                    id: a.id
                },
                mono(0.4)
            ),
            Err(Fault::Epoch)
        );
        assert_eq!(r.finish(a, mono(0.4)), Ok(Completion::New));
        let e = r.estimate().unwrap();
        assert_eq!((e.n, e.completed), (2, 2));
        assert!((e.indirect.unwrap()[0] - 0.3).abs() < 1e-14);
        assert_eq!(r.finish(a, mono(0.4)), Ok(Completion::Duplicate));
        let mut old = bytes.clone();
        old[4..8].copy_from_slice(&1u32.to_le_bytes());
        assert_eq!(Ledger::restore(&old, 54, 2), Err(Fault::Format));
        assert_eq!(
            Ledger::restore(&bytes[..bytes.len() - 1], 54, 2),
            Err(Fault::Format)
        );
        assert_eq!(Ledger::restore(&bytes, 55, 2), Err(Fault::Epoch));
        assert_eq!(Ledger::restore(&bytes, 54, 1), Err(Fault::Capacity));
    }
    #[test]
    fn two_surface_bellman_exact_independent() {
        let d = [[0.8, 0.1], [0.7, 0.2]];
        let rho = [[0.5, 0.7], [0.6, 0.6]];
        for mask in [[false, true], [true, false]] {
            let mut x = [0.; 2];
            let mut legacy = [0.; 2];
            for epoch in 0..128 {
                let want = [
                    (d[0][0] + d[0][1] + rho[0][0] * x[0] + rho[0][1] * x[1]) / 2.,
                    (d[1][0] + d[1][1] + rho[1][0] * x[0] + rho[1][1] * x[1]) / 2.,
                ];
                let mut next = [0.; 2];
                let mut biased = [0.; 2];
                for i in 0..2 {
                    let mut l = Ledger::new(epoch, 2).unwrap();
                    let ts = [
                        l.begin(epoch, mono(d[i][0])).unwrap(),
                        l.begin(epoch, mono(d[i][1])).unwrap(),
                    ];
                    for j in 0..2 {
                        if mask[j] {
                            l.finish(ts[j], mono(rho[i][j] * x[j])).unwrap();
                        }
                    }
                    assert!(l.estimate().unwrap().indirect.is_none());
                    l = Ledger::restore(&l.checkpoint(), epoch, 2).unwrap();
                    for j in (0..2).rev() {
                        if !mask[j] {
                            l.finish(ts[j], mono(rho[i][j] * x[j])).unwrap();
                        }
                    }
                    let e = l.estimate().unwrap();
                    next[i] = e.direct[0] + e.indirect.unwrap()[0];
                    assert!((next[i] - want[i]).abs() < 1e-14);
                    biased[i] = (0..2)
                        .map(|j| {
                            let a = mask[j];
                            (if a { 1. } else { 0.125 })
                                * (d[i][j] + if a { rho[i][j] * legacy[j] } else { 0. })
                        })
                        .sum::<f64>()
                        / 1.125;
                }
                x = next;
                legacy = biased;
                assert!(x.into_iter().all(|v| v <= 1.5 + 1e-14));
            }
            for v in x {
                assert!((v - 1.125).abs() < 1e-14);
            }
            if mask[0] {
                assert!(legacy.into_iter().all(|v| v > 1.125))
            } else {
                assert!(legacy.into_iter().all(|v| v < 1.125));
            }
        }
    }
}
