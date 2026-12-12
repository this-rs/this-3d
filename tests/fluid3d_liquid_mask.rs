//! Predeclared gates for the liquid-masked pressure projection (F3a).
//! See docs/liquid-mask-pressure-3d.md.

use std::f64::consts::PI;
use this_3d::fluid::{FluidError, StepOptions};
use this_3d::fluid3d::{Axis, Grid, Slip};

const N: usize = 16;
const H: f64 = 1.0 / 16.0;
const LIQUID_LAYERS: usize = 8;

fn grid() -> Grid {
    Grid::with_boundaries(
        N,
        N,
        N,
        H,
        [
            Axis::Periodic,
            Axis::Walls {
                low: Slip::Free,
                high: Slip::Free,
            },
            Axis::Periodic,
        ],
    )
    .unwrap()
}

fn options() -> StepOptions {
    StepOptions {
        tolerance: 1e-12,
        max_iterations: 2000,
        max_cfl: 1.0,
    }
}

fn cell(i: usize, j: usize, k: usize) -> usize {
    (k * N + j) * N + i
}

// Bottom layers are liquid; the top is gas (free surface at y = LIQUID_LAYERS h).
fn layered_mask() -> Vec<bool> {
    let mut mask = vec![false; N * N * N];
    for k in 0..N {
        for j in 0..LIQUID_LAYERS {
            for i in 0..N {
                mask[cell(i, j, k)] = true;
            }
        }
    }
    mask
}

// Smooth pressure-like field, zero on gas cells, so the oracle is exact.
fn q_field(mask: &[bool]) -> Vec<f64> {
    let mut q = vec![0.0; N * N * N];
    for k in 0..N {
        for j in 0..N {
            for i in 0..N {
                let c = cell(i, j, k);
                if mask[c] {
                    let x = 2.0 * PI * i as f64 / N as f64;
                    let z = 2.0 * PI * k as f64 / N as f64;
                    q[c] = (x.sin() + 0.5 * z.cos()) * (1.0 + j as f64 / 8.0) * 0.5;
                }
            }
        }
    }
    q
}

// Face values of G(q) on liquid-touching faces; arbitrary finite values elsewhere.
fn oracle_velocities(g: &Grid, mask: &[bool], q: &[f64]) -> (Vec<f64>, Vec<f64>, Vec<f64>) {
    let mut u = vec![0.0; g.u_len()];
    let mut v = vec![0.0; g.v_len()];
    let mut w = vec![0.0; g.w_len()];
    let val = |low: usize, high: usize, gas_value: f64| {
        if mask[low] || mask[high] {
            (q[high] - q[low]) / H
        } else {
            gas_value
        }
    };
    for k in 0..N {
        for j in 0..N {
            for i in 0..N {
                let high = cell(i, j, k);
                let low_x = cell((i + N - 1) % N, j, k);
                u[g.u_index(i, j, k)] = val(low_x, high, 0.3 * (i as f64 + 2.0 * j as f64).sin());
                if j > 0 {
                    let low_y = cell(i, j - 1, k);
                    v[g.v_index(i, j, k)] = val(low_y, high, 0.2 * (3.0 * k as f64).cos());
                }
                let low_z = cell(i, j, (k + N - 1) % N);
                w[g.w_index(i, j, k)] = val(low_z, high, 0.1 * (i as f64 - j as f64).sin());
            }
        }
    }
    // Periodic twins and walls.
    for k in 0..N {
        for j in 0..N {
            u[g.u_index(N, j, k)] = u[g.u_index(0, j, k)];
        }
    }
    for k in 0..N {
        for i in 0..N {
            v[g.v_index(i, 0, k)] = 0.0;
            v[g.v_index(i, N, k)] = 0.0;
        }
    }
    for j in 0..N {
        for i in 0..N {
            w[g.w_index(i, j, N)] = w[g.w_index(i, j, 0)];
        }
    }
    (u, v, w)
}

