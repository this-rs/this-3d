//! The measures of a body, and the body that has them. What someone of this height, this weight, this age and this strength measures is drawn from what six thousand people do
//! (`survey`); then the shape is solved for: of all the ways a body can differ, the likeliest whose tape measures are those. So a tall thin man, a short broad woman and a heavy old
//! one are not one body made bigger or smaller, and none is a mixture that nobody has.

use crate::frame::{Follows, Frame, JOINTS, WAYS, joint};
use crate::genes::{Dice, Genes, lisse};
use crate::survey::{MANY, Of, TABLES};
use glam::{Vec2, Vec3};
use std::sync::OnceLock;

/// What someone measures, in metres (`of[Of::Waist as usize]`), and weighs, in kilograms.
#[derive(Debug, Clone, Copy)]
pub struct Measures {
    pub height: f32,
    pub weight: f32,
    pub of: [f32; MANY],
}

impl Measures {
    pub fn drawn(g: &Genes) -> Self {
        let b = &g.build;
        let mut d = Dice(g.seed ^ 0x7A9E);
        let z: [f32; MANY] = std::array::from_fn(|_| d.normal().clamp(-1.6, 1.6));
        let (h, age) = (b.height.ln(), g.age.clamp(18.0, 60.0));
        let man = (0.5 + 0.5 * g.sex).clamp(0.0, 1.0);
        let both = |f: &dyn Fn(&crate::survey::Table) -> f32| {
            f(&TABLES[0]) * (1.0 - man) + f(&TABLES[1]) * man
        };
        let w = both(&|t| t.weight[0] + t.weight[1] * h + t.weight[2] * age + t.spread * b.weight);
        let mut rest = Self::rest(b, &z, man);
        // (A tape goes over breasts: two centimetres and a half more around a chest for a deviation of theirs, most of it in front.)
        rest[Of::Chest as usize] += 0.028 * b.bust * (1.0 - man);
        rest[Of::ChestDeep as usize] += 0.040 * b.bust * (1.0 - man);
        Self {
            height: b.height,
            weight: w.exp(),
            of: std::array::from_fn(|k| {
                both(&|t| {
                    let c = &t.by[k];
                    c[0] + c[1] * h + c[2] * w + c[3] * age + c[4] * b.muscle
                })
                .exp()
                    * rest[k].exp()
            }),
        }
    }
    /// What is left of each measure once height, weight, age and strength have had their say: how one pear differs from one apple. What was asked of its outline it has, and every
    /// other measure goes with that as it does in people: the likeliest rest, given those (`B A⁻¹ (asked - drawn)`, from how the measures vary together).
    fn rest(b: &crate::genes::Build, z: &[f32; MANY], man: f32) -> [f32; MANY] {
        let row = |k: usize| -> [f32; MANY] {
            std::array::from_fn(|i| TABLES[0].rest[k][i] * (1.0 - man) + TABLES[1].rest[k][i] * man)
        };
        let l: [[f32; MANY]; MANY] = std::array::from_fn(row);
        let with = |i: usize, j: usize| -> f32 { l[i].iter().zip(&l[j]).map(|(a, b)| a * b).sum() };
        let mut out: [f32; MANY] =
            std::array::from_fn(|k| 0.8 * l[k].iter().zip(z).map(|(l, z)| l * z).sum::<f32>());
        // (One that is not asked for is as it was drawn, and pulls on nothing.)
        let mut a = [[0.0f64; 4]; 3];
        for i in 0..3 {
            a[i][i] = 1.0;
            let (Some(v), k) = (b.outline[i], OUTLINE[i] as usize) else {
                continue;
            };
            for j in 0..3 {
                if b.outline[j].is_some() {
                    a[i][j] = f64::from(with(k, OUTLINE[j] as usize));
                }
            }
            a[i][3] = f64::from(v * with(k, k).sqrt() - out[k]);
        }
        let by = solved(&mut a);
        let was = out;
        for (k, x) in out.iter_mut().enumerate() {
            *x = was[k]
                + (0..3)
                    .filter(|j| b.outline[*j].is_some())
                    .map(|j| with(k, OUTLINE[j] as usize) * by[j] as f32)
                    .sum::<f32>();
        }
        out
    }
    pub fn read(&self, k: Of) -> f32 {
        self.of[k as usize]
    }
    /// How much of a weight is fat (0 to 1), from a height and a waist: Woolcott and Bergman's relative fat mass (2018), measured against X-rays.
    pub fn fat(&self, woman: f32) -> f32 {
        ((64.0 - 20.0 * self.height / self.read(Of::Waist) + 12.0 * woman) / 100.0).clamp(0.05, 0.6)
    }
    /// How thick that fat is under the skin, spread over all of it (metres): four fifths of it are there; Du Bois's formula says how much skin there is.
    pub fn thick(&self, woman: f32) -> f32 {
        let skin = 0.007_184 * self.weight.powf(0.425) * (100.0 * self.height).powf(0.725);
        0.8 * self.fat(woman) * self.weight / 900.0 / skin
    }
}

/// What an outline is asked by: how wide shoulders are, how big a waist, how big hips.
const OUTLINE: [Of; 3] = [Of::Shoulders, Of::Waist, Of::Seat];

