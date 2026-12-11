use this_3d::fluid::{FluidError, StepOptions};
use this_3d::fluid3d::{Axis, Fields, FluxOptions, Grid, Physics, Slip};

fn volume(c: &[f64], h: f64) -> f64 {
    let (mut sum, mut compensation) = (0.0, 0.0);
    for &value in c {
        let adjusted = value - compensation;
        let next = sum + adjusted;
        compensation = (next - sum) - adjusted;
        sum = next;
    }
    sum * h.powi(3)
}

fn options(max_velocity_correction: f64) -> FluxOptions {
    FluxOptions {
        step: StepOptions::default(),
        max_velocity_correction,
    }
}

fn field_bits(f: &[Vec<f64>; 3], c: &[f64]) -> Vec<u64> {
    f.iter()
        .flat_map(|x| x.iter())
        .chain(c)
        .map(|x| x.to_bits())
        .collect()
}

fn witness() -> (Grid, [Vec<f64>; 3], Vec<f64>) {
    let (nx, ny, nz) = (13, 11, 9);
    let grid = Grid::new(nx, ny, nz, 0.04).unwrap();
    let mut u = vec![0.0; grid.u_len()];
    let mut v = vec![0.0; grid.v_len()];
    let mut w = vec![0.0; grid.w_len()];
    for k in 0..nz {
        for j in 0..ny {
            for i in 0..=nx {
                let i = i % nx;
                u[grid.u_index(i, j, k)] = 0.02 + 0.011 * ((7 * i + 3 * j + 5 * k) as f64).sin();
            }
        }
    }
    for k in 0..nz {
        for j in 0..=ny {
            for i in 0..nx {
                let j = j % ny;
                v[grid.v_index(i, j, k)] = 0.018 * ((11 * i + 5 * j + 3 * k) as f64).cos();
            }
        }
    }
    for k in 0..=nz {
        for j in 0..ny {
            for i in 0..nx {
                let k = k % nz;
                w[grid.w_index(i, j, k)] = 0.009 * ((7 * i + 2 * j + 6 * k) as f64).sin();
            }
        }
    }
    for k in 0..nz {
        for j in 0..ny {
            u[grid.u_index(nx, j, k)] = u[grid.u_index(0, j, k)];
        }
    }
    for k in 0..nz {
        for i in 0..nx {
            v[grid.v_index(i, ny, k)] = v[grid.v_index(i, 0, k)];
        }
    }
    for j in 0..ny {
        for i in 0..nx {
            w[grid.w_index(i, j, nz)] = w[grid.w_index(i, j, 0)];
        }
    }
    let c = (0..grid.cell_count())
        .map(|q| if q % 2 == 0 { 0.28 } else { 0.72 })
        .collect();
    (grid, [u, v, w], c)
}

#[test]
fn baseline_projected_faces_are_rejected_by_f1() {
    let (g, mut f, mut c) = witness();
    let [u, v, w] = &mut f;
    let iterations = g
        .step(
            Fields { u, v, w },
            0.01,
            Physics {
                nu: 0.0004,
                acceleration: [0.02, 0.0, 0.0],
            },
            &mut vec![0.0; g.step_workspace_len()],
            StepOptions::default(),
        )
        .unwrap();
    let before = c.clone();
    let err = g
        .advect_fraction(
            &mut c,
            f.each_ref().map(Vec::as_slice),
            0.01,
            1.0,
            &mut vec![0.0; g.cell_count()],
        )
        .unwrap_err();
    eprintln!(
        "baseline witness: iterations={iterations} rms={:.4e} err={err:?}",
        g.divergence_rms(&f[0], &f[1], &f[2])
    );
    assert_eq!(
        err,
        FluidError::InvalidInput("unbalanced fraction face flux")
    );
    assert_eq!(c, before);
}

