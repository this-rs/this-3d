//! Primary, shadow, reflected and transmitted rays in world metres, against
//! analytic solids and triangle meshes.
use crate::caustics::Beams;
use crate::facets::{Way, facet};
use crate::interface::{Coat, Interface};
use crate::scene::{Candidates, Layers, Light, Object, Patch, Scene, Seen, Shape, Surface};
use crate::shade::{PLACES, Shade};
use glam::DVec3 as V;

pub(crate) const BIAS: f64 = 1e-8;
/// Faces that light is followed from, one after the other: that of a clear
/// body, and twelve more, for past the critical angle it turns all of it back
/// from side to side. A mirror counts for two.
const BOUNCES: usize = 13;
/// Proportions of an arrow: radius of the head over that of the shaft, and
/// height of the base of the head, in half lengths above the centre.
pub(crate) const HEAD: f64 = 2.6;
pub(crate) const NECK: f64 = 0.34;

/// How far light has come already, from the eye, and how much of that is along the axis of the camera.
#[derive(Clone, Copy)]
struct Trip {
    far: f64,
    slant: f64,
    /// Whether it still goes the way that it was sent.
    straight: bool,
}
#[derive(Clone, Copy)]
pub(crate) struct Ray {
    pub origin: V,
    pub direction: V,
}
#[derive(Clone, Copy)]
pub(crate) struct Hit {
    pub object: usize,
    pub t: f64,
    pub point: V,
    /// Geometric normal: decides the side, the offsets and the media.
    outward: V,
    /// Interpolated normal of a mesh, on the side of `outward`. Equal to it
    /// for an analytic solid.
    shading: V,
    patch: Patch,
}
impl Hit {
    #[cfg(all(feature = "spectral", test))]
    pub(crate) fn test_leaf(&self) -> u32 {
        self.patch.0
    }
    #[cfg(all(test, feature = "spectral"))]
    pub(crate) fn geometric_normal(self) -> V {
        self.outward
    }

    fn contact(&self) -> Contact {
        Contact {
            t: self.t,
            outward: self.outward,
            shading: self.shading,
            patch: self.patch,
        }
    }
}

/// Scene-local handle: phase admission binds object index to the sole shared
/// pyramid. Texture identity is rechecked on selection; a stale plan cannot
/// silently send a mip-covered hit through ordinary level zero.
pub(crate) struct PrimaryMipBindings<'a> {
    mip: &'a crate::texture::mipmap::MipPyramid,
    by_object: Vec<bool>,
}
impl<'a> PrimaryMipBindings<'a> {
    pub(crate) fn select(
        &self,
        scene: &Scene,
        h: Hit,
    ) -> Result<Option<&'a crate::texture::mipmap::MipPyramid>, String> {
        let expected = *self
            .by_object
            .get(h.object)
            .ok_or("CPU mip object binding missing")?;
        let object = scene
            .objects
            .get(h.object)
            .ok_or("CPU mip object missing")?;
        let skin = object
            .surface
            .skin
            .and_then(|k| scene.skins.get(usize::from(k)));
        let matched = skin
            .and_then(|s| s.base.as_ref())
            .is_some_and(|t| self.mip.is_base(t));
        if matched != expected || (!expected && object.surface.skin.is_some()) {
            return Err("CPU mip object binding identity mismatch".into());
        }
        Ok(expected.then_some(self.mip))
    }
}
/// One surface crossing: parameter, geometric normal, shading normal, and where it is on a mesh.
#[derive(Clone, Copy)]
pub(crate) struct Contact {
    pub t: f64,
    pub outward: V,
    pub shading: V,
    pub patch: Patch,
}

// Transform the parametric ray without renormalizing it. The parameter stays
// in world metres even when nonuniform scale turns a sphere into an ellipsoid.
impl Object {
    #[inline(always)]
    pub(crate) fn contains(&self, point: V) -> bool {
        let p = self.local(point);
        match self.shape {
            Shape::Sphere => p.length_squared() < 1.,
            Shape::Cylinder => p.y.abs() < 1. && p.x * p.x + p.z * p.z < 1.,
            Shape::Capsule(cap) => {
                let y = ((p.y.abs() - (1. - cap)) / cap).max(0.);
                p.x * p.x + y * y + p.z * p.z < 1.
            }
            Shape::Arrow => {
                let radius = if p.y < NECK {
                    HEAD.recip()
                } else {
                    (1. - p.y) / (1. - NECK)
                };
                p.y.abs() < 1. && p.x * p.x + p.z * p.z < radius * radius
            }
            Shape::Box => p.abs().max_element() < 1.,
            Shape::Plane => false,
            Shape::Mesh => self.mesh.as_ref().is_some_and(|m| m.contains(p)),
        }
    }

    /// Whether an opaque blocker stops the ray after `min`. A mesh stops at
    /// its first triangle instead of looking for the nearest one.
    #[inline(always)]
    fn occludes(&self, ray: Ray, min: f64, max: f64) -> bool {
        match (self.shape, &self.mesh) {
            (Shape::Mesh, Some(mesh)) => mesh
                .hit(
                    self.local(ray.origin),
                    self.to_local(ray.direction),
                    min,
                    max,
                    !self.surface.two_sided,
                    true,
                )
                .is_some(),
            _ => self.intersect(ray, min, max).is_some(),
        }
    }

    #[inline(always)]
    pub(crate) fn intersect(&self, ray: Ray, min: f64, max: f64) -> Option<Contact> {
        let o = self.local(ray.origin);
        let d = self.to_local(ray.direction);
        let inside = |t: f64| t >= min && t < max;
        let (t, normal) = match self.shape {
            Shape::Mesh => {
                // A single-sided opaque mesh shows front faces only, decided
                // per triangle so a culled face never hides the one behind it.
                let glass = self.surface.transmit > 0.;
                let cull = !glass && !self.surface.two_sided;
                let h = self.mesh.as_ref()?.hit(o, d, min, max, cull, false)?;
                let outward = self.rotate((h.normal / self.half).try_normalize()?);
                if glass && ray.direction.dot(outward).abs() <= 1e-12 {
                    return None;
                }
                let shading = (h.shading / self.half)
                    .try_normalize()
                    .map(|s| self.rotate(s))
                    .map_or(outward, |s| match s.dot(outward) {
                        side if side > 0. => s,
                        side if side < 0. => -s,
                        _ => outward,
                    });
                return Some(Contact {
                    t: h.t,
                    outward,
                    shading,
                    patch: h.patch,
                });
            }
            Shape::Plane => {
                if d.y == 0. || (d.y > 0. && !self.surface.two_sided) {
                    return None;
                }
                let t = -o.y / d.y;
                if !inside(t) || (o.x + t * d.x).abs() > 1. || (o.z + t * d.z).abs() > 1. {
                    return None;
                }
                (t, V::Y)
            }
            Shape::Sphere => {
                let [a, b] = roots(o, d)?;
                let t = if inside(a) {
                    a
                } else if inside(b) {
                    b
                } else {
                    return None;
                };
                (t, o + d * t)
            }
            Shape::Box => {
                let (mut enter, mut exit) = (f64::NEG_INFINITY, f64::INFINITY);
                let (mut near_axis, mut far_axis) = (0, 0);
                for k in 0..3 {
                    if d[k] == 0. {
                        if o[k].abs() > 1. {
                            return None;
                        }
                        continue;
                    }
                    let a = (-1. - o[k]) / d[k];
                    let b = (1. - o[k]) / d[k];
                    if a.min(b) > enter {
                        enter = a.min(b);
                        near_axis = k;
                    }
                    if a.max(b) < exit {
                        exit = a.max(b);
                        far_axis = k;
                    }
                    if enter > exit || enter >= max || exit < min {
                        return None;
                    }
                }
                let mut n = V::ZERO;
                if inside(enter) {
                    n[near_axis] = -d[near_axis].signum();
                    (enter, n)
                } else if inside(exit) {
                    n[far_axis] = d[far_axis].signum();
                    (exit, n)
                } else {
                    return None;
                }
            }
            Shape::Cylinder => {
                let mut best = None;
                if d.y != 0. {
                    for sign in [-1., 1.] {
                        let t = (sign - o.y) / d.y;
                        let p = o + t * d;
                        if inside(t)
                            && p.x * p.x + p.z * p.z <= 1.
                            && best.is_none_or(|(u, _)| t < u)
                        {
                            best = Some((t, V::Y * sign));
                        }
                    }
                }
                if let Some(pair) = roots(o.with_y(0.), d.with_y(0.)) {
                    for t in pair {
                        let p = o + t * d;
                        if inside(t) && p.y.abs() <= 1. && best.is_none_or(|(u, _)| t < u) {
                            best = Some((t, p.with_y(0.)));
                        }
                    }
                }
                best?
            }
            Shape::Capsule(cap) => {
                let [enter, leave] = capsule(o, d, cap)?;
                if inside(enter.0) {
                    enter
                } else if inside(leave.0) {
                    leave
                } else {
                    return None;
                }
            }
            Shape::Arrow => {
                // Not convex: the back of the shaft must not hide the head
                // in front of it. Single-sided, only entries are seen.
                let both = self.surface.transmit > 0. || self.surface.two_sided;
                arrow(o, d)
                    .into_iter()
                    .flatten()
                    .flat_map(|[enter, leave]| [Some(enter), both.then_some(leave)])
                    .flatten()
                    .filter(|&(t, _)| inside(t))
                    .min_by(|a, b| a.0.total_cmp(&b.0))?
            }
        };
        let outward = self.rotate((normal / self.half).try_normalize()?);
        let angle = ray.direction.dot(outward);
        if self.surface.transmit > 0. {
            // Grazing contact with no interior chord is not an interface.
            if angle.abs() <= 1e-12 {
                return None;
            }
        } else if !self.surface.two_sided && angle >= 0. {
            return None;
        }
        Some(Contact {
            t,
            outward,
            shading: outward,
            patch: (0, [0.; 3]),
        })
    }
}

