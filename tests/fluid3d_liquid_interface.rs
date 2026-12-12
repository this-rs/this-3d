use this_3d::fluid::{FluidError, StepOptions};
use this_3d::fluid3d::{
    Axis, Grid, LiquidInterface, PressureFields, PressureOptions, PressureReport, Slip,
};
const WALL: Axis = Axis::Walls {
    low: Slip::Free,
    high: Slip::Free,
};
#[derive(Clone, Copy)]
struct Domain {
    n: [usize; 3],
    h: f64,
    bc: [Axis; 3],
}
impl Domain {
    fn grid(self) -> Grid {
        Grid::with_boundaries(self.n[0], self.n[1], self.n[2], self.h, self.bc).unwrap()
    }
    fn cell(self, p: [usize; 3]) -> usize {
        p[0] + self.n[0] * (p[1] + self.n[1] * p[2])
    }
    fn centres(self, mut f: impl FnMut([usize; 3], [f64; 3])) {
        for k in 0..self.n[2] {
            for j in 0..self.n[1] {
                for i in 0..self.n[0] {
                    f([i, j, k], [i, j, k].map(|p| (p as f64 + 0.5) * self.h));
                }
            }
        }
    }
    // Independent face-centric enumeration. Skips duplicate high periodic face.
    fn faces(
        self,
        mut f: impl FnMut(usize, usize, Option<usize>, Option<usize>, Option<usize>, [f64; 3]),
    ) {
        let g = self.grid();
        for a in 0..3 {
            let mut extent = self.n;
            extent[a] += 1;
            for k in 0..extent[2] {
                for j in 0..extent[1] {
                    for i in 0..extent[0] {
                        let p = [i, j, k];
                        let at = p[a];
                        if at == self.n[a] && self.bc[a] == Axis::Periodic {
                            continue;
                        }
                        let index = |p: [usize; 3]| match a {
                            0 => g.u_index(p[0], p[1], p[2]),
                            1 => g.v_index(p[0], p[1], p[2]),
                            _ => g.w_index(p[0], p[1], p[2]),
                        };
                        let mut lo = p;
                        let mut hi = p;
                        let l = if at > 0 {
                            lo[a] -= 1;
                            Some(self.cell(lo))
                        } else if self.bc[a] == Axis::Periodic {
                            lo[a] = self.n[a] - 1;
                            Some(self.cell(lo))
                        } else {
                            None
                        };
                        let r = if at < self.n[a] {
                            Some(self.cell(hi))
                        } else {
                            None
                        };
                        let twin = if at == 0 && self.bc[a] == Axis::Periodic {
                            hi[a] = self.n[a];
                            Some(index(hi))
                        } else {
                            None
                        };
                        let mut x = p.map(|p| (p as f64 + 0.5) * self.h);
                        x[a] = at as f64 * self.h;
                        f(a, index(p), l, r, twin, x);
                    }
                }
            }
        }
    }
}
#[derive(Clone)]
struct Geo {
    mask: Vec<bool>,
    t: [Vec<f64>; 3],
}
impl Geo {
    fn from_phi(
        d: Domain,
        phi: impl Fn([f64; 3]) -> f64,
        theta: impl Fn([f64; 3], usize, bool) -> f64,
    ) -> Self {
        let g = d.grid();
        let mut s = Self {
            mask: vec![false; g.cell_count()],
            t: [
                vec![0.; g.u_len()],
                vec![0.; g.v_len()],
                vec![0.; g.w_len()],
            ],
        };
        d.centres(|p, x| s.mask[d.cell(p)] = phi(x) < 0.);
        d.faces(|a, f, l, r, twin, x| {
            if let (Some(l), Some(r)) = (l, r)
                && s.mask[l] != s.mask[r]
            {
                s.t[a][f] = theta(x, a, s.mask[l]);
                if let Some(t) = twin {
                    s.t[a][t] = s.t[a][f];
                }
            }
        });
        s
    }
    fn plane(d: Domain, c: [f64; 3], height: f64) -> Self {
        let phi = |x: [f64; 3]| x.iter().zip(c).map(|(x, c)| x * c).sum::<f64>() - height;
        Self::from_phi(d, phi, |mut x, a, left| {
            x[a] += if left { -0.5 * d.h } else { 0.5 * d.h };
            -phi(x) / (c[a] * d.h * if left { 1. } else { -1. })
        })
    }
    fn borrow(&self) -> LiquidInterface<'_> {
        LiquidInterface {
            liquid: &self.mask,
            theta_u: &self.t[0],
            theta_v: &self.t[1],
            theta_w: &self.t[2],
        }
    }
    fn counts(&self) -> (usize, usize, f64) {
        let mut min = 1.0_f64;
        let mut total = 0;
        let mut bad = 0;
        for &t in self.t.iter().flatten() {
            if t != 0. {
                total += 1;
                min = min.min(t);
                bad += (!(1. / 16.0..1.0).contains(&t)) as usize;
            }
        }
        (total, bad, min)
    }
}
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
            q: vec![f64::from_bits(0x7ff8000000000031); g.cell_count()],
            p: vec![-0.; g.cell_count()],
        }
    }
    fn bits(&self) -> Vec<u64> {
        self.f
            .iter()
            .flatten()
            .chain(&self.q)
            .chain(&self.p)
            .map(|x| x.to_bits())
            .collect()
    }
    fn run(
        &mut self,
        d: Domain,
        geo: &Geo,
        o: PressureOptions,
    ) -> Result<PressureReport, FluidError> {
        self.with(
            d,
            geo,
            o,
            &mut vec![0.; d.grid().interface_pressure_workspace_len()?],
        )
    }
    fn with(
        &mut self,
        d: Domain,
        geo: &Geo,
        o: PressureOptions,
        scratch: &mut [f64],
    ) -> Result<PressureReport, FluidError> {
        let [u, v, w] = &mut self.f;
        d.grid().project_liquid_interface(
            PressureFields {
                u,
                v,
                w,
                potential: &mut self.q,
                pressure: &mut self.p,
            },
            geo.borrow(),
            scratch,
            o,
        )
    }
    fn predictor(&mut self, d: Domain, geo: &Geo, grad: impl Fn([f64; 3]) -> [f64; 3]) {
        d.faces(|a, f, l, r, twin, x| {
            if let (Some(l), Some(r)) = (l, r)
                && (geo.mask[l] || geo.mask[r])
            {
                self.f[a][f] = grad(x)[a];
                if let Some(t) = twin {
                    self.f[a][t] = self.f[a][f];
                }
            }
        });
    }
}
fn opts() -> PressureOptions {
    PressureOptions::default()
}
fn cube(n: usize) -> Domain {
    Domain {
        n: [n; 3],
        h: 1. / n as f64,
        bc: [WALL; 3],
    }
}
fn max_abs(xs: impl Iterator<Item = f64>) -> f64 {
    xs.map(f64::abs).fold(0., f64::max)
}
fn hydro_check(d: Domain, geo: &Geo, s: &State, c: [f64; 3], height: f64, datum: f64, gate: f64) {
    let mut error = 0.0_f64;
    d.centres(|p, x| {
        let i = d.cell(p);
        if geo.mask[i] {
            let expected =
                datum + 9810. * (height - x.iter().zip(c).map(|(x, c)| x * c).sum::<f64>());
            error = error.max((s.p[i] - expected).abs());
        }
    });
    let speed = max_abs(s.f.iter().flatten().copied());
    assert!(speed <= gate, "speed {speed:e}");
    assert!(error <= 5e-6, "pressure {error:e}");
}
#[test]
fn exact_theta_endpoints_and_atomic_rejections() {
    let d = cube(4);
    let mut geo = Geo::plane(d, [0., 1., 0.], 0.5);
    for t in [
        (1.0_f64 / 16.).next_down(),
        1. / 16.,
        (1.0_f64 / 16.).next_up(),
        (1.0_f64).next_down(),
        1.,
        0.,
        f64::NAN,
        f64::INFINITY,
        -0.1,
    ] {
        for a in &mut geo.t {
            for x in a {
                if *x != 0. {
                    *x = t;
                }
            }
        }
        // reset after t=0/nonfinite rather than derive crossings from values
        let mask = geo.mask.clone();
        d.faces(|a, f, l, r, _, _| {
            if matches!((l,r),(Some(l),Some(r)) if mask[l]!=mask[r]) {
                geo.t[a][f] = t;
            }
        });
        let mut s = State::new(d.grid());
        let before = s.bits();
        let result = s.run(d, &geo, opts());
        if (1. / 16.0..1.0).contains(&t) {
            assert!(result.is_ok(), "theta {t:?}: {result:?}");
        } else {
            assert!(result.is_err());
            assert_eq!(s.bits(), before);
        }
    }
    let good = Geo::plane(d, [0., 1., 0.], 0.5);
    for which in 0..8 {
        let mut geo = good.clone();
        let mut s = State::new(d.grid());
        let mut o = opts();
        match which {
            0 => geo.t[0][0] = f64::NAN,
            1 => geo.mask.pop().map(|_| ()).unwrap(),
            2 => s.f[0][0] = f64::from_bits(1),
            3 => o.density = f64::INFINITY,
            4 => o.dt = 0.,
            5 => o.surface_pressure = f64::NAN,
            6 => geo.t[1].pop().map(|_| ()).unwrap(),
            _ => o.max_iterations = 0,
        }
        let before = s.bits();
        assert!(s.run(d, &geo, o).is_err());
        assert_eq!(s.bits(), before);
    }
}
#[test]
fn hydro_subcell_distances_axes_reflections_and_datum() {
    for axis in 0..3 {
        for sign in [-1., 1.] {
            for theta in [1. / 16., 1. / 8., 1. / 4., 1. / 2., 3. / 4., 15. / 16.] {
                let d = cube(16);
                let mut c = [0.; 3];
                c[axis] = sign;
                let height = if sign > 0. {
                    (7.5 + theta) * d.h
                } else {
                    -(8.5 - theta) * d.h
                };
                let geo = Geo::plane(d, c, height);
                assert_eq!(geo.counts().2, theta);
                let mut s = State::new(d.grid());
                s.predictor(d, &geo, |_| c.map(|v| -0.0981 * v));
                let r = s
                    .run(
                        d,
                        &geo,
                        PressureOptions {
                            surface_pressure: 1234.,
                            reference_pressure: -3.,
                            ..opts()
                        },
                    )
                    .unwrap();
                hydro_check(d, &geo, &s, c, height, 1234., 1e-10);
                assert!(r.divergence_max_upper <= 1e-10);
            }
        }
    }
    // A genuinely inclined plane with gravity normal to it; NOT vertical-g
    // hydrostatics on a sloped free surface. All wall speeds remain eliminated.
    for c in [[0.5, 1., 0.25], [-0.5, 1., 0.25], [0.25, 0.5, 1.]] {
        let d = cube(16);
        let geo = Geo::plane(d, c, 0.75);
        let mut s = State::new(d.grid());
        s.predictor(d, &geo, |_| c.map(|v| -0.0981 * v));
        s.run(d, &geo, opts()).unwrap();
        hydro_check(d, &geo, &s, c, 0.75, 0., 1e-10);
    }
}
#[test]
fn sphere_rejects_complete_n64_and_nonmonotone_fixed_plane() {
    for (n, expected, short) in [(16, 312, 0), (32, 1248, 0), (64, 4872, 360)] {
        let d = cube(n);
        let geo = Geo::from_phi(
            d,
            |x| x.iter().map(|x| (x - 0.5).powi(2)).sum::<f64>() - 0.0625,
            |x, a, left| {
                let other: f64 = (0..3)
                    .filter(|&b| b != a)
                    .map(|b| (x[b] - 0.5).powi(2))
                    .sum();
                let radius = (0.0625 - other).sqrt();
                let centre = x[a] + if left { -d.h / 2. } else { d.h / 2. };
                let root = 0.5 + if left { radius } else { -radius };
                (root - centre).abs() / d.h
            },
        );
        assert_eq!(geo.counts().0, expected);
        assert_eq!(geo.counts().1, short);
        eprintln!(
            "sphere n{n} links={expected} short={short} min={}",
            geo.counts().2
        );
        let mut s = State::new(d.grid());
        let before = s.bits();
        let result = s.run(d, &geo, opts());
        if short > 0 {
            assert!(result.is_err());
            assert_eq!(before, s.bits());
        } else {
            result.unwrap();
        }
    }
    for (n, accept, minimum) in [(16, true, 0.071), (32, false, 0.017), (64, true, 0.159)] {
        let d = cube(n);
        let geo = Geo::plane(d, [0.5, 1., 0.25], 0.731);
        assert!((geo.counts().2 - minimum).abs() < 2e-13);
        let mut s = State::new(d.grid());
        let before = s.bits();
        let result = s.run(d, &geo, opts());
        assert_eq!(result.is_ok(), accept);
        if !accept {
            assert_eq!(before, s.bits());
        }
        eprintln!(
            "fixed .731 n{n} admitted={accept} links/bad/min={:?}",
            geo.counts()
        );
    }
}
#[test]
fn full_empty_harmonic_seams_and_late_rollback() {
    let d = Domain {
        n: [5, 4, 3],
        h: 0.125,
        bc: [Axis::Periodic; 3],
    };
    let g = d.grid();
    let empty = Geo::from_phi(d, |_| 1., |_, _, _| unreachable!());
    let mut s = State::new(g);
    s.f[0].fill(1. + 2.0_f64.powi(-50));
    s.f[2].fill(-0.);
    let before = s.f.clone();
    assert_eq!(s.run(d, &empty, opts()).unwrap().iterations, 0);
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
    let full = Geo::from_phi(d, |_| -1., |_, _, _| unreachable!());
    let mut harmonic = State::new(g);
    harmonic.f = before.clone();
    harmonic.run(d, &full, opts()).unwrap();
    assert_eq!(harmonic.f, before);
    // Multi-mode predictor needs more than one PCG iteration; no eigenmode shortcut.
    d.faces(|a, f, l, r, t, x| {
        if l.is_some() && r.is_some() {
            s.f[a][f] = 0.02 * ((x[(a + 1) % 3] * 19.).cos() + x[a].sin());
            if let Some(t) = t {
                s.f[a][t] = s.f[a][f];
            }
        }
    });
    let input = s.clone();
    let mut historical = s.clone();
    let [u, v, w] = &mut historical.f;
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
    let mut low = s.clone();
    let before = low.bits();
    assert!(
        low.run(
            d,
            &full,
            PressureOptions {
                max_iterations: 1,
                ..opts()
            }
        )
        .is_err()
    );
    assert_eq!(before, low.bits());
    s.run(d, &full, opts()).unwrap();
    assert!(
        max_abs(
            s.f.iter()
                .flatten()
                .zip(historical.f.iter().flatten())
                .map(|(a, b)| a - b)
        ) < 1e-10
    );
    for late in 0..4 {
        let mut s = input.clone();
        let mut o = opts();
        match late {
            0 => o.max_tolerance = 1e-30,
            1 => o.density = 1e308,
            2 => o.reference_pressure = 1e308,
            _ => o.solver_tolerance = 1e-300,
        }
        // huge reference alone is representable and can legitimately succeed;
        // conversion overflow uses a huge density/dt, while rejection stays atomic.
        if late == 2 {
            o.dt = 1e-308;
        }
        let before = s.bits();
        assert!(s.run(d, &full, o).is_err());
        assert_eq!(before, s.bits());
    }
    let mut bad = input.clone();
    bad.f[0][g.u_index(5, 0, 0)] = bad.f[0][0].next_up();
    let before = bad.bits();
    assert!(bad.run(d, &full, opts()).is_err());
    assert_eq!(bad.bits(), before);
    let mut badgeo = full.clone();
    badgeo.t[0][g.u_index(5, 0, 0)] = -0.;
    let mut s = input;
    let before = s.bits();
    assert!(s.run(d, &badgeo, opts()).is_err());
    assert_eq!(before, s.bits());
}
fn smooth(x: [f64; 3], c: [f64; 3], h: f64) -> (f64, [f64; 3]) {
    let pi = std::f64::consts::PI;
    let t = h - x.iter().zip(c).map(|(x, c)| x * c).sum::<f64>();
    let s = x.map(|x| (pi * x).sin().powi(2));
    let b = s.iter().product::<f64>();
    let q = 0.01 * t * b;
    let grad = core::array::from_fn(|a| {
        0.01 * (-c[a] * b
            + t * pi
                * (2. * pi * x[a]).sin()
                * (0..3).filter(|&b| b != a).map(|b| s[b]).product::<f64>())
    });
    (q, grad)
}
fn refinement(n: usize, c: [f64; 3], height: f64) -> [f64; 4] {
    let d = cube(n);
    let geo = Geo::plane(d, c, height);
    assert_eq!(geo.counts().1, 0);
    assert_eq!(geo.counts().2, 0.125);
    let mut s = State::new(d.grid());
    s.predictor(d, &geo, |x| smooth(x, c, height).1);
    let before = s.clone();
    let r = s.run(d, &geo, opts()).unwrap();
    check_energy_flux(d, &geo, &before, &s);
    let mut ep2 = 0.;
    let mut epinf = 0.0_f64;
    let mut count = 0;
    d.centres(|p, x| {
        let i = d.cell(p);
        if geo.mask[i] {
            let error = (s.q[i] - smooth(x, c, height).0).abs();
            ep2 += error * error;
            epinf = epinf.max(error);
            count += 1;
        }
    });
    let mut eu2 = 0.;
    let mut weight = 0.;
    let mut euinf = 0.0_f64;
    d.faces(|a, f, l, r, _, _| {
        if let (Some(l), Some(r)) = (l, r)
            && (geo.mask[l] || geo.mask[r])
        {
            let ell = if geo.mask[l] && geo.mask[r] {
                1.
            } else {
                geo.t[a][f]
            };
            eu2 += ell * s.f[a][f].powi(2);
            weight += ell;
            euinf = euinf.max(s.f[a][f].abs());
        }
    });
    let uscale = 0.01 * std::f64::consts::PI * 21.0_f64.sqrt() / 2.;
    let errors = [
        (ep2 / count as f64).sqrt() / 0.01,
        epinf / 0.01,
        (eu2 / weight).sqrt() / uscale,
        euinf / uscale,
    ];
    eprintln!(
        "inclined n{n} c={c:?} H{height} links/bad/min={:?} errors={errors:?} iter={} div={:e}/{:e}",
        geo.counts(),
        r.iterations,
        r.divergence_rms_upper,
        r.divergence_max_upper
    );
    errors
}
#[test]
#[ignore = "long P1 n16/32/64 continuum refinement, required exact-head release qualification"]
fn inclined_constant_trace_refinement_all_permutations_and_reflections() {
    for c in [
        [0.5, 1., 0.25],
        [0.5, 0.25, 1.],
        [1., 0.5, 0.25],
        [1., 0.25, 0.5],
        [0.25, 0.5, 1.],
        [0.25, 1., 0.5],
    ] {
        for reflect in [false, true] {
            let (c, height) = if reflect {
                (c.map(|v| -v), 0.75 - c.iter().sum::<f64>())
            } else {
                (c, 0.75)
            };
            let coarse = refinement(16, c, height);
            let _middle = refinement(32, c, height);
            let fine = refinement(64, c, height);
            for a in 0..4 {
                assert!(fine[a] <= if a < 2 { 0.02 } else { 0.05 }, "fine {fine:?}");
                assert!(
                    fine[a] / coarse[a] <= if a < 2 { 0.5 } else { 0.8 },
                    "coarse {coarse:?} fine {fine:?}"
                );
            }
        }
    }
}
#[test]
#[ignore = "long P1 fixed-geometry carry-over release qualification"]
fn hydro_1000_step_carryover() {
    for n in [16, 32, 64] {
        let d = Domain {
            bc: [Axis::Periodic, WALL, Axis::Periodic],
            ..cube(n)
        };
        let height = (n as f64 / 2. - 0.5 + 0.125) * d.h;
        let c = [0., 1., 0.];
        let geo = Geo::plane(d, c, height);
        let mut s = State::new(d.grid());
        let mut scratch = vec![0.; d.grid().interface_pressure_workspace_len().unwrap()];
        let start = std::time::Instant::now();
        let mut iterations = 0;
        let mut rms = 0.0_f64;
        let mut max = 0.0_f64;
        for _ in 0..1000 {
            d.faces(|a, f, l, r, _, _| {
                if a == 1 && matches!((l,r),(Some(l),Some(r)) if geo.mask[l]||geo.mask[r]) {
                    s.f[a][f] -= 0.0981;
                }
            });
            let r = s.with(d, &geo, opts(), &mut scratch).unwrap();
            hydro_check(d, &geo, &s, c, height, 0., 1e-8);
            iterations = iterations.max(r.iterations);
            rms = rms.max(r.divergence_rms_upper);
            max = max.max(r.divergence_max_upper);
        }
        eprintln!(
            "P1 1000 carryover n{n} itermax={iterations} RMSupper={rms:e} maxupper={max:e} scratch={} doubles bytes={} seconds={}",
            scratch.len(),
            scratch.len() * 8,
            start.elapsed().as_secs_f64()
        );
    }
}

