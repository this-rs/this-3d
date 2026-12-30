//! Native Rapier adapter for the rigid-world conformance slice, not a general this.world/1 reader.
use rapier3d::prelude::*;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::{BTreeMap, BTreeSet};

mod actors;
mod contact_impulse;
mod convex;
mod fast;
mod fields;
mod hold;
mod host;
mod joints;
mod queries;
mod residency;
mod sensors;
mod streams;
mod surfaces;
mod tiles;
mod wrenches;
use actors::Walker;
/// The upright capsule owned by a host. Existing actor implementation, not a second solver.
pub use actors::{ActorContact, ContactKind, Motion as ActorMotion, Walker as ActorWalker};
pub use contact_impulse::Receipt as ActorActuationReceipt;
use convex::{Form, V};
use fields::Fields;
use hold::{Hold, settle};
use host::{Bodies, Despawn, Life, Orders, Recentring, Spawn};
use joints::JointSpec;
use queries::{Answers, Call, Known, QuerySpec, Solids};
use sensors::{MAX_SENSOR_EVENTS, MAX_SENSORS, Pair, SensorEvent};
use streams::{Streamed, Streams};
use surfaces::{FLAT_GROUND, Face, Mesh, Surface, Surfaces, mesh_box};
use wrenches::WrenchSpec;

pub const CONTRACT: &str = "this-3d.native-conformance/1";
/// Native-only envelope. The shared web/native conformance format remains strict.
pub const MECHANISMS: &str = "this-3d.native-mechanisms/1";
pub const MAX_INPUT_BYTES: usize = 64 * 1024 * 1024;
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

// Host collision queries must already be fresh. Reject inconsistent public handles
// and dimensions before entering the internal mover.
fn admit_actor_walkers(
    physics: &PhysicsWorld,
    walkers: &[ActorWalker],
    index: usize,
) -> Result<(), Error> {
    if index >= walkers.len() || walkers.len() > 128 {
        return Err(invalid("Invalid actor index or count"));
    }
    let (mut bodies, mut colliders) = (BTreeSet::new(), BTreeSet::new());
    for w in walkers {
        let body = physics
            .bodies
            .get(w.body)
            .ok_or_else(|| invalid("Stale actor body"))?;
        let collider = physics
            .colliders
            .get(w.collider)
            .ok_or_else(|| invalid("Stale actor collider"))?;
        let TypedShape::Capsule(capsule) = collider.shape().as_typed_shape() else {
            return Err(invalid("Actor must be an upright capsule"));
        };
        let local = collider
            .position_wrt_parent()
            .ok_or_else(|| invalid("Actor needs a body"))?;
        let half = capsule.half_height();
        let a = capsule.segment.a;
        let b = capsule.segment.b;
        if !bodies.insert(w.body.into_raw_parts())
            || !colliders.insert(w.collider.into_raw_parts())
            || collider.parent() != Some(w.body)
            || collider.is_sensor()
            || !collider.is_enabled()
            || body.body_type() != RigidBodyType::KinematicPositionBased
            || !body.is_enabled()
            || body.position().rotation != Rotation::IDENTITY
            || local.translation != Vector::ZERO
            || local.rotation != Rotation::IDENTITY
            || !body.translation().is_finite()
            || !w.radius.is_finite()
            || !w.height.is_finite()
            || !half.is_finite()
            || !capsule.radius.is_finite()
            || half < 0.
            || !(a == Vector::new(0., -half, 0.) && b == Vector::new(0., half, 0.)
                || b == Vector::new(0., -half, 0.) && a == Vector::new(0., half, 0.))
            || w.radius <= 0.
            || (w.radius - f64::from(capsule.radius)).abs() > 1e-6
            || (w.height - (0.02 + f64::from(half) + w.radius)).abs() > 1e-6
        {
            return Err(invalid("Inconsistent actor handles, shape or pose"));
        }
    }
    Ok(())
}

/// Resolve one actor's displacement for one 1/60s tick using the native conformance
/// controller. The host refreshes queries and subsequently steps physics. Other
/// listed walkers are actors, not platforms. Do not add platform displacement twice.
pub fn advance_actor(
    physics: &mut PhysicsWorld,
    walkers: &[ActorWalker],
    index: usize,
    asked: [f64; 3],
) -> Result<ActorMotion, Error> {
    admit_actor_motion(physics, walkers, index, asked)?;
    Ok(actors::advance(physics, walkers, index, asked))
}
fn admit_actor_motion(
    physics: &PhysicsWorld,
    walkers: &[ActorWalker],
    index: usize,
    asked: [f64; 3],
) -> Result<(), Error> {
    admit_actor_walkers(physics, walkers, index)?;
    let dt = f64::from(physics.integration_parameters.dt);
    if !dt.is_finite()
        || (dt - 1. / 60.).abs() > 1e-8
        || !asked.iter().all(|v| v.is_finite())
        || convex::hypot(&asked) > LINEAR_VELOCITY_LIMIT / 60. + 1e-6
    {
        return Err(invalid("Invalid actor displacement for one tick"));
    }
    Ok(())
}
/// The exact common movement and selected contact path without world mutation.
/// Hosts which apply impulses may validate these actual contacts, then commit
/// motion.position as their next kinematic translation. No second mover,
/// timestep or broad-phase update occurs here. The contact receipt is not a
/// general rigid-body impulse law or proof of Game/legacy dynamic parity.
pub fn preview_actor_contacts(
    physics: &PhysicsWorld,
    walkers: &[ActorWalker],
    index: usize,
    asked: [f64; 3],
) -> Result<(ActorMotion, Vec<ActorContact>), Error> {
    admit_actor_motion(physics, walkers, index, asked)?;
    Ok(actors::resolve_host(physics, walkers, index, asked, true))
}

/// A staged impulse at an actual original collider projection, tied to that
/// collider and parent body. Valid only until the host mutates the world.
#[derive(Clone, Copy, Debug)]
pub struct ActorActuation {
    pub collider: ColliderHandle,
    pub body: RigidBodyHandle,
    pub point: Vector,
    pub impulse: Vector,
}

