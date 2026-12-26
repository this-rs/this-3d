use super::*;
use crate::Renderer;

fn fixture(receiver_x: f64, width: f64, blockers: bool, emitter_count: u32) -> String {
    let extra = if blockers {
        r#",{"id":"blocker","position":[0,0,0.5],"rotation":[0,180,0],"primitive":{"kind":"quad","width":5,"height":5},"material":"dark"}"#
    } else {
        ""
    };
    let second = if emitter_count == 2 {
        r#",{"id":"lamp2","position":[1.25,0,1],"rotation":[0,180,0],"primitive":{"kind":"quad","width":0.4,"height":0.4},"material":"lamp"}"#
    } else {
        ""
    };
    format!(
        r##"{{"version":"2","camera":{{"position":[{receiver_x},0,0.25],"target":[{receiver_x},0,0]}},"lights":[],
      "materials":[{{"id":"white","baseColor":[1,1,1],"roughness":0.65}},
      {{"id":"lamp","baseColor":[0,0,0],"emissive":"#ff0000"}},{{"id":"dark","baseColor":[0,0,0]}}],
      "nodes":[{{"id":"receiver","primitive":{{"kind":"quad","width":8,"height":2}},"material":"white"}},
      {{"id":"lamp","position":[0,0,1],"rotation":[0,180,0],"primitive":{{"kind":"quad","width":{width},"height":{width}}},"material":"lamp"}}{second}{extra}]}}"##
    )
}

fn oracle(source: &str, x: f64, width: f64) -> f64 {
    let scene = Scene::parse(source).unwrap();
    let ray = Ray {
        origin: V::new(x, 0., 0.25),
        direction: -V::Z,
    };
    let h = scene.hit(ray, BIAS, f64::INFINITY).unwrap();
    let m = &scene.objects[h.object].surface;
    let brdf = Interface::seen(m, &Layers::NONE, V::Z, V::Z, false, 0.);
    let steps = 256;
    let dx = width / f64::from(steps);
    let mut total = 0.;
    for i in 0..steps {
        for j in 0..steps {
            let d = V::new(
                -width * 0.5 + (f64::from(i) + 0.5) * dx - x,
                -width * 0.5 + (f64::from(j) + 0.5) * dx,
                1.,
            );
            total += brdf.reflect(d.normalize()).x * dx * dx / d.length_squared().powi(2);
        }
    }
    total
}

#[test]
fn actual_renderer_area_matches_dense_area_oracle_and_reduces_misses() {
    let mut r = Renderer::default();
    let (mut area_error, mut hemisphere_error) = (0., 0.);
    for x in [-1.5, -1., -0.5, 0., 0.5, 1., 1.5] {
        let src = fixture(x, 0.4, false, 1);
        let expected = oracle(&src, x, 0.4);
        r.render_with_direct_emissive_area(&src, 1, 1, 1, 64, 64)
            .unwrap();
        let area = f64::from(r.guides().unwrap().color[0][0]);
        assert!(area > 0.);
        assert!((area - expected).abs() < 0.0002);
        r.render_with_direct_emissive(&src, 1, 1, 1, 64, 64)
            .unwrap();
        let hemi = f64::from(r.guides().unwrap().color[0][0]);
        area_error += (area - expected).powi(2);
        hemisphere_error += (hemi - expected).powi(2);
    }
    println!("squared error area={area_error}, hemisphere={hemisphere_error}");
    assert!(area_error < hemisphere_error / 10.);
}

