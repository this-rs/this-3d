//! Reads a JSON array of cases on stdin and prints their solutions: the Rust
//! side of `scripts/check-kinematics-parity.mjs`.
use serde_json::{Value, json};
use std::io::{self, Read};
use this_3d_kinematics::{
    Aim, Chain, Quat, TwoBone, Vec3, apply_delta, solve_aim, solve_chain, solve_two_bone,
    world_delta_to_local,
};

fn number(v: &Value) -> f64 {
    v.as_f64().expect("number")
}

fn vec3(v: &Value) -> Vec3 {
    [number(&v[0]), number(&v[1]), number(&v[2])]
}

fn quat(v: &Value) -> Quat {
    [number(&v[0]), number(&v[1]), number(&v[2]), number(&v[3])]
}

fn optional(v: &Value) -> Option<Vec3> {
    (!v.is_null()).then(|| vec3(v))
}

fn solve(case: &Value) -> Value {
    let refused = |error: this_3d_kinematics::IkError| json!({"error": error.to_string()});
    match case["kind"].as_str() {
        Some("twoBone") => {
            let input = TwoBone {
                root: vec3(&case["root"]),
                mid: vec3(&case["mid"]),
                tip: vec3(&case["tip"]),
                target: vec3(&case["target"]),
                pole: optional(&case["pole"]),
                weight: number(&case["weight"]),
                min_bend: number(&case["minBend"]),
                max_bend: number(&case["maxBend"]),
            };
            solve_two_bone(&input).map_or_else(refused, |s| {
                json!({"mid": s.mid, "tip": s.tip, "rootRotation": s.root_rotation,
                    "midRotation": s.mid_rotation, "bend": s.bend, "reached": s.reached,
                    "residual": s.residual})
            })
        }
        Some("aim") => {
            let input = Aim {
                position: vec3(&case["position"]),
                rotation: quat(&case["rotation"]),
                target: vec3(&case["target"]),
                forward: vec3(&case["forward"]),
                up: vec3(&case["up"]),
                world_up: optional(&case["worldUp"]),
                max_angle: number(&case["maxAngle"]),
                weight: number(&case["weight"]),
            };
            solve_aim(&input).map_or_else(refused, |s| {
                json!({"rotation": s.rotation, "delta": s.delta, "angle": s.angle,
                    "clamped": s.clamped, "aimed": s.aimed})
            })
        }
        Some("chain") => {
            let joints: Vec<Vec3> = case["joints"]
                .as_array()
                .expect("joints")
                .iter()
                .map(vec3)
                .collect();
            let input = Chain {
                joints: &joints,
                target: vec3(&case["target"]),
                weight: number(&case["weight"]),
                iterations: case["iterations"].as_u64().expect("iterations") as u32,
                tolerance: number(&case["tolerance"]),
            };
            solve_chain(&input).map_or_else(refused, |s| {
                json!({"joints": s.joints, "rotations": s.rotations, "iterations": s.iterations,
                    "reached": s.reached, "residual": s.residual})
            })
        }
        Some("local") => {
            let (parent, animated, delta) = (
                quat(&case["parentWorld"]),
                quat(&case["animatedWorld"]),
                quat(&case["delta"]),
            );
            json!({"local": world_delta_to_local(parent, animated, delta),
                "applied": apply_delta(delta, animated)})
        }
        kind => panic!("unknown case kind {kind:?}"),
    }
}

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let mut input = String::new();
    io::stdin().read_to_string(&mut input)?;
    let cases: Vec<Value> = serde_json::from_str(&input)?;
    let results: Vec<Value> = cases.iter().map(solve).collect();
    println!("{}", serde_json::to_string(&results)?);
    Ok(())
}