// Gate 4, in full: every face whose two sides are gas (or a wall face next to a
// gas cell) keeps its input bits, INCLUDING the periodic high twins i = N, k = N.
fn assert_gas_faces_unchanged(
    g: &Grid,
    mask: &[bool],
    after: (&[f64], &[f64], &[f64]),
    before: (&[f64], &[f64], &[f64]),
) {
    let gas = |i: usize, j: usize, k: usize| !mask[cell(i % N, j, k % N)];
    for k in 0..N {
        for j in 0..N {
            for i in 0..=N {
                // u face i sits between cells i-1 and i (periodic in x).
                if gas(i + N - 1, j, k) && gas(i, j, k) {
                    let f = g.u_index(i, j, k);
                    assert_eq!(
                        after.0[f].to_bits(),
                        before.0[f].to_bits(),
                        "u face {i},{j},{k}"
                    );
                }
            }
        }
    }
    for k in 0..N {
        for i in 0..N {
            for j in 0..=N {
                // v face j sits between cells j-1 and j; j = 0 and j = N are walls.
                let low_gas = j == 0 || gas(i, j - 1, k);
                let high_gas = j == N || gas(i, j, k);
                if low_gas && high_gas {
                    let f = g.v_index(i, j, k);
                    assert_eq!(
                        after.1[f].to_bits(),
                        before.1[f].to_bits(),
                        "v face {i},{j},{k}"
                    );
                }
            }
        }
    }
    for j in 0..N {
        for i in 0..N {
            for k in 0..=N {
                if gas(i, j, k + N - 1) && gas(i, j, k) {
                    let f = g.w_index(i, j, k);
                    assert_eq!(
                        after.2[f].to_bits(),
                        before.2[f].to_bits(),
                        "w face {i},{j},{k}"
                    );
                }
            }
        }
    }
}

// Returns (RMS, max-abs) of the cell divergence over liquid cells, in 1/s.
fn liquid_divergence(g: &Grid, mask: &[bool], u: &[f64], v: &[f64], w: &[f64]) -> (f64, f64) {
    let (mut sum_sq, mut worst, mut count) = (0.0_f64, 0.0_f64, 0usize);
    for k in 0..N {
        for j in 0..N {
            for i in 0..N {
                if !mask[cell(i, j, k)] {
                    continue;
                }
                let d = (u[g.u_index(i + 1, j, k)] - u[g.u_index(i, j, k)]
                    + v[g.v_index(i, j + 1, k)]
                    - v[g.v_index(i, j, k)]
                    + w[g.w_index(i, j, k + 1)]
                    - w[g.w_index(i, j, k)])
                    / H;
                sum_sq += d * d;
                worst = worst.max(d.abs());
                count += 1;
            }
        }
    }
    ((sum_sq / count as f64).sqrt(), worst)
}

#[test]
fn exact_oracle_is_recovered_on_liquid_touching_faces() {
    let g = grid();
    let mask = layered_mask();
    let q = q_field(&mask);
    let (mut u, mut v, mut w) = oracle_velocities(&g, &mask, &q);
    let before = (u.clone(), v.clone(), w.clone());
    let mut scratch = vec![0.0; g.workspace_len()];

    let iterations = g
        .project_masked(&mut u, &mut v, &mut w, &mask, &mut scratch, options())
        .expect("oracle projection must be admitted and converge");
    assert!(
        (1..=2000).contains(&iterations),
        "iterations = {iterations}"
    );

    // Gate 2: corrections on liquid-touching faces reproduce (q_H - q_L)/h.
    let mut worst_liquid_face: f64 = 0.0;
    for k in 0..N {
        for j in 0..N {
            for i in 0..N {
                let high = cell(i, j, k);
                let low_x = cell((i + N - 1) % N, j, k);
                if mask[low_x] || mask[high] {
                    worst_liquid_face = worst_liquid_face.max(u[g.u_index(i, j, k)].abs());
                }
                if j > 0 {
                    let low_y = cell(i, j - 1, k);
                    if mask[low_y] || mask[high] {
                        worst_liquid_face = worst_liquid_face.max(v[g.v_index(i, j, k)].abs());
                    }
                }
                let low_z = cell(i, j, (k + N - 1) % N);
                if mask[low_z] || mask[high] {
                    worst_liquid_face = worst_liquid_face.max(w[g.w_index(i, j, k)].abs());
                }
            }
        }
    }
    assert!(
        worst_liquid_face <= 1e-9,
        "liquid-touching residual {worst_liquid_face}"
    );

    // Gate 4: gas-gas faces are bitwise unchanged, periodic twins included.
    assert_gas_faces_unchanged(&g, &mask, (&u, &v, &w), (&before.0, &before.1, &before.2));

    // Gate 5: liquid-cell divergence of the output is within the tolerance.
    let (rms_div, max_div) = liquid_divergence(&g, &mask, &u, &v, &w);
    eprintln!("liquid divergence rms={rms_div:e} max={max_div:e} iterations={iterations}");
    assert!(rms_div <= 1e-12, "liquid RMS divergence {rms_div}");
}

