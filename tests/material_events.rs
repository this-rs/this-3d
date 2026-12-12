use this_3d::materials::*;

fn spec() -> AxialSpec {
    AxialSpec {
        rest_length_m: 1.,
        area_m2: 1.,
        masses_kg: [2.; 2],
        material: AxialMaterial {
            young_pa: 1.,
            tensile_strength_pa: 1. / 256.,
            compressive_strength_pa: 0.009,
            max_strain: 0.01,
        },
    }
}

fn modes(q: f64, w: f64) -> AxialState {
    AxialState {
        displacement_m: [-0.5 * q, 0.5 * q],
        velocity_m_s: [-0.5 * w, 0.5 * w],
    }
}
fn near(a: f64, b: f64) {
    assert!((a - b).abs() <= 1e-14 + 1e-12 * b.abs(), "{a:e} vs {b:e}");
}
fn signed(sign: f64) -> (AxialSpec, AxialFailure) {
    let mut s = spec();
    if sign > 0. {
        (s, AxialFailure::Tension)
    } else {
        core::mem::swap(
            &mut s.material.tensile_strength_pa,
            &mut s.material.compressive_strength_pa,
        );
        (s, AxialFailure::Compression)
    }
}

#[test]
fn first_excursion_is_resolved_on_step_eight_with_both_endpoints_inside() {
    let h: f64 = 0.2;
    for sign in [-1., 1.] {
        let (s, mode) = signed(sign);
        let edge = sign / 256.;
        let a = 1.0002 * edge;
        let mut bar = AxialMember::new(s, modes(0., a)).unwrap();
        let initial_e = bar.mechanical_energy_j().unwrap();
        let expected = (edge / a).asin();
        assert!((a * (7. * h).sin()).abs() < edge.abs());
        assert!((a * (8. * h).sin()).abs() < edge.abs());
        for _ in 0..7 {
            assert!(bar.step(h, [0.; 2]).unwrap().fracture.is_none());
        }
        let r = bar.step(h, [0.; 2]).unwrap();
        let hit = r.fracture.unwrap();
        assert_eq!(hit.mode, mode);
        let [lo, hi] = hit.time_bracket_s;
        assert!(hi - lo <= h / (1_u64 << 32) as f64);
        assert!(7. * h + lo - 1e-12 <= expected && expected <= 7. * h + hi + 1e-12);
        assert_eq!(hit.trial_stress_pa, edge);
        near(hit.dissipated_energy_j, 0.5 * edge * edge);
        let end = bar.state();
        let v = a * expected.cos();
        near(end.velocity_m_s[1] - end.velocity_m_s[0], v);
        near(
            end.displacement_m[1] - end.displacement_m[0],
            edge + (8. * h - expected) * v,
        );
        near(
            bar.mechanical_energy_j().unwrap() + hit.dissipated_energy_j,
            initial_e,
        );
        assert_eq!(bar.momentum_kg_m_s().unwrap(), 0.);
        assert_eq!(r.external_work_j, 0.);
        println!(
            "sign={sign} step=8 physical_t={expected:.15} event_s=[{:.15},{:.15}]",
            7. * h + lo,
            7. * h + hi
        );
        let mut below = AxialMember::new(s, modes(0., 0.9998 * edge)).unwrap();
        for _ in 0..80 {
            assert!(below.step(h, [0.; 2]).unwrap().fracture.is_none());
        }
    }
}

#[test]
fn grazing_exact_binary_orbit_rejects_but_separates_neighbors() {
    // 255²+32²=257² exactly. Peak atan2(32,255) lies inside (0,.2).
    let u = 1. / 65536.;
    for sign in [-1., 1.] {
        let q = sign * 255. * u;
        let w = sign * 32. * u;
        for (factor, which) in [(0.9998, -1), (1., 0), (1.0002, 1)] {
            let (mut s, mode) = signed(sign);
            let limit = 257. * u * factor;
            if sign > 0. {
                s.material.tensile_strength_pa = limit;
            } else {
                s.material.compressive_strength_pa = limit;
            }
            let mut bar = AxialMember::new(s, modes(q, w)).unwrap();
            let copy = bar;
            let r = bar.step(0.2, [0.; 2]);
            match which {
                -1 => assert_eq!(r.unwrap().fracture.unwrap().mode, mode),
                0 => {
                    assert_eq!(r, Err(AxialError::AmbiguousEvent));
                    assert_eq!(bar, copy);
                }
                _ => assert!(r.unwrap().fracture.is_none()),
            }
        }
    }
}