/// How a body is drawn out: its ways, then its legs, its arms, its shoulders, its hips and the whole of it, against the ordinary.
const EXTRA: usize = 9 + LIMBS;
/// How many places of a limb are made as big around as they were measured: thigh, knee, calf, ankle, arm, forearm, wrist.
const LIMBS: usize = 7;
const UNKNOWN: usize = WAYS + EXTRA;
#[derive(Debug, Clone, Copy)]
pub struct Shape {
    pub ways: [f32; WAYS],
    /// How long its bones are: thigh and shank, upper arm and forearm, spine.
    pub thigh: f32,
    pub shank: f32,
    pub upper: f32,
    pub lower: f32,
    pub trunk: f32,
    pub shoulders: f32,
    /// How much lower the ends of its shoulders are than on the ordinary body, which was measured arms out.
    pub low: f32,
    pub hips: f32,
    /// How much higher its legs part (metres).
    pub fork: f32,
    pub size: f32,
    /// How much bigger around its limbs are, there (logarithms). What a calf measures says nothing of a chest: without these, the ways of a whole body were bent to give it.
    pub limbs: [f32; LIMBS],
    /// The same for what is over the ends of its shoulders.
    pub caps: f32,
    /// The same all along an arm, at the places of `ALONG`.
    pub along: [f32; ALONG.len()],
}
/// An arm is not told by a tape around its middle and another around its forearm: between them it was drawn in like a waist, a tenth under what people have over an elbow. Where else it is
/// measured: along its upper arm (0) or its forearm (1), how far down that bone, and how big around it is there against its middle, or against its forearm where that is thickest. The means of
/// four bodies that are none of ours: the mean of the Momentum Human Rig, which is one of scans, the man of BodyParts3D, and MakeHuman's man and strong man (a little more over the elbow:
/// it is drawn in by so much once it hangs).
pub const ALONG: [(usize, f32, f32); 8] = [
    (0, 0.45, 1.050),
    (0, 0.70, 0.958),
    (0, 0.80, 0.938),
    (0, 0.90, 0.935),
    (0, 1.00, 0.970),
    (1, 0.07, 1.070),
    (1, 0.15, 1.025),
    (1, 0.40, 0.930),
];
impl Shape {
    fn of(u: &[f32; UNKNOWN]) -> Self {
        Self {
            ways: std::array::from_fn(|k| u[k]),
            thigh: u[WAYS],
            shank: u[WAYS + 1],
            upper: u[WAYS + 2],
            lower: u[WAYS + 3],
            trunk: u[WAYS + 4],
            shoulders: u[WAYS + 5],
            low: 0.0,
            hips: u[WAYS + 6],
            fork: u[WAYS + 7],
            size: u[WAYS + 8],
            limbs: std::array::from_fn(|k| u[WAYS + 9 + k]),
            caps: 0.0,
            along: [0.0; ALONG.len()],
        }
    }
    /// How far each joint is from the one that bears it, against the ordinary.
    fn far(&self) -> [Vec3; JOINTS.len()] {
        let mut s = [Vec3::ONE; JOINTS.len()];
        for side in ["l_", "r_"] {
            let of = |n: &str| joint(&format!("{side}{n}"));
            s[of("uparm")].x = self.shoulders;
            s[of("clavicle")].x = 1.0 + 0.6 * (self.shoulders - 1.0);
            s[of("upleg")].x = self.hips;
            s[of("lowleg")] = Vec3::splat(self.thigh);
            s[of("foot")] = Vec3::splat(self.shank);
            s[of("lowarm")] = Vec3::splat(self.upper);
            s[of("wrist")] = Vec3::splat(self.lower);
        }
        // (Those inside a limb are as far down it as they were.)
        for k in crate::frame::MOVES..JOINTS.len() {
            s[k] = Vec3::splat(match JOINTS[k].0.get(2..7) {
                Some("uparm") => self.upper,
                Some("lowar") => self.lower,
                Some("upleg") => self.thigh,
                _ => self.shank,
            });
        }
        for k in ["spine1", "spine2", "spine3"] {
            s[joint(k)].y = self.trunk;
        }
        s
    }
    /// Its joints, arms out.
    pub fn joints(&self) -> Vec<Vec3> {
        let f = Frame::shipped();
        let far = self.far();
        let mut rest = f.joints.clone();
        for k in 1..rest.len() {
            rest[k] = rest[JOINTS[k].1] + (f.joints[k] - f.joints[JOINTS[k].1]) * far[k];
            if JOINTS[k].0.ends_with("_uparm") {
                rest[k].y -= self.low;
            }
        }
        rest
    }
    /// Where these points of the ordinary body are on it, arms out, before it is made its size. (What is around a bone is drawn out with it.)
    pub fn places(&self, who: impl Iterator<Item = usize>, rest: &[Vec3]) -> Vec<Vec3> {
        let f = Frame::shipped();
        who.map(|i| {
            let q = f.mean[i]
                + f.ways
                    .iter()
                    .zip(&self.ways)
                    .map(|(way, w)| way[i] * *w)
                    .sum::<Vec3>();
            let m = f.mean[i];
            let q = q + Vec3::Y
                * self.fork
                * lisse(0.085, 0.01, m.x.abs())
                * lisse(0.68, 0.80, m.y)
                * lisse(0.93, 0.85, m.y);
            let mut to = drawn_out(q, &f.follows[i], &f.joints, rest);
            // (What a shoulder that is lower, or nearer, brings along goes little by little down a back and a chest: a skin slides over a blade, and there is no step under it.)
            for ((more, from), end) in girdle()[i]
                .iter()
                .zip(["l_clavicle", "r_clavicle"])
                .zip(["l_uparm", "r_uparm"])
            {
                if *more != 0.0 {
                    let [from, end, trunk] = [from, end, "spine3"].map(joint);
                    let a = f.joints[end] - f.joints[from];
                    let t = ((q - f.joints[from]).dot(a) / a.length_squared()).clamp(0.0, 1.0);
                    let went = |k: usize| rest[k] - f.joints[k];
                    to += (went(end) - went(trunk)) * (t * more);
                }
            }
            self.bigger(to, &f.follows[i], rest)
        })
        .collect()
    }
}
impl Shape {
    /// What is around the bones of a limb, further from them or nearer.
    fn bigger(&self, q: Vec3, w: &Follows, rest: &[Vec3]) -> Vec3 {
        // (Each bone, by the joint it leaves and the one it goes to; and how much bigger it is around, along it.)
        static BONES: OnceLock<Vec<[usize; 3]>> = OnceLock::new();
        let bones = BONES.get_or_init(|| {
            let mut v = Vec::new();
            for side in ["l_", "r_"] {
                for (kind, (a, b)) in [
                    ("upleg", "lowleg"),
                    ("lowleg", "foot"),
                    ("uparm", "lowarm"),
                    ("lowarm", "wrist"),
                ]
                .into_iter()
                .enumerate()
                {
                    let of = |n: &str| joint(&format!("{side}{n}"));
                    v.push([of(a), of(b), kind]);
                }
            }
            v
        });
        let [thigh, knee, calf, ankle, arm, forearm, wrist] = self.limbs;
        let mut out = Vec3::ZERO;
        for [from, to, kind] in bones {
            let much: f32 = w
                .iter()
                .filter(|(j, _)| crate::frame::limb(*j) == *from)
                .map(|x| x.1)
                .sum();
            if much <= 0.0 {
                continue;
            }
            let (a, d) = (rest[*from], rest[*to] - rest[*from]);
            let t = (q - a).dot(d) / d.length_squared();
            let go = |knots: &[(f32, f32)]| {
                let k = knots
                    .windows(2)
                    .position(|w| t < w[1].0)
                    .unwrap_or(knots.len() - 2);
                let ((s, x), (e, y)) = (knots[k], knots[k + 1]);
                x + (y - x) * lisse(s, e, t)
            };
            let log = match kind {
                0 => go(&[(0.02, 0.0), (0.36, thigh), (1.0, knee)]),
                1 => go(&[(0.0, knee), (0.33, calf), (0.86, ankle), (1.1, 0.5 * ankle)]),
                2 => {
                    // (What is over the end of a shoulder is on its outside. On the inside of that arm, under an armpit, it is as thick as further down: narrow shoulders do not pinch it.)
                    let across = q - a - d * t;
                    let out = Vec3::new(-d.y * d.x.signum(), d.x.abs(), 0.0).normalize_or(Vec3::Y);
                    let outside = lisse(-0.35, 0.45, across.normalize_or_zero().dot(out));
                    let caps = arm + (self.caps - arm) * outside;
                    let [middle, a, b, c, elbow, ..] = self.along;
                    go(&[
                        (-0.30, 0.0),
                        (0.05, caps),
                        (0.22, caps),
                        (0.58, arm),
                        (1.0, 0.5 * (arm + forearm)),
                    ]) + go(&[
                        (0.25, 0.0),
                        (0.45, middle),
                        (0.58, 0.0),
                        (0.70, a),
                        (0.80, b),
                        (0.90, c),
                        (1.0, elbow),
                    ])
                }
                _ => {
                    let [.., elbow, a, b, c] = self.along;
                    go(&[
                        (0.0, 0.5 * (arm + forearm)),
                        (0.26, forearm),
                        (0.96, wrist),
                        (1.1, 0.0),
                    ]) + go(&[
                        (0.0, elbow),
                        (0.07, a),
                        (0.15, b),
                        (0.26, 0.0),
                        (0.40, c),
                        (0.80, 0.0),
                    ])
                }
            };
            out += (q - a - d * t) * ((log.exp() - 1.0) * much);
        }
        q + out
    }
}
/// How much more, or less, each point of the ordinary body goes with each shoulder than its bones say, for what goes with a shoulder to end nowhere: between an arm, a neck and a waist, it
/// is as even as it can be.
fn girdle() -> &'static [[f32; 2]] {
    static MORE: OnceLock<Vec<[f32; 2]>> = OnceLock::new();
    MORE.get_or_init(|| {
        let f = Frame::shipped();
        let near = crate::sheet::around(f.mean.len(), &f.triangles);
        let share = |i: usize, of: &[&str]| -> f32 {
            f.follows[i]
                .iter()
                .filter(|(j, _)| of.contains(&JOINTS[crate::frame::limb(*j)].0))
                .map(|x| x.1)
                .sum()
        };
        let mut out = vec![[0.0f32; 2]; f.mean.len()];
        for (side, names) in [["l_clavicle", "l_uparm"], ["r_clavicle", "r_uparm"]]
            .iter()
            .enumerate()
        {
            let was: Vec<f32> = (0..f.mean.len()).map(|i| share(i, names)).collect();
            let free: Vec<bool> = (0..f.mean.len())
                .map(|i| {
                    let trunk = share(
                        i,
                        &[
                            "l_clavicle",
                            "r_clavicle",
                            "spine0",
                            "spine1",
                            "spine2",
                            "spine3",
                        ],
                    );
                    trunk > 0.65 && f.mean[i].y > 0.98 && f.mean[i].y < 1.44
                })
                .collect();
            let mut is = was.clone();
            // (Each point in its turn, a little further than the mean of those around it: that is as even as after thousands of plain means.)
            let who: Vec<usize> = (0..is.len())
                .filter(|i| free[*i] && !near[*i].is_empty())
                .collect();
            for _ in 0..400 {
                for i in &who {
                    let m = near[*i].iter().map(|j| is[*j as usize]).sum::<f32>()
                        / near[*i].len() as f32;
                    is[*i] += 1.8 * (m - is[*i]);
                }
            }
            for i in 0..was.len() {
                out[i][side] = is[i] - was[i];
            }
        }
        out
    })
}
fn drawn_out(q: Vec3, w: &Follows, was: &[Vec3], rest: &[Vec3]) -> Vec3 {
    static CHILD: OnceLock<Vec<Option<usize>>> = OnceLock::new();
    let child = CHILD.get_or_init(|| {
        (0..JOINTS.len())
            .map(|k| {
                (0..JOINTS.len()).find(|c| {
                    *c != k
                        && JOINTS[*c].1 == k
                        && !matches!(k, crate::frame::NECK | crate::frame::HEAD | 0..=4)
                        && JOINTS[k].0[2..].parse::<u8>().is_err()
                })
            })
            .collect()
    });
    w.iter()
        .map(|(j, much)| {
            let j = crate::frame::limb(j);
            let d = q - was[j];
            let more = child[j].map_or(Vec3::ZERO, |c| {
                let (a, b) = (was[c] - was[j], rest[c] - rest[j]);
                (b - a) * (d.dot(a) / a.length_squared().max(1e-9)).clamp(0.0, 1.0)
            });
            (rest[j] + d + more) * much
        })
        .sum()
}

