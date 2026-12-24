use this_3d::swell::{Swell, SwellError};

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
