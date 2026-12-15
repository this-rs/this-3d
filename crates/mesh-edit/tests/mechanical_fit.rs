use this_3d_mesh_edit::mechanical_fit::{
    FitError, FitMargins, ParallelPinFit, measure_parallel_pin,
};

const PIN: ParallelPinFit = ParallelPinFit {
    bore_radius_m: 0.015625,
    depth_m: 0.0625,
    pin_radius_m: 0.0078125,
    pin_length_m: 0.03125,
    offset_xz_m: [0.0, 0.0],
    lower_cap_y_m: 0.015625,
};

#[test]
fn centered_pin_and_exact_contact_have_distinct_margins() {
    let aligned = measure_parallel_pin(PIN).unwrap();
    assert_eq!(
        aligned,
        FitMargins {
            radial_m: 0.0078125,
            lower_m: 0.015625,
            upper_m: 0.015625,
        }
    );
    assert!(aligned.meets(0.005, 0.01).unwrap());
    assert!(!aligned.meets(0.010, 0.01).unwrap());

    let touching = measure_parallel_pin(ParallelPinFit {
        offset_xz_m: [0.0078125, 0.0],
        lower_cap_y_m: 0.0,
        pin_length_m: PIN.depth_m,
        ..PIN
    })
    .unwrap();
    assert_eq!(
        touching,
        FitMargins {
            radial_m: 0.0,
            lower_m: 0.0,
            upper_m: 0.0
        }
    );
    assert!(touching.meets(0.0, 0.0).unwrap());
    assert!(!touching.meets(0.000_1, 0.0).unwrap());
}

#[test]
fn diagonal_offset_detects_wall_interference_while_caps_fit() {
    // Each coordinate separately is within clearance. Together their length is 10/1024 m.
    for offset in [[6.0 / 1024.0, 8.0 / 1024.0], [-8.0 / 1024.0, 6.0 / 1024.0]] {
        let fit = measure_parallel_pin(ParallelPinFit {
            offset_xz_m: offset,
            ..PIN
        })
        .unwrap();
        assert_eq!(fit.radial_m, -2.0 / 1024.0);
        assert!(fit.lower_m > 0.0 && fit.upper_m > 0.0);
        assert!(!fit.meets(0.0, 0.0).unwrap());
    }
}

#[test]
fn axial_failures_identify_the_specific_plane_even_with_radial_clearance() {
    for (y, expected) in [
        (-0.00390625, [-0.00390625, 0.03515625]),
        (0.03515625, [0.03515625, -0.00390625]),
    ] {
        let fit = measure_parallel_pin(ParallelPinFit {
            lower_cap_y_m: y,
            ..PIN
        })
        .unwrap();
        assert_eq!([fit.lower_m, fit.upper_m], expected);
        assert!(fit.radial_m > 0.0);
        assert!(!fit.meets(0.0, 0.0).unwrap());
    }
}

#[test]
fn invalid_inputs_or_nonrepresentable_results_are_not_clearance() {
    for r in [0.0, -0.1, f64::NAN, f64::INFINITY] {
        assert_eq!(
            measure_parallel_pin(ParallelPinFit {
                bore_radius_m: r,
                ..PIN
            }),
            Err(FitError::InvalidDimensions)
        );
    }
    assert_eq!(
        measure_parallel_pin(ParallelPinFit {
            offset_xz_m: [f64::NAN, 0.0],
            ..PIN
        }),
        Err(FitError::NonFinitePose)
    );
    assert_eq!(
        measure_parallel_pin(ParallelPinFit {
            offset_xz_m: [f64::MAX; 2],
            ..PIN
        }),
        Err(FitError::NumericalRange)
    );
    assert_eq!(
        measure_parallel_pin(PIN).unwrap().meets(-1.0, 0.0),
        Err(FitError::InvalidClearance)
    );
}

#[test]
fn scaled_norm_avoids_overflow_and_underflow_before_taking_the_root() {
    for scale in [1.0e-200, 1.0e200] {
        let fit = measure_parallel_pin(ParallelPinFit {
            bore_radius_m: 12.0 * scale,
            pin_radius_m: 4.0 * scale,
            offset_xz_m: [3.0 * scale, 4.0 * scale],
            ..PIN
        })
        .unwrap();
        assert!((fit.radial_m / scale - 3.0).abs() < 1.0e-13);
    }
}

#[test]
fn manually_constructed_nonfinite_margins_cannot_certify_fit() {
    let aligned = measure_parallel_pin(PIN).unwrap();
    for invalid in [
        FitMargins {
            radial_m: f64::INFINITY,
            ..aligned
        },
        FitMargins {
            lower_m: f64::NAN,
            ..aligned
        },
        FitMargins {
            upper_m: f64::NEG_INFINITY,
            ..aligned
        },
    ] {
        assert_eq!(invalid.meets(0.0, 0.0), Err(FitError::NumericalRange));
    }
}
