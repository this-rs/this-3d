//! Rigs and clips. A pose that was read once is kept as a row of numbers,
//! every rotation first, so that a blend is one loop.

use crate::{
    BonePose, COORDINATE_LIMIT, MAX_BONES, MAX_TICK, Morphs, Pose, PoseError, Quat, Vec3,
    is_bounded, is_unit, multiply, need, slerp, turn, unit, within,
};
use std::collections::HashMap;
use std::fmt::Display;
use this_3d_json::Value;

pub const MAX_CLIP_KEYS: usize = 4096;
pub const MAX_CLIP_TICKS: u32 = 216_000;
pub const MAX_MORPHS: usize = 64;

/// The fields of an object, none of them outside `allowed`.
pub(crate) fn only<'a>(
    value: Option<&'a Value>,
    allowed: &[&str],
    path: &str,
) -> Result<&'a [(String, Value)], PoseError> {
    let Some(Value::Pairs(pairs)) = value else {
        need(false, path, "expected an object")?;
        return Ok(&[]);
    };
    for (key, _) in pairs {
        need(
            allowed.contains(&key.as_str()),
            format_args!("{path}.{key}"),
            "unknown field",
        )?;
    }
    Ok(pairs)
}

/// The members of an object that maps names to values.
pub(crate) fn entries<'a>(
    value: Option<&'a Value>,
    max: usize,
    path: &str,
) -> Result<&'a [(String, Value)], PoseError> {
    let Some(Value::Pairs(pairs)) = value else {
        need(false, path, "expected an object")?;
        return Ok(&[]);
    };
    need(
        pairs.len() <= max,
        path,
        format_args!("at most {max} entries"),
    )?;
    for (key, _) in pairs {
        need(
            is_name(key),
            format_args!("{path}.{key}"),
            "expected a name of 1 to 120 characters",
        )?;
    }
    Ok(pairs)
}

/// As JavaScript counts: in UTF-16 units.
fn is_name(name: &str) -> bool {
    !name.is_empty() && name.encode_utf16().count() <= 120
}

/// A field that is there; `null` stands for one that is not, as with `??`.
pub(crate) fn given<'a>(value: &'a Value, key: &str) -> Option<&'a Value> {
    value.get(key).filter(|field| **field != Value::Null)
}

pub(crate) fn number(value: Option<&Value>, min: f64, max: f64) -> Option<f64> {
    match value {
        Some(Value::Number(n)) if within(*n, min, max) => Some(*n),
        _ => None,
    }
}

pub(crate) fn whole(value: Option<&Value>, min: u32, max: u32) -> Option<u32> {
    value?
        .whole(i64::from(min), i64::from(max))
        .and_then(|n| u32::try_from(n).ok())
}

fn numbers<const N: usize>(value: &Value) -> Option<[f64; N]> {
    let list = value.list().filter(|list| list.len() == N)?;
    let mut out = [0.0; N];
    for (slot, item) in out.iter_mut().zip(list) {
        *slot = number(Some(item), f64::MIN, f64::MAX)?;
    }
    Some(out)
}

fn read_unit(value: &Value, path: impl Display) -> Result<Quat, PoseError> {
    let q = numbers::<4>(value).filter(is_unit);
    need(q.is_some(), path, "expected a unit quaternion")?;
    Ok(q.unwrap_or_default())
}

fn read_vec(value: &Value, path: impl Display) -> Result<Vec3, PoseError> {
    let v = numbers::<3>(value).filter(is_bounded);
    need(v.is_some(), path, "expected a bounded vector")?;
    Ok(v.unwrap_or_default())
}

/// A bone and what it is when a pose says nothing of it.
#[derive(Clone, Debug, PartialEq)]
pub struct Bone {
    pub name: String,
    /// Index of the parent, always listed before.
    pub parent: Option<usize>,
    pub rotation: Quat,
    pub position: Vec3,
    pub scale: Option<Vec3>,
}

/// Bones, parents first.
#[derive(Clone, Debug, PartialEq)]
pub struct Rig {
    bones: Vec<Bone>,
    index: HashMap<String, usize>,
}

