use std::f64::consts::{PI, TAU};
use this_3d::fluid::{FluidError, StepOptions};
use this_3d::fluid3d::{Axis, Fields, Grid, Physics, Slip};

fn faces(g: &Grid, speed: [f64; 3]) -> [Vec<f64>; 3] {
    [
        vec![speed[0]; g.u_len()],
        vec![speed[1]; g.v_len()],
        vec![speed[2]; g.w_len()],
    ]
}

fn advance(
    g: &Grid,
    c: &mut [f64],
    f: &[Vec<f64>; 3],
    dt: f64,
    scratch: &mut [f64],
) -> Result<(), FluidError> {
    g.advect_fraction(c, f.each_ref().map(Vec::as_slice), dt, 1.0, scratch)
}

fn volume(c: &[f64], h: f64) -> f64 {
    // Compensated sum, independent of solver and traversal of its six faces.
    let (mut sum, mut lost) = (0.0, 0.0);
    for value in c {
        let term = value - lost;
        let next = sum + term;
        lost = (next - sum) - term;
        sum = next;
    }
    sum * h.powi(3)
}

#[test]
fn actual_projected_step_moves_a_corner_cell_in_three_directions() {
    // The divergent x checkerboard forces a real CG solve. Body acceleration
    // provides the known mean translation; dt/h = 1 s/m.
    let (nx, ny, nz) = (8, 6, 5);
    let h = 0.125;
    let g = Grid::new(nx, ny, nz, h).unwrap();
    let mut f = faces(&g, [0.0; 3]);
    for k in 0..nz {
        for j in 0..ny {
            for i in 0..=nx {
                f[0][g.u_index(i, j, k)] = if i % 2 == 0 { 0.125 } else { -0.125 };
            }
        }
    }
    let [u, v, w] = &mut f;
    let iters = g
        .step(
            Fields { u, v, w },
            h,
            Physics {
                nu: 0.0,
                acceleration: [2.0, -1.0, 0.5],
            },
            &mut vec![0.0; g.step_workspace_len()],
            StepOptions::default(),
        )
        .unwrap();
    assert!(iters > 0);
    for (field, target) in f.iter().zip([0.25, -0.125, 0.0625]) {
        assert!(field.iter().all(|v| *v == target));
    }
    let mut c = vec![0.; g.cell_count()];
    c[g.cell_index(nx - 1, 0, nz - 1)] = 1.0;
    let mut expected = vec![0.; c.len()];
    expected[g.cell_index(nx - 1, 0, nz - 1)] = 0.5625;
    expected[g.cell_index(0, 0, nz - 1)] = 0.25;
    expected[g.cell_index(nx - 1, ny - 1, nz - 1)] = 0.125;
    expected[g.cell_index(nx - 1, 0, 0)] = 0.0625;
    advance(&g, &mut c, &f, h, &mut vec![f64::NAN; g.cell_count()]).unwrap();
    assert_eq!(c, expected);
    assert_eq!(volume(&c, h), h.powi(3));
}

#[test]
fn unit_courant_translates_a_discontinuity_exactly_in_either_direction() {
    let n = 5usize;
    let g = Grid::new(n, n, n, 0.25).unwrap();
    let initial: Vec<_> = (0..g.cell_count())
        .map(|i| [1.0, 1.0, 0.0, 1.0e-40, 0.1, 0.31, 0.0][i % 7])
        .collect();
    for axis in 0..3 {
        for sign in [-1, 1] {
            let mut s = [0.0; 3];
            s[axis] = sign as f64;
            let mut c = initial.clone();
            advance(
                &g,
                &mut c,
                &faces(&g, s),
                0.25,
                &mut vec![0.; g.cell_count()],
            )
            .unwrap();
            for k in 0..n {
                for j in 0..n {
                    for i in 0..n {
                        let mut src = [i, j, k];
                        src[axis] = ((src[axis] as isize - sign).rem_euclid(n as isize)) as usize;
                        assert_eq!(
                            c[g.cell_index(i, j, k)],
                            initial[g.cell_index(src[0], src[1], src[2])]
                        );
                    }
                }
            }
        }
    }
}

