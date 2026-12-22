//! Actors, limbs, terrain and surfaces in the native runner alone, on the scene
//! it shares with the Web world (`web/test/native-families.test.mjs`, where the
//! two are held against each other): numbers written by hand, and refusals.
use serde_json::{Value, json};
use this_3d_native_world::run;

const FIXTURE: &[u8] = include_bytes!("../../../web/examples/native-conformance/actors.json");
/// From the ground to the middle of a standing actor: the gap, half the capsule, its radius.
const STANDING: f64 = 0.02 + 0.2 + 0.35;

fn document() -> Value {
    serde_json::from_slice(FIXTURE).unwrap()
}
fn trace(source: &Value) -> Value {
    serde_json::to_value(run(&serde_json::to_vec(source).unwrap()).unwrap()).unwrap()
}
fn event<'a>(trace: &'a Value, tick: usize, id: &str) -> &'a Value {
    trace["frames"][tick - 1]["events"]
        .as_array()
        .unwrap()
        .iter()
        .find(|event| event["id"] == id)
        .unwrap()
}
fn near(actual: &Value, expected: [f64; 3], label: &str) {
    for (k, expected) in expected.into_iter().enumerate() {
        let actual = actual[k].as_f64().unwrap();
        assert!(
            (actual - expected).abs() < 3e-6,
            "{label}: {actual} for {expected}"
        );
    }
}
fn answer<'a>(trace: &'a Value, list: &str, id: &str) -> &'a Value {
    trace[list]
        .as_array()
        .unwrap()
        .iter()
        .find(|row| row["id"] == id)
        .unwrap()
}
fn refused(change: impl FnOnce(&mut Value), expected: &str) {
    let mut source = document();
    change(&mut source);
    let error = run(&serde_json::to_vec(&source).unwrap())
        .unwrap_err()
        .to_string();
    assert!(error.contains(expected), "got: {error}");
}

#[test]
fn an_actor_walks_jumps_is_stopped_carried_and_climbs() {
    let trace = trace(&document());
    let step = 1. / 60.;
    near(
        &event(&trace, 30, "walker")["position"],
        [30. * 3. * step, STANDING, 0.],
        "a level walk",
    );
    // One in four, up a terrain: the sole touches beside the axis.
    let climbed = &event(&trace, 90, "walker")["position"];
    let x = climbed[0].as_f64().unwrap();
    let height = (x - 2.) / 4. + 0.35 * 17f64.sqrt() / 4. + 0.22;
    assert!((climbed[1].as_f64().unwrap() - height).abs() < 1e-5);
    // The skin away from a wall.
    near(
        &event(&trace, 120, "stopped")["position"],
        [-3. - 0.1 - 0.35 - 0.01, STANDING, -6.],
        "stopped",
    );
    assert_eq!(event(&trace, 120, "stopped")["blocked"], json!(true));
    // Four metres a second, then gravity; no second jump in the air.
    let rise = |n: f64| step * (4. * n - 9.81 * step * n * (n - 1.) / 2.);
    let launched = event(&trace, 11, "jumper");
    assert_eq!(launched["jump"], "launched");
    near(
        &launched["position"],
        [-4., STANDING + rise(1.), 6.],
        "launched",
    );
    assert_eq!(event(&trace, 16, "jumper")["jump"], "unsupported");
    near(
        &event(&trace, 30, "jumper")["position"],
        [-4., STANDING + rise(20.), 6.],
        "in the air",
    );
    near(
        &event(&trace, 100, "rider")["position"],
        [-5., 1.2 + STANDING, 12.],
        "carried",
    );
    assert_eq!(event(&trace, 111, "rider")["jump"], "disabled");
    let up = event(&trace, 60, "stepper");
    assert!((up["position"][1].as_f64().unwrap() - 0.2 - STANDING).abs() < 1e-6);
}

