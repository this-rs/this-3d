//! What the runner answers about its solids at a committed tick: rays,
//! overlaps, sweeps, by the rules of `web/src/world-queries.js`. Distances and
//! first touches are computed in double precision on the shapes the document
//! names (`convex.rs`); a ray is cast by the backend. Every solid is looked at,
//! one after the other: the web looks at a few, by its trees, and what these
//! lose shows against this reader.
use super::actors::Walker;
use super::convex::{
    Form, Hit as Met, Placed, Q, TOUCH, Turning, V, bounds, cast_along, cast_turning, distance,
    dot, hypot, plus, product, times, turn_of, turned,
};
use super::fields::Fields;
use super::host::Bodies;
use super::surfaces::{Face, holds, laid};
use super::{Actor, Body, Error, Mode, Shape, collision_groups, invalid, present_value, valid_id};
use super::{unit, vec3, within};
use rapier3d::{parry::query::Ray, prelude::*};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};

const MAX_SAMPLES: usize = 64;
const MAX_HITS: usize = 256;
const LIMIT: f64 = 10_000.;
const MAX_TURN: f64 = 2. * std::f64::consts::PI;
/// Two targets no further apart than this along a sweep are met together: the
/// first in the order answers.
const TIE: f64 = 1e-6;
/// What single precision may leave between two faces of one plane for a ray, for
/// each metre to the furthest number of it.
const RAY_TIE: f64 = 2.5e-7;
const EVERY: [u16; 2] = [u16::MAX; 2];
const NO_TURN: Q = [0., 0., 0., 1.];

/// The lists of a fixture, one for each call of the world.
#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub(super) enum Call {
    Ray,
    OverlapSphere,
    OverlapBox,
    OverlapCapsule,
    SweepSphere,
    SweepBox,
    SweepCapsule,
    Overlap,
    Sweep,
    SweepAll,
}
impl Call {
    /// The list its answers are told in: the one it was asked in.
    fn list(self) -> &'static str {
        match self {
            Self::Ray => "rays",
            Self::OverlapSphere => "overlapSpheres",
            Self::OverlapBox => "overlapBoxes",
            Self::OverlapCapsule => "overlapCapsules",
            Self::SweepSphere => "sweepSpheres",
            Self::SweepBox => "sweepBoxes",
            Self::SweepCapsule => "sweepCapsules",
            Self::Overlap => "overlaps",
            Self::Sweep => "sweeps",
            Self::SweepAll => "sweepsOfAll",
        }
    }
    fn label(self) -> &'static str {
        match self {
            Self::Ray => "ray",
            Self::OverlapSphere => "sphere overlap",
            Self::OverlapBox => "box overlap",
            Self::OverlapCapsule => "capsule overlap",
            Self::SweepSphere => "sphere sweep",
            Self::SweepBox => "box sweep",
            Self::SweepCapsule => "capsule sweep",
            Self::Overlap => "overlap",
            Self::Sweep => "sweep",
            Self::SweepAll => "sweep of all",
        }
    }
    fn overlaps(self) -> bool {
        matches!(
            self,
            Self::OverlapSphere | Self::OverlapBox | Self::OverlapCapsule | Self::Overlap
        )
    }
    /// Tells where and how the volume stands, besides how far it went.
    fn whole(self) -> bool {
        matches!(self, Self::Sweep | Self::SweepAll)
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Deserialize)]
#[serde(rename_all = "lowercase")]
enum Family {
    Bodies,
    Actors,
    Limbs,
    Terrain,
}
impl Family {
    fn kind(self) -> &'static str {
        match self {
            Self::Bodies => "body",
            Self::Actors => "actor",
            Self::Limbs => "limb",
            Self::Terrain => "terrain",
        }
    }
}
#[derive(Clone, Copy, Deserialize)]
#[serde(deny_unknown_fields)]
struct LimbPose {
    #[serde(default)]
    position: V,
    #[serde(default, deserialize_with = "present_value")]
    rotation: Option<Q>,
}

