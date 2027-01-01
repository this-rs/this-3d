//! Measured, rectilinear interior parts. The millimetre plan owns the clearances; the very same
//! [`Dressing`] and quarry/GLB path used by the halls owns the image. No camera-specific model.
//!
//! A box is an occupied envelope (not a triangle collider). A masonry finish recesses its actual
//! stone relief into this envelope, so the declared clearance is conservative. Local relief is not
//! confused with a flat millimetre plane. Articulated doors and arbitrary furniture meshes are
//! outside this first contract.

use crate::dress::{Beam, Dressing, Kind, Lamp, Matter, Part, Seen, Spot, Stand, Surface};
use crate::glb::{self, View};
use crate::mason::{Cutting, Mason};
use crate::shapes::{Mesh, STRIDE, cube};
use glam::Vec3;
use std::collections::BTreeSet;

mod face_detail;
pub mod flight;
pub use face_detail::FaceDetailReceipt;

/// Upper bound for extra masonry triangles across all objects in one interior.
pub const MAX_MASONRY_DETAIL_TRIANGLES: usize = 16_384;

// A local coordinate chart: within 64 m even a translated f32 vertex has much less than 1 mm error.
const BOUND: i32 = 64_000;
const MAX_SOLIDS: usize = 512;
const MAX_OPENINGS: usize = 16;
const TOLERANCE_M: f32 = 0.000_1;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct BoxMm {
    min: [i32; 3],
    max: [i32; 3],
}
impl BoxMm {
    pub fn new(min: [i32; 3], max: [i32; 3]) -> Result<Self, String> {
        if (0..3).any(|k| min[k] < -BOUND || max[k] > BOUND || min[k] >= max[k]) {
            return Err("invalid local millimetre envelope".into());
        }
        Ok(Self { min, max })
    }
    pub fn min(&self) -> [i32; 3] {
        self.min
    }
    pub fn max(&self) -> [i32; 3] {
        self.max
    }
    pub fn dimensions(&self) -> [i32; 3] {
        std::array::from_fn(|k| self.max[k] - self.min[k])
    }
    /// Interiors overlap; a shared wall edge, or contact with the floor, is not overlap.
    pub fn overlaps(&self, b: &Self) -> bool {
        (0..3).all(|k| self.min[k] < b.max[k] && b.min[k] < self.max[k])
    }
    fn metres(&self) -> (Vec3, Vec3) {
        let of = |p: [i32; 3]| Vec3::from_array(p.map(|x| x as f32 * 0.001));
        (of(self.min), of(self.max))
    }
}

/// The inward face of a straight wall. X and Z only, Y is vertical.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Face {
    PosX,
    NegX,
    PosZ,
    NegZ,
}
impl Face {
    fn axis(self) -> usize {
        match self {
            Self::PosX | Self::NegX => 0,
            _ => 2,
        }
    }
    fn sign(self) -> f32 {
        match self {
            Self::PosX | Self::PosZ => 1.0,
            _ => -1.0,
        }
    }
    fn along(self) -> usize {
        2 - self.axis()
    }
    fn normal(self) -> Vec3 {
        let mut n = Vec3::ZERO;
        n[self.axis()] = self.sign();
        n
    }
}

/// Hole through the full thickness, in absolute millimetres: horizontal along the wall, then Y.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Opening {
    pub along: [i32; 2],
    pub y: [i32; 2],
}

#[derive(Debug, Clone, Copy)]
pub enum Finish {
    Plain(Matter),
    /// Dressed stone with actual geometry from the shared mason on the indicated face.
    Masonry {
        matter: Matter,
        face: Face,
        seed: u64,
    },
}

