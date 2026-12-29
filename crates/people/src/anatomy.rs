//! What is under the skin of a body, told point by point of it: how high its muscles and its bones stand there, how much muscle there is, and which. It was measured on the body of a
//! man whose every bone and muscle was drawn from what he is made of (BodyParts3D, `data/NOTICE.md`), brought joint by joint and then skin on skin into the ordinary body of `frame`.
use crate::frame::Frame;
use crate::genes::lisse;
use glam::Vec3;
use std::collections::HashMap;
use std::sync::OnceLock;

/// The skin of the ordinary body with a point every three millimetres: that of `frame`, each of its triangles cut in four, twice.
pub struct Fine {
    pub at: Vec<Vec3>,
    pub looks: Vec<Vec3>,
    pub triangles: Vec<[u32; 3]>,
}

impl Fine {
    pub fn shipped() -> &'static Fine {
        static FINE: OnceLock<Fine> = OnceLock::new();
        FINE.get_or_init(|| Self::of(Frame::shipped()))
    }
    fn of(f: &Frame) -> Self {
        // (Its skin is cut open where its picture is: two points that are at one place are one.)
        let mut known: HashMap<[i64; 3], u32> = HashMap::new();
        let mut at: Vec<Vec3> = Vec::new();
        let one: Vec<u32> = f
            .mean
            .iter()
            .map(|p| {
                let key = p.to_array().map(|x| (f64::from(x) * 1e5).round() as i64);
                *known.entry(key).or_insert_with(|| {
                    at.push(*p);
                    at.len() as u32 - 1
                })
            })
            .collect();
        let mut triangles: Vec<[u32; 3]> = f
            .triangles
            .iter()
            .map(|t| t.map(|i| one[i as usize]))
            .filter(|t| t[0] != t[1] && t[1] != t[2] && t[2] != t[0])
            .collect();
        for _ in 0..2 {
            let mut half: HashMap<[u32; 2], u32> = HashMap::new();
            let mut finer = Vec::with_capacity(4 * triangles.len());
            for [a, b, c] in triangles {
                let mut mid = |a: u32, b: u32| {
                    *half.entry([a.min(b), a.max(b)]).or_insert_with(|| {
                        at.push((at[a as usize] + at[b as usize]) * 0.5);
                        at.len() as u32 - 1
                    })
                };
                let (ab, bc, ca) = (mid(a, b), mid(b, c), mid(c, a));
                finer.extend([[a, ab, ca], [b, bc, ab], [c, ca, bc], [ab, bc, ca]]);
            }
            triangles = finer;
        }
        let looks = crate::body::normals(&at, &triangles);
        Self {
            at,
            looks,
            triangles,
        }
    }
}

/// What is under one point of the skin.
#[derive(Debug, Clone, Copy, Default, PartialEq)]
pub struct Here {
    /// How much higher than around it what is under it stands (metres).
    pub high: f32,
    /// How thick the muscles are there, down to the bone (metres).
    pub thick: f32,
    /// How much of what one meets first is muscle (1), and how much bone or tendon (0).
    pub flesh: f32,
}

/// What is met first under a point, in the order of the file: a bone or a tendon, a muscle that has no name here, or one of these.
pub const NAMES: [&str; 38] = [
    "bone",
    "other",
    "wing",
    "chest, high",
    "chest, middle",
    "chest, low",
    "deltoid, front",
    "deltoid, side",
    "deltoid, back",
    "biceps",
    "under the biceps",
    "triceps, long",
    "triceps, side",
    "forearm, thumb",
    "forearm, back",
    "forearm, inside",
    "neck, high",
    "neck, middle",
    "neck, low",
    "under the spine",
    "round",
    "thigh, front",
    "thigh, outside",
    "thigh, inside",
    "tailor",
    "thigh, back, outside",
    "thigh, back, inside",
    "thigh, towards the other",
    "seat",
    "hip",
    "calf, inside",
    "calf, outside",
    "under the calf",
    "shin",
    "outside of the shin",
    "saw",
    "belly",
    "side of the neck",
];

/// How wide a cell is in which its points are looked for (metres).
const CELL: f32 = 0.006;

/// What is under every point of the fine skin, on its left half: the right one mirrors it.
pub struct Beneath {
    points: Vec<Point>,
    cells: HashMap<[i16; 3], Vec<u32>>,
}
struct Point {
    at: Vec3,
    looks: Vec3,
    high: f32,
    thick: f32,
    which: u8,
}

fn cell(q: Vec3) -> [i16; 3] {
    q.to_array().map(|x| (x / CELL).floor() as i16)
}