#[test]
fn witness_uses_one_corrected_flux_for_projection_and_transport() {
    let (g, mut f, mut c) = witness();
    let mut unbalanced = f.clone();
    let [u, v, w] = &mut unbalanced;
    g.step(
        Fields { u, v, w },
        0.01,
        Physics {
            nu: 0.0004,
            acceleration: [0.02, 0.0, 0.0],
        },
        &mut vec![0.0; g.step_workspace_len()],
        StepOptions::default(),
    )
    .unwrap();
    let before = c.clone();
    let v0 = volume(&c, 0.04);
    let [u, v, w] = &mut f;
    let report = g
        .step_with_fraction(
            Fields { u, v, w },
            &mut c,
            0.01,
            Physics {
                nu: 0.0004,
                acceleration: [0.02, 0.0, 0.0],
            },
            &mut vec![f64::NAN; g.fraction_step_workspace_len()],
            options(1e-5),
        )
        .unwrap();
    let drift = volume(&c, 0.04) - v0;
    let max_difference = f
        .iter()
        .zip(&unbalanced)
        .flat_map(|(a, b)| a.iter().zip(b).map(|(x, y)| (x - y).abs()))
        .fold(0.0_f64, f64::max);
    let energy = |fields: &[Vec<f64>; 3]| {
        let mut sum = 0.0;
        for k in 0..9 {
            for j in 0..11 {
                for i in 0..13 {
                    sum += fields[0][g.u_index(i, j, k)].powi(2);
                    sum += fields[1][g.v_index(i, j, k)].powi(2);
                    sum += fields[2][g.w_index(i, j, k)].powi(2);
                }
            }
        }
        0.5 * 0.04_f64.powi(3) * sum
    };
    let relative_energy_change = (energy(&f) - energy(&unbalanced)) / energy(&unbalanced);
    eprintln!(
        "shared witness: {report:?} volume_drift={drift:.4e} relative_kinetic_change={relative_energy_change:.4e}"
    );
    assert_eq!(max_difference, report.max_velocity_correction);
    assert!(report.iterations > 0);
    assert!(report.projected_divergence_rms > 0.0);
    assert_eq!(report.transported_divergence_rms, 0.0);
    assert!(report.max_velocity_correction <= 1e-5);
    assert_ne!(c, before);
    assert!(c.iter().all(|v| (0.0..=1.0).contains(v)));
    let domain = g.cell_count() as f64 * 0.04_f64.powi(3);
    assert!(drift.abs() <= 64.0 * f64::EPSILON * domain);
    // The published face field is independently admissible to F1.
    g.advect_fraction(
        &mut c,
        f.each_ref().map(Vec::as_slice),
        0.01,
        1.0,
        &mut vec![0.0; g.cell_count()],
    )
    .unwrap();
}

#[test]
fn smooth_divergent_periodic_flow_remains_bounded_and_conservative() {
    use std::f64::consts::TAU;
    let n = 9;
    let h = 1.0 / n as f64;
    let g = Grid::new(n, n, n, h).unwrap();
    let mut f = [
        vec![0.0; g.u_len()],
        vec![0.0; g.v_len()],
        vec![0.0; g.w_len()],
    ];
    for k in 0..n {
        for j in 0..n {
            for i in 0..n {
                let phase = |q| TAU * q as f64 / n as f64;
                f[0][g.u_index(i, j, k)] = 0.08 + 0.025 * phase(i).sin() + 0.01 * phase(j).cos();
                f[1][g.v_index(i, j, k)] = -0.035 + 0.02 * phase(j).sin() + 0.01 * phase(k).cos();
                f[2][g.w_index(i, j, k)] = 0.02 + 0.015 * phase(k).sin() + 0.01 * phase(i).cos();
            }
        }
    }
    for k in 0..n {
        for j in 0..n {
            f[0][g.u_index(n, j, k)] = f[0][g.u_index(0, j, k)];
        }
    }
    for k in 0..n {
        for i in 0..n {
            f[1][g.v_index(i, n, k)] = f[1][g.v_index(i, 0, k)];
        }
    }
    for j in 0..n {
        for i in 0..n {
            f[2][g.w_index(i, j, n)] = f[2][g.w_index(i, j, 0)];
        }
    }
    let mut c = (0..g.cell_count())
        .map(|q| {
            let i = q % n;
            let j = q / n % n;
            let k = q / (n * n);
            0.5 + 0.2 * (TAU * (i + j + k) as f64 / n as f64).sin()
        })
        .collect::<Vec<_>>();
    let v0 = volume(&c, h);
    let mut scratch = vec![0.0; g.fraction_step_workspace_len()];
    let mut peak_correction = 0.0_f64;
    for step in 1..=20 {
        let [u, v, w] = &mut f;
        let report = g
            .step_with_fraction(
                Fields { u, v, w },
                &mut c,
                0.01,
                Physics {
                    nu: 0.0001,
                    acceleration: [0.002, 0.0, 0.0],
                },
                &mut scratch,
                options(1e-5),
            )
            .unwrap();
        assert_eq!(report.transported_divergence_rms, 0.0);
        peak_correction = peak_correction.max(report.max_velocity_correction);
        assert!(c.iter().all(|v| (0.0..=1.0).contains(v)));
        assert!((volume(&c, h) - v0).abs() <= 64.0 * f64::EPSILON * step as f64);
    }
    eprintln!("smooth 20-step peak correction={peak_correction:.4e} m/s");
}

