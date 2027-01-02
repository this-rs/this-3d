//! Retained static close::put state. Not a sewn rest metric or a dynamic cloth state.
use crate::{close::Piece, frame::Follows, person::Mesh};
use glam::{Vec2, Vec3};

#[derive(Clone, Debug)]
pub struct Projection {
    pub physical: usize,
    pub query: Vec3,
    pub best: [(f32, usize); 3],
}

#[derive(Clone)]
pub struct Record {
    pub candidates: Vec<usize>,
    pub last_projection: Vec<Projection>,
    pub piece: Piece,
    pub over: Option<Piece>,
    pub fat: f32,
    pub seed: u32,
    pub texture_side: usize,
    pub colour: Vec3,
    pub thickness: f32,
    pub hem: f32,
    pub support_positions: Vec<Vec3>,
    pub support_normals: Vec<Vec3>,
    pub support_indices: Vec<u32>,
    pub support_follows: Vec<Follows>,
    pub support_mean: Vec<Vec3>,
    pub canonical: Vec<u32>,
    pub cut_sources: Vec<(u32, u32, f32)>,
    pub physical_indices: Vec<u32>,
    pub positions: Vec<Vec3>,
    pub normals: Vec<Vec3>,
    pub follows: Vec<Follows>,
    pub on: Vec<Vec3>,
    pub up: Vec<Vec3>,
    pub edge: Vec<f32>,
    pub least: Vec<f32>,
    pub most: Vec<f32>,
    pub height: Vec<f32>,
    pub around: Vec<Vec<u32>>,
    pub ordinary: Vec<Vec3>,
    pub sewn: Vec<[f32; 3]>,
    pub light: Vec<f32>,
    pub render_rank: Vec<(u32, usize)>,
    pub render_uv: Vec<Vec2>,
    pub flat: Vec<Vec2>,
    pub render_indices: Vec<u32>,
    pub pressure: Vec<f32>,
    pub coverage: Vec<f32>,
    pub hides: Vec<bool>,
    pub settled: Settled,
}

/// What was fitted, as it is worn: with what goes over it, and over the skin in each of the moves a garment is made for. For each render rank its place, the way it faces and what it
/// follows; for each triangle, whether it is drawn (what goes into trousers, where no one sees it, is not).
#[derive(Clone, Debug, Default)]
pub struct Settled {
    pub places: Vec<Vec3>,
    pub normals: Vec<Vec3>,
    pub follows: Vec<Follows>,
    pub drawn: Vec<bool>,
}
/// How far from where it was fitted a garment is worn, at the most (metres): under a belt it goes in by a centimetre, over a limb that works it is let out by less.
pub const SETTLES: f32 = 0.018;

