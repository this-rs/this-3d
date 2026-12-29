//! What a life leaves on a skin. No fold is drawn: each expression shortens the skin somewhere, and which way is read off the shapes the face moves by; this person makes some of
//! them more than others, and more on one side; the years add them up. What a skin made of layers does of it is the same for any surface (`this_3d_surface`): it folds across what
//! presses it, as far apart as each layer is thick, and the solver says which folds there are. So a forehead has its lines, the corner of an eye its rays, a lip its furrows, and
//! no two people the same.
//!
//! It folds too where flesh that has come down gathers (`age`), and everywhere a little where there is less under it than there was. How thick a skin is, and how old, is told place by
//! place (`years`).
//!
//! What is told by hand: how much of a life goes to each expression, and how stiff each layer is beside the one under it. These are orders of size, set so that a forehead has its folds a centimetre apart and the corner of an eye half of that, and judged beside photographs.

use crate::genes::{Dice, Genes, lisse};
use crate::model::{Model, Part};
use crate::neck;
use crate::noise::cloud;
use crate::skin::Flat;
use crate::years::{Aged, DERMIS, Years};
use crate::zones::{self, Place, SIDE};
use glam::{Quat, Vec2, Vec3};
use this_3d_surface::{Ask, Folds, Layer, Load, Sheet, Tensor, Way, fold};

/// The side of the picture on which this is worked out: a cell is a little over a millimetre.
const CELLS: usize = 256;
/// What presses a skin goes on this far under it, in metres.
const OVER: f32 = 0.0025;

/// How much of what flesh gains where it gathers its skin takes in folds; how much too large a skin is for so much that it was worked; and how far around that goes (metres).
const GATHERS: f32 = 0.45;
const LOOSE: f32 = 0.95;
const WORKED: f32 = 0.006;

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

/// The middle of a cheek, on the neutral head.
const CHEEK: Vec3 = Vec3::new(0.048, -0.012, 0.086);

/// How much of what was done to a skin that is so old has stayed in it.
fn stayed(aged: &Aged) -> f32 {
    ((aged.age - 17.0) / 45.0).max(0.0).powf(1.25)
}

/// The dermis here, in metres: thinner with the years.
fn dermis(z: &Place, aged: &Aged) -> f32 {
    // (A lip has none of its own to fold: its furrows are of another kind. `skin`)
    if z.lips > 0.5 || z.ear > 0.4 {
        return 0.0;
    }
    0.001 * aged.lot[DERMIS] * (1.0 - 0.16 * aged.worn())
}