impl Rig {
    pub fn read(rig: &Value) -> Result<Self, PoseError> {
        Self::read_at(Some(rig), "rig")
    }

    pub fn bones(&self) -> &[Bone] {
        &self.bones
    }

    pub(crate) fn has(&self, name: &str) -> bool {
        self.index.contains_key(name)
    }

    pub(crate) fn read_at(rig: Option<&Value>, path: &str) -> Result<Self, PoseError> {
        only(rig, &["bones"], path)?;
        let list = rig
            .and_then(|rig| rig.get("bones"))
            .and_then(Value::list)
            .unwrap_or(&[]);
        need(
            (1..=MAX_BONES).contains(&list.len()),
            format_args!("{path}.bones"),
            format_args!("expected 1 to {MAX_BONES} bones"),
        )?;
        let mut out = Self {
            bones: Vec::with_capacity(list.len()),
            index: HashMap::new(),
        };
        for (i, bone) in list.iter().enumerate() {
            let at = format!("{path}.bones[{i}]");
            only(Some(bone), &["name", "parent", "rest"], &at)?;
            let name = bone.get("name").and_then(Value::text).unwrap_or("");
            need(
                is_name(name) && !out.has(name),
                format_args!("{at}.name"),
                "expected a unique bone name",
            )?;
            let parent = match bone.get("parent") {
                None => None,
                Some(parent) => {
                    let found = parent.text().and_then(|name| out.index.get(name)).copied();
                    need(
                        found.is_some(),
                        format_args!("{at}.parent"),
                        "a parent is listed before its children",
                    )?;
                    found
                }
            };
            let none = Value::Pairs(Vec::new());
            let rest = given(bone, "rest").unwrap_or(&none);
            only(
                Some(rest),
                &["rotation", "position", "scale"],
                &format!("{at}.rest"),
            )?;
            let rotation = given(rest, "rotation").map_or(Ok([0.0, 0.0, 0.0, 1.0]), |q| {
                read_unit(q, format_args!("{at}.rest.rotation"))
            })?;
            let position = given(rest, "position").map_or(Ok([0.0; 3]), |v| {
                read_vec(v, format_args!("{at}.rest.position"))
            })?;
            let scale = match rest.get("scale") {
                None => None,
                Some(value) => {
                    let scale = numbers::<3>(value).filter(|v| is_bounded(v) && !v.contains(&0.0));
                    need(
                        scale.is_some(),
                        format_args!("{at}.rest.scale"),
                        "expected a bounded vector without a zero",
                    )?;
                    scale
                }
            };
            out.index.insert(name.to_owned(), i);
            out.bones.push(Bone {
                name: name.to_owned(),
                parent,
                rotation,
                position,
                scale,
            });
        }
        Ok(out)
    }

    pub(crate) fn write(&self) -> Value {
        let bone = |bone: &Bone| {
            let mut pairs = vec![("name", Value::Text(bone.name.clone()))];
            if let Some(parent) = bone.parent {
                pairs.push(("parent", Value::Text(self.bones[parent].name.clone())));
            }
            let rest = BonePose {
                rotation: Some(bone.rotation),
                position: Some(bone.position),
                scale: bone.scale,
            };
            pairs.push(("rest", write_bone(&rest)));
            object(pairs)
        };
        object(vec![(
            "bones",
            Value::List(self.bones.iter().map(bone).collect()),
        )])
    }
}

pub(crate) fn object(pairs: Vec<(&str, Value)>) -> Value {
    Value::Pairs(
        pairs
            .into_iter()
            .map(|(key, value)| (key.to_owned(), value))
            .collect(),
    )
}

pub(crate) fn list(values: &[f64]) -> Value {
    Value::List(values.iter().map(|v| Value::Number(*v)).collect())
}

fn write_bone(bone: &BonePose) -> Value {
    let mut pairs = Vec::new();
    if let Some(q) = &bone.rotation {
        pairs.push(("rotation", list(q)));
    }
    if let Some(v) = &bone.position {
        pairs.push(("position", list(v)));
    }
    if let Some(v) = &bone.scale {
        pairs.push(("scale", list(v)));
    }
    object(pairs)
}

