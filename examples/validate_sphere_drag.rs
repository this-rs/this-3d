//! Release-mode validation of a fixed sphere; both Reynolds numbers must pass.
//! See docs/sphere-drag-validation.md for controlled measurements and references.
use std::f64::consts::PI;
use std::process::ExitCode;
use this_3d::fluid::StepOptions;
use this_3d::fluid3d::{Fields, FixedSphere, Grid, Physics};

const NU: f64 = 0.001;
const RHO: f64 = 1000.;
const DRAG_REL_TOL: f64 = 0.10;
const STEADY_TOL: f64 = 0.0025;

#[derive(Clone, Copy)]
struct Case {
    n: usize,
    length: f64,
    diameter: f64,
    eta_h2: f64, // nu * relaxation / h²
    dt_h2: f64,  // nu * dt / h²
    steps: usize,
}

const REFERENCE: Case = Case {
    n: 48,
    length: 0.16,
    diameter: 0.06,
    eta_h2: 1. / 16.,
    dt_h2: 0.15,
    // 3.5 s, over five viscous decay times of the box-scale Fourier mode.
    steps: 2100,
};

// Hasimoto (J. Fluid Mech. 5, 317–328, 1959, Eq. 5.25, DOI 10.1017/S0022112059000222):
// for simple-cubic periodic Stokes flow at superficial speed, the mobility
// in isolated-sphere units is lower by 1.7601 φ^(1/3) - φ + 1.5593 φ²
// up to O(φ^(8/3)), φ being the geometric solid volume fraction.
// Restore that mobility, not a fraction of the raw force. This correction
// is an approximation at nonzero Re, and is for the benchmark only.
fn isolated_drag(raw: f64, stokes_force: f64, phi: f64) -> f64 {
    let mobility_loss = 1.7601 * phi.cbrt() - phi + 1.5593 * phi * phi;
    raw / (1. + mobility_loss * (raw / stokes_force))
}

fn mean_x(g: &Grid, n: usize, u: &[f64]) -> f64 {
    let mut sum = 0.;
    for k in 0..n {
        for j in 0..n {
            for i in 0..n {
                sum += u[g.u_index(i, j, k)];
            }
        }
    }
    sum / g.cell_count() as f64
}

fn peak_mask_x(g: &Grid, n: usize, u: &[f64], sphere: FixedSphere, h: f64) -> f64 {
    let mut peak: f64 = 0.;
    for k in 0..n {
        for j in 0..n {
            for i in 0..n {
                let x = (i as f64 * h - sphere.center[0]) / sphere.radius;
                let y = ((j as f64 + 0.5) * h - sphere.center[1]) / sphere.radius;
                let z = ((k as f64 + 0.5) * h - sphere.center[2]) / sphere.radius;
                if x * x + y * y + z * z <= 1. {
                    peak = peak.max(u[g.u_index(i, j, k)].abs());
                }
            }
        }
    }
    peak
}

