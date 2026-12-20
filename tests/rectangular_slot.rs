use this_3d::hydraulic::{ExchangeError, RectangularSlot, SubmergedLink};

const A: [f64; 2] = [0.8, 1.6];
const SILL: f64 = 0.1;
const TOP: f64 = 0.3;
const WIDTH: f64 = 0.2;
const CD: f64 = 0.63;
const G: f64 = 9.81;

fn model() -> RectangularSlot {
    RectangularSlot::new(A, SILL, TOP, WIDTH, CD, G).unwrap()
}

// Sample pressure directly, without using the production integral. Split
// at wet/dry knots so discontinuities in derivatives are not hidden by
// sampling error. RK4 below evolves the two-volume reference independently.
fn strips(a: f64, b: f64) -> f64 {
    let mut breaks = [SILL, TOP, a.clamp(SILL, TOP), b.clamp(SILL, TOP)];
    breaks.sort_by(f64::total_cmp);
    breaks
        .windows(2)
        .map(|ends| {
            let dz = (ends[1] - ends[0]) / 512.;
            let flow = (0..512)
                .map(|i| {
                    let z = ends[0] + (f64::from(i) + 0.5) * dz;
                    let dp = 1000. * G * ((a - z).max(0.) - (b - z).max(0.));
                    dp.signum() * (2. * dp.abs() / 1000.).sqrt()
                })
                .sum::<f64>();
            WIDTH * CD * dz * flow
        })
        .sum()
}

fn runge_kutta(start: [f64; 2], time: f64) -> [f64; 2] {
    let mut v = [A[0] * start[0], A[1] * start[1]];
    let dt = time / 2048.;
    for _ in 0..2048 {
        let q = |x: f64| strips((v[0] - x) / A[0], (v[1] + x) / A[1]);
        let k1 = q(0.);
        let k2 = q(dt * k1 / 2.);
        let k3 = q(dt * k2 / 2.);
        let k4 = q(dt * k3);
        let transfer = dt * (k1 + 2. * (k2 + k3) + k4) / 6.;
        v[0] -= transfer;
        v[1] += transfer;
    }
    v
}

#[test]
fn matches_pressure_strips_and_both_limits() {
    let m = model();
    for a in [0.04, SILL, 0.13, 0.21, TOP, 0.37, 0.8] {
        for b in [0., SILL, 0.19, 0.24, TOP, 0.5, 0.8] {
            let q = m.discharge([a, b]).unwrap();
            assert!((q - strips(a, b)).abs() < 5e-7, "{a} {b}: {q}");
            assert_eq!(q, -m.discharge([b, a]).unwrap());
        }
    }

    let free = WIDTH * CD * (2. * G).sqrt() * (2. / 3.) * (0.24 - SILL).powf(1.5);
    assert!((m.discharge([0.24, 0.02]).unwrap() - free).abs() < 8. * f64::EPSILON * free);
    let linked = SubmergedLink::new(A, TOP, WIDTH * (TOP - SILL), CD, G).unwrap();
    let mut h = [0.8, 0.4];
    let mut other = h;
    assert_eq!(m.advance(&mut h, 5.), linked.advance(&mut other, 5.));
    assert_eq!(h, other);

    for edge in [SILL, TOP] {
        let midpoint = m.discharge([0.8, edge]).unwrap();
        for nearby in [edge - 1e-10, edge + 1e-10] {
            assert!((m.discharge([0.8, nearby]).unwrap() - midpoint).abs() < 1e-10);
        }
    }
}

#[test]
fn fills_past_both_aperture_edges_and_converges_conservatively() {
    let start = [0.9, 0.05];
    let time = 8.;
    let prior_total = A[0] * start[0] + A[1] * start[1];
    let reference = runge_kutta(start, time);
    let energy = |h: [f64; 2]| 500. * G * (A[0] * h[0] * h[0] + A[1] * h[1] * h[1]);
    let mut prior_error = f64::INFINITY;
    for n in [32, 128, 512] {
        let mut h = start;
        let mut received = 0.;
        let mut seen_partial = false;
        for _ in 0..n {
            let before = energy(h);
            received += model()
                .advance(&mut h, time / f64::from(n))
                .unwrap()
                .volume_0_to_1_m3;
            assert!(h[0] >= h[1] && energy(h) <= before + 1e-12);
            assert!((A[0] * h[0] + A[1] * h[1] - prior_total).abs() <= 2e-15);
            seen_partial |= (SILL..TOP).contains(&h[1]);
        }
        assert!(seen_partial && h[1] > TOP);
        assert!((received - A[1] * (h[1] - start[1])).abs() < 2e-15);
        let error = (A[0] * h[0] - reference[0]).abs();
        assert!(error < prior_error * 0.27, "{n}: {error}");
        prior_error = error;
        println!("{n} steps: {received:.12} m³, error {error:.12} m³, final heights {h:?}");
    }
    assert!(prior_error < 0.00021);
}