#[test]
fn exact_rational_dense_oracles_and_discrete_energy_flux() {
    // Generated by standalone Fraction Gaussian elimination and face assembly,
    // not by the production stencil or iterative solver. --check is in CI.
    let mut lines = include_str!("data/liquid-interface-rational.txt").lines();
    for case in 0..5 {
        let header: Vec<_> = lines.next().unwrap().split_whitespace().collect();
        assert_eq!(header[1].parse::<usize>().unwrap(), case);
        let d = Domain {
            n: [3, 4, 5],
            h: header[2].parse().unwrap(),
            bc: if case == 3 {
                [Axis::Periodic; 3]
            } else {
                [Axis::Periodic, WALL, Axis::Periodic]
            },
        };
        let mask: Vec<bool> = lines
            .next()
            .unwrap()
            .split_whitespace()
            .map(|x| x == "1")
            .collect();
        let values = |line: &str| {
            line.split_whitespace()
                .map(|x| x.parse::<f64>().unwrap())
                .collect::<Vec<_>>()
        };
        let mut geo = Geo {
            mask,
            t: core::array::from_fn(|_| values(lines.next().unwrap())),
        };
        let mut s = State::new(d.grid());
        s.f = core::array::from_fn(|_| values(lines.next().unwrap()));
        let expected_q = values(lines.next().unwrap());
        let expected_u: [Vec<f64>; 3] = core::array::from_fn(|_| values(lines.next().unwrap()));
        let initial = s.clone();
        let report = s.run(d, &geo, opts()).unwrap();
        let qerror = max_abs(s.q.iter().zip(&expected_q).map(|(a, b)| a - b));
        let uerror = max_abs(
            s.f.iter()
                .flatten()
                .zip(expected_u.iter().flatten())
                .map(|(a, b)| a - b),
        );
        assert!(qerror < 1e-12, "case{case} q{qerror:e}");
        assert!(uerror < 1e-10, "case{case} u{uerror:e}");
        let (mut e0, mut e1, mut ed, mut work, mut rounding, mut magnitude, mut boundary) =
            (0., 0., 0., 0., 0., 0., 0.);
        d.faces(|a, f, l, r, _, _| {
            if let (Some(l), Some(r)) = (l, r)
                && (geo.mask[l] || geo.mask[r])
            {
                let ell = d.h
                    * if geo.mask[l] && geo.mask[r] {
                        1.
                    } else {
                        geo.t[a][f]
                    };
                let mass = 1000. * d.h * d.h * ell;
                let du = s.f[a][f] - initial.f[a][f];
                let grad = (s.q[l] - s.q[r]) / ell;
                e0 += 0.5 * mass * initial.f[a][f].powi(2);
                e1 += 0.5 * mass * s.f[a][f].powi(2);
                ed += 0.5 * mass * du * du;
                let ql = if geo.mask[l] { s.q[l] } else { 0. };
                let qr = if geo.mask[r] { s.q[r] } else { 0. };
                work += 1000. * d.h * d.h * (ql - qr) * s.f[a][f];
                rounding += mass * s.f[a][f] * (du - grad);
                let flow = d.h * d.h * s.f[a][f];
                magnitude += flow.abs();
                if geo.mask[l] != geo.mask[r] {
                    boundary += if geo.mask[l] { flow } else { -flow };
                }
            }
        });
        assert!((e1 - e0 + ed - work - rounding).abs() <= 1e-11 * (e0 + ed));
        assert!(e1 <= e0 + work.abs() + rounding.abs() + 1e-11 * (e0 + ed));
        let g = d.grid();
        let mut cell_flux = 0.;
        let mut maxdiv = 0.0_f64;
        let mut rms2 = 0.;
        d.centres(|p, _| {
            let c = d.cell(p);
            if geo.mask[c] {
                let [i, j, k] = p;
                let raw = [
                    s.f[0][g.u_index(i + 1, j, k)],
                    -s.f[0][g.u_index(i, j, k)],
                    s.f[1][g.v_index(i, j + 1, k)],
                    -s.f[1][g.v_index(i, j, k)],
                    s.f[2][g.w_index(i, j, k + 1)],
                    -s.f[2][g.w_index(i, j, k)],
                ];
                // Compensated diagnostic here is NOT used to certify the solver.
                let sum = raw.iter().sum::<f64>();
                cell_flux += d.h * d.h * sum;
                maxdiv = maxdiv.max(sum.abs() / d.h);
                rms2 += (sum / d.h).powi(2);
            }
        });
        assert!((cell_flux - boundary).abs() <= 256. * f64::EPSILON * magnitude);
        assert!(maxdiv <= report.divergence_max_upper + 64. * f64::EPSILON);
        assert!(
            (rms2 / report.liquid_cells as f64).sqrt()
                <= report.divergence_rms_upper + 64. * f64::EPSILON
        );
        // Nonzero local surface fluxes are not suppressed as by a rigid lid.
        if case < 3 {
            assert!(max_abs(s.f.iter().flatten().copied()) > 1e-4);
        }
        eprintln!(
            "rational case{case} qmax={qerror:e} umax={uerror:e} energydef={:e} fluxdef={:e}",
            (e1 - e0 + ed - work - rounding).abs(),
            (cell_flux - boundary).abs()
        );
        // Missing workspace is rejected even on an already admissible solution.
        let before = s.bits();
        assert!(s.with(d, &geo, opts(), &mut []).is_err());
        assert_eq!(s.bits(), before);
        geo.mask.clear();
    }
    assert!(lines.next().is_none());
}