#[test]
fn circulating_wall_fluxes_preserve_volume_constants_and_bounds() {
    let (nx, ny, nz) = (11, 9, 7);
    let h = 0.1;
    let wall = Axis::Walls {
        low: Slip::NoSlip,
        high: Slip::Free,
    };
    let g = Grid::with_boundaries(nx, ny, nz, h, [wall, wall, Axis::Periodic]).unwrap();
    let mut f = faces(&g, [0., 0., -0.125]);
    // Closed square circulation: positive & negative normal speeds and
    // nonzero directional divergences that cancel only when combined.
    for k in 0..nz {
        let s = if k % 2 == 0 { 0.25 } else { -0.375 };
        f[0][g.u_index(1, 0, k)] = s;
        f[1][g.v_index(1, 1, k)] = s;
        f[0][g.u_index(1, 1, k)] = -s;
        f[1][g.v_index(0, 1, k)] = -s;
    }
    let mut scratch = vec![f64::NAN; g.cell_count()];
    let mut corner = vec![0.0; g.cell_count()];
    corner[g.cell_index(0, 0, 0)] = 1.0;
    let mut expected = vec![0.0; g.cell_count()];
    expected[g.cell_index(0, 0, 0)] = 0.625;
    expected[g.cell_index(1, 0, 0)] = 0.25;
    expected[g.cell_index(0, 0, nz - 1)] = 0.125;
    advance(&g, &mut corner, &f, h, &mut scratch).unwrap();
    assert_eq!(corner, expected);
    for uniform in [0., 0.375, 1.] {
        let mut c = vec![uniform; g.cell_count()];
        advance(&g, &mut c, &f, h, &mut scratch).unwrap();
        assert!(c.iter().all(|&x| x == uniform));
    }
    let mut c: Vec<f64> = (0..g.cell_count()).map(|q| f64::from(q % 5 == 1)).collect();
    let initial = c.clone();
    advance(&g, &mut c, &faces(&g, [0.; 3]), 0.1, &mut scratch).unwrap();
    assert_eq!(c, initial); // arbitrary still interface, not a pressure test
    let v0 = volume(&c, h);
    let steps = 64;
    let domain = g.cell_count() as f64 * h.powi(3);
    for s in 1..=steps {
        advance(&g, &mut c, &f, 0.093, &mut scratch).unwrap();
        assert!(c.iter().all(|v| (0.0..=1.0).contains(v)));
        assert!((volume(&c, h) - v0).abs() <= 64. * f64::EPSILON * s as f64 * domain);
    }
    assert_ne!(c, initial);
}

#[test]
fn smooth_oblique_wave_converges_to_independent_analytic_translation() {
    let mut errors = Vec::new();
    for n in [16, 32] {
        let h = 1. / n as f64;
        let steps = n / 4;
        let g = Grid::new(n, n, n, h).unwrap();
        let speeds = [0.5, -0.25, 0.125];
        let f = faces(&g, speeds);
        let travel_rate: f64 = speeds.iter().sum();
        let amplitude = 0.25 * ((PI * h).sin() / (PI * h)).powi(3);
        let exact = |q: usize, t: f64| {
            let center_sum = ((q % n + q / n % n + q / (n * n)) as f64 + 1.5) * h;
            0.5 + amplitude * (TAU * (center_sum - travel_rate * t)).sin()
        };
        let mut c: Vec<_> = (0..g.cell_count()).map(|q| exact(q, 0.)).collect();
        let mut scratch = vec![0.; g.cell_count()];
        let v0 = volume(&c, h);
        let start = std::time::Instant::now();
        for _ in 0..steps {
            advance(&g, &mut c, &f, h, &mut scratch).unwrap();
        }
        let elapsed = start.elapsed();
        assert!((volume(&c, h) - v0).abs() <= 64. * f64::EPSILON * steps as f64); // 1 m³
        let rms = (c
            .iter()
            .enumerate()
            .map(|(q, v)| (v - exact(q, 0.25)).powi(2))
            .sum::<f64>()
            / c.len() as f64)
            .sqrt();
        // Independent, closed-form Fourier multiplier of unsplit donor-cell.
        let theta = TAU * h;
        let re = 1. - 0.875 * (1. - theta.cos());
        let im = -travel_rate * theta.sin();
        let rho = re.hypot(im).powi(steps as i32);
        let phase = steps as f64 * im.atan2(re);
        let phase_exact = -TAU * travel_rate * 0.25;
        let predicted = amplitude / 2.0_f64.sqrt()
            * (rho * phase.cos() - phase_exact.cos()).hypot(rho * phase.sin() - phase_exact.sin());
        eprintln!(
            "n={n} steps={steps} rms={rms:.9e} volume_drift={:.3e} elapsed={elapsed:?}",
            volume(&c, h) - v0
        );
        assert!((rms - predicted).abs() < 128. * f64::EPSILON * n as f64);
        errors.push(rms);
    }
    assert!(errors[1] < 0.7 * errors[0] && errors[1] > 0.);
}

