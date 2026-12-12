//! S0 characterization, NOT qualification of a coupled free-surface integrator.
//! Gates and prior-probe chronology: docs/still-basin-3d.md.
use this_3d::fluid::{FluidError, StepOptions};
use this_3d::fluid3d::{Axis, Grid, Slip};

type Faces = [Vec<f64>; 3];

fn wall() -> Axis {
    Axis::Walls {
        low: Slip::Free,
        high: Slip::Free,
    }
}
fn options() -> StepOptions {
    StepOptions {
        tolerance: 1e-12,
        max_iterations: 2000,
        max_cfl: 1.0,
    }
}
fn zero_faces(g: &Grid) -> Faces {
    [
        vec![0.0; g.u_len()],
        vec![0.0; g.v_len()],
        vec![0.0; g.w_len()],
    ]
}
fn bits(f: &Faces) -> [Vec<u64>; 3] {
    f.each_ref().map(|a| scalar_bits(a))
}
fn scalar_bits(c: &[f64]) -> Vec<u64> {
    c.iter().map(|x| x.to_bits()).collect()
}
fn lower_half(g: &Grid, n: usize) -> Vec<bool> {
    let mut mask = vec![false; g.cell_count()];
    for k in 0..n {
        for j in 0..n / 2 {
            for i in 0..n {
                mask[g.cell_index(i, j, k)] = true;
            }
        }
    }
    mask
}
fn fraction(mask: &[bool]) -> Vec<f64> {
    mask.iter()
        .map(|&liquid| if liquid { 1.0 } else { 0.0 })
        .collect()
}
fn project(g: &Grid, f: &mut Faces, mask: &[bool]) -> Result<u32, FluidError> {
    let [u, v, w] = f;
    g.project_masked(u, v, w, mask, &mut vec![0.0; g.workspace_len()], options())
}
// Test-owned face sampling, not production divergence/balance helpers.
fn incidence_and_peak(g: &Grid, f: &Faces, i: usize, j: usize, k: usize) -> (f64, f64) {
    let low = [g.u_index(i, j, k), g.v_index(i, j, k), g.w_index(i, j, k)];
    let high = [
        g.u_index(i + 1, j, k),
        g.v_index(i, j + 1, k),
        g.w_index(i, j, k + 1),
    ];
    let mut incidence = 0.0;
    let mut peak: f64 = 0.0;
    for a in 0..3 {
        let lo = f[a][low[a]];
        let hi = f[a][high[a]];
        incidence += hi - lo;
        peak = peak.max(lo.abs()).max(hi.abs());
    }
    (incidence, peak)
}
fn failing_cells(g: &Grid, n: usize, f: &Faces, mask: &[bool], liquid: bool) -> usize {
    let mut count = 0;
    for k in 0..n {
        for j in 0..n {
            for i in 0..n {
                if mask[g.cell_index(i, j, k)] == liquid {
                    let (net, peak) = incidence_and_peak(g, f, i, j, k);
                    count += usize::from(net.abs() > 16.0 * f64::EPSILON * peak);
                }
            }
        }
    }
    count
}
fn volume(c: &[f64], h: f64) -> f64 {
    let (mut sum, mut correction) = (0.0, 0.0);
    for &value in c {
        let term = value - correction;
        let next = sum + term;
        correction = (next - sum) - term;
        sum = next;
    }
    sum * h.powi(3)
}

