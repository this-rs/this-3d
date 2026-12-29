//! How much what is under the skin of a body raises it. The muscles, the bones and the tendons are those of `anatomy`, where they were measured: here is how much of them this person has,
//! and what lies over them. Skin does not lie on a muscle but on the fat over it, and fat fills hollows first: two neighbours meet in a groove as deep as what is over them is thin. So a
//! body is not drawn lean or soft; it is the same muscles, more or less covered.

use crate::anatomy::{Beneath, Here};
use crate::genes::{Genes, lisse};
use glam::{Vec2, Vec3};

/// Where a man's nipples are on the ordinary body, from the front.
pub const NIPPLE: [f32; 2] = [0.103, 1.272];

/// Where the left collarbone goes on the ordinary body: from the breastbone to the end of the shoulder.
pub const COLLARBONE: [[f32; 3]; 5] = [
    [0.022, 1.403, 0.088],
    [0.058, 1.417, 0.080],
    [0.104, 1.437, 0.050],
    [0.150, 1.456, 0.012],
    [0.180, 1.463, -0.018],
];

/// How much further out the skin over a muscle is when there is twice as much of it, against how thick it is.
const GROWS: f32 = 0.34;
/// Under more muscle than this (metres) a limb is as big as its measures say.
const THICK: f32 = 0.032;
/// The ordinary body has some already: that of someone who has less of it than most.
const LEAST: f32 = 0.60;

/// How much of everything there is on this person.
#[derive(Debug, Clone, Copy)]
pub struct Covered {
    /// How big the muscles are (1: someone who does not train), and how thick the fat is over them, in metres.
    pub flesh: f32,
    pub fat: f32,
    pub woman: f32,
}

impl Covered {
    pub fn of(g: &Genes) -> Self {
        let woman = lisse(0.3, -0.5, g.sex);
        let old = ((g.age - 30.0) / 50.0).clamp(0.0, 1.0);
        let fat = crate::tailor::Measures::drawn(g).thick(woman);
        Self {
            flesh: ((0.95 + 0.27 * g.build.muscle) * (1.0 - 0.3 * old)).clamp(0.25, 1.95),
            // (A part of it: on the belly there is more than over a shin.)
            fat: (0.42 * fat).clamp(0.0010, 0.016),
            woman,
        }
    }

    /// How much what is under it raises the skin (metres), at this point of the ordinary body.
    pub fn raise(&self, q: Vec3, n: Vec3) -> f32 {
        self.told(&Beneath::shipped().at(q, n))
    }
    /// How much more, when this muscle (of those `arm` names) stands higher by a tenth.
    pub fn swells(&self, q: Vec3, n: Vec3, muscle: &str) -> f32 {
        let (much, thick) = Beneath::shipped().of(q, n, muscle);
        // (A muscle that shortens keeps its volume: it gets as thick as it gets short, and it does so to both of its sides.)
        0.1 * much * GROWS * thick.min(THICK) * self.works() * self.shows()
    }
    /// How much muscle there is, against someone who does not train.
    fn works(&self) -> f32 {
        self.flesh * (1.0 - 0.28 * self.woman)
    }
    /// How much of it all is still told on what is over it: less of it as that thickens.
    fn shows(&self) -> f32 {
        (0.0053 / (0.0030 + self.fat)).clamp(0.12, 1.2)
    }
    fn told(&self, here: &Here) -> f32 {
        // (Work makes flesh higher, not bones: over these a skin that has little under it is only drawn tighter.)
        let works = self.works();
        let bone = 0.95 - 0.30 * self.woman;
        let edge = here.high * (bone + (works.powf(0.85) - bone) * here.flesh);
        // (And there is more of it, wherever it is thick: that no edge tells.)
        let more = GROWS * here.thick.min(THICK) * (works - LEAST);
        (edge + more) * self.shows()
    }

    /// How many times the relief is let go to the mean of what is around it, on a skin that has a point every four millimetres.
    pub fn softens(&self) -> usize {
        ((0.0014 + 0.6 * self.fat) / 0.002).powi(2).round() as usize
    }

    /// What is in the skin itself, and that nothing under it makes softer: the navel, and a man's nipples.
    pub fn marks(&self, q: Vec3, n: Vec3) -> f32 {
        if n.z < 0.2 || q.y < 1.0 || q.y > 1.35 {
            return 0.0;
        }
        let at = |x: f32, y: f32, wide: f32, high: f32| {
            (-Vec2::new((q.x.abs() - x) / wide, (q.y - y) / high).length_squared()).exp()
        };
        let navel = 0.0018 * at(0.0, 1.049, 0.016, 0.018) - 0.0125 * at(0.0, 1.048, 0.0062, 0.0085);
        let [x, y] = NIPPLE;
        navel
            + (0.0011 * at(x, y, 0.0105, 0.0105) + 0.0026 * at(x, y, 0.0034, 0.0034))
                * (1.0 - self.woman)
    }

    /// The same for each of these points.
    pub fn over(&self, mean: &[Vec3], looks: &[Vec3]) -> Vec<f32> {
        crate::rays::each(mean.len(), |i| self.raise(mean[i], looks[i]))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The collarbone that an arm turns on is the one under this skin.
    #[test]
    fn a_collarbone_lies_under_the_skin() {
        let f = crate::frame::Frame::shipped();
        for p in COLLARBONE {
            let p = Vec3::from(p);
            let far = |q: &Vec3| q.distance(p);
            let far = f.mean.iter().map(far).fold(f32::MAX, f32::min);
            assert!(far < 0.06, "{p} is {far} from the skin");
        }
    }
}
