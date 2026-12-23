//! Post-commit narrow-phase occupancy, deliberately independent of the contact graph.
use super::host::{Id, Life};
use super::{Body, Error, Mode, invalid};
use rapier3d::{parry::query::intersection_test, prelude::*};
use serde::Serialize;
use std::collections::BTreeMap;

pub(super) const MAX_SENSORS: usize = 16;
pub(super) const MAX_SENSOR_EVENTS: usize = 65_536;

#[derive(Debug, Serialize)]
pub(super) struct SensorEvent {
    sensor: String,
    body: String,
    kind: &'static str,
}

pub(super) struct Pair {
    sensor: Id,
    target: Id,
    active: bool,
}

impl Pair {
    /// The pairs of the bodies that are there, by ID. Of those of `before`, who
    /// was in goes on being in, and one whose body is gone still tells its exit.
    pub(super) fn compile(bodies: &BTreeMap<Id, Life>, before: Vec<Self>) -> Vec<Self> {
        let masks = |b: &Body| b.collision_groups.unwrap_or([u16::MAX, u16::MAX]);
        let mut pairs: BTreeMap<_, _> = before
            .into_iter()
            .filter(|pair| pair.active)
            .map(|pair| ((pair.sensor.clone(), pair.target.clone()), pair))
            .collect();
        let sensors = || {
            bodies
                .iter()
                .filter(|(_, life)| life.body.sensor == Some(true))
        };
        for (sensor, zone) in sensors() {
            let [membership, filter] = masks(&zone.body);
            let moving = bodies
                .iter()
                .filter(|(_, life)| life.body.mode != Mode::Fixed);
            for (target, life) in moving {
                let [target_membership, target_filter] = masks(&life.body);
                if membership & target_filter != 0 && target_membership & filter != 0 {
                    let pair = (sensor.clone(), target.clone());
                    pairs.entry(pair).or_insert_with(|| Self {
                        sensor: sensor.clone(),
                        target: target.clone(),
                        active: false,
                    });
                }
            }
        }
        pairs.into_values().collect()
    }

    fn overlaps(&self, world: &PhysicsWorld, bodies: &BTreeMap<Id, Life>) -> Result<bool, Error> {
        let (Some(sensor), Some(target)) = (bodies.get(&self.sensor), bodies.get(&self.target))
        else {
            return Ok(false);
        };
        let zone = &world.colliders[world.bodies[sensor.handle].colliders()[0]];
        for &handle in world.bodies[target.handle].colliders() {
            let part = &world.colliders[handle];
            if intersection_test(zone.position(), zone.shape(), part.position(), part.shape())
                .map_err(|_| invalid("Unsupported native sensor shape pair"))?
                .intersecting
            {
                return Ok(true);
            }
        }
        Ok(false)
    }

    pub(super) fn sample(
        &mut self,
        world: &PhysicsWorld,
        bodies: &BTreeMap<Id, Life>,
    ) -> Result<Option<SensorEvent>, Error> {
        let now = self.overlaps(world, bodies)?;
        let changed = self.active != now;
        self.active = now;
        Ok(changed.then(|| SensorEvent {
            sensor: self.sensor.to_string(),
            body: self.target.to_string(),
            kind: if now { "enter" } else { "exit" },
        }))
    }
}
