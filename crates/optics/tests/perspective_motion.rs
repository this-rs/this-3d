//! Perspective camera, a turning non-convex mesh and a ball crossing in front
//! of it: the tracer's first surfaces against those of the Three scene, over
//! four frames, then once more between tight clip planes. Silhouette (IDs)
//! and depth are judged separately.
//!
//! The reference is `fixtures/perspective-motion.json`, written by
//! `web/examples/render-contract/generate.mjs` from a CPU ray cast through
//! the camera Three is given. `web/test/render-contract.test.mjs` regenerates
//! it and checks the same closed-form anchors on the web side.
use serde_json::{Value, json};
use this_3d_optics::primary_surfaces;

const FIXTURE: &str = include_str!("fixtures/perspective-motion.json");

struct Surfaces {
    ids: Vec<u32>,
    depth: Vec<f64>,
}

#[derive(Debug)]
struct Report {
    /// Pixels whose ID differs from the reference.
    mismatched: usize,
    /// Those that do not touch an ID boundary of the reference.
    off_edge: usize,
    /// Largest depth difference per node, where the IDs agree.
    worst: Vec<f64>,
    /// Pixels whose depth leaves the band declared for their node.
    depth_failures: usize,
}

struct Contract {
    width: u32,
    height: u32,
    unit: f64,
    bands: Vec<f64>,
    silhouette: usize,
    frames: Vec<Value>,
}

fn contract() -> Contract {
    let doc: Value = serde_json::from_str(FIXTURE).unwrap();
    // IDs follow the lexical order of the node names, as the tracer numbers them.
    let mut names: Vec<&str> = doc["bands"]
        .as_object()
        .unwrap()
        .keys()
        .map(String::as_str)
        .collect();
    names.sort_unstable();
    Contract {
        width: doc["width"].as_u64().unwrap() as u32,
        height: doc["height"].as_u64().unwrap() as u32,
        unit: doc["depthUnit"].as_f64().unwrap(),
        bands: names
            .iter()
            .map(|name| doc["bands"][*name].as_f64().unwrap())
            .collect(),
        silhouette: doc["silhouettePixels"].as_u64().unwrap() as usize,
        frames: doc["frames"].as_array().unwrap().clone(),
    }
}

fn reference(frame: &Value, unit: f64) -> Surfaces {
    let ids = frame["ids"]
        .as_array()
        .unwrap()
        .iter()
        .flat_map(|row| row.as_str().unwrap().bytes().map(|b| u32::from(b - b'0')))
        .collect();
    let depth = frame["depth"]
        .as_array()
        .unwrap()
        .iter()
        .flat_map(|row| row.as_array().unwrap().iter())
        .map(|z| z.as_f64().unwrap() * unit)
        .collect();
    Surfaces { ids, depth }
}

fn traced(scene: &Value, width: u32, height: u32) -> Surfaces {
    let words = primary_surfaces(&scene.to_string(), width, height).unwrap();
    let (ids, depth) = words.split_at((width * height) as usize);
    Surfaces {
        ids: ids.to_vec(),
        depth: depth
            .iter()
            .map(|&bits| f64::from(f32::from_bits(bits)))
            .collect(),
    }
}

fn compare(reference: &Surfaces, candidate: &Surfaces, c: &Contract) -> Report {
    let (w, h) = (c.width as i64, c.height as i64);
    let mut report = Report {
        mismatched: 0,
        off_edge: 0,
        worst: vec![0.; c.bands.len()],
        depth_failures: 0,
    };
    for i in 0..(w * h) as usize {
        let id = reference.ids[i];
        if candidate.ids[i] != id {
            report.mismatched += 1;
            let (x, y) = (i as i64 % w, i as i64 / w);
            let edge = (-1..=1).any(|dy| {
                (-1..=1).any(|dx| {
                    let (u, v) = (x + dx, y + dy);
                    u >= 0 && u < w && v >= 0 && v < h && reference.ids[(v * w + u) as usize] != id
                })
            });
            report.off_edge += usize::from(!edge);
        } else if id != 0 {
            let node = id as usize - 1;
            let error = (candidate.depth[i] - reference.depth[i]).abs();
            report.worst[node] = report.worst[node].max(error);
            // The reference is rounded to half a unit; an f32 depth near 9 m
            // carries about one micrometre.
            report.depth_failures += usize::from(error > c.bands[node] + 0.5 * c.unit + 2e-6);
        }
    }
    report
}

