//! On-demand operation discovery from the same catalogue used by the stack.

use serde_json::{Map, Value, json};
use std::collections::BTreeMap;

pub(super) fn describe(request: Map<String, Value>) -> Result<Vec<u8>, String> {
    // Do not echo model-supplied values/keys in errors: invalid enquiries are
    // also expected to stay small enough to return to the requesting agent.
    if request
        .keys()
        .any(|key| !matches!(key.as_str(), "kind" | "name" | "family" | "summary"))
    {
        return Err(
            "operations: unknown field; accepted fields are name, family and summary".into(),
        );
    }
    let text = |key| match request.get(key) {
        None => Ok(None),
        Some(value) => value
            .as_str()
            .map(Some)
            .ok_or_else(|| format!("operations: invalid type for {key}; expected a string")),
    };
    let name = text("name")?;
    let family = text("family")?;
    let summary = match request.get("summary") {
        None => false,
        Some(value) => value
            .as_bool()
            .ok_or("operations: invalid type for summary; expected a boolean")?,
    };
    if usize::from(summary) + usize::from(name.is_some()) + usize::from(family.is_some()) > 1 {
        return Err("operations: use only one of summary, family or name".into());
    }

    let mut result = json!({
        "legacy": ["inspect", "subdivide", "subdivide_loop", "sculpt"],
        "max_stack": crate::stack::MAX_OPS,
    });
    if summary {
        let mut counts = BTreeMap::<&str, usize>::new();
        for (_, family, _, _) in crate::poly::operations() {
            *counts.entry(family).or_default() += 1;
        }
        result["families"] = json!(counts);
        result["read_only"] = json!([
            "measure",
            "measure_parallel_pin",
            "section",
            "surface_clearance"
        ]);
    } else if name == Some("surface_clearance") {
        result["operations"] = json!([{
            "name": "surface_clearance",
            "family": "read_only",
            "fields": ["other", "max_face_pairs"],
            "help": "Two indexed triangle meshes in a shared metre frame, first in mesh. Returns unsigned closest surface points and face IDs, not occupancy, penetration, clearance certification or a sweep."
        }]);
    } else {
        let rows: Vec<_> = crate::poly::operations()
            .filter(|(op, group, _, _)| {
                name.is_none_or(|value| value == *op)
                    && family.is_none_or(|value| value == *group)
            })
            .map(|(name, family, fields, help)| {
                json!({"name": name, "family": family, "fields": fields, "help": help})
            })
            .collect();
        if rows.is_empty() {
            return Err(if name.is_some() {
                "operations: unknown stack operation name; query summary:true, then a family"
            } else {
                "operations: unknown family; query summary:true"
            }
            .into());
        }
        result["operations"] = Value::Array(rows);
    }
    serde_json::to_vec(&result).map_err(|e| e.to_string())
}