fn rejected(
    g: &Grid,
    c: &mut [f64],
    f: &[Vec<f64>; 3],
    dt: f64,
    cfl: f64,
    len: usize,
) -> FluidError {
    let before: Vec<_> = c.iter().map(|v| v.to_bits()).collect();
    let err = g
        .advect_fraction(
            c,
            f.each_ref().map(Vec::as_slice),
            dt,
            cfl,
            &mut vec![f64::NAN; len],
        )
        .unwrap_err();
    assert!(c.iter().map(|v| v.to_bits()).eq(before)); // preserves even NaN payloads
    err
}

#[test]
fn rejects_bad_inputs_shapes_and_boundaries_without_publishing() {
    let n = 4;
    let wall = Axis::Walls {
        low: Slip::Free,
        high: Slip::NoSlip,
    };
    let g = Grid::with_boundaries(n, n, n, 0.5, [Axis::Periodic, wall, Axis::Periodic]).unwrap();
    let size = g.cell_count();
    let mut c = vec![0.5; size];
    let f = faces(&g, [0.25, 0., -0.125]);
    for dt in [-1., f64::NAN, f64::INFINITY, f64::MAX, f64::from_bits(1)] {
        rejected(&g, &mut c, &f, dt, 1., size);
    }
    for cap in [0., 1.01, f64::NAN] {
        rejected(&g, &mut c, &f, 0.5, cap, size);
    }
    rejected(&g, &mut c, &f, 0.5, 1., size - 1);
    rejected(&g, &mut c[..size - 1], &f, 0.5, 1., size);
    for bad in [
        f64::from_bits(0x7ff8_0000_0000_1234),
        f64::INFINITY,
        -f64::EPSILON,
        1. + f64::EPSILON,
    ] {
        c[size - 1] = bad;
        rejected(&g, &mut c, &f, 0.5, 1., size);
    }
    c[size - 1] = 0.5;
    for axis in 0..3 {
        let mut bad = f.clone();
        bad[axis].pop();
        assert!(matches!(
            rejected(&g, &mut c, &bad, 0.5, 1., size),
            FluidError::InvalidLength { .. }
        ));
        let mut bad = f.clone();
        *bad[axis].last_mut().unwrap() = f64::NAN;
        assert!(matches!(
            rejected(&g, &mut c, &bad, 0.5, 1., size),
            FluidError::NonFinite(_)
        ));
        *bad[axis].last_mut().unwrap() = 1.0;
        assert_eq!(
            rejected(&g, &mut c, &bad, 0.5, 1., size),
            FluidError::BoundaryViolation
        );
    }
    let mut bad = f.clone();
    bad[1][g.v_index(0, 0, 0)] = 1.;
    assert_eq!(
        rejected(&g, &mut c, &bad, 0.5, 1., size),
        FluidError::BoundaryViolation
    );
}

