use serde_json::{Value, json};
use this_3d::porous::{Inventory, Patch, UptakeError};
use this_3d_monitor::{Input, Readings, inspect};

#[test]
fn rejects_unrepresentable_transfers_and_invalid_inputs() {
    let patch = Patch::new(1., 1., 0.1, 0., 0., 0.001).unwrap();
    let mut inventory = Inventory::new(2., 0.).unwrap();
    let (_, output) = patch
        .advance_observed(&mut inventory, 1., Readings::try_from)
        .unwrap();
    assert_eq!(output, Err(UptakeError::Inventory));
    let input: Input = serde_json::from_str(
        include_str!("../examples/inputs.ndjson")
            .lines()
            .next()
            .unwrap(),
    )
    .unwrap();
    for invalid in [
        Input {
            viscosity_upas: 0,
            ..input
        },
        Input {
            absorbed_nl: 20001,
            ..input
        },
        Input {
            duration_ms: u32::MAX,
            ..input
        },
        Input {
            thickness_um: 1_000_001,
            ..input
        },
    ] {
        assert!(invalid.advance().is_err());
    }
}

fn history() -> Value {
    // A structural DTO test. These strings are placeholders, not host proofs.
    let origin = json!({"stamp":{"object":{"id":"3d/one","version":1}},"digest":"sample"});
    let other =
        json!({"object":"game/one","origin":{"stamp":{"object":{"id":"game/one","version":1}}}});
    let inactive = json!({"object":"3d/one","revision":1,"origin":origin,"instrument":"transfer","version":1,
        "value":10,"receipt":1,"status":"Invalidated","decision":"Hold","proof":"historical","reason":"superseded capture"});
    let receipt = json!({"origin":origin,"request":{"instrument":{"id":"transfer","version":1}},
        "reading":{"Ok":{"kind":"Measured","value":10}},"proof":"historical","lineage":"local"});
    json!({
        "schema":"this.monitor/1",
        "receipts":[{},receipt],
        "rows":[other,inactive,{"object":"3d/one","revision":1,"origin":origin,"status":"Unknown","decision":"Hold","value":null,"receipt":null}],
        "diagnoses":[other,{"object":"3d/one","origin":origin,"status":"Invalidated","remaining":[],"support":[1]}]
    })
}

#[test]
fn retains_original_numbers_and_no_live_winner_on_withdrawal() {
    let view = history();
    let projected = inspect(&view).unwrap();
    assert_eq!(projected["rows"], json!([view["rows"][1], view["rows"][2]]));
    assert_eq!(projected["receipt_by_id"], json!({"1":view["receipts"][1]}));
    assert_eq!(projected["diagnoses"], json!([view["diagnoses"][1]]));
}

#[test]
fn rejects_foreign_or_unbound_receipts() {
    for (path, value) in [
        ("/schema", json!("this.monitor/2")),
        ("/rows/1/receipt", json!(0)),
        ("/rows/1/value", json!(0)),
        ("/rows/1/revision", json!(2)),
        ("/rows/1/decision", json!("Pass")),
        ("/rows/2/receipt", json!(1)),
        ("/receipts/1/origin/digest", json!("foreign")),
        ("/receipts/1/proof", json!("replaced")),
        ("/diagnoses/1/object", json!("3d/other")),
    ] {
        let mut view = history();
        *view.pointer_mut(path).unwrap() = value;
        assert!(inspect(&view).is_err(), "{path}");
    }
}

#[test]
fn transport_carries_only_the_stimulus_stamp_and_committed_results() {
    use this_3d_monitor::{CaptureError, Stamp, capture};
    let stimulus = include_str!("../examples/inputs.ndjson")
        .lines()
        .next()
        .unwrap();
    let input = serde_json::from_str(stimulus).unwrap();
    let stamp = Stamp {
        object: "3d/fresh",
        version: 4,
        context: "lab",
        stream: "replay",
        epoch: 3,
        capture: 64,
        tick: 15,
        hz: 120,
    };
    let mut record = capture(stamp, input).unwrap();
    assert_eq!(
        record["input"].take(),
        serde_json::from_str::<Value>(stimulus).unwrap()
    );
    assert_eq!(record["readings"].take(), json!(input.advance().unwrap()));
    record
        .as_object_mut()
        .unwrap()
        .retain(|_, value| !value.is_null());
    assert_eq!(record, json!(stamp));
    for bad in [
        Stamp {
            object: "other/one",
            ..stamp
        },
        Stamp {
            version: 0,
            ..stamp
        },
        Stamp { hz: 0, ..stamp },
    ] {
        assert_eq!(capture(bad, input), Err(CaptureError::Stamp));
    }
}
