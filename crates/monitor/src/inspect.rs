use serde_json::{Value, json};
use std::collections::BTreeMap;

fn belongs(item: &Value) -> Result<bool, &'static str> {
    let name = item["object"].as_str().ok_or("missing object")?;
    if item["origin"]["stamp"]["object"]["id"] != name {
        return Err("unbound object");
    }
    Ok(name.starts_with("3d/"))
}

/// Project a trusted This Monitor view onto the 3D namespace. Preserve
/// receipt numbers even when intervening rows belong to other engines.
/// Consistency checks cannot authenticate the host or re-run its proofs.
pub fn inspect(view: &Value) -> Result<Value, &'static str> {
    if view["schema"] != "this.monitor/1" {
        return Err("unsupported monitor schema");
    }
    let receipts = view["receipts"].as_array().ok_or("missing receipts")?;
    let mut receipt_by_id = BTreeMap::new();
    let mut rows = vec![];
    for row in view["rows"].as_array().ok_or("missing rows")? {
        if !belongs(row)? {
            continue;
        }
        if row["revision"] != row["origin"]["stamp"]["object"]["version"] {
            return Err("foreign revision");
        }
        let status = row["status"].as_str().ok_or("missing status")?;
        if matches!(status, "Invalidated" | "Unknown" | "Refused") && row["decision"] != "Hold" {
            return Err("inactive reading with a decision");
        }
        if status == "Unknown" {
            if !row["receipt"].is_null() || !row["value"].is_null() {
                return Err("unknown reading has evidence");
            }
        } else {
            let id = row["receipt"].as_u64().ok_or("missing receipt number")?;
            let receipt = usize::try_from(id)
                .ok()
                .and_then(|i| receipts.get(i))
                .ok_or("missing receipt")?;
            let instrument = &receipt["request"]["instrument"];
            let reading = &receipt["reading"];
            let consistent = match status {
                "Measured" | "Estimated" => reading["Ok"]["kind"] == status,
                "Invalidated" => reading["Ok"].is_object(),
                "Refused" => reading["Err"].is_string(),
                _ => false,
            };
            if !consistent
                || receipt["origin"] != row["origin"]
                || receipt["proof"] != row["proof"]
                || receipt["proof"].as_str().is_none_or(str::is_empty)
                || instrument["id"] != row["instrument"]
                || instrument["version"] != row["version"]
                || reading["Ok"]["value"] != row["value"]
                || receipt_by_id.insert(id, receipt).is_some()
            {
                return Err("inconsistent receipt");
            }
        }
        rows.push(row);
    }
    let mut diagnoses = vec![];
    for diagnosis in view["diagnoses"].as_array().ok_or("missing diagnoses")? {
        if belongs(diagnosis)? {
            diagnoses.push(diagnosis);
        }
    }
    Ok(
        json!({"schema":view["schema"], "rows":rows, "diagnoses":diagnoses, "receipt_by_id":receipt_by_id}),
    )
}
