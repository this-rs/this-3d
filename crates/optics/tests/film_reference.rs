//! The film of the tray recipe as the tracer sees it: the simulated thickness
//! as a closed liquid volume over a bed that glows and under a ceiling that
//! glows another colour, at three incidences.
//!
//! `fixtures/film-reference-scenes.json` is written by
//! `web/examples/film-optics/generate.mjs` from the field the recipe
//! simulated. The tracer's image of those scenes is stored in
//! `fixtures/film-reference-tracer.json`, where a real browser compares its
//! silhouette and depth with what WebGL draws
//! (`web/scripts/film-optics-browser.cjs`) and a Node test compares its colour
//! with the closed form of `@this-rs/3d/film-scene`
//! (`web/test/film-scene.test.mjs`). Rewrite it with
//! `THIS_3D_BLESS=1 cargo test -p this-3d-optics --test film_reference`.
//!
//! The closed form below is worked out here, from Snell, Fresnel and
//! Beer-Lambert, not read from a renderer or from the JavaScript helper.
use serde_json::{Value, json};
use this_3d_optics::Renderer;

const SCENES: &str = include_str!("fixtures/film-reference-scenes.json");
const STORED: &str = concat!(
    env!("CARGO_MANIFEST_DIR"),
    "/tests/fixtures/film-reference-tracer.json"
);
const FILM: u32 = 3;
const BED: u32 = 1;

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

fn document() -> (Value, u32, u32) {
    let doc: Value = serde_json::from_str(SCENES).unwrap();
    let (width, height) = (
        doc["width"].as_u64().unwrap() as u32,
        doc["height"].as_u64().unwrap() as u32,
    );
    (doc, width, height)
}

fn triple(value: &Value) -> [f64; 3] {
    [0, 1, 2].map(|k| value[k].as_f64().unwrap())
}

/// Reflectance of one face for unpolarised light and the cosine of the
/// refracted angle, from air into an index `n`.
fn interface(cos_i: f64, n: f64) -> (f64, f64) {
    let sin_t = (1. - cos_i * cos_i).sqrt() / n;
    let cos_t = (1. - sin_t * sin_t).sqrt();
    let rs = (cos_i - n * cos_t) / (cos_i + n * cos_t);
    let rp = (n * cos_i - cos_t) / (n * cos_i + cos_t);
    ((rs * rs + rp * rp) / 2., cos_t)
}

/// The liquid, and the two lights it stands between.
#[derive(Clone, Copy)]
struct Setting {
    n: f64,
    left: [f64; 3],
    distance: f64,
    bed: [f64; 3],
    ceiling: [f64; 3],
}

fn setting(doc: &Value) -> Setting {
    let liquid = &doc["liquid"];
    Setting {
        n: liquid["ior"].as_f64().unwrap(),
        left: triple(&liquid["attenuationColor"]),
        distance: liquid["attenuationDistance"].as_f64().unwrap(),
        bed: triple(&doc["bed"]),
        ceiling: triple(&doc["ceiling"]),
    }
}

/// What a flat film sends to the eye: the ceiling reflected and the bed seen
/// through, with `inner` round trips inside the film counted (`None`: all).
fn film_colour(thickness: f64, degrees: f64, s: Setting, inner: Option<i32>) -> [f64; 3] {
    let (r, cos_t) = interface(degrees.to_radians().cos(), s.n);
    let chord = thickness / cos_t;
    [0, 1, 2].map(|k| {
        let a = s.left[k].powf(chord / s.distance);
        let round_trip = r * r * a * a;
        // Sum of round_trip^j for j = 0 .. terms - 1.
        let sum = |terms: Option<i32>| match terms {
            None => 1. / (1. - round_trip),
            Some(terms) => (1. - round_trip.powi(terms)) / (1. - round_trip),
        };
        let through = (1. - r) * (1. - r) * a * sum(inner);
        let back = r + r * (1. - r) * (1. - r) * a * a * sum(inner.map(|terms| terms - 1));
        back * s.ceiling[k] + through * s.bed[k]
    })
}

#[test]
fn the_stored_image_of_the_film_is_what_the_tracer_draws() {
    let (doc, width, height) = document();
    let (depth_unit, colour_unit) = (
        doc["depthUnit"].as_f64().unwrap(),
        doc["colourUnit"].as_f64().unwrap(),
    );
    let frames: Vec<Value> = doc["frames"]
        .as_array()
        .unwrap()
        .iter()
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
    // The comparison is not vacuous: another incidence is another image.
    assert!(differing(&frames[0], &frames[1], "colour") > 2000);
    assert!(differing(&frames[0], &frames[1], "depth") > 2000);
}

