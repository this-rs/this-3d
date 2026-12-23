//! A liquid as the tracer draws it where a flat film does not say it all: a
//! surface with ripples, rough faces, and the light of a lamp that a film
//! gathers on a floor.
//!
//! `fixtures/liquid-light-scenes.json` is written by
//! `web/examples/liquid-light/generate.mjs`, with what the laws of light say
//! of the frames (`laws.mjs`): the sum over the facets of a rough face, the
//! map of the rays of a wave. The tracer's image is stored in
//! `fixtures/liquid-light-tracer.json`, where real browsers compare it with
//! what WebGL draws (`web/scripts/liquid-light-browser.mjs`). Rewrite it with
//! `THIS_3D_BLESS=1 cargo test -p this-3d-optics --test liquid_light`.
use serde_json::{Value, json};
use this_3d_optics::{Renderer, unrendered};

const SCENES: &str = include_str!("fixtures/liquid-light-scenes.json");
const STORED: &str = concat!(
    env!("CARGO_MANIFEST_DIR"),
    "/tests/fixtures/liquid-light-tracer.json"
);

/// The frames, with the films where they are named.
fn document() -> Value {
    let mut doc: Value = serde_json::from_str(SCENES).unwrap();
    let meshes = doc["meshes"].take();
    for frame in doc["frames"].as_array_mut().unwrap() {
        for node in frame["scene"]["nodes"].as_array_mut().unwrap() {
            if let Some(name) = node["mesh"].as_str().map(str::to_owned) {
                node["mesh"] = meshes[name].clone();
            }
        }
    }
    doc
}
struct Image {
    ids: Vec<u32>,
    colour: Vec<[f64; 3]>,
}
fn draw(scene: &Value, width: u32, height: u32, facets: u32) -> Image {
    let mut renderer = Renderer::default();
    renderer.set_facets(facets).unwrap();
    renderer
        .render(&scene.to_string(), width, height, 0., true)
        .unwrap_or_else(|error| panic!("{error}"));
    let frame = renderer.guides().unwrap();
    Image {
        ids: frame.ids.clone(),
        colour: frame.color.iter().map(|c| c.map(f64::from)).collect(),
    }
}
fn frame<'a>(doc: &'a Value, name: &str) -> &'a Value {
    let frames = doc["frames"].as_array().unwrap();
    frames.iter().find(|f| f["name"] == name).unwrap()
}
fn size(frame: &Value) -> (u32, u32) {
    let side = |key: &str| frame[key].as_u64().unwrap() as u32;
    (side("width"), side("height"))
}
fn triple(value: &Value) -> [f64; 3] {
    [0, 1, 2].map(|k| value[k].as_f64().unwrap())
}

/// Whole numbers as text, `digits` in base 16 for each.
fn packed(numbers: impl Iterator<Item = u32>, digits: usize) -> String {
    let most = 16u32.pow(digits as u32) - 1;
    numbers
        .map(|n| format!("{:0digits$x}", n.min(most)))
        .collect()
}
fn unpacked(text: &Value, digits: usize) -> Vec<u32> {
    let text = text.as_str().unwrap();
    (0..text.len() / digits)
        .map(|k| u32::from_str_radix(&text[k * digits..(k + 1) * digits], 16).unwrap())
        .collect()
}

#[test]
fn the_stored_image_of_the_liquid_is_what_the_tracer_draws() {
    let doc = document();
    let unit = doc["colourUnit"].as_f64().unwrap();
    let drawn: Vec<Value> = doc["frames"]
        .as_array()
        .unwrap()
        .iter()
        .map(|frame| {
            let (width, height) = size(frame);
            let image = draw(&frame["scene"], width, height, 16);
            assert_eq!(
                unrendered(&frame["scene"].to_string()).unwrap(),
                Vec::<String>::new(),
                "{}: nothing is left out",
                frame["name"]
            );
            let colour = image.colour.iter().flatten().map(|c| (c / unit).round() as u32);
            json!({"name": frame["name"], "ids": packed(image.ids.iter().copied(), 2), "colour": packed(colour, 4)})
        })
        .collect();
    if std::env::var_os("THIS_3D_BLESS").is_some() {
        let text = json!({"colourUnit": unit, "facets": 16, "frames": drawn}).to_string();
        std::fs::write(STORED, text + "\n").unwrap();
        return;
    }
    let stored: Value = serde_json::from_str(&std::fs::read_to_string(STORED).unwrap()).unwrap();
    assert_eq!(stored["frames"].as_array().unwrap().len(), drawn.len());
    for (now, then) in drawn.iter().zip(stored["frames"].as_array().unwrap()) {
        assert_eq!(now["name"], then["name"]);
        assert_eq!(now["ids"], then["ids"], "{}", now["name"]);
        let [a, b] = [now, then].map(|frame| unpacked(&frame["colour"], 4));
        assert_eq!(a.len(), b.len());
        let far = a.iter().zip(&b).filter(|(x, y)| x.abs_diff(**y) > 1);
        assert_eq!(far.count(), 0, "{}: colour", now["name"]);
    }
}