fn roots(o: V, d: V) -> Option<[f64; 2]> {
    let a = d.length_squared();
    if a == 0. {
        return None;
    }
    // Use the closest point to keep small, distant spheres well conditioned.
    let center = -o.dot(d) / a;
    let chord = 1. - (o + center * d).length_squared();
    if chord < 0. {
        return None;
    }
    let dt = (chord / a).sqrt();
    Some([center - dt, center + dt])
}

/// Where a line enters and leaves a convex solid of the unit frame: the
/// parameter and the outward normal at each end.
type Chord = [(f64, V); 2];
const ENDLESS: Chord = [(f64::NEG_INFINITY, V::ZERO), (f64::INFINITY, V::ZERO)];

/// Chord of the unbounded cylinder of radius 1 about Y.
fn tube(o: V, d: V) -> Option<Chord> {
    let (o, d) = (o.with_y(0.), d.with_y(0.));
    if d == V::ZERO {
        return (o.length_squared() <= 1.).then_some(ENDLESS);
    }
    Some(roots(o, d)?.map(|t| (t, o + t * d)))
}

/// A capsule whose caps are `cap` high in the unit frame. Each end of the
/// chord of the tube is either on the straight part or replaced by the end
/// on the cap of that side: one choice per end, so no ray slips through the
/// seam between the two surfaces.
fn capsule(o: V, d: V, cap: f64) -> Option<Chord> {
    let core = 1. - cap;
    let mut ends = tube(o, d)?;
    for (k, end) in ends.iter_mut().enumerate() {
        let y = o.y + end.0 * d.y;
        if y.abs() <= core {
            continue;
        }
        let o = V::new(o.x, (o.y - core.copysign(y)) / cap, o.z);
        let d = V::new(d.x, d.y / cap, d.z);
        let t = roots(o, d)?[k];
        let p = o + t * d;
        *end = (t, V::new(p.x, p.y / cap, p.z));
    }
    Some(ends)
}

/// The chords of the shaft and of the head of an arrow. The disc they share
/// is not a surface: a line that leaves the shaft upwards or enters it
/// downwards has a single chord.
fn arrow(o: V, d: V) -> [Option<Chord>; 2] {
    let slab = |low: f64, high: f64| {
        if d.y == 0. {
            return (low <= o.y && o.y < high).then_some(ENDLESS);
        }
        let ends = [((low - o.y) / d.y, -V::Y), ((high - o.y) / d.y, V::Y)];
        Some(if d.y > 0. { ends } else { [ends[1], ends[0]] })
    };
    let common = |a: Option<Chord>, b: Option<Chord>| {
        let ([a, b], [c, d]) = (a?, b?);
        let (enter, leave) = (if c.0 > a.0 { c } else { a }, if d.0 < b.0 { d } else { b });
        (enter.0 < leave.0).then_some([enter, leave])
    };
    let wide = V::new(HEAD, 1., HEAD);
    let shaft = common(slab(-1., NECK), tube(o * wide, d * wide));
    let head = common(slab(NECK, 1.), cone(o, d));
    match (shaft, head) {
        (Some([tail, neck]), Some([base, tip])) if neck.1.y > 0. && base.1.y < 0. => {
            [Some([tail, tip]), None]
        }
        (Some([neck, tail]), Some([tip, base])) if neck.1.y > 0. && base.1.y < 0. => {
            [Some([tip, tail]), None]
        }
        apart => apart.into(),
    }
}

/// Chord of the cone below its apex (0, 1, 0), of radius 1 at `NECK`.
fn cone(o: V, d: V) -> Option<Chord> {
    let slope = (1. - NECK).recip();
    // From the closest point to the centre, as in `roots`.
    let shift = -o.dot(d) / d.length_squared();
    let o = o + shift * d;
    let (radius, change) = (slope * (1. - o.y), -slope * d.y);
    let a = d.x * d.x + d.z * d.z - change * change;
    let b = o.x * d.x + o.z * d.z - radius * change;
    let c = o.x * o.x + o.z * o.z - radius * radius;
    if a == 0. && b == 0. {
        return None;
    }
    // A line steeper than the cone always meets it: only rounding at the
    // apex can say otherwise.
    let square = b * b - a * c;
    if square < 0. && a > 0. {
        return None;
    }
    let q = -(b + square.max(0.).sqrt().copysign(b));
    let end = |t: f64| {
        (t + shift, {
            let p = o + t * d;
            V::new(p.x, slope * slope * (1. - p.y), p.z)
        })
    };
    let (first, second) = if a == 0. {
        (c / q, c / q)
    } else {
        let (u, v) = (q / a, if q == 0. { 0. } else { c / q });
        (u.min(v), u.max(v))
    };
    if a > 0. {
        return Some([end(first), end(second)]);
    }
    // One crossing below the apex, one on the mirrored cone above it.
    Some(if d.y > 0. {
        [ENDLESS[0], end(first)]
    } else {
        [end(second), ENDLESS[1]]
    })
}

/// Unpolarized power reflectance and transmission direction at a smooth
/// interface. The normal points into the incident medium. Internal units
/// are normalized directions, with the index of the exterior set to 1.
pub(crate) fn dielectric(i: V, normal: V, from: f64, to: f64) -> (f64, Option<V>) {
    if from == to {
        return (0., Some(i));
    }
    let cos_i = (-i.dot(normal)).clamp(0., 1.);
    let eta = from / to;
    let cos_t2 = 1. - eta * eta * (1. - cos_i * cos_i);
    if cos_t2 <= 0. {
        return (1., None);
    }
    let cos_t = cos_t2.sqrt();
    let rs = (from * cos_i - to * cos_t) / (from * cos_i + to * cos_t);
    let rp = (to * cos_i - from * cos_t) / (to * cos_i + from * cos_t);
    let refracted = (eta * i + (eta * cos_i - cos_t) * normal).normalize();
    ((rs * rs + rp * rp) * 0.5, Some(refracted))
}

/// Where a facet of normal `n` sends a ray back, always away from its face.
fn mirror(d: V, n: V, face: V) -> V {
    let back = d - 2. * d.dot(n) * n;
    if back.dot(face) > 0. {
        back
    } else {
        d - 2. * d.dot(face) * face
    }
}

impl Scene {
    pub fn hit(&self, ray: Ray, min: f64, max: f64) -> Option<Hit> {
        self.closest(ray, min, max, self.bvh.along(ray, min, max))
    }

    /// The caller supplies its original sample coordinates in vertical
    /// half-viewport units. Secondary rays still traverse the world BVH.
    pub fn primary_hit(&self, ray: Ray, min: f64, max: f64, u: f64, v: f64) -> Option<Hit> {
        self.closest(ray, min, max, self.primary.at(u, v))
    }