struct Writer(Vec<u8>);
impl Writer {
    fn u(&mut self, n: u32) {
        self.0.extend(n.to_le_bytes());
    }
    fn len(&mut self, n: usize) -> Result<(), &'static str> {
        self.u(u32::try_from(n).map_err(|_| "fit length exceeds u32")?);
        Ok(())
    }
    fn f(&mut self, n: f32) -> Result<(), &'static str> {
        if !n.is_finite() {
            return Err("nonfinite fit");
        }
        self.u(n.to_bits());
        Ok(())
    }
    fn v2(&mut self, v: Vec2) -> Result<(), &'static str> {
        for x in v.to_array() {
            self.f(x)?;
        }
        Ok(())
    }
    fn v3(&mut self, v: Vec3) -> Result<(), &'static str> {
        for x in v.to_array() {
            self.f(x)?;
        }
        Ok(())
    }
    fn piece(&mut self, p: Piece) -> Result<(), &'static str> {
        match p {
            Piece::Briefs { man } => {
                self.u(0);
                self.u(man as u32)
            }
            Piece::Top { under } => {
                self.u(1);
                self.f(under)?;
            }
            Piece::Tank => self.u(2),
            Piece::Leggings => self.u(3),
            Piece::Cyclers => self.u(4),
        };
        Ok(())
    }
    fn follow(&mut self, f: Follows) -> Result<(), &'static str> {
        self.0.extend(f.who);
        for w in f.much {
            self.f(w)?;
        }
        Ok(())
    }
}
impl Record {
    /// It is worn so.
    pub fn settle(&mut self, mesh: &Mesh, follows: &[Follows]) -> Result<(), &'static str> {
        let mut shown = mesh.indices.as_chunks::<3>().0.iter().peekable();
        let drawn = self
            .render_indices
            .as_chunks::<3>()
            .0
            .iter()
            .map(|t| shown.next_if(|s| *s == t).is_some())
            .collect();
        if shown.next().is_some() {
            return Err("worn triangles were not fitted");
        }
        self.settled = Settled {
            places: mesh.places.clone(),
            normals: mesh.normals.clone(),
            follows: follows.to_vec(),
            drawn,
        };
        Ok(())
    }

    /// Bind retained native ranks to the actual emitted mesh. Both are in producer order.
    /// The native skin support is before pressure/hiding; the output lift is recorded separately.
    pub fn write_bound(
        &self,
        mesh: &Mesh,
        follows: &[Follows],
        lift: Vec3,
    ) -> Result<Vec<u8>, &'static str> {
        let s = self.support_positions.len();
        let p = self.positions.len();
        let r = self.render_rank.len();
        if s == 0
            || p == 0
            || r == 0
            || [
                self.support_normals.len(),
                self.support_follows.len(),
                self.support_mean.len(),
                self.canonical.len(),
                self.pressure.len(),
                self.coverage.len(),
            ]
            .iter()
            .any(|n| *n != s)
            || [
                self.cut_sources.len(),
                self.normals.len(),
                self.follows.len(),
                self.on.len(),
                self.up.len(),
                self.edge.len(),
                self.least.len(),
                self.most.len(),
                self.height.len(),
                self.around.len(),
                self.ordinary.len(),
                self.sewn.len(),
                self.light.len(),
            ]
            .iter()
            .any(|n| *n != p)
            || [
                mesh.places.len(),
                mesh.normals.len(),
                mesh.uv.len(),
                follows.len(),
                self.render_uv.len(),
                self.flat.len(),
                self.settled.places.len(),
                self.settled.normals.len(),
                self.settled.follows.len(),
            ]
            .iter()
            .any(|n| *n != r)
            || self.settled.drawn.len() * 3 != self.render_indices.len()
            || self.support_indices.len() % 3 != 0
            || self.support_indices.len() / 3 != self.hides.len()
            || self.physical_indices.len() % 3 != 0
            || !mesh.indices.iter().eq(self
                .render_indices
                .as_chunks::<3>()
                .0
                .iter()
                .zip(&self.settled.drawn)
                .filter(|(_, d)| **d)
                .flat_map(|(t, _)| t))
            || self.render_indices.len() != self.physical_indices.len()
        {
            return Err("fit rank/length mismatch");
        }
        if self
            .support_indices
            .iter()
            .chain(&self.canonical)
            .any(|&i| i as usize >= s)
            || self
                .physical_indices
                .iter()
                .chain(self.around.iter().flatten())
                .any(|&i| i as usize >= p)
            || self.render_indices.iter().any(|&i| i as usize >= r)
        {
            return Err("fit index out of range");
        }
        for (i, &c) in self.canonical.iter().enumerate() {
            if self.canonical[c as usize] != c || c as usize > i {
                return Err("noncanonical source rank");
            }
        }
        for &(a, b, t) in &self.cut_sources {
            if a as usize >= s
                || b as usize >= s
                || self.canonical[a as usize] != a
                || self.canonical[b as usize] != b
                || !(0.0..=1.0).contains(&t)
            {
                return Err("invalid native cut");
            }
        }
        let max_panel = if matches!(self.piece, Piece::Top { .. } | Piece::Tank) {
            2
        } else {
            4
        };
        for (i, &(k, panel)) in self.render_rank.iter().enumerate() {
            let k = k as usize;
            if k >= p
                || panel >= max_panel
                || mesh.places[i] != self.settled.places[i] + lift
                || mesh.normals[i] != self.settled.normals[i]
                || mesh.uv[i] != self.render_uv[i]
                || follows[i] != self.settled.follows[i]
            {
                return Err("unbound render rank/position/normal/uv/follows");
            }
            if self.settled.places[i].distance(self.positions[k]) > SETTLES {
                return Err("worn away from where it was fitted");
            }
        }
        for (&r, &p) in self.render_indices.iter().zip(&self.physical_indices) {
            if self.render_rank[r as usize].0 != p {
                return Err("unbound triangle");
            }
        }
        for i in 0..p {
            if !(self.least[i]..=self.most[i]).contains(&self.height[i])
                || self.positions[i] != self.on[i] + self.up[i] * self.height[i]
            {
                return Err("invalid static fit offset");
            }
        }
        let mut w = Writer(b"THISFIT3".to_vec());
        w.v3(lift)?;
        w.piece(self.piece)?;
        w.u(self.over.is_some() as u32);
        if let Some(over) = self.over {
            w.piece(over)?;
        }
        w.f(self.fat)?;
        w.u(self.seed);
        w.len(self.texture_side)?;
        w.v3(self.colour)?;
        w.f(self.thickness)?;
        w.f(self.hem)?;
        macro_rules! list {
            ($list:expr,$method:ident) => {{
                w.len($list.len())?;
                for &x in &$list {
                    w.$method(x)?;
                }
            }};
        }
        macro_rules! ints {
            ($list:expr) => {{
                w.len($list.len())?;
                for &x in &$list {
                    w.u(x);
                }
            }};
        }
        list!(self.support_positions, v3);
        list!(self.support_normals, v3);
        ints!(self.support_indices);
        list!(self.support_follows, follow);
        list!(self.support_mean, v3);
        ints!(self.canonical);
        w.len(self.cut_sources.len())?;
        for &(a, b, t) in &self.cut_sources {
            w.u(a);
            w.u(b);
            w.f(t)?;
        }
        ints!(self.physical_indices);
        list!(self.positions, v3);
        list!(self.normals, v3);
        list!(self.follows, follow);
        list!(self.on, v3);
        list!(self.up, v3);
        list!(self.edge, f);
        list!(self.least, f);
        list!(self.most, f);
        list!(self.height, f);
        w.len(self.around.len())?;
        for neighbors in &self.around {
            w.len(neighbors.len())?;
            for &n in neighbors {
                w.u(n);
            }
        }
        list!(self.ordinary, v3);
        w.len(self.sewn.len())?;
        for &x in &self.sewn {
            for y in x {
                w.f(y)?;
            }
        }
        list!(self.light, f);
        w.len(self.render_rank.len())?;
        for &(physical, panel) in &self.render_rank {
            w.u(physical);
            w.len(panel)?;
        }
        list!(self.render_uv, v2);
        list!(self.flat, v2);
        ints!(self.render_indices);
        list!(self.pressure, f);
        list!(self.coverage, f);
        w.len(self.hides.len())?;
        for &h in &self.hides {
            w.u(h as u32);
        }
        list!(self.settled.places, v3);
        list!(self.settled.normals, v3);
        list!(self.settled.follows, follow);
        w.len(self.settled.drawn.len())?;
        for &d in &self.settled.drawn {
            w.u(d as u32);
        }
        w.len(self.candidates.len())?;
        for &i in &self.candidates {
            w.len(i)?;
        }
        w.len(self.last_projection.len())?;
        for p in &self.last_projection {
            w.len(p.physical)?;
            w.v3(p.query)?;
            for (d, i) in p.best {
                w.f(d)?;
                w.len(i)?;
            }
        }
        if w.0.len() > MAX_BYTES {
            return Err("fit exceeds byte limit");
        }
        Ok(w.0)
    }
}

