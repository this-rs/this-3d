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
//! Each kind of effect is drawn on its fixture. How far that is from what a
//! page draws of it is told by `same_picture.rs`.
use serde_json::{Value, json};
use this_3d_optics::{ColorRenderer, Renderer, unrendered};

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

/// A scene at the moment of the fixtures, its ball on its way: the three pictures that a page draws of it too.
fn moving(scene: &Value, seconds: f64, [width, height]: [u32; 2]) -> Image {
    let mut renderer = Renderer::default();
    for step in 0..3 {
        let mut now = scene.clone();
        now["nodes"][0]["position"][0] = json!(step);
        renderer
            .set_time(seconds * f64::from(step + 1) / 3.)
            .unwrap();
        renderer
            .render(&now.to_string(), width, height, 0., step == 0)
            .unwrap_or_else(|error| panic!("{error}"));
    }
    let frame = renderer.guides().unwrap();
    Image {
        ids: frame.ids.clone(),
        depth: frame.depth.clone(),
        color: frame.color.clone(),
    }
}

#[test]
fn every_effect_kind_has_its_fixture_is_drawn_and_is_no_surface() {
    let doc: Value = serde_json::from_str(SCENES).unwrap();
    let (width, height) = size(&doc);
    let (base, seconds) = (
        &doc["effects"]["base"],
        doc["effects"]["seconds"].as_f64().unwrap(),
    );
    let plain = moving(base, seconds, [width, height]);
    let mut kinds = vec![];
    for case in doc["effects"]["cases"].as_array().unwrap() {
        let kind = case["kind"].as_str().unwrap();
        let mut with = base.clone();
        with["effects"] = json!([case["effect"]]);
        assert_eq!(unrendered(&with.to_string()).unwrap(), [""; 0], "{kind}");
        let image = moving(&with, seconds, [width, height]);
        // What is behind it is where it was.
        assert_eq!(image.ids, plain.ids, "{kind}");
        assert_eq!(image.depth, plain.depth, "{kind}");
        let far = |(a, b): (&[f32; 3], &[f32; 3])| (0..3).any(|k| (a[k] - b[k]).abs() > 0.03);
        let drawn = image
            .color
            .iter()
            .zip(&plain.color)
            .filter(|&pair| far(pair));
        let drawn = drawn.count();
        assert!(drawn >= 20, "{kind}: {drawn} pixels");
        // And turned off it is not there at all.
        with["effects"][0]["enabled"] = json!(false);
        let off = moving(&with, seconds, [width, height]);
        assert_eq!(off.color, plain.color, "{kind}");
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
    // A kind nobody defined is no effect: the document is refused.
    let mut unknown = base.clone();
    unknown["effects"] = json!([{"id": "x", "kind": "hologram"}]);
    assert!(
        Renderer::default()
            .render(&unknown.to_string(), width, height, 0., true)
            .is_err()
    );
}

#[test]
fn a_tone_a_fog_and_a_sky_are_drawn_by_their_formula() {
    // As `web/examples/render-contract/finishes.mjs` holds the page to them,
    // from the light and the depth of the scene that has none.
    let doc: Value = serde_json::from_str(SCENES).unwrap();
    let (width, height) = size(&doc);
    let transfer = |v: f64| {
        if v <= 0.003_130_8 {
            12.92 * v
        } else {
            1.055 * v.min(1.).powf(1. / 2.4) - 0.055
        }
    };
    let (haze, sky, empty) = (
        [0.25, 0.4, 0.6],
        [0.1, 0.2, 0.5],
        [0.005182, 0.009134, 0.020289],
    );
    let mix = |a: f64, b: f64, share: f64| a + (b - a) * share;
    let smooth = |depth: f64| {
        let t = ((depth - 3.) / 6.).clamp(0., 1.);
        t * t * (3. - 2. * t)
    };
    for name in ["exposure", "reinhard", "fog", "fog-dense", "sky"] {
        let finishes = doc["finishes"].as_array().unwrap();
        let scene = &finishes.iter().find(|f| f["name"] == name).unwrap()["scene"];
        let mut bare = scene.clone();
        bare.as_object_mut().unwrap().remove("environment");
        let plain = trace(&bare, width, height);
        let mut renderer = Renderer::default();
        renderer
            .render(&scene.to_string(), width, height, 0., true)
            .unwrap();
        let (mut surfaces, mut skies) = (0, 0);
        for (index, shown) in renderer.shown().iter().enumerate() {
            let (x, y) = (index as u32 % width, index as u32 / width);
            if x == 0 || y == 0 || x + 1 == width || y + 1 == height {
                continue;
            }
            // A pixel of two surfaces is at two distances.
            let id = plain.ids[index];
            let around = [1, width as usize].map(|step| [index - step, index + step]);
            if around.iter().flatten().any(|&i| plain.ids[i] != id) {
                continue;
            }
            let depth = f64::from(plain.depth[index]);
            for (k, shown) in shown.iter().enumerate() {
                let light = f64::from(plain.color[index][k]);
                assert!(id > 0 || (light - empty[k]).abs() < 1e-6);
                let told = match name {
                    "exposure" => 2. * light,
                    "reinhard" => 3. * light / (1. + 3. * light),
                    "sky" if id == 0 => sky[k],
                    "fog" if id > 0 => mix(light, haze[k], smooth(depth)),
                    "fog-dense" if id > 0 => {
                        mix(light, haze[k], 1. - (-(0.14 * depth).powi(2)).exp())
                    }
                    _ => light,
                };
                let told = transfer(told);
                assert!(
                    (shown - told).abs() < 0.002,
                    "{name} at {x},{y}: {shown} for {told}"
                );
            }
            *if id > 0 { &mut surfaces } else { &mut skies } += 1;
        }
        assert!(
            surfaces > 600 && skies > 400,
            "{name}: {surfaces} and {skies}"
        );
    }
}

#[test]
fn the_bytes_of_a_picture_are_what_is_shown() {
    let doc: Value = serde_json::from_str(SCENES).unwrap();
    let (width, height) = size(&doc);
    let mut held = 0;
    for finish in doc["finishes"].as_array().unwrap() {
        if finish["scene"].get("environment").is_none() {
            continue;
        }
        let (name, source) = (&finish["name"], finish["scene"].to_string());
        let mut renderer = Renderer::default();
        let mut colour = ColorRenderer::default();
        for samples in [1, 4] {
            let bytes = renderer
                .render_with_samples(&source, width, height, 0., true, samples)
                .unwrap();
            for (seen, shown) in bytes.as_chunks::<4>().0.iter().zip(renderer.shown()) {
                let far = (0..3).map(|k| (f64::from(seen[k]) - 255. * shown[k]).abs());
                assert!(
                    far.fold(0., f64::max) < 0.51,
                    "{name}: {seen:?} for {shown:?}"
                );
            }
            // The path that keeps no history draws the same.
            let same = colour.render_with_samples(&source, width, height, samples);
            assert!(same.unwrap() == bytes, "{name}, {samples} samples");
        }
        held += 1;
    }
    assert!(held >= 10, "{held} scenes");
}

#[test]
fn a_finish_is_drawn_over_the_same_light_and_one_that_does_not_exist_is_refused() {
    let doc: Value = serde_json::from_str(SCENES).unwrap();
    let (width, height) = size(&doc);
    let finishes = doc["finishes"].as_array().unwrap();
    assert!(finishes.len() >= 19);
    for finish in finishes {
        let (name, scene) = (finish["name"].as_str().unwrap(), &finish["scene"]);
        // Nothing is left out of it.
        assert_eq!(unrendered(&scene.to_string()).unwrap(), [""; 0], "{name}");
        let mut without = scene.clone();
        without.as_object_mut().unwrap().remove("post");
        // The light under it is that of the scene without it, exactly.
        let (image, plain) = (trace(scene, width, height), trace(&without, width, height));
        assert_eq!(image.color, plain.color, "{name}");
        assert_eq!(image.depth, plain.depth, "{name}");
        // What is shown is not, but for a finish that asks for nothing, or for what was there before.
        let shown = |scene: &Value| {
            let mut renderer = Renderer::default();
            let source = scene.to_string();
            renderer.render(&source, width, height, 0., true).unwrap()
        };
        let changes = scene.get("post").is_some_and(|post| {
            post["vignette"]["strength"] != 0 && post.get("motionBlur").is_none()
        });
        assert_eq!(shown(scene) != shown(&without), changes, "{name}");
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