/// A tape around a body: where it crosses the sides of its triangles, and the way it lies across.
struct Tape {
    at: Vec<(usize, usize, f32)>,
    across: [Vec3; 2],
}
impl Tape {
    fn around(at: Vec3, along: Vec3, keeps: impl Fn(usize) -> bool) -> Self {
        let f = Frame::shipped();
        let along = along.normalize();
        let high = |i: u32| (f.mean[i as usize] - at).dot(along);
        let mut v = Vec::new();
        for t in &f.triangles {
            if !t.iter().all(|i| keeps(*i as usize)) {
                continue;
            }
            for k in 0..3 {
                let (i, j) = (t[k], t[(k + 1) % 3]);
                let (a, b) = (high(i), high(j));
                if i < j && a * b < 0.0 {
                    v.push((i as usize, j as usize, a / (a - b)));
                }
            }
        }
        assert!(v.len() > 8, "a tape at {at} goes around nothing");
        // (Sideways, and forward.)
        let x = (Vec3::X - along * along.x).normalize_or(Vec3::Z);
        Self {
            at: v,
            across: [x, along.cross(x)],
        }
    }
    fn on(&self, p: &impl Fn(usize) -> Vec3) -> Vec<Vec2> {
        self.at
            .iter()
            .map(|(i, j, t)| {
                let q = p(*i).lerp(p(*j), *t);
                Vec2::new(q.dot(self.across[0]), q.dot(self.across[1]))
            })
            .collect()
    }
}
/// How long a tape drawn tight around these points is: it does not follow a hollow.
pub(crate) fn tight(mut p: Vec<Vec2>) -> f32 {
    p.sort_by(|a, b| a.x.total_cmp(&b.x).then(a.y.total_cmp(&b.y)));
    let mut sum = 0.0;
    for turn in 0..2 {
        let mut hull: Vec<Vec2> = Vec::new();
        for q in &p {
            while hull.len() > 1
                && (hull[hull.len() - 1] - hull[hull.len() - 2]).perp_dot(*q - hull[hull.len() - 1])
                    <= 0.0
            {
                hull.pop();
            }
            hull.push(*q);
        }
        sum += hull.windows(2).map(|w| w[0].distance(w[1])).sum::<f32>();
        if turn == 0 {
            p.reverse();
        }
    }
    sum
}
/// How large what these triangles hold is there, cut across that way (square metres): nothing if they do not go all the way round.
pub fn section(p: &[Vec3], triangles: &[[u32; 3]], at: Vec3, along: Vec3) -> Option<f32> {
    let x = along.any_orthonormal_vector();
    let y = along.cross(x);
    let (mut sum, mut round) = (0.0f32, 0.0f32);
    for t in triangles {
        let q = t.map(|i| p[i as usize]);
        let mut cut = [Vec2::ZERO; 2];
        let mut many = 0;
        for k in 0..3 {
            let (a, b) = (q[k] - at, q[(k + 1) % 3] - at);
            let (h, l) = (a.dot(along), b.dot(along));
            if (h > 0.0) != (l > 0.0) {
                let c = a.lerp(b, h / (h - l));
                // (Each side is gone along the same way round, whichever of its triangle's sides comes first.)
                cut[usize::from(h > 0.0)] = Vec2::new(c.dot(x), c.dot(y));
                many += 1;
            }
        }
        if many == 2 {
            sum += 0.5 * cut[0].perp_dot(cut[1]);
            round += cut[0].angle_to(cut[1]);
        }
    }
    ((round.abs() - std::f32::consts::TAU).abs() < 0.05).then_some(sum.abs())
}
/// How long a tape is around these points, there and across that way.
pub fn girth(
    p: &[Vec3],
    triangles: &[[u32; 3]],
    at: Vec3,
    along: Vec3,
    keeps: impl Fn(Vec3) -> bool,
) -> f32 {
    let x = (Vec3::X - along * along.x).normalize_or(Vec3::Z);
    let y = along.cross(x);
    let mut v = Vec::new();
    for t in triangles {
        let q = t.map(|i| p[i as usize]);
        if !q.iter().all(|q| keeps(*q)) {
            continue;
        }
        for k in 0..3 {
            let (a, b) = (q[k], q[(k + 1) % 3]);
            let (h, l) = ((a - at).dot(along), (b - at).dot(along));
            if h * l < 0.0 {
                let c = a.lerp(b, h / (h - l));
                v.push(Vec2::new(c.dot(x), c.dot(y)));
            }
        }
    }
    tight(v)
}
fn wide(p: &[Vec2], k: usize) -> f32 {
    let (a, b) = p
        .iter()
        .fold((f32::MAX, f32::MIN), |a, q| (a.0.min(q[k]), a.1.max(q[k])));
    b - a
}