#[test]
fn actual_face_false_zero_gate_and_constant_pressure_conversion() {
    let d = Domain {
        n: [3; 3],
        h: 2.0_f64.powi(-20),
        bc: [Axis::Periodic; 3],
    };
    let g = d.grid();
    let geo = Geo::from_phi(d, |_| -1., |_, _, _| unreachable!());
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
    assert!(2.0_f64.powi(-32) > opts().max_tolerance);
    let before = s.bits();
    let faces = s.f.clone();
    match s.run(d, &geo, opts()) {
        Err(_) => assert_eq!(s.bits(), before),
        Ok(r) => {
            assert!(r.divergence_max_upper <= 1e-10);
            assert_ne!(faces, s.f);
        }
    }
    let d = Domain {
        bc: [Axis::Periodic, WALL, Axis::Periodic],
        ..cube(8)
    };
    let geo = Geo::plane(d, [0., 1., 0.], (3.5 + 0.125) * d.h);
    let mut initial = State::new(d.grid());
    initial.predictor(d, &geo, |_| [0., -0.0981, 0.]);
    let mut baseline = None;
    for (reference, surface, rho, dt) in [
        (0., 0., 1000., 0.01),
        (1000., 1000., 1000., 0.01),
        (0., 1000., 1000., 0.01),
        (4., 7., 500., 0.02),
    ] {
        let mut s = initial.clone();
        let r = s
            .run(
                d,
                &geo,
                PressureOptions {
                    reference_pressure: reference,
                    surface_pressure: surface,
                    density: rho,
                    dt,
                    ..opts()
                },
            )
            .unwrap();
        let bits: Vec<_> = s.f.iter().flatten().map(|x| x.to_bits()).collect();
        if let Some(b) = &baseline {
            assert_eq!(&bits, b);
        } else {
            baseline = Some(bits);
        }
        assert_eq!(r.datum_pa, surface);
        d.centres(|p, _| {
            let c = d.cell(p);
            if geo.mask[c] {
                assert!((s.p[c] - (surface + rho / dt * s.q[c])).abs() < 1e-12);
            }
        });
    }
    // Inactive air field (including twins and -0) must be bitwise preserved.
    let mut s = initial;
    s.f[0].fill(-0.);
    let old = s.f.clone();
    s.run(d, &geo, opts()).unwrap();
    d.faces(|a, f, l, r, t, _| {
        if matches!((l,r),(Some(l),Some(r)) if !geo.mask[l]&&!geo.mask[r]) {
            assert_eq!(s.f[a][f].to_bits(), old[a][f].to_bits());
            if let Some(t) = t {
                assert_eq!(s.f[a][t].to_bits(), old[a][t].to_bits());
            }
        }
    });
}

