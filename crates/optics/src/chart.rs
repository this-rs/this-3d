//! Where a point of a surface is on its texture, and which way the texture
//! runs there: the coordinates that the geometries of the page have
//! (`web/src/scene-v2.js`), worked out on the solids themselves.
use crate::scene::{Object, Shape};
use crate::trace::Contact;
use glam::{DVec2, DVec3 as V};
use std::f64::consts::{FRAC_PI_2, PI, TAU};

/// Texture coordinates, and what each rises by for a metre along the surface, in the world.
pub(crate) struct Chart {
    pub uv: DVec2,
    pub du: V,
    pub dv: V,
}

/// A turn from 0 to 1.
fn turn(y: f64, x: f64) -> f64 {
    let t = y.atan2(x) / TAU;
    if t < 0. { t + 1. } else { t }
}

impl Object {
    /// Back to the axes of the solid, a direction or a covector.
    fn unrotate(&self, direction: V) -> V {
        self.rotation.conjugate() * direction
    }
    /// The point as its geometry has it, in metres before any scale, and the way it looks there: what a projection along
    /// the axes of the object goes by.
    pub fn authored(&self, point: V, normal: V) -> (V, V) {
        let place = self.origin + self.local(point) * self.own;
        // A normal is a covector: it comes back by the scale that the points went by.
        let facing = self.unrotate(normal) * (self.half / self.own);
        if self.upright {
            // A quad is drawn as a floor that was turned up.
            let up = |v: V| V::new(v.x, -v.z, v.y);
            return (up(place), up(facing).normalize_or_zero());
        }
        (place, facing.normalize_or_zero())
    }
    /// The other way: a direction told by the axes of the geometry, as a covector.
    pub fn turned(&self, direction: V) -> V {
        let direction = if self.upright {
            V::new(direction.x, direction.z, -direction.y)
        } else {
            direction
        };
        self.rotate(direction * (self.own / self.half))
            .normalize_or_zero()
    }

    /// Nothing for an arrow, or for a mesh that has no coordinates.
    pub fn chart(&self, c: &Contact, point: V) -> Option<Chart> {
        let q = self.local(point);
        // What a function of the unit frame rises by, in the world, along the surface.
        let slope = |by: V| {
            let by = self.rotate(by / self.half);
            by - c.outward * by.dot(c.outward)
        };
        let made = |u: f64, v: f64, du: V, dv: V| {
            Some(Chart {
                uv: DVec2::new(u, v),
                du: slope(du),
                dv: slope(dv),
            })
        };
        // Round the axis, x and z being these of the way that `turn` counts by.
        let round = |by: V| by / (TAU * (q.x * q.x + q.z * q.z).max(1e-300));
        match self.shape {
            Shape::Mesh => {
                let mesh = self.mesh.as_ref()?;
                let (uv, du, dv) = mesh.chart(c.patch)?;
                Some(Chart {
                    uv,
                    du: slope(du),
                    dv: slope(dv),
                })
            }
            Shape::Plane => made(0.5 + q.x / 2., 0.5 - q.z / 2., V::X / 2., V::NEG_Z / 2.),
            Shape::Box => {
                let n = self.unrotate(c.outward);
                let a = n.abs();
                let (u, v) = if a.x >= a.y && a.x >= a.z {
                    (V::NEG_Z * n.x.signum(), V::Y)
                } else if a.y >= a.z {
                    (V::X, V::NEG_Z * n.y.signum())
                } else {
                    (V::X * n.z.signum(), V::Y)
                };
                made(0.5 + q.dot(u) / 2., 0.5 + q.dot(v) / 2., u / 2., v / 2.)
            }
            Shape::Sphere => {
                let flat = q.x.hypot(q.z);
                made(
                    turn(q.z, -q.x),
                    1. - flat.atan2(q.y) / PI,
                    round(V::new(q.z, 0., -q.x)),
                    fall(q, flat) / -PI,
                )
            }
            Shape::Cylinder => {
                let n = self.unrotate(c.outward);
                if n.y.abs() > 0.5 {
                    // The lids.
                    let up = n.y.signum();
                    return made(
                        0.5 + q.z / 2.,
                        0.5 + q.x / 2. * up,
                        V::Z / 2.,
                        V::X / 2. * up,
                    );
                }
                made(
                    turn(q.x, q.z),
                    0.5 + q.y / 2.,
                    round(V::new(q.z, 0., -q.x)),
                    V::Y / 2.,
                )
            }
            Shape::Capsule(cap) => {
                // By the length of the profile, from the lower pole to the upper one, in radii.
                let (core, arc) = ((1. - cap) / cap, FRAC_PI_2);
                let whole = 2. * (arc + core);
                let over = (q.y.abs() - (1. - cap)) / cap;
                let (v, dv) = if over > 0. {
                    let p = V::new(q.x, over, q.z);
                    let flat = p.x.hypot(p.z);
                    let left = flat.atan2(over);
                    let up = q.y.signum();
                    let by = fall(p, flat) * V::new(1., up / cap, 1.) / whole;
                    if up > 0. {
                        (1. - left / whole, -by)
                    } else {
                        (left / whole, by)
                    }
                } else {
                    (0.5 + q.y / cap / whole, V::Y / cap / whole)
                };
                made(turn(q.z, -q.x), v, round(V::new(q.z, 0., -q.x)), dv)
            }
            Shape::Arrow => None,
        }
    }

    /// Whether a surface is curved where a ray meets it.
    pub fn bent(&self, c: &Contact) -> bool {
        match self.shape {
            Shape::Box | Shape::Plane => false,
            Shape::Cylinder => self.unrotate(c.outward).y.abs() <= 0.5,
            Shape::Mesh => c.shading != c.outward,
            _ => true,
        }
    }
    /// The way a curved surface looks at a point a little off it, in the world: where it goes on as it goes here.
    /// Nothing for one that is flat.
    pub fn bends(&self, c: &Contact, point: V) -> Option<V> {
        let q = self.local(point);
        let normal = match self.shape {
            Shape::Sphere => q,
            Shape::Cylinder => {
                if self.unrotate(c.outward).y.abs() > 0.5 {
                    return None;
                }
                q.with_y(0.)
            }
            Shape::Capsule(cap) => {
                let over = (q.y.abs() - (1. - cap)) / cap;
                // The part it was met on is the one that goes on.
                if self.unrotate(c.outward).y.abs() < 1e-9 {
                    q.with_y(0.)
                } else {
                    V::new(q.x, over.max(0.).copysign(q.y) / cap, q.z)
                }
            }
            Shape::Arrow => {
                let n = self.unrotate(c.outward);
                if n.y.abs() > 1. - 1e-9 {
                    return None;
                }
                if n.y.abs() < 1e-9 {
                    q.with_y(0.)
                } else {
                    let slope = (1. - crate::trace::NECK).recip();
                    V::new(q.x, slope * slope * (1. - q.y), q.z)
                }
            }
            Shape::Mesh => self.mesh.as_ref()?.bends(c.patch, q)?,
            Shape::Box | Shape::Plane => return None,
        };
        let normal = self.rotate((normal / self.half).try_normalize()?);
        Some(if normal.dot(c.shading) < 0. {
            -normal
        } else {
            normal
        })
    }
}
/// What the angle from the upper pole of a unit ball rises by.
fn fall(q: V, flat: f64) -> V {
    let wide = flat.max(1e-300);
    V::new(q.x * q.y / wide, -flat, q.z * q.y / wide) / q.length_squared()
}
