use serde_json::{Value, json};
use this_3d_mesh_edit::wire::edit_mesh_json;

fn wire(mesh: Value, op: &str) -> Result<Value, String> {
    let request = json!({"version":1,"mesh":mesh,"operation":{"kind":op}});
    serde_json::from_slice(&edit_mesh_json(&serde_json::to_vec(&request).unwrap())?)
        .map_err(|e| e.to_string())
}

#[test]
fn polygon_box_and_isolated_vertex_have_analytic_measurements() {
    let mesh = json!({
        "positions":[[980,0,0],[982,0,0],[982,3,0],[980,3,0],
                     [980,0,4],[982,0,4],[982,3,4],[980,3,4],[0,42,0]],
        "faces":[[0,3,2,1],[4,5,6,7],[0,1,5,4],[1,2,6,5],[2,3,7,6],[3,0,4,7]]
    });
    let convert = |mut mesh: Value| {
        for face in mesh["faces"].as_array_mut().unwrap() {
            *face = json!({"vertices":face});
        }
        mesh
    };
    let m = wire(convert(mesh.clone()), "measure").unwrap();
    assert_eq!(m["size_m"], json!([2., 3., 4.]));
    assert_eq!(m["surface_m2"], 52.);
    assert_eq!(m["signed_volume_m3"], 24.);
    assert_eq!(m["triangles"], 12);
    assert_eq!(m["boundary_edges"], 0);
    assert_eq!(m["unused_vertices"], 1);
    let mut reversed = mesh;
    for face in reversed["faces"].as_array_mut().unwrap() {
        face.as_array_mut().unwrap().reverse();
    }
    assert_eq!(
        wire(convert(reversed), "measure").unwrap()["signed_volume_m3"],
        -24.
    );
}

#[test]
fn disconnected_open_faces_are_measured_but_do_not_get_a_volume() {
    let mut mesh = json!({
        "positions":[[0,0,0],[3,0,0],[0,4,0],[0,0,1],[3,0,1],[0,4,1]],
        "faces":[{"vertices":[0,1,2]},{"vertices":[3,4,5]}]
    });
    let m = wire(mesh.clone(), "measure").unwrap();
    assert_eq!(m["surface_m2"], 12.);
    assert_eq!(m["components"], 2);
    assert_eq!(m["boundary_edges"], 6);
    assert!(m["signed_volume_m3"].is_null());
    assert_eq!(
        wire(mesh.clone(), "inspect").unwrap(),
        json!({"vertices":6,"triangles":2})
    );
    mesh["positions"][2] = json!([1, 0, 0]);
    assert!(wire(mesh, "measure").is_err());
}
