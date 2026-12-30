//! What a life leaves on a skin. No fold is drawn: each expression shortens the skin somewhere, and which way is read off the shapes the face moves by; this person makes some of
//! them more than others, and more on one side; the years add them up. What a skin made of layers does of it is the same for any surface (`this_3d_surface`): it folds across what
//! presses it, as far apart as each layer is thick, and the solver says which folds there are. So a forehead has its lines, the corner of an eye its rays, a lip its furrows, and
//! no two people the same.
//!
//! What is told by hand: how much of a life goes to each expression, how thick a skin is from place to place (thinnest on a lid, thickest on a nose) and how stiff each layer is
//! beside the one under it. These are orders of size, set so that a forehead has its folds a centimetre apart and the corner of an eye half of that, and judged beside photographs.

use crate::genes::{Dice, Genes, lisse};
use crate::model::{Model, Part};
use crate::neck;
use crate::noise::cloud;
use crate::skin::Flat;
use crate::zones::{self, Place, SIDE};
use glam::{Quat, Vec2, Vec3};
use this_3d_surface::{Ask, Folds, Layer, Load, Sheet, Tensor, Way, fold};

/// The side of the picture on which this is worked out: a cell is a little over a millimetre.
const CELLS: usize = 256;
/// What presses a skin goes on this far under it, in metres.
const OVER: f32 = 0.0025;

/// How much of a life is spent in each expression, beside the others: what most people do of it. (Both sides, for those that have two.)
const MADE: [(&str, f32); 18] = [
    ("browInnerUp_", 1.05),
    ("browOuterUp_", 0.90),
    ("browDown_", 0.62),
    ("eyeSquint_", 0.70),
    ("cheekSquint_", 0.55),
    ("eyeBlink_", 0.22),
    ("mouthSmile_", 0.36),
    ("noseSneer_", 0.13),
    ("mouthFrown_", 0.34),
    ("mouthPress_", 0.24),
    ("mouthStretch_", 0.10),
    ("mouthDimple_", 0.14),
    ("mouthUpperUp_", 0.08),
    ("mouthPucker", 0.52),
    ("mouthFunnel", 0.08),
    ("mouthShrugLower", 0.26),
    ("jawOpen", 0.04),
    ("nod", 0.42),
];

/// How much this person makes of each, on their right and on their left.
#[derive(Debug, Clone, PartialEq)]
pub struct Habits(pub [[f32; 2]; MADE.len()]);

impl Habits {
    pub fn of(g: &Genes) -> Self {
        let mut d = Dice(g.seed ^ 0x4AB1);
        // (A face at ease, or one that says everything.)
        let all = (0.16 * d.normal().clamp(-2.0, 2.0)).exp();
        Self(std::array::from_fn(|k| {
            let own = all * (0.42 * d.normal().clamp(-2.2, 2.2)).exp();
            let side = 0.13 * d.normal().clamp(-2.0, 2.0);
            [1.0 + side, 1.0 - side].map(|s| MADE[k].1 * own * s)
        }))
    }
    /// The same person, who would make this one so many times as much.
    pub fn with(mut self, name: &str, times: f32) -> Self {
        for (k, (n, _)) in MADE.iter().enumerate() {
            if n.trim_end_matches('_') == name {
                self.0[k] = self.0[k].map(|x| x * times);
            }
        }
        self
    }
}

/// How much of what was done to a skin has stayed in it, at this age. (Pigment keeps the sun out of the dermis: the same folds come some years later under a dark skin.)
fn years(g: &Genes) -> f32 {
    let lived = ((g.age - 17.0) / 45.0).max(0.0);
    lived.powf(1.25) * (1.0 - 0.32 * lisse(0.25, 0.85, g.melanin))
}

/// The dermis here, in metres.
fn dermis(z: &Place, corner: f32) -> f32 {
    // (A lip has none of its own to fold: its furrows are of another kind. `skin`)
    if z.lips > 0.5 || z.ear > 0.4 {
        return 0.0;
    }
    let mut h = 1.15f32;
    h += 0.25 * z.cheek + 0.55 * z.nose + 0.15 * z.chin
        - 0.05 * z.forehead
        - 0.25 * z.neck
        - 0.20 * z.moustache;
    h = h + (0.62 - h) * corner;
    (h + (0.36 - h) * z.lid.max(0.7 * z.hollow)) * 0.001
}

