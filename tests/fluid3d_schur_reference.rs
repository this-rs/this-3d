//! Bounded reference only: eliminate a checkerboard of the unit MAC
//! pressure graph. No production solver or boundary admission is changed.
use std::collections::BTreeMap;
use this_3d::fluid::{FluidError, StepOptions};
use this_3d::fluid3d::{Axis, Grid, Slip};

const N: usize = 8;
const TOL: f64 = 1e-10;
type Faces = [Vec<f64>; 3];
type Rows = Vec<Vec<(usize, f64)>>;

fn cell([i, j, k]: [usize; 3], n: usize) -> usize {
    (k * n + j) * n + i
}
fn pos(c: usize, n: usize) -> [usize; 3] {
    [c % n, c / n % n, c / (n * n)]
}
fn even(p: [usize; 3]) -> bool {
    p.iter().sum::<usize>().is_multiple_of(2)
}
fn each(c: usize, n: usize, periodic: [bool; 3]) -> impl Iterator<Item = usize> {
    let p = pos(c, n);
    (0..3).flat_map(move |a| {
        [false, true].into_iter().filter_map(move |up| {
            let at = p[a];
            let to = match (up, at) {
                (true, x) if x + 1 < n => x + 1,
                (false, x) if x > 0 => x - 1,
                (true, _) if periodic[a] => 0,
                (false, _) if periodic[a] => n - 1,
                _ => return None, // impermeable wall: no pressure edge
            };
            let mut q = p;
            q[a] = to;
            Some(cell(q, n))
        })
    })
}
struct System {
    red: Vec<usize>,
    black: Vec<usize>,
    degree: Vec<f64>,
    adjacent: Vec<Vec<usize>>,
    rows: Rows,
}
fn schur(
    n: usize,
    periodic: [bool; 3],
    liquid: &[bool],
    gas_as_wall_mutant: bool,
) -> Result<System, &'static str> {
    if !n.is_multiple_of(2) && periodic.into_iter().any(|a| a) {
        return Err("odd periodic wrap is not bipartite");
    }
    if n != N || liquid.len() != N.pow(3) {
        return Err("only unit 8 cubed reference");
    }
    let mut red = vec![];
    let mut black = vec![];
    let mut degree = vec![0.0; liquid.len()];
    let mut adjacent = vec![vec![]; liquid.len()];
    for (c, &wet) in liquid.iter().enumerate() {
        if !wet {
            continue;
        }
        if even(pos(c, n)) {
            red.push(c);
        } else {
            black.push(c);
        }
        for t in each(c, n, periodic) {
            if liquid[t] {
                adjacent[c].push(t);
            }
            // Gas contributes a diagonal face weight, but no unknown.
            if liquid[t] || !gas_as_wall_mutant {
                degree[c] += 1.0;
            }
        }
        if degree[c] == 0.0 {
            return Err("isolated wet cell");
        }
    }
    let mut where_red = vec![None; liquid.len()];
    for (r, &c) in red.iter().enumerate() {
        where_red[c] = Some(r);
    }
    let rows = red
        .iter()
        .enumerate()
        .map(|(r, &c)| {
            let mut row = BTreeMap::from([(r, degree[c])]);
            for &b in &adjacent[c] {
                for &j in &adjacent[b] {
                    *row.entry(where_red[j].expect("bipartite wrap"))
                        .or_insert(0.0) -= 1.0 / degree[b];
                }
            }
            row.into_iter().collect()
        })
        .collect();
    Ok(System {
        red,
        black,
        degree,
        adjacent,
        rows,
    })
}

fn dot(x: &[f64], y: &[f64]) -> f64 {
    x.iter().zip(y).map(|(a, b)| a * b).sum()
}

fn reduced(s: &System, rhs: &[f64], gauge: bool) -> (Vec<f64>, usize) {
    // Gauge only for the all-wet connected nullspace; choose red cell 0.
    // The test supplies a compatible divergence from actual periodic faces.
    let start = usize::from(gauge);
    let mut residual: Vec<_> = s
        .red
        .iter()
        .map(|&c| {
            rhs[c]
                + s.adjacent[c]
                    .iter()
                    .map(|&b| rhs[b] / s.degree[b])
                    .sum::<f64>()
        })
        .collect();
    if gauge {
        residual[0] = 0.0;
    }
    let mut direction = residual.clone();
    let mut x = vec![0.0; s.red.len()];
    let mut rr = dot(&residual, &residual);
    let mut image = vec![0.0; s.red.len()];
    let mut iterations = 0;
    while rr > 1e-24 && iterations < 1000 {
        for (r, row) in s.rows.iter().enumerate().skip(start) {
            image[r] = row.iter().map(|&(i, a)| a * direction[i]).sum();
        }
        let alpha = rr / dot(&direction, &image);
        assert!(alpha.is_finite() && alpha > 0.0);
        for i in start..x.len() {
            x[i] += alpha * direction[i];
            residual[i] -= alpha * image[i];
        }
        let next = dot(&residual, &residual);
        let beta = next / rr;
        for i in start..x.len() {
            direction[i] = residual[i] + beta * direction[i];
        }
        rr = next;
        iterations += 1;
    }
    assert!(rr <= 1e-24 && rr.is_finite());
    let mut p = vec![0.0; rhs.len()];
    for (&c, x) in s.red.iter().zip(x) {
        p[c] = x;
    }
    for &b in &s.black {
        p[b] = (rhs[b] + s.adjacent[b].iter().map(|&r| p[r]).sum::<f64>()) / s.degree[b];
    }
    (p, iterations)
}

