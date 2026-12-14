use this_3d::hydraulic::{ExchangeError, RectangularJunction, SubmergedJunction};

fn fixture(widths: [f64; 2]) -> RectangularJunction {
    RectangularJunction::new([1.; 3], [0.25; 2], [0.45; 2], widths, [1.; 2], 0.5).unwrap()
}

// Independent pressure strip midpoint rule. It computes the two hydrostatic
// columns separately, without the production antiderivative.
fn strip_flux(a: f64, b: f64) -> f64 {
    let dz = 0.2 / 512.;
    let mut q = 0.;
    for i in 0..512 {
        let z = 0.25 + (f64::from(i) + 0.5) * dz;
        let dp = (a - z).max(0.) - (b - z).max(0.);
        q += dp.abs().sqrt().copysign(dp);
    }
    q * (0.5 * dz)
}

fn reference(v0: f64, r0: f64) -> (f64, [f64; 2]) {
    // By symmetry, two equal branches become one receiver with twice the
    // area and a flux twice as large. Only net donor volume loss is integrated.
    let f = |loss: f64| 2. * strip_flux(v0 - loss, r0 + 0.5 * loss);
    let dt = 5. / 4096.;
    let mut loss = 0.;
    let mut crossed = [0.; 2];
    for i in 0..4096 {
        let k1 = f(loss);
        let k2 = f(loss + dt * k1 * 0.5);
        let k3 = f(loss + dt * k2 * 0.5);
        let k4 = f(loss + dt * k3);
        loss += dt * (k1 + 2. * k2 + 2. * k3 + k4) / 6.;
        for (j, z) in [0.25, 0.45].into_iter().enumerate() {
            if crossed[j] == 0. && r0 + loss * 0.5 >= z {
                crossed[j] = f64::from(i + 1) * dt;
            }
        }
    }
    (v0 - loss, crossed)
}

#[test]
fn both_receivers_cross_the_sill_and_top_with_convergence() {
    let old = [1.15, 0.18, 0.18];
    let (exact, cross) = reference(old[0], old[1]);
    assert!((0.82..0.83).contains(&cross[0]));
    assert!((4.04..4.07).contains(&cross[1]));
    let mut previous = f64::INFINITY;
    for n in [16, 64, 256] {
        let mut h = old;
        let mut swept = 0.;
        let mut e = h.iter().map(|x| x * x).sum::<f64>();
        for _ in 0..n {
            let v = fixture([0.5; 2])
                .advance(&mut h, 5. / f64::from(n))
                .unwrap();
            assert_eq!(v[0], v[1]);
            assert_eq!(h[1], h[2]);
            swept += v[0] + v[1];
            let after = h.iter().map(|x| x * x).sum::<f64>();
            assert!(after <= e);
            e = after;
            assert!((h.iter().sum::<f64>() - old.iter().sum::<f64>()).abs() < 4e-15);
        }
        assert!(h[1] > 0.45);
        assert!(((old[0] - h[0]) - swept).abs() < 4e-15);
        let error = (h[0] - exact).abs();
        eprintln!("{n}: donor error {error:.9} m³");
        assert!(error < previous * 0.26);
        previous = error;
    }
    assert!(previous < 0.00064);
}

#[test]
fn compares_submerged_and_opposed_ports_and_refuses_oversized_step() {
    let mut h = [0.9, 0.6, 1.2];
    let mut control = h;
    let v = fixture([0.5; 2]).advance(&mut h, 0.1).unwrap();
    let w = SubmergedJunction::new([1.; 3], [0.45; 2], [0.5 * (0.45 - 0.25); 2], [1.; 2], 0.5)
        .unwrap()
        .advance(&mut control, 0.1)
        .unwrap();
    assert_eq!(w, v);
    assert_eq!(control, h);
    assert!(v[0] > 0. && v[1] < 0.);

    let mut mixed = [0.75, 0.12, 0.95];
    let original = mixed;
    let flows = fixture([0.5; 2]).advance(&mut mixed, 0.1).unwrap();
    assert!((flows[0] - 0.1 * strip_flux(original[0], original[1])).abs() < 1e-8);
    assert!((flows[1] - 0.1 * strip_flux(original[0], original[2])).abs() < 1e-8);
    let mut closed = original;
    let ports = fixture([0.5, 0.]).advance(&mut closed, 0.1).unwrap();
    assert_eq!([flows[0], 0.], ports);
    assert_eq!(closed[2], original[2]);

    let mut h = [1.15, 0.18, 0.18];
    let old = h;
    assert_eq!(
        fixture([0.5; 2]).advance(&mut h, 30.),
        Err(ExchangeError::TimeStep)
    );
    assert_eq!(h, old);
}

#[test]
fn the_sill_guard_rejects_even_when_global_energy_and_bounds_would_allow() {
    let j =
        RectangularJunction::new([1.; 3], [0.55; 2], [0.7; 2], [0.5, 0.], [1.; 2], 0.5).unwrap();
    let mut h = [0.6, 0.1, 0.9];
    let old = h;
    // Analytic dry-receiver strip: ~74.5 litres, within the global bounds,
    // but taking the donor ~24.5 mm beneath the flowing sill.
    assert_eq!(j.advance(&mut h, 20.), Err(ExchangeError::TimeStep));
    assert_eq!(h, old);
    assert!(j.advance(&mut h, 10.).is_ok());
    assert!(h[0] > 0.55);
    assert_eq!(h[2], old[2]);
}