/// Any of the calls: `schedule` says which fields each one takes.
#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub(super) struct QuerySpec {
    id: String,
    tick: u32,
    #[serde(default, deserialize_with = "present_value")]
    origin: Option<V>,
    #[serde(default, deserialize_with = "present_value")]
    center: Option<V>,
    #[serde(default, deserialize_with = "present_value")]
    rotation: Option<Q>,
    #[serde(default, deserialize_with = "present_value")]
    shape: Option<Shape>,
    #[serde(default, deserialize_with = "present_value")]
    half_extents: Option<V>,
    #[serde(default, deserialize_with = "present_value")]
    radius: Option<f64>,
    #[serde(default, deserialize_with = "present_value")]
    half_height: Option<f64>,
    #[serde(default, deserialize_with = "present_value")]
    direction: Option<V>,
    #[serde(default, deserialize_with = "present_value")]
    max_distance: Option<f64>,
    #[serde(default, deserialize_with = "present_value")]
    turn: Option<V>,
    #[serde(default, deserialize_with = "present_value")]
    max_hits: Option<usize>,
    #[serde(default, deserialize_with = "present_value")]
    mode: Option<Mode>,
    #[serde(default)]
    exclude_body_ids: Vec<String>,
    #[serde(default, deserialize_with = "present_value")]
    targets: Option<Vec<Family>>,
    #[serde(default, deserialize_with = "present_value")]
    exclude_actor_ids: Option<Vec<String>>,
    #[serde(default, deserialize_with = "collision_groups")]
    collision_groups: Option<[u16; 2]>,
    #[serde(default, deserialize_with = "present_value")]
    limb_poses: Option<BTreeMap<String, BTreeMap<String, LimbPose>>>,
}

/// What a query found: the fields its call tells of a target, and no other.
#[derive(Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
struct Hit {
    #[serde(skip_serializing_if = "Option::is_none")]
    kind: Option<&'static str>,
    id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    limb: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    mode: Option<Mode>,
    #[serde(skip_serializing_if = "Option::is_none")]
    part: Option<usize>,
    #[serde(skip_serializing_if = "Option::is_none")]
    parts: Option<Vec<usize>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    tick: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    share: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    distance: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    position: Option<V>,
    #[serde(skip_serializing_if = "Option::is_none")]
    center: Option<V>,
    #[serde(skip_serializing_if = "Option::is_none")]
    rotation: Option<Q>,
    #[serde(skip_serializing_if = "Option::is_none")]
    initial_overlap: Option<bool>,
    // A volume that starts in a solid has no way in: told, and null.
    #[serde(skip_serializing_if = "Option::is_none")]
    normal: Option<Option<V>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    point: Option<Option<V>>,
}
#[derive(Debug, Serialize)]
#[serde(untagged)]
enum Answer {
    First { hit: Option<Box<Hit>> },
    Every { hits: Vec<Hit>, truncated: bool },
}
#[derive(Debug, Serialize)]
pub(super) struct Sample {
    id: String,
    tick: u32,
    #[serde(flatten)]
    answer: Answer,
}
/// The answers, by the list they were asked in.
pub(super) type Answers = BTreeMap<&'static str, Vec<Sample>>;

/// What a query may ask about.
pub(super) struct Known<'a> {
    pub bodies: &'a BTreeMap<&'a str, &'a Body>,
    pub actors: &'a BTreeMap<&'a str, &'a Actor>,
}
/// The solids of a world at a committed tick.
pub(super) struct Solids<'a> {
    pub physics: &'a PhysicsWorld,
    pub known: &'a Known<'a>,
    pub bodies: &'a Bodies<'a>,
    /// In the order of the actors.
    pub walkers: &'a [Walker],
    pub surfaces: &'a BTreeMap<&'a str, &'a Vec<Face>>,
    pub fields: &'a Fields,
    pub ground: ColliderHandle,
    pub ground_faces: &'a [Face],
}

fn norm(v: V) -> f64 {
    hypot(&v)
}
fn apart(a: &[V; 2], b: &[V; 2]) -> bool {
    (0..3).any(|k| a[0][k] > b[1][k] || a[1][k] < b[0][k])
}
fn around(points: impl IntoIterator<Item = V>) -> [V; 2] {
    points
        .into_iter()
        .fold([[f64::INFINITY; 3], [f64::NEG_INFINITY; 3]], |[l, h], p| {
            [
                std::array::from_fn(|k| l[k].min(p[k])),
                std::array::from_fn(|k| h[k].max(p[k])),
            ]
        })
}

/// The queries of a fixture, under the tick each one asks about.
pub(super) type Scheduled<'a> = BTreeMap<u32, Vec<(Call, &'a QuerySpec)>>;

/// Validate every list and put its queries in the order they are answered in.
pub(super) fn schedule<'a>(
    lists: impl IntoIterator<Item = (Call, &'a [QuerySpec])>,
    ticks: u32,
    known: &Known<'_>,
) -> Result<Scheduled<'a>, Error> {
    let mut scheduled = BTreeMap::<_, Vec<_>>::new();
    for (call, specs) in lists {
        let label = call.label();
        if specs.len() > MAX_SAMPLES {
            return Err(invalid(format!(
                "Native {label} query budget exceeded (64)"
            )));
        }
        let mut ids = BTreeSet::new();
        for spec in specs {
            if spec.tick > ticks
                || !valid_id(&spec.id)
                || !ids.insert(spec.id.as_str())
                || !spec.fits(call)
                || !spec.names(known)
            {
                return Err(invalid(format!(
                    "Invalid or duplicate native {label}: {}",
                    spec.id
                )));
            }
            scheduled.entry(spec.tick).or_default().push((call, spec));
        }
    }
    for same_tick in scheduled.values_mut() {
        same_tick.sort_unstable_by_key(|(call, spec)| (*call, spec.id.as_str()));
    }
    Ok(scheduled)
}

