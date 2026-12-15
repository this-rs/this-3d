//! Native measurement witness. These rigid fixtures do not infer contact area
//! or pressure from a solver manifold, and do not model living tissue.
use rapier3d::prelude::*;

struct Sample {
    impulse: Vector,
    delta_momentum: Vector,
    mass: f32,
    duration: f32,
    intersection: bool,
}

fn sample(dt: f32, direction: f32, speed: f32, force: f32, sensor: bool, reverse: bool) -> Sample {
    let mut world = PhysicsWorld::new();
    world.gravity = Vector::ZERO;
    world.integration_parameters.dt = dt;
    let plate = RigidBodyBuilder::fixed().translation(Vector::new(direction * 0.4, 1.0, 0.0));
    let plate_shape = ColliderBuilder::cuboid(0.001, 0.3, 0.4)
        .sensor(sensor)
        .friction(0.0);
    let start = if force == 0.0 { 0.24 } else { 0.349 };
    let probe = RigidBodyBuilder::dynamic()
        .translation(Vector::new(direction * start, 1.0, 0.0))
        .linvel(Vector::new(direction * speed, 0.0, 0.0))
        .can_sleep(false)
        .ccd_enabled(!sensor);
    let sphere = ColliderBuilder::ball(0.05).density(1000.0).friction(0.0);
    let ((body, probe), (_, plate)) = if reverse {
        let p = world.insert(probe, sphere);
        (p, world.insert(plate, plate_shape))
    } else {
        let p = world.insert(plate, plate_shape);
        (world.insert(probe, sphere), p)
    };
    if force != 0.0 {
        world.bodies[body].add_force(Vector::new(direction * force, 0.0, 0.0), true);
        for _ in 0..(1.0 / dt).round() as usize {
            world.step();
        }
    }
    let before = world.bodies[body].linvel();
    let mass = world.bodies[body].mass();
    let steps = ((if force == 0.0 { 0.3 } else { 1.0 }) / dt).round() as usize;
    let mut impulse = Vector::ZERO;
    let mut intersection = false;
    for _ in 0..steps {
        world.step();
        if let Some(pair) = world.contact_pair(probe, plate) {
            let orientation = if pair.collider1 == probe { -1.0 } else { 1.0 };
            impulse += pair.total_impulse() * orientation;
        }
        intersection |= world.intersection_pair(probe, plate) == Some(true);
    }
    Sample {
        impulse,
        delta_momentum: (world.bodies[body].linvel() - before) * mass,
        mass,
        duration: steps as f32 * dt,
        intersection,
    }
}

fn close(got: Vector, expected: Vector, tolerance: f32) {
    assert!(
        (got - expected).length() < tolerance,
        "{got:?} != {expected:?} (tolerance {tolerance})"
    );
}

#[test]
fn signed_native_contact_closes_momentum_for_both_insert_orders() {
    for dt in [1.0 / 60.0, 1.0 / 120.0] {
        for direction in [-1.0, 1.0] {
            for reverse in [false, true] {
                for speed in [2.0, 4.0, 8.0] {
                    let s = sample(dt, direction, speed, 0.0, false, reverse);
                    let sphere_mass =
                        1000.0 * (4.0 / 3.0) * std::f32::consts::PI * 0.05_f32.powi(3);
                    assert!((s.mass - sphere_mass).abs() < 1e-6);
                    close(
                        s.impulse,
                        Vector::new(-direction * speed * sphere_mass, 0.0, 0.0),
                        2e-5,
                    );
                    close(s.impulse, s.delta_momentum, 2e-5);
                }
            }
        }
    }
}

#[test]
fn sensor_overlap_is_not_force_and_mean_force_is_not_a_per_tick_impulse() {
    let sensor = sample(1.0 / 60.0, 1.0, 4.0, 0.0, true, false);
    assert!(sensor.intersection);
    assert_eq!(sensor.impulse, Vector::ZERO);
    assert_eq!(sensor.delta_momentum, Vector::ZERO);
    for dt in [1.0 / 60.0, 1.0 / 120.0] {
        let s = sample(dt, 1.0, 0.0, 1.2, false, false);
        close(s.impulse / s.duration, Vector::new(-1.2, 0.0, 0.0), 2e-5);
        close(
            s.impulse + Vector::new(1.2 * s.duration, 0.0, 0.0),
            s.delta_momentum,
            2e-5,
        );
    }
}
