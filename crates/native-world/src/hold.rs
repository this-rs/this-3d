//! What keeps a cylinder on its side of a sheet of triangles or of a field of
//! heights, where Rapier's own sweep of fast bodies would leave it at every
//! inner edge, or let it through: the rule of the web world
//! (`web/src/cylinder-hold.js`, where it is explained), statement for statement.
use super::convex::{Q, V, dot, minus, plus, turned};
use super::fields::Fields;
use super::vec3;
use rapier3d::parry::shape::FeatureId;
use rapier3d::prelude::*;
use std::collections::{BTreeMap, HashMap};
use std::sync::Mutex;

/// The place of a body.
#[derive(Clone, Copy)]
struct Place {
    at: V,
    turn: Q,
}
impl Place {
    fn of(pose: &Pose) -> Self {
        Self {
            at: pose.translation.to_array().map(f64::from),
            turn: pose.rotation.to_array().map(f64::from),
        }
    }
    /// A point given in the frame of the body, carried by it.
    fn carried(self, local: V) -> V {
        plus(self.at, turned(self.turn, local))
    }
}
fn size(v: V) -> f64 {
    dot(v, v).sqrt()
}

struct Cylinder {
    body: RigidBodyHandle,
    collider: ColliderHandle,
    radius: f64,
    half_height: f64,
    /// Half its thinnest half-dimension.
    core: f64,
    local: V,
    /// Its place among those of the bodies awake in this step.
    rolling: Option<usize>,
}
struct Sheet {
    collider: ColliderHandle,
    /// The kinematic body that moves it, and where that was before the step.
    deck: Option<(RigidBodyHandle, Place)>,
}

#[derive(Clone, Copy)]
enum Known {
    Sheet(usize),
    Cylinder(usize),
}
#[derive(Default)]
pub struct Hold {
    sheets: Vec<Sheet>,
    cylinders: Vec<Cylinder>,
    colliders: HashMap<ColliderHandle, Known>,
    bodies: HashMap<RigidBodyHandle, Vec<usize>>,
    /// The cylinders of the bodies awake in this step, and where each left from.
    rolling: Vec<(usize, V)>,
}

/// Rapier asks a host twice about a pair in a step, before the contacts and
/// before its sweep: the second answer is no.
struct Asked<'a> {
    hold: &'a Hold,
    fields: &'a Fields,
    /// For each rolling cylinder, the sheets it was asked about, by their places in the list.
    sheets: Mutex<Vec<Vec<usize>>>,
}
impl PhysicsHooks for Asked<'_> {
    fn filter_contact_pair(&self, context: &PairFilterContext) -> Option<SolverFlags> {
        if self.fields.leaves(context.collider1, context.collider2) {
            return None;
        }
        let known = |collider| self.hold.colliders.get(&collider).copied();
        let pair = match (known(context.collider1), known(context.collider2)) {
            (Some(Known::Cylinder(cylinder)), Some(Known::Sheet(sheet)))
            | (Some(Known::Sheet(sheet)), Some(Known::Cylinder(cylinder))) => {
                let rolling = self.hold.cylinders[cylinder].rolling;
                rolling.map(|rolling| (rolling, sheet))
            }
            _ => None,
        };
        if let Some((rolling, sheet)) = pair {
            let mut sheets = self.sheets.lock().unwrap_or_else(|lost| lost.into_inner());
            if sheets[rolling].contains(&sheet) {
                return None;
            }
            sheets[rolling].push(sheet);
        }
        Some(SolverFlags::COMPUTE_RIGID_IMPULSES)
    }
}

