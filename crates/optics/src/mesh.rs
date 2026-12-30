//! Triangle geometry of an inline `mesh` node: one bounding-volume hierarchy
//! per distinct geometry and a watertight ray/triangle test.
//!
//! Vertices are stored in the unit frame of the mesh bounds (`[-1, 1]^3`), the
//! frame `Object::local` already maps a world ray into. One geometry therefore
//! serves every instance, transform and frame. The ray is never renormalized,
//! so the hit parameter stays in world metres.
//!
//! Only `+ - * /`, `sqrt` and comparisons are used here, in a fixed order:
//! the build and the traversal give the same bits natively and on wasm32.
use super::{Result, check};
use crate::air::Sky;
use crate::around::Around;
use crate::texture::{Spec, Texels, Usage};
use crate::tree::{self, Node};
use glam::{DVec2, DVec3 as V};
use std::sync::{Arc, OnceLock};

/// Largest leaf. Smaller leaves cost more nodes than they save tests.
const LEAF: usize = 4;
/// Past this depth a node is halved by count, which bounds the tree height
/// (and the traversal stack) for any input: 32 + log2(131072) < STACK.
const SAH_DEPTH: usize = 32;
const STACK: usize = 64;
/// Triangles below this squared unit-frame normal length have no area a ray
/// could meet and no direction to shade with.
const MIN_NORMAL: f64 = 1e-40;
/// Fixed direction of the inside test, off every axis and diagonal.
const PROBE: V = V::new(0.613, 0.587, 0.529);

/// Authored arrays, validated by the caller. Also the identity of a geometry.
#[derive(PartialEq)]
pub(crate) struct Source {
    pub positions: Vec<f64>,
    pub indices: Vec<u32>,
    pub normals: Option<Vec<f64>>,
    /// Two texture coordinates a vertex, and three channels of colour.
    pub uvs: Option<Vec<f64>>,
    pub colors: Option<Vec<f64>>,
    pub clockwise: bool,
}

pub(crate) struct Mesh {
    source: Source,
    /// Centre and half extents of the authored positions, in mesh units.
    pub centre: V,
    pub half: V,
    /// Unit-frame corners, in leaf order, front face counter-clockwise.
    triangles: Vec<[V; 3]>,
    /// Unit-frame normal covectors of the same corners.
    normals: Vec<[V; 3]>,
    /// Vertex indices of the same triangles, for the closed-surface test.
    faces: Vec<[u32; 3]>,
    #[cfg(test)]
    source_ordinals: Vec<u32>,
    nodes: Vec<Node>,
    /// Six times the signed unit-frame volume. Meaningful for a closed mesh.
    volume6: f64,
    /// Triangles without area, left out of the hierarchy.
    pub skipped: usize,
    closed: OnceLock<bool>,
}

/// A place on a mesh: its triangle, and the shares of the three corners there.
pub(crate) type Patch = (u32, [f64; 3]);

pub(crate) struct TriangleHit {
    pub t: f64,
    pub patch: Patch,
    /// Unit-frame covectors: geometric (front side) and interpolated.
    pub normal: V,
    pub shading: V,
    pub front: bool,
}