/// One named editable object. Its several pieces remain attached to its own unique ID.
#[derive(Debug, Clone)]
pub struct Object {
    id: String,
    boxes: Vec<BoxMm>,
    finish: Finish,
}
impl Object {
    pub fn solid(id: impl Into<String>, b: BoxMm, finish: Finish) -> Self {
        Self {
            id: id.into(),
            boxes: vec![b],
            finish,
        }
    }
    /// Partitions the wall minus the openings. The partition never fills an aperture, including
    /// a door that touches the floor. All coordinates remain integers through this operation.
    pub fn wall(
        id: impl Into<String>,
        b: BoxMm,
        face: Face,
        openings: &[Opening],
        finish: Finish,
    ) -> Result<Self, String> {
        if openings.len() > MAX_OPENINGS {
            return Err("too many wall openings".into());
        }
        if matches!(finish, Finish::Masonry { face: f, .. } if f != face) {
            return Err("masonry face differs from wall".into());
        }
        let u = face.along();
        let mut us = vec![b.min[u], b.max[u]];
        let mut ys = vec![b.min[1], b.max[1]];
        for (i, h) in openings.iter().enumerate() {
            let good = |v: [i32; 2], k: usize| b.min[k] <= v[0] && v[0] < v[1] && v[1] <= b.max[k];
            if !good(h.along, u) || !good(h.y, 1) {
                return Err("opening outside wall".into());
            }
            let overlaps = |a: [i32; 2], c: [i32; 2]| a[0] < c[1] && c[0] < a[1];
            if openings[..i]
                .iter()
                .any(|o| overlaps(o.along, h.along) && overlaps(o.y, h.y))
            {
                return Err("overlapping openings".into());
            }
            us.extend(h.along);
            ys.extend(h.y);
        }
        us.sort_unstable();
        us.dedup();
        ys.sort_unstable();
        ys.dedup();
        let mut boxes = Vec::new();
        for xx in us.windows(2) {
            for yy in ys.windows(2) {
                // Every cell has all four boundaries in the cut set. No rounding, no centroid ambiguity.
                if openings.iter().any(|h| {
                    h.along[0] <= xx[0] && xx[1] <= h.along[1] && h.y[0] <= yy[0] && yy[1] <= h.y[1]
                }) {
                    continue;
                }
                let (mut lo, mut hi) = (b.min, b.max);
                lo[u] = xx[0];
                hi[u] = xx[1];
                lo[1] = yy[0];
                hi[1] = yy[1];
                boxes.push(BoxMm::new(lo, hi)?);
            }
        }
        if boxes.is_empty() || boxes.len() > MAX_SOLIDS {
            return Err("empty or excessive wall partition".into());
        }
        Ok(Self {
            id: id.into(),
            boxes,
            finish,
        })
    }
    pub fn id(&self) -> &str {
        &self.id
    }
    pub fn envelopes(&self) -> &[BoxMm] {
        &self.boxes
    }
}

/// A simple measured place, with actual engine materials and lamp/beam data unchanged.
#[derive(Debug, Default, Clone)]
pub struct Interior {
    pub objects: Vec<Object>,
    pub lamps: Vec<Lamp>,
    pub beams: Vec<Beam>,
}

#[derive(Debug, Clone)]
pub struct Compiled {
    pub dressing: Dressing,
    /// One object ID per stand. Multiple wall parts retain the same name; separate pieces have
    /// distinct IDs. This is not a collider derived from the GLB's tessellation.
    pub ids: Vec<String>,
    pub envelopes: Vec<(String, BoxMm)>,
}
impl Compiled {
    /// The ordinary quarry/PBR GLB exporter, plus stable editable IDs on its mesh nodes.
    pub fn glb(&self, side: usize) -> Result<Vec<u8>, String> {
        glb::write_labeled(&self.dressing, View::Inside, side, &self.ids)
    }
}

fn bounds(mesh: &Mesh) -> (Vec3, Vec3) {
    (0..mesh.count()).fold((Vec3::INFINITY, Vec3::NEG_INFINITY), |(a, b), i| {
        (a.min(mesh.place(i)), b.max(mesh.place(i)))
    })
}
fn box_mesh(lo: Vec3, hi: Vec3) -> Mesh {
    let mut m = Mesh::default();
    let c = cube();
    for (p, n) in c.p.into_iter().zip(c.n) {
        let at = Vec3::from_array(std::array::from_fn(
            |k| if p[k] < 0.0 { lo[k] } else { hi[k] },
        ));
        m.vertex(at, n, Vec3::ONE, 0.0);
    }
    m.indices.extend(c.f.into_iter().flatten());
    m
}