pub(crate) fn write_pose(pose: &Pose) -> Value {
    Value::object(
        pose.0
            .iter()
            .map(|(name, bone)| (name.clone(), write_bone(bone)))
            .collect(),
    )
}

pub(crate) fn write_morphs(morphs: &Morphs) -> Value {
    Value::object(
        morphs
            .iter()
            .map(|(name, weight)| (name.clone(), Value::Number(*weight)))
            .collect(),
    )
}

pub(crate) fn read_pose(pose: Option<&Value>, path: &str, rig: &Rig) -> Result<Pose, PoseError> {
    let mut out = Vec::new();
    for (name, value) in entries(pose, MAX_BONES, path)? {
        let at = format!("{path}.{name}");
        need(rig.has(name), &at, "not a bone of this rig")?;
        let fields = only(Some(value), &["rotation", "position", "scale"], &at)?;
        need(!fields.is_empty(), &at, "poses nothing")?;
        let line = |key: &str| {
            value
                .get(key)
                .map(|v| read_vec(v, format_args!("{at}.{key}")))
                .transpose()
        };
        let rotation = value
            .get("rotation")
            .map(|q| read_unit(q, format_args!("{at}.rotation")))
            .transpose()?;
        let bone = BonePose {
            rotation,
            position: line("position")?,
            scale: line("scale")?,
        };
        out.push((name.clone(), bone));
    }
    Ok(Pose(out))
}

pub(crate) fn read_morphs(morphs: Option<&Value>, path: &str) -> Result<Morphs, PoseError> {
    let mut out = Vec::new();
    for (name, value) in entries(morphs, MAX_MORPHS, path)? {
        let weight = number(Some(value), 0.0, 1.0);
        need(
            weight.is_some(),
            format_args!("{path}.{name}"),
            "expected a weight within 0..1",
        )?;
        out.push((name.clone(), weight.unwrap_or_default()));
    }
    Ok(out)
}

#[derive(Clone, Debug, PartialEq)]
struct Key {
    tick: u32,
    pose: Pose,
    morphs: Morphs,
}

/// Poses at integer ticks from 0, every one of the same bones and channels.
#[derive(Clone, Debug, PartialEq)]
pub struct PoseClip {
    length: u32,
    looping: bool,
    keys: Vec<Key>,
}

/// Which bones and channels a pose is made of, whatever their order.
fn shape(pose: &Pose) -> Vec<(&str, [bool; 3])> {
    let mut out: Vec<_> = pose
        .0
        .iter()
        .map(|(name, bone)| {
            let there = [
                bone.rotation.is_some(),
                bone.position.is_some(),
                bone.scale.is_some(),
            ];
            (name.as_str(), there)
        })
        .collect();
    out.sort_unstable();
    out
}

fn names(morphs: &Morphs) -> Vec<&str> {
    let mut out: Vec<_> = morphs.iter().map(|(name, _)| name.as_str()).collect();
    out.sort_unstable();
    out
}

impl PoseClip {
    pub fn read(clip: &Value, rig: &Rig) -> Result<Self, PoseError> {
        Self::read_at(Some(clip), "clip", rig)
    }

    pub fn length(&self) -> u32 {
        self.length
    }

    pub fn loops(&self) -> bool {
        self.looping
    }

    pub(crate) fn first(&self) -> &Pose {
        &self.keys[0].pose
    }

    pub(crate) fn weighs(&self) -> &Morphs {
        &self.keys[0].morphs
    }

    pub(crate) fn poses_like(&self, other: &Self) -> bool {
        shape(self.first()) == shape(other.first())
    }

