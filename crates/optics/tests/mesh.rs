//! Triangle meshes through the public renderer: the same image as the
//! analytic solid they describe, their own silhouette and shadow, instances,
//! winding, and the refusals.
use glam::DVec3 as V;
use serde_json::{Value, json};
use this_3d_optics::{Renderer, primary_surfaces, render_json};

type Triangle = [V; 3];

/// One vertex per corner: `computeVertexNormals` and this tracer then shade
/// every face flat.
fn soup(triangles: &[Triangle]) -> Value {
    let positions: Vec<f64> = triangles
        .iter()
        .flatten()
        .flat_map(|p| p.to_array())
        .collect();
    let indices: Vec<usize> = (0..triangles.len() * 3).collect();
    json!({"positions": positions, "indices": indices})
}
fn quad(a: V, b: V, c: V, d: V) -> [Triangle; 2] {
    [[a, b, c], [a, c, d]]
}
/// Extrude a counter-clockwise XY polygon, fanned from its first corner,
/// between z = -depth and z = +depth. Faces look outwards.
fn prism(outline: &[[f64; 2]], depth: f64) -> Vec<Triangle> {
    let at = |i: usize, z: f64| V::new(outline[i][0], outline[i][1], z);
    let n = outline.len();
    let mut out = Vec::new();
    for i in 1..n - 1 {
        out.push([at(0, depth), at(i, depth), at(i + 1, depth)]);
        out.push([at(0, -depth), at(i + 1, -depth), at(i, -depth)]);
    }
    for i in 0..n {
        let j = (i + 1) % n;
        out.extend(quad(
            at(i, -depth),
            at(j, -depth),
            at(j, depth),
            at(i, depth),
        ));
    }
    out
}
fn cuboid(w: f64, h: f64, d: f64) -> Vec<Triangle> {
    let (x, y) = (w * 0.5, h * 0.5);
    prism(&[[-x, -y], [x, -y], [x, y], [-x, y]], d * 0.5)
}
const L: [[f64; 2]; 6] = [[0., 0.], [2., 0.], [2., 1.], [1., 1.], [1., 2.], [0., 2.]];

struct Guides {
    color: Vec<[f32; 3]>,
    depth: Vec<f32>,
    ids: Vec<u32>,
    motion: Vec<[f32; 2]>,
}
fn frames(scenes: &[&Value], w: u32, h: u32) -> Guides {
    let mut r = Renderer::default();
    for s in scenes {
        r.render(&s.to_string(), w, h, 0., false).unwrap();
    }
    let f = r.guides().unwrap();
    Guides {
        color: f.color.clone(),
        depth: f.depth.clone(),
        ids: f.ids.clone(),
        motion: f.motion.clone(),
    }
}

/// The two documents describe the same surfaces: same owner and depth on
/// (nearly) every pixel, and the same radiance there.
fn assert_same_image(mesh: &[&Value], solid: &[&Value], what: &str) {
    let (w, h) = (96, 72);
    let (a, b) = (frames(mesh, w, h), frames(solid, w, h));
    let n = a.ids.len();
    let covered = a.ids.iter().filter(|&&i| i != 0).count();
    assert!(covered > n / 8, "{what}: the subject must be visible");
    let (mut owners, mut worst, mut far) = (0, 0f32, 0);
    for i in 0..n {
        if a.ids[i] != b.ids[i] {
            owners += 1;
            continue;
        }
        assert!(
            (a.depth[i] - b.depth[i]).abs() <= 1e-4 * b.depth[i].max(1.),
            "{what}: depth at {i}: {} vs {}",
            a.depth[i],
            b.depth[i]
        );
        for k in 0..2 {
            assert!(
                (a.motion[i][k] - b.motion[i][k]).abs() <= 1e-3,
                "{what}: motion at {i}"
            );
        }
        let d = (0..3)
            .map(|k| (a.color[i][k] - b.color[i][k]).abs())
            .fold(0f32, f32::max);
        worst = worst.max(d);
        far += usize::from(d > 2e-3);
    }
    // A silhouette or shadow edge may fall on either side of a pixel centre.
    assert!(owners * 500 <= n, "{what}: {owners} pixels change owner");
    assert!(far * 200 <= n, "{what}: {far} pixels differ, worst {worst}");
}

