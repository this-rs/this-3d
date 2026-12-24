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
use this_3d_optics::{PreparedStaticAssets, Renderer, StaticAsset};

#[path = "support/assets.rs"]
mod assets;

const SCENES: &str = include_str!("fixtures/same-picture-scenes.json");
const STORED: &str = concat!(
    env!("CARGO_MANIFEST_DIR"),
    "/tests/fixtures/same-picture-tracer.json"
);
/// Places looked at in each pixel, along and across: one of them is its centre.
const PLACES: i64 = 9;
const HALF: i64 = PLACES / 2;

/// A tracer that knows what the asset nodes of the scenes show.
fn tracer(scenes: &Value) -> Renderer {
    let rows = assets::read(scenes);
    let rows: Vec<_> = (rows.iter())
        .map(|(id, sha256, glb)| StaticAsset {
            id,
            sha256: *sha256,
            glb,
        })
        .collect();
    let mut renderer = Renderer::default();
    renderer.set_assets(PreparedStaticAssets::new(&rows).unwrap());
    renderer
}

struct Image {
    ids: Vec<u32>,
    /// Across a flat face it rises evenly from pixel to pixel.
    nearness: Vec<f64>,
    /// In bytes of sRGB.
    colour: Vec<[f64; 3]>,
}
/// The pictures of a scene one after the other, each at its moment, by `rays` a pixel, the last one looked at.
fn draw(
    renderer: &mut Renderer,
    scenes: &[(String, f64)],
    [width, height]: [u32; 2],
    aside: [i64; 2],
    rays: u32,
) -> Image {
    renderer.look_aside(aside.map(|step| step as f64 / PLACES as f64));
    for (k, (scene, time)) in scenes.iter().enumerate() {
        renderer.set_time(*time).unwrap();
        renderer
            .render_with_samples(scene, width, height, 0., k == 0, rays)
            .unwrap_or_else(|error| panic!("{error}"));
        assert!(renderer.unrendered().is_empty(), "nothing is left out");
    }
    let colour = renderer.shown().into_iter().map(|c| c.map(|v| 255. * v));
    let colour = colour.collect();
    let frame = renderer.guides().unwrap();
    let straight = scenes[0].0.contains("\"orthographic\"");
    let nearness = |z: &f32| {
        let z = f64::from(*z);
        if straight { z } else { 1. / z }
    };
    Image {
        ids: frame.ids.clone(),
        nearness: frame.depth.iter().map(nearness).collect(),
        colour,
    }
}

/// The scene without what lets through, if it has any.
fn unveiled(scene: &Value) -> Option<Value> {
    let veil = |m: &&Value| m["alphaMode"] == "blend" || m["opacity"].as_f64().unwrap_or(1.) < 1.;
    let materials = scene["materials"].as_array().unwrap();
    let veils: Vec<_> = materials.iter().filter(veil).map(|m| &m["id"]).collect();
    let mut left = scene.clone();
    let nodes = left["nodes"].as_array_mut().unwrap();
    nodes.retain(|n| !veils.contains(&&n["material"]));
    (!veils.is_empty()).then_some(left)
}

/// The scene with its water and without it, if it has any, before what comes after a picture; and its waves by themselves, whose
/// light is even but where one of them ends before another.
fn drained(scene: &Value) -> Option<[Value; 3]> {
    let mut wet = scene.clone();
    wet.as_object_mut().unwrap().remove("post");
    let mut dry = wet.clone();
    let effects = dry["effects"].as_array_mut()?;
    let all = effects.len();
    effects.retain(|effect| effect["kind"] != "water");
    if effects.len() == all {
        return None;
    }
    let mut waves = wet.clone();
    for node in waves["nodes"].as_array_mut()? {
        node["visible"] = false.into();
    }
    let effects = waves["effects"].as_array_mut()?;
    effects.retain(|effect| effect["kind"] == "water");
    for sea in effects {
        sea["foam"] = 0.into();
    }
    Some([wet, dry, waves])
}

