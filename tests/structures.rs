use this_3d::structures::*;

const BEAM: RectangularBeam = RectangularBeam {
    span_m: 2.0,
    width_m: 0.1,
    height_m: 0.2,
    density_kg_m3: 700.0,
};

fn close(actual: f64, expected: f64) {
    assert!(
        (actual - expected).abs() <= 1e-10 * expected.abs(),
        "{actual} != {expected}"
    );
}

#[test]
fn bending_includes_self_weight_and_midspan_force() {
    // At 2 m: 28 kg of self-weight give 68.67 N·m; 981 N add 490.5 N·m.
    let own = beam_check(BEAM, LoadN(0.0), PressurePa(8e6)).unwrap();
    close(own.stress_pa, 103005.0);
    let load = beam_check(BEAM, LoadN(981.0), PressurePa(8e6)).unwrap();
    close(load.stress_pa, 838755.0);
    close(load.margin_pa(), 7161245.0);
    assert!(load.passes());
    assert!(
        !beam_check(BEAM, LoadN(981.0), PressurePa(0.0))
            .unwrap()
            .passes()
    );
}

#[test]
fn shear_peaks_at_the_support_and_uses_the_rectangular_peak_factor() {
    // 28 kg self-weight plus 100 kg centered: reactions are 627.84 N each.
    let load = shear_check(BEAM, LoadN(981.0), PressurePa(48000.0)).unwrap();
    close(load.support_force_n, 627.84);
    close(load.stress.stress_pa, 47088.0);
    close(load.stress.margin_pa(), 912.0);
    assert!(load.stress.passes());
    assert!(
        !shear_check(BEAM, LoadN(981.0), PressurePa(47000.0))
            .unwrap()
            .stress
            .passes()
    );
}

#[test]
fn pinned_euler_limit_scales_inversely_with_squared_length() {
    let col = SquareColumn {
        side_m: 0.1,
        height_m: 3.0,
    };
    let check = |c, f| column_check(c, LoadN(f), PressurePa(50e6), PressurePa(11e9)).unwrap();
    let result = check(col, 100000.0);
    assert!(
        (result.limit_n - 100524.0).abs() < 1.0,
        "{}",
        result.limit_n
    );
    assert_eq!(result.mode, ColumnMode::Buckling);
    assert!(result.margin_n() > 0.0);
    assert!(check(col, result.limit_n).passes());
    assert!(!check(col, result.limit_n + 1.0).passes());
    close(
        check(
            SquareColumn {
                height_m: 6.0,
                ..col
            },
            0.0,
        )
        .limit_n,
        result.limit_n / 4.0,
    );
    let stocky = check(
        SquareColumn {
            side_m: 0.2,
            height_m: 0.5,
        },
        1e6,
    );
    assert_eq!(stocky.mode, ColumnMode::Crushing);
    close(stocky.limit_n, 2e6);
}

#[test]
fn rejects_invalid_inputs_and_unrepresentable_capacities() {
    assert_eq!(
        shear_check(BEAM, LoadN(0.0), PressurePa(f64::NAN)),
        Err(CheckError::InvalidMaterial)
    );
    assert_eq!(
        beam_check(BEAM, LoadN(-1.0), PressurePa(1e6)),
        Err(CheckError::InvalidLoad)
    );
    let col = SquareColumn {
        side_m: 0.0,
        height_m: 3.0,
    };
    assert_eq!(
        column_check(col, LoadN(0.0), PressurePa(1e6), PressurePa(1e9)),
        Err(CheckError::InvalidGeometry)
    );
    assert_eq!(
        beam_check(
            RectangularBeam {
                width_m: f64::MAX,
                ..BEAM
            },
            LoadN(0.0),
            PressurePa(1.0)
        ),
        Err(CheckError::NumericalRange)
    );
    assert_eq!(
        column_check(
            SquareColumn {
                side_m: f64::MAX,
                ..col
            },
            LoadN(0.0),
            PressurePa(1.0),
            PressurePa(0.0)
        ),
        Err(CheckError::NumericalRange)
    );
}
