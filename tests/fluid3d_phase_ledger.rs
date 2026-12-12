//! Integration fixtures only: pressure results are prescribed velocity data.
#[path = "support/phase_ledger.rs"]
mod phase_ledger;
use phase_ledger::*;
use this_3d::fluid::{FluidError, StepOptions};
use this_3d::fluid3d::{Axis, Grid, Slip};

#[test]
fn frozen_saturated_witness_packets() {
    let root = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("tests/fixtures/phase-feasibility/packets");
    let mut files = std::fs::read_dir(root)
        .unwrap()
        .map(|x| x.unwrap().path())
        .collect::<Vec<_>>();
    files.sort();
    assert_eq!(files.len(), 10);
    for path in files {
        let bytes = std::fs::read(&path).unwrap();
        assert_eq!(bytes.len() % 8, 0);
        let values = bytes
            .as_chunks::<8>()
            .0
            .iter()
            .map(|chunk| f64::from_le_bytes(*chunk))
            .collect::<Vec<_>>();
        assert_eq!(values[0], 0.);
        let dims = [values[1] as usize, values[2] as usize, values[3] as usize];
        let periodic = [values[4] == 1., values[5] == 1., values[6] == 1.];
        let n = dims.iter().product::<usize>();
        let mut c = values[16..16 + n].to_vec();
        let start = 16 + n;
        let sizes = dims.map(|d| n + n / d);
        let a = start + sizes[0];
        let b = a + sizes[1];
        let end = b + sizes[2];
        assert_eq!(values.len(), end + 3 * n);
        let inputs = Inputs {
            dims,
            periodic,
            dt: values[7],
            h: values[8],
            max_cfl: values[9],
            ceilings: values[10..16].try_into().unwrap(),
            speed: [&values[start..a], &values[a..b], &values[b..end]],
            theta: Some(&values[end..]),
        };
        let result = exercise(&mut c, inputs);
        let name = path.file_name().unwrap().to_str().unwrap();
        if name.ends_with("theta1-negative") {
            assert_eq!(result, Err(Error::Ledger), "{name}");
        } else {
            let report = result.unwrap();
            assert!(report.iter().zip(inputs.ceilings).all(|(&x, cap)| x <= cap));
            if name == "cg-8-1e-14-lattice52" {
                let mut tightened = inputs;
                tightened.ceilings[0] = 0.;
                let mut original = values[16..16 + n].to_vec();
                assert_eq!(exercise(&mut original, tightened), Err(Error::Budget(0)));
            }
        }
    }
}

#[test]
fn expansion_absolute_upper_keeps_signed_cancellation() {
    // Dense packet exp-612: component magnitudes lose cancellation by 1.17e-5.
    // Exact input bits keep this regression independent of decimal conversion.
    let large = f64::from_bits(0x5d3f_f118_11c9_8f03);
    let tiny = f64::from_bits(0x3e07_7af6_fd70_b0a8);
    let middle = f64::from_bits(0x4057_ee0e_54b7_14de);
    for sign in [-1., 1.] {
        let mut sum = Expansion::default();
        for x in [-large, -tiny, -middle, middle, large] {
            sum.add(sign * x).unwrap();
        }
        assert_eq!(
            sum.sign(),
            if sign < 0. {
                core::cmp::Ordering::Greater
            } else {
                core::cmp::Ordering::Less
            }
        );
        assert_eq!(sum.abs_upper().unwrap().to_bits(), tiny.to_bits());
    }
}

fn exercise(c: &mut [f64], p: Inputs) -> Result<Report, Error> {
    let n = c.len();
    let mut report = [-17.; 6];
    let before = c.iter().map(|x| x.to_bits()).collect::<Vec<_>>();
    let result = apply(
        p,
        c,
        &mut report,
        Scratch {
            faces: &mut vec![Face::default(); 3 * n],
            rows: &mut vec![Row::default(); n],
            staged: &mut vec![f64::NAN; n],
        },
    );
    if result.is_err() {
        assert_eq!(report, [-17.; 6]);
        assert!(c.iter().zip(before).all(|(x, b)| x.to_bits() == b));
    }
    result.map(|()| report)
}
fn wall() -> Axis {
    Axis::Walls {
        low: Slip::Free,
        high: Slip::Free,
    }
}
fn faces(g: Grid) -> [Vec<f64>; 3] {
    [g.u_len(), g.v_len(), g.w_len()].map(|n| vec![0.; n])
}
fn opts(tolerance: f64) -> StepOptions {
    StepOptions {
        tolerance,
        max_iterations: 2000,
        max_cfl: 1.,
    }
}

