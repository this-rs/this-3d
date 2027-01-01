//! What a face must be. The model is linear, so any distance between two of its points along an axis is a sum of its genes: a wish (« a nose narrower than
//! three centimetres »), an anatomical need (« the lips meet ») are planes that cut the space of faces, and the face looked for is the nearest one between
//! them all. Hildreth's method finds it, and says which planes leave no room.

use crate::model::{LANDMARKS, MODES, Model};

/// A distance on a face: from one landmark to another, along an axis.
#[derive(Debug, Clone, Copy)]
pub struct Trait {
    pub name: &'static str,
    from: usize,
    to: usize,
    axis: usize,
}

/// The distances a face can be asked for, in metres.
pub const TRAITS: [Trait; 20] = {
    const fn t(name: &'static str, from: usize, to: usize, axis: usize) -> Trait {
        Trait {
            name,
            from,
            to,
            axis,
        }
    }
    [
        t("face width", 1, 15, 0),
        t("jaw width", 4, 12, 0),
        t("chin width", 6, 10, 0),
        t("face height", 8, 27, 1),
        t("nose width", 31, 35, 0),
        t("nose length", 33, 27, 1),
        t("nose tip", 33, 30, 2),
        t("nose bridge", 21, 27, 2),
        t("mouth width", 48, 54, 0),
        t("upper lip", 62, 51, 1),
        t("lower lip", 57, 66, 1),
        t("eye width", 36, 39, 0),
        t("between the eyes", 39, 42, 0),
        t("eye opening", 41, 37, 1),
        t("brow height", 37, 19, 1),
        t("chin forward", 57, 8, 2),
        t("philtrum", 51, 33, 1),
        t("chin height", 8, 57, 1),
        t("mouth corners", 51, 48, 1),
        t("neck width", 68, 69, 0),
    ]
};
/// Two points of the neck, right and left, after the landmarks of the face.
const NECK: [u32; 2] = [1280, 3041];

/// What no living face departs from: the lips meet at rest, all along; an eye is open, and not staring.
const SOUND: [(Trait, f32, f32); 5] = {
    const fn t(from: usize, to: usize, axis: usize) -> Trait {
        Trait {
            name: "a sound face",
            from,
            to,
            axis,
        }
    }
    [
        (t(66, 62, 1), 0.000_0, 0.000_25),
        (t(67, 61, 1), 0.000_0, 0.000_25),
        (t(65, 63, 1), 0.000_0, 0.000_25),
        (t(41, 37, 1), 0.006_2, 0.010_8),
        (t(46, 44, 1), 0.006_2, 0.010_8),
    ]
};
/// No face goes further than this along any one way.
const FAR: f32 = 2.6;

pub fn trait_of(name: &str) -> Option<Trait> {
    TRAITS.iter().copied().find(|t| t.name == name)
}

fn point(k: usize) -> usize {
    (if k < 68 { LANDMARKS[k] } else { NECK[k - 68] }) as usize
}

impl Trait {
    /// Its measure on the neutral face, and what a unit of each gene adds to it.
    pub fn mean(&self, m: &Model) -> f32 {
        m.neutral[point(self.to)][self.axis] - m.neutral[point(self.from)][self.axis]
    }
    pub fn row(&self, m: &Model) -> [f32; MODES] {
        std::array::from_fn(|k| {
            m.modes[k][point(self.to)][self.axis] - m.modes[k][point(self.from)][self.axis]
        })
    }
    pub fn measure(&self, m: &Model, shape: &[f32; MODES]) -> f32 {
        self.mean(m)
            + self
                .row(m)
                .iter()
                .zip(shape)
                .map(|(a, b)| a * b)
                .sum::<f32>()
    }
    /// How much it varies from face to face (one deviation).
    pub fn spread(&self, m: &Model) -> f32 {
        self.row(m).iter().map(|x| x * x).sum::<f32>().sqrt()
    }
}

/// A trait between two measures, in metres.
#[derive(Debug, Clone, Copy)]
pub struct Wish {
    pub what: Trait,
    pub least: f32,
    pub most: f32,
}