#[test]
fn a_rough_face_blurs_what_is_under_it_as_the_sum_over_its_facets_says() {
    let doc = document();
    // The most that the mean of a column, and a pixel by itself, stray from the law.
    let stray = |frame: &Value, scene: &Value, facets: u32| {
        let (width, height) = size(frame);
        let image = draw(scene, width, height, facets);
        let (mut mean, mut pixel) = (0f64, 0f64);
        for (x, told) in frame["columns"].as_array().unwrap().iter().enumerate() {
            let told = triple(told);
            for (k, told) in told.into_iter().enumerate() {
                let of = |y: u32| image.colour[(y * width) as usize + x][k];
                let sum: f64 = (0..height).map(of).sum();
                mean = mean.max((sum / f64::from(height) - told).abs());
                pixel = (0..height)
                    .map(|y| (of(y) - told).abs())
                    .fold(pixel, f64::max);
            }
        }
        (mean, pixel)
    };
    for name in ["rough-rests-0", "rough-rests-50", "finer-rests-50"] {
        let frame = frame(&doc, name);
        let (mean, pixel) = stray(frame, &frame["scene"], 16);
        assert!(mean < 0.02 && pixel < 0.1, "{name}: {mean} {pixel}");
        // The measure sees the facets: under a smooth face the edge is clean.
        let mut smooth = frame["scene"].clone();
        smooth["materials"][3]["roughness"] = json!(0);
        assert!(stray(frame, &smooth, 16).0 > 0.05, "{name}");
    }
    // More facets, less grain: a pixel by itself is then as good as the law.
    let frame = frame(&doc, "rough-rests-50");
    let (mean, pixel) = stray(frame, &frame["scene"], 128);
    assert!(mean < 3e-3 && pixel < 0.02, "{mean} {pixel}");
}

#[test]
fn a_rough_film_that_keeps_nothing_is_not_there_in_even_light() {
    // The same light from everywhere, sides included: whatever the facets do with it, as much comes to the eye.
    let doc = document();
    let mut even = frame(&doc, "rough-over-50")["scene"].clone();
    let film = even["nodes"].as_array_mut().unwrap().pop().unwrap();
    even["nodes"] = json!([{"id": "a-all", "primitive": {"kind": "sphere", "radius": 50}, "material": "light"}, film]);
    even["camera"]["far"] = json!(200);
    even["materials"][0]["doubleSided"] = json!(true);
    even["materials"][0]["emissive"] = json!([1, 1, 1]);
    even["materials"][3]["attenuationDistance"] = json!(1e6);
    for roughness in [0.2, 0.5, 0.9] {
        even["materials"][3]["roughness"] = json!(roughness);
        let image = draw(&even, 48, 24, 16);
        let all = || image.colour.iter().map(|c| c[0]);
        let mean = all().sum::<f64>() / all().count() as f64;
        // None is made. What still turns back in the film after a dozen faces is not followed.
        assert!(
            all().all(|c| c < 1. + 1e-6) && mean > 0.995,
            "{roughness}: {mean}"
        );
    }
}

