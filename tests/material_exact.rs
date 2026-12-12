//! Independent audit regressions. All literals denote exact binary64 inputs.
use this_3d::materials::*;

fn spec() -> AxialSpec {
    AxialSpec {
        material: AxialMaterial {
            young_pa: 1.,
            tensile_strength_pa: 1. / 256.,
            compressive_strength_pa: 0.009,
            max_strain: 0.01,
        },
        masses_kg: [2.; 2],
        area_m2: 1.,
        rest_length_m: 1.,
    }
}
fn rejected(mut b: AxialMember, h: f64, f: [f64; 2], error: AxialError) {
    let old = b;
    assert_eq!(b.step(h, f), Err(error));
    assert_eq!(b, old, "all state, loss and failure fields must roll back");
}
#[test]
fn exact_threshold_and_adjacent_ulps_both_signs() {
    let strength = 61. / 1048576.;
    for sign in [-1., 1.] {
        let s = AxialSpec {
            material: AxialMaterial {
                young_pa: 7.,
                tensile_strength_pa: strength,
                compressive_strength_pa: strength,
                ..spec().material
            },
            rest_length_m: 7.,
            ..spec()
        };
        for q in [strength.next_down(), strength, strength.next_up()] {
            let b = AxialMember::new(
                s,
                AxialState {
                    displacement_m: [0., sign * q],
                    ..AxialState::default()
                },
            );
            if q < strength {
                assert!(b.is_ok());
            } else {
                assert_eq!(b, Err(AxialError::InitiallyFailed));
            }
        }
        // Exact public difference equals the signed strength, even though
        // fl(7*fl(q/7)) is one ULP below it. The local flow remains intact.
        let w0 = 0.00046660724046650186_f64;
        for w in [w0.next_down(), w0, w0.next_up()] {
            let w = sign * w;
            let b = AxialMember::new(
                s,
                AxialState {
                    displacement_m: [1.; 2],
                    velocity_m_s: [-w / 2., w / 2.],
                },
            )
            .unwrap();
            rejected(b, 0.125, [0.; 2], AxialError::NumericalRange);
        }
    }
}
#[test]
fn rounded_equal_specific_loads_do_not_prove_equilibrium() {
    // Rational subtraction of these exact binary64 loads gives -1/240 m/s².
    let f = [106608647429160.97, 177681079048601.6];
    assert_eq!(f[0] / 3., f[1] / 5.);
    for sign in [-1., 1.] {
        for scale in [0.5, 1., 2.] {
            let b = AxialMember::new(
                AxialSpec {
                    masses_kg: [3., 5.],
                    ..spec()
                },
                AxialState::default(),
            )
            .unwrap();
            rejected(
                b,
                0.125,
                f.map(|v| sign * scale * v),
                AxialError::NumericalRange,
            );
        }
    }
}
#[test]
fn balanced_rounded_spring_force_is_not_exact_equilibrium() {
    for sign in [-1., 1.] {
        let q = sign / 512.;
        let force = (7. / 3.) * q;
        let s = AxialSpec {
            material: AxialMaterial {
                young_pa: 7.,
                tensile_strength_pa: 0.06,
                compressive_strength_pa: 0.06,
                ..spec().material
            },
            rest_length_m: 3.,
            ..spec()
        };
        let b = AxialMember::new(
            s,
            AxialState {
                displacement_m: [-q / 2., q / 2.],
                ..AxialState::default()
            },
        )
        .unwrap();
        rejected(b, 0.125, [-force, force], AxialError::NumericalRange);
    }
}
#[test]
fn subnormal_specific_loads_may_not_disappear() {
    for sign in [-1., 1.] {
        let f = sign * f64::from_bits(1);
        let s = AxialSpec {
            masses_kg: [8.; 2],
            area_m2: f64::from_bits(1),
            rest_length_m: 2_f64.powi(-61),
            ..spec()
        };
        let b = AxialMember::new(s, AxialState::default()).unwrap();
        rejected(b, 2_f64.powi(500), [-f, f], AxialError::NumericalRange);
    }
}
#[test]
fn domain_gate_uses_unrounded_si_coefficients() {
    let s = AxialSpec {
        material: AxialMaterial {
            young_pa: 0.5,
            compressive_strength_pa: 1. / 256.,
            ..spec().material
        },
        area_m2: f64::from_bits(201),
        rest_length_m: 2_f64.powi(-1000),
        ..spec()
    };
    let b = AxialMember::new(s, AxialState::default()).unwrap();
    let h = 2748779069.44_f64;
    let mut inside = b;
    assert!(inside.step(1e9, [0., -0.]).is_ok());
    for t in [h.next_down(), h, h.next_up()] {
        rejected(b, t, [0.; 2], AxialError::TimeStepTooLarge);
    }
}

#[test]
fn formerly_rounded_equilibrium_fixtures_are_now_explicit_rejections() {
    // These old tests inferred exact equilibrium from fl(k*q)==fl(Q).
    // Fraction arithmetic gives nonzero residuals; zero may not be accepted.
    for (masses, q, force) in [
        ([1., 3.], 0.01, 1.),
        ([2., 3.], 0.002, 0.2),
        ([3., 2.], 0.002, 0.2),
    ] {
        let s = AxialSpec {
            material: AxialMaterial {
                young_pa: 100000.,
                tensile_strength_pa: 900.,
                compressive_strength_pa: 800.,
                max_strain: 0.01,
            },
            masses_kg: masses,
            area_m2: 0.002,
            rest_length_m: 2.,
        };
        let b = AxialMember::new(
            s,
            AxialState {
                displacement_m: [0., q],
                ..AxialState::default()
            },
        )
        .unwrap();
        rejected(b, 0.001, [-force, force], AxialError::NumericalRange);
    }
}

#[test]
fn exact_common_acceleration_including_massive_loads_remains_resolved() {
    for a in [0., -0., 1., -1., 2_f64.powi(45), -2_f64.powi(45)] {
        let mut b = AxialMember::new(
            AxialSpec {
                masses_kg: [3., 5.],
                ..spec()
            },
            AxialState::default(),
        )
        .unwrap();
        let r = b.step(0.125, [3. * a, 5. * a]).unwrap();
        assert_eq!(r.fracture, None);
        assert_eq!(b.response().unwrap().unwrap().strain, 0.);
        assert_eq!(b.state().velocity_m_s, [0.125 * a; 2]);
        assert_eq!(b.state().displacement_m, [0.0078125 * a; 2]);
        assert_eq!(r.energy_residual_j, 0.);
    }
}
