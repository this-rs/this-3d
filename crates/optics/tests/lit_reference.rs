//! Colour of the lit reference scene: an ambient and a directional light on
//! matte surfaces, no effect, on two frames of the perspective reference; one
//! frame of every primitive and of instances; one frame of clear glass.
//!
//! `fixtures/lit-reference-scenes.json` is written by
//! `web/examples/render-contract/lit-generate.mjs`. The tracer's image of
//! those scenes is stored in `fixtures/lit-reference-tracer.json`, where a
//! real browser compares it with what WebGL draws
//! (`web/scripts/render-colour-browser.mjs`) and a closed-form oracle with
//! what the contract says (`web/test/render-colour.test.mjs`). Rewrite it with
//! `THIS_3D_BLESS=1 cargo test -p this-3d-optics --test lit_reference`.
//!
//! Effects are a presentation layer of the Three scene. The tracer's fallback
//! for each kind is the scene without it, and it says so.
use serde_json::{Value, json};
use this_3d_optics::{Renderer, unrendered};

const SCENES: &str = include_str!("fixtures/lit-reference-scenes.json");
const STORED: &str = concat!(
    env!("CARGO_MANIFEST_DIR"),
    "/tests/fixtures/lit-reference-tracer.json"
);

struct Image {
    ids: Vec<u32>,
    depth: Vec<f32>,
    color: Vec<[f32; 3]>,
}

fn trace(scene: &Value, width: u32, height: u32) -> Image {
    let mut renderer = Renderer::default();
    renderer
        .render(&scene.to_string(), width, height, 0., true)
        .unwrap_or_else(|error| panic!("{error}"));
    let frame = renderer.guides().unwrap();
    Image {
        ids: frame.ids.clone(),
        depth: frame.depth.clone(),
        color: frame.color.clone(),
    }
}

fn quantised(image: &Image, depth_unit: f64, colour_unit: f64) -> Value {
    let round = |value: f64, unit: f64| (value / unit).round() as i64;
    json!({
        "ids": image.ids,
        "depth": image.depth.iter().map(|d| round(f64::from(*d), depth_unit)).collect::<Vec<_>>(),
        "colour": image.color.iter().flatten().map(|c| round(f64::from(*c), colour_unit)).collect::<Vec<_>>(),
    })
}

/// Entries of `key` that differ by more than one stored unit.
fn differing(a: &Value, b: &Value, key: &str) -> usize {
    let (a, b) = (a[key].as_array().unwrap(), b[key].as_array().unwrap());
    assert_eq!(a.len(), b.len(), "{key}");
    a.iter()
        .zip(b)
        .filter(|(x, y)| (x.as_i64().unwrap() - y.as_i64().unwrap()).abs() > 1)
        .count()
}

fn size(doc: &Value) -> (u32, u32) {
    (
        doc["width"].as_u64().unwrap() as u32,
        doc["height"].as_u64().unwrap() as u32,
    )
}

#[test]
fn the_stored_image_of_the_lit_reference_is_what_the_tracer_draws() {
    let doc: Value = serde_json::from_str(SCENES).unwrap();
    let (width, height) = size(&doc);
    let (depth_unit, colour_unit) = (
        doc["depthUnit"].as_f64().unwrap(),
        doc["colourUnit"].as_f64().unwrap(),
    );
    let frames: Vec<Value> = doc["frames"]
        .as_array()
        .unwrap()
        .iter()
        .chain([&doc["kinds"], &doc["glass"]])
        .map(|frame| {
            let mut stored = quantised(
                &trace(&frame["scene"], width, height),
                depth_unit,
                colour_unit,
            );
            stored["name"] = frame["name"].clone();
            stored
        })
        .collect();
    if std::env::var_os("THIS_3D_BLESS").is_some() {
        let text = json!({"width": width, "height": height, "depthUnit": depth_unit, "colourUnit": colour_unit, "frames": frames});
        std::fs::write(STORED, text.to_string() + "\n").unwrap();
        return;
    }
    let stored: Value = serde_json::from_str(&std::fs::read_to_string(STORED).unwrap()).unwrap();
    assert_eq!(stored["width"], doc["width"]);
    assert_eq!(stored["height"], doc["height"]);
    assert_eq!(stored["frames"].as_array().unwrap().len(), frames.len());
    for (now, then) in frames.iter().zip(stored["frames"].as_array().unwrap()) {
        assert_eq!(now["name"], then["name"]);
        assert_eq!(now["ids"], then["ids"], "{}: silhouette", now["name"]);
        assert_eq!(differing(now, then, "depth"), 0, "{}: depth", now["name"]);
        assert_eq!(differing(now, then, "colour"), 0, "{}: colour", now["name"]);
    }
    // The comparison is not vacuous: the other frame is another image.
    assert!(differing(&frames[0], &frames[1], "colour") > 500);
    assert!(differing(&frames[0], &frames[1], "depth") > 300);
}