fn agrees(report: &Report, c: &Contract) -> bool {
    report.off_edge == 0 && report.mismatched <= c.silhouette && report.depth_failures == 0
}

#[test]
fn the_tracer_and_the_three_scene_see_the_same_surfaces_in_every_frame() {
    let c = contract();
    assert_eq!((c.width, c.height, c.frames.len()), (48, 32, 5));
    let mut previous: Option<Vec<u32>> = None;
    let mut ball_over_mesh = false;
    for frame in &c.frames {
        let expected = reference(frame, c.unit);
        let got = traced(&frame["scene"], c.width, c.height);
        let report = compare(&expected, &got, &c);
        println!("{}: {report:?}", frame["name"]);
        assert!(agrees(&report, &c), "{}: {report:?}", frame["name"]);
        // Every node is seen, and no two consecutive frames are the same picture.
        // Between the clip planes of the last frame only the wall is left: the
        // ball and the front face of the prism are nearer than the near plane.
        let clipped = frame["name"] == "clip";
        for id in 0..=3 {
            assert_eq!(
                got.ids.contains(&id),
                !(clipped && id >= 2),
                "{}: ID {id}",
                frame["name"]
            );
        }
        if let Some(before) = &previous {
            let moved = before.iter().zip(&got.ids).filter(|(a, b)| a != b).count();
            assert!(
                moved > 100,
                "{}: only {moved} pixels changed",
                frame["name"]
            );
        }
        // Occlusion in motion: somewhere the ball is the pixel right of the mesh.
        ball_over_mesh |= got.ids.windows(2).any(|pair| pair == [2, 3]);
        previous = Some(got.ids);
    }
    assert!(ball_over_mesh, "the ball never crosses the mesh");
}

#[test]
fn the_axis_frame_matches_closed_form_depths_and_pinhole_positions() {
    let c = contract();
    let frame = &c.frames[0];
    assert_eq!(frame["scene"]["camera"]["position"], json!([0, 1, 6]));
    let got = traced(&frame["scene"], c.width, c.height);
    // The wall face is at z = -2.9 and the camera at z = 6, looking down -Z:
    // every wall pixel is 8.9 m ahead, whatever its place in the image. The
    // unrotated prism is 0.4 × 1.6 thick around z = 0: its face is 5.68 m ahead.
    for (i, &id) in got.ids.iter().enumerate() {
        let expected = match id {
            1 => 8.9,
            2 => 5.68,
            _ => continue,
        };
        assert!(
            (got.depth[i] - expected).abs() < 2e-6,
            "pixel {i}: {}",
            got.depth[i]
        );
    }
    // Pinhole with a vertical field of view: f = (H / 2) / tan(fov / 2) pixels
    // at unit depth. The wall spans x = ±4.5 at depth 8.9.
    let f = f64::from(c.height) / 2. / 25f64.to_radians().tan();
    let row = 8 * c.width as usize;
    let wall: Vec<usize> = (0..c.width as usize)
        .filter(|&x| got.ids[row + x] == 1)
        .collect();
    let (left, right) = (
        *wall.first().unwrap() as f64,
        *wall.last().unwrap() as f64 + 1.,
    );
    let half = f * 4.5 / 8.9;
    let centre = f64::from(c.width) / 2.;
    assert!(
        (left - (centre - half)).abs() <= 0.5 && (right - (centre + half)).abs() <= 0.5,
        "wall spans {left}..{right}, pinhole gives {}..{}",
        centre - half,
        centre + half
    );
    // The ball centre is at (1.7, 0.9, 1.2): 4.8 m ahead, right of and below the axis.
    let (mut x, mut y, mut n) = (0., 0., 0.);
    for (i, _) in got.ids.iter().enumerate().filter(|&(_, &id)| id == 3) {
        x += (i as u32 % c.width) as f64 + 0.5;
        y += (i as u32 / c.width) as f64 + 0.5;
        n += 1.;
    }
    let (px, py) = (
        centre + f * 1.7 / 4.8,
        f64::from(c.height) / 2. + f * 0.1 / 4.8,
    );
    assert!(
        (x / n - px).abs() < 0.6 && (y / n - py).abs() < 0.6,
        "ball centroid ({}, {}), pinhole ({px}, {py})",
        x / n,
        y / n
    );
}

