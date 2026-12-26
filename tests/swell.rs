use this_3d::swell::{FoamSample, Swell, SwellError, release, trail, wake_height};

#[test]
fn released_waves_preserve_the_change_of_elevation_then_propagate() {
    let course = [(0.0, 8.0), (2.0, 0.0)];
    let mut work = vec![f64::NAN; release::SCRATCH];
    let mut data = vec![f32::NAN; release::LEN];
    assert!(release::release(2.0, &course, &mut work, &mut data).unwrap());
    for j in 52..=128 {
        for i in 24..=104 {
            let x = 0.25 * (i as f64 - 64.0);
            let d = 0.25 * (j as f64 - 64.0);
            near(
                data[j * release::WIDTH + i] as f64,
                wake_height(x, d, 8.0).unwrap(),
                1e-7,
            );
        }
    }
    assert!(release::release(3.0, &course, &mut work, &mut data).unwrap());
    assert!(data.iter().all(|v| v.is_finite()));
    assert!(
        data.iter()
            .enumerate()
            .any(|(i, h)| (i % release::WIDTH).abs_diff(64) > 12 && h.abs() > 0.01)
    );
    let snapshot = data.clone();
    assert!(!release::release(8.0, &course, &mut work, &mut data).unwrap());
    assert!(data.iter().all(|v| *v == 0.0));
    let replay = [(0.0, 2.0), (1.0, 8.0), (6.0, 0.0), (6.2, 0.0)];
    // The intervening 40 m remove all influence of the first speed change.
    assert!(release::release(7.0, &replay, &mut work, &mut data).unwrap());
    assert_eq!(data, snapshot);
}

#[test]
fn invalid_release_requests_preserve_both_buffers() {
    let course = [(0.0, 8.0), (2.0, 0.0)];
    let mut work = vec![2.0; release::SCRATCH];
    let mut data = vec![1.0; release::LEN];
    for (time, log, n, m) in [
        (f64::NAN, &course[..], release::SCRATCH, release::LEN),
        (3.0, &course[1..], release::SCRATCH, release::LEN),
        (3.0, &course[..], release::SCRATCH - 1, release::LEN),
        (3.0, &course[..], release::SCRATCH, release::LEN - 1),
    ] {
        assert_eq!(
            release::release(time, log, &mut work[..n], &mut data[..m]),
            Err(SwellError::InvalidSample)
        );
    }
    assert!(work.iter().all(|v| *v == 2.0));
    assert!(data.iter().all(|v| *v == 1.0));
}

#[test]
fn sub_tick_burst_leaves_a_replayable_trail_at_both_resolutions() {
    let course = [(0.0, 0.0), (1.003, 14.0), (1.022, 0.0)];
    let (speed, distance) = trail::cruise(1.022, &course).unwrap();
    assert_eq!(speed, 0.0);
    near(distance, 0.266, 1e-14);
    for high in [false, true] {
        let (w, h) = trail::dimensions(high);
        let mut cells = vec![0.0; w * h * 4];
        let mut rgba = vec![0; cells.len()];
        assert!(trail::wash(1.12, &course, high, &mut cells, &mut rgba).unwrap());
        assert!(rgba.as_chunks::<4>().0.iter().any(|p| p[1] > 0 && p[2] > 0));
        let recent = rgba.clone();
        assert!(!trail::wash(7.0, &course, high, &mut cells, &mut rgba).unwrap());
        assert!(rgba.as_chunks::<4>().0.iter().all(|p| *p == [0, 0, 0, 128]));
        assert!(trail::wash(1.12, &course, high, &mut cells, &mut rgba).unwrap());
        assert_eq!(rgba, recent);
    }
}

#[test]
fn invalid_log_or_buffers_leave_wash_untouched() {
    let (w, h) = trail::dimensions(false);
    let mut cells = vec![1.0; w * h * 4];
    let mut rgba = vec![42; cells.len()];
    let invalid = Err(SwellError::InvalidSample);
    let course = [(0.0, 7.0), (5.0, f64::NAN)];
    assert_eq!(
        trail::wash(0.0, &course, false, &mut cells, &mut rgba),
        invalid
    );
    assert_eq!(
        trail::wash(0.0, &course[..1], false, &mut cells[1..], &mut rgba),
        invalid
    );
    assert_eq!(
        trail::wash(0.0, &course[..1], false, &mut cells, &mut rgba[1..]),
        invalid
    );
    assert!(cells.iter().all(|&x| x == 1.0));
    assert!(rgba.iter().all(|&x| x == 42));
}

fn near(a: f64, b: f64, tol: f64) {
    assert!((a - b).abs() <= tol, "{a} vs {b}");
}