    pub(crate) fn read_at(clip: Option<&Value>, path: &str, rig: &Rig) -> Result<Self, PoseError> {
        only(clip, &["length", "loop", "keys"], path)?;
        let field = |key: &str| clip.and_then(|clip| clip.get(key));
        let length = whole(field("length"), 1, MAX_CLIP_TICKS);
        need(
            length.is_some(),
            format_args!("{path}.length"),
            format_args!("expected 1 to {MAX_CLIP_TICKS} ticks"),
        )?;
        let length = length.unwrap_or_default();
        let looping = match field("loop") {
            None => Some(false),
            Some(Value::Bool(flag)) => Some(*flag),
            Some(_) => None,
        };
        need(
            looping.is_some(),
            format_args!("{path}.loop"),
            "expected a boolean",
        )?;
        let list = field("keys").and_then(Value::list).unwrap_or(&[]);
        need(
            (1..=MAX_CLIP_KEYS).contains(&list.len()),
            format_args!("{path}.keys"),
            format_args!("expected 1 to {MAX_CLIP_KEYS} keys"),
        )?;
        let mut keys: Vec<Key> = Vec::with_capacity(list.len());
        for (i, key) in list.iter().enumerate() {
            let at = format!("{path}.keys[{i}]");
            only(Some(key), &["tick", "pose", "morphs"], &at)?;
            let tick = whole(key.get("tick"), 0, length)
                .filter(|tick| keys.last().map_or(*tick == 0, |before| *tick > before.tick));
            need(
                tick.is_some(),
                format_args!("{at}.tick"),
                "keys start at tick 0 and increase strictly within the clip",
            )?;
            let pose = read_pose(key.get("pose"), &format!("{at}.pose"), rig)?;
            let none = Value::Pairs(Vec::new());
            let morphs = read_morphs(
                Some(given(key, "morphs").unwrap_or(&none)),
                &format!("{at}.morphs"),
            )?;
            if let Some(first) = keys.first() {
                need(
                    shape(&pose) == shape(&first.pose),
                    format_args!("{at}.pose"),
                    "every key of a clip poses the same bones and channels",
                )?;
                need(
                    names(&morphs) == names(&first.morphs),
                    format_args!("{at}.morphs"),
                    "every key of a clip weighs the same morphs",
                )?;
            }
            keys.push(Key {
                tick: tick.unwrap_or_default(),
                pose,
                morphs,
            });
        }
        Ok(Self {
            length,
            looping: looping.unwrap_or_default(),
            keys,
        })
    }

    pub(crate) fn write(&self) -> Value {
        let key = |key: &Key| {
            object(vec![
                ("tick", Value::Number(f64::from(key.tick))),
                ("pose", write_pose(&key.pose)),
                ("morphs", write_morphs(&key.morphs)),
            ])
        };
        object(vec![
            ("length", Value::Number(f64::from(self.length))),
            ("loop", Value::Bool(self.looping)),
            ("keys", Value::List(self.keys.iter().map(key).collect())),
        ])
    }

    /// The pose is held after the last key; a looping clip starts again every `length` ticks.
    pub(crate) fn local(&self, elapsed: u32) -> u32 {
        if self.looping {
            elapsed % self.length
        } else {
            elapsed.min(self.length)
        }
    }
}

#[derive(Clone, Debug)]
struct Place {
    name: String,
    rotation: Option<usize>,
    position: Option<usize>,
    scale: Option<usize>,
}

/// Where each number of a pose is in its row: rotations, then positions and scales, then morph weights.
#[derive(Clone, Debug)]
pub(crate) struct Layout {
    places: Vec<Place>,
    pub turns: usize,
    size: usize,
    pub morphs: Vec<String>,
    pub width: usize,
}