/// Cap parsing per retained garment; no allocation from untrusted counts beyond the input.
/// Integrity requires an independently trusted expected digest, not a self-reported GLB extra.
pub const MAX_BYTES: usize = 64 * 1024 * 1024;

pub fn digest(bytes: &[u8]) -> [u8; 32] {
    use sha2::Digest;
    sha2::Sha256::digest(bytes).into()
}
pub fn digest_hex(bytes: &[u8]) -> String {
    use std::fmt::Write as _;
    digest(bytes)
        .iter()
        .fold(String::with_capacity(64), |mut s, b| {
            write!(s, "{b:02x}").expect("String write");
            s
        })
}
struct Reader<'a> {
    tail: &'a [u8],
}
impl<'a> Reader<'a> {
    fn take(&mut self, n: usize) -> Result<&'a [u8], &'static str> {
        let (a, b) = self.tail.split_at_checked(n).ok_or("truncated fit")?;
        self.tail = b;
        Ok(a)
    }
    fn u(&mut self) -> Result<u32, &'static str> {
        Ok(u32::from_le_bytes(self.take(4)?.try_into().unwrap()))
    }
    fn f(&mut self) -> Result<f32, &'static str> {
        let x = f32::from_bits(self.u()?);
        if x.is_finite() {
            Ok(x)
        } else {
            Err("nonfinite fit")
        }
    }
    fn len(&mut self) -> Result<usize, &'static str> {
        Ok(self.u()? as usize)
    }
    fn boolean(&mut self) -> Result<bool, &'static str> {
        match self.u()? {
            0 => Ok(false),
            1 => Ok(true),
            _ => Err("invalid fit flag"),
        }
    }
    fn v2(&mut self) -> Result<Vec2, &'static str> {
        Ok(Vec2::new(self.f()?, self.f()?))
    }
    fn v3(&mut self) -> Result<Vec3, &'static str> {
        Ok(Vec3::new(self.f()?, self.f()?, self.f()?))
    }
    fn triple(&mut self) -> Result<[f32; 3], &'static str> {
        Ok([self.f()?, self.f()?, self.f()?])
    }
    fn follow(&mut self) -> Result<Follows, &'static str> {
        Ok(Follows {
            who: self.take(4)?.try_into().unwrap(),
            much: [self.f()?, self.f()?, self.f()?, self.f()?],
        })
    }
    fn piece(&mut self) -> Result<Piece, &'static str> {
        Ok(match self.u()? {
            0 => Piece::Briefs {
                man: self.boolean()?,
            },
            1 => Piece::Top { under: self.f()? },
            2 => Piece::Tank,
            3 => Piece::Leggings,
            4 => Piece::Cyclers,
            _ => return Err("unknown fit piece"),
        })
    }
    fn list<T>(
        &mut self,
        min: usize,
        mut f: impl FnMut(&mut Self) -> Result<T, &'static str>,
    ) -> Result<Vec<T>, &'static str> {
        let n = self.len()?;
        if n > self.tail.len() / min {
            return Err("fit count exceeds input");
        }
        let mut v = Vec::new();
        v.try_reserve_exact(n).map_err(|_| "fit allocation")?;
        for _ in 0..n {
            v.push(f(self)?);
        }
        Ok(v)
    }
    fn ints(&mut self) -> Result<Vec<u32>, &'static str> {
        self.list(4, Self::u)
    }
}
impl Record {
    /// Read native static state only against independently pinned bytes and exact native render inputs.
    pub fn read_bound(
        bytes: &[u8],
        expected: [u8; 32],
        mesh: &Mesh,
        follows: &[Follows],
        lift: Vec3,
    ) -> Result<Self, &'static str> {
        if bytes.len() > MAX_BYTES {
            return Err("fit exceeds byte limit");
        }
        if digest(bytes) != expected {
            return Err("fit digest mismatch");
        }
        let mut p = Reader { tail: bytes };
        if p.take(8)? != b"THISFIT3" {
            return Err("unknown fit schema");
        }
        if p.v3()? != lift {
            return Err("fit lift mismatch");
        }
        let piece = p.piece()?;
        let over = if p.boolean()? { Some(p.piece()?) } else { None };
        let r = Self {
            piece,
            over,
            fat: p.f()?,
            seed: p.u()?,
            texture_side: p.len()?,
            colour: p.v3()?,
            thickness: p.f()?,
            hem: p.f()?,
            support_positions: p.list(12, Reader::v3)?,
            support_normals: p.list(12, Reader::v3)?,
            support_indices: p.ints()?,
            support_follows: p.list(20, Reader::follow)?,
            support_mean: p.list(12, Reader::v3)?,
            canonical: p.ints()?,
            cut_sources: p.list(12, |p| Ok((p.u()?, p.u()?, p.f()?)))?,
            physical_indices: p.ints()?,
            positions: p.list(12, Reader::v3)?,
            normals: p.list(12, Reader::v3)?,
            follows: p.list(20, Reader::follow)?,
            on: p.list(12, Reader::v3)?,
            up: p.list(12, Reader::v3)?,
            edge: p.list(4, Reader::f)?,
            least: p.list(4, Reader::f)?,
            most: p.list(4, Reader::f)?,
            height: p.list(4, Reader::f)?,
            around: p.list(4, Reader::ints)?,
            ordinary: p.list(12, Reader::v3)?,
            sewn: p.list(12, Reader::triple)?,
            light: p.list(4, Reader::f)?,
            render_rank: p.list(8, |p| Ok((p.u()?, p.len()?)))?,
            render_uv: p.list(8, Reader::v2)?,
            flat: p.list(8, Reader::v2)?,
            render_indices: p.ints()?,
            pressure: p.list(4, Reader::f)?,
            coverage: p.list(4, Reader::f)?,
            hides: p.list(4, Reader::boolean)?,
            settled: Settled {
                places: p.list(12, Reader::v3)?,
                normals: p.list(12, Reader::v3)?,
                follows: p.list(20, Reader::follow)?,
                drawn: p.list(4, Reader::boolean)?,
            },
            candidates: p.list(4, Reader::len)?,
            last_projection: p.list(40, |p| {
                Ok(Projection {
                    physical: p.len()?,
                    query: p.v3()?,
                    best: [(p.f()?, p.len()?), (p.f()?, p.len()?), (p.f()?, p.len()?)],
                })
            })?,
        };
        if !p.tail.is_empty() {
            return Err("trailing fit bytes");
        }
        if r.write_bound(mesh, follows, lift)? != bytes {
            return Err("noncanonical fit");
        }
        Ok(r)
    }
}