#[test]
fn local_balance_summed_outflow_and_rounded_candidate_are_separate_gates() {
    let g = Grid::new(8, 6, 5, 0.125).unwrap();
    let n = g.cell_count();
    let mut c: Vec<_> = (0..n)
        .map(|q| if q % 3 == 0 { 0.25 } else { 0.75 })
        .collect();
    let mut f = faces(&g, [0.5, 0., 0.]);
    let idx = g.u_index(7, 5, 4); // late fault after staging changed cells
    f[0][idx] = 0.625;
    for dt in [0., 0.125] {
        assert_eq!(
            rejected(&g, &mut c, &f, dt, 1., n),
            FluidError::InvalidInput("unbalanced fraction face flux")
        );
    }
    let fast = faces(&g, [0.5, -0.375, 0.25]);
    assert!(
        matches!(rejected(&g,&mut c,&fast,0.125,1.,n),FluidError::CflExceeded{cfl} if cfl==1.125)
    );
    assert!(matches!(
        rejected(&g, &mut c, &fast, 0.0625, 0.5, n),
        FluidError::CflExceeded { .. }
    ));
    // Residual fits the six-face roundoff allowance, yet pushes a full cell
    // over 1. Even this candidate must fail, not get clipped.
    f[0][idx] = 0.5 + 4. * f64::EPSILON;
    c[g.cell_index(7, 5, 4)] = 1.;
    c[g.cell_index(6, 5, 4)] = 1.;
    assert_eq!(
        rejected(&g, &mut c, &f, 0.125, 1., n),
        FluidError::InvalidInput("unbounded fraction candidate")
    );
}

#[test]
fn rounded_zero_is_not_an_exact_balance_certificate_for_prescribed_faces() {
    let g = Grid::new(3, 3, 3, 1.0).unwrap();
    let vals: [[f64; 3]; 3] = [
        [-0.7001439405185668, -0.7888922384715742, 0.5875821108141808],
        [
            -0.48732455285779275,
            -0.7529570932362846,
            0.8901330025498035,
        ],
        [1.1874684933763595, 1.5418493317078588, -1.4777151133639845],
    ];
    // Independent exact integer oracle: every input is an integer times
    // 2^-54, and its scaled integer fits i128 without rounding or overflow.
    // The usual f64 reduction hides nonzero +/-2^-52 residuals.
    for (q, exact) in [0_i128, -4, 4].into_iter().enumerate() {
        let mut rounded = 0.0;
        let mut integer = 0_i128;
        for axis in vals {
            rounded += axis[(q + 1) % 3] - axis[q];
            integer += (axis[(q + 1) % 3] * (1_u64 << 54) as f64) as i128
                - (axis[q] * (1_u64 << 54) as f64) as i128;
        }
        assert_eq!(rounded, 0.0);
        assert_eq!(integer, exact);
    }
    let mut f = faces(&g, [0.0; 3]);
    for k in 0..3 {
        for j in 0..3 {
            for i in 0..=3 {
                f[0][g.u_index(i, j, k)] = vals[0][(i + j + k) % 3];
                f[1][g.v_index(j, i, k)] = vals[1][(i + j + k) % 3];
                f[2][g.w_index(j, k, i)] = vals[2][(i + j + k) % 3];
            }
        }
    }
    assert_eq!(g.divergence_rms(&f[0], &f[1], &f[2]), 0.0);
    let mut c = vec![1.0; g.cell_count()];
    let mut scratch = vec![f64::NAN; g.cell_count()];
    // q=0 stages normally, q=1 produces the historical candidate 1+ULP.
    assert_eq!(
        advance(&g, &mut c, &f, 0.18000286460662743, &mut scratch),
        Err(FluidError::InvalidInput("unbounded fraction candidate"))
    );
    assert!(c.iter().all(|x| x.to_bits() == 1.0_f64.to_bits()));
    assert_eq!(scratch[0], 1.0_f64.next_down());
}
