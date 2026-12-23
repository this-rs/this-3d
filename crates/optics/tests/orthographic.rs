//! Orthographic camera: parallel rays, the "contain" fit of the web path,
//! guide buffers and retained redraws. The web side of the same witness is
//! web/test/orthographic-parity.test.mjs, which loads the same fixture.
use glam::DVec3 as V;
use serde_json::{Value, json};
#[cfg(feature = "gpu")]
use this_3d_optics::gpu::{GpuScene, Uniform};
use this_3d_optics::{ColorRenderer, Renderer, primary_surfaces};

fn surfaces(doc: &Value, w: u32, h: u32) -> (Vec<u32>, Vec<f32>) {
    let words = primary_surfaces(&doc.to_string(), w, h).unwrap();
    let (ids, depth) = words.split_at((w * h) as usize);
    (
        ids.to_vec(),
        depth.iter().map(|&d| f32::from_bits(d)).collect(),
    )
}

// Mean pixel-centre position and pixel count of one object ID.
fn centroid(ids: &[u32], w: u32, id: u32) -> (f64, f64, usize) {
    let (mut x, mut y, mut n) = (0., 0., 0);
    for (i, _) in ids.iter().enumerate().filter(|&(_, &v)| v == id) {
        x += f64::from(i as u32 % w) + 0.5;
        y += f64::from(i as u32 / w) + 0.5;
        n += 1;
    }
    (x / n as f64, y / n as f64, n)
}

fn pair(camera: Value) -> Value {
    json!({"version":"2","camera":camera,"lights":[{"kind":"ambient"}],"nodes":[
        {"id":"a","position":[-1.5,0,4],"primitive":{"kind":"sphere","radius":0.5}},
        {"id":"b","position":[1.5,0,-6],"primitive":{"kind":"sphere","radius":0.5}}]})
}

#[test]
fn equal_objects_at_different_depths_cover_the_same_pixels() {
    let ortho = json!({"kind":"orthographic","position":[0,0,10],"target":[0,0,0],
        "left":-3,"right":3,"bottom":-2,"top":2,"far":50});
    let (ids, depth) = surfaces(&pair(ortho), 240, 160);
    let (ax, ay, an) = centroid(&ids, 240, 1);
    let (bx, by, bn) = centroid(&ids, 240, 2);
    // 40 pixels per metre: a disc of radius 20 pixels around (60,80) and (180,80).
    assert_eq!(an, bn);
    assert!(
        (1200..1300).contains(&an),
        "{an} pixels for a 20 pixel disc"
    );
    for (got, want) in [(ax, 60.), (ay, 80.), (bx, 180.), (by, 80.)] {
        assert!((got - want).abs() < 1e-9, "{got} vs {want}");
    }
    // Depth is the distance along the view axis, not along a slanted ray.
    let nearest = |id| {
        ids.iter()
            .zip(&depth)
            .filter(|&(&i, _)| i == id)
            .map(|(_, &z)| z)
            .fold(f32::INFINITY, f32::min)
    };
    assert!((nearest(1) - 5.5).abs() < 2e-3, "{}", nearest(1));
    assert!((nearest(2) - 15.5).abs() < 2e-3, "{}", nearest(2));

    // The same pair in perspective: the far one is smaller. This is the leak
    // the orthographic projection must not have.
    let perspective = json!({"position":[0,0,10],"target":[0,0,0],"fov":30,"far":50});
    let (ids, _) = surfaces(&pair(perspective), 240, 160);
    assert!(centroid(&ids, 240, 1).2 > 2 * centroid(&ids, 240, 2).2);
}

// Shared with the web renderer test. Each case: a camera and a viewport.
fn grid() -> Value {
    serde_json::from_str(include_str!("fixtures/orthographic-grid.json")).unwrap()
}

fn v3(v: &Value) -> V {
    V::new(
        v[0].as_f64().unwrap(),
        v[1].as_f64().unwrap(),
        v[2].as_f64().unwrap(),
    )
}