#[test]
fn rejects_without_changing_fields() {
    let g = grid();
    let mask = layered_mask();
    let q = q_field(&mask);
    let (u0, v0, w0) = oracle_velocities(&g, &mask, &q);
    let mut scratch = vec![0.0; g.workspace_len()];

    let full = vec![true; N * N * N];
    let empty = vec![false; N * N * N];
    let short = vec![true; 3];
    let zero_budget = StepOptions {
        max_iterations: 0,
        ..options()
    };
    let mut nan_u = u0.clone();
    nan_u[0] = f64::NAN;

    let cases: Vec<(&str, Vec<bool>, Vec<f64>, StepOptions)> = vec![
        ("full liquid", full, u0.clone(), options()),
        ("no liquid", empty, u0.clone(), options()),
        ("short mask", short, u0.clone(), options()),
        ("zero budget", mask.clone(), u0.clone(), zero_budget),
        ("non-finite", mask.clone(), nan_u, options()),
    ];
    for (name, m, u_in, opts) in cases {
        let mut u = u_in.clone();
        let mut v = v0.clone();
        let mut w = w0.clone();
        let result = g.project_masked(&mut u, &mut v, &mut w, &m, &mut scratch, opts);
        assert!(result.is_err(), "{name} must be rejected");
        assert_eq!(u.len(), u_in.len());
        assert!(
            u.iter().zip(&u_in).all(|(a, b)| a.to_bits() == b.to_bits()),
            "{name} changed u"
        );
        assert!(v.iter().zip(&v0).all(|(a, b)| a.to_bits() == b.to_bits()));
        assert!(w.iter().zip(&w0).all(|(a, b)| a.to_bits() == b.to_bits()));
    }

    let mut u = u0.clone();
    let mut v = v0.clone();
    let mut w = w0.clone();
    let err = g
        .project_masked(
            &mut u,
            &mut v,
            &mut w,
            &vec![true; N * N * N],
            &mut scratch,
            options(),
        )
        .unwrap_err();
    assert!(matches!(err, FluidError::InvalidInput(_)));
}

// Arbitrary input velocities and a blob-shaped liquid region, not an oracle.
#[test]
fn arbitrary_velocities_on_a_blob_are_projected_on_liquid() {
    let g = grid();
    let mut mask = vec![false; N * N * N];
    for k in 0..N {
        for j in 0..N {
            for i in 0..N {
                let d = |a: usize, c: f64| (a as f64 + 0.5) / N as f64 - c;
                let r2 = d(i, 0.5).powi(2) + d(j, 0.4).powi(2) + d(k, 0.5).powi(2);
                mask[cell(i, j, k)] = r2 < 0.12;
            }
        }
    }
    let mut seed = 0x9e37_79b9_7f4a_7c15_u64;
    let mut next = || {
        seed = seed
            .wrapping_mul(6364136223846793005)
            .wrapping_add(1442695040888963407);
        ((seed >> 11) as f64 / (1u64 << 53) as f64) - 0.5
    };
    let mut u: Vec<f64> = (0..g.u_len()).map(|_| next()).collect();
    let mut v: Vec<f64> = (0..g.v_len()).map(|_| next()).collect();
    let mut w: Vec<f64> = (0..g.w_len()).map(|_| next()).collect();
    for k in 0..N {
        for j in 0..N {
            u[g.u_index(N, j, k)] = u[g.u_index(0, j, k)];
        }
    }
    for k in 0..N {
        for i in 0..N {
            v[g.v_index(i, 0, k)] = 0.0;
            v[g.v_index(i, N, k)] = 0.0;
        }
    }
    for j in 0..N {
        for i in 0..N {
            w[g.w_index(i, j, N)] = w[g.w_index(i, j, 0)];
        }
    }
    let gas_before = (u.clone(), v.clone(), w.clone());
    let mut scratch = vec![0.0; g.workspace_len()];
    let iterations = g
        .project_masked(&mut u, &mut v, &mut w, &mask, &mut scratch, options())
        .expect("blob projection must converge");

    let (rms, max) = liquid_divergence(&g, &mask, &u, &v, &w);
    eprintln!("blob liquid divergence rms={rms:e} max={max:e} iterations={iterations}");
    assert!(rms <= 1e-12, "blob RMS divergence {rms}");
    assert_gas_faces_unchanged(
        &g,
        &mask,
        (&u, &v, &w),
        (&gas_before.0, &gas_before.1, &gas_before.2),
    );
}

