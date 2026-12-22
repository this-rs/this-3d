//! Lamps, shadows, gloss and metals against the law of the render contract.
//!
//! `fixtures/matter-reference.json` is written by
//! `web/examples/render-contract/lit-generate.mjs`: ten scenes, and the colour
//! that the law gives at some hundred pixels of each, worked out with neither
//! renderer (`web/examples/render-contract/law.mjs`). A real browser is held
//! to the same law on every pixel by `web/scripts/render-colour-browser.mjs`.
use serde_json::Value;
use this_3d_optics::Renderer;

const REFERENCE: &str = include_str!("fixtures/matter-reference.json");

/// Linear colour at the pixels of the reference.
fn traced(scene: &Value, width: u32, height: u32, points: &[usize]) -> Vec<[f32; 3]> {
    let mut renderer = Renderer::default();
    renderer
        .render(&scene.to_string(), width, height, 0., true)
        .unwrap_or_else(|error| panic!("{error}"));
    let frame = renderer.guides().unwrap();
    points.iter().map(|&at| frame.color[at]).collect()
}

/// Pixels further from the law than 1 part in 100 and a thousandth, and the
/// largest distance in those units.
fn astray(expected: &[f64], drawn: &[[f32; 3]]) -> (usize, f64) {
    let (mut count, mut worst) = (0, 0f64);
    for (e, d) in expected.chunks(3).zip(drawn) {
        let off = (0..3)
            .map(|k| (e[k] - f64::from(d[k])).abs() / (0.001 + 0.01 * e[k]))
            .fold(0., f64::max);
        worst = worst.max(off);
        count += usize::from(off > 1.);
    }
    (count, worst)
}

#[test]
fn lamps_shadows_gloss_and_metals_follow_the_law_worked_out_apart() {
    let doc: Value = serde_json::from_str(REFERENCE).unwrap();
    let size = |key: &str| doc[key].as_u64().unwrap() as u32;
    let unit = doc["colourUnit"].as_f64().unwrap();
    let frames: Vec<_> = doc["frames"]
        .as_array()
        .unwrap()
        .iter()
        .map(|frame| {
            let list = |key: &str| frame[key].as_array().unwrap().iter();
            let points: Vec<usize> = list("points")
                .map(|p| p.as_u64().unwrap() as usize)
                .collect();
            let expected: Vec<f64> = list("colour")
                .map(|c| c.as_f64().unwrap() * unit)
                .collect();
            assert!(points.len() > 200 && expected.len() == 3 * points.len());
            let drawn = traced(&frame["scene"], size("width"), size("height"), &points);
            (frame["name"].as_str().unwrap(), expected, drawn)
        })
        .collect();
    let names: Vec<_> = frames.iter().map(|(name, ..)| *name).collect();
    assert_eq!(
        names,
        [
            "point", "spot", "shadow", "satin", "gloss", "dense", "iron", "tin", "slag", "half"
        ]
    );
    for (name, expected, drawn) in &frames {
        let (count, worst) = astray(expected, drawn);
        println!("{name}: {worst:.2} of what is allowed");
        assert_eq!(count, 0, "{name}: {worst} times what is allowed");
    }
    // The comparison sees one material from another, on the matter and not on the wall behind it.
    for (a, b) in [(3, 4), (4, 5), (6, 7), (7, 8), (8, 9)] {
        let (count, worst) = astray(&frames[a].1, &frames[b].2);
        assert!(
            count > 50 && worst > 10.,
            "{} for {}: {count}",
            names[b],
            names[a]
        );
    }
}

#[test]
fn a_metal_mirrors_the_scene_and_a_clear_interface_does_not() {
    // Said in the contract: only a metal's own mirror is followed, and dimmed by its roughness squared.
    let doc: Value = serde_json::from_str(REFERENCE).unwrap();
    let frame = |name: &str| {
        let list = doc["frames"].as_array().unwrap();
        list.iter().find(|f| f["name"] == name).unwrap().clone()
    };
    let dark = |name: &str| {
        // With no light but the wall's own, what a surface shows is what it mirrors.
        let mut scene = frame(name)["scene"].clone();
        scene["lights"] = serde_json::json!([]);
        scene["materials"][0]["emissive"] = serde_json::json!([1, 1, 1]);
        scene["camera"]["position"] = serde_json::json!([0, 0, 5]);
        scene["nodes"][0]["position"] = serde_json::json!([0, 0, 8]);
        scene["nodes"][0]["rotation"] = serde_json::json!([0, 180, 0]);
        scene["nodes"].as_array_mut().unwrap().remove(1);
        scene["nodes"][1]["position"] = serde_json::json!([0, 0, 0]);
        traced(&scene, 1, 1, &[0])[0]
    };
    let iron = dark("iron");
    for (k, base) in [0.9f64, 0.7, 0.4].iter().enumerate() {
        assert!((f64::from(iron[k]) - base * 0.7 * 0.7).abs() < 1e-6);
    }
    assert_eq!(dark("slag"), [0.; 3]);
    assert_eq!(dark("gloss"), [0.; 3]);
}
