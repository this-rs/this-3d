//! Original projection witnesses, native finite-mass actuation, real Rapier.
use rapier3d::prelude::*;
use this_3d_native_world::{
    ActorWalker, advance_actor, preview_actor_actuation, preview_actor_contacts,
};
fn setup() -> (PhysicsWorld, ActorWalker) {
    let mut world = PhysicsWorld::new();
    world.insert(
        RigidBodyBuilder::fixed().translation(Vector::new(0., -0.1, 0.)),
        ColliderBuilder::cuboid(4., 0.1, 4.),
    );
    let actor = ActorWalker::insert(&mut world, [0., 0., 0.], 0.35, 0.2);
    (world, actor)
}
fn refresh(w: &mut PhysicsWorld) {
    w.integration_parameters.dt = 0.;
    w.step();
    w.integration_parameters.dt = 1. / 60.;
}
fn body(w: &mut PhysicsWorld, pos: Vector) -> (RigidBodyHandle, ColliderHandle) {
    w.insert(
        RigidBodyBuilder::dynamic().translation(pos),
        ColliderBuilder::cuboid(0.2, 0.45, 0.2).density(1.0),
    )
}
#[test]
fn actual_two_dynamic_bodies_and_projection_identity() {
    let (mut w, a) = setup();
    let (x, xc) = body(&mut w, Vector::new(0.63, 0.45, 0.));
    let (z, zc) = body(&mut w, Vector::new(0., 0.45, 0.63));
    refresh(&mut w);
    let walkers = std::slice::from_ref(&a);
    let asked = [0.2, -9.81 / 3600., 0.2];
    let (motion, trace) = preview_actor_contacts(&w, walkers, 0, asked).unwrap();
    let (candidate, actuation, receipt) =
        preview_actor_actuation(&w, walkers, 0, asked, 70.).unwrap();
    assert_eq!(motion.position, candidate.position);
    assert_eq!(w.bodies[x].linvel(), Vector::ZERO);
    assert_eq!(w.bodies[z].linvel(), Vector::ZERO);
    let ids: std::collections::BTreeSet<_> = actuation
        .iter()
        .map(|j| j.collider.into_raw_parts())
        .collect();
    eprintln!("original selected trace={trace:?}; staged={actuation:?}; receipt={receipt:?}");
    assert!(
        ids.contains(&xc.into_raw_parts()) && ids.contains(&zc.into_raw_parts()),
        "did not exercise two actual dynamic bodies"
    );
    assert!(receipt.total_work <= 1e-7 && receipt.residual <= 1e-8);
    for j in &actuation {
        let original = trace
            .iter()
            .find(|c| {
                c.collider == j.collider
                    && Vector::from_array(c.surface_point.map(|v| v as f32)) == j.point
            })
            .expect("same original point");
        assert!(original.signed_gap <= original.gap_limit);
        assert_eq!(w.colliders[j.collider].parent(), Some(j.body));
    }
    for j in actuation {
        w.bodies[j.body].apply_impulse_at_point(j.impulse, j.point, true);
    }
    let moved = advance_actor(&mut w, walkers, 0, asked).unwrap();
    assert_eq!(moved.position, motion.position);
    w.step();
    assert!(w.bodies[x].linvel().x > 0.);
    assert!(w.bodies[z].linvel().z > 0.);
}
#[test]
fn occluded_dynamic_body_no_actuation_and_resting_or_away() {
    let (mut w, a) = setup();
    let (crate_body, crate_collider) = body(&mut w, Vector::new(0.91, 0.45, 0.));
    let (_, wall) = w.insert(
        RigidBodyBuilder::fixed().translation(Vector::new(0.49, 0.45, 0.)),
        ColliderBuilder::cuboid(0.04, 0.45, 1.),
    );
    refresh(&mut w);
    let walkers = std::slice::from_ref(&a);
    let asked = [0.2, -9.81 / 3600., 0.];
    let (_, trace) = preview_actor_contacts(&w, walkers, 0, asked).unwrap();
    assert!(trace.iter().any(|c| c.collider == wall));
    assert!(!trace.iter().any(|c| c.collider == crate_collider));
    let (_, staged, r) = preview_actor_actuation(&w, walkers, 0, asked, 70.).unwrap();
    assert!(staged.is_empty());
    assert_eq!(r.impulse_l1, 0.);
    for asked in [[0., -9.81 / 3600., 0.], [-0.2, -9.81 / 3600., 0.]] {
        let (_, staged, r) = preview_actor_actuation(&w, walkers, 0, asked, 70.).unwrap();
        assert!(staged.is_empty());
        assert_eq!(r.impulse_l1, 0.);
    }
    assert_eq!(w.bodies[crate_body].linvel(), Vector::ZERO);
}