fn stage(subject: Value, material: Value) -> Value {
    json!({
        "version":"2",
        "camera":{"position":[3.5,3,6],"target":[0,0.6,0],"fov":40},
        "lights":[{"kind":"ambient","intensity":0.4},
            {"kind":"directional","direction":[-2,-4,-1],"intensity":2.5,"castsShadow":true},
            {"kind":"point","position":[-2,3,3],"intensity":6,"color":[1,0.8,0.6]}],
        "materials":[material,
            {"id":"floor","baseColor":[0.7,0.7,0.75],"roughness":1},
            {"id":"lamp","baseColor":[0,0,0],"emissive":[1,0.3,0.1],"emissiveIntensity":2}],
        "nodes":[subject,
            {"id":"floor","material":"floor","primitive":{"kind":"plane","width":30,"depth":30},
             "receivesShadow":true},
            {"id":"lamp","material":"lamp","primitive":{"kind":"sphere","radius":0.4},
             "position":[-1.8,0.4,-1.2],"castsShadow":true}]
    })
}
fn subject(shape: Value) -> Value {
    let mut node = json!({"id":"subject","material":"m","position":[0,1.1,0],
        "rotation":[20,35,10],"scale":[1.2,1,0.8],"castsShadow":true,"receivesShadow":true});
    node.as_object_mut()
        .unwrap()
        .extend(shape.as_object().unwrap().clone());
    node
}

#[test]
fn a_box_mesh_renders_like_the_box_primitive_opaque_mirror_and_glass() {
    let mesh = json!({"mesh": soup(&cuboid(1.6, 1.2, 1.))});
    let solid = json!({"primitive":{"kind":"box","width":1.6,"height":1.2,"depth":1}});
    for (what, material) in [
        (
            "opaque",
            json!({"id":"m","baseColor":[0.8,0.3,0.2],"roughness":0.4}),
        ),
        (
            "mirror",
            json!({"id":"m","baseColor":[0.9,0.9,0.9],"metallic":1,"roughness":0.05}),
        ),
        (
            "glass",
            json!({"id":"m","transmission":1,"ior":1.45,"thickness":1,"roughness":0,
                "attenuationColor":[0.4,0.8,0.9],"attenuationDistance":1.5}),
        ),
    ] {
        let a = stage(subject(mesh.clone()), material.clone());
        let b = stage(subject(solid.clone()), material);
        assert_same_image(&[&a], &[&b], what);
        // Moved between two frames: the motion guide follows the triangles.
        let (mut a2, mut b2) = (a.clone(), b.clone());
        for s in [&mut a2, &mut b2] {
            s["nodes"][0]["position"] = json!([0.3, 1.2, 0.1]);
            s["nodes"][0]["rotation"] = json!([20, 50, 10]);
        }
        assert_same_image(&[&a, &a2], &[&b, &b2], what);
    }
}

#[test]
fn a_mesh_floor_receives_the_same_shadows_as_the_plane() {
    let s = 15.;
    let ground = quad(
        V::new(-s, 0., -s),
        V::new(-s, 0., s),
        V::new(s, 0., s),
        V::new(s, 0., -s),
    );
    let solid = stage(
        subject(json!({"primitive":{"kind":"box"}})),
        json!({"id":"m","baseColor":[0.2,0.6,0.3]}),
    );
    let mut mesh = solid.clone();
    let floor = mesh["nodes"][1].as_object_mut().unwrap();
    floor.remove("primitive");
    floor.insert("mesh".into(), soup(&ground));
    assert_same_image(&[&mesh], &[&solid], "floor");
}

/// Column and row of a world point for a camera looking straight down from
/// `height` at `(cx, 0, cz)`, with -Z up the screen.
fn below(cx: f64, cz: f64, height: f64, fov: f64, size: u32, p: [f64; 2]) -> usize {
    let scale = f64::from(size) * 0.5 / (height * (fov.to_radians() * 0.5).tan());
    let col = (f64::from(size) * 0.5 + (p[0] - cx) * scale) as usize;
    let row = (f64::from(size) * 0.5 + (p[1] - cz) * scale) as usize;
    row * size as usize + col
}