#[test]
fn hydrostatic_pressure_success_is_not_fraction_admission_or_joint_rollback() {
    let n = 16;
    let g = Grid::with_boundaries(
        n,
        n,
        n,
        1.0 / n as f64,
        [Axis::Periodic, wall(), Axis::Periodic],
    )
    .unwrap();
    let mask = lower_half(&g, n);
    let mut f = zero_faces(&g);
    for k in 0..n {
        for i in 0..n {
            for j in 1..=n / 2 {
                f[1][g.v_index(i, j, k)] = -9.81 * 0.01;
            }
        }
    }
    let predictor_bits = bits(&f);
    let iterations = project(&g, &mut f, &mask).expect("known pressure-only hydrostatic fixture");
    assert!((1..=2000).contains(&iterations));
    let max_speed = f.iter().flatten().map(|x| x.abs()).fold(0.0, f64::max);
    assert!(max_speed <= 1e-9, "pressure-only speed {max_speed:e}");
    let failures = failing_cells(&g, n, &f, &mask, true);
    assert!(
        failures > 0,
        "known near-rest F1 incompatibility must be explicit"
    );
    let projected_bits = bits(&f);
    assert_ne!(
        projected_bits, predictor_bits,
        "pressure really changed the predictor"
    );
    for dt in [0.01, 0.0] {
        let mut c = fraction(&mask);
        let before = scalar_bits(&c);
        let err = g
            .advect_fraction(
                &mut c,
                f.each_ref().map(Vec::as_slice),
                dt,
                1.0,
                &mut vec![0.0; g.cell_count()],
            )
            .unwrap_err();
        assert!(matches!(
            err,
            FluidError::InvalidInput("unbalanced fraction face flux")
        ));
        assert_eq!(scalar_bits(&c), before);
        assert_eq!(
            bits(&f),
            projected_bits,
            "F1 cannot undo an earlier pressure call"
        );
    }
    eprintln!(
        "hydrostatic S0: n={n} iterations={iterations} max_speed={max_speed:e} failing_liquid_cells={failures}; F1 rejects at dt=.01 and dt=0"
    );
}

#[test]
fn exactly_balanced_liquid_can_create_unbalanced_gas_from_clean_gas_input() {
    let n = 4;
    let g = Grid::with_boundaries(n, n, n, 0.25, [wall(); 3]).unwrap();
    let mut mask = vec![false; g.cell_count()];
    mask[g.cell_index(1, 1, 1)] = true;
    mask[g.cell_index(2, 1, 1)] = true;
    let mut f = zero_faces(&g);
    f[0][g.u_index(2, 1, 1)] = 7.0 / 8.0; // Liquid-liquid face only.
    assert_eq!(failing_cells(&g, n, &f, &mask, false), 0);
    project(&g, &mut f, &mask).expect("two-cell pressure mode");
    assert_eq!(f[0][g.u_index(2, 1, 1)], 5.0 / 8.0);
    assert_eq!(f[0][g.u_index(1, 1, 1)], 1.0 / 8.0);
    assert_eq!(f[0][g.u_index(3, 1, 1)], 1.0 / 8.0);
    for i in [1, 2] {
        assert_eq!(incidence_and_peak(&g, &f, i, 1, 1).0, 0.0);
    }
    assert_eq!(failing_cells(&g, n, &f, &mask, true), 0);
    assert_eq!(failing_cells(&g, n, &f, &mask, false), 10);
    let mut expected = zero_faces(&g);
    expected[0][g.u_index(2, 1, 1)] = 5.0 / 8.0;
    expected[0][g.u_index(1, 1, 1)] = 1.0 / 8.0;
    expected[0][g.u_index(3, 1, 1)] = 1.0 / 8.0;
    // Enumerate all ten liquid/gas normal faces, not a sampled residual.
    for i in [1, 2] {
        let sign = if i == 1 { 1.0 } else { -1.0 };
        assert_eq!(f[1][g.v_index(i, 1, 1)], sign / 8.0);
        assert_eq!(f[1][g.v_index(i, 2, 1)], -sign / 8.0);
        assert_eq!(f[2][g.w_index(i, 1, 1)], sign / 8.0);
        assert_eq!(f[2][g.w_index(i, 1, 2)], -sign / 8.0);
        expected[1][g.v_index(i, 1, 1)] = sign / 8.0;
        expected[1][g.v_index(i, 2, 1)] = -sign / 8.0;
        expected[2][g.w_index(i, 1, 1)] = sign / 8.0;
        expected[2][g.w_index(i, 1, 2)] = -sign / 8.0;
    }
    // All remaining faces, including every gas-gas face, must stay zero.
    assert_eq!(bits(&f), bits(&expected));
    let mut c = fraction(&mask);
    let before = scalar_bits(&c);
    let err = g
        .advect_fraction(
            &mut c,
            f.each_ref().map(Vec::as_slice),
            0.01,
            1.0,
            &mut vec![0.0; g.cell_count()],
        )
        .unwrap_err();
    assert!(matches!(
        err,
        FluidError::InvalidInput("unbalanced fraction face flux")
    ));
    assert_eq!(scalar_bits(&c), before);
}

