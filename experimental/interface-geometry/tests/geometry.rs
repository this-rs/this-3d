use this_3d_interface_geometry::{
    CubePlane, Error, INVERSE_VOLUME_TOLERANCE, MAX_INVERSE_ITERATIONS,
};

// Fixed in PO note 5fcf9faf before implementation or measurement.
const FORWARD_TOL: f64 = 2e-13;
const PARTITION_TOL: f64 = 5e-13;
const MONOTONIC_TOL: f64 = 2e-14;

fn close(actual: f64, expected: f64, tol: f64) {
    assert!(
        (actual - expected).abs() <= tol,
        "actual {actual:.17e}, expected {expected:.17e}, tol {tol:.2e}"
    );
}

#[test]
fn axes_use_reflected_corner_not_signed_distance() {
    for normal in [[1., 0., 0.], [0., -7., 0.], [0., 0., 3e-300]] {
        let plane = CubePlane::new(normal).unwrap();
        assert_eq!(plane.support(), 1.0);
        for k in 0..=128 {
            let t = f64::from(k) / 128.0;
            assert_eq!(plane.fraction(t).unwrap(), t);
            let inverse = plane.reconstruct(t).unwrap();
            assert_eq!(inverse.offset, t);
            assert_eq!(inverse.fraction_residual, 0.0);
        }
    }
    let m = CubePlane::new([2., -4., 8.]).unwrap().scaled_normal();
    assert_eq!(m, [0.25, -0.5, 1.0]);
    // At negative y, r_y=1-y; retaining r_y <= 1/4 means y >= 3/4.
    assert_eq!(
        CubePlane::new([0., -1., 0.])
            .unwrap()
            .fraction(0.25)
            .unwrap(),
        0.25
    );
}

#[test]
fn diagonal_simplex_and_independent_irwin_hall_cdf() {
    let plane = CubePlane::new([1., 1., 1.]).unwrap();
    let mut max_error: f64 = 0.0;
    for k in 0..=600 {
        let t = f64::from(k) / 200.0;
        // Independent, closed-form distribution of U0+U1+U2.
        let expected = if t <= 1.0 {
            t * t * t / 6.0
        } else if t <= 2.0 {
            (t * t * t - 3.0 * (t - 1.0).powi(3)) / 6.0
        } else {
            1.0 - (3.0 - t).powi(3) / 6.0
        };
        let actual = plane.fraction(t).unwrap();
        max_error = max_error.max((actual - expected).abs());
        close(actual, expected, FORWARD_TOL);
    }
    close(plane.fraction(1.).unwrap(), 1. / 6., FORWARD_TOL);
    close(plane.fraction(2.).unwrap(), 5. / 6., FORWARD_TOL);
    for (fraction, offset) in [
        (1. / 48., 0.5),
        (1. / 6., 1.),
        (0.5, 1.5),
        (5. / 6., 2.),
        (47. / 48., 2.5),
    ] {
        close(
            plane.reconstruct(fraction).unwrap().offset,
            offset,
            FORWARD_TOL,
        );
    }
    println!("diagonal max abs error={max_error:.17e}");
}

#[test]
fn two_component_triangular_area_and_dominant_axis_slab() {
    let plane = CubePlane::new([0., 1., 1.]).unwrap();
    for k in 0..=256 {
        let t = f64::from(k) / 128.0;
        let expected = if t <= 1.0 {
            t * t / 2.0
        } else {
            1.0 - (2.0 - t).powi(2) / 2.0
        };
        close(plane.fraction(t).unwrap(), expected, FORWARD_TOL);
    }
    close(plane.reconstruct(0.125).unwrap().offset, 0.5, FORWARD_TOL);
    close(plane.reconstruct(0.875).unwrap().offset, 1.5, FORWARD_TOL);
    let plane = CubePlane::new([0.125, 0.25, 1.]).unwrap();
    // Plane stays between the dominant-axis end faces over the full square:
    // integrating height t-a*x-b*y gives t-(a+b)/2 exactly.
    for t in [0.375, 0.5, 0.625, 0.75, 1.0] {
        close(plane.fraction(t).unwrap(), t - 0.1875, FORWARD_TOL);
    }
}

