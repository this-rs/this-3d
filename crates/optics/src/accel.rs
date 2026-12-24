//! Stackless world-space BVH. Only the exact primitive tests decide hits.
//! The leaf set is consumed in lexical order to preserve coincident-surface
//! ownership and the order of floating-point shadow products.
use super::{Camera, MAX_OBJECTS, Object, Shape};
use crate::trace::Ray;
use glam::DVec3 as V;

#[derive(Clone, Copy)]
pub(crate) struct Candidates([u64; MAX_OBJECTS.div_ceil(64)]);
impl Default for Candidates {
    fn default() -> Self {
        Self([0; MAX_OBJECTS.div_ceil(64)])
    }
}
impl Candidates {
    fn insert(&mut self, i: usize) {
        self.0[i / 64] |= 1 << (i % 64);
    }

    pub fn contains(&self, i: usize) -> bool {
        self.0[i / 64] & (1 << (i % 64)) != 0
    }
    pub fn none(&self) -> bool {
        self.0.iter().all(|&bits| bits == 0)
    }

    #[inline]
    pub fn visit(self, mut f: impl FnMut(usize)) {
        for (i, mut bits) in self.0.into_iter().enumerate() {
            while bits != 0 {
                let index = i * 64 + bits.trailing_zeros() as usize;
                bits &= bits - 1;
                f(index);
            }
        }
    }

    pub fn indices(self) -> impl Iterator<Item = usize> {
        self.0.into_iter().enumerate().flat_map(|(i, mut bits)| {
            std::iter::from_fn(move || {
                if bits == 0 {
                    return None;
                }
                let index = i * 64 + bits.trailing_zeros() as usize;
                bits &= bits - 1;
                Some(index)
            })
        })
    }
}

#[derive(Clone, Copy)]
struct Bounds {
    lo: V,
    hi: V,
}

impl Bounds {
    fn of(o: &Object) -> Self {
        // Rotate the three half-axes of the enclosing box. A plane is flat
        // in local Y, regardless of the scale used to transform its normals.
        let h = o.half;
        let y = if o.shape == Shape::Plane { 0. } else { h.y };
        let extent = (o.rotation * V::X).abs() * h.x
            + (o.rotation * V::Y).abs() * y
            + (o.rotation * V::Z).abs() * h.z
            + V::splat(1e-8);
        Self {
            lo: o.position - extent,
            hi: o.position + extent,
        }
    }

    fn union(self, b: Self) -> Self {
        Self {
            lo: self.lo.min(b.lo),
            hi: self.hi.max(b.hi),
        }
    }

    fn area(self) -> f64 {
        let v = self.hi - self.lo;
        v.x * (v.y + v.z) + v.y * v.z
    }

    #[inline]
    fn crosses<const AXIAL: bool>(
        self,
        origin: V,
        inverse: V,
        mut near: f64,
        mut far: f64,
    ) -> bool {
        for k in 0..3 {
            if AXIAL && !inverse[k].is_finite() {
                // Parallel, including signed zero. Avoid 0 * infinity on faces.
                if origin[k] < self.lo[k] || origin[k] > self.hi[k] {
                    return false;
                }
                continue;
            }
            let a = (self.lo[k] - origin[k]) * inverse[k];
            let b = (self.hi[k] - origin[k]) * inverse[k];
            let (start, end) = if inverse[k] < 0. { (b, a) } else { (a, b) };
            if start > near {
                near = start;
            }
            if end < far {
                far = end;
            }
            if far < near {
                return false;
            }
        }
        true
    }
}

struct Node {
    bounds: Bounds,
    // Preorder. On a miss this points immediately past both children.
    skip: usize,
    leaf: Option<usize>,
}

// Tiny sets cost less to test analytically than to traverse.
const DIRECT: usize = 3;

pub(crate) struct Bvh {
    nodes: Vec<Node>,
    all: Candidates,
    casters: Candidates,
    cast_count: usize,
}

impl Bvh {
    pub fn build(objects: &[Object]) -> Self {
        let mut bvh = Self {
            nodes: Vec::with_capacity(objects.len() * 2),
            all: Candidates::default(),
            casters: Candidates::default(),
            cast_count: 0,
        };
        for (i, o) in objects.iter().enumerate() {
            bvh.all.insert(i);
            if o.casts {
                bvh.casters.insert(i);
                bvh.cast_count += 1;
            }
        }
        if objects.len() > DIRECT {
            let boxes: Vec<_> = objects.iter().map(Bounds::of).collect();
            let mut ids: Vec<_> = (0..objects.len()).collect();
            let mut scratch = vec![boxes[0]; ids.len()];
            bvh.split(&mut ids, &boxes, &mut scratch);
        }
        bvh
    }

