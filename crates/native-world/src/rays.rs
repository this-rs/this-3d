//! Optional checkpoint-free ray witnesses against the committed authored colliders.
use super::{Body, Error, Mode, invalid, present_value, valid_id, vec3, within};
use rapier3d::{parry::query::Ray, prelude::*};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};

const MAX_RAYS: usize = 64;
const LIMIT: f64 = 10_000.;

#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub(super) struct RaySpec {
    id: String,
    tick: u32,
    origin: [f64; 3],
    direction: [f64; 3],
    max_distance: f64,
    #[serde(default, deserialize_with = "present_value")]
    mode: Option<Mode>,
    #[serde(default)]
    exclude_body_ids: Vec<String>,
}

#[derive(Debug, Serialize)]
pub(super) struct RaySample {
    id: String,
    tick: u32,
    hit: Option<RayHit>,
}

#[derive(Debug, Serialize)]
struct RayHit {
    id: String,
    tick: u32,
    distance: f64,
    position: [f64; 3],
    normal: [f64; 3],
}

fn norm(v: [f64; 3]) -> f64 {
    v[0].hypot(v[1]).hypot(v[2])
}

pub(super) fn schedule<'a>(
    specs: &'a [RaySpec],
    ticks: u32,
    authored: &BTreeMap<&str, &Body>,
) -> Result<BTreeMap<u32, Vec<&'a RaySpec>>, Error> {
    if specs.len() > MAX_RAYS {
        return Err(invalid("Native ray query budget exceeded (64)"));
    }
    let mut ids = BTreeSet::new();
    let mut scheduled = BTreeMap::<_, Vec<_>>::new();
    for spec in specs {
        let excluded: BTreeSet<_> = spec.exclude_body_ids.iter().map(String::as_str).collect();
        if spec.tick > ticks
            || !valid_id(&spec.id)
            || !ids.insert(spec.id.as_str())
            || !within(spec.origin, -LIMIT, LIMIT)
            || !within(spec.direction, -LIMIT, LIMIT)
            || !within([spec.max_distance], 1e-6, LIMIT)
            || norm(spec.direction) < 1e-9
            || spec.exclude_body_ids.len() > 256
            || excluded.len() != spec.exclude_body_ids.len()
            || !excluded.iter().all(|id| authored.contains_key(id))
        {
            return Err(invalid(format!(
                "Invalid or duplicate native ray: {}",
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

impl RaySpec {
    pub(super) fn sample(
        &self,
        world: &PhysicsWorld,
        handles: &BTreeMap<&str, RigidBodyHandle>,
        authored: &BTreeMap<&str, &Body>,
    ) -> RaySample {
        let length = norm(self.direction);
        let unit = self.direction.map(|v| v / length);
        let ray = Ray::new(vec3(self.origin), vec3(unit));
        let mut nearest: Option<RayHit> = None;
        let excluded: BTreeSet<_> = self.exclude_body_ids.iter().map(String::as_str).collect();
        // The authored handle map is lexical. Rapier's colliders() preserve
        // authored part order while the body lives. Exact distance ties keep
        // the first eligible hit; no broad phase or contact-group filtering is used.
        for (&id, &handle) in handles {
            if excluded.contains(id)
                || self
                    .mode
                    .as_ref()
                    .is_some_and(|mode| *mode != authored[id].mode)
            {
                continue;
            }
            for &part in world.bodies[handle].colliders() {
                let collider = &world.colliders[part];
                if collider.is_sensor() {
                    continue;
                }
                let Some(hit) = collider.shape().cast_ray_and_get_normal(
                    collider.position(),
                    &ray,
                    self.max_distance as f32,
                    false,
                ) else {
                    continue;
                };
                let distance = f64::from(hit.time_of_impact);
                if !within([distance], 0., self.max_distance)
                    || nearest
                        .as_ref()
                        .is_some_and(|best| distance >= best.distance)
                {
                    continue;
                }
                let normal = hit.normal.to_array().map(f64::from);
                let length = norm(normal);
                if !length.is_finite() || length == 0. {
                    continue;
                }
                let dot: f64 = normal.iter().zip(unit).map(|(a, b)| a * b).sum();
                let sign = if dot > 0. { -1. } else { 1. };
                nearest = Some(RayHit {
                    id: id.into(),
                    tick: self.tick,
                    distance,
                    position: std::array::from_fn(|i| self.origin[i] + distance * unit[i]),
                    normal: normal.map(|v| if v == 0. { 0. } else { sign * v / length }),
                });
            }
        }
        RaySample {
            id: self.id.clone(),
            tick: self.tick,
            hit: nearest,
        }
    }
}
