use rapier3d::prelude::*;
use this_3d_native_world::{ActorWalker, actor_is_supported, advance_actor};

#[test]
fn host_controls_the_only_physics_tick_and_bad_requests_do_not_move() {
    let mut world = PhysicsWorld::new();
    world.insert(
        RigidBodyBuilder::fixed().translation(Vector::new(0., -0.1, 0.)),
        ColliderBuilder::cuboid(2., 0.1, 2.),
    );
    let actor = ActorWalker::insert(&mut world, [0., 0., 0.], 0.35, 0.2);
    let handles = std::slice::from_ref(&actor);
    world.integration_parameters.dt = 0.;
    world.step();
    world.integration_parameters.dt = 1. / 60.;
    assert!(actor_is_supported(&world, handles, 0).unwrap());
    let before = world.bodies[actor.body].position().translation;
    let pending = world.bodies[actor.body].next_position().translation;
    for (index, d) in [
        (1, [0., 0., 0.]),
        (0, [f64::NAN, 0., 0.]),
        (0, [100., 0., 0.]),
    ] {
        assert!(advance_actor(&mut world, handles, index, d).is_err());
        assert_eq!(world.bodies[actor.body].position().translation, before);
        assert_eq!(
            world.bodies[actor.body].next_position().translation,
            pending
        );
    }
    let result = advance_actor(&mut world, handles, 0, [0.025, -0.01, 0.]).unwrap();
    assert!(result.grounded);
    assert_eq!(world.bodies[actor.body].position().translation, before);
    let next = world.bodies[actor.body].next_position().translation;
    assert!((next.x - before.x - 0.025).abs() < 0.0001);
    world.step();
    assert_eq!(world.bodies[actor.body].position().translation, next);
    world.remove_body(actor.body);
    assert!(advance_actor(&mut world, handles, 0, [0., 0., 0.]).is_err());
}

#[test]
fn malformed_actor_admission_does_not_change_physics() {
    let mut world = PhysicsWorld::new();
    let (body, collider) = world.insert(
        RigidBodyBuilder::kinematic_position_based(),
        ColliderBuilder::capsule_x(0.2, 0.35),
    );
    let malformed = ActorWalker {
        body,
        collider,
        height: 0.57,
        radius: 0.35,
    };
    let before = *world.bodies[body].next_position();
    assert!(actor_is_supported(&world, std::slice::from_ref(&malformed), 0).is_err());
    assert!(advance_actor(&mut world, &[malformed], 0, [0.01, 0., 0.]).is_err());
    assert_eq!(*world.bodies[body].next_position(), before);
    let valid = ActorWalker::insert(&mut world, [0., 1., 0.], 0.35, 0.2);
    let valid_body = valid.body;
    let before = *world.bodies[valid_body].next_position();
    let duplicate = ActorWalker {
        body: valid.body,
        collider: valid.collider,
        height: valid.height,
        radius: valid.radius,
    };
    assert!(advance_actor(&mut world, &[duplicate, valid], 0, [0.01, 0., 0.]).is_err());
    assert_eq!(*world.bodies[valid_body].next_position(), before);
    let actor = ActorWalker::insert(&mut world, [2., 1., 0.], 0.35, 0.2);
    let pending = *world.bodies[actor.body].next_position();
    world.integration_parameters.dt = 1. / 30.;
    assert!(advance_actor(&mut world, std::slice::from_ref(&actor), 0, [0.01, 0., 0.]).is_err());
    assert_eq!(*world.bodies[actor.body].next_position(), pending);
}