#[test]
fn mixed_slip_walls_and_periodic_mirror_survive_balancing() {
    let g = Grid::with_boundaries(
        7,
        6,
        5,
        0.1,
        [
            Axis::Walls {
                low: Slip::Free,
                high: Slip::NoSlip,
            },
            Axis::Walls {
                low: Slip::NoSlip,
                high: Slip::Free,
            },
            Axis::Periodic,
        ],
    )
    .unwrap();
    let mut f = [
        vec![0.0; g.u_len()],
        vec![0.0; g.v_len()],
        vec![0.0; g.w_len()],
    ];
    for k in 0..5 {
        for j in 0..6 {
            for i in 1..7 {
                f[0][g.u_index(i, j, k)] = 0.1 * (std::f64::consts::PI * i as f64 / 7.0).sin();
            }
        }
    }
    for k in 0..5 {
        for j in 1..6 {
            for i in 0..7 {
                f[1][g.v_index(i, j, k)] = -0.07 * (std::f64::consts::PI * j as f64 / 6.0).sin();
            }
        }
    }
    for k in 0..5 {
        for j in 0..6 {
            for i in 0..7 {
                f[2][g.w_index(i, j, k)] = 0.03 + 0.01 * (k as f64).sin();
            }
        }
    }
    for j in 0..6 {
        for i in 0..7 {
            f[2][g.w_index(i, j, 5)] = f[2][g.w_index(i, j, 0)];
        }
    }
    let mut c = (0..g.cell_count())
        .map(|q| if q % 3 == 0 { 0.2 } else { 0.8 })
        .collect::<Vec<_>>();
    let v0 = volume(&c, 0.1);
    let [u, v, w] = &mut f;
    let report = g
        .step_with_fraction(
            Fields { u, v, w },
            &mut c,
            0.01,
            Physics::default(),
            &mut vec![0.0; g.fraction_step_workspace_len()],
            options(1e-5),
        )
        .unwrap();
    assert_eq!(report.transported_divergence_rms, 0.0);
    for k in 0..5 {
        for j in 0..6 {
            assert_eq!(f[0][g.u_index(0, j, k)], 0.0);
            assert_eq!(f[0][g.u_index(7, j, k)], 0.0);
        }
        for i in 0..7 {
            assert_eq!(f[1][g.v_index(i, 0, k)], 0.0);
            assert_eq!(f[1][g.v_index(i, 6, k)], 0.0);
        }
    }
    for j in 0..6 {
        for i in 0..7 {
            assert_eq!(f[2][g.w_index(i, 5, 5)], f[2][g.w_index(i, 5, 0)]);
            assert_eq!(f[2][g.w_index(i, j, 5)], f[2][g.w_index(i, j, 0)]);
        }
    }
    assert!(
        (volume(&c, 0.1) - v0).abs()
            <= 64.0 * f64::EPSILON * g.cell_count() as f64 * 0.1_f64.powi(3)
    );
}

#[test]
fn zeros_ones_and_still_fraction_are_exact() {
    let g = Grid::new(4, 4, 4, 0.25).unwrap();
    let mut f = [
        vec![0.0; g.u_len()],
        vec![0.0; g.v_len()],
        vec![0.0; g.w_len()],
    ];
    let mut scratch = vec![f64::NAN; g.fraction_step_workspace_len()];
    for constant in [0.0, 1.0] {
        let mut c = vec![constant; g.cell_count()];
        let [u, v, w] = &mut f;
        let report = g
            .step_with_fraction(
                Fields { u, v, w },
                &mut c,
                0.25,
                Physics::default(),
                &mut scratch,
                options(0.0),
            )
            .unwrap();
        assert_eq!(report.max_velocity_correction, 0.0);
        assert!(c.iter().all(|&v| v == constant));
    }
}