    fn split(&mut self, ids: &mut [usize], boxes: &[Bounds], prefix: &mut [Bounds]) {
        let n = ids.len();
        let here = self.nodes.len();
        self.nodes.push(Node {
            bounds: boxes[ids[0]],
            skip: here + 1,
            leaf: (n == 1).then_some(ids[0]),
        });
        if n == 1 {
            return;
        }

        // Surface-area heuristic across all three centroid orderings. Prefer
        // the balanced split on ties, including coincident solids.
        let mut best = (f64::INFINITY, 0, 0, 0);
        let sort = |indices: &mut [usize], k: usize| {
            let center = |i: usize| boxes[i].lo[k] + boxes[i].hi[k];
            indices.sort_unstable_by(|&a, &b| center(a).total_cmp(&center(b)).then(a.cmp(&b)));
        };
        for axis in 0..3 {
            sort(ids, axis);
            prefix[0] = boxes[ids[0]];
            for i in 1..n - 1 {
                prefix[i] = prefix[i - 1].union(boxes[ids[i]]);
            }
            let mut right = boxes[ids[n - 1]];
            for i in (1..n).rev() {
                right = right.union(boxes[ids[i]]);
                let cost = prefix[i - 1].area() * i as f64 + right.area() * (n - i) as f64;
                let key = (cost, i.abs_diff(n - i), axis, i);
                if key < best {
                    best = key;
                }
            }
        }
        let (_, _, axis, mid) = best;
        sort(ids, axis);
        let (left, right) = ids.split_at_mut(mid);
        self.split(left, boxes, prefix);
        let other = self.nodes.len();
        self.split(right, boxes, prefix);
        self.nodes[here].bounds = self.nodes[here + 1].bounds.union(self.nodes[other].bounds);
        self.nodes[here].skip = self.nodes.len();
    }

    #[inline]
    fn select(&self, include: impl Fn(Bounds) -> bool) -> Candidates {
        if self.nodes.is_empty() {
            return self.all;
        }
        let mut result = Candidates::default();
        let mut cursor = 0;
        while let Some(node) = self.nodes.get(cursor) {
            if !include(node.bounds) {
                cursor = node.skip;
                continue;
            }
            if let Some(i) = node.leaf {
                result.insert(i);
            }
            cursor += 1;
        }
        result
    }

    pub fn along(&self, ray: Ray, min: f64, max: f64) -> Candidates {
        self.near(ray, min, max, 0.)
    }
    /// Those that come within `aside` of it.
    fn near(&self, ray: Ray, min: f64, max: f64, aside: f64) -> Candidates {
        let inverse = ray.direction.recip();
        let grown = |b: Bounds| Bounds {
            lo: b.lo - aside,
            hi: b.hi + aside,
        };
        if inverse.is_finite() {
            self.select(|b| grown(b).crosses::<false>(ray.origin, inverse, min, max))
        } else {
            self.select(|b| grown(b).crosses::<true>(ray.origin, inverse, min, max))
        }
    }

    /// What casts and comes within `aside` of a ray from `min` on.
    pub fn shadows(&self, ray: Ray, min: f64, aside: f64) -> Candidates {
        if self.cast_count <= DIRECT && aside == 0. {
            return self.casters;
        }
        let mut hits = self.near(ray, min, f64::INFINITY, aside);
        for (word, casts) in hits.0.iter_mut().zip(self.casters.0) {
            *word &= casts;
        }
        hits
    }

    pub fn media_at(&self, p: V, count: usize) -> Candidates {
        if count <= DIRECT {
            return self.all;
        }
        self.select(|b| p.cmpge(b.lo).all() && p.cmple(b.hi).all())
    }
}