#[test]
fn rounded_support_is_not_a_topology_certificate() {
    // For a*x+b*y+z <= t with a+b <= t <= 1, no column is clipped:
    // the missing thickness integrates to (1-t) + (a+b)/2. Work in the
    // missing volume; forming 1 - 2^-54 in f64 would round away the witness.
    let slab_deficit = |a: f64, b: f64, t: f64| (1.0 - t) + (a + b) * 0.5;
    let q = 2.0_f64.powi(-54);
    let plane = CubePlane::new([q, q, 1.0]).unwrap();
    assert_eq!(plane.support(), 1.0);
    let fraction = plane.fraction(1.0).unwrap();
    assert_eq!(fraction, 1.0);
    let absolute_error = (slab_deficit(q, q, 1.0) - (1.0 - fraction)).abs();
    assert_eq!(absolute_error, q);
    assert!(absolute_error <= FORWARD_TOL);

    // Conversely, conservative rejection is possible even when rounding
    // the true fraction to nearest gives an interior binary64 value.
    let plane = CubePlane::new([0.0, 2.0 * q, 1.0]).unwrap();
    let t = f64::from_bits(1.0_f64.to_bits() - 1);
    let deficit = slab_deficit(0.0, 2.0 * q, t);
    assert_eq!(deficit, 3.0 * q);
    assert_eq!(1.0 - deficit, f64::from_bits(t.to_bits() - 1));
    assert_eq!(plane.fraction(t), Err(Error::UnresolvedVolume));
}

#[test]
fn exact_rational_inclusion_exclusion_oracle() {
    let mut cases = 0;
    let mut unresolved = 0;
    let mut max_error: f64 = 0.0;
    for line in include_str!("rational-oracle.csv")
        .lines()
        .filter(|s| !s.starts_with('#'))
    {
        let values: Vec<f64> = line.split(',').map(|s| s.parse().unwrap()).collect();
        let plane = CubePlane::new([values[0], values[1], values[2]]).unwrap();
        let actual = match plane.fraction(values[3]) {
            Ok(value) => value,
            Err(Error::UnresolvedVolume) => {
                // This is a rejection test, NOT a repaired successful volume.
                // The exact independent oracle itself rounds to an endpoint.
                assert!(values[4] == 0.0 || values[4] == 1.0, "{line}");
                unresolved += 1;
                cases += 1;
                continue;
            }
            Err(error) => panic!("oracle input {line}: {error:?}"),
        };
        max_error = max_error.max((actual - values[4]).abs());
        close(actual, values[4], FORWARD_TOL);
        cases += 1;
    }
    assert_eq!(cases, 1530);
    println!(
        "rational oracle {cases} cases: {unresolved} explicit unrepresentable-endpoint rejections, max successful abs error={max_error:.17e}"
    );
}

fn directions() -> Vec<[f64; 3]> {
    let mut normals = vec![[1., 0., 0.], [1., 1., 0.], [1., 1., 1.], [2., 3., 7.]];
    for exponent in [1, 4, 12, 40, 100, 300, 500, 1000] {
        let small = 2.0f64.powi(-exponent);
        normals.push([small, 1., 1.]);
        normals.push([small, small, 1.]);
        normals.push([0., small, 1.]);
    }
    normals
}

#[test]
fn complementary_symmetry_permutations_signs_and_monotonicity() {
    let mut max_complement: f64 = 0.0;
    let mut worst_decrease: f64 = 0.0;
    for normal in directions() {
        let plane = CubePlane::new(normal).unwrap();
        let mut previous = 0.;
        for k in 0..=1024 {
            let t = plane.support() * f64::from(k) / 1024.;
            let volume = plane.fraction(t).unwrap();
            let other = plane.fraction(plane.support() - t).unwrap();
            max_complement = max_complement.max((volume + other - 1.).abs());
            close(volume + other, 1., FORWARD_TOL);
            worst_decrease = worst_decrease.max(previous - volume);
            assert!(volume + MONOTONIC_TOL >= previous);
            previous = volume;
            for alternate in [
                [normal[1], normal[2], normal[0]],
                [normal[2], normal[1], normal[0]],
                [-normal[0], normal[1], -normal[2]],
            ] {
                let alternate = CubePlane::new(alternate).unwrap();
                assert_eq!(alternate.fraction(t).unwrap(), volume);
            }
        }
    }
    println!("complement max={max_complement:.17e}, monotonic decrease={worst_decrease:.17e}");
}

