use this_3d::fluid::{FluidError, StepOptions};
use this_3d::fluid3d::{
    CoupledPhysics, Fields, FixedSphere, Grid, MovingSphere, Physics, SphereBody, SphereImpulse,
    SphereLoad,
};

const H: f64 = 0.125;
const R: f64 = 0.25;
const DT: f64 = 0.03125;

#[derive(Clone, Debug)]
struct Flow([Vec<f64>; 3]);

impl Flow {
    fn uniform(grid: &Grid, velocity: [f64; 3]) -> Self {
        Self([
            vec![velocity[0]; grid.u_len()],
            vec![velocity[1]; grid.v_len()],
            vec![velocity[2]; grid.w_len()],
        ])
    }

    fn fields(&mut self) -> Fields<'_> {
        let [u, v, w] = &mut self.0;
        Fields { u, v, w }
    }

    fn bits(&self) -> Vec<u64> {
        self.0.iter().flatten().map(|x| x.to_bits()).collect()
    }
}

fn sphere(center: [f64; 3]) -> MovingSphere {
    MovingSphere {
        center,
        radius: R,
        relaxation: DT,
        density: 1.0,
        velocity: [0.0; 3],
        angular_velocity: [0.0; 3],
    }
}

fn fixed(sphere: MovingSphere) -> FixedSphere {
    FixedSphere {
        center: sphere.center,
        radius: sphere.radius,
        relaxation: sphere.relaxation,
        density: sphere.density,
    }
}

// Every API must reject initial tangency, even if a body would move inward.
// The cubic case is the reviewer's exact binary fixture. The rectangular
// case catches accidental use of nx for the y/z upper boundary.
fn initial_boundary_cases(api: usize) {
    let mut accepted = Vec::new();
    for dims in [[8; 3], [8, 10, 12]] {
        let grid = Grid::new(dims[0], dims[1], dims[2], H).unwrap();
        let mut scratch = vec![0.0; grid.step_workspace_len()];
        for axis in 0..3 {
            for high in [false, true] {
                for overlap in [0.0, H / 16.0] {
                    let mut center = [0.4375; 3];
                    center[axis] = if high {
                        dims[axis] as f64 * H - R + overlap
                    } else {
                        R - overlap
                    };
                    let s = sphere(center);
                    let mut velocity = [0.0; 3];
                    velocity[axis] = 1.0;
                    let mut flow = Flow::uniform(&grid, velocity);
                    let before = flow.bits();
                    let mut body = SphereBody {
                        sphere: s,
                        excess_mass: 512.0,
                    };
                    let original_body = body;
                    let result = match api {
                        0 => grid
                            .step_with_fixed_sphere(
                                flow.fields(),
                                DT,
                                Physics::default(),
                                fixed(s),
                                &mut scratch,
                                StepOptions::default(),
                            )
                            .map(|(_, f)| f.map(|x| x * DT)),
                        1 => grid
                            .step_with_moving_sphere(
                                flow.fields(),
                                DT,
                                Physics::default(),
                                s,
                                &mut scratch,
                                StepOptions::default(),
                            )
                            .map(|(_, p)| p.linear),
                        _ => grid
                            .step_with_sphere_body(
                                flow.fields(),
                                DT,
                                CoupledPhysics::default(),
                                &mut body,
                                &mut scratch,
                                StepOptions::default(),
                            )
                            .map(|(_, p)| p.linear),
                    };
                    match result {
                        Ok(p) => {
                            // For this uniform predictor dt=eta, rho=1:
                            // each active normal face contributes h^3/2.
                            let faces = p[axis] / (H.powi(3) * 0.5);
                            eprintln!(
                                "api={api} dims={dims:?} axis={axis} high={high} overlap={overlap} accepted normal faces={faces}"
                            );
                            accepted.push((dims, axis, high, overlap));
                        }
                        Err(error) => {
                            assert_eq!(
                                error,
                                FluidError::InvalidInput(if api == 0 {
                                    "fixed sphere"
                                } else {
                                    "moving sphere"
                                })
                            );
                            assert_eq!(flow.bits(), before);
                            assert_eq!(body, original_body);
                        }
                    }
                }
            }
        }
    }
    assert!(
        accepted.is_empty(),
        "boundary geometry accepted: {accepted:?}"
    );
}

#[test]
fn fixed_sphere_rejects_tangency_and_crossing_on_every_boundary() {
    initial_boundary_cases(0);
}

#[test]
fn prescribed_sphere_rejects_tangency_and_crossing_on_every_boundary() {
    initial_boundary_cases(1);
}

#[test]
fn dynamic_sphere_rejects_initial_tangency_and_crossing_on_every_boundary() {
    initial_boundary_cases(2);
}