fn face(g: Grid, a: usize, [i, j, k]: [usize; 3]) -> usize {
    match a {
        0 => g.u_index(i, j, k),
        1 => g.v_index(i, j, k),
        _ => g.w_index(i, j, k),
    }
}
fn twins(g: Grid, f: &mut Faces, periodic: [bool; 3]) {
    for (a, values) in f.iter_mut().enumerate() {
        if !periodic[a] {
            continue;
        }
        for c in 0..N.pow(3) {
            let p = pos(c, N);
            if p[a] != 0 {
                continue;
            }
            let mut q = p;
            q[a] = N;
            values[face(g, a, q)] = values[face(g, a, p)];
        }
    }
}
// Actual rounded faces, independent of the sparse operator and CG residual.
// Five well-scaled binary64 additions over bounded fixture values are covered
// by 8 eps times an upward absolute sum, then form an upward RMS bound.
fn divergence_inputs(g: Grid, f: &Faces, p: [usize; 3]) -> [f64; 6] {
    std::array::from_fn(|i| {
        let a = i / 2;
        let mut q = p;
        if i.is_multiple_of(2) {
            q[a] += 1;
            f[a][face(g, a, q)]
        } else {
            -f[a][face(g, a, q)]
        }
    })
}
fn rms_upper(g: Grid, f: &Faces, mask: &[bool]) -> f64 {
    let mut squares = 0.0_f64;
    let mut count = 0;
    for (c, &wet) in mask.iter().enumerate() {
        if !wet {
            continue;
        }
        count += 1;
        let terms = divergence_inputs(g, f, pos(c, N));
        let magnitude = terms
            .iter()
            .fold(0.0_f64, |sum, v| (sum + v.abs()).next_up());
        let signed = terms.iter().sum::<f64>();
        let upper = (signed.abs() + (8.0 * f64::EPSILON * magnitude).next_up()).next_up();
        squares = (squares + (upper * upper).next_up()).next_up();
    }
    (squares / count as f64).next_up().sqrt().next_up()
}

fn apply(
    g: Grid,
    input: &Faces,
    p: &[f64],
    mask: &[bool],
    periodic: [bool; 3],
    direction: f64,
) -> Faces {
    let mut stages = input.clone();
    for c in 0..N.pow(3) {
        let xyz = pos(c, N);
        for (a, stage) in stages.iter_mut().enumerate() {
            let mut prev = xyz;
            if xyz[a] == 0 && !periodic[a] {
                continue;
            }
            prev[a] = (xyz[a] + N - 1) % N;
            let previous = cell(prev, N);
            if mask[c] || mask[previous] {
                stage[face(g, a, xyz)] += direction * (p[c] - p[previous]);
            }
        }
    }
    twins(g, &mut stages, periodic);
    stages
}

