//! One scene in a native program from end to end: read whole, run, drawn, refused a batch, run
//! beside others and given its assets back. What a page makes of the same files is held against
//! it by `web/scripts/one-scene-browser.mjs`, and what paper does by `web/test/one-scene.test.mjs`.
use serde_json::{Value, json};
use this_3d_native_world::{run, run_admitted};
use this_3d_optics::Renderer;

#[path = "../examples/one-scene.rs"]
mod host;

const TOLD: &[u8] = include_bytes!("../../../web/examples/one-scene/native.json");
const SCENES: &str = include_str!("../../optics/tests/fixtures/same-picture-scenes.json");
/// The pixel in which each arrow of the post ends, along X, Y and Z, from the top left.
const ARROWS: [(u64, [[usize; 2]; 3]); 3] = [
    (12, [[15, 13], [11, 7], [3, 12]]),
    (90, [[19, 13], [15, 7], [7, 12]]),
    (240, [[21, 13], [16, 7], [9, 12]]),
];
const SIZE: [u32; 2] = [48, 36];

fn told() -> Value {
    serde_json::from_slice(TOLD).unwrap()
}
fn traced(fixture: &Value) -> Value {
    host::trace(fixture, &host::renderer(&told()).unwrap()).unwrap()
}
fn frame(trace: &Value, tick: u64) -> &Value {
    &trace["frames"][tick as usize - 1]
}
/// Whether two documents say the same: a page writes `1` where Rust writes `1.0`.
fn same(a: &Value, b: &Value) -> bool {
    match (a, b) {
        (Value::Number(a), Value::Number(b)) => a.as_f64() == b.as_f64(),
        (Value::Array(a), Value::Array(b)) => {
            a.len() == b.len() && a.iter().zip(b).all(|(a, b)| same(a, b))
        }
        (Value::Object(a), Value::Object(b)) => {
            let met = |(key, a): (&String, &Value)| b.get(key).is_some_and(|b| same(a, b));
            a.len() == b.len() && a.iter().all(met)
        }
        _ => a == b,
    }
}
/// The frames of a run, and which of them say that something was refused.
fn silent(trace: &Value) -> (Vec<Value>, Vec<Value>) {
    let mut frames = trace["frames"].as_array().unwrap().clone();
    let mut refused = Vec::new();
    for frame in &mut frames {
        if frame.as_object_mut().unwrap().remove("refused").is_some() {
            refused.push(frame["tick"].clone());
        }
    }
    (frames, refused)
}
/// The scene of a tick as the page draws it.
fn stored(tick: u64) -> Value {
    let scenes: Value = serde_json::from_str(SCENES).unwrap();
    let name = format!("one-scene-{tick}");
    let frames = scenes["frames"].as_array().unwrap();
    let frame = frames.iter().find(|frame| frame["name"] == *name).unwrap();
    frame["scene"].clone()
}

/// Why nothing came of it. What did come of it would be a megabyte of text.
fn why<T, E: ToString>(outcome: Result<T, E>) -> String {
    let refused = outcome.err().expect("it is refused");
    refused.to_string()
}

#[test]
fn a_native_program_reads_runs_and_draws_what_a_page_does() {
    let told = told();
    let mut renderer = host::renderer(&told).unwrap();
    let trace = host::trace(&told["fixture"], &renderer).unwrap();
    assert_eq!(trace["frames"].as_array().unwrap().len(), 240);
    // What hangs from something is in the scene, and is nothing to the physics.
    let roots = frame(&trace, 1)["poses"].as_array().unwrap().len();
    assert_eq!(roots, 13);
    for (tick, arrows) in ARROWS {
        let scene = host::posed(&told["fixture"]["world"], frame(&trace, tick));
        assert!(same(&scene, &stored(tick)), "tick {tick}");
        let picture = host::picture(&mut renderer, &scene, SIZE).unwrap();
        for (own, [column, row]) in arrows.into_iter().enumerate() {
            let at = 3 * (row * SIZE[0] as usize + column);
            let seen = [0, 1, 2].map(|c| f64::from(picture[at + c]));
            // Under a lamp, and of one colour: what is behind is a dark blue.
            let alone = |c| c == own || seen[own] > 1.5 * seen[c];
            let held = seen[own] > 90. && [0, 1, 2].into_iter().all(alone);
            assert!(held, "tick {tick}, axis {own}: {seen:?}");
        }
    }
}