impl Mesh {
    fn build(source: Source) -> Result<Self> {
        let point = |v: &[f64]| -> Vec<V> {
            let triples = v.as_chunks::<3>().0;
            triples.iter().map(|&[x, y, z]| V::new(x, y, z)).collect()
        };
        let points = point(&source.positions);
        let (mut lo, mut hi) = (V::splat(f64::MAX), V::splat(f64::MIN));
        for &p in &points {
            (lo, hi) = (lo.min(p), hi.max(p));
        }
        let centre = (lo + hi) * 0.5;
        let half = ((hi - lo) * 0.5).max(V::splat(1e-3));
        let unit: Vec<V> = points.iter().map(|&p| (p - centre) / half).collect();
        let corners: Vec<[u32; 3]> = source
            .indices
            .as_chunks::<3>()
            .0
            .iter()
            .map(|&[a, b, c]| {
                if source.clockwise {
                    [a, c, b]
                } else {
                    [a, b, c]
                }
            })
            .collect();
        let cross = |p: &[V], [a, b, c]: [u32; 3]| {
            let [a, b, c] = [a, b, c].map(|i| p[i as usize]);
            (b - a).cross(c - a)
        };
        // Without authored normals, the area-weighted vertex normals of the
        // indexed surface: shared vertices shade smooth, split ones flat.
        let vertex = match &source.normals {
            Some(n) => point(n),
            None => {
                let mut sum = vec![V::ZERO; points.len()];
                for &face in &corners {
                    let n = cross(&points, face);
                    for i in face {
                        sum[i as usize] += n;
                    }
                }
                sum.into_iter().map(V::normalize_or_zero).collect()
            }
        };
        let (mut faces, mut bounds) = (Vec::new(), Vec::new());
        let mut skipped = 0;
        #[cfg(test)]
        let mut source_ordinals = Vec::new();
        #[cfg(test)]
        let walks = corners.iter().enumerate().map(|(i, &f)| (i as u32, f));
        #[cfg(not(test))]
        let walks = corners.iter().map(|&f| (0u32, f));
        for (_source_ordinal, face) in walks {
            // Zero in authored units, or too small to carry a direction.
            if cross(&points, face) == V::ZERO || cross(&unit, face).length_squared() < MIN_NORMAL {
                skipped += 1;
                continue;
            }
            let [a, b, c] = face.map(|i| unit[i as usize]);
            faces.push(face);
            #[cfg(test)]
            source_ordinals.push(_source_ordinal);
            bounds.push((a.min(b).min(c), a.max(b).max(c)));
        }
        check(
            !faces.is_empty(),
            "mesh.indices: no triangle with a nonzero area",
        )?;
        let (nodes, order) = tree::build(&bounds, LEAF, SAH_DEPTH);
        #[cfg(test)]
        let source_ordinals = order.iter().map(|&i| source_ordinals[i as usize]).collect();
        let faces: Vec<_> = order.iter().map(|&i| faces[i as usize]).collect();
        let triangles: Vec<_> = faces.iter().map(|f| f.map(|i| unit[i as usize])).collect();
        Ok(Self {
            // A covector scales by the inverse of the map applied to points.
            normals: faces
                .iter()
                .map(|f| f.map(|i| vertex[i as usize] * half))
                .collect(),
            volume6: triangles.iter().map(|[a, b, c]| a.dot(b.cross(*c))).sum(),
            triangles,
            faces,
            #[cfg(test)]
            source_ordinals,
            nodes,
            centre,
            half,
            skipped,
            source,
            closed: OnceLock::new(),
        })
    }

    pub fn triangles(&self) -> usize {
        self.triangles.len()
    }

    /// Test-only receipt: original authored corner ordinal and exact source
    /// position words, indexed by the actual reordered native leaf.
    #[cfg(test)]
    pub(crate) fn test_source_face(&self, leaf: usize) -> Option<(u32, [V; 3])> {
        let ordinal = *self.source_ordinals.get(leaf)?;
        let source = self.source.positions.as_chunks::<3>().0;
        let corners = self
            .faces
            .get(leaf)?
            .map(|i| V::from_array(source[i as usize]));
        Some((ordinal, corners))
    }
    /// Its hierarchy for a graphics processor, no leaf further than `deep` from the root, and the triangles in the order of its leaves.
    #[cfg(feature = "gpu")]
    pub fn tree(&self, deep: usize) -> (Vec<Node>, Vec<u32>) {
        if tree::height(&self.nodes) <= deep {
            return (
                self.nodes.clone(),
                (0..self.triangles.len() as u32).collect(),
            );
        }
        let bounds = |[a, b, c]: &[V; 3]| (a.min(*b).min(*c), a.max(*b).max(*c));
        let bounds: Vec<_> = self.triangles.iter().map(bounds).collect();
        tree::shallow(&bounds, LEAF, deep)
    }
    /// Of one triangle: its corners and their normals in the unit frame, their texture coordinates, two by two, and their colours.
    #[cfg(feature = "gpu")]
    pub fn piece(&self, triangle: u32) -> ([V; 3], [V; 3], [f64; 6], [V; 3]) {
        let i = triangle as usize;
        let wraps = std::array::from_fn(|k| {
            let at = 2 * self.faces[i][k / 2] as usize + k % 2;
            self.source.uvs.as_ref().map_or(0., |uvs| uvs[at])
        });
        let paint = self.faces[i].map(|v| {
            let at = 3 * v as usize;
            let own = |colors: &Vec<f64>| V::from_slice(&colors[at..at + 3]);
            self.source.colors.as_ref().map_or(V::ONE, own)
        });
        (self.triangles[i], self.normals[i], wraps, paint)
    }