#[test]
fn moving_uniform_extremes_remain_exact_after_projection() {
    for constant in [0.0, 1.0] {
        let (g, mut f, _) = witness();
        let mut c = vec![constant; g.cell_count()];
        let [u, v, w] = &mut f;
        g.step_with_fraction(
            Fields { u, v, w },
            &mut c,
            0.01,
            Physics {
                nu: 0.0004,
                acceleration: [0.02, 0.0, 0.0],
            },
            &mut vec![0.0; g.fraction_step_workspace_len()],
            options(1e-5),
        )
        .unwrap();
        assert!(c.iter().all(|&value| value == constant));
    }
}

#[test]
fn sharp_fraction_stays_bounded_and_globally_conservative() {
    let (g, mut f, _) = witness();
    let mut c = (0..g.cell_count())
        .map(|q| f64::from(q % 3 == 0))
        .collect::<Vec<_>>();
    let initial = c.clone();
    let v0 = volume(&c, 0.04);
    let domain = g.cell_count() as f64 * 0.04_f64.powi(3);
    let mut scratch = vec![0.0; g.fraction_step_workspace_len()];
    for step in 1..=12 {
        let [u, v, w] = &mut f;
        let report = g
            .step_with_fraction(
                Fields { u, v, w },
                &mut c,
                0.01,
                Physics {
                    nu: 0.0004,
                    acceleration: [0.02, 0.0, 0.0],
                },
                &mut scratch,
                options(1e-5),
            )
            .unwrap();
        assert_eq!(report.transported_divergence_rms, 0.0);
        assert!(c.iter().all(|v| (0.0..=1.0).contains(v)));
        assert!((volume(&c, 0.04) - v0).abs() <= 64.0 * f64::EPSILON * step as f64 * domain);
    }
    assert_ne!(c, initial);
}

#[test]
fn late_cfl_and_correction_budget_failures_roll_back_every_field() {
    let (g, mut f, mut c) = witness();
    let before = field_bits(&f, &c);
    let [u, v, w] = &mut f;
    let err = g
        .step_with_fraction(
            Fields { u, v, w },
            &mut c,
            0.01,
            Physics {
                nu: 0.0004,
                acceleration: [0.02, 0.0, 0.0],
            },
            &mut vec![0.0; g.fraction_step_workspace_len()],
            options(0.0),
        )
        .unwrap_err();
    assert_eq!(
        err,
        FluidError::InvalidInput("flux correction exceeds budget")
    );
    assert_eq!(field_bits(&f, &c), before);

    let (g, mut f, mut c) = witness();
    let before = field_bits(&f, &c);
    let mut strict = options(1e-5);
    strict.step.max_iterations = 1;
    strict.step.tolerance = 1e-16;
    let [u, v, w] = &mut f;
    assert!(matches!(
        g.step_with_fraction(
            Fields { u, v, w },
            &mut c,
            0.01,
            Physics {
                nu: 0.0004,
                acceleration: [0.02, 0.0, 0.0],
            },
            &mut vec![0.0; g.fraction_step_workspace_len()],
            strict,
        ),
        Err(FluidError::NotConverged { .. })
    ));
    assert_eq!(field_bits(&f, &c), before);

    let g = Grid::new(5, 5, 5, 0.1).unwrap();
    let mut f = [
        vec![0.0; g.u_len()],
        vec![0.0; g.v_len()],
        vec![0.0; g.w_len()],
    ];
    let mut c = vec![0.72; g.cell_count()];
    let before = field_bits(&f, &c);
    let mut limited = options(1e-5);
    limited.step.max_cfl = 0.5;
    let [u, v, w] = &mut f;
    let err = g
        .step_with_fraction(
            Fields { u, v, w },
            &mut c,
            0.1,
            Physics {
                nu: 0.0,
                acceleration: [10.0, 0.0, 0.0],
            },
            &mut vec![0.0; g.fraction_step_workspace_len()],
            limited,
        )
        .unwrap_err();
    assert!(matches!(err, FluidError::CflExceeded { .. }));
    assert_eq!(field_bits(&f, &c), before);
}