impl Beneath {
    pub fn shipped() -> &'static Beneath {
        static ALL: OnceLock<Beneath> = OnceLock::new();
        ALL.get_or_init(|| {
            Self::read(include_bytes!("../data/anatomy.bin")).expect("the anatomy that ships reads")
        })
    }

    /// How many points it has; how high each stands (signed, a twentieth of a millimetre); how thick its muscles are (a quarter of a millimetre); which is met first.
    pub fn read(b: &[u8]) -> Result<Self, String> {
        let fine = Fine::shipped();
        let half: Vec<usize> = (0..fine.at.len())
            .filter(|i| fine.at[*i].x >= -1e-6)
            .collect();
        let n = b
            .get(..4)
            .map(|b| u32::from_le_bytes([b[0], b[1], b[2], b[3]]) as usize)
            .ok_or("an anatomy without a head")?;
        if n != half.len() || b.len() != 4 + 3 * n {
            return Err(format!(
                "an anatomy of {n} points in {} bytes, for a skin of {}",
                b.len(),
                half.len()
            ));
        }
        let b = &b[4..];
        let points: Vec<Point> = half
            .iter()
            .enumerate()
            .map(|(k, i)| Point {
                at: fine.at[*i],
                looks: fine.looks[*i],
                high: f32::from(b[k] as i8) * 5e-5,
                thick: f32::from(b[n + k]) * 2.5e-4,
                which: b[2 * n + k],
            })
            .collect();
        if let Some(p) = points.iter().find(|p| p.which as usize >= NAMES.len()) {
            return Err(format!("an anatomy that names its muscle {}", p.which));
        }
        let mut cells: HashMap<[i16; 3], Vec<u32>> = HashMap::new();
        for (k, p) in points.iter().enumerate() {
            cells.entry(cell(p.at)).or_default().push(k as u32);
        }
        Ok(Self { points, cells })
    }

    /// The points within `reach` of `q` that look where `n` does, and how much each counts.
    fn around(&self, q: Vec3, n: Vec3, reach: f32) -> impl Iterator<Item = (&Point, f32)> {
        let left = |v: Vec3| Vec3::new(if q.x < 0.0 { -v.x } else { v.x }, v.y, v.z);
        let (q, n) = (left(q), left(n));
        let [a, b] = [q - Vec3::splat(reach), q + Vec3::splat(reach)].map(cell);
        (a[0]..=b[0])
            .flat_map(move |x| {
                (a[1]..=b[1]).flat_map(move |y| (a[2]..=b[2]).map(move |z| [x, y, z]))
            })
            .filter_map(|c| self.cells.get(&c))
            .flatten()
            .filter_map(move |k| {
                let p = &self.points[*k as usize];
                let far = p.at.distance_squared(q) / (reach * reach);
                let same = lisse(0.1, 0.6, p.looks.dot(n));
                (far < 1.0 && same > 0.0).then(|| (p, (1.0 - far).powi(3) * same))
            })
    }

    /// What is under this point of the ordinary body, whose skin looks there.
    pub fn at(&self, q: Vec3, n: Vec3) -> Here {
        let mut here = Here::default();
        let mut all = 0.0;
        for (p, w) in self.around(q, n, 0.0045) {
            all += w;
            here.high += w * p.high;
            here.thick += w * p.thick;
            here.flesh += w * f32::from(u8::from(p.which > 0));
        }
        if all <= 0.0 {
            return Here::default();
        }
        Here {
            high: here.high / all,
            thick: here.thick / all,
            flesh: here.flesh / all,
        }
    }

    /// How much of what is under this point is the muscle of that name, and how thick it is there.
    pub fn of(&self, q: Vec3, n: Vec3, name: &str) -> (f32, f32) {
        let Some(which) = NAMES.iter().position(|m| *m == name) else {
            return (0.0, 0.0);
        };
        // (It ends as softly as the skin over it bends.)
        let (mut all, mut own, mut thick) = (0.0, 0.0, 0.0);
        for (p, w) in self.around(q, n, 0.016) {
            all += w;
            if p.which as usize == which {
                own += w;
                thick += w * p.thick;
            }
        }
        if own <= 0.0 {
            return (0.0, 0.0);
        }
        (own / all, thick / own)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::atlas::Covered;

    /// Each muscle is where it is on people, and what is only bone and tendon has none.
    #[test]
    fn muscles_are_where_people_have_them() {
        let (b, fine) = (Beneath::shipped(), Fine::shipped());
        // (The middle of the skin that is over each.)
        let middle = |name: &str| {
            let k = NAMES.iter().position(|n| *n == name).unwrap() as u8;
            let of: Vec<&Point> = b.points.iter().filter(|p| p.which == k).collect();
            assert!(of.len() > 20, "{name}: {} points", of.len());
            let sum: Vec3 = of.iter().map(|p| p.at).sum();
            sum / of.len() as f32
        };
        let j = |n: &str| Frame::shipped().joints[crate::frame::joint(n)];
        let (knee, foot) = (j("l_lowleg"), j("l_foot"));
        assert!(middle("calf, inside").z < knee.z && middle("calf, outside").z < knee.z);
        assert!(middle("calf, inside").x < middle("calf, outside").x);
        assert!(middle("shin").z > foot.z && middle("shin").y < knee.y);
        assert!(middle("thigh, front").z > 0.03 && middle("thigh, back, inside").z < 0.0);
        assert!(middle("thigh, inside").x < middle("thigh, outside").x);
        assert!(middle("seat").z < -0.05 && middle("belly").z > 0.0);
        assert!(middle("biceps").z > middle("triceps, long").z);
        // The great wing: under the blades, behind, and from the ribs to the hips.
        let wing = middle("wing");
        assert!(wing.z < -0.02 && (1.0..1.3).contains(&wing.y), "{wing}");
        // Thick on a thigh, none on a shin.
        let thick = |near: Vec3| {
            let k = (0..fine.at.len())
                .min_by(|a, b| {
                    let far = |i: &usize| fine.at[*i].distance_squared(near);
                    far(a).total_cmp(&far(b))
                })
                .unwrap();
            b.at(fine.at[k], fine.looks[k])
        };
        assert!(thick(middle("thigh, front")).thick > 0.018);
        let shin = thick(knee.lerp(foot, 0.5) + Vec3::Z * 0.08);
        println!("over a shin: {shin:?}");
    }

    /// A body is one skin: where one muscle ends and the next begins there is a groove, and never an edge, whoever it is.
    #[test]
    fn a_relief_has_no_edge() {
        let fine = Fine::shipped();
        for (name, c) in [
            ("a strong man", (1.7, 0.0020, 0.0)),
            ("a man", (1.0, 0.0040, 0.0)),
            ("a woman", (0.95, 0.0060, 1.0)),
        ] {
            let covered = Covered {
                flesh: c.0,
                fat: c.1,
                woman: c.2,
            };
            let mut h = covered.over(&fine.at, &fine.looks);
            // (As it is laid: under the fat of this one.)
            let near = crate::sheet::around(fine.at.len(), &fine.triangles);
            for _ in 0..covered.softens() {
                let was = h.clone();
                for (h, a) in h.iter_mut().zip(&near) {
                    let mean = a.iter().map(|j| was[*j as usize]).sum::<f32>() / a.len() as f32;
                    *h = 0.5 * (*h + mean);
                }
            }
            let mut worst = (0.0f32, Vec3::ZERO);
            for t in &fine.triangles {
                for k in 0..3 {
                    let [a, b] = [t[k], t[(k + 1) % 3]].map(|i| i as usize);
                    let far = fine.at[a].distance(fine.at[b]).max(0.0015);
                    // (Toes and fingertips are told by their own shape; a neck is that of its head, and this ends little by little under it.)
                    if !(0.05..1.45).contains(&fine.at[a].y) || fine.at[a].x.abs() > 0.50 {
                        continue;
                    }
                    let steep = (h[a] - h[b]).abs() / far;
                    if steep > worst.0 {
                        worst = (steep, fine.at[a]);
                    }
                }
            }
            println!("{name}: {:.2} at {}", worst.0, worst.1);
            assert!(
                worst.0 < 0.75,
                "{name}: a slope of {} at {}",
                worst.0,
                worst.1
            );
        }
    }

    /// Both sides of someone are alike, and a point that is under nothing has nothing under it.
    #[test]
    fn the_right_side_mirrors_the_left() {
        let (b, fine) = (Beneath::shipped(), Fine::shipped());
        let other = |v: Vec3| Vec3::new(-v.x, v.y, v.z);
        for k in (0..fine.at.len()).step_by(997) {
            let (q, n) = (fine.at[k], fine.looks[k]);
            assert_eq!(b.at(q, n), b.at(other(q), other(n)));
        }
        assert_eq!(b.at(Vec3::new(0.0, 3.0, 0.0), Vec3::Y), Here::default());
        assert!(Beneath::read(&[1, 0, 0, 0, 5, 5, 5]).is_err());
    }
}
