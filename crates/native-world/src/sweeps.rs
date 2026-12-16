//! Scheduled current-pose swept sphere witnesses against authored colliders.
use super::{Body, Error, Mode, Shape, invalid, present_value, valid_id, vec3, within};
use rapier3d::{
    parry::query::{ShapeCastOptions, cast_shapes, intersection_test},
    prelude::*,
};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};

const MAX_SAMPLES: usize = 64;
const LIMIT: f64 = 10_000.;

#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub(super) struct SweepSpec {
    id: String,
    tick: u32,
    center: [f64; 3],
    radius: f64,
    direction: [f64; 3],
    max_distance: f64,
    #[serde(default, deserialize_with = "present_value")]
    mode: Option<Mode>,
    #[serde(default)]
    exclude_body_ids: Vec<String>,
}

#[derive(Debug, Serialize)]
pub(super) struct SweepSample {
    id: String,
    tick: u32,
    hit: Option<SweepHit>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct SweepHit {
    id: String,
    mode: Mode,
    part: usize,
    tick: u32,
    distance: f64,
    center: [f64; 3],
    initial_overlap: bool,
    normal: Option<[f64; 3]>,
}

fn norm(v: [f64; 3]) -> f64 {
    v[0].hypot(v[1]).hypot(v[2])
}

pub(super) fn schedule<'a>(
    specs: &'a [SweepSpec],
    ticks: u32,
    authored: &BTreeMap<&str, &Body>,
) -> Result<BTreeMap<u32, Vec<&'a SweepSpec>>, Error> {
    if specs.len() > MAX_SAMPLES {
        return Err(invalid("Native sphere sweep query budget exceeded (64)"));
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
            || !within(spec.direction, -LIMIT, LIMIT)
            || norm(spec.direction) < 1e-9
            || !within([spec.max_distance], 1e-6, LIMIT)
            || exclusions.len() > 256
            || exclusions.len() != spec.exclude_body_ids.len()
            || !exclusions.iter().all(|id| authored.contains_key(id))
        {
            return Err(invalid(format!(
                "Invalid or duplicate native sphere sweep: {}",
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

// Keep the generic solver for the cylindrical side, seam, and near-zero policy.
fn capsule_cap_hit(
    spec: &SweepSpec,
    unit: [f64; 3],
    collider: &Collider,
    distance: f64,
    radius: f64,
    half_height: f64,
) -> Option<(f64, [f64; 3])> {
    const EPSILON: f64 = 1e-5;
    if distance <= EPSILON {
        return None;
    }
    let capsule = collider.shape().as_capsule()?;
    let y = Vector::Y * half_height as f32;
    if capsule.segment.a != -y || capsule.segment.b != y || capsule.radius != radius as f32 {
        return None;
    }
    let h = f64::from(y.y);
    let raw = collider
        .position()
        .transform_vector(Vector::Y)
        .to_array()
        .map(f64::from);
    let axis = raw.map(|v| v / norm(raw));
    let translation = collider.position().translation.to_array().map(f64::from);
    let dot = |a: [f64; 3], b: [f64; 3]| a.into_iter().zip(b).map(|(x, y)| x * y).sum::<f64>();
    let local = std::array::from_fn(|i| spec.center[i] - translation[i]);
    let station = dot(local, axis) + distance * dot(unit, axis);
    if station.abs() <= h + EPSILON {
        return None;
    }
    let sign = station.signum();
    let offset = std::array::from_fn(|i| local[i] - sign * h * axis[i]);
    let middle = -dot(offset, unit);
    let closest = std::array::from_fn(|i| offset[i] + middle * unit[i]);
    let r = f64::from(spec.radius as f32) + f64::from(capsule.radius);
    let discr = r * r - dot(closest, closest);
    if discr <= EPSILON * EPSILON {
        return None;
    }
    let exact = middle - discr.sqrt();
    if exact <= EPSILON || exact > spec.max_distance {
        return None;
    }
    let radial = std::array::from_fn(|i| offset[i] + exact * unit[i]);
    (sign * dot(radial, axis) > EPSILON).then(|| (exact, radial.map(|v| v / r)))
}

impl SweepSpec {
    pub(super) fn sample(
        &self,
        world: &PhysicsWorld,
        handles: &BTreeMap<&str, RigidBodyHandle>,
        authored: &BTreeMap<&str, &Body>,
    ) -> Result<SweepSample, Error> {
        let sphere = Ball::new(self.radius as f32);
        let pose = rapier3d::math::Pose::from_translation(vec3(self.center));
        let length = norm(self.direction);
        let unit = self.direction.map(|v| v / length);
        let velocity = vec3(unit);
        let options = ShapeCastOptions::with_max_time_of_impact(self.max_distance as f32);
        let excluded: BTreeSet<_> = self.exclude_body_ids.iter().map(String::as_str).collect();
        let mut sample = SweepSample {
            id: self.id.clone(),
            tick: self.tick,
            hit: None,
        };
        let mut nearest_cap = None;
        let mut runner_up = f64::INFINITY;
        for (&id, &handle) in handles {
            let body = authored[id];
            if body.sensor == Some(true)
                || excluded.contains(id)
                || self.mode.is_some_and(|mode| mode != body.mode)
            {
                continue;
            }
            for (part, &collider_handle) in world.bodies[handle].colliders().iter().enumerate() {
                let col = &world.colliders[collider_handle];
                if intersection_test(&pose, &sphere, col.position(), col.shape())
                    .map_err(|_| invalid("Unsupported native sweep initial shape pair"))?
                    .intersecting
                {
                    sample.hit = Some(SweepHit {
                        id: id.into(),
                        mode: body.mode,
                        part,
                        tick: self.tick,
                        distance: 0.,
                        center: self.center,
                        initial_overlap: true,
                        normal: None,
                    });
                    return Ok(sample);
                }
                // A zero-distance *cast* still loses to a later genuine overlap.
                if sample.hit.as_ref().is_some_and(|h| h.distance == 0.) {
                    continue;
                }
                let Some(hit) = cast_shapes(
                    &pose,
                    velocity,
                    &sphere,
                    col.position(),
                    Vector::ZERO,
                    col.shape(),
                    options,
                )
                .map_err(|_| invalid("Unsupported native sphere sweep shape pair"))?
                else {
                    continue;
                };
                let distance = f64::from(hit.time_of_impact);
                if !within([distance], 0., self.max_distance) {
                    continue;
                }
                // normal1 is local to the moving, identity-oriented sphere.
                let outward = hit.normal1.to_array().map(f64::from);
                let length = norm(outward);
                if !length.is_finite() || length == 0. {
                    continue;
                }
                let normal = outward.map(|v| if v == 0. { 0. } else { -v / length });
                if let Some(current) = &sample.hit {
                    if distance >= current.distance {
                        runner_up = runner_up.min(distance);
                        continue;
                    }
                    runner_up = runner_up.min(current.distance);
                }
                nearest_cap = if let Shape::Capsule {
                    radius,
                    half_height,
                } = body.shape
                {
                    capsule_cap_hit(self, unit, col, distance, radius, half_height)
                } else {
                    None
                };
                sample.hit = Some(SweepHit {
                    id: id.into(),
                    mode: body.mode,
                    part,
                    tick: self.tick,
                    distance,
                    center: std::array::from_fn(|i| self.center[i] + unit[i] * distance),
                    initial_overlap: false,
                    normal: Some(normal),
                });
            }
        }
        if let (Some(hit), Some((distance, normal))) = (&mut sample.hit, nearest_cap)
            && hit.distance < runner_up
            && distance < runner_up
        {
            hit.distance = distance;
            hit.normal = Some(normal);
            hit.center = std::array::from_fn(|i| self.center[i] + unit[i] * distance);
        }
        Ok(sample)
    }
}
