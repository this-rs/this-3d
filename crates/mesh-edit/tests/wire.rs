use serde_json::{Value, json};
use this_3d_mesh_edit::wire::edit_mesh_json;

fn request(operation: Value) -> Value {
    json!({
        "version": 1,
        "mesh": {
            "positions": [[0,0,0],[1,0,0],[0,1,0]],
            "faces": [{"vertices":[0,1,2],"material":7}],
        },
        "operation":operation,
    })
}
fn run(value: &Value) -> Result<Value, String> {
    let output = edit_mesh_json(&serde_json::to_vec(value).unwrap())?;
    Ok(serde_json::from_slice(&output).unwrap())
}
#[test]
fn edit_then_inspect_without_exposing_material_or_uv_as_missing_nulls() {
    let candidate = run(&request(json!({"kind":"subdivide","levels":2}))).unwrap();
    assert_eq!(candidate["faces"][0]["material"], 7);
    assert!(candidate["faces"][0].get("uv").is_none());
    let mut ask = request(json!({"kind":"inspect"}));
    ask["mesh"] = candidate;
    assert_eq!(run(&ask).unwrap(), json!({"vertices":15,"triangles":16}));
}
#[test]
fn refuses_unknown_fields_and_limits_without_returning_a_partial_document() {
    let mut ask = request(json!({"kind":"subdivide","levels":1}));
    ask["limits"] = json!({"max_vertices":100,"max_faces":3});
    assert_eq!(run(&ask).unwrap_err(), "Budget");
    ask["limits"] = json!({"max_vertices":240001,"max_faces":100});
    assert_eq!(
        run(&ask).unwrap_err(),
        "mesh request cannot raise host limits"
    );
    ask["mesh"]["faces"][0]["skin"] = json!([]);
    assert!(run(&ask).unwrap_err().contains("unknown field"));
}
