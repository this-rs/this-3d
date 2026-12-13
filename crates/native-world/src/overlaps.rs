//! Scheduled sphere-volume witnesses against committed authored colliders.
use super::{Body, Error, Mode, invalid, present_value, valid_id, vec3, within};
use rapier3d::{parry::query::intersection_test, prelude::*};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};

const MAX_SAMPLES: usize = 64;
const MAX_HITS: usize = 256;
const LIMIT: f64 = 10_000.;

fn default_hits() -> usize {
    32
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub(super) struct OverlapSpec {
    id: String,
    tick: u32,
    center: [f64; 3],
    radius: f64,
    #[serde(default, deserialize_with = "present_value")]
    mode: Option<Mode>,
    #[serde(default)]
    exclude_body_ids: Vec<String>,
    #[serde(default = "default_hits")]
    max_hits: usize,
}

#[derive(Debug, Serialize)]
pub(super) struct OverlapSample {
    id: String,
    tick: u32,
    hits: Vec<OverlapHit>,
    truncated: bool,
}

#[derive(Debug, Serialize)]
struct OverlapHit {
    id: String,
    mode: Mode,
    parts: Vec<usize>,
}

pub(super) fn schedule<'a>(
    specs: &'a [OverlapSpec],
    ticks: u32,
    authored: &BTreeMap<&str, &Body>,
) -> Result<BTreeMap<u32, Vec<&'a OverlapSpec>>, Error> {
    if specs.len() > MAX_SAMPLES {
        return Err(invalid("Native sphere overlap query budget exceeded (64)"));
    }
    let mut ids = BTreeSet::new();
    let mut scheduled = BTreeMap::<_, Vec<_>>::new();
    for spec in specs {
        let exclusions: BTreeSet<_> = spec.exclude_body_ids.iter().map(String::as_str).collect();
        if spec.tick > ticks
            || !valid_id(&spec.id)
            || !ids.insert(spec.id.as_str())
            || !within(spec.center, -LIMIT, LIMIT)
            || !within([spec.radius], 0.001, LIMIT)
            || !(1..=MAX_HITS).contains(&spec.max_hits)
            || spec.exclude_body_ids.len() > MAX_HITS
            || exclusions.len() != spec.exclude_body_ids.len()
            || !exclusions.iter().all(|id| authored.contains_key(id))
        {
            return Err(invalid(format!(
                "Invalid or duplicate native sphere overlap: {}",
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

impl OverlapSpec {
    pub(super) fn sample(
        &self,
        world: &PhysicsWorld,
        handles: &BTreeMap<&str, RigidBodyHandle>,
        authored: &BTreeMap<&str, &Body>,
    ) -> Result<OverlapSample, Error> {
        let sphere = Ball::new(self.radius as f32);
        let pose = rapier3d::math::Pose::from_translation(vec3(self.center));
        let excluded: BTreeSet<_> = self.exclude_body_ids.iter().map(String::as_str).collect();
        let mut sample = OverlapSample {
            id: self.id.clone(),
            tick: self.tick,
            hits: Vec::new(),
            truncated: false,
        };
        // Native authored boxes already use solid cuboids (including large
        // fixed/kinematic ones). Ignore the implicit floor and all sensors.
        for (&id, &handle) in handles {
            let body = authored[id];
            if body.sensor == Some(true)
                || excluded.contains(id)
                || self.mode.is_some_and(|mode| mode != body.mode)
            {
                continue;
            }
            let mut parts = Vec::new();
            for (i, &part) in world.bodies[handle].colliders().iter().enumerate() {
                let collider = &world.colliders[part];
                if !intersection_test(&pose, &sphere, collider.position(), collider.shape())
                    .map_err(|_| invalid("Unsupported native sphere overlap shape pair"))?
                    .intersecting
                {
                    continue;
                }
                if sample.hits.len() == self.max_hits {
                    sample.truncated = true;
                    return Ok(sample);
                }
                parts.push(i);
            }
            if !parts.is_empty() {
                sample.hits.push(OverlapHit {
                    id: id.into(),
                    mode: body.mode,
                    parts,
                });
            }
        }
        Ok(sample)
    }
}
