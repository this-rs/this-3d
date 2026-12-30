//! Joint dyadic quantization of separately cooked static metric charts.
//! Native CLUS has one grid per surface. Equal source vertices in different
//! surfaces must be snapped jointly, not independently. Exact source f32
//! position identity (with signed zero canonicalized) is the only equivalence;
//! UV, material and input triangle identities are never merged by this planner.
//! It does not certify geometric intersection/closure of different source
//! vertices, coarse LOD cross-chart boundaries, animation, or GPU rasterization.
use crate::{CLUSTER, Options, P, Packed, Source, Tint, cook, weld};
use std::collections::{BTreeMap, BTreeSet};

type Key = [u32; 3];
fn key(p: P) -> Key {
    p.map(|x| (x + 0.0).to_bits())
}
fn area([a, b, c]: [P; 3]) -> [f64; 3] {
    let a = a.map(f64::from);
    let b = b.map(f64::from);
    let c = c.map(f64::from);
    let u = [0, 1, 2].map(|i| b[i] - a[i]);
    let v = [0, 1, 2].map(|i| c[i] - a[i]);
    [
        u[1] * v[2] - u[2] * v[1],
        u[2] * v[0] - u[0] * v[2],
        u[0] * v[1] - u[1] * v[0],
    ]
}
fn positive_orientation(a: [P; 3], b: [P; 3]) -> bool {
    let n = area(a);
    let m = area(b);
    n.iter().zip(m).map(|(a, b)| a * b).sum::<f64>() > 0.0
}
// A power-of-two lattice with a common world origin of zero. Calculate
// in f64 before returning the representable world f32 coordinate.
fn snap(p: f64, step: f32) -> f32 {
    ((p / f64::from(step)).round() * f64::from(step)) as f32 + 0.0
}
fn local(p: P, origin: P) -> P {
    [0, 1, 2].map(|k| (f64::from(p[k]) - f64::from(origin[k])) as f32)
}
fn exact_world(p: P, origin: P) -> Option<P> {
    let as64 = [0, 1, 2].map(|k| f64::from(p[k]) + f64::from(origin[k]));
    let q = as64.map(|x| x as f32 + 0.0);
    (q.iter().all(|v| v.is_finite()) && q.map(f64::from) == as64).then_some(q)
}

