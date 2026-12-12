#![allow(dead_code)]
use this_3d_planar_liquid_momentum::*;
pub fn fractions() -> Vec<f64> {
    (0..64)
        .map(|c| match c % 4 {
            0 => 1.0,
            1 => 0.5,
            _ => 0.0,
        })
        .collect()
}
pub fn geometry(c: &[f64]) -> PlanarSlab<'_> {
    PlanarSlab::from_fractions(
        GridSpec {
            shape: [4; 3],
            h: 1.0,
            density: 1000.0,
            geometry_epoch: 17,
        },
        Axis::X,
        Orientation::LowWall,
        c,
        &mut [],
    )
    .unwrap()
}
pub fn inputs(g: &PlanarSlab<'_>) -> (Vec<f64>, Vec<f64>) {
    let mut j = vec![0.0; g.face_count()];
    let mut a = j.clone();
    for i in 0..g.face_count() {
        let f = g.face(i).unwrap();
        let [layer, y, z] = f.local;
        if f.component == 0 {
            a[i] = -8.0 + if y % 2 == 0 { 1.0 } else { -1.0 };
        }
        let flux = if z == 0 && f.component == 0 && layer == 1 && y < 2 {
            if y == 0 { 1.0 / 128.0 } else { -1.0 / 128.0 }
        } else if z == 0 && f.component == 1 && y == 0 && layer < 2 {
            if layer == 1 {
                1.0 / 128.0
            } else {
                -1.0 / 128.0
            }
        } else {
            0.0
        };
        j[i] = f.mass * (flux / f.aperture);
    }
    (j, a)
}
pub struct Owned {
    pub arrays: [Vec<f64>; 11],
    pub report: MomentumStageReport,
    pub scratch: Vec<f64>,
}
impl Owned {
    pub fn new(g: &PlanarSlab<'_>) -> Self {
        Self {
            arrays: core::array::from_fn(|k| {
                (0..if k < 7 {
                    g.face_count()
                } else {
                    g.cell_count()
                })
                    .map(|i| {
                        f64::from_bits(if i % 2 == 0 {
                            0x8000000000000000
                        } else {
                            0x7ff8000000000051 + k as u64
                        })
                    })
                    .collect()
            }),
            report: MomentumStageReport {
                impulse_interval_dt: f64::from_bits(0x7ff8000000000042),
                volume_max: -0.0,
                ..Default::default()
            },
            scratch: vec![f64::NAN; g.workspace_len().unwrap()],
        }
    }
    pub fn call(
        &mut self,
        g: &PlanarSlab<'_>,
        j: &[f64],
        a: &[f64],
        fault: Fault,
        epoch: u64,
        cap: usize,
    ) -> Result<(), Error> {
        let [jj, u, body, press, wall, atm, imp, lambda, pa, vol, conv] = &mut self.arrays;
        prepare_planar_momentum_stage(
            g,
            MomentumAtGeometry {
                geometry_epoch: epoch,
                source_revision: 23,
                momentum: j,
            },
            FaceAcceleration {
                geometry_epoch: 17,
                source_revision: 23,
                values: a,
            },
            1.0 / 64.0,
            MomentumStageOutput {
                momentum: jj,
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
                report: &mut self.report,
            },
            &mut self.scratch,
            StageOptions {
                atmosphere: 37.0,
                max_iterations: cap,
                fault,
            },
        )
    }
    pub fn bits(&self) -> Vec<u64> {
        let mut b: Vec<_> = self.arrays.iter().flatten().map(|x| x.to_bits()).collect();
        b.extend(report_bits(self.report));
        b
    }
}
pub fn report_bits(r: MomentumStageReport) -> Vec<u64> {
    let mut b = vec![
        r.geometry_epoch,
        r.source_revision,
        r.iterations as u64,
        r.pressure_kind as u64,
    ];
    for x in [
        r.impulse_interval_dt,
        r.volume_max,
        r.impulse_max,
        r.conversion_max,
        r.force_work_error_upper,
        r.projection_work_error_upper,
        r.resistance_sum_upper,
        r.residual_squared_upper,
        r.lambda_error_squared_upper,
        r.velocity_error_squared_upper,
    ] {
        b.push(x.to_bits());
    }
    for x in r.global_impulse_upper {
        b.push(x.to_bits());
    }
    for x in [
        r.energy_input,
        r.energy_star,
        r.energy_output,
        r.projection_loss,
        r.force_work,
        r.force_rounding_work,
        r.pressure_residual_work,
        r.boundary_work,
        r.projection_rounding_work,
    ] {
        b.extend([x.lo.to_bits(), x.hi.to_bits()]);
    }
    b
}