    /// Unit-frame volume enclosed by a closed, outward-facing mesh.
    pub fn volume(&self) -> f64 {
        self.volume6 / 6.
    }

    /// Every edge is shared by exactly two triangles that traverse it in
    /// opposite directions. Vertices at the same position count as one, so a
    /// box with split corners is closed.
    pub fn closed(&self) -> bool {
        *self.closed.get_or_init(|| {
            let p = self.source.positions.as_chunks::<3>().0;
            // Adding zero folds the two signed zeros into one key.
            let key = |i: u32| p[i as usize].map(|x| (x + 0.).to_bits());
            let mut sorted: Vec<u32> = (0..p.len() as u32).collect();
            sorted.sort_unstable_by_key(|&i| (key(i), i));
            let mut weld = vec![0u32; p.len()];
            let mut first = sorted[0];
            for &i in &sorted {
                if key(i) != key(first) {
                    first = i;
                }
                weld[i as usize] = first;
            }
            let mut edges = Vec::with_capacity(self.faces.len() * 3);
            for f in &self.faces {
                let [a, b, c] = f.map(|i| weld[i as usize]);
                edges.extend([(a, b), (b, c), (c, a)]);
            }
            edges.sort_unstable();
            edges.windows(2).all(|w| w[0] != w[1])
                && edges
                    .iter()
                    .all(|&(a, b)| a != b && edges.binary_search(&(b, a)).is_ok())
        })
    }

