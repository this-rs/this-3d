use this_3d::fluid::{FluidError, StepOptions};
use this_3d::fluid3d::{
    Axis, CoupledPhysics, Fields, FixedSphere, Grid, MovingSphere, Physics, Slip, SphereBody,
    SphereImpulse, SphereLoad,
};

const N: usize = 8;
const H: f64 = 0.125;
const DT: f64 = 0.01;
const SPHERE: MovingSphere = MovingSphere {
    center: [0.5; 3],
    radius: 0.25,
    relaxation: 0.04,
    density: 1024.0,
    velocity: [0.0; 3],
    angular_velocity: [0.0; 3],
};

#[derive(Clone, Debug, PartialEq)]
struct Flow([Vec<f64>; 3]);

impl Flow {
    fn uniform(grid: &Grid, v: [f64; 3]) -> Self {
        Self([
            vec![v[0]; grid.u_len()],
            vec![v[1]; grid.v_len()],
            vec![v[2]; grid.w_len()],
        ])
    }

    fn fields(&mut self) -> Fields<'_> {
        let [u, v, w] = &mut self.0;
        Fields { u, v, w }
    }

    /// Independent box-cut diagnostic; only unique MAC faces are summed.
    fn momenta(&self, grid: &Grid, center: [f64; 3]) -> ([f64; 3], [f64; 3]) {
        let (mut p, mut l) = ([0.0; 3], [0.0; 3]);
        let cell_mass = SPHERE.density * H.powi(3);
        for k in 0..N {
            for j in 0..N {
                for i in 0..N {
                    let [px, py, pz] = [
                        cell_mass * self.0[0][grid.u_index(i, j, k)],
                        cell_mass * self.0[1][grid.v_index(i, j, k)],
                        cell_mass * self.0[2][grid.w_index(i, j, k)],
                    ];
                    let [x, y, z] =
                        core::array::from_fn(|a| ([i, j, k][a] as f64 + 0.5) * H - center[a]);
                    p[0] += px;
                    p[1] += py;
                    p[2] += pz;
                    // A face lies half a cell behind x, y or z only along
                    // its own momentum component (which drops out of r×p).
                    l[0] += y * pz - z * py;
                    l[1] += z * px - x * pz;
                    l[2] += x * py - y * px;
                }
            }
        }
        (p, l)
    }
}

fn grid() -> Grid {
    Grid::new(N, N, N, H).unwrap()
}

fn options() -> StepOptions {
    StepOptions {
        tolerance: 1e-11,
        ..Default::default()
    }
}

fn max_error(a: [f64; 3], b: [f64; 3]) -> f64 {
    (0..3).map(|i| (a[i] - b[i]).abs()).fold(0., f64::max)
}

#[test]
fn uniform_comotion_generates_no_reaction_even_as_the_body_moves() {
    let grid = grid();
    let velocity = [0.125, -0.25, 0.0625];
    let mut flow = Flow::uniform(&grid, velocity);
    let mut body = SphereBody {
        sphere: MovingSphere { velocity, ..SPHERE },
        excess_mass: 512.,
    };
    let original = flow.clone();
    let mut scratch = vec![0.; grid.step_workspace_len()];
    for _ in 0..16 {
        let (_, impulse) = grid
            .step_with_sphere_body(
                flow.fields(),
                DT,
                CoupledPhysics::default(),
                &mut body,
                &mut scratch,
                options(),
            )
            .unwrap();
        assert_eq!(impulse, SphereImpulse::default());
        assert_eq!(flow, original);
    }
    assert_eq!(body.sphere.velocity, velocity);
    assert_eq!(body.sphere.angular_velocity, [0.; 3]);
    assert!(max_error(body.sphere.center, velocity.map(|v| 0.5 + 16. * DT * v)) < 1e-14);
}

#[test]
fn pure_spin_is_axial_and_transfers_opposite_angular_impulse() {
    let grid = grid();
    let mut scratch = vec![0.; grid.step_workspace_len()];
    let mut witness = |sign: f64| {
        let mut flow = Flow::uniform(&grid, [0.; 3]);
        let (_, impulse) = grid
            .step_with_moving_sphere(
                flow.fields(),
                DT,
                Physics::default(),
                MovingSphere {
                    angular_velocity: [0., 0., sign * 2.],
                    ..SPHERE
                },
                &mut scratch,
                options(),
            )
            .unwrap();
        let (p, l) = flow.momenta(&grid, SPHERE.center);
        let angular_error = max_error(l, impulse.angular.map(|x| -x));
        eprintln!("Spin reciprocal angular residual {angular_error:e} kg m²/s");
        assert!(angular_error < 1e-12);
        assert!(max_error(p, [0.; 3]) < 1e-12);
        assert!(max_error(impulse.linear, [0.; 3]) < 1e-12);
        assert!(impulse.angular[0].abs() < 1e-12 && impulse.angular[1].abs() < 1e-12);
        assert!(sign * impulse.angular[2] < -0.01);
        impulse.angular[2]
    };
    assert!((witness(1.) + witness(-1.)).abs() < 1e-12);
}