#[test]
fn real_visibility_budget_replay_and_refusal() {
    let src = fixture(0., 2., false, 1);
    let mut r = Renderer::default();
    let bright = r
        .render_with_direct_emissive_area(&src, 1, 1, 1, 64, 64)
        .unwrap();
    let linear = r.guides().unwrap().color[0][0];
    assert!((f64::from(linear) - oracle(&src, 0., 2.)).abs() < 0.01);
    let blocked = fixture(0., 2., true, 1);
    assert_eq!(
        r.render_with_direct_emissive_area(&blocked, 1, 1, 1, 64, 64)
            .unwrap(),
        vec![0, 0, 0, 255]
    );
    assert_eq!(
        r.render_with_direct_emissive_area(&src, 1, 1, 1, 64, 64)
            .unwrap(),
        bright
    );
    let two = fixture(0., 2., false, 2);
    assert!(
        r.render_with_direct_emissive_area(&two, 1, 1, 1, 64, 64)
            .is_err()
    );
    assert_eq!(r.guides().unwrap().color[0][0], linear);
    r.render_with_direct_emissive_area(&two, 1, 1, 1, 64, 128)
        .unwrap();
    assert!(r.guides().unwrap().color[0][0] > linear);
    let dark = src.replace("#ff0000", "#000000");
    assert_eq!(
        r.render_with_direct_emissive_area(&dark, 1, 1, 1, 64, 0)
            .unwrap(),
        vec![0, 0, 0, 255]
    );
    let invalid = src.replace(
        "\"primitive\":{\"kind\":\"quad\",\"width\":2,\"height\":2},\"material\":\"lamp\"",
        "\"primitive\":{\"kind\":\"sphere\",\"radius\":1},\"material\":\"lamp\"",
    );
    assert_ne!(invalid, src);
    assert!(
        r.render_with_direct_emissive_area(&invalid, 1, 1, 1, 64, 64)
            .is_err()
    );
    // No false fallback: alternative hemisphere estimator remains available.
    assert!(
        r.render_with_direct_emissive(&invalid, 1, 1, 1, 64, 64)
            .is_ok()
    );
    let off = r
        .render_with_direct_emissive_area(&src, 1, 1, 1, 0, 0)
        .unwrap();
    assert_eq!(
        off,
        Renderer::default().render(&src, 1, 1, 0., true).unwrap()
    );
}

#[test]
fn orientation_scale_and_no_double_count() {
    let src = fixture(0., 0.4, false, 1);
    let mut r = Renderer::default();
    r.render_with_direct_emissive_area(&src, 1, 1, 1, 64, 64)
        .unwrap();
    let baseline = r.guides().unwrap().color[0][0];
    let reversed = src.replace("[0,180,0]", "[0,0,0]");
    r.render_with_direct_emissive_area(&reversed, 1, 1, 1, 64, 64)
        .unwrap();
    assert_eq!(r.guides().unwrap().color[0], [0.; 3]);
    let doubled = reversed.replace(
        "\"emissive\":\"#ff0000\"",
        "\"emissive\":\"#ff0000\",\"doubleSided\":true",
    );
    r.render_with_direct_emissive_area(&doubled, 1, 1, 1, 64, 64)
        .unwrap();
    assert!((r.guides().unwrap().color[0][0] - baseline).abs() < 1e-6);
    let scaled = src.replace(
        "\"position\":[0,0,1]",
        "\"position\":[0,0,1],\"scale\":[2,2,1]",
    );
    let equivalent = fixture(0., 0.8, false, 1);
    r.render_with_direct_emissive_area(&scaled, 1, 1, 1, 64, 64)
        .unwrap();
    let a = r.guides().unwrap().color[0][0];
    r.render_with_direct_emissive_area(&equivalent, 1, 1, 1, 64, 64)
        .unwrap();
    assert!((a - r.guides().unwrap().color[0][0]).abs() < 1e-6);
    // Same physical face duplicated: actual first-hit ownership is unique.
    let duplicate = fixture(0., 0.4, false, 2).replace("[1.25,0,1]", "[0,0,1]");
    r.render_with_direct_emissive_area(&duplicate, 1, 1, 1, 64, 128)
        .unwrap();
    assert!((r.guides().unwrap().color[0][0] - baseline).abs() < 1e-6);
}