#[test]
fn the_light_a_film_gathers_is_where_the_map_of_its_rays_puts_it() {
    let doc = document();
    for (name, near, mean) in [
        ("gathered-near", 0.01, 0.003),
        ("gathered-far", 0.02, 0.006),
        ("gathered-slant", 0.01, 0.004),
        ("gathered-past", 0.06, 0.012),
        ("gathered-under", 0.01, 0.003),
    ] {
        let frame = frame(&doc, name);
        let (width, height) = size(frame);
        let image = draw(&frame["scene"], width, height, 16);
        let columns = frame["columns"].as_array().unwrap();
        let veil = triple(&frame["veil"]);
        let level: f64 = columns.iter().map(|c| triple(c)[1]).sum::<f64>() / columns.len() as f64;
        let (mut sum, mut count, mut brightest) = (0., 0, 0f64);
        for (x, told) in columns.iter().enumerate() {
            let told = triple(told);
            brightest = brightest.max(told[1] / level);
            // At a fold the light is without bound, and a pixel sees one place of it.
            if told[1] > 3. * level {
                continue;
            }
            for y in 0..height {
                for k in 0..3 {
                    let off =
                        (image.colour[(y * width) as usize + x][k] / veil[k] / told[k] - 1.).abs();
                    assert!(off < near, "{name}, column {x}, channel {k}: {off}");
                    (sum, count) = (sum + off, count + 1);
                }
            }
        }
        assert!(
            sum / f64::from(count) < mean,
            "{name}: {}",
            sum / f64::from(count)
        );
        assert!(brightest > 1.02, "{name} gathers light: {brightest}");
        // Without it, the same film lets the light straight through: no place is brighter than under the thinnest of it.
        let mut straight = frame["scene"].clone();
        straight["lights"][0]["shadow"]["caustics"] = json!(false);
        let image = draw(&straight, width, height, 16);
        let row = |x: usize| image.colour[x][1] / veil[1];
        let ends = (0..width as usize)
            .map(row)
            .fold((f64::INFINITY, 0f64), |(a, b), v| (a.min(v), b.max(v)));
        assert!(ends.1 / ends.0 < 1.25, "{name}: {ends:?}");
    }
}

#[test]
fn a_ball_of_glass_moves_the_light_of_a_floor_and_takes_only_what_its_faces_send_back() {
    // The floor from under the ball: what falls inside its shadow is all bent, and nothing is lost on the way but at two faces.
    let (radius, n, half) = (0.1, 1.5f64, 0.3);
    let scene = |height: f64, caustics: bool, glass: bool| {
        let mut doc = json!({"version": "2",
            "camera": {"kind": "orthographic", "position": [0, 0.04, 0], "target": [0, 0, 0], "up": [0, 0, 1], "near": 0.001, "far": 1, "left": -half, "right": half, "bottom": -half, "top": half},
            "lights": [{"kind": "directional", "direction": [0, -1, 0], "intensity": std::f64::consts::PI, "castsShadow": true, "shadowExtent": 1, "shadow": {"caustics": caustics}}],
            "materials": [{"id": "sand", "baseColor": [1, 1, 1], "roughness": 1, "ior": 1}, {"id": "glass", "baseColor": [1, 1, 1], "roughness": 0, "transmission": 1, "ior": n}],
            "nodes": [{"id": "a-sand", "position": [0, -0.01, 0], "primitive": {"kind": "box", "width": 4, "height": 0.02, "depth": 4}, "material": "sand", "receivesShadow": true},
                {"id": "b-ball", "position": [0, height, 0], "primitive": {"kind": "sphere", "radius": radius}, "material": "glass", "castsShadow": true}]});
        if !glass {
            doc["nodes"].as_array_mut().unwrap().pop();
        }
        doc
    };
    let within = 0.29;
    // The light on a disc of the floor about the foot of the ball.
    let sum = |doc: &Value, side: u32| -> (f64, f64) {
        let image = draw(doc, side, side, 16);
        let step = 2. * half / f64::from(side);
        let place = |k: usize| step * (k as f64 + 0.5) - half;
        let mut found = (0., 0f64);
        for (k, colour) in image.colour.iter().enumerate() {
            let (x, z) = (place(k % side as usize), place(k / side as usize));
            if x.hypot(z) < within {
                found = (found.0 + colour[0] * step * step, found.1.max(colour[0]));
            }
        }
        found
    };
    let disc = |r: f64| std::f64::consts::PI * r * r;
    let (bare, even) = sum(&scene(0.3, true, false), 200);
    assert!((bare / disc(within) - 1.).abs() < 1e-3 && (even - 1.).abs() < 1e-6);
    // Ring by ring, in radii of the ball: where the light that comes at `b` from the axis lands, and what two faces leave of it.
    let steps = 100_000;
    let bent: f64 = (0..steps)
        .map(|k| {
            let b = (f64::from(k) + 0.5) / f64::from(steps);
            let (near, far) = ((1. - b * b).sqrt(), (1. - b * b / n / n).sqrt());
            let (s, p) = (
                (near - n * far) / (near + n * far),
                (n * near - far) / (n * near + far),
            );
            let (inside, turned) = ((b / n).asin(), 2. * (b.asin() - (b / n).asin()));
            // It leaves the ball at that angle from its foot, on the other side for the light near the axis.
            let foot = 2. * inside - b.asin();
            let lands = (-foot.sin() + (3. - foot.cos()) * turned.tan()).abs();
            let seen = turned < std::f64::consts::FRAC_PI_2 && lands * radius < within;
            (1. - 0.5 * (s * s + p * p)).powi(2) * 2. * b / f64::from(steps)
                * f64::from(u8::from(seen))
        })
        .sum();
    // Well behind the focus no place is without bound, and a pixel is as good as what is around it.
    let (light, _) = sum(&scene(0.3, true, true), 200);
    let expected = bare - disc(radius) * (1. - bent);
    assert!(
        bent > 0.7 && (light - expected).abs() < 0.01 * disc(radius),
        "{light} for {expected}, {bent}"
    );
    // At 1.5 radii from the middle of the ball the light near the axis comes together.
    let (_, brightest) = sum(&scene(0.15, true, true), 40);
    assert!(brightest > 5., "{brightest}");
    // Told not to, the ball lets the light straight through: no brighter than the bare floor.
    let (_, flat) = sum(&scene(0.15, false, true), 40);
    assert!(flat < 1. + 1e-6, "{flat}");
}

