use obrain::{ObrainDB, Value as GraphValue};
use serde_json::{Value, json, value::RawValue};
use std::collections::BTreeMap;
use std::io::{self, Read};
use std::path::Path;

type AnyResult<T> = Result<T, Box<dyn std::error::Error>>;

fn digest(value: &Value) -> AnyResult<&str> {
    let s = value.as_str().ok_or("missing hex digest")?;
    if s.len() != 64 || !s.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b)) {
        return Err("invalid hex digest".into());
    }
    Ok(s)
}

fn main() -> AnyResult<()> {
    let mut args = std::env::args_os().skip(1);
    let command = args.next().ok_or("expected write or reopen")?;
    let path_arg = args.next().ok_or("expected disposable database directory")?;
    let path = Path::new(&path_arg);
    if args.next().is_some() { return Err("unexpected arguments".into()); }
    if command == "write" {
        let mut bytes = Vec::new();
        io::stdin().lock().take(16385).read_to_end(&mut bytes)?;
        if bytes.is_empty() || bytes.len() > 16384 { return Err("invalid evidence envelope size".into()); }
        let v: Value = serde_json::from_slice(&bytes)?;
        // Validate on parsed structure, but preserve raw report bytes for evidence:
        // Rust/JS implementations of JSON float parsing need not round identically.
        let raw: BTreeMap<String, Box<RawValue>> = serde_json::from_slice(&bytes)?;
        let paired_json = raw.get("baseline").ok_or("missing paired measurements")?.get();
        let negative_json = raw.get("negative").ok_or("missing negative measurements")?.get();
        let run = digest(&v["runId"])?;
        let document = digest(&v["documentHash"])?;
        if v["schema"] != "this.lock-evidence/1"
            || v["revision"] != 1
            || v["baseline"]["accepted"] != true
            || v["negative"]["accepted"] != false
            || v["negative"]["worldUnchanged"] != true {
            return Err("evidence envelope doesn't attest the fixture" .into());
        }
        // Never open an existing write destination. This fixture has no access to an existing memory.
        std::fs::create_dir(path)?;
        let db = ObrainDB::open(path)?;
        let a = db.create_node_with_props(&["LockLabRun"], [
            ("run", GraphValue::from(run)),
            ("document_hash", GraphValue::from(document)),
            ("revision", GraphValue::from(1_i64)),
        ]);
        let b = db.create_node_with_props(&["LockLabHypothesis"], [
            ("subject", GraphValue::from("integrate pressure over the wet face")),
            ("status", GraphValue::from("proposed")),
        ]);
        let c = db.create_node_with_props(&["LockLabMeasurement"], [
            ("arm", GraphValue::from("paired")),
            ("accepted", GraphValue::from(true)),
            ("payload", GraphValue::from(paired_json)),
        ]);
        let d = db.create_node_with_props(&["LockLabMeasurement"], [
            ("arm", GraphValue::from("negative")),
            ("accepted", GraphValue::from(false)),
            ("payload", GraphValue::from(negative_json)),
        ]);
        db.create_edge(a,b,"TESTS");
        db.create_edge(b,c,"MEASURED");
        db.create_edge(b,d,"CONTROL");
        db.checkpoint()?;
        println!("{}", json!({"checkpoint":true,"runId":run}));
    } else if command == "reopen" {
        let db = ObrainDB::open_read_only(path)?;
        // Fixed queries. Neither the model nor the input evidence supplies any query text.
        let paired = db.execute("MATCH (r:LockLabRun)-[:TESTS]->(h:LockLabHypothesis)-[:MEASURED]->(m:LockLabMeasurement) RETURN r.run, r.document_hash, h.status, m.accepted, m.payload")?;
        let negative = db.execute("MATCH (r:LockLabRun)-[:TESTS]->(h:LockLabHypothesis)-[:CONTROL]->(m:LockLabMeasurement) RETURN r.run, m.accepted, m.payload")?;
        if paired.rows.len() != 1 || negative.rows.len() != 1 { return Err("invalid durable experiment paths".into()); }
        let (p,n) = (&paired.rows[0], &negative.rows[0]);
        if p.len() != 5 || n.len() != 3 || p[0] != n[0] || p[2].as_str() != Some("proposed")
            || p[3].as_bool() != Some(true) || n[1].as_bool() != Some(false) {
            return Err("unexpected durable experiment relationships" .into());
        }
        let run = p[0].as_str().ok_or("missing run")?;
        let hash = p[1].as_str().ok_or("missing scene hash")?;
        let positive_payload = p[4].as_str().ok_or("missing paired measurements")?;
        let negative_payload = n[2].as_str().ok_or("missing negative measurements")?;
        println!("{}", json!({"reopened":true,"runId":run,"documentHash":hash,"baselineJson":positive_payload,"negativeJson":negative_payload}));
    } else { return Err("unknown command".into()); }
    Ok(())
}