/// Every tape and every point that is measured from.
struct Kit {
    tapes: [Tape; 10],
    acromion: usize,
    crotch: usize,
    knee: usize,
    notch: usize,
    sole: Vec<usize>,
    foot: Vec<usize>,
    tip: usize,
    /// All the points they need.
    who: Vec<usize>,
    /// More tapes, one over the other from the hips to under the chest, by which a trunk is known to have no dent.
    levels: Vec<Tape>,
    of_levels: Vec<usize>,
    /// Those of `ALONG`.
    along: Vec<Tape>,
}
/// Where those are on the ordinary body: from there, each so much over the last.
const LEVELS: (f32, f32, usize) = (0.955, 0.036, 9);
const AROUND: [Of; 10] = [
    Of::Chest,
    Of::Waist,
    Of::Seat,
    Of::Thigh,
    Of::Knee,
    Of::Calf,
    Of::Ankle,
    Of::Arm,
    Of::Forearm,
    Of::Wrist,
];
/// What is solved for, and what an arm that is measured bent and hard is, when it hangs. (Not the shoulders over their muscles, by which the solved ones are judged; nor how wide a chest is, which is taken between the arms.)
const SOUGHT: [Of; 25] = [
    Of::Chest,
    Of::Waist,
    Of::Seat,
    Of::Thigh,
    Of::Knee,
    Of::Calf,
    Of::Ankle,
    Of::Arm,
    Of::Forearm,
    Of::Wrist,
    Of::Shoulders,
    Of::WaistWide,
    Of::SeatWide,
    Of::ChestDeep,
    Of::WaistDeep,
    Of::SeatDeep,
    Of::Crotch,
    Of::KneeHigh,
    Of::WaistHigh,
    Of::Foot,
    Of::Hand,
    Of::UpperArm,
    Of::LowerArm,
    Of::KneeJoint,
    Of::NotchHigh,
];
fn relaxed(k: Of) -> f32 {
    match k {
        Of::Arm => 0.93,
        // (With a clenched fist it is a tenth bigger around than one that hangs.)
        Of::Forearm => 0.92,
        _ => 1.0,
    }
}

