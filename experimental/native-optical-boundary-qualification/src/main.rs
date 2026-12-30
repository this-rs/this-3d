//! Naga validation of the opt-in module (actual WGSL source), ABI check, and
//! a separately evaluated f32 canary over the actual f64 source-ray receipts.
//! No GPU dispatch. Shader pixels and full optical admission are not claimed.
use serde_json::{Value, json};
use std::{fs, path::Path};
use this_3d_clusters::{
    gpu::{FRAME, MODULES, OPTICAL_BOUNDARY_V1},
    optical_boundary::*,
};
use this_3d_liquid::optical_path::{EndV1, InterfaceV1};
type V = [f32; 3];
fn dot(a: V, b: V) -> f32 {
    (0..3).map(|i| a[i] * b[i]).sum()
}
fn unit(a: V) -> V {
    let d = dot(a, a).sqrt();
    a.map(|v| v / d)
}
fn f32_path(i: V, n: V, entry: V, end: V, ior: f32, sigma: V) -> (V, f32, f32, V, V) {
    let ci = (-dot(i, n)).clamp(0., 1.);
    let eta = 1. / ior;
    let ct = (1. - eta * eta * (1. - ci * ci)).sqrt();
    let s = (ci - ior * ct) / (ci + ior * ct);
    let p = (ior * ci - ct) / (ior * ci + ct);
    let reflectance = 0.5 * (s * s + p * p);
    let t = unit(std::array::from_fn(|k| eta * i[k] + (eta * ci - ct) * n[k]));
    let delta: V = std::array::from_fn(|k| end[k] - entry[k]);
    let chord = dot(delta, t);
    let residual: V = std::array::from_fn(|k| delta[k] - chord * t[k]);
    assert!(dot(residual, residual).sqrt() <= 2e-5 * chord.max(1.));
    let through = sigma.map(|v| (-v * chord).exp());
    let reaches = through.map(|v| (1. - reflectance) * v);
    let absorbed = through.map(|v| (1. - reflectance) * (1. - v));
    (t, chord, reflectance, reaches, absorbed)
}
fn vec3(v: &Value) -> [f64; 3] {
    std::array::from_fn(|i| v[i].as_f64().unwrap())
}
fn validate(name: &str, shader: &str) {
    let m = naga::front::wgsl::parse_str(shader)
        .unwrap_or_else(|e| panic!("{name}: {}", e.emit_to_string(shader)));
    naga::valid::Validator::new(
        naga::valid::ValidationFlags::all(),
        naga::valid::Capabilities::all(),
    )
    .validate(&m)
    .unwrap_or_else(|e| panic!("{name}: {e:?}"));
    if name == "optical-boundary compute canary" {
        for (name, span, expected) in [
            ("OpticalBoundaryV1", 48, vec![0, 16, 32]),
            ("CanaryInput", 128, vec![0, 48, 64, 80, 96, 112]),
            ("OpticalBedV1", 48, vec![0, 4, 8, 16, 32]),
        ] {
            let (_, t) = m
                .types
                .iter()
                .find(|(_, t)| t.name.as_deref() == Some(name))
                .expect("ABI type");
            let naga::TypeInner::Struct {
                members,
                span: actual,
            } = &t.inner
            else {
                panic!("ABI struct")
            };
            assert_eq!(*actual, span, "{}", name);
            assert_eq!(
                members.iter().map(|m| m.offset).collect::<Vec<_>>(),
                expected,
                "{}",
                name
            );
        }
    }
}
const CANARY: &str = include_str!("../canary.wgsl");
fn main() {
    let args: Vec<_> = std::env::args().skip(1).collect();
    assert_eq!(args.len(), 2, "source.json optical-witness.json");
    let read = |p: &str| serde_json::from_slice::<Value>(&fs::read(Path::new(p)).unwrap()).unwrap();
    let source = read(&args[0]);
    let receipt = read(&args[1]);
    assert_eq!(
        receipt["source"],
        "9efc25a3a48bf8e2a0be64e68d917f93c394ef7e"
    );
    assert_eq!(receipt["opticalAdmission"], false);
    validate(
        "optical-boundary compute canary",
        &format!("{OPTICAL_BOUNDARY_V1}\n{CANARY}"),
    );
    // Prove the same helper can be linked with the exact existing shader
    // sources for visible, indirect, and shadow programs. Their entry points
    // remain unchanged; this does not assert that they execute optical paths.
    let frame: Value = serde_json::from_str(FRAME).unwrap();
    let mut linked = Vec::new();
    for name in ["shade", "back", "shine", "stand_cast", "burn"] {
        let modules = frame["programs"][name]["modules"]
            .as_array()
            .unwrap_or_else(|| panic!("missing {name}"));
        let mut shader = String::new();
        for m in modules {
            let n = m.as_str().unwrap();
            let (_, s) = MODULES.iter().find(|(k, _)| *k == n).unwrap();
            shader.push_str(s);
            shader.push('\n')
        }
        shader.push_str(OPTICAL_BOUNDARY_V1);
        validate(name, &shader);
        linked.push(name);
    }
    let ior = receipt["ior"].as_f64().unwrap();
    let sigma = vec3(&receipt["absorptionPerM"]);
    let m = OpticalBoundaryV1::new(1, 17, 1., ior, sigma).unwrap();
    let packed = pack_optical_boundaries_v1(&[m]).unwrap();
    assert_eq!(unpack_optical_boundaries_v1(&packed).unwrap(), vec![m]);
    assert_eq!(packed.len(), 16);
    let physical = InterfaceV1::new(1., ior, sigma).unwrap();
    let eye = vec3(&source["views"][0]["eye"]);
    let mut max = [0_f64; 4];
    let mut actual = 0;
    for r in receipt["actualRays"].as_array().unwrap() {
        if r["status"] != "source-refracted-bed-candidate" {
            continue;
        }
        let entry = vec3(&r["entryPointM"]);
        let end = vec3(&r["bedPointM"]);
        let normal = vec3(&r["normal"]);
        let distance = r["waterPrimaryM"].as_f64().unwrap();
        let inc: [f64; 3] = std::array::from_fn(|k| (entry[k] - eye[k]) / distance);
        let c = physical.cross(inc, normal).unwrap();
        let bound = physical
            .to_opaque_bed(inc, normal, entry, EndV1::OpaqueBed { point_m: end })
            .unwrap();
        let (t, l, f, a, b) = f32_path(
            inc.map(|v| v as f32),
            normal.map(|v| v as f32),
            entry.map(|v| v as f32),
            end.map(|v| v as f32),
            ior as f32,
            sigma.map(|v| v as f32),
        );
        max[0] = max[0].max((f64::from(l) - bound.chord_m).abs());
        max[1] = max[1].max((f64::from(f) - bound.reflected).abs());
        for k in 0..3 {
            max[2] = max[2]
                .max((f64::from(a[k]) - bound.reaches_bed[k]).abs())
                .max((f64::from(b[k]) - bound.absorbed[k]).abs());
            max[3] = max[3].max((f64::from(t[k]) - c.transmitted.unwrap()[k]).abs());
        }
        assert!(require_optical_terminal_v1(17, 17, OpticalTerminalV1::FirstOpaqueBed).is_ok());
        actual += 1;
    }
    assert_eq!(actual, 3);
    assert!(
        max[0] < 2e-5 && max[1] < 2e-6 && max[2] < 3e-6 && max[3] < 2e-6,
        "f32 error {max:?}"
    );
    println!(
        "{}",
        json!({"naga":"31.0.1","actualSourceModuleValidated":true,"canaryEntryValidated":true,"nagaStorageAbiVerified":true,"existingShadersLinkedButNotInvoked":linked,"sidecarWords":packed,"actualF64SourcePaths":actual,"maxF32CpuCanaryChordErrorM":max[0],"maxF32CpuCanaryFresnelError":max[1],"maxF32CpuCanaryPowerError":max[2],"maxF32CpuCanaryDirectionError":max[3],"gpuDispatch":false,"opticalAdmission":false})
    );
}
