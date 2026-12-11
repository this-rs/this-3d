use this_3d::materials::*;

fn failure_spec() -> AxialSpec {
    // Binary-exact thresholds allow an equality test without epsilon nudging.
    AxialSpec {
        rest_length_m: 1.0,
        area_m2: 1.0,
        masses_kg: [2.0, 2.0],
        material: AxialMaterial {
            young_pa: 1.0,
            tensile_strength_pa: 1.0 / 256.0,
            compressive_strength_pa: 1.0 / 512.0,
            max_strain: 0.01,
        },
    }
}

fn reaching_endpoint(q: f64) -> AxialMember {
    // Analytic intact q(t)=w0 sin(t) for omega=1.
    let relative_velocity = q / 0.125_f64.sin();
    AxialMember::new(
        failure_spec(),
        AxialState {
            velocity_m_s: [-0.5 * relative_velocity, 0.5 * relative_velocity],
            ..AxialState::default()
        },
    )
    .unwrap()
}

#[test]
fn inclusive_signed_failure_thresholds_and_no_premature_break() {
    for (q, mode) in [
        (1.0 / 256.0, AxialFailure::Tension),
        (-1.0 / 512.0, AxialFailure::Compression),
    ] {
        let mut below = reaching_endpoint(q * (1.0 - 1e-6));
        assert_eq!(below.step(0.125, [0.0, 0.0]).unwrap().fracture, None);
        assert_eq!(below.failure(), None);
        // A rounded oracle targeting equality at the right boundary is
        // indistinguishable from a nearby miss: no invented event.
        let mut endpoint = reaching_endpoint(q);
        let before = endpoint;
        assert_eq!(
            endpoint.step(0.125, [0.; 2]),
            Err(AxialError::AmbiguousEvent)
        );
        assert_eq!(endpoint, before);
        for factor in [1.0 + 1e-9, 1.0 + 1e-6] {
            let mut bar = reaching_endpoint(q * factor);
            let initial_e = bar.mechanical_energy_j().unwrap();
            let initial_p = bar.momentum_kg_m_s().unwrap();
            let report = bar.step(0.125, [0.0, 0.0]).unwrap();
            let broken = report.fracture.unwrap();
            assert_eq!(broken.mode, mode);
            assert_eq!(bar.failure(), Some(mode));
            assert_eq!(broken.trial_stress_pa, q);
            close(broken.dissipated_energy_j, 0.5 * q * q);
            let root = (0.125_f64.sin() / factor).asin();
            assert!((broken.time_bracket_s[0]..=broken.time_bracket_s[1]).contains(&root));
            close(
                bar.mechanical_energy_j().unwrap() + bar.dissipated_energy_j(),
                initial_e,
            );
            close(bar.momentum_kg_m_s().unwrap(), initial_p);
            assert_eq!(bar.response().unwrap(), None);
            assert!(report.energy_residual_j.abs() < 1e-12);
        }
    }
}