// Optional qualification input for the independent Fraction/Node driver.
// Format: three dimensions, periodic flags, dt/h/max_cfl, budgets, C, MAC arrays.
// No expected fluxes, reductions or cell outputs are supplied to that oracle.
fn export(name: &str, p: Inputs, c: &[f64]) {
    if let Some(dir) = std::env::var_os("PHASE_LEDGER_FIXTURES") {
        let mut bytes = Vec::new();
        for x in p
            .dims
            .map(|n| n as f64)
            .into_iter()
            .chain(p.periodic.map(|b| u8::from(b) as f64))
            .chain([p.dt, p.h, p.max_cfl])
            .chain(p.ceilings)
            .chain(c.iter().copied())
            .chain(p.speed.into_iter().flatten().copied())
        {
            bytes.extend_from_slice(&x.to_le_bytes());
        }
        std::fs::write(std::path::Path::new(&dir).join(name), bytes).unwrap();
    }
}

#[test]
fn s0_b_real_pressure() {
    let g = Grid::with_boundaries(4, 4, 4, 0.25, [wall(); 3]).unwrap();
    let mut f = faces(g);
    let mut mask = vec![false; 64];
    let (a, b) = (g.cell_index(1, 1, 1), g.cell_index(2, 1, 1));
    mask[a] = true;
    mask[b] = true;
    f[0][g.u_index(2, 1, 1)] = 7. / 8.;
    let [u, v, w] = &mut f;
    g.project_masked(
        u,
        v,
        w,
        &mask,
        &mut vec![0.; g.workspace_len()],
        opts(1e-12),
    )
    .unwrap();
    let mut c: Vec<_> = mask.iter().map(|&m| u8::from(m) as f64).collect();
    let p = Inputs {
        dims: [4; 3],
        periodic: [false; 3],
        dt: 1. / 16.,
        h: 0.25,
        max_cfl: 1.,
        theta: None,
        ceilings: [0.; 6],
        speed: f.each_ref().map(Vec::as_slice),
    };
    export("s0b", p, &c);
    assert_eq!(exercise(&mut c, p).unwrap(), [0.; 6]);
    assert_eq!((c[a], c[b]), (27. / 32., 1.));
    let mut expected = vec![0.; 64];
    expected[a] = 27. / 32.;
    expected[b] = 1.;
    for (i, j, k) in [(3, 1, 1), (2, 0, 1), (2, 2, 1), (2, 1, 0), (2, 1, 2)] {
        expected[g.cell_index(i, j, k)] = 1. / 32.;
    }
    assert_eq!(c, expected);
}
#[test]
fn f1_differential() {
    let g = Grid::new(3, 3, 3, 1.).unwrap();
    for (name, speed, dt) in [("f1", 0.1, 1.), ("f1-dyadic-speed", 0.25, 0.1)] {
        let mut f = faces(g);
        f[0].fill(speed);
        let p = Inputs {
            dims: [3; 3],
            periodic: [true; 3],
            dt,
            h: 1.,
            max_cfl: 1.,
            theta: None,
            ceilings: [1.; 6],
            speed: f.each_ref().map(Vec::as_slice),
        };
        let mut c: Vec<_> = (0..27)
            .map(|i| if i % 3 == 1 { 0.2 } else { 0.1 })
            .collect();
        let mut old = c.clone();
        g.advect_fraction(&mut old, p.speed, p.dt, 1., &mut [0.; 27])
            .unwrap();
        export(name, p, &c);
        if let Some(dir) = std::env::var_os("PHASE_LEDGER_FIXTURES") {
            let bytes: Vec<_> = old.iter().copied().flat_map(f64::to_le_bytes).collect();
            std::fs::write(
                std::path::Path::new(&dir).join(format!("{name}.old")),
                bytes,
            )
            .unwrap();
        }
        exercise(&mut c, p).unwrap();
        if name == "f1" {
            assert_eq!(old[2].to_bits(), 0x3fbc28f5c28f5c2a);
            assert_eq!(c[2].to_bits(), 0x3fbc28f5c28f5c29);
        }
    }
}
#[test]
fn rejected_shapes_including_checked_dimension_overflow() {
    let f = [0.; 12];
    let mut p = Inputs {
        dims: [2; 3],
        periodic: [false; 3],
        dt: 0.,
        h: 1.,
        max_cfl: 1.,
        theta: None,
        ceilings: [0.; 6],
        speed: [&f; 3],
    };
    let mut c = [0.5; 8];
    p.speed[2] = &f[..11];
    assert_eq!(exercise(&mut c, p), Err(Error::Shape));
    p.speed[2] = &f;
    p.theta = Some(&f);
    assert_eq!(exercise(&mut c, p), Err(Error::Shape));
    p.theta = None;
    p.dims = [usize::MAX, 2, 2];
    assert_eq!(exercise(&mut c, p), Err(Error::Shape));
}
#[test]
fn perturbed_pressure_fields() {
    for n in [8, 16, 32] {
        let h = 1. / n as f64;
        let g =
            Grid::with_boundaries(n, n, n, h, [Axis::Periodic, wall(), Axis::Periodic]).unwrap();
        let mask: Vec<_> = (0..n * n * n).map(|i| i / n % n < n / 2).collect();
        let mut predictor = faces(g);
        let [u, v, w] = &mut predictor;
        for k in 0..n {
            for j in 0..=n / 2 {
                for i in 0..n {
                    if j > 0 {
                        v[g.v_index(i, j, k)] = -9.81 * 0.01;
                    }
                    if j < n / 2 {
                        let [x, y, z] =
                            [i, j, k].map(|a| std::f64::consts::TAU * a as f64 / n as f64);
                        u[g.u_index(i, j, k)] = 1e-3 * (0.5 + x.sin() * y.cos() + 0.2 * z.sin());
                        w[g.w_index(i, j, k)] = 1e-3 * (0.2 + z.sin() * x.cos() + 0.3 * y.cos());
                        if j > 0 {
                            v[g.v_index(i, j, k)] += 1e-3 * y.sin() * z.cos();
                        }
                    }
                }
            }
        }
        for k in 0..n {
            for j in 0..n {
                u[g.u_index(n, j, k)] = u[g.u_index(0, j, k)];
            }
        }
        for j in 0..n {
            for i in 0..n {
                w[g.w_index(i, j, n)] = w[g.w_index(i, j, 0)];
            }
        }
        for tol in [1e-8, 1e-12, 1e-14] {
            let mut field = predictor.clone();
            let [u, v, w] = &mut field;
            let solved =
                g.project_masked(u, v, w, &mask, &mut vec![0.; g.workspace_len()], opts(tol));
            if matches!(solved, Err(FluidError::NotConverged { .. })) && n > 8 && tol == 1e-14 {
                assert!(
                    field
                        .iter()
                        .zip(&predictor)
                        .all(|(a, b)| a.iter().zip(b).all(|(x, y)| x.to_bits() == y.to_bits()))
                );
                eprintln!("pressure rejected n={n} tol={tol:e}: {solved:?}");
                continue;
            }
            solved.unwrap();
            let b = 64. * f64::EPSILON;
            let p = Inputs {
                dims: [n; 3],
                periodic: [true, false, true],
                speed: field.each_ref().map(Vec::as_slice),
                h,
                dt: 0.01,
                max_cfl: 1.,
                theta: None,
                ceilings: [0., 0., b, b, b, b],
            };
            let mut passive = vec![0.5; n * n * n];
            export(&format!("cg-{n}-{tol:e}"), p, &passive);
            let report = exercise(&mut passive, p).unwrap();
            let mut saturated: Vec<_> = mask.iter().map(|&m| u8::from(m) as f64).collect();
            let phase = exercise(&mut saturated, p);
            if let Err(e) = phase {
                assert!(matches!(e, Error::Ledger | Error::Candidate));
            }
            eprintln!("n={n} tol={tol:e} theta=1 passive={report:?} saturated={phase:?}");
        }
    }
}
