//! GPU GI V2 tile ledger ABI, independent pure Rust reference.
pub const GI_VERSION: u32 = 2;
pub const GI_LIMIT: u32 = 16_777_216;
pub const GI_MAX: f32 = 3.402823e38;
#[repr(u32)]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum GiCode {
    Ok = 0,
    Format = 1,
    Epoch = 2,
    Cap = 3,
    Value = 4,
    Pending = 5,
    Stale = 6,
    Order = 7,
}
#[repr(C, align(16))]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct GiLedger {
    pub words: [[u32; 4]; 4],
}
pub type V = [f32; 3];
fn valid(v: V, positive: bool) -> bool {
    v.into_iter()
        .all(|x| x.abs() <= GI_MAX && (!positive || x >= 0.))
}
fn xyz(v: [u32; 4]) -> V {
    std::array::from_fn(|i| f32::from_bits(v[i]))
}
fn word(v: V, n: u32) -> [u32; 4] {
    [v[0].to_bits(), v[1].to_bits(), v[2].to_bits(), n]
}
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct GiEstimate {
    pub direct: V,
    pub indirect_partial: V,
    pub d_lean: V,
    pub i_lean_partial: V,
    pub n: u32,
    pub m: u32,
    pub complete: bool,
}
impl GiLedger {
    pub fn new(epoch: u32) -> Self {
        Self {
            words: [[0; 4], [0, 0, 0, epoch], [0; 4], [0, 0, 0, GI_VERSION]],
        }
    }
    pub fn check(&self, epoch: u32) -> GiCode {
        let [d, dl, i, il] = self.words;
        let n = d[3];
        let m = i[3];
        if il[3] != GI_VERSION || m > n || n - m > 1 || n > GI_LIMIT {
            return GiCode::Format;
        }
        if dl[3] != epoch {
            return GiCode::Epoch;
        }
        if !valid(xyz(d), true)
            || !valid(xyz(i), true)
            || !valid(xyz(dl), false)
            || !valid(xyz(il), false)
        {
            return GiCode::Format;
        }
        if (n == 0 && (d[..3] != [0; 3] || dl[..3] != [0; 3]))
            || (m == 0 && (i[..3] != [0; 3] || il[..3] != [0; 3]))
        {
            return GiCode::Format;
        }
        GiCode::Ok
    }
    pub fn begin(&mut self, epoch: u32, seq: u32, light: V, lean: V) -> GiCode {
        let c = self.check(epoch);
        if c != GiCode::Ok {
            return c;
        }
        let n = self.words[0][3];
        let m = self.words[2][3];
        if seq < n {
            return GiCode::Stale;
        }
        if seq != n {
            return GiCode::Order;
        }
        if n != m {
            return GiCode::Pending;
        }
        if n == GI_LIMIT {
            return GiCode::Cap;
        }
        if !valid(light, true) || !valid(lean, false) {
            return GiCode::Value;
        }
        let (l, m) = (xyz(self.words[0]), xyz(self.words[1]));
        let l = std::array::from_fn(|i| l[i] + light[i]);
        let m = std::array::from_fn(|i| m[i] + lean[i]);
        if !valid(l, true) || !valid(m, false) {
            return GiCode::Value;
        }
        self.words[0] = word(l, n + 1);
        self.words[1] = word(m, epoch);
        GiCode::Ok
    }
    pub fn finish(&mut self, epoch: u32, seq: u32, light: V, lean: V) -> GiCode {
        let c = self.check(epoch);
        if c != GiCode::Ok {
            return c;
        }
        let n = self.words[0][3];
        let m = self.words[2][3];
        if seq < m {
            return GiCode::Stale;
        }
        if seq != m || m == n {
            return GiCode::Order;
        }
        if !valid(light, true) || !valid(lean, false) {
            return GiCode::Value;
        }
        let (l, q) = (xyz(self.words[2]), xyz(self.words[3]));
        let l = std::array::from_fn(|i| l[i] + light[i]);
        let q = std::array::from_fn(|i| q[i] + lean[i]);
        if !valid(l, true) || !valid(q, false) {
            return GiCode::Value;
        }
        self.words[2] = word(l, m + 1);
        self.words[3] = word(q, GI_VERSION);
        GiCode::Ok
    }
    pub fn estimate(&self) -> GiEstimate {
        let n = self.words[0][3];
        let m = self.words[2][3];
        let d = n.max(1) as f32;
        let v = |x: usize| xyz(self.words[x]).map(|a| a / d);
        GiEstimate {
            direct: v(0),
            indirect_partial: v(2),
            d_lean: v(1),
            i_lean_partial: v(3),
            n,
            m,
            complete: n != 0 && n == m && self.check(self.words[1][3]) == GiCode::Ok,
        }
    }
    pub fn bytes(&self) -> [u8; 64] {
        let mut out = [0; 64];
        for (i, x) in self.words.iter().flatten().enumerate() {
            out[i * 4..i * 4 + 4].copy_from_slice(&x.to_le_bytes());
        }
        out
    }
    pub fn restore(bytes: &[u8], epoch: u32) -> Result<Self, GiCode> {
        if bytes.len() != 64 {
            return Err(GiCode::Format);
        }
        let r = Self {
            words: std::array::from_fn(|i| {
                std::array::from_fn(|j| {
                    u32::from_le_bytes(
                        bytes[(i * 4 + j) * 4..(i * 4 + j + 1) * 4]
                            .try_into()
                            .unwrap(),
                    )
                })
            }),
        };
        let c = r.check(epoch);
        if c != GiCode::Ok {
            return Err(c);
        }
        Ok(r)
    }
}
/// Exact CPU expected output for WGSL gi_ledger_canary, including all unused words as zero.
pub fn canary() -> [u32; 92] {
    let mut out = [0; 92];
    let epoch = 54;
    let z = [0.; 3];
    let mut r = GiLedger::new(epoch);
    fn put(out: &mut [u32; 92], at: usize, r: GiLedger) {
        for (i, &x) in r.words.iter().flatten().enumerate() {
            out[at + i] = x
        }
    }
    put(&mut out, 32, r);
    out[0] = r.begin(epoch, 0, [0.75, 0.5, 0.25], [0.25, -0.5, 0.]) as u32;
    put(&mut out, 48, r);
    out[16] = r.estimate().complete as u32;
    out[1] = r.begin(epoch, 1, z, z) as u32;
    out[2] = r.finish(53, 0, z, z) as u32;
    out[3] = r.finish(epoch, 0, [0.25, 0.125, 0.5], [-0.125, 0.25, 0.125]) as u32;
    out[4] = r.finish(epoch, 0, z, z) as u32;
    out[5] = r.begin(epoch, 1, [0.25, 0.5, 0.75], [0.25, 0.5, 0.]) as u32;
    out[6] = r.finish(epoch, 1, [0.75, 0.875, 0.5], [0.125, -0.25, 0.125]) as u32;
    put(&mut out, 64, r);
    let e = r.estimate();
    out[17] = e.complete as u32;
    for (i, v) in [e.direct, e.indirect_partial, e.d_lean, e.i_lean_partial]
        .into_iter()
        .flatten()
        .enumerate()
    {
        out[80 + i] = v.to_bits()
    }
    let mut old = r;
    old.words[3][3] = 1;
    out[7] = old.begin(epoch, 2, z, z) as u32;
    out[8] = r.begin(epoch, 3, z, z) as u32;
    out[9] = r.begin(epoch, 2, [f32::NAN; 3], z) as u32;
    let mut cap = r;
    cap.words[0][3] = GI_LIMIT;
    cap.words[2][3] = GI_LIMIT;
    out[10] = cap.begin(epoch, GI_LIMIT, z, z) as u32;
    let mut broken = r;
    broken.words[2][3] = 0;
    out[11] = broken.finish(epoch, 0, z, z) as u32;
    let mut overflow = r;
    overflow.words[0][0] = 3e38f32.to_bits();
    out[12] = overflow.begin(epoch, 2, [3e38; 3], z) as u32;
    out
}
/// Exact source shared by opt-in GPU ledger canaries, not the active frame.
pub const WGSL: &str = include_str!("../gpu/gi_ledger.wgsl");
/// Standalone compute entry point; no production dispatch.
pub const WGSL_CANARY: &str = include_str!("../gpu/tests/gi_ledger_canary.wgsl");

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn canary_exact_abi() {
        assert_eq!(std::mem::size_of::<GiLedger>(), 64);
        assert_eq!(std::mem::align_of::<GiLedger>(), 16);
        let c = canary();
        assert_eq!(&c[..13], &[0, 5, 2, 0, 6, 0, 0, 1, 7, 4, 3, 1, 4]);
        assert_eq!((c[16], c[17]), (0, 1));
        assert_eq!(
            &c[80..92],
            &[0.5f32, 0.5, 0.5, 0.5, 0.5, 0.5, 0.25, 0., 0., 0., 0., 0.125].map(f32::to_bits)
        );
    }
    #[test]
    fn resume_refusal_never_mutates() {
        let mut r = GiLedger::new(54);
        assert_eq!(r.begin(54, 0, [0.5; 3], [0.; 3]), GiCode::Ok);
        let bytes = r.bytes();
        assert_eq!(GiLedger::restore(&bytes, 54), Ok(r));
        assert_eq!(GiLedger::restore(&bytes[..63], 54), Err(GiCode::Format));
        assert_eq!(GiLedger::restore(&bytes, 53), Err(GiCode::Epoch));
        let mut old = bytes;
        old[60..64].copy_from_slice(&1u32.to_le_bytes());
        assert_eq!(GiLedger::restore(&old, 54), Err(GiCode::Format));
        let mut r = GiLedger::restore(&bytes, 54).unwrap();
        assert_eq!(r.finish(54, 1, [1.; 3], [0.; 3]), GiCode::Order);
        assert_eq!(r.bytes(), bytes);
        assert_eq!(r.finish(54, 0, [0.25; 3], [0.; 3]), GiCode::Ok);
        let after = r.bytes();
        assert_eq!(r.finish(54, 0, [9.; 3], [0.; 3]), GiCode::Stale);
        assert_eq!(r.bytes(), after);
        let e = r.estimate();
        assert!(e.complete);
        assert_eq!((e.n, e.m), (1, 1));
    }
}