#[test]
fn exact_zero_flow_control_preserves_fraction_and_volume_for_64_steps() {
    const STEPS: usize = 64;
    for n in [16, 32] {
        let h = 1.0 / n as f64;
        let g =
            Grid::with_boundaries(n, n, n, h, [Axis::Periodic, wall(), Axis::Periodic]).unwrap();
        let mask = lower_half(&g, n); // Prescribed, not a qualified fraction-to-mask rule.
        let mut f = zero_faces(&g);
        let mut c = fraction(&mask);
        let initial_bits = scalar_bits(&c);
        let initial_volume = volume(&c, h);
        let domain_volume = (n as f64 * h).powi(3);
        let mut pressure_scratch = vec![0.0; g.workspace_len()];
        let mut scalar_scratch = vec![0.0; g.cell_count()];
        for step in 1..=STEPS {
            let [u, v, w] = &mut f;
            let iterations = g
                .project_masked(u, v, w, &mask, &mut pressure_scratch, options())
                .unwrap();
            assert_eq!(iterations, 0);
            g.advect_fraction(
                &mut c,
                f.each_ref().map(Vec::as_slice),
                0.01,
                1.0,
                &mut scalar_scratch,
            )
            .unwrap();
            assert!(f.iter().flatten().all(|&x| x == 0.0));
            assert_eq!(scalar_bits(&c), initial_bits);
            let drift = (volume(&c, h) - initial_volume).abs();
            let budget = 64.0 * f64::EPSILON * step as f64 * domain_volume;
            assert!(
                drift <= budget,
                "n={n} step={step} drift={drift:e} budget={budget:e}"
            );
        }
        eprintln!(
            "zero-flow control: n={n} steps={STEPS} volume={initial_volume} drift={:e}",
            (volume(&c, h) - initial_volume).abs()
        );
    }
}

#[test]
fn negative_admission_preserves_only_the_documented_public_outputs() {
    let n = 4;
    let g = Grid::with_boundaries(n, n, n, 0.25, [wall(); 3]).unwrap();
    for liquid in [false, true] {
        let mut f = zero_faces(&g);
        let before = bits(&f);
        assert!(project(&g, &mut f, &vec![liquid; g.cell_count()]).is_err());
        assert_eq!(bits(&f), before);
    }
    let mask = lower_half(&g, n);
    let mut f = zero_faces(&g);
    f[0][g.u_index(1, 1, 1)] = f64::NAN;
    let before = bits(&f);
    assert!(matches!(
        project(&g, &mut f, &mask),
        Err(FluidError::NonFinite(_))
    ));
    assert_eq!(bits(&f), before);
    let f = zero_faces(&g);
    let mut c = fraction(&mask);
    c[0] = 1.0_f64.next_up();
    let before = scalar_bits(&c);
    let err = g
        .advect_fraction(
            &mut c,
            f.each_ref().map(Vec::as_slice),
            0.01,
            1.0,
            &mut vec![0.0; g.cell_count()],
        )
        .unwrap_err();
    assert!(matches!(
        err,
        FluidError::InvalidInput("fraction outside [0,1]")
    ));
    assert_eq!(scalar_bits(&c), before);
}
