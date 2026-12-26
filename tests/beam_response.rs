use this_3d::structures::*;

const BEAM: RectangularBeam = RectangularBeam {
    span_m: 2.0,
    width_m: 0.1,
    height_m: 0.2,
    density_kg_m3: 700.0,
};
const E: PressurePa = PressurePa(11e9);

fn load(position_m: f64, n: f64) -> PointLoad {
    PointLoad {
        position_m,
        force: LoadN(n),
    }
}
fn close(a: f64, b: f64) {
    assert!((a - b).abs() <= 1e-14 + 1e-12 * b.abs(), "{a} versus {b}");
}

#[test]
fn central_and_distributed_loads_recover_closed_forms() {
    let l = BEAM.span_m;
    let ei = E.0 * BEAM.width_m * BEAM.height_m.powi(3) / 12.0;
    for force in [0.0, 981.0, 1500.0] {
        let r = beam_response(BEAM, &[load(l / 2.0, force)], E).unwrap();
        let mid = beam_check(BEAM, LoadN(force), PressurePa(8e6)).unwrap();
        let shear = shear_check(BEAM, LoadN(force), PressurePa(8e4)).unwrap();
        close(r.peak_bending_stress_pa, mid.stress_pa);
        close(r.peak_shear_stress_pa, shear.stress.stress_pa);
        close(r.left_reaction_n, shear.support_force_n);
        close(r.right_reaction_n, shear.support_force_n);
        close(r.peak_moment_at_m, l / 2.0);
        close(r.peak_deflection_at_m, l / 2.0);
        close(
            r.peak_deflection_m,
            (5.0 * 274.68 / 384.0 + force / 48.0) * l.powi(3) / ei,
        );
    }
}

#[test]
fn eccentric_point_load_has_distinct_peak_bending_and_displacement() {
    let loads = [load(0.5, 981.0)];
    let r = beam_response(BEAM, &loads, E).unwrap();
    close(r.left_reaction_n, 873.09);
    close(r.right_reaction_n, 382.59);
    close(r.peak_shear_stress_pa, 65481.75);
    close(r.peak_moment_nm, 419.3775);
    assert_eq!(r.peak_moment_at_m, 0.5);
    let at_load = beam_section(BEAM, &loads, E, 0.5).unwrap();
    close(at_load.shear_left_n, 804.42);
    close(at_load.shear_right_n, -176.58);
    // Macaulay integration from the left: EI y'' = -R x + q x²/2 + F <x-a>.
    // The integration constant at x=0 follows from y(2)=0.
    let ei = E.0 * 0.1 * 0.2_f64.powi(3) / 12.0;
    let c = (873.09 * 8.0 / 6.0 - 137.34 * 16.0 / 24.0 - 981.0 * 1.5_f64.powi(3) / 6.0) / 2.0;
    for i in 0..=32 {
        let x = f64::from(i) / 16.0;
        let y = beam_section(BEAM, &loads, E, x).unwrap();
        let arm = (x - 0.5).max(0.0);
        close(y.moment_nm, 873.09 * x - 137.34 * x * x / 2.0 - 981.0 * arm);
        close(
            y.deflection_m,
            (c * x - 873.09 * x.powi(3) / 6.0
                + 137.34 * x.powi(4) / 24.0
                + 981.0 * arm.powi(3) / 6.0)
                / ei,
        );
        close(
            y.slope,
            (c - 873.09 * x * x / 2.0 + 137.34 * x.powi(3) / 6.0 + 981.0 * arm * arm / 2.0) / ei,
        );
        assert!(y.deflection_m <= r.peak_deflection_m);
    }
    let peak = beam_section(BEAM, &loads, E, r.peak_deflection_at_m).unwrap();
    close(peak.slope, 0.0);
    close(peak.deflection_m, r.peak_deflection_m);
    assert!((0.9..0.91).contains(&r.peak_deflection_at_m));
}

#[test]
fn direct_support_loads_bypass_the_beam_and_coincident_loads_add() {
    let loads = [
        load(2.0, 3e20),
        load(0.35, 200.0),
        load(0.0, 1e22),
        load(0.35, 500.0),
    ];
    let actual = beam_response(BEAM, &loads, E).unwrap();
    let expected = beam_response(BEAM, &[load(0.35, 700.0)], E).unwrap();
    close(actual.left_reaction_n, 1e22 + expected.left_reaction_n);
    close(actual.right_reaction_n, 3e20 + expected.right_reaction_n);
    close(actual.peak_shear_n, expected.peak_shear_n);
    close(actual.peak_deflection_m, expected.peak_deflection_m);
    close(actual.peak_moment_nm, expected.peak_moment_nm);
    assert_eq!(actual.peak_moment_at_m, 0.35);
}

#[test]
fn invalid_sections_loads_and_stiffness_are_rejected() {
    for point in [
        load(-0.1, 100.0),
        load(2.1, 0.0),
        load(f64::NAN, 0.0),
        load(0.2, -1.0),
        load(0.5, f64::INFINITY),
    ] {
        assert_eq!(
            beam_response(BEAM, &[point], E),
            Err(CheckError::InvalidLoad)
        );
    }
    assert_eq!(
        beam_section(BEAM, &[], E, 2.01),
        Err(CheckError::InvalidGeometry)
    );
    assert_eq!(
        beam_response(BEAM, &[], PressurePa(0.0)),
        Err(CheckError::InvalidMaterial)
    );
    assert_eq!(
        beam_response(BEAM, &[], PressurePa(f64::MIN_POSITIVE)),
        Err(CheckError::NumericalRange)
    );
}
