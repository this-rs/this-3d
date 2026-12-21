//! Box and capsule volume queries of the native runner, on the fixture it
//! shares with the Web world: distances written by hand from the dimensions
//! of the shapes, and refusals before anything is simulated.
use serde_json::{Value, json};
use this_3d_native_world::run;

const FIXTURE: &[u8] =
    include_bytes!("../../../web/examples/native-conformance/volume-queries.json");

fn document() -> Value {
    serde_json::from_slice(FIXTURE).unwrap()
}
fn trace(source: &Value) -> Value {
    serde_json::to_value(run(&serde_json::to_vec(source).unwrap()).unwrap()).unwrap()
}
fn sample<'a>(trace: &'a Value, field: &str, id: &str) -> &'a Value {
    trace[field]
        .as_array()
        .unwrap()
        .iter()
        .find(|sample| sample["id"] == id)
        .unwrap_or_else(|| panic!("no {field} sample named {id}"))
}
fn hit_ids(sample: &Value) -> Vec<&str> {
    sample["hits"]
        .as_array()
        .unwrap()
        .iter()
        .map(|hit| hit["id"].as_str().unwrap())
        .collect()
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
fn overlaps_follow_the_shape_not_its_bounding_box() {
    let trace = trace(&document());
    // One millimetre either side of a face, flat and turned.
    for (field, touch, clear, body) in [
        ("overlapBoxes", "wall-touch", "wall-clear", "wall"),
        (
            "overlapBoxes",
            "tilted-face-touch",
            "tilted-face-clear",
            "tilted",
        ),
        ("overlapBoxes", "blade-touch", "blade-clear", "blade"),
        ("overlapCapsules", "wall-touch", "wall-clear", "wall"),
        ("overlapCapsules", "pill-touch", "pill-clear", "pill"),
        (
            "overlapCapsules",
            "ball-tip-touch",
            "ball-tip-clear",
            "ball",
        ),
    ] {
        assert_eq!(hit_ids(sample(&trace, field, touch)), [body], "{touch}");
        assert!(hit_ids(sample(&trace, field, clear)).is_empty(), "{clear}");
    }
    // Inside the bounding box of the turned block, outside the block.
    assert!(hit_ids(sample(&trace, "overlapBoxes", "tilted-aabb-only")).is_empty());
    // Parts of a compound, a sensor that is never listed, ID order and the hit limit.
    assert_eq!(
        sample(&trace, "overlapBoxes", "compound-top")["hits"][0]["parts"],
        json!([1])
    );
    assert!(hit_ids(sample(&trace, "overlapBoxes", "gate-only")).is_empty());
    let capped = sample(&trace, "overlapBoxes", "everything-capped");
    assert_eq!(hit_ids(capped), ["a-tie", "ball", "blade"]);
    assert_eq!(capped["truncated"], json!(true));
    assert_eq!(
        hit_ids(sample(&trace, "overlapBoxes", "everything-kinematic")),
        ["lift"]
    );
    // The lift is read where it is at the tick of the query.
    assert!(hit_ids(sample(&trace, "overlapBoxes", "lift-before")).is_empty());
    assert_eq!(
        hit_ids(sample(&trace, "overlapBoxes", "lift-after")),
        ["lift"]
    );
}

#[test]
fn sweeps_stop_where_the_shapes_meet() {
    let trace = trace(&document());
    let r = std::f64::consts::FRAC_1_SQRT_2;
    // (array, query, body, distance from the dimensions, tolerance)
    for (field, id, body, distance, tolerance) in [
        ("sweepBoxes", "wall-face", "wall", 3. - 0.5 - 0.2, 2e-4),
        (
            "sweepBoxes",
            "wall-turned",
            "wall",
            3. - 0.5 - 0.2 * 2f64.sqrt(),
            2e-4,
        ),
        (
            "sweepBoxes",
            "tilted-face",
            "tilted",
            3. - ((0.5 + 0.1 * 2f64.sqrt()) / r - 0.3),
            2e-4,
        ),
        ("sweepBoxes", "ball-flat", "ball", 3. - 0.5 - 0.2, 2e-3),
        ("sweepBoxes", "blade-long", "blade", 30. - 0.004 - 0.2, 2e-4),
        ("sweepBoxes", "tie", "a-tie", 2.3, 2e-4),
        ("sweepBoxes", "tie-excluded", "z-tie", 2.3, 2e-4),
        ("sweepBoxes", "through-the-gate", "wall", 4.3, 2e-4),
        ("sweepBoxes", "lift-after", "lift", 2.3, 2e-4),
        ("sweepCapsules", "wall-upright", "wall", 2.3, 2e-4),
        ("sweepCapsules", "wall-lying", "wall", 2.0, 2e-3),
        ("sweepCapsules", "pill-side", "pill", 2.5, 2e-3),
        (
            "sweepCapsules",
            "tilted-face",
            "tilted",
            3. - ((0.5 + 0.1) / r - 0.3),
            2e-4,
        ),
    ] {
        let hit = &sample(&trace, field, id)["hit"];
        assert_eq!(hit["id"], body, "{field} {id}");
        let got = hit["distance"].as_f64().unwrap();
        assert!(
            (got - distance).abs() <= tolerance,
            "{field} {id}: {got} for {distance}"
        );
        assert_eq!(hit["initialOverlap"], json!(false));
    }
    // The normal faces the sweep, in world space, whatever the turn of the volume.
    let turned = &sample(&trace, "sweepBoxes", "wall-turned")["hit"]["normal"];
    assert!((turned[0].as_f64().unwrap() - 1.).abs() < 1e-3);
    let face = &sample(&trace, "sweepBoxes", "tilted-face")["hit"]["normal"];
    assert!((face[0].as_f64().unwrap() - r).abs() < 1e-3);
    assert!((face[2].as_f64().unwrap() + r).abs() < 1e-3);
    // Starting inside: no travel and no normal. Too short, or filtered out: no hit.
    let initial = &sample(&trace, "sweepBoxes", "initial")["hit"];
    assert_eq!(initial["distance"], json!(0.0));
    assert_eq!(initial["initialOverlap"], json!(true));
    assert_eq!(initial["normal"], Value::Null);
    for id in ["short", "lift-before", "lift-fixed-only"] {
        assert_eq!(sample(&trace, "sweepBoxes", id)["hit"], Value::Null, "{id}");
    }
}

#[test]
fn asking_changes_no_frame_and_two_runs_agree() {
    let source = document();
    let asked = trace(&source);
    let mut silent = source.clone();
    for field in [
        "overlapBoxes",
        "overlapCapsules",
        "sweepBoxes",
        "sweepCapsules",
    ] {
        silent.as_object_mut().unwrap().remove(field);
    }
    assert_eq!(asked["frames"], trace(&silent)["frames"]);
    assert_eq!(asked, trace(&source));
    // A run that asks nothing lists no volume sample.
    assert!(trace(&silent).get("sweepBoxes").is_none());
}

#[test]
fn malformed_volume_queries_are_rejected_before_simulation() {
    rejected(
        |d| d["overlapBoxes"][0]["radius"] = json!(0.2),
        "Invalid or duplicate native box overlap",
    );
    rejected(
        |d| d["overlapBoxes"][0]["halfExtents"] = json!([0.0, 1.0, 1.0]),
        "Invalid or duplicate native box overlap",
    );
    rejected(
        |d| d["overlapBoxes"][0]["direction"] = json!([1, 0, 0]),
        "Invalid or duplicate native box overlap",
    );
    rejected(
        |d| d["overlapBoxes"][0]["maxHits"] = json!(257),
        "Invalid or duplicate native box overlap",
    );
    rejected(
        |d| d["overlapCapsules"][0]["halfExtents"] = json!([0.1, 0.1, 0.1]),
        "Invalid or duplicate native capsule overlap",
    );
    rejected(
        |d| d["overlapCapsules"][0]["tick"] = json!(31),
        "Invalid or duplicate native capsule overlap",
    );
    rejected(
        |d| d["sweepBoxes"][0]["rotation"] = json!([0, 0, 0, 2]),
        "Invalid or duplicate native box sweep",
    );
    rejected(
        |d| d["sweepBoxes"][0]["maxHits"] = json!(4),
        "Invalid or duplicate native box sweep",
    );
    rejected(
        |d| d["sweepBoxes"][0]["excludeBodyIds"] = json!(["nobody"]),
        "Invalid or duplicate native box sweep",
    );
    rejected(
        |d| d["sweepCapsules"][0]["direction"] = json!([0, 0, 0]),
        "Invalid or duplicate native capsule sweep",
    );
    rejected(
        |d| {
            let first = d["sweepCapsules"][0]["id"].clone();
            d["sweepCapsules"][1]["id"] = first;
        },
        "Invalid or duplicate native capsule sweep",
    );
    rejected(|d| d["sweepBoxes"][0]["speed"] = json!(1), "unknown field");
    rejected(
        |d| {
            let one = d["sweepBoxes"][0].clone();
            d["sweepBoxes"] = Value::Array(
                (0..65)
                    .map(|i| {
                        let mut copy = one.clone();
                        copy["id"] = json!(format!("q{i}"));
                        copy
                    })
                    .collect(),
            );
        },
        "query budget exceeded",
    );
}
