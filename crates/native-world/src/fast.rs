//! Predictive contacts for fast dynamic bodies: the rule of the web world
//! (`#sweep` in `web/src/physics.js`, measured in
//! `docs/physics-velocity-limit.md`), statement for statement.
//!
//! Rapier's continuous detection never sweeps two bodies that both have CCD
//! enabled against each other, and every dynamic body here has it. A body that
//! travels more than a quarter of its thinnest dimension in a step is given a
//! soft-CCD prediction instead. The web world also recomputes the bounds of a
//! body whose velocity the host writes; this reader takes no such write.
//! `again` says that a step of no duration has just left every bound unswept.
use super::fields::Fields;
use super::hold::Hold;
use rapier3d::prelude::*;

const STEP: f64 = 1.0 / 60.0;
/// How far a fast body is swept ahead: a step at the velocity limit is 6.67 m.
pub const SWEEP_DISTANCE: f32 = 7.0;

fn thin(shape: &dyn Shape) -> f32 {
    match shape.as_typed_shape() {
        TypedShape::Ball(ball) => ball.radius,
        TypedShape::Cuboid(cuboid) => cuboid.half_extents.min_element(),
        TypedShape::Capsule(capsule) => capsule.radius.min(capsule.half_height()),
        TypedShape::Cylinder(cylinder) => cylinder.radius.min(cylinder.half_height),
        _ => f32::INFINITY,
    }
}

pub fn sweep(world: &mut PhysicsWorld, handle: RigidBodyHandle, again: bool) {
    let Some(body) = world.bodies.get(handle) else {
        return;
    };
    if !body.is_dynamic() {
        return;
    }
    let thin = body
        .colliders()
        .iter()
        .filter_map(|part| world.colliders.get(*part))
        .map(|collider| thin(collider.shape()))
        .fold(f32::INFINITY, f32::min);
    if thin == f32::INFINITY {
        return;
    }
    let v = body.linvel();
    let (x, y, z) = (f64::from(v.x), f64::from(v.y), f64::from(v.z));
    let fast = (x * x + y * y + z * z).sqrt() * STEP > f64::from(thin) / 2.0;
    let on = body.soft_ccd_prediction() > 0.0;
    if fast == on && !(fast && again) {
        return;
    }
    if fast != on {
        world.bodies[handle].set_soft_ccd_prediction(if fast { SWEEP_DISTANCE } else { 0.0 });
    }
    if fast {
        // Rapier sweeps the bounds of a body along the velocity it had at the
        // end of its last step. One that has just become fast has them
        // recomputed now: rewriting the place of a collider on its body does
        // it, and the place itself does not change.
        for &part in world.bodies[handle].colliders() {
            let Some(collider) = world.colliders.get_mut(part) else {
                continue;
            };
            let Some(place) = collider.position_wrt_parent().map(|pose| pose.translation) else {
                continue;
            };
            collider.set_translation_wrt_parent(place);
        }
    }
}

/// Before a step: the bodies added since the last one, which are not yet
/// among the awake ones, then every awake body.
pub fn sweep_all(
    world: &mut PhysicsWorld,
    hold: &mut Hold,
    fields: &mut Fields,
    fresh: &mut Vec<RigidBodyHandle>,
    again: bool,
) {
    // Keep scratch capacity for the next tick and preserve visitation order.
    fresh.extend(world.islands.active_bodies());
    fields.start();
    for handle in fresh.drain(..) {
        // One added since the last step may be gone already.
        if world.bodies.get(handle).is_none() {
            continue;
        }
        sweep(world, handle, again);
        fields.watch(world, handle);
        hold.watch(world, handle);
    }
}
