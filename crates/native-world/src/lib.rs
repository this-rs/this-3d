//! Native Rapier adapter for the rigid-world conformance slice, not a general this.world/1 reader.
use rapier3d::prelude::*;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};

pub const CONTRACT: &str = "this-3d.native-conformance/1";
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
    joints: Vec<Joint>,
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
}
#[derive(Deserialize, PartialEq)]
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

impl Shape {
    fn valid_primitive(&self, mode: &Mode) -> bool {
        match *self {
            Self::Box { half_extents } => {
                let max = if *mode == Mode::Dynamic { 100. } else { 3. };
                within(half_extents, 0.001, max)
            }
            Self::Sphere { radius } => within([radius], 0.001, 100.),
            Self::Capsule {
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
#[derive(Deserialize, PartialEq)]
#[serde(rename_all = "lowercase")]
enum JointKind {
    Spherical,
    Revolute,
    Prismatic,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Joint {
    a: String,
    b: String,
    #[serde(default, deserialize_with = "present_value")]
    kind: Option<JointKind>,
    #[serde(rename = "anchorA")]
    anchor_a: [f64; 3],
    #[serde(rename = "anchorB")]
    anchor_b: [f64; 3],
    #[serde(default, rename = "axisA", deserialize_with = "present_array")]
    axis_a: Option<[f64; 3]>,
    #[serde(default, rename = "axisB", deserialize_with = "present_array")]
    axis_b: Option<[f64; 3]>,
    #[serde(default, deserialize_with = "present_array")]
    axis: Option<[f64; 3]>,
    #[serde(default, deserialize_with = "present_array")]
    limits: Option<[f64; 2]>,
}
impl Joint {
    fn is_revolute(&self) -> bool {
        self.kind == Some(JointKind::Revolute)
    }
    fn is_prismatic(&self) -> bool {
        self.kind == Some(JointKind::Prismatic)
    }
    fn rail(&self) -> Option<(Vector, [f32; 2])> {
        let axis = self.axis?;
        let limits = self.limits?;
        let norm = axis.iter().map(|value| value * value).sum::<f64>().sqrt();
        (within(axis, -1., 1.)
            && (norm - 1.).abs() <= 1e-4
            && within(limits, -100., 100.)
            && limits[0] <= 0.
            && limits[1] >= 0.
            && limits[1] - limits[0] >= 0.001)
            .then(|| (vec3(axis.map(|v| v / norm)), limits.map(|v| v as f32)))
    }
    fn axes(&self) -> Option<(Vector, Vector)> {
        fn axis(axis: Option<[f64; 3]>) -> Option<Vector> {
            let axis = axis?;
            let norm = axis.iter().map(|value| value * value).sum::<f64>().sqrt();
            (within(axis, -1., 1.) && (norm - 1.).abs() <= 1e-4).then(|| vec3(axis).normalize())
        }
        Some((axis(self.axis_a)?, axis(self.axis_b)?))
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
impl Document {
    fn validate(&self) -> Result<BTreeMap<&str, ValidatedNode<'_>>, Error> {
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
        for b in &sim.bodies {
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
                    shape.valid_primitive(&b.mode)
                }
            };
            if collider_count > 1024 {
                return Err(invalid("Native collision proxy budget exceeded (1024)"));
            }
            if !nodes.contains_key(b.id.as_str())
                || bodies.insert(b.id.as_str(), &b.mode).is_some()
                || !within(b.velocity, -100., 100.)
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
        for joint in &sim.joints {
            let failure = || {
                invalid(format!(
                    "Invalid native {} joint: {} to {}",
                    if joint.is_revolute() {
                        "revolute"
                    } else if joint.is_prismatic() {
                        "prismatic"
                    } else {
                        "spherical"
                    },
                    joint.a,
                    joint.b
                ))
            };
            let mode_a = bodies.get(joint.a.as_str()).ok_or_else(failure)?;
            let mode_b = bodies.get(joint.b.as_str()).ok_or_else(failure)?;
            if joint.a == joint.b
                || !within(joint.anchor_a, -100., 100.)
                || !within(joint.anchor_b, -100., 100.)
            {
                return Err(failure());
            }
            if !joint.is_prismatic() && (joint.axis.is_some() || joint.limits.is_some()) {
                return Err(failure());
            }
            if joint.is_prismatic() {
                let _ = joint.rail().ok_or_else(failure)?;
                let a = nodes[joint.a.as_str()].pose;
                let b = nodes[joint.b.as_str()].pose;
                let anchor_a = a.translation + a.rotation * vec3(joint.anchor_a);
                let anchor_b = b.translation + b.rotation * vec3(joint.anchor_b);
                let qa = a.rotation.to_array();
                let qb = b.rotation.to_array();
                let chord = [1., -1.].map(|sign| {
                    qa.into_iter()
                        .zip(qb)
                        .map(|(x, y)| (x - sign * y).powi(2))
                        .sum::<f32>()
                        .sqrt()
                });
                if *mode_a != &Mode::Fixed
                    || *mode_b != &Mode::Dynamic
                    || joint.axis_a.is_some()
                    || joint.axis_b.is_some()
                    || (anchor_a - anchor_b).length() > 1e-3
                    || chord[0].min(chord[1]) > 1e-4
                {
                    return Err(failure());
                }
            } else if joint.is_revolute() {
                let (axis_a, axis_b) = joint.axes().ok_or_else(failure)?;
                let a = nodes[joint.a.as_str()].pose;
                let b = nodes[joint.b.as_str()].pose;
                let anchor_a = a.translation + a.rotation * vec3(joint.anchor_a);
                let anchor_b = b.translation + b.rotation * vec3(joint.anchor_b);
                if (*mode_a != &Mode::Dynamic && *mode_b != &Mode::Dynamic)
                    || (anchor_a - anchor_b).length() > 1e-3
                    || (a.rotation * axis_a - b.rotation * axis_b).length() > 1e-4
                {
                    return Err(failure());
                }
            } else if joint.axis_a.is_some() || joint.axis_b.is_some() {
                return Err(failure());
            }
        }
        Ok(nodes)
    }
}

#[derive(Debug, Serialize)]
pub struct Trace {
    format: &'static str,
    frames: Vec<Frame>,
}
#[derive(Debug, Serialize)]
struct Frame {
    tick: u32,
    poses: Vec<Option<Pose>>,
    despawned: Vec<Removal>,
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

fn floor() -> Result<ColliderBuilder, Error> {
    let vertices = (0..8)
        .map(|i| {
            Vector::new(
                if i & 1 == 0 { -12. } else { 12. },
                if i & 2 == 0 { -0.25 } else { 0.25 },
                if i & 4 == 0 { -12. } else { 12. },
            )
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
        .map(|c| c.translation(Vector::new(0., -0.25, 0.)).friction(0.95))
        .map_err(|e| invalid(format!("Could not construct native floor: {e}")))
}

/// Parse and simulate an explicitly bounded fixture. No configuration is silently delegated to a web backend.
pub fn run(input: &[u8]) -> Result<Trace, Error> {
    if input.len() > MAX_INPUT_BYTES {
        return Err(invalid("Native fixture byte limit exceeded"));
    }
    let fixture: Fixture = serde_json::from_slice(input)
        .map_err(|e| invalid(format!("Unsupported or invalid native fixture JSON: {e}")))?;
    if fixture.format != CONTRACT || !(1..=MAX_TICKS).contains(&fixture.ticks) {
        return Err(invalid("Unsupported native fixture format or tick count"));
    }
    let nodes = fixture.world.validate()?;
    let sim = &fixture.world.simulation;
    let mut physics = PhysicsWorld::new();
    physics.gravity = vec3(sim.gravity);
    physics.integration_parameters.dt = 1. / 60.;
    physics.insert(RigidBodyBuilder::fixed(), floor()?);
    let mut handles = BTreeMap::new();
    for b in &sim.bodies {
        let mut body = match b.mode {
            Mode::Fixed => RigidBodyBuilder::fixed(),
            Mode::Kinematic => RigidBodyBuilder::kinematic_position_based(),
            Mode::Dynamic => RigidBodyBuilder::dynamic()
                .linvel(vec3(b.velocity))
                .ccd_enabled(true),
        };
        body = body.pose(nodes[b.id.as_str()].pose);
        let material = |collider: ColliderBuilder| {
            collider
                .density(b.density as f32)
                .friction(b.friction as f32)
                .restitution(b.restitution as f32)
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
                physics
                    .insert(body, material(shape.primitive_collider()?))
                    .0
            }
        };
        handles.insert(b.id.as_str(), handle);
    }
    for joint in &sim.joints {
        let data = if joint.is_prismatic() {
            let (axis, limits) = joint
                .rail()
                .ok_or_else(|| invalid("Missing validated slider frames"))?;
            GenericJointBuilder::new(JointAxesMask::LOCKED_PRISMATIC_AXES)
                .local_anchor1(vec3(joint.anchor_a))
                .local_anchor2(vec3(joint.anchor_b))
                .local_axis1(axis)
                .local_axis2(axis)
                .limits(JointAxis::LinX, limits)
                .contacts_enabled(true)
                .build()
        } else if joint.is_revolute() {
            let (axis_a, axis_b) = joint
                .axes()
                .ok_or_else(|| invalid("Missing validated hinge axes"))?;
            GenericJointBuilder::new(JointAxesMask::LOCKED_REVOLUTE_AXES)
                .local_anchor1(vec3(joint.anchor_a))
                .local_anchor2(vec3(joint.anchor_b))
                .local_axis1(axis_a)
                .local_axis2(axis_b)
                .contacts_enabled(true)
                .build()
        } else {
            *SphericalJointBuilder::new()
                .local_anchor1(vec3(joint.anchor_a))
                .local_anchor2(vec3(joint.anchor_b))
                .contacts_enabled(true)
                .build()
                .data()
        };
        physics.insert_impulse_joint(handles[joint.a.as_str()], handles[joint.b.as_str()], data);
    }
    let mut frames = Vec::with_capacity(fixture.ticks as usize);
    for tick in 1..=fixture.ticks {
        for p in &sim.paths {
            if let Some(h) = handles.get(p.id.as_str()) {
                physics.bodies[*h].set_next_kinematic_translation(p.position_at(tick));
            }
        }
        physics.step();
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
        frames.push(Frame {
            tick,
            poses,
            despawned,
        });
    }
    Ok(Trace {
        format: CONTRACT,
        frames,
    })
}
