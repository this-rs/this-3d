//! The inside of a mouth: what each point of it is made of and its colour. Teeth are ivory, not white: warmer towards the gum and the back, clear at their edge, each a
//! little unlike its neighbours. Gums are pale where they hold the teeth and red below; a tongue is velvet on top and smooth beneath.

use crate::genes::{Genes, lisse};
use crate::model::Part;
use crate::noise::cloud;
use glam::{Vec2, Vec3};

/// What a point of the mouth is made of: an engine reads it to know how it shines and what grain it has.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Matter {
    Lining = 0,
    Gum = 1,
    Tongue = 2,
    Tooth = 3,
}

/// The first and the last point of each tooth of the model, from the right of the upper row to its left, then below; and how far back it sits (0: in front).
pub const TEETH: [(u32, u32, f32); 32] = [
    (17039, 17229, 1.0),
    (17230, 17415, 0.85),
    (17416, 17606, 0.7),
    (17607, 17729, 0.5),
    (17730, 17894, 0.4),
    (17895, 17990, 0.3),
    (17991, 18066, 0.1),
    (18067, 18142, 0.0),
    (18143, 18218, 0.0),
    (18219, 18294, 0.1),
    (18295, 18390, 0.3),
    (18391, 18555, 0.4),
    (18556, 18678, 0.5),
    (18679, 18869, 0.7),
    (18870, 19055, 0.85),
    (19056, 19246, 1.0),
    (19247, 19425, 1.0),
    (19426, 19601, 0.85),
    (19602, 19813, 0.7),
    (19814, 19951, 0.5),
    (19952, 20078, 0.4),
    (20079, 20168, 0.3),
    (20169, 20262, 0.1),
    (20263, 20348, 0.0),
    (20349, 20434, 0.0),
    (20435, 20528, 0.1),
    (20529, 20618, 0.3),
    (20619, 20745, 0.4),
    (20746, 20883, 0.5),
    (20884, 21095, 0.7),
    (21096, 21271, 0.85),
    (21272, 21450, 1.0),
];

pub fn matter(part: Part, uv: Vec2) -> Matter {
    match part {
        Part::Teeth => Matter::Tooth,
        Part::Gums if uv.x > 0.47 && uv.y > 0.52 && !(uv.x > 0.9 && uv.y < 0.66) => Matter::Tongue,
        Part::Gums
            if uv.y < 0.51 && (uv.x < 0.78 || uv.y < 0.3) && !(uv.x > 0.72 && uv.y > 0.25) =>
        {
            Matter::Gum
        }
        _ => Matter::Lining,
    }
}

/// The colour of a tooth: `up`, from the gum (0) to its edge (1); `back`, how far back it sits; `own`, the draw of this one.
pub fn tooth(g: &Genes, up: f32, back: f32, own: f32, p: Vec3) -> Vec3 {
    let old = ((g.age - 20.0) / 50.0).clamp(0.0, 1.2);
    let edge = Vec3::new(0.60, 0.535, 0.43).lerp(Vec3::new(0.50, 0.41, 0.28), old * 0.75);
    let neck = Vec3::new(0.52, 0.41, 0.265).lerp(Vec3::new(0.40, 0.285, 0.155), old * 0.8);
    let mut c = neck.lerp(edge, lisse(0.05, 0.75, up));
    // Its edge lets light through: what is behind is dark, and it turns blue-grey.
    c = c.lerp(
        Vec3::new(0.42, 0.42, 0.40),
        0.55 * lisse(0.86, 1.0, up) * (1.0 - back),
    );
    c * (1.0 - 0.2 * back)
        * (0.94 + 0.12 * own)
        * (1.0
            + 0.05 * cloud(p, 0.0021, 21)
            + 0.03 * cloud(p * Vec3::new(3.0, 0.8, 3.0), 0.0016, 22))
}

/// The colour of what is soft in there. `near`: how close the point is to a tooth (1: it holds it).
pub fn soft(g: &Genes, what: Matter, near: f32, p: Vec3) -> Vec3 {
    let patch = 1.0 + 0.10 * cloud(p, 0.005, 31) + 0.08 * cloud(p, 0.0017, 32);
    let dark = lisse(0.35, 0.95, g.melanin);
    match what {
        Matter::Gum => {
            Vec3::new(0.40, 0.135, 0.115)
                .lerp(Vec3::new(0.52, 0.255, 0.215), lisse(0.0, 0.8, near))
                .lerp(
                    Vec3::new(0.2, 0.09, 0.075),
                    dark * (0.45 + 0.4 * cloud(p, 0.006, 33)).clamp(0.0, 0.8),
                )
                * patch
        }
        // (A coat of dead cells whitens its middle and its back.)
        Matter::Tongue => {
            Vec3::new(0.42, 0.155, 0.135).lerp(
                Vec3::new(0.47, 0.285, 0.245),
                (0.35 + 0.35 * cloud(p, 0.007, 34)).clamp(0.0, 1.0),
            ) * patch
        }
        _ => Vec3::new(0.36, 0.105, 0.085) * patch,
    }
}