    /// The first surface of an object that a ray meets, past the holes that its texture leaves.
    #[inline]
    fn meets(&self, object: &Object, ray: Ray, mut min: f64, max: f64) -> Option<Contact> {
        let mut met = object.intersect(ray, min, max)?;
        let Some(skin) = object.surface.skin.map(|k| &self.skins[usize::from(k)]) else {
            return Some(met);
        };
        while skin.holed()
            && skin
                .seen(
                    object,
                    &met,
                    ray.origin + ray.direction * met.t,
                    ray.direction,
                )
                .is_none()
        {
            min = met.t + BIAS;
            met = object.intersect(ray, min, max)?;
        }
        Some(met)
    }
    /// Whether what an object shows depends on those around it: it mirrors them, or lets them through.
    pub(crate) fn relies(&self, object: usize) -> bool {
        let m = &self.objects[object].surface;
        let fades = m.skin.is_some_and(|k| self.skins[usize::from(k)].fades());
        m.transmit > 0. || m.metal > 0. || m.opacity < 1. || fades
    }
    /// What is seen of an object where a ray meets it, when it has a skin.
    fn seen(&self, h: &Hit, d: V) -> Option<Seen> {
        let object = &self.objects[h.object];
        let skin = &self.skins[usize::from(object.surface.skin?)];
        skin.seen(object, &h.contact(), h.point, d)
    }
    /// UV change of each native neighbouring ray on this exact primary mesh
    /// triangle, extended only as a local differential across its edge.
    /// No hit/UV from a different owner. This is not a coverage calculation.
    pub(crate) fn primary_uv_footprint(
        &self,
        h: Hit,
        neighbours: [Ray; 2],
    ) -> Result<[glam::DVec2; 2], String> {
        let object = &self.objects[h.object];
        if !matches!(object.shape, Shape::Mesh) {
            return Err("mipmap footprint requires a mesh chart".into());
        }
        let chart = object
            .chart(&h.contact(), h.point)
            .ok_or("mipmap footprint requires UV coordinates")?;
        let lengths = chart.du.length() * chart.dv.length();
        let rank = chart.du.cross(chart.dv).length();
        if !chart.uv.is_finite()
            || !lengths.is_finite()
            || !rank.is_finite()
            || lengths <= 0.
            || rank <= 1e-12 * lengths
        {
            return Err("mipmap footprint requires a nondegenerate UV chart".into());
        }
        let mut delta = [glam::DVec2::ZERO; 2];
        for (out, ray) in delta.iter_mut().zip(neighbours) {
            // Perspective neighbours are not normalized by Scene::beside.
            let scale = ray.direction.length() * h.outward.length();
            let denom = ray.direction.dot(h.outward);
            if !scale.is_finite()
                || scale <= 0.
                || !denom.is_finite()
                || denom.abs() <= 1e-10 * scale
            {
                return Err("mipmap footprint neighbour is grazing".into());
            }
            let t = (h.point - ray.origin).dot(h.outward) / denom;
            if !t.is_finite() || t <= 0. {
                return Err("mipmap footprint has no forward plane intersection".into());
            }
            let change = ray.origin + ray.direction * t - h.point;
            *out = glam::DVec2::new(chart.du.dot(change), chart.dv.dot(change));
            if !out.is_finite() {
                return Err("mipmap footprint is nonfinite".into());
            }
        }
        Ok(delta)
    }
    /// One opaque base mip source may be referenced by multiple visible nodes.
    /// Additional ordinary untextured matte meshes/primitives are allowed.
    /// No secondary colour ray can reach a mip texture without a differential.
    pub(crate) fn admit_primary_mip<'a>(
        &self,
        mip: &'a crate::texture::mipmap::MipPyramid,
    ) -> Result<PrimaryMipBindings<'a>, String> {
        if self.objects.is_empty()
            || self.objects.len() > crate::scene::MAX_OBJECTS
            || !self.effects.is_empty()
            || self.post.draws()
            || !self.unrendered.is_empty()
        {
            return Err(
                "CPU mip profile requires bounded geometry and no effects/unrendered fields".into(),
            );
        }
        let mut by_object = Vec::new();
        by_object
            .try_reserve_exact(self.objects.len())
            .map_err(|_| "CPU mip binding allocation failed")?;
        let mut used = false;
        for object in &self.objects {
            let m = &object.surface;
            if m.metal != 0. || m.transmit != 0. || m.opacity != 1. {
                return Err("CPU mip profile requires only opaque matte objects".into());
            }
            if m.skin.is_none() && !m.textured && !m.triplanar && !m.vertex_colors {
                by_object.push(false);
                continue;
            }
            let skin = m
                .skin
                .and_then(|k| self.skins.get(usize::from(k)))
                .ok_or("CPU mip profile ordinary objects must be untextured")?;
            if !matches!(object.shape, Shape::Mesh)
                || !skin.base.as_ref().is_some_and(|t| mip.is_base(t))
                || skin.fades()
                || skin.holed()
                || skin.triplanar.is_some()
                || skin.emissive.is_some()
                || skin.roughness.is_some()
                || skin.metallic.is_some()
                || skin.relief.is_some()
                || skin.layers != Layers::NONE
            {
                return Err(
                    "CPU mip profile requires untextured matte or its exact baseColor alone".into(),
                );
            }
            by_object.push(true);
            used = true;
        }
        if !used {
            return Err("CPU mip scene does not reference its prepared texture".into());
        }
        Ok(PrimaryMipBindings { mip, by_object })
    }

    /// Sample actual authored UV and the checked native per-sample footprint.
    /// Failure is distinct from a hole or ordinary material with no skin.
    pub(crate) fn primary_mip_seen(
        &self,
        h: Hit,
        d: V,
        neighbours: [Ray; 2],
        mip: &crate::texture::mipmap::MipPyramid,
    ) -> Result<Seen, String> {
        let object = &self.objects[h.object];
        let contact = h.contact();
        let skin = object
            .surface
            .skin
            .and_then(|k| self.skins.get(usize::from(k)))
            .ok_or("CPU mip primary lacks prepared material")?;
        if !skin.base.as_ref().is_some_and(|t| mip.is_base(t)) {
            return Err("CPU mip primary texture identity mismatch".into());
        }
        let chart = object
            .chart(&contact, h.point)
            .ok_or("CPU mip primary has no UV")?;
        let delta = self.primary_uv_footprint(h, neighbours)?;
        let base = mip
            .sample_uv(chart.uv, delta)
            .ok_or("CPU mip primary footprint invalid")?;
        skin.seen_with_base(object, &contact, h.point, d, Some(base))
            .ok_or_else(|| "CPU mip primary surface could not be sampled".into())
    }

    /// What a curved surface turns by from a pixel to those beside it, along the axes of the view: the most of it. A page
    /// makes a surface rougher by that, so that a highlight narrower than a pixel does not come and go.
    fn bend(&self, h: &Hit, beside: impl FnOnce() -> [Ray; 2]) -> f64 {
        let (object, c) = (&self.objects[h.object], h.contact());
        if !object.bent(&c) {
            return 0.;
        }
        let axes = [self.camera.right, self.camera.up, self.camera.forward];
        beside()
            .iter()
            .filter_map(|ray| {
                let falls = ray.direction.dot(h.outward);
                let far = (h.point - ray.origin).dot(h.outward) / falls;
                let turned = object.bends(&c, ray.origin + ray.direction * far)? - h.shading;
                Some(
                    axes.iter()
                        .fold(0f64, |most, a| most.max(turned.dot(*a).abs())),
                )
            })
            .filter(|turned| turned.is_finite())
            .fold(0., f64::max)
    }

    fn closest(&self, ray: Ray, min: f64, mut max: f64, candidates: Candidates) -> Option<Hit> {
        let mut nearest: Option<Hit> = None;
        candidates.visit(|index| {
            let obj = &self.objects[index];
            // At a shared glass face, prefer the destination's entry surface.
            // This assigns its tint once, regardless of lexical object order.
            let shared = obj.surface.transmit > 0.
                && nearest.is_some_and(|h| {
                    self.objects[h.object].surface.transmit > 0.
                        && h.outward.dot(ray.direction) > 0.
                });
            let limit = if shared { max.next_up() } else { max };
            if let Some(c) = self.meets(obj, ray, min, limit) {
                if c.t == max && c.outward.dot(ray.direction) >= 0. {
                    return;
                }
                max = c.t;
                nearest = Some(Hit {
                    object: index,
                    t: c.t,
                    point: ray.origin + ray.direction * c.t,
                    outward: c.outward,
                    shading: c.shading,
                    patch: c.patch,
                });
            }
        });
        nearest
    }

    #[inline(always)]
    fn medium(&self, point: V) -> Option<&Surface> {
        match self.media.as_slice() {
            [] => return None,
            [only] => {
                let single = &self.objects[*only];
                return single.contains(point).then_some(&single.surface);
            }
            _ => {}
        }
        let candidates = self.bvh.media_at(point, self.media.len());
        self.media
            .iter()
            .filter(|&&i| candidates.contains(i))
            .map(|&i| &self.objects[i])
            .find(|o| o.contains(point))
            .map(|o| &o.surface)
    }

    fn occludes(&self, object: &Object, ray: Ray, min: f64, max: f64) -> bool {
        let holed = object
            .surface
            .skin
            .is_some_and(|k| self.skins[usize::from(k)].holed());
        if holed {
            self.meets(object, ray, min, max).is_some()
        } else {
            object.occludes(ray, min, max)
        }
    }

    /// What is left of a light that comes to the start of a ray from that far, past those of the objects `among` which it meets.
    fn visibility(&self, ray: Ray, far: f64, among: Candidates) -> V {
        // Straight shadow rays approximate transmissive blockers, for a lamp whose light is not followed through them.
        let mut factor = V::ONE;
        for index in among.indices() {
            let object = &self.objects[index];
            let m = &object.surface;
            if m.transmit == 0. {
                if self.occludes(object, ray, BIAS, far) {
                    return V::ZERO;
                }
                continue;
            }
            let Some(Contact {
                t: first,
                outward: n,
                ..
            }) = object.intersect(ray, BIAS, far)
            else {
                continue;
            };
            // The reverse line's first hit is the forward line's far end.
            let distance = if n.dot(ray.direction) > 0. {
                first
            } else {
                let reverse = Ray {
                    direction: -ray.direction,
                    ..ray
                };
                let back = object.intersect(reverse, f64::NEG_INFINITY, -first);
                let Some(back) = back else {
                    continue;
                };
                -back.t - first
            };
            factor *= m.color * m.transmit * (-distance * m.absorption).exp();
        }
        factor
    }

    /// Whether something opaque that casts stands within `far` of `p`, that way.
    pub(crate) fn hidden(&self, p: V, direction: V, far: f64) -> bool {
        let ray = Ray {
            origin: p,
            direction,
        };
        self.bvh.shadows(ray, BIAS, 0.).indices().any(|index| {
            let object = &self.objects[index];
            object.surface.transmit == 0. && self.meets(object, ray, BIAS, far).is_some()
        })
    }

    /// What of the light of the lamp that casts shadows gets to a point of a face, straight or through clear bodies.
    fn lit(&self, shade: &Shade, ray: Ray, face: V) -> V {
        let from = |origin: V, among: Option<Candidates>| {
            let ray = Ray { origin, ..ray };
            shade.reach(origin).map_or(V::ONE, |far| {
                let among = among.unwrap_or_else(|| self.bvh.shadows(ray, BIAS, 0.));
                self.visibility(ray, far, among)
            })
        };
        if shade.wide == 0. {
            return from(ray.origin, None);
        }
        // Where nothing is as near to the way of the light as the edge is wide, all of it comes.
        let slope = shade.slope(face);
        let under = shade.wide * slope[0].hypot(slope[1]);
        let among = self.bvh.shadows(ray, -under, shade.wide);
        if among.none() {
            return V::ONE;
        }
        let places = shade.places(ray.origin, slope);
        places.map(|place| from(place, Some(among))).sum::<V>() / PLACES as f64
    }

    /// The light of the lamp that casts shadows on a face of normal `n`, for
    /// each unit it sends: straight, through clear bodies, or bent by them.
    fn arrives(&self, shade: &Shade, ray: Ray, face: V, n: V, beams: bool) -> V {
        let cos = n.dot(ray.direction);
        if !beams {
            return self.lit(shade, ray, face) * cos;
        }
        let beams = self
            .beams
            .get_or_init(|| Beams::cast(self, ray.direction, self.beams_across));
        let straight =
            if beams.shades(self, ray) || self.hidden(ray.origin, ray.direction, f64::INFINITY) {
                0.
            } else {
                cos
            };
        beams.bring(self, ray.origin, n) + straight
    }

    /// Quadrature on the emitting rectangle rather than the receiving
    /// hemisphere. World-area Jacobian: dOmega = cos(emitter)/r² dArea.
    /// Only the admitted explicit list is integrated, never also the
    /// hemisphere integral. Each selected surface gets N equal-area cells.
    fn emissive_area(
        &self,
        h: Hit,
        shading: V,
        face: V,
        interface: &Interface,
        emitters: &[usize],
    ) -> V {
        self.emissive_area_with(h, shading, face, emitters, |direction| {
            interface.reflect(direction)
        })
    }

    fn emissive_area_with(
        &self,
        h: Hit,
        shading: V,
        face: V,
        emitters: &[usize],
        reflect: impl Fn(V) -> V,
    ) -> V {
        let mut sum = V::ZERO;
        self.emissive_area_samples(
            h,
            shading,
            face,
            emitters,
            |_, direction, emission, weight| {
                sum += reflect(direction) * emission * weight;
            },
        );
        sum
    }

    fn emissive_area_samples(
        &self,
        h: Hit,
        shading: V,
        face: V,
        emitters: &[usize],
        mut sample: impl FnMut(usize, V, V, f64),
    ) {
        let samples = self.direct_emissive_samples;
        let nx = 1u32 << samples.ilog2().div_ceil(2);
        let ny = samples / nx;
        let origin = h.point + face * BIAS;
        for (slot, &idx) in emitters.iter().enumerate() {
            // A plane cannot illuminate another point on itself.
            if idx == h.object {
                continue;
            }
            let emitter = &self.objects[idx];
            let outward = emitter.rotate(V::Y);
            let area = 4. * emitter.half.x * emitter.half.z;
            let cell = area / f64::from(samples);
            for row in 0..ny {
                let v = 2. * (f64::from(row) + 0.5) / f64::from(ny) - 1.;
                for col in 0..nx {
                    let u = 2. * (f64::from(col) + 0.5) / f64::from(nx) - 1.;
                    let point = emitter.world(V::new(u, 0., v));
                    let to = point - h.point;
                    let r2 = to.length_squared();
                    if r2 <= (2. * BIAS).powi(2) {
                        continue;
                    }
                    let direction = to / r2.sqrt();
                    let cos_receiver = shading.dot(direction);
                    let cos_emitter = -outward.dot(direction);
                    let cos_emitter = if emitter.surface.two_sided {
                        cos_emitter.abs()
                    } else {
                        cos_emitter
                    };
                    if face.dot(direction) <= 0. || cos_receiver <= 0. || cos_emitter <= 0. {
                        continue;
                    }
                    // Aim the visibility ray from its biased origin at the
                    // same surface point. The physical direction / Jacobian
                    // above are still from the actual receiving point.
                    let Some(visibility) = (point - origin).try_normalize() else {
                        continue;
                    };
                    let ray = Ray {
                        origin,
                        direction: visibility,
                    };
                    let Some(first) = self.hit(ray, BIAS, f64::INFINITY) else {
                        continue;
                    };
                    if first.object != idx {
                        continue;
                    }
                    let seen = self.seen(&first, visibility);
                    let emission = seen
                        .as_ref()
                        .map_or(emitter.surface.emission, |seen| seen.surface.emission);
                    sample(
                        slot,
                        direction,
                        emission,
                        cell * cos_receiver * cos_emitter / r2,
                    );
                }
            }
        }
    }

    #[cfg(feature = "spectral")]
    fn spectral_lambertian(&self, h: Hit, normal: V, emitters: &[usize], rho: f64) -> V {
        use crate::spectral::image::AreaKey;
        let key = AreaKey::new(h.object, h.point, normal);
        // Geometric weights depend only on this exact hit, the fixed scene
        // geometry and source rectangles; no spectrum, tint or radiance.
        let compute = || {
            let mut weights = vec![0.; emitters.len()];
            self.emissive_area_samples(h, normal, normal, emitters, |slot, _, _, weight| {
                weights[slot] += weight;
            });
            weights
        };
        let weights = self
            .spectral_area_cache
            .as_ref()
            .map_or_else(compute, |cache| cache.weights(key, compute));
        weights
            .into_iter()
            .zip(emitters)
            .map(|(weight, &idx)| self.objects[idx].surface.emission * weight)
            .sum::<V>()
            * (rho / std::f64::consts::PI)
    }

    /// One directional integral of actual first-surface emitted radiance,
    /// using the same BRDF as the analytic lights. Cosine-weighted sampling
    /// cancels cos(theta)/pi, not the BRDF itself.
    fn emissive_direct(&self, h: Hit, shading: V, face: V, interface: &Interface) -> V {
        let samples = self.direct_emissive_samples;
        let axis = if shading.x.abs() < 0.9 { V::X } else { V::Y };
        let tangent = (axis - shading * shading.dot(axis)).normalize();
        let bitangent = shading.cross(tangent);
        let origin = h.point + face * BIAS;
        let mut sum = V::ZERO;
        for i in 0..samples {
            let u = (f64::from(i) + 0.5) / f64::from(samples);
            let phi = std::f64::consts::TAU * f64::from(i.reverse_bits()) / 4_294_967_296.;
            let direction = tangent * (u.sqrt() * phi.cos())
                + bitangent * (u.sqrt() * phi.sin())
                + shading * (1. - u).sqrt();
            // The shading hemisphere may lean below the geometric polygon.
            // That sample contributes zero, without conditional renormalization.
            if direction.dot(face) <= 0. {
                continue;
            }
            let ray = Ray { origin, direction };
            if let Some(first) = self.hit(ray, BIAS, f64::INFINITY) {
                let base = &self.objects[first.object].surface;
                if !base.two_sided && direction.dot(first.outward) >= 0. {
                    continue;
                }
                // Opaque-only admission guarantees no alpha-layer fallback.
                // Texture emission uses the same scene/material lookup as shade.
                let seen = self.seen(&first, direction);
                let emission = seen
                    .as_ref()
                    .map_or(base.emission, |seen| seen.surface.emission);
                sum += interface.reflect(direction) * emission;
            }
        }
        sum * (std::f64::consts::PI / f64::from(samples))
    }

    /// `n` shades, `smooth` does without the relief, and `face` is the
    /// geometric normal on the same side, from which shadow rays leave. The
    /// light that a coat sends comes apart.
    fn direct(
        &self,
        h: Hit,
        m: &Surface,
        layers: &Layers,
        [n, smooth, face]: [V; 3],
        view: V,
        bend: f64,
    ) -> (V, V) {
        let object = &self.objects[h.object];
        let inside = m.transmit > 0. && view.dot(h.outward) < 0.;
        let interface = Interface::seen(m, layers, n, view, inside, bend);
        let coat = layers.coat.map(|coat| Coat::new(coat, smooth, view, bend));
        let (mut sum, mut over) = (V::ZERO, V::ZERO);
        for light in &self.lights {
            let mut gathers = false;
            let (l, power, shade) = match *light {
                Light::Ambient(power) => {
                    sum += power * interface.ambient;
                    continue;
                }
                Light::Directional {
                    toward,
                    power,
                    shade,
                    caustics,
                } => {
                    gathers = caustics;
                    (toward, power, shade)
                }
                Light::Point {
                    position,
                    power,
                    distance,
                    decay,
                } => {
                    let to = position - h.point;
                    let len = to.length();
                    if len < BIAS || (distance > 0. && len >= distance) {
                        continue;
                    }
                    let cutoff = if distance > 0. {
                        (1. - (len / distance).powi(4)).powi(2)
                    } else {
                        1.
                    };
                    (to / len, power * (cutoff / len.powf(decay).max(0.01)), None)
                }
                Light::Spot {
                    position,
                    axis,
                    power,
                    distance,
                    decay,
                    cone,
                    inner,
                } => {
                    let to = position - h.point;
                    let len = to.length();
                    if len < BIAS || (distance > 0. && len >= distance) {
                        continue;
                    }
                    let along = -(to / len).dot(axis);
                    if along <= cone {
                        continue;
                    }
                    // Smooth step from the edge of the cone to its full part.
                    let spot = if inner > cone {
                        let x = ((along - cone) / (inner - cone)).min(1.);
                        x * x * (3. - 2. * x)
                    } else {
                        1.
                    };
                    let cutoff = if distance > 0. {
                        (1. - (len / distance).powi(4)).powi(2)
                    } else {
                        1.
                    };
                    (
                        to / len,
                        power * (spot * cutoff / len.powf(decay).max(0.01)),
                        None,
                    )
                }
                Light::Hemisphere { sky, ground } => {
                    sum += ground.lerp(sky, 0.5 * n.y + 0.5) * interface.ambient;
                    continue;
                }
            };
            let cos = n.dot(l);
            let sent = coat.as_ref().map_or(0., |coat| coat.reflect(l));
            if cos <= 0. && sent == 0. {
                continue;
            }
            // Under a relief the light still falls on the face that carries it.
            let (level, slant) = if cos > 0. { (n, cos) } else { (smooth, 1.) };
            let falls = match shade {
                Some(shade) if object.receives => {
                    // It leaves on the side of the lamp: a face that looks away from it, and is shaded as a part of something
                    // round or by its relief, is not in its own shade.
                    let side = BIAS.copysign(face.dot(l));
                    let ray = Ray {
                        origin: h.point + face * side,
                        direction: l,
                    };
                    self.arrives(&shade, ray, face, level, gathers)
                }
                _ => V::splat(level.dot(l)),
            };
            if cos > 0. {
                sum += interface.reflect(l) * power * falls;
            }
            if sent > 0. {
                over += power * falls * (sent / slant.max(1e-9));
            }
        }
        if let Some((around, share)) = &self.around {
            sum += interface.around(around) * *share;
            if let Some(coat) = &coat {
                over += coat.around(around) * *share;
            }
        }
        if self.direct_emissive_samples != 0 {
            sum += match &self.direct_emissive_planes {
                Some(emitters) => self.emissive_area(h, n, face, &interface, emitters),
                None => self.emissive_direct(h, n, face, &interface),
            };
        }
        (sum, over)
    }

    /// The light that comes to the eye along a ray, `hit` being what it meets
    /// first: that of the surface or of the sky, past the effects before it.
    pub fn sees(
        &self,
        ray: Ray,
        hit: Option<Hit>,
        place: [u32; 3],
        beside: impl FnOnce() -> [Ray; 2],
    ) -> V {
        self.sees_with_primary_surface(ray, hit, place, beside, None)
    }

    pub(crate) fn sees_with_primary_surface(
        &self,
        ray: Ray,
        hit: Option<Hit>,
        place: [u32; 3],
        beside: impl FnOnce() -> [Ray; 2],
        primary: Option<Seen>,
    ) -> V {
        let light = match hit {
            Some(hit) => self.shade(ray, hit, place, beside, primary),
            None => self.air.sky.light(ray.direction),
        };
        let slant = ray.direction.dot(self.camera.forward);
        let reach = [self.camera.near, self.camera.far].map(|far| far / slant);
        self.past(ray, hit, reach, true, light)
    }
    /// The light that comes along a ray, past the effects that it goes through before what it meets, `reach` being where it
    /// starts and where it ends. `straight` is for one that comes from the eye as it was sent.
    fn past(&self, ray: Ray, hit: Option<Hit>, reach: [f64; 2], straight: bool, light: V) -> V {
        if self.crossed.none() {
            return light;
        }
        let end = hit.map_or(reach[1], |hit| hit.t.min(reach[1]));
        let within = hit.and_then(|hit| self.medium(hit.point - ray.direction * (0.5 * hit.t)));
        let takes = within.map_or(V::ZERO, |medium| medium.absorption);
        self.crossed
            .over(&self.effects, ray, [reach[0], end], straight, takes, light)
    }

    /// `place` tells one ray from the next: the facets of rough clear bodies
    /// are drawn from it. `beside` are the rays of the pixels next to it, of
    /// any length.
    fn shade(
        &self,
        ray: Ray,
        hit: Hit,
        place: [u32; 3],
        beside: impl FnOnce() -> [Ray; 2],
        primary: Option<Seen>,
    ) -> V {
        // The clipped segment starts at the near plane. Keep hit.t measured
        // from the eye for the external depth guide.
        let start = self.camera.near / ray.direction.dot(self.camera.forward);
        let clipped = Hit {
            t: (hit.t - start).max(0.),
            ..hit
        };
        let bend = self.bend(&hit, beside);
        let trip = Trip {
            far: start,
            slant: ray.direction.dot(self.camera.forward),
            straight: true,
        };
        let way = Way::from(place);
        self.radiance(
            ray.direction,
            clipped,
            BOUNCES,
            1.,
            way,
            trip,
            bend,
            primary,
        )
    }

    #[expect(
        clippy::too_many_arguments,
        reason = "what one ray carries to the next"
    )]
    fn radiance(
        &self,
        d: V,
        h: Hit,
        remaining: usize,
        weight: f64,
        way: Way,
        trip: Trip,
        bend: f64,
        primary: Option<Seen>,
    ) -> V {
        let seen = primary.or_else(|| self.seen(&h, d));
        let m = match &seen {
            Some(seen) => &seen.surface,
            None => &self.objects[h.object].surface,
        };
        let entering = d.dot(h.outward) < 0.;
        let (normal, smooth) = if entering {
            (h.outward, h.shading)
        } else {
            (-h.outward, -h.shading)
        };
        let (relief, layers) = seen
            .as_ref()
            .map_or((smooth, &Layers::NONE), |seen| (seen.shading, &seen.layers));
        // An interpolated normal can lean past the silhouette; the geometric
        // one never looks away from the viewer. A relief is lit as it lies.
        let shading = if d.dot(relief) < 0. { relief } else { normal };
        let lit = if relief == smooth { shading } else { relief };
        let inside = m.transmit > 0. && !entering;
        // Where a lamp stands for the sun, its highlight on a face is the
        // disc that is seen there.
        let sun = self.around.is_none();
        let onward_path = |dir: V,
                           side: f64,
                           contribution: f64,
                           way: Way,
                           remaining: usize,
                           skip_emitters: bool| {
            let next_weight = weight * contribution;
            if remaining == 0 || next_weight < 1e-5 {
                return V::ZERO;
            }
            let ray = Ray {
                origin: h.point + normal * (BIAS * side),
                direction: dir,
            };
            let trip = Trip {
                far: trip.far + h.t,
                straight: trip.straight && dir == d,
                ..trip
            };
            let next = self.hit(ray, BIAS, f64::INFINITY);
            if skip_emitters
                && next.is_some_and(|next| {
                    self.direct_emissive_planes
                        .as_ref()
                        .is_some_and(|sources| sources.contains(&next.object))
                })
            {
                return V::ZERO;
            }
            let light = match next {
                Some(next) => {
                    self.radiance(dir, next, remaining - 1, next_weight, way, trip, 0., None)
                }
                None if side < 0. || inside || sun => self.air.sky.light(dir),
                None => self.air.sky.even(dir),
            };
            self.past(ray, next, [0., f64::INFINITY], trip.straight, light)
        };
        let onward = |dir, side, contribution, way, remaining| {
            onward_path(dir, side, contribution, way, remaining, false)
        };
        let mut result = m.emission;
        let mut over = V::ZERO;
        #[cfg(feature = "spectral")]
        let spectral_active = !self.spectral_diffuse.is_empty();
        #[cfg(not(feature = "spectral"))]
        let spectral_active = false;
        #[cfg(feature = "spectral")]
        let rho = self.spectral_diffuse.get(h.object).copied().flatten();
        #[cfg(all(feature = "spectral", test))]
        let rho = if self.spectral_test_phase_required == Some(h.object)
            && self.spectral_test_layered_required
        {
            let Some((owner, table)) = &self.spectral_test_layered else {
                return V::splat(f64::NAN);
            };
            if *owner != h.object {
                return V::splat(f64::NAN);
            }
            let Some(&sample) = table.get(h.patch.0 as usize) else {
                return V::splat(f64::NAN);
            };
            let Some(emitters) = &self.direct_emissive_planes else {
                return V::splat(f64::NAN);
            };
            // Existing area Jacobian already applies receiver cosine. Supply
            // pure BRDF; no separate Lambertian/legacy/VNDF term.
            result += self.emissive_area_with(h, normal, normal, emitters, |light| {
                let (diffuse, specular) = sample.components(-d, normal, light);
                V::splat(diffuse + specular)
            });
            None
        } else if self.spectral_test_phase_required == Some(h.object) {
            let Some((owner, table)) = &self.spectral_test_phase_rho else {
                return V::splat(f64::NAN);
            };
            if *owner != h.object {
                return V::splat(f64::NAN);
            }
            let Some(&v) = table.get(h.patch.0 as usize) else {
                return V::splat(f64::NAN);
            };
            if !v.is_finite() || !(0.0..=1.0).contains(&v) {
                return V::splat(f64::NAN);
            }
            Some(v)
        } else {
            rho
        };
        #[cfg(feature = "spectral")]
        if let Some(rho) = rho
            && let Some(emitters) = &self.direct_emissive_planes
        {
            result += self.spectral_lambertian(h, normal, emitters, rho);
        }
        // The narrow spectral witness has disjoint diffuse and specular laws;
        // never add the legacy RGB BRDF on top of them.
        if !inside && !spectral_active {
            let (under, coat) = self.direct(h, m, layers, [lit, smooth, normal], -d, bend);
            result += under;
            over = coat;
        }
        if m.transmit > 0. {
            // Query on both sides so a ray can originate inside a medium,
            // leave a nested inclusion or cross a shared planar boundary.
            let index = |p| self.medium(p).map_or(1., |medium| medium.ior);
            let from = index(h.point + normal * BIAS);
            let to = index(h.point - normal * BIAS);
            // One facet: the face itself when it is smooth, one of those it
            // shows to the ray when it is rough. What it sends back and what
            // it lets through are both followed.
            // The share that a body lets in is told once, where light comes in.
            let whole = if entering { m.transmit } else { 1. };
            let split = |n: V, way: Way, remaining: usize| {
                // A refracted ray must leave through the face it crossed.
                let (r, through) = match dielectric(d, n, from, to) {
                    (_, Some(dir)) if dir.dot(normal) >= 0. => dielectric(d, normal, from, to),
                    bent => bent,
                };
                let mut light = V::ZERO;
                if let Some(dir) = through {
                    let factor = (1. - r) * whole;
                    // Base tint is applied once at entry. Distance-dependent
                    // absorption accounts for the complete interior path below.
                    let tint = if entering { m.color } else { V::ONE };
                    light += tint * onward(dir, -1., factor, way, remaining) * factor;
                }
                if r > 0. {
                    let back = r * whole;
                    light += onward(mirror(d, n, normal), 1., back, way, remaining) * back;
                }
                light
            };
            result += if from == to || !m.rough() {
                split(shading, way, remaining)
            } else {
                // The first rough face shares the ray between its facets;
                // from there each part meets one facet a face.
                let share = way.share(self.facets);
                let count = share.len() as f64;
                let remaining = if share.len() > 1 { BOUNCES } else { remaining };
                share
                    .map(|way| {
                        let (u, next) = way.draw();
                        split(
                            facet(shading, -d, m.roughness * m.roughness, u),
                            next,
                            remaining,
                        )
                    })
                    .sum::<V>()
                    / count
            };
        } else if m.metal > 0. {
            #[cfg(feature = "spectral")]
            let spectral = self.spectral_conductors.get(h.object).copied().flatten();
            #[cfg(feature = "spectral")]
            if let Some(sample) = spectral {
                let alpha = m.roughness * m.roughness;
                let direct_area = m.rough() && self.direct_emissive_planes.is_some();
                // Finite sources integrate the same single-scatter conductor
                // BRDF deterministically; the sampled reflection excludes
                // first hits on those exact sources to prevent double counting.
                if direct_area {
                    let emitters = self.direct_emissive_planes.as_ref().unwrap();
                    result += self.emissive_area_with(h, normal, normal, emitters, |light| {
                        V::splat(crate::spectral::image::rough_conductor_brdf(
                            sample, d, normal, light, alpha,
                        ))
                    });
                }
                let reflect = |n: V, way: Way| {
                    let dir = d - 2. * d.dot(n) * n;
                    let outgoing = normal.dot(dir);
                    if outgoing <= 0. {
                        return V::ZERO;
                    }
                    let r = crate::spectral::image::exact_conductor_power(sample, d, n);
                    if !r.is_finite() {
                        return V::splat(f64::NAN);
                    }
                    let power = if m.rough() {
                        r * crate::spectral::image::smith_outgoing(outgoing, alpha)
                    } else {
                        r
                    };
                    onward_path(
                        dir,
                        1.,
                        power,
                        way,
                        remaining.saturating_sub(1),
                        direct_area,
                    ) * power
                };
                result += if m.rough() {
                    let share = way.share(self.facets);
                    let count = share.len() as f64;
                    share
                        .map(|way| {
                            let (u, next) = way.draw();
                            reflect(facet(normal, -d, alpha, u), next)
                        })
                        .sum::<V>()
                        / count
                } else {
                    reflect(normal, way)
                };
            }
            #[cfg(feature = "spectral")]
            let legacy = spectral.is_none();
            #[cfg(not(feature = "spectral"))]
            let legacy = true;
            if legacy {
                let back = m.color * m.metal * (1. - m.roughness).powi(2);
                let dir = mirror(d, shading, normal);
                // Where the sky lights, what a metal shows of it is there already.
                let ray = Ray {
                    origin: h.point + normal * BIAS,
                    direction: dir,
                };
                let open = || self.around.is_some() && self.hit(ray, BIAS, f64::INFINITY).is_none();
                if back.max_element() > 0. {
                    result += back
                        * if open() {
                            self.past(ray, None, [0., f64::INFINITY], false, V::ZERO)
                        } else {
                            let remaining = remaining.saturating_sub(1);
                            onward(dir, 1., back.max_element(), way, remaining)
                        };
                }
            }
        }
        if let Some(coat) = layers.coat {
            result = result * Coat::new(coat, smooth, -d, 0.).keeps + over;
        }
        // A clear body is as far as the side that is seen of it.
        if let Some(fog) = self.air.fog.as_ref().filter(|_| !inside) {
            result = fog.over(result, (trip.far + h.t) * trip.slant);
        }
        if m.opacity < 1. {
            // Alpha blending over what lies straight behind, unrefracted.
            let through = 1. - m.opacity;
            result = result * m.opacity + onward(d, -1., through, way, remaining) * through;
        }
        // This segment has no intermediate interface. Its midpoint identifies
        // the incident medium even when the hit is an emitter inside glass.
        if h.t > 0.
            && let Some(medium) = self.medium(h.point - d * (0.5 * h.t))
        {
            result *= (-h.t * medium.absorption).exp();
        }
        result
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn xy_quad_matches_analytic_bounds_front_face_and_rotated_normal() {
        // Pivot at (3,-2,7); 90 degrees about Z maps local width to
        // world Y and height to world -X. Authored half-extents after
        // nonuniform scale are 2 m (width), 1.5 m (height).
        let scene = Scene::parse(
            r#"{
            "version":"2",
            "nodes":[{"id":"panel","primitive":{"kind":"quad","width":2,"height":3},
                      "position":[3,-2,7],"rotation":[0,0,90],"scale":[2,1,7]}]
        }"#,
        )
        .unwrap();
        let sample = |x, y, z, sign| {
            scene.hit(
                Ray {
                    origin: V::new(x, y, z),
                    direction: sign * V::Z,
                },
                0.,
                20.,
            )
        };
        let hit = sample(4.49, -0.01, 12., -1.).expect("inside both finite bounds");
        assert!((hit.t - 5.).abs() < 1e-12);
        assert!((hit.point - V::new(4.49, -0.01, 7.)).length() < 1e-12);
        assert!((hit.outward - V::Z).length() < 1e-12);
        assert!(sample(4.51, -0.01, 12., -1.).is_none());
        assert!(sample(4.49, 0.01, 12., -1.).is_none());
        assert!(sample(3., -2., 2., 1.).is_none());
    }

    #[test]
    fn quad_reuses_the_plane_in_cpu_and_gpu_packing() {
        let q = glam::DQuat::from_rotation_y(0.33);
        let explicit = q * glam::DQuat::from_rotation_x(std::f64::consts::FRAC_PI_2);
        let authored = serde_json::json!({
            "version":"2",
            "nodes":[{"id":"panel","primitive":{"kind":"quad","width":2,"height":3},
                      "quaternion":q.to_array(),"scale":[2,0.5,3]}]
        });
        let mut old = authored.clone();
        let object = &mut old["nodes"][0];
        object["primitive"] = serde_json::json!({"kind":"plane","width":2,"depth":3});
        object["quaternion"] = serde_json::json!(explicit.to_array());
        object["scale"] = serde_json::json!([2, 3, 0.5]);
        let (a, b) = (authored.to_string(), old.to_string());
        let coverage = crate::primary_surfaces(&a, 64, 48).unwrap();
        assert!(coverage[..64 * 48].contains(&1));
        assert!(coverage[..64 * 48].contains(&0));
        assert_eq!(coverage, crate::primary_surfaces(&b, 64, 48).unwrap());
        assert_eq!(
            crate::render_json(&a, 64, 48),
            crate::render_json(&b, 64, 48)
        );
        #[cfg(feature = "gpu")]
        {
            // The way to its own frame, and its size: the first texels of the solid.
            let packed = |source| {
                let mut values = Vec::new();
                crate::gpu::GpuScene::parse(source, 64, 48, 1)
                    .unwrap()
                    .textures(|key, texture| {
                        if let ("raData", crate::gpu::Texture::Numbers { data, .. }) =
                            (key, texture)
                        {
                            values.extend_from_slice(&data[..12]);
                            values.extend_from_slice(&data[16..19]);
                        }
                    });
                assert_eq!(values.len(), 15);
                values
            };
            let (a, b) = (packed(&a), packed(&b));
            assert!(
                a.iter().zip(&b).all(|(a, b)| (a - b).abs() < 1e-6),
                "{a:?} {b:?}"
            );
        }
    }

    #[test]
    fn quad_admits_only_finite_opaque_rectangles() {
        for p in [
            serde_json::json!({"kind":"quad","height":0.001}),
            serde_json::json!({"kind":"quad","width":null}),
            serde_json::json!({"kind":"quad","depth":1}),
        ] {
            let code = serde_json::json!({"version":"2","nodes":[{"id":"x","primitive":p}]});
            assert!(Scene::parse(&code.to_string()).is_err());
        }
        let doc = r#"{"version":"2","materials":[{"id":"glass","transmission":1}],
                     "nodes":[{"id":"x","primitive":{"kind":"quad"},"material":"glass"}]}"#;
        assert!(Scene::parse(doc).err().unwrap().contains("closed solid"));
    }

    #[test]
    fn snell_fresnel_and_internal_reflection() {
        let n = V::Y;
        let (r, out) = dielectric(-n, n, 1., 1.5);
        assert!((r - 0.04).abs() < 1e-14);
        assert_eq!(out, Some(-n));
        let ray = V::new(0.5, -(0.75f64).sqrt(), 0.);
        let (_, t) = dielectric(ray, n, 1., 1.5);
        let transmitted = t.unwrap();
        assert!((transmitted.x - 1. / 3.).abs() < 1e-14);
        let (_, back) = dielectric(-transmitted, -n, 1.5, 1.);
        assert!((back.unwrap() + ray).length() < 1e-14);
        let angle = 50f64.to_radians();
        assert_eq!(
            dielectric(V::new(angle.sin(), angle.cos(), 0.), -n, 1.5, 1.),
            (1., None)
        );
    }

    /// Uniform numbers in [0, 1), the same on every run.
    struct Draw(u64);
    impl Draw {
        fn unit(&mut self) -> f64 {
            self.0 ^= self.0 << 13;
            self.0 ^= self.0 >> 7;
            self.0 ^= self.0 << 17;
            (self.0 >> 12) as f64 / (1u64 << 52) as f64
        }
        fn between(&mut self, low: f64, high: f64) -> f64 {
            low + (high - low) * self.unit()
        }
        fn direction(&mut self) -> V {
            loop {
                let v = V::from_array(std::array::from_fn(|_| self.between(-1., 1.)));
                if (0.01..1.).contains(&v.length_squared()) {
                    return v.normalize();
                }
            }
        }
    }

    /// One authored solid of the contract and what the contract says of it,
    /// written without the kernels: negative inside, zero on the surface.
    struct Solid {
        scene: Scene,
        place: V,
        turn: glam::DQuat,
        scale: V,
        half: V,
        level: Box<dyn Fn(V) -> f64>,
    }
    impl Solid {
        fn draw(d: &mut Draw, arrow: bool, material: serde_json::Value) -> Self {
            let place = 5. * d.direction();
            let turn = glam::DQuat::from_axis_angle(d.direction(), d.between(-3., 3.));
            let scale = V::from_array(std::array::from_fn(|_| d.between(0.4, 2.5)));
            let (r, h) = (d.between(0.05, 0.6), d.between(0.05, 1.5));
            let (primitive, half, level): (_, _, Box<dyn Fn(V) -> f64>) = if arrow {
                let (l, neck, wide) = (h, 0.17 * h, 2.6 * r);
                (
                    serde_json::json!({"kind":"arrow","length":l,"radius":r}),
                    V::new(wide, l / 2., wide),
                    Box::new(move |p: V| {
                        let radius = p.x.hypot(p.z);
                        let shaft = (radius - r).max(p.y - neck).max(-l / 2. - p.y);
                        let edge = wide * (l / 2. - p.y) / (l / 2. - neck);
                        shaft.min((radius - edge).max(neck - p.y))
                    }),
                )
            } else {
                (
                    serde_json::json!({"kind":"capsule","radius":r,"halfHeight":h}),
                    V::new(r, h + r, r),
                    Box::new(move |p: V| p.with_y((p.y.abs() - h).max(0.)).length() - r),
                )
            };
            let mut material = material;
            material["id"] = "m".into();
            let doc = serde_json::json!({"version":"2","materials":[material],
                "nodes":[{"id":"solid","primitive":primitive,"material":"m",
                "position":place.to_array(),"quaternion":turn.to_array(),"scale":scale.to_array()}]});
            let scene = Scene::parse(&doc.to_string()).unwrap();
            Self {
                scene,
                place,
                turn,
                scale,
                half,
                level,
            }
        }
        fn at(&self, world: V) -> f64 {
            (self.level)((self.turn.inverse() * (world - self.place)) / self.scale)
        }
        /// A point of the unit frame of its bounds, in the world.
        fn world(&self, unit: V) -> V {
            self.place + self.turn * (unit * self.half * self.scale)
        }
        fn reach(&self) -> f64 {
            (self.half * self.scale).length()
        }
        /// Every crossing after the origin, in order.
        fn crossings(&self, ray: Ray) -> Vec<Hit> {
            let mut out: Vec<Hit> = Vec::new();
            while let Some(h) =
                self.scene
                    .hit(ray, out.last().map_or(0., |h| h.t + 1e-9), f64::INFINITY)
            {
                out.push(h);
                assert!(out.len() <= 4);
            }
            out
        }
    }

    #[test]
    fn capsules_and_arrows_are_crossed_where_the_contract_puts_their_surface() {
        const STEPS: usize = 1500;
        let mut d = Draw(0x0304_0412_3456_789a);
        for arrow in [false, true] {
            let (mut compared, mut short, mut split) = (0, 0, 0);
            for _ in 0..600 {
                let solid = Solid::draw(&mut d, arrow, serde_json::json!({"doubleSided":true}));
                let reach = solid.reach();
                let target = solid.place + d.direction() * (reach * d.unit());
                let origin = solid.place + d.direction() * (reach * d.between(1.1, 40.));
                let ray = Ray {
                    origin,
                    direction: (target - origin).normalize(),
                };
                let got = solid.crossings(ray);
                // March through the bounding sphere, then bisect each change.
                let middle = (solid.place - origin).dot(ray.direction);
                let step = 2. * reach / STEPS as f64;
                let at = |t: f64| solid.at(origin + t * ray.direction);
                let mut expected = Vec::new();
                for i in 0..STEPS {
                    let mut low = middle - reach + i as f64 * step;
                    let mut high = low + step;
                    let inside = at(low) < 0.;
                    if (at(high) < 0.) == inside {
                        continue;
                    }
                    for _ in 0..60 {
                        let mid = 0.5 * (low + high);
                        if (at(mid) < 0.) == inside {
                            low = mid;
                        } else {
                            high = mid;
                        }
                    }
                    expected.push(0.5 * (low + high));
                }
                // The march can step over a chord or a gap this short.
                if got.windows(2).any(|w| w[1].t - w[0].t < 2. * step) {
                    short += 1;
                    continue;
                }
                compared += usize::from(!got.is_empty());
                split += usize::from(got.len() == 4);
                assert_eq!(
                    got.len(),
                    expected.len(),
                    "{got:?} {expected:?}",
                    got = got.iter().map(|h| h.t).collect::<Vec<_>>()
                );
                for (h, t) in got.iter().zip(&expected) {
                    assert!((h.t - t).abs() < 1e-8 * reach, "{} instead of {t}", h.t);
                    // The normal is the slope of the contract's own level.
                    let e = 1e-6 * reach;
                    let slope =
                        V::from_array([V::X, V::Y, V::Z].map(|axis| {
                            solid.at(h.point + e * axis) - solid.at(h.point - e * axis)
                        }))
                        .normalize();
                    assert!(h.outward.dot(slope) > 1. - 1e-6, "{} {slope}", h.outward);
                }
            }
            assert!(compared > 250 && short < 30, "{compared} {short}");
            assert_eq!(
                split > 5,
                arrow,
                "{split} lines cross both parts of an arrow"
            );
        }
    }

    #[test]
    fn a_ray_to_the_inside_of_a_capsule_or_an_arrow_never_slips_through_a_seam() {
        let mut d = Draw(0x05ea_f00d);
        for arrow in [false, true] {
            for _ in 0..100 {
                let solid = Solid::draw(&mut d, arrow, serde_json::json!({}));
                // On the planes where two surfaces meet, up to the very edge.
                let (seams, radius) = match solid.scene.objects[0].shape {
                    Shape::Capsule(cap) => ([1. - cap, cap - 1., 0.], 1.),
                    _ => ([NECK, NECK - 1e-9, -1. + 1e-9], 1. / HEAD),
                };
                for y in seams {
                    for edge in [0., 0.5, 1. - 1e-6, 1. - 1e-12] {
                        let angle = d.between(0., 7.);
                        let ring = V::new(angle.cos(), 0., angle.sin()) * (radius * edge);
                        let goal = solid.world(ring.with_y(y));
                        for _ in 0..20 {
                            let origin = solid.place + d.direction() * (3. * solid.reach());
                            let far = origin.distance(goal);
                            let ray = Ray {
                                origin,
                                direction: (goal - origin) / far,
                            };
                            let hit = solid.scene.hit(ray, 0., f64::INFINITY);
                            assert!(hit.is_some_and(|h| h.t < far + 1e-9), "{y} {edge}");
                        }
                    }
                }
            }
        }
    }

    #[test]
    fn an_arrow_hides_nothing_behind_a_face_seen_from_its_back() {
        let scene = |material: &str| {
            Scene::parse(&format!(
                r#"{{"version":"2","materials":[{{"id":"m"{material}}}],
                "nodes":[{{"id":"a","material":"m","primitive":{{"kind":"arrow","length":2,"radius":0.1}}}}]}}"#
            ))
            .unwrap()
        };
        // From inside the shaft, out through its side and up to the base of
        // the head, 0.34 m above the centre and 0.26 m wide.
        let out = Ray {
            origin: V::ZERO,
            direction: V::new(0.18, 0.34, 0.).normalize(),
        };
        let at = |t: f64| out.direction * t;
        let single = scene("").hit(out, 0., 9.).expect("the base of the head");
        assert!((at(single.t) - V::new(0.18, 0.34, 0.)).length() < 1e-12);
        assert_eq!(single.outward, -V::Y);
        let double = scene(r#","doubleSided":true"#).hit(out, 0., 9.).unwrap();
        assert!((at(double.t).x - 0.1).abs() < 1e-12);
        assert_eq!(double.outward, V::X);
        // Up the shaft and through the head there is no inner disc.
        let up = Ray {
            origin: V::new(0.05, -3., 0.),
            direction: V::Y,
        };
        let glass = scene(r#","transmission":1"#);
        let enter = glass.hit(up, 0., 9.).unwrap();
        let leave = glass.hit(up, enter.t + 1e-9, 9.).unwrap();
        assert!((enter.t - 2.).abs() < 1e-12);
        // The cone is 0.05 m wide at 1 - 0.66 * 0.05 / 0.26.
        assert!((leave.t - (4. - 0.66 * 0.05 / 0.26)).abs() < 1e-12);
        assert!(glass.hit(up, leave.t + 1e-9, 9.).is_none());
    }

    #[test]
    fn glass_capsules_and_arrows_absorb_along_their_own_length() {
        // Index 1 leaves no reflection and no bend: what is left of a white
        // screen is exp(-length), whatever the shape.
        let seen = |primitive: &str, x: f64, y: f64, along: bool| {
            let scene = Scene::parse(&format!(
                r##"{{"version":"2","lights":[],
                "materials":[{{"id":"g","transmission":1,"ior":1,"baseColor":[1,1,1],"thickness":1,
                    "attenuationColor":[0.36787944117144233,0.36787944117144233,0.36787944117144233],
                    "attenuationDistance":1}},{{"id":"w","emissive":"#fff"}}],
                "nodes":[{{"id":"a","material":"g","primitive":{primitive}}},
                    {{"id":"b","material":"w","primitive":{{"kind":"sphere","radius":90}},"position":[0,0,-100]}},
                    {{"id":"c","material":"w","primitive":{{"kind":"sphere","radius":90}},"position":[0,100,0]}}]}}"##
            ))
            .unwrap();
            let ray = if along {
                Ray {
                    origin: V::new(x, y, 0.),
                    direction: V::Y,
                }
            } else {
                Ray {
                    origin: V::new(x, y, 5.),
                    direction: -V::Z,
                }
            };
            let hit = scene.hit(ray, 0., f64::INFINITY).unwrap();
            -scene
                .radiance(
                    ray.direction,
                    hit,
                    BOUNCES,
                    1.,
                    Way::from([0; 3]),
                    Trip {
                        far: 0.,
                        slant: 1.,
                        straight: true,
                    },
                    0.,
                    None,
                )
                .x
                .ln()
        };
        let near = |got: f64, want: f64| assert!((got - want).abs() < 1e-6, "{got} {want}");
        let capsule = r#"{"kind":"capsule","radius":0.3,"halfHeight":0.6}"#;
        near(seen(capsule, 0., -5., true), 1.8);
        near(seen(capsule, 0.18, -5., true), 1.2 + 2. * 0.24);
        near(seen(capsule, 0., 0.6, false), 0.6);
        near(seen(capsule, 0., 0.78, false), 2. * 0.24);
        let arrow = r#"{"kind":"arrow","length":2,"radius":0.1}"#;
        near(seen(arrow, 0., -5., true), 2.);
        // From beside the shaft: the air under the head absorbs nothing.
        near(seen(arrow, 0.13, -0.5, true), 0.33);
        near(seen(arrow, 0., 0., false), 0.2);
        near(seen(arrow, 0., 0.67, false), 0.26);
    }

    #[test]
    fn the_volume_of_a_solid_is_the_one_its_inside_fills() {
        let mut d = Draw(0x7010_0000);
        for arrow in [false, true] {
            for _ in 0..4 {
                let solid = Solid::draw(&mut d, arrow, serde_json::json!({}));
                let object = &solid.scene.objects[0];
                let (mut within, count) = (0, 40_000);
                for _ in 0..count {
                    let unit = V::from_array(std::array::from_fn(|_| d.between(-1., 1.)));
                    let point = solid.world(unit);
                    assert_eq!(object.contains(point), solid.at(point) < 0.);
                    within += u32::from(object.contains(point));
                }
                let bounds = 8. * (solid.half * solid.scale).element_product();
                let share = f64::from(within) / f64::from(count);
                // Four standard deviations of the count.
                let error = 4. * (share * (1. - share) / f64::from(count)).sqrt();
                assert!((object.volume() / bounds - share).abs() < error);
            }
        }
    }
}

