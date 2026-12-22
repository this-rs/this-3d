//! Masked and additive layers, one-axis blend spaces and root motion as an
//! explicit output.

use crate::{
    BonePose, COORDINATE_LIMIT, MAX_BONES, MAX_TICK, Pose, PoseError, Quat, Vec3, dot4, is_bounded,
    is_unit, multiply, slerp, unit, within,
};

pub const MAX_LAYERS: usize = 16;
pub const MAX_SAMPLES: usize = 32;
pub const MAX_KEYS: usize = 4096;

fn need(ok: bool, message: impl FnOnce() -> String) -> Result<(), PoseError> {
    if ok {
        Ok(())
    } else {
        Err(PoseError("pose-blend: ".to_owned() + &message()))
    }
}

fn check(pose: &Pose, label: &str) -> Result<(), PoseError> {
    need(pose.0.len() <= MAX_BONES, || {
        format!("{label} exceeds the bone budget")
    })?;
    for (name, bone) in &pose.0 {
        need(bone.rotation.as_ref().is_none_or(is_unit), || {
            format!("{label} bone {name} rotation is not a unit quaternion")
        })?;
        need(bone.position.as_ref().is_none_or(is_bounded), || {
            format!("{label} bone {name} position is out of range")
        })?;
        need(bone.scale.as_ref().is_none_or(is_bounded), || {
            format!("{label} bone {name} scale is out of range")
        })?;
    }
    Ok(())
}

/// Shortest-arc interpolation; `q` and `-q` are the same input.
pub fn slerp_rotation(from: Quat, to: Quat, weight: f64) -> Result<Quat, PoseError> {
    let near_unit = |q: &Quat| q.iter().all(|v| within(*v, -1.000001, 1.000001));
    need(
        near_unit(&from) && near_unit(&to) && within(weight, 0.0, 1.0),
        || "invalid rotation blend".into(),
    )?;
    Ok(slerp(&from, &to, weight))
}

/// One layer over a base pose.
#[derive(Clone, Debug, Default)]
pub struct Layer {
    pub pose: Pose,
    /// 0..1; `None` is 1.
    pub weight: Option<f64>,
    /// Weights within 0..1 by bone; a bone that is not listed is left alone.
    pub mask: Option<Vec<(String, f64)>>,
    /// Makes the layer additive: it adds its departure from this pose.
    pub reference: Option<Pose>,
}

fn mix_vec(a: &Vec3, b: &Vec3, weight: f64) -> Vec3 {
    std::array::from_fn(|i| a[i] + (b[i] - a[i]) * weight)
}

fn mix(base: &BonePose, over: &BonePose, weight: f64) -> BonePose {
    let line = |a: Option<Vec3>, b: Option<Vec3>| match (a, b) {
        (Some(a), Some(b)) => Some(mix_vec(&a, &b, weight)),
        (a, b) => a.or(b),
    };
    BonePose {
        rotation: match (base.rotation, over.rotation) {
            (Some(a), Some(b)) => Some(slerp(&a, &b, weight)),
            (a, b) => a.or(b),
        },
        position: line(base.position, over.position),
        scale: line(base.scale, over.scale),
    }
}

// The layer's departure from its reference, scaled, applied in the bone's own frame.
fn add(base: &BonePose, over: &BonePose, reference: &BonePose, weight: f64) -> BonePose {
    let rotation = match (base.rotation, over.rotation, reference.rotation) {
        (Some(q), Some(to), Some([x, y, z, w])) => {
            let departure = multiply(&[-x, -y, -z, w], &to);
            Some(unit(multiply(
                &q,
                &slerp(&[0.0, 0.0, 0.0, 1.0], &departure, weight),
            )))
        }
        (q, ..) => q,
    };
    let position = match (base.position, over.position, reference.position) {
        (Some(p), Some(to), Some(from)) => {
            Some(std::array::from_fn(|i| p[i] + (to[i] - from[i]) * weight))
        }
        (p, ..) => p,
    };
    // A size departs from another as a ratio.
    let scale = match (base.scale, over.scale, reference.scale) {
        (Some(s), Some(to), Some(from)) => Some(std::array::from_fn(|i| {
            s[i] * (1.0 + (to[i] / from[i] - 1.0) * weight)
        })),
        (s, ..) => s,
    };
    BonePose {
        rotation,
        position,
        scale,
    }
}

