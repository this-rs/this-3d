//! The shadow of the lamp that casts one, held to its formula at one place after the other: what of its light comes is worked
//! out here by hand. How far the picture that a page draws of the same document is from that of the tracer is told by
//! `same_picture.rs`. Sixty-four places stand for a disc: at some angle an edge has three of them on the wrong side.
use serde_json::{Value, json};
use std::f64::consts::PI;
use this_3d_optics::{Renderer, unrendered};

/// A floor, seen from half a metre above it, under what casts, and a lamp overhead.
fn scene(shadow: &Value, extent: f64, casters: &[Value]) -> Value {
    let mut nodes = vec![
        json!({"id":"a-floor","material":"white","receivesShadow":true,
        "primitive":{"kind":"plane","width":60,"depth":60}}),
    ];
    for (k, caster) in casters.iter().enumerate() {
        let mut node = json!({"id":format!("b-{k}"),"material":"white","castsShadow":true});
        for (key, value) in caster.as_object().unwrap() {
            node[key] = value.clone();
        }
        nodes.push(node);
    }
    json!({"version":"2","materials":[{"id":"white","baseColor":[1,1,1],"roughness":1}],"nodes":nodes,
        "lights":[{"kind":"directional","direction":[0,-1,0],"intensity":2,"castsShadow":true,"shadowExtent":extent,"shadow":shadow}]})
}
/// The light that a place sends.
fn sent(scene: &Value, [x, z]: [f64; 2]) -> f64 {
    let mut scene = scene.clone();
    scene["camera"] = json!({"kind":"orthographic","left":-1e-3,"right":1e-3,"bottom":-1e-3,"top":1e-3,"near":0.01,"far":20,
        "position":[x, 0.5, z],"target":[x, 0, z],"up":[0,0,-1]});
    let mut renderer = Renderer::default();
    renderer.render(&scene.to_string(), 1, 1, 0., true).unwrap();
    f64::from(renderer.guides().unwrap().color[0][1])
}
/// The share of the light of the lamp that comes to it.
fn share(shadow: &Value, extent: f64, casters: &[Value], at: [f64; 2]) -> f64 {
    sent(&scene(shadow, extent, casters), at) / sent(&scene(shadow, extent, &[]), [0., 0.])
}
/// Half a metre each way: sixteen parts of a map of 256 over eight metres.
fn soft() -> Value {
    json!({"softness":16,"mapSize":256})
}
/// What casts on one side of a line through the middle, turned by some degrees, that high.
fn half(turn: f64, high: f64) -> Value {
    let (s, c) = turn.to_radians().sin_cos();
    json!({"position":[-10. * c, high, 10. * s],"rotation":[0, turn, 0],"primitive":{"kind":"box","width":20,"height":0.1,"depth":20}})
}
/// The part of a disc that is past a line, by how far its middle is past that, in halves of its width.
fn past(far: f64) -> f64 {
    let far = far.clamp(-1., 1.);
    1. - (far.acos() - far * (1. - far * far).sqrt()) / PI
}

#[test]
fn a_soft_edge_is_the_part_of_a_disc_that_sees_the_lamp() {
    for turn in [0_f64, 25., 90., 140.] {
        let (s, c) = turn.to_radians().sin_cos();
        for k in -12..=12 {
            let far = f64::from(k) / 10.;
            let at = [0.5 * far * c, -0.5 * far * s];
            let seen = share(&soft(), 4., &[half(turn, 2.)], at);
            let told = past(far);
            assert!(
                (seen - told).abs() <= 0.05,
                "{turn} degrees, {far}: {seen} for {told}"
            );
            if far.abs() > 1. {
                assert!((seen - told).abs() < 1e-6, "{far}: {seen}");
            }
        }
    }
}