#[test]
fn initial_equality_is_not_intact_and_first_hit_can_be_near_the_left_end() {
    for sign in [-1., 1.] {
        let (s, mode) = signed(sign);
        let edge = sign / 256.;
        assert_eq!(
            AxialMember::new(s, modes(edge, -sign)),
            Err(AxialError::InitiallyFailed)
        );
        let q = edge * (1. - 1e-8);
        let w = sign * 0.1;
        let mut bar = AxialMember::new(s, modes(q, w)).unwrap();
        let hit = bar.step(0.125, [0.; 2]).unwrap().fracture.unwrap();
        assert_eq!(hit.mode, mode);
        let [lo, hi] = hit.time_bracket_s;
        assert!(0. < lo && hi < 1e-8);
        // q+w*t bounds the root from below (signed concavity), and using
        // |q''|<=.01 before contact bounds the linearization error.
        let linear = (edge - q) / w;
        assert!(lo <= linear + 0.01 * hi * hi / w.abs() && hi >= linear);
    }
}

#[test]
fn loaded_break_splits_work_impulse_and_ballistic_tail() {
    for sign in [-1., 1.] {
        let (s, mode) = signed(sign);
        let edge = sign / 256.;
        let h: f64 = 0.2;
        let f = [0., sign]; // Q=sign/2; F=sign, X''=sign/4
        let mut bar = AxialMember::new(s, AxialState::default()).unwrap();
        let r = bar.step(h, f).unwrap();
        let b = r.fracture.unwrap();
        assert_eq!(b.mode, mode);
        let t = (1. - edge / (0.5 * sign)).acos();
        assert!((b.time_bracket_s[0]..=b.time_bracket_s[1]).contains(&t));
        let (w_hit, tail) = (0.5 * sign * t.sin(), h - t);
        let q = edge + tail * w_hit + 0.25 * sign * tail * tail;
        let w = w_hit + 0.5 * sign * tail;
        let center = sign * h * h / 8.;
        let v = sign * h / 4.;
        let end = bar.state();
        for (i, factor) in [-0.5, 0.5].into_iter().enumerate() {
            near(end.displacement_m[i], center + factor * q);
            near(end.velocity_m_s[i], v + factor * w);
        }
        near(bar.momentum_kg_m_s().unwrap(), h * sign);
        near(r.external_work_j, sign * (center + 0.5 * q));
        near(
            bar.mechanical_energy_j().unwrap() + b.dissipated_energy_j,
            r.external_work_j,
        );
    }
}

#[test]
fn absorbed_relative_displacement() {
    let mut bar = AxialMember::new(
        spec(),
        AxialState {
            displacement_m: [-0.001, 0.001],
            ..AxialState::default()
        },
    )
    .unwrap();
    let old = bar;
    assert_eq!(bar.step(1e-10, [0.; 2]), Err(AxialError::NumericalRange));
    assert_eq!(bar, old);
}

#[test]
fn unresolved_broken_projection() {
    let mut bar = AxialMember::new(
        spec(),
        AxialState {
            velocity_m_s: [-0.02, 0.02],
            ..AxialState::default()
        },
    )
    .unwrap();
    assert!(bar.step(0.125, [0.; 2]).unwrap().fracture.is_some());
    let old = bar;
    assert_eq!(bar.step(1., [1e18; 2]), Err(AxialError::NumericalRange));
    assert_eq!(bar, old);
}