impl QuerySpec {
    /// Each call takes its own fields, within their bounds, and no other.
    fn fits(&self, call: Call) -> bool {
        let dimension = |value: Option<f64>| value.is_some_and(|v| within([v], 0.001, LIMIT));
        let path = self
            .direction
            .is_some_and(|d| within(d, -LIMIT, LIMIT) && norm(d) >= 1e-9)
            && self.max_distance.is_some_and(|d| within([d], 1e-6, LIMIT));
        let still = self.direction.is_none() && self.max_distance.is_none();
        let turns = self.turn.is_some_and(|t| {
            within(t, -MAX_TURN, MAX_TURN) && (1e-9..=MAX_TURN).contains(&norm(t))
        });
        if call == Call::Ray {
            return self.origin.is_some_and(|o| within(o, -LIMIT, LIMIT))
                && path
                && self.center.is_none()
                && self.rotation.is_none()
                && self.shape.is_none()
                && self.half_extents.is_none()
                && self.radius.is_none()
                && self.half_height.is_none()
                && self.turn.is_none()
                && self.max_hits.is_none();
        }
        let sizes = match call {
            Call::OverlapSphere | Call::SweepSphere => {
                dimension(self.radius)
                    && self.half_height.is_none()
                    && self.half_extents.is_none()
                    && self.rotation.is_none()
            }
            Call::OverlapBox | Call::SweepBox => {
                self.half_extents.is_some_and(|h| within(h, 0.001, LIMIT))
                    && self.radius.is_none()
                    && self.half_height.is_none()
            }
            Call::OverlapCapsule | Call::SweepCapsule => {
                dimension(self.radius) && dimension(self.half_height) && self.half_extents.is_none()
            }
            _ => self.radius.is_none() && self.half_height.is_none() && self.half_extents.is_none(),
        };
        let any = matches!(call, Call::Overlap) || call.whole();
        let way = if call.overlaps() {
            still && self.turn.is_none()
        } else if call.whole() {
            path && (self.turn.is_none() || turns) || still && turns
        } else {
            path && self.turn.is_none()
        };
        let rotation = self.rotation.unwrap_or(NO_TURN);
        self.origin.is_none()
            && self.center.is_some_and(|c| within(c, -LIMIT, LIMIT))
            && within(rotation, -2., 2.)
            && (hypot(&rotation) - 1.).abs() <= 1e-6
            && sizes
            && self.shape.is_some() == any
            && way
            && match self.max_hits {
                None => true,
                Some(most) => {
                    (call.overlaps() || call == Call::SweepAll) && (1..=MAX_HITS).contains(&most)
                }
            }
            && self.volume().is_some()
    }

    /// What it filters by exists.
    fn names(&self, known: &Known<'_>) -> bool {
        let distinct = |ids: &[String], most: usize| {
            ids.len() <= most && ids.iter().collect::<BTreeSet<_>>().len() == ids.len()
        };
        let targets = self.targets.as_deref();
        distinct(&self.exclude_body_ids, 256)
            && self
                .exclude_body_ids
                .iter()
                .all(|id| known.bodies.contains_key(id.as_str()))
            && targets.is_none_or(|targets| {
                !targets.is_empty()
                    && targets.iter().collect::<BTreeSet<_>>().len() == targets.len()
            })
            && self.exclude_actor_ids.as_ref().is_none_or(|ids| {
                targets.is_some()
                    && distinct(ids, 128)
                    && ids.iter().all(|id| known.actors.contains_key(id.as_str()))
            })
            && self.limb_poses.as_ref().is_none_or(|poses| {
                targets.is_some_and(|targets| targets.contains(&Family::Limbs))
                    && poses.iter().all(|(id, limbs)| {
                        known.actors.get(id.as_str()).is_some_and(|actor| {
                            limbs.iter().all(|(limb, pose)| {
                                actor.limbs.iter().any(|known| known.id == *limb)
                                    && within(pose.position, -100., 100.)
                                    && pose.rotation.is_none_or(|q| unit(q).is_some())
                            })
                        })
                    })
            })
    }