#[test]
fn eight_subcubes_partition_the_retained_volume() {
    let mut max_error: f64 = 0.0;
    let mut interval_cases = 0;
    let mut max_interval_width: f64 = 0.0;
    for normal in directions() {
        let plane = CubePlane::new(normal).unwrap();
        let w = plane.scaled_normal().map(f64::abs);
        for k in 0..=128 {
            let t = plane.support() * f64::from(k) / 128.;
            let mut pieces = 0.;
            let mut unresolved_deficit_bound = 0.;
            for ix in 0..2 {
                for iy in 0..2 {
                    for iz in 0..2 {
                        let translation =
                            w[0] * f64::from(ix) + w[1] * f64::from(iy) + w[2] * f64::from(iz);
                        let child_offset = 2. * t - translation;
                        match plane.fraction(child_offset) {
                            Ok(volume) => pieces += volume / 8.,
                            Err(Error::UnresolvedVolume) => {
                                // Do not count this as a successful child result.
                                // Independently bound its exact complement by
                                // the unbounded 2D triangle in the two largest
                                // directions, and propagate an interval instead.
                                assert!(
                                    child_offset > 0.5 * plane.support()
                                        && child_offset < plane.support()
                                );
                                let mut sorted = w;
                                sorted.sort_by(f64::total_cmp);
                                let tau = plane.support() - child_offset
                                    + 4. * f64::EPSILON * plane.support();
                                let bound = if sorted[1] > 0. {
                                    (tau / sorted[1]) * (tau / sorted[2]) / 2.
                                } else {
                                    tau
                                };
                                assert!(bound < 0.25 * f64::EPSILON);
                                unresolved_deficit_bound += bound / 8.;
                                pieces += 1. / 8.; // Upper bound, NOT a returned child volume.
                            }
                            Err(error) => panic!(
                                "partition normal {normal:?} t={t} child={child_offset}: {error:?}"
                            ),
                        }
                    }
                }
            }
            let volume = plane.fraction(t).unwrap();
            if unresolved_deficit_bound > 0. {
                interval_cases += 1;
                max_interval_width = max_interval_width.max(unresolved_deficit_bound);
            }
            assert!(unresolved_deficit_bound <= PARTITION_TOL);
            let defect = (volume - pieces).abs() + unresolved_deficit_bound;
            max_error = max_error.max(defect);
            assert!(defect <= PARTITION_TOL);
        }
    }
    println!(
        "eight-subcube max defect bound={max_error:.17e}; {interval_cases} cases require explicit unresolved-child intervals, max interval width={max_interval_width:.17e}"
    );
}

#[test]
fn inverse_round_trip_reports_actual_residual_and_is_monotone() {
    let mut max_error: f64 = 0.;
    let mut max_iterations = 0;
    for normal in directions() {
        let plane = CubePlane::new(normal).unwrap();
        let mut previous = 0.;
        let mut fractions = vec![0., 1e-300, 1e-100, 1e-30, 1e-12, 1e-8];
        fractions.extend((1..=128).map(|k| f64::from(k) / 129.));
        fractions.extend([
            1. - 1e-8,
            1. - 1e-12,
            f64::from_bits(1.0f64.to_bits() - 1),
            1.,
        ]);
        for fraction in fractions {
            let reconstruction = plane.reconstruct(fraction).unwrap();
            assert_eq!(
                plane.fraction(reconstruction.offset).unwrap(),
                reconstruction.achieved_fraction
            );
            assert_eq!(
                reconstruction.achieved_fraction - fraction,
                reconstruction.fraction_residual
            );
            close(
                reconstruction.achieved_fraction,
                fraction,
                INVERSE_VOLUME_TOLERANCE,
            );
            assert!(reconstruction.offset >= previous);
            if fraction > 0. && fraction < 1. {
                assert!(
                    reconstruction.achieved_fraction > 0. && reconstruction.achieved_fraction < 1.
                );
            }
            previous = reconstruction.offset;
            max_error = max_error.max(reconstruction.fraction_residual.abs());
            max_iterations = max_iterations.max(reconstruction.iterations);
        }
    }
    assert!(max_iterations <= MAX_INVERSE_ITERATIONS);
    println!("inverse max abs residual={max_error:.17e}, max iterations={max_iterations}");
}

