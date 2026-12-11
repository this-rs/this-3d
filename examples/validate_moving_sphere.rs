//! Quantitative release-mode gates, see docs/moving-sphere-validation.md.
use std::f64::consts::PI;
use std::process::ExitCode;
use this_3d::fluid::StepOptions;
use this_3d::fluid3d::{
    CoupledPhysics, Fields, Grid, MovingSphere, Physics, SphereBody, SphereLoad,
};

const L: f64 = 0.16;
const R: f64 = 0.03;
const NU: f64 = 0.001;
const RHO: f64 = 1000.;
const ETA_H2: f64 = 1. / 16.;
const DT_H2: f64 = 0.15;
const DURATION: f64 = 6.;
const COARSE: usize = 20;
const FINE: usize = 32;
const SETTLING_RE_ISOLATED: f64 = 0.05;
const SPIN_RE: f64 = 0.02;
const MAX_PERIODIC_SPEED_ERROR: f64 = 0.25;
const MAX_ISOLATED_SPEED_ERROR: f64 = 0.15;
const MAX_SETTLING_DRIFT: f64 = 0.02;
const MAX_TORQUE_ERROR: f64 = 0.25;
const MAX_ROTATION_DRIFT: f64 = 0.005;

struct Case {
    grid: Grid,
    u: Vec<f64>,
    v: Vec<f64>,
    w: Vec<f64>,
    scratch: Vec<f64>,
    sphere: MovingSphere,
    dt: f64,
    steps: usize,
    window: usize,
    options: StepOptions,
}

impl Case {
    fn new(n: usize) -> Self {
        let h = L / n as f64;
        let dt = DT_H2 * h * h / NU;
        let steps = (DURATION / dt).ceil() as usize;
        let grid = Grid::new(n, n, n, h).unwrap();
        Self {
            grid,
            u: vec![0.; grid.u_len()],
            v: vec![0.; grid.v_len()],
            w: vec![0.; grid.w_len()],
            scratch: vec![0.; grid.step_workspace_len()],
            sphere: MovingSphere {
                center: [L / 2.; 3],
                radius: R,
                relaxation: ETA_H2 * h * h / NU,
                density: RHO,
                velocity: [0.; 3],
                angular_velocity: [0.; 3],
            },
            dt,
            steps,
            window: steps / 12,
            options: StepOptions {
                tolerance: 1e-10,
                ..Default::default()
            },
        }
    }

    fn fluid_mean_y(&self, n: usize) -> f64 {
        let mut sum = 0.;
        for k in 0..n {
            for j in 0..n {
                for i in 0..n {
                    sum += self.v[self.grid.v_index(i, j, k)];
                }
            }
        }
        sum / self.grid.cell_count() as f64
    }
}

#[derive(Default)]
struct Windows {
    previous: f64,
    last: f64,
}

impl Windows {
    fn push(&mut self, step: usize, steps: usize, width: usize, value: f64) {
        if step >= steps - width {
            self.last += value / width as f64;
        } else if step >= steps - 2 * width {
            self.previous += value / width as f64;
        }
    }

    fn drift(&self) -> f64 {
        (self.last / self.previous - 1.).abs()
    }
}

