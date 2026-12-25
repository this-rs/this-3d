use super::*;
use crate::Renderer;
use std::f64::consts::PI;

fn square(texture_rgb: &str, blocker: bool) -> String {
    let extra = if blocker {
        r#",{"id":"blocker","position":[0,0,0.5],"rotation":[0,180,0],"primitive":{"kind":"quad","width":2,"height":2},"material":"dark"}"#
    } else {
        ""
    };
    format!(
        r##"{{"version":"2","camera":{{"position":[0,0,0.25],"target":[0,0,0]}},"lights":[],
      "materials":[{{"id":"receiver","baseColor":[1,1,1],"roughness":0.65,"baseColorTexture":"paint"}},
      {{"id":"lamp","baseColor":[0,0,0],"emissive":"#ff0000"}},{{"id":"dark","baseColor":[0,0,0]}}],
      "textures":[{{"id":"paint","kind":"procedural","procedural":{{"type":"solid","colorA":"{texture_rgb}"}}}}],
      "nodes":[{{"id":"receiver","primitive":{{"kind":"quad","width":2,"height":2}},"material":"receiver"}},
      {{"id":"lamp","position":[0,0,1],"rotation":[0,180,0],"primitive":{{"kind":"quad","width":2,"height":2}},"material":"lamp"}}{extra}]}}"##
    )
}

// Independent dense integration in the emitter plane, not the angle sampler.
// Uses the same admitted BRDF intentionally. Projected solid angle per
// area is 1/(1+x²+y²)^2 for this perpendicular one-metre fixture.
fn square_oracle(source: &str) -> f64 {
    let scene = Scene::parse(source).unwrap();
    let ray = Ray {
        origin: V::new(0., 0., 0.25),
        direction: -V::Z,
    };
    let h = scene.hit(ray, BIAS, f64::INFINITY).unwrap();
    let seen = scene.seen(&h, ray.direction).unwrap();
    let brdf = Interface::seen(&seen.surface, &seen.layers, V::Z, V::Z, false, 0.);
    let steps = 400;
    let dx = 2. / f64::from(steps);
    let mut total = 0.;
    let mut projected = 0.;
    for i in 0..steps {
        for j in 0..steps {
            let x = -1. + (f64::from(i) + 0.5) * dx;
            let y = -1. + (f64::from(j) + 0.5) * dx;
            let d = V::new(x, y, 1.);
            let weight = dx * dx / d.length_squared().powi(2);
            total += brdf.reflect(d.normalize()).x * weight;
            projected += weight / PI;
        }
    }
    assert!((projected - 0.554126423979572).abs() < 2e-6);
    total
}

#[test]
fn actual_renderer_textured_brdf_integral_and_legacy() {
    let source = square("#b0b0b0", false);
    let mut renderer = Renderer::default();
    let legacy = renderer.render(&source, 1, 1, 0., true).unwrap();
    assert_eq!(renderer.guides().unwrap().color[0], [0.; 3]);
    let expected = square_oracle(&source);
    assert!(expected > 0.1);
    let enabled = renderer
        .render_with_direct_emissive(&source, 1, 1, 1, 512, 512)
        .unwrap();
    let observed = renderer.guides().unwrap().color[0];
    println!("BRDF integral expected={expected} actual={observed:?}");
    assert!((f64::from(observed[0]) - expected).abs() < 0.02);
    assert_eq!(observed[1..], [0.; 2]);
    assert!(enabled[0] > legacy[0]);
    assert_eq!(
        renderer
            .render_with_direct_emissive(&source, 1, 1, 1, 512, 512)
            .unwrap(),
        enabled
    );
    // Material texture isn't bypassed: same geometry, darker paint.
    let other = square("#202020", false);
    renderer
        .render_with_direct_emissive(&other, 1, 1, 1, 512, 512)
        .unwrap();
    let dark = renderer.guides().unwrap().color[0][0];
    assert!(dark < observed[0] * 0.5);
    assert!((f64::from(dark) - square_oracle(&other)).abs() < 0.02);
    assert_eq!(renderer.render(&source, 1, 1, 0.9, false).unwrap(), legacy);
    assert_eq!(renderer.guides().unwrap().color[0], [0.; 3]);
}

