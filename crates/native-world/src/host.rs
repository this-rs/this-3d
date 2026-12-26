//! What a host does to the static world while it runs, by the rules of the web
//! world: bodies published and retired at the end of a step, under the names of
//! the document or as copies, tiles that bring their own ground, and the frame
//! put elsewhere (`docs/world-host-spawn.md`, `docs/world-origin.md`).
use super::fields::Fields;
use super::hold::settle;
use super::surfaces::Surface;
use super::*;
use std::rc::Rc;

/// The name of a body: of the document, of a command, or made up on the way.
pub type Id = Rc<str>;
/// How far the frame may be put from where it began, in whole metres.
const ORIGIN_LIMIT: f64 = 1e7;
/// Bodies born in one tick.
pub const MAX_BIRTHS: usize = 32;
const MAX_EVENTS: usize = 65_536;
/// How far from the origin a body may be born.
const DYNAMIC_REACH: f64 = 1000.;
const STATIC_REACH: f64 = 32_768.;
/// How fast a body may turn as it is born, in rad/s, about each axis.
pub(super) const MAX_SPIN: f64 = 1000.;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Spawn {
    pub body: String,
    #[serde(default, deserialize_with = "present_value")]
    pub like: Option<String>,
    /// The tick the world is at when it is asked: it is there at the next one.
    #[serde(rename = "atTick")]
    pub at_tick: u32,
    #[serde(default, deserialize_with = "present_value")]
    pub position: Option<V>,
    #[serde(default, deserialize_with = "present_array")]
    pub rotation: Option<[f64; 4]>,
    #[serde(default, deserialize_with = "present_value")]
    pub surface: Option<Surface>,
    /// Of one that moves: how it goes and turns as it is born, and what it is, instead of what its model is.
    #[serde(default, deserialize_with = "present_array")]
    pub velocity: Option<V>,
    #[serde(default, deserialize_with = "present_array")]
    pub spin: Option<V>,
    #[serde(default, deserialize_with = "present_value")]
    pub solid: Option<Solid>,
}
/// A solid of its own, for one life.
#[derive(Clone, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Solid {
    shape: Shape,
    #[serde(default, deserialize_with = "present_value")]
    density: Option<f64>,
    #[serde(default, deserialize_with = "present_value")]
    friction: Option<f64>,
    #[serde(default, deserialize_with = "present_value")]
    restitution: Option<f64>,
}
impl Solid {
    /// As `readSolid` of `web/src/rigid-admission.js` admits it.
    fn is_valid(&self) -> bool {
        let shape = |shape: &Shape| {
            let bare = matches!(
                shape,
                Shape::Box { .. }
                    | Shape::Sphere { .. }
                    | Shape::Capsule { .. }
                    | Shape::Cylinder { .. }
            );
            bare && shape.valid_primitive(&Mode::Dynamic)
        };
        let shaped = match &self.shape {
            Shape::Compound { parts } => {
                (1..=16).contains(&parts.len())
                    && parts
                        .iter()
                        .all(|part| shape(&part.shape) && part.local_pose().is_some())
            }
            one => shape(one),
        };
        shaped
            && self.density.is_none_or(|v| within([v], 0.01, 25_000.))
            && self.friction.is_none_or(|v| within([v], 0., 1.))
            && self.restitution.is_none_or(|v| within([v], 0., 1.))
    }
}
/// What a body is while it lives: what the document says, or what it was born as.
pub(crate) enum Carried<'a> {
    Document(&'a Body),
    Own(Box<Body>),
}
impl std::ops::Deref for Carried<'_> {
    type Target = Body;
    fn deref(&self) -> &Body {
        match self {
            Carried::Document(body) => body,
            Carried::Own(body) => body,
        }
    }
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Despawn {
    pub body: String,
    #[serde(rename = "atTick")]
    pub at_tick: u32,
}
/// Where the frame of the world is from the step after `atTick` on.
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Recentring {
    #[serde(rename = "atTick")]
    at_tick: u32,
    origin: V,
}

/// What a host asks for at one tick.
#[derive(Default)]
pub struct Orders<'a> {
    pub origin: Option<V>,
    pub despawns: Vec<&'a Despawn>,
    pub spawns: Vec<&'a Spawn>,
    /// Ground that its stream takes up.
    pub retired: Vec<String>,
}

