use this_3d::fluid::{FluidError, StepOptions};
use this_3d::fluid3d::Grid;

fn velocity(g: Grid, dims: [usize; 3]) -> (Vec<f64>, Vec<f64>, Vec<f64>) {
    let [nx, ny, nz] = dims;
    let (mut u, mut v, mut w) = (
        vec![0.0; g.u_len()],
        vec![0.0; g.v_len()],
        vec![0.0; g.w_len()],
    );
    let tau = core::f64::consts::TAU;
    for k in 0..nz {
        for j in 0..ny {
            for i in 0..nx {
                let (x, y, z) = (
                    tau * i as f64 / nx as f64,
                    tau * j as f64 / ny as f64,
                    tau * k as f64 / nz as f64,
                );
                u[g.u_index(i, j, k)] = 0.7 + x.sin() * y.cos() + 0.2 * z.sin();
                v[g.v_index(i, j, k)] = -0.3 + y.sin() * z.cos() + 0.1 * x.sin();
                w[g.w_index(i, j, k)] = 0.2 + z.sin() * x.cos() + 0.3 * y.cos();
            }
        }
    }
    for k in 0..nz {
        for j in 0..ny {
            u[g.u_index(nx, j, k)] = u[g.u_index(0, j, k)];
        }
    }
    for k in 0..nz {
        for i in 0..nx {
            v[g.v_index(i, ny, k)] = v[g.v_index(i, 0, k)];
        }
    }
    for j in 0..ny {
        for i in 0..nx {
            w[g.w_index(i, j, nz)] = w[g.w_index(i, j, 0)];
        }
    }
    (u, v, w)
}

fn momentum(g: Grid, dims: [usize; 3], u: &[f64], v: &[f64], w: &[f64]) -> [f64; 3] {
    let [nx, ny, nz] = dims;
    let mut total = [0.0; 3];
    for k in 0..nz {
        for j in 0..ny {
            for i in 0..nx {
                total[0] += u[g.u_index(i, j, k)];
                total[1] += v[g.v_index(i, j, k)];
                total[2] += w[g.w_index(i, j, k)];
            }
        }
    }
    total
}

#[test]
fn periodic_projection_reduces_divergence_and_preserves_mean_momentum() {
    let dims = [13, 9, 7];
    let g = Grid::new(dims[0], dims[1], dims[2], 0.25).unwrap();
    let (mut u, mut v, mut w) = velocity(g, dims);
    let initial = momentum(g, dims, &u, &v, &w);
    let before = g.divergence_rms(&u, &v, &w);
    let mut scratch = vec![0.0; g.workspace_len()];
    let opt = StepOptions {
        tolerance: 1.0e-11,
        ..StepOptions::default()
    };
    for _ in 0..100 {
        g.project(&mut u, &mut v, &mut w, &mut scratch, opt)
            .unwrap();
    }
    let after = g.divergence_rms(&u, &v, &w);
    let final_m = momentum(g, dims, &u, &v, &w);
    let err = (0..3)
        .map(|i| (final_m[i] - initial[i]).abs())
        .fold(0.0, f64::max);
    eprintln!(
        "projection-only: initial divergence={before:e}, after 100 projections={after:e}, max summed-velocity drift={err:e}"
    );
    assert!(after < 1.0e-11, "divergence {after:e}");
    assert!(err < 1.0e-10, "summed velocity drift {err:e}");
}

#[test]
fn failure_preserves_fields() {
    let dims = [5, 6, 7];
    let g = Grid::new(dims[0], dims[1], dims[2], 1.0).unwrap();
    let (mut u, mut v, mut w) = velocity(g, dims);
    let initial = (u.clone(), v.clone(), w.clone());
    let mut scratch = vec![0.0; g.workspace_len()];
    let options = StepOptions {
        tolerance: 1.0e-15,
        max_iterations: 1,
        ..StepOptions::default()
    };
    assert!(matches!(
        g.project(&mut u, &mut v, &mut w, &mut scratch, options),
        Err(FluidError::NotConverged { .. })
    ));
    assert_eq!((u, v, w), initial);
}