#[test]
fn reverse_side_relabel_has_the_same_receipt_and_surfaces() {
    let mut left = [0.61, 0.21];
    let mut right = [left[1], left[0]];
    let flipped = RectangularSlot::new([A[1], A[0]], SILL, TOP, WIDTH, CD, G).unwrap();
    let direct = model().advance(&mut left, 1.75).unwrap().volume_0_to_1_m3;
    let reverse = flipped.advance(&mut right, 1.75).unwrap().volume_0_to_1_m3;
    assert_eq!(direct, -reverse);
    assert_eq!(left, [right[1], right[0]]);
    let q_end = model().discharge(left).unwrap();
    assert!((direct - 1.75 * q_end).abs() < 1e-14);
}

#[test]
fn closed_dry_sill_near_balance_and_validation() {
    for slot in [
        RectangularSlot::new(A, SILL, TOP, 0., CD, G).unwrap(),
        RectangularSlot::new(A, SILL, TOP, WIDTH, CD, 0.).unwrap(),
    ] {
        let mut h = [0.8, 0.2];
        assert_eq!(slot.advance(&mut h, 3600.).unwrap().volume_0_to_1_m3, 0.);
        assert_eq!(h, [0.8, 0.2]);
    }
    let mut dry = [SILL, 0.02];
    assert_eq!(model().advance(&mut dry, 1.).unwrap().volume_0_to_1_m3, 0.);
    let mut h = [0.02, 0.115];
    let receipt = model().advance(&mut h, 3600.).unwrap();
    assert!(receipt.volume_0_to_1_m3 < 0. && h[1] > SILL && h[1] < 0.115 && h[0] < SILL);
    let mut near = [0.2, 0.2_f64.next_down()];
    model().advance(&mut near, 3600.).unwrap();
    assert!(near[0] >= near[1]);
    let mut invalid = [0.9, f64::NAN];
    let before = invalid.map(f64::to_bits);
    assert_eq!(
        model().advance(&mut invalid, 1.),
        Err(ExchangeError::Surface)
    );
    assert_eq!(invalid.map(f64::to_bits), before);
    assert_eq!(model().advance(&mut dry, -1.), Err(ExchangeError::TimeStep));
    assert_eq!(dry, [SILL, 0.02]);
}

#[test]
fn slot_root_reuse_preserves_native_binary64_results_across_the_sill() {
    // Measured on the previous kernel, not rounded decimal expectations.
    // Includes dry receiver, same level as the sill, partially wet and reverse.
    let m = model();
    for (heights, expected) in [
        (
            [0.38, 0.04],
            [
                0x3fa7ea2093584395,
                0x3f9da8ef3197407f,
                0x3fd600b8d53ee748,
                0x3fadbfac072d58a2,
            ],
        ),
        (
            [0.38, 0.1],
            [
                0x3fa7ea2093584395,
                0x3f9d99b13ce3b2f3,
                0x3fd601e9ac5cee57,
                0x3fbe399d4b1d2d90,
            ],
        ),
        (
            [0.38, 0.18],
            [
                0x3fa6f3aa477ba147,
                0x3f9bb63addeff005,
                0x3fd627aeebc7f992,
                0x3fc9347a09fa95ca,
            ],
        ),
        (
            [0.21, 0.12],
            [
                0x3f8b6ea726f3e86f,
                0x3f806d3e2f3b29cf,
                0x3fc998bed263db9d,
                0x3fc0006d639adefe,
            ],
        ),
        (
            [0.18, 0.38],
            [
                0xbfa6f3aa477ba147,
                0xbf9c9e25f482d88d,
                0x3fcb82f35ed848e0,
                0x3fd733be09919bdc,
            ],
        ),
    ] {
        let q = m.discharge(heights).unwrap();
        let mut next = heights;
        let v = m.advance(&mut next, 0.7).unwrap().volume_0_to_1_m3;
        assert_eq!(
            [
                q.to_bits(),
                v.to_bits(),
                next[0].to_bits(),
                next[1].to_bits()
            ],
            expected
        );
    }
}

#[test]
fn slot_starting_at_the_top_uses_the_fully_wet_solution() {
    let m = model();
    let start = [0.38_f64, TOP];
    assert_eq!(m.discharge(start).unwrap().to_bits(), 0x3fa02a234f4bf3bc);
    let dt = 0.7;
    // Above the lip (including equality), the whole opening sees the same
    // head. With alpha = 1/A0 + 1/A1, sqrt(head) decreases linearly in time.
    let alpha = A[0].recip() + A[1].recip();
    let head = start[0] - start[1];
    let k = CD * WIDTH * (TOP - SILL) * (2. * G).sqrt();
    let final_root = (head.sqrt() - 0.5 * alpha * k * dt).max(0.);
    let expected = (head - final_root * final_root) / alpha;
    let mut next = start;
    let v = m.advance(&mut next, dt).unwrap().volume_0_to_1_m3;
    assert!((v - expected).abs() < 2e-15, "{v:?} vs {expected:?}");
    assert!((next[0] - (start[0] - expected / A[0])).abs() < 2e-15);
    assert!((next[1] - (start[1] + expected / A[1])).abs() < 2e-15);
}
