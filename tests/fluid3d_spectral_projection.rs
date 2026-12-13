//! Experimental witness only. No public FFT solver or mask support.
use std::f64::consts::{PI, TAU};
use std::time::Instant;
use this_3d::fluid::{FluidError, StepOptions};
use this_3d::fluid3d::Grid;

type Faces = [Vec<f64>; 3];
type Complex = [f64; 2];

fn index(p: [usize; 3], n: usize) -> usize {
    (p[2] * n + p[1]) * n + p[0]
}

fn shift(mut p: [usize; 3], axis: usize, delta: usize, n: usize) -> [usize; 3] {
    p[axis] = (p[axis] + delta) % n;
    p
}

fn face(g: Grid, axis: usize, [i, j, k]: [usize; 3]) -> usize {
    match axis {
        0 => g.u_index(i, j, k),
        1 => g.v_index(i, j, k),
        _ => g.w_index(i, j, k),
    }
}

fn each(n: usize) -> impl Iterator<Item = [usize; 3]> {
    (0..n).flat_map(move |k| (0..n).flat_map(move |j| (0..n).map(move |i| [i, j, k])))
}

fn copy_twins(g: Grid, n: usize, f: &mut Faces) {
    for axis in 0..3 {
        for p in each(n).filter(|p| p[axis] == 0) {
            let mut end = p;
            end[axis] = n;
            f[axis][face(g, axis, end)] = f[axis][face(g, axis, p)];
        }
    }
}

fn positive_symbol(k: [usize; 3], n: usize, h: f64) -> f64 {
    4.0 / (h * h)
        * k.iter()
            .map(|&m| (PI * m as f64 / n as f64).sin().powi(2))
            .sum::<f64>()
}

// Independent postcondition on the rounded published values. Grow an exact
// expansion with TwoSum; sum its magnitudes upward, then bound the RMS upward.
// This test fixture only admits bounded fields and finite round-to-nearest
// arithmetic. It is not the engine's certifier or a replacement for #125.
fn sum_parts(terms: [f64; 6]) -> ([f64; 6], usize) {
    let mut parts = [0.0; 6];
    let mut n = 0;
    for mut x in terms {
        let mut next = [0.0; 6];
        let mut m = 0;
        for &y in &parts[..n] {
            let s = x + y;
            let v = s - x;
            let e = (x - (s - v)) + (y - v);
            if e != 0.0 {
                next[m] = e;
                m += 1;
            }
            x = s;
        }
        next[m] = x;
        parts = next;
        n = m + 1;
    }
    (parts, n)
}

fn div_terms(g: Grid, f: &Faces, p: [usize; 3]) -> [f64; 6] {
    std::array::from_fn(|t| {
        let axis = t / 2;
        let mut q = p;
        if t % 2 == 0 {
            q[axis] += 1;
            f[axis][face(g, axis, q)]
        } else {
            -f[axis][face(g, axis, q)]
        }
    })
}

fn rms_upper(g: Grid, n: usize, h: f64, f: &Faces) -> f64 {
    let mut squares = 0.0_f64;
    for p in each(n) {
        let (parts, len) = sum_parts(div_terms(g, f, p));
        let magnitude = parts[..len]
            .iter()
            .filter(|x| **x != 0.0)
            .fold(0.0_f64, |sum, x| (sum + x.abs()).next_up());
        if magnitude != 0.0 {
            let bound = (magnitude / h).next_up();
            squares = (squares + (bound * bound).next_up()).next_up();
        }
    }
    if squares == 0.0 {
        0.0
    } else {
        (squares / n.pow(3) as f64).next_up().sqrt().next_up()
    }
}

fn fft_line(line: &mut [Complex], inverse: bool) {
    let n = line.len();
    let mut j = 0;
    for i in 1..n {
        let mut bit = n / 2;
        while j & bit != 0 {
            j ^= bit;
            bit >>= 1;
        }
        j ^= bit;
        if i < j {
            line.swap(i, j);
        }
    }
    let sign = if inverse { 1.0 } else { -1.0 };
    for len in (1..=n.ilog2()).map(|p| 1_usize << p) {
        for k in 0..len / 2 {
            let (s, c) = (sign * TAU * k as f64 / len as f64).sin_cos();
            for offset in (0..n).step_by(len) {
                let left = offset + k;
                let right = left + len / 2;
                let [a, b] = line[left];
                let [x, y] = line[right];
                let (u, v) = (c * x - s * y, s * x + c * y);
                line[left] = [a + u, b + v];
                line[right] = [a - u, b - v];
            }
        }
    }
    if inverse {
        for p in line {
            p[0] /= n as f64;
            p[1] /= n as f64;
        }
    }
}