impl Object {
    /// Conservative [left, bottom, right, top] in vertical half-viewport
    /// units. Positive y is up. Project the eight corners of the padded world
    /// box, where extrema of a perspective ratio with positive depth occur.
    /// A box that reaches behind the eye may cover the whole viewport.
    ///
    /// For an orthographic camera the unit is the authored half height
    /// (after zoom): multiply by [`Camera::fit`]'s reciprocal for a viewport.
    pub fn projected_bounds(&self, camera: &Camera) -> [f64; 4] {
        if let Some([_, half]) = camera.ortho {
            // No perspective divide: the extrema are still at the corners.
            let b = Bounds::of(self);
            let mut out = [
                f64::INFINITY,
                f64::INFINITY,
                f64::NEG_INFINITY,
                f64::NEG_INFINITY,
            ];
            for i in 0..8 {
                let corner = V::new(
                    if i & 1 == 0 { b.lo.x } else { b.hi.x },
                    if i & 2 == 0 { b.lo.y } else { b.hi.y },
                    if i & 4 == 0 { b.lo.z } else { b.hi.z },
                ) - camera.eye;
                let (u, v) = (
                    corner.dot(camera.right) / half,
                    corner.dot(camera.up) / half,
                );
                out = [out[0].min(u), out[1].min(v), out[2].max(u), out[3].max(v)];
            }
            return out;
        }
        // Tangent slopes of a sphere in horizontal and vertical camera slices.
        // Tight coverage avoids the false positives around a curved silhouette.
        if self.shape == Shape::Sphere && self.half.x == self.half.y && self.half.x == self.half.z {
            let center = self.position - camera.eye;
            let z = center.dot(camera.forward);
            let r = self.half.x + 1e-8;
            if z > r * 1.00001 {
                let d = (z - r) * (z + r);
                let slopes = |axis| {
                    let a = center.dot(axis);
                    let h = r * (a * a + d).sqrt();
                    (
                        (a * z - h) / (d * camera.tan),
                        (a * z + h) / (d * camera.tan),
                    )
                };
                let (l, r) = slopes(camera.right);
                let (b, t) = slopes(camera.up);
                return [l, b, r, t];
            }
        }
        let b = Bounds::of(self);
        let mut left = f64::INFINITY;
        let mut right = f64::NEG_INFINITY;
        let mut bottom = f64::INFINITY;
        let mut top = f64::NEG_INFINITY;
        for x in [b.lo.x, b.hi.x] {
            for y in [b.lo.y, b.hi.y] {
                for z in [b.lo.z, b.hi.z] {
                    let p = V::new(x, y, z) - camera.eye;
                    let depth = p.dot(camera.forward);
                    if depth <= 0. {
                        return [
                            f64::NEG_INFINITY,
                            f64::NEG_INFINITY,
                            f64::INFINITY,
                            f64::INFINITY,
                        ];
                    }
                    let u = p.dot(camera.right) / (depth * camera.tan);
                    let v = p.dot(camera.up) / (depth * camera.tan);
                    left = left.min(u);
                    right = right.max(u);
                    bottom = bottom.min(v);
                    top = top.max(v);
                }
            }
        }
        [left, bottom, right, top]
    }
}