#[test]
fn a_non_convex_mesh_shows_and_casts_its_own_outline_not_its_box() {
    // Seen from the front, the notch of the L is empty.
    let front = |mesh: Value| {
        json!({"version":"2","camera":{"position":[1,1,20],"target":[1,1,0],"fov":10},
            "nodes":[{"id":"l","mesh":mesh}]})
        .to_string()
    };
    let size = 80;
    let ids = |source: &str| primary_surfaces(source, size, size).unwrap()[..6400].to_vec();
    let shape = ids(&front(soup(&prism(&L, 0.1))));
    let filled = ids(&front(soup(&prism(
        &[[0., 0.], [2., 0.], [2., 2.], [0., 2.]],
        0.1,
    ))));
    // 19.9 m to the front face: 22.97 pixels per metre.
    let at = |x: f64, y: f64| {
        let k = 40. / (19.9 * 5f64.to_radians().tan());
        (40. - (y - 1.) * k) as usize * 80 + (40. + (x - 1.) * k) as usize
    };
    assert_eq!(
        [
            shape[at(0.5, 0.5)],
            shape[at(1.5, 0.5)],
            shape[at(0.5, 1.5)]
        ],
        [1; 3]
    );
    assert_eq!(shape[at(1.5, 1.5)], 0, "the notch is background");
    assert_eq!(filled[at(1.5, 1.5)], 1);
    let count = |v: &[u32]| v.iter().filter(|&&i| i != 0).count() as f64;
    let ratio = count(&shape) / count(&filled);
    assert!((ratio - 0.75).abs() < 0.02, "covered {ratio} of its box");

    // Laid flat 2 m above a floor, under a light leaning along -X: the shadow
    // is the L moved by 4 m, notch included.
    let scene = json!({"version":"2",
        "camera":{"position":[-2,40,0.75],"target":[-2,0,0.75],"up":[0,0,-1],"fov":20},
        "lights":[{"kind":"directional","direction":[-2,-1,0],"intensity":3,"castsShadow":true}],
        "nodes":[
            {"id":"floor","primitive":{"kind":"plane","width":40,"depth":40},"receivesShadow":true},
            {"id":"l","mesh":soup(&prism(&L, 0.1)),"position":[0,2,0],"rotation":[90,0,0],
             "castsShadow":true}]});
    let g = frames(&[&scene], 160, 160);
    let px = |x: f64, z: f64| below(-2., 0.75, 40., 20., 160, [x, z]);
    let light = |i: usize| g.color[i][1];
    for p in [
        px(-3.5, 0.5),
        px(-2.5, 0.5),
        px(-3.5, 1.5),
        px(-2.5, 1.5),
        px(-6., 0.5),
    ] {
        assert_eq!(g.ids[p], 1, "floor pixel");
    }
    let lit = light(px(-6., 0.5));
    assert!(lit > 0.1);
    for shadowed in [px(-3.5, 0.5), px(-2.5, 0.5), px(-3.5, 1.5)] {
        assert_eq!(light(shadowed), 0., "under the L");
    }
    let notch = light(px(-2.5, 1.5));
    assert!(
        (notch - lit).abs() < 0.01 * lit,
        "through the notch: {notch} vs {lit}"
    );
    assert_eq!(g.ids[px(0.5, 0.5)], 2);
}

#[test]
fn instances_of_a_mesh_are_separate_objects_with_their_own_transform() {
    let rows: Vec<_> = (0..5)
        .map(|i| json!({"position":[f64::from(i) * 3. - 6., 0, 0],"rotation":[0,0,f64::from(i) * 90.]}))
        .collect();
    let scene = json!({"version":"2","camera":{"position":[0,0,40],"target":[0,0,0],"fov":12},
        "nodes":[{"id":"l","mesh":soup(&prism(&L, 0.1)),"instances":rows}]});
    let ids = primary_surfaces(&scene.to_string(), 200, 60).unwrap();
    let ids = &ids[..200 * 60];
    let count = |id: u32| ids.iter().filter(|&&i| i == id).count();
    let areas: Vec<_> = (1..=5).map(count).collect();
    assert!(areas.iter().all(|&a| a > 100), "{areas:?}");
    assert!(
        areas.iter().all(|&a| a.abs_diff(areas[0]) * 3 < areas[0]),
        "{areas:?}"
    );
    assert_eq!(count(6), 0);
    // Each quarter turn moves the notch to another corner of its cell.
    let k = 30. / (39.9 * 6f64.to_radians().tan());
    let at = |x: f64, y: f64| (30. - y * k) as usize * 200 + (100. + x * k) as usize;
    assert_eq!(ids[at(-6. + 1.5, 1.5)], 0);
    assert_eq!(ids[at(-6. + 0.5, 0.5)], 1);
    assert_eq!(ids[at(-3. - 1.5, 1.5)], 0);
    assert_eq!(ids[at(-3. - 0.5, 0.5)], 2);
    assert_eq!(ids[at(-1.5, -1.5)], 0);
    assert_eq!(ids[at(-0.5, -0.5)], 3);
}