#[test]
fn what_stands_in_the_light_before_or_behind_the_film_is_dark() {
    // A plate over a level film, then between it and the floor: its shadow ends where Snell's law puts it. The lamp is at 40°.
    let slant = 40f64.to_radians();
    let inside = (slant.sin() / 1.333).asin();
    let scene = |plate: f64| {
        json!({"version": "2",
            "camera": {"kind": "orthographic", "position": [0, 0.02, 0], "target": [0, 0, 0], "up": [0, 0, 1], "near": 0.001, "far": 1, "left": -0.15, "right": 0.15, "bottom": -0.01, "top": 0.01},
            "lights": [{"kind": "directional", "direction": [slant.sin(), -slant.cos(), 0], "intensity": std::f64::consts::PI, "castsShadow": true, "shadowExtent": 1, "shadow": {"caustics": true}}],
            "materials": [{"id": "sand", "baseColor": [1, 1, 1], "roughness": 1, "ior": 1}, {"id": "liquid", "baseColor": [1, 1, 1], "roughness": 0, "transmission": 1, "ior": 1.333}],
            "nodes": [{"id": "a-sand", "position": [0, -0.01, 0], "primitive": {"kind": "box", "width": 4, "height": 0.02, "depth": 4}, "material": "sand", "receivesShadow": true},
                {"id": "b-film", "position": [0, 0.08, 0], "scale": [1, 4, 1], "primitive": {"kind": "box", "width": 0.6, "height": 0.01, "depth": 0.6}, "material": "liquid", "castsShadow": true},
                {"id": "c-plate", "position": [0.5, plate, 0], "primitive": {"kind": "box", "width": 1, "height": 0.01, "depth": 1}, "material": "sand", "castsShadow": true}]})
    };
    // The film is from 6 to 10 cm. The light goes towards +x as it falls: what passes under the near edge of the plate, at x = 0,
    // is the last that is not stopped.
    let straight = |height: f64| height * slant.tan();
    for (plate, edge) in [
        (0.13, straight(0.125 - 0.04) + 0.04 * inside.tan()),
        (0.03, straight(0.025)),
    ] {
        let image = draw(&scene(plate), 300, 20, 16);
        let row: Vec<f64> = (0..300).map(|x| image.colour[10 * 300 + x][1]).collect();
        // The camera's right is −x: dark first, then light.
        let first = row.iter().position(|&c| c > 0.5).unwrap();
        let x = 0.15 - first as f64 / 1000.;
        // What stands over the film is told by the corners of the beams, some 3 mm apart on the floor; what is under it, by each point.
        let blur = if plate > 0.1 { 6 } else { 1 };
        assert!(
            (x - edge).abs() < 3e-3,
            "plate at {plate}: edge at {x} for {edge}"
        );
        assert!(row[..first - blur].iter().all(|&c| c < 1e-9), "{plate}");
        assert!(
            row[first + blur..]
                .iter()
                .all(|&c| (c - row[299]).abs() < 1e-6),
            "{plate}"
        );
    }
}
