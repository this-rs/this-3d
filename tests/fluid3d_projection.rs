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
