//! Synthetic observation receipt, intended for a graph host. No sensor, image,
//! user data, database discovery, or writes. The optional sibling shell
//! witness stores this receipt in an isolated Obrain database.
use serde_json::json;
use this_3d_kinematics::{
    IDENTITY, TwoBone, Vec3,
    observation::{Bounds, Camera, Observation, ObservationScope, reconstruct, retarget_two_bone},
    solve_two_bone,
};
fn camera(id: u64, x: f64) -> Camera {
    Camera {
        id,
        calibration: [id as u8; 32],
        frame: [1; 32],
        center_world_units: [x, 0., -2.],
        camera_to_world: IDENTITY,
        focal_px: [800.; 2],
        principal_px: [640., 360.],
        meters_per_world_unit: Some(1.),
        calibration_sigma_px: 0.1,
    }
}
fn observe(c: Camera, point: Vec3, feature: u64, at: u64) -> Observation {
    let p: Vec3 = std::array::from_fn(|i| point[i] - c.center_world_units[i]);
    Observation {
        id: feature * 10 + c.id,
        feature,
        provider: [2; 32],
        scope: ObservationScope::Synthetic,
        clock: 1,
        time_ns: at,
        camera: c,
        pixel: [640. + 800. * p[0] / p[2], 360. + 800. * p[1] / p[2]],
        confidence: 1.,
        sigma_px: 0.25,
        visible: true,
    }
}
fn main() {
    let args: Vec<_> = std::env::args().skip(1).collect();
    let (phase, b) = match args.as_slice() {
        [] => (
            "teach",
            Bounds {
                min_confidence: 0.7,
                max_sigma_px: 0.25,
                max_combined_sigma_px: 0.3,
                max_residual_sigma: 3.,
                min_parallax2: 0.0001,
            },
        ),
        [phase, confidence, sigma, combined, residual, parallax] if phase == "replay" => (
            "replay",
            Bounds {
                min_confidence: confidence.parse().expect("graph confidence"),
                max_sigma_px: sigma.parse().expect("graph measurement uncertainty"),
                max_combined_sigma_px: combined.parse().expect("graph combined uncertainty"),
                max_residual_sigma: residual.parse().expect("graph residual bound"),
                min_parallax2: parallax.parse().expect("graph parallax"),
            },
        ),
        _ => panic!("observation_graph [replay confidence sigma combined residual parallax]"),
    };
    let mut arm = TwoBone::new(
        [0., 1.4, 0.],
        [0.12, 1.15, 0.04],
        [0.2, 0.94, 0.18],
        [0.28, 1.18, 0.16],
    );
    if phase == "replay" {
        arm.target = [0.1, 1.25, 0.25];
    }
    arm.pole = Some([0., 0., 1.]);
    let pose = solve_two_bone(&arm).expect("generated source pose");
    assert!(pose.reached);
    let at = if phase == "teach" { 1 } else { 2 };
    let cameras = [camera(1, -0.45), camera(2, 0.45), camera(3, 0.2)];
    let hypotheses = [arm.root, pose.mid, pose.tip]
        .into_iter()
        .enumerate()
        .map(|(i, p)| {
            let o = cameras.map(|c| observe(c, p, i as u64 + 1, at));
            reconstruct(&o[..2], &o[2..], b).expect("synthetic independent views")
        })
        .collect::<Vec<_>>();
    let target = TwoBone::new(
        [0.3, 1.1, 0.],
        [0.42, 0.96, 0.04],
        [0.51, 0.8, 0.11],
        [0., 0., 0.],
    );
    let ret = retarget_two_bone(
        [&hypotheses[0], &hypotheses[1], &hypotheses[2]],
        IDENTITY,
        target,
    )
    .expect("native retarget");
    let max_residual = hypotheses
        .iter()
        .flat_map(|h| h.reprojections())
        .fold(0.0_f64, |m, r| m.max(r.residual_px));
    let samples=hypotheses.iter().map(|h|json!({
        "feature":h.feature(),"position_m":h.position_m(),"time_ns":h.time_ns(),
        "parallax2":h.parallax2(),"ray_separation_m":h.ray_separation_m(),
        "views":h.reprojections().iter().map(|r|json!({"observation":r.observation,"camera":r.camera,
            "provider":r.provider,"calibration":r.calibration,"scope":format!("{:?}",r.scope),"role":format!("{:?}",r.role),
            "observed_px":r.observed_px,"projected_px":r.projected_px,"residual_px":r.residual_px,
            "combined_sigma_px":r.combined_sigma_px})).collect::<Vec<_>>(),
    })).collect::<Vec<_>>();
    println!(
        "{}",
        json!({"contract":"this.inverse_observation/1","scope":"generated-native-virtual-fixture","phase":phase,
        "bounds":{"min_confidence":b.min_confidence,"max_sigma_px":b.max_sigma_px,
        "max_combined_sigma_px":b.max_combined_sigma_px,"max_residual_sigma":b.max_residual_sigma,
        "min_parallax2":b.min_parallax2},"native_generator":"this-3d-kinematics::solve_two_bone",
        "hypotheses":samples,"reprojection_max_px":max_residual,
        "retarget":{"root_rotation":ret.root_rotation,"mid_rotation":ret.mid_rotation,"reached":ret.reached},
        "qualification":"synthetic geometric receipt, not a sensor or physical proof"})
    );
}