#[test]
fn break_is_irreversible_and_free_continuation_does_not_inject_impulse() {
    let threshold = 1. / 256.;
    let mut bar = reaching_endpoint(1.1 * threshold);
    let initial = bar.state().velocity_m_s;
    let fracture = bar.step(0.125, [0.; 2]).unwrap().fracture.unwrap();
    let at_break = bar.state(); // end of full step, after the free tail
    let t = (threshold / (initial[1] - initial[0])).asin();
    for (i, v0) in initial.into_iter().enumerate() {
        let v_event = v0 * t.cos();
        close(at_break.velocity_m_s[i], v_event);
        close(
            at_break.displacement_m[i],
            v0 * t.sin() + (0.125 - t) * v_event,
        );
    }
    let p = bar.momentum_kg_m_s().unwrap();
    let e = bar.mechanical_energy_j().unwrap();
    // Broken pair has no stiffness/strain limit. This large free dt is allowed.
    let result = bar.step(10.0, [0.0, 0.0]).unwrap();
    assert_eq!(result.fracture, None);
    assert_eq!(bar.state().velocity_m_s, at_break.velocity_m_s);
    for i in 0..2 {
        close(
            bar.state().displacement_m[i],
            at_break.displacement_m[i] + 10.0 * at_break.velocity_m_s[i],
        );
    }
    close(bar.momentum_kg_m_s().unwrap(), p);
    close(bar.mechanical_energy_j().unwrap(), e);
    assert_eq!(bar.dissipated_energy_j(), fracture.dissipated_energy_j);
    let before = bar;
    assert_eq!(
        bar.step(0.1, [f64::INFINITY, 0.0]),
        Err(AxialError::InvalidLoad)
    );
    assert_eq!(bar, before);
    // Free motion under unequal forces is the independent constant-a solution.
    let state = bar.state();
    let r = bar.step(0.5, [0.4, -0.8]).unwrap();
    for (i, a) in [0.2, -0.4].into_iter().enumerate() {
        close(bar.state().velocity_m_s[i], state.velocity_m_s[i] + 0.5 * a);
        close(
            bar.state().displacement_m[i],
            state.displacement_m[i] + 0.5 * state.velocity_m_s[i] + 0.125 * a,
        );
    }
    assert!(r.fracture.is_none());
    assert_eq!(bar.failure(), Some(AxialFailure::Tension));
    close(bar.mechanical_energy_j().unwrap() - e, r.external_work_j);
}

#[test]
fn validity_and_timestep_boundaries_are_inclusive_not_strength_extensions() {
    let s = failure_spec();
    assert!(s.elastic_response(0.01).is_ok());
    assert!(s.elastic_response(-0.01).is_ok());
    assert_eq!(
        s.elastic_response(0.0100000001),
        Err(AxialError::StrainOutsideModel)
    );
    let mut bar = AxialMember::new(s, AxialState::default()).unwrap();
    assert!(bar.step(0.2, [0.0, 0.0]).is_ok());
    let copy = bar;
    assert_eq!(
        bar.step(f64::from_bits(0.2_f64.to_bits() + 1), [0.0, 0.0]),
        Err(AxialError::TimeStepTooLarge)
    );
    assert_eq!(bar, copy);
    // The hypothetical intact endpoint is outside the domain, but the
    // real elastic segment ends earlier at a proved in-domain strength.
    let mut early = reaching_endpoint(0.011);
    assert_eq!(
        early.step(0.125, [0.; 2]).unwrap().fracture.unwrap().mode,
        AxialFailure::Tension
    );
    assert!(early.response().unwrap().is_none());
    assert_eq!(
        AxialMember::new(
            s,
            AxialState {
                displacement_m: [0., 0.011],
                ..AxialState::default()
            }
        ),
        Err(AxialError::StrainOutsideModel)
    );
}

fn spec() -> AxialSpec {
    // k=100 N/m, reduced mass=1 kg, omega=10 rad/s. Synthetic linear material.
    AxialSpec {
        rest_length_m: 2.0,
        area_m2: 0.002,
        masses_kg: [2.0, 2.0],
        material: AxialMaterial {
            young_pa: 100_000.0,
            tensile_strength_pa: 900.0,
            compressive_strength_pa: 800.0,
            max_strain: 0.01,
        },
    }
}

fn close(a: f64, b: f64) {
    assert!(
        (a - b).abs() <= 1e-14 + 1e-12 * b.abs(),
        "{a:.17e} != {b:.17e}"
    );
}

#[test]
fn analytical_tension_compression_and_reversible_load_unload() {
    let s = spec();
    // Closed form q=F*L/(E*A), sigma=F/A, U=F*q/2. No stepping oracle.
    for force in [0.0, 0.5, 1.0, 0.5, 0.0, -0.5, -1.0, -0.5, 0.0] {
        let q = force * 2.0 / (100_000.0 * 0.002);
        let r = s.elastic_response(q).unwrap();
        close(r.strain, q / 2.0);
        close(r.stress_pa, force / 0.002);
        close(r.force_n, force);
        close(r.elastic_energy_j, 0.5 * force * q);
    }
    // Uniform-strain bar scaling: double A -> double force/energy, double L
    // at fixed extension -> half force/energy. Not fitted to the implementation.
    let r = s.elastic_response(0.01).unwrap();
    let twice_area = AxialSpec {
        area_m2: 0.004,
        ..s
    }
    .elastic_response(0.01)
    .unwrap();
    let twice_length = AxialSpec {
        rest_length_m: 4.0,
        ..s
    }
    .elastic_response(0.01)
    .unwrap();
    close(twice_area.force_n, 2.0 * r.force_n);
    close(twice_area.elastic_energy_j, 2.0 * r.elastic_energy_j);
    close(twice_length.force_n, r.force_n / 2.0);
    close(twice_length.elastic_energy_j, r.elastic_energy_j / 2.0);
}