    /// The volume it asks about, or none for a shape that is not one.
    fn volume(&self) -> Option<Volume> {
        let center = self.center?;
        let given = self.rotation.unwrap_or(NO_TURN);
        let long = hypot(&given);
        let rotation = given.map(|v| v / long);
        let one = |form: Form| Volume::new(vec![Piece::new(&form, center, rotation)], None);
        let volume = match (
            &self.shape,
            self.half_extents,
            self.radius,
            self.half_height,
        ) {
            (None, Some(half), _, _) => one(Form::Box(half)),
            (None, _, Some(radius), Some(half_height)) => one(Form::Capsule {
                radius,
                half_height,
            }),
            (None, _, Some(radius), None) => one(Form::Sphere(radius)),
            (Some(Shape::Mesh(mesh)), ..) => {
                let faces: Vec<_> = mesh
                    .volume()?
                    .into_iter()
                    .map(|face| face.map(|corner| plus(center, turned(rotation, corner))))
                    .collect();
                let pieces = faces.iter().map(|face| Piece::triangle(*face)).collect();
                Volume::new(pieces, Some(faces))
            }
            (Some(Shape::Compound { parts }), ..) => {
                if !(1..=16).contains(&parts.len()) {
                    return None;
                }
                let pieces = parts
                    .iter()
                    .map(|part| {
                        let form = part.shape.form().filter(|form| {
                            within(sizes(form), 0.001, 100.) && !matches!(form, Form::Hull(_))
                        })?;
                        part.local_pose()?;
                        Some(Piece::new(
                            &form,
                            plus(center, turned(rotation, part.position)),
                            product(rotation, part.rotation.unwrap_or(NO_TURN)),
                        ))
                    })
                    .collect::<Option<_>>()?;
                Volume::new(pieces, None)
            }
            (Some(shape), ..) => {
                let form = shape.form()?;
                if let Form::Hull(points) = &form {
                    // As the backend would hold them, in single precision.
                    let points = super::hull(points)?;
                    one(Form::Hull(points))
                } else if within(sizes(&form), 0.001, LIMIT) {
                    one(form)
                } else {
                    return None;
                }
            }
            _ => return None,
        };
        Some(Volume {
            center,
            rotation,
            reach: volume
                .pieces
                .iter()
                .map(|piece| {
                    let [low, high] = piece.bounds;
                    norm(std::array::from_fn(|k| {
                        (low[k] - center[k]).abs().max((high[k] - center[k]).abs())
                    }))
                })
                .fold(0., f64::max),
            ..volume
        })
    }
}
fn sizes(form: &Form) -> Vec<f64> {
    match *form {
        Form::Sphere(radius) => vec![radius],
        Form::Box(half) => half.to_vec(),
        Form::Capsule {
            radius,
            half_height,
        }
        | Form::Cylinder {
            radius,
            half_height,
        } => vec![radius, half_height],
        Form::Hull(_) => vec![],
    }
}

/// A convex part of the volume of a query.
struct Piece {
    placed: Placed,
    bounds: [V; 2],
}
impl Piece {
    fn new(form: &Form, position: V, rotation: Q) -> Self {
        Self {
            placed: Placed::new(form, position, rotation),
            bounds: bounds(form, position, rotation),
        }
    }
    fn triangle(face: Face) -> Self {
        Self {
            placed: Placed::triangle(face),
            bounds: around(face),
        }
    }
}
struct Volume {
    pieces: Vec<Piece>,
    /// The faces of a closed mesh, which also holds what touches none of them.
    faces: Option<Vec<Face>>,
    center: V,
    rotation: Q,
    /// How far it goes from its centre.
    reach: f64,
}
impl Volume {
    fn new(pieces: Vec<Piece>, faces: Option<Vec<Face>>) -> Self {
        Self {
            pieces,
            faces,
            center: [0.; 3],
            rotation: NO_TURN,
            reach: 0.,
        }
    }
    fn holds(&self, p: V) -> bool {
        self.faces.as_ref().is_some_and(|faces| holds(faces, p))
    }
}
struct Path {
    motion: V,
    length: f64,
    turn: Option<V>,
    /// `TIE` as a share of the path.
    tie: f64,
}

enum Geometry {
    Convex(Piece),
    Sheet(Vec<Piece>),
}
/// One convex shape or one sheet of the world, where it stands.
struct Solid<'a> {
    family: Family,
    id: &'a str,
    limb: Option<&'a str>,
    mode: Option<Mode>,
    part: usize,
    /// The place of its target in the order of the world: the bodies by ID, the actors, their limbs, the ground.
    rank: usize,
    groups: [u16; 2],
    collider: Option<ColliderHandle>,
    hierarchy_part: Option<usize>,
    geometry: Geometry,
}