    /// Nearest triangle with `min <= t < max` along `origin + t * d`, both in
    /// the unit frame. `cull` keeps front faces only; `any` returns the first
    /// accepted triangle instead of the nearest one.
    ///
    /// The triangle test is the watertight one of Woop, Benthin and Wald
    /// (2013): the edge functions of two triangles sharing an edge are exact
    /// opposites, so a ray cannot slip between them.
    pub fn hit(
        &self,
        origin: V,
        d: V,
        min: f64,
        mut max: f64,
        cull: bool,
        any: bool,
    ) -> Option<TriangleHit> {
        let a = d.abs();
        let kz = if a.x >= a.y && a.x >= a.z {
            0
        } else if a.y >= a.z {
            1
        } else {
            2
        };
        if d[kz] == 0. {
            return None;
        }
        // Keep the winding when the dominant axis points backwards.
        let (kx, ky) = if d[kz] < 0. {
            ((kz + 2) % 3, (kz + 1) % 3)
        } else {
            ((kz + 1) % 3, (kz + 2) % 3)
        };
        let (sx, sy, sz) = (d[kx] / d[kz], d[ky] / d[kz], 1. / d[kz]);
        let inverse = d.recip();
        let mut best = None;
        let mut stack = [0u32; STACK];
        let mut top = 1;
        'walk: while top > 0 {
            top -= 1;
            let index = stack[top];
            let node = &self.nodes[index as usize];
            let (mut near, mut far) = (min, max);
            let mut crossed = true;
            for k in 0..3 {
                if !inverse[k].is_finite() {
                    // Parallel, including signed zero.
                    if origin[k] < node.lo[k] || origin[k] > node.hi[k] {
                        crossed = false;
                        break;
                    }
                    continue;
                }
                let a = (node.lo[k] - origin[k]) * inverse[k];
                let b = (node.hi[k] - origin[k]) * inverse[k];
                let (start, end) = if inverse[k] < 0. { (b, a) } else { (a, b) };
                if start > near {
                    near = start;
                }
                if end < far {
                    far = end;
                }
                if far < near {
                    crossed = false;
                    break;
                }
            }
            if !crossed {
                continue;
            }
            if node.count == 0 {
                // Visit the child on the ray's side first.
                let (first, second) = if d[node.axis as usize] < 0. {
                    (node.start, index + 1)
                } else {
                    (index + 1, node.start)
                };
                stack[top] = second;
                stack[top + 1] = first;
                top += 2;
                continue;
            }
            let leaf = self.triangles.iter().enumerate();
            for (i, corners) in leaf.skip(node.start as usize).take(node.count as usize) {
                let [a, b, c] = corners.map(|p| p - origin);
                let (ax, ay) = (a[kx] - sx * a[kz], a[ky] - sy * a[kz]);
                let (bx, by) = (b[kx] - sx * b[kz], b[ky] - sy * b[kz]);
                let (cx, cy) = (c[kx] - sx * c[kz], c[ky] - sy * c[kz]);
                let u = cx * by - cy * bx;
                let v = ax * cy - ay * cx;
                let w = bx * ay - by * ax;
                let negative = u < 0. || v < 0. || w < 0.;
                if negative && (cull || u > 0. || v > 0. || w > 0.) {
                    continue;
                }
                let det = u + v + w;
                if det == 0. {
                    continue;
                }
                let t = (u * (sz * a[kz]) + v * (sz * b[kz]) + w * (sz * c[kz])) / det;
                if !(t >= min && t < max) {
                    continue;
                }
                max = t;
                best = Some((i, [u / det, v / det, w / det], det > 0.));
                if any {
                    break 'walk;
                }
            }
        }
        let (i, [u, v, w], front) = best?;
        let [a, b, c] = self.triangles[i];
        let [na, nb, nc] = self.normals[i];
        Some(TriangleHit {
            t: max,
            patch: (i as u32, [u, v, w]),
            normal: (b - a).cross(c - a),
            shading: na * u + nb * v + nc * w,
            front,
        })
    }

    /// Texture coordinates at a place, and what each rises by in the unit frame along its triangle.
    pub fn chart(&self, (triangle, shares): Patch) -> Option<(DVec2, V, V)> {
        let uvs = self.source.uvs.as_ref()?;
        let i = triangle as usize;
        let at = self.faces[i].map(|v| DVec2::new(uvs[2 * v as usize], uvs[2 * v as usize + 1]));
        let [a, b, c] = self.triangles[i];
        // The gradient of what is linear on the triangle: of each corner, across the side in front of it.
        let n = (b - a).cross(c - a);
        let by = [c - b, a - c, b - a].map(|side| n.cross(side) / n.length_squared());
        let sum = |of: fn(DVec2) -> f64| (0..3).map(|k| by[k] * of(at[k])).sum::<V>();
        let uv = (0..3).map(|k| at[k] * shares[k]).sum();
        Some((uv, sum(|t| t.x), sum(|t| t.y)))
    }

    /// Explicit glTF per-vertex frame. Positions use uniform positive scale in this
    /// profile, so the authored tangent and normal are transformed by rotation alone.
    /// Interpolate the per-vertex normal, tangent and signed bitangent separately.
    pub fn bitmap_frame(
        &self,
        (triangle, shares): Patch,
        tangents: &[[f64; 4]],
        rotation: glam::DQuat,
    ) -> Option<[V; 3]> {
        let corners = self.bitmap_frame_corners(triangle, tangents, rotation)?;
        let mut sums = [V::ZERO; 3];
        for (i, frame) in corners.into_iter().enumerate() {
            for (sum, v) in sums.iter_mut().zip(frame) {
                *sum += v * shares[i];
            }
        }
        Some([
            sums[0].try_normalize()?,
            sums[1].try_normalize()?,
            sums[2].try_normalize()?,
        ])
    }

    fn bitmap_frame_corners(
        &self,
        triangle: u32,
        tangents: &[[f64; 4]],
        rotation: glam::DQuat,
    ) -> Option<[[V; 3]; 3]> {
        let normals = self.source.normals.as_ref()?;
        let mut frames = [[V::ZERO; 3]; 3];
        for (i, &id) in self.faces.get(triangle as usize)?.iter().enumerate() {
            let at = id as usize;
            let q = *tangents.get(at)?;
            let n = rotation * V::from_slice(normals.get(3 * at..3 * at + 3)?).try_normalize()?;
            let t = rotation * V::new(q[0], q[1], q[2]).try_normalize()?;
            let b = (n.cross(t) * q[3]).try_normalize()?;
            frames[i] = [t, b, n];
        }
        Some(frames)
    }

    /// The stored local frames of an authored bitmap normal map.
    /// GPU additionally certifies the actual f32-quantized columns, not just
    /// the CPU's f64 source. Under highp 32-bit arithmetic, the RA_SEAM
    /// 1e-5 expanded simplex and interpolation/rotation roundoff allow a
    /// conservative absolute column perturbation bound of 1e-4. For unit
    /// columns, multilinearity bounds determinant change by (1+1e-4)^3-1,
    /// < 3.001e-4. Require the signed Bernstein coefficients > 1e-3
    /// independently of the unchanged CPU threshold 1e-10.
    #[cfg(feature = "gpu")]
    pub fn bitmap_gpu_frames(&self, triangle: u32, tangents: &[[f64; 4]]) -> Option<[[V; 3]; 3]> {
        let frames = self.bitmap_frame_corners(triangle, tangents, glam::DQuat::IDENTITY)?;
        let stored = frames.map(|f| f.map(|v| v.as_vec3().as_dvec3()));
        let matrix = |f: [V; 3]| glam::DMat3::from_cols(f[0], f[1], f[2]);
        let handedness = matrix(frames[0]).determinant().signum();
        if matrix(stored[0]).determinant().signum() != handedness
            || !super::static_assets::qualified_frame_margin(stored.map(matrix), 1e-3)
        {
            return None;
        }
        Some(stored)
    }

    /// The colour of the vertices there.
    pub fn color(&self, (triangle, shares): Patch) -> Option<V> {
        let colors = self.source.colors.as_ref()?;
        let of = |v: u32| V::from_slice(&colors[3 * v as usize..3 * v as usize + 3]);
        let at = self.faces[triangle as usize].map(of);
        Some((0..3).map(|k| at[k] * shares[k]).sum())
    }
    /// The interpolated normal where a point of the plane of a triangle is, inside it or not. Nothing where all three agree.
    pub fn bends(&self, (triangle, _): Patch, point: V) -> Option<V> {
        let i = triangle as usize;
        let [a, b, c] = self.normals[i];
        if a == b && b == c {
            return None;
        }
        let [p, q, r] = self.triangles[i].map(|corner| corner - point);
        let n = (q - p).cross(r - p);
        let share = |x: V, y: V| x.cross(y).dot(n) / n.length_squared();
        Some(a * share(q, r) + b * share(r, p) + c * share(p, q))
    }

    /// For a closed mesh: the nearest surface along a fixed direction is seen
    /// from behind. Robust to a ray through a shared edge, unlike a parity count.
    pub fn contains(&self, point: V) -> bool {
        self.hit(point, PROBE, 0., f64::INFINITY, false, false)
            .is_some_and(|h| !h.front)
    }
}

