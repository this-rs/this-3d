use this_3d::porous::{Inventory, Patch, UptakeError};

// Parallel cylindrical pores: k = phi r²/8, pc = 2 gamma cos(theta)/r.
const PHI: f64 = 0.32;
const AREA: f64 = 0.02;
const RADIUS: f64 = 20e-6;
const GAMMA: f64 = 0.072;
const VISCOSITY: f64 = 0.001;
const K: f64 = PHI * RADIUS * RADIUS / 8.;
const SUCTION: f64 = 2. * GAMMA / RADIUS;

fn patch(k: f64, mu: f64) -> Patch {
    Patch::new(AREA, 0.2, PHI, k, SUCTION, mu).unwrap()
}

fn run(p: Patch, start_depth: f64, dt: f64, steps: usize) -> f64 {
    let mut state = Inventory::new(0.01, AREA * PHI * start_depth).unwrap();
    let initial = state.available() + state.absorbed();
    let mut furthest = start_depth;
    for _ in 0..steps {
        let before = state;
        let receipt = p.advance(&mut state, dt).unwrap();
        assert!(receipt.wet_depth >= furthest);
        assert_eq!(receipt.transferred, state.absorbed() - before.absorbed());
        assert_eq!(state.available(), before.available() - receipt.transferred);
        assert!((state.available() + state.absorbed() - initial).abs() <= 2e-16);
        furthest = receipt.wet_depth;
    }
    furthest
}

#[test]
fn washburn_reference_converges_and_viscosity_matters() {
    // Independent tube-level reference: integrate Hagen–Poiseuille with
    // Young–Laplace pressure, not the numerical step recurrence.
    let start: f64 = 0.008;
    let analytical = (start.powi(2) + GAMMA * RADIUS / (2. * VISCOSITY)).sqrt();
    let p = patch(K, VISCOSITY);
    let coarse = run(p, start, 1. / 8., 8);
    let medium = run(p, start, 1. / 32., 32);
    let fine = run(p, start, 1. / 128., 128);
    let errors = [coarse, medium, fine].map(|front| (front - analytical).abs());
    assert!(errors[1] < errors[0] * 0.4 && errors[2] < errors[1] * 0.4);
    assert!(errors[2] / analytical < 0.005);
    let viscous = run(patch(K, 4. * VISCOSITY), 0., 1. / 512., 512);
    let thin = run(p, 0., 1. / 512., 512);
    assert!((thin / viscous - 2.).abs() < 1e-10);
    assert!((thin - (GAMMA * RADIUS / (2. * VISCOSITY)).sqrt()).abs() < 1e-4);
    println!("analytical={analytical:.9} m; absolute errors={errors:?} m");
}

#[test]
fn supply_and_pores_are_distinct_limits() {
    let p = patch(K, VISCOSITY);
    let mut starved = Inventory::new(3.2e-5, 0.).unwrap();
    let step = p.advance(&mut starved, 3600.).unwrap();
    assert_eq!(starved.available(), 0.);
    assert_eq!(step.transferred, 3.2e-5);
    assert!((step.wet_depth - 0.005).abs() < 1e-17);
    assert_eq!(p.advance(&mut starved, 1.).unwrap().transferred, 0.);

    let mut full = Inventory::new(0.005, 0.).unwrap();
    let step = p.advance(&mut full, 3600.).unwrap();
    assert_eq!(full.absorbed(), p.capacity());
    assert!(full.available() > 0.);
    assert!((step.wet_depth - 0.2).abs() < 1e-16);
    assert_eq!(p.advance(&mut full, 1.).unwrap().transferred, 0.);
}

#[test]
fn sealed_and_undriven_controls_do_not_leak() {
    let mut state = Inventory::new(0.005, 0.).unwrap();
    let before = state;
    let sealed = patch(0., VISCOSITY);
    let no_drive = Patch::new(AREA, 0.2, PHI, K, 0., VISCOSITY).unwrap();
    assert_eq!(sealed.advance(&mut state, 1.).unwrap().transferred, 0.);
    assert_eq!(no_drive.advance(&mut state, 1.).unwrap().transferred, 0.);
    assert_eq!(state, before);
    assert!(
        patch(K, VISCOSITY)
            .advance(&mut state, 1.)
            .unwrap()
            .transferred
            > 0.
    );
}

