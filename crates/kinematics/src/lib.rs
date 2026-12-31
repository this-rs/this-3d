//! Pure inverse kinematics on joint positions and world rotations.
//!
//! No renderer, no clock, no hidden state: the same inputs give the same
//! outputs. Vectors are `[x, y, z]`, rotations are unit quaternions
//! `[x, y, z, w]`, everything is `f64` and expressed in one common space
//! (called "world" below; any space works as long as all inputs share it).
//!
//! Every solver returns *world delta rotations*: the new world rotation of a
//! bone is `delta * animated_world_rotation` ([`apply_delta`]).
//! [`world_delta_to_local`] turns such a delta into the local rotation of a
//! bone under its parent.
//!
//! The JavaScript twin lives in `web/presentation/inverse-kinematics.js`;
//! `scripts/check-kinematics-parity.mjs` compares both on a shared corpus.

pub mod observation;

use std::f64::consts::PI;
use std::fmt;

pub type Vec3 = [f64; 3];
/// Unit quaternion `[x, y, z, w]`.
pub type Quat = [f64; 4];

pub const IDENTITY: Quat = [0.0, 0.0, 0.0, 1.0];
/// Largest accepted coordinate magnitude.
pub const COORDINATE_LIMIT: f64 = 1e6;
/// Shortest accepted bone.
pub const MIN_BONE_LENGTH: f64 = 1e-9;
pub const MAX_CHAIN_JOINTS: usize = 32;
pub const MAX_CHAIN_ITERATIONS: u32 = 64;

/// Relative size under which a direction is treated as undefined.
const TINY: f64 = 1e-9;
/// Relative size under which a pole hint is treated as collinear with the chain.
const COLLINEAR: f64 = 1e-6;

/// A refused input, with the reason.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct IkError(pub &'static str);

impl fmt::Display for IkError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "InverseKinematics: {}", self.0)
    }
}

impl std::error::Error for IkError {}

fn need(ok: bool, reason: &'static str) -> Result<(), IkError> {
    if ok { Ok(()) } else { Err(IkError(reason)) }
}

fn point(v: Vec3, reason: &'static str) -> Result<(), IkError> {
    need(
        v.iter()
            .all(|x| x.is_finite() && x.abs() <= COORDINATE_LIMIT),
        reason,
    )
}

fn unit_interval(v: f64, reason: &'static str) -> Result<(), IkError> {
    need(v.is_finite() && (0.0..=1.0).contains(&v), reason)
}

