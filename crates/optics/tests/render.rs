use serde_json::{Value, json};
use this_3d_optics::{Renderer, render_json};

fn bench() -> Value {
    json!({
        "version":"2",
        "camera":{"position":[0,0,5],"target":[0,0,0],"fov":90},
        "textures":[], "lights":[],
        "materials":[
            {"id":"glass","ior":1,"transmission":1,"thickness":0.1,
             "attenuationColor":[0.5,0.0,1.0],"attenuationDistance":1},
            {"id":"white","emissive":"#fff"}
        ],
        "nodes":[
            {"id":"lens","material":"glass","primitive":{"kind":"sphere","radius":1}},
            {"id":"screen","material":"white","position":[0,0,-3],"primitive":{"kind":"box","width":6,"height":6}}
        ]
    })
}

fn center(scene: &Value) -> [f32; 3] {
    let mut r = Renderer::default();
    r.render(&scene.to_string(), 1, 1, 0., false).unwrap();
    r.guides().unwrap().color[0]
}

#[test]
fn absorption_uses_true_chords_in_scaled_rotated_solids() {
    let mut s = bench();
    for p in [
        json!({"kind":"sphere","radius":1}),
        json!({"kind":"box","depth":2}),
        json!({"kind":"cylinder","radius":1}),
    ] {
        s["nodes"][0]["primitive"] = p;
        assert_eq!(center(&s), [0.25, 0., 1.]);
    }
    let lens = &mut s["nodes"][0];
    lens["rotation"] = json!([90, 0, 0]);
    lens["scale"] = json!([1, 3, 1]);
    // The local cylinder axis now follows the viewing ray.
    assert_eq!(center(&s), [0.125, 0., 1.]);
}

#[test]
fn clipped_entry_tangent_and_internal_emitter_have_their_own_paths() {
    let mut s = bench();
    s["camera"]["near"] = json!(4.5);
    assert!((center(&s)[0] - 0.5f32.powf(1.5)).abs() < 1e-6);
    s["camera"]["near"] = json!(0.1);
    s["nodes"][0]["position"] = json!([1, 0, 0]);
    assert_eq!(center(&s), [1.; 3]);
    s["nodes"][0]["position"] = json!([0, 0, 0]);
    s["nodes"][1]["position"] = json!([0, 0, -0.5]);
    assert_eq!(center(&s), [0.5, 0., 1.]);
}

#[test]
fn nested_clear_bubble_displaces_one_metre_of_tinted_glass() {
    let mut s = bench();
    s["materials"]
        .as_array_mut()
        .unwrap()
        .push(json!({"id":"air","ior":1,"transmission":1}));
    s["nodes"]
        .as_array_mut()
        .unwrap()
        .push(json!({"id":"bubble","primitive":{"kind":"sphere","radius":0.5},"material":"air"}));
    assert_eq!(center(&s), [0.5, 0., 1.]);
}

#[test]
fn mirror_sees_an_emitter_behind_the_camera() {
    let mut s = bench();
    s["materials"][0] = json!({"id":"glass","metallic":1,"roughness":0,"baseColor":"#fff"});
    s["nodes"][1]["position"] = json!([0, 0, 8]);
    assert_eq!(center(&s), [1.; 3]);
    s["materials"][0]["metallic"] = json!(0);
    assert_eq!(center(&s), [0.; 3]);
}

#[test]
fn one_sided_opaque_interiors_are_culled() {
    let mut s = bench();
    s["nodes"][0]["visible"] = json!(false);
    s["camera"] = json!({"position":[0,0,-3],"target":[0,0,-4]});
    for kind in ["sphere", "box", "cylinder"] {
        s["nodes"][1]["primitive"] = json!({"kind":kind});
        s["materials"][1]["doubleSided"] = json!(false);
        assert!(center(&s)[0] < 0.01);
        s["materials"][1]["doubleSided"] = json!(true);
        assert_eq!(center(&s), [1.; 3]);
    }
}

#[test]
fn directional_shadows_use_flags_and_filter_by_glass_path() {
    let mut s = bench();
    s["lights"] = json!([{"kind":"directional","direction":[-1,0,-1],"castsShadow":true}]);
    s["materials"][1] = json!({"id":"white","roughness":1,"baseColor":"#fff"});
    s["nodes"][1]["receivesShadow"] = json!(true);
    s["nodes"][0]["position"] = json!([2, 0, -0.5]);
    let bare = center(&s);
    assert!(bare[0] > 0.);
    s["nodes"][0]["castsShadow"] = json!(true);
    let filtered = center(&s);
    assert!((filtered[0] / bare[0] - 0.25).abs() < 1e-5);
    assert_eq!(filtered[1], 0.);
    assert_eq!(filtered[2], bare[2]);
    s["nodes"][0]["material"] = json!("white");
    assert_eq!(center(&s), [0.; 3]);
    s["nodes"][1]["receivesShadow"] = json!(false);
    assert_eq!(center(&s), bare);
}

#[test]
fn demo_runs_natively_rejects_bad_frames_and_resets_history() {
    let source = include_str!("../../../web/examples/optics/scene.json");
    let mut r = Renderer::default();
    let initial = r.render(source, 63, 41, 0.9, false).unwrap();
    assert_eq!(initial, render_json(source, 63, 41).unwrap());
    assert!(r.render(source, 4096, 4096, 0., false).is_err());
    assert!(r.render(source, 1, 1, f32::NAN, false).is_err());
    let mut s = bench();
    s["nodes"][0]["primitive"] = json!({"kind":"plane"});
    assert!(r.render(&s.to_string(), 1, 1, 0., false).is_err());
    assert_eq!(r.guides().unwrap().width, 63);
    r.render(source, 63, 41, 0.9, false).unwrap();
    assert!(r.guides().unwrap().previous_depth.iter().any(|&v| v > 0.));
    assert_eq!(initial, r.render(source, 63, 41, 0.9, true).unwrap());
    assert!(r.guides().unwrap().previous_depth.iter().all(|&v| v == 0.));
    r.clear();
    assert!(r.guides().is_none());
}

#[test]
fn shared_glass_boundary_applies_destination_tint_in_both_id_orders() {
    let mut s = bench();
    s["materials"][0] = json!({"id":"glass","ior":1,"transmission":1});
    s["materials"]
        .as_array_mut()
        .unwrap()
        .push(json!({"id":"blue","ior":1,"transmission":1,"baseColor":[0.1,0.1,1]}));
    s["nodes"][0] = json!({"id":"aa","primitive":{"kind":"box","depth":2},"position":[0,0,1],"material":"glass"});
    s["nodes"].as_array_mut().unwrap().push(json!({"id":"back","primitive":{"kind":"box","depth":2},"position":[0,0,-1],"material":"blue"}));
    assert_eq!(center(&s), [0.1, 0.1, 1.]);
    s["nodes"][0]["id"] = json!("zz");
    assert_eq!(center(&s), [0.1, 0.1, 1.]);
}