/// Shared handle. Equal when the authored arrays are equal.
#[derive(Clone)]
pub(crate) struct Geometry(Arc<Mesh>);
impl std::ops::Deref for Geometry {
    type Target = Mesh;
    fn deref(&self) -> &Mesh {
        &self.0
    }
}
impl PartialEq for Geometry {
    fn eq(&self, other: &Self) -> bool {
        Arc::ptr_eq(&self.0, &other.0) || self.0.source == other.0.source
    }
}
impl std::fmt::Debug for Geometry {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "Geometry({} triangles)", self.triangles())
    }
}
impl Geometry {
    #[cfg(any(feature = "gpu", test))]
    pub fn shares(&self, other: &Self) -> bool {
        Arc::ptr_eq(&self.0, &other.0)
    }
}

/// Geometries of the last admitted scene. A renderer keeps one, so a mesh
/// that is still present is not rebuilt for the next frame; two nodes with
/// the same arrays share one hierarchy.
#[derive(Default)]
pub(crate) struct MeshCache {
    kept: Vec<Geometry>,
    live: Vec<Geometry>,
    /// The textures of the last admitted scene, and those of the one that is being read.
    worn: Vec<Arc<Texels>>,
    wearing: Vec<Arc<Texels>>,
    /// The light of the last sky that lit a scene.
    around: Option<Arc<Around>>,
    /// Hierarchies built since creation.
    pub builds: usize,
}
impl MeshCache {
    pub fn begin(&mut self) {
        self.live.clear();
        self.wearing.clear();
    }
    /// Only a fully admitted scene replaces the retained set.
    pub fn commit(&mut self) {
        self.kept = std::mem::take(&mut self.live);
        self.worn = std::mem::take(&mut self.wearing);
    }
    /// The light of a sky from all around, worked out once for as long as it is the same.
    pub fn around(&mut self, sky: &Sky) -> Arc<Around> {
        let same = self.around.take().filter(|around| around.is(sky));
        let around = same.unwrap_or_else(|| Arc::new(Around::new(*sky)));
        self.around.insert(around).clone()
    }
    /// The texels of a texture as one kind of reader has them, made once.
    pub fn texels(&mut self, spec: Spec, usage: Usage) -> Arc<Texels> {
        let same = |t: &&Arc<Texels>| t.is(&spec, usage);
        if let Some(t) = self.wearing.iter().find(same) {
            return t.clone();
        }
        let made = match self.worn.iter().find(same) {
            Some(t) => t.clone(),
            None => Arc::new(Texels::new(spec, usage)),
        };
        self.wearing.push(made.clone());
        made
    }
    pub fn get(&mut self, source: Source) -> Result<Geometry> {
        if let Some(g) = self.live.iter().find(|g| g.0.source == source) {
            return Ok(g.clone());
        }
        let geometry = match self.kept.iter().find(|g| g.0.source == source) {
            Some(g) => g.clone(),
            None => {
                let built = Geometry(Arc::new(Mesh::build(source)?));
                self.builds += 1;
                built
            }
        };
        self.live.push(geometry.clone());
        Ok(geometry)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn mesh(positions: &[f64], indices: &[u32]) -> Mesh {
        Mesh::build(Source {
            positions: positions.to_vec(),
            indices: indices.to_vec(),
            normals: None,
            uvs: None,
            colors: None,
            clockwise: false,
        })
        .unwrap()
    }
    // Deterministic values in [-1, 1) without a random-number crate.
    fn noise(state: &mut u64) -> f64 {
        *state = state
            .wrapping_mul(6364136223846793005)
            .wrapping_add(1442695040888963407);
        ((*state >> 11) as f64) / ((1u64 << 52) as f64) - 1.
    }
    fn tetrahedron() -> Mesh {
        mesh(
            &[0., 0., 0., 1., 0., 0., 0., 1., 0., 0., 0., 1.],
            &[0, 2, 1, 0, 1, 3, 0, 3, 2, 1, 2, 3],
        )
    }

    #[test]
    fn hierarchy_agrees_with_every_triangle_and_reports_the_facing() {
        let mut seed = 7;
        let positions: Vec<f64> = (0..2700).map(|_| noise(&mut seed)).collect();
        let indices: Vec<u32> = (0..900).collect();
        let m = mesh(&positions, &indices);
        assert_eq!(m.triangles(), 300);
        assert!(m.nodes.len() > 100);
        let mut hits = 0;
        for _ in 0..2000 {
            let o = V::new(noise(&mut seed), noise(&mut seed), noise(&mut seed));
            let d = V::new(noise(&mut seed), noise(&mut seed), noise(&mut seed));
            // Moller-Trumbore over the whole list, as an independent oracle.
            let mut expected: Option<(f64, bool)> = None;
            for [a, b, c] in &m.triangles {
                let (e1, e2) = (*b - *a, *c - *a);
                let p = d.cross(e2);
                let det = e1.dot(p);
                let s = o - *a;
                let u = s.dot(p) / det;
                let q = s.cross(e1);
                let v = d.dot(q) / det;
                let t = e2.dot(q) / det;
                if u >= 0. && v >= 0. && u + v <= 1. && t >= 0. && expected.is_none_or(|e| t < e.0)
                {
                    expected = Some((t, d.dot(e1.cross(e2)) < 0.));
                }
            }
            let found = m.hit(o, d, 0., f64::INFINITY, false, false);
            assert_eq!(found.is_some(), expected.is_some());
            if let (Some(h), Some((t, front))) = (found, expected) {
                hits += 1;
                assert!((h.t - t).abs() <= 1e-9 * t.max(1.), "{} vs {t}", h.t);
                assert_eq!(h.front, front);
                assert_eq!(h.normal.dot(d) < 0., front);
                assert!(m.hit(o, d, 0., f64::INFINITY, false, true).is_some());
                // Culling never returns a back face, and keeps a front one.
                let culled = m.hit(o, d, 0., f64::INFINITY, true, false);
                assert!(culled.as_ref().is_none_or(|c| c.front && c.t >= h.t));
                assert!(!front || culled.is_some_and(|c| c.t == h.t));
            }
        }
        assert!(hits > 200);
    }

    #[test]
    fn rays_through_shared_edges_and_vertices_never_leak() {
        // A fan of triangles around the origin covers the unit square; aim at
        // the centre vertex, the spokes and their midpoints.
        let positions = [
            0., 0., 0., 1., 1., 0., -1., 1., 0., -1., -1., 0., 1., -1., 0.,
        ];
        let m = mesh(&positions, &[0, 1, 2, 0, 2, 3, 0, 3, 4, 0, 4, 1]);
        for i in -8..=8 {
            for j in -8..=8 {
                let (x, y) = (f64::from(i) / 8., f64::from(j) / 8.);
                for o in [V::new(x, y, 5.), V::new(x * 0.5, y * 0.5 + 3., 4.)] {
                    let target = V::new(x, y, 0.) * 0.999;
                    // The mesh is flat: its unit frame scales z by 1000.
                    let unit = |p: V| (p - m.centre) / m.half;
                    let d = unit(target) - unit(o);
                    let h = m.hit(unit(o), d, 0., f64::INFINITY, false, false);
                    assert!(h.is_some(), "leak at ({x},{y})");
                    assert!((h.unwrap().t - 1.).abs() < 1e-9);
                }
            }
        }
    }

    #[test]
    fn degenerate_triangles_are_skipped_and_an_empty_mesh_is_refused() {
        let positions = [0., 0., 0., 1., 0., 0., 0., 1., 0., 2., 0., 0.];
        let m = mesh(&positions, &[0, 1, 2, 0, 1, 1, 0, 1, 3]);
        assert_eq!((m.triangles(), m.skipped), (1, 2));
        let refused = Mesh::build(Source {
            positions: positions.to_vec(),
            indices: vec![0, 1, 3, 2, 2, 2],
            normals: None,
            uvs: None,
            colors: None,
            clockwise: false,
        });
        assert!(refused.err().unwrap().contains("nonzero area"));
    }

    #[test]
    fn closed_surface_volume_and_inside_test() {
        let t = tetrahedron();
        assert!(t.closed());
        // A sixth of the unit cube, measured in a frame of half extents 1/2.
        assert!((t.volume() * t.half.element_product() - 1. / 6.).abs() < 1e-12);
        let unit = |p: V| (p - t.centre) / t.half;
        assert!(t.contains(unit(V::splat(0.2))));
        assert!(!t.contains(unit(V::splat(0.4))));
        assert!(!t.contains(unit(V::new(-0.1, 0.2, 0.2))));
        // One face removed, then one face turned inside out.
        let open = mesh(&t.source.positions, &[0, 2, 1, 0, 1, 3, 0, 3, 2]);
        assert!(!open.closed());
        let flipped = mesh(&t.source.positions, &[0, 2, 1, 0, 1, 3, 0, 3, 2, 1, 3, 2]);
        assert!(!flipped.closed());
        // Split vertices at the same position still close the surface.
        let mut positions = t.source.positions.clone();
        positions.extend([1., 0., 0., 0., 1., 0., 0., 0., 1.]);
        let split = mesh(&positions, &[0, 2, 1, 0, 1, 3, 0, 3, 2, 4, 5, 6]);
        assert!(split.closed());
        let inward = Mesh::build(Source {
            positions: t.source.positions.clone(),
            indices: t.source.indices.clone(),
            normals: None,
            uvs: None,
            colors: None,
            clockwise: true,
        })
        .unwrap();
        assert!(inward.closed() && inward.volume() < 0.);
    }

    #[test]
    fn shared_vertices_shade_smooth_and_authored_normals_are_interpolated() {
        // Two triangles folded along the X axis share their two edge vertices.
        let positions = [0., 0., 0., 1., 0., 0., 0.5, 1., 1., 0.5, -1., 1.];
        let m = mesh(&positions, &[0, 1, 2, 1, 0, 3]);
        let unit = |p: V| (p - m.centre) / m.half;
        let down = (unit(V::new(0.5, 0., 0.)) - unit(V::new(0.5, 0., 9.))) / 9.;
        let h = m
            .hit(unit(V::new(0.5, 1e-6, 9.)), down, 0., 20., false, false)
            .unwrap();
        // The geometric normal leans with its face; the shading one does not.
        let world = |n: V| (n / m.half).normalize();
        assert!(world(h.normal).y < -0.5);
        assert!(world(h.shading).y.abs() < 1e-3 && world(h.shading).z > 0.99);
        let authored = Mesh::build(Source {
            positions: positions.to_vec(),
            indices: vec![0, 1, 2],
            normals: Some(vec![1., 0., 0., 1., 0., 0., 1., 0., 0., 0., 0., 1.]),
            uvs: None,
            colors: None,
            clockwise: false,
        })
        .unwrap();
        let unit = |p: V| (p - authored.centre) / authored.half;
        let h = authored
            .hit(unit(V::new(0.5, 0.5, 9.)), down, 0., 20., false, false)
            .unwrap();
        let n = (h.shading / authored.half).normalize();
        assert!((n - V::X).length() < 1e-12);
    }

    #[test]
    fn cache_builds_each_geometry_once_and_drops_the_unused() {
        let source = |shift: f64| Source {
            positions: vec![shift, 0., 0., 1., 0., 0., 0., 1., 0.],
            indices: vec![0, 1, 2],
            normals: None,
            uvs: None,
            colors: None,
            clockwise: false,
        };
        let mut cache = MeshCache::default();
        cache.begin();
        let a = cache.get(source(0.)).unwrap();
        let b = cache.get(source(0.)).unwrap();
        let c = cache.get(source(-1.)).unwrap();
        assert!(a.shares(&b) && !a.shares(&c) && a != c);
        cache.commit();
        // The next frame keeps one of them; an invalid frame keeps the set.
        cache.begin();
        assert!(cache.get(source(0.)).unwrap().shares(&a));
        assert!(
            cache
                .get(Source {
                    indices: vec![0, 0, 0],
                    ..source(5.)
                })
                .is_err()
        );
        cache.begin();
        assert!(cache.get(source(-1.)).unwrap().shares(&c));
        cache.commit();
        assert_eq!((cache.builds, cache.kept.len()), (2, 1));
        cache.begin();
        assert!(!cache.get(source(0.)).unwrap().shares(&a));
        assert_eq!(cache.builds, 3);
    }
}