#[test]
fn frequency_obeys_dispersion_and_the_surface_stays_above_the_bottom() {
    for depth in [0.1, 0.3, 1.0, 12.0, 80.0, 11000.0] {
        for wind in [0.0, 3.0, 10.0, 16.0, 30.0] {
            let sea = Swell::new(wind, 0.42, depth, 1).unwrap();
            let (mut height, mut slope) = (0.0, 0.0);
            for w in sea.waves() {
                let k = w.kx.hypot(w.kz);
                near(w.omega, (9.81 * k * (k * depth).tanh()).sqrt(), 2e-14);
                height += w.amplitude;
                slope += w.amplitude * k * w.steepness;
            }
            assert!(height < depth);
            assert!(slope < 0.96);
        }
    }
}

#[test]
fn positions_match_the_std_trigonometric_functions() {
    let sea = Swell::new(13.0, -0.75, 30.0, 321).unwrap();
    for (x, z, t) in [
        (0.0, 0.0, 0.0),
        (-5.3, -1.2, 0.75),
        (88.0, -12.1, -2048.0),
        (1e7, -1e7, 1e7),
    ] {
        let mut p = [x, 0.0, z];
        for w in sea.waves() {
            let (sin, cos) = (w.kx * x + w.kz * z - w.omega * t + w.phase).sin_cos();
            let d = w.steepness * w.amplitude * cos / w.kx.hypot(w.kz);
            p[0] += w.kx * d;
            p[1] += w.amplitude * sin;
            p[2] += w.kz * d;
        }
        let s = sea.sample(x, z, t).unwrap();
        for (a, b) in p.into_iter().zip(s.position) {
            near(a, b, 3e-14);
        }
    }
}

#[test]
fn analytic_velocity_normal_and_horizontal_area_match_finite_differences() {
    let sea = Swell::new(16.0, 0.42, 80.0, u32::MAX).unwrap();
    let (x, z, t) = (3.1, -0.7, 2.1);
    let s = sea.sample(x, z, t).unwrap();
    let derivative = |axis: usize| {
        let mut p = [x, z, t];
        let h = 1e-5;
        p[axis] += h;
        let a = sea.sample(p[0], p[1], p[2]).unwrap();
        p[axis] -= 2.0 * h;
        let b = sea.sample(p[0], p[1], p[2]).unwrap();
        core::array::from_fn::<_, 3, _>(|i| (a.position[i] - b.position[i]) / (2.0 * h))
    };
    for (a, b) in derivative(2).into_iter().zip(s.velocity) {
        near(a, b, 1e-8);
    }
    let dx = derivative(0);
    let dz = derivative(1);
    let dot = |a: [f64; 3]| a.into_iter().zip(s.normal).map(|(x, n)| x * n).sum::<f64>();
    near(dot(dx), 0.0, 1e-8);
    near(dot(dz), 0.0, 1e-8);
    near(dot(s.normal), 1.0, 2e-15);
    assert!(s.normal[1] > 0.0);
    near(s.jacobian, dx[0] * dz[2] - dx[2] * dz[0], 1e-8);
}

#[test]
fn foam_is_produced_on_a_converging_crest_and_drains_into_a_wake() {
    let sea = Swell::new(16.0, 0.42, 80.0, 1).unwrap();
    // At this label there has been no production in the preceding window.
    let (x, z, t, dt) = (2.0, -1.0, 9.875, 0.125);
    let area = |time| sea.sample(x, z, time).unwrap().jacobian;
    let foam = |time| sea.foam(x, z, time).unwrap();
    assert_eq!(foam(t - dt), FoamSample::default());
    assert!(area(t) < area(t - dt));
    let crest = foam(t);
    assert!(crest.source > 0.0);
    assert_eq!(crest.residual, 0.0);
    near(
        crest.fresh,
        dt * crest.source / (1.0 + dt * crest.source),
        1e-12,
    );

    // The patch is still compressed but is now expanding.
    assert!(area(t) < area(t + dt) && area(t + dt) < 1.0);
    let wake = foam(t + dt);
    assert_eq!(wake.source, 0.0);
    near(wake.fresh, 0.75 * crest.fresh, 1e-12);
    near(wake.residual, 0.25 * crest.fresh / 1.16, 1e-12);
    assert_eq!(foam(t), crest);
}

#[test]
fn foam_cannot_cover_more_than_the_material_patch() {
    for wind in [0.0, 3.0, 10.0, 16.0, 30.0] {
        let sea = Swell::new(wind, 0.42, 80.0, 1).unwrap();
        for i in 0..128 {
            let f = sea.foam(0.0, 0.0, 24.0 + f64::from(i) / 8.0).unwrap();
            assert!(f.source.is_finite() && f.source >= 0.0);
            assert!(f.fresh >= 0.0 && f.residual >= 0.0 && f.fresh + f.residual <= 1.0);
            if wind == 0.0 {
                assert_eq!(f, FoamSample::default());
            }
        }
    }
}