fn add(a: Vec3, b: Vec3) -> Vec3 {
    [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
}

fn sub(a: Vec3, b: Vec3) -> Vec3 {
    [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
}

fn scale(a: Vec3, k: f64) -> Vec3 {
    [a[0] * k, a[1] * k, a[2] * k]
}

fn dot(a: Vec3, b: Vec3) -> f64 {
    a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}

fn cross(a: Vec3, b: Vec3) -> Vec3 {
    [
        a[1] * b[2] - a[2] * b[1],
        a[2] * b[0] - a[0] * b[2],
        a[0] * b[1] - a[1] * b[0],
    ]
}

fn length(a: Vec3) -> f64 {
    dot(a, a).sqrt()
}

/// `a / |a|`; the caller guarantees a non-zero length.
fn unit(a: Vec3) -> Vec3 {
    scale(a, 1.0 / length(a))
}

/// Component of `v` perpendicular to the unit vector `n`.
fn reject(v: Vec3, n: Vec3) -> Vec3 {
    sub(v, scale(n, dot(v, n)))
}

/// A unit vector perpendicular to the unit vector `n`, chosen from the world
/// axis least aligned with it (lowest index on ties).
fn any_perpendicular(n: Vec3) -> Vec3 {
    let mut axis = 0;
    for i in 1..3 {
        if n[i].abs() < n[axis].abs() {
            axis = i;
        }
    }
    let mut e = [0.0; 3];
    e[axis] = 1.0;
    unit(reject(e, n))
}

fn mul(a: Quat, b: Quat) -> Quat {
    [
        a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
        a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
        a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
        a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
    ]
}

fn normalize(q: Quat) -> Quat {
    let n = (q[0] * q[0] + q[1] * q[1] + q[2] * q[2] + q[3] * q[3]).sqrt();
    if n.is_infinite() {
        // The input can be finite while its squared norm overflows.
        let max = q.into_iter().map(f64::abs).fold(0.0, f64::max);
        if max.is_finite() {
            return normalize(q.map(|part| part / max));
        }
    }
    [q[0] / n, q[1] / n, q[2] / n, q[3] / n]
}

fn conjugate(q: Quat) -> Quat {
    [-q[0], -q[1], -q[2], q[3]]
}

/// Rotate `v` by the unit quaternion `q`.
pub fn rotate(q: Quat, v: Vec3) -> Vec3 {
    let u = [q[0], q[1], q[2]];
    let t = scale(cross(u, v), 2.0);
    add(add(v, scale(t, q[3])), cross(u, t))
}

/// Shortest rotation taking the unit vector `from` onto the unit vector `to`.
/// When they are opposite the axis is `fallback` made perpendicular to `from`.
fn arc(from: Vec3, to: Vec3, fallback: Vec3) -> Quat {
    let d = dot(from, to);
    if d < -1.0 + 1e-12 {
        let side = reject(fallback, from);
        let axis = if length(side) > COLLINEAR {
            unit(side)
        } else {
            any_perpendicular(from)
        };
        return [axis[0], axis[1], axis[2], 0.0];
    }
    if d < 0.0 {
        // Past a quarter turn `1 + d` loses digits: go through the direction
        // of the same plane at a quarter turn, so each half stays exact.
        let between = unit(reject(to, from));
        return normalize(mul(quarter(between, to), quarter(from, between)));
    }
    quarter(from, to)
}

/// Shortest rotation between two unit vectors at most a quarter turn apart.
fn quarter(from: Vec3, to: Vec3) -> Quat {
    let c = cross(from, to);
    normalize([c[0], c[1], c[2], 1.0 + dot(from, to)])
}

/// Rotation about the unit `axis` taking `from` onto `to`, both perpendicular
/// to it. The axis is exact, so a vector along it does not move.
fn about(axis: Vec3, from: Vec3, to: Vec3) -> Quat {
    let half = dot(axis, cross(from, to)).atan2(dot(from, to)) / 2.0;
    let s = half.sin();
    [axis[0] * s, axis[1] * s, axis[2] * s, half.cos()]
}

/// `slerp(identity, q, weight)`, exact at both ends.
fn fraction(q: Quat, weight: f64) -> Quat {
    if weight == 1.0 {
        return q;
    }
    if weight == 0.0 {
        return IDENTITY;
    }
    let q = if q[3] < 0.0 {
        [-q[0], -q[1], -q[2], -q[3]]
    } else {
        q
    };
    let s = (q[0] * q[0] + q[1] * q[1] + q[2] * q[2]).sqrt();
    if s < 1e-12 {
        return IDENTITY;
    }
    let half = s.atan2(q[3]) * weight;
    let k = half.sin() / s;
    [q[0] * k, q[1] * k, q[2] * k, half.cos()]
}

/// Angle in radians between two unit vectors, stable near 0 and π.
fn angle_between(a: Vec3, b: Vec3) -> f64 {
    length(cross(a, b)).atan2(dot(a, b))
}

/// New world rotation of a bone: `delta * animated_world`, renormalized.
pub fn apply_delta(delta: Quat, animated_world: Quat) -> Quat {
    normalize(mul(delta, animated_world))
}

/// Local rotation that gives a bone the world rotation `delta * animated_world`
/// under a parent whose world rotation is `parent_world`.
///
/// `animated_world` is the bone's world rotation before any solver ran.
/// `parent_world` is the parent's world rotation as it will be rendered: for a
/// parent the same solve also moved, pass its *new* rotation
/// (`apply_delta(parent_delta, parent_animated_world)`), which is why deltas are
/// applied parent first.
pub fn world_delta_to_local(parent_world: Quat, animated_world: Quat, delta: Quat) -> Quat {
    normalize(mul(conjugate(parent_world), mul(delta, animated_world)))
}

/// A two-bone chain: `root` (shoulder, hip), `mid` (elbow, knee), `tip`
/// (hand, foot), given as animated joint positions.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct TwoBone {
    pub root: Vec3,
    pub mid: Vec3,
    pub tip: Vec3,
    /// Where the tip should go.
    pub target: Vec3,
    /// Direction the middle joint bends toward (for a pole *point* pass
    /// `point - root`). `None`: keep the animated bend side.
    pub pole: Option<Vec3>,
    /// 0 keeps the animated pose, 1 applies the solution.
    pub weight: f64,
    /// Smallest bend of the middle joint in radians (0 = straight).
    pub min_bend: f64,
    /// Largest bend of the middle joint in radians (π = folded back).
    pub max_bend: f64,
}

impl TwoBone {
    pub fn new(root: Vec3, mid: Vec3, tip: Vec3, target: Vec3) -> Self {
        Self {
            root,
            mid,
            tip,
            target,
            pole: None,
            weight: 1.0,
            min_bend: 0.0,
            max_bend: PI,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct TwoBoneSolution {
    /// Middle joint position at the requested weight.
    pub mid: Vec3,
    /// Tip position at the requested weight.
    pub tip: Vec3,
    /// World delta of the upper bone at the requested weight.
    pub root_rotation: Quat,
    /// World delta of the lower bone at the requested weight (it already
    /// contains the upper bone's delta).
    pub mid_rotation: Quat,
    /// Bend of the middle joint in the full-weight solution, in radians.
    pub bend: f64,
    /// Whether the full-weight tip meets the target.
    pub reached: bool,
    /// Distance between the full-weight tip and the target.
    pub residual: f64,
}

/// Solve a two-bone chain analytically.
pub fn solve_two_bone(input: &TwoBone) -> Result<TwoBoneSolution, IkError> {
    let TwoBone {
        root,
        mid,
        tip,
        target,
        pole,
        weight,
        min_bend,
        max_bend,
    } = *input;
    point(root, "root must be finite and within the coordinate limit")?;
    point(mid, "mid must be finite and within the coordinate limit")?;
    point(tip, "tip must be finite and within the coordinate limit")?;
    point(
        target,
        "target must be finite and within the coordinate limit",
    )?;
    if let Some(pole) = pole {
        point(pole, "pole must be finite and within the coordinate limit")?;
    }
    unit_interval(weight, "weight must be within 0 and 1")?;
    need(
        min_bend.is_finite() && max_bend.is_finite() && 0.0 <= min_bend && min_bend <= max_bend,
        "bend limits must satisfy 0 <= minBend <= maxBend <= pi",
    )?;
    need(
        max_bend <= PI,
        "bend limits must satisfy 0 <= minBend <= maxBend <= pi",
    )?;
    let upper = sub(mid, root);
    let lower = sub(tip, mid);
    let la = length(upper);
    let lb = length(lower);
    need(la >= MIN_BONE_LENGTH, "upper bone has zero length")?;
    need(lb >= MIN_BONE_LENGTH, "lower bone has zero length")?;
    let reach = la + lb;
    let span = |bend: f64| {
        (la * la + lb * lb + 2.0 * la * lb * bend.cos())
            .max(0.0)
            .sqrt()
    };
    let longest = span(min_bend);
    let shortest = span(max_bend);

    // Axis from the root to the target; a target on the root keeps the
    // animated axis, which always exists for bones of non-zero length.
    let to_target = sub(target, root);
    let distance = length(to_target);
    let axis = if distance > TINY * reach {
        scale(to_target, 1.0 / distance)
    } else {
        let animated = sub(tip, root);
        if length(animated) > TINY * reach {
            unit(animated)
        } else {
            scale(upper, 1.0 / la)
        }
    };
    let c = distance.clamp(shortest, longest);

    // Side the middle joint bends toward: the pole, else the animated bend,
    // else a fixed perpendicular. A hint collinear with the axis is skipped.
    let mut side = None;
    for hint in [pole, Some(upper)].into_iter().flatten() {
        let size = length(hint);
        let across = reject(hint, axis);
        if size > 0.0 && length(across) > COLLINEAR * size {
            side = Some(unit(across));
            break;
        }
    }
    let side = side.unwrap_or_else(|| any_perpendicular(axis));
    let normal = cross(axis, side);

    let along = if c > TINY * reach {
        ((la * la - lb * lb + c * c) / (2.0 * c)).clamp(-la, la)
    } else {
        0.0
    };
    let height = (la * la - along * along).max(0.0).sqrt();
    let solved_mid = add(root, add(scale(axis, along), scale(side, height)));
    let solved_tip = add(root, scale(axis, c));

    let upper_dir = scale(upper, 1.0 / la);
    let lower_dir = scale(lower, 1.0 / lb);
    let root_full = arc(upper_dir, unit(sub(solved_mid, root)), normal);
    let mid_full = normalize(mul(
        arc(
            rotate(root_full, lower_dir),
            unit(sub(solved_tip, solved_mid)),
            normal,
        ),
        root_full,
    ));

    // Positions always come from the rotations, so bone lengths are those of
    // the animated pose at every weight.
    let place = |root_rotation: Quat, mid_rotation: Quat| {
        let mid = add(root, rotate(root_rotation, upper));
        (mid, add(mid, rotate(mid_rotation, lower)))
    };
    let (_, full_tip) = place(root_full, mid_full);
    let residual = length(sub(full_tip, target));
    let cos_inner = ((la * la + lb * lb - c * c) / (2.0 * la * lb)).clamp(-1.0, 1.0);
    let root_rotation = fraction(root_full, weight);
    let mid_rotation = fraction(mid_full, weight);
    let (mid, tip) = place(root_rotation, mid_rotation);
    Ok(TwoBoneSolution {
        mid,
        tip,
        root_rotation,
        mid_rotation,
        bend: PI - cos_inner.acos(),
        reached: residual <= 1e-9 * reach.max(1.0),
        residual,
    })
}

/// Aim one bone (head, eye, held object) at a point.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Aim {
    /// World position of the bone's origin.
    pub position: Vec3,
    /// Animated world rotation of the bone.
    pub rotation: Quat,
    pub target: Vec3,
    /// Bone-local axis that must point at the target.
    pub forward: Vec3,
    /// Bone-local axis kept upright; must not be parallel to `forward`.
    pub up: Vec3,
    /// World direction the `up` axis leans toward after aiming. `None`:
    /// no roll correction, the bone only swings.
    pub world_up: Option<Vec3>,
    /// Largest swing away from the animated direction, in radians.
    pub max_angle: f64,
    /// 0 keeps the animated rotation, 1 applies the solution.
    pub weight: f64,
}

impl Aim {
    pub fn new(position: Vec3, rotation: Quat, target: Vec3) -> Self {
        Self {
            position,
            rotation,
            target,
            forward: [0.0, 0.0, 1.0],
            up: [0.0, 1.0, 0.0],
            world_up: None,
            max_angle: PI,
            weight: 1.0,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct AimSolution {
    /// New world rotation of the bone at the requested weight.
    pub rotation: Quat,
    /// World delta at the requested weight.
    pub delta: Quat,
    /// Angle in radians between the animated forward axis and the target.
    pub angle: f64,
    /// Whether `max_angle` shortened the swing.
    pub clamped: bool,
    /// Whether the full-weight forward axis points at the target.
    pub aimed: bool,
}

/// Swing a bone so that its forward axis points at the target.
pub fn solve_aim(input: &Aim) -> Result<AimSolution, IkError> {
    let Aim {
        position,
        rotation,
        target,
        forward,
        up,
        world_up,
        max_angle,
        weight,
    } = *input;
    point(
        position,
        "position must be finite and within the coordinate limit",
    )?;
    point(
        target,
        "target must be finite and within the coordinate limit",
    )?;
    point(
        forward,
        "forward must be finite and within the coordinate limit",
    )?;
    point(up, "up must be finite and within the coordinate limit")?;
    if let Some(world_up) = world_up {
        point(
            world_up,
            "worldUp must be finite and within the coordinate limit",
        )?;
        need(length(world_up) > TINY, "worldUp has zero length")?;
    }
    unit_interval(weight, "weight must be within 0 and 1")?;
    need(
        max_angle.is_finite() && (0.0..=PI).contains(&max_angle),
        "maxAngle must be within 0 and pi",
    )?;
    need(
        rotation.iter().all(|x| x.is_finite()),
        "rotation must be a finite quaternion",
    )?;
    let size = (rotation[0] * rotation[0]
        + rotation[1] * rotation[1]
        + rotation[2] * rotation[2]
        + rotation[3] * rotation[3])
        .sqrt();
    need(size > TINY, "rotation has zero length")?;
    let rotation = normalize(rotation);
    need(length(forward) > TINY, "forward has zero length")?;
    need(length(up) > TINY, "up has zero length")?;
    let forward = unit(forward);
    let up = unit(up);
    need(
        length(cross(forward, up)) > COLLINEAR,
        "forward and up are parallel",
    )?;

    let to_target = sub(target, position);
    let distance = length(to_target);
    if distance <= TINY {
        // The target sits on the bone: no direction to aim at.
        return Ok(AimSolution {
            rotation,
            delta: IDENTITY,
            angle: 0.0,
            clamped: false,
            aimed: false,
        });
    }
    let wanted = scale(to_target, 1.0 / distance);
    let current = rotate(rotation, forward);
    let current_up = rotate(rotation, up);
    let angle = angle_between(current, wanted);
    let clamped = angle > max_angle;
    let mut delta = arc(current, wanted, current_up);
    if clamped {
        delta = fraction(delta, max_angle / angle);
    }
    if let Some(world_up) = world_up {
        // Roll about the aimed axis so that the up axis leans toward worldUp.
        let aimed = rotate(delta, current);
        let from = reject(rotate(delta, current_up), aimed);
        let to = reject(world_up, aimed);
        if length(from) > COLLINEAR && length(to) > COLLINEAR * length(world_up) {
            delta = normalize(mul(about(aimed, from, to), delta));
        }
    }
    let delta = fraction(delta, weight);
    Ok(AimSolution {
        rotation: normalize(mul(delta, rotation)),
        delta,
        angle,
        clamped,
        aimed: !clamped,
    })
}

/// A chain of `joints.len() - 1` bones solved by FABRIK. There is no pole and
/// no joint limit: use [`solve_two_bone`] for limbs.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Chain<'a> {
    /// Animated joint positions from the root to the tip (2 to 32).
    pub joints: &'a [Vec3],
    pub target: Vec3,
    /// 0 keeps the animated pose, 1 applies the solution.
    pub weight: f64,
    /// Upper bound on FABRIK passes (1 to 64).
    pub iterations: u32,
    /// Distance to the target under which the passes stop.
    pub tolerance: f64,
}

#[derive(Debug, Clone, PartialEq)]
pub struct ChainSolution {
    /// Joint positions at the requested weight; the root never moves.
    pub joints: Vec<Vec3>,
    /// World delta of each bone at the requested weight (each already
    /// contains its parent's delta).
    pub rotations: Vec<Quat>,
    /// Passes actually run.
    pub iterations: u32,
    /// Whether the full-weight tip is within `tolerance` of the target.
    pub reached: bool,
    /// Distance between the full-weight tip and the target.
    pub residual: f64,
}

/// Solve a chain of bones with a bounded number of FABRIK passes.
pub fn solve_chain(input: &Chain<'_>) -> Result<ChainSolution, IkError> {
    let Chain {
        joints,
        target,
        weight,
        iterations,
        tolerance,
    } = *input;
    need(
        (2..=MAX_CHAIN_JOINTS).contains(&joints.len()),
        "a chain has 2 to 32 joints",
    )?;
    for joint in joints {
        point(
            *joint,
            "joints must be finite and within the coordinate limit",
        )?;
    }
    point(
        target,
        "target must be finite and within the coordinate limit",
    )?;
    unit_interval(weight, "weight must be within 0 and 1")?;
    need(
        (1..=MAX_CHAIN_ITERATIONS).contains(&iterations),
        "iterations must be within 1 and 64",
    )?;
    need(
        tolerance.is_finite() && tolerance > 0.0,
        "tolerance must be positive",
    )?;
    let bones = joints.len() - 1;
    let offsets: Vec<Vec3> = (0..bones).map(|i| sub(joints[i + 1], joints[i])).collect();
    let lengths: Vec<f64> = offsets.iter().map(|o| length(*o)).collect();
    need(
        lengths.iter().all(|l| *l >= MIN_BONE_LENGTH),
        "a chain bone has zero length",
    )?;
    let reach: f64 = lengths.iter().sum();
    let root = joints[0];
    let mut solved = joints.to_vec();
    let mut passes = 0;
    let to_target = sub(target, root);
    if length(to_target) >= reach {
        // Out of reach: a straight chain toward the target.
        let axis = unit(to_target);
        for i in 0..bones {
            solved[i + 1] = add(solved[i], scale(axis, lengths[i]));
        }
    } else {
        // A bone squeezed to nothing during a pass keeps its animated direction.
        let pull = |from: Vec3, toward: Vec3, i: usize, sign: f64| {
            let d = sub(toward, from);
            let l = length(d);
            if l > TINY * reach {
                add(from, scale(d, lengths[i] / l))
            } else {
                add(from, scale(offsets[i], sign))
            }
        };
        while passes < iterations && length(sub(solved[bones], target)) > tolerance {
            solved[bones] = target;
            for i in (0..bones).rev() {
                solved[i] = pull(solved[i + 1], solved[i], i, -1.0);
            }
            solved[0] = root;
            for i in 0..bones {
                solved[i + 1] = pull(solved[i], solved[i + 1], i, 1.0);
            }
            passes += 1;
        }
    }

    let mut full = Vec::with_capacity(bones);
    let mut parent = IDENTITY;
    for i in 0..bones {
        let to = unit(sub(solved[i + 1], solved[i]));
        let from = rotate(parent, scale(offsets[i], 1.0 / lengths[i]));
        parent = normalize(mul(arc(from, to, any_perpendicular(to)), parent));
        full.push(parent);
    }
    let place = |rotations: &[Quat]| {
        let mut out = Vec::with_capacity(joints.len());
        out.push(root);
        for i in 0..bones {
            out.push(add(out[i], rotate(rotations[i], offsets[i])));
        }
        out
    };
    let residual = length(sub(place(&full)[bones], target));
    let rotations: Vec<Quat> = full.iter().map(|q| fraction(*q, weight)).collect();
    Ok(ChainSolution {
        joints: place(&rotations),
        rotations,
        iterations: passes,
        reached: residual <= tolerance + 1e-9 * reach.max(1.0),
        residual,
    })
}