fn channels(bone: &BonePose) -> [bool; 3] {
    [
        bone.rotation.is_some(),
        bone.position.is_some(),
        bone.scale.is_some(),
    ]
}

/// Apply layers in order over a base pose. A layer replaces a bone by
/// `weight × mask[bone]`; a bone outside its mask is left exactly as it was.
/// With `previous`, each output rotation keeps the sign nearer to it.
pub fn blend_poses(
    base: &Pose,
    layers: &[Layer],
    previous: Option<&Pose>,
) -> Result<Pose, PoseError> {
    check(base, "base pose")?;
    need(layers.len() <= MAX_LAYERS, || "invalid layer list".into())?;
    let mut out = base.clone();
    for (index, layer) in layers.iter().enumerate() {
        let weight = layer.weight.unwrap_or(1.0);
        need(within(weight, 0.0, 1.0), || {
            format!("layer {index} weight must be within 0..1")
        })?;
        check(&layer.pose, &format!("layer {index} pose"))?;
        if let Some(mask) = &layer.mask {
            need(
                mask.len() <= MAX_BONES && mask.iter().all(|(_, v)| within(*v, 0.0, 1.0)),
                || format!("layer {index} mask must map bone names to weights within 0..1"),
            )?;
        }
        if let Some(reference) = &layer.reference {
            check(reference, &format!("layer {index} reference"))?;
            let alike = |(name, bone): &(String, BonePose)| {
                reference
                    .get(name)
                    .is_some_and(|other| channels(other) == channels(bone))
            };
            need(
                reference.0.len() == layer.pose.0.len() && layer.pose.0.iter().all(alike),
                || {
                    format!(
                        "layer {index} reference must pose the same bones and channels as its pose"
                    )
                },
            )?;
            let flat =
                |(_, bone): &(String, BonePose)| bone.scale.is_some_and(|s| s.contains(&0.0));
            need(!reference.0.iter().any(flat), || {
                format!("layer {index} reference has a size of zero, which nothing is a ratio of")
            })?;
        }
        for (name, over) in &layer.pose.0 {
            // An unlisted bone in a mask has weight zero.
            let part = layer.mask.as_ref().map_or(1.0, |mask| {
                mask.iter()
                    .find(|(bone, _)| bone == name)
                    .map_or(0.0, |(_, v)| *v)
            });
            let amount = weight * part;
            if amount == 0.0 {
                continue;
            }
            let found = out.0.iter_mut().find(|(bone, _)| bone == name);
            need(found.is_some(), || {
                format!("layer {index} moves an unknown bone {name}")
            })?;
            let Some((_, own)) = found else { continue };
            let Some(reference) = &layer.reference else {
                *own = mix(own, over, amount);
                continue;
            };
            let missing = channels(over)
                .iter()
                .zip(channels(own))
                .any(|(wanted, there)| *wanted && !there);
            need(!missing, || {
                format!("layer {index} adds to a channel the base does not pose: {name}")
            })?;
            let from = reference.get(name).copied().unwrap_or_default();
            *own = add(own, over, &from, amount);
        }
    }
    if let Some(previous) = previous {
        nearer_signs(&mut out, previous)?;
    }
    Ok(out)
}

/// Each rotation of `pose` written with the sign nearer to `previous`.
pub(crate) fn nearer_signs(pose: &mut Pose, previous: &Pose) -> Result<(), PoseError> {
    check(previous, "previous pose")?;
    for (name, bone) in &mut pose.0 {
        let before = previous.get(name).and_then(|value| value.rotation);
        if let (Some(before), Some(now)) = (before, bone.rotation)
            && dot4(&before, &now) < 0.0
        {
            bone.rotation = Some(now.map(|v| -v));
        }
    }
    Ok(())
}

/// A pose at a place of a one-axis blend space.
#[derive(Clone, Debug)]
pub struct Sample1D {
    pub at: f64,
    pub pose: Pose,
}

/// The pose at a value, and which two samples it is made of.
#[derive(Clone, Debug, PartialEq)]
pub struct Blend1D {
    pub pose: Pose,
    pub lower: usize,
    pub upper: usize,
    pub weight: f64,
}

