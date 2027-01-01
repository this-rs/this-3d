//! An opt-in render topology derived after the native head/face support is
//! complete. It never mutates the Person, its source triangle ranks or hair.
//! Source support is not interchangeable with render triangles.
use crate::{
    model::Part,
    person::{Mesh, Person},
    surface::Surface,
};
use glam::Vec3;
use std::collections::{BTreeMap, BTreeSet};

type Edge = (u32, u32);
type Triangle = [u32; 3];
type SplitMap = BTreeMap<usize, Vec<([u32; 2], u32)>>;

fn edge(a: u32, b: u32) -> Edge {
    (a.min(b), a.max(b))
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Refusal {
    Shape,
    Ambiguous,
    MissingVisibleSupport,
    IncompatibleOwner,
    Degenerate,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Transition {
    /// 0 = Face; 1 = Scalp.
    pub coarse: usize,
    /// Source Surface endpoints, not local mesh indices.
    pub ends: [u32; 2],
    pub middle: u32,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum AnchorTransport {
    Unchanged {
        render_rank: u32,
    },
    /// A source root remains valid in the original Person, not automatically
    /// on the new render surface. Needs a real barycentric/material/collision
    /// qualification (including all morphs).
    NeedsRequalification,
    Hidden,
}

#[derive(Debug)]
pub struct RenderSkin {
    /// New visible candidate only; do not use it as the source for hair grow.
    pub mesh: Mesh,
    /// Corresponding original Surface source id for each render vertex.
    pub source_vertices: Vec<u32>,
    /// Original source triangle rank for every render triangle. Degenerate
    /// hidden slots are retained as such.
    pub parent_ranks: Vec<u32>,
    /// Per render triangle, each corner in its original source triangle's
    /// reference barycentric coordinates (not an assertion of physical fit).
    pub parent_barycentrics: Vec<[[f32; 3]; 3]>,
    pub anchor_transport: Vec<AnchorTransport>,
}

#[derive(Debug)]
pub struct RenderTopology {
    pub skins: [RenderSkin; 2],
    /// For each body shape, the two render skins' residual position fields.
    pub became: Vec<[Vec<Vec3>; 2]>,
    pub transitions: Vec<Transition>,
}

const REFERENCE: [[f32; 3]; 3] = [[1., 0., 0.], [0., 1., 0.], [0., 0., 1.]];

/// A reference-domain child, not an accepted attachment. A split can have
/// two answers on its new common edge; the caller must retain ambiguity.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct ReferenceChild {
    pub render_rank: u32,
    pub barycentric: [f32; 3],
    pub transport: AnchorTransport,
}

fn child_barycentric(corners: [[f32; 3]; 3], point: [f32; 3]) -> Option<[f32; 3]> {
    let a = Vec3::from_array(corners[0]);
    let u = Vec3::from_array(corners[1]) - a;
    let v = Vec3::from_array(corners[2]) - a;
    let p = Vec3::from_array(point) - a;
    let (uu, uv, vv) = (u.dot(u), u.dot(v), v.dot(v));
    let det = uu * vv - uv * uv;
    if det <= 1e-12 {
        return None;
    }
    let b = (vv * u.dot(p) - uv * v.dot(p)) / det;
    let c = (uu * v.dot(p) - uv * u.dot(p)) / det;
    let w = [1.0 - b - c, b, c];
    w.iter()
        .all(|x| *x >= -1e-6 && *x <= 1.0 + 1e-6)
        .then_some(w)
}

impl RenderSkin {
    /// Resolve a source-domain barycentric point to reference children, never
    /// silently moving a guide to a new physical triangle. Split candidates
    /// carry NeedsRequalification even on a proven static common edge.
    pub fn reference_children(
        &self,
        rank: u32,
        point: [f32; 3],
    ) -> Result<Vec<ReferenceChild>, Refusal> {
        if point.iter().any(|x| !x.is_finite() || *x < 0.0 || *x > 1.0)
            || (point.iter().sum::<f32>() - 1.0).abs() > 1e-6
        {
            return Err(Refusal::Shape);
        }
        let transport = *self
            .anchor_transport
            .get(rank as usize)
            .ok_or(Refusal::Shape)?;
        if transport == AnchorTransport::Hidden {
            return Err(Refusal::MissingVisibleSupport);
        }
        let out: Vec<_> = self
            .parent_ranks
            .iter()
            .zip(&self.parent_barycentrics)
            .enumerate()
            .filter(|(_, (r, _))| **r == rank)
            .filter_map(|(i, (_, c))| {
                child_barycentric(*c, point).map(|w| ReferenceChild {
                    render_rank: i as u32,
                    barycentric: w,
                    transport,
                })
            })
            .collect();
        if out.is_empty() {
            Err(Refusal::MissingVisibleSupport)
        } else {
            Ok(out)
        }
    }
}

fn surface_boundary(s: &Surface, part: Part) -> BTreeSet<Edge> {
    let mut count = BTreeMap::<Edge, usize>::new();
    for q in &s.quads {
        if q.part != part {
            continue;
        }
        let count_corners = if q.at[2] == q.at[3] { 3 } else { 4 };
        for i in 0..count_corners {
            let (a, b) = (q.at[i], q.at[(i + 1) % count_corners]);
            if a != b {
                *count.entry(edge(a, b)).or_default() += 1;
            }
        }
    }
    count
        .into_iter()
        .filter_map(|(e, count)| (count == 1).then_some(e))
        .collect()
}

fn middle_row(s: &Surface, a: u32, b: u32, m: u32) -> bool {
    if [a, b, m].iter().any(|i| *i as usize >= s.sums.len()) {
        return false;
    }
    // Same native support row, not a closest point in space. Round-off of
    // composing existing f32 support rows is allowed only at this stage.
    let mut expected = BTreeMap::<u32, f64>::new();
    for i in [a, b] {
        for (k, w) in s.sums.row(i as usize) {
            *expected.entry(k).or_default() += f64::from(w) * 0.5;
        }
    }
    for (k, w) in s.sums.row(m as usize) {
        *expected.entry(k).or_default() -= f64::from(w);
    }
    expected.values().map(|w| w.abs()).sum::<f64>() <= 1e-6
}

fn transitions(s: &Surface) -> Result<Vec<Transition>, Refusal> {
    let bounds = [
        surface_boundary(s, Part::Face),
        surface_boundary(s, Part::Scalp),
    ];
    let mut out = Vec::new();
    for coarse in 0..2 {
        let fine = 1 - coarse;
        let mut next = BTreeMap::<u32, BTreeSet<u32>>::new();
        for &(a, b) in &bounds[fine] {
            next.entry(a).or_default().insert(b);
            next.entry(b).or_default().insert(a);
        }
        for &(a, b) in &bounds[coarse] {
            if bounds[fine].contains(&(a, b)) {
                continue;
            }
            let (Some(aa), Some(bb)) = (next.get(&a), next.get(&b)) else {
                continue;
            };
            let mut candidates = aa
                .intersection(bb)
                .copied()
                .filter(|m| *m != a && *m != b && middle_row(s, a, b, *m));
            if let Some(middle) = candidates.next() {
                if candidates.next().is_some() {
                    return Err(Refusal::Ambiguous);
                }
                out.push(Transition {
                    coarse,
                    ends: [a, b],
                    middle,
                });
            }
        }
    }
    Ok(out)
}

#[cfg(test)]
pub(crate) fn anatomical_test_transitions(s: &Surface) -> Result<Vec<Transition>, Refusal> {
    transitions(s)
}

#[derive(Clone, Copy)]
struct Use {
    rank: usize,
    a: u32,
    b: u32,
}

fn visible_edges(m: &Mesh, source: &[u32]) -> Result<BTreeMap<Edge, Vec<Use>>, Refusal> {
    let mut out = BTreeMap::<Edge, Vec<Use>>::new();
    for (rank, t) in m.indices.as_chunks::<3>().0.iter().enumerate() {
        let ids = [t[0], t[1], t[2]];
        if ids.iter().any(|i| *i as usize >= source.len()) {
            return Err(Refusal::Shape);
        }
        let s = ids.map(|i| source[i as usize]);
        // Original body-cut slots preserve source rank but are not visible.
        if s[0] == s[1] || s[0] == s[2] || s[1] == s[2] {
            continue;
        }
        for i in 0..3 {
            let (a, b) = (ids[i], ids[(i + 1) % 3]);
            let (sa, sb) = (s[i], s[(i + 1) % 3]);
            let k = edge(sa, sb);
            let (a, b) = if sa < sb { (a, b) } else { (b, a) };
            out.entry(k).or_default().push(Use { rank, a, b });
        }
    }
    Ok(out)
}

fn one(edges: &BTreeMap<Edge, Vec<Use>>, k: Edge) -> Result<Use, Refusal> {
    match edges.get(&k).map(Vec::as_slice) {
        Some([one]) => Ok(*one),
        Some(_) => Err(Refusal::Ambiguous),
        None => Err(Refusal::MissingVisibleSupport),
    }
}

fn local(u: Use, k: Edge, id: u32) -> u32 {
    if id == k.0 { u.a } else { u.b }
}

fn delta(m: &Mesh, k: usize, vertex: u32) -> (Vec3, Vec3) {
    let shape = &m.shapes[k];
    match shape.at.binary_search(&vertex) {
        Ok(i) => (shape.places[i], shape.normals[i]),
        Err(_) => (Vec3::ZERO, Vec3::ZERO),
    }
}

fn valid(m: &Mesh, source: &[u32], became: &[Vec<Vec3>]) -> bool {
    let n = m.places.len();
    source.len() == n
        && m.normals.len() == n
        && m.uv.len() == n
        && m.follows.len() == n
        && m.colours.is_empty()
        && m.kinds.is_empty()
        && m.indices.len().is_multiple_of(3)
        && m.places.iter().all(|v| v.is_finite())
        && m.normals.iter().all(|v| v.is_finite())
        && m.uv.iter().all(|v| v.is_finite())
        && m.follows.iter().flatten().all(|v| v.is_finite())
        && became
            .iter()
            .all(|v| v.len() == n && v.iter().all(|v| v.is_finite()))
        && m.shapes.iter().all(|s| {
            s.at.len() == s.places.len()
                && s.at.len() == s.normals.len()
                && s.at.iter().all(|i| (*i as usize) < n)
                && s.at.windows(2).all(|p| p[0] < p[1])
                && s.places.iter().chain(&s.normals).all(|v| v.is_finite())
        })
}

fn same_sample(a: &Mesh, i: u32, aa: &[Vec<Vec3>], b: &Mesh, j: u32, bb: &[Vec<Vec3>]) -> bool {
    let (u, v) = (i as usize, j as usize);
    // Shared source sample must agree exactly before adding a render edge.
    // In particular a head/body trim or different residual field cannot be
    // hidden by a geometric near-point heuristic.
    a.places[u] == b.places[v]
        && a.normals[u] == b.normals[v]
        && a.follows[u] == b.follows[v]
        && a.shapes.len() == b.shapes.len()
        && (0..a.shapes.len()).all(|k| delta(a, k, i) == delta(b, k, j))
        && aa.len() == bb.len()
        && aa.iter().zip(bb).all(|(x, y)| x[u] == y[v])
}

fn split(triangle: Triangle, ends: [u32; 2], middle: u32) -> Option<[Triangle; 2]> {
    for k in 0..3 {
        let (a, b, c) = (triangle[k], triangle[(k + 1) % 3], triangle[(k + 2) % 3]);
        if edge(a, b) == edge(ends[0], ends[1]) && middle != a && middle != b && middle != c {
            return Some([[a, middle, c], [middle, b, c]]);
        }
    }
    None
}

fn normal(m: &Mesh, t: Triangle, morph: Option<usize>) -> Vec3 {
    let p = t.map(|i| m.places[i as usize] + morph.map_or(Vec3::ZERO, |k| delta(m, k, i).0));
    (p[1] - p[0]).cross(p[2] - p[0])
}

fn valid_split(m: &Mesh, parent: Triangle, children: &[Triangle; 2]) -> bool {
    // All single native morph targets as well as rest must retain winding.
    // This is a conservative local numerical guard, not a proof over all
    // coefficient combinations or the renderer's skin/tissue animation.
    std::iter::once(None)
        .chain((0..m.shapes.len()).map(Some))
        .all(|morph| {
            let before = normal(m, parent, morph);
            before.length_squared() > 1e-20
                && children.iter().all(|t| {
                    let after = normal(m, *t, morph);
                    after.length_squared() > 1e-20 && before.dot(after) > 0.0
                })
        })
}

impl RenderTopology {
    pub(crate) fn from_person(
        p: &Person,
        s: &Surface,
        source: &[Vec<u32>],
    ) -> Result<Self, Refusal> {
        if source.len() != 2 {
            return Err(Refusal::Shape);
        }
        let meshes = [&p.skins[0].0, &p.skins[1].0];
        let body: [Vec<Vec<Vec3>>; 2] =
            std::array::from_fn(|k| p.became.iter().map(|way| way[k].clone()).collect());
        if (0..2).any(|k| {
            !valid(meshes[k], &source[k], &body[k])
                || source[k].iter().any(|i| *i as usize >= s.sums.len())
        }) {
            return Err(Refusal::Shape);
        }
        let edges = [
            visible_edges(meshes[0], &source[0])?,
            visible_edges(meshes[1], &source[1])?,
        ];
        let transitions = transitions(s)?;
        let mut skins = std::array::from_fn(|k| RenderSkin {
            mesh: meshes[k].clone(),
            source_vertices: source[k].clone(),
            parent_ranks: Vec::new(),
            parent_barycentrics: Vec::new(),
            anchor_transport: Vec::new(),
        });
        let mut became = p.became.clone();
        let mut splits: [SplitMap; 2] = std::array::from_fn(|_| BTreeMap::new());
        for t in &transitions {
            let c = t.coarse;
            let f = 1 - c;
            let [a, b] = t.ends;
            let m = t.middle;
            let coarse_key = edge(a, b);
            let a_key = edge(a, m);
            let b_key = edge(b, m);
            let coarse = one(&edges[c], coarse_key)?;
            let fine_a = one(&edges[f], a_key)?;
            let fine_b = one(&edges[f], b_key)?;
            let mid_a = local(fine_a, a_key, m);
            let mid_b = local(fine_b, b_key, m);
            let a_f = local(fine_a, a_key, a);
            let b_f = local(fine_b, b_key, b);
            if !same_sample(meshes[f], mid_a, &body[f], meshes[f], mid_b, &body[f])
                || !same_sample(meshes[c], coarse.a, &body[c], meshes[f], a_f, &body[f])
                || !same_sample(meshes[c], coarse.b, &body[c], meshes[f], b_f, &body[f])
            {
                return Err(Refusal::IncompatibleOwner);
            }

            // The common sample is already evaluated on the fine source
            // surface. No existing source vertex is moved. Keep coarse UV
            // chart interpolation, not the fine material's chart.
            let shared = mid_a as usize;
            let target = &mut skins[c];
            let new = u32::try_from(target.mesh.places.len()).map_err(|_| Refusal::Shape)?;
            target.mesh.places.push(meshes[f].places[shared]);
            target.mesh.normals.push(meshes[f].normals[shared]);
            let uv = (meshes[c].uv[coarse.a as usize] + meshes[c].uv[coarse.b as usize]) * 0.5;
            target.mesh.uv.push(uv);
            target.mesh.follows.push(meshes[f].follows[shared]);
            target.source_vertices.push(m);
            for (k, shape) in target.mesh.shapes.iter_mut().enumerate() {
                let (d, n) = delta(meshes[f], k, mid_a);
                if d != Vec3::ZERO || n != Vec3::ZERO {
                    shape.at.push(new);
                    shape.places.push(d);
                    shape.normals.push(n);
                }
            }
            for (k, way) in became.iter_mut().enumerate() {
                way[c].push(body[f][k][shared]);
            }
            splits[c]
                .entry(coarse.rank)
                .or_default()
                .push(([coarse.a, coarse.b], new));
        }
        for k in 0..2 {
            let skin = &mut skins[k];
            let mut indices = Vec::new();
            for (rank, t) in meshes[k].indices.as_chunks::<3>().0.iter().enumerate() {
                let initial = [t[0], t[1], t[2]];
                let mut children = vec![initial];
                let mut from = BTreeMap::new();
                for (id, w) in initial.into_iter().zip(REFERENCE) {
                    from.insert(id, w);
                }
                let src = initial.map(|i| source[k][i as usize]);
                let hidden = src[0] == src[1]
                    || src[0] == src[2]
                    || src[1] == src[2]
                    || normal(&skin.mesh, initial, None).length_squared() <= 1e-20;
                let status = if let Some(change) = splits[k].get(&rank) {
                    if hidden {
                        return Err(Refusal::MissingVisibleSupport);
                    }
                    for (edge, middle) in change {
                        let [a, b] = [
                            *from.get(&edge[0]).ok_or(Refusal::Shape)?,
                            *from.get(&edge[1]).ok_or(Refusal::Shape)?,
                        ];
                        from.insert(*middle, std::array::from_fn(|i| (a[i] + b[i]) * 0.5));
                        let found = children
                            .iter()
                            .enumerate()
                            .filter_map(|(i, t)| split(*t, *edge, *middle).map(|p| (i, p)))
                            .collect::<Vec<_>>();
                        let [(i, pair)] = found.as_slice() else {
                            return Err(Refusal::Ambiguous);
                        };
                        if !valid_split(&skin.mesh, children[*i], pair) {
                            return Err(Refusal::Degenerate);
                        }
                        drop(children.splice(*i..=*i, *pair));
                    }
                    AnchorTransport::NeedsRequalification
                } else if hidden {
                    AnchorTransport::Hidden
                } else {
                    AnchorTransport::Unchanged {
                        render_rank: u32::try_from(indices.len() / 3)
                            .map_err(|_| Refusal::Shape)?,
                    }
                };
                skin.anchor_transport.push(status);
                for child in children {
                    indices.extend(child);
                    skin.parent_barycentrics.push(if hidden {
                        REFERENCE
                    } else {
                        child.map(|i| from[&i])
                    });
                    skin.parent_ranks
                        .push(u32::try_from(rank).map_err(|_| Refusal::Shape)?);
                }
            }
            skin.mesh.indices = indices;
        }
        // Independently re-read the candidate boundary incidence by source
        // vertex IDs. Both owners must emit exactly the same two half-edges,
        // with no remaining full edge on either side.
        let render_edges = [
            visible_edges(&skins[0].mesh, &skins[0].source_vertices)?,
            visible_edges(&skins[1].mesh, &skins[1].source_vertices)?,
        ];
        for t in &transitions {
            let [a, b] = t.ends;
            for e in &render_edges {
                if e.contains_key(&edge(a, b)) {
                    return Err(Refusal::IncompatibleOwner);
                }
                one(e, edge(a, t.middle))?;
                one(e, edge(b, t.middle))?;
            }
        }
        Ok(Self {
            skins,
            became,
            transitions,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{
        model::Quad,
        person::Moved,
        surface::{finer, rounded},
    };
    use glam::Vec2;

    #[test]
    fn actual_selective_surface_has_shared_midpoint_and_distinct_charts() {
        let q = [
            Quad {
                at: [0, 1, 4, 3],
                uv: [0, 1, 2, 3],
                part: Part::Face,
            },
            Quad {
                at: [1, 2, 5, 4],
                uv: [4, 5, 6, 7],
                part: Part::Scalp,
            },
        ];
        let uv = [
            Vec2::ZERO,
            Vec2::X,
            Vec2::ONE,
            Vec2::Y,
            Vec2::new(0.2, 0.1),
            Vec2::new(0.7, 0.1),
            Vec2::new(0.7, 0.9),
            Vec2::new(0.2, 0.9),
        ];
        let original = rounded(&q, &uv, 6, 0);
        let s = finer(&original, &|part, _| part == Part::Face);
        let links = transitions(&s).unwrap();
        assert_eq!(links.len(), 1);
        let t = links[0];
        assert_eq!(t.coarse, 1);
        let [a, b] = t.ends;
        assert!(middle_row(&s, a, b, t.middle));
        let p = [
            Vec3::ZERO,
            Vec3::X,
            Vec3::new(2., 0., 0.3),
            Vec3::Y,
            Vec3::ONE,
            Vec3::new(2., 1., 0.4),
        ];
        let v = s.sums.apply(&p);
        assert!(v[t.middle as usize].distance((v[a as usize] + v[b as usize]) * 0.5) <= 1e-6);
        let fine = s
            .quads
            .iter()
            .filter(|q| q.part == Part::Face)
            .find_map(|q| {
                q.at.iter()
                    .position(|v| *v == t.middle)
                    .map(|i| s.uv[q.uv[i] as usize])
            })
            .unwrap();
        let coarse = s.quads.iter().find(|q| q.part == Part::Scalp).unwrap();
        let read_uv =
            |id| s.uv[coarse.uv[coarse.at.iter().position(|i| *i == id).unwrap()] as usize];
        assert_ne!(fine, (read_uv(a) + read_uv(b)) * 0.5);
        // Any completely different support row is not a transition even if
        // one could move its geometric point to the midpoint.
        let not_middle = s
            .quads
            .iter()
            .filter(|q| q.part == Part::Scalp)
            .flat_map(|q| q.at)
            .find(|i| ![a, b, t.middle].contains(i))
            .unwrap();
        assert!(!middle_row(&s, a, b, not_middle));
    }

    #[test]
    fn split_preserves_diagonal_winding_and_refuses_wrong_edge() {
        let m = Mesh {
            places: vec![Vec3::ZERO, Vec3::X, Vec3::Y, Vec3::X * 0.5, Vec3::Y * 0.5],
            shapes: vec![Moved {
                at: vec![3],
                places: vec![Vec3::Z * 0.1],
                normals: vec![Vec3::ZERO],
            }],
            ..Mesh::default()
        };
        let original = [0, 1, 2];
        let first = split(original, [0, 1], 3).unwrap();
        assert_eq!(first, [[0, 3, 2], [3, 1, 2]]);
        assert!(valid_split(&m, original, &first));
        let second = split(first[0], [0, 2], 4).unwrap();
        assert!(valid_split(&m, first[0], &second));
        assert!(split(first[1], [0, 2], 4).is_none());
        assert!(split(original, [0, 1], 2).is_none());
        let signed: f32 = first.iter().map(|t| normal(&m, *t, None).z).sum();
        assert_eq!(signed, normal(&m, original, None).z);
        // Refuse a reversed/non-affine deformation that flips a child.
        let mut bad = m.clone();
        bad.shapes[0].places[0] = Vec3::X * 2.0;
        assert!(!valid_split(&bad, original, &first));
    }

    #[test]
    fn owner_equality_checks_all_morphs_and_body_deltas() {
        let a = Mesh {
            places: vec![Vec3::ZERO],
            normals: vec![Vec3::Y],
            uv: vec![Vec2::ZERO],
            follows: vec![[0., 0., 1.]],
            shapes: vec![Moved {
                at: vec![0],
                places: vec![Vec3::X],
                normals: vec![Vec3::ZERO],
            }],
            ..Mesh::default()
        };
        let mut b = a.clone();
        b.uv[0] = Vec2::ONE;
        let f = vec![vec![Vec3::ZERO]];
        assert!(same_sample(&a, 0, &f, &b, 0, &f));
        b.shapes[0].places[0] += Vec3::X * 0.000_03;
        assert!(!same_sample(&a, 0, &f, &b, 0, &f));
        b = a.clone();
        assert!(!same_sample(&a, 0, &f, &b, 0, &[vec![Vec3::X]]));
        b.follows[0] = [0.1, 0., 0.9];
        assert!(!same_sample(&a, 0, &f, &b, 0, &f));
    }

    #[test]
    fn reference_split_roundtrip_and_boundary_ambiguity() {
        let middle = [0.5, 0.5, 0.0];
        let cs = [
            [REFERENCE[0], middle, REFERENCE[2]],
            [middle, REFERENCE[1], REFERENCE[2]],
        ];
        let skin = RenderSkin {
            mesh: Mesh::default(),
            source_vertices: vec![],
            parent_ranks: vec![0, 0],
            parent_barycentrics: cs.to_vec(),
            anchor_transport: vec![
                AnchorTransport::NeedsRequalification,
                AnchorTransport::Hidden,
            ],
        };
        let p = [0.6, 0.2, 0.2];
        let r = skin.reference_children(0, p).unwrap();
        assert_eq!(r.len(), 1);
        assert_eq!(r[0].transport, AnchorTransport::NeedsRequalification);
        let back: Vec3 = cs[r[0].render_rank as usize]
            .iter()
            .zip(r[0].barycentric)
            .map(|(a, w)| Vec3::from_array(*a) * w)
            .sum();
        assert!(back.distance(Vec3::from_array(p)) < 1e-6);
        assert_eq!(
            skin.reference_children(0, [0.25, 0.25, 0.5]).unwrap().len(),
            2
        );
        assert!(skin.reference_children(1, p).is_err());
        assert!(skin.reference_children(0, [f32::NAN, 0., 0.]).is_err());
    }

    #[test]
    fn native_head_source_unchanged_when_render_topology_is_requested() {
        use crate::{
            attire::Attire,
            genes::Genes,
            person::{Finish, make, make_with_render_topology},
        };
        let genes = Genes::drawn(31, -1., 26., 0.4);
        let wears = Attire::drawn(31);
        let finish = Finish {
            side: 256,
            rounds: 0,
            hair: 0.03,
            close: false,
            body: false,
        };
        let plain = make(&genes, &wears, finish);
        let (source, render) = make_with_render_topology(&genes, &wears, finish);
        for k in 0..2 {
            let (a, b) = (&plain.skins[k], &source.skins[k]);
            assert_eq!(a.0.indices, b.0.indices);
            assert_eq!(a.0.places, b.0.places);
            assert_eq!(a.0.normals, b.0.normals);
            assert_eq!(a.0.uv, b.0.uv);
            assert_eq!(a.0.follows, b.0.follows);
            assert_eq!(a.0.shapes.len(), b.0.shapes.len());
            for (p, q) in a.0.shapes.iter().zip(&b.0.shapes) {
                assert_eq!(p.at, q.at);
                assert_eq!(p.places, q.places);
                assert_eq!(p.normals, q.normals);
            }
            assert_eq!(a.2.len(), b.2.len());
            for (p, q) in a.2.iter().zip(&b.2) {
                assert_eq!(
                    (
                        p.root, p.normal, p.towards, p.length, p.wide, p.colour, p.on, p.kind
                    ),
                    (
                        q.root, q.normal, q.towards, q.length, q.wide, q.colour, q.on, q.kind
                    )
                );
            }
            assert_eq!(plain.locks[k].len(), source.locks[k].len());
            for (p, q) in plain.locks[k].iter().zip(&source.locks[k]) {
                assert_eq!(
                    (&p.nodes, p.colour, p.wide, p.on),
                    (&q.nodes, q.colour, q.wide, q.on)
                );
            }
        }
        // Real source integration: failure is not accepted as a success.
        let render = render.unwrap();
        assert!(!render.transitions.is_empty());
        for k in 0..2 {
            let old = &source.skins[k].0;
            let new = &render.skins[k];
            assert_eq!(new.mesh.places[..old.places.len()], old.places);
            assert_eq!(new.mesh.normals[..old.normals.len()], old.normals);
            assert_eq!(new.mesh.uv[..old.uv.len()], old.uv);
            assert_eq!(new.mesh.follows[..old.follows.len()], old.follows);
            assert_eq!(new.anchor_transport.len(), old.indices.len() / 3);
            assert_eq!(new.parent_ranks.len(), new.mesh.indices.len() / 3);
            for (rank, status) in new.anchor_transport.iter().enumerate() {
                if let AnchorTransport::Unchanged { render_rank } = status {
                    assert_eq!(
                        &old.indices[3 * rank..3 * rank + 3],
                        &new.mesh.indices
                            [3 * (*render_rank as usize)..3 * (*render_rank as usize) + 3]
                    );
                }
            }
        }
    }
}
