//! Original attachment ranks retained independently of the legacy skin draw.
//! A body-cut rank is NOT a visible triangle and no nearest-body fallback is
//! permitted. This witness contains real source geometry, morphs and joint
//! shares; it is not a GPU, body ownership, cloth occlusion or cook proof.
use crate::{body, genes::Genes, neck, person::Person};
use glam::{Mat4, Vec3};
use sha2::{Digest, Sha256};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SkinPart {
    Face,
    Scalp,
}
impl SkinPart {
    fn index(self) -> usize {
        match self {
            Self::Face => 0,
            Self::Scalp => 1,
        }
    }
}
const PARTS: [SkinPart; 2] = [SkinPart::Face, SkinPart::Scalp];
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SupportRefusal {
    Identity,
    MissingRank,
    SingularOriginal,
    SingularPose,
    InvalidPose,
    InvalidRenderSlot,
    /// Original head surface was suppressed by the body-cut producer.
    /// Body ownership/physical visibility of the hair still needs proof.
    BodySupportPending,
}
impl std::fmt::Display for SupportRefusal {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "source attachment: {self:?}")
    }
}
impl std::error::Error for SupportRefusal {}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum RenderSlot {
    /// Zero-based ordinal among visible slots of this skin, skipping cuts
    /// and invalid triangles. The legacy Portrait GLB retains those slots.
    Visible {
        active_rank: u32,
    },
    BodyCut,
    Invalid,
}
#[derive(Debug, Clone)]
pub struct SourceSlot {
    source_rank: u32,
    source_vertices: [u32; 3],
    support_vertices: [u32; 3],
    legacy_indices: [u32; 3],
    render_slot: RenderSlot,
}
impl SourceSlot {
    /// Pre-cut triangle ordinal, also the slot in the legacy Portrait GLB.
    /// A body cut leaves a collapsed triangle at that ordinal.
    pub fn source_rank(&self) -> u32 {
        self.source_rank
    }
    /// IDs in the native pre-cut subdivided surface, not GLB vertex ranks.
    pub fn source_vertices(&self) -> [u32; 3] {
        self.source_vertices
    }
    pub fn render_slot(&self) -> RenderSlot {
        self.render_slot
    }
    pub fn legacy_indices(&self) -> [u32; 3] {
        self.legacy_indices
    }
}
#[derive(Debug, Clone)]
struct Delta {
    expression: u32,
    position: Vec3,
    normal: Vec3,
}
#[derive(Debug, Clone)]
pub struct SourceVertex {
    source_id: u32,
    rest: Vec3,
    normal: Vec3,
    shares: [f32; 3],
    deltas: Vec<Delta>,
}
impl SourceVertex {
    pub fn source_id(&self) -> u32 {
        self.source_id
    }
    pub fn rest(&self) -> Vec3 {
        self.rest
    }
    pub fn normal(&self) -> Vec3 {
        self.normal
    }
    pub fn joint_shares(&self) -> [f32; 3] {
        self.shares
    }
    /// Exact sparse offsets supplied by the current producer, in expression order.
    pub fn morph_offsets(&self) -> impl Iterator<Item = (u32, Vec3, Vec3)> + '_ {
        self.deltas
            .iter()
            .map(|d| (d.expression, d.position, d.normal))
    }
}
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum HairKind {
    Strand,
    Lock,
}
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct HairBinding {
    pub part: SkinPart,
    pub kind: HairKind,
    pub ordinal: usize,
    /// The original triangle recorded by the legacy Portrait GLB.
    pub source_rank: u32,
    /// A valid source frame alone does not grant use as a visible hair.
    pub original_support: bool,
    /// Filtered ordinal from [`SupportAtlas::visible_render_rank`].
    pub visible_attachment: Result<u32, SupportRefusal>,
}
#[derive(Debug, Default, Clone, PartialEq, Eq)]
pub struct SupportSummary {
    pub source_slots: usize,
    pub visible_slots: usize,
    pub body_cut_slots: usize,
    pub invalid_slots: usize,
    pub singular_original_slots: usize,
    pub hairs: usize,
    pub original_supported_hairs: usize,
    pub visible_hairs: usize,
    pub body_support_pending_hairs: usize,
    pub other_pending_hairs: usize,
}
#[derive(Debug, Clone)]
pub struct SupportAtlas {
    genes: Genes,
    names: Vec<String>,
    source_vertices: Vec<SourceVertex>,
    slots: [Vec<SourceSlot>; 2],
    source_digest: [u8; 32],
    legacy_digest: [u8; 32],
}
pub(crate) struct SourceInput<'a> {
    pub positions: &'a [Vec3],
    pub normals: &'a [Vec3],
    pub neutral: &'a [Vec3],
    pub morphs: &'a [Vec<(u32, Vec3, Vec3)>],
    // Actual source quads→triangles list from the skin producer before cut.
    pub corners: [&'a [[u32; 3]]; 2],
}

