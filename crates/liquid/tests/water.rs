//! Independent physical checks for the native Saint-Venant solvers.
use this_3d_liquid::water::{Friction, Grid, Impulses, Outlet, Side, State, Water};

fn rest(h: Vec<f64>) -> State {
    State {
        h,
        x: vec![],
        z: vec![],
    }
}

fn near(value: f64, expected: f64, tolerance: f64) {
    assert!(
        (value - expected).abs() <= tolerance,
        "{value} vs {expected} ± {tolerance}"
    );
}

#[test]
fn a_level_lake_stays_at_rest_across_steps_and_dry_islands() {
    for order in [1, 2] {
        for mut grid in [Grid::reach(9, 0.2), Grid::new(9, 7, 0.2, 0.3)] {
            grid.order = order;
            grid.reflect = true;
            grid.allow_dry = true;
            grid.bed = (0..grid.nx * grid.nz)
                .map(|i| (7 * i % 11) as f64 / 8.)
                .collect();
            let h: Vec<_> = grid.bed.iter().map(|b| (1. - b).max(0.)).collect();
            assert!(h.contains(&0.));
            let mut water = Water::new(grid, rest(h.clone())).unwrap();
            for _ in 0..20 {
                water.advance(0.05, &[]).unwrap();
            }
            let state = water.state();
            for (&actual, expected) in state.h.iter().zip(h) {
                near(actual, expected, 1e-14);
            }
            for &q in state.x.iter().chain(&state.z) {
                near(q, 0., 1e-13);
            }
        }
    }
}

#[test]
fn a_dry_dam_break_converges_to_ritters_rarefaction() {
    // At t = 0.25 neither end of the fan has reached a wall.
    let error = |order, n: usize| {
        let dx = 10. / n as f64;
        let mut grid = Grid::reach(n, dx);
        grid.order = order;
        grid.allow_dry = true;
        grid.reflect = true;
        let h = (0..n).map(|i| if i < n / 2 { 1. } else { 0. }).collect();
        let g = grid.gravity;
        let mut water = Water::new(grid, rest(h)).unwrap();
        for _ in 0..10 {
            water.advance(0.025, &[]).unwrap();
        }
        let h = &water.state().h;
        near(dx * h.iter().sum::<f64>(), 5., 1e-12);
        let c = g.sqrt();
        let mut gap = 0.;
        for (i, &depth) in h.iter().enumerate() {
            assert!(depth >= 0.);
            let xi = ((i as f64 + 0.5) * dx - 5.) / 0.25;
            let exact = if xi < -c {
                1.
            } else if xi < 2. * c {
                (2. * c - xi).powi(2) / (9. * g)
            } else {
                0.
            };
            gap += dx * (depth - exact).abs();
        }
        gap
    };
    for (order, limit) in [(1, 0.06), (2, 0.008)] {
        let (coarse, fine) = (error(order, 120), error(order, 480));
        assert!(
            fine < 0.6 * coarse && fine < limit,
            "order {order}: {coarse} → {fine}"
        );
    }
}

#[test]
fn subthreshold_water_keeps_its_volume_and_accounts_for_the_stopped_momentum() {
    let mut grid = Grid::new(4, 3, 0.25, 0.5);
    grid.order = 2;
    grid.allow_dry = true;
    grid.pull = [0.1, -0.2];
    let mut water = Water::new(grid, rest(vec![1e-11; 12])).unwrap();
    let initial = water.state().clone();
    let forces = water.advance(0.1, &[]).unwrap();
    assert_eq!(water.state(), &initial);
    let volume = 12. * 1e-11 * 0.25 * 0.5;
    for k in 0..2 {
        let impulse = water.grid().pull[k] * volume * 0.1;
        near(forces.pull[k], impulse, 1e-27);
        near(forces.film[k], -impulse, 1e-27);
    }
}

fn outlet(side: Side, coefficient: f64) -> Outlet {
    Outlet {
        side,
        index: 0,
        crest: 2.15,
        coefficient,
    }
}