/// Where a way first meets a sheet, in lengths of that way, and the normal
/// there, unless it comes from behind: from there one stops nothing.
fn look(
    world: &PhysicsWorld,
    fields: &Fields,
    sheet: ColliderHandle,
    start: V,
    way: V,
    most: f64,
) -> Option<(f64, V)> {
    if let Some(met) = fields.ray(sheet, start, way, most) {
        let met = met?;
        return (dot(way, met.normal) < 0.).then_some((met.distance, met.normal));
    }
    let (sheet, ray) = (&world.colliders[sheet], Ray::new(vec3(start), vec3(way)));
    let hit = sheet
        .shape()
        .cast_ray_and_get_normal(sheet.position(), &ray, most as f32, false)?;
    (hit.feature == FeatureId::Face(0)).then(|| {
        (
            f64::from(hit.time_of_impact),
            hit.normal.to_array().map(f64::from),
        )
    })
}

/// The share of its way after which a cylinder is left at a sheet.
fn share(
    cylinder: &Cylinder,
    look: impl Fn(f64) -> Option<(f64, V)>,
    way: V,
    axis: V,
) -> Option<f64> {
    let Cylinder {
        radius,
        half_height,
        core,
        ..
    } = *cylinder;
    let cut = core / 2.;
    let (distance, normal) = look(1. + (radius + half_height) / cut)?;
    let closing = -dot(way, normal);
    let upright = dot(normal, axis).abs();
    let flat = (1. - upright * upright).max(0.).sqrt();
    let reach = half_height * upright + radius * flat;
    let before = reach - distance * closing;
    let after = before + closing;
    let sunk = cut * (upright + flat);
    let most = if before < 0. && closing >= core {
        0.
    } else if before <= sunk && closing >= cut {
        sunk
    } else {
        reach - core
    };
    (after > most).then(|| (-before / closing).clamp(0., 1.))
}

impl Hold {
    /// Any collider of the world: noted if it is a sheet, or a cylinder of a
    /// dynamic body, about whose pairs Rapier asks from now on.
    pub fn note(&mut self, world: &mut PhysicsWorld, handle: ColliderHandle) {
        let collider = &mut world.colliders[handle];
        let Some((parent, body)) = collider
            .parent()
            .and_then(|parent| Some((parent, world.bodies.get(parent)?)))
        else {
            return;
        };
        if collider.shape().as_trimesh().is_some() || collider.shape().as_heightfield().is_some() {
            let known = Known::Sheet(self.sheets.len());
            self.colliders.insert(handle, known);
            self.sheets.push(Sheet {
                collider: handle,
                deck: body
                    .is_kinematic()
                    .then(|| (parent, Place::of(body.position()))),
            });
        } else if let Some(&shape) = collider.shape().as_cylinder()
            && body.is_dynamic()
        {
            let (radius, half_height) = (f64::from(shape.radius), f64::from(shape.half_height));
            let local = collider
                .position_wrt_parent()
                .map_or(Vector::ZERO, |pose| pose.translation);
            let index = self.cylinders.len();
            self.colliders.insert(handle, Known::Cylinder(index));
            self.bodies.entry(parent).or_default().push(index);
            self.cylinders.push(Cylinder {
                body: parent,
                collider: handle,
                radius,
                half_height,
                core: radius.min(half_height) / 2.,
                local: local.to_array().map(f64::from),
                rolling: None,
            });
            collider.set_active_hooks(ActiveHooks::FILTER_CONTACT_PAIRS);
        }
    }

    /// Of a body that is about to leave the world, and of its colliders.
    pub fn forget(&mut self, body: RigidBodyHandle, colliders: &[ColliderHandle]) {
        self.bodies.remove(&body);
        for collider in colliders {
            self.colliders.remove(collider);
        }
        // What is left out of the lists keeps its place in them: the numbers are places.
        for sheet in &mut self.sheets {
            if colliders.contains(&sheet.collider) {
                sheet.deck = None;
            }
        }
    }