#[test]
fn invalid_shapes_nonfinite_values_and_options_are_atomic() {
    let (g, mut f, mut c) = witness();
    let mut invalid = options(1e-5);
    invalid.max_velocity_correction = f64::NAN;
    let before = field_bits(&f, &c);
    let [u, v, w] = &mut f;
    assert_eq!(
        g.step_with_fraction(
            Fields { u, v, w },
            &mut c,
            0.01,
            Physics::default(),
            &mut vec![0.0; g.fraction_step_workspace_len()],
            invalid,
        )
        .unwrap_err(),
        FluidError::InvalidOptions
    );
    assert_eq!(field_bits(&f, &c), before);
    c[g.cell_count() - 1] = f64::from_bits(0x7ff8_0000_0000_1234);
    let before = field_bits(&f, &c);
    let [u, v, w] = &mut f;
    assert!(matches!(
        g.step_with_fraction(
            Fields { u, v, w },
            &mut c,
            0.01,
            Physics::default(),
            &mut vec![0.0; g.fraction_step_workspace_len()],
            options(1e-5),
        ),
        Err(FluidError::InvalidInput(_))
    ));
    assert_eq!(field_bits(&f, &c), before);
    c[g.cell_count() - 1] = 0.72;
    f[2][g.w_index(12, 10, 8)] = f64::NAN;
    let before = field_bits(&f, &c);
    let [u, v, w] = &mut f;
    assert_eq!(
        g.step_with_fraction(
            Fields { u, v, w },
            &mut c,
            0.01,
            Physics::default(),
            &mut vec![0.0; g.fraction_step_workspace_len()],
            options(1e-5),
        )
        .unwrap_err(),
        FluidError::NonFinite("w")
    );
    assert_eq!(field_bits(&f, &c), before);

    let (g, mut f, mut c) = witness();
    let before = field_bits(&f, &c);
    let [u, v, w] = &mut f;
    assert!(matches!(
        g.step_with_fraction(
            Fields { u, v, w },
            &mut c,
            0.01,
            Physics::default(),
            &mut vec![0.0; g.fraction_step_workspace_len() - 1],
            options(1e-5),
        ),
        Err(FluidError::InvalidLength { .. })
    ));
    assert_eq!(field_bits(&f, &c), before);
    let [u, v, w] = &mut f;
    assert!(matches!(
        g.step_with_fraction(
            Fields { u, v, w },
            &mut c[..g.cell_count() - 1],
            0.01,
            Physics::default(),
            &mut vec![0.0; g.fraction_step_workspace_len()],
            options(1e-5),
        ),
        Err(FluidError::InvalidLength { .. })
    ));
    assert_eq!(field_bits(&f, &c), before);
    f[0][g.u_index(13, 10, 8)] += 0.001;
    let before = field_bits(&f, &c);
    let [u, v, w] = &mut f;
    assert_eq!(
        g.step_with_fraction(
            Fields { u, v, w },
            &mut c,
            0.01,
            Physics::default(),
            &mut vec![0.0; g.fraction_step_workspace_len()],
            options(1e-5),
        )
        .unwrap_err(),
        FluidError::BoundaryViolation
    );
    assert_eq!(field_bits(&f, &c), before);
}

#[test]
fn correction_cap_is_inclusive_but_its_predecessor_rejects_atomically() {
    let mut measured = None;
    for pass in 0..7 {
        let cap = match pass {
            0 => 1e-5,
            1 => measured.unwrap(),
            2 => f64::next_down(measured.unwrap()),
            3 => 0.0,
            4 => -1.0,
            5 => f64::INFINITY,
            _ => f64::NAN,
        };
        let (g, mut f, mut c) = witness();
        let before = field_bits(&f, &c);
        let [u, v, w] = &mut f;
        let result = g.step_with_fraction(
            Fields { u, v, w },
            &mut c,
            0.01,
            Physics {
                nu: 0.0004,
                acceleration: [0.02, 0.0, 0.0],
            },
            &mut vec![f64::NAN; g.fraction_step_workspace_len()],
            options(cap),
        );
        if pass < 2 {
            let report = result.unwrap();
            assert!(report.max_velocity_correction > 0.0);
            assert!(report.max_velocity_correction <= cap);
            if pass == 0 {
                measured = Some(report.max_velocity_correction);
            } else {
                assert_eq!(Some(report.max_velocity_correction), measured);
            }
        } else {
            assert_eq!(
                result.unwrap_err(),
                if pass < 4 {
                    FluidError::InvalidInput("flux correction exceeds budget")
                } else {
                    FluidError::InvalidOptions
                }
            );
            assert_eq!(field_bits(&f, &c), before);
        }
    }
}