fn touching(a: &Placed, b: &Placed) -> bool {
    distance(a, b).is_none_or(|met| met.distance <= TOUCH)
}
/// When a box carried by `motion` first meets another: a share of the motion.
fn entry([l, h]: &[V; 2], motion: V, [a, b]: &[V; 2]) -> Option<f64> {
    let (mut enter, mut leave) = (0f64, 1f64);
    for k in 0..3 {
        let m = motion[k];
        if m == 0. {
            if l[k] > b[k] || h[k] < a[k] {
                return None;
            }
            continue;
        }
        let (first, last) = if m > 0. {
            (a[k] - h[k], b[k] - l[k])
        } else {
            (b[k] - l[k], a[k] - h[k])
        };
        enter = enter.max(first / m);
        leave = leave.min(last / m);
        if enter > leave {
            return None;
        }
    }
    Some(enter)
}

impl<'a> Solids<'a> {
    /// The solids a query reads, in the order of the world.
    fn read(&self, spec: &QuerySpec) -> Vec<Solid<'a>> {
        let families = spec.targets.as_deref();
        let reads = |family| families.map_or(family == Family::Bodies, |all| all.contains(&family));
        // Both ways, as the solver judges two colliders. A query without groups sees everything.
        let meets = |groups: [u16; 2]| {
            spec.collision_groups.is_none_or(|[membership, filter]| {
                membership & groups[1] != 0 && groups[0] & filter != 0
            })
        };
        let pose = |handle: ColliderHandle| {
            let pose = self.physics.colliders[handle].position();
            (
                pose.translation.to_array().map(f64::from),
                pose.rotation.to_array().map(f64::from),
            )
        };
        let mut solids = Vec::new();
        for (rank, (id, life)) in self.bodies.lives.iter().enumerate() {
            let id: &str = id;
            let body = &*life.body;
            let groups = body.collision_groups.unwrap_or(EVERY);
            if !reads(Family::Bodies)
                || body.sensor == Some(true)
                || spec.exclude_body_ids.iter().any(|other| other == id)
                || spec.mode.is_some_and(|mode| mode != body.mode)
                || !meets(groups)
            {
                continue;
            }
            let colliders = self.physics.bodies[life.handle].colliders();
            if let Shape::ConvexHierarchyV1 { parts } = &body.shape {
                let handle = colliders[0];
                let collider = &self.physics.colliders[handle];
                let actual = collider
                    .shape()
                    .as_compound()
                    .expect("admitted exact hierarchy");
                assert_eq!(actual.shapes().len(), parts.len());
                for (part, ((local, _), source)) in actual.shapes().iter().zip(parts).enumerate() {
                    let Shape::ConvexCellV1 { points, .. } = &source.shape else {
                        unreachable!("admitted owner cell")
                    };
                    let pose = *collider.position() * *local;
                    let position = pose.translation.to_array().map(f64::from);
                    let rotation = pose.rotation.to_array().map(f64::from);
                    let points = super::hull(points).expect("validated owner cell");
                    solids.push(Solid {
                        family: Family::Bodies,
                        id,
                        limb: None,
                        mode: Some(body.mode),
                        part,
                        rank,
                        groups,
                        collider: Some(handle),
                        hierarchy_part: Some(part),
                        geometry: Geometry::Convex(Piece::new(
                            &Form::Hull(points),
                            position,
                            rotation,
                        )),
                    });
                }
                continue;
            }
            for (part, &collider) in colliders.iter().enumerate() {
                let (position, rotation) = pose(collider);
                let shape = match &body.shape {
                    Shape::Compound { parts } | Shape::ConvexCellsV1 { parts } => {
                        &parts[part].shape
                    }
                    shape => shape,
                };
                let geometry = match shape {
                    Shape::Surface { surface } => {
                        // The one it was born with, or the one the document gives it.
                        let own = life.faces.as_ref();
                        let faces = own.unwrap_or_else(|| self.surfaces[surface.as_str()]);
                        let laid = laid(faces, position, rotation).into_iter();
                        Geometry::Sheet(laid.map(Piece::triangle).collect())
                    }
                    Shape::ConvexCellV1 { points, .. }
                        if matches!(body.shape, Shape::ConvexCellsV1 { .. }) =>
                    {
                        // Same f32 coordinates as those admitted to Rapier, not
                        // the pre-rounded JSON values.
                        let points = super::hull(points).expect("validated owner cell");
                        Geometry::Convex(Piece::new(&Form::Hull(points), position, rotation))
                    }
                    shape => match shape.form() {
                        Some(form) => Geometry::Convex(Piece::new(&form, position, rotation)),
                        None => continue,
                    },
                };
                solids.push(Solid {
                    family: Family::Bodies,
                    id,
                    limb: None,
                    mode: Some(body.mode),
                    part,
                    rank,
                    groups,
                    collider: Some(collider),
                    hierarchy_part: None,
                    geometry,
                });
            }
        }
        let actor = |index: usize, id: &'a str| {
            let walker = &self.walkers[index];
            let excluded = spec
                .exclude_actor_ids
                .as_ref()
                .is_some_and(|ids| ids.iter().any(|other| other == id));
            (walker, excluded)
        };
        let mut rank = self.bodies.lives.len();
        for (index, (&id, authored)) in self.known.actors.iter().enumerate() {
            let (walker, excluded) = actor(index, id);
            if reads(Family::Actors) && !excluded && meets(EVERY) {
                let (position, rotation) = pose(walker.collider);
                let form = Form::Capsule {
                    radius: f64::from(authored.radius as f32),
                    half_height: f64::from(authored.half_height as f32),
                };
                solids.push(Solid {
                    family: Family::Actors,
                    id,
                    limb: None,
                    mode: None,
                    part: 0,
                    rank,
                    groups: EVERY,
                    collider: Some(walker.collider),
                    hierarchy_part: None,
                    geometry: Geometry::Convex(Piece::new(&form, position, rotation)),
                });
            }
            rank += 1;
        }
        // Where the query says that they are, or where the document put them.
        for (index, (&id, authored)) in self.known.actors.iter().enumerate() {
            let (walker, excluded) = actor(index, id);
            if !reads(Family::Limbs) || excluded || !meets(EVERY) {
                continue;
            }
            let at = self.physics.bodies[walker.body]
                .translation()
                .to_array()
                .map(f64::from);
            for limb in &authored.limbs {
                let told = spec
                    .limb_poses
                    .as_ref()
                    .and_then(|poses| poses.get(id)?.get(&limb.id));
                let (position, rotation) = match told {
                    Some(pose) => (pose.position, pose.rotation),
                    None => (limb.position, limb.rotation),
                };
                let (Some(rotation), Some(form)) =
                    (unit(rotation.unwrap_or(NO_TURN)), limb.shape.form())
                else {
                    continue;
                };
                solids.push(Solid {
                    family: Family::Limbs,
                    id,
                    limb: Some(&limb.id),
                    mode: None,
                    part: 0,
                    rank,
                    groups: EVERY,
                    collider: None,
                    hierarchy_part: None,
                    geometry: Geometry::Convex(Piece::new(&form, plus(at, position), rotation)),
                });
                rank += 1;
            }
        }
        if reads(Family::Terrain) && families.is_some() && meets(EVERY) {
            // It stands at the zero of the document, wherever the frame is.
            let ground = self.physics.colliders[self.ground].parent();
            let place = ground.map_or([0.; 3], |body| {
                let at = self.physics.bodies[body].translation();
                at.to_array().map(f64::from)
            });
            let faces = laid(self.ground_faces, place, NO_TURN).into_iter();
            solids.push(Solid {
                family: Family::Terrain,
                id: "ground",
                limb: None,
                mode: None,
                part: 0,
                rank: usize::MAX,
                groups: EVERY,
                collider: Some(self.ground),
                hierarchy_part: None,
                geometry: Geometry::Sheet(faces.map(Piece::triangle).collect()),
            });
        }
        debug_assert!(solids.iter().all(|solid| meets(solid.groups)));
        solids
    }

    /// Answer every query of a tick.
    pub(super) fn answer(&self, queries: Vec<(Call, &QuerySpec)>, answers: &mut Answers) {
        for (call, spec) in queries {
            let solids = self.read(spec);
            let answer = match (call, spec.volume()) {
                (Call::Ray, _) => Answer::First {
                    hit: self.ray(spec, &solids).map(Box::new),
                },
                (_, None) => Answer::First { hit: None },
                (call, Some(volume)) if call.overlaps() => overlap(spec, &volume, &solids),
                (call, Some(volume)) => sweep(call, spec, &volume, &solids),
            };
            answers.entry(call.list()).or_default().push(Sample {
                id: spec.id.clone(),
                tick: spec.tick,
                answer,
            });
        }
    }

    fn ray(&self, spec: &QuerySpec, solids: &[Solid<'_>]) -> Option<Hit> {
        let (origin, direction) = (spec.origin?, spec.direction?);
        let most = spec.max_distance?;
        let long = norm(direction);
        let unit = direction.map(|v| v / long);
        let ray = Ray::new(vec3(origin), vec3(unit));
        let hit = |solid, distance: f64, normal: V| {
            let length = norm(normal);
            (within([distance], 0., most) && length.is_finite() && length > 0.)
                .then(|| (solid, distance, normal.map(|v| v / length)))
        };
        let met = solids.iter().filter_map(|solid| {
            let (distance, normal) = match (solid.collider, &solid.geometry) {
                (Some(handle), _) => {
                    let collider = &self.physics.colliders[handle];
                    if let Some(part) = solid.hierarchy_part {
                        // Cast on the original real child and retain its ordinal,
                        // exactly like V1. Do not assign an owner's closest hit
                        // to every child in the compound.
                        let (local, shape) = collider.shape().as_compound()?.shapes().get(part)?;
                        let pose = *collider.position() * *local;
                        let met = shape.cast_ray_and_get_normal(&pose, &ray, most as f32, false)?;
                        return hit(
                            solid,
                            f64::from(met.time_of_impact),
                            met.normal.to_array().map(f64::from),
                        );
                    }
                    if let Some(met) = self.fields.ray(handle, origin, unit, most) {
                        let met = met?;
                        return hit(solid, met.distance, met.normal);
                    }
                    collider
                        .shape()
                        .cast_ray_and_get_normal(collider.position(), &ray, most as f32, false)
                        .map(|hit| {
                            (
                                f64::from(hit.time_of_impact),
                                hit.normal.to_array().map(f64::from),
                            )
                        })?
                }
                (None, Geometry::Convex(limb)) => ray_at(&limb.placed, origin, unit, most)?,
                (None, Geometry::Sheet(_)) => return None,
            };
            hit(solid, distance, normal)
        });
        let met: Vec<_> = met.collect();
        let least = met.iter().map(|met| met.1).reduce(f64::min)?;
        // Of those met together, the first in the order of the world.
        let furthest = origin.iter().fold(0., |most: f64, v| most.max(v.abs()));
        let tie = RAY_TIE * (1. + furthest + least);
        let (solid, distance, normal) = met.into_iter().find(|met| met.1 <= least + tie)?;
        let facing = if dot(normal, unit) > 0. { -1. } else { 1. };
        Some(Hit {
            tick: Some(spec.tick),
            distance: Some(distance),
            position: Some(plus(origin, times(unit, distance))),
            normal: Some(Some(told(normal.map(|v| facing * v)))),
            ..solid.named(spec.targets.is_some())
        })
    }
}
/// No negative zero.
fn told(v: V) -> V {
    v.map(|v| if v == 0. { 0. } else { v })
}
/// A limb has no collider: the ray is a point on its way. One that starts
/// inside is told where it leaves, as any ray is.
fn ray_at(limb: &Placed, origin: V, unit: V, most: f64) -> Option<(f64, V)> {
    let way = times(unit, most);
    let met = cast_along(&Placed::point(origin), limb, way, 1.)?;
    if !met.initial {
        return Some((met.share * most, met.normal));
    }
    let end = Placed::point(plus(origin, way));
    let back = cast_along(&end, limb, times(way, -1.), 1.)?;
    (!back.initial).then_some(((1. - back.share) * most, back.normal))
}

