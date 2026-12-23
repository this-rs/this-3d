//! The same document, the same picture: what Three draws in a browser and what
//! this tracer draws, for everything that a document says of a surface.
//!
//! `fixtures/same-picture-scenes.json` is written by
//! `web/examples/same-picture/generate.mjs`. What the tracer draws of them is
//! stored in `fixtures/same-picture-tracer.json`, where real browsers compare
//! it with WebGL (`web/scripts/same-picture-browser.mjs`): the colour at the
//! centre of each pixel and, where a small step to the side shows something
//! else, how far that goes. Rewrite it with
//! `THIS_3D_BLESS=1 cargo test -p this-3d-optics --test same_picture`.
use serde_json::{Value, json};
use this_3d_optics::{Renderer, unrendered};

const SCENES: &str = include_str!("fixtures/same-picture-scenes.json");
const STORED: &str = concat!(
    env!("CARGO_MANIFEST_DIR"),
    "/tests/fixtures/same-picture-tracer.json"
);
/// Pixels of the closer look for each of the picture, one of them at its centre.
const CLOSER: u32 = 9;

struct Image {
    ids: Vec<u32>,
    /// Across a flat face it rises evenly from pixel to pixel.
    nearness: Vec<f64>,
    /// In bytes of sRGB.
    colour: Vec<[f64; 3]>,
}
fn draw(scene: &str, width: u32, height: u32) -> Image {
    let mut renderer = Renderer::default();
    renderer
        .render(scene, width, height, 0., true)
        .unwrap_or_else(|error| panic!("{error}"));
    let frame = renderer.guides().unwrap();
    let shown = |v: f32| {
        let v = f64::from(v).clamp(0., 1.);
        255. * if v <= 0.003_130_8 {
            v * 12.92
        } else {
            1.055 * v.powf(1. / 2.4) - 0.055
        }
    };
    let straight = scene.contains("\"orthographic\"");
    let nearness = |z: &f32| {
        let z = f64::from(*z);
        if straight { z } else { 1. / z }
    };
    Image {
        ids: frame.ids.clone(),
        nearness: frame.depth.iter().map(nearness).collect(),
        colour: frame.color.iter().map(|c| c.map(shown)).collect(),
    }
}

/// What the browser is held to for each pixel: the surface, its colour, and what else shows within reach of its centre.
fn told(frame: &Value, width: u32, height: u32, unit: f64) -> Value {
    let source = frame["scene"].to_string();
    assert_eq!(
        unrendered(&source).unwrap(),
        Vec::<String>::new(),
        "{}: nothing is left out",
        frame["name"]
    );
    let here = draw(&source, width, height);
    let near = draw(&source, width * CLOSER, height * CLOSER);
    let count = |v: f64| (v / unit).round().max(0.) as u32;
    let [mut ids, mut colour, mut edges, mut wide] = [const { String::new() }; 4];
    for y in 0..height {
        for x in 0..width {
            let index = (y * width + x) as usize;
            let at = |dx: i64, dy: i64| {
                let place = |k: u32, d: i64| (i64::from(k * CLOSER + CLOSER / 2) + d) as usize;
                place(y, dy) * (width * CLOSER) as usize + place(x, dx)
            };
            let window = |reach: i64| {
                (-reach..=reach).flat_map(move |dy| (-reach..=reach).map(move |dx| (dx, dy)))
            };
            // Where two surfaces meet, or two faces of one: a browser blends them there.
            let (id, middle) = (near.ids[at(0, 0)], near.nearness[at(0, 0)]);
            let rises = [(1, 0), (0, 1)].map(|(dx, dy)| near.nearness[at(dx, dy)] - middle);
            let edge = window(4).any(|(dx, dy)| {
                let flat = middle + rises[0] * dx as f64 + rises[1] * dy as f64;
                near.ids[at(dx, dy)] != id
                    || id > 0 && (near.nearness[at(dx, dy)] / flat - 1.).abs() > 6e-4
            });
            let reach = if edge || frame["slack"] == 0.5 { 4 } else { 1 };
            let (mut low, mut high) = ([0f64; 3], [0f64; 3]);
            for (dx, dy) in window(reach) {
                for k in 0..3 {
                    let step = near.colour[at(dx, dy)][k] - near.colour[at(0, 0)][k];
                    (low[k], high[k]) = (low[k].min(step), high[k].max(step));
                }
            }
            ids += &format!("{:02x}", here.ids[index]);
            for k in 0..3 {
                colour += &format!("{:03x}", count(here.colour[index][k]));
            }
            if edge {
                edges += &format!("{index:03x}");
            }
            if (0..3).any(|k| high[k] - low[k] > 0.5) {
                wide += &format!("{index:03x}");
                for k in 0..3 {
                    let middle = here.colour[index][k];
                    wide += &format!("{:03x}", count(middle + low[k]));
                    wide += &format!("{:03x}", count((middle + high[k]).min(255.)));
                }
            }
        }
    }
    json!({"name": frame["name"], "ids": ids, "colour": colour, "edges": edges, "wide": wide})
}
/// Numbers of three digits in base 16.
fn numbers(text: &Value) -> Vec<u32> {
    let text = text.as_str().unwrap();
    (0..text.len() / 3)
        .map(|k| u32::from_str_radix(&text[3 * k..3 * k + 3], 16).unwrap())
        .collect()
}

#[test]
fn the_stored_pictures_are_what_the_tracer_draws() {
    let doc: Value = serde_json::from_str(SCENES).unwrap();
    let side = |key: &str| doc[key].as_u64().unwrap() as u32;
    let (width, height, unit) = (side("width"), side("height"), doc["unit"].as_f64().unwrap());
    let drawn: Vec<Value> = std::thread::scope(|scope| {
        let frames = doc["frames"].as_array().unwrap();
        let works: Vec<_> = frames
            .iter()
            .map(|frame| scope.spawn(move || told(frame, width, height, unit)))
            .collect();
        works.into_iter().map(|w| w.join().unwrap()).collect()
    });
    if std::env::var_os("THIS_3D_BLESS").is_some() {
        let text = json!({"width": width, "height": height, "unit": unit, "frames": drawn});
        std::fs::write(STORED, text.to_string() + "\n").unwrap();
        return;
    }
    let stored: Value = serde_json::from_str(&std::fs::read_to_string(STORED).unwrap()).unwrap();
    assert_eq!(stored["frames"].as_array().unwrap().len(), drawn.len());
    for (now, then) in drawn.iter().zip(stored["frames"].as_array().unwrap()) {
        assert_eq!(now["name"], then["name"]);
        assert_eq!(now["ids"], then["ids"], "{}: surfaces", now["name"]);
        let [a, b] = [now, then].map(|frame| numbers(&frame["colour"]));
        assert_eq!(a.len(), b.len());
        let far = a.iter().zip(&b).filter(|(x, y)| x.abs_diff(**y) > 1);
        assert_eq!(far.count(), 0, "{}: colour", now["name"]);
        for part in ["edges", "wide"] {
            let [a, b] = [now, then].map(|frame| numbers(&frame[part]).len());
            assert_eq!(a, b, "{}: {part}", now["name"]);
        }
    }
}