pub fn schedule<'a>(
    origins: &[Recentring],
    despawns: &'a [Despawn],
    spawns: &'a [Spawn],
    ticks: u32,
    ends_at_a_refusal: bool,
) -> Result<BTreeMap<u32, Orders<'a>>, Error> {
    if origins.len() + despawns.len() + spawns.len() > MAX_EVENTS {
        return Err(invalid("Native host command budget exceeded (65536)"));
    }
    let mut orders: BTreeMap<u32, Orders> = BTreeMap::new();
    for spec in origins {
        let whole = |v: f64| v.fract() == 0. && v.abs() <= ORIGIN_LIMIT;
        let order = orders.entry(spec.at_tick).or_default();
        if !spec.origin.into_iter().all(whole)
            || spec.at_tick >= ticks
            || order.origin.replace(spec.origin).is_some()
        {
            return Err(invalid("Invalid native origin"));
        }
    }
    for spec in despawns {
        orders.entry(spec.at_tick).or_default().despawns.push(spec);
    }
    for spec in spawns {
        orders.entry(spec.at_tick).or_default().spawns.push(spec);
    }
    if orders.range(ticks..).next().is_some() {
        return Err(invalid("Native host command after the end of the run"));
    }
    for order in orders.values_mut() {
        order.despawns.sort_by_key(|spec| &spec.body);
        order.spawns.sort_by_key(|spec| &spec.body);
        // Such a run does not begin when its refusal can be seen from here.
        if ends_at_a_refusal
            && (order.spawns.len() > MAX_BIRTHS || names_twice(&order.spawns, &order.despawns))
        {
            return Err(invalid("Native host commands conflict"));
        }
    }
    Ok(orders)
}
/// Two births or two departures of one name, in lists that are sorted by name.
fn names_twice(spawns: &[&Spawn], despawns: &[&Despawn]) -> bool {
    spawns.windows(2).any(|w| w[0].body == w[1].body)
        || despawns.windows(2).any(|w| w[0].body == w[1].body)
}

/// What a birth is once it is admitted: what it is of, where it is told from the document and
/// where it is born, how it is turned, and the triangles that it brings.
pub type Birth<'s, 'd> = (&'s Spawn, (Carried<'d>, V, V, Rotation), Option<Vec<Face>>);
/// All that is asked for at one tick, taken whole or refused whole: nothing is done here.
pub struct Batch<'l, 's> {
    pub spawns: &'l [&'s Spawn],
    pub despawns: &'l [&'s Despawn],
    /// Ground that its stream takes up.
    pub retired: &'l [String],
}
impl<'s> Batch<'_, 's> {
    pub fn admit<'d>(
        &self,
        bodies: &Bodies,
        document: &BTreeMap<&'d str, &'d Body>,
        authored: impl Fn(&str) -> Option<(V, Rotation)>,
        jointed: &BTreeSet<&str>,
        origin: V,
    ) -> Result<Vec<Birth<'s, 'd>>, Error> {
        let birth = |spec: &&'s Spawn| {
            let born = admit(spec, bodies, document, &authored, jointed, origin)?;
            let faces = spec.surface.as_ref().map(Surface::faces).transpose()?;
            Ok((*spec, born, faces))
        };
        let births = self
            .spawns
            .iter()
            .map(birth)
            .collect::<Result<_, Error>>()?;
        for spec in self.despawns {
            let free = bodies.lives.get(spec.body.as_str()).is_some_and(|life| {
                life.copy || life.body.activation.is_some() || life.body.mode == Mode::Dynamic
            });
            if !free || jointed.contains(spec.body.as_str()) {
                return Err(invalid(format!("Invalid native despawn: {}", spec.body)));
            }
        }
        let known = |id: &String| bodies.lives.contains_key(id.as_str());
        if names_twice(self.spawns, self.despawns) || !self.retired.iter().all(known) {
            return Err(invalid("Native host commands conflict with one another"));
        }
        Ok(births)
    }
}

/// A place of the document told from the frame.
pub fn from(place: V, origin: V) -> V {
    std::array::from_fn(|k| place[k] - origin[k])
}

/// One body while the world holds it.
pub struct Life<'a> {
    pub handle: RigidBodyHandle,
    /// As the document has it, or the one it copies, or with a solid of its own.
    pub body: Carried<'a>,
    /// Where one that does not move by itself stands, told from the document.
    pub home: Option<V>,
    /// The triangles of the surface it was born with.
    pub faces: Option<Vec<Face>>,
    pub copy: bool,
}

/// The bodies of a run: by name, and in the order in which they were put in.
#[derive(Default)]
pub struct Bodies<'a> {
    pub lives: BTreeMap<Id, Life<'a>>,
    pub order: Vec<Id>,
}
impl<'a> Bodies<'a> {
    pub fn insert(&mut self, id: &str, life: Life<'a>) {
        let id = Id::from(id);
        self.lives.insert(id.clone(), life);
        self.order.push(id);
    }
    pub fn remove(&mut self, id: &str) -> Option<Life<'a>> {
        self.order.retain(|other| **other != *id);
        self.lives.remove(id)
    }
}

