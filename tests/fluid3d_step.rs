use core::f64::consts::TAU;
use this_3d::fluid::{FluidError, StepOptions};
use this_3d::fluid3d::{Axis, Fields, Grid, Physics, Slip};

struct State {
    u: Vec<f64>,
    v: Vec<f64>,
    w: Vec<f64>,
    scratch: Vec<f64>,
}

impl State {
    fn new(g: Grid) -> Self {
        Self {
            u: vec![0.; g.u_len()],
            v: vec![0.; g.v_len()],
            w: vec![0.; g.w_len()],
            scratch: vec![0.; g.step_workspace_len()],
        }
    }
    fn advance(
        &mut self,
        g: Grid,
        dt: f64,
        nu: f64,
        acceleration: [f64; 3],
    ) -> Result<u32, FluidError> {
        g.step(
            Fields {
                u: &mut self.u,
                v: &mut self.v,
                w: &mut self.w,
            },
            dt,
            Physics { nu, acceleration },
            &mut self.scratch,
            StepOptions {
                tolerance: 1e-12,
                ..Default::default()
            },
        )
    }
}

fn channel(nx: usize, ny: usize, nz: usize, h: f64, low: Slip, high: Slip) -> Grid {
    Grid::with_boundaries(
        nx,
        ny,
        nz,
        h,
        [Axis::Periodic, Axis::Walls { low, high }, Axis::Periodic],
    )
    .unwrap()
}

#[test]
fn plane_poiseuille_from_rest() {
    // At cell centres the odd wall ghost has an O(h²) offset for a quadratic.
    // The test bounds max absolute error relative to the continuum peak, NOT
    // relative to the numerical peak. Run >10 slow viscous decay times from rest.
    let (nx, ny, nz) = (3, 12, 3);
    let (h, dt, nu, ax) = (0.05, 0.0125, 0.02, 0.05);
    let height = h * ny as f64;
    let peak = ax * height * height / (8. * nu);
    let g = channel(nx, ny, nz, h, Slip::NoSlip, Slip::NoSlip);
    let mut s = State::new(g);
    for _ in 0..1600 {
        s.advance(g, dt, nu, [ax, 0., 0.]).unwrap();
    }
    let mut max_err: f64 = 0.;
    for k in 0..nz {
        for j in 0..ny {
            let y = (j as f64 + 0.5) * h;
            let reference = ax * y * (height - y) / (2. * nu);
            for i in 0..nx {
                max_err = max_err.max((s.u[g.u_index(i, j, k)] - reference).abs());
            }
        }
    }
    let relative = max_err / peak;
    eprintln!(
        "Poiseuille from rest, t=20 s: max error {max_err:e} m/s; max error / analytic peak = {relative:e}"
    );
    assert!(
        relative < 0.01,
        "Poiseuille max error / peak = {relative:e}"
    );
}

#[test]
fn channel_streamwise_impulse_includes_wall_shear() {
    // P_x = rho h³ sum u (unique faces). No end pressure drop: x is periodic.
    // No net advective flux. F_body = rho V a_x; F_walls = -mu A (u_near)/(h/2)
    // at each no-slip wall. Explicit shear is evaluated BEFORE each step.
    let (nx, ny, nz) = (4, 9, 3);
    let (rho, h, dt, nu, ax) = (997., 0.08, 0.025, 0.015, 0.12);
    let g = channel(nx, ny, nz, h, Slip::NoSlip, Slip::NoSlip);
    let mut s = State::new(g);
    let cell_mass = rho * h * h * h;
    let body_force = cell_mass * g.cell_count() as f64 * ax;
    let mut wall_impulse = 0.;
    let mut max_error = 0.0_f64;
    for t in 1..=120 {
        for k in 0..nz {
            for i in 0..nx {
                wall_impulse -= dt
                    * 2.
                    * rho
                    * nu
                    * h
                    * (s.u[g.u_index(i, 0, k)] + s.u[g.u_index(i, ny - 1, k)]);
            }
        }
        s.advance(g, dt, nu, [ax, 0., 0.]).unwrap();
        let mut p = 0.;
        for k in 0..nz {
            for j in 0..ny {
                for i in 0..nx {
                    p += cell_mass * s.u[g.u_index(i, j, k)];
                }
            }
        }
        let residual = p - (t as f64 * dt * body_force + wall_impulse);
        max_error = max_error.max(residual.abs());
    }
    eprintln!(
        "Streamwise impulse from rest: body={:e} N s, walls={wall_impulse:e} N s, worst |delta P - impulse|={max_error:e} kg m/s",
        120. * dt * body_force
    );
    assert!(
        wall_impulse < -0.1 * 120. * dt * body_force,
        "wall stress must matter"
    );
    assert!(
        max_error < 1e-10,
        "streamwise momentum residual {max_error:e} kg m/s"
    );
}

