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

/// Arch seen in the occlusal plane.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Jaw {
    Oval,
    Square,
    Tapered,
}

impl Jaw {
    pub fn name(self) -> &'static str {
        match self {
            Self::Oval => "oval",
            Self::Square => "square",
            Self::Tapered => "tapered",
        }
    }

    fn width(self) -> f32 {
        match self {
            Self::Oval => 0.0,
            Self::Square => 1.0,
            Self::Tapered => -1.0,
        }
    }
}

/// Adult teeth. Bite and spacing are signed. The other three controls
/// are independent fractions, with one meaning warm, clear, well kept.
#[derive(Clone, Copy, PartialEq, Debug)]
pub struct Dentition {
    pub jaw: Jaw,
    pub bite: f32,
    pub spacing: f32,
    pub shade: f32,
    pub translucency: f32,
    pub care: f32,
}

impl Dentition {
    pub fn drawn(seed: u64) -> Self {
        let mut d = crate::genes::Dice(seed ^ 0xD3A7_17A0);
        Self {
            jaw: match d.bits() % 5 {
                0 => Jaw::Square,
                1 => Jaw::Tapered,
                _ => Jaw::Oval,
            },
            bite: d.within(-0.45, 0.3),
            spacing: d.within(-0.36, 0.24),
            shade: d.within(0.18, 0.75),
            translucency: d.within(0.32, 0.83),
            care: d.within(0.53, 0.98),
        }
    }

    /// The arch carries the gingiva with the teeth. Let the change of
    /// width fade into the ramus. The chin follows the lower arch, with
    /// no differential movement across the lip seal.
    pub(crate) fn jaw_point(self, p: Vec3, lip: Vec3, lower: Option<bool>) -> Vec3 {
        let q = (p - lip) * 1000.0;
        let chin = lisse(-7.0, -26.0, q.y) * lisse(-70.0, -43.0, q.y);
        let jaw = lower.map_or(chin, |is_lower| if is_lower { 1.0 } else { 0.0 });
        let front = lisse(-70.0, -20.0, q.z);
        let arch = if lower.is_some() { 1.0 } else { chin };
        let w = self.jaw.width() * front * arch;
        let width = (0.042 + 0.052 * lisse(-42.0, -14.0, q.z)) * w * lisse(72.0, 45.0, q.x.abs());
        let push = self.bite * jaw * front * if lower.is_some() { 1.12 } else { 2.8 };
        p + Vec3::new(
            q.x * width,
            0.0,
            push + 0.74 * w * lisse(4.0, 18.0, q.x.abs()),
        ) * 0.001
    }
}

/// A tooth is identified before splitting UV seams. Its long axis runs
/// from the neck (0, including the hidden root) to the biting edge (1).
#[derive(Clone, Copy, Debug)]
pub(crate) struct Crown {
    pub index: usize,
    pub up: f32,
    pub own: f32,
    pub centre: Vec3,
}

impl Crown {
    fn number(self) -> u8 {
        // Positive x is the subject's left in the shipped head.
        let quadrant = [2, 1, 3, 4][self.index / 8];
        quadrant * 10
            + (self.index % 16)
                .abs_diff(7)
                .min((self.index % 16).abs_diff(8)) as u8
            + 1
    }

    /// Adult exposure model for drawing. A molar has been in use longer
    /// than a wisdom tooth. Wear persists even with excellent care.
    fn history(self, g: &Genes) -> (f32, f32) {
        let years = [7., 8., 11., 10., 11., 6., 12., 19.][(self.number() % 10 - 1) as usize];
        let time = ((g.age - years) / 76.0).clamp(0.0, 1.15);
        let neglect = 1.0 - g.mouth.care;
        let wear = time * (0.39 + 0.45 * neglect) * (0.72 + 0.56 * self.own);
        let deposit = (0.16 + time) * neglect.powf(1.35) * (0.76 + 0.44 * self.own);
        (wear.min(1.0), deposit.min(1.0))
    }

    pub(crate) fn dental(self, g: &Genes) -> [f32; 4] {
        let (wear, deposit) = self.history(g);
        let back = TEETH[self.index].2;
        let transmission = g.mouth.translucency
            * (0.08 + 0.92 * lisse(0.60, 1.0, self.up))
            * (1.0 - 0.64 * back)
            * (1.0 - 0.53 * wear)
            * (0.87 + 0.13 * self.own);
        let stain = deposit * (0.41 + 0.59 * lisse(0.62, 0.03, self.up));
        [
            self.number() as f32,
            self.up,
            transmission,
            (stain + wear * (0.18 + 0.31 * self.up)).min(1.0),
        ]
    }