#[test]
fn loaded_equilibrium_is_stationary_for_both_signs_and_unequal_masses() {
    for force in [-1.0, 1.0] {
        let s = AxialSpec {
            masses_kg: [1.0, 3.0],
            rest_length_m: 1.,
            area_m2: 1.,
            material: AxialMaterial {
                young_pa: 128.,
                tensile_strength_pa: 1.2,
                compressive_strength_pa: 1.1,
                max_strain: 0.01,
            },
        };
        let initial = AxialState {
            displacement_m: [0.0, force / 128.0],
            ..AxialState::default()
        };
        let mut bar = AxialMember::new(s, initial).unwrap();
        for _ in 0..100 {
            bar.step(0.001, [-force, force]).unwrap();
        }
        close(bar.state().displacement_m[0], 0.0);
        close(bar.state().displacement_m[1], force / 128.0);
        close(bar.state().velocity_m_s[0], 0.0);
        close(bar.state().velocity_m_s[1], 0.0);
        assert_eq!(bar.failure(), None);
    }
}

#[test]
fn actual_unloading_releases_stored_energy_into_motion_not_plastic_strain() {
    let mut bar = AxialMember::new(
        spec(),
        AxialState {
            displacement_m: [-0.001, 0.001],
            ..AxialState::default()
        },
    )
    .unwrap();
    let energy = bar.mechanical_energy_j().unwrap();
    for _ in 0..1000 {
        bar.step(0.001, [0.0, 0.0]).unwrap();
    }
    // Free release: q=A*cos(omega*t); COM=0, no damping/permanent strain.
    close(bar.momentum_kg_m_s().unwrap(), 0.0);
    assert!((bar.mechanical_energy_j().unwrap() / energy - 1.0).abs() < 1e-10);
    let expected = 0.002 * 10.0_f64.cos();
    assert!(
        ((bar.state().displacement_m[1] - bar.state().displacement_m[0]) - expected).abs()
            <= 0.002 * 1000. * 32. * f64::EPSILON
    );
}

#[test]
fn independent_forced_solution_at_three_resolutions_in_both_signs() {
    for sign in [-1.0, 1.0] {
        for steps in [200, 400, 800] {
            let h = 1.0 / f64::from(steps);
            let f = sign * 0.2;
            let mut bar = AxialMember::new(spec(), AxialState::default()).unwrap();
            let mut work = 0.0;
            for _ in 0..steps {
                let report = bar.step(h, [-f, f]).unwrap();
                assert!(report.fracture.is_none());
                assert!(report.energy_residual_j.abs() < 1e-12);
                work += report.external_work_j;
            }
            // mu*q''+k*q=F, mu=1; q(0)=q'(0)=0.
            let expected = sign * 0.002 * (1.0 - 10.0_f64.cos());
            let q = bar.state().displacement_m[1] - bar.state().displacement_m[0];
            let error = (q - expected).abs() / 0.002;
            let bound = 32. * f64::EPSILON * f64::from(steps);
            assert!(error <= bound, "h={h}: {error} > {bound}");
            close(bar.mechanical_energy_j().unwrap(), work);
            close(bar.momentum_kg_m_s().unwrap(), 0.0);
            println!(
                "forced sign={sign}, dt={h}, normalized_error={error:.12e}, bound={bound:.12e}"
            );
        }
    }
}

