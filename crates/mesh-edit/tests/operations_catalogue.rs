use serde_json::{Value, json};
use this_3d_mesh_edit::wire::edit_mesh_json;

fn request(operation: Value) -> Result<Value, String> {
    let bytes = serde_json::to_vec(&json!({"version": 1, "operation": operation})).unwrap();
    edit_mesh_json(&bytes).map(|response| serde_json::from_slice(&response).unwrap())
}

#[test]
fn narrow_catalogue_is_derived_from_the_legacy_unfiltered_response() {
    let all = request(json!({"kind":"operations"})).unwrap();
    assert_eq!(all.as_object().unwrap().len(), 3);
    assert_eq!(all["max_stack"], 64);
    assert_eq!(
        all["legacy"],
        json!(["inspect", "subdivide", "subdivide_loop", "sculpt"])
    );
    let rows = all["operations"].as_array().unwrap();

    let summary = request(json!({"kind":"operations", "summary":true})).unwrap();
    assert!(summary.get("operations").is_none());
    assert_eq!(
        summary["read_only"],
        json!([
            "measure",
            "measure_parallel_pin",
            "section",
            "surface_clearance"
        ])
    );
    let families = summary["families"].as_object().unwrap();
    assert!(families.len() > 1);
    let mut total = 0;
    for (family, size) in families {
        let expected: Vec<_> = rows
            .iter()
            .filter(|row| row["family"].as_str() == Some(family))
            .cloned()
            .collect();
        assert_eq!(size.as_u64().unwrap() as usize, expected.len());
        total += expected.len();
        let result = request(json!({"kind":"operations", "family":family})).unwrap();
        assert_eq!(result["operations"], json!(expected));
    }
    assert_eq!(total, rows.len());
    assert!(
        serde_json::to_vec(&summary).unwrap().len() * 4 < serde_json::to_vec(&all).unwrap().len()
    );
}

#[test]
fn an_agent_can_resolve_a_rejected_field_without_reloading_the_catalogue() {
    let stack = |ops| request(json!({"kind":"apply_stack", "ops":ops, "dry_run":true}));
    let refused = stack(json!([{"op":"box","size":[2.,3.,5.],"tool":[]}])).unwrap_err();
    assert!(refused.contains("tool"), "{refused}");

    let result = request(json!({"kind":"operations","name":"box"})).unwrap();
    let rows = result["operations"].as_array().unwrap();
    assert_eq!(rows.len(), 1);
    assert_eq!(rows[0]["name"], "box");
    assert_eq!(
        rows[0]["fields"],
        json!(["size", "segments", "at", "rotate"])
    );
    let fixed = stack(json!([{"op":"box","size":[2.,3.,5.]}])).unwrap();
    assert_eq!(fixed["dry_run"], true);
    assert!(fixed.get("mesh").is_none());
    assert!((fixed["stats"]["volume"].as_f64().unwrap() - 30.).abs() < 1e-10);
}

#[test]
fn malformed_or_empty_searches_do_not_fall_back_to_a_full_dump() {
    for (query, expected) in [
        (
            json!({"kind":"operations","summary":true,"family":"forme"}),
            "only one",
        ),
        (
            json!({"kind":"operations","name":"BOX"}),
            "unknown stack operation",
        ),
        (
            json!({"kind":"operations","family":"typo"}),
            "unknown family",
        ),
        (json!({"kind":"operations","name":17}), "invalid type"),
        (json!({"kind":"operations","name":null}), "invalid type"),
        (
            json!({"kind":"operations","famly":"forme"}),
            "unknown field",
        ),
    ] {
        let error = request(query).unwrap_err();
        assert!(error.contains(expected), "{error}");
    }
    let oversized_value = "x".repeat(32_768);
    let error = request(json!({"kind":"operations","summary":oversized_value})).unwrap_err();
    assert!(error.len() < 150);
}