#[test]
fn every_family_is_read_when_it_is_asked_for() {
    let trace = trace(&document());
    let ray = |id: &str| &answer(&trace, "rays", id)["hit"];
    for (id, kind, limb, distance) in [
        ("slope", "terrain", Value::Null, 4.5),
        ("statue", "actor", Value::Null, 5. - STANDING - 0.55),
        (
            "statue-head",
            "limb",
            json!("head"),
            5. - STANDING - 0.45 - 0.16,
        ),
        (
            "statue-nod",
            "limb",
            json!("head"),
            5. - STANDING - 0.8 - 0.16,
        ),
        ("statue-out", "terrain", Value::Null, 5.),
        ("no-layer", "body", Value::Null, 3.5),
        ("layer", "terrain", Value::Null, 5.),
    ] {
        let hit = ray(id);
        assert_eq!((&hit["kind"], &hit["limb"]), (&json!(kind), &limb), "{id}");
        assert!(
            (hit["distance"].as_f64().unwrap() - distance).abs() < 1e-6,
            "{id}"
        );
    }
    // Without families, the authored bodies, told as they always were.
    assert_eq!(ray("unnamed-ground"), &Value::Null);
    assert_eq!(ray("dune")["id"], "dune");
    assert!(ray("dune").get("kind").is_none());
    let turned = &answer(&trace, "sweeps", "bar")["hit"];
    let expected = (0.45f64 / 0.95).asin() / std::f64::consts::FRAC_PI_2;
    assert!((turned["share"].as_f64().unwrap() - expected).abs() < 1e-8);
    let all = answer(&trace, "sweepsOfAll", "through-two");
    assert_eq!(all["hits"].as_array().unwrap().len(), 2);
    assert_eq!(all["truncated"], json!(true));
}

#[test]
fn a_birth_is_drawn_from_the_seed() {
    let born = |seed: Value| {
        let mut source = document();
        source["ticks"] = json!(1);
        for list in ["intents", "rays", "overlaps", "sweeps", "sweepsOfAll"] {
            source.as_object_mut().unwrap().remove(list);
        }
        source["world"]["seed"] = seed;
        source["world"]["simulation"]["actors"][0]["spawnJitter"] = json!(0.5);
        event(&trace(&source), 1, "walker")["position"].clone()
    };
    let (one, two) = (born(json!(1)), born(json!(2)));
    assert_eq!(one, born(json!(1)));
    assert_ne!(one, two);
    // xorshift32 of 1, by hand: 270369, then 67634689, over 2³².
    let drawn = |next: f64| next / 4_294_967_296. - 0.5;
    near(
        &one,
        [drawn(270_369.), STANDING, drawn(67_634_689.)],
        "the seed 1",
    );
}

#[test]
fn what_the_runner_cannot_read_is_refused_by_name() {
    let actor = |d: &mut Value, field: &str, value: Value| {
        d["world"]["simulation"]["actors"][0][field] = value;
    };
    refused(
        |d| actor(d, "radius", json!(2.5)),
        "Invalid native actor: walker",
    );
    refused(|d| actor(d, "sight", json!(3)), "unknown field");
    refused(
        |d| d["world"]["simulation"]["terrain"]["triangles"][0] = json!(99),
        "Invalid native terrain mesh",
    );
    refused(
        |d| d["world"]["simulation"]["surfaces"][0]["cells"] = json!([3, 1]),
        "Invalid native surface ridge: expected heights",
    );
    refused(
        |d| d["world"]["simulation"]["surfaces"][1]["vertices"][1] = json!(1e4),
        "Invalid native surface roof",
    );
    refused(
        |d| {
            d["world"]["simulation"]["joints"] =
                json!([{"a": "tent", "b": "wall", "anchorA": [0, 0, 0], "anchorB": [0, 0, 0]}]);
        },
        "does not support joints",
    );
    refused(
        |d| d["intents"][1]["tick"] = json!(15),
        "Invalid or conflicting native intent of jumper at tick 15",
    );
    refused(
        |d| d["sweeps"][0]["turn"] = json!([0, 0, 0]),
        "Invalid or duplicate native sweep: bar",
    );
    refused(
        |d| d["overlaps"][4]["shape"]["triangles"] = json!([0, 4, 6]),
        "Invalid or duplicate native overlap: room",
    );
}