#[test]
fn unequal_mass_energy_momentum_and_external_work_balance() {
    let s = AxialSpec {
        masses_kg: [1.0, 3.0],
        ..spec()
    };
    let mut bar = AxialMember::new(
        s,
        AxialState {
            displacement_m: [-0.001, 0.001],
            velocity_m_s: [0.03, -0.01],
        },
    )
    .unwrap();
    let initial_e = bar.mechanical_energy_j().unwrap();
    let initial_p = bar.momentum_kg_m_s().unwrap();
    let mut max_drift: f64 = 0.0;
    for _ in 0..2000 {
        let report = bar.step(0.001, [0.0, 0.0]).unwrap();
        max_drift = max_drift.max((bar.mechanical_energy_j().unwrap() / initial_e - 1.0).abs());
        assert!(report.energy_residual_j.abs() < 1e-12);
        close(bar.momentum_kg_m_s().unwrap(), initial_p);
    }
    println!("unequal-mass free energy relative drift (2000 steps)={max_drift:.12e}");
    assert!(max_drift < 1e-10);
    let before_e = bar.mechanical_energy_j().unwrap();
    let before_p = bar.momentum_kg_m_s().unwrap();
    let r = bar.step(0.001, [0.7, -0.2]).unwrap();
    close(bar.momentum_kg_m_s().unwrap() - before_p, 0.001 * 0.5);
    close(
        bar.mechanical_energy_j().unwrap() - before_e,
        r.external_work_j,
    );
}

#[test]
fn rigid_translation_has_no_stress_or_spurious_energy() {
    let mut bar = AxialMember::new(
        spec(),
        AxialState {
            displacement_m: [3.0, 3.0],
            velocity_m_s: [0.2, 0.2],
        },
    )
    .unwrap();
    for _ in 0..20 {
        bar.step(0.01, [0.0, 0.0]).unwrap();
    }
    close(bar.state().displacement_m[0], 3.04);
    close(bar.response().unwrap().unwrap().stress_pa, 0.0);
    close(bar.mechanical_energy_j().unwrap(), 0.08);
}

#[test]
fn spec_state_and_response_reject_invalid_and_unrepresentable_values() {
    for bad in [0.0, -1.0, f64::NAN, f64::INFINITY] {
        let mut invalid_specs = [spec(); 8];
        invalid_specs[0].rest_length_m = bad;
        invalid_specs[1].area_m2 = bad;
        invalid_specs[2].masses_kg[0] = bad;
        invalid_specs[3].masses_kg[1] = bad;
        invalid_specs[4].material.young_pa = bad;
        invalid_specs[5].material.tensile_strength_pa = bad;
        invalid_specs[6].material.compressive_strength_pa = bad;
        invalid_specs[7].material.max_strain = bad;
        for s in invalid_specs {
            assert!(AxialMember::new(s, AxialState::default()).is_err());
        }
    }
    let mut s = spec();
    s.material.max_strain = 0.0101;
    assert_eq!(
        AxialMember::new(s, AxialState::default()),
        Err(AxialError::InvalidSpec)
    );
    s = spec();
    s.material.tensile_strength_pa = 1001.0;
    assert_eq!(
        AxialMember::new(s, AxialState::default()),
        Err(AxialError::InvalidSpec)
    );
    s = spec();
    s.area_m2 = f64::MAX;
    assert_eq!(s.elastic_response(0.0), Err(AxialError::NumericalRange));
    assert_eq!(
        spec().elastic_response(0.021),
        Err(AxialError::StrainOutsideModel)
    );
    assert_eq!(
        spec().elastic_response(f64::NAN),
        Err(AxialError::InvalidState)
    );
    assert_eq!(
        spec().elastic_response(f64::MIN_POSITIVE),
        Err(AxialError::NumericalRange)
    );
    assert_eq!(
        AxialMember::new(
            spec(),
            AxialState {
                velocity_m_s: [f64::MAX, 0.0],
                ..AxialState::default()
            }
        ),
        Err(AxialError::NumericalRange)
    );
    assert_eq!(
        AxialMember::new(
            spec(),
            AxialState {
                velocity_m_s: [f64::NAN, 0.0],
                ..AxialState::default()
            }
        ),
        Err(AxialError::InvalidState)
    );
    assert_eq!(
        AxialMember::new(
            spec(),
            AxialState {
                displacement_m: [0.0, 0.019],
                ..AxialState::default()
            }
        ),
        Err(AxialError::InitiallyFailed)
    );
}