#[test]
fn each_probe_reads_fresnel_snell_and_beer_lambert_in_closed_form() {
    let (doc, width, height) = document();
    let s = setting(&doc);
    let mut seen = vec![];
    for frame in doc["frames"].as_array().unwrap() {
        let degrees = frame["incidence"].as_f64().unwrap();
        let image = trace(&frame["scene"], width, height);
        for probe in frame["probes"].as_array().unwrap() {
            let (x, y) = (
                probe["pixel"][0].as_u64().unwrap() as u32,
                probe["pixel"][1].as_u64().unwrap() as u32,
            );
            let at = (y * width + x) as usize;
            let what = format!("{} at {degrees} degrees", probe["name"]);
            let thickness = probe["thickness"].as_f64().unwrap();
            // The pixel sees the top of the film where the probe is.
            assert_eq!(image.ids[at], FILM, "{what}");
            let depth = f64::from(image.depth[at]);
            assert!(
                (depth - probe["depth"].as_f64().unwrap()).abs() < 2e-6,
                "{what}: depth {depth}"
            );
            // What the tracer follows: three crossings towards the bed, two returns to the ceiling.
            let followed = film_colour(thickness, degrees, s, Some(3));
            let all = film_colour(thickness, degrees, s, None);
            let stored = triple(&probe["colour"]);
            for k in 0..3 {
                let drawn = f64::from(image.color[at][k]);
                // The tracer starts each ray 1e-8 m off the face it leaves: a hundred-thousandth of
                // a millimetre of chord, which the absorption of this dye turns into 1e-5 of colour.
                assert!(
                    (drawn - followed[k]).abs() < 1.5e-5,
                    "{what}, channel {k}: {drawn} against {}",
                    followed[k]
                );
                // The bounces it does not follow are worth less than this.
                assert!((followed[k] - all[k]).abs() < 1.5e-4, "{what}: truncation");
                // And the JavaScript helper, which wrote `colour`, agrees with the form worked out here.
                assert!((stored[k] - all[k]).abs() < 1e-12, "{what}: helper");
            }
            seen.push((degrees, thickness, image.color[at]));
        }
    }
    assert_eq!(seen.len(), 9);
    // Thickness is seen: where the coupon drank a millimetre the film is clearer, at every incidence.
    for group in seen.chunks(3) {
        let (coupon, upstream, downstream) = (group[0], group[1], group[2]);
        assert!((coupon.1 - 1e-3).abs() < 1e-12 && (upstream.1 - 2e-3).abs() < 1e-12);
        assert!(coupon.2[0] > upstream.2[0] + 0.15, "{:?}", group);
        assert_eq!(
            upstream.2, downstream.2,
            "the same thickness reads the same colour"
        );
    }
    // Incidence is seen: at 75 degrees a fifth of the ceiling comes back, at 0 degrees a fiftieth.
    // ((n - 1) / (n + 1))² at normal incidence.
    assert!((interface(1., s.n).0 - (0.333f64 / 2.333).powi(2)).abs() < 1e-15);
    assert!((interface(1., s.n).0 - 0.020_373).abs() < 1e-6);
    assert!((interface(75f64.to_radians().cos(), s.n).0 - 0.212_38).abs() < 1e-5);
}

#[test]
fn each_effect_is_seen_separately() {
    let (doc, width, height) = document();
    let Setting {
        n,
        left,
        distance,
        bed,
        ceiling,
    } = setting(&doc);
    let frame = &doc["frames"][1];
    let degrees = frame["incidence"].as_f64().unwrap();
    assert_eq!(degrees, 50.);
    let probe = &frame["probes"][1];
    let thickness = probe["thickness"].as_f64().unwrap();
    let at = (probe["pixel"][1].as_u64().unwrap() as u32 * width
        + probe["pixel"][0].as_u64().unwrap() as u32) as usize;
    let drawn = |scene: &Value| {
        let image = trace(scene, width, height);
        (image.ids[at], image.color[at].map(f64::from))
    };
    let close =
        |a: [f64; 3], b: [f64; 3], tolerance: f64| (0..3).all(|k| (a[k] - b[k]).abs() < tolerance);
    let reference = drawn(&frame["scene"]).1;

    // No film: the pixel is the bed, exactly.
    let mut bare = frame["scene"].clone();
    bare["nodes"].as_array_mut().unwrap().pop();
    assert_eq!(drawn(&bare), (BED, bed));

    // Index 1: nothing is reflected and the ray goes straight, along a longer chord.
    let mut straight = frame["scene"].clone();
    straight["materials"][2]["ior"] = json!(1);
    let chord = thickness / degrees.to_radians().cos();
    let expected = [0, 1, 2].map(|k| bed[k] * left[k].powf(chord / distance));
    let seen = drawn(&straight).1;
    assert!(close(seen, expected, 2e-6), "{seen:?} against {expected:?}");
    assert!(
        !close(seen, reference, 0.02),
        "refraction changes the image"
    );

    // No absorption: what is left is Fresnel alone, (1 - R) / (1 + R) of the bed and the rest of the ceiling.
    let mut clear = frame["scene"].clone();
    clear["materials"][2]["attenuationDistance"] = json!(1e6);
    let r = interface(degrees.to_radians().cos(), n).0;
    let through = (1. - r) / (1. + r);
    let expected = [0, 1, 2].map(|k| through * bed[k] + (1. - through) * ceiling[k]);
    let seen = drawn(&clear).1;
    assert!(close(seen, expected, 2e-5), "{seen:?} against {expected:?}");
    assert!(!close(seen, reference, 0.1), "absorption changes the image");

    // A dark ceiling: only the bed seen through is left.
    let mut dark = frame["scene"].clone();
    dark["materials"][1]["emissiveIntensity"] = json!(0);
    let expected = film_colour(
        thickness,
        degrees,
        Setting {
            ceiling: [0.; 3],
            ..setting(&doc)
        },
        Some(3),
    );
    let seen = drawn(&dark).1;
    assert!(close(seen, expected, 2e-6), "{seen:?} against {expected:?}");
    assert!(
        !close(seen, reference, 0.01),
        "the reflection changes the image"
    );

    // A wrong closed form is told apart: a straight chord with the true Fresnel term misses by far more than the tolerance.
    let (r, _) = interface(degrees.to_radians().cos(), n);
    let wrong = [0, 1, 2]
        .map(|k| r * ceiling[k] + (1. - r) * (1. - r) * bed[k] * left[k].powf(chord / distance));
    assert!(
        !close(reference, wrong, 0.02),
        "{reference:?} against {wrong:?}"
    );
}