/// Native finite-mass horizontal actor actuation. Uses the same admitted
/// locomotion and original point projections, no second movement/cast.
/// This is an opt-in experimental contract, not full contact response, and
/// does not model gravity loads, stationary impacts or friction. The host
/// must apply the staged impulses and commit the pose before one world tick.
pub fn preview_actor_actuation(
    physics: &PhysicsWorld,
    walkers: &[ActorWalker],
    index: usize,
    asked: [f64; 3],
    proxy_mass: f64,
) -> Result<(ActorMotion, Vec<ActorActuation>, ActorActuationReceipt), Error> {
    let (motion, trace) = preview_actor_contacts(physics, walkers, index, asked)?;
    let dt = f64::from(physics.integration_parameters.dt);
    let command = [asked[0] / dt, 0., asked[2] / dt];
    let actor = &walkers[index];
    let wide = |v: Vector| v.to_array().map(f64::from);
    let mut selected = Vec::new();
    for c in trace {
        let Some(col) = physics.colliders.get(c.collider) else {
            return Err(invalid("Missing selected actor collider"));
        };
        let Some(body) = col.parent() else {
            continue;
        };
        let Some(parent) = physics.bodies.get(body) else {
            return Err(invalid("Missing selected actor body"));
        };
        if !parent.is_dynamic() || c.kind == ContactKind::Support {
            continue;
        }
        let normal = c.projection_normal.map(|x| -x);
        if convex::dot(command, normal) <= 0. || convex::dot(c.translation_remaining, normal) <= 0.
        {
            continue;
        }
        let delta = convex::minus(c.axis_point, c.surface_point);
        let expected = actor.radius + c.signed_gap;
        let tol = (c.gap_limit - 0.01).max(1e-5);
        // Actual original projection must certify the contact on the selected
        // collider, not be a mere conservative blocked-path fallback.
        if !c.signed_gap.is_finite()
            || c.signed_gap > c.gap_limit
            || expected <= 0.
            || (convex::hypot(&delta) - expected).abs() > tol
            || convex::hypot(&convex::plus(delta, convex::times(normal, expected))) > tol
            || !c.surface_point.iter().all(|v| v.is_finite())
        {
            return Err(invalid(
                "Selected actor projection cannot certify dynamic actuation",
            ));
        }
        let point = vec3(c.surface_point);
        let arm = wide(point - parent.mass_properties().world_com);
        selected.push((body, c.collider, point, arm, normal));
    }
    selected.sort_by(|a, b| {
        let id = |h: RigidBodyHandle| {
            let (i, g) = h.into_raw_parts();
            (g, i)
        };
        id(a.0)
            .cmp(&id(b.0))
            .then_with(|| {
                a.3.into_iter()
                    .chain(a.4)
                    .zip(b.3.into_iter().chain(b.4))
                    .map(|(x, y)| {
                        if x == y {
                            std::cmp::Ordering::Equal
                        } else {
                            x.total_cmp(&y)
                        }
                    })
                    .find(|&v| v != std::cmp::Ordering::Equal)
                    .unwrap_or(std::cmp::Ordering::Equal)
            })
            .then_with(|| a.1.into_raw_parts().cmp(&b.1.into_raw_parts()))
    });
    // Exact repeat of a geometric contact is one physical constraint.
    selected.dedup_by(|a, b| a.0 == b.0 && a.3 == b.3 && a.4 == b.4);
    let mut bodies = Vec::new();
    let mut last = None;
    let mut contacts = Vec::new();
    for &(body, _, _, arm, normal) in &selected {
        if last != Some(body) {
            let b = &physics.bodies[body];
            let p = b.mass_properties();
            let cols = [
                p.effective_world_inv_inertia * Vector::X,
                p.effective_world_inv_inertia * Vector::Y,
                p.effective_world_inv_inertia * Vector::Z,
            ];
            bodies.push(contact_impulse::Body {
                inv_mass: wide(p.effective_inv_mass),
                inv_inertia: std::array::from_fn(|r| {
                    std::array::from_fn(|c| f64::from(cols[c].to_array()[r]))
                }),
                velocity: wide(b.linvel()),
                angular: wide(b.angvel()),
            });
            last = Some(body);
        }
        contacts.push(contact_impulse::Contact {
            body: bodies.len() - 1,
            arm,
            normal,
        });
    }
    let mut values = vec![0.; contacts.len()];
    let receipt = contact_impulse::solve(proxy_mass, command, &bodies, &contacts, &mut values)
        .map_err(|why| invalid(format!("Selected actor actuation refused: {why:?}")))?;
    debug_assert!(receipt.residual <= 1e-8 && receipt.total_work.is_finite());
    let staged = selected
        .into_iter()
        .zip(values)
        .filter(|(_, j)| *j > 0.)
        .map(|((body, collider, point, _, normal), j)| ActorActuation {
            collider,
            body,
            point,
            impulse: vec3(normal) * j as f32,
        })
        .collect();
    Ok((motion, staged, receipt))
}