fn valid_triangle(t: [Vec3; 3]) -> bool {
    if !t.iter().all(|v| v.is_finite()) {
        return false;
    }
    let [a, b, c] = t.map(|v| v.to_array().map(f64::from));
    let u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    let v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    [
        u[1] * v[2] - u[2] * v[1],
        u[2] * v[0] - u[0] * v[2],
        u[0] * v[1] - u[1] * v[0],
    ] != [0.0; 3]
}
fn count(h: &mut Sha256, n: usize) {
    h.update((n as u64).to_le_bytes());
}
fn floats(h: &mut Sha256, v: impl IntoIterator<Item = f32>) {
    for x in v {
        h.update(x.to_le_bytes());
    }
}
fn ids(h: &mut Sha256, v: impl IntoIterator<Item = u32>) {
    for x in v {
        h.update(x.to_le_bytes());
    }
}

fn legacy_digest(p: &Person) -> [u8; 32] {
    let mut h = Sha256::new();
    h.update(b"People/legacy-attachment-input/2");
    h.update(p.genes.seed.to_le_bytes());
    h.update([u8::from(p.body.is_some())]);
    for (m, _, strands) in &p.skins {
        count(&mut h, m.places.len());
        for v in &m.places {
            floats(&mut h, v.to_array());
        }
        count(&mut h, m.indices.len());
        ids(&mut h, m.indices.iter().copied());
        count(&mut h, m.normals.len());
        for v in &m.normals {
            floats(&mut h, v.to_array());
        }
        count(&mut h, m.uv.len());
        for v in &m.uv {
            floats(&mut h, v.to_array());
        }
        count(&mut h, m.follows.len());
        for v in &m.follows {
            floats(&mut h, *v);
        }
        count(&mut h, m.shapes.len());
        for s in &m.shapes {
            count(&mut h, s.at.len());
            ids(&mut h, s.at.iter().copied());
            count(&mut h, s.places.len());
            for v in &s.places {
                floats(&mut h, v.to_array());
            }
            count(&mut h, s.normals.len());
            for v in &s.normals {
                floats(&mut h, v.to_array());
            }
        }
        count(&mut h, strands.len());
        for s in strands {
            ids(&mut h, [s.on]);
            floats(&mut h, s.root.to_array());
            floats(&mut h, s.normal.to_array());
            floats(&mut h, s.towards.to_array());
            floats(&mut h, [s.length, s.wide]);
            floats(&mut h, s.colour.to_array());
        }
    }
    // The legacy exporter adds these per-body morphs to both head skins.
    // Bind each list separately so the face/scalp boundary is also checked.
    count(&mut h, p.became.len());
    for way in &p.became {
        for skin in way {
            count(&mut h, skin.len());
            for delta in skin {
                floats(&mut h, delta.to_array());
            }
        }
    }
    for locks in &p.locks {
        count(&mut h, locks.len());
        for l in locks {
            ids(&mut h, [l.on]);
            // (As many points as its turns ask for: how many is part of what it is.)
            count(&mut h, l.nodes.len());
            for v in &l.nodes {
                floats(&mut h, v.to_array());
            }
            floats(&mut h, l.fibre.told());
            floats(&mut h, [l.length, l.wide]);
        }
    }
    for v in p.joints {
        floats(&mut h, v.to_array());
    }
    if let Some(b) = &p.body {
        count(&mut h, b.joints.len());
        for v in &b.joints {
            floats(&mut h, v.to_array());
        }
        floats(&mut h, [b.lift]);
    }
    h.finalize().into()
}
impl SupportAtlas {
    fn compute_source_digest(&self) -> [u8; 32] {
        let mut h = Sha256::new();
        h.update(b"People/original-attachment-support/1");
        h.update(self.genes.seed.to_le_bytes());
        count(&mut h, self.names.len());
        for name in &self.names {
            count(&mut h, name.len());
            h.update(name.as_bytes());
        }
        count(&mut h, self.source_vertices.len());
        for v in &self.source_vertices {
            ids(&mut h, [v.source_id]);
            floats(&mut h, v.rest.to_array());
            floats(&mut h, v.normal.to_array());
            floats(&mut h, v.shares);
            count(&mut h, v.deltas.len());
            for d in &v.deltas {
                ids(&mut h, [d.expression]);
                floats(&mut h, d.position.to_array());
                floats(&mut h, d.normal.to_array());
            }
        }
        for slots in &self.slots {
            count(&mut h, slots.len());
            for s in slots {
                ids(&mut h, [s.source_rank]);
                ids(&mut h, s.source_vertices);
                ids(&mut h, s.support_vertices);
                ids(&mut h, s.legacy_indices);
                match s.render_slot {
                    RenderSlot::Visible { active_rank } => {
                        h.update([1]);
                        ids(&mut h, [active_rank]);
                    }
                    RenderSlot::BodyCut => h.update([2]),
                    RenderSlot::Invalid => h.update([3]),
                }
            }
        }
        h.finalize().into()
    }
    pub fn source_digest(&self) -> [u8; 32] {
        self.source_digest
    }
    pub fn vertices(&self) -> &[SourceVertex] {
        &self.source_vertices
    }
    pub fn slots(&self, part: SkinPart) -> &[SourceSlot] {
        &self.slots[part.index()]
    }
    pub fn verify_identity(&self, p: &Person) -> Result<(), SupportRefusal> {
        if self.genes != p.genes
            || self.names != p.names
            || self.legacy_digest != legacy_digest(p)
            || self.source_digest != self.compute_source_digest()
        {
            return Err(SupportRefusal::Identity);
        }
        Ok(())
    }
    fn slot(&self, part: SkinPart, rank: u32) -> Result<&SourceSlot, SupportRefusal> {
        self.slots(part)
            .get(rank as usize)
            .filter(|s| s.source_rank == rank)
            .ok_or(SupportRefusal::MissingRank)
    }
    pub fn original_vertices(
        &self,
        part: SkinPart,
        rank: u32,
    ) -> Result<[&SourceVertex; 3], SupportRefusal> {
        let s = self.slot(part, rank)?;
        let [a, b, c] = s
            .support_vertices
            .map(|i| self.source_vertices.get(i as usize));
        let [Some(a), Some(b), Some(c)] = [a, b, c] else {
            return Err(SupportRefusal::Identity);
        };
        let v = [a, b, c];
        if v.map(|v| v.source_id) != s.source_vertices {
            return Err(SupportRefusal::Identity);
        }
        if !valid_triangle(v.map(|v| v.rest)) {
            return Err(SupportRefusal::SingularOriginal);
        }
        Ok(v)
    }
    pub fn original_triangle(
        &self,
        part: SkinPart,
        rank: u32,
    ) -> Result<[Vec3; 3], SupportRefusal> {
        Ok(self.original_vertices(part, rank)?.map(|v| v.rest))
    }
    /// Return the ordinal after filtering out body cuts and invalid slots
    /// within this skin. Use [`Self::legacy_glb_rank`] to index the original
    /// Portrait GLB. A conforming Lead mesh requires its own anchor transport.
    pub fn visible_render_rank(&self, part: SkinPart, rank: u32) -> Result<u32, SupportRefusal> {
        self.original_triangle(part, rank)?;
        match self.slot(part, rank)?.render_slot {
            RenderSlot::Visible { active_rank } => Ok(active_rank),
            RenderSlot::BodyCut => Err(SupportRefusal::BodySupportPending),
            RenderSlot::Invalid => Err(SupportRefusal::InvalidRenderSlot),
        }
    }
    /// Resolve a visible source triangle in the legacy Portrait index buffer.
    /// Its slot stays in place even when earlier triangles were masked.
    /// A hidden support never grants permission to draw the hair.
    pub fn legacy_glb_rank(&self, part: SkinPart, rank: u32) -> Result<u32, SupportRefusal> {
        self.visible_render_rank(part, rank)?;
        Ok(rank)
    }
    /// Source-level CPU evaluation from actual sparse morph offsets and joint
    /// shares. The supplied affine matrices act in source space. This is not
    /// the quantized GLB/GPU skinning result nor a proof of visibility.
    pub fn pose_original(
        &self,
        part: SkinPart,
        rank: u32,
        weights: &[f32],
        joints: [Mat4; 3],
    ) -> Result<[Vec3; 3], SupportRefusal> {
        if weights.len() != self.names.len()
            || !weights.iter().all(|w| w.is_finite())
            || !joints.iter().all(|m| {
                let a = m.to_cols_array();
                a.iter().all(|x| x.is_finite())
                    && a[3] == 0.0
                    && a[7] == 0.0
                    && a[11] == 0.0
                    && a[15] == 1.0
            })
        {
            return Err(SupportRefusal::InvalidPose);
        }
        let v = self.original_vertices(part, rank)?.map(|v| {
            let at = v.deltas.iter().fold(v.rest, |p, d| {
                p + d.position * weights[d.expression as usize]
            });
            joints
                .iter()
                .zip(v.shares)
                .fold(Vec3::ZERO, |p, (m, w)| p + m.transform_point3(at) * w)
        });
        if !valid_triangle(v) {
            return Err(SupportRefusal::SingularPose);
        }
        Ok(v)
    }
    pub fn bindings(&self, p: &Person) -> Result<Vec<HairBinding>, SupportRefusal> {
        self.verify_identity(p)?;
        let mut out = Vec::new();
        for part in PARTS {
            let i = part.index();
            let hairs = p.skins[i]
                .2
                .iter()
                .enumerate()
                .map(|(i, s)| (HairKind::Strand, i, s.on))
                .chain(
                    p.locks[i]
                        .iter()
                        .enumerate()
                        .map(|(i, s)| (HairKind::Lock, i, s.on)),
                );
            for (kind, ordinal, source_rank) in hairs {
                out.push(HairBinding {
                    part,
                    kind,
                    ordinal,
                    source_rank,
                    original_support: self.original_triangle(part, source_rank).is_ok(),
                    visible_attachment: self.visible_render_rank(part, source_rank),
                });
            }
        }
        Ok(out)
    }
    pub fn summary(&self, p: &Person) -> Result<SupportSummary, SupportRefusal> {
        let bindings = self.bindings(p)?;
        let mut s = SupportSummary::default();
        for part in PARTS {
            for slot in self.slots(part) {
                s.source_slots += 1;
                if self.original_triangle(part, slot.source_rank).is_err() {
                    s.singular_original_slots += 1;
                }
                match slot.render_slot {
                    RenderSlot::Visible { .. } => s.visible_slots += 1,
                    RenderSlot::BodyCut => s.body_cut_slots += 1,
                    RenderSlot::Invalid => s.invalid_slots += 1,
                }
            }
        }
        for b in bindings {
            s.hairs += 1;
            s.original_supported_hairs += usize::from(b.original_support);
            match b.visible_attachment {
                Ok(_) => s.visible_hairs += 1,
                Err(SupportRefusal::BodySupportPending) => s.body_support_pending_hairs += 1,
                Err(_) => s.other_pending_hairs += 1,
            }
        }
        Ok(s)
    }
}