#[test]
fn two_spillways_on_one_corner_share_the_water_but_have_their_own_widths() {
    let (dx, dz, dt) = (0.2, 0.3, 0.004);
    for order in [1, 2] {
        let mut grid = Grid::new(5, 4, dx, dz);
        grid.gravity = 9.;
        grid.bed = vec![2.; 20];
        grid.reflect = true;
        grid.allow_dry = true;
        grid.order = order;
        grid.outlets = vec![outlet(Side::MinusZ, 0.5), outlet(Side::MinusX, 0.75)];
        let mut water = Water::new(grid, rest(vec![0.6; 20])).unwrap();
        let receipt = water.advance(dt, &[]).unwrap();
        assert_eq!(receipt.substeps, 1);
        // Critical depth is two thirds of the head. Heun averages the initial
        // flow and the flow after both faces drain the same corner cell.
        let rate = |head: f64| (2. * head / 3.) * (6. * head).sqrt();
        let first = rate(0.45);
        let loss = dt * first * (0.75 * dz + 0.5 * dx) / (dx * dz);
        let flow = if order == 1 {
            first
        } else {
            (first + rate(0.45 - loss)) / 2.
        };
        let volumes = water.outlet_volumes();
        near(volumes[0], 0.75 * dz * dt * flow, 1e-16);
        near(volumes[1], 0.5 * dx * dt * flow, 1e-16);
        near(
            dx * dz * water.state().h.iter().sum::<f64>() + volumes.iter().sum::<f64>(),
            12. * dx * dz,
            1e-14,
        );

        let mut control = water.clone();
        let error = water.advance(60., &[(0, 0.003)]).unwrap_err();
        assert!(error.to_string().contains("CFL substep budget"));
        assert_eq!(water.time(), control.time());
        assert_eq!(water.state(), control.state());
        assert_eq!(water.outlet_volumes(), control.outlet_volumes());
        assert_eq!(
            water.advance(dt, &[]).unwrap(),
            control.advance(dt, &[]).unwrap()
        );
        assert_eq!(water.state(), control.state());
    }
}

#[test]
fn the_integrated_momentum_change_equals_the_external_impulses() {
    let area = 0.2 * 0.3;
    let integral = |q: &[f64]| area * q.iter().sum::<f64>();
    for order in [1, 2] {
        let mut grid = Grid::new(7, 5, 0.2, 0.3);
        grid.bed = (0..35).map(|i| 2. + (i % 6) as f64 / 50.).collect();
        grid.reflect = true;
        grid.allow_dry = true;
        grid.order = order;
        grid.outlets = vec![outlet(Side::MinusX, 0.7), outlet(Side::PlusZ, 0.6)];
        if order == 2 {
            grid.friction = Some(Friction::Manning(vec![0.025]));
            grid.pull = [0.1, -0.05];
        }
        let mut water = Water::new(
            grid,
            State {
                h: vec![0.5; 35],
                x: vec![0.08; 35],
                z: vec![-0.05; 35],
            },
        )
        .unwrap();
        let initial = integral(&water.state().h);
        for _ in 0..10 {
            let before = [integral(&water.state().x), integral(&water.state().z)];
            let b = water.advance(0.03, &[(10, -0.001), (14, 0.001)]).unwrap();
            let state = water.state();
            let after = [integral(&state.x), integral(&state.z)];
            for k in 0..2 {
                let external =
                    b.walls[k] + b.bed[k] + b.film[k] + b.friction[k] + b.pull[k] + b.exchange[k];
                near(after[k] - before[k], external, 1e-14);
            }
            near(
                integral(&state.h) + water.outlet_volumes().iter().sum::<f64>(),
                initial,
                1e-14,
            );
        }
        assert!(water.outlet_volumes().iter().all(|v| *v > 0.));
    }
}

#[test]
fn a_uniform_stream_slows_by_its_drag_law() {
    let (h, u, g) = (0.4_f64, 0.7_f64, 9.81);
    // u' = -a u² for the two turbulent laws, u' = -3νu/h² for laminar flow.
    let speed = |a: f64| u / (1. + a * u);
    for (law, expected, tol) in [
        (Friction::Darcy(vec![0.08]), speed(0.08 / (8. * h)), 1e-13),
        (
            Friction::Manning(vec![0.03]),
            speed(g * 0.03 * 0.03 / h.powf(4. / 3.)),
            1e-13,
        ),
        (
            Friction::Laminar(vec![0.16]),
            u * (-3. * 0.16 / (h * h)).exp(),
            5e-6,
        ),
    ] {
        let mut grid = Grid::reach(4, 1.);
        grid.order = 2;
        grid.friction = Some(law);
        let mut water = Water::new(
            grid,
            State {
                h: vec![h; 4],
                x: vec![-h * u; 4],
                z: vec![],
            },
        )
        .unwrap();
        for _ in 0..100 {
            water.advance(0.01, &[]).unwrap();
        }
        assert_eq!(water.state().h, &[h; 4]);
        for &q in &water.state().x {
            near(q / h, -expected, tol);
        }
    }
}

