use this_3d::hydraulic::RectangularSlot;

#[test]
fn small_partial_step_keeps_the_unrounded_receipt() {
    // Receiver dry below the sill; only the donor-side pressure acts.
    // The exact initial discharge is the integral of sqrt(height - z).
    let slot = RectangularSlot::new([1.; 2], 0.125, 0.5, 0.2, 1., 0.5).unwrap();
    let height_over_sill = 0.125_f64;
    let initial_q = (2. / 3.) * 0.2 * height_over_sill.powf(1.5);
    for dt in [1e-14, 1e-18, 1e-24, 1e-100] {
        let expected = dt * initial_q;
        for (old, direction) in [([0.25, 0.], 1.), ([0., 0.25], -1.)] {
            let mut surfaces = old;
            let v = slot.advance(&mut surfaces, dt).unwrap().volume_0_to_1_m3;
            assert!(v * direction > 0., "missing signed receipt at dt={dt}");
            assert!((v * direction / expected - 1.).abs() < 3e-15);
        }
    }
}

#[test]
fn small_step_bounds_do_not_admit_closed_or_dry_ports() {
    for (width, surfaces) in [(0., [0.25, 0.]), (0.2, [0.125, 0.])] {
        let slot = RectangularSlot::new([1.; 2], 0.125, 0.5, width, 1., 0.5).unwrap();
        let mut next = surfaces;
        assert_eq!(slot.advance(&mut next, 1e-24).unwrap().volume_0_to_1_m3, 0.);
        assert_eq!(next, surfaces);
    }
}