fn verify(axes: [bool; 3], mask: Vec<bool>) {
    let sealed = mask.iter().all(|l| *l);
    let g = Grid::with_boundaries(
        N,
        N,
        N,
        1.0,
        axes.map(|p| {
            if p {
                Axis::Periodic
            } else {
                Axis::Walls {
                    low: Slip::Free,
                    high: Slip::Free,
                }
            }
        }),
    )
    .unwrap();
    let mut target = [
        vec![0.0; g.u_len()],
        vec![0.0; g.v_len()],
        vec![0.0; g.w_len()],
    ];
    for (a, values) in target.iter_mut().enumerate() {
        if axes[a] {
            values.fill([0.375, -0.25, 0.125][a]);
        }
    }
    let gas_face = face(g, 0, [2, 0, 0]);
    if !sealed {
        assert!(!mask[cell([1, 0, 0], N)] && !mask[cell([2, 0, 0], N)]);
        target[0][gas_face] = 0.28125;
    }
    let p_exact: Vec<_> = mask
        .iter()
        .enumerate()
        .map(|(c, wet)| {
            if *wet {
                ((c as u64).wrapping_mul(0x9e3779b97f4a7c15).rotate_left(17) >> 56) as f64 / 256.0
            } else {
                0.0
            }
        })
        .collect();
    assert_eq!(p_exact[0], 0.0);
    // Exact dyadic gradient and independently chosen divergence-free carrier.
    let input = apply(g, &target, &p_exact, &mask, axes, 1.0);
    let rhs: Vec<f64> = mask
        .iter()
        .enumerate()
        .map(|(c, &wet)| {
            if wet {
                -divergence_inputs(g, &input, pos(c, N)).iter().sum::<f64>()
            } else {
                0.0
            }
        })
        .collect();
    let system = schur(N, axes, &mask, false).unwrap();
    let (p, iterations) = reduced(&system, &rhs, sealed);
    assert!(p.iter().zip(p_exact).all(|(a, b)| (a - b).abs() < 2e-10));
    let stage = apply(g, &input, &p, &mask, axes, -1.0);
    let schur_rms = rms_upper(g, &stage, &mask);
    assert!(schur_rms < TOL);
    let mut production = input.clone();
    let [u, v, w] = &mut production;
    let mut scratch = vec![0.0; g.workspace_len()];
    let opt = StepOptions {
        tolerance: TOL,
        max_iterations: 1200,
        ..Default::default()
    };
    let cg = if sealed {
        g.project(u, v, w, &mut scratch, opt)
    } else {
        g.project_masked(u, v, w, &mask, &mut scratch, opt)
    }
    .unwrap();
    let cg_rms = rms_upper(g, &production, &mask);
    assert!(cg_rms <= TOL);
    for f in [&stage, &production] {
        if !sealed {
            assert_eq!(f[0][gas_face].to_bits(), target[0][gas_face].to_bits());
        }
        assert!(
            f.iter()
                .flatten()
                .zip(target.iter().flatten())
                .all(|(a, b)| (a - b).abs() < 2e-10)
        );
    }
    if !sealed {
        let mut too_tight = input.clone();
        let [u, v, w] = &mut too_tight;
        let result = g.project_masked(
            u,
            v,
            w,
            &mask,
            &mut scratch,
            StepOptions {
                tolerance: 1e-20,
                max_iterations: 1,
                ..opt
            },
        );
        assert!(matches!(result, Err(FluidError::NotConverged { .. })));
        let bits = |f: &Faces| f.iter().flatten().map(|v| v.to_bits()).collect::<Vec<_>>();
        assert_eq!(bits(&too_tight), bits(&input));
    }
    eprintln!(
        "axes={axes:?} sealed={sealed} full={} reduced={} reconstructed={} max stencil={} CG={cg} Schur CG={iterations} upper divergence {cg_rms:e}/{schur_rms:e}",
        system.red.len() + system.black.len(),
        system.red.len(),
        system.black.len(),
        system.rows.iter().map(Vec::len).max().unwrap()
    );
}

#[test]
fn exact_row_distinguishes_pressure_zero_gas_from_impermeable_wall() {
    let mut all = vec![true; N.pow(3)];
    let gas = cell([1, 0, 0], N);
    for (kind, diag, cross, sum, len) in [
        ("wet", 30, -2, 0, 19),
        ("gas", 31, -1, 6, 18),
        ("mutant", 25, -1, 0, 18),
    ] {
        all[gas] = kind == "wet";
        let a = schur(N, [true; 3], &all, kind == "mutant").unwrap();
        let cross_cell = cell([1, 1, 0], N);
        let row: Vec<_> = a.rows[0]
            .iter()
            .map(|&(i, v)| (a.red[i], 6.0 * v))
            .collect();
        let coefficient = |c| row.iter().find(|&&(j, _)| j == c).unwrap().1;
        assert_eq!(row.len(), len);
        assert!((coefficient(0) - diag as f64).abs() < 1e-12);
        assert!((coefficient(cross_cell) - cross as f64).abs() < 1e-12);
        assert!((row.iter().map(|&(_, v)| v).sum::<f64>() - sum as f64).abs() < 1e-12);
    }
    assert!(matches!(
        schur(7, [true; 3], &all, false),
        Err("odd periodic wrap is not bipartite")
    ));
}

#[test]
fn reduced_pressure_reconstructs_both_phases_and_preserves_rounded_velocity() {
    verify([true; 3], vec![true; N.pow(3)]);
    let mut mask = vec![true; N.pow(3)];
    mask[cell([1, 0, 0], N)] = false;
    mask[cell([2, 0, 0], N)] = false;
    verify([true; 3], mask.clone());
    verify([true, false, true], mask);
}
