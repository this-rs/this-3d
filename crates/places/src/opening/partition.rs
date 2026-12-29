//! Exact native owner separation and convex partitions for a measured doorway.
//! These are geometry receipts, not an admission of moving convex bodies to
//! a host. No visible mesh or material is recooked or substituted by a box.

use super::{AdmittedDoor, Group, Member, PartitionRecipe, points};
use crate::{
    dress::{Dressing, Part, Seen, Spot, Stand},
    glb::{self, View},
};
use glam::{DQuat, DVec3, Vec3};
use std::collections::{BTreeMap, BTreeSet};

/// A strict numerical allowance for outward triangle planes, not a visual or
/// collision margin. Vertices are promoted from the actual f32 mesh payload.
const PLANAR: f64 = 1e-10;
const TOUCH: f64 = 1e-9;
const MAX_CELL_POINTS: usize = 32;
const MAX_PART_CELLS: usize = 512;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum OwnerKind {
    Frame,
    Left,
    Right,
}

impl OwnerKind {
    fn group(self) -> Group {
        match self {
            Self::Frame => Group::Fixed,
            Self::Left => Group::Left,
            Self::Right => Group::Right,
        }
    }
    fn label(self) -> &'static str {
        match self {
            Self::Frame => "frame",
            Self::Left => "left",
            Self::Right => "right",
        }
    }
}

#[derive(Clone, Debug)]
pub struct ConvexCell {
    /// Actual source vertices and, only in a tetrahedral partition, a checked
    /// interior point rounded exactly as the native f32 hull reader will.
    vertices: Vec<[f32; 3]>,
    triangles: Vec<[u32; 3]>,
    volume_m3: f64,
    plane_residual_m: f64,
}
impl ConvexCell {
    pub fn vertices(&self) -> &[[f32; 3]] {
        &self.vertices
    }
    pub fn triangles(&self) -> &[[u32; 3]] {
        &self.triangles
    }
    pub fn volume_m3(&self) -> f64 {
        self.volume_m3
    }
    pub fn plane_residual_m(&self) -> f64 {
        self.plane_residual_m
    }
}

#[derive(Clone, Debug)]
pub struct PartPartition {
    source_part_id: String,
    cells: Vec<ConvexCell>,
    source_triangles: usize,
    source_volume_m3: f64,
    partition_volume_m3: f64,
    pair_checks: usize,
}
impl PartPartition {
    pub fn source_part_id(&self) -> &str {
        &self.source_part_id
    }
    pub fn cells(&self) -> &[ConvexCell] {
        &self.cells
    }
    pub fn source_triangles(&self) -> usize {
        self.source_triangles
    }
    pub fn source_volume_m3(&self) -> f64 {
        self.source_volume_m3
    }
    pub fn partition_volume_m3(&self) -> f64 {
        self.partition_volume_m3
    }
    pub fn pair_checks(&self) -> usize {
        self.pair_checks
    }
}

#[derive(Debug)]
pub struct Owner {
    id: String,
    kind: OwnerKind,
    pivot_m: [f64; 3],
    world_pivot_m: [f64; 3],
    part_ids: Vec<String>,
    parts: Vec<Part>,
    partitions: Vec<PartPartition>,
}
impl Owner {
    pub fn id(&self) -> &str {
        &self.id
    }
    pub fn kind(&self) -> OwnerKind {
        self.kind
    }
    /// Translation in the same measured local parcel chart as its shell.
    pub fn pivot_m(&self) -> [f64; 3] {
        self.pivot_m
    }
    /// World origin of that pivot under the actual parcel map; this does not
    /// imply a proper rotation for a reflected chart.
    pub fn world_pivot_m(&self) -> [f64; 3] {
        self.world_pivot_m
    }
    pub fn part_ids(&self) -> &[String] {
        &self.part_ids
    }
    pub fn parts(&self) -> &[Part] {
        &self.parts
    }
    pub fn partitions(&self) -> &[PartPartition] {
        &self.partitions
    }
    /// This pose is local to the parcel. The frame stays still; moving
    /// meshes are pivot-local. Source winding and external chart are not changed.
    pub fn pose(&self, angle: f64) -> Result<([f64; 3], [f64; 4]), String> {
        if !angle.is_finite() || !(0.0..=std::f64::consts::FRAC_PI_2).contains(&angle) {
            return Err("angle leaves measured sweep".into());
        }
        let yaw = match self.kind {
            OwnerKind::Frame => 0.,
            OwnerKind::Left => -angle,
            OwnerKind::Right => angle,
        };
        Ok((self.pivot_m, DQuat::from_rotation_y(yaw).to_array()))
    }
    /// Export the actual local visible mesh payload for one owner. Nodes all
    /// stay at the local origin; apply pose to the owner, not to an extra copy.
    pub fn local_glb(&self, side: usize) -> Result<Vec<u8>, String> {
        let mut d = Dressing::default();
        for p in &self.parts {
            let part = d.parts.len();
            d.parts.push(p.clone());
            d.stands.push(Stand {
                part,
                spots: vec![Spot {
                    p: Vec3::ZERO,
                    turn: 0.,
                    scale: Vec3::ONE,
                    tone: 0.5,
                }],
                shadow: true,
                range: [0., 400.],
                seen: Seen::Always,
            });
        }
        glb::write_labeled(&d, View::Inside, side, &self.part_ids)
    }
}