// Review counterexample on a4e9485: admission accepts `+0.0 == -0.0` on a
// periodic seam, and an unconditional twin copy then rewrote the sign bit of a
// gas-gas high twin. Both representations must survive on every gas-gas seam.
#[test]
fn signed_zero_gas_seam_twins_keep_their_bits() {
    let g = grid();
    let mask = layered_mask();
    let mut u = vec![0.0; g.u_len()];
    let mut v = vec![0.0; g.v_len()];
    let mut w = vec![0.0; g.w_len()];
    // Gas row j = 9: high twin -0.0 against a +0.0 low twin, and the reverse.
    u[g.u_index(N, 9, 0)] = -0.0;
    u[g.u_index(0, 9, 1)] = -0.0;
    w[g.w_index(3, 12, N)] = -0.0;
    w[g.w_index(4, 12, 0)] = -0.0;
    let before = (u.clone(), v.clone(), w.clone());
    let mut scratch = vec![0.0; g.workspace_len()];

    g.project_masked(&mut u, &mut v, &mut w, &mask, &mut scratch, options())
        .expect("a signed-zero gas seam is admitted");

    assert_eq!(u[g.u_index(N, 9, 0)].to_bits(), (-0.0_f64).to_bits());
    assert_eq!(u[g.u_index(0, 9, 1)].to_bits(), (-0.0_f64).to_bits());
    assert_eq!(w[g.w_index(3, 12, N)].to_bits(), (-0.0_f64).to_bits());
    assert_eq!(w[g.w_index(4, 12, 0)].to_bits(), (-0.0_f64).to_bits());
    assert_gas_faces_unchanged(&g, &mask, (&u, &v, &w), (&before.0, &before.1, &before.2));

    // A liquid-touching seam still gets a consistent pair of twins.
    let mut u2 = vec![0.0; g.u_len()];
    u2[g.u_index(N, 2, 0)] = -0.0; // row j = 2 is liquid
    let mut v2 = vec![0.0; g.v_len()];
    let mut w2 = vec![0.0; g.w_len()];
    g.project_masked(&mut u2, &mut v2, &mut w2, &mask, &mut scratch, options())
        .expect("liquid seam admitted");
    assert_eq!(
        u2[g.u_index(N, 2, 0)].to_bits(),
        u2[g.u_index(0, 2, 0)].to_bits()
    );
}

// Hydrostatic column: a uniform gravity predictor on the liquid y-faces must be
// cancelled exactly by a linear pressure column. No gravity lives in the solver;
// the predictor is prepared by the caller, as in the P0 qualification.
#[test]
fn hydrostatic_column_predictor_is_cancelled() {
    let g = grid();
    let mask = layered_mask();
    let g_dt = 9.81 * 0.01; // m/s, one explicit gravity step
    let mut u = vec![0.0; g.u_len()];
    let mut v = vec![0.0; g.v_len()];
    let mut w = vec![0.0; g.w_len()];
    for k in 0..N {
        for i in 0..N {
            // Faces j = 1..=LIQUID_LAYERS touch at least one liquid cell; j = 0 is a wall.
            for j in 1..=LIQUID_LAYERS {
                v[g.v_index(i, j, k)] = -g_dt;
            }
        }
    }
    let before = (u.clone(), v.clone(), w.clone());
    let mut scratch = vec![0.0; g.workspace_len()];
    let iterations = g
        .project_masked(&mut u, &mut v, &mut w, &mask, &mut scratch, options())
        .expect("hydrostatic column must converge");

    let mut worst: f64 = 0.0;
    for k in 0..N {
        for i in 0..N {
            for j in 0..=LIQUID_LAYERS {
                worst = worst.max(v[g.v_index(i, j, k)].abs());
            }
        }
    }
    assert_gas_faces_unchanged(&g, &mask, (&u, &v, &w), (&before.0, &before.1, &before.2));
    assert!(
        u.iter().chain(&w).all(|x| x.abs() <= 1e-9),
        "horizontal velocity must stay zero"
    );
    eprintln!("hydrostatic column: iterations={iterations} max |v| after projection={worst:e}");
    assert!(worst <= 1e-9, "hydrostatic residual {worst}");
}

#[test]
fn rejects_false_zero_in_published_face_divergence() {
    let wall = Axis::Walls {
        low: Slip::Free,
        high: Slip::Free,
    };
    let h = 2f64.powi(-20);
    let g = Grid::with_boundaries(3, 3, 3, h, [wall; 3]).unwrap();
    let mut liquid = vec![false; g.cell_count()];
    liquid[13] = true; // Center cell.
    let mut u = vec![0.0; g.u_len()];
    let mut v = vec![0.0; g.v_len()];
    let mut w = vec![0.0; g.w_len()];
    u[g.u_index(2, 1, 1)] = 1.0;
    v[g.v_index(1, 2, 1)] = 2f64.powi(-54);
    w[g.w_index(1, 1, 2)] = -1.0;
    let bits = |f: &[f64]| f.iter().map(|x| x.to_bits()).collect::<Vec<_>>();
    let before = (bits(&u), bits(&v), bits(&w));
    // (1 + 2^-54) - 1 rounds to zero. The exact rounded-face incidence / h
    // is 2^-34 / s, so zero iterations cannot certify these unchanged faces.
    let err = g
        .project_masked(
            &mut u,
            &mut v,
            &mut w,
            &liquid,
            &mut vec![0.0; g.workspace_len()],
            options(),
        )
        .unwrap_err();
    assert!(
        matches!(err, FluidError::NotConverged { iterations: 0, residual } if residual >= 2f64.powi(-34))
    );
    assert_eq!(before, (bits(&u), bits(&v), bits(&w)));
}