// The projection written out independently of the tracer: the contract.
fn expected(camera: &Value, point: V, w: f64, h: f64) -> (f64, f64) {
    let get = |k: &str, d: f64| camera.get(k).and_then(Value::as_f64).unwrap_or(d);
    let eye = v3(&camera["position"]);
    let forward = (v3(&camera["target"]) - eye).normalize();
    let right = forward.cross(camera.get("up").map_or(V::Y, v3)).normalize();
    let up = right.cross(forward);
    let (l, r, b, t) = (
        get("left", -3.),
        get("right", 3.),
        get("bottom", -3.),
        get("top", 3.),
    );
    let zoom = get("zoom", 1.);
    let half_width = ((r - l) / 2.).max((t - b) / 2. * w / h) / zoom;
    let half_height = half_width * h / w;
    let d = point - eye;
    (
        w / 2. + (d.dot(right) - (l + r) / 2.) / half_width * w / 2.,
        h / 2. - (d.dot(up) - (b + t) / 2.) / half_height * h / 2.,
    )
}

#[test]
fn a_grid_lands_where_the_contract_says_in_every_viewport_shape() {
    let fixture = grid();
    let mut worst = 0_f64;
    for case in fixture["cases"].as_array().unwrap() {
        let (w, h) = (
            case["width"].as_u64().unwrap() as u32,
            case["height"].as_u64().unwrap() as u32,
        );
        let doc = json!({"version":"2","camera":case["camera"],"nodes":fixture["nodes"]});
        let (ids, _) = surfaces(&doc, w, h);
        let mut sizes = Vec::new();
        for (i, node) in fixture["nodes"].as_array().unwrap().iter().enumerate() {
            let (x, y, n) = centroid(&ids, w, i as u32 + 1);
            assert!(n > 20, "{}: node {i} covers {n} pixels", case["name"]);
            let (ex, ey) = expected(
                &case["camera"],
                v3(&node["position"]),
                f64::from(w),
                f64::from(h),
            );
            worst = worst.max((x - ex).abs()).max((y - ey).abs());
            sizes.push(n);
        }
        // Same radius at seven depths: same footprint, up to pixel rounding.
        let (min, max) = (sizes.iter().min().unwrap(), sizes.iter().max().unwrap());
        assert!(
            (*max as f64) < *min as f64 * 1.1,
            "{}: {sizes:?}",
            case["name"]
        );
    }
    println!("orthographic grid: worst centroid error {worst:.4} px");
    assert!(worst < 0.25, "{worst}");
}

#[test]
fn guides_follow_a_material_point_between_two_orthographic_views() {
    let camera = |x: f64| {
        json!({"kind":"orthographic","position":[x,0,10],"target":[x,0,0],
        "left":-3,"right":3,"bottom":-2,"top":2})
    };
    let mut view = Renderer::default();
    view.render(&pair(camera(0.)).to_string(), 120, 80, 0., true)
        .unwrap();
    // The camera slides half a metre to the right: the image moves 10 pixels
    // left, so the previous position of every hit is 10 pixels to the right.
    view.render(&pair(camera(0.5)).to_string(), 120, 80, 0., false)
        .unwrap();
    let frame = view.guides().unwrap();
    let mut hits = 0;
    for i in 0..frame.ids.len() {
        if frame.ids[i] == 0 {
            assert_eq!((frame.depth[i], frame.previous_depth[i]), (0., 0.));
            continue;
        }
        hits += 1;
        let [dx, dy] = frame.motion[i];
        assert!((dx - 10.).abs() < 1e-3 && dy.abs() < 1e-3, "{dx} {dy}");
        assert!((frame.previous_depth[i] - frame.depth[i]).abs() < 1e-4);
    }
    assert!(hits > 500, "{hits}");
}

