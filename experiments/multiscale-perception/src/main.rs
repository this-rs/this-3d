use serde_json::{Value, json};
use this_3d_kinematics::observation::{
    Bounds, Camera, Observation, ObservationScope, Refusal, reconstruct,
};
use this_inert_generator::resolve::{Limits, Theory};
const N: usize = 64;
const SIGMA: f64 = 0.6;
const CENTERS: [[f64; 3]; 3] = [[-0.3, 0., 0.], [0.3, 0., 0.], [0., 0.22, 0.]];
fn camera(i: usize) -> Camera {
    Camera {
        id: i as u64 + 1,
        calibration: [i as u8 + 1; 32],
        frame: [7; 32],
        center_world_units: CENTERS[i],
        camera_to_world: [0., 0., 0., 1.],
        focal_px: [48., 48.],
        principal_px: [32., 32.],
        meters_per_world_unit: Some(1.),
        calibration_sigma_px: 0.1,
    }
}
fn render(i: usize, x: f64, albedo: f64, light: f64) -> [f64; N * N] {
    // Independent analytic raster of a fronto-parallel inert square in metric space.
    // This is a declared linear sensor, not an actual light/material BRDF.
    let c = CENTERS[i];
    let z = 2.;
    let u = 32. + 48. * (x - c[0]) / z;
    let v = 32. + 48. * (0.0 - c[1]) / z;
    let d = 48. * 0.25 / z;
    let mut image = [0.; N * N];
    for y in 0..N {
        for x in 0..N {
            if (x as f64 + 0.5 - u).abs() <= d && (y as f64 + 0.5 - v).abs() <= d {
                image[y * N + x] = albedo * light;
            }
        }
    }
    image
}
fn describe(image: &[f64; N * N], cam: usize, t: u64, trial: u64) -> Value {
    let mut count = 0.;
    let mut u = 0.;
    let mut v = 0.;
    let mut radiance = 0.;
    let mut hierarchy = Vec::new();
    for y in 0..N {
        for x in 0..N {
            let z = image[y * N + x];
            if z > 0.01 {
                count += 1.;
                u += x as f64 + 0.5;
                v += y as f64 + 0.5;
                radiance += z;
            }
        }
    }
    assert!(count > 0.);
    for divisions in [1, 2, 4, 8] {
        let side = N / divisions;
        let mut vector = Vec::new();
        for row in 0..divisions {
            for col in 0..divisions {
                let mut sum = 0.;
                let mut sum2 = 0.;
                let mut nz = 0;
                for y in row * side..(row + 1) * side {
                    for x in col * side..(col + 1) * side {
                        let z = image[y * N + x];
                        sum += z;
                        sum2 += z * z;
                        nz += usize::from(z > 0.01);
                    }
                }
                let n = (side * side) as f64;
                let mu = sum / n;
                vector.push(json!({"mean":mu,"variance":(sum2/n-mu*mu).max(0.),"foreground_fraction":nz as f64/n}));
            }
        }
        hierarchy.push(json!({"scale_px":side,"columns":divisions,"rows":divisions,"units":{"mean":"relative_linear_radiance","variance":"relative_linear_radiance_squared","foreground_fraction":"1"},"uncertainty":{"radiance_abs_bound":0.001,"foreground_class":"known background; synthetic only"},"vector":vector}));
    }
    json!({"schema":"this.perception.multiscale/1","scope":"synthetic_calibrated_virtual_raster","trial":trial,"camera":cam+1,"time_ns":t,"world_frame":"synthetic-metric-frame","provider":"analytic-linear-square-raster-v1","feature":"supplied-square-label-not-recognition","centroid_px":[u/count,v/count],"centroid_sigma_px":SIGMA,"foreground_area_px2":count,"radiance_mean":radiance/count,"radiance_bound":0.001,"levels":hierarchy})
}
fn observe(x: f64, albedo: f64, light: f64, t: u64, trial: u64) -> (Vec<Value>, Vec<Observation>) {
    let mut d = Vec::new();
    let mut o = Vec::new();
    for i in 0..3 {
        let image = render(i, x, albedo, light);
        let a = describe(&image, i, t, trial);
        o.push(Observation {
            id: t * 10 + i as u64 + 1,
            provider: [9; 32],
            scope: ObservationScope::Synthetic,
            feature: 1,
            clock: 1,
            time_ns: t,
            camera: camera(i),
            pixel: [
                a["centroid_px"][0].as_f64().unwrap(),
                a["centroid_px"][1].as_f64().unwrap(),
            ],
            sigma_px: SIGMA,
            confidence: 1.,
            visible: true,
        });
        d.push(a)
    }
    (d, o)
}
fn bounds() -> Bounds {
    Bounds {
        min_confidence: 0.9,
        max_sigma_px: 1.,
        max_combined_sigma_px: 1.,
        max_residual_sigma: 3.,
        min_parallax2: 0.001,
    }
}
fn proof(request: Value) -> Value {
    let (theory, query) = Theory::parse(&request).unwrap();
    let receipt = theory.resolve(&query, Limits::DEFAULT).json(&theory);
    assert_eq!(receipt["known_holds"], true);
    let why = &receipt["why"][0];
    if matches!(why["verdict"].as_str(), Some("follows" | "ruled_out")) {
        assert_eq!(why["proved"], true);
        assert_eq!(why["level"], "certain");
    } else {
        assert_eq!(why["verdict"], "open");
        assert_eq!(why["proved"], false);
    }
    json!({"query":request,"receipt":receipt})
}
fn verdict(v: &Value) -> &str {
    v["receipt"]["why"][0]["verdict"].as_str().unwrap()
}
fn test_candidate(name: &str, fit_ok: bool, heldout: Option<bool>) -> Value {
    let mut known = vec![if fit_ok { "fit" } else { "!fit" }];
    if let Some(ok) = heldout {
        known.push(if ok { "independent" } else { "!independent" });
    }
    let p = proof(
        json!({"known":known,"rules":[{"if":["fit","independent"],"then":["admit"]},{"if":["!fit"],"then":["!admit"]},{"if":["!independent"],"then":["!admit"]}],"why":["admit"]}),
    );
    json!({"candidate":name,"proof":p})
}
fn run() -> Value {
    let mut descriptors = Vec::new();
    let mut positions = Vec::new();
    for (i, x) in [0., 0.04, 0.08].into_iter().enumerate() {
        let t = 100_000_000 * (i as u64 + 1);
        let (d, o) = observe(x, 0.4, 0.5, t, 1);
        assert!(matches!(
            reconstruct(&o[..1], &o[2..], bounds()),
            Err(Refusal::Ambiguous)
        ));
        let hypothesis = reconstruct(&o[..2], &o[2..], bounds()).unwrap();
        let p = hypothesis.position_m();
        assert!((p[0] - x).abs() < 0.03);
        assert!((p[2] - 2.).abs() < 0.12);
        positions.push(json!({"time_ns":t,"position_m":p,"oracle_position_m":[x,0.,2.],"max_holdout_residual_px":hypothesis.reprojections().iter().filter(|v|matches!(v.role,this_3d_kinematics::observation::Role::HeldOut)).map(|v|v.residual_px).fold(0.,f64::max),"parallax2":hypothesis.parallax2(),"measurement_sigma_px":SIGMA,"scope":"synthetic-calibrated-three-view"}));
        descriptors.extend(d);
    }
    let velocity = (positions[2]["position_m"][0].as_f64().unwrap()
        - positions[0]["position_m"][0].as_f64().unwrap())
        / 0.2;
    let base = descriptors[0]["radiance_mean"].as_f64().unwrap();
    // Independent second controlled illumination, not tuned to choose the winning trial.
    let (held, _) = observe(0.02, 0.4, 0.75, 400_000_000, 2);
    let validation = held[2]["radiance_mean"].as_f64().unwrap();
    descriptors.extend(held);
    let candidates = [
        ("half_reflectance_twice_light", 0.2, 1.),
        ("reference", 0.4, 0.5),
        ("double_reflectance_half_light", 0.8, 0.25),
        ("wrong_brightness", 0.4, 1.),
    ];
    let mut trials = Vec::new();
    for (name, a, l) in candidates {
        let pred = a * l;
        let other = a * 0.75;
        let f = (pred - base).abs() < 0.002;
        let h = (other - validation).abs() < 0.002;
        let before = test_candidate(name, f, None);
        let after = test_candidate(name, f, Some(h));
        assert_eq!(
            verdict(&before["proof"]),
            if f { "open" } else { "ruled_out" }
        );
        assert_eq!(
            verdict(&after["proof"]),
            if f && h { "follows" } else { "ruled_out" }
        );
        trials.push(json!({"name":name,"albedo":a,"unknown_light":l,"fit_observed":base,"fit_predicted":pred,"heldout_known_light":0.75,"heldout_observed":validation,"heldout_predicted":other,"fit_residual":(pred-base).abs(),"holdout_residual":(other-validation).abs(),"before":before,"after":after}));
    }
    let mass_force = test_candidate("mass_or_force_from_uniform_motion", true, None);
    assert_eq!(verdict(&mass_force["proof"]), "open");
    json!({"scope":"benign synthetic raster only; no real camera, semantic recognition, material identification, photorealism or gesture proof","descriptors":descriptors,"geometry":positions,"motion":{"endpoint_velocity_m_s":velocity,"oracle_velocity_m_s":0.4,"uncertainty":"measurement quantization and calibration; no closed-form velocity certificate","causal_hypothesis":mass_force},"photometric_trials":trials})
}
fn main() {
    let args: Vec<_> = std::env::args().skip(1).collect();
    let value = if args.first().map(String::as_str) == Some("replay") {
        let data: Value = serde_json::from_reader(std::io::stdin()).unwrap();
        let a = data["albedo"].as_f64().unwrap();
        let l = data["light"].as_f64().unwrap();
        let observed = data["observed"].as_f64().unwrap();
        let held = data["heldout_observed"].as_f64().unwrap();
        let known = data["heldout_known_light"].as_f64().unwrap();
        assert!(
            [a, l, observed, held, known]
                .iter()
                .all(|v| v.is_finite() && (0.0..=1.0).contains(v))
        );
        test_candidate(
            "reopened_graph_hypothesis",
            (a * l - observed).abs() < 0.002,
            Some((a * known - held).abs() < 0.002),
        )
    } else {
        run()
    };
    println!("{}", serde_json::to_string_pretty(&value).unwrap());
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn multiscale_measures_not_causes() {
        let out = run();
        assert_eq!(out["descriptors"].as_array().unwrap().len(), 12);
        for d in out["descriptors"].as_array().unwrap() {
            let levels = d["levels"].as_array().unwrap();
            assert_eq!(levels.len(), 4);
            let mean = levels[0]["vector"][0]["mean"].as_f64().unwrap();
            for l in levels {
                let v = l["vector"].as_array().unwrap();
                let a = v.iter().map(|x| x["mean"].as_f64().unwrap()).sum::<f64>() / v.len() as f64;
                assert!((mean - a).abs() < 1e-12)
            }
        }
    }
}