impl Wish {
    /// Asked in deviations from the ordinary: `("nose width", 1.0, 3.0)` is a nose that is wide.
    pub fn of(m: &Model, name: &str, least: f32, most: f32) -> Option<Self> {
        let what = trait_of(name)?;
        let (a, s) = (what.mean(m), what.spread(m));
        Some(Self {
            what,
            least: a + least * s,
            most: a + most * s,
        })
    }
}

/// Wishes that no face grants together: the traits that pull against one another, and by how much the nearest face misses each (metres).
#[derive(Debug, Clone, PartialEq)]
pub struct Conflict(pub Vec<(&'static str, f32)>);
impl std::fmt::Display for Conflict {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "no face is all of this at once: ")?;
        for (i, (n, d)) in self.0.iter().enumerate() {
            write!(
                f,
                "{}{n} (off by {:.1} mm)",
                if i > 0 { ", " } else { "" },
                d * 1000.0
            )?;
        }
        Ok(())
    }
}
impl std::error::Error for Conflict {}

/// The face nearest to `from` that keeps between all the planes.
pub fn settle(m: &Model, from: &[f32; MODES], wishes: &[Wish]) -> Result<[f32; MODES], Conflict> {
    struct Plane {
        row: [f32; MODES],
        most: f32,
        pull: f32,
        norm: f32,
        name: &'static str,
        scale: f32,
    }
    let mut planes = Vec::new();
    let mut between = |t: &Trait, least: f32, most: f32| {
        let (row, mean) = (t.row(m), t.mean(m));
        let norm = row.iter().map(|x| x * x).sum::<f32>();
        let scale = norm.sqrt().max(1e-9);
        // (In deviations: every plane weighs the same.)
        for (sign, bound) in [(1.0, most - mean), (-1.0, mean - least)] {
            planes.push(Plane {
                row: row.map(|x| sign * x / scale),
                most: bound / scale,
                pull: 0.0,
                norm: 1.0,
                name: t.name,
                scale,
            });
        }
    };
    for (t, a, b) in &SOUND {
        between(t, *a, *b);
    }
    for w in wishes {
        between(&w.what, w.least, w.most);
    }
    for k in 0..MODES {
        for sign in [1.0, -1.0] {
            let mut row = [0.0; MODES];
            row[k] = sign;
            planes.push(Plane {
                row,
                most: FAR,
                pull: 0.0,
                norm: 1.0,
                name: "a face too far from any",
                scale: 0.0,
            });
        }
    }
    let mut g = *from;
    let off =
        |g: &[f32; MODES], p: &Plane| p.row.iter().zip(g).map(|(a, b)| a * b).sum::<f32>() - p.most;
    for turn in 0..4000 {
        let mut moved = 0.0f32;
        for p in &mut planes {
            let by = (off(&g, p) / p.norm).max(-p.pull);
            if by == 0.0 {
                continue;
            }
            p.pull += by;
            for (x, r) in g.iter_mut().zip(&p.row) {
                *x -= by * r;
            }
            moved = moved.max(by.abs());
        }
        if moved < 1e-6 || (turn > 200 && moved < 1e-5) {
            break;
        }
    }
    let mut missed: Vec<(&'static str, f32)> = Vec::new();
    for p in &planes {
        let d = off(&g, p);
        if d > 0.02 && p.scale > 0.0 {
            let d = d * p.scale;
            match missed.iter_mut().find(|(n, _)| *n == p.name) {
                Some(x) => x.1 = x.1.max(d),
                None => missed.push((p.name, d)),
            }
        }
    }
    if planes.iter().any(|p| p.scale == 0.0 && off(&g, p) > 0.05) && missed.is_empty() {
        missed.push(("a face too far from any", 0.0));
    }
    if missed.is_empty() {
        Ok(g)
    } else {
        Err(Conflict(missed))
    }
}

/// Measured on the actual reconstructed linear source landmarks, not a proof
/// of the final deformed skin, an anatomical system or solver infeasibility.
#[derive(Debug, Clone, PartialEq)]
pub struct SourceMeasure {
    pub trait_name: &'static str,
    pub actual_m: f64,
    pub least_m: f64,
    pub most_m: f64,
    pub tolerance_m: f64,
}

/// Independently evaluate the physical positions of the candidate landmarks.
/// Preserve the existing Hildreth acceptance policy (0.02 deviations and
/// 0.05 coefficient-bound slack); never present that policy as exact equality.
pub(crate) fn verify_source(
    m: &Model,
    shape: &[f32; MODES],
    wishes: &[Wish],
) -> Result<Vec<SourceMeasure>, String> {
    if shape.iter().any(|g| !g.is_finite() || g.abs() > FAR + 0.05) {
        return Err("unverified source coefficient".into());
    }
    let mut measurements = Vec::new();
    for (t, least, most) in SOUND
        .iter()
        .copied()
        .chain(wishes.iter().map(|w| (w.what, w.least, w.most)))
    {
        let reconstruct = |landmark: usize| {
            let at = point(landmark);
            m.modes
                .iter()
                .zip(shape)
                .fold(f64::from(m.neutral[at][t.axis]), |x, (mode, gene)| {
                    x + f64::from(mode[at][t.axis]) * f64::from(*gene)
                })
        };
        let actual_m = reconstruct(t.to) - reconstruct(t.from);
        let tolerance_m = 0.02 * f64::from(t.spread(m).max(1e-9));
        let (least_m, most_m) = (f64::from(least), f64::from(most));
        if !actual_m.is_finite()
            || !least_m.is_finite()
            || !most_m.is_finite()
            || least_m > most_m
            || actual_m < least_m - tolerance_m
            || actual_m > most_m + tolerance_m
        {
            return Err(format!("unverified source landmark: {}", t.name));
        }
        measurements.push(SourceMeasure {
            trait_name: t.name,
            actual_m,
            least_m,
            most_m,
            tolerance_m,
        });
    }
    Ok(measurements)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::genes::Genes;

    #[test]
    fn a_face_is_all_that_is_wished_and_stays_close_to_what_it_was() {
        let m = Model::shipped();
        let g = Genes::drawn(11, 1.0, 40.0, 0.2);
        let wishes = [
            Wish::of(m, "nose width", -2.5, -1.0).unwrap(),
            Wish::of(m, "jaw width", 1.0, 2.5).unwrap(),
        ];
        let s = g.clone().settled(m, &wishes).unwrap();
        for w in &wishes {
            let v = w.what.measure(m, &s.shape);
            assert!(
                v > w.least - 2e-5 && v < w.most + 2e-5,
                "{} : {v}",
                w.what.name
            );
        }
        for (t, a, b) in &SOUND {
            let v = t.measure(m, &s.shape);
            assert!(
                v > a - 2e-5 && v < b + 2e-5,
                "the lips meet, the eyes are open: {v}"
            );
        }
        // What was not asked about hardly moved.
        let t = trait_of("brow height").unwrap();
        assert!((t.measure(m, &s.shape) - t.measure(m, &g.shape)).abs() < t.spread(m));
    }

    #[test]
    fn wishes_that_no_face_grants_are_named() {
        let m = Model::shipped();
        let e = Genes::drawn(4, -1.0, 30.0, 0.5)
            .settled(
                m,
                &[
                    Wish::of(m, "mouth width", 2.0, 3.0).unwrap(),
                    Wish::of(m, "mouth width", -3.0, -2.0).unwrap(),
                ],
            )
            .unwrap_err();
        assert_eq!(e.0[0].0, "mouth width");
        assert!(e.to_string().contains("mouth width"));
    }

    #[test]
    fn a_thousand_people_are_all_sound_and_all_different() {
        let m = Model::shipped();
        let all: Vec<_> = (0..1000)
            .map(|s| Genes::anyone(s).settled(m, &[]).unwrap().shape)
            .collect();
        let nearest = (0..200)
            .map(|i| {
                (0..all.len())
                    .filter(|j| *j != i)
                    .map(|j| {
                        all[i]
                            .iter()
                            .zip(&all[j])
                            .map(|(a, b)| (a - b).powi(2))
                            .sum::<f32>()
                            .sqrt()
                    })
                    .fold(f32::MAX, f32::min)
            })
            .fold(f32::MAX, f32::min);
        assert!(nearest > 4.0, "the two most alike are {nearest} apart");
    }
}
