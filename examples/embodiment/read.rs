//! Optional this-rs reader for the isolated restart.mjs fixture.
//! Compile in a this-rs consumer as described in docs/embodiment.md.
use this::storage::ObrainStore;

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let path = std::env::args_os().nth(1).ok_or("missing fixture path")?;
    let store = ObrainStore::open_read_only(path)?;
    // Fixed by the authenticated host. Never interpolate caller-supplied GQL.
    let result = store.execute_query(
        "gql",
        "MATCH (p:WorldPercept) WHERE p._agent = 'this.percept/1/yard/run-1/alpha' \
         AND p._tick <= 30 RETURN p._data AS payload, p._tick AS t ORDER BY t DESC LIMIT 8",
        8,
    )?;
    let rows = result["rows"].as_array().ok_or("missing rows")?;
    if rows.len() != 1 || rows[0][1] != 0 {
        return Err("expected one tick-zero observation".into());
    }
    let event: serde_json::Value =
        serde_json::from_str(rows[0][0].as_str().ok_or("missing data")?)?;
    let observation = &event["observation"];
    let visible = observation["visible"].as_array().ok_or("missing poses")?;
    if event["id"] != "this.percept/1/yard/run-1/alpha/0"
        || observation["tick"] != 0
        || observation["self"]["id"] != "alpha"
        || !visible.iter().any(|pose| pose["id"] == "target")
    {
        return Err("missing or misrouted percept".into());
    }
    println!("this-rs reopened alpha's tick-zero percept and found the target.");
    Ok(())
}