#[test]
fn winding_and_double_sided_decide_which_face_is_seen() {
    let view = |mesh: Value, material: Value, z: f64| {
        let scene = json!({"version":"2","camera":{"position":[0,0,z],"target":[0,0,0]},
            "materials":[material],"nodes":[{"id":"t","mesh":mesh,"material":"m"}]});
        primary_surfaces(&scene.to_string(), 9, 9).unwrap()[40]
    };
    let triangle = |winding: Option<&str>| {
        let mut m = json!({"positions":[-1,-1,0, 1,-1,0, 0,1,0],"indices":[0,1,2]});
        if let Some(w) = winding {
            m["winding"] = json!(w);
        }
        m
    };
    let plain = json!({"id":"m"});
    // Counter-clockwise by default: the face looks towards +Z.
    assert_eq!(view(triangle(None), plain.clone(), 5.), 1);
    assert_eq!(view(triangle(Some("ccw")), plain.clone(), 5.), 1);
    assert_eq!(view(triangle(None), plain.clone(), -5.), 0);
    assert_eq!(view(triangle(Some("cw")), plain.clone(), 5.), 0);
    assert_eq!(view(triangle(Some("cw")), plain, -5.), 1);
    let both = json!({"id":"m","doubleSided":true});
    assert_eq!(view(triangle(None), both.clone(), -5.), 1);
    assert_eq!(view(triangle(Some("cw")), both, 5.), 1);
}

#[test]
fn shared_vertices_shade_smooth_and_authored_normals_win() {
    // A coarse sphere: 24 by 12 quads with shared vertices.
    let (cols, rows) = (24usize, 12usize);
    let mut positions = Vec::new();
    let mut normals = Vec::new();
    for r in 0..=rows {
        let polar = std::f64::consts::PI * r as f64 / rows as f64;
        for c in 0..cols {
            let turn = std::f64::consts::TAU * c as f64 / cols as f64;
            let p = [
                polar.sin() * turn.cos(),
                polar.cos(),
                polar.sin() * turn.sin(),
            ];
            positions.extend(p);
            normals.extend(p);
        }
    }
    let mut indices = Vec::new();
    for r in 0..rows {
        for c in 0..cols {
            let (a, b) = (r * cols + c, r * cols + (c + 1) % cols);
            let (d, e) = (a + cols, b + cols);
            indices.extend([a, b, d, b, e, d]);
        }
    }
    let scene = |shape: Value| {
        let mut node = json!({"id":"ball","material":"m"});
        node.as_object_mut()
            .unwrap()
            .extend(shape.as_object().unwrap().clone());
        json!({"version":"2","camera":{"position":[0,0,6],"target":[0,0,0],"fov":25},
            "lights":[{"kind":"directional","direction":[-1,-1,-2],"intensity":3}],
            "materials":[{"id":"m","baseColor":[0.8,0.8,0.8],"roughness":1}],"nodes":[node]})
    };
    let mesh = |normals: Option<&Vec<f64>>| {
        let mut m = json!({"positions": positions, "indices": indices});
        if let Some(n) = normals {
            m["normals"] = json!(n);
        }
        scene(json!({ "mesh": m }))
    };
    let exact = frames(
        &[&scene(json!({"primitive":{"kind":"sphere","radius":1}}))],
        64,
        64,
    );
    let error = |g: &Guides| {
        let (mut sum, mut n) = (0f64, 0);
        for i in 0..g.ids.len() {
            if g.ids[i] == 1 && exact.ids[i] == 1 {
                sum += f64::from((g.color[i][0] - exact.color[i][0]).abs());
                n += 1;
            }
        }
        assert!(n > 500);
        sum / f64::from(n)
    };
    let authored = error(&frames(&[&mesh(Some(&normals))], 64, 64));
    let computed = error(&frames(&[&mesh(None)], 64, 64));
    // Faceted, each of the 288 quads would be one flat tone.
    let flat = {
        let triangles: Vec<Triangle> = indices
            .as_chunks::<3>()
            .0
            .iter()
            .map(|t| t.map(|i| V::from_slice(&positions[i * 3..i * 3 + 3])))
            .collect();
        error(&frames(
            &[&scene(json!({"mesh": soup(&triangles)}))],
            64,
            64,
        ))
    };
    assert!(authored < 0.01, "authored normals: {authored}");
    assert!(computed < 0.03, "computed normals: {computed}");
    assert!(flat > 2. * computed, "flat {flat} vs smooth {computed}");
}