#[test]
fn normal_quantum_threshold_and_extreme_speeds_do_not_bypass_checks() {
    let first = 2.0_f64.powi(-977); // q=2^-1022 is the first normal quantum.
    for (speed, accepted) in [
        (-0.0, true),
        (f64::from_bits(1), false),
        (f64::MIN_POSITIVE, false),
        (2.0_f64.powi(-978), false),
        (first.next_down(), false),
        (first, true),
        (0.125, true),
        (2.0_f64.powi(500), true),
        (2.0_f64.powi(512), false),
        (f64::MAX, false),
    ] {
        let g = Grid::new(3, 3, 3, 1.0).unwrap();
        let mut f = [
            vec![speed; g.u_len()],
            vec![0.0; g.v_len()],
            vec![0.0; g.w_len()],
        ];
        let mut c = vec![0.72; g.cell_count()];
        let before = field_bits(&f, &c);
        let [u, v, w] = &mut f;
        // dt=0 isolates representation from the positive-time CFL. The usual
        // momentum arithmetic can still reject an extreme finite input.
        let result = g.step_with_fraction(
            Fields { u, v, w },
            &mut c,
            0.0,
            Physics::default(),
            &mut vec![f64::NAN; g.fraction_step_workspace_len()],
            options(0.0),
        );
        eprintln!("speed={speed:e}: {result:?}");
        if accepted {
            let report = result.unwrap();
            assert_eq!(report.max_velocity_correction, 0.0);
            assert_eq!(report.transported_divergence_rms, 0.0);
            assert!(c.iter().all(|&x| x == 0.72));
        } else {
            assert!(result.is_err());
            assert_eq!(field_bits(&f, &c), before);
            if speed < first {
                assert_eq!(
                    result.unwrap_err(),
                    FluidError::InvalidInput("unrepresentable flux quantum")
                );
            }
        }
    }
}

fn periodic_mode(g: &Grid, n: usize, axis: usize, shift: usize, speed: f64) -> [Vec<f64>; 3] {
    let mut f = [
        vec![0.0; g.u_len()],
        vec![0.0; g.v_len()],
        vec![0.0; g.w_len()],
    ];
    for k in 0..n {
        for j in 0..n {
            for i in 0..=n {
                let phase = ((i + shift) % n) as f64 / n as f64;
                let idx = match axis {
                    0 => g.u_index(i, j, k),
                    1 => g.v_index(j, i, k),
                    _ => g.w_index(j, k, i),
                };
                f[axis][idx] = speed * (std::f64::consts::TAU * phase).cos();
            }
        }
    }
    f
}

fn unique_energy(g: &Grid, n: usize, f: &[Vec<f64>; 3]) -> f64 {
    let mut values = Vec::new();
    for k in 0..n {
        for j in 0..n {
            for i in 0..n {
                values.push(f[0][g.u_index(i, j, k)].powi(2));
                values.push(f[1][g.v_index(i, j, k)].powi(2));
                values.push(f[2][g.w_index(i, j, k)].powi(2));
            }
        }
    }
    0.5 * volume(&values, 1.0 / n as f64)
}

fn momentum_and_curl(g: &Grid, n: usize, f: &[Vec<f64>; 3]) -> ([f64; 3], f64) {
    let index = |a, p: [usize; 3]| match a {
        0 => g.u_index(p[0], p[1], p[2]),
        1 => g.v_index(p[0], p[1], p[2]),
        _ => g.w_index(p[0], p[1], p[2]),
    };
    let mut samples: [Vec<f64>; 3] = std::array::from_fn(|_| Vec::new());
    let mut curl_squared = Vec::new();
    for k in 0..n {
        for j in 0..n {
            for i in 0..n {
                let p = [i, j, k];
                for a in 0..3 {
                    samples[a].push(f[a][index(a, p)]);
                    let (b, c) = ((a + 1) % 3, (a + 2) % 3);
                    let mut pb = p;
                    pb[b] = (pb[b] + n - 1) % n;
                    let mut pc = p;
                    pc[c] = (pc[c] + n - 1) % n;
                    let curl = ((f[c][index(c, p)] - f[c][index(c, pb)])
                        - (f[b][index(b, p)] - f[b][index(b, pc)]))
                        * n as f64;
                    curl_squared.push(curl * curl);
                }
            }
        }
    }
    (
        samples.each_ref().map(|s| volume(s, 1.0 / n as f64)),
        (volume(&curl_squared, 1.0) / (n * n * n) as f64).sqrt(),
    )
}

