//! What a face feels, as the expressions that show it. A smile that is meant lifts the cheeks and narrows the eyes; fear raises the brows and draws them together; no
//! feeling is quite the same on both sides.

use crate::genes::lisse;
use crate::speech::{Play, Pose};

/// The feelings a face knows, by name, each at its fullest.
pub const FEELINGS: [(&str, Pose); 11] = [
    (
        "joy",
        &[
            ("mouthSmile_L", 0.7),
            ("mouthSmile_R", 0.66),
            ("cheekSquint_L", 0.5),
            ("cheekSquint_R", 0.5),
            ("eyeSquint_L", 0.55),
            ("eyeSquint_R", 0.55),
            ("eyeBlink_L", 0.14),
            ("eyeBlink_R", 0.14),
            ("mouthUpperUp_L", 0.26),
            ("mouthUpperUp_R", 0.26),
            ("mouthLowerDown_L", 0.18),
            ("mouthLowerDown_R", 0.18),
            ("jawOpen", 0.05),
        ],
    ),
    (
        "tenderness",
        &[
            ("mouthSmile_L", 0.38),
            ("mouthSmile_R", 0.34),
            ("cheekSquint_L", 0.3),
            ("cheekSquint_R", 0.3),
            ("browInnerUp_L", 0.35),
            ("browInnerUp_R", 0.32),
            ("eyeSquint_L", 0.2),
            ("eyeSquint_R", 0.2),
        ],
    ),
    (
        "anger",
        &[
            ("browDown_L", 0.9),
            ("browDown_R", 0.95),
            ("noseSneer_L", 0.35),
            ("noseSneer_R", 0.4),
            ("eyeSquint_L", 0.4),
            ("eyeSquint_R", 0.4),
            ("mouthPress_L", 0.75),
            ("mouthPress_R", 0.7),
            ("mouthRollLower", 0.25),
            ("mouthFrown_L", 0.35),
            ("mouthFrown_R", 0.35),
            ("mouthShrugLower", 0.25),
        ],
    ),
    (
        "sorrow",
        &[
            ("browInnerUp_L", 0.85),
            ("browInnerUp_R", 0.85),
            ("mouthFrown_L", 0.65),
            ("mouthFrown_R", 0.6),
            ("eyeSquint_L", 0.25),
            ("eyeSquint_R", 0.25),
            ("mouthShrugLower", 0.35),
        ],
    ),
    (
        "surprise",
        &[
            ("browInnerUp_L", 0.85),
            ("browInnerUp_R", 0.85),
            ("browOuterUp_L", 0.85),
            ("browOuterUp_R", 0.85),
            ("eyeWide_L", 1.0),
            ("eyeWide_R", 1.0),
            ("jawOpen", 0.34),
            ("mouthFunnel", 0.22),
        ],
    ),
    (
        "fear",
        &[
            ("browInnerUp_L", 0.9),
            ("browInnerUp_R", 0.9),
            ("browDown_L", 0.3),
            ("browDown_R", 0.3),
            ("browOuterUp_L", 0.35),
            ("browOuterUp_R", 0.35),
            ("eyeWide_L", 0.85),
            ("eyeWide_R", 0.85),
            ("mouthStretch_L", 0.6),
            ("mouthStretch_R", 0.55),
            ("jawOpen", 0.12),
        ],
    ),
    (
        "disgust",
        &[
            ("noseSneer_L", 0.9),
            ("noseSneer_R", 0.8),
            ("browDown_L", 0.5),
            ("browDown_R", 0.5),
            ("mouthUpperUp_L", 0.5),
            ("mouthUpperUp_R", 0.4),
            ("mouthFrown_L", 0.35),
            ("mouthFrown_R", 0.35),
            ("cheekSquint_L", 0.4),
            ("cheekSquint_R", 0.4),
            ("eyeSquint_L", 0.35),
            ("eyeSquint_R", 0.35),
        ],
    ),
    (
        "contempt",
        &[
            ("mouthSmile_L", 0.45),
            ("mouthDimple_L", 0.5),
            ("mouthPress_L", 0.4),
            ("mouthPress_R", 0.2),
            ("browOuterUp_R", 0.3),
            ("eyeSquint_L", 0.25),
            ("eyeSquint_R", 0.2),
        ],
    ),
    (
        "doubt",
        &[
            ("browOuterUp_L", 0.75),
            ("browInnerUp_L", 0.35),
            ("browDown_R", 0.5),
            ("mouthLeft", 0.25),
            ("mouthPress_L", 0.3),
            ("mouthPress_R", 0.3),
            ("eyeSquint_R", 0.3),
        ],
    ),
    (
        "weariness",
        &[
            ("eyeBlink_L", 0.32),
            ("eyeBlink_R", 0.34),
            ("browInnerUp_L", 0.2),
            ("browInnerUp_R", 0.2),
            ("mouthFrown_L", 0.2),
            ("mouthFrown_R", 0.2),
            ("jawOpen", 0.03),
        ],
    ),
    (
        "effort",
        &[
            ("browDown_L", 0.7),
            ("browDown_R", 0.7),
            ("eyeSquint_L", 0.75),
            ("eyeSquint_R", 0.75),
            ("cheekSquint_L", 0.6),
            ("cheekSquint_R", 0.6),
            ("mouthStretch_L", 0.5),
            ("mouthStretch_R", 0.5),
            ("mouthLowerDown_L", 0.45),
            ("mouthLowerDown_R", 0.45),
            ("mouthUpperUp_L", 0.35),
            ("mouthUpperUp_R", 0.35),
            ("noseSneer_L", 0.35),
            ("noseSneer_R", 0.35),
        ],
    ),
];

