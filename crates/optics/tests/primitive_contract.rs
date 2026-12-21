//! The seven SceneV2 primitives as this renderer actually draws them,
//! measured as orthographic silhouettes and compared with the shared
//! contract fixture. The web side of the same witness is
//! web/test/scene-primitives.test.mjs, which loads the same file.
use serde_json::{Value, json};
use this_3d_optics::primary_surfaces;

const FIXTURE: &str = include_str!("fixtures/primitive-contract.json");
// 300 pixels over 3 metres: one pixel is one centimetre.
const SIZE: u32 = 300;
const METRES_PER_PIXEL: f64 = 0.01;
// A silhouette edge lands within one pixel of the true edge on each side.
const TOLERANCE: f64 = 0.011;

/// Half extents of the silhouette along the image X and Y axes, in metres,
/// or None when nothing is visible.
fn silhouette(primitive: &Value, position: [f64; 3], up: [f64; 3]) -> Option<(f64, f64)> {
    let doc = json!({"version":"2",
        "camera":{"kind":"orthographic","position":position,"target":[0,0,0],"up":up,
            "left":-1.5,"right":1.5,"bottom":-1.5,"top":1.5,"far":50},
        "lights":[{"kind":"ambient"}],
        "nodes":[{"id":"shape","primitive":primitive}]});
    let words = primary_surfaces(&doc.to_string(), SIZE, SIZE).unwrap();
    let (mut x0, mut x1, mut y0, mut y1) = (u32::MAX, 0, u32::MAX, 0);
    for (i, _) in words[..(SIZE * SIZE) as usize]
        .iter()
        .enumerate()
        .filter(|&(_, &id)| id != 0)
    {
        let (x, y) = (i as u32 % SIZE, i as u32 / SIZE);
        (x0, x1, y0, y1) = (x0.min(x), x1.max(x), y0.min(y), y1.max(y));
    }
    (x0 != u32::MAX).then(|| {
        (
            f64::from(x1 - x0 + 1) * METRES_PER_PIXEL / 2.,
            f64::from(y1 - y0 + 1) * METRES_PER_PIXEL / 2.,
        )
    })
}

/// Measured half extents [x, y, z]; an axis no view can see is zero.
fn measured(primitive: &Value) -> [f64; 3] {
    let front = silhouette(primitive, [0., 0., 10.], [0., 1., 0.]);
    let side = silhouette(primitive, [10., 0., 0.], [0., 1., 0.]);
    let top = silhouette(primitive, [0., 10., 0.], [0., 0., -1.]);
    let pick = |a: Option<f64>, b: Option<f64>| a.or(b).unwrap_or(0.);
    [
        pick(front.map(|v| v.0), top.map(|v| v.0)),
        pick(front.map(|v| v.1), side.map(|v| v.1)),
        pick(side.map(|v| v.0), top.map(|v| v.1)),
    ]
}

fn agrees(measured: [f64; 3], expected: &Value) -> bool {
    (0..3).all(|axis| (measured[axis] - expected[axis].as_f64().unwrap()).abs() <= TOLERANCE)
}

#[test]
fn every_primitive_is_drawn_at_its_declared_stand_in_extents() {
    let cases: Vec<Value> = serde_json::from_str(FIXTURE).unwrap();
    assert_eq!(cases.len(), 14);
    for case in &cases {
        let got = measured(&case["primitive"]);
        assert!(
            agrees(got, &case["optics"]["half"]),
            "{}: measured {got:?}, declared {}",
            case["name"],
            case["optics"]["half"]
        );
        // A gap is declared exactly when this renderer does not draw the
        // authored extents.
        assert_eq!(
            case["optics"].get("gap").is_some(),
            !agrees(got, &case["half"]),
            "{}: gap declaration does not match the measurement",
            case["name"]
        );
    }
    // Every kind appears, parametrized and with its defaults.
    for kind in [
        "box", "sphere", "cylinder", "capsule", "plane", "quad", "arrow",
    ] {
        assert_eq!(
            cases
                .iter()
                .filter(|c| c["primitive"]["kind"] == kind)
                .count(),
            2,
            "{kind}"
        );
    }
}

#[test]
fn a_wrong_half_height_axis_or_pivot_is_measured_not_assumed() {
    let cylinder = json!({"kind":"cylinder","radius":0.5,"height":1.6});
    let expected = json!([0.5, 0.8, 0.5]);
    assert!(agrees(measured(&cylinder), &expected));
    // Height taken for a half height.
    assert!(!agrees(
        measured(&json!({"kind":"cylinder","radius":0.5,"height":3.2})),
        &expected
    ));
    // Quad and plane are not interchangeable: their zero axis differs.
    let quad = measured(&json!({"kind":"quad","width":1.6,"height":2.2}));
    let plane = measured(&json!({"kind":"plane","width":1.6,"depth":2.2}));
    assert!(agrees(quad, &json!([0.8, 1.1, 0.0])) && agrees(plane, &json!([0.8, 0.0, 1.1])));
    assert!(!agrees(plane, &json!([0.8, 1.1, 0.0])));
    // A surface seen edge-on covers no pixel at all.
    assert!(silhouette(&json!({"kind":"quad"}), [10., 0., 0.], [0., 1., 0.]).is_none());
    assert!(silhouette(&json!({"kind":"plane"}), [0., 0., 10.], [0., 1., 0.]).is_none());
    // The pivot is the centre: the silhouette is symmetric about the view axis.
    let doc = json!({"version":"2",
        "camera":{"kind":"orthographic","position":[0,0,10],"target":[0,0,0],
            "left":-1.5,"right":1.5,"bottom":-1.5,"top":1.5,"far":50},
        "lights":[{"kind":"ambient"}],
        "nodes":[{"id":"shape","primitive":{"kind":"box","width":1.2,"height":0.8,"depth":2}}]});
    let words = primary_surfaces(&doc.to_string(), SIZE, SIZE).unwrap();
    let ids = &words[..(SIZE * SIZE) as usize];
    let hit = |x: u32, y: u32| ids[(y * SIZE + x) as usize] != 0;
    // 1.2 m wide and 0.8 m tall around pixel (150, 150).
    assert!(hit(91, 111) && hit(208, 188) && !hit(88, 150) && !hit(211, 150));
    assert!(!hit(150, 108) && !hit(150, 191));
}
