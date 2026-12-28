use serde_json::{Value, json};
use this_3d_optics::ColorRenderer;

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
    assert!(view.sample_water("lake", 0., 0.).is_none());
    for row in rows {
        let source = scene(&row["water"]);
        let number = |name: &str| row[name].as_f64().unwrap();
        view.set_time(number("time")).unwrap();
        view.render(&source, 8, 8).unwrap();
        let p = view.sample_water("lake", number("x"), number("z")).unwrap();
        assert!((p.height - number("height")).abs() < 1e-10);
        assert!((p.vertical_velocity - number("verticalVelocity")).abs() < 1e-10);
        for (i, v) in p.normal.iter().enumerate() {
            assert!((v - row["normal"][i].as_f64().unwrap()).abs() < 1e-10);
        }
        view.set_time(13.).unwrap();
        assert_eq!(view.sample_water("lake", number("x"), number("z")), Some(p));
        assert!(view.sample_water("lake", 15., 0.).is_none());
        assert!(view.sample_water("lake", f64::NAN, 1.).is_none());
        assert!(view.sample_water("absent", 1., 1.).is_none());
    }
    let off = json!({"id":"lake","kind":"water","enabled":false});
    view.render(&scene(&off), 8, 8).unwrap();
    assert!(view.sample_water("lake", 0., 0.).is_none());
}