/// The folds of the skin of a face, in cells of a picture `CELLS` wide. `point`: what a point of the picture they are for is worth, in metres; what is too fine for it is left out.
pub fn folds(g: &Genes, habits: &Habits, point: f32) -> Folds {
    let m = Model::shipped();
    let mut rest = m.neutral.clone();
    for (way, k) in m.modes.iter().zip(g.shape) {
        for (p, d) in rest.iter_mut().zip(way) {
            *p += *d * k;
        }
    }
    let flat = Flat::of(Part::Face, &m.quads, &m.uv, CELLS);
    let lay = |p: &[Vec3]| -> Vec<Option<Vec3>> {
        (0..CELLS * CELLS)
            .map(|i| flat.covered(i).then(|| flat.read(i, p)))
            .collect()
    };
    let laid = lay(&rest);
    let neutral = lay(&m.neutral);
    let sheet = Sheet::new(CELLS, &laid, 0.02).expect("a picture has two rows");
    let place = |i: usize| {
        let p = sheet.middle(i) * (SIDE / CELLS as f32);
        zones::place(
            Part::Face,
            p,
            neutral[i].unwrap_or_default() * 100.0,
            g.hair.gone,
        )
    };

    // What each expression does, by how much it is made.
    let long = years(g);
    let mut load = Load::none(&sheet);
    let mut press = |moved: &[Vec3], much: f32| {
        let moved: Vec<Vec3> = lay(moved)
            .into_iter()
            .map(Option::unwrap_or_default)
            .collect();
        load.add(&sheet, &moved, Way::Pressed, much);
    };
    for ((stem, _), [right, left]) in MADE.iter().zip(habits.0) {
        if *stem == "nod" {
            continue;
        }
        for (name, shape) in &m.expressions {
            let much = match name.strip_prefix(stem) {
                Some("R") if stem.ends_with('_') => right,
                Some("L") if stem.ends_with('_') => left,
                Some("") => 0.5 * (right + left),
                _ => continue,
            };
            let mut moved = rest.clone();
            for (i, d) in shape.at.iter().zip(&shape.by) {
                moved[*i as usize] += *d;
            }
            press(&moved, much * long);
        }
    }
    // A head that bows, and turns to one side and the other.
    let bow = habits.0[MADE.len() - 1];
    for (axis, angle, much) in [
        (Vec3::X, 0.60f32, 0.5 * (bow[0] + bow[1])),
        (Vec3::Y, 0.8, 0.3 * bow[0]),
        (Vec3::Y, -0.8, 0.3 * bow[1]),
    ] {
        let turn = |k: usize| Quat::from_axis_angle(axis, angle * neck::SHARES[k]);
        let [_, low, high] = neck::JOINTS;
        let moved: Vec<Vec3> = rest
            .iter()
            .zip(&m.neutral)
            .map(|(p, q)| {
                let [chest, neck, head] = neck::follows(*q);
                let by_neck = low + turn(0) * (*p - low);
                let up = low + turn(0) * (high - low);
                let by_head = up + turn(0) * (turn(1) * (*p - high));
                *p * chest + by_neck * neck + by_head * head
            })
            .collect();
        press(&moved, much * long);
    }
    load.spread(&sheet, OVER);

    // What is under a skin goes with the years, and there is too much of it, every way at once.
    let slack = 0.085 * lisse(48.0, 92.0, g.age);
    let old = ((g.age - 25.0) / 45.0).clamp(0.0, 1.2);
    let mut thick = vec![0.0f32; CELLS * CELLS];
    for (i, h) in thick.iter_mut().enumerate() {
        let (Some(frame), Some(q)) = (sheet.frame(i), neutral[i]) else {
            continue;
        };
        let z = place(i);
        let corner = {
            // Around the outer corner of an eye.
            let d = Vec2::new(q.x.abs() * 100.0 - 5.4, q.y * 100.0 - 2.6) / Vec2::new(1.9, 2.2);
            (-d.length_squared()).exp() * lisse(1.0, 3.0, q.z * 100.0)
        };
        *h = dermis(&z, corner) * (1.0 - 0.14 * old);
        // (A brow glides whole on the fat under it; and what is over an eye hangs, and is not held against anything.)
        let over_eye = lisse(2.4, 3.2, q.y * 100.0)
            * lisse(4.6, 3.9, q.y * 100.0)
            * lisse(1.2, 1.8, q.x.abs() * 100.0)
            * lisse(5.6, 4.8, q.x.abs() * 100.0);
        load.ease(i, 1.0 - 0.8 * z.brow.max(over_eye));
        if slack > 0.0 {
            for a in frame {
                let much = slack * (0.45 + 0.7 * z.cheek + 0.5 * z.neck + 0.5 * z.hollow);
                load.on[i].add(&Tensor::along(a, much), 1.0);
            }
        }
    }

    // The dermis on the fat; its upper part, loose, on the rest of it; the epidermis on that.
    let part = |f: &dyn Fn(f32) -> f32| thick.iter().map(|h| f(*h)).collect::<Vec<f32>>();
    let mut layers = vec![Layer::folds(thick.clone(), 15.0, 0.36)];
    let all = [
        Layer::folds(part(&|h| 0.21 * h), 19.0, 0.26),
        Layer::folds(part(&|h| if h > 0.0 { 0.000_066 } else { 0.0 }), 24.0, 0.24),
    ];
    for l in all {
        let mut far: Vec<f32> = (0..thick.len())
            .map(|i| l.apart(i))
            .filter(|a| *a > 0.0)
            .collect();
        far.sort_by(f32::total_cmp);
        if far.get(far.len() / 2).is_some_and(|a| *a > 3.2 * point) {
            layers.push(l);
        }
    }
    let own = (g.seed as u32).wrapping_mul(0x9E37_79B1);
    fold(&Ask {
        sheet: &sheet,
        load: &load,
        layers: &layers,
        uneven: 0.30,
        chance: &|q, size, s| cloud(q, size, own ^ (900 + s)),
        seed: g.seed ^ 0xF01D,
        enough: 1.0,
    })
    .expect("a skin is a surface")
}

