use this_3d::hydraulic::{ExchangeError, SubmergedJunction, SubmergedLink};

fn symmetric() -> SubmergedJunction {
    SubmergedJunction::new([1.; 3], [0.1; 2], [1.; 2], [1.; 2], 0.5).unwrap()
}

#[test]
fn shared_timestamp_converges_to_independent_symmetric_solution() {
    // Combine the equal receiver tanks and apertures analytically. With
    // g(0)=0.8 the exactly reduced gap is (sqrt(0.8)-3*t/2)^2.
    let dt = 0.25;
    let gap = (0.8_f64.sqrt() - 1.5 * dt).powi(2);
    let exact = (1.4 + 2. * gap) / 3.;
    let mut previous = f64::INFINITY;
    for n in [16, 64, 256] {
        let mut h = [1., 0.2, 0.2];
        let mut cumulative = 0.;
        let mut e = h.iter().map(|x| x * x).sum::<f64>();
        for _ in 0..n {
            let v = symmetric().advance(&mut h, dt / f64::from(n)).unwrap();
            assert_eq!(v[0], v[1]);
            assert_eq!(h[1], h[2]);
            cumulative += v[0] + v[1];
            let after = h.iter().map(|x| x * x).sum::<f64>();
            assert!(after <= e);
            e = after;
            assert!((h[0] + h[1] + h[2] - 1.4).abs() < 3e-15);
        }
        assert!((1. - h[0] - cumulative).abs() < 3e-15);
        let error = (h[0] - exact).abs();
        assert!(error < previous * 0.26);
        previous = error;
    }
    assert!(previous < 0.00028);

    // Independent negative control: even exact pair advances are not
    // interchangeable with a simultaneous stencil.
    let link = SubmergedLink::new([1.; 2], 0.1, 1., 1., 0.5).unwrap();
    let mut first = [1., 0.2];
    link.advance(&mut first, dt).unwrap();
    let mut second = [first[0], 0.2];
    link.advance(&mut second, dt).unwrap();
    assert!(((first[1] - second[1]).abs() - 0.028728117).abs() < 1e-8);
}

#[test]
fn signed_receipts_match_inventory_and_are_invariant_to_branch_order() {
    let a = SubmergedJunction::new([2., 1., 3.], [0.1, 0.2], [0.6, 0.4], [1.; 2], 0.5).unwrap();
    let b = SubmergedJunction::new([2., 3., 1.], [0.2, 0.1], [0.4, 0.6], [1.; 2], 0.5).unwrap();
    let old = [0.8, 0.4, 1.4];
    let mut h = old;
    let mut r = [old[0], old[2], old[1]];
    let v = a.advance(&mut h, 0.03).unwrap();
    let w = b.advance(&mut r, 0.03).unwrap();
    assert_eq!([w[1], w[0]], v);
    assert_eq!([r[0], r[2], r[1]], h);
    assert!((v[0] - 0.03 * 0.6 * 0.4_f64.sqrt()).abs() < 1e-17);
    assert!((v[1] + 0.03 * 0.4 * 0.6_f64.sqrt()).abs() < 1e-17);
    for (i, flow) in [-(v[0] + v[1]), v[0], v[1]].into_iter().enumerate() {
        assert!(((h[i] - old[i]) * [2., 1., 3.][i] - flow).abs() < 1e-15);
    }
}

#[test]
fn a_rejected_step_never_commits_the_other_branch() {
    let j = symmetric();
    let mut h = [1., 0.2, 0.2];
    let old = h;
    assert_eq!(j.advance(&mut h, 10.), Err(ExchangeError::TimeStep));
    assert_eq!(h, old);
    let near_top = SubmergedJunction::new([1.; 3], [0.9, 0.1], [0.1, 1.], [1.; 2], 0.5).unwrap();
    h = [0.91, 0.92, 0.2];
    let old = h;
    assert_eq!(
        near_top.advance(&mut h, 0.05),
        Err(ExchangeError::UnsubmergedPort)
    );
    assert_eq!(h, old);
    assert!(near_top.advance(&mut h, 0.001).is_ok());

    let closed = SubmergedJunction::new([1.; 3], [0.9, 0.1], [0., 1.], [1.; 2], 0.5).unwrap();
    let mut h = [0.8, 0.05, 0.2];
    let v = closed.advance(&mut h, 0.01).unwrap();
    assert_eq!(v[0], 0.);
    assert_eq!(h[1], 0.05);
    assert!(v[1] > 0.);
}