/// Exactly three owners for an already admitted door. Collision admission
/// may refuse an additional partition while leaving the visible door intact.
/// Attached parts may intersect at their joinery; partitions are disjoint
/// *within each source solid*, not a claim of union mass across a rigid leaf.
pub fn owners(door: &AdmittedDoor) -> Result<[Owner; 3], String> {
    let a = door.geometry();
    let world = super::world_pivots_m(door)?;
    let pivots = a.pivots_m();
    let plan = &door.brief().plan;
    let level = plan
        .levels()
        .iter()
        .find(|l| l.key == door.brief().level)
        .ok_or("lost source level")?;
    let origin = plan.frame().chart_m(0, 0);
    let mut result = vec![];
    for kind in [OwnerKind::Frame, OwnerKind::Left, OwnerKind::Right] {
        let (p, w) = match kind {
            OwnerKind::Frame => (
                [0.; 3],
                [origin[0], level.elevation_mm as f64 * super::MM, origin[1]],
            ),
            OwnerKind::Left => (pivots[0], world[0]),
            OwnerKind::Right => (pivots[1], world[1]),
        };
        let mut owner = Owner {
            id: format!(
                "{}:{}/{}",
                door.brief().aperture_id().len(),
                door.brief().aperture_id(),
                kind.label()
            ),
            kind,
            pivot_m: p,
            world_pivot_m: w,
            part_ids: vec![],
            parts: vec![],
            partitions: vec![],
        };
        for m in a.members.iter().filter(|m| m.group == kind.group()) {
            owner.partitions.push(partition(m)?);
            owner.part_ids.push(m.id.clone());
            owner.parts.push(m.part.clone());
        }
        if owner.parts.is_empty() {
            return Err("empty native door owner".into());
        }
        result.push(owner);
    }
    result
        .try_into()
        .map_err(|_| "three owner assembly expected".into())
}