#[test]
fn degenerate_meshes_are_refused_with_a_reason_or_lose_only_the_bad_triangle() {
    let scene = |mesh: Value, material: Value| {
        json!({"version":"2","camera":{"position":[0,0,5],"target":[0,0,0]},
            "materials":[material],"nodes":[{"id":"t","mesh":mesh,"material":"m"}]})
        .to_string()
    };
    let plain = json!({"id":"m"});
    let refused =
        |mesh: Value, material: Value| render_json(&scene(mesh, material), 8, 8).unwrap_err();
    let p = json!([-1, -1, 0, 1, -1, 0, 0, 1, 0, 3, -1, 0]);
    // An index past the last vertex, a fractional one, a dangling one.
    for indices in [json!([0, 1, 4]), json!([0, 1, 1.5]), json!([0, 1])] {
        let why = refused(json!({"positions": p, "indices": indices}), plain.clone());
        assert!(why.contains("mesh.indices"), "{why}");
    }
    // Nothing but zero-area triangles: repeated corner, collinear corners.
    let why = refused(
        json!({"positions": p, "indices": [0, 1, 1, 0, 1, 3]}),
        plain.clone(),
    );
    assert!(why.contains("no triangle with a nonzero area"), "{why}");
    // One of them among sound triangles is skipped; the rest is traced.
    let mixed = scene(
        json!({"positions": p, "indices": [0, 1, 1, 0, 1, 2, 0, 1, 3]}),
        plain.clone(),
    );
    let sound = scene(json!({"positions": p, "indices": [0, 1, 2]}), plain.clone());
    assert_eq!(
        primary_surfaces(&mixed, 16, 16).unwrap(),
        primary_surfaces(&sound, 16, 16).unwrap()
    );
    assert!(primary_surfaces(&sound, 16, 16).unwrap()[..256].contains(&1));
    // Glass needs an inside.
    let glass = json!({"id":"m","transmission":1});
    let open = soup(&prism(&L, 0.5)[..10]);
    assert!(refused(open, glass.clone()).contains("closed solid"));
    let mut inward = soup(&prism(&L, 0.5));
    inward["winding"] = json!("cw");
    assert!(refused(inward, glass.clone()).contains("closed solid"));
    assert!(render_json(&scene(soup(&prism(&L, 0.5)), glass), 8, 8).is_ok());
    let bad = json!({"positions": p, "indices": [0, 1, 2], "winding": "left"});
    assert!(refused(bad, plain).contains("winding"));
}

#[test]
fn a_glass_mesh_absorbs_along_its_true_chords_even_where_it_is_not_convex() {
    // Looking down +X through the L: 2 m of glass low, 1 m high.
    let scene = |y: f64| {
        json!({"version":"2","camera":{"position":[9,y,0],"target":[0,y,0],"fov":20},"lights":[],
            "materials":[
                {"id":"glass","ior":1,"transmission":1,"thickness":0.1,
                 "attenuationColor":[0.5,0.25,1],"attenuationDistance":1},
                {"id":"white","emissive":"#fff"}],
            "nodes":[
                {"id":"lens","material":"glass","mesh":soup(&prism(&L, 0.5))},
                {"id":"screen","material":"white","position":[-3,1,0],
                 "primitive":{"kind":"box","width":0.2,"height":6,"depth":6}}]})
    };
    let centre = |y: f64| frames(&[&scene(y)], 1, 1).color[0];
    assert_eq!(centre(0.5), [0.25, 0.0625, 1.]);
    assert_eq!(centre(1.5), [0.5, 0.25, 1.]);
    assert_eq!(centre(2.5), [1.; 3]);
}