#[test]
fn mass_continuity_over_64_physical_steps() {
    let (nx, ny, nz) = (9, 7, 5);
    let (h, dt, nu, rho) = (0.15, 0.022, 0.006, 1000.);
    let g = channel(nx, ny, nz, h, Slip::NoSlip, Slip::Free);
    let mut s = State::new(g);
    for k in 0..nz {
        for j in 0..ny {
            for i in 0..nx {
                let x = TAU * i as f64 / nx as f64;
                let y = TAU * j as f64 / ny as f64;
                let z = TAU * k as f64 / nz as f64;
                s.u[g.u_index(i, j, k)] = 0.22 * y.cos() + 0.12 * z.sin();
                s.v[g.v_index(i, j, k)] = 0.14 * (y * 0.5).sin() * x.sin();
                s.w[g.w_index(i, j, k)] = 0.15 * x.cos() + 0.05 * y.sin();
            }
        }
    }
    for k in 0..nz {
        for j in 0..ny {
            s.u[g.u_index(nx, j, k)] = s.u[g.u_index(0, j, k)];
        }
    }
    for j in 0..ny {
        for i in 0..nx {
            s.w[g.w_index(i, j, nz)] = s.w[g.w_index(i, j, 0)];
        }
    }
    g.project(
        &mut s.u,
        &mut s.v,
        &mut s.w,
        &mut s.scratch[..g.workspace_len()],
        StepOptions {
            tolerance: 1e-12,
            ..Default::default()
        },
    )
    .unwrap();
    let mut cell_deficit = vec![0.; g.cell_count()];
    let (mut max_rms, mut max_local, mut max_total) = (0.0_f64, 0.0_f64, 0.0_f64);
    for _ in 0..64 {
        // Nonuniform 3-axis velocity, nonzero viscosity, body force, mixed walls.
        // Each predictor must regenerate divergence (not 64 identical projections).
        assert!(s.advance(g, dt, nu, [0.012, 0.003, -0.008]).unwrap() > 0);
        let mut squares = 0.;
        for k in 0..nz {
            for j in 0..ny {
                for i in 0..nx {
                    let net_speed = (s.u[g.u_index(i + 1, j, k)] - s.u[g.u_index(i, j, k)])
                        + (s.v[g.v_index(i, j + 1, k)] - s.v[g.v_index(i, j, k)])
                        + (s.w[g.w_index(i, j, k + 1)] - s.w[g.w_index(i, j, k)]);
                    squares += (net_speed / h).powi(2);
                    // Integrate outgoing mass flux through all six faces (kg).
                    let m = &mut cell_deficit[g.cell_index(i, j, k)];
                    *m += rho * h * h * dt * net_speed;
                    max_local = max_local.max(m.abs());
                }
            }
        }
        max_rms = max_rms.max((squares / g.cell_count() as f64).sqrt());
        max_total = max_total.max(cell_deficit.iter().sum::<f64>().abs());
    }
    eprintln!(
        "64 physical steps: peak RMS divergence={max_rms:e} 1/s, max accumulated cell mass defect={max_local:e} kg, whole-box defect={max_total:e} kg"
    );
    assert!(max_rms < 2e-12, "divergence {max_rms:e}");
    assert!(
        max_local < 2e-11,
        "integrated local defect {max_local:e} kg"
    );
    assert!(max_total < 1e-12, "global defect {max_total:e} kg");
}

#[test]
fn upwind_transports_a_periodic_shear_mode() {
    // v(x,t) transported by constant u<0: translated sine, no physical diffusion.
    // Analytic first Fourier mode after a transit of half a cell at CFL 1/2.
    let (nx, ny, nz) = (32, 3, 4);
    let h = 0.1;
    let g = Grid::new(nx, ny, nz, h).unwrap();
    let mut s = State::new(g);
    s.u.fill(-0.2);
    for k in 0..nz {
        for j in 0..=ny {
            for i in 0..nx {
                s.v[g.v_index(i, j, k)] = 0.01 * (TAU * (i as f64 + 0.5) / nx as f64).sin();
            }
        }
    }
    s.advance(g, 0.25, 0., [0.; 3]).unwrap();
    let mut err = 0.0_f64;
    for i in 0..nx {
        let exact = 0.01 * (TAU * (i as f64 + 1.) / nx as f64).sin();
        err = err.max((s.v[g.v_index(i, 0, 0)] - exact).abs());
    }
    eprintln!("Advected shear, half-cell shift: max error={err:e} m/s (includes upwind damping)");
    assert!(err < 5e-5, "shear transport error {err:e} m/s");
}

#[test]
fn independent_slip_sides_and_rejected_step_is_atomic() {
    for (low, high) in [(Slip::NoSlip, Slip::Free), (Slip::Free, Slip::NoSlip)] {
        let g = channel(3, 5, 4, 0.1, low, high);
        let mut s = State::new(g);
        s.u.fill(0.1);
        s.advance(g, 0.02, 0.01, [0.; 3]).unwrap();
        for (j, wall) in [(0, low), (4, high)] {
            let expected = match wall {
                Slip::Free => 0.1,
                Slip::NoSlip => 0.096,
            };
            assert!((s.u[g.u_index(1, j, 1)] - expected).abs() < 1e-15);
        }
        let saved = (s.u.clone(), s.v.clone(), s.w.clone());
        assert!(matches!(
            s.advance(g, 1., 1., [0.; 3]),
            Err(FluidError::CflExceeded { .. })
        ));
        assert_eq!((s.u, s.v, s.w), saved);
    }
}
