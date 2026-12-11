use serde_json::{Value, json};
use this_3d_native_world::{MAX_INPUT_BYTES, run};

const FIXTURE: &[u8] = include_bytes!("../../../web/examples/native-conformance/fixture.json");

fn document() -> Value {
    serde_json::from_slice(FIXTURE).unwrap()
}
fn rejected(mutator: impl FnOnce(&mut Value), expected: &str) {
    let mut source = document();
    mutator(&mut source);
    let error = run(&serde_json::to_vec(&source).unwrap())
        .unwrap_err()
        .to_string();
    assert!(error.contains(expected), "got: {error}");
}

#[test]
fn same_build_fresh_runs_produce_identical_trace() {
    let first = serde_json::to_vec(&run(FIXTURE).unwrap()).unwrap();
    let second = serde_json::to_vec(&run(FIXTURE).unwrap()).unwrap();
    assert_eq!(first, second);
}

#[test]
fn unsupported_world_capabilities_are_rejected() {
    for field in ["actors", "joints", "terrain"] {
        rejected(
            |doc| doc["world"]["simulation"][field] = json!([]),
            "unknown field",
        );
    }
    rejected(
        |d| d["world"]["scene"]["nodes"][0]["asset"] = json!("tree"),
        "unknown field",
    );
    rejected(
        |d| d["world"]["simulation"]["bodies"][0]["shape"]["kind"] = json!("capsule"),
        "unknown variant",
    );
    rejected(
        |d| d["world"]["simulation"]["bodies"][2]["shape"]["halfExtents"] = json!([4, 1, 1]),
        "unsupported native body",
    );
}

#[test]
fn malformed_documents_are_rejected_before_simulation() {
    rejected(
        |d| d["world"]["format"] = json!("this.world/2"),
        "Expected this.world/1",
    );
    rejected(
        |d| d["world"]["simulation"]["paths"][0]["keys"] = json!([]),
        "Invalid native path",
    );
    rejected(
        |d| d["world"]["simulation"]["paths"][0]["keys"][2]["tick"] = json!(60),
        "Invalid native path",
    );
    rejected(
        |d| d["world"]["simulation"]["paths"][0]["keys"][0]["position"][1] = json!(0.9),
        "Invalid native path",
    );
    rejected(
        |d| d["world"]["simulation"]["bodies"][1]["id"] = json!("ball"),
        "unsupported native body",
    );
    rejected(
        |d| d["world"]["scene"]["nodes"][0]["primitive"]["radius"] = json!(0),
        "Invalid or duplicate native node",
    );
    rejected(|d| d["ticks"] = json!(3601), "tick count");
    let oversized = vec![b' '; MAX_INPUT_BYTES + 1];
    assert!(
        run(&oversized)
            .unwrap_err()
            .to_string()
            .contains("byte limit")
    );
}

#[test]
fn visual_scene_limits_match_web_without_tightening_physics() {
    rejected(
        |d| {
            d["world"]["scene"]["nodes"] = json!([]);
            d["world"]["simulation"]["bodies"] = json!([]);
            d["world"]["simulation"]["paths"] = json!([]);
        },
        "at least one native scene node",
    );
    rejected(
        |d| d["world"]["scene"]["nodes"][0]["primitive"]["radius"] = json!(0.009),
        "Invalid or duplicate native node",
    );
    rejected(
        |d| d["world"]["scene"]["nodes"][1]["primitive"]["width"] = json!(0.009),
        "Invalid or duplicate native node",
    );

    let mut source = document();
    source["world"]["scene"]["nodes"][0]["primitive"]["radius"] = json!(0.01);
    source["world"]["scene"]["nodes"][1]["primitive"]["width"] = json!(0.01);
    source["world"]["simulation"]["bodies"][0]["shape"]["radius"] = json!(0.001);
    source["world"]["simulation"]["bodies"][1]["shape"]["halfExtents"][0] = json!(0.001);
    run(&serde_json::to_vec(&source).unwrap()).unwrap();
}
