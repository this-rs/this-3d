mod common;
use common::*;
use this_3d_planar_liquid_momentum::*;
#[test]
fn all_late_faults_preserve_nan_bits_and_previous_nonzero_success() {
    let c = fractions();
    let g = geometry(&c);
    let (j, a) = inputs(&g);
    for history in [false, true] {
        let mut out = Owned::new(&g);
        if history {
            out.call(&g, &j, &a, Fault::None, 17, 2000).unwrap();
            assert!(out.arrays[7].iter().any(|&v| v != 0.0));
        }
        for fault in [
            Fault::AfterForce,
            Fault::AfterSolve,
            Fault::AfterCorrection,
            Fault::AfterPressure,
            Fault::AfterCertificate,
            Fault::BeforeCommit,
        ] {
            let before = out.bits();
            out.scratch.fill(f64::from_bits(0x7ff8000000000022));
            assert_eq!(
                out.call(&g, &j, &a, fault, 17, 2000),
                Err(Error::Injected(fault))
            );
            assert_eq!(before, out.bits());
        }
        out.call(&g, &j, &a, Fault::None, 17, 2000).unwrap();
    }
}
#[test]
fn early_and_natural_late_failures_are_atomic() {
    let c = fractions();
    let g = geometry(&c);
    let (mut j, mut a) = inputs(&g);
    let mut out = Owned::new(&g);
    let before = out.bits();
    assert_eq!(
        out.call(&g, &j, &a, Fault::None, 18, 2000),
        Err(Error::Epoch)
    );
    assert_eq!(before, out.bits());
    assert_eq!(
        out.call(&g, &j, &a, Fault::None, 17, 2001),
        Err(Error::Input)
    );
    assert_eq!(before, out.bits());
    assert_eq!(out.call(&g, &j, &a, Fault::None, 17, 1), Err(Error::Solver));
    assert_eq!(before, out.bits());
    a[1] = f64::MAX;
    assert!(out.call(&g, &j, &a, Fault::None, 17, 2000).is_err());
    assert_eq!(before, out.bits());
    a[1] = f64::from_bits(1);
    assert!(out.call(&g, &j, &a, Fault::None, 17, 2000).is_err());
    assert_eq!(before, out.bits());
    a[1] = 0.0;
    j[0] = 1.0;
    assert_eq!(
        out.call(&g, &j, &a, Fault::None, 17, 2000),
        Err(Error::Input)
    );
    assert_eq!(before, out.bits());
}
#[test]
fn exact_lengths_and_dirty_workspace_are_checked() {
    let c = fractions();
    let g = geometry(&c);
    let (j, a) = inputs(&g);
    let mut out = Owned::new(&g);
    out.scratch.push(0.0);
    let before = out.bits();
    assert_eq!(
        out.call(&g, &j, &a, Fault::None, 17, 2000),
        Err(Error::Length)
    );
    assert_eq!(before, out.bits());
    out.scratch.pop();
    out.arrays[0].pop();
    let before = out.bits();
    assert_eq!(
        out.call(&g, &j, &a, Fault::None, 17, 2000),
        Err(Error::Length)
    );
    assert_eq!(before, out.bits());
}

#[test]
fn force_revision_must_match_source_revision() {
    let c = fractions();
    let g = geometry(&c);
    let (j0, a) = inputs(&g);
    let mut out = Owned::new(&g);
    let before = out.bits();
    let [j, u, body, press, wall, atm, imp, lambda, pa, vol, conv] = &mut out.arrays;
    let result = prepare_planar_momentum_stage(
        &g,
        MomentumAtGeometry {
            geometry_epoch: 17,
            source_revision: 23,
            momentum: &j0,
        },
        FaceAcceleration {
            geometry_epoch: 17,
            source_revision: 24,
            values: &a,
        },
        1.0 / 64.0,
        MomentumStageOutput {
            momentum: j,
            velocity: u,
            body_impulse: body,
            pressure_impulse: press,
            wall_impulse: wall,
            atmosphere_impulse: atm,
            impulse_upper: imp,
            lambda,
            pressure_pa: pa,
            volume_upper: vol,
            conversion_upper: conv,
            report: &mut out.report,
        },
        &mut out.scratch,
        StageOptions::default(),
    );
    assert_eq!(result, Err(Error::Epoch));
    assert_eq!(before, out.bits());
}

#[test]
fn nonzero_normal_energy_underflow_must_not_certify_as_zero() {
    let c = fractions();
    let g = geometry(&c);
    let j = vec![0.0; g.face_count()];
    let a: Vec<_> = (0..g.face_count())
        .map(|i| {
            if g.face(i).unwrap().component == 0 {
                1e-200
            } else {
                0.0
            }
        })
        .collect();
    let mut out = Owned::new(&g);
    let before = out.bits();
    assert_eq!(
        out.call(&g, &j, &a, Fault::None, 17, 2000),
        Err(Error::Arithmetic)
    );
    assert_eq!(before, out.bits());
}