impl Layout {
    pub fn new(rig: &Rig, pose: &Pose, morphs: Vec<String>) -> Self {
        let posed: Vec<(&str, &BonePose)> = rig
            .bones
            .iter()
            .filter_map(|bone| {
                pose.get(&bone.name)
                    .map(|value| (bone.name.as_str(), value))
            })
            .collect();
        let mut size = 0;
        let mut take = |there: bool, width: usize| {
            there.then(|| {
                size += width;
                size - width
            })
        };
        let rotations: Vec<_> = posed
            .iter()
            .map(|(_, bone)| take(bone.rotation.is_some(), 4))
            .collect();
        let positions: Vec<_> = posed
            .iter()
            .map(|(_, bone)| take(bone.position.is_some(), 3))
            .collect();
        let scales: Vec<_> = posed
            .iter()
            .map(|(_, bone)| take(bone.scale.is_some(), 3))
            .collect();
        let places = posed
            .iter()
            .enumerate()
            .map(|(i, (name, _))| Place {
                name: (*name).to_owned(),
                rotation: rotations[i],
                position: positions[i],
                scale: scales[i],
            })
            .collect();
        Self {
            places,
            turns: 4 * rotations.iter().flatten().count(),
            size,
            width: size + morphs.len(),
            morphs,
        }
    }

    pub fn row(&self, pose: &Pose, morphs: &Morphs) -> Vec<f64> {
        let mut row = vec![0.0; self.width];
        for place in &self.places {
            let Some(bone) = pose.get(&place.name) else {
                continue;
            };
            if let (Some(at), Some(q)) = (place.rotation, &bone.rotation) {
                row[at..at + 4].copy_from_slice(q);
            }
            if let (Some(at), Some(v)) = (place.position, &bone.position) {
                row[at..at + 3].copy_from_slice(v);
            }
            if let (Some(at), Some(v)) = (place.scale, &bone.scale) {
                row[at..at + 3].copy_from_slice(v);
            }
        }
        for (name, weight) in morphs {
            if let Some(i) = self.morphs.iter().position(|own| own == name) {
                row[self.size + i] = *weight;
            }
        }
        row
    }

    pub fn pose(&self, row: &[f64]) -> Pose {
        let vector = |at: usize| [row[at], row[at + 1], row[at + 2]];
        Pose(
            self.places
                .iter()
                .map(|place| {
                    let bone = BonePose {
                        rotation: place
                            .rotation
                            .map(|at| [row[at], row[at + 1], row[at + 2], row[at + 3]]),
                        position: place.position.map(vector),
                        scale: place.scale.map(vector),
                    };
                    (place.name.clone(), bone)
                })
                .collect(),
        )
    }

    /// The weights in a row, for the morphs that are `kept`.
    pub fn weights(&self, row: &[f64], kept: impl Fn(&str) -> bool) -> Morphs {
        self.morphs
            .iter()
            .zip(&row[self.size..])
            .filter(|(name, _)| kept(name))
            .map(|(name, weight)| (name.clone(), *weight))
            .collect()
    }

    /// Whether `pose` has these bones and these channels, no more and no less.
    pub fn is_shape_of(&self, pose: &Pose) -> bool {
        pose.0.len() == self.places.len()
            && self.places.iter().all(|place| {
                pose.get(&place.name).is_some_and(|bone| {
                    bone.rotation.is_some() == place.rotation.is_some()
                        && bone.position.is_some() == place.position.is_some()
                        && bone.scale.is_some() == place.scale.is_some()
                })
            })
    }
}

/// `a` toward `b`, in place: the arithmetic of `blend_poses`. Exact at both ends.
pub(crate) fn mix_rows(a: &mut [f64], b: &[f64], weight: f64, turns: usize) {
    if weight <= 0.0 {
        return;
    }
    if weight >= 1.0 {
        a.copy_from_slice(b);
        return;
    }
    let (turning, lines) = a.split_at_mut(turns);
    let (others, ends) = b.split_at(turns);
    for (p, q) in turning.chunks_exact_mut(4).zip(others.chunks_exact(4)) {
        let out = slerp(&[p[0], p[1], p[2], p[3]], &[q[0], q[1], q[2], q[3]], weight);
        p.copy_from_slice(&out);
    }
    for (from, to) in lines.iter_mut().zip(ends) {
        *from += (to - *from) * weight;
    }
}

/// A clip as rows of one layout.
#[derive(Clone, Debug)]
pub(crate) struct Rows {
    ticks: Vec<u32>,
    rows: Vec<Vec<f64>>,
}

