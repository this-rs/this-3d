//! The folds that a face makes when it moves: a forehead that rises, brows that frown, the crow's feet of a smile that is meant, the nose that wrinkles, the line from the nose to
//! the mouth, lips that gather, a chin that puckers. They are a few tenths of a millimetre deep: the shapes of an expression do not have them, `living_folds` (`gpu::SURFACE`)
//! draws them. Here is how much of each there is, from the expressions a face holds.

/// The families of folds, right then left when there are two: the forehead, between the brows, the corner of the eye, the side of the nose, from the nose to the mouth, around the
/// lips, on the chin.
pub const FOLDS: [&str; 12] = [
    "forehead_R",
    "forehead_L",
    "frown_R",
    "frown_L",
    "eye_R",
    "eye_L",
    "nose_R",
    "nose_L",
    "smile_R",
    "smile_L",
    "lips",
    "chin",
];

/// What each expression asks of them.
const ASKED: [(&str, usize, f32); 20] = [
    ("browInnerUp_", 0, 0.75),
    ("browOuterUp_", 0, 0.7),
    ("browDown_", 0, -0.7),
    ("browDown_", 2, 1.0),
    ("browInnerUp_", 2, 0.25),
    ("eyeSquint_", 2, 0.2),
    ("eyeSquint_", 4, 0.8),
    ("cheekSquint_", 4, 0.7),
    ("eyeBlink_", 4, 0.25),
    ("mouthSmile_", 4, 0.25),
    ("noseSneer_", 6, 1.0),
    ("cheekSquint_", 6, 0.25),
    ("mouthSmile_", 8, 0.9),
    ("cheekSquint_", 8, 0.35),
    ("mouthUpperUp_", 8, 0.35),
    ("mouthDimple_", 8, 0.4),
    ("noseSneer_", 8, 0.3),
    ("mouthPress_", 11, 0.25),
    ("mouthFrown_", 11, 0.35),
    ("mouthStretch_", 11, 0.1),
];
/// The same, for those that have no side.
const WHOLE: [(&str, usize, f32); 7] = [
    ("mouthPucker", 10, 1.0),
    ("mouthFunnel", 10, 0.4),
    ("mouthShrugLower", 11, 0.9),
    ("mouthShrugUpper", 11, 0.4),
    ("mouthRollLower", 11, 0.2),
    ("browInnerUp", 0, 0.75),
    ("cheekPuff", 8, -0.8),
];

/// How much of each family (0 to 1) a face makes that holds these expressions.
pub fn folds<'a>(held: impl IntoIterator<Item = (&'a str, f32)>) -> [f32; 12] {
    let mut out = [0.0f32; 12];
    for (name, w) in held {
        if w == 0.0 {
            continue;
        }
        let (stem, side) = match name
            .strip_suffix('R')
            .map(|s| (s, 0))
            .or(name.strip_suffix('L').map(|s| (s, 1)))
        {
            Some((s, k)) if s.ends_with('_') => (s, Some(k)),
            _ => (name, None),
        };
        for (n, f, k) in ASKED {
            if n == stem
                && let Some(s) = side
            {
                out[if f < 10 { f + s } else { f }] += w * k;
            }
        }
        for (n, f, k) in WHOLE {
            if n == name {
                out[f] += w * k;
                if f < 10 {
                    out[f + 1] += w * k;
                }
            }
        }
    }
    out.map(|x| x.clamp(0.0, 1.0))
}

/// The twelve of them in three numbers, five bits each: what `living_folds` takes.
pub fn packed(f: &[f32; 12]) -> [f32; 3] {
    std::array::from_fn(|k| {
        (0..4)
            .map(|i| (f[k * 4 + i].clamp(0.0, 1.0) * 31.0).round() * 32.0f32.powi(i as i32))
            .sum()
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_face_folds_where_it_moves() {
        assert_eq!(folds([]), [0.0; 12]);
        let up = folds([
            ("browInnerUp_L", 0.8),
            ("browInnerUp_R", 0.8),
            ("browOuterUp_L", 0.8),
            ("browOuterUp_R", 0.8),
        ]);
        assert!(up[0] > 0.9 && up[1] > 0.9 && up[8] == 0.0);
        let one = folds([("noseSneer_L", 1.0)]);
        assert!(one[7] == 1.0 && one[6] == 0.0);
        let [a, b, c] = packed(&up);
        assert!(a > 0.0 && a < 1_048_576.0 && a.fract() == 0.0 && b == 0.0 && c == 0.0);
        assert_eq!(((a / 32.0).floor() % 32.0) as i32, 31);
    }
}
