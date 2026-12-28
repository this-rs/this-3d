use serde_json::{Value, json};
use this_3d_optics::{ColorRenderer, Renderer};

fn scene(water: &Value) -> String {
    json!({
        "version": "2",
        "camera": {"position": [0, 3, 5], "target": [0, 0, 0]},
        "nodes": [{"id": "rock", "primitive": {"kind": "box"}}],
        "effects": [water]
    })
    .to_string()
}

#[test]
fn the_displayed_triangles_agree_with_the_page() {
    let cases = include_str!("fixtures/water-samples.json");
    let rows: Vec<Value> = serde_json::from_str(cases).unwrap();
    let mut view = ColorRenderer::default();
    let mut retained = Renderer::default();
    assert!(view.sample_water("lake", 0., 0.).is_none());
    assert!(view.sample_water_at("lake", 0., 0., 1.).is_none());
    assert!(retained.sample_water("lake", 0., 0.).is_none());
    assert!(retained.sample_water_at("lake", 0., 0., 1.).is_none());
    for row in rows {
        let source = scene(&row["water"]);
        let number = |name: &str| row[name].as_f64().unwrap();
        let (x, z, t) = (number("x"), number("z"), number("time"));
        view.set_time(t).unwrap();
        view.render(&source, 8, 8).unwrap();
        let p = view.sample_water("lake", x, z).unwrap();
        assert!((p.height - number("height")).abs() < 1e-10);
        assert!((p.vertical_velocity - number("verticalVelocity")).abs() < 1e-10);
        for (i, v) in p.normal.iter().enumerate() {
            assert!((v - row["normal"][i].as_f64().unwrap()).abs() < 1e-10);
        }
        let next = t + 1. / 60.;
        let predicted = view.sample_water_at("lake", x, z, next).unwrap();
        assert!(view.sample_water_at("lake", x, z, f64::INFINITY).is_none());
        view.set_time(next).unwrap();
        assert_eq!(view.sample_water("lake", x, z), Some(p));
        retained.set_time(t).unwrap();
        retained.render(&source, 8, 8, 0., true).unwrap();
        assert_eq!(
            retained.sample_water_at("lake", x, z, next),
            Some(predicted)
        );
        assert_eq!(retained.sample_water("lake", x, z), Some(p));
        #[cfg(feature = "gpu")]
        {
            use this_3d_optics::gpu::{GpuScene, Places};
            let gpu = GpuScene::at(&source, 8, 8, 1, t, &mut Places::default()).unwrap();
            assert_eq!(gpu.sample_water_at("lake", x, z, next), Some(predicted));
            assert_eq!(gpu.sample_water("lake", x, z), Some(p));
        }
        view.render(&source, 8, 8).unwrap();
        assert_eq!(view.sample_water("lake", x, z), Some(predicted));
        assert!(view.sample_water("lake", 15., 0.).is_none());
        assert!(view.sample_water("lake", f64::NAN, 1.).is_none());
        assert!(view.sample_water("absent", 1., 1.).is_none());
    }
    let off = json!({"id":"lake","kind":"water","enabled":false});
    view.render(&scene(&off), 8, 8).unwrap();
    assert!(view.sample_water("lake", 0., 0.).is_none());
    assert!(view.sample_water_at("lake", 0., 0., 0.).is_none());
}
