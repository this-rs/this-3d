use this_3d::field::{Error, Flow, Grid, TransportError};
use this_3d::fluid::{FluidError, StepOptions};
use this_3d::fluid3d::{Axis, Fields, FluxOptions, Grid as Mac, Physics, Slip};

const BOX: Grid = Grid {
    size: [4, 3, 5],
    spacing: 0.125,
    diffusion: [0.0; 2],
    rates: [0.0; 2],
};

fn closed(grid: Grid) -> Mac {
    let wall = Axis::Walls {
        low: Slip::Free,
        high: Slip::NoSlip,
    };
    let [x, y, z] = grid.size;
    Mac::with_boundaries(x, y, z, grid.spacing, [wall; 3]).unwrap()
}

fn cycle(mac: &Mac) -> [Vec<f64>; 3] {
    let mut u = vec![0.0; mac.u_len()];
    let mut v = vec![0.0; mac.v_len()];
    let mut w = vec![0.0; mac.w_len()];
    // From (0,0,0), travel +x +y +z -x -y -z back to the origin.
    u[mac.u_index(1, 0, 0)] = 1.0;
    v[mac.v_index(1, 1, 0)] = 1.0;
    w[mac.w_index(1, 1, 1)] = 1.0;
    u[mac.u_index(1, 1, 1)] = -1.0;
    v[mac.v_index(0, 1, 1)] = -1.0;
    w[mac.w_index(0, 0, 1)] = -1.0;
    [u, v, w]
}

fn flow<'a>(grid: &'a Mac, faces: &'a [Vec<f64>; 3]) -> Flow<'a> {
    Flow {
        grid,
        velocity: faces.each_ref().map(Vec::as_slice),
        max_cfl: 1.0,
    }
}

#[test]
fn unit_courant_permutation_precedes_diffusion_and_reaction() {
    let mac = closed(BOX);
    let faces = cycle(&mac);
    let n = mac.cell_count();
    let mut state = vec![0.0; 2 * n];
    state[0] = 8.0;
    state[5] = 1e-250;
    state[n + 17] = 1e100;
    state[n + 1] = 2.0;
    let mut shifted = vec![0.0; 2 * n];
    shifted[1] = 8.0;
    shifted[17] = 1e-250;
    shifted[n + 16] = 1e100;
    shifted[n + 5] = 2.0;
    for field in [
        BOX,
        Grid {
            diffusion: [0.01, 0.002],
            rates: [0.5, 0.1],
            ..BOX
        },
    ] {
        let mut actual = vec![f64::NAN; 2 * n];
        let mut scratch = actual.clone();
        let mut expected = actual.clone();
        field
            .step_with_flow(
                field.spacing,
                &state,
                &mut actual,
                flow(&mac, &faces),
                &mut scratch,
            )
            .unwrap();
        field.step(field.spacing, &shifted, &mut expected).unwrap();
        assert_eq!(actual, expected);
    }
}

#[test]
fn accepts_live_balanced_mac_faces_and_conserves_both_species_together() {
    let field = Grid {
        diffusion: [0.005, 0.01],
        rates: [0.7, 0.4],
        ..BOX
    };
    let mac = closed(field);
    let mut faces = cycle(&mac);
    let [u, v, w] = &mut faces;
    let n = mac.cell_count();
    let dt = 0.01;
    let report = mac
        .step_with_fraction(
            Fields { u, v, w },
            &mut vec![0.5; n],
            dt,
            Physics {
                nu: 0.001,
                acceleration: [0.0; 3],
            },
            &mut vec![0.0; mac.fraction_step_workspace_len()],
            FluxOptions {
                step: StepOptions::default(),
                max_velocity_correction: 1e-5,
            },
        )
        .unwrap();
    assert!(report.iterations > 0);
    assert_eq!(report.transported_divergence_rms, 0.0);
    let mut state = vec![0.0; 2 * n];
    state[0] = 4.0;
    state[n + 17] = 2.0;
    let mut next = state.clone();
    let mut scratch = state.clone();
    let mut still = state.clone();
    field.step(dt, &state, &mut still).unwrap();
    for step in 0..100 {
        field
            .step_with_flow(dt, &state, &mut next, flow(&mac, &faces), &mut scratch)
            .unwrap();
        if step == 0 {
            assert!(next[1] > still[1]);
        }
        assert!(next.iter().all(|&x| x >= 0.0));
        assert!((next.iter().sum::<f64>() - 6.0).abs() < 1e-12);
        std::mem::swap(&mut state, &mut next);
    }
}

