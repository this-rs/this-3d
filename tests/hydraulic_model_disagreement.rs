use this_3d::hydraulic::SubmergedLink;
#[derive(Clone, Copy, Debug)]
struct Fixture {
    area: [f64; 2],
    start: [f64; 2],
    top: f64,
    opening: f64,
    cd: f64,
    gravity: f64,
    inertia: f64,
    time: f64,
}
fn energy(f: Fixture, u: f64, q: f64) -> f64 {
    let a = f.start[0] - u / f.area[0];
    let b = f.start[1] + u / f.area[1];
    f.gravity * (f.area[0] * a * a + f.area[1] * b * b) / 2. + f.inertia * q * q / (2. * f.opening)
}
fn rate(f: Fixture, u: f64, q: f64) -> (f64, f64) {
    let h = f.start[0] - f.start[1] - u * (1. / f.area[0] + 1. / f.area[1]);
    let resistance = q * q.abs() / (2. * f.gravity * (f.cd * f.opening).powi(2));
    (q, f.gravity * f.opening / f.inertia * (h - resistance))
}
fn transient(f: Fixture, n: usize) -> Option<(f64, f64)> {
    let mut u = 0.;
    let mut q = 0.;
    let dt = f.time / n as f64;
    let e0 = energy(f, u, q);
    for _ in 0..n {
        let (a, b) = rate(f, u, q);
        let (c, d) = rate(f, u + a * dt / 2., q + b * dt / 2.);
        let (e, g) = rate(f, u + c * dt / 2., q + d * dt / 2.);
        let (i, j) = rate(f, u + e * dt, q + g * dt);
        u += dt * (a + 2. * c + 2. * e + i) / 6.;
        q += dt * (b + 2. * d + 2. * g + j) / 6.;
        if !q.is_finite()
            || f.start[0] - u / f.area[0] <= f.top
            || f.start[1] + u / f.area[1] <= f.top
            || energy(f, u, q) > e0 + 1e-8
        {
            return None;
        }
    }
    Some((u, q))
}
fn quasi(f: Fixture, n: usize) -> Option<f64> {
    let l = SubmergedLink::new(f.area, f.top, f.opening, f.cd, f.gravity).ok()?;
    let mut h = f.start;
    let mut total = 0.;
    for _ in 0..n {
        total += l.advance(&mut h, f.time / n as f64).ok()?.volume_0_to_1_m3;
    }
    assert!((f.area[0] * (h[0] - f.start[0]) + f.area[1] * (h[1] - f.start[1])).abs() < 1e-12);
    Some(total)
}
fn search(area: [f64; 2], low: f64, offset: f64) -> (usize, Fixture, f64, f64) {
    let mut best = None;
    let mut considered = 0;
    for head in [0.1, 0.2, 0.4, 0.6] {
        for opening in [0.005, 0.01, 0.015] {
            for inertia in [0.2, 0.4, 0.8] {
                for time in [0.2, 0.4, 0.6, 0.8] {
                    let f = Fixture {
                        area,
                        start: [low + head + offset, low],
                        top: 0.1,
                        opening,
                        cd: 0.63,
                        gravity: 9.81,
                        inertia,
                        time,
                    };
                    if let (Some(a), Some((b, _))) = (quasi(f, 1), transient(f, 256)) {
                        considered += 1;
                        let err = (a - b).abs();
                        if best.as_ref().is_none_or(|(e, _, _, _)| err > *e) {
                            best = Some((err, f, a, b))
                        }
                    }
                }
            }
        }
    }
    let (_, f, a, b) = best.unwrap();
    (considered, f, a, b)
}
#[test]
fn same_start_separates_hypothesis_from_step_size() {
    for (area, low, offset) in [([0.8, 1.6], 0.35, 0.), ([1.2, 0.95], 0.29, 0.03)] {
        let (n, f, a, b) = search(area, low, offset);
        assert!(n > 100);
        let q2 = quasi(f, 32).unwrap();
        let b2 = transient(f, 512).unwrap().0;
        let b3 = transient(f, 1024).unwrap().0;
        let delta = (a - b3).abs();
        assert!(delta > 1e-3);
        assert!((a - q2).abs().max((b - b2).abs()).max((b2 - b3).abs()) < delta * 1e-4);
        let mut equal = f;
        equal.start = [low, low];
        assert_eq!(quasi(equal, 1).unwrap(), 0.);
        assert_eq!(transient(equal, 512).unwrap().0, 0.);
        let mut dry = f;
        dry.start[1] = 0.05;
        assert!(quasi(dry, 1).is_none());
        assert!(transient(dry, 512).is_none());
        println!(
            "considered {n} config {f:?} base={a:.12} alternate={b3:.12} delta={delta:.12} refine={:.3e}",
            (a - q2).abs().max((b2 - b3).abs())
        );
    }
}