impl Record {
    /// Replay existing native edge support and height solve, with explicit work ceiling.
    /// This is a static solver receipt, not dynamic cloth, tension, or a skin contact guarantee.
    pub fn verify_static_replay(&self, max_work: usize) -> Result<usize, &'static str> {
        let p = self.positions.len();
        let s = self.support_positions.len();
        if self.support_normals.len() != s
            || [
                self.cut_sources.len(),
                self.on.len(),
                self.up.len(),
                self.edge.len(),
                self.least.len(),
                self.most.len(),
                self.height.len(),
                self.around.len(),
            ]
            .iter()
            .any(|&n| n != p)
            || self.candidates.len() < 3
            || self.candidates.iter().any(|&i| i >= s)
            || self.candidates.windows(2).any(|w| w[0] >= w[1])
            || self.around.iter().flatten().any(|&i| i as usize >= p)
            || self
                .cut_sources
                .iter()
                .any(|&(a, b, t)| a as usize >= s || b as usize >= s || !(0.0..=1.0).contains(&t))
            || self
                .least
                .iter()
                .zip(&self.most)
                .any(|(l, h)| !l.is_finite() || !h.is_finite() || l > h)
        {
            return Err("invalid replay rank or offset");
        }
        let slots = self
            .around
            .iter()
            .try_fold(0usize, |sum, n| sum.checked_add(n.len()))
            .ok_or("replay work overflow")?;
        let work = self
            .candidates
            .len()
            .checked_mul(self.last_projection.len())
            .and_then(|n| slots.checked_add(p)?.checked_mul(320)?.checked_add(n))
            .ok_or("replay work overflow")?;
        if work > max_work {
            return Err("static replay budget");
        }
        let mut seen = vec![false; p];
        let mut normals = vec![Vec3::ZERO; p];
        for pr in &self.last_projection {
            let i = pr.physical;
            if i >= p || seen[i] || !pr.query.is_finite() || self.edge[i] >= 0.03 {
                return Err("invalid projection rank");
            }
            seen[i] = true;
            let (q, n, best) = crate::close::project_skin(
                pr.query,
                &self.candidates,
                &self.support_positions,
                &self.support_normals,
            );
            if self.on[i] != q
                || best != pr.best
                || best.iter().any(|(d, _)| !d.is_finite() || *d == f32::MAX)
            {
                return Err("native projection replay differs");
            }
            normals[i] = n;
        }
        for (i, &(a, b, t)) in self.cut_sources.iter().enumerate() {
            if seen[i] {
                continue;
            }
            if self.edge[i] < 0.03 {
                return Err("native projection missing");
            }
            let (a, b) = (a as usize, b as usize);
            let q = self.support_positions[a].lerp(self.support_positions[b], t);
            if self.on[i] != q {
                return Err("initial support replay differs");
            }
            normals[i] = self.support_normals[a]
                .lerp(self.support_normals[b], t)
                .normalize();
        }
        let up = crate::close::smooth_up(&normals, &self.around);
        if up != self.up {
            return Err("native support normal differs");
        }
        let high = crate::close::heights(
            &self.on,
            &self.up,
            &self.edge,
            &self.least,
            &self.most,
            &self.around,
        );
        if high != self.height {
            return Err("native height replay differs");
        }
        Ok(work)
    }
}

