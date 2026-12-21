//! Scheduled oriented box and capsule witnesses against committed authored
//! colliders: overlaps and sweeps, with the filters, order and starting-overlap
//! policy of the sphere queries.
use super::{Body, Error, Mode, invalid, present_value, valid_id, vec3, within};
use rapier3d::{
    parry::query::{ShapeCastOptions, cast_shapes, intersection_test},
    prelude::*,
};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};

const MAX_SAMPLES: usize = 64;
const MAX_HITS: usize = 256;
const LIMIT: f64 = 10_000.;
/// Two targets whose cast distances differ by less than this are a tie: the
/// first in the query order answers. A cast between polytopes is iterative.
const TIE: f64 = 1e-6;

fn default_hits() -> usize {
    32
}

/// Which volume an array of the fixture holds.
#[derive(Clone, Copy, PartialEq)]
pub(super) enum Kind {
    Box,
    Capsule,
}

impl Kind {
    fn label(self) -> &'static str {
        match self {
            Kind::Box => "box",
            Kind::Capsule => "capsule",
        }
    }
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub(super) struct VolumeSpec {
    id: String,
    tick: u32,
    center: [f64; 3],
    #[serde(default, deserialize_with = "present_value")]
    rotation: Option<[f64; 4]>,
    #[serde(default, deserialize_with = "present_value")]
    half_extents: Option<[f64; 3]>,
    #[serde(default, deserialize_with = "present_value")]
    radius: Option<f64>,
    #[serde(default, deserialize_with = "present_value")]
    half_height: Option<f64>,
    #[serde(default, deserialize_with = "present_value")]
    direction: Option<[f64; 3]>,
    #[serde(default, deserialize_with = "present_value")]
    max_distance: Option<f64>,
    #[serde(default, deserialize_with = "present_value")]
    mode: Option<Mode>,
    #[serde(default)]
    exclude_body_ids: Vec<String>,
    #[serde(default, deserialize_with = "present_value")]
    max_hits: Option<usize>,
}

#[derive(Debug, Serialize)]
pub(super) struct VolumeOverlapSample {
    id: String,
    tick: u32,
    hits: Vec<VolumeOverlapHit>,
    truncated: bool,
}

#[derive(Debug, Serialize)]
struct VolumeOverlapHit {
    id: String,
    mode: Mode,
    parts: Vec<usize>,
}