#[test]
fn freely_spinning_body_slows_and_does_not_create_energy() {
    let grid = grid();
    let mut scratch = vec![0.; grid.step_workspace_len()];
    let mut flow = Flow::uniform(&grid, [0.; 3]);
    let omega = 2.;
    let mut body = SphereBody {
        sphere: MovingSphere {
            angular_velocity: [0., 0., omega],
            ..SPHERE
        },
        excess_mass: 512.,
    };
    let inertia = 0.4 * body.excess_mass * SPHERE.radius.powi(2);
    let (_, impulse) = grid
        .step_with_sphere_body(
            flow.fields(),
            DT,
            CoupledPhysics::default(),
            &mut body,
            &mut scratch,
            options(),
        )
        .unwrap();
    assert!(body.sphere.angular_velocity[2] > 0. && body.sphere.angular_velocity[2] < omega);
    let (_, fluid_l) = flow.momenta(&grid, SPHERE.center);
    let total_error = max_error(
        core::array::from_fn(|a| fluid_l[a] + inertia * body.sphere.angular_velocity[a]),
        [0., 0., inertia * omega],
    );
    assert!(total_error < 1e-12);
    assert!(max_error(impulse.linear, [0.; 3]) < 1e-12);
    let mut fluid_energy = 0.;
    for k in 0..N {
        for j in 0..N {
            for i in 0..N {
                fluid_energy += flow.0[0][grid.u_index(i, j, k)].powi(2)
                    + flow.0[1][grid.v_index(i, j, k)].powi(2)
                    + flow.0[2][grid.w_index(i, j, k)].powi(2);
            }
        }
    }
    let fluid_energy = 0.5 * SPHERE.density * H.powi(3) * fluid_energy;
    let total_energy = fluid_energy
        + 0.5
            * inertia
            * body
                .sphere
                .angular_velocity
                .iter()
                .map(|x| x * x)
                .sum::<f64>();
    let initial_energy = 0.5 * inertia * omega * omega;
    eprintln!(
        "Free spin total angular residual {total_error:e} kg m²/s; energy ratio {:.8}",
        total_energy / initial_energy
    );
    assert!(fluid_energy > 0. && total_energy < initial_energy);
}

#[test]
fn old_stationary_path_has_the_same_velocities_and_reaction() {
    let grid = grid();
    let mut moving = Flow::uniform(&grid, [0.3, -0.2, 0.1]);
    let mut fixed = moving.clone();
    let mut scratch = vec![0.; grid.step_workspace_len()];
    let (a, force) = grid
        .step_with_fixed_sphere(
            fixed.fields(),
            DT,
            Physics::default(),
            FixedSphere {
                center: SPHERE.center,
                radius: SPHERE.radius,
                relaxation: SPHERE.relaxation,
                density: SPHERE.density,
            },
            &mut scratch,
            options(),
        )
        .unwrap();
    let (b, impulse) = grid
        .step_with_moving_sphere(
            moving.fields(),
            DT,
            Physics::default(),
            SPHERE,
            &mut scratch,
            options(),
        )
        .unwrap();
    assert_eq!(a, b);
    assert!(max_error(impulse.linear, force.map(|f| f * DT)) < 1e-13);
    assert!(max_error(impulse.angular, [0.; 3]) < 1e-13);
    for (a, b) in fixed.0.iter().flatten().zip(moving.0.iter().flatten()) {
        assert!((a - b).abs() < 1e-14);
    }
}

#[test]
fn moving_loaded_body_balances_total_momentum_and_local_spin_impulse() {
    let grid = grid();
    let mut scratch = vec![0.; grid.step_workspace_len()];
    let mut flow = Flow::uniform(&grid, [0.; 3]);
    let mut body = SphereBody {
        sphere: MovingSphere {
            velocity: [0.04, -0.02, 0.06],
            angular_velocity: [0.08, -0.09, 0.1],
            ..SPHERE
        },
        excess_mass: 512.,
    };
    let physics = CoupledPhysics {
        fluid: Physics {
            nu: 0.01,
            acceleration: [0.003, -0.005, 0.007],
        },
        solid: SphereLoad {
            force: [1., 2., -3.],
            torque: [0.4, -0.5, 0.6],
        },
    };
    let inertia = 0.4 * body.excess_mass * SPHERE.radius.powi(2);
    let initial_p = body.sphere.velocity.map(|x| x * body.excess_mass);
    let fluid_mass = SPHERE.density * (N as f64 * H).powi(3);
    let mut peak_p: f64 = 0.;
    let mut peak_l: f64 = 0.;
    for t in 1..=32 {
        let previous = body;
        let (_, impulse) = grid
            .step_with_sphere_body(
                flow.fields(),
                DT,
                physics,
                &mut body,
                &mut scratch,
                options(),
            )
            .unwrap();
        let (fluid_p, _) = flow.momenta(&grid, SPHERE.center);
        peak_p = peak_p.max(max_error(
            core::array::from_fn(|a| fluid_p[a] + body.excess_mass * body.sphere.velocity[a]),
            core::array::from_fn(|a| {
                initial_p[a]
                    + t as f64
                        * DT
                        * (fluid_mass * physics.fluid.acceleration[a] + physics.solid.force[a])
            }),
        ));
        peak_l = peak_l.max(max_error(
            core::array::from_fn(|a| {
                inertia * (body.sphere.angular_velocity[a] - previous.sphere.angular_velocity[a])
            }),
            core::array::from_fn(|a| impulse.angular[a] + DT * physics.solid.torque[a]),
        ));
        assert!(
            max_error(
                body.sphere.center,
                core::array::from_fn(|a| {
                    previous.sphere.center[a] + DT * body.sphere.velocity[a]
                })
            ) < 1e-14
        );
        assert!(grid.divergence_rms(&flow.0[0], &flow.0[1], &flow.0[2]) <= options().tolerance);
    }
    eprintln!(
        "32-step moving-mask linear residual {peak_p:e} kg m/s; spin residual {peak_l:e} kg m²/s"
    );
    assert!(peak_p < 1e-11);
    assert!(peak_l < 1e-13);
    assert!(max_error(body.sphere.center, SPHERE.center) > 0.01);
}