impl Rows {
    pub fn new(clip: &PoseClip, layout: &Layout) -> Self {
        Self {
            ticks: clip.keys.iter().map(|key| key.tick).collect(),
            rows: clip
                .keys
                .iter()
                .map(|key| layout.row(&key.pose, &key.morphs))
                .collect(),
        }
    }

    /// The row at a place inside the clip, whole ticks or not.
    pub fn sample(&self, out: &mut [f64], local: f64, turns: usize) {
        let low = self
            .ticks
            .partition_point(|tick| f64::from(*tick) <= local)
            .max(1)
            - 1;
        out.copy_from_slice(&self.rows[low]);
        let at = f64::from(self.ticks[low]);
        if at != local && low + 1 < self.rows.len() {
            let next = f64::from(self.ticks[low + 1]);
            mix_rows(out, &self.rows[low + 1], (local - at) / (next - at), turns);
        }
    }
}

/// One clip at an integer number of ticks since it began.
pub fn sample_pose_clip(
    rig: &Rig,
    clip: &PoseClip,
    elapsed: u32,
) -> Result<(Pose, Morphs), PoseError> {
    need(elapsed <= MAX_TICK, "elapsed", "expected a number of ticks")?;
    let morphs = clip.weighs().iter().map(|(name, _)| name.clone()).collect();
    let layout = Layout::new(rig, clip.first(), morphs);
    let mut row = vec![0.0; layout.width];
    Rows::new(clip, &layout).sample(&mut row, f64::from(clip.local(elapsed)), layout.turns);
    Ok((layout.pose(&row), layout.weights(&row, |_| true)))
}

/// Positions and orientations of every bone in the frame of the rig; unposed
/// bones take their rest values. With a scale anywhere, each bone also has
/// the product of the ones above it, axis by axis.
pub fn resolve_rig_pose(rig: &Rig, pose: &Pose) -> Result<Pose, PoseError> {
    for (name, bone) in &pose.0 {
        let at = format!("pose.{name}");
        need(rig.has(name), &at, "not a bone of this rig")?;
        need(*bone != BonePose::default(), &at, "poses nothing")?;
        need(
            bone.rotation.as_ref().is_none_or(is_unit),
            format_args!("{at}.rotation"),
            "expected a unit quaternion",
        )?;
        for (key, line) in [("position", &bone.position), ("scale", &bone.scale)] {
            need(
                line.as_ref().is_none_or(is_bounded),
                format_args!("{at}.{key}"),
                "expected a bounded vector",
            )?;
        }
    }
    let own = |bone: &Bone| pose.get(&bone.name).copied().unwrap_or_default();
    let scaled = rig
        .bones
        .iter()
        .any(|bone| bone.scale.is_some() || own(bone).scale.is_some());
    let mut out: Vec<(Quat, Vec3, Vec3)> = Vec::with_capacity(rig.bones.len());
    for bone in &rig.bones {
        let local = own(bone);
        let rotation = local.rotation.unwrap_or(bone.rotation);
        let position = local.position.unwrap_or(bone.position);
        let scale = local.scale.or(bone.scale).unwrap_or([1.0; 3]);
        out.push(match bone.parent {
            None => (rotation, position, scale),
            Some(parent) => {
                let (q, at, size) = out[parent];
                let moved = turn(&q, &std::array::from_fn(|i| size[i] * position[i]));
                (
                    unit(multiply(&q, &rotation)),
                    std::array::from_fn(|i| moved[i] + at[i]),
                    std::array::from_fn(|i| size[i] * scale[i]),
                )
            }
        });
    }
    Ok(Pose(
        rig.bones
            .iter()
            .zip(out)
            .map(|(bone, (rotation, position, scale))| {
                let placed = BonePose {
                    rotation: Some(rotation),
                    position: Some(position),
                    scale: scaled.then_some(scale),
                };
                (bone.name.clone(), placed)
            })
            .collect(),
    ))
}

/// Within the range that coordinates and parameters share.
pub(crate) fn coordinate(value: Option<&Value>) -> Option<f64> {
    number(value, -COORDINATE_LIMIT, COORDINATE_LIMIT)
}
