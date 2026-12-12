use this_3d::fluid::{FluidError, StepOptions};
use this_3d::fluid3d::{Axis, Grid, PressureFields, PressureOptions, PressureReport, Slip};
const WALL: Axis = Axis::Walls {
    low: Slip::Free,
    high: Slip::Free,
};
#[derive(Clone)]
struct State {
    f: [Vec<f64>; 3],
    q: Vec<f64>,
    p: Vec<f64>,
}
impl State {
    fn new(g: Grid) -> Self {
        Self {
            f: [
                vec![0.; g.u_len()],
                vec![0.; g.v_len()],
                vec![0.; g.w_len()],
            ],
            q: vec![f64::NAN; g.cell_count()],
            p: vec![f64::NAN; g.cell_count()],
        }
    }
    fn run(&mut self, g: Grid, m: usize, o: PressureOptions) -> Result<PressureReport, FluidError> {
        let mut scratch = vec![f64::NAN; g.pressure_workspace_len()?];
        self.run_with(g, m, o, &mut scratch)
    }
    fn run_with(
        &mut self,
        g: Grid,
        m: usize,
        o: PressureOptions,
        scratch: &mut [f64],
    ) -> Result<PressureReport, FluidError> {
        let [u, v, w] = &mut self.f;
        g.project_liquid_slab(
            PressureFields {
                u,
                v,
                w,
                potential: &mut self.q,
                pressure: &mut self.p,
            },
            m,
            scratch,
            o,
        )
    }
    fn bits(&self) -> Vec<u64> {
        self.f
            .iter()
            .flat_map(|x| x.iter())
            .chain(self.q.iter())
            .chain(self.p.iter())
            .map(|x| x.to_bits())
            .collect()
    }
}
fn grid(n: usize) -> Grid {
    Grid::with_boundaries(
        n,
        n,
        n,
        1. / n as f64,
        [Axis::Periodic, WALL, Axis::Periodic],
    )
    .unwrap()
}
fn hydro_predict(s: &mut State, g: Grid, n: usize, m: usize) {
    for k in 0..n {
        for j in 1..=m {
            for i in 0..n {
                s.f[1][g.v_index(i, j, k)] -= 0.0981;
            }
        }
    }
}
fn max_abs(x: impl Iterator<Item = f64>) -> f64 {
    x.map(f64::abs).fold(0., f64::max)
}
fn hydro_checks(s: &State, g: Grid, n: usize, m: usize, pg: f64, vel_gate: f64) -> (f64, f64) {
    let h = 1. / n as f64;
    let mut pe = 0.0_f64;
    for k in 0..n {
        for j in 0..m {
            for i in 0..n {
                pe = pe.max(
                    (s.p[g.cell_index(i, j, k)]
                        - pg
                        - 1000. * 9.81 * (m as f64 * h - (j as f64 + 0.5) * h))
                        .abs(),
                );
            }
        }
    }
    let speed = max_abs(s.f.iter().flat_map(|x| x.iter().copied()));
    assert!(speed <= vel_gate, "hydro n{n} speed={speed:e}");
    assert!(pe <= 5e-6, "pressure n{n}={pe:e}");
    (speed, pe)
}
#[test]
fn b1_hydrostatic_absolute_pressure_and_datum_conversion() {
    for n in [16, 32, 64] {
        let g = grid(n);
        let m = n / 2;
        for (reference, surface, rho, dt) in [
            (0., 0., 1000., 0.01),
            (1234., 1234., 1000., 0.01),
            (0., 1234., 1000., 0.01),
            (4., 7., 500., 0.02),
        ] {
            let mut s = State::new(g);
            hydro_predict(&mut s, g, n, m);
            let o = PressureOptions {
                reference_pressure: reference,
                surface_pressure: surface,
                density: rho,
                dt,
                ..PressureOptions::default()
            };
            let r = s.run(g, m, o).unwrap();
            assert_eq!(r.datum_pa, surface);
            assert!(
                r.divergence_rms_upper <= o.rms_tolerance
                    && r.divergence_max_upper <= o.max_tolerance
            );
            let speed = max_abs(s.f.iter().flat_map(|x| x.iter().copied()));
            assert!(speed <= 1e-10);
            let mut pe = 0.0_f64;
            for k in 0..n {
                for j in 0..m {
                    for i in 0..n {
                        let q = 0.0981 * ((m - j) as f64 - 0.5) / n as f64;
                        pe = pe.max((s.p[g.cell_index(i, j, k)] - (surface + rho / dt * q)).abs());
                        assert!((s.q[g.cell_index(i, j, k)] - q).abs() <= 5e-11);
                    }
                }
            }
            assert!(pe <= 5e-6);
            eprintln!(
                "hydro n{n} datum={surface} iter={} pmax={pe:e} umax={speed:e} div={:e}/{:e} alg={:e}",
                r.iterations, r.divergence_rms_upper, r.divergence_max_upper, r.algebraic_rms
            );
        }
        // Independent falsification: same false distance in solve AND gradient
        // gives rest, yet every pressure is wrong by rho*g*h/2.
        let false_offset = 1000. * 9.81 / (2. * n as f64);
        assert_eq!(
            false_offset,
            if n == 16 {
                306.5625
            } else if n == 32 {
                153.28125
            } else {
                76.640625
            }
        );
        assert!(false_offset > 5e-6);
    }
}
#[test]
#[ignore = "long exact-head release carry-over qualification, required before GO"]
fn b1_1000_step_carryover_release_qualification() {
    for n in [16, 32, 64] {
        let g = grid(n);
        let m = n / 2;
        let mut s = State::new(g);
        let mut scratch = vec![0.; g.pressure_workspace_len().unwrap()];
        let start = std::time::Instant::now();
        let (mut vmax, mut pmax, mut drms, mut dmax, mut imax) =
            (0.0_f64, 0.0_f64, 0.0_f64, 0.0_f64, 0);
        for _ in 0..1000 {
            hydro_predict(&mut s, g, n, m);
            let r = s
                .run_with(g, m, PressureOptions::default(), &mut scratch)
                .unwrap();
            let (v, p) = hydro_checks(&s, g, n, m, 0., 1e-8);
            vmax = vmax.max(v);
            pmax = pmax.max(p);
            drms = drms.max(r.divergence_rms_upper);
            dmax = dmax.max(r.divergence_max_upper);
            imax = imax.max(r.iterations);
        }
        eprintln!(
            "1000 carryover n{n}: speed {vmax:e}, pressure {pmax:e}, RMS {drms:e}, max {dmax:e}, max iterations {imax}, scratch bytes {}, seconds {}",
            scratch.len() * 8,
            start.elapsed().as_secs_f64()
        );
    }
}
fn modal(n: usize, ax: usize, az: usize) -> (State, f64, f64) {
    let g = grid(n);
    let mut s = State::new(g);
    let h = 1. / n as f64;
    let pi = std::f64::consts::PI;
    let kx = 2. * pi * ax as f64;
    let ky = pi;
    let kz = 2. * pi * az as f64;
    let kap = [kx, ky, kz].map(|k| 2. * (k * h / 2.).sin() / h);
    let c = (kx * kap[0] + ky * kap[1] + kz * kap[2]) / kap.iter().map(|x| x * x).sum::<f64>();
    for k in 0..n {
        for j in 0..n / 2 {
            for i in 0..=n {
                let (x, y, z) = (i as f64 * h, (j as f64 + 0.5) * h, (k as f64 + 0.5) * h);
                // Exact seam replication avoids testing sin(2pi) argument roundoff.
                let x = if i == n { 0. } else { x };
                s.f[0][g.u_index(i, j, k)] =
                    0.1 - 0.01 * kx * (kx * x).sin() * (ky * y).cos() * (kz * z).cos();
            }
        }
    }
    for k in 0..n {
        for j in 1..=n / 2 {
            for i in 0..n {
                let (x, y, z) = ((i as f64 + 0.5) * h, j as f64 * h, (k as f64 + 0.5) * h);
                s.f[1][g.v_index(i, j, k)] =
                    -0.01 * ky * (kx * x).cos() * (ky * y).sin() * (kz * z).cos();
            }
        }
    }
    for k in 0..=n {
        for j in 0..n / 2 {
            for i in 0..n {
                let (x, y, z) = (
                    (i as f64 + 0.5) * h,
                    (j as f64 + 0.5) * h,
                    if k == n { 0. } else { k as f64 * h },
                );
                s.f[2][g.w_index(i, j, k)] =
                    -0.01 * kz * (kx * x).cos() * (ky * y).cos() * (kz * z).sin();
            }
        }
    }
    let initial = s.clone();
    let r = s.run(g, n / 2, PressureOptions::default()).unwrap();
    let mut qe = 0.0_f64;
    let mut ue = 0.0_f64;
    let mut pn = 0.;
    let mut pe = 0.;
    let mut un = 0.;
    let mut ce = 0.;
    let exact = |i: usize, j: usize, k: usize| {
        0.01 * (kx * (i as f64 + 0.5) * h).cos()
            * (ky * (j as f64 + 0.5) * h).cos()
            * (kz * (k as f64 + 0.5) * h).cos()
    };
    for k in 0..n {
        for j in 0..n / 2 {
            for i in 0..n {
                let q = exact(i, j, k);
                let a = s.q[g.cell_index(i, j, k)];
                qe = qe.max((a - c * q).abs());
                pn += q * q;
                pe += (a - q).powi(2);
                let gx = c * (q - exact((i + n - 1) % n, j, k)) / h;
                let gz = c * (q - exact(i, j, (k + n - 1) % n)) / h;
                let gy = if j == 0 {
                    0.
                } else {
                    c * (q - exact(i, j - 1, k)) / h
                };
                for (a, index, grad, base) in [
                    (0, g.u_index(i, j, k), gx, 0.1),
                    (1, g.v_index(i, j, k), gy, 0.),
                    (2, g.w_index(i, j, k), gz, 0.),
                ] {
                    let actual = s.f[a][index];
                    ue = ue.max((actual - (initial.f[a][index] - grad)).abs());
                    let weight = if a == 1 && j == 0 { 0. } else { h * h * h };
                    un += weight * (initial.f[a][index] - base).powi(2);
                    ce += weight * (actual - base).powi(2);
                }
                if j + 1 == n / 2 {
                    let index = g.v_index(i, n / 2, k);
                    let grad = -2. * c * q / h;
                    ue = ue.max((s.f[1][index] - (initial.f[1][index] - grad)).abs());
                    un += 0.5 * h * h * h * initial.f[1][index].powi(2);
                    ce += 0.5 * h * h * h * s.f[1][index].powi(2);
                }
            }
        }
    }
    assert!(qe <= 1e-12, "modal q n{n}: {qe:e}");
    assert!(ue <= 1e-10, "modal u n{n}: {ue:e}");
    let (ep, ev) = ((pe / pn).sqrt(), (ce / un).sqrt());
    eprintln!(
        "modal n{n} modes {ax}/{az}: qmax{qe:e}, umax{ue:e}, continuum p{ep:e} u{ev:e}, iter{} actual div{:e}/{:e}",
        r.iterations, r.divergence_rms_upper, r.divergence_max_upper
    );
    (s, ep, ev)
}
#[test]
fn b2_discrete_modal_oracle_and_continuum_refinement() {
    let mut prev = None;
    for n in [16, 32, 64] {
        let (_, ep, ev) = modal(n, 1, 1);
        if n == 32 {
            assert!(ep <= 0.01 && ev <= 0.01);
        }
        if let Some((p, u)) = prev {
            assert!(ep / p <= 0.4 && ev / u <= 0.4);
        }
        prev = Some((ep, ev));
    }
    modal(16, 1, 2);
}
#[test]
fn quadratic_surface_truncation_is_not_false_roundoff_accuracy() {
    let n = 16;
    let g = grid(n);
    let mut s = State::new(g);
    let h = 1. / n as f64;
    let alpha = 0.125;
    for k in 0..n {
        for j in 1..=n / 2 {
            for i in 0..n {
                s.f[1][g.v_index(i, j, k)] = 2. * alpha * j as f64 * h;
            }
        }
    }
    s.run(g, n / 2, PressureOptions::default()).unwrap();
    for k in 0..n {
        for j in 0..n / 2 {
            for i in 0..n {
                let y = (j as f64 + 0.5) * h;
                let expected = alpha * (y * y - 0.25) - alpha * h * h / 4.;
                assert!((s.q[g.cell_index(i, j, k)] - expected).abs() < 1e-12);
            }
        }
    }
    assert!(max_abs(s.f.iter().flat_map(|x| x.iter().copied())) < 1e-10);
}
#[test]
fn nontrivial_solenoidal_surface_is_not_a_rigid_lid() {
    let n = 4;
    let g = grid(n);
    let mut s = State::new(g);
    let a = 3. / 1024.;
    for k in 0..n {
        for i in 0..=n {
            let sign = if i % 2 == 0 { 1. } else { -1. };
            s.f[0][g.u_index(i, 0, k)] = a * sign;
        }
    }
    for k in 0..n {
        for i in 0..n {
            let sign = if i % 2 == 0 { 1. } else { -1. };
            s.f[1][g.v_index(i, 1, k)] = 2. * a * sign;
        }
    }
    let original = s.f.clone();
    let r = s.run(g, 1, PressureOptions::default()).unwrap();
    assert_eq!(r.iterations, 0);
    assert_eq!(s.f, original);
    assert!(s.q.iter().all(|&x| x == 0.));
    assert!(s.f[1].iter().any(|&x| x != 0.));
    // Future variable-load sign oracle, independently evaluated, NOT a run of
    // an unsupported API. Q_i alternates, q_i=Q_i/3, h=1/4 exactly.
    let h = 0.25;
    let q = a;
    let cells = n * n;
    let e = 1000. / 2.
        * cells as f64
        * (h * h * h * (2. * q / (3. * h)).powi(2)
            + h * h * (h / 2.) * (4. * q / (3. * h)).powi(2));
    let work = 4. / 3. * 1000. * cells as f64 * h * h * q * q / h;
    assert!(work > 0.);
    assert!((work - 2. * e).abs() < 256. * f64::EPSILON * work);
}
#[test]
fn full_liquid_historical_differential_and_harmonic_modes() {
    let [nx, ny, nz] = [13, 11, 9];
    let h = 0.04;
    let g = Grid::new(nx, ny, nz, h).unwrap();
    let mut s = State::new(g);
    let tau = std::f64::consts::TAU;
    let phi = |i: usize, j: usize, k: usize| {
        0.01 * ((tau * i as f64 / nx as f64).cos()
            + 0.3 * (2. * tau * j as f64 / ny as f64).cos()
            + 0.7 * (tau * k as f64 / nz as f64).cos())
    };
    for k in 0..nz {
        for j in 0..ny {
            for i in 0..nx {
                let p = phi(i, j, k);
                s.f[0][g.u_index(i, j, k)] = 0.7 + (p - phi((i + nx - 1) % nx, j, k)) / h;
                s.f[1][g.v_index(i, j, k)] = -0.3 + (p - phi(i, (j + ny - 1) % ny, k)) / h;
                s.f[2][g.w_index(i, j, k)] = 0.2 + (p - phi(i, j, (k + nz - 1) % nz)) / h;
            }
        }
    }
    for k in 0..nz {
        for j in 0..ny {
            s.f[0][g.u_index(nx, j, k)] = s.f[0][g.u_index(0, j, k)];
        }
    }
    for k in 0..nz {
        for i in 0..nx {
            s.f[1][g.v_index(i, ny, k)] = s.f[1][g.v_index(i, 0, k)];
        }
    }
    for j in 0..ny {
        for i in 0..nx {
            s.f[2][g.w_index(i, j, nz)] = s.f[2][g.w_index(i, j, 0)];
        }
    }
    let mut old = s.f.clone();
    let [u, v, w] = &mut old;
    g.project(
        u,
        v,
        w,
        &mut vec![0.; g.workspace_len()],
        StepOptions {
            tolerance: 1e-11,
            max_iterations: 2000,
            ..StepOptions::default()
        },
    )
    .unwrap();
    let r = s.run(g, ny, PressureOptions::default()).unwrap();
    let error = max_abs(
        s.f.iter()
            .flatten()
            .zip(old.iter().flatten())
            .map(|(a, b)| a - b),
    );
    assert!(error <= 1e-10);
    for (a, base) in [0.7, -0.3, 0.2].into_iter().enumerate() {
        assert!(max_abs(s.f[a].iter().map(|x| x - base)) <= 1e-10);
    }
    eprintln!(
        "full differential error{error:e} iter{} numerical mean{:e}",
        r.iterations, r.rhs_mean_removed
    );
    // Uniform acceleration on periodic x is harmonic, NOT pressure-removable.
    let mut s = State::new(g);
    s.f[0].fill(1. + 2.0_f64.powi(-50));
    let before = s.f.clone();
    s.run(g, ny, PressureOptions::default()).unwrap();
    assert_eq!(s.f, before);
    // F2's rounding to quantum 2^-45 changes the x-period despite zero div/curl.
    let period_delta = nx as f64 * h * (1. - (1. + 2.0_f64.powi(-50)));
    assert!(period_delta != 0.);
}
#[test]
fn exact_false_zero_and_rounded_rhs_witnesses() {
    let g = Grid::new(3, 3, 3, 2.0_f64.powi(-20)).unwrap();
    let mut s = State::new(g);
    let vals = [
        [-0.7001439405185668, -0.7888922384715742, 0.5875821108141808],
        [
            -0.48732455285779275,
            -0.7529570932362846,
            0.8901330025498035,
        ],
        [1.1874684933763595, 1.5418493317078588, -1.4777151133639845],
    ];
    for k in 0..3 {
        for j in 0..3 {
            for i in 0..=3 {
                s.f[0][g.u_index(i, j, k)] = vals[0][(i + j + k) % 3];
                s.f[1][g.v_index(j, i, k)] = vals[1][(i + j + k) % 3];
                s.f[2][g.w_index(j, k, i)] = vals[2][(i + j + k) % 3];
            }
        }
    }
    assert_eq!(g.divergence_rms(&s.f[0], &s.f[1], &s.f[2]), 0.);
    let original = s.bits();
    let original_faces: Vec<_> = s.f.iter().flatten().map(|x| x.to_bits()).collect();
    match s.run(g, 3, PressureOptions::default()) {
        Err(_) => assert_eq!(s.bits(), original),
        Ok(r) => {
            assert!(r.divergence_max_upper <= 1e-10);
            assert_ne!(
                s.f.iter()
                    .flatten()
                    .map(|x| x.to_bits())
                    .collect::<Vec<_>>(),
                original_faces
            );
        }
    }
    // Independent exact integer sum witnesses true Linf 2^-32, not zero.
    for (c, expected) in [0_i128, -4, 4].into_iter().enumerate() {
        let integer: i128 = vals
            .iter()
            .map(|a| {
                (a[(c + 1) % 3] * (1_u64 << 54) as f64) as i128
                    - (a[c] * (1_u64 << 54) as f64) as i128
            })
            .sum();
        assert_eq!(integer, expected);
    }
    assert!(2.0_f64.powi(-32) > 1e-10);
    // Closed paired faces with local formation roundoff can yield rounded RHS
    // sum/sumabs=1. It is not a physically incompatible source.
    let g = Grid::new(3, 3, 3, 1.).unwrap();
    let mut s = State::new(g);
    let e = 2.0_f64.powi(-54);
    let a = [[0., 1., 1.], [0., e, 0.], [0., -1., -1.]];
    for k in 0..3 {
        for j in 0..3 {
            for i in 0..=3 {
                s.f[0][g.u_index(i, j, k)] = a[0][(i + j + k) % 3];
                s.f[1][g.v_index(j, i, k)] = a[1][(i + j + k) % 3];
                s.f[2][g.w_index(j, k, i)] = a[2][(i + j + k) % 3];
            }
        }
    }
    // Numerically strict refusal is allowed, but do not label it incompatible.
    if let Err(e) = s.run(g, 3, PressureOptions::default()) {
        assert!(!matches!(e, FluidError::BoundaryViolation));
    }
}
#[test]
fn empty_air_preservation_boundaries_and_atomic_refusals() {
    let g = grid(4);
    let mut s = State::new(g);
    s.f[0].fill(-0.);
    s.f[2].fill(-0.);
    let before = s.f.clone();
    let r = s.run(g, 0, PressureOptions::default()).unwrap();
    assert_eq!(r.liquid_cells, 0);
    assert_eq!(r.iterations, 0);
    assert_eq!(
        s.f.iter()
            .flatten()
            .map(|x| x.to_bits())
            .collect::<Vec<_>>(),
        before
            .iter()
            .flatten()
            .map(|x| x.to_bits())
            .collect::<Vec<_>>()
    );
    assert!(s.p.iter().all(|&x| x == 0.));
    let mut s = modal(16, 1, 2).0;
    let g = grid(16);
    let mut p = State::new(g);
    hydro_predict(&mut p, g, 16, 8);
    // Deliberately use a multimode predictor for maxiter=1, not an eigenmode.
    for (a, b) in p.f.iter_mut().flatten().zip(s.f.iter().flatten()) {
        *a += b;
    }
    let bits = p.bits();
    assert!(
        p.run(
            g,
            8,
            PressureOptions {
                max_iterations: 1,
                ..PressureOptions::default()
            }
        )
        .is_err()
    );
    assert_eq!(p.bits(), bits);
    for case in 0..6 {
        s = State::new(g);
        hydro_predict(&mut s, g, 16, 8);
        let mut o = PressureOptions::default();
        let mut scratch = vec![0.; g.pressure_workspace_len().unwrap()];
        match case {
            0 => s.f[1][g.v_index(0, 0, 0)] = f64::from_bits(1),
            1 => s.f[0][g.u_index(16, 0, 0)] = -0.,
            2 => o.dt = 0.,
            3 => o.density = f64::INFINITY,
            4 => {
                scratch.pop();
            }
            _ => {
                o.density = 1e308;
                o.dt = 1e-308;
            }
        }
        let bits = s.bits();
        assert!(s.run_with(g, 8, o, &mut scratch).is_err());
        assert_eq!(s.bits(), bits);
    }
    // Pressure conversion overflows only after a solve: late rollback.
    let mut s = State::new(g);
    hydro_predict(&mut s, g, 16, 8);
    let bits = s.bits();
    let o = PressureOptions {
        density: 1e308,
        dt: 1.0,
        surface_pressure: 1.79e308,
        ..PressureOptions::default()
    };
    assert_eq!(
        s.run(g, 8, o).unwrap_err(),
        FluidError::NonFinite("absolute pressure")
    );
    assert_eq!(s.bits(), bits);
}
#[test]
fn b4_independent_energy_residual_rounding_flux_and_curl() {
    let n = 16;
    let m = n / 2;
    let h = 1. / n as f64;
    let g = grid(n);
    // Build a general, non-eigenmode predictor independent of the stencil.
    let mut before = State::new(g);
    for k in 0..n {
        for j in 0..m {
            for i in 0..=n {
                let x = if i == n { 0. } else { i as f64 };
                before.f[0][g.u_index(i, j, k)] =
                    0.1 + 0.02 * (x + 3. * j as f64 + 5. * k as f64).sin();
            }
        }
    }
    for k in 0..n {
        for j in 1..=m {
            for i in 0..n {
                before.f[1][g.v_index(i, j, k)] =
                    0.01 * (2. * i as f64 + j as f64 + 3. * k as f64).cos();
            }
        }
    }
    for k in 0..=n {
        for j in 0..m {
            for i in 0..n {
                let z = if k == n { 0. } else { k as f64 };
                before.f[2][g.w_index(i, j, k)] = 0.03 * (4. * i as f64 + 2. * j as f64 + z).cos();
            }
        }
    }
    let mut s = before.clone();
    let r = s.run(g, m, PressureOptions::default()).unwrap();
    let rho = 1000.;
    let (
        mut est,
        mut epl,
        mut ed,
        mut rounding,
        mut work,
        mut total_div,
        mut surface,
        mut flux_scale,
    ) = (0., 0., 0., 0., 0., 0., 0., 0.);
    let q = |i: usize, j: usize, k: usize| s.q[g.cell_index(i, j, k)];
    for k in 0..n {
        for j in 0..m {
            for i in 0..n {
                let a = q(i, j, k);
                let entries = [
                    (
                        0,
                        g.u_index(i, j, k),
                        h,
                        -(a - q((i + n - 1) % n, j, k)) / h,
                    ),
                    (
                        2,
                        g.w_index(i, j, k),
                        h,
                        -(a - q(i, j, (k + n - 1) % n)) / h,
                    ),
                    (
                        1,
                        g.v_index(i, j, k),
                        if j == 0 { 0. } else { h },
                        if j == 0 {
                            0.
                        } else {
                            -(a - q(i, j - 1, k)) / h
                        },
                    ),
                ];
                let mut energy = |axis: usize, index: usize, ell: f64, ideal: f64| {
                    let old = before.f[axis][index];
                    let new = s.f[axis][index];
                    let delta = new - old;
                    let mass = rho * h * h * ell;
                    est += 0.5 * mass * old * old;
                    epl += 0.5 * mass * new * new;
                    ed += 0.5 * mass * delta * delta;
                    rounding += mass * new * (delta - ideal);
                };
                for (a, b, c, d) in entries {
                    energy(a, b, c, d);
                }
                if j + 1 == m {
                    energy(1, g.v_index(i, m, k), h / 2., 2. * a / h);
                    surface += h * h * s.f[1][g.v_index(i, m, k)];
                }
                let values = [
                    s.f[0][g.u_index(i + 1, j, k)],
                    -s.f[0][g.u_index(i, j, k)],
                    s.f[1][g.v_index(i, j + 1, k)],
                    -s.f[1][g.v_index(i, j, k)],
                    s.f[2][g.w_index(i, j, k + 1)],
                    -s.f[2][g.w_index(i, j, k)],
                ];
                let incidence = values.iter().sum::<f64>() * h * h;
                work += rho * a * incidence;
                total_div += incidence;
                flux_scale += values.iter().map(|x| x.abs() * h * h).sum::<f64>();
            }
        }
    }
    let error = (epl - est + ed - work - rounding).abs();
    let budget = 1e-11 * (est + ed);
    assert!(error <= budget, "energy {error:e} > {budget:e}");
    assert!(epl <= est + work.abs() + rounding.abs() + budget);
    assert!((total_div - surface).abs() <= 256. * f64::EPSILON * flux_scale);
    let mut curlmax = 0.0_f64;
    for k in 0..n {
        for j in 0..m {
            for i in 0..n {
                let ip = (i + 1) % n;
                let kp = (k + 1) % n;
                // Four-velocity closed x-z loop on liquid centres. Correction only.
                let du = |i, j, k| s.f[0][g.u_index(i, j, k)] - before.f[0][g.u_index(i, j, k)];
                let dw = |i, j, k| s.f[2][g.w_index(i, j, k)] - before.f[2][g.w_index(i, j, k)];
                let curl = (du(ip, j, k) + dw(ip, j, kp) - du(ip, j, kp) - dw(i, j, kp)) / h;
                curlmax = curlmax.max(curl.abs());
            }
        }
    }
    assert!(curlmax <= 1e-9);
    eprintln!(
        "energy E*={est:e} E+={epl:e} delta={ed:e} residualwork={work:e} roundingwork={rounding:e} defect={error:e}; flux identity {:e}; curlmax={curlmax:e}; div{:e}",
        (total_div - surface).abs(),
        r.divergence_max_upper
    );
}
#[test]
fn anisotropic_slab_inactive_air_and_full_wall_gauge() {
    let (nx, ny, nz, m, h) = (5, 6, 7, 3, 0.125);
    let g = Grid::with_boundaries(nx, ny, nz, h, [Axis::Periodic, WALL, Axis::Periodic]).unwrap();
    let mut s = State::new(g);
    for k in 0..nz {
        for j in m..ny {
            for i in 0..=nx {
                s.f[0][g.u_index(i, j, k)] = -0.25;
            }
        }
    }
    for k in 0..=nz {
        for j in m..ny {
            for i in 0..nx {
                s.f[2][g.w_index(i, j, k)] = -0.;
            }
        }
    }
    for k in 0..nz {
        for j in m + 1..ny {
            for i in 0..nx {
                s.f[1][g.v_index(i, j, k)] = 0.5;
            }
        }
    }
    for k in 0..nz {
        for j in 1..=m {
            for i in 0..nx {
                s.f[1][g.v_index(i, j, k)] = -0.0981;
            }
        }
    }
    let before = s.f.clone();
    s.run(g, m, PressureOptions::default()).unwrap();
    for k in 0..nz {
        for j in m..ny {
            for i in 0..=nx {
                assert_eq!(
                    s.f[0][g.u_index(i, j, k)].to_bits(),
                    before[0][g.u_index(i, j, k)].to_bits()
                );
            }
        }
    }
    for k in 0..=nz {
        for j in m..ny {
            for i in 0..nx {
                assert_eq!(
                    s.f[2][g.w_index(i, j, k)].to_bits(),
                    before[2][g.w_index(i, j, k)].to_bits()
                );
            }
        }
    }
    for k in 0..nz {
        for j in m + 1..=ny {
            for i in 0..nx {
                assert_eq!(
                    s.f[1][g.v_index(i, j, k)].to_bits(),
                    before[1][g.v_index(i, j, k)].to_bits()
                );
            }
        }
    }
    let mut s = State::new(g);
    for k in 0..nz {
        for j in 1..ny {
            for i in 0..nx {
                s.f[1][g.v_index(i, j, k)] = -0.0981;
            }
        }
    }
    let r = s
        .run(
            g,
            ny,
            PressureOptions {
                reference_pressure: 42.,
                ..PressureOptions::default()
            },
        )
        .unwrap();
    assert_eq!(r.datum_pa, 42.);
    assert!(s.q.iter().sum::<f64>().abs() < 1e-12);
    assert!(max_abs(s.f.iter().flatten().copied()) < 1e-10);
    for k in 0..nz {
        for j in 0..ny {
            for i in 0..nx {
                let expected = 0.0981 * ((ny as f64 / 2.) - (j as f64 + 0.5)) * h;
                assert!((s.q[g.cell_index(i, j, k)] - expected).abs() < 1e-12);
            }
        }
    }
}