fn fft_3d(spectrum: &mut [Complex], n: usize, inverse: bool) {
    let mut work = vec![[0.0; 2]; n];
    for axis in 0..3 {
        for a in 0..n {
            for b in 0..n {
                let location = |c| {
                    let mut p = [0; 3];
                    p[axis] = c;
                    p[(axis + 1) % 3] = a;
                    p[(axis + 2) % 3] = b;
                    index(p, n)
                };
                for (i, p) in work.iter_mut().enumerate() {
                    *p = spectrum[location(i)];
                }
                fft_line(&mut work, inverse);
                for (i, &p) in work.iter().enumerate() {
                    spectrum[location(i)] = p;
                }
            }
        }
    }
}

fn fft_project(n: usize, h: f64, input: &mut Faces, tolerance: f64) -> Result<f64, &'static str> {
    if ![8, 16, 32].contains(&n)
        || !(0.01..=1.0).contains(&h)
        || !tolerance.is_finite()
        || tolerance <= 0.0
    {
        return Err("unsupported fixture");
    }
    let g = Grid::new(n, n, n, h).map_err(|_| "unsupported fixture")?;
    if input
        .iter()
        .zip([g.u_len(), g.v_len(), g.w_len()])
        .any(|(f, len)| f.len() != len || f.iter().any(|v| !v.is_finite() || v.abs() > 1e5))
    {
        return Err("unsupported fixture");
    }
    for axis in 0..3 {
        for start in each(n).filter(|p| p[axis] == 0) {
            let mut end = start;
            end[axis] = n;
            if input[axis][face(g, axis, start)].to_bits()
                != input[axis][face(g, axis, end)].to_bits()
            {
                return Err("periodic twins");
            }
        }
    }
    let mut p: Vec<Complex> = each(n)
        .map(|pos| {
            let (parts, len) = sum_parts(div_terms(g, input, pos));
            [-parts[..len].iter().sum::<f64>() / h, 0.0]
        })
        .collect();
    fft_3d(&mut p, n, false);
    for f in each(n) {
        let k = index(f, n);
        if k == 0 {
            p[k] = [0.0; 2];
        } else {
            for z in &mut p[k] {
                *z /= positive_symbol(f, n, h);
            }
        }
    }
    fft_3d(&mut p, n, true);
    let mut staged = input.clone();
    for x in each(n) {
        for axis in 0..3 {
            let prev = shift(x, axis, n - 1, n);
            staged[axis][face(g, axis, x)] -= (p[index(x, n)][0] - p[index(prev, n)][0]) / h;
        }
    }
    copy_twins(g, n, &mut staged);
    let residual = rms_upper(g, n, h, &staged);
    if !residual.is_finite() || residual > tolerance {
        return Err("published divergence");
    }
    *input = staged;
    Ok(residual)
}

fn blank(g: Grid) -> Faces {
    [
        vec![0.0; g.u_len()],
        vec![0.0; g.v_len()],
        vec![0.0; g.w_len()],
    ]
}

fn mode(x: [usize; 3], k: [usize; 3], n: usize) -> f64 {
    let phase = (x[0] * k[0] + x[1] * k[1] + x[2] * k[2]) % n;
    (TAU * phase as f64 / n as f64).cos()
}

fn fixture(g: Grid, n: usize, h: f64, broadband: bool) -> (Faces, Faces, Vec<f64>) {
    let modes = [
        ([1, 0, 0], 0.065),
        ([1, 1, 1], 0.031),
        ([0, n / 2, 1], 0.015),
        ([n / 2, n / 2, n / 2], 0.004),
    ];
    let phi: Vec<f64> = each(n)
        .map(|p| {
            let q = modes.iter().map(|&(k, a)| a * mode(p, k, n)).sum::<f64>();
            let bits = (index(p, n) as u64)
                .wrapping_mul(0x9e3779b97f4a7c15)
                .rotate_left(19);
            q + if broadband {
                0.012 * ((bits >> 48) as f64 / 65536.0 - 0.5)
            } else {
                0.0
            }
        })
        .collect();
    let mut expect = blank(g);
    let mut input = blank(g);
    for p in each(n) {
        for axis in 0..3 {
            let gradient = (phi[index(p, n)] - phi[index(shift(p, axis, n - 1, n), n)]) / h;
            let base = [0.7, -0.3, 0.2][axis]
                + 0.05 * mode(p, std::array::from_fn(|a| usize::from(a != axis)), n);
            let f = face(g, axis, p);
            expect[axis][f] = base;
            input[axis][f] = base + gradient;
        }
    }
    copy_twins(g, n, &mut expect);
    copy_twins(g, n, &mut input);
    let exact_div = each(n)
        .map(|p| {
            -modes
                .iter()
                .map(|&(k, a)| positive_symbol(k, n, h) * a * mode(p, k, n))
                .sum::<f64>()
        })
        .collect();
    (input, expect, exact_div)
}