#[test]
fn a_batch_that_is_refused_leaves_nothing_behind() {
    let mut fixture = told()["fixture"].clone();
    let with = traced(&fixture);
    assert_eq!(with["refusals"][0]["tick"], 100);
    let spawns = fixture["spawns"].as_array_mut().unwrap();
    spawns.retain(|spawn| spawn["atTick"] != 100);
    let (without, none) = silent(&traced(&fixture));
    assert!(none.is_empty());
    assert!(silent(&with) == (without.clone(), vec![json!(101)]));

    // Whatever is wrong with one of them, the others of its tick are not taken either.
    let late = json!({"body": "k-late", "atTick": 50});
    let far = json!({"body": "k-late", "atTick": 50, "position": [2000, 1, 0]});
    let many: Vec<_> = (0..33)
        .map(|k| json!({"body": format!("copy-{k}"), "like": "k-late", "atTick": 50, "position": [k - 16, 40, 9]}))
        .collect();
    let leaves = |body: &str| json!({"body": body, "atTick": 50});
    let there = json!({"body": "i-crate", "atTick": 50});
    for (spawns, despawns) in [
        (vec![late.clone(), late.clone()], vec![]),
        (vec![far], vec![]),
        (many, vec![]),
        (vec![late.clone()], vec![leaves("f-pill")]),
        (vec![late.clone()], vec![leaves("b-wall")]),
        (vec![late.clone(), there], vec![leaves("j-bead")]),
        (vec![], vec![leaves("j-bead"), leaves("j-bead")]),
    ] {
        let mut changed = fixture.clone();
        let add = |list: &mut Value, more: Vec<Value>| list.as_array_mut().unwrap().extend(more);
        add(&mut changed["spawns"], spawns);
        add(&mut changed["despawns"], despawns);
        // Nor is the world told from elsewhere.
        changed["origins"] = json!([{"atTick": 50, "origin": [10, 0, 0]}]);
        let told = traced(&changed);
        assert_eq!(told["refusals"].as_array().unwrap().len(), 1);
        assert!(silent(&told) == (without.clone(), vec![json!(51)]));
        // And a run that is not asked to tell them ends there.
        changed.as_object_mut().unwrap().remove("refusals");
        let renderer = host::renderer(&self::told()).unwrap();
        assert!(host::trace(&changed, &renderer).is_err());
    }
}

#[test]
fn it_is_the_same_beside_others_and_once_its_assets_are_given_back() {
    let told = told();
    let alone = traced(&told["fixture"]).to_string();
    // As many runs at once as would fill a small machine twice over.
    let beside: Vec<_> = (0..8)
        .map(|_| std::thread::spawn(|| traced(&self::told()["fixture"]).to_string()))
        .collect();
    for run in beside {
        assert!(run.join().unwrap() == alone);
    }

    let scene = stored(240);
    let mut renderer = host::renderer(&told).unwrap();
    let before = host::picture(&mut renderer, &scene, SIZE).unwrap();
    // Without what it shows, a scene is neither run nor drawn; nor with bytes that nobody approved.
    renderer.clear();
    assert!(host::picture(&mut renderer, &scene, SIZE).is_err());
    let refused = why(host::trace(&told["fixture"], &Renderer::default()));
    assert!(refused.contains("asset"), "{refused}");
    let mut other = told.clone();
    other["assets"][0]["sha256"] = "0".repeat(64).into();
    assert!(host::renderer(&other).is_err());
    let mut renderer = host::renderer(&told).unwrap();
    assert!(host::picture(&mut renderer, &scene, SIZE).unwrap() == before);
}

#[test]
fn a_scene_is_read_whole_only_when_somebody_admits_it() {
    let input = told()["fixture"].to_string();
    let refused = why(run(input.as_bytes()));
    assert!(refused.contains("unknown field"), "{refused}");
    let refused = run_admitted(input.as_bytes(), |_| Err("not by me".into()));
    assert_eq!(why(refused), "not by me");
    // A place without a solid is no node for the runner alone.
    let bare = json!({"format": "this-3d.native-conformance/1", "ticks": 1, "world": {
        "format": "this.world/1", "simulation": {},
        "scene": {"version": "2", "nodes": [{"id": "a"}]},
    }});
    let refused = why(run(bare.to_string().as_bytes()));
    assert!(refused.contains("native node: a"), "{refused}");
}