/// Shared compressed transport of the exact native THISFIT3 record. The original semantic
/// record remains byte-for-byte identical; sharing is within this GLB only.
pub struct Packed {
    pub support: Vec<u8>,
    pub garment: Vec<u8>,
    pub raw_sha: [u8; 32],
    pub raw_bytes: usize,
}
const SUPPORT_MAGIC: &[u8; 8] = b"THISFS01";
const GARMENT_MAGIC: &[u8; 8] = b"THISFG01";
fn support_range(bytes: &[u8]) -> Result<std::ops::Range<usize>, &'static str> {
    if bytes.len() > MAX_BYTES {
        return Err("fit exceeds byte limit");
    }
    let mut r = Reader { tail: bytes };
    if r.take(8)? != b"THISFIT3" {
        return Err("unknown fit schema");
    }
    r.v3()?;
    r.piece()?;
    if r.boolean()? {
        r.piece()?;
    }
    r.f()?;
    r.u()?;
    r.len()?;
    r.v3()?;
    r.f()?;
    r.f()?;
    let start = bytes.len() - r.tail.len();
    // Exactly the first six source arrays written by write_bound.
    for size in [12usize, 12, 4, 20, 12, 4] {
        let n = r.len()?.checked_mul(size).ok_or("fit count overflow")?;
        r.take(n)?;
    }
    Ok(start..bytes.len() - r.tail.len())
}
fn pack_block(magic: &[u8; 8], raw: &[u8]) -> Result<Vec<u8>, &'static str> {
    if raw.len() > MAX_BYTES {
        return Err("fit block exceeds byte limit");
    }
    let mut out = magic.to_vec();
    out.extend((raw.len() as u32).to_le_bytes());
    out.extend(miniz_oxide::deflate::compress_to_vec_zlib(raw, 6));
    if out.len() > MAX_BYTES {
        return Err("fit packed block exceeds byte limit");
    }
    Ok(out)
}
fn unpack_block(
    magic: &[u8; 8],
    bytes: &[u8],
    expected: [u8; 32],
) -> Result<Vec<u8>, &'static str> {
    if bytes.len() > MAX_BYTES || bytes.len() < 12 {
        return Err("fit packed byte limit");
    }
    if digest(bytes) != expected {
        return Err("fit packed digest mismatch");
    }
    if &bytes[..8] != magic {
        return Err("unknown packed fit block");
    }
    let n = u32::from_le_bytes(bytes[8..12].try_into().unwrap()) as usize;
    if n > MAX_BYTES {
        return Err("fit unpacked byte limit");
    }
    // The pinned packed digest and the independently pinned raw digest protect integrity.
    // Require one complete zlib stream with exact input consumption, checksum and output
    // length; avoid recompression on every read.
    use miniz_oxide::inflate::{
        TINFLStatus,
        core::{DecompressorOxide, decompress, inflate_flags},
    };
    let mut raw = vec![0u8; n];
    let mut state = Box::<DecompressorOxide>::default();
    let (status, consumed, written) = decompress(
        &mut state,
        &bytes[12..],
        &mut raw,
        0,
        inflate_flags::TINFL_FLAG_PARSE_ZLIB_HEADER
            | inflate_flags::TINFL_FLAG_USING_NON_WRAPPING_OUTPUT_BUF,
    );
    if status != TINFLStatus::Done || consumed != bytes.len() - 12 || written != n {
        return Err("invalid or trailing compressed fit");
    }
    Ok(raw)
}
impl Packed {
    pub fn from_raw(bytes: &[u8]) -> Result<Self, &'static str> {
        let r = support_range(bytes)?;
        let support_raw = &bytes[r.clone()];
        let mut unique = Vec::new();
        unique.extend((r.start as u32).to_le_bytes());
        unique.extend(digest(support_raw));
        unique.extend(&bytes[..r.start]);
        unique.extend(&bytes[r.end..]);
        Ok(Self {
            support: pack_block(SUPPORT_MAGIC, support_raw)?,
            garment: pack_block(GARMENT_MAGIC, &unique)?,
            raw_sha: digest(bytes),
            raw_bytes: bytes.len(),
        })
    }
    /// The expected digests must come from an independently trusted manifest; self-reported
    /// hashes in a mutable GLB aren't authentication. Reject wrong support, bounds, truncation,
    /// altered payload, and noncanonical compressed streams before native record binding.
    pub fn unpack(
        support: &[u8],
        support_sha: [u8; 32],
        garment: &[u8],
        garment_sha: [u8; 32],
        raw_sha: [u8; 32],
    ) -> Result<Vec<u8>, &'static str> {
        let common = unpack_block(SUPPORT_MAGIC, support, support_sha)?;
        let unique = unpack_block(GARMENT_MAGIC, garment, garment_sha)?;
        let mut r = Reader { tail: &unique };
        let off = r.len()?;
        if digest(&common) != r.take(32)? {
            return Err("wrong shared fit support");
        }
        let (prefix, suffix) = r
            .tail
            .split_at_checked(off)
            .ok_or("invalid fit support offset")?;
        let n = prefix
            .len()
            .checked_add(common.len())
            .and_then(|n| n.checked_add(suffix.len()))
            .ok_or("fit reconstructed byte overflow")?;
        if n > MAX_BYTES {
            return Err("fit reconstructed byte limit");
        }
        let mut bytes = Vec::with_capacity(n);
        bytes.extend(prefix);
        bytes.extend(&common);
        bytes.extend(suffix);
        if digest(&bytes) != raw_sha {
            return Err("native fit digest mismatch");
        }
        let range = support_range(&bytes)?;
        if range.start != off || bytes[range] != common {
            return Err("noncanonical shared support");
        }
        Ok(bytes)
    }
}