#[test]
fn dynamic_next_pose_touching_or_crossing_is_atomic_but_interior_motion_is_valid() {
    let dims = [8, 10, 12];
    let grid = Grid::new(dims[0], dims[1], dims[2], H).unwrap();
    let mut scratch = vec![0.0; grid.step_workspace_len()];
    for axis in 0..3 {
        for high in [false, true] {
            for gap in [H / 8.0, H / 16.0, H / 4.0] {
                let mut s = sphere([0.4375; 3]);
                s.center[axis] = if high {
                    dims[axis] as f64 * H - R - gap
                } else {
                    R + gap
                };
                s.velocity[axis] = if high { 0.5 } else { -0.5 };
                let mut body = SphereBody {
                    sphere: s,
                    excess_mass: 512.0,
                };
                let original_body = body;
                // Exact co-motion => zero penalty, exact shift of h/8.
                let mut flow = Flow::uniform(&grid, s.velocity);
                let original_flow = flow.bits();
                let result = grid.step_with_sphere_body(
                    flow.fields(),
                    DT,
                    CoupledPhysics::default(),
                    &mut body,
                    &mut scratch,
                    StepOptions::default(),
                );
                if gap <= H / 8.0 {
                    assert_eq!(
                        result,
                        Err(FluidError::InvalidInput(
                            "new sphere pose touches or crosses box boundary"
                        )),
                        "axis={axis} high={high} gap={gap}"
                    );
                    assert_eq!(body, original_body);
                } else {
                    assert_eq!(result.unwrap().1, SphereImpulse::default());
                    assert_eq!(
                        body.sphere.center[axis],
                        s.center[axis] + DT * s.velocity[axis]
                    );
                }
                assert_eq!(flow.bits(), original_flow);
            }
        }
    }
}

#[test]
fn strictly_interior_spheres_keep_symmetric_reaction_and_fixed_path_compatibility() {
    let grid = Grid::new(8, 8, 8, H).unwrap();
    let mut scratch = vec![0.0; grid.step_workspace_len()];
    for axis in 0..3 {
        let mut normal_impulses = Vec::new();
        for high in [false, true] {
            let mut s = sphere([0.4375; 3]);
            s.center[axis] = if high {
                1.0 - R - H / 16.0
            } else {
                R + H / 16.0
            };
            let mut velocity = [0.0; 3];
            velocity[axis] = 1.0;
            let mut fixed_flow = Flow::uniform(&grid, velocity);
            let mut moving_flow = fixed_flow.clone();
            let (_, force) = grid
                .step_with_fixed_sphere(
                    fixed_flow.fields(),
                    DT,
                    Physics::default(),
                    fixed(s),
                    &mut scratch,
                    StepOptions::default(),
                )
                .unwrap();
            let (_, impulse) = grid
                .step_with_moving_sphere(
                    moving_flow.fields(),
                    DT,
                    Physics::default(),
                    s,
                    &mut scratch,
                    StepOptions::default(),
                )
                .unwrap();
            assert_eq!(force.map(|x| x * DT), impulse.linear);
            assert_eq!(fixed_flow.bits(), moving_flow.bits());
            assert!(impulse.linear[axis] > 0.0);
            normal_impulses.push(impulse.linear[axis]);
        }
        assert_eq!(normal_impulses[0], normal_impulses[1]);
    }
}

#[test]
fn next_pose_rejection_discards_nonzero_predictor_and_external_body_load() {
    let grid = Grid::new(8, 8, 8, H).unwrap();
    let mut scratch = vec![0.0; grid.step_workspace_len()];
    for axis in 0..3 {
        for high in [false, true] {
            let mut s = sphere([0.4375; 3]);
            s.center[axis] = if high { 1.0 - R - H / 8.0 } else { R + H / 8.0 };
            let mut body = SphereBody {
                sphere: s,
                excess_mass: 512.0,
            };
            let original_body = body;
            let mut flow = Flow::uniform(&grid, [0.0; 3]);
            let original_flow = flow.bits();
            // Both predictors become +/-0.5 m/s, giving zero penalty and an
            // exactly tangent next pose. The speculative fluid and body HAVE
            // changed: a late rejection must discard both, not just the pose.
            let mut acceleration = [0.0; 3];
            acceleration[axis] = if high { 0.5 / DT } else { -0.5 / DT };
            let result = grid.step_with_sphere_body(
                flow.fields(),
                DT,
                CoupledPhysics {
                    fluid: Physics {
                        acceleration,
                        ..Default::default()
                    },
                    solid: SphereLoad {
                        force: acceleration.map(|a| a * body.excess_mass),
                        ..Default::default()
                    },
                },
                &mut body,
                &mut scratch,
                StepOptions::default(),
            );
            assert_eq!(
                result,
                Err(FluidError::InvalidInput(
                    "new sphere pose touches or crosses box boundary"
                ))
            );
            assert_eq!(body, original_body);
            assert_eq!(flow.bits(), original_flow);
        }
    }
}
