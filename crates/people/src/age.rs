//! What age does to the volumes of a face. Fat goes from the temples and the cheeks, and what is left comes down: the cheek hangs over the fold that goes from the nose to the
//! mouth, the jowl over the jaw; a bag comes under the eye; the neck shows its cords. (The finer folds, a tenth of a millimetre deep, are in the picture of the slopes: `skin`.)

use crate::genes::{Dice, Genes, lisse};
use glam::Vec2;

/// On the picture of the right half of a face: where (one place, or a line), how wide (across, and up for a place), how much the skin rises or sinks at most (millimetres), and
/// the age at which it begins.
struct Change {
    at: &'static [(f32, f32)],
    wide: (f32, f32),
    by: f32,
    from: f32,
}

const CHANGES: [Change; 13] = [
    // From the nose to the mouth: the fold, and the cheek that comes over it.
    Change {
        at: &[
            (405.0, 428.0),
            (391.0, 462.0),
            (375.0, 508.0),
            (364.0, 552.0),
        ],
        wide: (9.0, 9.0),
        by: -1.5,
        from: 27.0,
    },
    Change {
        at: &[
            (372.0, 432.0),
            (358.0, 468.0),
            (342.0, 512.0),
            (334.0, 546.0),
        ],
        wide: (24.0, 24.0),
        by: 1.7,
        from: 30.0,
    },
    // From the corner of the mouth down.
    Change {
        at: &[(383.0, 582.0), (374.0, 612.0), (371.0, 650.0)],
        wide: (8.0, 8.0),
        by: -1.0,
        from: 38.0,
    },
    // Under the eye: the bag, and the hollow that circles it.
    Change {
        at: &[(372.0, 334.0)],
        wide: (46.0, 13.0),
        by: 1.2,
        from: 34.0,
    },
    Change {
        at: &[
            (424.0, 336.0),
            (392.0, 358.0),
            (346.0, 362.0),
            (312.0, 344.0),
        ],
        wide: (10.0, 10.0),
        by: -1.0,
        from: 30.0,
    },
    // The temple, and under the cheekbone.
    Change {
        at: &[(232.0, 214.0)],
        wide: (52.0, 58.0),
        by: -2.2,
        from: 36.0,
    },
    Change {
        at: &[(286.0, 512.0)],
        wide: (56.0, 62.0),
        by: -1.8,
        from: 40.0,
    },
    // The jowl, and the notch before it.
    Change {
        at: &[(330.0, 668.0)],
        wide: (46.0, 40.0),
        by: 2.6,
        from: 40.0,
    },
    Change {
        at: &[(398.0, 706.0)],
        wide: (20.0, 36.0),
        by: -1.4,
        from: 42.0,
    },
    // Under the chin; the cords of the neck.
    Change {
        at: &[(512.0, 786.0)],
        wide: (70.0, 34.0),
        by: 3.0,
        from: 42.0,
    },
    Change {
        at: &[(462.0, 800.0), (446.0, 860.0), (440.0, 930.0)],
        wide: (9.0, 9.0),
        by: 1.3,
        from: 48.0,
    },
    // Between the brows, and the brow that comes down.
    Change {
        at: &[(488.0, 232.0), (484.0, 204.0), (481.0, 176.0)],
        wide: (6.0, 6.0),
        by: -0.55,
        from: 34.0,
    },
    Change {
        at: &[(330.0, 236.0)],
        wide: (44.0, 11.0),
        by: 0.9,
        from: 42.0,
    },
];

/// How each change went on this person: no two age alike, nor quite the same on both sides.
pub struct Aged([[f32; CHANGES.len()]; 2]);

impl Aged {
    pub fn of(g: &Genes) -> Self {
        let mut d = Dice(g.seed ^ 0xA6ED);
        let own: [f32; CHANGES.len()] = std::array::from_fn(|_| d.within(0.55, 1.35));
        Self(std::array::from_fn(|_| {
            std::array::from_fn(|k| {
                own[k]
                    * d.within(0.88, 1.12)
                    * lisse(0.0, 1.0, (g.age - CHANGES[k].from) / 48.0)
                    * if g.age > CHANGES[k].from { 1.0 } else { 0.0 }
            })
        }))
    }

    /// How much the skin rises (or sinks) at this place of the picture, in metres. `side`: 0 on the right of the face, 1 on its left; `p`, folded on the right.
    pub fn rises(&self, p: Vec2, side: usize) -> f32 {
        CHANGES
            .iter()
            .zip(self.0[side.min(1)])
            .filter(|(_, k)| *k > 0.0)
            .map(|(c, k)| {
                let far = if let [(x, y)] = c.at {
                    ((p - Vec2::new(*x, *y)) / Vec2::from(c.wide)).length()
                } else {
                    // (A fold is deepest in its middle, and ends in nothing.)
                    let n = (c.at.len() - 1) as f32;
                    let (d, t) = c
                        .at
                        .windows(2)
                        .enumerate()
                        .map(|(i, w)| {
                            let (a, b) = (Vec2::from(w[0]), Vec2::from(w[1]));
                            let t = ((p - a).dot(b - a) / (b - a).length_squared()).clamp(0.0, 1.0);
                            (p.distance(a.lerp(b, t)), (i as f32 + t) / n)
                        })
                        .fold((f32::MAX, 0.0), |x, y| if y.0 < x.0 { y } else { x });
                    d / c.wide.0 + 0.9 * (2.0 * t - 1.0).abs().powi(4)
                };
                c.by * k * (-far * far).exp()
            })
            .sum::<f32>()
            * 0.001
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_face_changes_with_age_and_not_before() {
        let at = |age: f32| Aged::of(&Genes::drawn(5, 1.0, age, 0.2));
        let fold = Vec2::new(383.0, 486.0);
        assert_eq!(at(20.0).rises(fold, 0), 0.0);
        assert!(at(70.0).rises(fold, 0) < at(45.0).rises(fold, 0) && at(45.0).rises(fold, 0) < 0.0);
        assert!(at(70.0).rises(Vec2::new(330.0, 668.0), 1) > 0.0005);
    }
}