/// The point that is on the top of the left shoulder, at the end of its collarbone.
pub fn acromion() -> usize {
    Kit::shipped(false).acromion
}
/// The point over the notch of its breastbone.
pub fn notch() -> usize {
    Kit::shipped(false).notch
}
impl Kit {
    /// (A chest is measured over its tips: a woman's are lower.)
    fn shipped(woman: bool) -> &'static Self {
        static ONCE: [OnceLock<Kit>; 2] = [OnceLock::new(), OnceLock::new()];
        ONCE[usize::from(woman)].get_or_init(|| {
            let f = Frame::shipped();
            let on = |names: &'static [&'static str]| {
                move |i: usize| {
                    f.follows[i]
                        .iter()
                        .filter(|(j, _)| names.iter().any(|n| JOINTS[*j].0.contains(n)))
                        .map(|(_, m)| m)
                        .sum::<f32>()
                }
            };
            const ARM: &[&str] = &[
                "uparm", "lowarm", "wrist", "thumb", "index", "middle", "ring", "pinky",
            ];
            let trunk = |i: usize| on(ARM)(i) < 0.6;
            let left = |i: usize| f.mean[i].x > 0.0;
            let leg = |i: usize| left(i) && on(ARM)(i) < 0.3;
            let arm = |i: usize| left(i) && on(ARM)(i) > 0.4;
            let j = |n: &str| f.joints[joint(n)];
            let level = |y: f32| Vec3::new(0.0, y, 0.0);
            let (s, e, w) = (j("l_uparm"), j("l_lowarm"), j("l_wrist"));
            let tapes = [
                Tape::around(level(if woman { 1.245 } else { 1.272 }), Vec3::Y, trunk),
                Tape::around(level(1.048), Vec3::Y, trunk),
                Tape::around(level(0.915), Vec3::Y, trunk),
                Tape::around(level(0.782), Vec3::Y, leg),
                Tape::around(level(0.545), Vec3::Y, leg),
                Tape::around(level(0.365), Vec3::Y, leg),
                Tape::around(level(0.140), Vec3::Y, leg),
                Tape::around(s.lerp(e, 0.58), e - s, arm),
                Tape::around(e.lerp(w, 0.26), w - e, arm),
                Tape::around(e.lerp(w, 0.96), w - e, arm),
            ];
            let along: Vec<Tape> = ALONG
                .iter()
                .map(|(bone, t, _)| {
                    let (a, b) = [(s, e), (e, w)][*bone];
                    Tape::around(a.lerp(b, *t), b - a, arm)
                })
                .collect();
            let near = |q: Vec3| {
                (0..f.mean.len())
                    .min_by(|a, b| {
                        f.mean[*a]
                            .distance_squared(q)
                            .total_cmp(&f.mean[*b].distance_squared(q))
                    })
                    .unwrap_or(0)
            };
            // (Between the legs: the lowest point of the middle.)
            let crotch = (0..f.mean.len())
                .filter(|i| {
                    f.mean[*i].x.abs() < 0.006 && f.mean[*i].y > 0.6 && f.mean[*i].z.abs() < 0.05
                })
                .min_by(|a, b| f.mean[*a].y.total_cmp(&f.mean[*b].y))
                .unwrap_or(0);
            let foot: Vec<usize> = (0..f.mean.len())
                .filter(|i| left(*i) && f.mean[*i].y < 0.07)
                .collect();
            let sole: Vec<usize> = foot
                .iter()
                .copied()
                .filter(|i| f.mean[*i].y < 0.004)
                .collect();
            let m3 = j("l_middle3");
            let tip = (0..f.mean.len())
                .filter(|i| f.mean[*i].distance(m3) < 0.05)
                .max_by(|a, b| f.mean[*a].distance(w).total_cmp(&f.mean[*b].distance(w)))
                .unwrap_or(0);
            let notch = near(Vec3::new(0.0, 1.402, 0.085));
            let (acromion, knee) = (
                near(Vec3::new(0.185, 1.462, -0.028)),
                near(Vec3::new(0.133, 0.484, 0.06)),
            );
            let mut who: Vec<usize> = tapes
                .iter()
                .chain(&along)
                .flat_map(|t| t.at.iter().flat_map(|(i, j, _)| [*i, *j]))
                .chain([acromion, crotch, knee, notch, tip])
                .chain(foot.iter().copied())
                .collect();
            who.sort_unstable();
            who.dedup();
            let levels: Vec<Tape> = (0..LEVELS.2)
                .map(|k| Tape::around(level(LEVELS.0 + LEVELS.1 * k as f32), Vec3::Y, trunk))
                .collect();
            let mut of_levels: Vec<usize> = levels
                .iter()
                .flat_map(|t| t.at.iter().flat_map(|(i, j, _)| [*i, *j]))
                .collect();
            of_levels.sort_unstable();
            of_levels.dedup();
            Self {
                along,
                levels,
                of_levels,
                tapes,
                acromion,
                crotch,
                knee,
                notch,
                sole,
                foot,
                tip,
                who,
            }
        })
    }
    /// How much its outline turns from one level to the next, in girth, in width and in depth, told by the logarithm.
    fn bends(&self, s: &Shape) -> Vec<f32> {
        let turns = |s: &Shape| -> Vec<f32> {
            let p = s.places(self.of_levels.iter().copied(), &s.joints());
            let at = |i: usize| p[self.of_levels.binary_search(&i).unwrap_or(0)];
            let l: Vec<[f32; 3]> = self
                .levels
                .iter()
                .map(|t| {
                    let l = t.on(&at);
                    [wide(&l, 0).ln(), wide(&l, 1).ln(), tight(l).ln()]
                })
                .collect();
            l.windows(3)
                .flat_map(|w| {
                    std::array::from_fn::<f32, 3, _>(|k| w[0][k] + w[2][k] - 2.0 * w[1][k])
                })
                .collect()
        };
        turns(s)
    }
    /// How big around its arm is at the places of `ALONG`.
    fn arms(&self, s: &Shape, raised: &[Vec3]) -> [f32; ALONG.len()] {
        let rest = s.joints();
        let p: Vec<Vec3> = s
            .places(self.who.iter().copied(), &rest)
            .into_iter()
            .zip(raised)
            .map(|(p, h)| p * s.size + *h)
            .collect();
        let at = |i: usize| p[self.who.binary_search(&i).unwrap_or(0)];
        std::array::from_fn(|k| tight(self.along[k].on(&at)))
    }
    /// What a shape measures. `raised`: how far what lies on it moves each of the points needed.
    fn take(&self, s: &Shape, raised: &[Vec3]) -> [f32; MANY] {
        let rest = s.joints();
        let p: Vec<Vec3> = s
            .places(self.who.iter().copied(), &rest)
            .into_iter()
            .zip(raised)
            .map(|(p, h)| p * s.size + *h)
            .collect();
        let at = |i: usize| p[self.who.binary_search(&i).unwrap_or(0)];
        let mut out = [0.0; MANY];
        let loops: Vec<Vec<Vec2>> = self.tapes.iter().map(|t| t.on(&at)).collect();
        for (k, l) in AROUND.iter().zip(&loops) {
            out[*k as usize] = tight(l.clone());
        }
        for (k, (x, z)) in [
            (Of::ChestWide, Of::ChestDeep),
            (Of::WaistWide, Of::WaistDeep),
            (Of::SeatWide, Of::SeatDeep),
        ]
        .into_iter()
        .enumerate()
        {
            out[x as usize] = wide(&loops[k], 0);
            out[z as usize] = wide(&loops[k], 1);
        }
        let ground = self.sole.iter().map(|i| at(*i).y).fold(f32::MAX, f32::min);
        let j = |n: &str| rest[joint(n)] * s.size;
        // (Its legs are a little apart: heights are taken along them.)
        let hip = j("l_upleg");
        let long = |q: Vec3| {
            let leg = hip.distance(j("l_foot")) / (hip.y - j("l_foot").y);
            (q.y.min(hip.y) - ground) * leg + (q.y - hip.y).max(0.0)
        };
        out[Of::Crotch as usize] = long(at(self.crotch));
        out[Of::KneeHigh as usize] = long(at(self.knee));
        out[Of::WaistHigh as usize] = {
            let n = self.tapes[1].at.len() as f32;
            long(
                Vec3::Y
                    * self.tapes[1]
                        .at
                        .iter()
                        .map(|(i, j, t)| at(*i).lerp(at(*j), *t).y)
                        .sum::<f32>()
                    / n,
            )
        };
        out[Of::Shoulders as usize] = 2.0 * at(self.acromion).x;
        let (e, w) = (j("l_lowarm"), j("l_wrist"));
        out[Of::Sleeve as usize] = at(self.acromion).distance(e) + e.distance(w);
        out[Of::UpperArm as usize] = {
            // (It is measured on an arm that hangs, from the end of the shoulder blade down to the top of the radius, eleven millimetres under the middle of the elbow. Taken here, arms
            // out, it would be short of three centimetres, and whoever is made to have them has arms that no one has.)
            let turn = j("l_uparm");
            let hangs = Vec3::new(0.17, -0.985, 0.0) * turn.distance(e);
            at(self.acromion).distance(turn + hangs) + 0.011
        };
        // (A wrist turns a little past the end of the bone that is measured to.)
        out[Of::LowerArm as usize] = e.distance(w) - 0.012;
        out[Of::KneeJoint as usize] = long(j("l_lowleg"));
        out[Of::NotchHigh as usize] = long(at(self.notch));
        out[Of::Foot as usize] = {
            let z: Vec<Vec2> = self.foot.iter().map(|i| Vec2::splat(at(*i).z)).collect();
            wide(&z, 0) * 1.03
        };
        // (From the end of the bone of the forearm, a little before the joint.)
        out[Of::Hand as usize] = 1.05 * w.distance(at(self.tip));
        out
    }
}