// Capture directly from the actual make() call while its native source, before
// seam clipping and legacy slots, still exists. No reconstruction from a GLB.
pub(crate) fn capture(input: SourceInput<'_>, p: &Person) -> Result<SupportAtlas, SupportRefusal> {
    let n = input.positions.len();
    if input.normals.len() != n || input.neutral.len() != n || input.morphs.len() != p.names.len() {
        return Err(SupportRefusal::Identity);
    }
    let mut used = vec![false; n];
    for corners in input.corners {
        for &i in corners.iter().flatten() {
            *used.get_mut(i as usize).ok_or(SupportRefusal::Identity)? = true;
        }
    }
    let mut lookup = vec![u32::MAX; n];
    let mut vertices = Vec::new();
    for (i, &is_used) in used.iter().enumerate() {
        if !is_used {
            continue;
        }
        let (rest, normal) = (input.positions[i], input.normals[i]);
        let shares = neck::follows(input.neutral[i]);
        if !rest.is_finite()
            || !normal.is_finite()
            || !shares.iter().all(|w| w.is_finite() && *w >= -1e-6)
            || (shares.iter().sum::<f32>() - 1.0).abs() > 1e-5
        {
            return Err(SupportRefusal::Identity);
        }
        lookup[i] = u32::try_from(vertices.len()).map_err(|_| SupportRefusal::Identity)?;
        vertices.push(SourceVertex {
            source_id: u32::try_from(i).map_err(|_| SupportRefusal::Identity)?,
            rest,
            normal,
            shares,
            deltas: Vec::new(),
        });
    }
    for (k, shape) in input.morphs.iter().enumerate() {
        for &(i, position, normal) in shape {
            let at = *lookup.get(i as usize).ok_or(SupportRefusal::Identity)?;
            if at == u32::MAX {
                continue;
            }
            if !position.is_finite() || !normal.is_finite() {
                return Err(SupportRefusal::Identity);
            }
            vertices[at as usize].deltas.push(Delta {
                expression: k as u32,
                position,
                normal,
            });
        }
    }
    let mut slots: [Vec<SourceSlot>; 2] = [Vec::new(), Vec::new()];
    for part in PARTS {
        let i = part.index();
        let m = &p.skins[i].0;
        let corners = input.corners[i];
        let (legacy, remainder) = m.indices.as_chunks::<3>();
        if !remainder.is_empty() || legacy.len() != corners.len() {
            return Err(SupportRefusal::Identity);
        }
        let mut active = 0u32;
        for (k, (source, old)) in corners.iter().zip(legacy).enumerate() {
            if old.iter().any(|i| *i as usize >= m.places.len()) {
                return Err(SupportRefusal::Identity);
            }
            let support = source.map(|j| lookup[j as usize]);
            let cut = p.body.is_some() && !body::over(input.positions, *source);
            let equal = old[0] == old[1] && old[1] == old[2];
            let render_slot = if cut && equal {
                RenderSlot::BodyCut
            } else if !cut && valid_triangle(old.map(|i| m.places[i as usize])) {
                let r = RenderSlot::Visible {
                    active_rank: active,
                };
                active += 1;
                r
            } else {
                RenderSlot::Invalid
            };
            slots[i].push(SourceSlot {
                source_rank: k as u32,
                source_vertices: *source,
                support_vertices: support,
                legacy_indices: *old,
                render_slot,
            });
        }
    }
    let mut out = SupportAtlas {
        genes: p.genes.clone(),
        names: p.names.clone(),
        source_vertices: vertices,
        slots,
        source_digest: [0; 32],
        legacy_digest: legacy_digest(p),
    };
    out.source_digest = out.compute_source_digest();
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{design::Design, fit::Wish, model::Model, person::make_with_support};
    use glam::{EulerRot, Quat};
    use serde_json::Value;

    // Independent reader of the actual GLB's attachment ordinals and ranks.
    // The old renderer reads rank directly into the old indexed surface.
    type Key = (usize, u8, usize, u32);
    fn hidden_glb_bindings(file: &[u8], atlas: &SupportAtlas) -> Vec<Key> {
        let n = u32::from_le_bytes(file[12..16].try_into().unwrap()) as usize;
        let doc: Value = serde_json::from_slice(&file[20..20 + n]).unwrap();
        let bin = &file[28 + n..];
        let read = |a: &Value| -> Vec<u32> {
            let a = &doc["accessors"][a.as_u64().unwrap() as usize];
            let v = &doc["bufferViews"][a["bufferView"].as_u64().unwrap() as usize];
            let at = v["byteOffset"].as_u64().unwrap() as usize
                + a["byteOffset"].as_u64().unwrap_or(0) as usize;
            let c = a["count"].as_u64().unwrap() as usize;
            match a["componentType"].as_u64().unwrap() {
                5123 => bin[at..at + c * 2]
                    .as_chunks::<2>()
                    .0
                    .iter()
                    .map(|b| u32::from(u16::from_le_bytes(*b)))
                    .collect(),
                5125 => bin[at..at + c * 4]
                    .as_chunks::<4>()
                    .0
                    .iter()
                    .map(|b| u32::from_le_bytes(*b))
                    .collect(),
                _ => panic!("expected real People index accessor"),
            }
        };
        let primitives = doc["meshes"][0]["primitives"].as_array().unwrap();
        let mut hidden = Vec::new();
        let mut visible_after_cut = false;
        for q in primitives {
            if q["mode"].as_u64() != Some(0) {
                continue;
            }
            let extras = &q["extras"]["this"];
            let Some(part) = extras["sur"].as_u64().map(|v| v as usize) else {
                continue;
            };
            let (kind, rank) = if q["attributes"]["_TRIANGLE"].is_number() {
                (0, &q["attributes"]["_TRIANGLE"])
            } else {
                (1, &extras["triangles"])
            };
            let indices = read(&primitives[part]["indices"]);
            let (triangles, extra) = indices.as_chunks::<3>();
            assert!(extra.is_empty());
            let skin = PARTS[part];
            assert_eq!(triangles.len(), atlas.slots(skin).len());
            // Count survivors directly in the GLB. This fixture has no
            // invalid slots, only visible triangles and collapsed cuts.
            let mut active = 0u32;
            let filtered: Vec<_> = triangles
                .iter()
                .map(|t| {
                    if t[0] == t[1] && t[1] == t[2] {
                        None
                    } else {
                        let ordinal = active;
                        active += 1;
                        Some(ordinal)
                    }
                })
                .collect();
            for (ordinal, rank) in read(rank).into_iter().enumerate() {
                let slot = atlas.slot(skin, rank).unwrap();
                assert_eq!(slot.legacy_indices(), triangles[rank as usize]);
                if let Some(expected) = filtered[rank as usize] {
                    assert_eq!(atlas.visible_render_rank(skin, rank), Ok(expected));
                    assert_eq!(atlas.legacy_glb_rank(skin, rank), Ok(rank));
                    visible_after_cut |= expected < rank;
                } else {
                    hidden.push((part, kind, ordinal, rank));
                }
            }
        }
        assert!(
            visible_after_cut,
            "expected a visible attachment after a cut"
        );
        hidden.sort_unstable();
        hidden
    }

    #[test]
    fn original_source_support_and_legacy_render_rank_are_distinct_on_the_actual_avatar() {
        let d=Design::read(r#"{"seed":11,"sex":"man","age":35,"skin":0.3,"face":{"nose width":-1.0,"jaw width":1.0},"picture":512,"strands":0.05,"body":true,"says":"Bonjour."}"#).unwrap();
        let m = Model::shipped();
        let wishes: Vec<_> = d
            .face
            .iter()
            .map(|(k, v)| Wish::of(m, k, v - 0.15, v + 0.15).unwrap())
            .collect();
        let g = d.genes.clone().settled(m, &wishes).unwrap();
        let (p, a) = make_with_support(&g, &d.wears, d.finish).unwrap();
        let plays = d.plays(&p);
        let glb = crate::glb::write(
            &p,
            &plays
                .iter()
                .map(|(n, p)| (n.as_str(), p.clone()))
                .collect::<Vec<_>>(),
        )
        .unwrap();
        let independent = hidden_glb_bindings(&glb, &a);
        let mut keys: Vec<Key> = a
            .bindings(&p)
            .unwrap()
            .iter()
            .filter(|v| v.visible_attachment == Err(SupportRefusal::BodySupportPending))
            .map(|v| {
                (
                    v.part.index(),
                    match v.kind {
                        HairKind::Strand => 0,
                        HairKind::Lock => 1,
                    },
                    v.ordinal,
                    v.source_rank,
                )
            })
            .collect();
        keys.sort_unstable();
        assert_eq!(keys, independent);
        assert!(!keys.is_empty());
        // On the exact saved native reference the match checks all 359 ranks,
        // not an assumed portability of SHA across other floating-point hosts.
        if let Ok(path) = std::env::var("THIS_PEOPLE_SUPPORT_REFERENCE") {
            let old = std::fs::read(path).unwrap();
            assert!(glb == old, "legacy GLB changed");
            assert_eq!(independent.len(), 359);
            assert_eq!(hidden_glb_bindings(&old, &a), keys);
        }
        let summary = a.summary(&p).unwrap();
        assert_eq!(summary.body_support_pending_hairs, keys.len());
        assert_eq!(summary.other_pending_hairs, 0);
        assert_eq!(summary.original_supported_hairs, summary.hairs);
        assert_eq!(
            summary.visible_hairs + summary.body_support_pending_hairs,
            summary.hairs
        );
        assert_eq!(
            summary.source_slots,
            summary.visible_slots + summary.body_cut_slots + summary.invalid_slots
        );
        assert_eq!(summary.invalid_slots, 0);

        // Independently replay the actual native speech weights and the
        // source-space neck/head rotations. This is CPU source support only.
        let play = &plays.iter().find(|(n, _)| n == "speak").unwrap().1;
        let k = play
            .head
            .iter()
            .enumerate()
            .max_by(|(_, a), (_, b)| {
                a.iter()
                    .map(|x| x.abs())
                    .sum::<f32>()
                    .total_cmp(&b.iter().map(|x| x.abs()).sum::<f32>())
            })
            .unwrap()
            .0;
        let [side, up, lean] = play.head[k];
        let q = neck::SHARES.map(|s| Quat::from_euler(EulerRot::YXZ, side * s, -up * s, lean * s));
        let b = p.body.as_ref().unwrap();
        let turn = |at: Vec3, q: Quat| {
            Mat4::from_translation(at) * Mat4::from_quat(q) * Mat4::from_translation(-at)
        };
        let neck = turn(b.joints[crate::frame::NECK], q[0]);
        let head = neck * turn(b.joints[crate::frame::HEAD], q[1]);
        let mut max_move = 0.0f32;
        let mut min_original_area = f32::MAX;
        for &(part, _, _, rank) in &keys {
            let part = PARTS[part];
            let slot = a.slot(part, rank).unwrap();
            assert_eq!(slot.render_slot(), RenderSlot::BodyCut);
            assert_eq!(slot.legacy_indices(), [slot.legacy_indices()[0]; 3]);
            let orig = a.original_triangle(part, rank).unwrap();
            let vertices = a.original_vertices(part, rank).unwrap();
            assert_eq!(vertices.map(|v| v.source_id()), slot.source_vertices());
            assert!(
                vertices
                    .iter()
                    .all(|v| (v.joint_shares().iter().sum::<f32>() - 1.0).abs() < 1e-5)
            );
            let posed = a
                .pose_original(part, rank, &play.weights[k], [Mat4::IDENTITY, neck, head])
                .unwrap();
            let area = (orig[1] - orig[0]).cross(orig[2] - orig[0]).length() * 0.5;
            min_original_area = min_original_area.min(area);
            for (old, new) in orig.iter().zip(posed) {
                max_move = max_move.max(old.distance(new));
            }
            assert_eq!(
                a.visible_render_rank(part, rank),
                Err(SupportRefusal::BodySupportPending)
            );
            assert_eq!(
                a.legacy_glb_rank(part, rank),
                Err(SupportRefusal::BodySupportPending)
            );
        }
        assert!(max_move > 0.0 && min_original_area > 0.0);
        let (part, _, _, rank) = keys[0];
        let part = PARTS[part];
        assert_eq!(
            a.original_triangle(part, u32::MAX),
            Err(SupportRefusal::MissingRank)
        );
        assert_eq!(
            a.pose_original(
                part,
                rank,
                &play.weights[k],
                [Mat4::from_scale(Vec3::ZERO); 3]
            ),
            Err(SupportRefusal::SingularPose)
        );
        let mut mutant = a.clone();
        let s = &mut mutant.slots[part.index()][rank as usize];
        s.source_vertices = [s.source_vertices[0]; 3];
        s.support_vertices = [s.support_vertices[0]; 3];
        assert_eq!(
            mutant.original_triangle(part, rank),
            Err(SupportRefusal::SingularOriginal)
        );
        assert_eq!(mutant.verify_identity(&p), Err(SupportRefusal::Identity));
        let mut p = p;
        for skin in PARTS {
            let k = skin.index();
            let delta = p.became[0][k][0];
            p.became[0][k][0] += Vec3::X;
            assert_eq!(a.verify_identity(&p), Err(SupportRefusal::Identity));
            p.became[0][k][0] = delta;
        }
        assert_eq!(a.verify_identity(&p), Ok(()));
        p.skins[part.index()].0.indices[rank as usize * 3] = u32::MAX;
        assert_eq!(a.verify_identity(&p), Err(SupportRefusal::Identity));
        println!(
            "native support {summary:?}; {} support vertices; min original area {min_original_area:e} m²; max speech-frame displacement {max_move:e} m; source digest {:x?}; GLB digest {:x?}",
            a.vertices().len(),
            a.source_digest(),
            Sha256::digest(glb)
        );
    }
}