#[test]
fn invalid_inputs_leave_inventory_unchanged_and_replay_is_exact() {
    let p = patch(K, VISCOSITY);
    assert_eq!(
        Patch::new(AREA, 0.2, PHI, K, SUCTION, 0.),
        Err(UptakeError::Material)
    );
    assert_eq!(Inventory::new(f64::NAN, 0.), Err(UptakeError::Inventory));
    let mut overfilled = Inventory::new(0.005, 0.002).unwrap();
    let before = overfilled;
    assert_eq!(p.advance(&mut overfilled, 1.), Err(UptakeError::Inventory));
    assert_eq!(overfilled, before);

    let mut state = Inventory::new(0.005, 0.).unwrap();
    for _ in 0..16 {
        p.advance(&mut state, 1. / 64.).unwrap();
    }
    let mut resumed = state;
    assert_eq!(
        p.advance(&mut state, f64::INFINITY),
        Err(UptakeError::TimeStep)
    );
    assert_eq!(state, resumed);
    for _ in 0..16 {
        assert_eq!(
            p.advance(&mut state, 1. / 64.),
            p.advance(&mut resumed, 1. / 64.)
        );
    }
    assert_eq!(state, resumed);
}

#[test]
fn does_not_absorb_if_reservoir_cannot_represent_the_debit() {
    let p = patch(K, VISCOSITY);
    let mut enormous = Inventory::new(1e12, 0.).unwrap();
    let before = enormous;
    let step = p.advance(&mut enormous, 1. / 1024.).unwrap();
    assert_eq!(step.transferred, 0.);
    assert_eq!(enormous, before);
}

#[test]
fn observer_only_sees_committed_transfers_and_cannot_change_advancement() {
    let patch = patch(K, VISCOSITY);
    let initial = Inventory::new(0.005, 0.).unwrap();
    let mut observed = initial;
    assert_eq!(
        patch.advance_observed::<()>(&mut observed, -1., |_| panic!("unexpected callback")),
        Err(UptakeError::TimeStep)
    );
    assert_eq!(observed, initial);
    let mut direct = initial;
    for dt in [0.125, 0.125, 0.25] {
        let before = observed;
        let uptake = patch.advance(&mut direct, dt).unwrap();
        let (actual, observer_result) = patch
            .advance_observed(&mut observed, dt, |step| {
                assert_eq!(step.before, before);
                assert_eq!(step.after, direct);
                assert_eq!(step.duration, dt);
                assert_eq!(step.capacity, patch.capacity());
                assert_eq!(step.uptake, uptake);
                Err::<(), _>("unavailable sink")
            })
            .unwrap();
        assert_eq!(actual, uptake);
        assert_eq!(observed, direct);
        assert_eq!(observer_result, Err("unavailable sink"));
    }
}

#[test]
fn prewetted_finite_reserves_do_not_disappear_on_rounding() {
    // SI values for the two supply-limited coupons in the paired reserve run.
    // The full reserve satisfies the implicit inequality with room to spare.
    let mut observed_nl = Vec::new();
    for (area, thickness, phi, k, suction, viscosity, dt, start, supply) in [
        (
            25e-6, 2700e-6, 0.4, 720e-15, 1200., 2700e-6, 0.072, 3000e-12, 525e-12,
        ),
        (
            18e-6, 2950e-6, 0.25, 975e-15, 1700., 1920e-6, 0.130, 3600e-12, 300e-12,
        ),
    ] {
        let p = Patch::new(area, thickness, phi, k, suction, viscosity).unwrap();
        assert!(start + supply < p.capacity());
        assert!(supply * (start + supply) < area * area * phi * k * suction * dt / viscosity);
        assert!((start + supply) - start > supply);
        let mut state = Inventory::new(supply, start).unwrap();
        let (step, t) = p.advance_observed(&mut state, dt, |t| t).unwrap();
        assert_eq!(t.after, state);
        assert_eq!(step.transferred, state.absorbed() - start);
        assert!(step.transferred <= supply);
        assert_eq!(state.available(), supply - step.transferred);
        assert_eq!(step.wet_depth, state.absorbed() / (area * phi));
        observed_nl.push((step.transferred * 1e12).round() as u32);
    }
    assert_eq!(observed_nl, [525, 300]);
}

#[test]
fn supply_limited_steps_keep_sub_ulp_residue_in_the_reservoir() {
    // At powers of two the upward spacing is known exactly. Supplies in
    // quarter-spacing units exercise both tie directions and sub-ULP steps.
    let p = Patch::new(1., 1., 1., 0.01, 1., 0.001).unwrap();
    for exponent in [-1, -8, -24, -48, -96] {
        let start = 2_f64.powi(exponent);
        let spacing = start * f64::EPSILON;
        for quarters in 1..=128 {
            let supply = f64::from(quarters) * (spacing / 4.);
            let mut state = Inventory::new(supply, start).unwrap();
            let step = p.advance(&mut state, 1.).unwrap();
            let debit = f64::from(quarters / 4) * spacing;
            let residue = f64::from(quarters % 4) * (spacing / 4.);
            assert_eq!(step.transferred, debit);
            assert_eq!(state.absorbed(), start + debit);
            assert_eq!(state.available(), residue);
            assert_eq!(step.transferred + state.available(), supply);
            assert_eq!(step.wet_depth, state.absorbed());
            let after = state;
            assert_eq!(p.advance(&mut state, 1.).unwrap().transferred, 0.);
            assert_eq!(state, after);
        }
    }
}