type Face = [usize; 3];
type Faces = Vec<Face>;
fn used(f: &[Face]) -> Vec<usize> {
    f.iter()
        .flatten()
        .copied()
        .collect::<BTreeSet<_>>()
        .into_iter()
        .collect()
}
fn centre(p: &[DVec3], f: &[Face]) -> DVec3 {
    let ids = used(f);
    ids.iter().map(|&i| p[i]).sum::<DVec3>() / ids.len() as f64
}
fn normal(p: &[DVec3], f: Face) -> Result<DVec3, String> {
    let [a, b, c] = f.map(|i| p[i]);
    let n = (b - a).cross(c - a);
    if !n.is_finite() || n.length() < 1e-15 {
        return Err("degenerate partition face".into());
    }
    Ok(n.normalize())
}
/// Closure and orientation are checked independently for every cell.
fn volume(p: &[DVec3], f: &[Face]) -> Result<f64, String> {
    if f.is_empty()
        || f.iter()
            .flatten()
            .any(|&i| i >= p.len() || !p[i].is_finite())
    {
        return Err("partition face has no real source vertex".into());
    }
    let origin = centre(p, f);
    let mut edges = BTreeMap::<(usize, usize), (usize, i32)>::new();
    let mut sum = 0.;
    for &t in f {
        normal(p, t)?;
        for k in 0..3 {
            let (a, b) = (t[k], t[(k + 1) % 3]);
            let entry = edges.entry((a.min(b), a.max(b))).or_default();
            entry.0 += 1;
            entry.1 += if a < b { 1 } else { -1 };
        }
        let [a, b, c] = t.map(|i| p[i] - origin);
        sum += a.dot(b.cross(c)) / 6.;
    }
    if edges.values().any(|&(n, s)| n != 2 || s != 0) || !sum.is_finite() || sum <= 0. {
        return Err("partition cell is not closed positive outward geometry".into());
    }
    Ok(sum)
}
fn convex_residual(p: &[DVec3], f: &[Face]) -> Result<f64, String> {
    let ids = used(f);
    let mut error: f64 = 0.;
    for &t in f {
        let n = normal(p, t)?;
        for &i in &ids {
            error = error.max(n.dot(p[i] - p[t[0]]));
        }
    }
    Ok(error)
}
fn cell(p: &[DVec3], f: &[Face]) -> Result<ConvexCell, String> {
    let ids = used(f);
    if !(4..=MAX_CELL_POINTS).contains(&ids.len()) {
        return Err("cell point count exceeds native hull contract".into());
    }
    let v = volume(p, f)?;
    let plane_residual_m = convex_residual(p, f)?;
    if plane_residual_m > PLANAR {
        return Err("nonconvex cell cannot be one hull".into());
    }
    let map = ids
        .iter()
        .enumerate()
        .map(|(i, &n)| (n, i as u32))
        .collect::<BTreeMap<_, _>>();
    let vertices = ids
        .iter()
        .map(|&i| p[i].as_vec3().to_array())
        .collect::<Vec<_>>();
    if ids
        .iter()
        .enumerate()
        .any(|(i, &j)| vertices[i].map(f64::from) != p[j].to_array())
    {
        return Err("cell would change under native f32 admission".into());
    }
    Ok(ConvexCell {
        vertices,
        triangles: f.iter().map(|t| t.map(|i| map[&i])).collect(),
        volume_m3: v,
        plane_residual_m,
    })
}
/// Build a cap from the actual ring ordering of the authoring operation. Its
/// orientation comes from the existing side boundary, not a guessed normal.
fn cap(sides: &[Face], base: usize, k: usize) -> Result<Faces, String> {
    let mut direction: i32 = 0;
    for t in sides {
        for j in 0..3 {
            let (a, b) = (t[j], t[(j + 1) % 3]);
            if a == base && b == base + 1 {
                direction += 1
            }
            if a == base + 1 && b == base {
                direction -= 1
            }
        }
    }
    if direction.abs() != 1 {
        return Err("ring boundary edge missing or ambiguous".into());
    }
    Ok((1..k - 1)
        .map(|i| {
            if direction > 0 {
                [base, base + i + 1, base + i]
            } else {
                [base, base + i, base + i + 1]
            }
        })
        .collect())
}
/// A sweep is partitioned at its real source rings. End caps are the exact
/// authored triangles; only opposite internal section caps are introduced.
fn sweep_sections(p: &[DVec3], f: &[Face], k: usize, n: usize) -> Result<Vec<Faces>, String> {
    if k < 3 || n < 2 || p.len() != k * n {
        return Err("wrong native sweep recipe".into());
    }
    let mut sections = vec![vec![]; n - 1];
    let (mut first, mut last) = (vec![], vec![]);
    for &t in f {
        let r = t.map(|i| i / k);
        let lo = *r.iter().min().unwrap();
        let hi = *r.iter().max().unwrap();
        if lo == hi {
            if lo == 0 {
                first.push(t)
            } else if lo == n - 1 {
                last.push(t)
            } else {
                return Err("unexpected internal source cap".into());
            }
        } else if hi == lo + 1 && hi < n {
            sections[lo].push(t)
        } else {
            return Err("triangle crosses native sweep sections".into());
        }
    }
    if first.len() != k - 2 || last.len() != k - 2 || sections.iter().any(|s| s.len() != 2 * k) {
        return Err("native sweep does not match its explicit ring recipe".into());
    }
    for (i, section) in sections.iter_mut().enumerate() {
        let left = if i == 0 {
            first.clone()
        } else {
            cap(section, i * k, k)?
        };
        let right = if i == n - 2 {
            last.clone()
        } else {
            cap(section, (i + 1) * k, k)?
        };
        section.extend(left);
        section.extend(right);
        volume(p, section)?;
    }
    Ok(sections)
}
/// If a section itself is not convex, it may only be subdivided using a
/// checked interior kernel point and the exact existing boundary triangles.
/// Pair separation and complete boundary cancellation are mandatory below.
fn fan(p: &mut Vec<DVec3>, f: &[Face]) -> Result<Vec<Faces>, String> {
    let origin = centre(p, f).as_vec3().as_dvec3();
    for &t in f {
        if normal(p, t)?.dot(origin - p[t[0]]) >= -PLANAR {
            return Err("native section has no certified interior fan point".into());
        }
    }
    let o = p.len();
    p.push(origin);
    Ok(f.iter()
        .map(|&[a, b, c]| vec![[a, b, c], [o, b, a], [o, c, b], [o, a, c]])
        .collect())
}
fn sign(t: Face) -> (Face, i32) {
    let mut sorted = t;
    sorted.sort_unstable();
    let inv = (t[0] > t[1]) as u32 + (t[0] > t[2]) as u32 + (t[1] > t[2]) as u32;
    (sorted, if inv.is_multiple_of(2) { 1 } else { -1 })
}
/// Every original oriented triangle must be a boundary triangle exactly once;
/// every additional cap/fan face must occur exactly twice with opposing orientation.
fn verify_boundary(source: &[Face], cells: &[Faces]) -> Result<(), String> {
    let mut expected = BTreeMap::new();
    for &f in source {
        let (k, s) = sign(f);
        if expected.insert(k, s).is_some() {
            return Err("duplicate source triangle".into());
        }
    }
    let mut actual = BTreeMap::<Face, (usize, i32)>::new();
    for &f in cells.iter().flatten() {
        let (k, s) = sign(f);
        let v = actual.entry(k).or_default();
        v.0 += 1;
        v.1 += s;
    }
    if expected
        .iter()
        .any(|(k, &s)| actual.get(k) != Some(&(1, s)))
        || actual
            .iter()
            .any(|(k, &v)| !expected.contains_key(k) && v != (2, 0))
    {
        return Err("partition would change source boundary".into());
    }
    Ok(())
}
const fn identity() -> DQuat {
    DQuat::IDENTITY
}
#[derive(Clone)]
struct Convex {
    p: Vec<DVec3>,
    f: Vec<[usize; 3]>,
}
impl Convex {
    fn from_cell(c: &ConvexCell, translation: DVec3, rotation: DQuat) -> Self {
        Self {
            p: c.vertices
                .iter()
                .map(|p| translation + rotation * DVec3::from_array(p.map(f64::from)))
                .collect(),
            f: c.triangles.iter().map(|f| f.map(|i| i as usize)).collect(),
        }
    }
    fn range(&self, n: DVec3) -> [f64; 2] {
        self.p
            .iter()
            .map(|&p| p.dot(n))
            .fold([f64::INFINITY, f64::NEG_INFINITY], |[a, b], v| {
                [a.min(v), b.max(v)]
            })
    }
    fn edges(&self) -> Vec<DVec3> {
        self.f
            .iter()
            .flat_map(|f| (0..3).map(move |k| (f[k].min(f[(k + 1) % 3]), f[k].max(f[(k + 1) % 3]))))
            .collect::<BTreeSet<_>>()
            .into_iter()
            .map(|(a, b)| self.p[b] - self.p[a])
            .collect()
    }
    fn normals(&self) -> impl Iterator<Item = DVec3> + '_ {
        self.f
            .iter()
            .map(|&[a, b, c]| (self.p[b] - self.p[a]).cross(self.p[c] - self.p[a]))
    }
}
/// Separating planes use the real convex cell faces and edge cross axes.
/// Coordinate axes are a permissible early separating-plane check, not
/// an alternative shape. No AABB is returned or installed as a collider.
fn separates(a: &Convex, b: &Convex, clear: f64) -> bool {
    let test = |axis: DVec3| {
        let l = axis.length();
        if l <= 1e-13 {
            return false;
        }
        let n = axis / l;
        let [a0, a1] = a.range(n);
        let [b0, b1] = b.range(n);
        b0 - a1 >= clear || a0 - b1 >= clear
    };
    if [DVec3::X, DVec3::Y, DVec3::Z]
        .into_iter()
        .chain(a.normals())
        .chain(b.normals())
        .any(test)
    {
        return true;
    }
    let eb = b.edges();
    a.edges()
        .iter()
        .any(|ea| eb.iter().any(|v| test(ea.cross(*v))))
}

