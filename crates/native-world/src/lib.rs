//! Native Rapier adapter for the rigid-world conformance slice, not a general this.world/1 reader.
use rapier3d::prelude::*;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};

mod fast;
mod joints;
mod overlaps;
mod rays;
mod sensors;
mod sweeps;
mod volumes;
mod wrenches;
use joints::JointSpec;
use overlaps::{OverlapSample, OverlapSpec};
use rays::{RaySample, RaySpec};
use sensors::{MAX_SENSOR_EVENTS, MAX_SENSORS, Pair, SensorEvent};
use sweeps::{SweepSample, SweepSpec};
use volumes::{VolumeOverlapSample, VolumeSpec, VolumeSweepSample};
use wrenches::WrenchSpec;

pub const CONTRACT: &str = "this-3d.native-conformance/1";
/// Native-only envelope. The shared web/native conformance format remains strict.
pub const MECHANISMS: &str = "this-3d.native-mechanisms/1";
pub const MAX_INPUT_BYTES: usize = 1024 * 1024;
const MAX_TICKS: u32 = 3600;
const MAX_WORLD_TICK: u32 = 1_000_000;

#[derive(Debug)]
pub struct Error(String);
impl std::fmt::Display for Error {
    fn fmt(&self, out: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        out.write_str(&self.0)
    }
}
impl std::error::Error for Error {}