/// Samples in strictly increasing `at`; the value is clamped to their range.
pub fn blend_space_1d(samples: &[Sample1D], value: f64) -> Result<Blend1D, PoseError> {
    need(
        !samples.is_empty() && samples.len() <= MAX_SAMPLES && value.is_finite(),
        || "invalid blend space".into(),
    )?;
    let ordered = samples.iter().enumerate().all(|(i, sample)| {
        within(sample.at, -COORDINATE_LIMIT, COORDINATE_LIMIT)
            && (i == 0 || sample.at > samples[i - 1].at)
    });
    need(ordered, || {
        "blend samples must have strictly increasing `at`".into()
    })?;
    let upper = samples
        .iter()
        .position(|sample| sample.at >= value)
        .unwrap_or(samples.len() - 1);
    let lower = if samples[upper].at == value || upper == 0 {
        upper
    } else {
        upper - 1
    };
    let (a, b) = (&samples[lower], &samples[upper]);
    let weight = if lower == upper {
        0.0
    } else {
        ((value - a.at) / (b.at - a.at)).clamp(0.0, 1.0)
    };
    check(&a.pose, "blend sample pose")?;
    check(&b.pose, "blend sample pose")?;
    need(
        a.pose.0.len() == b.pose.0.len()
            && a.pose.0.iter().all(|(name, _)| b.pose.get(name).is_some()),
        || "blend samples must pose the same bones".into(),
    )?;
    let over = Layer {
        pose: b.pose.clone(),
        weight: Some(weight),
        ..Layer::default()
    };
    Ok(Blend1D {
        pose: blend_poses(&a.pose, &[over], None)?,
        lower,
        upper,
        weight,
    })
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct RootKey {
    pub tick: u32,
    pub position: Vec3,
}

/// Where the root is at integer ticks from 0, linear between keys. A looping
/// track adds what one cycle covers on every cycle.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct RootTrack {
    pub keys: Vec<RootKey>,
    pub looping: bool,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct RootSample {
    pub cycles: u32,
    pub local: u32,
    pub in_clip: Vec3,
    pub position: Vec3,
}

impl RootTrack {
    fn check(&self) -> Result<(), PoseError> {
        need((2..=MAX_KEYS).contains(&self.keys.len()), || {
            "invalid root track".into()
        })?;
        let ordered = self.keys.iter().enumerate().all(|(i, key)| {
            key.tick <= MAX_TICK
                && if i == 0 {
                    key.tick == 0
                } else {
                    key.tick > self.keys[i - 1].tick
                }
                && is_bounded(&key.position)
        });
        need(ordered, || {
            "root keys need integer ticks from 0, strictly increasing, and bounded positions".into()
        })
    }
}

pub fn sample_root_track(track: &RootTrack, tick: u32) -> Result<RootSample, PoseError> {
    track.check()?;
    need(tick <= MAX_TICK, || {
        "root tick must be a non-negative integer".into()
    })?;
    let keys = &track.keys;
    let (first, last) = (keys[0], keys[keys.len() - 1]);
    let (cycles, local) = if track.looping {
        (tick / last.tick, tick % last.tick)
    } else {
        (0, tick.min(last.tick))
    };
    let mut i = 1;
    while i < keys.len() - 1 && keys[i].tick < local {
        i += 1;
    }
    let (a, b) = (keys[i - 1], keys[i]);
    let t = f64::from(local - a.tick) / f64::from(b.tick - a.tick);
    let in_clip = mix_vec(&a.position, &b.position, t);
    Ok(RootSample {
        cycles,
        local,
        in_clip,
        position: std::array::from_fn(|k| {
            in_clip[k] + f64::from(cycles) * (last.position[k] - first.position[k])
        }),
    })
}

/// How far the root goes between two ticks, for the host to submit to
/// whatever owns the body. Nothing is moved here.
pub fn root_motion_delta(track: &RootTrack, from: u32, to: u32) -> Result<Vec3, PoseError> {
    need(to >= from, || {
        "root motion needs integer ticks with to >= from".into()
    })?;
    let a = sample_root_track(track, from)?.position;
    let b = sample_root_track(track, to)?.position;
    Ok(std::array::from_fn(|i| b[i] - a[i]))
}

/// A copy of `pose` whose root bone keeps its first-key position: animation in place.
pub fn without_root_motion(pose: &Pose, root: &str, track: &RootTrack) -> Result<Pose, PoseError> {
    check(pose, "pose")?;
    let mut out = pose.clone();
    let found = out.0.iter_mut().find(|(name, _)| name == root);
    need(found.is_some(), || "unknown root bone".into())?;
    track.check()?;
    if let Some((_, bone)) = found {
        bone.position = Some(track.keys[0].position);
    }
    Ok(out)
}
