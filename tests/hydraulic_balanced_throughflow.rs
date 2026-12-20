use this_3d::hydraulic::SubmergedJunction;

#[test]
fn balanced_through_flow_moves_water_without_moving_the_middle_surface() {
    // Two equal ports driven in opposite directions from h=[1,.5,1.5].
    // The middle tank has net zero. Each outer gap solves g'=-sqrt(g).
    let model = SubmergedJunction::new([1.; 3], [0.1; 2], [1.; 2], [1.; 2], 0.5).unwrap();
    let t = 0.5;
    let gap = (0.5_f64.sqrt() - t / 2.).powi(2);
    let transfer_exact = 0.5 - gap;
    let mut previous = f64::INFINITY;
    for n in [16, 64, 256] {
        let mut h = [1., 0.5, 1.5];
        let mut receipts = [0.; 2];
        for _ in 0..n {
            let v = model.advance(&mut h, t / f64::from(n)).unwrap();
            assert!(v[0] > 0. && v[1] < 0.);
            assert!((v[0] + v[1]).abs() < 1e-14);
            assert!((h[0] - 1.).abs() < 1e-14);
            for (accumulated, increment) in receipts.iter_mut().zip(v) {
                *accumulated += increment;
            }
        }
        let error = (receipts[0] - transfer_exact).abs();
        eprintln!("{n}: {:.9} m³, error {:.9} m³", receipts[0], error);
        assert!(receipts[0] > 0.28);
        assert!((receipts[0] + receipts[1]).abs() < 1e-14);
        assert!((receipts[0] - (h[1] - 0.5)).abs() < 1e-14);
        assert!((receipts[1] - (h[2] - 1.5)).abs() < 1e-14);
        assert!(error < previous * 0.26);
        previous = error;
    }
    assert!(previous < 0.00025);
}