/// Where a point of the picture is, in cells: what `Folds::height` is asked.
pub fn cell(p: Vec2) -> Vec2 {
    p * (CELLS as f32 / SIDE)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn of(g: &Genes, habits: &Habits) -> Folds {
        folds(g, habits, 0.000_15)
    }
    fn someone(seed: u64, age: f32) -> Genes {
        Genes::drawn(seed, 1.0, age, 0.1)
            .settled(Model::shipped(), &[])
            .unwrap()
    }
    /// How long the folds of a scale are in a disc of the picture (without those that cross them), and which way they go there (as a tensor: a line has no sense).
    fn within(f: &Folds, scale: usize, at: Vec2, wide: f32) -> (f32, Vec2) {
        let (mut long, mut way) = (0.0, Vec2::ZERO);
        for w in f
            .lines
            .iter()
            .filter(|l| l.scale == scale && !l.crosses)
            .flat_map(|l| l.points.windows(2))
        {
            let (a, b) = (w[0], w[1]);
            if (a * (SIDE / CELLS as f32)).distance(at) < wide {
                let d = b - a;
                let turned = d.y.atan2(d.x) * 2.0;
                long += d.length();
                way += Vec2::new(turned.cos(), turned.sin()) * d.length();
            }
        }
        (long, way / long.max(1e-6))
    }

    #[test]
    fn folds_come_where_faces_have_them_and_nobody_drew_them() {
        let (mut brow, mut frown) = (Vec2::ZERO, Vec2::ZERO);
        let mut rays = 0.0;
        for seed in 0..5 {
            let g = someone(seed, 66.0);
            let f = of(&g, &Habits::of(&g));
            // Across the forehead; up and down between the brows.
            brow += within(&f, 0, Vec2::new(512.0, 105.0), 90.0).1 / 5.0;
            frown += within(&f, 1, Vec2::new(512.0, 212.0), 26.0).1 / 5.0;
            // Away from the corner of an eye.
            let (a, b) = (
                within(&f, 1, Vec2::new(268.0, 232.0), 26.0).1,
                within(&f, 1, Vec2::new(262.0, 330.0), 26.0).1,
            );
            // (Above it a ray rises towards the temple, below it falls.)
            rays += (a.y - b.y) / 10.0;
        }
        assert!(brow.x > 0.75, "a forehead: {brow}");
        assert!(frown.x < -0.3, "between the brows: {frown}");
        assert!(rays > 0.25, "the corner of an eye: {rays}");
    }

    #[test]
    fn a_skin_keeps_more_as_it_lives() {
        let g = |age| someone(4, age);
        let deep = |age| {
            let g = g(age);
            of(&g, &Habits::of(&g))
                .lines
                .iter()
                .filter(|l| l.scale == 0)
                .map(|l| l.deep.iter().sum::<f32>())
                .sum::<f32>()
        };
        let all = [20.0, 38.0, 55.0, 75.0].map(deep);
        assert_eq!(all[0], 0.0);
        assert!(all.windows(2).all(|w| w[0] < w[1]), "{all:?}");
    }

    #[test]
    fn each_makes_faces_of_their_own() {
        let at = |name: &str| MADE.iter().position(|(n, _)| *n == name).unwrap();
        let (frown, smile) = (at("browDown_"), at("mouthSmile_"));
        // How much more someone frowns than they smile, beside what everyone does; and how much more on their right.
        let of = |seed: u64| {
            let h = Habits::of(&Genes::drawn(seed, 1.0, 50.0, 0.1)).0;
            let own = |k: usize| (h[k][0] + h[k][1]) / MADE[k].1;
            (
                (own(frown) / own(smile)).ln(),
                (h[frown][0] / h[frown][1]).ln(),
            )
        };
        let all: Vec<(f32, f32)> = (0..200).map(of).collect();
        let spread = |f: &dyn Fn(&(f32, f32)) -> f32| {
            let mean = all.iter().map(f).sum::<f32>() / 200.0;
            (all.iter().map(|x| (f(x) - mean).powi(2)).sum::<f32>() / 200.0).sqrt()
        };
        let (who, side) = (spread(&|x| x.0), spread(&|x| x.1));
        assert!((0.4..0.8).contains(&who), "from one to another: {who}");
        assert!((0.15..0.4).contains(&side), "from right to left: {side}");
        assert_eq!(of(3), of(3));
    }

    #[test]
    fn whoever_frowns_more_has_more_of_it() {
        let g = someone(9, 50.0);
        let own = Habits::of(&g);
        // How much of it there is between the brows: how deep, all along.
        let at = |h: &Habits| {
            of(&g, h)
                .lines
                .iter()
                .flat_map(|l| l.points.iter().zip(&l.deep))
                .filter(|(p, _)| (**p * 4.0).distance(Vec2::new(512.0, 212.0)) < 30.0)
                .map(|(_, d)| d)
                .sum::<f32>()
        };
        let (less, more) = (
            at(&own.clone().with("browDown", 0.3)),
            at(&own.with("browDown", 2.5)),
        );
        assert!(more > 1.3 * less, "{less} {more}");
    }

    #[test]
    fn no_two_people_have_the_same_folds() {
        // Of the deep folds of one, how much runs within a millimetre of one of the other's.
        let lines = |seed| {
            let g = someone(seed, 62.0);
            of(&g, &Habits::of(&g))
                .into_lines()
                .into_iter()
                .filter(|l| l.scale == 0)
                .flat_map(|l| l.points)
                .collect::<Vec<Vec2>>()
        };
        let all: Vec<_> = (20..25).map(lines).collect();
        let shared = |a: &[Vec2], b: &[Vec2]| {
            a.iter()
                .filter(|p| b.iter().any(|q| p.distance(*q) < 0.8))
                .count() as f32
                / a.len() as f32
        };
        for i in 0..all.len() {
            for j in 0..i {
                let k = shared(&all[i], &all[j]);
                assert!(k < 0.45, "{i} and {j} share {k}");
            }
            // Nor is a face its own mirror.
            let turned: Vec<Vec2> = all[i]
                .iter()
                .map(|p| Vec2::new(CELLS as f32 - p.x, p.y))
                .collect();
            let k = shared(&all[i], &turned);
            assert!(k < 0.6, "{i} mirrors itself: {k}");
        }
    }
}