/// The original mason supplies the visible surface and mortar. The structural core has the
/// same outline and reaches the mortar depth, not the crest, so it cannot hide the relief.
fn masonry(
    b: BoxMm,
    face: Face,
    seed: u64,
    detail_cap: Option<usize>,
) -> Result<(Mesh, face_detail::Refinement), String> {
    let (lo, hi) = b.metres();
    let (a, u, n) = (face.axis(), face.along(), face.normal());
    let w = hi[u] - lo[u];
    let h = hi.y - lo.y;
    if w < 0.06 || h < 0.06 || hi[a] - lo[a] < 0.05 {
        return Err("masonry partition too small for relief".into());
    }
    let mut mason = Mason::new(seed);
    let cut = Cutting {
        long: [0.24, 0.52],
        joint: 0.009,
        edge: 0.008,
        bump: 0.002,
        tone: Vec3::ONE,
        tall: 0.0,
        turns: 0.0,
    };
    let rows = (h / 0.24).round().max(1.0) as usize;
    for i in 0..rows {
        let ya = h * i as f32 / rows as f32;
        let yb = if i + 1 == rows {
            h
        } else {
            h * (i + 1) as f32 / rows as f32
        };
        mason.course([ya, yb], [0.0; 2], [w; 2]);
    }
    let front = if face.sign() > 0.0 { hi[a] } else { lo[a] };
    let at = |s: f32, t: f32| {
        let mut p = lo;
        p[a] = front;
        p[u] = lo[u] + s;
        p.y = lo.y + t;
        (p, n)
    };
    mason.lay(&at, &cut);
    let mut m = mason.low;
    if m.indices.is_empty() || mason.loose != 0 {
        return Err("masonry could not cover its sheet".into());
    }
    let detail = detail_cap.map_or(Ok(face_detail::Refinement::default()), |cap| {
        face_detail::refine(&mut m, n, seed as u32 ^ (seed >> 32) as u32, cap)
    })?;
    // Position actual crest exactly at the occupied-envelope face, not the nominal sheet.
    let (small, big) = bounds(&m);
    let (crest, valley) = if face.sign() > 0.0 {
        (big[a], small[a])
    } else {
        (small[a], big[a])
    };
    let delta = front - crest;
    let depth = valley + delta;
    if (depth - front).abs() < 0.001 || depth <= lo[a] || depth >= hi[a] {
        return Err("relief outside measured core".into());
    }
    for v in m.vertices.as_chunks_mut::<STRIDE>().0 {
        v[a] += delta;
    }
    let (mut core_lo, mut core_hi) = (lo, hi);
    if face.sign() > 0.0 {
        core_hi[a] = depth;
    } else {
        core_lo[a] = depth;
    }
    let b = box_mesh(core_lo, core_hi);
    let base = m.count();
    m.vertices.extend(b.vertices);
    m.indices.extend(b.indices.into_iter().map(|i| base + i));
    Ok((m, detail))
}

impl Interior {
    pub fn compile(&self) -> Result<Compiled, String> {
        self.compile_impl(None).map(|(compiled, _)| compiled)
    }

    /// Add geometric relief to eligible stone faces inside the measured envelopes.
    /// The budget covers the whole interior. A cap above
    /// [`MAX_MASONRY_DETAIL_TRIANGLES`] or below the required count rejects the
    /// entire candidate. Use [`Self::compile`] for the original unrefined faces.
    pub fn compile_with_masonry_face_detail(
        &self,
        cap: usize,
    ) -> Result<(Compiled, FaceDetailReceipt), String> {
        if cap > MAX_MASONRY_DETAIL_TRIANGLES {
            return Err(format!(
                "interior masonry detail cap exceeds {MAX_MASONRY_DETAIL_TRIANGLES} extra triangles"
            ));
        }
        self.compile_impl(Some(cap))
    }