#[test]
fn a_refused_exchange_rolls_back_the_impulse_that_preceded_it() {
    for order in [1, 2] {
        let mut grid = Grid::reach(8, 0.25);
        grid.order = order;
        let mut water = Water::new(grid, rest(vec![0.5; 8])).unwrap();
        let push = Impulses {
            at_time: 0.,
            density: 1000.,
            cells: &[(2, 3.)],
        };
        let before = water.state().clone();
        assert!(
            water
                .advance_with_impulses(0.01, &[(3, -0.2)], push)
                .is_err()
        );
        assert_eq!(water.state(), &before);
        assert_eq!(water.time(), 0.);
        water.advance_with_impulses(0.01, &[], push).unwrap();
        near(
            water.state().x.iter().sum::<f64>() * 0.25 * 1000.,
            3.,
            1e-13,
        );
        assert!(water.advance_with_impulses(0.01, &[], push).is_err());
    }
}

#[test]
fn invalid_grids_and_states_are_refused_before_stepping() {
    let grid = Grid::new(3, 3, 1., 1.);
    for invalid in [
        Grid::new(256, 65, 1., 1.),
        Grid::reach(4097, 1.),
        Grid::new(3, 3, f64::NAN, 1.),
        Grid {
            gravity: 0.,
            ..grid.clone()
        },
        Grid {
            order: 2,
            friction: Some(Friction::Darcy(vec![0.1; 8])),
            ..grid.clone()
        },
        Grid {
            reflect: true,
            allow_dry: true,
            outlets: vec![outlet(Side::PlusX, 1.); 2],
            ..grid.clone()
        },
    ] {
        let state = rest(vec![1.; invalid.nx * invalid.nz]);
        assert!(Water::new(invalid, state).is_err());
    }
    let too_fast = State {
        h: vec![1.; 9],
        x: vec![800.; 9],
        z: vec![800.; 9],
    };
    assert!(Water::new(grid.clone(), too_fast).is_err());
    assert!(Water::new(grid.clone(), rest(vec![0.; 9])).is_err());
    let dry = Grid {
        allow_dry: true,
        ..grid
    };
    assert!(
        Water::new(
            dry.clone(),
            State {
                h: vec![0.; 9],
                x: vec![1e-12; 9],
                z: vec![]
            }
        )
        .is_err()
    );
    assert!(Water::new(dry, rest(vec![0.; 9])).is_ok());
}

#[test]
fn a_rising_floor_does_work_without_injecting_water() {
    use this_3d_liquid::water::BedMotion;
    let mut grid = Grid::reach(16, 0.125);
    grid.reflect = true;
    grid.motion = Some(BedMotion {
        offsets: vec![0.125; 16],
        duration: 0.25,
        density: Some(1000.),
    });
    let mut water = Water::new(grid, rest(vec![1.; 16])).unwrap();
    let load = 1000. * 9.81 * 2.;
    water.advance(0.125, &[]).unwrap();
    let mid = water.hydrostatics().unwrap();
    near(mid.total_downward_load, load, 1e-10);
    near(mid.work_on_water, 0.0625 * load, 1e-10);
    assert!(water.advance(60., &[]).is_err());
    assert_eq!(water.hydrostatics().unwrap(), mid);
    assert_eq!(water.bed_elevation(), vec![0.0625; 16]);
    water.advance(0.25, &[]).unwrap();
    let end = water.hydrostatics().unwrap();
    near(end.actuated_downward_load, load, 1e-10);
    near(end.work_on_water, 0.125 * load, 1e-10);
    near(end.energy_residual, 0., 1e-10);
    assert_eq!(water.state().h, vec![1.; 16]);
    assert_eq!(water.state().x, vec![0.; 16]);
}