/// Query current committed support without moving the actor or stepping time.
/// The host must have refreshed its collision queries.
pub fn actor_is_supported(
    physics: &PhysicsWorld,
    walkers: &[ActorWalker],
    index: usize,
) -> Result<bool, Error> {
    admit_actor_walkers(physics, walkers, index)?;
    Ok(actors::is_supported(physics, walkers, index))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Fixture {
    format: String,
    ticks: u32,
    world: Document,
    #[serde(default)]
    intents: Vec<Intent>,
    #[serde(default)]
    rays: Vec<QuerySpec>,
    #[serde(default, rename = "overlapSpheres")]
    overlap_spheres: Vec<QuerySpec>,
    #[serde(default, rename = "sweepSpheres")]
    sweep_spheres: Vec<QuerySpec>,
    #[serde(default, rename = "overlapBoxes")]
    overlap_boxes: Vec<QuerySpec>,
    #[serde(default, rename = "overlapCapsules")]
    overlap_capsules: Vec<QuerySpec>,
    #[serde(default, rename = "sweepBoxes")]
    sweep_boxes: Vec<QuerySpec>,
    #[serde(default, rename = "sweepCapsules")]
    sweep_capsules: Vec<QuerySpec>,
    #[serde(default)]
    overlaps: Vec<QuerySpec>,
    #[serde(default)]
    sweeps: Vec<QuerySpec>,
    #[serde(default, rename = "sweepsOfAll")]
    sweeps_of_all: Vec<QuerySpec>,
    #[serde(default)]
    wrenches: Vec<WrenchSpec>,
    #[serde(default)]
    origins: Vec<Recentring>,
    #[serde(default)]
    spawns: Vec<Spawn>,
    #[serde(default)]
    despawns: Vec<Despawn>,
    streams: Option<streams::Spec>,
    #[serde(default)]
    refusals: Refusals,
}
/// What becomes of a run that asks for births and departures that cannot be.
#[derive(Clone, Copy, Default, Deserialize, PartialEq)]
#[serde(rename_all = "lowercase")]
enum Refusals {
    /// It ends there.
    #[default]
    End,
    /// Nothing of what was asked for at that tick is done, the frame says so, and it goes on.
    Told,
}
/// What an actor asks for, from the committed state of `tick` on, for `ticks`
/// steps: the command a web host gives each of these ticks.
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Intent {
    actor: String,
    tick: u32,
    #[serde(default = "one")]
    ticks: u32,
    #[serde(rename = "move")]
    walk: [f64; 2],
    #[serde(default)]
    jump: bool,
}
fn one() -> u32 {
    1
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Document {
    format: String,
    /// Only where the actors are born is drawn from it.
    #[serde(default)]
    seed: u32,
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
    /// Not there when the scene was admitted by who draws it: the physics takes nothing of it.
    #[serde(default, deserialize_with = "present_value")]
    primitive: Option<Primitive>,
}
#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "lowercase", deny_unknown_fields)]
enum Primitive {
    Box { width: f64, height: f64, depth: f64 },
    Sphere { radius: f64 },
}
#[derive(Default, Deserialize)]
#[serde(try_from = "String")]
enum Solver {
    #[default]
    Standard,
    Precision,
}

// A string in the shared document. Serde also accepts tagged objects for
// unit variants by default, which the Web reader rejects.
impl TryFrom<String> for Solver {
    type Error = &'static str;
    fn try_from(value: String) -> Result<Self, Self::Error> {
        match value.as_str() {
            "standard" => Ok(Self::Standard),
            "precision" => Ok(Self::Precision),
            _ => Err("Expected solver standard or precision"),
        }
    }
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Simulation {
    #[serde(default)]
    solver: Solver,
    #[serde(default = "gravity")]
    gravity: [f64; 3],
    /// A body that may fall and is lower than this has left the world.
    #[serde(default = "below_world", rename = "belowWorld")]
    below_world: f64,
    #[serde(default)]
    actors: Vec<Actor>,
    #[serde(default)]
    bodies: Vec<Body>,
    #[serde(default, deserialize_with = "present_value")]
    terrain: Option<Mesh>,
    #[serde(default)]
    surfaces: Vec<Surface>,
    #[serde(default)]
    paths: Vec<Path>,
    #[serde(default)]
    joints: Vec<JointSpec>,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct Actor {
    id: String,
    #[serde(default = "radius")]
    radius: f64,
    #[serde(default = "half_height")]
    half_height: f64,
    #[serde(default = "speed")]
    speed: f64,
    #[serde(default)]
    spawn_jitter: f64,
    #[serde(default, deserialize_with = "present_value")]
    jump_speed: Option<f64>,
    #[serde(default)]
    limbs: Vec<Limb>,
}
fn radius() -> f64 {
    0.35
}
fn half_height() -> f64 {
    0.2
}
fn speed() -> f64 {
    2.
}
/// A shape for queries, in the frame of the capsule: it holds nothing.
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Limb {
    id: String,
    shape: Shape,
    #[serde(default)]
    position: V,
    #[serde(default, deserialize_with = "present_array")]
    rotation: Option<[f64; 4]>,
}
#[derive(Clone, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct Body {
    id: String,
    mode: Mode,
    shape: Shape,
    #[serde(default, deserialize_with = "present_array")]
    velocity: Option<[f64; 3]>,
    #[serde(default, deserialize_with = "present_array")]
    spin: Option<[f64; 3]>,
    #[serde(default, rename = "linearDamping", deserialize_with = "present_value")]
    linear_damping: Option<f64>,
    #[serde(default, rename = "angularDamping", deserialize_with = "present_value")]
    angular_damping: Option<f64>,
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
    #[serde(default, deserialize_with = "present_value")]
    activation: Option<Activation>,
}
/// A body that is there only once a host has published it.
#[derive(Clone, Copy, Debug, Deserialize, PartialEq)]
#[serde(rename_all = "lowercase")]
enum Activation {
    Host,
    Streamed,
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
#[derive(Clone, Deserialize)]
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
    /// Experimental exact union of owner-local convex cells; legacy readers refuse this tag.
    #[serde(rename = "convexCellsV1")]
    ConvexCellsV1 {
        parts: Vec<ColliderPart>,
    },
    /// One BVH compound per stable owner, with exact source child cells.
    /// The logical-cell and broad-phase budgets are independently bounded.
    /// This version is opt-in; V1's per-child proxy semantics are unchanged.
    #[serde(rename = "convexHierarchyV1")]
    ConvexHierarchyV1 {
        parts: Vec<ColliderPart>,
    },
    /// One explicitly triangulated convex cell, admitted only inside a versioned exact-cell owner.
    #[serde(rename = "convexCellV1")]
    ConvexCellV1 {
        points: Vec<V>,
        triangles: Vec<[u32; 3]>,
    },
    #[serde(rename = "convexHull")]
    ConvexHull {
        points: Vec<V>,
    },
    /// One of the surfaces of the document.
    Surface {
        surface: String,
    },
    /// The closed volume of a query.
    Mesh(Mesh),
}
#[derive(Clone, Deserialize)]
#[serde(deny_unknown_fields)]
struct ColliderPart {
    shape: Shape,
    #[serde(default)]
    position: [f64; 3],
    #[serde(default, deserialize_with = "present_array")]
    rotation: Option<[f64; 4]>,
}

/// A rotation as authored, near enough to one, and of length one.
fn unit(q: [f64; 4]) -> Option<[f64; 4]> {
    let norm = convex::hypot(&q);
    (within(q, -1., 1.) && (norm - 1.).abs() <= 1e-4).then(|| q.map(|value| value / norm))
}
fn normalized_quaternion(q: [f64; 4]) -> Option<Rotation> {
    let [x, y, z, w] = unit(q)?.map(|value| value as f32);
    Some(Rotation::from_xyzw(x, y, z, w))
}
/// The points of a hull in the precision of the physics, or none for what
/// `web/src/convex-admission.js` refuses: 4 to 32 distinct points around a volume.
fn hull(points: &[V]) -> Option<Vec<V>> {
    if !(4..=32).contains(&points.len()) || !points.iter().all(|p| within(*p, -100., 100.)) {
        return None;
    }
    let mut points: Vec<V> = points
        .iter()
        .map(|p| p.map(|v| f64::from(v as f32)))
        .collect();
    points.sort_by(|a, b| {
        a.iter()
            .zip(b)
            .map(|(a, b)| a.total_cmp(b))
            .find(|order| order.is_ne())
            .unwrap_or(std::cmp::Ordering::Equal)
    });
    if points.windows(2).any(|pair| pair[0] == pair[1]) {
        return None;
    }
    let square = |v: V| convex::dot(v, v);
    let offsets: Vec<V> = points[1..]
        .iter()
        .map(|p| convex::minus(*p, points[0]))
        .collect();
    let widest = |vectors: &mut dyn Iterator<Item = V>| {
        vectors.fold(
            [0.; 3],
            |most, v| {
                if square(v) > square(most) { v } else { most }
            },
        )
    };
    let edge = widest(&mut offsets.iter().copied());
    let length = square(edge).sqrt();
    let thickness = (length * 1e-5).max(1e-6);
    let normal = widest(&mut offsets.iter().map(|p| convex::cross(edge, *p)));
    let area = square(normal).sqrt();
    (length >= 1e-3
        && area > length * thickness
        && offsets
            .iter()
            .any(|p| convex::dot(normal, *p).abs() > area * thickness))
    .then_some(points)
}

/// A closed, oriented and convex triangle boundary in physics precision.
/// Unlike hull construction, Rapier's convex_mesh preserves all source vertices.
/// Faces are independently admitted here, never trusted simply because a caller
/// calls them convex. The 1e-10 m plane tolerance matches opening::partition.
fn exact_cell(points: &[V], triangles: &[[u32; 3]]) -> Option<ColliderBuilder> {
    hull(points)?; // retain the established f32 conditioning gate
    if triangles.len() != 2 * points.len() - 4 {
        return None;
    }
    let p: Vec<V> = points
        .iter()
        .map(|p| p.map(|v| f64::from(v as f32)))
        .collect();
    let mut edges = BTreeMap::<(u32, u32), (u8, i8)>::new();
    let mut used = BTreeSet::new();
    let mut unique = BTreeSet::new();
    let mut volume = 0.0;
    for &tri in triangles {
        let mut key = tri;
        key.sort_unstable();
        if key[0] == key[1] || key[1] == key[2] || !unique.insert(key) || key[2] as usize >= p.len()
        {
            return None;
        }
        let [a, b, c] = tri.map(|i| p[i as usize]);
        let normal = convex::cross(convex::minus(b, a), convex::minus(c, a));
        let length = convex::hypot(&normal);
        if length <= 1e-20 {
            return None;
        }
        if p.iter()
            .any(|q| convex::dot(normal, convex::minus(*q, a)) > 1e-10 * length)
        {
            return None;
        }
        volume += convex::dot(
            convex::minus(a, p[0]),
            convex::cross(convex::minus(b, p[0]), convex::minus(c, p[0])),
        ) / 6.;
        for (u, v) in [(tri[0], tri[1]), (tri[1], tri[2]), (tri[2], tri[0])] {
            used.insert(u);
            let k = (u.min(v), u.max(v));
            let (count, sign) = edges.entry(k).or_default();
            *count += 1;
            if *count > 2 {
                return None;
            }
            *sign += if u < v { 1 } else { -1 };
        }
    }
    if volume.partial_cmp(&0.) != Some(std::cmp::Ordering::Greater)
        || used.len() != p.len()
        || edges.values().any(|e| *e != (2, 0))
        || p.len() + triangles.len() != edges.len() + 2
    {
        return None;
    }
    let mut seen = BTreeSet::from([0u32]);
    loop {
        let before = seen.len();
        for &(a, b) in edges.keys() {
            if seen.contains(&a) || seen.contains(&b) {
                seen.insert(a);
                seen.insert(b);
            }
        }
        if seen.len() == before {
            break;
        }
    }
    if seen.len() != p.len() {
        return None;
    }
    let vertices: Vec<_> = p.into_iter().map(vec3).collect();
    let built = ColliderBuilder::convex_mesh(vertices.clone(), triangles)?;
    if built.shape.as_convex_polyhedron()?.points() != vertices.as_slice() {
        return None;
    }
    Some(built)
}

/// Above this the web world builds a box that is not dynamic as a closed mesh
/// with its internal edges repaired, not as a cuboid. Same rule as `LARGE_HALF_EXTENT`
/// in `web/src/physics.js`.
const LARGE_HALF_EXTENT: f64 = 3.;

impl Body {
    /// A fixed body that is one large box: the only place where one is read.
    fn large_ground(&self) -> Option<[f64; 3]> {
        match self.shape {
            Shape::Box { half_extents }
                if self.mode != Mode::Dynamic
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
            Self::ConvexHull { ref points } => *mode == Mode::Fixed && hull(points).is_some(),
            Self::Compound { .. }
            | Self::ConvexCellsV1 { .. }
            | Self::ConvexHierarchyV1 { .. }
            | Self::ConvexCellV1 { .. }
            | Self::Surface { .. }
            | Self::Mesh(_) => false,
        }
    }

    /// A convex shape as a query reads it: as the document names it.
    fn form(&self) -> Option<Form> {
        Some(match self {
            Self::Box { half_extents } => Form::Box(*half_extents),
            Self::Sphere { radius } => Form::Sphere(*radius),
            Self::Capsule {
                radius,
                half_height,
            } => Form::Capsule {
                radius: *radius,
                half_height: *half_height,
            },
            Self::Cylinder {
                radius,
                half_height,
            } => Form::Cylinder {
                radius: *radius,
                half_height: *half_height,
            },
            Self::ConvexHull { points } => Form::Hull(points.clone()),
            Self::Compound { .. }
            | Self::ConvexCellsV1 { .. }
            | Self::ConvexHierarchyV1 { .. }
            | Self::ConvexCellV1 { .. }
            | Self::Surface { .. }
            | Self::Mesh(_) => return None,
        })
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
            Self::ConvexHull { ref points } => hull(points)
                .and_then(|points| {
                    let points: Vec<_> = points.into_iter().map(vec3).collect();
                    ColliderBuilder::convex_hull(&points)
                })
                .ok_or_else(|| invalid("Could not construct native convex hull")),
            Self::Compound { .. }
            | Self::ConvexCellsV1 { .. }
            | Self::ConvexHierarchyV1 { .. }
            | Self::ConvexCellV1 { .. }
            | Self::Surface { .. }
            | Self::Mesh(_) => Err(invalid("Nested native collider compound")),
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
        // Length one in double precision, as the web host does before the f32 boundary of Rapier.
        let q = match (self.rotation, self.quaternion) {
            (None, None) => Some(Rotation::IDENTITY),
            (Some(angles), None) if within(angles, -360., 360.) => {
                // Scene-v2 uses intrinsic XYZ (qX*qY*qZ), with angles in degrees.
                let [(s, a), (t, b), (u, c)] =
                    angles.map(|degrees| (degrees * std::f64::consts::PI / 360.).sin_cos());
                normalized_quaternion([
                    s * b * c + a * t * u,
                    a * t * c - s * b * u,
                    a * b * u + s * t * c,
                    a * b * c - s * t * u,
                ])
            }
            (None, Some(q)) => normalized_quaternion(q),
            _ => None,
        };
        let q =
            q.ok_or_else(|| invalid(format!("Invalid or ambiguous native rotation: {}", self.id)))?;
        Ok(rapier3d::math::Pose::from_parts(vec3(self.position), q))
    }
}
fn gravity() -> [f64; 3] {
    [0., -9.81, 0.]
}
fn below_world() -> f64 {
    -4.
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
    /// Told from the document.
    fn position_at(&self, tick: u32) -> V {
        let i = self.keys.partition_point(|k| k.tick <= tick);
        let a = &self.keys[i - 1];
        let Some(b) = self.keys.get(i) else {
            return a.position;
        };
        let fraction = f64::from(tick - a.tick) / f64::from(b.tick - a.tick);
        std::array::from_fn(|i| a.position[i] + (b.position[i] - a.position[i]) * fraction)
    }
}
struct ValidatedNode<'a> {
    source: &'a Node,
    pose: rapier3d::math::Pose,
}
struct PreparedWorld<'a> {
    nodes: BTreeMap<&'a str, ValidatedNode<'a>>,
    joints: Vec<GenericJoint>,
    surfaces: Surfaces<'a>,
    /// The ground, and what it is for a query.
    ground: (ColliderBuilder, Vec<Face>),
}
impl Actor {
    fn valid(&self, gravity: f64) -> bool {
        let mut names = BTreeSet::new();
        within([self.radius], 0.05, 2.)
            && within([self.half_height], 0.02, 2.)
            && within([self.speed], 0., 12.)
            && within([self.spawn_jitter], 0., 1.)
            && self
                .jump_speed
                .is_none_or(|speed| within([speed], 1., 8.) && gravity != 0.)
            && self.limbs.len() <= 16
            && self.limbs.iter().all(|limb| {
                valid_id(&limb.id)
                    && names.insert(limb.id.as_str())
                    && within(limb.position, -10., 10.)
                    && limb.rotation.is_none_or(|q| unit(q).is_some())
                    && match &limb.shape {
                        Shape::ConvexHull { points } => hull(points).is_some(),
                        // The solver holds no limb: neither the bounds of a fixed box nor of a moving one apply.
                        shape => shape.valid_primitive(&Mode::Dynamic),
                    }
            })
    }
}
impl Document {
    fn validate(&self, mechanisms: bool, drawn: bool) -> Result<PreparedWorld<'_>, Error> {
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
        if sim.actors.len() > 128 {
            return Err(invalid("Native actor limit exceeded (128)"));
        }
        if sim.joints.len() > 64 {
            return Err(invalid("Native joint limit exceeded (64)"));
        }
        if sim.gravity[0] != 0. || sim.gravity[2] != 0. || !within([sim.gravity[1]], -100., 0.) {
            return Err(invalid("Expected downward Y gravity"));
        }
        if !within([sim.below_world], -1e6, 0.) {
            return Err(invalid("Expected belowWorld from -1000000 to 0"));
        }
        let mut nodes = BTreeMap::new();
        for n in &self.scene.nodes {
            let primitive_valid = match n.primitive {
                None => drawn,
                Some(Primitive::Box {
                    width,
                    height,
                    depth,
                }) => within([width, height, depth], 0.01, 100.),
                Some(Primitive::Sphere { radius }) => within([radius], 0.01, 100.),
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
        let surfaces = surfaces::read(&sim.surfaces)?;
        let ground = match &sim.terrain {
            Some(mesh) => mesh.terrain()?,
            None => (
                mesh_box(FLAT_GROUND)?.translation(Vector::new(0., -FLAT_GROUND[1] as f32, 0.)),
                surfaces::slab(),
            ),
        };
        let mut actors = BTreeSet::new();
        for a in &sim.actors {
            if !nodes.contains_key(a.id.as_str())
                || !actors.insert(a.id.as_str())
                || !a.valid(sim.gravity[1])
            {
                return Err(invalid(format!("Invalid native actor: {}", a.id)));
            }
        }
        let mut bodies = BTreeMap::new();
        // Retain the old document budget, but charge the implicit ground too
        // whenever an exact-cell owner is present. No host replacement can
        // change its admitted proxy count. Every native child is charged.
        let exact_cells = sim.bodies.iter().any(|b| {
            matches!(
                b.shape,
                Shape::ConvexCellsV1 { .. } | Shape::ConvexHierarchyV1 { .. }
            )
        });
        if exact_cells && 1 + sim.bodies.len() + sim.actors.len() > 256 {
            return Err(invalid(
                "Native exact-cell rigid body budget exceeded (256)",
            ));
        }
        if exact_cells && sim.bodies.iter().any(|b| b.activation.is_some()) {
            return Err(invalid(
                "convexCellsV1 does not support reserved or streamed bodies",
            ));
        }
        // A hierarchy changes only the number of broad-phase proxies. All
        // actual child cells still count against an explicit logical budget.
        // Old exact-cell V1 documents remain subject to the same 1024 proxies.
        let hierarchy = sim
            .bodies
            .iter()
            .any(|b| matches!(b.shape, Shape::ConvexHierarchyV1 { .. }));
        if hierarchy {
            let count = sim.bodies.iter().try_fold(0usize, |all, b| {
                let n = match &b.shape {
                    Shape::ConvexCellsV1 { parts } | Shape::ConvexHierarchyV1 { parts } => {
                        parts.len()
                    }
                    _ => 0,
                };
                all.checked_add(n).filter(|c| *c <= 2048)
            });
            if count.is_none() {
                return Err(invalid(
                    "Native exact hierarchy logical-cell budget exceeded (2048)",
                ));
            }
        }
        let mut collider_count = sim.actors.len() + usize::from(exact_cells);
        let mut sensors = BTreeSet::new();
        for b in &sim.bodies {
            if let Some(flag) = b.sensor {
                if !flag
                    || b.mode != Mode::Fixed
                    || matches!(
                        b.shape,
                        Shape::Compound { .. }
                            | Shape::ConvexCellsV1 { .. }
                            | Shape::ConvexHierarchyV1 { .. }
                            | Shape::ConvexHull { .. }
                            | Shape::Surface { .. }
                    )
                {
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
            // Reserved bodies take their initial spin from the birth command.
            if (b.spin.is_some() || b.linear_damping.is_some() || b.angular_damping.is_some())
                && (b.mode != Mode::Dynamic
                    || b.activation.is_some()
                    || !within(b.spin.unwrap_or_default(), -host::MAX_SPIN, host::MAX_SPIN)
                    || !within(
                        [
                            b.linear_damping.unwrap_or_default(),
                            b.angular_damping.unwrap_or_default(),
                        ],
                        0.,
                        1000.,
                    ))
            {
                return Err(invalid("Invalid dynamic body spin or damping"));
            }
            // What a host publishes: as `web/src/world-document.js` admits it.
            let plain = b.sensor.is_none() && b.velocity.is_none() && b.can_sleep.is_none();
            let admitted = match b.activation {
                None => true,
                Some(Activation::Streamed) => plain && b.mode == Mode::Fixed && b.density == 1.,
                Some(Activation::Host) => {
                    plain
                        && b.mode == Mode::Dynamic
                        && b.collision_groups.is_none()
                        && (b.density, b.friction, b.restitution) == (1., friction(), 0.)
                        && matches!(
                            b.shape,
                            Shape::Box { .. } | Shape::Sphere { .. } | Shape::Capsule { .. }
                        )
                }
            };
            if !admitted {
                return Err(invalid(format!(
                    "Invalid activation of native body: {}",
                    b.id
                )));
            }
            let shape_valid = match &b.shape {
                Shape::ConvexCellsV1 { parts } => {
                    if parts.is_empty() || parts.len() > 1024usize.saturating_sub(collider_count) {
                        return Err(invalid("Native collision proxy budget exceeded (1024)"));
                    }
                    if b.mode == Mode::Dynamic || b.velocity.is_some() {
                        return Err(invalid("convexCellsV1 requires a fixed or kinematic owner"));
                    }
                    for (i, part) in parts.iter().enumerate() {
                        if !matches!(&part.shape, Shape::ConvexCellV1 { points, triangles } if exact_cell(points, triangles).is_some())
                            || part.position != [0.; 3]
                            || part.rotation.is_some()
                        {
                            return Err(invalid(format!(
                                "Invalid owner-local convex cell {i}: {}",
                                b.id
                            )));
                        }
                    }
                    collider_count += parts.len();
                    true
                }
                Shape::ConvexHierarchyV1 { parts } => {
                    if parts.is_empty() || parts.len() > 1024 {
                        return Err(invalid(
                            "Native hierarchy owner logical-cell budget (1–1024)",
                        ));
                    }
                    if b.mode == Mode::Dynamic || b.velocity.is_some() {
                        return Err(invalid(
                            "convexHierarchyV1 requires a fixed or kinematic owner",
                        ));
                    }
                    for (i, part) in parts.iter().enumerate() {
                        if !matches!(&part.shape,Shape::ConvexCellV1{points,triangles} if exact_cell(points,triangles).is_some())
                            || part.position != [0.; 3]
                            || part.rotation.is_some()
                        {
                            return Err(invalid(format!(
                                "Invalid owner-local hierarchy cell {i}: {}",
                                b.id
                            )));
                        }
                    }
                    collider_count += 1;
                    true
                }
                Shape::Compound { parts } => {
                    if !(1..=16).contains(&parts.len()) {
                        return Err(invalid("Expected 1–16 native compound parts"));
                    }
                    collider_count += parts.len();
                    for (i, part) in parts.iter().enumerate() {
                        if matches!(part.shape, Shape::ConvexHull { .. })
                            || !part.shape.valid_primitive(&b.mode)
                            || part.local_pose().is_none()
                        {
                            return Err(invalid(format!(
                                "Invalid or unsupported native compound part {i}: {}",
                                b.id
                            )));
                        }
                    }
                    true
                }
                Shape::Surface { surface } => {
                    collider_count += 1;
                    b.mode == Mode::Fixed
                        && b.velocity.is_none()
                        && surfaces.contains_key(surface.as_str())
                }
                Shape::ConvexHull { .. } if b.velocity.is_some() => false,
                shape => {
                    collider_count += 1;
                    shape.valid_primitive(&b.mode) || b.large_ground().is_some()
                }
            };
            if collider_count > 1024 {
                return Err(invalid("Native collision proxy budget exceeded (1024)"));
            }
            if !nodes.contains_key(b.id.as_str())
                || actors.contains(b.id.as_str())
                || bodies.insert(b.id.as_str(), &b.mode).is_some()
                || !speed_within_limit(b.velocity.unwrap_or_default())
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
        let sheets: BTreeSet<_> = sim
            .bodies
            .iter()
            .filter(|b| {
                matches!(
                    b.shape,
                    Shape::ConvexCellsV1 { .. }
                        | Shape::ConvexHierarchyV1 { .. }
                        | Shape::ConvexHull { .. }
                        | Shape::Surface { .. }
                )
            })
            .map(|b| b.id.as_str())
            .collect();
        let reserved: BTreeSet<_> = sim
            .bodies
            .iter()
            .filter(|b| b.activation.is_some())
            .map(|b| b.id.as_str())
            .collect();
        // Prepare every joint before inserting any body into Rapier.
        let joints = sim
            .joints
            .iter()
            .map(|joint| {
                if sensors.contains(joint.a.as_str()) || sensors.contains(joint.b.as_str()) {
                    return Err(invalid("Native sensor may not be a joint endpoint"));
                }
                if sheets.contains(joint.a.as_str()) || sheets.contains(joint.b.as_str()) {
                    return Err(invalid("A native hull or surface does not support joints"));
                }
                if reserved.contains(joint.a.as_str()) || reserved.contains(joint.b.as_str()) {
                    return Err(invalid("A native joint does not hold a reserved body"));
                }
                joint.prepare(mechanisms, &nodes, &bodies)
            })
            .collect::<Result<_, _>>()?;
        Ok(PreparedWorld {
            nodes,
            joints,
            surfaces,
            ground,
        })
    }
}

#[derive(Debug, Serialize)]
pub struct Trace {
    format: &'static str,
    frames: Vec<Frame>,
    /// One list for each list of queries of the fixture.
    #[serde(flatten)]
    answers: Answers,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    refusals: Vec<Refusal>,
}
/// Why nothing came of what a host asked for, and the tick at which the world was.
#[derive(Debug, Serialize)]
struct Refusal {
    tick: u32,
    why: String,
}
#[derive(Debug, Serialize)]
struct Frame {
    tick: u32,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    refused: bool,
    /// Where the frame is, once it was put elsewhere: every place is told from there.
    #[serde(skip_serializing_if = "Option::is_none")]
    origin: Option<V>,
    poses: Vec<Option<Pose>>,
    /// The bodies that the document does not name, by ID.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    copies: Vec<Pose>,
    despawned: Vec<Removal>,
    #[serde(rename = "sensorEvents", skip_serializing_if = "Vec::is_empty")]
    sensor_events: Vec<SensorEvent>,
    /// What the step did to each actor, by ID, as a web receipt tells it.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    events: Vec<ActorEvent>,
    /// What the cell streams published in this tick.
    #[serde(skip_serializing_if = "Option::is_none")]
    streamed: Option<Streamed>,
}
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct ActorEvent {
    id: String,
    blocked: bool,
    grounded: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    jump: Option<&'static str>,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    ceiling_hit: bool,
    position: [f64; 3],
}
/// Numbers of the physics, told whole: the shortest text of a single is another double.
fn whole<const N: usize>(values: [f32; N]) -> [f64; N] {
    values.map(f64::from)
}
#[derive(Debug, Serialize)]
struct Pose {
    id: String,
    position: [f64; 3],
    rotation: [f64; 4],
}
#[derive(Debug, Serialize)]
struct Removal {
    id: String,
    tick: u32,
    reason: &'static str,
    position: [f64; 3],
}

/// Parse and simulate an explicitly bounded fixture. No configuration is silently delegated to a web backend.
pub fn run(input: &[u8]) -> Result<Trace, Error> {
    run_with_cells(input, None)
}
/// The same for a fixture with `streams`, whose tiles are the files of `cells`.
pub fn run_with_cells(input: &[u8], cells: Option<&std::path::Path>) -> Result<Trace, Error> {
    let source = bounded(input)?;
    let fixture = serde_json::from_slice(source).map_err(unreadable)?;
    simulate(fixture, cells, false)
}
/// The same for a document whose scene says more than where its bodies are: parts that hang from
/// parts, assets, matter and lamps. `admit` is asked of the whole scene first, by who is to draw
/// it (`this_3d_optics::Renderer::admit`); of what it lets through the physics takes the roots.
pub fn run_admitted(
    input: &[u8],
    admit: impl FnOnce(&str) -> Result<(), String>,
) -> Result<Trace, Error> {
    let mut source: Value = serde_json::from_slice(bounded(input)?).map_err(unreadable)?;
    let scene = &mut source["world"]["scene"];
    admit(&scene.to_string()).map_err(invalid)?;
    if let Some(nodes) = scene["nodes"].as_array() {
        let place = ["id", "position", "rotation", "quaternion"];
        let roots = nodes.iter().filter(|node| node.get("parent").is_none());
        let taken = |node: &Value| -> serde_json::Map<String, Value> {
            let said = place.map(|field| Some((field.to_owned(), node.get(field)?.clone())));
            said.into_iter().flatten().collect()
        };
        let nodes: Vec<_> = roots.map(taken).collect();
        *scene = serde_json::json!({"version": scene["version"], "nodes": nodes});
    }
    simulate(
        serde_json::from_value(source).map_err(unreadable)?,
        None,
        true,
    )
}
fn bounded(input: &[u8]) -> Result<&[u8], Error> {
    if input.len() > MAX_INPUT_BYTES {
        return Err(invalid("Native fixture byte limit exceeded"));
    }
    Ok(input)
}
fn unreadable(error: serde_json::Error) -> Error {
    invalid(format!(
        "Unsupported or invalid native fixture JSON: {error}"
    ))
}
/// `drawn`: who draws the scene has admitted it, and its nodes are places without a solid.
fn simulate(
    fixture: Fixture,
    cells: Option<&std::path::Path>,
    drawn: bool,
) -> Result<Trace, Error> {
    let format = match fixture.format.as_str() {
        CONTRACT => CONTRACT,
        MECHANISMS => MECHANISMS,
        _ => return Err(invalid("Unsupported native fixture format or tick count")),
    };
    if !(1..=MAX_TICKS).contains(&fixture.ticks) {
        return Err(invalid("Unsupported native fixture format or tick count"));
    }
    let PreparedWorld {
        nodes,
        joints,
        surfaces,
        ground: (ground, ground_faces),
    } = fixture.world.validate(format == MECHANISMS, drawn)?;
    let sim = &fixture.world.simulation;
    let authored: BTreeMap<_, _> = sim.bodies.iter().map(|b| (b.id.as_str(), b)).collect();
    let actors: BTreeMap<_, _> = sim.actors.iter().map(|a| (a.id.as_str(), a)).collect();
    let known = Known {
        bodies: &authored,
        actors: &actors,
    };
    let mut queries = queries::schedule(
        [
            (Call::Ray, fixture.rays.as_slice()),
            (Call::OverlapSphere, &fixture.overlap_spheres),
            (Call::OverlapBox, &fixture.overlap_boxes),
            (Call::OverlapCapsule, &fixture.overlap_capsules),
            (Call::SweepSphere, &fixture.sweep_spheres),
            (Call::SweepBox, &fixture.sweep_boxes),
            (Call::SweepCapsule, &fixture.sweep_capsules),
            (Call::Overlap, &fixture.overlaps),
            (Call::Sweep, &fixture.sweeps),
            (Call::SweepAll, &fixture.sweeps_of_all),
        ],
        fixture.ticks,
        &known,
    )?;
    let mut wrench_schedule = wrenches::schedule(&fixture.wrenches, fixture.ticks, &authored)?;
    let mut orders = host::schedule(
        &fixture.origins,
        &fixture.despawns,
        &fixture.spawns,
        fixture.ticks,
        fixture.refusals == Refusals::End,
    )?;
    let told = fixture.refusals == Refusals::Told;
    if told && fixture.streams.is_some() {
        return Err(invalid("A run with cell streams ends at its first refusal"));
    }
    let mut refusals = Vec::new();
    let intents = intended(&fixture.intents, fixture.ticks, &actors)?;
    let mut streams = fixture
        .streams
        .as_ref()
        .map(|spec| {
            let known = |id: &str| {
                actors.contains_key(id) || authored.get(id).is_some_and(|b| b.activation.is_none())
            };
            Streams::open(spec, cells, &authored, known)
        })
        .transpose()?;
    let mut physics = PhysicsWorld::new();
    physics.gravity = vec3(sim.gravity);
    physics.integration_parameters.dt = STEP as f32;
    if matches!(sim.solver, Solver::Precision) {
        // Match createWorld. The static contact spring and the outer step
        // retain their defaults.
        let params = &mut physics.integration_parameters;
        params.num_solver_iterations = 12;
        params.num_internal_pgs_iterations = 2;
        params.contact_softness.natural_frequency = 120.;
    }
    let (ground_body, ground) = physics.insert(RigidBodyBuilder::fixed(), ground.friction(0.95));
    // Born in the order of the document, moved in the order of their names.
    let mut random = Random::new(fixture.world.seed);
    let mut walkers: Vec<(&str, Walker)> = sim
        .actors
        .iter()
        .map(|a| {
            let [x, y, z] = nodes[a.id.as_str()].source.position;
            let mut around = |at: f64| at + (random.next() - 0.5) * 2. * a.spawn_jitter;
            let feet = [around(x), y, around(z)];
            let walker = Walker::insert(&mut physics, feet, a.radius, a.half_height);
            (a.id.as_str(), walker)
        })
        .collect();
    walkers.sort_by_key(|(id, _)| *id);
    let walkers: Vec<Walker> = walkers.into_iter().map(|(_, walker)| walker).collect();
    let mut falls = vec![0.; walkers.len()];
    let mut fresh = Vec::new();
    let mut watch = Watch::default();
    watch.hold.note(&mut physics, ground);
    // A weak or slow motor can fall below Rapier's sleep thresholds. It does
    // not wake a sleeping island just by having a nonzero target. Set persistent
    // activation policy on both dynamic endpoints, not a per-tick wake-up.
    let driven: BTreeSet<_> = sim
        .joints
        .iter()
        .filter(|j| j.has_motor())
        .flat_map(|j| [j.a.as_str(), j.b.as_str()])
        .collect();
    let mut bodies = Bodies::default();
    for b in sim.bodies.iter().filter(|b| b.activation.is_none()) {
        let node = &nodes[b.id.as_str()];
        let surface = match &b.shape {
            Shape::Surface { surface } => Some(surfaces[surface.as_str()].0),
            _ => None,
        };
        let awake = driven.contains(b.id.as_str());
        let handle = insert(
            &mut physics,
            &mut watch,
            b,
            surface,
            node.pose,
            b.spin,
            awake,
        )?;
        if b.mode == Mode::Dynamic {
            fresh.push(handle);
        }
        bodies.insert(
            b.id.as_str(),
            Life {
                handle,
                body: host::Carried::Document(b),
                home: (b.mode != Mode::Dynamic).then_some(node.source.position),
                faces: None,
                copy: false,
            },
        );
    }
    for (joint, data) in sim.joints.iter().zip(joints) {
        let [a, b] = [&joint.a, &joint.b].map(|id| bodies.lives[id.as_str()].handle);
        physics.insert_impulse_joint(a, b, data);
    }
    // As the web world is created: a step of no duration, so that the first
    // walk finds what stands around it.
    settle(&mut physics, 1);
    let faces: BTreeMap<_, _> = surfaces
        .iter()
        .map(|(id, (_, faces))| (*id, faces))
        .collect();
    let jointed: BTreeSet<_> = sim
        .joints
        .iter()
        .flat_map(|j| [j.a.as_str(), j.b.as_str()])
        .collect();
    let mut answers = Answers::new();
    let mut ask = |tick: u32, physics: &PhysicsWorld, bodies: &Bodies, watch: &Watch| {
        let Some(asked) = queries.remove(&tick) else {
            return;
        };
        let solids = Solids {
            physics,
            known: &known,
            bodies,
            walkers: &walkers,
            surfaces: &faces,
            fields: &watch.fields,
            ground,
            ground_faces: &ground_faces,
        };
        solids.answer(asked, &mut answers);
    };
    ask(0, &physics, &bodies, &watch);
    let mut frames = Vec::with_capacity(fixture.ticks as usize);
    let mut sensor_pairs = Pair::compile(&bodies.lives, Vec::new());
    let mut sensor_event_count = 0;
    let mut origin = [0.; 3];
    // The world was just created with a step of no duration.
    let mut settled = true;
    for tick in 1..=fixture.ticks {
        let mut order = orders.remove(&(tick - 1)).unwrap_or_default();
        let crowded = order.spawns.len() > host::MAX_BIRTHS;
        let mut laid = Vec::new();
        if let (Some(streams), Some(spec)) = (&mut streams, &fixture.streams) {
            let mut points = Vec::new();
            for id in spec.followed() {
                let handle = match actors.keys().position(|other| *other == id.as_str()) {
                    Some(index) => walkers[index].body,
                    None => match bodies.lives.get(id.as_str()) {
                        Some(life) => life.handle,
                        None => return Err(invalid(format!("Nobody is called {id} any more"))),
                    },
                };
                let at = physics.bodies[handle].translation();
                points.push([f64::from(at.x) + origin[0], f64::from(at.z) + origin[2]]);
            }
            laid = streams.gather(tick - 1, &points, origin, &mut order);
        }
        let Orders {
            origin: put,
            despawns,
            mut spawns,
            retired,
        } = order;
        spawns.extend(&laid);
        spawns.sort_by_key(|spec| &spec.body);
        // What is asked for in a tick is told from where the frame is from then on.
        let frame = put.unwrap_or(origin);
        // Everything that is asked for is admitted before any of it is done.
        let place = |id: &str| {
            let node = nodes.get(id)?;
            Some((node.source.position, node.pose.rotation))
        };
        let batch = host::Batch {
            spawns: &spawns,
            despawns: &despawns,
            retired: &retired,
        };
        let admitted = match crowded {
            true => Err(invalid("Native host commands conflict")),
            false => batch.admit(&bodies, &authored, place, &jointed, frame),
        };
        let refused = admitted.is_err() && told;
        let (births, frame, despawns) = match admitted {
            Ok(births) => (births, frame, despawns),
            Err(error) if told => {
                let why = error.to_string();
                refusals.push(Refusal {
                    tick: tick - 1,
                    why,
                });
                (Vec::new(), origin, Vec::new())
            }
            Err(error) => return Err(error),
        };
        if frame != origin {
            let mut homes = BTreeMap::from([(ground_body.into_raw_parts(), [0.; 3])]);
            for (id, life) in &bodies.lives {
                let on_its_way = sim.paths.iter().find(|p| *p.id == **id);
                if let Some(home) = on_its_way.map(|p| p.position_at(tick - 1)).or(life.home) {
                    homes.insert(life.handle.into_raw_parts(), home);
                }
            }
            let steps = if tick > 1 { 2 } else { 1 };
            host::rebase(
                &mut physics,
                &mut watch.fields,
                origin,
                frame,
                &homes,
                steps,
            );
            origin = frame;
            settled = true;
        }
        for p in &sim.paths {
            if let Some(life) = bodies.lives.get(p.id.as_str()) {
                let target = vec3(host::from(p.position_at(tick), origin));
                physics.bodies[life.handle].set_next_kinematic_translation(target);
            }
        }
        let mut events = Vec::with_capacity(walkers.len());
        for (index, (id, actor)) in actors.iter().enumerate() {
            let asked = intents.get(&(tick - 1, *id));
            events.push(actor.step(
                asked,
                sim.gravity[1],
                &mut physics,
                &walkers,
                index,
                &mut falls[index],
            ));
        }
        let Watch { hold, fields } = &mut watch;
        fast::sweep_all(&mut physics, hold, fields, &mut fresh, settled);
        // A force lasts the step it was asked for, as in the web world.
        let pushed = wrenches::push(&mut physics, &bodies, wrench_schedule.remove(&(tick - 1)));
        settled = hold.step(&mut physics, fields);
        wrenches::release(&mut physics, pushed);
        if settled {
            fields.moved(&physics);
        }
        let held = bodies.lives.iter().map(|(id, life)| (&**id, life.handle));
        let walked = actors
            .keys()
            .zip(&walkers)
            .map(|(id, walker)| (*id, walker.body));
        for (id, h) in held.chain(walked) {
            let body = &physics.bodies[h];
            if !body.translation().is_finite() || !body.rotation().is_finite() {
                return Err(invalid(format!(
                    "Non-finite native pose at tick {tick}: {id}"
                )));
            }
        }
        // In the order in which they were put in, then those the host retires.
        let mut leaving = Vec::new();
        for id in &bodies.order {
            let life = &bodies.lives[id];
            let y = f64::from(physics.bodies[life.handle].translation().y) + origin[1];
            if life.body.mode != Mode::Fixed && y < sim.below_world {
                leaving.push((id.clone(), "below-world"));
            }
        }
        let asked = despawns.iter().map(|spec| &spec.body).chain(&retired);
        for id in asked {
            if let Some((id, _)) = bodies.lives.get_key_value(id.as_str())
                && !leaving.iter().any(|(gone, _)| gone == id)
            {
                leaving.push((id.clone(), "host-request"));
            }
        }
        let mut despawned = Vec::new();
        let copies = |bodies: &Bodies| bodies.lives.values().filter(|life| life.copy).count();
        let before = copies(&bodies);
        for (id, reason) in leaving {
            let Some(life) = bodies.remove(&id) else {
                continue;
            };
            let body = &physics.bodies[life.handle];
            despawned.push(Removal {
                id: id.to_string(),
                tick,
                reason,
                position: whole(body.translation().to_array()),
            });
            watch.forget(life.handle, body.colliders());
            physics.remove_body(life.handle);
        }
        despawned.sort_by(|a, b| a.id.cmp(&b.id));
        let left = before != copies(&bodies);
        let born = !births.is_empty();
        for (spec, (body, home, position, rotation), faces) in births {
            let pose = rapier3d::math::Pose::from_parts(vec3(position), rotation);
            let surface = match (&spec.surface, &body.shape) {
                (Some(own), _) => Some(own),
                (None, Shape::Surface { surface }) => Some(surfaces[surface.as_str()].0),
                _ => None,
            };
            let handle = insert(
                &mut physics,
                &mut watch,
                &body,
                surface,
                pose,
                spec.spin,
                false,
            )?;
            if body.mode == Mode::Dynamic {
                fresh.push(handle);
            }
            let life = Life {
                handle,
                home: (body.mode != Mode::Dynamic).then_some(home),
                body,
                faces,
                copy: spec.like.is_some(),
            };
            bodies.insert(spec.body.as_str(), life);
        }
        if born {
            settle(&mut physics, 2);
            watch.fields.moved(&physics);
            settled = true;
        }
        if born || left {
            sensor_pairs = Pair::compile(&bodies.lives, sensor_pairs);
        }
        for (event, walker) in events.iter_mut().zip(&walkers) {
            event.position = whole(physics.bodies[walker.body].translation().to_array());
        }
        let pose = |id: &str, handle: RigidBodyHandle| {
            let body = &physics.bodies[handle];
            Pose {
                id: id.into(),
                position: whole(body.translation().to_array()),
                rotation: whole(body.rotation().to_array()),
            }
        };
        let poses = fixture
            .world
            .scene
            .nodes
            .iter()
            .map(|n| {
                let handle = match actors.keys().position(|id| *id == n.id) {
                    Some(index) => walkers[index].body,
                    None => bodies.lives.get(n.id.as_str())?.handle,
                };
                Some(pose(&n.id, handle))
            })
            .collect();
        let copies = bodies
            .lives
            .iter()
            .filter(|(_, life)| life.copy)
            .map(|(id, life)| pose(id, life.handle))
            .collect();
        let mut sensor_events = Vec::new();
        for pair in &mut sensor_pairs {
            if let Some(event) = pair.sample(&physics, &bodies.lives)? {
                sensor_event_count += 1;
                if sensor_event_count > MAX_SENSOR_EVENTS {
                    return Err(invalid("Native total sensor-event budget exceeded (65536)"));
                }
                sensor_events.push(event);
            }
        }
        ask(tick, &physics, &bodies, &watch);
        frames.push(Frame {
            tick,
            refused,
            origin: (put.is_some() && !refused || origin != [0.; 3]).then_some(origin),
            poses,
            copies,
            despawned,
            sensor_events,
            events,
            streamed: streams.as_mut().and_then(Streams::publish),
        });
    }
    Ok(Trace {
        format,
        frames,
        answers,
        refusals,
    })
}

/// What Rapier is watched for: cylinders at sheets, and fields of heights.
#[derive(Default)]
struct Watch {
    hold: Hold,
    fields: Fields,
}
impl Watch {
    fn forget(&mut self, body: RigidBodyHandle, colliders: &[ColliderHandle]) {
        self.hold.forget(body, colliders);
        self.fields.forget_body(body);
        for collider in colliders {
            self.fields.forget(*collider);
        }
    }
}

/// Put a body in: one of the document, or a copy, with its own surface or not.
/// `spin`: how it turns as it is born. `driven`: a motor holds it, and it may not sleep.
fn insert(
    physics: &mut PhysicsWorld,
    watch: &mut Watch,
    b: &Body,
    surface: Option<&Surface>,
    pose: rapier3d::math::Pose,
    spin: Option<V>,
    driven: bool,
) -> Result<RigidBodyHandle, Error> {
    let body = match b.mode {
        Mode::Fixed => RigidBodyBuilder::fixed(),
        Mode::Kinematic => RigidBodyBuilder::kinematic_position_based(),
        Mode::Dynamic => RigidBodyBuilder::dynamic()
            .can_sleep(b.can_sleep.is_none() && !driven)
            .linear_damping(b.linear_damping.unwrap_or_default() as f32)
            .angular_damping(b.angular_damping.unwrap_or_default() as f32)
            .linvel(vec3(b.velocity.unwrap_or_default()))
            .angvel(vec3(spin.unwrap_or_default()))
            .ccd_enabled(true),
    }
    .pose(pose);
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
        Shape::ConvexHierarchyV1 { parts } => {
            let cells = parts
                .iter()
                .map(|part| {
                    if let Shape::ConvexCellV1 { points, triangles } = &part.shape {
                        let shape = exact_cell(points, triangles)
                            .ok_or_else(|| invalid("Could not construct exact hierarchy child"))?
                            .shape;
                        Ok((rapier3d::math::Pose::IDENTITY, shape))
                    } else {
                        Err(invalid("Invalid hierarchy child"))
                    }
                })
                .collect::<Result<Vec<_>, Error>>()?;
            // Rapier's actual Compound BVH; no source point or triangle is replaced.
            physics
                .insert(body, material(ColliderBuilder::compound(cells)))
                .0
        }
        Shape::Compound { parts } | Shape::ConvexCellsV1 { parts } => {
            let handle = physics.insert_body(body);
            for part in parts {
                let local = part
                    .local_pose()
                    .ok_or_else(|| invalid("Missing validated compound part pose"))?;
                let builder = match &part.shape {
                    Shape::ConvexCellV1 { points, triangles } => exact_cell(points, triangles)
                        .ok_or_else(|| invalid("Could not construct exact native convex cell"))?,
                    shape => shape.primitive_collider()?,
                };
                let collider = material(builder).position(local);
                physics.insert_collider(collider, Some(handle));
            }
            handle
        }
        Shape::Surface { .. } => {
            let surface = surface.ok_or_else(|| invalid("Missing validated surface"))?;
            physics.insert(body, material(surface.collider()?)).0
        }
        shape => {
            let collider = match b.large_ground() {
                Some(half_extents) => mesh_box(half_extents)?,
                None => shape.primitive_collider()?,
            };
            physics.insert(body, material(collider)).0
        }
    };
    let apron = surface.map_or(0, Surface::apron);
    for part in physics.bodies[handle].colliders().to_vec() {
        watch.fields.note(physics, part, apron);
        watch.hold.note(physics, part);
    }
    if b.mode == Mode::Dynamic {
        fast::sweep(physics, handle, false);
    }
    Ok(handle)
}

/// Seconds in a step.
const STEP: f64 = 1. / 60.;

impl Actor {
    /// A step of an actor: gravity or a jump, then the walk it asks for.
    fn step(
        &self,
        asked: Option<&&Intent>,
        gravity: f64,
        physics: &mut PhysicsWorld,
        walkers: &[Walker],
        index: usize,
        fall: &mut f64,
    ) -> ActorEvent {
        let scale = self.speed * STEP;
        let [x, z] = asked.map_or([0.; 2], |asked| asked.walk);
        let mut rise = *fall + gravity * STEP;
        let jump = asked.is_some_and(|asked| asked.jump).then(|| {
            let Some(speed) = self.jump_speed else {
                return "disabled";
            };
            if *fall > 0. || !actors::is_supported(physics, walkers, index) {
                return "unsupported";
            }
            rise = speed;
            "launched"
        });
        let moved = actors::advance(physics, walkers, index, [x * scale, rise * STEP, z * scale]);
        let grounded = rise <= 0. && moved.grounded;
        *fall = if grounded || moved.ceiling_hit {
            0.
        } else {
            rise
        };
        ActorEvent {
            id: self.id.clone(),
            blocked: moved.blocked,
            grounded,
            jump,
            ceiling_hit: moved.ceiling_hit,
            position: [0.; 3],
        }
    }
}

/// The intents of a fixture, by the committed tick they are for and the actor.
fn intended<'a>(
    intents: &'a [Intent],
    ticks: u32,
    actors: &BTreeMap<&str, &Actor>,
) -> Result<BTreeMap<(u32, &'a str), &'a Intent>, Error> {
    let mut by_tick = BTreeMap::new();
    for intent in intents {
        let [x, z] = intent.walk;
        let last = intent.tick.saturating_add(intent.ticks);
        let valid = actors.contains_key(intent.actor.as_str())
            && intent.ticks > 0
            && last <= ticks
            && within(intent.walk, -1., 1.)
            && x.hypot(z) <= 1. + 1e-9;
        if !valid
            || (intent.tick..last).any(|tick| {
                by_tick
                    .insert((tick, intent.actor.as_str()), intent)
                    .is_some()
            })
        {
            return Err(invalid(format!(
                "Invalid or conflicting native intent of {} at tick {}",
                intent.actor, intent.tick
            )));
        }
    }
    Ok(by_tick)
}

/// Where the jitter of a birth is drawn from: the generator of `web/src/world.js`.
struct Random(u32);
impl Random {
    fn new(seed: u32) -> Self {
        Self(if seed == 0 { 0x9e37_79b9 } else { seed })
    }
    fn next(&mut self) -> f64 {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 17;
        self.0 ^= self.0 << 5;
        f64::from(self.0) / 4_294_967_296.
    }
}

#[cfg(test)]
mod convex_cells_tests;