// A streamfunction sampled at vertices gives balanced MAC faces. The disk
// interior rotates rigidly at 1 rad/s, the exterior is still. The compact
// concentration profile stays wholly inside the disk in the continuum.
fn rotation_error(n: usize) -> f64 {
    let h = 1.0 / n as f64;
    let field = Grid {
        size: [n, n, 3],
        spacing: h,
        ..BOX
    };
    let mac = closed(field);
    let mut u = vec![0.0; mac.u_len()];
    let mut v = vec![0.0; mac.v_len()];
    let w = vec![0.0; mac.w_len()];
    let mut current = vec![0.0; 2 * mac.cell_count()];
    let mut exact = current.clone();
    let corner = |i: usize| i as f64 * h - 0.5;
    let psi = |i, j| 0.5 * (0.25 - corner(i).powi(2) - corner(j).powi(2)).max(0.0);
    let profile = |x: f64, y: f64, t: f64| {
        let r2 = (x - 0.15 * t.cos()).powi(2) + (y - 0.15 * t.sin()).powi(2);
        4.0 * (1.0 - r2 / 0.25_f64.powi(2)).max(0.0).powi(3)
    };
    for k in 0..3 {
        for j in 0..n {
            for i in 0..n {
                u[mac.u_index(i, j, k)] = (psi(i, j + 1) - psi(i, j)) / h;
                v[mac.v_index(i, j, k)] = (psi(i, j) - psi(i + 1, j)) / h;
                let (x, y) = (corner(i) + 0.5 * h, corner(j) + 0.5 * h);
                current[mac.cell_index(i, j, k)] = profile(x, y, 0.0);
                exact[mac.cell_index(i, j, k)] = profile(x, y, 0.25);
            }
        }
    }
    let faces = [u, v, w];
    let mut scratch = current.clone();
    let mut next = current.clone();
    for _ in 0..n / 4 {
        field
            .step_with_flow(h, &current, &mut next, flow(&mac, &faces), &mut scratch)
            .unwrap();
        std::mem::swap(&mut current, &mut next);
    }
    let sum = current
        .iter()
        .zip(exact)
        .map(|(x, y)| (x - y).powi(2))
        .sum::<f64>();
    (sum / mac.cell_count() as f64).sqrt()
}

#[test]
fn refinement_converges_to_continuous_rotation_in_a_closed_box() {
    let errors = [16, 32, 64].map(rotation_error);
    println!("RMS concentration error at t=0.25 s for n=16, 32, 64: {errors:?}");
    assert!(
        errors.windows(2).all(|pair| pair[1] < 0.72 * pair[0]),
        "{errors:?}"
    );
}

#[test]
fn rejects_alias_geometry_invalid_faces_and_late_diffusion_without_publishing() {
    use TransportError::*;
    let mac = closed(BOX);
    let faces = cycle(&mac);
    let good = flow(&mac, &faces);
    let mut src = vec![2.0; BOX.len_values().unwrap()];
    let mut scratch = src.clone();
    let mut dst = vec![42.0; src.len()];
    let mut reject = |grid: Grid, velocity, error| {
        let result = grid.step_with_flow(0.125, &src, &mut dst, velocity, &mut scratch);
        assert_eq!(result, Err(error));
        assert!(dst.iter().all(|&x| x == 42.0));
    };
    let periodic = Mac::new(4, 3, 5, 0.125).unwrap();
    reject(BOX, flow(&periodic, &faces), GridMismatch);
    reject(
        Grid {
            size: [5, 3, 4],
            ..BOX
        },
        good,
        GridMismatch,
    );
    reject(
        Grid {
            spacing: 0.25,
            ..BOX
        },
        good,
        GridMismatch,
    );
    reject(
        BOX,
        this_3d::field::Flow {
            max_cfl: 0.9,
            ..good
        },
        Flow(FluidError::CflExceeded { cfl: 1.0 }),
    );
    let mut leaky = faces.clone();
    leaky[0][0] = 1.0;
    reject(BOX, flow(&mac, &leaky), Flow(FluidError::BoundaryViolation));
    let mut divergent = faces.clone();
    divergent[2][mac.w_index(3, 2, 4)] = 0.1;
    reject(
        BOX,
        flow(&mac, &divergent),
        Flow(FluidError::InvalidInput("unbalanced fraction face flux")),
    );
    reject(
        Grid {
            diffusion: [0.5, 0.0],
            ..BOX
        },
        good,
        Field(Error::UnstableStep),
    );
    assert_eq!(
        BOX.step_with_flow(0.125, &src, &mut dst, good, &mut scratch[1..]),
        Err(Field(Error::InvalidLength))
    );
    *src.last_mut().unwrap() = -1.0;
    assert_eq!(
        BOX.step_with_flow(0.125, &src, &mut dst, good, &mut scratch),
        Err(Field(Error::InvalidConcentration))
    );
    assert!(dst.iter().all(|&x| x == 42.0));
}