#[test]
fn wake_has_symmetric_pressure_pulses_and_a_dispersive_centreline() {
    for speed in [0.5_f64, 1.5, 7.0, 10.0, 14.0] {
        let thrust = speed.powi(2) / (12.0 + speed.powi(2));
        // At the bow front beside the hull only the first packet is active.
        let spread = 0.3535534 * (1.16 * (9.81_f64 * 5.6).sqrt() / speed).min(1.0);
        let front = 0.16 + 2.6 * spread;
        let crest = wake_height(front, 0.0, speed).unwrap();
        let expected = 0.32 - 0.175 * (-(0.58_f64 / (0.32 * 1.6)).powi(2)).exp();
        near(crest, thrust * expected, 1e-14);
        assert_eq!(crest, wake_height(-front, 0.0, speed).unwrap());
        assert!(wake_height(front - 0.58, 0.0, speed).unwrap() < 0.0);

        // At 30 m aft the two converging pulses have decayed below 1e-20,
        // and the divergent packets vanish on the centreline.
        let flank = -(0.16 + 32.6 * spread);
        let width = 0.32 + 0.04 * 30.0;
        let bow = (-0.30_f64 * 30.0).exp()
            * (0.32 * (-(flank / width).powi(2)).exp()
                - 0.175 * (-((flank + 0.58) / (1.6 * width)).powi(2)).exp());
        let phase = 9.81 * (30.0 - 2.25) / speed.powi(2).max(2.25);
        let transverse = 0.119 * phase.sin() * (-0.091_f64 * 27.75).exp();
        near(
            wake_height(0.0, 30.0, speed).unwrap(),
            thrust * (bow + transverse),
            1e-14,
        );
    }
}

#[test]
fn transom_hollow_closes_then_splits_into_divergent_crests() {
    let h = |x, d| wake_height(x, d, 7.0).unwrap();
    assert!(h(0.0, 3.0) < -0.07);
    assert!(h(0.0, 5.5) > 0.10);
    assert!(h(0.75, 7.5) > h(0.0, 7.5) + 0.06);
    assert!(h(1.25, 10.0) > h(0.75, 10.0) + 0.06);
    assert!(h(2.0, 8.0) < -0.01 && h(3.0, 8.0) > 0.02);
}

#[test]
fn wake_stops_outside_the_shader_envelope_or_with_the_motor_off() {
    let edge = 0.16 + 92.6 * 0.3535534 + 6.0;
    assert_ne!(wake_height(edge, 90.0, 7.0).unwrap(), 0.0);
    for (x, d, speed) in [
        (edge + 1e-5, 90.0, 7.0),
        (0.0, 90.1, 7.0),
        (0.0, -3.1, 7.0),
        (1.0, 0.0, 0.0),
    ] {
        assert_eq!(wake_height(x, d, speed), Ok(0.0));
    }
    for speed in [f64::NAN, f64::INFINITY, -0.1, 14.01] {
        assert_eq!(wake_height(0.0, 0.0, speed), Err(SwellError::InvalidSample));
    }
    assert_eq!(
        wake_height(0.0, f64::NAN, 0.0),
        Err(SwellError::InvalidSample)
    );
}

#[test]
fn invalid_arguments_are_rejected_before_sampling() {
    assert_eq!(
        Swell::new(-1.0, 0.0, 0.1, 0).unwrap_err(),
        SwellError::InvalidWind
    );
    assert_eq!(
        Swell::new(1.0, f64::INFINITY, 1.0, 0).unwrap_err(),
        SwellError::InvalidDirection
    );
    assert_eq!(
        Swell::new(0.0, 0.0, f64::NAN, 0).unwrap_err(),
        SwellError::InvalidDepth
    );
    let calm = Swell::new(0.0, 0.0, 1.0, 0).unwrap();
    for bad in [f64::NAN, f64::INFINITY, -1.1e7, 1.1e7] {
        for (x, z, t) in [(bad, 0.0, 0.0), (0.0, bad, 0.0), (0.0, 0.0, bad)] {
            assert_eq!(calm.foam(x, z, t), Err(SwellError::InvalidSample));
        }
    }
    assert_eq!(
        calm.sample(0.0, 0.0, -1.1e7),
        Err(SwellError::InvalidSample)
    );
    let p = calm.sample(7.0, -2.0, 1.0).unwrap();
    assert_eq!(p.position, [7.0, 0.0, -2.0]);
    assert_eq!(p.velocity, [0.0; 3]);
    assert_eq!(p.normal, [0.0, 1.0, 0.0]);
    assert_eq!(p.jacobian, 1.0);
}
