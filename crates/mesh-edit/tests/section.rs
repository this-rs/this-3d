use serde_json::{Value, json};
use this_3d_mesh_edit::wire::edit_mesh_json;
fn cut(positions: Vec<[f64; 3]>, faces: Vec<[usize; 4]>, at: f64) -> Result<Value, String> {
    let faces: Vec<_> = faces
        .into_iter()
        .map(|vertices| json!({"vertices":vertices}))
        .collect();
    let req = json!({"version":1,"mesh":{"positions":positions,"faces":faces},"operation":{"kind":"section","axis":"z","at_m":at}});
    Ok(serde_json::from_slice(&edit_mesh_json(&serde_json::to_vec(&req).unwrap())?).unwrap())
}
fn vertices(hole: bool) -> Vec<[f64; 3]> {
    let mut p = Vec::new();
    for z in [0., 2.] {
        for [x, y] in [[0., 0.], [8., 0.], [8., 6.], [0., 6.]] {
            p.push([x, y, z]);
        }
    }
    if hole {
        for z in [0., 2.] {
            for [x, y] in [[2., 2.], [5., 2.], [5., 4.], [2., 4.]] {
                p.push([x, y, z]);
            }
        }
    }
    p
}
#[test]
fn box_area_perimeter_and_ambiguity() {
    let faces = vec![
        [0, 3, 2, 1],
        [4, 5, 6, 7],
        [0, 1, 5, 4],
        [1, 2, 6, 5],
        [2, 3, 7, 6],
        [3, 0, 4, 7],
    ];
    let a = cut(vertices(false), faces.clone(), 0.45).unwrap();
    assert_eq!(a["algebraic_area_m2"], 48.);
    assert_eq!(a["perimeter_m"], 28.);
    assert_eq!(a["loops_m"].as_array().unwrap().len(), 1);
    assert_eq!(
        cut(vertices(false), faces.clone(), -1.).unwrap()["loops_m"],
        json!([])
    );
    assert!(
        cut(vertices(false), faces.clone(), 0.)
            .unwrap_err()
            .contains("coplanar")
    );
    assert!(
        cut(vertices(false), faces[..5].to_vec(), 0.45)
            .unwrap_err()
            .contains("closed")
    );
}
#[test]
fn through_hole_subtracts_oriented_inner_contour() {
    let mut faces = Vec::new();
    for i in 0..4 {
        let j = (i + 1) % 4;
        faces.extend([
            [i, j, j + 4, i + 4],
            [i + 8, i + 12, j + 12, j + 8],
            [i + 4, j + 4, j + 12, i + 12],
            [i, i + 8, j + 8, j],
        ]);
    }
    let a = cut(vertices(true), faces, 1.).unwrap();
    assert_eq!(a["algebraic_area_m2"], 42.);
    assert_eq!(a["perimeter_m"], 38.);
    assert_eq!(a["signed_areas_m2"], json!([48., -6.]));
}
