//! Post-commit narrow-phase occupancy, deliberately independent of the contact graph.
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

pub(super) struct Pair<'a> {
    sensor: &'a str,
    target: &'a str,
    active: bool,
}

impl<'a> Pair<'a> {
    pub(super) fn compile(bodies: &'a [Body]) -> Vec<Self> {
        if !bodies.iter().any(|b| b.sensor == Some(true)) {
            return Vec::new();
        }
        let mut ordered: Vec<_> = bodies.iter().collect();
        ordered.sort_unstable_by_key(|b| b.id.as_str());
        let masks = |b: &Body| b.collision_groups.unwrap_or([u16::MAX, u16::MAX]);
        let mut pairs = Vec::new();
        for sensor in ordered.iter().filter(|b| b.sensor == Some(true)) {
            let [membership, filter] = masks(sensor);
            for target in ordered.iter().filter(|b| b.mode != Mode::Fixed) {
                let [target_membership, target_filter] = masks(target);
                if membership & target_filter != 0 && target_membership & filter != 0 {
                    pairs.push(Self {
                        sensor: sensor.id.as_str(),
                        target: target.id.as_str(),
                        active: false,
                    });
                }
            }
        }
        pairs
    }

    fn overlaps(
        &self,
        world: &PhysicsWorld,
        handles: &BTreeMap<&str, RigidBodyHandle>,
    ) -> Result<bool, Error> {
        let (Some(sensor), Some(target)) = (handles.get(self.sensor), handles.get(self.target))
        else {
            return Ok(false);
        };
        let zone = &world.colliders[world.bodies[*sensor].colliders()[0]];
        for &handle in world.bodies[*target].colliders() {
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
        handles: &BTreeMap<&str, RigidBodyHandle>,
    ) -> Result<Option<SensorEvent>, Error> {
        let now = self.overlaps(world, handles)?;
        let changed = self.active != now;
        self.active = now;
        Ok(changed.then(|| SensorEvent {
            sensor: self.sensor.into(),
            body: self.target.into(),
            kind: if now { "enter" } else { "exit" },
        }))
    }
}