/// Only a static re-fit on a caller-supplied, independently posed support.
/// It retains the original topology, seams, cut ranks, UV and static fit limits;
/// no invented dynamic fold history, constitutive stress, or collision certification.
/// Vertices are already in the supplied posed-support frame: do not apply a second LIVE or LBS.
pub struct Refit {
    pub mesh: Mesh,
    pub physical: Vec<Vec3>,
    pub candidates: usize,
    pub projected: usize,
    pub cost_bound: usize,
}
impl Record {
    pub fn refit_support(
        &self,
        support: &[Vec3],
        normals: &[Vec3],
        max_work: usize,
    ) -> Result<Refit, &'static str> {
        let s = self.support_positions.len();
        let p = self.positions.len();
        if support.len() != s
            || normals.len() != s
            || self.canonical.len() != s
            || self.coverage.len() != s
            || [
                self.cut_sources.len(),
                self.edge.len(),
                self.around.len(),
                self.least.len(),
                self.most.len(),
            ]
            .iter()
            .any(|&n| n != p)
            || support.iter().chain(normals).any(|q| !q.is_finite())
            || self.canonical.iter().any(|&i| i as usize >= s)
            || self
                .cut_sources
                .iter()
                .any(|&(a, b, t)| a as usize >= s || b as usize >= s || !(0.0..=1.0).contains(&t))
            || self
                .around
                .iter()
                .flatten()
                .chain(&self.physical_indices)
                .any(|&i| i as usize >= p)
            || self.render_rank.iter().any(|&(i, _)| i as usize >= p)
            || self.render_rank.len() != self.render_uv.len()
            || self
                .render_indices
                .iter()
                .any(|&i| i as usize >= self.render_rank.len())
            || self.physical_indices.len() % 3 != 0
            || self.render_indices.len() % 3 != 0
            || self
                .least
                .iter()
                .zip(&self.most)
                .any(|(l, h)| !l.is_finite() || !h.is_finite() || l > h)
        {
            return Err("invalid static refit support");
        }
        let near: Vec<usize> = (0..p).filter(|&i| self.edge[i] < 0.03).collect();
        let initial: Vec<_> = self
            .cut_sources
            .iter()
            .map(|&(a, b, t)| support[a as usize].lerp(support[b as usize], t))
            .collect();
        let mut positions = initial;
        let mut up: Vec<_> = self
            .cut_sources
            .iter()
            .map(|&(a, b, t)| normals[a as usize].lerp(normals[b as usize], t).normalize())
            .collect();
        if up.iter().any(|q| !q.is_finite()) {
            return Err("degenerate posed support normal");
        }
        let skins = crate::close::skin_candidates(
            &near,
            &positions,
            support,
            &self.canonical,
            &self.coverage,
        );
        if skins.len() < 3 {
            return Err("insufficient posed support candidates");
        }
        let slots = self
            .around
            .iter()
            .try_fold(0usize, |sum, n| sum.checked_add(n.len()))
            .ok_or("refit work overflow")?;
        let work = near
            .len()
            .checked_mul(skins.len())
            .and_then(|n| n.checked_mul(9))
            .and_then(|n| slots.checked_add(p)?.checked_mul(500)?.checked_add(n))
            .ok_or("refit work overflow")?;
        if work > max_work {
            return Err("static refit budget");
        }
        let projections = crate::close::slide(
            &mut positions,
            &mut up,
            &near,
            &skins,
            &self.around,
            support,
            normals,
        );
        if projections
            .iter()
            .any(|p| p.best.iter().any(|&(d, _)| !d.is_finite() || d == f32::MAX))
        {
            return Err("undefined posed projection");
        }
        let up = crate::close::smooth_up(&up, &self.around);
        let heights = crate::close::heights(
            &positions,
            &up,
            &self.edge,
            &self.least,
            &self.most,
            &self.around,
        );
        let physical: Vec<_> = positions
            .iter()
            .zip(&up)
            .zip(&heights)
            .map(|((q, n), h)| *q + *n * *h)
            .collect();
        if physical.iter().any(|q| !q.is_finite()) {
            return Err("nonfinite posed fit");
        }
        let normals = crate::close::surface_normals(&physical, &self.physical_indices);
        let mesh = Mesh {
            places: self
                .render_rank
                .iter()
                .map(|&(i, _)| physical[i as usize])
                .collect(),
            normals: self
                .render_rank
                .iter()
                .map(|&(i, _)| normals[i as usize])
                .collect(),
            uv: self.render_uv.clone(),
            indices: self.render_indices.clone(),
            ..Mesh::default()
        };
        Ok(Refit {
            mesh,
            physical,
            candidates: skins.len(),
            projected: projections.len(),
            cost_bound: work,
        })
    }
}