#[test]
fn retained_redraws_are_exact_when_the_viewport_is_narrower_than_the_frustum() {
    // 50 × 90: the authored width governs, so the fit ratio is not 1.
    let mut doc = pair(
        json!({"kind":"orthographic","position":[3,4,10],"target":[0,0,0],
        "left":-4,"right":2,"bottom":-2,"top":2,"zoom":1.5}),
    );
    doc["nodes"].as_array_mut().unwrap().push(json!(
        {"id":"floor","position":[0,-1,0],"primitive":{"kind":"plane","width":9,"depth":9}}
    ));
    let mut retained = ColorRenderer::default();
    for (w, h) in [(50, 90), (120, 60)] {
        let all = (w * h) as usize;
        for (step, x) in [-1.5, -1.2, 0.4, -2.5].into_iter().enumerate() {
            doc["nodes"][0]["position"][0] = json!(x);
            let text = doc.to_string();
            let fresh = Renderer::default().render(&text, w, h, 0., true).unwrap();
            assert_eq!(retained.render(&text, w, h).unwrap(), fresh);
            let traced = retained.traced_pixels();
            if step == 0 {
                assert_eq!(traced, all);
            } else {
                assert!((1..all).contains(&traced), "{traced} of {all}");
            }
        }
    }
}

#[cfg(feature = "gpu")]
#[test]
fn webgl_uniforms_carry_parallel_rays_and_dirty_rectangles_cover_the_change() {
    let mut doc = pair(
        json!({"kind":"orthographic","position":[0,0,10],"target":[0,0,0],
        "left":-4,"right":2,"bottom":-2,"top":2,"zoom":2}),
    );
    let (w, h) = (60, 100);
    let scene = |d: &Value| GpuScene::parse(&d.to_string(), w, h, 1).unwrap();
    let before = scene(&doc);
    let mut told = 0;
    before.uniforms(|name, value| {
        match name {
            // Frustum centre (-1,0) folded into the origin of the central ray.
            "raEye" => assert_eq!(value, Uniform::Vec3([-1., 0., 10.])),
            "raFront" => assert_eq!(value, Uniform::Vec3([0., 0., -1.])),
            // Half width 3/2 over 30 pixels: 0.05 world units per pixel.
            "raView" => {
                let Uniform::Vec4(v) = value else {
                    panic!("raView")
                };
                assert_eq!((v[0], v[1]), (30., 50.));
                assert!((v[3] - 0.05).abs() < 1e-7, "{}", v[3]);
            }
            _ => return,
        }
        told += 1;
    });
    assert_eq!(told, 3);
    doc["nodes"][0]["position"][0] = json!(-1.2);
    let after = scene(&doc);
    let redraw = after.regions(Some(&before));
    assert!(!redraw.is_empty() && redraw != [[0, 0, w as i32, h as i32]]);
    let render = |d: &Value| this_3d_optics::render_json(&d.to_string(), w, h).unwrap();
    let mut old = doc.clone();
    old["nodes"][0]["position"][0] = json!(-1.5);
    let (prior, current) = (render(&old), render(&doc));
    assert_ne!(prior, current);
    for i in 0..(w * h) as usize {
        let (x, y) = ((i as u32 % w) as i32, (h - 1 - i as u32 / w) as i32);
        let covered = redraw
            .iter()
            .any(|&[l, b, a, d]| x >= l && x < l + a && y >= b && y < b + d);
        if !covered {
            assert_eq!(&prior[i * 4..i * 4 + 4], &current[i * 4..i * 4 + 4]);
        }
    }
    // A perspective scene still sends 0: the shader keeps its original path.
    let plain = GpuScene::parse(&pair(json!({})).to_string(), w, h, 1).unwrap();
    let mut told = 0;
    plain.uniforms(|name, value| {
        if name == "raView" {
            assert!(matches!(value, Uniform::Vec4([30., 50., _, 0.])));
            told += 1;
        }
    });
    assert_eq!(told, 1);
}
