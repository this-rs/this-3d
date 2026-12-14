use this_3d::hydraulic::{ExchangeError, SubmergedLink};

const A: [f64; 2] = [0.8, 1.6];
const PORT: f64 = 0.1;
const APERTURE: f64 = 0.016;
const CD: f64 = 0.63;
const G: f64 = 9.81;
const START: [f64; 2] = [0.9, 0.3];

fn model() -> SubmergedLink {
    SubmergedLink::new(A, PORT, APERTURE, CD, G).unwrap()
}

// Reference: independent pressure→velocity calculation and RK4 time
// integration of individual inventories, well before equalization.
fn rk4(mut volumes: [f64; 2], steps: usize, duration: f64) -> [f64; 2] {
    let rhs = |v: [f64; 2]| {
        let pressures = v.map(|value| value * 1000. * G);
        let dp = pressures[0] / A[0] - pressures[1] / A[1];
        let q = dp.signum() * CD * APERTURE * (2. * dp.abs() / 1000.).sqrt();
        [-q, q]
    };
    let dt = duration / steps as f64;
    let add = |v: [f64; 2], k: [f64; 2], dt| [v[0] + k[0] * dt, v[1] + k[1] * dt];
    for _ in 0..steps {
        let k1 = rhs(volumes);
        let k2 = rhs(add(volumes, k1, dt / 2.));
        let k3 = rhs(add(volumes, k2, dt / 2.));
        let k4 = rhs(add(volumes, k3, dt));
        for i in 0..2 {
            volumes[i] += dt * (k1[i] + 2. * k2[i] + 2. * k3[i] + k4[i]) / 6.;
        }
    }
    volumes
}

fn volume(h: [f64; 2]) -> f64 {
    A[0] * h[0] + A[1] * h[1]
}

#[test]
fn pressure_reference_both_directions_and_receipt_balance() {
    for start in [START, [START[1], START[0]], [0.7, 0.6]] {
        let mut surfaces = start;
        let receipt = model().advance(&mut surfaces, 3.).unwrap();
        let init = [start[0] * A[0], start[1] * A[1]];
        let reference = rk4(init, 8192, 3.);
        let errors = [
            surfaces[0] * A[0] - reference[0],
            surfaces[1] * A[1] - reference[1],
        ];
        assert!(errors.iter().all(|e| e.abs() < 3e-13), "{errors:?}");
        let q = receipt.volume_0_to_1_m3;
        assert_eq!(q.is_sign_positive(), start[0] > start[1]);
        assert!((A[0] * (start[0] - surfaces[0]) - q).abs() < 3e-16);
        assert!((A[1] * (surfaces[1] - start[1]) - q).abs() < 3e-16);
        // Potential energy of a constant-area tank is rho*g*A*h²/2.
        let energy = |h: [f64; 2]| 500. * G * (A[0] * h[0] * h[0] + A[1] * h[1] * h[1]);
        assert!(energy(surfaces) < energy(start));
        println!("{start:?} → {surfaces:?}: {q:.12} m³, RK4 errors {errors:?}");
    }
}

#[test]
fn stable_balance_at_and_beyond_equalization_and_under_partition() {
    let mut once = START;
    let mut split = START;
    model().advance(&mut once, 9.).unwrap();
    let mut sum = 0.;
    for _ in 0..900 {
        sum += model().advance(&mut split, 0.01).unwrap().volume_0_to_1_m3;
    }
    assert!(once.iter().zip(split).all(|(a, b)| (a - b).abs() < 3e-14));
    assert!((sum - A[0] * (START[0] - once[0])).abs() < 3e-14);
    for start in [START, [0.3, 0.9], [0.9, 0.9_f64.next_down()]] {
        let mut h = start;
        model().advance(&mut h, 3600.).unwrap();
        assert_eq!(h[0], h[1]);
        assert!((volume(h) - volume(start)).abs() < 5e-16);
        assert_eq!(model().advance(&mut h, 3600.).unwrap().volume_0_to_1_m3, 0.);
    }
}

#[test]
fn invalid_or_undriven_steps_leave_both_surfaces_alone() {
    for (a, c, g, dt) in [
        (0., CD, G, 1.),
        (APERTURE, 0., G, 1.),
        (APERTURE, CD, 0., 1.),
        (APERTURE, CD, G, 0.),
    ] {
        let mut h = START;
        let link = SubmergedLink::new(A, PORT, a, c, g).unwrap();
        assert_eq!(link.advance(&mut h, dt).unwrap().volume_0_to_1_m3, 0.);
        assert_eq!(h, START);
    }
    for (mut h, dt, error) in [
        ([0.9, PORT], 1., ExchangeError::UnsubmergedPort),
        ([0.9, PORT.next_down()], 1., ExchangeError::UnsubmergedPort),
        ([0.9, -1.], 1., ExchangeError::Surface),
        ([f64::NAN, 1.], 1., ExchangeError::Surface),
        (START, f64::INFINITY, ExchangeError::TimeStep),
    ] {
        let before = h.map(f64::to_bits);
        assert_eq!(model().advance(&mut h, dt), Err(error));
        assert_eq!(h.map(f64::to_bits), before);
    }
    assert_eq!(
        SubmergedLink::new([0., 1.], PORT, APERTURE, CD, G),
        Err(ExchangeError::Configuration)
    );
    assert_eq!(
        SubmergedLink::new(A, PORT, 0.9, CD, G),
        Err(ExchangeError::Configuration)
    );
}
