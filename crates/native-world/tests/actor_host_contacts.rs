//! Separate native host contact receipt qualification. No Game source edits.
use rapier3d::{
    control::{CharacterCollision, CharacterLength, KinematicCharacterController},
    parry::query::ShapeCastOptions,
    prelude::*,
};
use this_3d_native_world::{
    ActorContact, ActorWalker, ContactKind, advance_actor, preview_actor_contacts,
};
fn v(p: [f64; 3]) -> Vector {
    Vector::from_array(p.map(|x| x as f32))
}

/// Validate a real selected contact against the same collider at the actual
/// shared path's pose. This is a geometric witness ONLY, never a second
/// character movement. Return real Rapier hit data, no synthetic subshape ID.
fn collision(
    world: &PhysicsWorld,
    walker: &ActorWalker,
    c: &ActorContact,
    start: [f64; 3],
) -> Option<CharacterCollision> {
    let shape = world.colliders.get(walker.collider)?.shape();
    let pose = Pose::from_translation(v(c.position));
    let normal = v(c.normal);
    let precision =
        (1e-5f64).max(3e-7 * c.position.iter().map(|x| x.abs()).fold(1.0, f64::max)) as f32;
    let gap = if c.kind == ContactKind::Support {
        0.02
    } else {
        0.01
    };
    let select = |h: ColliderHandle, _: &Collider| h == c.collider;
    let query = world.broad_phase.as_query_pipeline(
        world.narrow_phase.query_dispatcher(),
        &world.bodies,
        &world.colliders,
        QueryFilter::new().exclude_sensors().predicate(&select),
    );
    let (handle, hit) = query.cast_shape(
        &pose,
        -normal,
        shape,
        ShapeCastOptions {
            target_distance: gap + precision,
            stop_at_penetration: false,
            max_time_of_impact: precision,
            compute_impact_geometry_on_penetration: true,
        },
    )?;
    if handle != c.collider || hit.normal1.dot(normal) < 0.999 {
        return None;
    }
    Some(CharacterCollision {
        handle,
        character_pos: pose,
        translation_applied: v(std::array::from_fn(|i| c.position[i] - start[i])),
        translation_remaining: v(c.translation_remaining),
        hit,
    })
}

#[test]
fn shared_contact_is_read_only_same_motion_and_can_feed_real_rapier_impulse() {
    let mut world = PhysicsWorld::new();
    world.insert(
        RigidBodyBuilder::fixed().translation(Vector::new(0.0, -0.1, 0.0)),
        ColliderBuilder::cuboid(2.0, 0.1, 2.0),
    );
    // Tall dynamic body cannot be treated as a low stair.
    let (box_body, box_contact) = world.insert(
        RigidBodyBuilder::dynamic().translation(Vector::new(0.63, 0.45, 0.0)),
        ColliderBuilder::cuboid(0.2, 0.45, 0.2).density(1.0),
    );
    let actor = ActorWalker::insert(&mut world, [0.0, 0.0, 0.0], 0.35, 0.2);
    world.integration_parameters.dt = 0.0;
    world.step();
    world.integration_parameters.dt = 1.0 / 60.0;
    let walkers = std::slice::from_ref(&actor);
    let pending = *world.bodies[actor.body].next_position();
    let start = world.bodies[actor.body]
        .translation()
        .to_array()
        .map(f64::from);
    let box_velocity = world.bodies[box_body].linvel();
    let asked = [0.1, -9.81 / 3600.0, 0.0];
    let (motion, contacts) = preview_actor_contacts(&world, walkers, 0, asked).unwrap();
    assert_eq!(*world.bodies[actor.body].next_position(), pending);
    assert_eq!(world.bodies[box_body].linvel(), box_velocity);
    let push = contacts
        .iter()
        .find(|c| c.collider == box_contact)
        .expect("actual shared collision");
    assert!(push.normal[0] < -0.99 && push.translation_remaining[0] > 0.0);
    // Exact world shape-cast witness for THIS hit, not a legacy second mover.
    let hit = collision(&world, &actor, push, start)
        .expect("actual solver contact reproduced by geometric probe");
    let committed = advance_actor(&mut world, walkers, 0, asked).unwrap();
    assert_eq!(motion.position, committed.position);
    let shape = world.colliders[actor.collider].shared_shape().clone();
    let mut query = world.broad_phase.as_query_pipeline_mut(
        world.narrow_phase.query_dispatcher(),
        &mut world.bodies,
        &mut world.colliders,
        QueryFilter::new()
            .exclude_sensors()
            .exclude_collider(actor.collider)
            .exclude_rigid_body(actor.body),
    );
    let controller = KinematicCharacterController {
        offset: CharacterLength::Absolute(0.01),
        ..Default::default()
    };
    controller.solve_character_collision_impulses(
        1.0 / 60.0,
        &mut query,
        &*shape,
        70.0,
        std::iter::once(&hit),
    );
    assert!(world.bodies[box_body].linvel().x > box_velocity.x);
    assert_eq!(world.bodies[actor.body].position().translation, v(start));
    // The host still owns exactly one step after its full transaction.
    world.step();
    assert_eq!(
        world.bodies[actor.body].position().translation,
        v(motion.position)
    );
}