#[test]
fn it_is_as_wide_whatever_casts_it_and_whatever_it_falls_on() {
    let near = [half(0., 0.6)];
    for far in [-0.4, -0.1, 0.2, 0.45] {
        let seen = share(&soft(), 4., &near, [far, 0.]);
        assert_eq!(
            seen,
            share(&soft(), 4., &[half(0., 9.)], [far, 0.]),
            "{far}"
        );
        // As many parts of a map twice as fine are half as wide.
        let fine = json!({"softness":16,"mapSize":512});
        let twice = share(&fine, 4., &near, [far / 2., 0.]);
        assert!((seen - twice).abs() < 1e-6, "{far}: {seen}, {twice}");
        // The map of a document that asks for none has 1,024 of them.
        let plain = share(&json!({"softness":4}), 4., &near, [far / 16., 0.]);
        assert!((seen - plain).abs() < 0.05, "{far}: {seen}, {plain}");
    }
    // A floor that leans: it does not shade itself, and what casts on it does so from straight above. It is seen from above too.
    let leans = |casters: &[Value]| {
        let mut scene = scene(&soft(), 4., casters);
        scene["materials"][0]["doubleSided"] = json!(true);
        scene["nodes"][0]["rotation"] = json!([0, 0, 60]);
        scene["nodes"][0]["castsShadow"] = json!(true);
        scene
    };
    let (leaning, bare) = (leans(&[half(0., 5.)]), leans(&[]));
    let lit = |scene: &Value, x: f64| {
        let mut scene = scene.clone();
        let high = 3_f64.sqrt() * x;
        scene["camera"] = json!({"kind":"orthographic","left":-1e-3,"right":1e-3,"bottom":-1e-3,"top":1e-3,"near":0.01,"far":20,
            "position":[x, high + 0.5, 0],"target":[x, high, 0],"up":[0,0,-1]});
        let mut renderer = Renderer::default();
        renderer.render(&scene.to_string(), 1, 1, 0., true).unwrap();
        f64::from(renderer.guides().unwrap().color[0][1])
    };
    let whole = lit(&bare, 0.7);
    assert!(whole > 0.1);
    for far in [-1.2_f64, -0.5, 0., 0.3, 0.8, 1.2] {
        assert!((lit(&bare, 0.5 * far) - whole).abs() < 1e-6, "{far}");
        let seen = lit(&leaning, 0.5 * far) / whole;
        assert!((seen - past(far)).abs() <= 0.05, "{far}: {seen}");
    }
}

#[test]
fn what_is_thinner_than_the_edge_is_not_lost() {
    // Things that stand about, so many that they are looked for under a tree.
    let about = (0..80).map(|k| {
        let (s, c) = (f64::from(k) * 0.4).sin_cos();
        json!({"position":[2.5 * c, 1. + 0.1 * f64::from(k), 2.5 * s],"primitive":{"kind":"sphere","radius":0.1}})
    });
    let about: Vec<_> = about.collect();
    assert_eq!(share(&soft(), 4., &about, [0., 0.]), 1.);
    // A bar a tenth of a metre wide, across the disc three tenths from its middle: it hides a strip of it, and no ray from the
    // middle meets it.
    for turn in [0_f64, 33., 71.] {
        let (s, c) = turn.to_radians().sin_cos();
        let bar = json!({"position":[0.3 * c, 1.5, -0.3 * s],"rotation":[0,turn,0],"primitive":{"kind":"box","width":0.1,"height":0.1,"depth":4}});
        let seen = share(&soft(), 4., &[&about[..], &[bar]].concat(), [0., 0.]);
        let told = 1. - (past(0.7) - past(0.5));
        assert!(
            (seen - told).abs() < 0.04,
            "{turn} degrees: {seen} for {told}"
        );
    }
}

