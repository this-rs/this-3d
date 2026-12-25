use super::*;
use glam::{DVec2, DVec3 as V};
use serde_json::{Value, json};

fn mesh_doc(perspective: bool, uv: bool) -> Value {
    let camera = if perspective {
        json!({"position":[0,0,4], "target":[0,0,0], "fov":90})
    } else {
        json!({"kind":"orthographic","position":[0,0,4],"target":[0,0,0],
               "left":-2,"right":2,"bottom":-2,"top":2})
    };
    let mut mesh = json!({"positions":[-1,-1,0,1,-1,0,1,1,0,-1,1,0],
        "indices":[0,1,2,0,2,3]});
    if uv {
        mesh["uvs"] = json!([0, 0, 1, 0, 1, 1, 0, 1]);
    }
    json!({"version":"2","camera":camera,"nodes":[{"id":"chart","mesh":mesh}]})
}

#[test]
fn primary_footprint_from_actual_renderer_camera_and_mesh() {
    for perspective in [false, true] {
        let doc = mesh_doc(perspective, true).to_string();
        let size = if perspective { 16 } else { 8 };
        for samples in [1, 4] {
            let mut plain = Renderer::default();
            let expected = plain
                .render_with_samples(&doc, size, size, 0., false, samples)
                .unwrap();
            let mut checked = Renderer::default();
            let mut visited = 0;
            let mut check = |scene: &Scene, h: trace::Hit, neighbours: [Ray; 2]| {
                let d = scene.primary_uv_footprint(h, neighbours)?;
                // Both cameras at z=4 give .5 world metres/pixel at z=0:
                // orthographic range 4 / 8, perspective 2*4*tan(45°)/16.
                // UV covers 2 metres; native UV gradient therefore .25/pixel.
                assert!((d[0].abs() - DVec2::new(0.25, 0.)).length() < 1e-10);
                assert!((d[1].abs() - DVec2::new(0., 0.25)).length() < 1e-10);
                let texels_per_pixel = d.into_iter().map(|d| (8. * d).length()).fold(0., f64::max);
                assert!((texels_per_pixel - 2.).abs() < 1e-10);
                visited += 1;
                Ok(())
            };
            let actual = checked
                .render_with_primary_check(&doc, size, size, 0., false, samples, Some(&mut check))
                .unwrap();
            assert!(visited > 0);
            assert_eq!(expected, actual);
            assert_eq!(plain.guides().unwrap().ids, checked.guides().unwrap().ids);
            assert_eq!(
                plain.guides().unwrap().depth,
                checked.guides().unwrap().depth
            );
            // 4x4 covered centre pixels. Four per-pixel sub-samples are distinct
            // and independently checked.
            assert_eq!(visited, 16 * samples);
        }
    }
}

#[test]
fn primary_footprint_error_preserves_last_frame_and_effect_memory() {
    let source = mesh_doc(false, true).to_string();
    let mut renderer = Renderer::default();
    let mut reference = Renderer::default();
    assert_eq!(
        renderer
            .render_with_samples(&source, 8, 8, 0., false, 1)
            .unwrap(),
        reference
            .render_with_samples(&source, 8, 8, 0., false, 1)
            .unwrap()
    );
    // A nonempty effect history record verifies that reset cannot erase state
    // on a checked trace failure. No real scene effects are fabricated.
    for r in [&mut renderer, &mut reference] {
        let mut history = particles::History::default();
        history.push(1., V::X, 4, 10.);
        r.memory.insert("sentinel".into(), history);
    }
    let before = format!("{:?}", renderer.memory);
    let mut seen = 0;
    let mut reject_late = |scene: &Scene, h: trace::Hit, neighbours: [Ray; 2]| {
        scene.primary_uv_footprint(h, neighbours)?;
        seen += 1;
        if seen == 3 {
            return Err("diagnostic late footprint refusal".into());
        }
        Ok(())
    };
    let err = renderer
        .render_with_primary_check(&source, 16, 16, 0., true, 4, Some(&mut reject_late))
        .unwrap_err();
    assert_eq!(err, "diagnostic late footprint refusal");
    assert_eq!(seen, 3);
    assert_eq!(format!("{:?}", renderer.memory), before);
    assert_eq!(renderer.last_samples, 1);
    let check_guides = |a: &Renderer, b: &Renderer| {
        let a = a.guides().unwrap();
        let b = b.guides().unwrap();
        assert_eq!((a.width, a.height), (b.width, b.height));
        assert_eq!(a.ids, b.ids);
        assert_eq!(a.depth, b.depth);
        assert_eq!(a.color, b.color);
        assert_eq!(a.motion, b.motion);
        assert_eq!(a.previous_depth, b.previous_depth);
    };
    check_guides(&renderer, &reference);
    let next = renderer
        .render_with_samples(&source, 8, 8, 0.5, false, 1)
        .unwrap();
    let expected = reference
        .render_with_samples(&source, 8, 8, 0.5, false, 1)
        .unwrap();
    assert_eq!(next, expected);
    check_guides(&renderer, &reference);
}

#[test]
fn primary_footprint_refuses_missing_degenerate_or_grazing_chart() {
    let mut invalid = mesh_doc(false, false);
    let mut renderer = Renderer::default();
    let mut check = |scene: &Scene, h: trace::Hit, neighbours: [Ray; 2]| {
        scene.primary_uv_footprint(h, neighbours).map(|_| ())
    };
    for expected in [
        "mipmap footprint requires UV coordinates",
        "mipmap footprint requires a nondegenerate UV chart",
    ] {
        let err = renderer
            .render_with_primary_check(&invalid.to_string(), 8, 8, 0., false, 1, Some(&mut check))
            .unwrap_err();
        assert_eq!(err, expected);
        assert!(renderer.guides().is_none());
        invalid["nodes"][0]["mesh"]["uvs"] = json!([0, 0, 0, 0, 0, 0, 0, 0]);
    }
    let mut check_grazing = |scene: &Scene, h: trace::Hit, mut neighbours: [Ray; 2]| {
        neighbours[0].direction = V::X;
        scene.primary_uv_footprint(h, neighbours).map(|_| ())
    };
    let err = renderer
        .render_with_primary_check(
            &mesh_doc(false, true).to_string(),
            8,
            8,
            0.,
            false,
            1,
            Some(&mut check_grazing),
        )
        .unwrap_err();
    assert_eq!(err, "mipmap footprint neighbour is grazing");
}