/// The expressions of this feeling at its fullest.
pub fn feeling(name: &str) -> Option<Pose> {
    FEELINGS.iter().find(|f| f.0 == name).map(|f| f.1)
}

/// Several feelings at once, each more or less: what they share does not go past its end.
pub fn mixed(feelings: &[(&str, f32)]) -> Vec<(&'static str, f32)> {
    let mut out: Vec<(&'static str, f32)> = Vec::new();
    for (name, much) in feelings {
        for (e, w) in feeling(name).unwrap_or_default() {
            let much = much.clamp(0.0, 1.0);
            // (A slight feeling keeps the lips together: they part when it grows.)
            let v = w * if e.starts_with("mouthUpperUp")
                || e.starts_with("mouthLowerDown")
                || *e == "jawOpen"
            {
                much * lisse(0.2, 0.75, much)
            } else {
                much
            };
            match out.iter_mut().find(|x| x.0 == *e) {
                Some(x) => x.1 = (x.1 + v).min(1.0),
                None => out.push((e, v)),
            }
        }
    }
    out
}

/// A face that holds these expressions.
pub fn held(names: &[String], pose: &[(&str, f32)]) -> Play {
    let w: Vec<f32> = names
        .iter()
        .map(|n| pose.iter().filter(|(e, _)| e == n).map(|x| x.1).sum())
        .collect();
    Play {
        times: vec![0.0, 1.0],
        weights: vec![w.clone(), w],
        gaze: vec![[0.0; 2]; 2],
        head: vec![[0.0; 3]; 2],
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::Model;

    #[test]
    fn every_feeling_moves_a_face_that_has_these_expressions() {
        let m = Model::shipped();
        for (name, pose) in FEELINGS {
            for (e, w) in pose {
                assert!(m.expression(e).is_some(), "{name}: {e}");
                assert!((0.0..=1.0).contains(w));
            }
        }
        let both = mixed(&[("joy", 1.0), ("tenderness", 1.0)]);
        assert!(both.iter().all(|x| x.1 <= 1.0) && both.len() > feeling("joy").unwrap().len());
    }
}
