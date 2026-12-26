//! Binary oracle for scripts/check-fluid3d-parity.mjs. Write the initial MAC
//! field, then each solver report and the complete committed field in order.
use std::io::{self, Write};
use this_3d::fluid::StepOptions;
use this_3d::fluid3d::{Axis, Fields, FluxOptions, Grid, Physics, Slip};

fn emit(out: &mut impl Write, fields: &[&[f64]]) -> io::Result<()> {
    for values in fields {
        for value in *values {
            out.write_all(&value.to_le_bytes())?;
        }
    }
    Ok(())
}

fn main() -> io::Result<()> {
    use Axis::{Periodic as P, Walls};
    use Slip::{Free, NoSlip};
    let free = Walls {
        low: Free,
        high: Free,
    };
    let solid = Walls {
        low: NoSlip,
        high: NoSlip,
    };
    let mixed = Walls {
        low: NoSlip,
        high: Free,
    };
    let reverse = Walls {
        low: Free,
        high: NoSlip,
    };
    let mut out = io::BufWriter::new(io::stdout().lock());
    let (nx, ny, nz) = (7, 6, 5);
    for axes in [
        [P, P, P],
        [P, solid, P],
        [free, solid, free],
        [mixed, P, reverse],
    ] {
        let grid = Grid::with_boundaries(nx, ny, nz, 0.25, axes).unwrap();
        for transport in [false, true] {
            let mut u = vec![0.; grid.u_len()];
            let mut v = vec![0.; grid.v_len()];
            let mut w = vec![0.; grid.w_len()];
            let mut fraction = vec![0.; if transport { grid.cell_count() } else { 0 }];
            for k in 0..nz {
                for j in 0..ny {
                    for i in 0..nx {
                        let c = grid.cell_index(i, j, k);
                        if i != 0 {
                            u[grid.u_index(i, j, k)] = ((c * 11 % 41) as f64 - 20.) / 64.;
                        }
                        if j != 0 {
                            v[grid.v_index(i, j, k)] = ((c * 3 % 29) as f64 - 14.) / 64.;
                        }
                        if k != 0 {
                            w[grid.w_index(i, j, k)] = ((c * 5 % 23) as f64 - 11.) / 64.;
                        }
                        if transport && i + j + k < 8 {
                            fraction[c] = 1.;
                        }
                    }
                }
            }
            emit(&mut out, &[&u, &v, &w, &fraction])?;
            let mut scratch = vec![
                0.;
                if transport {
                    grid.fraction_step_workspace_len()
                } else {
                    grid.step_workspace_len()
                }
            ];
            let physics = Physics {
                nu: 0.007,
                acceleration: [0.02, -0.1, 0.03],
            };
            let step = StepOptions {
                tolerance: 1e-10,
                ..StepOptions::default()
            };
            for _ in 0..16 {
                let fields = Fields {
                    u: &mut u,
                    v: &mut v,
                    w: &mut w,
                };
                let report = if transport {
                    let r = grid
                        .step_with_fraction(
                            fields,
                            &mut fraction,
                            0.01,
                            physics,
                            &mut scratch,
                            FluxOptions {
                                step,
                                max_velocity_correction: 1e-5,
                            },
                        )
                        .unwrap();
                    [
                        f64::from(r.iterations),
                        r.projected_divergence_rms,
                        r.transported_divergence_rms,
                        r.max_velocity_correction,
                    ]
                } else {
                    let count = grid
                        .step(fields, 0.01, physics, &mut scratch, step)
                        .unwrap();
                    let rms = grid.divergence_rms(&u, &v, &w);
                    [f64::from(count), rms, rms, 0.]
                };
                emit(&mut out, &[&report, &u, &v, &w, &fraction])?;
            }
        }
    }
    out.flush()
}