#[test]
fn tree_axes_phase_and_scale_characterize_limits_not_physical_guarantees() {
    // Characterization of the CURRENT tree, not a physical acceptance budget.
    // The sub-tolerance curl-free mode receives no CG correction. Its absolute
    // cap can pass while relative energy/momentum change substantially; some
    // rotations fail integer range before they can even test the physical cap.
    for n in [3, 6] {
        let g = Grid::new(n, n, n, 1.0 / n as f64).unwrap();
        for speed in [1e-9, 1e-12] {
            for axis in 0..3 {
                let mut f = periodic_mode(&g, n, axis, 0, speed);
                let mut raw = f.clone();
                let [u, v, w] = &mut raw;
                let iterations = g
                    .step(
                        Fields { u, v, w },
                        0.01,
                        Physics::default(),
                        &mut vec![0.0; g.step_workspace_len()],
                        StepOptions::default(),
                    )
                    .unwrap();
                assert_eq!(iterations, 0);
                let mut c = (0..g.cell_count())
                    .map(|q| if q % 2 == 0 { 0.28 } else { 0.72 })
                    .collect::<Vec<_>>();
                let v0 = volume(&c, 1.0 / n as f64);
                let before = field_bits(&f, &c);
                let [u, v, w] = &mut f;
                let result = g.step_with_fraction(
                    Fields { u, v, w },
                    &mut c,
                    0.01,
                    Physics::default(),
                    &mut vec![0.0; g.fraction_step_workspace_len()],
                    options(1e-5),
                );
                if axis == 2 || (n == 6 && axis == 1) {
                    assert_eq!(
                        result.unwrap_err(),
                        FluidError::InvalidInput("discrete flux range exceeded")
                    );
                    assert_eq!(field_bits(&f, &c), before);
                } else {
                    let report = result.unwrap();
                    assert_eq!(report.transported_divergence_rms, 0.0);
                    assert!(report.max_velocity_correction <= 1e-5);
                    assert!(c.iter().all(|v| (0.0..=1.0).contains(v)));
                    assert!((volume(&c, 1.0 / n as f64) - v0).abs() <= 64.0 * f64::EPSILON);
                    let energy_ratio = unique_energy(&g, n, &f) / unique_energy(&g, n, &raw);
                    assert!(energy_ratio > 1.0); // not energy non-increasing
                    let (p0, curl0) = momentum_and_curl(&g, n, &raw);
                    let (p1, curl1) = momentum_and_curl(&g, n, &f);
                    assert_ne!(p0[axis], p1[axis]); // not momentum preserving
                    assert_eq!(curl0, 0.0);
                    if axis == 1 {
                        assert!(curl1 > 0.0); // not a curl-free correction
                    }
                    eprintln!(
                        "tree n={n} axis={axis} speed={speed:e} energy_ratio={energy_ratio:e} momentum_delta={:e} curl={curl1:e} report={report:?}",
                        p1[axis] - p0[axis]
                    );
                }
            }
        }
    }
    // In a purely x-dependent mode the tree selects the periodic seam, NOT
    // its physical mean. Shifting that seam changes the published circulation.
    let g = Grid::new(3, 3, 3, 1.0 / 3.0).unwrap();
    let mut seams = Vec::new();
    for shift in [0, 1] {
        let mut f = periodic_mode(&g, 3, 0, shift, 1e-9);
        let mut c = vec![0.5; g.cell_count()];
        let [u, v, w] = &mut f;
        g.step_with_fraction(
            Fields { u, v, w },
            &mut c,
            0.01,
            Physics::default(),
            &mut vec![0.0; g.fraction_step_workspace_len()],
            options(1e-5),
        )
        .unwrap();
        let seam = f[0][g.u_index(0, 0, 0)];
        assert!(f[0].iter().all(|&u| u == seam));
        seams.push(seam);
    }
    assert_ne!(seams[0], seams[1]);
}
