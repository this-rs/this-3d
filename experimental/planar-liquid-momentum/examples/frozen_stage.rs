use this_3d_planar_liquid_momentum::*;
fn main() -> Result<(), Error> {
    let c: Vec<_> = (0..64)
        .map(|i| match i % 4 {
            0 => 1.0,
            1 => 0.5,
            _ => 0.0,
        })
        .collect();
    let g = PlanarSlab::from_fractions(
        GridSpec {
            shape: [4; 3],
            h: 1.0,
            density: 1000.0,
            geometry_epoch: 1,
        },
        Axis::X,
        Orientation::LowWall,
        &c,
        &mut [],
    )?;
    let f = g.face_count();
    let p = g.cell_count();
    let j0 = vec![0.0; f];
    let a: Vec<_> = (0..f)
        .map(|i| {
            let x = g.face(i).unwrap();
            if x.component == 0 {
                -8.0 + if x.local[1] % 2 == 0 { 1.0 } else { -1.0 }
            } else {
                0.0
            }
        })
        .collect();
    let mut arrays: [Vec<f64>; 11] = core::array::from_fn(|i| vec![0.0; if i < 7 { f } else { p }]);
    let [j, u, body, press, wall, atm, imp, lambda, pa, vol, conv] = &mut arrays;
    let mut report = MomentumStageReport::default();
    let mut workspace = vec![0.0; g.workspace_len()?];
    prepare_planar_momentum_stage(
        &g,
        MomentumAtGeometry {
            geometry_epoch: 1,
            source_revision: 4,
            momentum: &j0,
        },
        FaceAcceleration {
            geometry_epoch: 1,
            source_revision: 4,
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
            report: &mut report,
        },
        &mut workspace,
        StageOptions {
            atmosphere: 37.0,
            ..Default::default()
        },
    )?;
    println!(
        "Frozen geometry {}, source revision {}, {} iterations, volume upper {} m3 (no clock advance)",
        report.geometry_epoch, report.source_revision, report.iterations, report.volume_max
    );
    Ok(())
}