#[test]
fn a_changed_projection_orientation_or_depth_meaning_is_detected() {
    let c = contract();
    let frame = &c.frames[1];
    let expected = reference(frame, c.unit);
    let with = |change: &dyn Fn(&mut Value)| {
        let mut scene = frame["scene"].clone();
        change(&mut scene);
        compare(&expected, &traced(&scene, c.width, c.height), &c)
    };
    assert_eq!(frame["scene"]["camera"]["position"][0], json!(1.4));
    assert_eq!(frame["scene"]["nodes"][1]["rotation"][1], json!(35));
    assert_eq!(frame["scene"]["nodes"][1]["position"][2], json!(0.4));
    let cases = [
        (
            "field of view +0.1 degree",
            with(&|s| s["camera"]["fov"] = json!(50.1)),
        ),
        // 2 atan(tan(25 degrees) / 1.5): what 50 degrees across the width would be.
        (
            "field of view read as horizontal",
            with(&|s| s["camera"]["fov"] = json!(34.54)),
        ),
        (
            "up vector reversed",
            with(&|s| s["camera"]["up"] = json!([0, -1, 0])),
        ),
        (
            "camera 2 mm to the side",
            with(&|s| s["camera"]["position"][0] = json!(1.402)),
        ),
        (
            "mesh turned 0.2 degree",
            with(&|s| s["nodes"][1]["rotation"][1] = json!(35.2)),
        ),
        (
            "mesh 1 mm nearer",
            with(&|s| s["nodes"][1]["position"][2] = json!(0.401)),
        ),
        (
            "mesh winding reversed",
            with(&|s| s["nodes"][1]["mesh"]["winding"] = json!("cw")),
        ),
    ];
    for (name, report) in &cases {
        println!("{name}: {report:?}");
        assert!(!agrees(report, &c), "{name} is not detected: {report:?}");
    }
    // Depth along the ray instead of along the camera axis.
    let mut along_ray = traced(&frame["scene"], c.width, c.height);
    let f = f64::from(c.height) / 2. / 25f64.to_radians().tan();
    for (i, z) in along_ray.depth.iter_mut().enumerate() {
        let px = (i as u32 % c.width) as f64 + 0.5 - f64::from(c.width) / 2.;
        let py = (i as u32 / c.width) as f64 + 0.5 - f64::from(c.height) / 2.;
        *z *= (1. + (px * px + py * py) / (f * f)).sqrt();
    }
    let report = compare(&expected, &along_ray, &c);
    println!("depth along the ray: {report:?}");
    assert!(
        report.mismatched == 0 && report.depth_failures > 500,
        "{report:?}"
    );
    // Rows read bottom-up.
    let mut flipped = traced(&frame["scene"], c.width, c.height);
    let rows: Vec<Vec<u32>> = flipped
        .ids
        .chunks(c.width as usize)
        .rev()
        .map(<[u32]>::to_vec)
        .collect();
    flipped.ids = rows.concat();
    assert!(!agrees(&compare(&expected, &flipped, &c), &c));
}