#[cfg(test)]
#[path = "emissive_integration_tests.rs"]
mod emissive_integration_tests;

#[cfg(test)]
#[path = "emissive_area_tests.rs"]
mod emissive_area_tests;
// Test-only, after Scene impl in trace.rs. Existing finite area integration
// supplies actual first-hit geometry and exact source visibility. No production path.
#[cfg(all(test, feature = "spectral"))]
impl Scene {
    pub(crate) fn spectral_one_bounce_witness(
        &self,
        receiver: Ray,
        reflectors: &[usize],
    ) -> (f64, f64, usize) {
        let h = self
            .hit(receiver, BIAS, f64::INFINITY)
            .expect("receiver hit");
        let normal = h.outward;
        assert!(normal.dot(receiver.direction) < 0.);
        let rho = self.spectral_diffuse[h.object].expect("admitted matte receiver");
        assert!((0.0..=1.0).contains(&rho));
        let emitters = self
            .direct_emissive_planes
            .as_ref()
            .expect("admitted finite sources");
        assert!(reflectors.iter().all(|i| !emitters.contains(i)
            && *i != h.object
            && self.objects[*i].shape == Shape::Plane
            && self.spectral_diffuse[*i].is_some()));
        assert_eq!(
            reflectors
                .iter()
                .collect::<std::collections::BTreeSet<_>>()
                .len(),
            reflectors.len()
        );
        // Preserve the actual current production-direct source, not a proxy.
        let direct = self.radiance(
            receiver.direction,
            h,
            BOUNCES,
            1.,
            Way::from([0; 3]),
            Trip {
                far: 0.,
                slant: 1.,
                straight: true,
            },
            0.,
            None,
        );
        let explicit = self.spectral_lambertian(h, normal, emitters, rho);
        assert!((direct - explicit).length() < 1e-12);
        let mut bounce = V::ZERO;
        let mut hit_count = 0usize;
        self.emissive_area_samples(
            h,
            normal,
            normal,
            reflectors,
            |slot, direction, _, weight| {
                let idx = reflectors[slot];
                // Use the physical ray from the true receiver contact, excluding
                // self by BIAS. The existing integrator already proved first-hit
                // visibility from its biased origin. Test fixture is separated.
                let first = self
                    .hit(
                        Ray {
                            origin: h.point,
                            direction,
                        },
                        BIAS,
                        f64::INFINITY,
                    )
                    .expect("visible quadrature contact");
                assert_eq!(first.object, idx);
                assert!(first.outward.dot(direction) < 0.);
                let second_rho = self.spectral_diffuse[idx].expect("admitted matte reflector");
                let incoming = self.spectral_lambertian(first, first.outward, emitters, second_rho);
                bounce += incoming * weight;
                hit_count += 1;
            },
        );
        bounce *= rho / std::f64::consts::PI;
        assert!(direct.is_finite() && bounce.is_finite());
        assert_eq!(direct.x, direct.y);
        assert_eq!(direct.y, direct.z);
        assert_eq!(bounce.x, bounce.y);
        assert_eq!(bounce.y, bounce.z);
        (direct.x, bounce.x, hit_count)
    }
}