fn independent_rms(
    g: Grid,
    [nx, ny, nz]: [usize; 3],
    h: f64,
    u: &[f64],
    v: &[f64],
    w: &[f64],
) -> f64 {
    let mut norm = 0.0_f64;
    for k in 0..nz {
        for j in 0..ny {
            for i in 0..nx {
                let dv = ((u[g.u_index(i + 1, j, k)] - u[g.u_index(i, j, k)])
                    + (v[g.v_index(i, j + 1, k)] - v[g.v_index(i, j, k)])
                    + (w[g.w_index(i, j, k + 1)] - w[g.w_index(i, j, k)]))
                    / h;
                norm = norm.hypot(dv);
            }
        }
    }
    norm / ((nx * ny * nz) as f64).sqrt()
}
#[test]
fn tight_postcondition_reproduction() {
    let dims = [13, 9, 7];
    let h = 0.25;
    let g = Grid::new(dims[0], dims[1], dims[2], h).unwrap();
    let (mut u, mut v, mut w) = velocity(g, dims);
    let mut scratch = vec![0.0; g.workspace_len()];
    let opt = StepOptions {
        tolerance: 1e-15,
        max_iterations: 500,
        ..StepOptions::default()
    };
    let before = (u.clone(), v.clone(), w.clone());
    let result = g.project(&mut u, &mut v, &mut w, &mut scratch, opt);
    let independent = independent_rms(g, dims, h, &u, &v, &w);
    eprintln!(
        "tight {result:?}; actual={independent:.17e}; tolerance={:.17e}",
        opt.tolerance
    );
    match result {
        Ok(_) => assert!(independent <= opt.tolerance, "accepted above tolerance"),
        Err(FluidError::NotConverged { residual, .. }) => {
            assert!(residual.is_finite() && residual > opt.tolerance);
            assert!((u, v, w) == before, "rejection mutated velocity");
        }
        Err(error) => panic!("unexpected failure: {error:?}"),
    }
}
#[test]
fn tiny_postcondition_reproduction() {
    let dims = [3, 3, 3];
    let g = Grid::new(3, 3, 3, 1.0).unwrap();
    let (mut u, mut v, mut w) = (
        vec![0.0; g.u_len()],
        vec![0.0; g.v_len()],
        vec![0.0; g.w_len()],
    );
    for k in 0..3 {
        for j in 0..3 {
            for (i, s) in [1., -1., 0., 1.].into_iter().enumerate() {
                u[g.u_index(i, j, k)] = s * 1e-170;
            }
        }
    }
    let mut scratch = vec![0.0; g.workspace_len()];
    let opt = StepOptions {
        tolerance: 1e-180,
        max_iterations: 500,
        ..StepOptions::default()
    };
    let before = (u.clone(), v.clone(), w.clone());
    let result = g.project(&mut u, &mut v, &mut w, &mut scratch, opt);
    let independent = independent_rms(g, dims, 1.0, &u, &v, &w);
    let diagnostic = g.divergence_rms(&u, &v, &w);
    eprintln!("tiny {result:?}; actual={independent:.17e}; diagnostic={diagnostic:.17e}");
    assert!((diagnostic - independent).abs() <= independent * 1e-14);

    match result {
        Ok(_) => assert!(independent <= opt.tolerance, "accepted above tolerance"),
        Err(FluidError::NotConverged { residual, .. }) => {
            assert!(residual.is_finite() && residual > opt.tolerance);
            assert!((u, v, w) == before, "rejection mutated velocity");
        }
        Err(error) => panic!("unexpected failure: {error:?}"),
    }
}
#[test]
fn manufactured_velocity_recovers_each_face() {
    let dims = [7, 5, 4];
    let [nx, ny, nz] = dims;
    let h = 0.25;
    let g = Grid::new(nx, ny, nz, h).unwrap();
    let (mut u, mut v, mut w) = (
        vec![0.0; g.u_len()],
        vec![0.0; g.v_len()],
        vec![0.0; g.w_len()],
    );
    let angles = |i: usize, j: usize, k: usize| {
        [
            i as f64 / nx as f64,
            j as f64 / ny as f64,
            k as f64 / nz as f64,
        ]
        .map(|x| x * core::f64::consts::TAU)
    };
    let phi = |i, j, k| {
        let [x, y, z] = angles(i, j, k);
        0.31 * (x + 2.0 * y + z).sin() + 0.21 * (2.0 * x - y + 2.0 * z).cos()
    };
    let mut expected = (u.clone(), v.clone(), w.clone());
    for k in 0..nz {
        for j in 0..ny {
            for i in 0..nx {
                let [x, y, z] = angles(i, j, k);
                let [a, b, c] = [g.u_index(i, j, k), g.v_index(i, j, k), g.w_index(i, j, k)];
                expected.0[a] = 0.7 + 0.17 * (y + z).sin();
                expected.1[b] = -0.3 + 0.22 * (x - z).cos();
                expected.2[c] = 0.2 + 0.33 * (x + y).sin();
                let p = phi(i, j, k);
                u[a] = expected.0[a] + (p - phi((i + nx - 1) % nx, j, k)) / h;
                v[b] = expected.1[b] + (p - phi(i, (j + ny - 1) % ny, k)) / h;
                w[c] = expected.2[c] + (p - phi(i, j, (k + nz - 1) % nz)) / h;
            }
        }
    }
    for k in 0..nz {
        for j in 0..ny {
            let a = g.u_index(nx, j, k);
            let b = g.u_index(0, j, k);
            u[a] = u[b];
            expected.0[a] = expected.0[b];
        }
    }
    for k in 0..nz {
        for i in 0..nx {
            let a = g.v_index(i, ny, k);
            let b = g.v_index(i, 0, k);
            v[a] = v[b];
            expected.1[a] = expected.1[b];
        }
    }
    for j in 0..ny {
        for i in 0..nx {
            let a = g.w_index(i, j, nz);
            let b = g.w_index(i, j, 0);
            w[a] = w[b];
            expected.2[a] = expected.2[b];
        }
    }
    let options = StepOptions {
        tolerance: 1e-11,
        max_iterations: 500,
        ..StepOptions::default()
    };
    let mut scratch = vec![0.0; g.workspace_len()];
    let it = g
        .project(&mut u, &mut v, &mut w, &mut scratch, options)
        .unwrap();
    let max = u
        .iter()
        .chain(&v)
        .chain(&w)
        .zip(expected.0.iter().chain(&expected.1).chain(&expected.2))
        .map(|(a, b)| (a - b).abs())
        .fold(0.0, f64::max);
    let rms = independent_rms(g, dims, h, &u, &v, &w);
    eprintln!("manufactured iterations={it}, max face error={max:.17e}, rms={rms:.17e}");
    assert!(max < 1e-13 && rms < options.tolerance);
}