#[test]
fn rejected_steps_are_atomic_including_trial_strain_and_overflow() {
    let original = AxialMember::new(spec(), AxialState::default()).unwrap();
    for dt in [0.0, -1.0, f64::NAN, f64::INFINITY, f64::MIN_POSITIVE] {
        let mut bar = original;
        assert!(bar.step(dt, [0.0, 0.0]).is_err());
        assert_eq!(bar, original);
    }
    for (dt, forces, expected) in [
        (0.021, [0.0, 0.0], AxialError::TimeStepTooLarge),
        (0.01, [f64::NAN, 0.0], AxialError::InvalidLoad),
        (0.01, [-1e300, 1e300], AxialError::AmbiguousEvent),
    ] {
        let mut bar = original;
        assert_eq!(bar.step(dt, forces), Err(expected));
        assert_eq!(bar, original);
    }
    // A valid but enormous common velocity/force causes final energy overflow.
    let s = AxialSpec {
        masses_kg: [1.0, 1.0],
        ..spec()
    };
    let mut bar = AxialMember::new(s, AxialState::default()).unwrap();
    let copy = bar;
    assert_eq!(
        bar.step(0.001, [1e200, 1e200]),
        Err(AxialError::NumericalRange)
    );
    assert_eq!(bar, copy);
    // Finite large offsets can swallow all displacement while velocities
    // change: finite-only validation would publish energy with zero work.
    let mut bar = AxialMember::new(
        spec(),
        AxialState {
            displacement_m: [1e100, 1e100],
            ..AxialState::default()
        },
    )
    .unwrap();
    let copy = bar;
    assert_eq!(bar.step(0.001, [0.1, 0.1]), Err(AxialError::NumericalRange));
    assert_eq!(bar, copy);
}

#[test]
fn translated_oscillator_preserves_relative_motion_work_and_impulse() {
    let member = |x| {
        AxialMember::new(
            spec(),
            AxialState {
                displacement_m: [x; 2],
                velocity_m_s: [0.0; 2],
            },
        )
        .unwrap()
    };
    let mut origin = member(0.0);
    let mut shifted = member(0.01);
    let h = 0.005;
    let f = 0.2;
    let q1 = f / 100. * (1. - (10.0_f64 * h).cos());
    for step in 0..200 {
        let a = origin.step(h, [-f, f]).unwrap();
        let b = shifted
            .step(h, [-f, f])
            .expect("a 1 cm translation must be resolved");
        assert_eq!(a, b);
        assert_eq!(origin.response().unwrap(), shifted.response().unwrap());
        assert_eq!(origin.state().velocity_m_s, shifted.state().velocity_m_s);
        assert_eq!(shifted.momentum_kg_m_s().unwrap(), 0.0);
        let x = shifted.state().displacement_m;
        close(
            x[1] - x[0],
            origin.response().unwrap().unwrap().strain * 2.0,
        );
        if step == 0 {
            close(x[1] - x[0], q1);
            close(b.external_work_j, f * q1);
            close(shifted.mechanical_energy_j().unwrap(), f * q1);
        }
    }
}

#[test]
fn unresolved_translated_fracture_is_rejected_atomically() {
    let v = [32768.0 - 0.02, 32768.0 + 0.02];
    let member = |x| {
        AxialMember::new(
            failure_spec(),
            AxialState {
                displacement_m: [x; 2],
                velocity_m_s: v,
            },
        )
        .unwrap()
    };
    let mut origin = member(0.0);
    let r = origin.step(0.125, [0.0; 2]).unwrap();
    let broken = r.fracture.expect("resolved reference must break");
    assert_eq!(broken.mode, AxialFailure::Tension);
    let strength = 1. / 256.;
    let w = v[1] - v[0];
    let t = (strength / w).asin();
    assert_eq!(broken.trial_stress_pa, strength);
    assert_eq!(broken.dissipated_energy_j, 0.5 * strength * strength);
    assert!((broken.time_bracket_s[0]..=broken.time_bracket_s[1]).contains(&t));
    // Free motion follows the threshold event, with no spring impulse.
    let q = strength + (0.125 - t) * w * t.cos();
    let x = origin.state().displacement_m;
    assert!(((x[1] - x[0]) - q).abs() <= f64::EPSILON * 4096.0);
    assert_eq!(r.external_work_j, 0.0);
    assert_eq!(origin.momentum_kg_m_s().unwrap(), 4.0 * 32768.0);
    let mut shifted = member(2.0_f64.powi(46));
    let before = shifted;
    assert_eq!(
        shifted.step(0.125, [0.0; 2]),
        Err(AxialError::NumericalRange)
    );
    assert_eq!(shifted, before);
}