/// Deterministically join neighbouring cells only by cancellation of real
/// opposing shared triangles. The full joined boundary must itself pass the
/// same strict convexity, closure and native point budget checks. No hull is
/// allowed to bridge a concavity or remove exterior triangles.
fn merge_pair(p: &[DVec3], a: &[Face], b: &[Face]) -> Option<Faces> {
    let mut faces = BTreeMap::<Face, (Face, i32)>::new();
    let mut common = 0;
    for &f in a.iter().chain(b) {
        let (key, s) = sign(f);
        if let Some((_, old)) = faces.get(&key) {
            if *old == s {
                return None;
            }
            faces.remove(&key);
            common += 1;
        } else {
            faces.insert(key, (f, s));
        }
    }
    if common == 0 {
        return None;
    }
    let out = faces.into_values().map(|(f, _)| f).collect::<Faces>();
    if used(&out).len() > MAX_CELL_POINTS
        || volume(p, &out).is_err()
        || convex_residual(p, &out).ok()? > PLANAR
    {
        return None;
    }
    Some(out)
}
fn compact(p: &[DVec3], cells: &mut Vec<Faces>) {
    loop {
        let mut owners = BTreeMap::<Face, (usize, i32)>::new();
        let mut pairs = BTreeMap::<(usize, usize), usize>::new();
        for (i, c) in cells.iter().enumerate() {
            for &f in c {
                let (key, s) = sign(f);
                if let Some((j, old)) = owners.remove(&key) {
                    if old != s && j != i {
                        *pairs.entry((j.min(i), j.max(i))).or_default() += 1;
                    }
                } else {
                    owners.insert(key, (i, s));
                }
            }
        }
        let mut candidates = pairs.into_iter().collect::<Vec<_>>();
        candidates.sort_unstable_by_key(|&(ij, n)| (std::cmp::Reverse(n), ij));
        let mut changed = false;
        for ((i, j), _) in candidates {
            if let Some(merged) = merge_pair(p, &cells[i], &cells[j]) {
                cells[i] = merged;
                cells.remove(j);
                changed = true;
                break;
            }
        }
        if !changed {
            break;
        }
    }
}