    /// Work in local tangent and labial directions. Rotation pivots at
    /// the neck, leaving the roots seated in the alveolar ridge.
    pub(crate) fn place(self, g: &Genes, p: Vec3, neutral: Vec3) -> Vec3 {
        let d = g.mouth;
        let side = self.centre.x.signum();
        let back = TEETH[self.index].2;
        let axis = if self.index < 16 { -1.0 } else { 1.0 };
        let angle = side * (0.15 + 1.35 * back.sqrt());
        let (s, c) = angle.sin_cos();
        let normal = Vec3::new(s, 0.0, c);
        let along = Vec3::new(c, 0.0, -s);
        let offset = (p - self.centre) * 1000.0;
        let u = offset.dot(along);
        let v = offset.dot(normal);
        let exposed = lisse(0.0, 0.62, self.up);
        let wear = self.history(g).0;
        let crowded = (-d.spacing).max(0.0);
        let spaced = d.spacing.max(0.0);
        let kind = self.number() % 10;
        let incisor = kind <= 2;
        let central = kind == 1;
        let rotation = (0.047 + 0.17 * crowded) * (self.own * 2.0 - 1.0) * (1.0 - back);
        let (sn, cs) = rotation.sin_cos();
        let mut shift = (cs - 1.0) * u - sn * v - u * 0.088 * spaced;
        let mut depth = (cs - 1.0) * v + sn * u;
        if central {
            // Close the medial contact while keeping the small V-shaped
            // embrasure at the incisal edge. Do not cross the midline.
            let distance = neutral.x.abs() * 1000.0;
            let contact = (distance * 0.76).min(0.27) * lisse(3.0, 0.6, distance);
            shift = shift * lisse(0.0, 2.0, distance) - side * contact * (1.0 - spaced);
            shift += side * 0.42 * spaced;
        }
        let tip = lisse(0.69, 1.0, self.up);
        let cusp = if incisor {
            // Three incisal lobes become less distinct with attrition.
            0.095 * (2.5 * u).cos() - 0.19 * lisse(2.4, 4.0, u.abs())
        } else if kind == 3 {
            0.36 * (-u * u / 3.5).exp()
        } else {
            // Buccal and lingual cusps separated by an occlusal groove.
            0.17 - 0.38 * (-v * v / 1.2).exp()
        };
        let height = tip * (cusp * (1.0 - wear) + (self.own - 0.5) * 0.43 - 1.32 * wear);
        depth += (self.own - 0.5) * (0.24 + 0.99 * crowded) * (1.0 - back)
            + 0.16 * (self.up * std::f32::consts::PI).sin() * lisse(0.0, 2.0, v);
        p + 0.001 * exposed * (along * shift + normal * depth + Vec3::Y * axis * height)
    }