fn face_error(a: &Faces, b: &Faces) -> f64 {
    a.iter()
        .flatten()
        .zip(b.iter().flatten())
        .map(|(x, y)| (x - y).abs())
        .fold(0.0, f64::max)
}
fn mean_and_energy(g: Grid, n: usize, f: &Faces) -> ([f64; 3], f64) {
    let mut m = [0.0; 3];
    let mut e = 0.0;
    for p in each(n) {
        for axis in 0..3 {
            let v = f[axis][face(g, axis, p)];
            m[axis] += v;
            e += 0.5 * v * v;
        }
    }
    let volume = n.pow(3) as f64;
    (m.map(|x| x / volume), e / volume)
}

#[test]
fn staggered_eigenvalue_symbol_matches_low_high_and_nyquist_modes() {
    let n = 16;
    let h = 1.0 / n as f64;
    let g = Grid::new(n, n, n, h).unwrap();
    let (input, _, analytic) = fixture(g, n, h, false);
    for p in each(n) {
        let terms = div_terms(g, &input, p);
        let got = terms.iter().sum::<f64>() / h;
        assert!((got - analytic[index(p, n)]).abs() < 2e-12);
    }
}

#[test]
fn current_cg_and_test_fft_match_the_same_broadband_physical_outputs() {
    let tolerance = 1e-10;
    for n in [8, 16, 32] {
        let h = 1.0 / n as f64;
        let g = Grid::new(n, n, n, h).unwrap();
        let (input, expect, _) = fixture(g, n, h, true);
        let (initial_mean, initial_e) = mean_and_energy(g, n, &input);
        let mut spec = input.clone();
        let mut iter = input.clone();
        let [u, v, w] = &mut iter;
        let mut scratch = vec![0.0; g.workspace_len()];
        let start = Instant::now();
        let iterations = g
            .project(
                u,
                v,
                w,
                &mut scratch,
                StepOptions {
                    tolerance,
                    max_iterations: 1200,
                    ..Default::default()
                },
            )
            .unwrap();
        let cg_elapsed = start.elapsed();
        let start = Instant::now();
        let r_fft = fft_project(n, h, &mut spec, tolerance).unwrap();
        let fft_elapsed = start.elapsed();
        let r_cg = rms_upper(g, n, h, &iter);
        for f in [&spec, &iter] {
            assert!(face_error(f, &expect) < 2e-10);
            let (mean, energy) = mean_and_energy(g, n, f);
            assert!(energy < initial_e);
            for (x, y) in mean.iter().zip(initial_mean) {
                assert!((x - y).abs() < 2e-13);
            }
        }
        assert!(r_cg <= tolerance && r_fft <= tolerance);
        eprintln!(
            "n={n} cg={iterations} iterations, CG rms upper={r_cg:e}, FFT rms upper={r_fft:e}, CG={cg_elapsed:?}, FFT={fft_elapsed:?}"
        );
    }
}

#[test]
fn postcondition_catches_cancellation_and_preserves_rejected_bits() {
    let n = 8;
    let h = 0.125;
    let g = Grid::new(n, n, n, h).unwrap();
    let mut cancellation = blank(g);
    let cell = [1, 1, 1];
    let hidden = 2.0_f64.powi(-54);
    for (axis, v) in [1.0, hidden, -1.0].into_iter().enumerate() {
        let mut end = cell;
        end[axis] += 1;
        cancellation[axis][face(g, axis, end)] = v;
    }
    let terms = div_terms(g, &cancellation, cell);
    assert_eq!(terms.iter().sum::<f64>(), 0.0);
    let (parts, len) = sum_parts(terms);
    assert_eq!(parts[..len].iter().sum::<f64>(), hidden);
    let (input, _, _) = fixture(g, n, h, true);
    let bits = |f: &Faces| f.iter().flatten().map(|x| x.to_bits()).collect::<Vec<_>>();
    let mut candidate = input.clone();
    assert_eq!(
        fft_project(n, h, &mut candidate, 1e-30),
        Err("published divergence")
    );
    assert_eq!(bits(&candidate), bits(&input));
    let [u, v, w] = &mut candidate;
    assert!(matches!(
        g.project(
            u,
            v,
            w,
            &mut vec![0.0; g.workspace_len()],
            StepOptions {
                tolerance: 1e-30,
                max_iterations: 1,
                ..Default::default()
            }
        ),
        Err(FluidError::NotConverged { .. })
    ));
    assert_eq!(bits(&candidate), bits(&input));
    let seam = face(g, 0, [n, 0, 0]);
    candidate[0][seam] = -candidate[0][seam];
    let before = bits(&candidate);
    assert_eq!(
        fft_project(n, h, &mut candidate, 1e-10),
        Err("periodic twins")
    );
    assert_eq!(bits(&candidate), before);
}