#[test]
fn actual_renderer_blocked_and_changed_option() {
    let source = square("#ffffff", false);
    let mut renderer = Renderer::default();
    let image = renderer
        .render_with_direct_emissive(&source, 8, 8, 1, 64, 4096)
        .unwrap();
    assert!(image.as_chunks::<4>().0.iter().any(|p| p[0] > 0));
    let ids = renderer.guides().unwrap().ids.clone();
    let depth = renderer.guides().unwrap().depth.clone();
    let blocked = square("#ffffff", true);
    let black = renderer
        .render_with_direct_emissive(&blocked, 8, 8, 1, 64, 4096)
        .unwrap();
    assert!(
        black
            .as_chunks::<4>()
            .0
            .iter()
            .all(|p| *p == [0, 0, 0, 255])
    );
    let replay = renderer
        .render_with_direct_emissive(&source, 8, 8, 1, 64, 4096)
        .unwrap();
    assert_eq!(replay, image);
    assert_eq!(renderer.guides().unwrap().ids, ids);
    assert_eq!(renderer.guides().unwrap().depth, depth);
    let changed = renderer
        .render_with_direct_emissive(&source, 8, 8, 1, 128, 8192)
        .unwrap();
    let cold = Renderer::default()
        .render_with_direct_emissive(&source, 8, 8, 1, 128, 8192)
        .unwrap();
    assert_eq!(changed, cold);
}

#[test]
fn actual_solid_and_textured_emitter() {
    // Replace the receiving quad with a real opaque closed box, retaining
    // normal SceneV2 admission, textures, intersections and guides.
    let doc = square("#b0b0b0", false);
    let doc = doc.replace(
        "\"primitive\":{\"kind\":\"quad\",\"width\":2,\"height\":2},\"material\":\"receiver\"",
        "\"primitive\":{\"kind\":\"box\",\"width\":2,\"height\":2,\"depth\":0.1},\"material\":\"receiver\"",
    );
    let mut r = Renderer::default();
    r.render_with_direct_emissive(&doc, 8, 8, 1, 128, 8192)
        .unwrap();
    let bright = r.guides().unwrap().color.clone();
    assert!(bright.iter().all(|p| p[0] > 0. && p[1] == 0. && p[2] == 0.));
    let dark = doc.replace(
        "\"emissive\":\"#ff0000\"",
        "\"emissive\":\"#ff0000\",\"emissiveTexture\":\"paint\"",
    );
    assert_ne!(dark, doc);
    r.render_with_direct_emissive(&dark, 8, 8, 1, 128, 8192)
        .unwrap();
    let new = &r.guides().unwrap().color;
    assert!(
        new.iter()
            .zip(bright)
            .all(|(a, b)| a[0] > 0. && a[0] < b[0])
    );
}

#[test]
fn unsupported_and_budget_leave_previous_frame() {
    let source = square("#ffffff", false);
    let mut renderer = Renderer::default();
    renderer
        .render_with_direct_emissive(&source, 1, 1, 4, 64, 256)
        .unwrap();
    let prior = renderer.guides().unwrap().color.clone();
    assert!(
        renderer
            .render_with_direct_emissive(&source, 1, 1, 4, 64, 255)
            .is_err()
    );
    assert!(
        renderer
            .render_with_direct_emissive(&source, 1, 1, 1, 65, 65)
            .is_err()
    );
    for doc in [
        source.replace("\"roughness\":0.65", "\"roughness\":0.1"),
        source.replace("\"roughness\":0.65", "\"roughness\":0.65,\"metallic\":1"),
        source.replace(
            "\"roughness\":0.65",
            "\"roughness\":0.65,\"transmission\":1",
        ),
        source.replace("\"roughness\":0.65", "\"roughness\":0.65,\"clearcoat\":1"),
        source.replace("\"roughness\":0.65", "\"roughness\":0.65,\"opacity\":0.5"),
    ] {
        assert_ne!(source, doc);
        assert!(
            renderer
                .render_with_direct_emissive(&doc, 1, 1, 1, 64, 64)
                .is_err()
        );
        assert_eq!(renderer.guides().unwrap().color, prior);
    }
}
