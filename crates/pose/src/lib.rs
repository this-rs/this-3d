//! Poses, clips and animation graphs on an explicit integer tick clock,
//! without a renderer: the native twin of `web/presentation/pose-blend.js`
//! and `web/presentation/pose-graph.js`.
//!
//! It reads the same `this.pose-graph/1` documents, gives them the same
//! signature, and writes and reads the same states: a graph begun on one side
//! goes on on the other. What one side refuses the other refuses, for the
//! same reason. `scripts/check-pose-parity.mjs` compares the two.
//!
//! Vectors are `[x, y, z]`, rotations unit quaternions `[x, y, z, w]`, values
//! are local to the parent bone, everything is `f64`.

use std::fmt;

mod blend;
mod graph;
mod rig;

pub use blend::{
    Blend1D, Layer, MAX_KEYS, MAX_LAYERS, MAX_SAMPLES, RootKey, RootSample, RootTrack, Sample1D,
    blend_poses, blend_space_1d, root_motion_delta, sample_root_track, slerp_rotation,
    without_root_motion,
};
pub use graph::{
    Entry, GRAPH_FORMAT, GraphState, MAX_BLEND_SAMPLES, MAX_CLIPS, MAX_CONDITIONS, MAX_EVENTS,
    MAX_FADE_DEPTH, MAX_FADE_TICKS, MAX_GRID, MAX_JOURNAL, MAX_PARAMETERS, MAX_SMOOTH_TICKS,
    MAX_STATES, MAX_TRANSITIONS, PoseGraph, Posed, Transition,
};
pub use rig::{
    Bone, MAX_CLIP_KEYS, MAX_CLIP_TICKS, MAX_MORPHS, PoseClip, Rig, resolve_rig_pose,
    sample_pose_clip,
};

pub type Vec3 = [f64; 3];
/// Unit quaternion `[x, y, z, w]`; `q` and `-q` are the same rotation.
pub type Quat = [f64; 4];

pub const MAX_BONES: usize = 256;
/// Largest accepted coordinate magnitude.
pub const COORDINATE_LIMIT: f64 = 1e6;
/// Last tick of the clock.
pub const MAX_TICK: u32 = 0x7fff_ffff;

/// The local values of one bone. What is absent is left to the other operand.
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct BonePose {
    pub rotation: Option<Quat>,
    pub position: Option<Vec3>,
    pub scale: Option<Vec3>,
}

/// Bones by name, in the order they were given.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Pose(pub Vec<(String, BonePose)>);

impl Pose {
    pub fn get(&self, bone: &str) -> Option<&BonePose> {
        self.0
            .iter()
            .find(|(name, _)| name == bone)
            .map(|(_, value)| value)
    }
}

/// Named weights within 0..1.
pub type Morphs = Vec<(String, f64)>;

/// A refusal: its text says what is wrong and, in a document, where.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct PoseError(pub String);

impl fmt::Display for PoseError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.0)
    }
}

impl std::error::Error for PoseError {}

/// `Err` with the path of the fault, unless `ok`.
fn need(ok: bool, path: impl fmt::Display, message: impl fmt::Display) -> Result<(), PoseError> {
    if ok {
        Ok(())
    } else {
        Err(PoseError(format!("pose-graph: {path}: {message}")))
    }
}

fn within(v: f64, min: f64, max: f64) -> bool {
    v.is_finite() && v >= min && v <= max
}

fn norm(v: &[f64]) -> f64 {
    v.iter().map(|x| x * x).sum::<f64>().sqrt()
}

fn unit(q: Quat) -> Quat {
    let n = norm(&q);
    q.map(|v| v / n)
}

fn dot4(a: &Quat, b: &Quat) -> f64 {
    a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3]
}

fn is_unit(q: &Quat) -> bool {
    q.iter().all(|v| within(*v, -1.000001, 1.000001)) && (norm(q) - 1.0).abs() <= 1e-6
}

fn is_bounded(v: &Vec3) -> bool {
    v.iter()
        .all(|x| within(*x, -COORDINATE_LIMIT, COORDINATE_LIMIT))
}

fn multiply(a: &Quat, b: &Quat) -> Quat {
    [
        a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
        a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
        a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
        a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
    ]
}

fn turn(q: &Quat, v: &Vec3) -> Vec3 {
    let [x, y, z, w] = *q;
    let t = [
        2.0 * (y * v[2] - z * v[1]),
        2.0 * (z * v[0] - x * v[2]),
        2.0 * (x * v[1] - y * v[0]),
    ];
    [
        v[0] + w * t[0] + y * t[2] - z * t[1],
        v[1] + w * t[1] + z * t[0] - x * t[2],
        v[2] + w * t[2] + x * t[1] - y * t[0],
    ]
}

/// From `a` toward `b`: the shortest arc, whatever the signs.
fn slerp(a: &Quat, b: &Quat, weight: f64) -> Quat {
    let mut cosine = dot4(a, b);
    // Both signs encode one rotation: stay on the hemisphere of `a`.
    let sign = if cosine < 0.0 { -1.0 } else { 1.0 };
    cosine *= sign;
    let mut out = [0.0; 4];
    if cosine > 1.0 - 1e-12 {
        for i in 0..4 {
            out[i] = a[i] + (sign * b[i] - a[i]) * weight;
        }
    } else {
        let angle = cosine.min(1.0).acos();
        let scale = 1.0 / angle.sin();
        let k = ((1.0 - weight) * angle).sin() * scale;
        let l = (weight * angle).sin() * scale * sign;
        for i in 0..4 {
            out[i] = k * a[i] + l * b[i];
        }
    }
    unit(out)
}
