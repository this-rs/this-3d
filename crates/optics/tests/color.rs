use serde_json::{Value, json};
use this_3d_optics::{ColorRenderer, Renderer, render_json_with_samples};

const DEMO: &str = include_str!("../../../web/examples/optics/scene.json");

// Compare against the full, independent guide path after every edit, including
// coverage changes at the silhouettes and offscreen reflected geometry.
fn check(view: &mut ColorRenderer, doc: &Value, size: (u32, u32), samples: u32) -> usize {
    let (w, h) = size;
    let text = doc.to_string();
    let expected = Renderer::default()
        .render_with_samples(&text, w, h, 0., true, samples)
        .unwrap();
    let actual = view.render_with_samples(&text, w, h, samples).unwrap();
    assert_eq!(actual.iter().zip(&expected).position(|(a, b)| a != b), None);
    assert_eq!(actual.len(), expected.len());
    view.traced_pixels()
}

#[test]
fn retained_frames_are_exact_across_edits_and_cuts() {
    let (w, h) = (66, 44);
    let all = (w * h) as usize;
    let mut view = ColorRenderer::default();
    let mut doc: Value = serde_json::from_str(DEMO).unwrap();
    for samples in [1, 4] {
        assert_eq!(check(&mut view, &doc, (w, h), samples), all);
        assert!(view.render("{}", w, h).is_err());
        assert_eq!(check(&mut view, &doc, (w, h), samples), 0);
        for x in [0.09, 0.8, -0.79, 4., 5., 0.] {
            doc["nodes"][0]["position"][0] = json!(x);
            let n = check(&mut view, &doc, (w, h), samples);
            assert!((1..all).contains(&n));
        }
        doc["materials"][0]["ior"] = json!(if samples == 1 { 2.11 } else { 1.52 });
        assert!(check(&mut view, &doc, (w, h), samples) < all);
        doc["nodes"][0]["primitive"] = json!({"kind":"box","width":1.8,"height":2.0,"depth":0.4});
        doc["nodes"][0]["rotation"] = json!([0, 31, 0]);
        check(&mut view, &doc, (w, h), samples);
        doc["nodes"][0]["castsShadow"] = json!(true);
        assert_eq!(check(&mut view, &doc, (w, h), samples), all);
        doc["nodes"][0]["position"][0] = json!(0.6);
        assert_eq!(check(&mut view, &doc, (w, h), samples), all);
        doc["lights"][0]["intensity"] = json!(1.7);
        assert_eq!(check(&mut view, &doc, (w, h), samples), all);
        doc["camera"]["position"] = json!([1.1, 2.4, 4]);
        assert_eq!(check(&mut view, &doc, (w, h), samples), all);
        assert_eq!(check(&mut view, &doc, (h, w), samples), all);
        doc = serde_json::from_str(DEMO).unwrap();
    }
}

#[test]
fn one_shot_and_incremental_match_guides_with_eye_inside_glass() {
    let mut view = ColorRenderer::default();
    let mut doc: Value = serde_json::from_str(DEMO).unwrap();
    doc["nodes"][0]["position"] = json!([0, 1.85, 5.2]);
    for samples in [1, 4] {
        check(&mut view, &doc, (21, 19), samples);
        doc["nodes"][0]["position"][0] = json!(samples as f64 / 10.);
        assert_eq!(check(&mut view, &doc, (21, 19), samples), 21 * 19);
        let source = doc.to_string();
        let pixels = render_json_with_samples(&source, 21, 19, samples).unwrap();
        assert_eq!(
            pixels,
            view.render_with_samples(&source, 21, 19, samples).unwrap()
        );
    }
    assert!(view.render(DEMO, 0, 20).is_err());
    assert!(view.render_with_samples(DEMO, 2, 2, 2).is_err());
}

#[test]
fn gpu_diagnostics_match_the_full_tracer() {
    let (w, h) = (100, 70);
    let data = this_3d_optics::primary_surfaces(DEMO, w, h).unwrap();
    let mut tracer = Renderer::default();
    tracer.render_with_samples(DEMO, w, h, 0., true, 4).unwrap();
    let frame = tracer.guides().unwrap();
    let (ids, depth) = data.split_at((w * h) as usize);
    assert_eq!(ids, frame.ids);
    assert!(
        depth
            .iter()
            .copied()
            .map(f32::from_bits)
            .eq(frame.depth.iter().copied())
    );
    assert!(this_3d_optics::primary_surfaces(DEMO, 0, h).is_err());
}
