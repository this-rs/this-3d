use serde_json::{Value, json};
use this_3d_mesh_edit::wire::edit_mesh_json;

fn run(request: Value) -> Result<Value, String> {
    edit_mesh_json(&serde_json::to_vec(&request).unwrap())
        .map(|bytes| serde_json::from_slice(&bytes).unwrap())
}

fn triangle(z: f64) -> Value {
    json!({
        "positions":[[0.,0.,z],[1.,0.,z],[0.,1.,z]],
        "faces":[{"vertices":[0,1,2]}]
    })
}

#[test]
fn distance_has_metre_points_and_stable_input_face_ids() {
    let a = triangle(0.);
    let b = triangle(0.25);
    for (first, second, elevations) in [
        (&a, &b, [0., 0.25]),
        (&b, &a, [0.25, 0.]),
        (&a, &a, [0., 0.]),
    ] {
        let result = run(json!({
            "version":1,"mesh":first,
            "operation":{"kind":"surface_clearance","other":second,"max_face_pairs":1}
        }))
        .unwrap();
        assert_eq!(result["semantics"], "unsigned_static_triangle_surface");
        assert_eq!(result["point_a_m"][2], elevations[0]);
        assert_eq!(result["point_b_m"][2], elevations[1]);
        assert_eq!(result["face_a"], 0);
        assert_eq!(result["face_b"], 0);
        let distance: f64 = elevations[0] - elevations[1];
        assert_eq!(result["distance_m"], distance.abs());
        assert!(result.get("mesh").is_none());
    }
}

#[test]
fn budgets_unknown_fields_and_second_surface_errors_fail_closed() {
    let first = triangle(0.);
    let mut twice = triangle(1.);
    twice["faces"]
        .as_array_mut()
        .unwrap()
        .push(json!({"vertices":[0,1,2]}));
    let invalid = json!({"positions":[[0,0,1],[1,0,1],[0,1,1]],"faces":[{"vertices":[0,1,6]}]});
    let quad =
        json!({"positions":[[0,0,1],[1,0,1],[1,1,1],[0,1,1]],"faces":[{"vertices":[0,1,2,3]}]});
    for (other, cap, expect) in [
        (&twice, json!(1), "budget"),
        (&twice, json!(65_537), "1..=65536"),
        (&twice, json!(0), "1..=65536"),
        (&twice, json!(1.5), "optional integer"),
        (&invalid, json!(1), "side: B"),
        (&quad, json!(1), "requires indexed triangles"),
    ] {
        let err = run(json!({"version":1,"mesh":first,
            "operation":{"kind":"surface_clearance","other":other,"max_face_pairs":cap}}))
        .unwrap_err();
        let needle = if expect == "requires indexed triangles" {
            "needs indexed triangles"
        } else {
            expect
        };
        assert!(err.contains(needle), "{err}");
    }
    let fail = run(json!({"version":1,"mesh":first,
        "operation":{"kind":"surface_clearance","other":twice},"limits":{"max_vertices":4,"max_faces":1}})).unwrap_err();
    assert!(fail.contains("budget"));
    let fail = run(json!({"version":1,"mesh":first,
        "operation":{"kind":"surface_clearance","other":first,"movement":[0,0,1]}}))
    .unwrap_err();
    assert!(fail.contains("expected other"));
}

#[test]
fn focused_discovery_says_surface_not_solid() {
    let value =
        run(json!({"version":1,"operation":{"kind":"operations","name":"surface_clearance"}}))
            .unwrap();
    let row = &value["operations"][0];
    assert_eq!(row["fields"], json!(["other", "max_face_pairs"]));
    assert!(row["help"].as_str().unwrap().contains("not occupancy"));
}