#[test]
fn corner_transitions_and_one_ulp_neighbors() {
    for normal in [[1., 1., 1.], [1., 2., 3.], [2., 3., 7.], [0., 1., 1.]] {
        let plane = CubePlane::new(normal).unwrap();
        let w = plane.scaled_normal().map(f64::abs);
        for mask in 1u32..7 {
            let t = w
                .iter()
                .enumerate()
                .filter(|(i, _)| mask & (1 << i) != 0)
                .map(|(_, x)| x)
                .sum::<f64>();
            if t > 0. && t < plane.support() {
                let below = plane.fraction(f64::from_bits(t.to_bits() - 1)).unwrap();
                let at = plane.fraction(t).unwrap();
                let above = plane.fraction(f64::from_bits(t.to_bits() + 1)).unwrap();
                assert!(below <= at + MONOTONIC_TOL && at <= above + MONOTONIC_TOL);
                close(below, above, FORWARD_TOL);
            }
        }
    }
}

#[test]
fn normal_scale_extremes_invalid_inputs_and_unresolved_volumes() {
    let min_subnormal = f64::from_bits(1);
    for normal in [[min_subnormal; 3], [f64::MAX; 3], [1e-300; 3]] {
        assert_eq!(CubePlane::new(normal).unwrap().scaled_normal(), [1.; 3]);
    }
    assert_eq!(
        CubePlane::new([0., -0., 0.]).unwrap_err(),
        Error::ZeroNormal
    );
    for invalid in [f64::NAN, f64::INFINITY, f64::NEG_INFINITY] {
        for axis in 0..3 {
            let mut normal = [1.; 3];
            normal[axis] = invalid;
            assert_eq!(CubePlane::new(normal).unwrap_err(), Error::NonFiniteNormal);
        }
    }
    assert_eq!(
        CubePlane::new([min_subnormal, f64::MAX, 0.]).unwrap_err(),
        Error::UnrepresentableNormal
    );
    let plane = CubePlane::new([1.; 3]).unwrap();
    for invalid in [f64::NAN, f64::INFINITY, f64::NEG_INFINITY] {
        assert_eq!(plane.fraction(invalid), Err(Error::NonFiniteOffset));
        assert_eq!(
            plane.reconstruct(invalid).unwrap_err(),
            Error::InvalidFraction
        );
    }
    for invalid in [-min_subnormal, 1. + f64::EPSILON, -1.] {
        assert_eq!(
            plane.reconstruct(invalid).unwrap_err(),
            Error::InvalidFraction
        );
    }
    assert_eq!(plane.fraction(1e-200), Err(Error::UnresolvedVolume));
    assert_eq!(plane.fraction(-100.), Ok(0.));
    assert_eq!(plane.fraction(100.), Ok(1.));
    // The true upper-tail deficit is too small to represent next to 1.
    assert_eq!(
        plane.fraction(f64::from_bits(3.0f64.to_bits() - 1)),
        Err(Error::UnresolvedVolume)
    );
    // Axis-aligned subnormal volume is representable and must not be erased.
    let axis = CubePlane::new([0., 0., 1.]).unwrap();
    assert_eq!(axis.fraction(min_subnormal), Ok(min_subnormal));
    assert_eq!(
        axis.reconstruct(min_subnormal).unwrap().achieved_fraction,
        min_subnormal
    );
}
