//! Analytic primary, shadow, reflected and transmitted rays in world metres.
use crate::scene::{Candidates, Light, Object, Scene, Shape, Surface};
use glam::DVec3 as V;

const BIAS: f64 = 1e-8;
const BOUNCES: usize = 6;
const SKY: V = V::new(0.005182, 0.009134, 0.020289); // sRGB #101827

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
    outward: V,
}

// Transform the parametric ray without renormalizing it. The parameter stays
// in world metres even when nonuniform scale turns a sphere into an ellipsoid.
impl Object {
    #[inline(always)]
    fn contains(&self, point: V) -> bool {
        let p = self.local(point);
        match self.shape {
            Shape::Sphere => p.length_squared() < 1.,
            Shape::Cylinder => p.y.abs() < 1. && p.x * p.x + p.z * p.z < 1.,
            Shape::Box => p.abs().max_element() < 1.,
            Shape::Plane => false,
        }
    }

    #[inline(always)]
    fn intersect(&self, ray: Ray, min: f64, max: f64) -> Option<(f64, V)> {
        let o = self.local(ray.origin);
        let d = self.to_local(ray.direction);
        let inside = |t: f64| t >= min && t < max;
        let (t, normal) = match self.shape {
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
        Some((t, outward))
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

/// Unpolarized power reflectance and transmission direction at a smooth
/// interface. The normal points into the incident medium. Internal units
/// are normalized directions, with the index of the exterior set to 1.
fn dielectric(i: V, normal: V, from: f64, to: f64) -> (f64, Option<V>) {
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

impl Scene {
    pub fn hit(&self, ray: Ray, min: f64, max: f64) -> Option<Hit> {
        self.closest(ray, min, max, self.bvh.along(ray, min, max))
    }

    /// The caller supplies its original sample coordinates in vertical
    /// half-viewport units. Secondary rays still traverse the world BVH.
    pub fn primary_hit(&self, ray: Ray, min: f64, max: f64, u: f64, v: f64) -> Option<Hit> {
        self.closest(ray, min, max, self.primary.at(u, v))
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
            if let Some((t, outward)) = obj.intersect(ray, min, limit) {
                if t == max && outward.dot(ray.direction) >= 0. {
                    return;
                }
                max = t;
                nearest = Some(Hit {
                    object: index,
                    t,
                    point: ray.origin + ray.direction * t,
                    outward,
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

    fn visibility(&self, ray: Ray) -> V {
        // Straight shadow rays approximate transmissive blockers. No caustics.
        let mut factor = V::ONE;
        for index in self.bvh.shadows(ray, BIAS).indices() {
            let object = &self.objects[index];
            let Some((first, n)) = object.intersect(ray, BIAS, f64::INFINITY) else {
                continue;
            };
            let m = &object.surface;
            if m.transmit == 0. {
                return V::ZERO;
            }
            // The reverse line's first hit is the forward line's far end.
            let distance = if n.dot(ray.direction) > 0. {
                first
            } else {
                let reverse = Ray {
                    direction: -ray.direction,
                    ..ray
                };
                let Some((back, _)) = object.intersect(reverse, f64::NEG_INFINITY, -first) else {
                    continue;
                };
                -back - first
            };
            factor *= m.color * m.transmit * (-distance * m.absorption).exp();
        }
        factor
    }

    fn direct(&self, h: Hit, n: V, view: V) -> V {
        let object = &self.objects[h.object];
        let m = &object.surface;
        let mut sum = V::ZERO;
        let base = m.color * (1. - m.metal);
        let gloss = (1. - m.roughness).powi(2);
        let f0 = V::splat(((m.ior - 1.) / (m.ior + 1.)).powi(2)).lerp(m.color, m.metal);
        for light in &self.lights {
            let (l, power, shadow) = match *light {
                Light::Ambient(power) => {
                    sum += power * base;
                    continue;
                }
                Light::Directional {
                    toward,
                    power,
                    shadow,
                } => (toward, power, shadow),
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
                    (
                        to / len,
                        power * (cutoff / len.powf(decay).max(0.01)),
                        false,
                    )
                }
            };
            let cos = n.dot(l);
            if cos <= 0. {
                continue;
            }
            let shadow = if shadow && object.receives {
                self.visibility(Ray {
                    origin: h.point + n * BIAS,
                    direction: l,
                })
            } else {
                V::ONE
            };

            let half = (l + view).normalize_or_zero();
            let spec = n.dot(half).max(0.).powf(4. + 124. * gloss) * gloss;

            sum += (base + f0 * spec * 8.) * cos * power * shadow;
        }
        sum / std::f64::consts::PI
    }

    pub fn shade(&self, ray: Ray, hit: Hit) -> V {
        // The clipped segment starts at the near plane. Keep hit.t measured
        // from the eye for the external depth guide.
        let start = self.camera.near / ray.direction.dot(self.camera.forward);
        let clipped = Hit {
            t: (hit.t - start).max(0.),
            ..hit
        };
        self.radiance(ray.direction, clipped, BOUNCES, 1.)
    }

    fn radiance(&self, d: V, h: Hit, remaining: usize, weight: f64) -> V {
        let m = &self.objects[h.object].surface;
        let entering = d.dot(h.outward) < 0.;
        let normal = if entering { h.outward } else { -h.outward };
        let secondary = |dir: V, side: f64, contribution: f64| {
            let next_weight = weight * contribution;
            if remaining == 0 || next_weight < 1e-5 {
                return V::ZERO;
            }
            let ray = Ray {
                origin: h.point + normal * (BIAS * side),
                direction: dir,
            };
            self.hit(ray, BIAS, f64::INFINITY).map_or(SKY, |next| {
                self.radiance(dir, next, remaining - 1, next_weight)
            })
        };
        let mut result = m.emission;
        if m.transmit < 1. {
            result += self.direct(h, normal, -d) * (1. - m.transmit);
        }
        let mut reflect = V::ZERO;
        if m.transmit > 0. {
            // Query on both sides so a ray can originate inside a medium,
            // leave a nested inclusion or cross a shared planar boundary.
            let index = |p| self.medium(p).map_or(1., |medium| medium.ior);
            let from = index(h.point + normal * BIAS);
            let to = index(h.point - normal * BIAS);
            let (r, through) = dielectric(d, normal, from, to);
            reflect = V::splat(r * m.transmit);
            if let Some(dir) = through {
                let factor = (1. - r) * m.transmit;
                // Base tint is applied once at entry. Distance-dependent
                // absorption accounts for the complete interior path below.
                let tint = if entering { m.color } else { V::ONE };
                result += tint * secondary(dir, -1., factor) * factor;
            }
        } else if m.metal > 0. {
            reflect = m.color * m.metal * (1. - m.roughness).powi(2);
        }
        if reflect.max_element() > 0. {
            let reflected = d - 2. * d.dot(normal) * normal;
            result += reflect * secondary(reflected, 1., reflect.max_element());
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

pub(crate) fn sky() -> V {
    SKY
}

#[cfg(test)]
mod tests {
    use super::*;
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
}