#[derive(Debug, Serialize)]
pub(super) struct VolumeSweepSample {
    id: String,
    tick: u32,
    hit: Option<VolumeSweepHit>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct VolumeSweepHit {
    id: String,
    mode: Mode,
    part: usize,
    tick: u32,
    distance: f64,
    center: [f64; 3],
    initial_overlap: bool,
    normal: Option<[f64; 3]>,
}

fn norm(v: [f64; 3]) -> f64 {
    v[0].hypot(v[1]).hypot(v[2])
}

/// Validate one array of the fixture and order it by tick, then by ID.
pub(super) fn schedule<'a>(
    specs: &'a [VolumeSpec],
    ticks: u32,
    authored: &BTreeMap<&str, &Body>,
    kind: Kind,
    sweep: bool,
) -> Result<BTreeMap<u32, Vec<&'a VolumeSpec>>, Error> {
    let what = if sweep { "sweep" } else { "overlap" };
    if specs.len() > MAX_SAMPLES {
        return Err(invalid(format!(
            "Native {} {what} query budget exceeded (64)",
            kind.label()
        )));
    }
    let mut ids = BTreeSet::new();
    let mut scheduled = BTreeMap::<_, Vec<_>>::new();
    for spec in specs {
        let exclusions: BTreeSet<_> = spec.exclude_body_ids.iter().map(String::as_str).collect();
        let rotation = spec.rotation.unwrap_or([0., 0., 0., 1.]);
        let unit_rotation = within(rotation, -2., 2.)
            && (rotation.iter().map(|v| v * v).sum::<f64>().sqrt() - 1.).abs() <= 1e-6;
        // Each array holds one kind of volume, with its own fields and no other.
        let shape = match kind {
            Kind::Box => {
                spec.radius.is_none()
                    && spec.half_height.is_none()
                    && spec
                        .half_extents
                        .is_some_and(|half| within(half, 0.001, LIMIT))
            }
            Kind::Capsule => {
                spec.half_extents.is_none()
                    && spec.radius.is_some_and(|r| within([r], 0.001, LIMIT))
                    && spec.half_height.is_some_and(|h| within([h], 0.001, LIMIT))
            }
        };
        let travel = if sweep {
            spec.max_hits.is_none()
                && spec
                    .direction
                    .is_some_and(|d| within(d, -LIMIT, LIMIT) && norm(d) >= 1e-9)
                && spec.max_distance.is_some_and(|d| within([d], 1e-6, LIMIT))
        } else {
            spec.direction.is_none()
                && spec.max_distance.is_none()
                && (1..=MAX_HITS).contains(&spec.max_hits.unwrap_or_else(default_hits))
        };
        if spec.tick > ticks
            || !valid_id(&spec.id)
            || !ids.insert(spec.id.as_str())
            || !within(spec.center, -LIMIT, LIMIT)
            || !unit_rotation
            || !shape
            || !travel
            || exclusions.len() > MAX_HITS
            || exclusions.len() != spec.exclude_body_ids.len()
            || !exclusions.iter().all(|id| authored.contains_key(id))
        {
            return Err(invalid(format!(
                "Invalid or duplicate native {} {what}: {}",
                kind.label(),
                spec.id
            )));
        }
        scheduled.entry(spec.tick).or_default().push(spec);
    }
    for same_tick in scheduled.values_mut() {
        same_tick.sort_unstable_by_key(|spec| spec.id.as_str());
    }
    Ok(scheduled)
}

enum Volume {
    Box(Cuboid),
    Capsule(Capsule),
}

impl Volume {
    fn shape(&self) -> &dyn rapier3d::parry::shape::Shape {
        match self {
            Volume::Box(cuboid) => cuboid,
            Volume::Capsule(capsule) => capsule,
        }
    }
}

impl VolumeSpec {
    // Validated by `schedule`: the fields of the volume are present.
    fn volume(&self) -> (Volume, rapier3d::math::Pose) {
        let [x, y, z, w] = self.rotation.unwrap_or([0., 0., 0., 1.]);
        let rotation = Rotation::from_xyzw(x as f32, y as f32, z as f32, w as f32).normalize();
        let pose = rapier3d::math::Pose::from_parts(vec3(self.center), rotation);
        let volume = match (self.half_extents, self.radius, self.half_height) {
            (Some(half), _, _) => Volume::Box(Cuboid::new(vec3(half))),
            (None, Some(radius), Some(half_height)) => {
                Volume::Capsule(Capsule::new_y(half_height as f32, radius as f32))
            }
            _ => unreachable!("scheduled volume without its dimensions"),
        };
        (volume, pose)
    }

    fn skips(&self, id: &str, body: &Body, excluded: &BTreeSet<&str>) -> bool {
        body.sensor == Some(true)
            || excluded.contains(id)
            || self.mode.is_some_and(|mode| mode != body.mode)
    }