impl Solid<'_> {
    /// Who it is. Without families the answer keeps its earlier shape.
    fn named(&self, families: bool) -> Hit {
        Hit {
            kind: families.then(|| self.family.kind()),
            id: self.id.into(),
            limb: self.limb.map(Into::into),
            ..Hit::default()
        }
    }
    fn overlaps(&self, volume: &Volume) -> bool {
        let meets = |target: &Piece| {
            volume.pieces.iter().any(|piece| {
                !apart(&piece.bounds, &target.bounds) && touching(&piece.placed, &target.placed)
            })
        };
        match &self.geometry {
            Geometry::Convex(target) => meets(target) || volume.holds(target.placed.centre),
            // A sheet that lies wholly inside a closed volume touches none of its faces.
            Geometry::Sheet(faces) => {
                faces.iter().any(meets)
                    || faces.iter().any(|face| volume.holds(face.placed.corner()))
            }
        }
    }
    /// Where the volume first touches it on its way.
    fn met(&self, volume: &Volume, path: &Path) -> Option<Met> {
        let mut best: Option<Met> = None;
        let mut look = |target: &Piece, inside: bool| {
            for piece in &volume.pieces {
                if best.is_some_and(|best| best.initial) {
                    return;
                }
                let met = match path.turn {
                    Some(turn) => {
                        let turning = Turning {
                            motion: path.motion,
                            turn,
                            pivot: volume.center,
                            reach: volume.reach,
                        };
                        cast_turning(&piece.placed, &target.placed, &turning, 1.)
                    }
                    None => entry(&piece.bounds, path.motion, &target.bounds)
                        .and_then(|_| cast_along(&piece.placed, &target.placed, path.motion, 1.)),
                };
                if let Some(met) = met
                    && best.is_none_or(|best| met.share < best.share || met.initial)
                {
                    best = Some(met);
                }
            }
            if inside && !best.is_some_and(|best| best.initial) {
                best = Some(Met {
                    share: 0.,
                    initial: true,
                    normal: [0.; 3],
                    point: [0.; 3],
                });
            }
        };
        match &self.geometry {
            Geometry::Convex(target) => look(target, volume.holds(target.placed.centre)),
            Geometry::Sheet(faces) => {
                for face in faces {
                    look(face, volume.holds(face.placed.corner()));
                }
            }
        }
        best
    }
}