fn settling(n: usize) -> (f64, f64, bool) {
    let mut case = Case::new(n);
    let mu = RHO * NU;
    let particle_volume = 4. * PI * R.powi(3) / 3.;
    let excess_mass = 4. * RHO * particle_volume;
    let grid_mass = RHO * L.powi(3);
    let u_stokes = SETTLING_RE_ISOLATED * NU / (2. * R);
    let force = 6. * PI * mu * R * u_stokes;
    let phi = particle_volume / L.powi(3);
    // Hasimoto Eq. 5.25: unit-force periodic mobility relative to unbounded.
    let mobility_loss = 1.7601 * phi.cbrt() - phi + 1.5593 * phi * phi;
    let u_periodic = u_stokes * (1. - mobility_loss);
    let physics = CoupledPhysics {
        fluid: Physics {
            nu: NU,
            acceleration: [0., force / grid_mass, 0.],
        },
        solid: SphereLoad {
            force: [0., -force, 0.],
            ..Default::default()
        },
    };
    let mut body = SphereBody {
        sphere: case.sphere,
        excess_mass,
    };
    let (mut slip, mut body_speed, mut hydro) =
        (Windows::default(), Windows::default(), Windows::default());
    let mut peak_momentum: f64 = 0.;
    let mut peak_transverse: f64 = 0.;
    for t in 0..case.steps {
        let (_, impulse) = case
            .grid
            .step_with_sphere_body(
                Fields {
                    u: &mut case.u,
                    v: &mut case.v,
                    w: &mut case.w,
                },
                case.dt,
                physics,
                &mut body,
                &mut case.scratch,
                case.options,
            )
            .unwrap();
        let bulk = case.fluid_mean_y(n);
        peak_momentum =
            peak_momentum.max((excess_mass * body.sphere.velocity[1] + grid_mass * bulk).abs());
        peak_transverse = peak_transverse.max(
            body.sphere.velocity[0]
                .abs()
                .max(body.sphere.velocity[2].abs()),
        );
        slip.push(t, case.steps, case.window, bulk - body.sphere.velocity[1]);
        body_speed.push(t, case.steps, case.window, -body.sphere.velocity[1]);
        hydro.push(t, case.steps, case.window, impulse.linear[1] / case.dt);
    }
    let isolated = slip.last + u_stokes * mobility_loss;
    let periodic_error = slip.last / u_periodic - 1.;
    let isolated_error = isolated / u_stokes - 1.;
    let force_error = hydro.last / force - 1.;
    let displacement = L / 2. - body.sphere.center[1];
    let re = slip.last * (2. * R) / NU;
    println!(
        "settling N={n} D/h={:.2} D/L={:.3} Re={re:.6} steps={} body={:.9e} m/s \
         raw_slip={:.9e} m/s periodic_ref={u_periodic:.9e} m/s raw_error={:+.3}% \
         isolated_est={isolated:.9e} m/s Stokes={u_stokes:.9e} m/s iso_error={:+.3}% \
         drift={:.4}% force_error={:+.4}% travel={displacement:.6e} m \
         transverse={peak_transverse:.3e} m/s peak_total_py={peak_momentum:.3e} kg m/s",
        2. * R * n as f64 / L,
        2. * R / L,
        case.steps,
        body_speed.last,
        slip.last,
        periodic_error * 100.,
        isolated_error * 100.,
        slip.drift() * 100.,
        force_error * 100.,
    );
    let passed = slip.drift() < MAX_SETTLING_DRIFT
        && force_error.abs() < MAX_SETTLING_DRIFT
        && peak_momentum < 1e-12
        && peak_transverse < 1e-10
        && displacement > 0.
        && re > 0.
        && re < 0.1;
    (periodic_error.abs(), isolated_error.abs(), passed)
}

fn rotation(n: usize) -> (f64, bool) {
    let mut case = Case::new(n);
    let omega = SPIN_RE * NU / R.powi(2);
    case.sphere.angular_velocity[2] = omega;
    let isolated_torque = 8. * PI * RHO * NU * R.powi(3) * omega;
    let mut torque = Windows::default();
    let mut peak_linear: f64 = 0.;
    let mut peak_off_axis: f64 = 0.;
    for t in 0..case.steps {
        let (_, impulse) = case
            .grid
            .step_with_moving_sphere(
                Fields {
                    u: &mut case.u,
                    v: &mut case.v,
                    w: &mut case.w,
                },
                case.dt,
                Physics {
                    nu: NU,
                    ..Default::default()
                },
                case.sphere,
                &mut case.scratch,
                case.options,
            )
            .unwrap();
        peak_linear =
            peak_linear.max(impulse.linear.into_iter().map(f64::abs).fold(0., f64::max) / case.dt);
        peak_off_axis =
            peak_off_axis.max(impulse.angular[0].abs().max(impulse.angular[1].abs()) / case.dt);
        torque.push(t, case.steps, case.window, -impulse.angular[2] / case.dt);
    }
    let error = torque.last / isolated_torque - 1.;
    println!(
        "rotation N={n} D/h={:.2} D/L={:.3} Re_omega={SPIN_RE:.3} steps={} \
         torque={:.9e} N m unbounded_ref={isolated_torque:.9e} N m raw_error={:+.3}% \
         drift={:.4}% peak_cross_torque={peak_off_axis:.3e} N m peak_force={peak_linear:.3e} N",
        2. * R * n as f64 / L,
        2. * R / L,
        case.steps,
        torque.last,
        error * 100.,
        torque.drift() * 100.,
    );
    let passed = torque.drift() < MAX_ROTATION_DRIFT
        && torque.last > 0.
        && peak_linear < 1e-10
        && peak_off_axis < 1e-11;
    (error.abs(), passed)
}

fn main() -> ExitCode {
    let passed = match std::env::args().nth(1).as_deref() {
        Some("settling") => {
            let (pc, ic, coarse) = settling(COARSE);
            let (pf, i_fine, fine) = settling(FINE);
            coarse
                && fine
                && pf < pc
                && i_fine < ic
                && pf < MAX_PERIODIC_SPEED_ERROR
                && i_fine < MAX_ISOLATED_SPEED_ERROR
        }
        Some("rotation") => {
            let (ec, coarse) = rotation(COARSE);
            let (ef, fine) = rotation(FINE);
            coarse && fine && ef < ec && ef < MAX_TORQUE_ERROR
        }
        _ => {
            eprintln!("Usage: validate_moving_sphere settling|rotation");
            false
        }
    };
    if passed {
        ExitCode::SUCCESS
    } else {
        eprintln!("Moving-sphere validation did not meet its preset bounds.");
        ExitCode::FAILURE
    }
}