#[test]
fn there_are_shadows_in_the_square_of_the_lamp_and_as_far_along_its_light() {
    let roof = |high: f64| json!({"position":[0, high, 0],"primitive":{"kind":"box","width":50,"height":0.1,"depth":50}});
    for shadow in [json!({}), soft()] {
        let wide = if shadow == soft() {
            2. * 16. / 256.
        } else {
            0.
        };
        let seen = |high: f64, at: [f64; 2]| share(&shadow, 1., &[roof(high)], at);
        // Up to fourteen metres high: four times half of its side, and ten.
        assert_eq!(seen(1., [0., 0.]), 0.);
        assert_eq!(seen(13.8, [0.5, -0.5]), 0.);
        assert_eq!(seen(14.2, [0., 0.]), 1.);
        for at in [[1.2, 0.], [-1.2, 0.3], [0.4, 1.2], [0.4, -1.2]] {
            assert_eq!(seen(1., at), 1., "{at:?}");
        }
        assert_eq!(seen(1., [0.99 - wide, wide - 0.99]), 0.);
    }
    // Half of a disc is out of it there.
    let half = share(&soft(), 1., &[roof(1.)], [1., 0.]);
    assert!((half - 0.5).abs() < 0.03, "{half}");
}

#[test]
fn a_lamp_whose_light_clear_bodies_gather_has_a_sharp_edge_and_says_so() {
    let gathers = json!({"softness":16,"mapSize":256,"caustics":true});
    let source = scene(&gathers, 4., &[half(0., 2.)]);
    assert_eq!(
        unrendered(&source.to_string()).unwrap(),
        ["lights[0].shadow.softness: accepted by the format, not rendered by this path"]
    );
    let soft = scene(&soft(), 4., &[half(0., 2.)]);
    assert_eq!(unrendered(&soft.to_string()).unwrap(), [""; 0]);
    assert_eq!(share(&gathers, 4., &[half(0., 2.)], [0.1, 0.]), 1.);
    assert_eq!(share(&gathers, 4., &[half(0., 2.)], [-0.1, 0.]), 0.);
}

#[test]
fn a_face_that_looks_away_from_the_lamp_is_not_in_the_shade_of_what_shows_its_outside_alone() {
    // A wall that leans a little over who looks at it, shaded as if it leaned back, and the roof that comes down behind it.
    let away = [0., 0.3, 0.954];
    let normals = [[away; 4], [[0., 0.78, -0.62]; 4]].concat().concat();
    let sent = |shadow: Value, both: bool, casts: bool, more: &[Value]| {
        let wedge = json!({"mesh":{"positions":[-1,-1,-0.1, 1,-1,-0.1, 1,1,0.1, -1,1,0.1, -1,1,0.1, 1,1,0.1, 1,0.6,-0.4, -1,0.6,-0.4],
            "indices":[0,1,2, 0,2,3, 4,5,6, 4,6,7],"normals":normals}, "receivesShadow":true, "castsShadow":casts});
        let mut scene = scene(&shadow, 4., &[&[wedge], more].concat());
        scene["materials"][0]["doubleSided"] = json!(both);
        scene["nodes"].as_array_mut().unwrap().remove(0);
        scene["camera"] = json!({"kind":"orthographic","left":-1e-3,"right":1e-3,"bottom":-1e-3,"top":1e-3,"near":0.01,"far":20,
            "position":[0, 0, 5],"target":[0, 0, 0]});
        let mut renderer = Renderer::default();
        renderer.render(&scene.to_string(), 1, 1, 0., true).unwrap();
        f64::from(renderer.guides().unwrap().color[0][1])
    };
    // An edge that is narrower than the roof is far.
    for shadow in [json!({}), json!({"softness":1,"mapSize":1024})] {
        let lit = sent(shadow.clone(), false, false, &[]);
        assert!(lit > 0.1);
        assert_eq!(sent(shadow.clone(), false, true, &[]), lit);
        // From within it is met where both of its sides are there; and what else stands above shades it all the same.
        assert_eq!(sent(shadow.clone(), true, true, &[]), 0.);
        assert_eq!(
            sent(shadow, false, true, &[half(0., 3.), half(180., 3.)]),
            0.
        );
    }
}