fn invalid(msg: impl Into<String>) -> Error {
    Error(msg.into())
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Fixture {
    format: String,
    ticks: u32,
    world: Document,
    #[serde(default)]
    rays: Vec<RaySpec>,
    #[serde(default, rename = "overlapSpheres")]
    overlap_spheres: Vec<OverlapSpec>,
    #[serde(default, rename = "sweepSpheres")]
    sweep_spheres: Vec<SweepSpec>,
    #[serde(default, rename = "overlapBoxes")]
    overlap_boxes: Vec<VolumeSpec>,
    #[serde(default, rename = "overlapCapsules")]
    overlap_capsules: Vec<VolumeSpec>,
    #[serde(default, rename = "sweepBoxes")]
    sweep_boxes: Vec<VolumeSpec>,
    #[serde(default, rename = "sweepCapsules")]
    sweep_capsules: Vec<VolumeSpec>,
    #[serde(default)]
    wrenches: Vec<WrenchSpec>,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Document {
    format: String,
    #[serde(default, rename = "seed")]
    _seed: u32, // No random subsystem is supported.
    scene: Scene,
    simulation: Simulation,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Scene {
    version: String,
    nodes: Vec<Node>,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Node {
    id: String,
    #[serde(default)]
    position: [f64; 3],
    #[serde(default, deserialize_with = "present_array")]
    rotation: Option<[f64; 3]>,
    #[serde(default, deserialize_with = "present_array")]
    quaternion: Option<[f64; 4]>,
    primitive: Primitive,
}
#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "lowercase", deny_unknown_fields)]
enum Primitive {
    Box { width: f64, height: f64, depth: f64 },
    Sphere { radius: f64 },
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Simulation {
    #[serde(default = "gravity")]
    gravity: [f64; 3],
    bodies: Vec<Body>,
    #[serde(default)]
    paths: Vec<Path>,
    #[serde(default)]
    joints: Vec<JointSpec>,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Body {
    id: String,
    mode: Mode,
    shape: Shape,
    #[serde(default)]
    velocity: [f64; 3],
    #[serde(default = "density")]
    density: f64,
    #[serde(default = "friction")]
    friction: f64,
    #[serde(default)]
    restitution: f64,
    #[serde(
        default,
        rename = "collisionGroups",
        deserialize_with = "collision_groups"
    )]
    collision_groups: Option<[u16; 2]>,
    #[serde(default, deserialize_with = "present_value")]
    sensor: Option<bool>,
    #[serde(default, rename = "canSleep", deserialize_with = "present_value")]
    can_sleep: Option<bool>,
}
fn collision_groups<'de, D: serde::Deserializer<'de>>(
    deserializer: D,
) -> Result<Option<[u16; 2]>, D::Error> {
    <[u16; 2]>::deserialize(deserializer).map(Some)
}
#[derive(Clone, Copy, Debug, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "lowercase")]
enum Mode {
    Fixed,
    Dynamic,
    Kinematic,
}
#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "lowercase", deny_unknown_fields)]
enum Shape {
    Box {
        #[serde(rename = "halfExtents")]
        half_extents: [f64; 3],
    },
    Sphere {
        radius: f64,
    },
    Capsule {
        radius: f64,
        #[serde(rename = "halfHeight")]
        half_height: f64,
    },
    Cylinder {
        radius: f64,
        #[serde(rename = "halfHeight")]
        half_height: f64,
    },
    Compound {
        parts: Vec<ColliderPart>,
    },
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct ColliderPart {
    shape: Shape,
    #[serde(default)]
    position: [f64; 3],
    #[serde(default, deserialize_with = "present_array")]
    rotation: Option<[f64; 4]>,
}

fn normalized_quaternion(q: [f64; 4]) -> Option<Rotation> {
    let norm = q.iter().map(|value| value * value).sum::<f64>().sqrt();
    if !within(q, -1., 1.) || (norm - 1.).abs() > 1e-4 {
        return None;
    }
    let [x, y, z, w] = q.map(|value| (value / norm) as f32);
    Some(Rotation::from_xyzw(x, y, z, w))
}

/// Above this the web world builds a fixed box as a closed mesh with its
/// internal edges repaired, not as a cuboid. Same rule as `LARGE_HALF_EXTENT`
/// in `web/src/physics.js`.
const LARGE_HALF_EXTENT: f64 = 3.;

impl Body {
    /// A fixed body that is one large box: the only place where one is read.
    fn large_ground(&self) -> Option<[f64; 3]> {
        match self.shape {
            Shape::Box { half_extents }
                if self.mode == Mode::Fixed
                    && self.sensor.is_none()
                    && within(half_extents, 0.001, 100.)
                    && !within(half_extents, 0., LARGE_HALF_EXTENT) =>
            {
                Some(half_extents)
            }
            _ => None,
        }
    }
}

impl Shape {
    fn valid_primitive(&self, mode: &Mode) -> bool {
        match *self {
            Self::Box { half_extents } => {
                let max = if *mode == Mode::Dynamic {
                    100.
                } else {
                    LARGE_HALF_EXTENT
                };
                within(half_extents, 0.001, max)
            }
            Self::Sphere { radius } => within([radius], 0.001, 100.),
            Self::Capsule {
                radius,
                half_height,
            }
            | Self::Cylinder {
                radius,
                half_height,
            } => within([radius, half_height], 0.001, 100.),
            Self::Compound { .. } => false,
        }
    }

    fn primitive_collider(&self) -> Result<ColliderBuilder, Error> {
        match *self {
            Self::Sphere { radius } => Ok(ColliderBuilder::ball(radius as f32)),
            Self::Capsule {
                radius,
                half_height,
            } => Ok(ColliderBuilder::capsule_y(
                half_height as f32,
                radius as f32,
            )),
            Self::Cylinder {
                radius,
                half_height,
            } => Ok(ColliderBuilder::cylinder(half_height as f32, radius as f32)),
            Self::Box {
                half_extents: [x, y, z],
            } => Ok(ColliderBuilder::cuboid(x as f32, y as f32, z as f32)),
            Self::Compound { .. } => Err(invalid("Nested native collider compound")),
        }
    }
}

impl ColliderPart {
    fn local_pose(&self) -> Option<rapier3d::math::Pose> {
        if within(self.position, -100., 100.) {
            let rotation = match self.rotation {
                None => Rotation::IDENTITY,
                Some(q) => normalized_quaternion(q)?,
            };
            Some(rapier3d::math::Pose::from_parts(
                vec3(self.position),
                rotation,
            ))
        } else {
            None
        }
    }
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Path {
    id: String,
    keys: Vec<Key>,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Key {
    tick: u32,
    position: [f64; 3],
}
// Array fields may be absent, but null is not a rotation in scene-v2.
fn present_array<'de, D, const N: usize>(de: D) -> Result<Option<[f64; N]>, D::Error>
where
    D: serde::Deserializer<'de>,
    [f64; N]: Deserialize<'de>,
{
    <[f64; N]>::deserialize(de).map(Some)
}
fn present_value<'de, D, T>(de: D) -> Result<Option<T>, D::Error>
where
    D: serde::Deserializer<'de>,
    T: Deserialize<'de>,
{
    T::deserialize(de).map(Some)
}
impl Node {
    fn authored_pose(&self) -> Result<rapier3d::math::Pose, Error> {
        let q = match (self.rotation, self.quaternion) {
            (None, None) => Rotation::IDENTITY,
            (Some(angles), None) if within(angles, -360., 360.) => {
                // Scene-v2 uses intrinsic XYZ (qX*qY*qZ), with angles in degrees.
                // Keep the conversion in f64 before the Rapier f32 boundary.
                let [(s, a), (t, b), (u, c)] =
                    angles.map(|degrees| (degrees.to_radians() * 0.5).sin_cos());
                Rotation::from_xyzw(
                    (s * b * c + a * t * u) as f32,
                    (a * t * c - s * b * u) as f32,
                    (a * b * u + s * t * c) as f32,
                    (a * b * c - s * t * u) as f32,
                )
                .normalize()
            }
            (None, Some(q))
                if within(q, -1., 1.)
                    && (q.iter().map(|value| value * value).sum::<f64>().sqrt() - 1.).abs()
                        <= 1e-4 =>
            {
                let [x, y, z, w] = q.map(|value| value as f32);
                Rotation::from_xyzw(x, y, z, w).normalize()
            }
            _ => {
                return Err(invalid(format!(
                    "Invalid or ambiguous native rotation: {}",
                    self.id
                )));
            }
        };
        Ok(rapier3d::math::Pose::from_parts(vec3(self.position), q))
    }
}
fn gravity() -> [f64; 3] {
    [0., -9.81, 0.]
}
fn density() -> f64 {
    1.
}
fn friction() -> f64 {
    0.6
}

fn valid_id(id: &str) -> bool {
    id.len() <= 64
        && id.split(['-', '.']).all(|word| {
            !word.is_empty()
                && word
                    .bytes()
                    .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit())
        })
}
fn within(v: impl IntoIterator<Item = f64>, min: f64, max: f64) -> bool {
    v.into_iter().all(|x| (min..=max).contains(&x))
}
/// Greatest speed of an authored initial velocity, in m/s: the norm at which
/// the Web backend caps a body when it integrates a step. Same rule as
/// `LINEAR_VELOCITY_LIMIT` in `web/src/physics.js`.
pub const LINEAR_VELOCITY_LIMIT: f64 = 400.;
fn speed_within_limit(v: [f64; 3]) -> bool {
    let speed = (v[0] * v[0] + v[1] * v[1] + v[2] * v[2]).sqrt();
    within(v, -LINEAR_VELOCITY_LIMIT, LINEAR_VELOCITY_LIMIT) && speed <= LINEAR_VELOCITY_LIMIT
}
fn vec3(v: [f64; 3]) -> Vector {
    Vector::new(v[0] as f32, v[1] as f32, v[2] as f32)
}
impl Path {
    fn position_at(&self, tick: u32) -> Vector {
        let i = self.keys.partition_point(|k| k.tick <= tick);
        let a = &self.keys[i - 1];
        let Some(b) = self.keys.get(i) else {
            return vec3(a.position);
        };
        let fraction = f64::from(tick - a.tick) / f64::from(b.tick - a.tick);
        vec3(std::array::from_fn(|i| {
            a.position[i] + (b.position[i] - a.position[i]) * fraction
        }))
    }
}
struct ValidatedNode<'a> {
    source: &'a Node,
    pose: rapier3d::math::Pose,
}
struct PreparedWorld<'a> {
    nodes: BTreeMap<&'a str, ValidatedNode<'a>>,
    joints: Vec<GenericJoint>,
}
impl Document {
    fn validate(&self, mechanisms: bool) -> Result<PreparedWorld<'_>, Error> {
        if self.format != "this.world/1" || self.scene.version != "2" {
            return Err(invalid("Expected this.world/1 and scene version 2"));
        }
        let sim = &self.simulation;
        if self.scene.nodes.is_empty() {
            return Err(invalid("Expected at least one native scene node"));
        }
        if self.scene.nodes.len() > 256 || sim.bodies.len() > 256 || sim.paths.len() > 64 {
            return Err(invalid("Native scene/body/path limit exceeded"));
        }
        if sim.joints.len() > 64 {
            return Err(invalid("Native joint limit exceeded (64)"));
        }
        if sim.gravity[0] != 0. || sim.gravity[2] != 0. || !within([sim.gravity[1]], -100., 0.) {
            return Err(invalid("Expected downward Y gravity"));
        }
        let mut nodes = BTreeMap::new();
        for n in &self.scene.nodes {
            let primitive_valid = match n.primitive {
                Primitive::Box {
                    width,
                    height,
                    depth,
                } => within([width, height, depth], 0.01, 100.),
                Primitive::Sphere { radius } => within([radius], 0.01, 100.),
            };
            if !valid_id(&n.id)
                || !within(n.position, -1000., 1000.)
                || !primitive_valid
                || nodes
                    .insert(
                        n.id.as_str(),
                        ValidatedNode {
                            source: n,
                            pose: n.authored_pose()?,
                        },
                    )
                    .is_some()
            {
                return Err(invalid(format!(
                    "Invalid or duplicate native node: {}",
                    n.id
                )));
            }
        }
        let mut bodies = BTreeMap::new();
        let mut collider_count = 0;
        let mut sensors = BTreeSet::new();
        for b in &sim.bodies {
            if let Some(flag) = b.sensor {
                if !flag || b.mode != Mode::Fixed || matches!(b.shape, Shape::Compound { .. }) {
                    return Err(invalid(
                        "Native sensor requires sensor:true on a fixed primitive body",
                    ));
                }
                sensors.insert(b.id.as_str());
                if sensors.len() > MAX_SENSORS {
                    return Err(invalid("Native sensor budget exceeded (16)"));
                }
            }
            if b.can_sleep
                .is_some_and(|flag| flag || b.mode != Mode::Dynamic)
            {
                return Err(invalid(
                    "Native canSleep is false on a dynamic body, or absent",
                ));
            }
            let shape_valid = match &b.shape {
                Shape::Compound { parts } => {
                    if !(1..=16).contains(&parts.len()) {
                        return Err(invalid("Expected 1–16 native compound parts"));
                    }
                    collider_count += parts.len();
                    for (i, part) in parts.iter().enumerate() {
                        if b.mode == Mode::Kinematic && matches!(part.shape, Shape::Capsule { .. })
                        {
                            return Err(invalid(
                                "Native kinematic compound capsule parts are unsupported",
                            ));
                        }
                        if !part.shape.valid_primitive(&b.mode) || part.local_pose().is_none() {
                            return Err(invalid(format!(
                                "Invalid or unsupported native compound part {i}: {}",
                                b.id
                            )));
                        }
                    }
                    true
                }
                shape => {
                    collider_count += 1;
                    shape.valid_primitive(&b.mode) || b.large_ground().is_some()
                }
            };
            if collider_count > 1024 {
                return Err(invalid("Native collision proxy budget exceeded (1024)"));
            }
            if !nodes.contains_key(b.id.as_str())
                || bodies.insert(b.id.as_str(), &b.mode).is_some()
                || !speed_within_limit(b.velocity)
                || !within([b.density], 0.01, 25000.)
                || !within([b.friction, b.restitution], 0., 1.)
                || !shape_valid
            {
                return Err(invalid(format!(
                    "Invalid or unsupported native body: {}",
                    b.id
                )));
            }
        }
        let mut paths = BTreeSet::new();
        for p in &sim.paths {
            if bodies.get(p.id.as_str()) != Some(&&Mode::Kinematic)
                || !paths.insert(&p.id)
                || !(1..=256).contains(&p.keys.len())
                || p.keys[0].tick != 0
                || p.keys[0].position != nodes[p.id.as_str()].source.position
                || p.keys.windows(2).any(|w| w[0].tick >= w[1].tick)
                || p.keys
                    .iter()
                    .any(|k| k.tick > MAX_WORLD_TICK || !within(k.position, -1000., 1000.))
            {
                return Err(invalid(format!("Invalid native path: {}", p.id)));
            }
        }
        // Prepare every joint before inserting any body into Rapier.
        let joints = sim
            .joints
            .iter()
            .map(|joint| {
                if sensors.contains(joint.a.as_str()) || sensors.contains(joint.b.as_str()) {
                    return Err(invalid("Native sensor may not be a joint endpoint"));
                }
                joint.prepare(mechanisms, &nodes, &bodies)
            })
            .collect::<Result<_, _>>()?;
        Ok(PreparedWorld { nodes, joints })
    }
}

/// The box and capsule queries still to run, and what they have returned.
struct VolumeSchedules<'s, 'a> {
    overlaps: &'s mut [BTreeMap<u32, Vec<&'a VolumeSpec>>],
    overlap_samples: &'s mut [Vec<VolumeOverlapSample>; 2],
    sweeps: &'s mut [BTreeMap<u32, Vec<&'a VolumeSpec>>],
    sweep_samples: &'s mut [Vec<VolumeSweepSample>; 2],
}

impl VolumeSchedules<'_, '_> {
    fn sample(
        &mut self,
        tick: u32,
        physics: &PhysicsWorld,
        handles: &BTreeMap<&str, RigidBodyHandle>,
        authored: &BTreeMap<&str, &Body>,
    ) -> Result<(), Error> {
        for (schedule, samples) in self
            .overlaps
            .iter_mut()
            .zip(self.overlap_samples.iter_mut())
        {
            for query in schedule.remove(&tick).unwrap_or_default() {
                samples.push(query.overlap(physics, handles, authored)?);
            }
        }
        for (schedule, samples) in self.sweeps.iter_mut().zip(self.sweep_samples.iter_mut()) {
            for query in schedule.remove(&tick).unwrap_or_default() {
                samples.push(query.sweep(physics, handles, authored)?);
            }
        }
        Ok(())
    }
}

#[derive(Debug, Serialize)]
pub struct Trace {
    format: &'static str,
    frames: Vec<Frame>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    rays: Vec<RaySample>,
    #[serde(rename = "overlapSpheres", skip_serializing_if = "Vec::is_empty")]
    overlap_spheres: Vec<OverlapSample>,
    #[serde(rename = "sweepSpheres", skip_serializing_if = "Vec::is_empty")]
    sweep_spheres: Vec<SweepSample>,
    #[serde(rename = "overlapBoxes", skip_serializing_if = "Vec::is_empty")]
    overlap_boxes: Vec<VolumeOverlapSample>,
    #[serde(rename = "overlapCapsules", skip_serializing_if = "Vec::is_empty")]
    overlap_capsules: Vec<VolumeOverlapSample>,
    #[serde(rename = "sweepBoxes", skip_serializing_if = "Vec::is_empty")]
    sweep_boxes: Vec<VolumeSweepSample>,
    #[serde(rename = "sweepCapsules", skip_serializing_if = "Vec::is_empty")]
    sweep_capsules: Vec<VolumeSweepSample>,
}
#[derive(Debug, Serialize)]
struct Frame {
    tick: u32,
    poses: Vec<Option<Pose>>,
    despawned: Vec<Removal>,
    #[serde(rename = "sensorEvents", skip_serializing_if = "Vec::is_empty")]
    sensor_events: Vec<SensorEvent>,
}
#[derive(Debug, Serialize)]
struct Pose {
    id: String,
    position: [f32; 3],
    rotation: [f32; 4],
}
#[derive(Debug, Serialize)]
struct Removal {
    id: String,
    tick: u32,
    reason: &'static str,
    position: [f32; 3],
}

/// A box as twelve triangles whose shared edges do not catch what slides over
/// them, corner for corner and face for face as the web world builds it.
fn mesh_box([x, y, z]: [f64; 3]) -> Result<ColliderBuilder, Error> {
    let vertices = (0..8)
        .map(|i| {
            vec3([
                if i & 1 == 0 { -x } else { x },
                if i & 2 == 0 { -y } else { y },
                if i & 4 == 0 { -z } else { z },
            ])
        })
        .collect();
    let triangles = vec![
        [0, 4, 6],
        [0, 6, 2],
        [1, 3, 7],
        [1, 7, 5],
        [0, 1, 5],
        [0, 5, 4],
        [2, 6, 7],
        [2, 7, 3],
        [0, 2, 3],
        [0, 3, 1],
        [4, 5, 7],
        [4, 7, 6],
    ];
    ColliderBuilder::trimesh_with_flags(vertices, triangles, TriMeshFlags::FIX_INTERNAL_EDGES)
        .map_err(|e| invalid(format!("Could not construct native ground: {e}")))
}
fn floor() -> Result<ColliderBuilder, Error> {
    Ok(mesh_box([12., 0.25, 12.])?
        .translation(Vector::new(0., -0.25, 0.))
        .friction(0.95))
}

/// Parse and simulate an explicitly bounded fixture. No configuration is silently delegated to a web backend.
pub fn run(input: &[u8]) -> Result<Trace, Error> {
    if input.len() > MAX_INPUT_BYTES {
        return Err(invalid("Native fixture byte limit exceeded"));
    }
    let fixture: Fixture = serde_json::from_slice(input)
        .map_err(|e| invalid(format!("Unsupported or invalid native fixture JSON: {e}")))?;
    let format = match fixture.format.as_str() {
        CONTRACT => CONTRACT,
        MECHANISMS => MECHANISMS,
        _ => return Err(invalid("Unsupported native fixture format or tick count")),
    };
    if !(1..=MAX_TICKS).contains(&fixture.ticks) {
        return Err(invalid("Unsupported native fixture format or tick count"));
    }
    let PreparedWorld { nodes, joints } = fixture.world.validate(format == MECHANISMS)?;
    let sim = &fixture.world.simulation;
    let authored: BTreeMap<_, _> = sim.bodies.iter().map(|b| (b.id.as_str(), b)).collect();
    let mut ray_schedule = rays::schedule(&fixture.rays, fixture.ticks, &authored)?;
    let mut overlap_schedule =
        overlaps::schedule(&fixture.overlap_spheres, fixture.ticks, &authored)?;
    let mut sweep_schedule = sweeps::schedule(&fixture.sweep_spheres, fixture.ticks, &authored)?;
    // Box and capsule volumes: two arrays of overlaps, two of sweeps.
    let mut volume_overlaps = [
        (&fixture.overlap_boxes, volumes::Kind::Box),
        (&fixture.overlap_capsules, volumes::Kind::Capsule),
    ]
    .into_iter()
    .map(|(specs, kind)| volumes::schedule(specs, fixture.ticks, &authored, kind, false))
    .collect::<Result<Vec<_>, _>>()?;
    let mut volume_sweeps = [
        (&fixture.sweep_boxes, volumes::Kind::Box),
        (&fixture.sweep_capsules, volumes::Kind::Capsule),
    ]
    .into_iter()
    .map(|(specs, kind)| volumes::schedule(specs, fixture.ticks, &authored, kind, true))
    .collect::<Result<Vec<_>, _>>()?;
    // Queries are qualified against the shapes the bodies name, and a large
    // fixed box is not one: it is a surface without an inside.
    let queries = fixture.rays.len()
        + fixture.overlap_spheres.len()
        + fixture.sweep_spheres.len()
        + fixture.overlap_boxes.len()
        + fixture.overlap_capsules.len()
        + fixture.sweep_boxes.len()
        + fixture.sweep_capsules.len();
    if queries > 0 && sim.bodies.iter().any(|b| b.large_ground().is_some()) {
        return Err(invalid(
            "Native queries are not qualified against a fixed box over 3 m",
        ));
    }
    let mut wrench_schedule = wrenches::schedule(&fixture.wrenches, fixture.ticks, &authored)?;
    let mut volume_overlap_samples: [Vec<VolumeOverlapSample>; 2] = [Vec::new(), Vec::new()];
    let mut volume_sweep_samples: [Vec<VolumeSweepSample>; 2] = [Vec::new(), Vec::new()];
    let mut physics = PhysicsWorld::new();
    physics.gravity = vec3(sim.gravity);
    physics.integration_parameters.dt = 1. / 60.;
    physics.insert(RigidBodyBuilder::fixed(), floor()?);
    let mut handles = BTreeMap::new();
    let mut fresh = Vec::new();
    // A weak or slow motor can fall below Rapier's sleep thresholds. It does
    // not wake a sleeping island just by having a nonzero target. Set persistent
    // activation policy on both dynamic endpoints, not a per-tick wake-up.
    let driven: BTreeSet<_> = sim
        .joints
        .iter()
        .filter(|j| j.has_motor())
        .flat_map(|j| [j.a.as_str(), j.b.as_str()])
        .collect();
    for b in &sim.bodies {
        let mut body = match b.mode {
            Mode::Fixed => RigidBodyBuilder::fixed(),
            Mode::Kinematic => RigidBodyBuilder::kinematic_position_based(),
            Mode::Dynamic => RigidBodyBuilder::dynamic()
                .can_sleep(b.can_sleep.is_none() && !driven.contains(b.id.as_str()))
                .linvel(vec3(b.velocity))
                .ccd_enabled(true),
        };
        body = body.pose(nodes[b.id.as_str()].pose);
        let material = |collider: ColliderBuilder| {
            let collider = if b.sensor == Some(true) {
                collider.sensor(true)
            } else {
                collider
            };
            let collider = collider
                .density(b.density as f32)
                .friction(b.friction as f32)
                .restitution(b.restitution as f32);
            match b.collision_groups {
                Some([membership, filter]) => collider.collision_groups(InteractionGroups::new(
                    Group::from_bits_retain(membership.into()),
                    Group::from_bits_retain(filter.into()),
                    InteractionTestMode::And,
                )),
                None => collider,
            }
        };
        let handle = match &b.shape {
            Shape::Compound { parts } => {
                let handle = physics.insert_body(body);
                for part in parts {
                    let local = part
                        .local_pose()
                        .ok_or_else(|| invalid("Missing validated compound part pose"))?;
                    let collider = material(part.shape.primitive_collider()?).position(local);
                    physics.insert_collider(collider, Some(handle));
                }
                handle
            }
            shape => {
                let collider = match b.large_ground() {
                    Some(half_extents) => mesh_box(half_extents)?,
                    None => shape.primitive_collider()?,
                };
                physics.insert(body, material(collider)).0
            }
        };
        if matches!(b.mode, Mode::Dynamic) {
            fast::sweep(&mut physics, handle);
            fresh.push(handle);
        }
        handles.insert(b.id.as_str(), handle);
    }
    for (joint, data) in sim.joints.iter().zip(joints) {
        physics.insert_impulse_joint(handles[joint.a.as_str()], handles[joint.b.as_str()], data);
    }
    let mut frames = Vec::with_capacity(fixture.ticks as usize);
    let mut rays = Vec::with_capacity(fixture.rays.len());
    if let Some(initial) = ray_schedule.remove(&0) {
        rays.extend(
            initial
                .into_iter()
                .map(|ray| ray.sample(&physics, &handles, &authored)),
        );
    }
    let mut overlap_spheres = Vec::with_capacity(fixture.overlap_spheres.len());
    if let Some(queries) = overlap_schedule.remove(&0) {
        for query in queries {
            overlap_spheres.push(query.sample(&physics, &handles, &authored)?);
        }
    }
    let mut sweep_spheres = Vec::with_capacity(fixture.sweep_spheres.len());
    if let Some(queries) = sweep_schedule.remove(&0) {
        for query in queries {
            sweep_spheres.push(query.sample(&physics, &handles, &authored)?);
        }
    }
    let mut volumes = VolumeSchedules {
        overlaps: &mut volume_overlaps,
        overlap_samples: &mut volume_overlap_samples,
        sweeps: &mut volume_sweeps,
        sweep_samples: &mut volume_sweep_samples,
    };
    volumes.sample(0, &physics, &handles, &authored)?;
    let mut sensor_pairs = Pair::compile(&sim.bodies);
    let mut sensor_event_count = 0;
    for tick in 1..=fixture.ticks {
        for p in &sim.paths {
            if let Some(h) = handles.get(p.id.as_str()) {
                physics.bodies[*h].set_next_kinematic_translation(p.position_at(tick));
            }
        }
        fast::sweep_all(&mut physics, &mut fresh);
        // A force lasts the step it was asked for, as in the web world.
        let pushed = wrenches::push(&mut physics, &handles, wrench_schedule.remove(&(tick - 1)));
        physics.step();
        wrenches::release(&mut physics, pushed);
        for (id, h) in &handles {
            let body = &physics.bodies[*h];
            if !body.translation().is_finite() || !body.rotation().is_finite() {
                return Err(invalid(format!(
                    "Non-finite native pose at tick {tick}: {id}"
                )));
            }
        }
        let mut despawned = Vec::new();
        handles.retain(|id, h| {
            let p = physics.bodies[*h].translation();
            if p.y >= -4. {
                return true;
            }
            despawned.push(Removal {
                id: (*id).into(),
                tick,
                reason: "below-world",
                position: p.to_array(),
            });
            physics.remove_body(*h);
            false
        });
        let poses = fixture
            .world
            .scene
            .nodes
            .iter()
            .map(|n| {
                let body = &physics.bodies[*handles.get(n.id.as_str())?];
                Some(Pose {
                    id: n.id.clone(),
                    position: body.translation().to_array(),
                    rotation: body.rotation().to_array(),
                })
            })
            .collect();
        let mut sensor_events = Vec::new();
        for pair in &mut sensor_pairs {
            if let Some(event) = pair.sample(&physics, &handles)? {
                sensor_event_count += 1;
                if sensor_event_count > MAX_SENSOR_EVENTS {
                    return Err(invalid("Native total sensor-event budget exceeded (65536)"));
                }
                sensor_events.push(event);
            }
        }
        if let Some(queries) = ray_schedule.remove(&tick) {
            rays.extend(
                queries
                    .into_iter()
                    .map(|ray| ray.sample(&physics, &handles, &authored)),
            );
        }
        if let Some(queries) = overlap_schedule.remove(&tick) {
            for query in queries {
                overlap_spheres.push(query.sample(&physics, &handles, &authored)?);
            }
        }
        if let Some(queries) = sweep_schedule.remove(&tick) {
            for query in queries {
                sweep_spheres.push(query.sample(&physics, &handles, &authored)?);
            }
        }
        volumes.sample(tick, &physics, &handles, &authored)?;
        frames.push(Frame {
            tick,
            poses,
            despawned,
            sensor_events,
        });
    }
    let [overlap_boxes, overlap_capsules] = volume_overlap_samples;
    let [sweep_boxes, sweep_capsules] = volume_sweep_samples;
    Ok(Trace {
        format,
        frames,
        rays,
        overlap_spheres,
        sweep_spheres,
        overlap_boxes,
        overlap_capsules,
        sweep_boxes,
        sweep_capsules,
    })
}