#[test]
fn absorbed_relative_velocity() {
    // At q=0, w=0.25, the nonzero O(h²) elastic change in w cannot be
    // represented in w even though the O(h) displacement is resolvable.
    let mut bar = AxialMember::new(spec(), modes(0., 0.25)).unwrap();
    let old = bar;
    assert_eq!(bar.step(1e-10, [0.; 2]), Err(AxialError::NumericalRange));
    assert_eq!(bar, old);
}

#[test]
fn partial_ulp_relative_step_is_not_a_resolved_change() {
    // At q=2^-9, request just 0.625 ULP of positive dq. The stored endpoint
    // would move rather than stick, but by a whole ULP, a 60% error.
    let q = 1. / 512.;
    let h = 2f64.powi(-20);
    let ulp = 2f64.powi(-61);
    let mut bar = AxialMember::new(spec(), modes(q, 0.625 * ulp / h)).unwrap();
    let old = bar;
    assert_eq!(bar.step(h, [-q, q]), Err(AxialError::NumericalRange));
    assert_eq!(bar, old);
}
#[test]
fn rejected_free_tail_does_not_publish_a_valid_break_prefix() {
    // Large rigid acceleration does not affect the extension. The crossing
    // and a short free continuation project reliably. The same crossing in
    // the longer call must not commit when the final nodes are unresolved.
    let gap = 2f64.powi(-20);
    let initial = AxialMember::new(spec(), modes(1. / 256. - gap, 0.25)).unwrap();
    let f = [2f64.powi(30); 2];
    let mut prefix = initial;
    assert!(prefix.step(8. * gap, f).unwrap().fracture.is_some());
    let mut full = initial;
    assert_eq!(full.step(0.125, f), Err(AxialError::NumericalRange));
    assert_eq!(full, initial);
}

#[test]
fn analytic_phase_oracle_grid_for_shifted_equilibria() {
    // Independent root enumeration: q=e+A cos(t−phase), omega=1.
    // The branch under test uses neither acos nor atan2. No event is
    // inferred by sampling the trajectory at discrete times.
    let h = 0.2;
    let s = spec();
    let edges = [
        (s.material.tensile_strength_pa, AxialFailure::Tension),
        (
            -s.material.compressive_strength_pa,
            AxialFailure::Compression,
        ),
    ];
    let mut counts = [0; 3];
    for q in [-0.0083_f64, -0.0021, 0., 0.0017, 0.00381] {
        for w in [-0.11_f64, -0.018, -0.0013, 0.0017, 0.013, 0.115] {
            for eq in [-0.147, -0.023, 0., 0.035, 0.163] {
                let amp = (q - eq).hypot(w);
                let phase = w.atan2(q - eq);
                let mut first = None;
                for (edge, mode) in edges {
                    let v = (edge - eq) / amp;
                    if v.abs() > 1. {
                        continue;
                    }
                    for t0 in [phase - v.acos(), phase + v.acos()] {
                        let t = t0.rem_euclid(core::f64::consts::TAU);
                        if t > 0. && t <= h && first.is_none_or(|(old, _)| t < old) {
                            first = Some((t, mode));
                        }
                    }
                }
                let mut bar = AxialMember::new(s, modes(q, w)).unwrap();
                let observed = bar.step(h, [-eq, eq]).unwrap().fracture;
                assert_eq!(observed.map(|v| v.mode), first.map(|p| p.1));
                if let (Some(b), Some((t, mode))) = (observed, first) {
                    let [l, r] = b.time_bracket_s;
                    assert!(l - 1e-12 <= t && t <= r + 1e-12);
                    counts[if mode == AxialFailure::Tension { 1 } else { 2 }] += 1;
                } else {
                    counts[0] += 1;
                }
            }
        }
    }
    assert!(counts.into_iter().all(|n| n > 0));
}

#[test]
fn underflowed_free_flight_increment_is_not_a_stationary_pair() {
    let mut bar = AxialMember::new(spec(), modes(0., 0.04)).unwrap();
    assert!(bar.step(0.125, [0.; 2]).unwrap().fracture.is_some());
    let old = bar;
    assert_eq!(
        bar.step(f64::from_bits(1), [0.; 2]),
        Err(AxialError::NumericalRange)
    );
    assert_eq!(bar, old);
}