fn overlap(spec: &QuerySpec, volume: &Volume, solids: &[Solid<'_>]) -> Answer {
    let most = spec.max_hits.unwrap_or(32);
    let families = spec.targets.is_some();
    let mut last = None;
    let mut hits: Vec<Hit> = Vec::new();
    for solid in solids {
        if !solid.overlaps(volume) {
            continue;
        }
        if last == Some(solid.rank) {
            if let Some(parts) = hits.last_mut().and_then(|hit| hit.parts.as_mut()) {
                parts.push(solid.part);
            }
            continue;
        }
        last = Some(solid.rank);
        hits.push(Hit {
            mode: solid.mode,
            parts: solid.mode.map(|_| vec![solid.part]),
            ..solid.named(families)
        });
    }
    let truncated = hits.len() > most;
    hits.truncate(most);
    Answer::Every { hits, truncated }
}

fn sweep(call: Call, spec: &QuerySpec, volume: &Volume, solids: &[Solid<'_>]) -> Answer {
    let turning = spec.turn.map_or(0., |turn| norm(turn) * volume.reach);
    let length = spec.max_distance.unwrap_or(0.);
    let path = Path {
        motion: spec.direction.map_or([0.; 3], |direction| {
            let long = norm(direction);
            direction.map(|v| v / long * length)
        }),
        length,
        turn: spec.turn,
        tie: TIE / (length + turning),
    };
    // One line for a target: its nearest part, the first of those met together.
    let mut rows: Vec<(&Solid<'_>, Met)> = Vec::new();
    for solid in solids {
        let Some(met) = solid.met(volume, &path) else {
            continue;
        };
        match rows.last_mut().filter(|(was, _)| was.rank == solid.rank) {
            None => rows.push((solid, met)),
            Some(was) => {
                let nearer = met.share - was.1.share;
                if nearer < -path.tie || nearer <= path.tie && met.initial && !was.1.initial {
                    *was = (solid, met);
                }
            }
        }
    }
    let whole = call.whole();
    let families = spec.targets.is_some();
    let tell = |(solid, met): &(&Solid<'_>, Met)| {
        let away = (!met.initial).then(|| told(times(met.normal, -1.)));
        let turn = path
            .turn
            .map_or(NO_TURN, |turn| turn_of(times(turn, met.share)));
        Hit {
            mode: solid.mode,
            part: solid.mode.map(|_| solid.part),
            tick: Some(spec.tick),
            share: whole.then_some(met.share),
            distance: Some(met.share * path.length),
            center: Some(plus(volume.center, times(path.motion, met.share))),
            rotation: whole.then(|| product(turn, volume.rotation)),
            initial_overlap: Some(met.initial),
            normal: Some(away),
            point: whole.then_some((!met.initial).then_some(met.point)),
            ..solid.named(families)
        }
    };
    if call == Call::SweepAll {
        let most = spec.max_hits.unwrap_or(32);
        // Those met together stand in the order of the world.
        let at = |met: &Met| {
            if met.initial {
                -1.
            } else {
                (met.share / path.tie).round()
            }
        };
        rows.sort_by(|a, b| at(&a.1).total_cmp(&at(&b.1)).then(a.0.rank.cmp(&b.0.rank)));
        return Answer::Every {
            hits: rows.iter().take(most).map(tell).collect(),
            truncated: rows.len() > most,
        };
    }
    let nearest = rows
        .iter()
        .fold(1., |least: f64, (_, met)| least.min(met.share));
    let started = rows.iter().any(|(_, met)| met.initial);
    Answer::First {
        hit: rows
            .iter()
            .find(|(_, met)| {
                if started {
                    met.initial
                } else {
                    met.share <= nearest + path.tie
                }
            })
            .map(tell)
            .map(Box::new),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_box_on_its_way_meets_another_when_its_last_face_does() {
        let unit = [[0.; 3], [1.; 3]];
        let there = [[3., 2., 0.], [4., 3., 1.]];
        // Two metres along x, one along y, in a motion of four: x comes last.
        assert_eq!(entry(&unit, [4., 4., 0.], &there), Some(0.5));
        assert_eq!(entry(&unit, [4., 0., 0.], &there), None);
        assert_eq!(entry(&unit, [1., 1., 0.], &there), None);
        assert_eq!(entry(&unit, [0., 0., 5.], &unit), Some(0.));
    }
}