#[test]
fn rigid_boost_adds_only_net_force_work_even_with_unequal_masses() {
    let h = 0.005;
    // Exactly one m/s² on both nodes cannot excite the elastic mode, even
    // when the two mass fractions (3/10, 7/10) are not binary-exact.
    let mut rigid = AxialMember::new(
        AxialSpec {
            masses_kg: [3.0, 7.0],
            ..spec()
        },
        AxialState::default(),
    )
    .unwrap();
    rigid.step(h, [3.0, 7.0]).unwrap();
    assert_eq!(rigid.response().unwrap().unwrap().strain, 0.0);
    assert_eq!(rigid.state().velocity_m_s, [h; 2]);

    for masses in [[2.0, 3.0], [3.0, 2.0]] {
        // Keep this boost test away from a rounded artificial equilibrium.
        // The former [-0.2,0.2] fixture is now a separate rejection test.
        for forces in [[-0.25, 0.25], [0.2, -0.2], [0.2, 0.3]] {
            let member = |speed| {
                AxialMember::new(
                    AxialSpec {
                        masses_kg: masses,
                        ..spec()
                    },
                    AxialState {
                        displacement_m: [0.0, 0.002],
                        velocity_m_s: [speed; 2],
                    },
                )
                .unwrap()
            };
            let mut resting = member(0.0);
            let mut boosted = member(256.0);
            let a = resting.step(h, forces).unwrap();
            let b = boosted.step(h, forces).unwrap();
            assert_eq!(resting.response().unwrap(), boosted.response().unwrap());
            let total_force = forces[0] + forces[1];
            if total_force == 0.0 {
                assert_eq!(a.external_work_j, b.external_work_j);
            } else {
                close(
                    b.external_work_j - a.external_work_j,
                    h * 256.0 * total_force,
                );
            }
            close(resting.momentum_kg_m_s().unwrap(), h * total_force);
            close(
                boosted.momentum_kg_m_s().unwrap(),
                (masses[0] + masses[1]) * 256.0 + h * total_force,
            );
        }
    }
}

#[test]
fn nodal_roundoff_may_not_change_a_near_threshold_decision_in_either_direction() {
    let edge = 2.0_f64.powi(-8);
    let bump = 2.0_f64.powi(-55);
    for sign in [-1.0, 1.0] {
        // At x=1 the near-threshold intact endpoint in the first case and the
        // event boundary in the second both project to exactly +/-edge.
        for (q_abs, strength, breaks) in
            [(edge - bump, edge, false), (edge * 1.01, edge + bump, true)]
        {
            let q = sign * q_abs;
            let w = q / 0.125_f64.sin();
            let mut s = failure_spec();
            s.material.tensile_strength_pa = strength;
            s.material.compressive_strength_pa = strength;
            let member = |x| {
                AxialMember::new(
                    s,
                    AxialState {
                        displacement_m: [x; 2],
                        velocity_m_s: [-0.5 * w, 0.5 * w],
                    },
                )
                .unwrap()
            };
            let mut resolved = member(0.0);
            assert_eq!(
                resolved.step(0.125, [0.0; 2]).unwrap().fracture.is_some(),
                breaks
            );
            let mut shifted = member(1.0);
            let before = shifted;
            assert_eq!(
                shifted.step(0.125, [0.; 2]),
                Err(AxialError::NumericalRange)
            );
            assert_eq!(shifted, before);
        }
    }
}
