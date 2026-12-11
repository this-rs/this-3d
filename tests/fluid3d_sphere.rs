use this_3d::fluid::{FluidError, StepOptions};
use this_3d::fluid3d::{Fields, FixedSphere, Grid, Physics};

#[test]
fn reaction_is_minus_the_fluid_impulse_without_a_drag_coefficient() {
    let n = 7;
    let h = 0.1;
    let g = Grid::new(n, n, n, h).unwrap();
    let mut u = vec![0.3; g.u_len()];
    let mut v = vec![-0.2; g.v_len()];
    let mut w = vec![0.1; g.w_len()];
    let mut scratch = vec![0.; g.step_workspace_len()];
    let sphere = FixedSphere {
        center: [0.35; 3],
        radius: 0.21,
        relaxation: 0.02,
        density: 985.,
    };
    let dt = 0.01;
    let (_, force) = g
        .step_with_fixed_sphere(
            Fields {
                u: &mut u,
                v: &mut v,
                w: &mut w,
            },
            dt,
            Physics::default(),
            sphere,
            &mut scratch,
            StepOptions::default(),
        )
        .unwrap();
    let mut impulse = [0.; 3];
    for k in 0..n {
        for j in 0..n {
            for i in 0..n {
                impulse[0] += sphere.density * h * h * h * (u[g.u_index(i, j, k)] - 0.3);
                impulse[1] += sphere.density * h * h * h * (v[g.v_index(i, j, k)] + 0.2);
                impulse[2] += sphere.density * h * h * h * (w[g.w_index(i, j, k)] - 0.1);
            }
        }
    }
    let error = (0..3)
        .map(|a| (impulse[a] + force[a] * dt).abs())
        .fold(0.0, f64::max);
    eprintln!("Sphere reaction impulse residual {error:e} kg m/s");
    assert!(error < 1e-12 && force[0] > 0. && force[1] < 0. && force[2] > 0.);
    let before = (u.clone(), v.clone(), w.clone());
    assert!(matches!(
        g.step_with_fixed_sphere(
            Fields {
                u: &mut u,
                v: &mut v,
                w: &mut w
            },
            dt,
            Physics::default(),
            FixedSphere {
                radius: 0.5,
                ..sphere
            },
            &mut scratch,
            StepOptions::default()
        ),
        Err(FluidError::InvalidInput(_))
    ));
    assert_eq!(before, (u, v, w));
}