/// The shape that has these measures: least squares on how far each is from its own (six thousandths count as much as one deviation of a way of the body), by a few steps of Gauss and
/// Newton. `raised`: how far what lies on it moves each of its points (metres); `neck`: how high the middle of its neck stands over the ground, which its head leaves to it.
pub fn fitted(
    g: &Genes,
    m: &Measures,
    raised: &[Vec3],
    neck: f32,
    over: f32,
) -> (Shape, [f32; MANY]) {
    let kit = Kit::shipped(g.sex < 0.0);
    let raised: Vec<Vec3> = kit.who.iter().map(|i| raised[*i]).collect();
    let b = &g.build;
    let mut like = [0.0f32; UNKNOWN];
    let mut free = [0.8f32; UNKNOWN];
    for (l, w) in like.iter_mut().zip(&b.ways) {
        *l = 0.35 * w;
    }
    (like[0], like[1], like[2]) = (0.8 * b.weight, -g.sex, -0.5 * b.muscle);
    (free[0], free[1], free[2]) = (1.2, 0.7, 0.9);
    for k in 0..LIMBS {
        free[WAYS + 9 + k] = 0.12;
    }
    for k in 0..EXTRA - LIMBS {
        like[WAYS + k] = 1.0;
        free[WAYS + k] = [0.06, 0.06, 0.06, 0.06, 0.06, 0.08, 0.06, 0.004, 0.10][k];
    }
    like[WAYS + 7] = 0.0;
    like[WAYS + 8] = (neck / over).clamp(0.7, 1.4);
    // (The outline of someone of this sex and as heavy, before any measure is taken.)
    let plain = {
        let mut u = like;
        u[2..WAYS].fill(0.0);
        kit.bends(&Shape::of(&u))
    };
    let miss = |u: &[f32; UNKNOWN]| -> Vec<f32> {
        let s = Shape::of(u);
        let has = kit.take(&s, &raised);
        let mut r: Vec<f32> = SOUGHT
            .iter()
            .map(|k| {
                let to = m.read(*k) * relaxed(*k);
                // (A bone is measured to the skin over it, and through it: what is taken between joints is less sure than a tape.)
                let sure = match k {
                    // (Women were measured in what holds their breasts up and in; these hang free.)
                    Of::Chest if g.sex < 0.0 => 0.018,
                    Of::ChestDeep if g.sex < 0.0 => 0.055,
                    Of::Shoulders | Of::Hand | Of::Foot => 0.025,
                    Of::ChestDeep | Of::KneeHigh | Of::WaistHigh => 0.030,
                    Of::WaistWide => 0.025,
                    // (Taken between two boards that press: less than what a shape has.)
                    Of::WaistDeep => 0.035,
                    Of::SeatWide | Of::SeatDeep => 0.050,
                    Of::UpperArm | Of::LowerArm | Of::KneeJoint => 0.012,
                    Of::Crotch => 0.004,
                    Of::Ankle | Of::NotchHigh => 0.010,
                    _ => 0.009,
                };
                (has[*k as usize] / to).ln() / sure
            })
            .collect();
        // (Whatever it measures, it has no dent: a waist is not drawn in at the level of the tape alone.)
        r.extend(
            kit.bends(&s)
                .iter()
                .zip(&plain)
                .map(|(a, b)| (a - b) / 0.010),
        );
        // Its height is what was asked, to the millimetre.
        let rest = s.joints();
        let sole = s
            .places(kit.sole.iter().copied(), &rest)
            .iter()
            .map(|q| q.y)
            .fold(f32::MAX, f32::min);
        r.push(((over - sole) * s.size / neck).ln() / 0.000_5);
        r
    };
    let mut u = like;
    for _ in 0..8 {
        let r = miss(&u);
        let slopes: Vec<Vec<f32>> = crate::rays::each(UNKNOWN, |k| {
            let step = free[k] * 0.1;
            let mut v = u;
            v[k] += step;
            miss(&v)
                .iter()
                .zip(&r)
                .map(|(a, b)| (a - b) / step)
                .collect()
        });
        // (The normal equations, each unknown counted in its own deviations; solved by Cholesky.)
        let mut a = [[0.0f64; UNKNOWN + 1]; UNKNOWN];
        for i in 0..UNKNOWN {
            for j in 0..UNKNOWN {
                a[i][j] = slopes[i]
                    .iter()
                    .zip(&slopes[j])
                    .map(|(x, y)| f64::from(x * y))
                    .sum::<f64>()
                    * f64::from(free[i] * free[j]);
            }
            a[i][i] += 1.0;
            a[i][UNKNOWN] = -slopes[i]
                .iter()
                .zip(&r)
                .map(|(x, y)| f64::from(x * y))
                .sum::<f64>()
                * f64::from(free[i])
                - f64::from((u[i] - like[i]) / free[i]);
        }
        let by = solved(&mut a);
        for k in 0..UNKNOWN {
            u[k] += by[k] as f32 * free[k];
        }
    }
    let mut s = Shape::of(&u);
    for _ in 0..5 {
        let has = kit.take(&s, &raised);
        let arm = kit.arms(&s, &raised);
        for (k, (bone, _, much)) in ALONG.iter().enumerate() {
            let of = [Of::Arm, Of::Forearm][*bone] as usize;
            s.along[k] = (s.along[k] + 0.9 * (has[of] * much / arm[k]).ln()).clamp(-0.3, 0.3);
        }
    }
    let has = kit.take(&s, &raised);
    (s, has)
}
/// A system whose matrix is symmetric and positive, its right side last in each row.
fn solved<const N: usize, const M: usize>(a: &mut [[f64; M]; N]) -> [f64; N] {
    for i in 0..N {
        let p = a[i][i];
        let (above, below) = a.split_at_mut(i + 1);
        for row in below {
            let k = row[i] / p;
            for (x, y) in row.iter_mut().zip(&above[i]).skip(i) {
                *x -= k * y;
            }
        }
    }
    let mut x = [0.0; N];
    for i in (0..N).rev() {
        x[i] = (a[i][N] - (i + 1..N).map(|j| a[i][j] * x[j]).sum::<f64>()) / a[i][i];
    }
    x
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::atlas::Covered;

    #[test]
    fn a_tape_is_drawn_tight() {
        let square = [[0.0, 0.0], [1.0, 0.0], [1.0, 1.0], [0.5, 0.6], [0.0, 1.0]].map(Vec2::from);
        assert!((tight(square.to_vec()) - 4.0).abs() < 1e-5);
    }

    /// Shoulders are lower on people than on the body that was measured with its arms out. What goes down with them does so little by little: from a blade to a waist no skin is pushed into
    /// a step.
    #[test]
    fn a_shoulder_that_is_lower_makes_no_step_in_a_back() {
        let f = Frame::shipped();
        let mut u = [0.0f32; UNKNOWN];
        for k in [0, 1, 2, 3, 4, 5, 6, 8] {
            u[WAYS + k] = 1.0;
        }
        let as_it_is = Shape::of(&u);
        let lower = Shape {
            low: 0.06,
            ..as_it_is
        };
        let of = |s: &Shape| s.places(0..f.mean.len(), &s.joints());
        let (a, b) = (of(&as_it_is), of(&lower));
        // (Under a blade, by a hand and a half: six centimetres at the shoulder are still a few millimetres there, and nothing at the waist.)
        let went = |low: f32, high: f32| -> Vec<f32> {
            (0..f.mean.len())
                .filter(|i| {
                    let q = f.mean[*i];
                    q.z < -0.05 && (0.05..0.10).contains(&q.x) && q.y > low && q.y < high
                })
                .map(|i| a[i].y - b[i].y)
                .collect()
        };
        let (blade, under, waist) = (went(1.30, 1.38), went(1.13, 1.20), went(0.96, 1.02));
        let mean = |v: &[f32]| v.iter().sum::<f32>() / v.len() as f32;
        println!(
            "{:.4} {:.4} {:.4}",
            mean(&blade),
            mean(&under),
            mean(&waist)
        );
        assert!(mean(&blade) > 0.012 && waist.iter().all(|d| d.abs() < 0.001));
        assert!(under.iter().all(|d| *d > 0.002), "{under:?}");
        // (And its shoulder is where it was asked to be.)
        let k = joint("l_uparm");
        assert!((as_it_is.joints()[k].y - lower.joints()[k].y - 0.06).abs() < 1e-5);
    }

    /// A pear and an apple weigh the same: what was asked of an outline it has, to the letter, and the rest goes with it as in people.
    #[test]
    fn an_outline_is_the_one_that_was_asked() {
        for sex in [-1.0f32, 1.0] {
            let mut g = Genes::drawn(9, sex, 30.0, 0.3);
            (g.build.height, g.build.weight) = (1.70, 0.0);
            let of = |asked: [Option<f32>; 3]| {
                let mut g = g.clone();
                g.build.outline = asked;
                Measures::drawn(&g)
            };
            let plain = of([Some(0.0), Some(0.0), Some(0.0)]);
            let pear = of([Some(-1.0), Some(-1.0), Some(1.5)]);
            let apple = of([Some(0.0), Some(1.5), Some(-1.0)]);
            let ratio = |m: &Measures| m.read(Of::Waist) / m.read(Of::Seat);
            println!(
                "{:.3} {:.3} {:.3}",
                ratio(&pear),
                ratio(&plain),
                ratio(&apple)
            );
            assert!(pear.weight == apple.weight);
            assert!(ratio(&pear) < ratio(&plain) - 0.05 && ratio(&apple) > ratio(&plain) + 0.05);
            // (Hips draw thighs with them, a waist its depth.)
            assert!(pear.read(Of::Thigh) > apple.read(Of::Thigh) * 1.03);
            assert!(apple.read(Of::WaistDeep) > pear.read(Of::WaistDeep) * 1.05);
            // As far as was asked, in its own deviations, whatever else was asked and whatever was drawn.
            let table = &TABLES[usize::from(sex > 0.0)];
            for (k, v) in [(Of::Shoulders, -1.0f32), (Of::Waist, -1.0), (Of::Seat, 1.5)] {
                let wide = table.rest[k as usize]
                    .iter()
                    .map(|x| x * x)
                    .sum::<f32>()
                    .sqrt();
                let is = (pear.read(k) / plain.read(k)).ln() / wide;
                assert!((is - v).abs() < 0.01, "{k:?}: {is} for {v}");
            }
            // One that asks for nothing is as it was drawn.
            assert!(of([None; 3]).of == Measures::drawn(&g).of);
        }
    }

    /// Tall and short, thin and heavy, weak and strong, men and women: each body has the measures that were drawn for it, and its shoulders over their muscles, which nothing
    /// was told, are the ones that such people have.
    #[test]
    fn bodies_have_the_measures_of_people() {
        for (seed, sex, age, height, weight, muscle) in [
            (3u64, 1.0f32, 28.0f32, 1.78f32, -0.8f32, 1.0f32),
            (4, 1.0, 55.0, 1.70, 2.0, -0.5),
            (5, 1.0, 22.0, 1.96, -1.5, -0.5),
            (6, -1.0, 30.0, 1.65, -0.6, 0.3),
            (7, -1.0, 45.0, 1.55, 1.8, 0.0),
            (8, -1.0, 24.0, 1.80, -1.4, 1.0),
        ] {
            let mut g = Genes::drawn(seed, sex, age, 0.3);
            (g.build.height, g.build.weight, g.build.muscle) = (height, weight, muscle);
            let m = Measures::drawn(&g);
            let f = Frame::shipped();
            let looks = crate::body::normals(&f.mean, &f.triangles);
            let lift = Covered::of(&g).over(&f.mean, &looks);
            let near = crate::sheet::around(f.mean.len(), &f.triangles);
            let (s, has) = crate::body::shaped(&g, &m, &lift, &near, height - 0.26, 1.464);
            println!(
                "{sex} {height} m {:.0} kg, {:.0} % fat, {:.1} mm: size {:.3} thigh {:.3} shank {:.3} upper {:.3} lower {:.3} trunk {:.3} shoulders {:.3} hips {:.3} ways {:.1?}",
                m.weight,
                100.0 * m.fat((1.0 - sex) / 2.0),
                1000.0 * m.thick((1.0 - sex) / 2.0),
                s.size,
                s.thigh,
                s.shank,
                s.upper,
                s.lower,
                s.trunk,
                s.shoulders,
                s.hips,
                s.ways
            );
            for k in SOUGHT {
                let to = m.read(k) * relaxed(k);
                let off = has[k as usize] / to - 1.0;
                println!("   {k:?} {:.3} {:+.1} %", to, 100.0 * off);
            }
            // The shape of its trunk is that of people: no way it differs by is far out of the ordinary, and it is nowhere drawn in all at once.
            let far = s.ways[3..20].iter().fold(0.0f32, |a, w| a.max(w.abs()));
            let mut plain = s;
            plain.ways = [0.0; WAYS];
            (plain.ways[0], plain.ways[1]) = (0.8 * weight, -sex);
            let [is, was] = [s, plain].map(|s| Kit::shipped(sex < 0.0).bends(&s));
            let dent = is
                .iter()
                .zip(&was)
                .fold(0.0f32, |a, (b, c)| a.max((b - c).abs()));
            println!("   far {far:.2} dent {dent:.4}");
            assert!(far < 2.4, "{sex} {height} {weight}: {far} deviations out");
            assert!(dent < 0.030, "{sex} {height} {weight}: a dent of {dent}");
            // (Its legs are as long as theirs.)
            let off = has[Of::Crotch as usize] / m.read(Of::Crotch) - 1.0;
            assert!(off.abs() < 0.022, "legs of {sex} {height} {weight}: {off}");
            for k in [Of::Chest, Of::Waist, Of::Seat, Of::Thigh, Of::Calf, Of::Arm] {
                let off = has[k as usize] / (m.read(k) * relaxed(k)) - 1.0;
                // (A woman's chest was measured in what holds it.)
                let least = if k == Of::Chest && sex < 0.0 {
                    0.06
                } else {
                    0.045
                };
                assert!(off.abs() < least, "{k:?} of {sex} {height} {weight}: {off}");
            }
        }
    }
}
