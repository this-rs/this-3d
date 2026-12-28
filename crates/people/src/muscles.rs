//! What lies under the skin of a neck and of shoulders, and shows through it: the two muscles that turn a head, each from behind an ear to the top of the breastbone and to the
//! collarbone; the collarbones; the hollows between them; the throat. Each goes from a bone to a bone of this very person, so that whoever is long-necked or broad has theirs
//! where they should be. Fat hides them; the skin, stretched over them, keeps nothing sharper than its own thickness.

use crate::frame::joint;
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
    pub fn of(g: &Genes, joints: &[Vec3], skin: &[Vec3]) -> Self {
        let man = lisse(-0.3, 0.5, g.sex);
        let (a, c) = (joints[joint("l_uparm")], joints[joint("l_clavicle")]);
        // (The joint is inside: the bone is where the skin is, over it.)
        let front = |at: Vec3, wide: f32| {
            skin.iter()
                .filter(|q| (q.x - at.x).abs() < wide && (q.y - at.y).abs() < wide)
                .map(|q| q.z)
                .fold(at.z, f32::max)
        };
        let y = c.y + 0.012;
        let inner = Vec3::new(0.017, y, 0.0);
        let inner = inner + Vec3::Z * front(inner, 0.014);
        let outer = Vec3::new(a.x * 0.93, a.y + 0.052, a.z + 0.012);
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
        // The collarbone: forward near the breastbone, back near the shoulder.
        let bend = Vec3::new(0.0, 0.002, 0.012);
        let (one, two) = (
            self.inner.lerp(self.outer, 0.35) + bend,
            self.inner.lerp(self.outer, 0.72) - bend * 0.5,
        );
        let mut best = (f32::MAX, 0.0, 0.0);
        for (k, (a, b)) in [(self.inner, one), (one, two), (two, self.outer)]
            .into_iter()
            .enumerate()
        {
            let (d, t, near) = off(a, b);
            if d < best.0 {
                best = (d, (k as f32 + t) / 3.0, near);
            }
        }
        let (d, t, near) = best;
        let above = q.y - self.inner.lerp(self.outer, t).y;
        h += near * (0.0028 - 0.0004 * t) * strap(d, 0.0085) * lisse(1.02, 0.9, t);
        // The hollow over it, behind the muscle; and the shallow one under it.
        let pit = self.inner.lerp(self.outer, 0.46) + Vec3::new(0.0, 0.024, -0.02);
        let to = q - pit;
        let to = to - n * to.dot(n);
        h -= 0.0036
            * lisse(0.002, 0.014, above)
            * (-(to / Vec3::new(0.034, 0.019, 0.026)).length_squared()).exp();
        h -= 0.0014
            * near
            * lisse(-0.004, -0.016, above)
            * (-((above + 0.022) / 0.013).powi(2)).exp()
            * lisse(0.95, 0.6, t);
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
        let bone = bones.raise(
            bones.inner.lerp(bones.outer, 0.2) + Vec3::Z * 0.004,
            Vec3::Z,
        );
        let notch = bones.raise(Vec3::new(0.0, -0.18, 0.03), Vec3::Z);
        assert!(
            cord > 0.002 && bone > 0.002 && notch < -0.002,
            "{cord} {bone} {notch}"
        );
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