#[test]
fn a_flat_matte_face_is_nearly_lambert_s_and_never_brighter() {
    // The wall faces +Z. Under ambient 0.6 and a 2.2 directional light of
    // colour (1, 0.95, 0.85) along (-0.4, -0.7, -0.6), every pixel of it is
    // about base colour x (0.6 + 2.2 x tint x 0.6 / |direction|) / pi, wherever
    // the camera stands: Lambert's law, less the 1 to 3 % that the interface over
    // even the roughest body keeps from it at these angles. The whole law, on
    // every kind of matter, is in `matter_reference.rs`.
    let doc: Value = serde_json::from_str(SCENES).unwrap();
    let (width, height) = size(&doc);
    let cosine = 0.6 / (0.4f64 * 0.4 + 0.7 * 0.7 + 0.6 * 0.6).sqrt();
    let expected: Vec<f64> = [(0.8, 1.), (0.8, 0.95), (0.75, 0.85)]
        .iter()
        .map(|(base, tint)| base * (0.6 + 2.2 * tint * cosine) / std::f64::consts::PI)
        .collect();
    for frame in doc["frames"].as_array().unwrap() {
        let image = trace(&frame["scene"], width, height);
        let mut seen = 0;
        for (id, color) in image.ids.iter().zip(&image.color) {
            if *id != 1 {
                continue;
            }
            seen += 1;
            for k in 0..3 {
                let share = f64::from(color[k]) / expected[k];
                assert!(
                    (0.97..0.99).contains(&share),
                    "{}: {color:?} against {expected:?}",
                    frame["name"]
                );
            }
        }
        assert!(
            seen > 400,
            "{}: the wall fills {seen} pixels",
            frame["name"]
        );
    }
}

#[test]
fn every_effect_kind_has_its_fixture_and_falls_back_to_the_scene_without_it() {
    let doc: Value = serde_json::from_str(SCENES).unwrap();
    let (width, height) = size(&doc);
    let base = &doc["effects"]["base"];
    let plain = trace(base, width, height);
    assert!(unrendered(&base.to_string()).unwrap().is_empty());
    let mut kinds = vec![];
    for case in doc["effects"]["cases"].as_array().unwrap() {
        let kind = case["kind"].as_str().unwrap();
        let mut with = base.clone();
        with["effects"] = json!([case["effect"]]);
        // Said, not silent.
        let report = unrendered(&with.to_string()).unwrap();
        assert!(
            report
                .iter()
                .any(|line| line.starts_with(&format!("effects (1: {kind})"))),
            "{kind}: {report:?}"
        );
        // And the image is the scene without the effect, exactly.
        let image = trace(&with, width, height);
        assert_eq!(image.ids, plain.ids, "{kind}");
        assert_eq!(image.depth, plain.depth, "{kind}");
        assert_eq!(image.color, plain.color, "{kind}");
        kinds.push(kind.to_string());
    }
    kinds.sort();
    assert_eq!(
        kinds,
        [
            "billboards",
            "decals",
            "glow",
            "particles",
            "trails",
            "volume",
            "water"
        ]
    );
    // A kind nobody defined has no fallback: the document is refused.
    let mut unknown = base.clone();
    unknown["effects"] = json!([{"id": "x", "kind": "hologram"}]);
    assert!(
        Renderer::default()
            .render(&unknown.to_string(), width, height, 0., true)
            .is_err()
    );
}

#[test]
fn a_finish_is_said_not_to_be_drawn_and_one_that_does_not_exist_is_refused() {
    let doc: Value = serde_json::from_str(SCENES).unwrap();
    let (width, height) = size(&doc);
    let finishes = doc["finishes"].as_array().unwrap();
    assert!(finishes.len() >= 19);
    for finish in finishes {
        let (name, scene) = (finish["name"].as_str().unwrap(), &finish["scene"]);
        let report = unrendered(&scene.to_string()).unwrap();
        let mut without = scene.clone();
        for block in ["environment", "post"] {
            for key in scene[block].as_object().into_iter().flat_map(|b| b.keys()) {
                assert!(
                    report
                        .iter()
                        .any(|line| line.starts_with(&format!("{block}.{key}: "))),
                    "{name}: {block}.{key} in {report:?}"
                );
            }
            without.as_object_mut().unwrap().remove(block);
        }
        // The picture is the scene without it, exactly.
        assert!(unrendered(&without.to_string()).unwrap().is_empty());
        let (image, plain) = (trace(scene, width, height), trace(&without, width, height));
        assert_eq!(image.color, plain.color, "{name}");
        assert_eq!(image.depth, plain.depth, "{name}");
    }
    let base = &doc["effects"]["base"];
    let absent = doc["absent"].as_array().unwrap();
    assert!(absent.len() >= 8);
    for extra in absent {
        let mut asked = base.clone();
        for (key, value) in extra.as_object().unwrap() {
            asked[key] = value.clone();
        }
        assert!(
            unrendered(&asked.to_string()).is_err(),
            "{extra} is drawn without a word"
        );
    }
}