/// The pictures of a frame one after the other, each with its moment, and how many rays a pixel of them has.
fn pictures(frame: &Value) -> (Vec<(String, f64)>, u32) {
    let source = frame["scene"].to_string();
    let time = frame["time"].as_f64().unwrap_or(0.);
    // One of its nodes was somewhere else in the picture before, or in each of those before.
    let steps = match frame.get("before") {
        None => vec![],
        Some(Value::Array(steps)) => steps.clone(),
        Some(step) => vec![step.clone()],
    };
    let mut scenes: Vec<_> = steps
        .iter()
        .map(|before| {
            let mut was = frame["scene"].clone();
            let nodes = was["nodes"].as_array_mut().unwrap();
            let moved = nodes.iter_mut().find(|n| n["id"] == before["id"]).unwrap();
            moved["position"] = before["position"].clone();
            (was.to_string(), before["time"].as_f64().unwrap_or(time))
        })
        .collect();
    scenes.push((source, time));
    (scenes, frame["rays"].as_u64().unwrap_or(1) as u32)
}

/// What the browser is held to for each pixel: the surface, its colour, and what else shows within reach of its centre.
fn told(doc: &Value, frame: &Value, [width, height]: [u32; 2], unit: f64) -> Value {
    let (scenes, rays) = pictures(frame);
    let time = scenes.last().unwrap().1;
    let mut renderer = tracer(doc);
    let steps = || (-HALF..=HALF).flat_map(|dy| (-HALF..=HALF).map(move |dx| [dx, dy]));
    let mut looks = |scenes: &[(String, f64)]| -> Vec<_> {
        steps()
            .map(|aside| draw(&mut renderer, scenes, [width, height], aside, rays))
            .collect()
    };
    let seen = looks(&scenes);
    // What is behind a veil has its edges too.
    let behind = unveiled(&frame["scene"]).map(|scene| looks(&[(scene.to_string(), time)]));
    // So has water, which is made of triangles and is no surface: it ends where it no longer changes anything, and a wave where
    // its light is no longer that of the place beside it.
    let pools = drained(&frame["scene"]);
    let pools = pools.map(|all| all.map(|scene| looks(&[(scene.to_string(), time)])));
    let count = |v: f64| counted(v, unit);
    let [mut ids, mut colour, mut edges, mut wide] = [const { String::new() }; 4];
    for index in 0..(width * height) as usize {
        let place = |[dx, dy]: [i64; 2]| ((dy + HALF) * PLACES + dx + HALF) as usize;
        let at = |step| &seen[place(step)];
        // Where two surfaces meet, or two faces of one: a browser blends them there.
        let edged = |looks: &Vec<Image>| {
            let at = |step| &looks[place(step)];
            let (id, middle) = (at([0, 0]).ids[index], at([0, 0]).nearness[index]);
            let rises = [[1, 0], [0, 1]].map(|step| at(step).nearness[index] - middle);
            steps().any(|[dx, dy]| {
                let flat = middle + rises[0] * dx as f64 + rises[1] * dy as f64;
                let look = at([dx, dy]);
                look.ids[index] != id || id > 0 && (look.nearness[index] / flat - 1.).abs() > 6e-4
            })
        };
        let shore = |[with, without, waves]: &[Vec<Image>; 3]| {
            let far = |(a, i): (&Vec<Image>, _), (b, j): (&Vec<Image>, _), most: f64| {
                let [a, b] = [(a, i), (b, j)].map(|(looks, step)| looks[place(step)].colour[index]);
                (0..3).any(|k| (a[k] - b[k]).abs() > most)
            };
            let wet = |step| far((with, step), (without, step), 1.);
            let ends = |[dx, dy]: [i64; 2]| {
                [[dx + 1, dy], [dx, dy + 1]]
                    .into_iter()
                    .filter(|[x, y]| *x <= HALF && *y <= HALF)
                    .any(|next| far((waves, [dx, dy]), (waves, next), 6.))
            };
            let ends = steps().any(|step| wet(step) != wet([0, 0]) || wet(step) && ends(step));
            [wet([0, 0]), ends]
        };
        let [wet, ends] = pools.as_ref().map_or([false; 2], shore);
        let edge = edged(&seen) || behind.as_ref().is_some_and(edged) || ends;
        let reach = if edge || frame["slack"] == 0.5 {
            HALF
        } else if wet {
            // A texel ends under light that is another one a little further.
            2
        } else {
            1
        };
        let here = at([0, 0]).colour[index];
        let (mut low, mut high) = (here, here);
        for step in steps().filter(|step| step.iter().all(|k| k.abs() <= reach)) {
            let seen = at(step).colour[index];
            for k in 0..3 {
                (low[k], high[k]) = (low[k].min(seen[k]), high[k].max(seen[k]));
            }
        }
        ids += &format!("{:02x}", at([0, 0]).ids[index]);
        for v in here {
            colour += &format!("{:03x}", count(v));
        }
        if edge {
            edges += &format!("{index:03x}");
        }
        if (0..3).any(|k| high[k] - low[k] > 1.) {
            wide += &format!("{index:03x}");
            for k in 0..3 {
                wide += &format!("{:03x}{:03x}", count(low[k]), count(high[k]));
            }
        }
    }
    json!({"name": frame["name"], "ids": ids, "colour": colour, "edges": edges, "wide": wide})
}
/// A colour in steps of `unit`.
fn counted(v: f64, unit: f64) -> u32 {
    (v / unit).round().max(0.) as u32
}
fn same_colour(name: &Value, now: &[u32], then: &Value) {
    let then = numbers(then);
    assert_eq!(now.len(), then.len());
    let far = now.iter().zip(&then).filter(|(x, y)| x.abs_diff(**y) > 1);
    assert_eq!(far.count(), 0, "{name}: colour");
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
    let frames = doc["frames"].as_array().unwrap();
    let blessed = std::env::var_os("THIS_3D_BLESS").is_some();
    let stored: Value = serde_json::from_str(&std::fs::read_to_string(STORED).unwrap()).unwrap();
    let stored = stored["frames"].as_array().unwrap();
    if !blessed {
        assert_eq!(stored.len(), frames.len());
        // The middle of each pixel first, by itself: what is drawn otherwise is told by that, eighty times as soon.
        for (frame, then) in frames.iter().zip(stored) {
            let name = &frame["name"];
            assert_eq!(*name, then["name"]);
            let (scenes, rays) = pictures(frame);
            let size = [width, height];
            let now = draw(&mut tracer(&doc), &scenes, size, [0, 0], rays);
            let ids: String = now.ids.iter().map(|id| format!("{id:02x}")).collect();
            assert_eq!(ids, then["ids"], "{name}: surfaces");
            let colour = now.colour.iter().flatten().map(|v| counted(*v, unit));
            same_colour(name, &colour.collect::<Vec<_>>(), &then["colour"]);
        }
    }
    let drawn: Vec<Value> = std::thread::scope(|scope| {
        let works: Vec<_> = frames
            .iter()
            .map(|frame| scope.spawn(|| told(&doc, frame, [width, height], unit)))
            .collect();
        works.into_iter().map(|w| w.join().unwrap()).collect()
    });
    if blessed {
        let text = json!({"width": width, "height": height, "unit": unit, "frames": drawn});
        std::fs::write(STORED, text.to_string() + "\n").unwrap();
        return;
    }
    for (now, then) in drawn.iter().zip(stored) {
        assert_eq!(now["ids"], then["ids"], "{}: surfaces", now["name"]);
        same_colour(&now["name"], &numbers(&now["colour"]), &then["colour"]);
        for part in ["edges", "wide"] {
            let [a, b] = [now, then].map(|frame| numbers(&frame[part]).len());
            assert_eq!(a, b, "{}: {part}", now["name"]);
        }
    }
}