    pub(crate) fn colour(self, g: &Genes, p: Vec3) -> Vec3 {
        let [_, _, through, film] = self.dental(g);
        let warm = g.mouth.shade - 0.45;
        let tint = Vec3::new(0.058, -0.17, -0.48) * warm;
        let transmission = Vec3::new(-0.13, -0.05, 0.09) * through;
        let stain = Vec3::new(0.39, 0.63, 0.84) * film;
        tooth(g, self.up, TEETH[self.index].2, self.own, p)
            * (Vec3::ONE + tint + transmission - stain).max(Vec3::splat(0.12))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{design::Design, rays::Tree};

    #[test]
    fn care_and_elapsed_years_change_the_same_crown() {
        let c = Crown {
            index: 7,
            up: 1.0,
            own: 0.6,
            centre: Vec3::ZERO,
        };
        let mut g = Genes::anyone(31);
        g.mouth.care = 1.0;
        g.age = 18.0;
        let young = c.dental(&g);
        g.age = 82.0;
        let old = c.dental(&g);
        g.mouth.care = 0.0;
        let worn = c.dental(&g);
        assert!(young[2] > old[2] && old[2] > worn[2]);
        assert!(young[3] < old[3] && old[3] < worn[3]);
        assert!(Crown { up: 0.05, ..c }.dental(&g)[3] > worn[3]);
        for bad in [
            r#"{"mouth":{"care":-1}}"#,
            r#"{"mouth":{"jaw":"flat"}}"#,
            r#"{"mouth":{"colour":1}}"#,
        ] {
            assert!(Design::read(bad).is_err());
        }
    }

    #[test]
    fn all_permanent_teeth_export_and_the_incisors_stay_behind_closed_lips() {
        let mut design=Design::read(r#"{"for":"lead","body":false,"seed":31,"age":26,"sex":"woman","skin":0.30,
            "mouth":{"jaw":"oval","bite":-0.12,"spacing":0.03,"shade":0.34,"translucency":0.78,"care":0.9}}"#).unwrap();
        // Keep Lead geometry, skip the expensive hair and high resolution pigmentation.
        design.finish.side = 256;
        design.finish.hair = 0.0;
        let p = design.person().unwrap();
        assert_eq!(design.form, crate::glb::Form::Lead);
        for form in [design.form, crate::glb::Form::Scene] {
            let glb = crate::glb::write_as(&p, &[], form).unwrap();
            let length = u32::from_le_bytes(glb[12..16].try_into().unwrap()) as usize;
            let root: serde_json::Value = serde_json::from_slice(&glb[20..20 + length]).unwrap();
            let bin = &glb[28 + length..];
            let data = |number: &serde_json::Value| {
                let accessor = &root["accessors"][number.as_u64().unwrap() as usize];
                let view = &root["bufferViews"][accessor["bufferView"].as_u64().unwrap() as usize];
                let start = view["byteOffset"].as_u64().unwrap() as usize;
                &bin[start..start + view["byteLength"].as_u64().unwrap() as usize]
            };
            let floats = |a: &serde_json::Value| {
                data(a)
                    .as_chunks::<4>()
                    .0
                    .iter()
                    .map(|b| f32::from_le_bytes(*b))
                    .collect::<Vec<_>>()
            };
            let primitives = &root["meshes"][0]["primitives"];
            let attrs = &primitives[2]["attributes"];
            let dental = floats(&attrs["_DENTAL"]);
            let kinds = floats(&attrs["_KIND"]);
            let vertices = floats(&attrs["POSITION"]);
            assert_eq!(vertices.len(), kinds.len() * 3);
            assert_eq!(dental.len(), kinds.len() * 4);
            assert_eq!(
                root["materials"][2]["extras"]["this"]["dentition"]["jaw"],
                "oval"
            );
            assert_eq!(primitives[2]["targets"].as_array().unwrap().len(), 8);
            let mut numbers = std::collections::BTreeSet::new();
            for (&kind, d) in kinds.iter().zip(dental.as_chunks::<4>().0) {
                if kind != Matter::Tooth as u8 as f32 {
                    assert_eq!(*d, [0.; 4]);
                    continue;
                }
                assert!(d[1..].iter().all(|v| (0.0..=1.0).contains(v)));
                let id = d[0] as u8;
                assert!((1..=4).contains(&(id / 10)) && (1..=8).contains(&(id % 10)));
                numbers.insert(id);
            }
            assert_eq!(numbers.len(), 32);
            if form == crate::glb::Form::Lead {
                for incisor in [11, 21, 31, 41] {
                    let points = dental
                        .as_chunks::<4>()
                        .0
                        .iter()
                        .filter(|d| d[0] as u8 == incisor)
                        .count();
                    assert!(
                        points >= 100,
                        "incisor {incisor} reduced to {points} vertices"
                    );
                }
                // Check the final simplified mesh, including the rest expression.
                let face = floats(&primitives[0]["attributes"]["POSITION"]);
                let indices = data(&primitives[0]["indices"]);
                let tree = Tree::new(
                    indices
                        .as_chunks::<6>()
                        .0
                        .iter()
                        .map(|t| {
                            std::array::from_fn(|j| {
                                let i = u16::from_le_bytes([t[2 * j], t[2 * j + 1]]) as usize;
                                Vec3::from_slice(&face[3 * i..])
                            })
                        })
                        .collect(),
                );
                for (vertex, d) in vertices
                    .as_chunks::<3>()
                    .0
                    .iter()
                    .zip(dental.as_chunks::<4>().0)
                {
                    let id = d[0] as u8;
                    if id % 10 <= 2 && d[1] > 0.0 {
                        assert!(
                            tree.hit(Vec3::from_array(*vertex) + Vec3::Z * 0.0001, Vec3::Z, 0.3)
                                .is_some(),
                            "incisor {id} at {vertex:?}"
                        );
                    }
                }
            }
        }
    }
}