    /// Before a step: where the cylinders of an awake body leave from.
    pub fn watch(&mut self, world: &PhysicsWorld, body: RigidBodyHandle) {
        let Some(cylinders) = self.bodies.get(&body).filter(|_| !self.sheets.is_empty()) else {
            return;
        };
        let place = Place::of(world.bodies[body].position());
        for &index in cylinders {
            let cylinder = &mut self.cylinders[index];
            if cylinder.rolling.is_none() {
                cylinder.rolling = Some(self.rolling.len());
                self.rolling.push((index, place.carried(cylinder.local)));
            }
        }
    }

    /// The step itself, then the cylinders are held. True when a body was left
    /// behind and the world settled again.
    pub fn step(&mut self, world: &mut PhysicsWorld, fields: &Fields) -> bool {
        if self.rolling.is_empty() && !fields.refuses() {
            world.step();
            return false;
        }
        for (deck, before) in self
            .sheets
            .iter_mut()
            .filter_map(|sheet| sheet.deck.as_mut())
        {
            *before = Place::of(world.bodies[*deck].position());
        }
        let asked = Asked {
            hold: self,
            fields,
            sheets: Mutex::new(vec![Vec::new(); self.rolling.len()]),
        };
        world.step_with_events(&asked, &());
        let sheets = asked.sheets.into_inner().unwrap_or_default();
        let pairs = self
            .rolling
            .iter()
            .zip(sheets)
            .flat_map(|(rolling, sheets)| sheets.into_iter().map(move |sheet| (rolling, sheet)));
        let mut held: BTreeMap<(u32, u32), (f64, RigidBodyHandle, V)> = BTreeMap::new();
        for (&(cylinder, from), sheet) in pairs {
            let (cylinder, sheet) = (&self.cylinders[cylinder], &self.sheets[sheet]);
            let end = *world.colliders[cylinder.collider].position();
            let to = end.translation.to_array().map(f64::from);
            let axis = turned(end.rotation.to_array().map(f64::from), [0., 1., 0.]);
            // From where a deck has carried the point that the cylinder left.
            let start = sheet.deck.map_or(from, |(deck, before)| {
                let [x, y, z, w] = before.turn;
                Place::of(world.bodies[deck].position())
                    .carried(turned([-x, -y, -z, w], minus(from, before.at)))
            });
            let way = minus(to, start);
            if size(way) <= cylinder.core / 2. {
                continue;
            }
            let look = |most| look(world, fields, sheet.collider, start, way, most);
            if let Some(share) = share(cylinder, look, way, axis) {
                let key = cylinder.body.into_raw_parts();
                if held.get(&key).is_none_or(|(least, ..)| share < *least) {
                    held.insert(
                        key,
                        (
                            share,
                            cylinder.body,
                            std::array::from_fn(|k| start[k] + way[k] * share - to[k]),
                        ),
                    );
                }
            }
        }
        for (cylinder, _) in self.rolling.drain(..) {
            self.cylinders[cylinder].rolling = None;
        }
        for (_, body, back) in held.values() {
            let body = &mut world.bodies[*body];
            let at = plus(body.translation().to_array().map(f64::from), *back);
            body.set_translation(vec3(at), false);
        }
        if held.is_empty() {
            return false;
        }
        // Rapier's queries still have them where they would have gone. As the
        // web world settles: two steps of no duration.
        settle(world, 2);
        true
    }
}
/// So many steps of no duration: Rapier's queries find everything where it is.
/// One more when they would find nothing at all: now and then Rapier takes its
/// tree of colliders apart to put it in better order, and gives it back in the
/// second half of a step, which a step of no duration does not have.
pub fn settle(world: &mut PhysicsWorld, steps: usize) {
    let dt = std::mem::replace(&mut world.integration_parameters.dt, 0.);
    for _ in 0..steps {
        world.step();
    }
    let everywhere = Aabb::new(Vector::splat(-1e9), Vector::splat(1e9));
    let found = world
        .query_pipeline()
        .intersect_aabb_conservative(everywhere)
        .next()
        .is_some();
    if !found {
        world.step();
    }
    world.integration_parameters.dt = dt;
}