#[derive(Clone, Copy, Debug)]
pub struct PlanOptions {
    /// Initial requested native grid, in metres (strictly positive).
    pub step_m: f32,
    /// Finest allowed request. Native CLUS may require a coarser grid.
    pub minimum_step_m: f32,
    /// Explicit work bounds. Inability to satisfy the shared lattice is a
    /// refusal, never permission to drop a source face.
    pub maximum_passes: usize,
    pub maximum_charts: usize,
}
impl Default for PlanOptions {
    fn default() -> Self {
        Self {
            step_m: 1e-6,
            minimum_step_m: 1e-10,
            maximum_passes: 64,
            maximum_charts: 16384,
        }
    }
}
#[derive(Clone, Debug)]
struct Group {
    ids: Vec<usize>,
    asked: f32,
}
#[derive(Clone, Debug)]
pub struct Chart {
    origin: P,
    step: f32,
    source_triangles: Vec<usize>,
    source_vertices: Vec<u32>,
    positions: Vec<P>,
    normals: Vec<P>,
    uvs: Vec<[f32; 2]>,
    tangents: Vec<P>,
    tints: Vec<Tint>,
    triangles: Vec<[u32; 3]>,
    materials: Vec<u16>,
}
impl Chart {
    pub fn origin(&self) -> P {
        self.origin
    }
    pub fn step(&self) -> f32 {
        self.step
    }
    pub fn source_triangles(&self) -> &[usize] {
        &self.source_triangles
    }
    pub fn source_vertices(&self) -> &[u32] {
        &self.source_vertices
    }
    pub fn source(&self) -> Source<'_> {
        Source {
            positions: &self.positions,
            normals: &self.normals,
            uvs: &self.uvs,
            tangents: &self.tangents,
            tints: &self.tints,
            triangles: &self.triangles,
            materials: &self.materials,
            ..Source::default()
        }
    }
    /// Run the actual ordinary native cooker and independently decode every
    /// finest oriented position/material triangle. The multiset must be the
    /// exact admitted one, not merely a matching input count.
    pub fn cook_checked(&self, options: Options) -> Result<Packed, String> {
        let packed = cook(
            &self.source(),
            Options {
                step: self.step,
                ..options
            },
        )
        .map_err(|e| e.to_string())?;
        self.verify_packed(&packed)?;
        Ok(packed)
    }
    pub fn verify_packed(&self, packed: &Packed) -> Result<(), String> {
        let mut want = BTreeMap::new();
        for (i, t) in self.triangles.iter().enumerate() {
            let world = t.map(|j| exact_world(self.positions[j as usize], self.origin));
            let [Some(a), Some(b), Some(c)] = world else {
                return Err("local chart world reconstruction".into());
            };
            let material = self.materials.get(i).copied().unwrap_or(0) & !weld::FACETS;
            *want
                .entry((material, oriented([a, b, c])))
                .or_insert(0usize) += 1;
        }
        let got = decode_finest(packed, self.origin, self.step)?;
        if got != want {
            return Err(
                "native finest oriented position/material multiset differs from admitted chart"
                    .into(),
            );
        }
        Ok(())
    }
}
#[derive(Clone, Debug)]
pub struct Receipt {
    pub source_triangles: usize,
    pub exact_source_positions: usize,
    pub shared_source_positions: usize,
    pub chart_count: usize,
    pub passes: usize,
    pub maximum_displacement_m: f64,
    /// Distinct source positions that round to the same world location.
    /// No source identity was merged by the planner. Native CLUS welds
    /// coincident geometry; this count is explicitly not topology parity.
    pub quantization_coincidences: usize,
}
pub struct Plan {
    charts: Vec<Chart>,
    receipt: Receipt,
}
impl Plan {
    pub fn charts(&self) -> &[Chart] {
        &self.charts
    }
    pub fn receipt(&self) -> &Receipt {
        &self.receipt
    }
}
fn checked_source(source: &Source<'_>, groups: &[Vec<usize>]) -> Result<(), String> {
    if !source.skins.is_empty() || !source.poses.is_empty() {
        return Err("only static chart coherence is qualified".into());
    }
    if source.positions.len() > u32::MAX as usize
        || source.positions.is_empty()
        || source.triangles.is_empty()
    {
        return Err("empty or oversized static chart source".into());
    }
    let many = source.positions.len();
    for (n, name) in [
        (source.normals.len(), "normals"),
        (source.uvs.len(), "uvs"),
        (source.tangents.len(), "tangents"),
        (source.tints.len(), "tints"),
    ] {
        if n != 0 && n != many {
            return Err(format!("invalid source {name} length"));
        }
    }
    if !source.materials.is_empty() && source.materials.len() != source.triangles.len() {
        return Err("invalid source materials length".into());
    }
    if source
        .positions
        .iter()
        .flatten()
        .chain(source.normals.iter().flatten())
        .chain(source.uvs.iter().flatten())
        .chain(source.tangents.iter().flatten())
        .chain(source.tints.iter().flatten())
        .any(|x| !x.is_finite())
    {
        return Err("nonfinite source vertex data".into());
    }
    for (i, t) in source.triangles.iter().enumerate() {
        if t.iter().any(|&v| v as usize >= many)
            || area(t.map(|v| source.positions[v as usize])) == [0.; 3]
        {
            return Err(format!("invalid or zero-area source triangle {i}"));
        }
    }
    let mut seen = vec![false; source.triangles.len()];
    for group in groups {
        if group.is_empty() {
            return Err("empty proposed chart".into());
        }
        for &t in group {
            let slot = seen
                .get_mut(t)
                .ok_or("proposed chart triangle out of bounds")?;
            if std::mem::replace(slot, true) {
                return Err("duplicate source triangle in proposed chart partition".into());
            }
        }
    }
    if seen.iter().any(|&v| !v) {
        return Err("incomplete proposed chart partition".into());
    }
    Ok(())
}
/// A deterministic initial spatial partition; a triangle is never clipped.
pub fn centroid_groups(source: &Source<'_>, cell_m: f32) -> Result<Vec<Vec<usize>>, String> {
    if !cell_m.is_finite() || cell_m <= 0.0 {
        return Err("invalid chart cell".into());
    }
    let mut groups = BTreeMap::<[i64; 3], Vec<usize>>::new();
    for (i, t) in source.triangles.iter().enumerate() {
        let p = t.map(|v| source.positions.get(v as usize).copied());
        let [Some(a), Some(b), Some(c)] = p else {
            return Err("invalid triangle index".into());
        };
        let center = [0, 1, 2].map(|k| (f64::from(a[k]) + f64::from(b[k]) + f64::from(c[k])) / 3.0);
        let q = center.map(|x| (x / f64::from(cell_m)).floor());
        if q.iter()
            .any(|x| !x.is_finite() || *x < i64::MIN as f64 || *x >= i64::MAX as f64)
        {
            return Err("chart key overflow".into());
        }
        groups.entry(q.map(|x| x as i64)).or_default().push(i);
    }
    Ok(groups.into_values().collect())
}
fn vertices_of(source: &Source<'_>, ids: &[usize]) -> Vec<u32> {
    ids.iter()
        .flat_map(|&i| source.triangles[i])
        .collect::<BTreeSet<_>>()
        .into_iter()
        .collect()
}
fn bounds(source: &Source<'_>, verts: &[u32]) -> ([f64; 3], [f64; 3]) {
    verts.iter().fold(
        ([f64::INFINITY; 3], [f64::NEG_INFINITY; 3]),
        |(lo, hi), &v| {
            let p = source.positions[v as usize].map(f64::from);
            (
                [0, 1, 2].map(|i| lo[i].min(p[i])),
                [0, 1, 2].map(|i| hi[i].max(p[i])),
            )
        },
    )
}
fn make_chart(
    source: &Source<'_>,
    ids: &[usize],
    verts: &[u32],
    origin: P,
    step: f32,
    positions: impl Fn(u32) -> P,
) -> Chart {
    let map = verts
        .iter()
        .enumerate()
        .map(|(i, &v)| (v, i as u32))
        .collect::<BTreeMap<_, _>>();
    let pick = |v: &[P]| {
        if v.is_empty() {
            Vec::new()
        } else {
            verts.iter().map(|&i| v[i as usize]).collect()
        }
    };
    Chart {
        origin,
        step,
        source_triangles: ids.to_vec(),
        source_vertices: verts.to_vec(),
        positions: verts.iter().map(|&i| positions(i)).collect(),
        normals: pick(source.normals),
        tangents: pick(source.tangents),
        uvs: if source.uvs.is_empty() {
            Vec::new()
        } else {
            verts.iter().map(|&i| source.uvs[i as usize]).collect()
        },
        tints: if source.tints.is_empty() {
            Vec::new()
        } else {
            verts.iter().map(|&i| source.tints[i as usize]).collect()
        },
        triangles: ids
            .iter()
            .map(|&i| source.triangles[i].map(|v| map[&v]))
            .collect(),
        materials: if source.materials.is_empty() {
            Vec::new()
        } else {
            ids.iter().map(|&i| source.materials[i]).collect()
        },
    }
}
struct Spec {
    verts: Vec<u32>,
    center: [f64; 3],
    step: f32,
}
fn spec(source: &Source<'_>, group: &Group) -> Result<Spec, String> {
    let verts = vertices_of(source, &group.ids);
    let (lo, hi) = bounds(source, &verts);
    let center = [0, 1, 2].map(|i| (lo[i] + hi[i]) * 0.5);
    // Initial origin on the requested dyadic grid, then use the exact
    // native floor. The center keeps chart coordinates small.
    let mut step = f32::from_bits(group.asked.max(f32::MIN_POSITIVE).to_bits() & 0x7f80_0000);
    for _ in 0..8 {
        let origin = center.map(|x| snap(x, step));
        let raw = make_chart(source, &group.ids, &verts, origin, step, |v| {
            local(source.positions[v as usize], origin)
        });
        let actual = weld::grid(&raw.source(), group.asked).map_err(|e| e.to_string())?;
        if actual == step {
            return Ok(Spec {
                verts,
                center,
                step,
            });
        }
        // Never oscillate below a previously observed floor.
        if actual < step {
            return Ok(Spec {
                verts,
                center,
                step,
            });
        }
        step = actual;
    }
    Err("native chart grid could not be made stable".into())
}
fn split(
    source: &Source<'_>,
    group: Group,
    affected: &BTreeSet<Key>,
) -> Result<[Group; 2], String> {
    if group.ids.len() < 2 {
        return Err(format!(
            "no compatible native lattice for source triangle {}",
            group.ids[0]
        ));
    }
    let mut near = Vec::new();
    let mut far = Vec::new();
    for &i in &group.ids {
        if source.triangles[i]
            .iter()
            .any(|&v| affected.contains(&key(source.positions[v as usize])))
        {
            near.push(i);
        } else {
            far.push(i);
        }
    }
    if near.is_empty() || far.is_empty() {
        let verts = vertices_of(source, &group.ids);
        let (lo, hi) = bounds(source, &verts);
        let axis = (0..3)
            .max_by(|&a, &b| (hi[a] - lo[a]).total_cmp(&(hi[b] - lo[b])))
            .unwrap();
        let mut sorted = group.ids;
        let center = |i: usize| {
            source.triangles[i]
                .iter()
                .map(|&v| f64::from(source.positions[v as usize][axis]))
                .sum::<f64>()
        };
        sorted.sort_unstable_by(|&a, &b| center(a).total_cmp(&center(b)).then(a.cmp(&b)));
        far = sorted.split_off(sorted.len() / 2);
        near = sorted;
    }
    near.sort_unstable();
    far.sort_unstable();
    Ok([
        Group {
            ids: near,
            asked: group.asked,
        },
        Group {
            ids: far,
            asked: group.asked,
        },
    ])
}
/// Resolve a complete explicit static chart partition jointly. Coarsest
/// incident grids constrain equal original positions to one compatible world
/// point. If that would collapse/reverse a source face, only charts imposing
/// the conflicting grids are refined; partitioning is deterministic and
/// work-bounded. No source triangles are edited or discarded.
pub fn plan(source: &Source<'_>, groups: Vec<Vec<usize>>, o: PlanOptions) -> Result<Plan, String> {
    checked_source(source, &groups)?;
    if !o.step_m.is_finite()
        || !o.minimum_step_m.is_finite()
        || o.minimum_step_m < f32::MIN_POSITIVE
        || o.step_m < o.minimum_step_m
        || o.maximum_passes == 0
        || groups.len() > o.maximum_charts
    {
        return Err("invalid chart planning budget".into());
    }
    let mut groups = groups
        .into_iter()
        .map(|mut ids| {
            ids.sort_unstable();
            Group {
                ids,
                asked: o.step_m,
            }
        })
        .collect::<Vec<_>>();
    for pass in 1..=o.maximum_passes {
        let mut specs = groups
            .iter()
            .map(|g| spec(source, g))
            .collect::<Result<Vec<_>, _>>()?;
        // A step can round a chart's extent up to the next native floor.
        // Recompute jointly until the actual packed grid is stable.
        let mut ready = None;
        for _ in 0..8 {
            let mut shared = BTreeMap::<Key, (f32, usize)>::new();
            for s in &specs {
                let present = s
                    .verts
                    .iter()
                    .map(|&v| key(source.positions[v as usize]))
                    .collect::<BTreeSet<_>>();
                for v in present {
                    let e = shared.entry(v).or_default();
                    e.0 = e.0.max(s.step);
                    e.1 += 1;
                }
            }
            let target = shared
                .iter()
                .map(|(&id, &(step, _))| (id, id.map(|v| snap(f64::from(f32::from_bits(v)), step))))
                .collect::<BTreeMap<_, _>>();
            let mut charts = Vec::new();
            let mut changed = false;
            for (g, s) in groups.iter().zip(&mut specs) {
                let origin = s.center.map(|x| snap(x, s.step));
                let chart = make_chart(source, &g.ids, &s.verts, origin, s.step, |v| {
                    local(target[&key(source.positions[v as usize])], origin)
                });
                let actual = match weld::grid(&chart.source(), s.step) {
                    Ok(step) => step,
                    Err(weld::Refused::Empty) => s.step,
                    Err(e) => return Err(e.to_string()),
                };
                if actual > s.step {
                    s.step = actual;
                    changed = true;
                }
                charts.push(chart);
            }
            if !changed {
                ready = Some((shared, target, charts));
                break;
            }
        }
        let Some((shared, target, charts)) = ready else {
            return Err("joint native chart grid did not converge".into());
        };
        let mut affected = BTreeSet::<Key>::new();
        for chart in &charts {
            for (&v, &p) in chart.source_vertices.iter().zip(&chart.positions) {
                let id = key(source.positions[v as usize]);
                let q = target[&id];
                let nearest = p.map(|x| (x / chart.step).round() * chart.step + 0.0);
                if nearest != p || exact_world(p, chart.origin) != Some(q) {
                    affected.insert(id);
                }
            }
            for (&id, t) in chart.source_triangles.iter().zip(&chart.triangles) {
                let before = source.triangles[id].map(|v| source.positions[v as usize]);
                let p = t.map(|v| chart.positions[v as usize]);
                let qa = source.triangles[id].map(|v| target[&key(source.positions[v as usize])]);
                let a = crate::geometry::sub(p[1], p[0]);
                let b = crate::geometry::sub(p[2], p[0]);
                if !positive_orientation(before, qa) || crate::geometry::cross(a, b) == [0.; 3] {
                    affected
                        .extend(source.triangles[id].map(|v| key(source.positions[v as usize])));
                }
            }
        }
        if affected.is_empty() {
            let displacement = target
                .iter()
                .map(|(p, q)| {
                    p.iter()
                        .zip(q)
                        .map(|(&x, &y)| (f64::from(f32::from_bits(x)) - f64::from(y)).powi(2))
                        .sum::<f64>()
                        .sqrt()
                })
                .fold(0., f64::max);
            let coincidences = target.len()
                - target
                    .values()
                    .copied()
                    .map(key)
                    .collect::<BTreeSet<_>>()
                    .len();
            return Ok(Plan {
                receipt: Receipt {
                    source_triangles: source.triangles.len(),
                    exact_source_positions: shared.len(),
                    shared_source_positions: shared.values().filter(|v| v.1 > 1).count(),
                    chart_count: charts.len(),
                    passes: pass,
                    maximum_displacement_m: displacement,
                    quantization_coincidences: coincidences,
                },
                charts,
            });
        }
        let mut next = Vec::new();
        let mut progress = false;
        for (group, s) in groups.into_iter().zip(&specs) {
            let imposed = s
                .verts
                .iter()
                .map(|&v| key(source.positions[v as usize]))
                .filter(|id| affected.contains(id) && shared[id].0 == s.step)
                .collect::<BTreeSet<_>>();
            if imposed.is_empty() {
                next.push(group);
                continue;
            }
            let mut finer = group.clone();
            finer.asked = (s.step * 0.5).max(o.minimum_step_m);
            let fine = spec(source, &finer)?;
            if fine.step < s.step {
                next.push(finer);
                progress = true;
            } else if group.ids.len() > 1 {
                // Refine extent rather than lowering the native safe grid.
                let [mut a, mut b] = split(source, group, &imposed)?;
                a.asked = a.asked.min(finer.asked);
                b.asked = b.asked.min(finer.asked);
                next.extend([a, b]);
                progress = true;
            } else {
                next.push(group);
            }
        }
        if !progress || next.len() > o.maximum_charts {
            return Err(format!(
                "shared chart constraints exceed budget ({} conflicting positions)",
                affected.len()
            ));
        }
        groups = next;
    }
    Err("shared chart refinement pass budget exceeded".into())
}
fn oriented(p: [P; 3]) -> [Key; 3] {
    let p = p.map(key);
    [p, [p[1], p[2], p[0]], [p[2], p[0], p[1]]]
        .into_iter()
        .min()
        .unwrap()
}
fn decode_finest(
    p: &Packed,
    origin: P,
    step: f32,
) -> Result<BTreeMap<(u16, [Key; 3]), usize>, String> {
    if p.words.get(8).copied() != Some(step.to_bits()) {
        return Err("native chart step changed after planning".into());
    }
    let parts = p.parts();
    let clusters = p.words.get(parts.clusters).ok_or("invalid cluster range")?;
    let geometry = p
        .words
        .get(parts.geometry)
        .ok_or("invalid geometry range")?;
    let mut out = BTreeMap::new();
    for c in clusters.as_chunks::<CLUSTER>().0 {
        if (c[14] >> 16) & 31 != 0 {
            continue;
        }
        let how = c[12];
        let n = (how & 127) + 1;
        let nv = ((how >> 7) & 127) + 1;
        let widths = [(how >> 14) & 31, (how >> 19) & 31, (how >> 24) & 31];
        let stride = if (how >> 29) & 1 == 0 {
            2
        } else if widths.iter().sum::<u32>() > 48 {
            8
        } else {
            4
        };
        let at = c[7] as usize;
        let low = [0, 1, 2]
            .map(|k| ((f32::from_bits(c[k]) - f32::from_bits(c[k + 4])) / step).round_ties_even());
        let mut world = Vec::new();
        for i in 0..nv as usize {
            let v = geometry
                .get(at + i * stride..at + (i + 1) * stride)
                .ok_or("invalid packed chart vertex")?;
            let bits = u64::from(v[0])
                | (u64::from(v[1] & if stride == 2 { 3 } else { 0xffff }) << 32)
                | if stride == 8 {
                    u64::from(v[4]) << 48
                } else {
                    0
                };
            let mut offset = 0;
            let xyz = widths.map(|w| {
                let q = ((bits >> offset) & ((1u64 << w) - 1)) as f32;
                offset += w;
                q
            });
            let q = [0, 1, 2].map(|k| (low[k] + xyz[k]) * step);
            world.push(exact_world(q, origin).ok_or("inexact decoded world chart coordinate")?);
        }
        let face_at = at + (nv as usize * stride).next_multiple_of(4);
        for &word in geometry
            .get(face_at..face_at + n as usize)
            .ok_or("invalid packed chart triangles")?
        {
            let [a, b, z, _] = word.to_le_bytes().map(usize::from);
            if [a, b, z].iter().any(|&i| i >= world.len()) {
                return Err("invalid decoded chart corner".into());
            }
            let t = [world[a], world[b], world[z]];
            if area(t) == [0.; 3] {
                return Err("decoded chart has zero-area triangle".into());
            }
            *out.entry(((c[14] & 0xffff) as u16, oriented(t)))
                .or_insert(0) += 1;
        }
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn exact_boundary_survives_different_native_grids_and_rejects_mutant() {
        let x = f32::from_bits(0x3fd3_3334); // Exact source boundary coordinate.
        let p = [
            [-2., 0.75, -0.1],
            [x, 0.75, -0.1],
            [x, 0.75, 0.1],
            [-2., 0.75, 0.1],
            [x, 0.75, -0.1],
            [1.66, 0.75, -0.1],
            [1.66, 0.75, 0.1],
            [x, 0.75, 0.1],
        ];
        let t = [[0, 2, 1], [0, 3, 2], [4, 6, 5], [4, 7, 6]];
        let uv = [
            [0., 0.],
            [1., 0.],
            [1., 1.],
            [0., 1.],
            [0., 0.],
            [1., 0.],
            [1., 1.],
            [0., 1.],
        ];
        let source = Source {
            positions: &p,
            triangles: &t,
            uvs: &uv,
            materials: &[1, 1, 2, 2],
            ..Source::default()
        };
        let plan = plan(
            &source,
            vec![vec![0, 1], vec![2, 3]],
            PlanOptions::default(),
        )
        .unwrap();
        assert_eq!(plan.receipt().shared_source_positions, 2);
        let [a, b] = plan.charts() else {
            panic!("expected two charts")
        };
        assert_ne!(a.step(), b.step());
        for (u, v) in [(1, 4), (2, 7)] {
            let at = |c: &Chart, i| {
                exact_world(
                    c.positions[c.source_vertices.iter().position(|&x| x == i).unwrap()],
                    c.origin,
                )
                .unwrap()
            };
            assert_eq!(at(a, u), at(b, v));
        }
        let options = Options::default();
        for c in [a, b] {
            let mut packed = c.cook_checked(options).unwrap();
            let at = packed.parts().clusters.start;
            packed.words[at] = (f32::from_bits(packed.words[at]) + c.step()).to_bits();
            assert!(c.verify_packed(&packed).is_err());
            for (i, &id) in c.source_vertices().iter().enumerate() {
                assert_eq!(c.source().uvs[i], uv[id as usize]);
            }
        }
        println!("{:?}", plan.receipt());
    }
    #[test]
    fn refine_microface_and_refuse_incomplete_partition() {
        let p = [
            [0., 0., 0.],
            [0.0000002, 0., 0.],
            [0., 0.0000002, 0.],
            [4., 0., 0.],
            [4., 1., 0.],
            [0., 1., 0.],
        ];
        let t = [[0, 1, 2], [3, 4, 5]];
        let s = Source {
            positions: &p,
            triangles: &t,
            ..Source::default()
        };
        assert!(plan(&s, vec![vec![0]], PlanOptions::default()).is_err());
        let p = plan(&s, vec![vec![0, 1]], PlanOptions::default()).unwrap();
        assert!(p.receipt().passes > 1);
        assert!(
            p.charts()
                .iter()
                .all(|c| c.cook_checked(Options::default()).is_ok())
        );
        println!("{:?}", p.receipt());
    }
}