fn check(case: Case, target_re: f64, mask_diagnostics: bool) -> bool {
    let Case {
        n,
        length,
        diameter,
        eta_h2,
        dt_h2,
        steps,
    } = case;
    let h = length / n as f64;
    let radius = diameter / 2.;
    let speed = target_re * NU / diameter;
    let g = Grid::new(n, n, n, h).unwrap();
    let (mut u, mut v, mut w) = (
        vec![speed; g.u_len()],
        vec![0.; g.v_len()],
        vec![0.; g.w_len()],
    );
    let mut scratch = vec![0.; g.step_workspace_len()];
    // The target velocity and displacement are exactly zero: this value is
    // immutable and there is no solid-velocity integration or feedback.
    let sphere = FixedSphere {
        center: [length * 0.5; 3],
        radius,
        relaxation: eta_h2 * h * h / NU,
        density: RHO,
    };
    let dt = dt_h2 * h * h / NU;
    let window = steps / 12;
    let (mut previous, mut last) = (0., 0.);
    for t in 0..steps {
        let (_, force) = g
            .step_with_fixed_sphere(
                Fields {
                    u: &mut u,
                    v: &mut v,
                    w: &mut w,
                },
                dt,
                Physics {
                    nu: NU,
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
        // Impose superficial speed with a uniform pump. The measured drag
        // is the reaction to solid penalization, not a prescribed force.
        let shift = speed - mean_x(&g, n, &u);
        for x in &mut u {
            *x += shift;
        }
        if t >= steps - window {
            last += force[0] / window as f64;
        } else if t >= steps - 2 * window {
            previous += force[0] / window as f64;
        }
    }

    let measured_speed = mean_x(&g, n, &u);
    let re = measured_speed * diameter / NU;
    let radius_ratio = radius / length;
    let phi = 4. * PI / 3. * radius_ratio.powi(3);
    let stokes = 6. * PI * RHO * NU * radius * measured_speed;
    // Unchanged Schiller–Naumann correlation, Eq. 7, DOI 10.3390/computation9040040.
    let sn = stokes * (1. + 0.15 * re.powf(0.687));
    let isolated = isolated_drag(last, stokes, phi);
    let error = isolated / sn - 1.;
    let drift = (last / previous - 1.).abs();
    println!(
        "Re={re:.7} N={n} L={length:.6} m D={diameter:.6} m D/h={:.2} D/L={:.4} eta={:.6e} s dt={dt:.6e} s t={:.3} s solid_speed=0 m/s \
         F_periodic={last:.8e} N F_isolated={isolated:.8e} N F_Stokes={stokes:.8e} N F_SN={sn:.8e} N \
         rel_periodic_SN={:+.3}% rel_isolated_Stokes={:+.3}% rel_isolated_SN={:+.3}% \
         steady_window_drift={:.5}% (isolated SN tolerance {:.0}%, drift limit {:.2}%)",
        diameter / h,
        diameter / length,
        sphere.relaxation,
        steps as f64 * dt,
        100. * (last / sn - 1.),
        100. * (isolated / stokes - 1.),
        100. * error,
        100. * drift,
        100. * DRAG_REL_TOL,
        100. * STEADY_TOL,
    );
    if mask_diagnostics {
        let peak = peak_mask_x(&g, n, &u, sphere, h);
        println!(
            "peak axial fluid speed at masked faces / bulk speed = {:.6}",
            peak / measured_speed
        );
    }
    drift < STEADY_TOL && error.abs() < DRAG_REL_TOL
}

fn diagnostic_case(args: &[String]) -> Option<(Case, f64)> {
    let [n, length, diameter, eta_h2, dt_h2, steps, re] = args else {
        return None;
    };
    let case = Case {
        n: n.parse().ok()?,
        length: length.parse().ok()?,
        diameter: diameter.parse().ok()?,
        eta_h2: eta_h2.parse().ok()?,
        dt_h2: dt_h2.parse().ok()?,
        steps: steps.parse().ok()?,
    };
    let re: f64 = re.parse().ok()?;
    (case.steps >= 12 && re.is_finite() && re > 0.).then_some((case, re))
}

fn main() -> ExitCode {
    let args: Vec<_> = std::env::args().skip(1).collect();
    if let Some((flag, args)) = args.split_first() {
        if flag == "--measure"
            && let Some((case, re)) = diagnostic_case(args)
        {
            println!("Diagnostic mode: reporting the measurement without an acceptance gate.");
            check(case, re, true);
            return ExitCode::SUCCESS;
        }
        eprintln!("Usage: validate_sphere_drag [--measure N L D ETA_H2 DT_H2 STEPS RE]");
        return ExitCode::FAILURE;
    }
    // Always print both cases, even if the first fails.
    let low = std::thread::spawn(|| check(REFERENCE, 0.05, false));
    let high = check(REFERENCE, 0.2, false);
    let low = low.join().unwrap();
    if low && high {
        ExitCode::SUCCESS
    } else {
        ExitCode::FAILURE
    }
}