    pub(super) fn overlap(
        &self,
        world: &PhysicsWorld,
        handles: &BTreeMap<&str, RigidBodyHandle>,
        authored: &BTreeMap<&str, &Body>,
    ) -> Result<VolumeOverlapSample, Error> {
        let (volume, pose) = self.volume();
        let max_hits = self.max_hits.unwrap_or_else(default_hits);
        let excluded: BTreeSet<_> = self.exclude_body_ids.iter().map(String::as_str).collect();
        let mut sample = VolumeOverlapSample {
            id: self.id.clone(),
            tick: self.tick,
            hits: Vec::new(),
            truncated: false,
        };
        for (&id, &handle) in handles {
            let body = authored[id];
            if self.skips(id, body, &excluded) {
                continue;
            }
            let mut parts = Vec::new();
            for (i, &part) in world.bodies[handle].colliders().iter().enumerate() {
                let collider = &world.colliders[part];
                if !intersection_test(&pose, volume.shape(), collider.position(), collider.shape())
                    .map_err(|_| invalid("Unsupported native volume overlap shape pair"))?
                    .intersecting
                {
                    continue;
                }
                if sample.hits.len() == max_hits {
                    sample.truncated = true;
                    return Ok(sample);
                }
                parts.push(i);
            }
            if !parts.is_empty() {
                sample.hits.push(VolumeOverlapHit {
                    id: id.into(),
                    mode: body.mode,
                    parts,
                });
            }
        }
        Ok(sample)
    }

    pub(super) fn sweep(
        &self,
        world: &PhysicsWorld,
        handles: &BTreeMap<&str, RigidBodyHandle>,
        authored: &BTreeMap<&str, &Body>,
    ) -> Result<VolumeSweepSample, Error> {
        let (volume, pose) = self.volume();
        let direction = self.direction.unwrap_or([0., 0., 0.]);
        let max_distance = self.max_distance.unwrap_or(0.);
        let length = norm(direction);
        let unit = direction.map(|v| v / length);
        let velocity = vec3(unit);
        let options = ShapeCastOptions::with_max_time_of_impact(max_distance as f32);
        let excluded: BTreeSet<_> = self.exclude_body_ids.iter().map(String::as_str).collect();
        let mut sample = VolumeSweepSample {
            id: self.id.clone(),
            tick: self.tick,
            hit: None,
        };
        for (&id, &handle) in handles {
            let body = authored[id];
            if self.skips(id, body, &excluded) {
                continue;
            }
            for (part, &collider_handle) in world.bodies[handle].colliders().iter().enumerate() {
                let col = &world.colliders[collider_handle];
                // Starting overlap blocks at zero distance, with no normal.
                if intersection_test(&pose, volume.shape(), col.position(), col.shape())
                    .map_err(|_| invalid("Unsupported native volume sweep initial shape pair"))?
                    .intersecting
                {
                    sample.hit = Some(VolumeSweepHit {
                        id: id.into(),
                        mode: body.mode,
                        part,
                        tick: self.tick,
                        distance: 0.,
                        center: self.center,
                        initial_overlap: true,
                        normal: None,
                    });
                    return Ok(sample);
                }
                if sample.hit.as_ref().is_some_and(|h| h.distance == 0.) {
                    continue;
                }
                let Some(hit) = cast_shapes(
                    &pose,
                    velocity,
                    volume.shape(),
                    col.position(),
                    Vector::ZERO,
                    col.shape(),
                    options,
                )
                .map_err(|_| invalid("Unsupported native volume sweep shape pair"))?
                else {
                    continue;
                };
                let distance = f64::from(hit.time_of_impact);
                if !within([distance], 0., max_distance)
                    || sample
                        .hit
                        .as_ref()
                        .is_some_and(|current| distance >= current.distance - TIE)
                {
                    continue;
                }
                // normal1 is local to the moving volume: bring it to world
                // space, then face it against the sweep.
                let outward = pose
                    .rotation
                    .mul_vec3(hit.normal1)
                    .to_array()
                    .map(f64::from);
                let length = norm(outward);
                if !length.is_finite() || length == 0. {
                    continue;
                }
                let normal = outward.map(|v| if v == 0. { 0. } else { -v / length });
                sample.hit = Some(VolumeSweepHit {
                    id: id.into(),
                    mode: body.mode,
                    part,
                    tick: self.tick,
                    distance,
                    center: std::array::from_fn(|i| self.center[i] + unit[i] * distance),
                    initial_overlap: false,
                    normal: Some(normal),
                });
            }
        }
        Ok(sample)
    }
}