/// The folds of the skin of a face, in cells of a picture `CELLS` wide. `point`: what a point of the picture they are for is worth, in metres; what is too fine for it is left out.
pub fn folds(g: &Genes, habits: &Habits, point: f32) -> Folds {
    folds_over(g, habits, point, 1.0)
}
/// The same, on a flesh that came down so many times as far as it did.
fn folds_over(g: &Genes, habits: &Habits, point: f32, far: f32) -> Folds {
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

    // How old each place is, as fine as a cell is.
    let years = Years::head(g);
    let aged: Vec<Aged> = neutral
        .iter()
        .map(|q| years.at(q.unwrap_or_default(), 0.0025))
        .collect();

    // What each expression does, by how much it is made.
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
            press(&moved, much);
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
        press(&moved, much);
    }
    load.spread(&sheet, OVER);

    // (A brow glides whole on the fat under it; and what is over an eye hangs, and is not held against anything.)
    let mut thick = vec![0.0f32; CELLS * CELLS];
    for (i, h) in thick.iter_mut().enumerate() {
        let Some(q) = neutral[i].map(|q| q * 100.0) else {
            continue;
        };
        let z = place(i);
        *h = dermis(&z, &aged[i]);
        let over_eye = lisse(2.4, 3.2, q.y)
            * lisse(4.6, 3.9, q.y)
            * lisse(1.2, 1.8, q.x.abs())
            * lisse(5.6, 4.8, q.x.abs());
        load.ease(i, stayed(&aged[i]) * (1.0 - 0.8 * z.brow.max(over_eye)));
    }

    // Where flesh has moved, its skin has too, and does not come back. Where it gathered, a part of the skin folds and the rest grows thick; where it was drawn out, the skin is narrower across,
    // and folds along what draws it, as a curtain does; and all around, by as much as it was worked, there is too much of it, every way at once.
    let down = crate::age::come_down(g, &rest);
    let hung: Vec<Vec3> = rest.iter().zip(&down).map(|(p, d)| *p + *d * far).collect();
    let hung: Vec<Vec3> = lay(&hung)
        .into_iter()
        .map(Option::unwrap_or_default)
        .collect();
    let [gathered, drawn] = [Way::Pressed, Way::Pulled].map(|way| {
        let mut l = Load::none(&sheet);
        l.add(&sheet, &hung, way, 1.0);
        l.spread(&sheet, WORKED);
        l
    });
    for (i, a) in aged.iter().enumerate() {
        let Some([u, v]) = sheet.frame(i) else {
            continue;
        };
        let up = u.cross(v);
        let ((_, g1, g2), (way, d1, d2)) = (gathered.on[i].most([u, v]), drawn.on[i].most([u, v]));
        let worked = (g1 + g2 + d1 + d2).max(0.0);
        // (What was under a skin goes with the years too, and the thinner it is the less it takes to see it.)
        let thin = 1.3 - 0.5 * a.lot[DERMIS];
        let slack = thin * (0.062 * lisse(0.40, 1.35, a.worn()) + LOOSE * a.slack() * worked);
        let on = &mut load.on[i];
        on.add(&gathered.on[i], GATHERS);
        on.add(&Tensor::along(up.cross(way), 0.5 * d1.max(0.0)), a.slack());
        for way in [u, v] {
            on.add(&Tensor::along(way, slack.min(0.30)), 1.0);
        }
    }

    // The dermis on the fat; its upper part, loose, on the rest of it; the epidermis on that.
    let part = |f: &dyn Fn(f32) -> f32| thick.iter().map(|h| f(*h)).collect::<Vec<f32>>();
    // (A skin that has lost its spring keeps more of each fold, and of the finest the most: that is what makes it look worn, more than a few deep lines.)
    let kept = years.at(CHEEK, 0.0).slack().powi(2);
    let mut layers = vec![Layer::folds(thick.clone(), 15.0, 0.17 + 0.10 * kept)];
    let all = [
        Layer::folds(part(&|h| 0.21 * h), 19.0, 0.16 + 0.26 * kept),
        Layer::folds(
            part(&|h| if h > 0.0 { 0.000_066 } else { 0.0 }),
            24.0,
            0.18 + 0.30 * kept,
        ),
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
    fn a_skin_folds_where_its_flesh_has_moved_and_more_and_more() {
        // How deep the finer folds are in all, over a disc of the picture; `far`: how far the flesh came, beside how far it did.
        let there = |age: f32, at: Vec2, far: f32| {
            (0..2)
                .map(|seed| {
                    let g = someone(seed, age);
                    folds_over(&g, &Habits::of(&g), 0.000_15, far)
                        .lines
                        .iter()
                        .filter(|l| l.scale > 0)
                        .flat_map(|l| l.points.iter().zip(&l.deep))
                        .filter(|(p, _)| (**p * (SIDE / CELLS as f32)).distance(at) < 34.0)
                        .map(|(_, d)| d * 1000.0)
                        .sum::<f32>()
                })
                .sum::<f32>()
        };
        let (jowl, brow) = (Vec2::new(320.0, 640.0), Vec2::new(420.0, 110.0));
        let all = [40.0, 60.0, 80.0].map(|age| there(age, jowl, 1.0));
        assert!(
            all[1] > 2.0 * all[0] && all[2] > 1.5 * all[1],
            "with the years: {all:?}"
        );
        // The same skin, on a flesh that had stayed: a jowl would be nearly as smooth as the rest, a forehead as it is.
        let (moved, still) = (
            all[2] / there(80.0, jowl, 0.0),
            there(80.0, brow, 1.0) / there(80.0, brow, 0.0),
        );
        assert!(moved > 1.6 && moved > 1.3 * still, "{moved} {still}");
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
