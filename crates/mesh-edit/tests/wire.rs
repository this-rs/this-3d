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

fn stack(ops: Value, extra: Value) -> Value {
    let mut operation = json!({"kind": "apply_stack", "ops": ops});
    operation
        .as_object_mut()
        .unwrap()
        .extend(extra.as_object().unwrap().clone());
    json!({"version": 1, "operation": operation})
}
#[test]
fn apply_stack_builds_from_a_shape_and_reports_a_journal_and_stats() {
    let out = run(&stack(json!([{"op": "box", "size": 2}, {"op": "extrude", "select": {"normal": {"direction": [0, 1, 0], "angle": 5}}, "distance": 1}]), json!({}))).unwrap();
    assert_eq!(out["journal"].as_array().unwrap().len(), 2);
    assert_eq!(out["dry_run"], false);
    assert_eq!(out["stats"]["open_edges"], 0);
    assert!((out["stats"]["volume"].as_f64().unwrap() - 12.0).abs() < 1e-9);
    assert!(
        out["mesh"]["faces"]
            .as_array()
            .unwrap()
            .iter()
            .all(|f| f["vertices"].as_array().unwrap().len() == 4)
    );
}
#[test]
fn apply_stack_dry_run_validates_without_returning_the_mesh() {
    let ops = json!([{"op": "sphere"}, {"op": "sculpt", "brush": "inflate", "center": [0, 0.5, 0], "radius": 0.3, "strength": 0.1}]);
    let out = run(&stack(ops, json!({"dry_run": true}))).unwrap();
    assert_eq!(out["dry_run"], true);
    assert!(out.get("mesh").is_none());
    assert_eq!(out["stats"]["open_edges"], 0);
    let bad = run(&stack(
        json!([{"op": "box"}, {"op": "extrude", "select": "nothing"}]),
        json!({"dry_run": true}),
    ))
    .unwrap_err();
    assert!(bad.contains("ops[1]"), "{bad}");
}
#[test]
fn apply_stack_refuses_oversized_malformed_and_unknown() {
    let many: Vec<Value> = std::iter::repeat_n(json!({"op": "box"}), 65).collect();
    assert!(
        run(&stack(json!(many), json!({})))
            .unwrap_err()
            .contains("64 au plus")
    );
    let sixty_four: Vec<Value> =
        std::iter::repeat_n(json!({"op": "transform", "translate": [0.001, 0, 0]}), 63).collect();
    let mut ops = vec![json!({"op": "box"})];
    ops.extend(sixty_four);
    assert!(run(&stack(json!(ops), json!({"dry_run": true}))).is_ok());
    assert!(
        run(&stack(json!([]), json!({})))
            .unwrap_err()
            .contains("vide")
    );
    assert!(
        run(&stack(json!("box"), json!({})))
            .unwrap_err()
            .contains("array")
    );
    assert!(
        run(&stack(json!([{"op": "box"}]), json!({"mode": 1})))
            .unwrap_err()
            .contains("unknown field")
    );
    assert!(
        run(&stack(json!([{"op": "box"}]), json!({"dry_run": "yes"})))
            .unwrap_err()
            .contains("boolean")
    );
    assert!(
        run(&stack(json!([{"op": "teleport"}]), json!({})))
            .unwrap_err()
            .contains("n'existe pas")
    );
}
#[test]
fn any_stack_operation_runs_as_a_single_kind_on_a_triangle_document() {
    let out = run(&request(
        json!({"kind": "extrude", "select": "all", "distance": 1}),
    ))
    .unwrap();
    assert_eq!(
        out["faces"].as_array().unwrap().len(),
        1 + 3,
        "la face et trois flancs"
    );
    assert_eq!(out["faces"][0]["material"], 7);
    let brush = run(&request(json!({"kind": "sculpt", "brush": "grab", "center": [0, 0, 0], "radius": 2, "strength": 1, "direction": [0, 0, 1]}))).unwrap();
    assert!(
        brush["positions"][0][2].as_f64().unwrap() > 0.99,
        "grab au centre : poids 1"
    );
    // Les anciennes opérations gardent leur forme : sculpt avec displacement reste le pinceau radial.
    let legacy = run(&request(
        json!({"kind": "sculpt", "center": [0, 0, 0], "radius": 2, "displacement": [0, 0, 0.1]}),
    ))
    .unwrap();
    assert!(legacy["positions"][0][2].as_f64().unwrap() > 0.0);
    // Un document polygonal est refusé par les opérations triangulaires.
    let mut quad = request(json!({"kind": "subdivide", "levels": 1}));
    quad["mesh"] =
        json!({"positions": [[0,0,0],[1,0,0],[1,1,0],[0,1,0]], "faces": [{"vertices": [0,1,2,3]}]});
    assert!(run(&quad).unwrap_err().contains("triangles only"));
    quad["operation"] = json!({"kind": "triangulate", "select": "all"});
    assert_eq!(run(&quad).unwrap()["faces"].as_array().unwrap().len(), 2);
    // Une opération inconnue est refusée avec la liste.
    assert!(
        run(&request(json!({"kind": "melt"})))
            .unwrap_err()
            .contains("n'existe pas")
    );
    let mut no_mesh = request(json!({"kind": "inspect"}));
    no_mesh.as_object_mut().unwrap().remove("mesh");
    assert!(run(&no_mesh).is_err());
}
#[test]
fn attributes_round_trip_through_the_document() {
    let painted = run(&stack(json!([{"op": "box"}, {"op": "paint", "select": "all", "color": [1, 0, 0], "group": "g"}, {"op": "normals", "mode": "flat"}, {"op": "crease", "select": {"sharp": 60}}]), json!({}))).unwrap();
    let doc = painted["mesh"].clone();
    assert_eq!(doc["colors"].as_array().unwrap().len(), 8);
    assert_eq!(doc["groups"]["g"].as_array().unwrap().len(), 8);
    assert_eq!(doc["normals"].as_array().unwrap().len(), 6);
    assert!(!doc["sharp_edges"].as_array().unwrap().is_empty());
    let mut again = request(json!({"kind": "transform", "translate": [1, 0, 0]}));
    again["mesh"] = doc.clone();
    let moved = run(&again).unwrap();
    assert_eq!(
        moved["colors"], doc["colors"],
        "transform garde les attributs"
    );
    again["operation"] = json!({"kind": "extrude", "select": "all", "distance": 0.1});
    assert!(
        run(&again).unwrap().get("colors").is_none(),
        "extrude les abandonne"
    );
    let mut bad = doc;
    bad["colors"] = json!([[1, 0, 0, 1]]);
    again["mesh"] = bad;
    assert!(run(&again).unwrap_err().contains("one value per vertex"));
}
/// The text itself is looked for: a reader that is one unit off in the last place would excuse itself.
#[test]
fn a_number_that_the_editor_was_told_is_told_again_as_it_was() {
    let mut seed = 9_u64;
    let mut next = || {
        seed = seed
            .wrapping_mul(6_364_136_223_846_793_005)
            .wrapping_add(1_442_695_040_888_963_407);
        (seed >> 11) as f64 / (1_u64 << 53) as f64
    };
    // One triangle under the brush, and two hundred beyond its reach.
    let mut positions = vec![[0.; 3], [0.1, 0., 0.], [0., 0.1, 0.]];
    positions.extend((0..600).map(|_| [5. + next(), next(), next()]));
    let faces: Vec<_> = (0..201)
        .map(|k| json!({"vertices": [3 * k, 3 * k + 1, 3 * k + 2]}))
        .collect();
    let weights: Vec<f64> = positions.iter().map(|_| next()).collect();
    let told: Vec<String> = positions[3..]
        .iter()
        .flatten()
        .chain(&weights)
        .map(f64::to_string)
        .collect();
    let request = json!({
        "version": 1,
        "mesh": {"positions": positions, "faces": faces, "groups": {"bone": weights}},
        "operation": {"kind": "apply_stack", "ops": [
            {"op": "sculpt", "brush": "grab", "center": [0, 0, 0], "radius": 1, "strength": 0.1, "direction": [0, 0, 1]},
        ]},
    });
    let out = String::from_utf8(edit_mesh_json(&serde_json::to_vec(&request).unwrap()).unwrap());
    let out = out.unwrap();
    let said: std::collections::HashSet<_> = out.split([',', '[', ']']).collect();
    let lost: Vec<_> = told.iter().filter(|v| !said.contains(v.as_str())).collect();
    assert!(
        lost.is_empty(),
        "{} of {}: {lost:?}",
        lost.len(),
        told.len()
    );
}
#[test]
fn the_operation_catalogue_is_served_by_the_engine() {
    let out = run(&json!({"version": 1, "operation": {"kind": "operations"}})).unwrap();
    let names: Vec<&str> = out["operations"]
        .as_array()
        .unwrap()
        .iter()
        .map(|o| o["name"].as_str().unwrap())
        .collect();
    assert_eq!(names.len(), 55);
    for n in [
        "box",
        "boolean",
        "uv",
        "triangulate",
        "sculpt",
        "knife",
        "shrinkwrap",
        "remesh",
        "retopo",
        "paint",
        "normals",
        "symmetrize",
        "transfer",
    ] {
        assert!(names.contains(&n), "{n}");
    }
    assert_eq!(out["max_stack"], 64);
}