// Conservative screen-space bins for primary rays. Record horizontal and
// vertical coverage independently to keep storage and build cost linear.
pub(crate) struct Primary {
    x: Vec<Candidates>,
    y: Vec<Candidates>,
}
impl Primary {
    const ROWS: usize = 128;
    const COLS: usize = 256;
    fn bin(s: f64, bins: usize) -> usize {
        ((s * (Self::ROWS as f64 * 0.5) + bins as f64 * 0.5) as usize).min(bins - 1)
    }
    pub fn build(objects: &[Object], c: &Camera) -> Self {
        let mut x = vec![Candidates::default(); Self::COLS];
        let mut y = vec![Candidates::default(); Self::ROWS];
        for (i, o) in objects.iter().enumerate() {
            let [u0, v0, u1, v1] = o.projected_bounds(c);
            for b in &mut x[Self::bin(u0, Self::COLS)..=Self::bin(u1, Self::COLS)] {
                b.insert(i);
            }
            for b in &mut y[Self::bin(v0, Self::ROWS)..=Self::bin(v1, Self::ROWS)] {
                b.insert(i);
            }
        }
        Self { x, y }
    }
    #[inline]
    pub fn at(&self, u: f64, v: f64) -> Candidates {
        let mut hit = self.x[Self::bin(u, Self::COLS)];
        for (x, y) in hit.0.iter_mut().zip(self.y[Self::bin(v, Self::ROWS)].0) {
            *x &= y;
        }
        hit
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::scene::Scene;
    use serde_json::json;

    // Clearing the flat tree routes primary, secondary, shadow and medium
    // queries through the direct path without changing the order of tests.
    fn compare(doc: &str) {
        let fast = Scene::parse(doc).unwrap();
        let mut direct = Scene::parse(doc).unwrap();
        assert!(!direct.bvh.nodes.is_empty());
        direct.bvh.nodes.clear();
        let c = &fast.camera;
        let mut hits = 0;
        for x in -31..=31 {
            for y in -20..=20 {
                let ray = Ray {
                    origin: c.eye,
                    direction: (c.forward * (20. / c.tan)
                        + c.right * f64::from(x)
                        + c.up * f64::from(y))
                    .normalize(),
                };
                let sample = |s: &Scene| {
                    let h = s.hit(ray, c.near, c.far)?;
                    Some((h.object, h.t, s.sees(ray, Some(h), [0; 3], || [ray; 2])))
                };
                let expected = sample(&direct);
                hits += usize::from(expected.is_some());
                assert_eq!(sample(&fast), expected, "ray at ({x},{y})");
                let primary =
                    fast.primary_hit(ray, c.near, c.far, f64::from(x) / 20., f64::from(y) / 20.);
                assert_eq!(
                    primary.map(|h| (h.object, h.t)),
                    expected.map(|(i, t, _)| (i, t)),
                    "primary at ({x},{y})"
                );
            }
        }
        assert!(hits > 0);
    }

    #[test]
    fn exact_against_linear_queries_with_glass_shadows_and_affine_transforms() {
        compare(include_str!("../../../web/examples/optics/scene.json"));
        let scene = json!({
            "version":"2",
            "camera":{"position":[0,0,6]},
            "lights":[{"kind":"directional","direction":[-1,-1,-1],"castsShadow":true}],
            "materials":[{"id":"g","transmission":1,"ior":1.5,"thickness":2,
                "attenuationColor":[0.6,0.8,1],"attenuationDistance":1.5}],
            "nodes":[
                {"id":"a","primitive":{"kind":"box","depth":2},"position":[0,0,1],"material":"g","castsShadow":true},
                {"id":"b","primitive":{"kind":"box","depth":2},"position":[0,0,-1],"material":"g","castsShadow":true},
                {"id":"c","primitive":{"kind":"cylinder"},"scale":[0.5,2.4,1],"rotation":[7,35,41],"position":[-1.6,0,0],"material":"g","castsShadow":true},
                {"id":"d","primitive":{"kind":"sphere"},"scale":[2.1,1,1],"rotation":[0,44,-14],"position":[1.7,0,0],"material":"g","castsShadow":true},
                {"id":"e","primitive":{"kind":"plane","width":10,"depth":8},"position":[0,0,-3],"rotation":[90,0,0],"receivesShadow":true}
            ]
        });
        compare(&scene.to_string());
    }

    #[test]
    fn screen_index_keeps_edge_rays_and_boxes_crossing_the_eye() {
        let doc = json!({
            "version":"2",
            "camera":{"position":[0,0,0],"target":[0,0,-1],"fov":90},
            "nodes":[
                {"id":"a","primitive":{"kind":"sphere","radius":1},"position":[0,0,-2]},
                {"id":"b","primitive":{"kind":"box"},"position":[5,0,-1]},
                {"id":"c","primitive":{"kind":"cylinder"}}
            ]
        });
        let s = Scene::parse(&doc.to_string()).unwrap();
        let [l, b, r, t] = s.objects[0].projected_bounds(&s.camera);
        let tangent = 1. / 3f64.sqrt();
        assert!(l < -tangent && b < -tangent && r > tangent && t > tangent);
        assert!(r < tangent + 1e-6);
        for u in [-tangent, tangent, 5., 100.] {
            assert!(s.primary.at(u, 0.).contains(2));
            assert!(s.primary.at(u, 0.).contains(usize::from(u > 2.)));
        }
        assert!(!s.primary.at(0., 0.).contains(1));
    }

    #[test]
    fn parallel_rays_and_full_id_budget_preserve_hits_and_prune_neighbours() {
        let nodes: Vec<_> = (0..256)
            .map(|i| {
                json!({
                    "id":format!("n-{i:03}"),"primitive":{"kind":"box"},
                    "position":[i*2,0,0],"castsShadow":true
                })
            })
            .collect();
        let s = Scene::parse(&json!({"version":"2","nodes":nodes}).to_string()).unwrap();
        for i in 0..256 {
            // Grazes a face with a signed-zero direction along that axis.
            let ray = Ray {
                origin: V::new(i as f64 * 2. + 0.5, 0., 6.),
                direction: V::new(-0., 0., -1.),
            };
            assert_eq!(s.bvh.along(ray, 0., 10.).indices().collect::<Vec<_>>(), [i]);
            assert_eq!(s.hit(ray, 0., 10.).unwrap().object, i);
            assert_eq!(
                s.bvh.shadows(ray, 0., 0.).indices().collect::<Vec<_>>(),
                [i]
            );
            assert!(s.bvh.along(ray, 0., 5.).indices().next().is_none());
        }
    }

    #[test]
    fn coincident_solids_keep_lexical_ownership() {
        let nodes: Vec<_> = ["k", "x", "a", "b", "z"]
            .into_iter()
            .map(|id| {
                json!({
                    "id":id,"primitive":{"kind":"sphere"}
                })
            })
            .collect();
        let s = Scene::parse(&json!({"version":"2","nodes":nodes}).to_string()).unwrap();
        let hit = s
            .hit(
                Ray {
                    origin: V::Z * 5.,
                    direction: -V::Z,
                },
                0.,
                10.,
            )
            .unwrap();
        assert_eq!(s.objects[hit.object].name, "a");
    }
}
