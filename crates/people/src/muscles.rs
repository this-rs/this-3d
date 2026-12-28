//! What lies under the skin of a neck and of shoulders, and shows through it: the two muscles that turn a head, each from behind an ear to the top of the breastbone and to the
//! collarbone; the notch between them; the throat. Each goes from a bone to a bone of this very person, so that whoever is long-necked or broad has theirs
//! where they should be. Fat hides them; the skin, stretched over them, keeps nothing sharper than its own thickness.

use crate::atlas::COLLARBONE;
use crate::frame::Frame;
use crate::genes::{Genes, lisse};
use glam::Vec3;

/// The bones that the muscles hold on, on the left (the right mirrors them), in the frame of the head.
#[derive(Debug, Clone, Copy)]
pub struct Bones {
    /// Behind and under the ear.
    pub mastoid: Vec3,
    /// The inner end of the collarbone, and its outer end, on the shoulder.
    pub inner: Vec3,
    pub outer: Vec3,
    /// How much of all this shows: 1 on a lean man.
    pub shows: f32,
    pub man: f32,
}

impl Bones {
    /// (`places`: the points of the body, those of `Frame` in their order.)
    pub fn of(g: &Genes, places: &[Vec3]) -> Self {
        let man = lisse(-0.3, 0.5, g.sex);
        let mean = &Frame::shipped().mean;
        // (The bone is drawn with the body it is on, by `atlas`: here is where it goes on this one.)
        let on = |at: [f32; 3]| {
            let at = Vec3::from(at);
            let near = mean.iter().zip(places).min_by(|a, b| {
                a.0.distance_squared(at)
                    .total_cmp(&b.0.distance_squared(at))
            });
            near.map_or(at, |(m, q)| *q + (at - *m))
        };
        let (inner, outer) = (on(COLLARBONE[0]), on(COLLARBONE[4]));
        let old = ((g.age - 25.0) / 45.0).clamp(0.0, 1.2);
        Self {
            mastoid: Vec3::new(0.064, -0.040, -0.012),
            inner,
            outer,
            shows: (0.85 + 0.15 * man - 0.45 * g.build.weight
                + 0.2 * g.build.muscle * man
                + 0.3 * old)
                .clamp(0.1, 1.6)
                * 0.55,
            man,
        }
    }

    /// How much what is under it raises the skin here (metres), at `q`, whose normal is `n`.
    pub fn raise(&self, q: Vec3, n: Vec3) -> f32 {
        let (q, n) = (
            Vec3::new(q.x.abs(), q.y, q.z),
            Vec3::new(if q.x < 0.0 { -n.x } else { n.x }, n.y, n.z),
        );
        if q.y > -0.03 || q.y < self.inner.y - 0.09 || q.x > self.outer.x + 0.05 {
            return 0.0;
        }
        // Along the skin only: how deep each lies is already in the shape of the body.
        let off = |a: Vec3, b: Vec3| {
            let t = ((q - a).dot(b - a) / (b - a).length_squared()).clamp(0.0, 1.0);
            let d = q - a.lerp(b, t);
            let deep = d.dot(n);
            ((d - n * deep).length(), t, lisse(0.055, 0.03, deep.abs()))
        };
        // (Round on top, and lost in what is around it: a strap under a skin, not a wire.)
        let strap = |d: f32, wide: f32| (1.0 + (d / wide).powi(2)).powi(-2);
        let ends = |t: f32, a: f32, b: f32| lisse(0.0, a, t) * lisse(1.0, 1.0 - b, t);
        let mut h = 0.0;
        // The muscle that turns the head: thick in the middle, a cord at the breastbone.
        let (d, t, near) = off(self.mastoid, self.inner);
        let cord = lisse(0.55, 0.95, t);
        h += near
            * lisse(0.05, 0.50, t)
            * lisse(1.02, 0.90, t)
            * (0.0046 - 0.0006 * cord)
            * strap(d, 0.0150 - 0.0055 * cord);
        // (Its second head, flat, on the first third of the collarbone.)
        let fork = self.mastoid.lerp(self.inner, 0.5);
        let (d, t, near) = off(fork, self.inner.lerp(self.outer, 0.26));
        h += near * ends(t, 0.4, 0.05) * 0.0016 * strap(d, 0.009);
        // The notch over the breastbone, and the throat.
        let to = q - Vec3::new(0.0, self.inner.y + 0.010, self.inner.z);
        if n.z > 0.0 {
            h -= 0.0042 * (-(to / Vec3::new(0.0150, 0.0150, 0.05)).length_squared()).exp();
            let apple = Vec3::new(
                q.x / 0.0105,
                (q.y - (0.42 * self.inner.y - 0.052)) / 0.0135,
                0.0,
            );
            h += (0.0008 + 0.0042 * self.man) * (-apple.length_squared()).exp();
            let pipe =
                lisse(self.inner.y + 0.014, self.inner.y + 0.03, q.y) * lisse(-0.085, -0.10, q.y);
            h += (0.0008 + 0.0010 * self.man) * pipe * (-(q.x / 0.012).powi(2)).exp();
        }
        h * self.shows
    }

    /// Raises these points, and turns their normals as the slope asks.
    pub fn under(&self, places: &mut [Vec3], normals: &mut [Vec3]) {
        for (q, n) in places.iter_mut().zip(normals) {
            let (a, b) = {
                let a = n.any_orthonormal_vector();
                (a, n.cross(a))
            };
            const STEP: f32 = 0.001;
            let at = |v: Vec3| self.raise(*q + v * STEP, *n);
            let h = self.raise(*q, *n);
            let slope =
                a * ((at(a) - at(-a)) / (2.0 * STEP)) + b * ((at(b) - at(-b)) / (2.0 * STEP));
            *q += *n * h;
            *n = (*n - slope).normalize_or(*n);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_neck_has_its_cords_and_its_hollows_and_fat_hides_them() {
        let bones = Bones {
            mastoid: Vec3::new(0.064, -0.04, -0.012),
            inner: Vec3::new(0.017, -0.19, 0.03),
            outer: Vec3::new(0.17, -0.17, -0.03),
            shows: 1.0,
            man: 1.0,
        };
        let n = Vec3::new(0.3, 0.1, 0.95).normalize();
        let cord = bones.raise(bones.mastoid.lerp(bones.inner, 0.85), n);
        let notch = bones.raise(Vec3::new(0.0, -0.18, 0.03), Vec3::Z);
        assert!(cord > 0.002 && notch < -0.002, "{cord} {notch}");
        let fat = Bones {
            shows: 0.2,
            ..bones
        };
        assert!(fat.raise(bones.mastoid.lerp(bones.inner, 0.85), n) < 0.3 * cord);
        // The same on both sides, and nothing on a face.
        let q = Vec3::new(0.04, -0.12, 0.02);
        assert_eq!(
            bones.raise(q, n),
            bones.raise(Vec3::new(-q.x, q.y, q.z), Vec3::new(-n.x, n.y, n.z))
        );
        assert_eq!(bones.raise(Vec3::new(0.0, 0.0, 0.1), Vec3::Z), 0.0);
    }
}