#[test]
fn nested_boolean_uses_the_same_budget_in_real_and_dry_run() {
    fn request(n: usize, dry_run: bool) -> Value {
        let mut tool = vec![json!({"op":"box","size":1,"at":[1,0,0]})];
        tool.extend(std::iter::repeat_n(
            json!({"op":"transform","translate":[0,0,0]}),
            n,
        ));
        stack(
            json!([{"op":"box","size":2},{"op":"boolean","mode":"difference","tool":tool}]),
            json!({"dry_run":dry_run}),
        )
    }
    let full = run(&request(61, false)).unwrap();
    let dry = run(&request(61, true)).unwrap();
    assert_eq!(dry["stats"], full["stats"]);
    assert_eq!(dry["journal"], full["journal"]);
    assert!(dry.get("mesh").is_none());
    for dry_run in [false, true] {
        let err = run(&request(62, dry_run)).unwrap_err();
        assert!(err.contains("64 opérations au plus au total"), "{err}");
    }
}

#[test]
fn two_sibling_substacks_cannot_each_spend_the_remaining_budget() {
    // Before geometry is even examined the work estimate must reject a plan
    // whose individual lists all fit but whose total cannot fit.
    let target: Vec<_> = (0..32).map(|_| json!({"op":"box"})).collect();
    let out = run(&stack(
        json!([{"op":"invalid"},{"op":"boolean","mode":"union","tool":target},
            {"op":"shrinkwrap","target":target}]),
        json!({}),
    ))
    .unwrap_err();
    assert!(out.contains("64 opérations au plus au total"), "{out}");
}
