use std::f64::consts::PI;
use this_3d::field::{Error, Grid};

const BOX: Grid = Grid {
    size: [4, 3, 5],
    spacing: 0.5,
    diffusion: [0.25, 0.125],
    rates: [0.0, 0.0],
};

#[test]
fn the_six_faces_and_a_closed_corner_use_the_correct_species_stride() {
    let n = 4 * 3 * 5;
    let mut input = vec![0.0; 2 * n];
    // A is inside the box at (1,1,1), B is at the far corner.
    input[17] = 8.0;
    input[2 * n - 1] = 16.0;
    let mut result = vec![f64::NAN; 2 * n];
    BOX.step(0.125, &input, &mut result).unwrap();

    let mut expected = vec![0.0; 2 * n];
    expected[17] = 2.0;
    for offset in [1, 4, 12] {
        expected[17 - offset] = 1.0;
        expected[17 + offset] = 1.0;
        expected[2 * n - 1 - offset] = 1.0;
    }
    expected[2 * n - 1] = 13.0;
    assert_eq!(result, expected);
}

#[test]
fn thin_domains_accept_their_actual_stability_limit_and_convert_after_diffusion() {
    let g = Grid {
        size: [1, 1, 2],
        diffusion: [1.0, 0.0],
        rates: [4.0, 0.0],
        ..BOX
    };
    let mut output = [0.0; 4];
    // At unit outflow, A exchanges cells and then half turns into stationary B.
    let before = [4.0, 1e-40, 0.0, 1.0];
    g.step(0.25, &before, &mut output).unwrap();
    assert_eq!(output, [5e-41, 2.0, 5e-41, 3.0]);
    let previous = output;
    assert_eq!(
        g.step(0.25_f64.next_up(), &before, &mut output),
        Err(Error::UnstableStep)
    );
    assert_eq!(output, previous);
}

#[test]
fn fast_exchange_preserves_equilibrium_and_a_small_retained_fraction() {
    let mut g = Grid {
        size: [1, 1, 1],
        rates: [3e20, 1e20],
        ..BOX
    };
    let mut out = [0.0; 2];
    g.step(1.0, &[1.0, 3.0], &mut out).unwrap();
    assert_eq!(out, [1.0, 3.0]);
    g.rates = [1e20, 0.0];
    g.step(1.0, &[1.0, 0.0], &mut out).unwrap();
    assert_eq!(out, [1e-20, 1.0]);
}

#[test]
fn unequal_diffusivities_and_reversible_exchange_conserve_total_amount() {
    let g = Grid {
        rates: [1.3, 0.4],
        ..BOX
    };
    let mut state: Vec<_> = (0..g.len_values().unwrap())
        .map(|i| ((i * 193) % 97) as f64 / 128.0)
        .collect();
    let mut out = vec![0.0; state.len()];
    let amount = |values: &[f64]| values.iter().sum::<f64>() * g.spacing.powi(3);
    let initial = amount(&state);
    for _ in 0..500 {
        g.step(1.0 / 6.0, &state, &mut out).unwrap();
        assert!(out.iter().all(|&x| x.is_finite() && x >= 0.0));
        assert!((amount(&out) / initial - 1.0).abs() < 1e-13);
        std::mem::swap(&mut state, &mut out);
    }
}

// Continuous no-flux solution for equal diffusivities and an initial product
// of cosine modes in A. The spatial eigenvalue is -3π² on a unit cube.
// Halving h and quartering dt should reduce the error by a factor near four.
fn mode_error(n: usize) -> f64 {
    let h = 1.0 / n as f64;
    let d = 0.025;
    let g = Grid {
        size: [n; 3],
        spacing: h,
        diffusion: [d; 2],
        rates: [2.0, 1.0],
    };
    let cosine = |i: usize| (PI * (i as f64 + 0.5) * h).cos();
    let mut state = vec![0.0; 2 * n.pow(3)];
    let mut exact = state.clone();
    let t = 0.5;
    let fraction_a = (1.0 + 2.0 * f64::exp(-3.0 * t)) / 3.0;
    let decay = (-3.0 * PI.powi(2) * d * t).exp();
    for i in 0..n.pow(3) {
        let mode = 0.5 * cosine(i % n) * cosine(i / n % n) * cosine(i / (n * n));
        state[i] = 1.0 + mode;
        let total = 1.0 + mode * decay;
        exact[i] = total * fraction_a;
        exact[i + n.pow(3)] = total * (1.0 - fraction_a);
    }
    let mut scratch = vec![0.0; state.len()];
    for _ in 0..n * n / 2 {
        g.step(h * h, &state, &mut scratch).unwrap();
        std::mem::swap(&mut state, &mut scratch);
    }
    state
        .iter()
        .zip(exact)
        .map(|(x, y)| (x - y).abs())
        .fold(0.0, f64::max)
}

#[test]
fn converges_to_the_continuous_reaction_diffusion_solution_in_3d() {
    let errors = [4, 8, 16].map(mode_error);
    println!("Peak concentration error at t=0.5 s for n=4, 8, 16: {errors:?}");
    for pair in errors.windows(2) {
        assert!((3.3..4.5).contains(&(pair[0] / pair[1])), "{errors:?}");
    }
    assert!(errors[2] < 0.002, "{errors:?}");
}

#[test]
fn rejects_bad_shapes_steps_coefficients_and_state_before_writing() {
    use Error::*;
    let src = vec![1.0; BOX.len_values().unwrap()];
    let original = vec![7.0; src.len()];
    let mut out = original.clone();
    let mut reject = |g: Grid, dt, error| {
        assert_eq!(g.step(dt, &src, &mut out), Err(error));
        assert_eq!(out, original);
    };
    for size in [[1, 0, 2], [1, 1, usize::MAX]] {
        reject(Grid { size, ..BOX }, 0.1, InvalidGrid);
    }
    reject(
        Grid {
            spacing: f64::NAN,
            ..BOX
        },
        0.1,
        InvalidGrid,
    );
    reject(
        Grid {
            spacing: 1e-200,
            ..BOX
        },
        0.1,
        NumericalRange,
    );
    let rates = [-1.0, 1.0];
    reject(Grid { rates, ..BOX }, 0.1, InvalidCoefficient);
    let rates = [f64::MAX; 2];
    let diffusion = [0.0; 2];
    reject(
        Grid {
            rates,
            diffusion,
            ..BOX
        },
        0.9,
        NumericalRange,
    );
    let diffusion = [0.0, f64::INFINITY];
    reject(Grid { diffusion, ..BOX }, 0.1, InvalidCoefficient);
    for dt in [f64::NAN, 0.0, -0.5, f64::INFINITY] {
        reject(BOX, dt, InvalidTimeStep);
    }
    reject(BOX, 0.17, UnstableStep);
    assert_eq!(BOX.step(0.1, &src[1..], &mut out), Err(InvalidLength));
    assert_eq!(BOX.step(0.1, &src, &mut out[1..]), Err(InvalidLength));
    assert_eq!(out, original);
    let mut bad = src;
    for value in [-0.01, f64::NAN, f64::MAX, f64::INFINITY] {
        *bad.last_mut().unwrap() = value;
        assert_eq!(BOX.step(0.1, &bad, &mut out), Err(InvalidConcentration));
        assert_eq!(out, original);
    }
}
