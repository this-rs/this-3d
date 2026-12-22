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

/// The three orthographic views: where from, and which way is up.
const FRONT: [[f64; 3]; 2] = [[0., 0., 10.], [0., 1., 0.]];
const SIDE: [[f64; 3]; 2] = [[10., 0., 0.], [0., 1., 0.]];
const TOP: [[f64; 3]; 2] = [[0., 10., 0.], [0., 0., -1.]];

/// Which pixels a node covers, from the top left.
fn covered(node: Value, [position, up]: [[f64; 3]; 2]) -> Vec<bool> {
    let mut node = node;
    node["id"] = "shape".into();
    let doc = json!({"version":"2",
        "camera":{"kind":"orthographic","position":position,"target":[0,0,0],"up":up,
            "left":-1.5,"right":1.5,"bottom":-1.5,"top":1.5,"far":50},
        "lights":[{"kind":"ambient"}],
        "nodes":[node]});
    let mut words = primary_surfaces(&doc.to_string(), SIZE, SIZE).unwrap();
    words.truncate((SIZE * SIZE) as usize);
    words.into_iter().map(|id| id != 0).collect()
}

/// Half extents of the silhouette along the image X and Y axes, in metres,
/// or None when nothing is visible.
fn silhouette(node: Value, view: [[f64; 3]; 2]) -> Option<(f64, f64)> {
    let (mut x0, mut x1, mut y0, mut y1) = (u32::MAX, 0, u32::MAX, 0);
    for (i, _) in covered(node, view)
        .iter()
        .enumerate()
        .filter(|(_, hit)| **hit)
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
    extents(json!({"primitive":primitive}))
}
fn extents(node: Value) -> [f64; 3] {
    let [front, side, top] = [FRONT, SIDE, TOP].map(|view| silhouette(node.clone(), view));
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
fn every_primitive_is_drawn_at_the_extents_of_the_contract() {
    let cases: Vec<Value> = serde_json::from_str(FIXTURE).unwrap();
    assert_eq!(cases.len(), 14);
    for case in &cases {
        let (name, half) = (&case["name"], &case["half"]);
        let straight = measured(&case["primitive"]);
        assert!(
            agrees(straight, half),
            "{name}: {straight:?}, contract {half}"
        );
        // 120 degrees about (1,1,1) leaves no axis in place: X goes to Y, Y
        // to Z and Z to X.
        let turned = extents(json!({"primitive":case["primitive"],"quaternion":[0.5,0.5,0.5,0.5]}));
        let half = json!([half[2], half[0], half[1]]);
        assert!(
            agrees(turned, &half),
            "{name} turned: {turned:?}, contract {half}"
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
    assert!(silhouette(json!({"primitive":{"kind":"quad"}}), SIDE).is_none());
    assert!(silhouette(json!({"primitive":{"kind":"plane"}}), FRONT).is_none());
    // A capsule is not the cylinder of its height nor of its volume, and an
    // arrow is not its shaft.
    let capsule = json!([0.3, 0.9, 0.3]);
    for height in [1.2, 1.6] {
        let flat = json!({"kind":"cylinder","radius":0.3,"height":height});
        assert!(!agrees(measured(&flat), &capsule));
    }
    let shaft = json!({"kind":"cylinder","radius":0.1,"height":2});
    assert!(!agrees(measured(&shaft), &json!([0.26, 1.0, 0.26])));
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

/// Convex outline of points on the image plane, counter-clockwise.
fn hull(mut points: Vec<[f64; 2]>) -> Vec<[f64; 2]> {
    points.sort_by(|a, b| a[0].total_cmp(&b[0]).then(a[1].total_cmp(&b[1])));
    let half = |points: &mut dyn Iterator<Item = [f64; 2]>| {
        let mut chain: Vec<[f64; 2]> = Vec::new();
        for p in points {
            while let [.., a, b] = chain[..]
                && (b[0] - a[0]) * (p[1] - a[1]) <= (b[1] - a[1]) * (p[0] - a[0])
            {
                chain.pop();
            }
            chain.push(p);
        }
        chain.pop();
        chain
    };
    let mut out = half(&mut points.iter().copied());
    out.extend(half(&mut points.iter().rev().copied()));
    out
}

/// Where the horizontal line at `y` crosses a convex outline.
fn span(outline: &[[f64; 2]], y: f64) -> Option<[f64; 2]> {
    let next = outline.iter().cycle().skip(1);
    outline
        .iter()
        .zip(next)
        .filter(|(a, b)| (a[1] < y) != (b[1] < y))
        .map(|(a, b)| a[0] + (y - a[1]) / (b[1] - a[1]) * (b[0] - a[0]))
        .fold(None, |found, x| {
            let [left, right] = found.unwrap_or([x, x]);
            Some([x.min(left), x.max(right)])
        })
}

/// The whole outline of a capsule and of an arrow, whatever their pose and
/// scale. The expected one never meets the renderer: it is the convex outline
/// of points of the contract's surface, carried by the authored transform.
#[test]
fn a_capsule_and_an_arrow_cover_exactly_the_outline_of_the_contract() {
    // An image pixel is a centimetre; its centre is decided to a millimetre.
    const TOLERANCE: f64 = 0.001;
    let around = |radius: f64, y: f64| {
        (0..180).map(move |i| {
            let a = 2. * f64::from(i).to_radians();
            [radius * a.cos(), y, radius * a.sin()]
        })
    };
    let ball = |r: f64, y: f64| {
        (0..=90).flat_map(move |i| {
            let a = 2. * f64::from(i).to_radians() - std::f64::consts::FRAC_PI_2;
            around(r * a.cos(), y + r * a.sin())
        })
    };
    // Convex parts: their outlines together are the outline of the solid.
    let capsule: Vec<Vec<[f64; 3]>> = vec![ball(0.3, 0.6).chain(ball(0.3, -0.6)).collect()];
    let arrow = vec![
        around(0.1, -1.).chain(around(0.1, 0.34)).collect(),
        around(0.26, 0.34).chain([[0., 1., 0.]]).collect(),
    ];
    for (primitive, parts) in [
        (
            json!({"kind":"capsule","radius":0.3,"halfHeight":0.6}),
            capsule,
        ),
        (json!({"kind":"arrow","length":2,"radius":0.1}), arrow),
    ] {
        for (quaternion, scale) in [
            ([0., 0., 0., 1.], [1., 1., 1.]),
            ([0.5, 0.5, 0.5, 0.5], [1., 1., 1.]),
            ([0.18, 0.36, 0.54, 0.74], [1., 1., 1.]),
            ([-0.6, 0.2, 0.1, 0.76], [1.8, 0.7, 0.6]),
        ] {
            let length = quaternion.iter().map(|q: &f64| q * q).sum::<f64>().sqrt();
            let [x, y, z, w] = quaternion.map(|q| q / length);
            // Columns of the rotation, written out rather than borrowed.
            let axes = [
                [
                    1. - 2. * (y * y + z * z),
                    2. * (x * y + z * w),
                    2. * (x * z - y * w),
                ],
                [
                    2. * (x * y - z * w),
                    1. - 2. * (x * x + z * z),
                    2. * (y * z + x * w),
                ],
                [
                    2. * (x * z + y * w),
                    2. * (y * z - x * w),
                    1. - 2. * (x * x + y * y),
                ],
            ];
            let world = |p: &[f64; 3]| -> [f64; 3] {
                std::array::from_fn(|k| (0..3).map(|i| axes[i][k] * p[i] * scale[i]).sum())
            };
            // World axes seen right and up on each image.
            for (view, right, up) in [
                (FRONT, [1., 0., 0.], [0., 1., 0.]),
                (SIDE, [0., 0., -1.], [0., 1., 0.]),
                (TOP, [1., 0., 0.], [0., 0., -1.]),
            ] {
                let dot = |a: [f64; 3], b: [f64; 3]| a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
                let outlines: Vec<_> = parts
                    .iter()
                    .map(|part| {
                        let flat = part.iter().map(world).map(|p| [dot(p, right), dot(p, up)]);
                        hull(flat.collect())
                    })
                    .collect();
                let node = json!({"primitive":primitive,"quaternion":[x, y, z, w],"scale":scale});
                let image = covered(node, view);
                let at = |p: usize| (p as f64 + 0.5) * METRES_PER_PIXEL - 1.5;
                let mut inside = 0;
                for (row, pixels) in image.chunks(SIZE as usize).enumerate() {
                    let around = [-TOLERANCE, 0., TOLERANCE];
                    let spans: Vec<_> = around
                        .into_iter()
                        .map(|dy| {
                            outlines
                                .iter()
                                .filter_map(|o| span(o, dy - at(row)))
                                .collect()
                        })
                        .collect::<Vec<Vec<_>>>();
                    for (column, &hit) in pixels.iter().enumerate() {
                        // Only a pixel whose surroundings all agree is decided.
                        let covers = spans.iter().flat_map(|line| {
                            around.map(|dx| {
                                let x = at(column) + dx;
                                line.iter().any(|[left, right]| *left < x && x < *right)
                            })
                        });
                        let votes = covers.filter(|inside| *inside).count();
                        inside += u32::from(hit);
                        assert!(
                            if hit { votes > 0 } else { votes < 9 },
                            "{primitive} {quaternion:?} {scale:?} {view:?}: \
                             pixel {column},{row} is {hit}, {votes} of 9 points inside"
                        );
                    }
                }
                assert!(inside > 200, "{inside} pixels");
            }
        }
    }
}
