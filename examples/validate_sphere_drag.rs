//! Release-mode validation for a fixed sphere; exits nonzero on any failed gate.
//! The two Reynolds numbers, resolution, eta and limits are fixed before measurement.
//! Stokes and Schiller–Naumann: https://doi.org/10.3390/computation9040040, §2.1.
use std::f64::consts::PI;
use this_3d::fluid::StepOptions;
use this_3d::fluid3d::{Fields, FixedSphere, Grid, Physics};

fn check(target_re: f64) -> bool {
    const N: usize = 16;
    const RAW_REL_TOL: f64 = 0.10;
    const STEADY_TOL: f64 = 0.0025;
    let (h, nu, rho) = (0.01, 0.001, 1000.);
    let length = N as f64 * h;
    let radius = 3. * h;
    let diameter = 2. * radius;
    let speed = target_re * nu / diameter;
    let g = Grid::new(N, N, N, h).unwrap();
    let (mut u, mut v, mut w) = (
        vec![speed; g.u_len()],
        vec![0.; g.v_len()],
        vec![0.; g.w_len()],
    );
    let mut scratch = vec![0.; g.step_workspace_len()];
    let sphere = FixedSphere {
        center: [length * 0.5; 3],
        radius,
        relaxation: h * h / (16. * nu),
        density: rho,
    };
    let dt = 0.1 * h * h / nu;
    let mut previous = 0.;
    let mut last = 0.;
    let mut measured_speed = 0.;
    for t in 0..600 {
        let (_, force) = g
            .step_with_fixed_sphere(
                Fields {
                    u: &mut u,
                    v: &mut v,
                    w: &mut w,
                },
                dt,
                Physics {
                    nu,
                    acceleration: [0.; 3],
                },
                sphere,
                &mut scratch,
                StepOptions {
                    tolerance: 1e-10,
                    ..Default::default()
                },
            )
            .unwrap();
        // Uniform external pump fixes mean (superficial) box speed without
        // prescribing the drag; its value comes ONLY from the momentum deficit.
        let mut sum = 0.;
        for k in 0..N {
            for j in 0..N {
                for i in 0..N {
                    sum += u[g.u_index(i, j, k)];
                }
            }
        }
        let shift = speed - sum / g.cell_count() as f64;
        for x in &mut u {
            *x += shift;
        }
        // Re-evaluate the actual post-pump bulk velocity over unique faces.
        if t == 599 {
            for k in 0..N {
                for j in 0..N {
                    for i in 0..N {
                        measured_speed += u[g.u_index(i, j, k)];
                    }
                }
            }
            measured_speed /= g.cell_count() as f64;
        }
        if (500..550).contains(&t) {
            previous += force[0] / 50.;
        }
        if t >= 550 {
            last += force[0] / 50.;
        }
    }
    let re = measured_speed * diameter / nu;
    let cd = last / (0.5 * rho * measured_speed.powi(2) * PI * radius * radius);
    let stokes = 24. / re;
    let sn = stokes * (1. + 0.15 * re.powf(0.687));
    let err = cd / sn - 1.;
    let drift = (last / previous - 1.).abs();
    println!(
        "Re={re:.7} D/L={:.4} area_blockage={:.6} F_x={last:.8e} N Cd={cd:.6} Stokes={stokes:.6} SN={sn:.6} rel_Stokes={:+.3}% rel_SN={:+.3}% steady_window_drift={:.5}% (raw SN tolerance 10%, drift limit 0.25%)",
        diameter / length,
        PI * radius * radius / (length * length),
        100. * (cd / stokes - 1.),
        100. * err,
        100. * drift
    );
    drift < STEADY_TOL && err.abs() < RAW_REL_TOL
}

fn main() -> std::process::ExitCode {
    // Always print both cases, even if the first fails.
    let a = check(0.05);
    let b = check(0.2);
    if a && b {
        std::process::ExitCode::SUCCESS
    } else {
        std::process::ExitCode::FAILURE
    }
}