fn partition(m: &Member) -> Result<PartPartition, String> {
    let mut p: Vec<_> = points(m).collect();
    let source = m
        .part
        .mesh
        .indices
        .as_chunks::<3>()
        .0
        .iter()
        .map(|t| t.map(|i| i as usize))
        .collect::<Faces>();
    let original = volume(&p, &source)?;
    let sections =
        if used(&source).len() <= MAX_CELL_POINTS && convex_residual(&p, &source)? <= PLANAR {
            vec![source.clone()]
        } else {
            match m.recipe {
                PartitionRecipe::Loft { corners, rings }
                | PartitionRecipe::RingSweep { corners, rings } => {
                    sweep_sections(&p, &source, corners, rings)?
                }
            }
        };
    let mut faces = vec![];
    for f in sections {
        if used(&f).len() <= MAX_CELL_POINTS && convex_residual(&p, &f)? <= PLANAR {
            faces.push(f);
        } else {
            faces.extend(fan(&mut p, &f)?);
        }
        if faces.len() > MAX_PART_CELLS {
            return Err("convex partition exceeds explicit cell budget".into());
        }
    }
    verify_boundary(&source, &faces)?;
    compact(&p, &mut faces);
    verify_boundary(&source, &faces)?;
    let mut cells = vec![];
    for f in &faces {
        cells.push(cell(&p, f)?);
    }
    let partition_volume = cells.iter().map(|c| c.volume_m3).sum::<f64>();
    if (partition_volume - original).abs() > 1e-12 + original * 1e-9 {
        return Err("partition volume differs from actual source".into());
    }
    let actual = cells
        .iter()
        .map(|c| Convex::from_cell(c, DVec3::ZERO, identity()))
        .collect::<Vec<_>>();
    let mut pair_checks = 0;
    for (i, c) in actual.iter().enumerate() {
        for d in &actual[..i] {
            pair_checks += 1;
            if !separates(c, d, -TOUCH) {
                return Err("partition cells overlap or not certified".into());
            }
        }
    }
    Ok(PartPartition {
        source_part_id: m.id.clone(),
        cells,
        source_triangles: source.len(),
        source_volume_m3: original,
        partition_volume_m3: partition_volume,
        pair_checks,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{
        opening::{Brief, TimberStyle, generate},
        parcel_plan::ParcelInteriorPlan,
    };
    use serde_json::Value;
    use std::f64::consts::FRAC_PI_2;
    fn door() -> AdmittedDoor {
        let raw: Value =
            serde_json::from_str(include_str!("../../tests/fixtures/waterfront-parcels.json"))
                .unwrap();
        let p = raw["parcels"]
            .as_array()
            .unwrap()
            .iter()
            .find(|r| r["parcel_id"] == "nadir/1/front/15/16383/16384/13721/waterfront/1/2/2")
            .unwrap();
        let plan = ParcelInteriorPlan::read(p).unwrap();
        generate(
            Brief::from_frontage(p, &plan, 0, "section-1-bay-1", TimberStyle::Divided).unwrap(),
        )
        .unwrap()
    }
    fn cube(c: DVec3, r: f64) -> Convex {
        let p = [
            [-1., -1., -1.],
            [1., -1., -1.],
            [1., 1., -1.],
            [-1., 1., -1.],
            [-1., -1., 1.],
            [1., -1., 1.],
            [1., 1., 1.],
            [-1., 1., 1.],
        ]
        .map(|v| c + DVec3::from_array(v) * r)
        .to_vec();
        Convex {
            p,
            f: vec![
                [0, 2, 1],
                [0, 3, 2],
                [4, 5, 6],
                [4, 6, 7],
                [0, 1, 5],
                [0, 5, 4],
                [1, 2, 6],
                [1, 6, 5],
                [2, 3, 7],
                [2, 7, 6],
                [3, 0, 4],
                [3, 4, 7],
            ],
        }
    }
    fn placed(o: &Owner, c: &ConvexCell, angle: f64) -> Convex {
        let (p, q) = o.pose(angle).unwrap();
        Convex::from_cell(c, DVec3::from_array(p), DQuat::from_array(q))
    }
    #[test]
    fn exact_three_owners_and_native_concave_partitions() {
        let d = door();
        let a = d.geometry();
        let o = owners(&d).unwrap();
        assert_eq!(
            o.each_ref().map(|o| o.kind()),
            [OwnerKind::Frame, OwnerKind::Left, OwnerKind::Right]
        );
        let mut count = 0;
        let mut total = 0;
        let mut triangles = 0;
        for owner in &o {
            for ((p, id), part) in owner
                .parts()
                .iter()
                .zip(owner.part_ids())
                .zip(owner.partitions())
            {
                let source = a.members.iter().find(|m| m.id == *id).unwrap();
                assert_eq!(p.mesh, source.part.mesh);
                assert_eq!(p.matter, source.part.matter);
                assert_eq!(part.source_part_id(), id);
                assert_eq!(part.source_triangles(), p.mesh.triangles());
                assert!(part.cells().iter().all(
                    |c| c.vertices().len() <= MAX_CELL_POINTS && c.plane_residual_m() <= PLANAR
                ));
                if matches!(source.recipe, PartitionRecipe::RingSweep { .. }) {
                    assert!(part.cells().len() > 1);
                    assert!(
                        convex_residual(
                            &points(source).collect::<Vec<_>>(),
                            &source
                                .part
                                .mesh
                                .indices
                                .as_chunks::<3>()
                                .0
                                .iter()
                                .map(|t| t.map(|i| i as usize))
                                .collect::<Faces>()
                        )
                        .unwrap()
                            > 1e-3
                    );
                    println!(
                        "{}: {} source triangles, {} cells, {} pair checks, volume residual {:.3e}",
                        id,
                        part.source_triangles(),
                        part.cells().len(),
                        part.pair_checks(),
                        (part.partition_volume_m3() - part.source_volume_m3()).abs()
                    );
                }
                count += 1;
                total += part.cells().len();
                triangles += part.source_triangles();
            }
            println!(
                "{}: {} parts, {} cells",
                owner.id(),
                owner.parts().len(),
                owner
                    .partitions()
                    .iter()
                    .map(|p| p.cells().len())
                    .sum::<usize>()
            );
        }
        assert_eq!(count, d.evidence().parts);
        assert_eq!(triangles, d.evidence().triangles);
        assert!(o[0].pose(0.).unwrap() == o[0].pose(FRAC_PI_2).unwrap());
        println!("{count} source parts, {triangles} actual triangles, {total} convex cells");
        // Removal of one real cap triangle invalidates the partition.
        let mut invalid = a
            .members
            .iter()
            .find(|m| matches!(m.recipe, PartitionRecipe::RingSweep { .. }))
            .unwrap()
            .clone();
        invalid
            .part
            .mesh
            .indices
            .truncate(invalid.part.mesh.indices.len() - 3);
        assert!(partition(&invalid).is_err());
    }
    #[test]
    fn actual_sweep_contact_and_handle_void_not_a_hull() {
        let d = door();
        let o = owners(&d).unwrap();
        let left = &o[1];
        let h = left
            .partitions()
            .iter()
            .find(|p| p.source_part_id().ends_with("/pull-in"))
            .unwrap();
        let m = d
            .geometry()
            .members
            .iter()
            .find(|m| m.id == h.source_part_id())
            .unwrap();
        let p: Vec<_> = points(m).collect();
        // This is a convex combination of actual ring centres, thus inside a
        // hull of the entire handle, but in the physically intended pull void.
        let void = [0, 2, 3, 5]
            .iter()
            .flat_map(|&r| p[r * 16..r * 16 + 16].iter().copied())
            .sum::<DVec3>()
            / 64.;
        let small = cube(void, 0.0015);
        for alpha in [0., FRAC_PI_2 * 0.5, FRAC_PI_2] {
            let (p, q) = left.pose(alpha).unwrap();
            let p = DVec3::from_array(p);
            let q = DQuat::from_array(q);
            let transformed = Convex {
                p: small.p.iter().map(|&x| p + q * x).collect(),
                f: small.f.clone(),
            };
            // No false filling of the space in the handle, even against all
            // actual parts of the leaf and at any tested pose.
            assert!(
                left.partitions()
                    .iter()
                    .flat_map(|p| p.cells())
                    .all(|c| separates(&placed(left, c, alpha), &transformed, 0.0001))
            );
        }
        let stile = left
            .partitions()
            .iter()
            .find(|p| p.source_part_id().ends_with("/stile-latch"))
            .unwrap();
        let c = stile
            .cells()
            .iter()
            .max_by(|a, b| a.volume_m3().total_cmp(&b.volume_m3()))
            .unwrap();
        let at = placed(left, c, FRAC_PI_2 * 0.5)
            .p
            .iter()
            .copied()
            .sum::<DVec3>()
            / c.vertices().len() as f64;
        let obstacle = cube(at, 0.009);
        assert!(
            stile
                .cells()
                .iter()
                .all(|c| separates(&placed(left, c, 0.), &obstacle, 0.001))
        );
        assert!(stile.cells().iter().all(|c| separates(
            &placed(left, c, FRAC_PI_2),
            &obstacle,
            0.001
        )));
        assert!(stile.cells().iter().any(|c| !separates(
            &placed(left, c, FRAC_PI_2 * 0.5),
            &obstacle,
            -TOUCH
        )));
        // A sweep must not rely on two endpoint checks. Midpoint interference
        // is an actual convex-cell overlap and refuses this attempted turn.
        println!("0/90 clear, 45 actual convex contact; handle void 0/45/90 clear");
    }
}
