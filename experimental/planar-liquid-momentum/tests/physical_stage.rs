mod common;
use common::*;
use this_3d_planar_liquid_momentum::*;
#[test]
fn actual_nonzero_stage_is_not_an_interface_step() {
    let c = fractions();
    let original = c.iter().map(|x| x.to_bits()).collect::<Vec<_>>();
    let g = geometry(&c);
    let (j, a) = inputs(&g);
    let mut out = Owned::new(&g);
    let masses: Vec<_> = (0..g.face_count())
        .map(|i| g.face(i).unwrap().mass.to_bits())
        .collect();
    out.call(&g, &j, &a, Fault::None, 17, 2000).unwrap();
    assert!(out.arrays[7].iter().any(|&v| v != 0.0));
    assert!(
        (0..g.face_count())
            .any(|i| g.face(i).unwrap().kind == FaceKind::Surface && out.arrays[1][i] != 0.0)
    );
    assert_eq!(out.report.geometry_epoch, 17);
    assert_eq!(out.report.source_revision, 23);
    assert_eq!(
        out.report.pressure_kind,
        PressureKind::FrozenGeometryMultiplier
    );
    assert_eq!(original, c.iter().map(|x| x.to_bits()).collect::<Vec<_>>());
    assert_eq!(
        masses,
        (0..g.face_count())
            .map(|i| g.face(i).unwrap().mass.to_bits())
            .collect::<Vec<_>>()
    );
    let before = out.bits();
    out.call(&g, &j, &a, Fault::None, 17, 2000).unwrap();
    assert_eq!(before, out.bits());
}
#[test]
fn fitted_geometry_and_checked_resource_layout() {
    let c = fractions();
    let g = geometry(&c);
    assert_eq!((g.cell_count(), g.face_count()), (32, 112));
    assert_eq!(g.workspace_len().unwrap(), 8 * 112 + 11 * 32);
    for axis in 0..3 {
        assert_eq!(
            (0..g.face_count())
                .filter_map(|i| {
                    let f = g.face(i).unwrap();
                    (f.component == axis).then_some(f.mass)
                })
                .sum::<f64>(),
            24000.0
        );
    }
    assert_eq!(g.face(g.face_count()).unwrap_err(), Error::Index);
    assert_eq!(g.cell(32).unwrap_err(), Error::Index);
    assert_eq!(g.cell_index(2, 0, 0).unwrap_err(), Error::Index);
    assert_eq!(g.face(2).unwrap().kind, FaceKind::Surface);
    assert_eq!(g.face(2).unwrap().mass, 250.0);
}
#[test]
fn reject_nonplanar_double_partial_sliver_and_bad_shape() {
    let spec = GridSpec {
        shape: [4; 3],
        h: 1.0,
        density: 1000.0,
        geometry_epoch: 17,
    };
    for change in 0..7 {
        let mut c = fractions();
        for (i, v) in c.iter_mut().enumerate() {
            match change {
                0 => *v = 0.0,
                1 => *v = 1.0,
                2 if i % 4 == 1 => *v = 0.125,
                3 if i % 4 == 2 => *v = 0.5,
                4 if i % 4 == 3 => *v = 1.0,
                5 if i == 1 => *v = 0.75,
                6 if i == 0 => *v = f64::NAN,
                _ => {}
            }
        }
        assert!(
            PlanarSlab::from_fractions(spec, Axis::X, Orientation::LowWall, &c, &mut []).is_err()
        );
    }
    assert!(
        PlanarSlab::from_fractions(
            GridSpec {
                shape: [usize::MAX; 3],
                ..spec
            },
            Axis::X,
            Orientation::LowWall,
            &[],
            &mut []
        )
        .is_err()
    );
    assert!(
        PlanarSlab::from_fractions(spec, Axis::Y, Orientation::LowWall, &fractions(), &mut [])
            .is_err()
    );
}