#[test]
fn invalid_loads_geometry_stiffness_and_projection_leave_state_unchanged() {
    let grid = grid();
    let mut flow = Flow::uniform(&grid, [0.1, -0.2, 0.3]);
    let original_flow = flow.clone();
    let mut scratch = vec![0.; grid.step_workspace_len()];
    let body = SphereBody {
        sphere: SPHERE,
        excess_mass: 512.,
    };
    let check = |grid: Grid, dt, body: SphereBody, physics, options, expected| {
        let mut next = body;
        let mut flow = original_flow.clone();
        let mut scratch = vec![0.; grid.step_workspace_len()];
        let error = grid
            .step_with_sphere_body(flow.fields(), dt, physics, &mut next, &mut scratch, options)
            .unwrap_err();
        assert_eq!(error, expected);
        assert_eq!(flow, original_flow);
        assert_eq!(next, body);
    };
    check(
        grid,
        0.,
        body,
        CoupledPhysics::default(),
        options(),
        FluidError::InvalidTimeStep,
    );
    check(
        grid,
        DT,
        SphereBody {
            excess_mass: 0.,
            ..body
        },
        CoupledPhysics::default(),
        options(),
        FluidError::InvalidInput("sphere excess mass or inertia"),
    );
    check(
        grid,
        DT,
        SphereBody {
            excess_mass: 0.1,
            ..body
        },
        CoupledPhysics::default(),
        options(),
        FluidError::InvalidInput("unstable explicit sphere exchange"),
    );
    check(
        grid,
        DT,
        body,
        CoupledPhysics {
            solid: SphereLoad {
                force: [f64::INFINITY; 3],
                ..Default::default()
            },
            ..Default::default()
        },
        options(),
        FluidError::InvalidInput("sphere load"),
    );
    check(
        grid,
        DT,
        SphereBody {
            sphere: MovingSphere {
                center: [SPHERE.radius + 0.001, 0.5, 0.5],
                velocity: [-1., 0., 0.],
                ..SPHERE
            },
            ..body
        },
        CoupledPhysics::default(),
        options(),
        FluidError::InvalidInput("new sphere pose touches or crosses box boundary"),
    );
    check(
        grid,
        DT,
        SphereBody {
            sphere: MovingSphere {
                velocity: [10., 0., 0.],
                ..SPHERE
            },
            ..body
        },
        CoupledPhysics::default(),
        options(),
        FluidError::InvalidInput("sphere displacement exceeds half a cell"),
    );
    check(
        grid,
        DT,
        SphereBody {
            sphere: MovingSphere {
                radius: H * 0.5,
                ..SPHERE
            },
            ..body
        },
        CoupledPhysics::default(),
        options(),
        FluidError::InvalidInput("moving sphere"),
    );
    let walls = Grid::with_boundaries(
        N,
        N,
        N,
        H,
        [
            Axis::Periodic,
            Axis::Periodic,
            Axis::Walls {
                low: Slip::NoSlip,
                high: Slip::NoSlip,
            },
        ],
    )
    .unwrap();
    check(
        walls,
        DT,
        body,
        CoupledPhysics::default(),
        options(),
        FluidError::InvalidInput("moving sphere"),
    );

    let mut next = body;
    let error = grid
        .step_with_sphere_body(
            flow.fields(),
            DT,
            CoupledPhysics::default(),
            &mut next,
            &mut scratch,
            StepOptions {
                max_iterations: 1,
                ..options()
            },
        )
        .unwrap_err();
    assert!(matches!(error, FluidError::NotConverged { .. }));
    assert_eq!(flow, original_flow);
    assert_eq!(next, body);
}