    fn compile_impl(
        &self,
        detail_cap: Option<usize>,
    ) -> Result<(Compiled, FaceDetailReceipt), String> {
        let mut detail = FaceDetailReceipt::default();
        let mut d = Dressing::default();
        let mut ids = Vec::new();
        let mut envelopes: Vec<(String, BoxMm)> = Vec::new();
        let mut distinct = BTreeSet::new();
        if self.objects.iter().map(|o| o.boxes.len()).sum::<usize>() > MAX_SOLIDS {
            return Err("too many interior solids".into());
        }
        for object in &self.objects {
            if object.id.is_empty() || object.id.len() > 128 || !distinct.insert(&object.id) {
                return Err("invalid or duplicate interior ID".into());
            }
            for b in &object.boxes {
                if envelopes.iter().any(|(_, other)| b.overlaps(other)) {
                    return Err(format!("overlapping occupied envelope: {}", object.id));
                }
                let (lo, hi) = b.metres();
                let (mut mesh, matter, refinement) = match object.finish {
                    Finish::Plain(m) => (box_mesh(lo, hi), m, None),
                    Finish::Masonry { matter, face, seed } => {
                        if matter.surface != Some(Surface::CutStone) || matter.stone >= 4 {
                            return Err("masonry needs a known cut stone".into());
                        }
                        let remaining = detail_cap.map(|cap| cap - detail.added_triangles);
                        let (mesh, refinement) = masonry(*b, face, seed, remaining)?;
                        (mesh, matter, Some(refinement))
                    }
                };
                if matter.kind != Kind::Solid {
                    return Err("measured parts need solid material".into());
                }
                let (a, z) = bounds(&mesh);
                if !a.is_finite()
                    || !z.is_finite()
                    || (a - lo).abs().max_element() > TOLERANCE_M
                    || (z - hi).abs().max_element() > TOLERANCE_M
                {
                    return Err("mesh does not match the measured envelope".into());
                }
                let center = (a + z) * 0.5;
                for v in mesh.vertices.as_chunks_mut::<STRIDE>().0 {
                    for k in 0..3 {
                        v[k] -= center[k];
                    }
                }
                if let Some(refinement) = refinement {
                    detail.append(refinement.finish(&mesh));
                }
                let part = d.parts.len();
                d.parts.push(Part { mesh, matter });
                d.stands.push(Stand {
                    part,
                    spots: vec![Spot {
                        p: center,
                        turn: 0.0,
                        scale: Vec3::ONE,
                        tone: 0.5,
                    }],
                    shadow: true,
                    range: [0.0, 400.0],
                    seen: Seen::Always,
                });
                ids.push(object.id.clone());
                envelopes.push((object.id.clone(), *b));
            }
        }
        d.lamps = self.lamps.clone();
        d.beams = self.beams.clone();
        // For this first one-storey local chart, the floor used by the eye is the smallest exposed
        // top of a named piece only when a caller explicitly supplies a floor; do not infer it
        // from arbitrary furniture heights. All current stands are visible at every height.
        Ok((
            Compiled {
                dressing: d,
                ids,
                envelopes,
            },
            detail,
        ))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::Value;

    fn fixture() -> Interior {
        let plain = Finish::Plain(Matter::plain([0.6; 3], [0.6; 3]));
        let wood = Finish::Plain(
            Matter::plain([0.35, 0.19, 0.09], [0.35, 0.19, 0.09]).of(Surface::Wood, 0.6),
        );
        let stone = Finish::Masonry {
            matter: Matter::plain([0.35, 0.312, 0.262], [0.35, 0.312, 0.262])
                .of(Surface::CutStone, 1.5)
                .from(1),
            face: Face::NegZ,
            seed: 42,
        };
        let b = |min, max| BoxMm::new(min, max).unwrap();
        let solid = |id, min, max, finish| Object::solid(id, b(min, max), finish);
        Interior {
            objects: vec![
                solid("floor", [0, -120, 0], [4000, 0, 3200], plain),
                Object::wall(
                    "north",
                    b([0, 0, 3200], [4000, 2600, 3400]),
                    Face::NegZ,
                    &[Opening {
                        along: [1250, 2150],
                        y: [0, 2040],
                    }],
                    stone,
                )
                .unwrap(),
                solid("west", [-160, 0, 0], [0, 2600, 3200], plain),
                solid("east", [4000, 0, 0], [4160, 2600, 3200], plain),
                Object::wall(
                    "south",
                    b([0, 0, -160], [4000, 2600, 0]),
                    Face::PosZ,
                    &[Opening {
                        along: [1900, 3300],
                        y: [900, 2150],
                    }],
                    plain,
                )
                .unwrap(),
                solid("cabinet-a", [0, 0, 0], [600, 900, 620], wood),
                solid("cabinet-b", [600, 0, 0], [1200, 900, 620], wood),
                solid("cabinet-c", [1200, 0, 0], [1800, 900, 620], wood),
                solid("counter", [0, 900, 0], [1800, 930, 620], plain),
            ],
            lamps: vec![Lamp {
                place: Vec3::new(1.0, 2.4, 1.13),
                colour: [2.0, 1.9, 1.8],
                radius: 0.06,
                reach: 5.0,
                room: None,
            }],
            beams: vec![Beam {
                place: Vec3::new(2.6, 1.5, -0.01),
                toward: Vec3::new(0.0, -0.5, 1.0),
                colour: [1.0, 1.1, 1.4],
                reach: 6.0,
                edge: 0.9,
                radius: 0.3,
            }],
        }
    }

    fn intersects_z(line: [f32; 2], vertices: [Vec3; 3]) -> bool {
        // Barycentric containment of the ray in the projected x/y triangle. Degenerate projected
        // edges have no area; other triangles own their boundary. All north vertices are in z=[3.2,3.4].
        let [a, b, c] = vertices;
        let cross = |a: [f32; 2], b: [f32; 2]| a[0] * b[1] - a[1] * b[0];
        let x = [b.x - a.x, b.y - a.y];
        let y = [c.x - a.x, c.y - a.y];
        let p = [line[0] - a.x, line[1] - a.y];
        let d = cross(x, y);
        if d.abs() < 1e-10 {
            return false;
        }
        let u = cross(p, y) / d;
        let v = cross(x, p) / d;
        u >= -1e-5 && v >= -1e-5 && u + v <= 1.0 + 1e-5
    }

    #[test]
    fn mm_envelopes_and_real_wall_aperture_are_visible() {
        let compiled = fixture().compile().unwrap();
        let mut north = Vec::new();
        let mut max_error = 0.0f32;
        let mut relief_triangles = 0;
        for (i, s) in compiled.dressing.stands.iter().enumerate() {
            let (id, mm) = &compiled.envelopes[i];
            assert_eq!(id, &compiled.ids[i]);
            let m = &compiled.dressing.parts[s.part].mesh;
            let (a, b) = bounds(m);
            let (lo, hi) = mm.metres();
            max_error = max_error
                .max((a + s.spots[0].p - lo).abs().max_element())
                .max((b + s.spots[0].p - hi).abs().max_element());
            if id == "north" {
                // The mason's own negative weight is not a texture overlay: vertices at many
                // distinct z depths lie on real, non-flat stone and mortar triangles.
                let depths: BTreeSet<_> = m
                    .vertices
                    .as_chunks::<STRIDE>()
                    .0
                    .iter()
                    .filter(|v| v[9] < 0.0)
                    .map(|v| v[2].to_bits())
                    .collect();
                assert!(depths.len() > 8);
                relief_triangles += m.triangles() - 12;
                north.extend(
                    m.indices
                        .as_chunks::<3>()
                        .0
                        .iter()
                        .map(|t| t.map(|v| m.place(v) + s.spots[0].p)),
                );
            }
        }
        assert!(max_error < TOLERANCE_M);
        assert!(relief_triangles > 100);
        // Measure the actual emitted mesh, not just the input boxes: every ray through the
        // north wall misses iff inside the 900 x 2040 mm doorway (near each 1 mm boundary too).
        let mut x: Vec<f32> = (0..80).map(|i| (i as f32 + 0.5) * 0.05).collect();
        let mut y: Vec<f32> = (0..52).map(|i| (i as f32 + 0.5) * 0.05).collect();
        x.extend([1.2495, 1.2505, 2.1495, 2.1505]);
        y.extend([0.0005, 2.0395, 2.0405]);
        let mut probes = 0;
        for x in x {
            for &y in &y {
                let opening = x > 1.25 && x < 2.15 && y < 2.04;
                let hit = north.iter().any(|t| intersects_z([x, y], *t));
                assert_eq!(hit, !opening, "ray ({x},{y})");
                probes += 1;
            }
        }
        assert_eq!(probes, 4620);
        eprintln!(
            "max envelope error {} mm; {} actual masonry triangles; {} wall rays",
            max_error * 1000.0,
            relief_triangles,
            probes
        );
    }

    #[test]
    fn masonry_face_detail_owns_real_geometry_and_keeps_measured_apertures() {
        let room = fixture();
        let base = room.compile().unwrap();
        let (detail, receipt) = room.compile_with_masonry_face_detail(16_384).unwrap();
        assert_eq!(base.ids, detail.ids);
        assert_eq!(base.envelopes, detail.envelopes);
        assert!(receipt.cells > 0 && receipt.added_triangles > 0);
        assert_eq!(receipt.cells * 18, receipt.added_triangles);
        assert_eq!(
            detail.dressing.triangles() - base.dressing.triangles(),
            receipt.added_triangles
        );
        let mut north = Vec::new();
        for (i, s) in detail.dressing.stands.iter().enumerate() {
            let b = &base.dressing.parts[base.dressing.stands[i].part].mesh;
            let m = &detail.dressing.parts[s.part].mesh;
            if detail.ids[i] != "north" {
                assert_eq!(b, m);
                continue;
            }
            let (lo, hi) = bounds(m);
            let (old_lo, old_hi) = bounds(b);
            assert_eq!((lo, hi), (old_lo, old_hi));
            assert_eq!(s.spots[0].p, base.dressing.stands[i].spots[0].p);
            // The final 24 source vertices/12 triangles are the measured
            // structural core. All earlier masonry vertices retain position.
            for k in 0..b.count() - 24 {
                assert_eq!(b.place(k), m.place(k));
            }
            for k in 0..24 {
                assert_eq!(b.place(b.count() - 24 + k), m.place(m.count() - 24 + k));
            }
            north.extend(
                m.indices
                    .as_chunks::<3>()
                    .0
                    .iter()
                    .map(|t| t.map(|v| m.place(v) + s.spots[0].p)),
            );
        }
        let mut x: Vec<f32> = (0..80).map(|i| (i as f32 + 0.5) * 0.05).collect();
        let mut y: Vec<f32> = (0..52).map(|i| (i as f32 + 0.5) * 0.05).collect();
        x.extend([1.2495, 1.2505, 2.1495, 2.1505]);
        y.extend([0.0005, 2.0395, 2.0405]);
        for x in x {
            for &y in &y {
                assert_eq!(
                    north.iter().any(|t| intersects_z([x, y], *t)),
                    !(x > 1.25 && x < 2.15 && y < 2.04)
                );
            }
        }
        // Real GLB and native cluster cooker. This verifies accepted source
        // geometry and exact level-zero triangle count; the independent
        // decoded CLUS edge/ray witness remains required for promotion.
        let glb = detail.glb(64).unwrap();
        let surface = this_3d_clusters::glb::read(&glb).unwrap();
        assert_eq!(surface.triangles.len(), detail.dressing.triangles());
        let step = 2f32.powi(-14);
        let packed = this_3d_clusters::cook(
            &surface.source(),
            this_3d_clusters::Options {
                step,
                threads: 1,
                ..Default::default()
            },
        )
        .unwrap();
        assert!(f32::from_bits(packed.words[8]) <= step);
        assert!(f32::from_bits(packed.words[9]) <= step * 2.);
        let at = packed.words[4] as usize;
        let count = packed.words[5] as usize;
        let finest = (0..count)
            .filter_map(|i| {
                let p = at + 20 * i;
                (((packed.words[p + 14] >> 16) & 31) == 0)
                    .then_some((packed.words[p + 12] & 127) as usize + 1)
            })
            .sum::<usize>();
        assert_eq!(finest, surface.triangles.len());
        assert!(
            room.compile_with_masonry_face_detail(receipt.added_triangles - 1)
                .is_err()
        );
        assert!(room.compile_with_masonry_face_detail(16_385).is_err());
    }

    fn parts(file: &[u8]) -> (Value, &[u8]) {
        let long = u32::from_le_bytes(file[12..16].try_into().unwrap()) as usize;
        (
            serde_json::from_slice(&file[20..20 + long]).unwrap(),
            &file[28 + long..],
        )
    }

    #[test]
    fn measured_objects_use_the_same_real_glb_material_and_light_path() {
        let c = fixture().compile().unwrap();
        let original = glb::write_with(&c.dressing, View::Inside, 64);
        let labeled = c.glb(64).unwrap();
        let (ordinary, original_bin) = parts(&original);
        let (mut measured, measured_bin) = parts(&labeled);
        assert_eq!(original_bin, measured_bin);
        let nodes = measured["nodes"].as_array_mut().unwrap();
        assert_eq!(
            nodes.iter().filter(|n| n["mesh"].is_number()).count(),
            c.ids.len()
        );
        for (n, id) in nodes
            .iter_mut()
            .filter(|n| n["mesh"].is_number())
            .zip(&c.ids)
        {
            assert_eq!(n["name"], *id);
            assert_eq!(n["extras"]["placeObject"], *id);
            n.as_object_mut().unwrap().remove("name");
            n.as_object_mut().unwrap().remove("extras");
        }
        assert_eq!(
            ordinary, measured,
            "labels must not change actual renderer inputs"
        );
        assert_eq!(
            ordinary["extensions"]["KHR_lights_punctual"]["lights"]
                .as_array()
                .unwrap()
                .len(),
            2
        );
        let stone = ordinary["materials"]
            .as_array()
            .unwrap()
            .iter()
            .filter(|m| m["extras"]["surface"] == "cut stone");
        assert!(stone.clone().count() > 0);
        assert!(
            stone
                .clone()
                .all(|m| m["normalTexture"]["index"].is_number()
                    && m["occlusionTexture"]["index"].is_number()
                    && m["pbrMetallicRoughness"]["baseColorTexture"]["index"].is_number()
                    && m["pbrMetallicRoughness"]["metallicRoughnessTexture"]["index"].is_number())
        );
        let read = this_3d_clusters::glb::read(&labeled).unwrap();
        assert_eq!(read.triangles.len(), c.dressing.triangles());
        assert!(read.matters.iter().any(|m| m.picture.is_some()));
        // All of this is the engine's actual loader, not a reconstruction of its triangle count.
        assert_eq!(read.normals.len(), read.positions.len());
        eprintln!(
            "{} vertices, {} triangles, {} image-bearing materials, {} bytes",
            read.positions.len(),
            read.triangles.len(),
            read.matters.iter().filter(|m| m.picture.is_some()).count(),
            labeled.len()
        );
    }

    #[test]
    fn rejected_plans_do_not_silently_change_the_dimensions() {
        let b = |a, c| BoxMm::new(a, c).unwrap();
        let finish = Finish::Plain(Matter::plain([0.5; 3], [0.5; 3]));
        let wall = b([0, 0, 0], [4000, 2600, 160]);
        assert!(BoxMm::new([0, 0, 0], [0, 1, 1]).is_err());
        assert!(BoxMm::new([0, 0, 0], [64001, 1, 1]).is_err());
        let o = Opening {
            along: [1250, 2150],
            y: [0, 2040],
        };
        assert!(Object::wall("w", wall, Face::PosZ, &[o, o], finish).is_err());
        assert!(
            Object::wall(
                "w",
                wall,
                Face::PosZ,
                &[Opening {
                    along: [3900, 4100],
                    y: [0, 2040]
                }],
                finish
            )
            .is_err()
        );
        let mut p = fixture();
        p.objects.push(Object::solid(
            "cabinet-a",
            b([2000, 0, 0], [2600, 900, 620]),
            finish,
        ));
        assert!(p.compile().is_err());
        let mut p = fixture();
        p.objects.push(Object::solid(
            "collision",
            b([500, 100, 100], [700, 200, 200]),
            finish,
        ));
        assert!(p.compile().is_err());
        let c = fixture().compile().unwrap();
        assert!(glb::write_labeled(&c.dressing, View::Inside, 64, &[]).is_err());
        assert!(c.glb(63).is_err());
    }
}