/// Put the frame elsewhere: everything moves by the difference, and nothing
/// else changes. What sleeps goes on sleeping, and what does not move by itself
/// stands where it was told, to the last bit.
pub fn rebase(
    physics: &mut PhysicsWorld,
    fields: &mut Fields,
    from: V,
    to: V,
    homes: &BTreeMap<(u32, u32), V>,
    steps: usize,
) {
    let mut asleep = Vec::new();
    let handles: Vec<_> = physics.bodies.iter().map(|(handle, _)| handle).collect();
    for handle in handles {
        let body = &mut physics.bodies[handle];
        if body.is_sleeping() {
            asleep.push(handle);
        }
        let at = body.translation().to_array().map(f64::from);
        let place: V = match homes.get(&handle.into_raw_parts()) {
            Some(home) => std::array::from_fn(|k| home[k] - to[k]),
            None => std::array::from_fn(|k| at[k] - (to[k] - from[k])),
        };
        body.set_translation(vec3(place), false);
        if !body.is_dynamic() {
            continue;
        }
        // Rapier keeps the contacts of two solids that hardly moved, one past
        // the other, and with them the place in the world of those on what does
        // not move: a collider put again on its body has them found anew.
        for part in body.colliders().to_vec() {
            let collider = &mut physics.colliders[part];
            if let Some(place) = collider.position_wrt_parent().map(|pose| pose.translation) {
                collider.set_translation_wrt_parent(place);
            }
        }
    }
    settle(physics, steps);
    fields.moved(physics);
    for handle in asleep {
        physics.bodies[handle].sleep();
    }
}

/// Why a birth is refused, if it is; where it would be told from the document,
/// and where it is born.
pub fn admit<'a>(
    spec: &Spawn,
    bodies: &Bodies,
    document: &BTreeMap<&'a str, &'a Body>,
    authored: impl Fn(&str) -> Option<(V, Rotation)>,
    jointed: &BTreeSet<&str>,
    origin: V,
) -> Result<(Carried<'a>, V, V, Rotation), Error> {
    let bad = |why: &str| invalid(format!("Invalid native spawn of {}: {why}", spec.body));
    let model = spec.like.as_deref().unwrap_or(&spec.body);
    let body = *document
        .get(model)
        .ok_or_else(|| bad("the document has no such body"))?;
    let activation = body
        .activation
        .ok_or_else(|| bad("the document does not reserve it"))?;
    if bodies.lives.contains_key(spec.body.as_str())
        || jointed.contains(model)
        || spec.like.is_some() && (!valid_id(&spec.body) || authored(&spec.body).is_some())
    {
        return Err(bad("its name is taken, or its model is held by a joint"));
    }
    if spec.surface.is_some() && !matches!(body.shape, Shape::Surface { .. }) {
        return Err(bad("it is not a surface"));
    }
    let (place, turn) = authored(model).ok_or_else(|| bad("the document has no such node"))?;
    let position = spec.position.unwrap_or_else(|| from(place, origin));
    let turn = match spec.rotation {
        Some(q) => normalized_quaternion(q).ok_or_else(|| bad("no rotation"))?,
        None => turn,
    };
    let reach = match activation {
        Activation::Host => DYNAMIC_REACH,
        Activation::Streamed => STATIC_REACH,
    };
    if !within(position, -reach, reach) {
        return Err(bad("too far from the origin of the world"));
    }
    let home = match spec.position {
        Some(at) => std::array::from_fn(|k| at[k] + origin[k]),
        None => place,
    };
    let Spawn {
        velocity,
        spin,
        solid,
        ..
    } = spec;
    if body.mode != Mode::Dynamic && (velocity.is_some() || spin.is_some() || solid.is_some()) {
        return Err(bad(
            "it does not move: it has no velocity, no spin and no solid of its own",
        ));
    }
    if !speed_within_limit(velocity.unwrap_or_default())
        || !within(spin.unwrap_or_default(), -MAX_SPIN, MAX_SPIN)
    {
        return Err(bad("it is born too fast"));
    }
    if solid.as_ref().is_some_and(|solid| !solid.is_valid()) {
        return Err(bad("its solid is none"));
    }
    let carried = if velocity.is_some() || solid.is_some() {
        let mut own = Body {
            velocity: *velocity,
            ..body.clone()
        };
        if let Some(solid) = solid.clone() {
            own.shape = solid.shape;
            own.density = solid.density.unwrap_or(own.density);
            own.friction = solid.friction.unwrap_or(own.friction);
            own.restitution = solid.restitution.unwrap_or(own.restitution);
        }
        Carried::Own(Box::new(own))
    } else {
        Carried::Document(body)
    };
    Ok((carried, home, position, turn))
}