#[test]
fn inclined_coarse_all_orientations_smoke() {
    for c in [
        [0.5, 1., 0.25],
        [0.5, 0.25, 1.],
        [1., 0.5, 0.25],
        [1., 0.25, 0.5],
        [0.25, 0.5, 1.],
        [0.25, 1., 0.5],
    ] {
        for reflect in [false, true] {
            let (c, height) = if reflect {
                (c.map(|v| -v), 0.75 - c.iter().sum::<f64>())
            } else {
                (c, 0.75)
            };
            let e = refinement(16, c, height);
            assert!(e[0] < 0.02 && e[1] < 0.02 && e[2] < 0.05 && e[3] < 0.05);
        }
    }
}

fn check_energy_flux(d: Domain, geo: &Geo, before: &State, after: &State) {
    let (mut e0, mut e1, mut ed, mut work, mut rounding, mut magnitude, mut boundary) =
        (0., 0., 0., 0., 0., 0., 0.);
    d.faces(|a, f, l, r, _, _| {
        if let (Some(l), Some(r)) = (l, r)
            && (geo.mask[l] || geo.mask[r])
        {
            let ell = d.h
                * if geo.mask[l] && geo.mask[r] {
                    1.
                } else {
                    geo.t[a][f]
                };
            let mass = 1000. * d.h * d.h * ell;
            let du = after.f[a][f] - before.f[a][f];
            let grad = (after.q[l] - after.q[r]) / ell;
            e0 += 0.5 * mass * before.f[a][f] * before.f[a][f];
            e1 += 0.5 * mass * after.f[a][f] * after.f[a][f];
            ed += 0.5 * mass * du * du;
            work += 1000. * d.h * d.h * (after.q[l] - after.q[r]) * after.f[a][f];
            rounding += mass * after.f[a][f] * (du - grad);
            let flow = d.h * d.h * after.f[a][f];
            magnitude += flow.abs();
            if geo.mask[l] != geo.mask[r] {
                boundary += if geo.mask[l] { flow } else { -flow };
            }
        }
    });
    assert!((e1 - e0 + ed - work - rounding).abs() <= 1e-11 * (e0 + ed));
    assert!(e1 <= e0 + work.abs() + rounding.abs() + 1e-11 * (e0 + ed));
    let g = d.grid();
    let mut cell_flux = 0.;
    d.centres(|p, _| {
        let [i, j, k] = p;
        if geo.mask[d.cell(p)] {
            let incidence = (after.f[0][g.u_index(i + 1, j, k)] - after.f[0][g.u_index(i, j, k)])
                + (after.f[1][g.v_index(i, j + 1, k)] - after.f[1][g.v_index(i, j, k)])
                + (after.f[2][g.w_index(i, j, k + 1)] - after.f[2][g.w_index(i, j, k)]);
            cell_flux += d.h * d.h * incidence;
        }
    });
    assert!((cell_flux - boundary).abs() <= 256. * f64::EPSILON * magnitude);
}
