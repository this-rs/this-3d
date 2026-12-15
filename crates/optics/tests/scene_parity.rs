//! The web validator (web/test/scene-parity.test.mjs) loads the same file.
use serde_json::Value;
use this_3d_optics::primary_surfaces;

#[test]
fn optics_gives_the_documented_verdict_for_every_shared_document() {
    let cases: Vec<Value> =
        serde_json::from_str(include_str!("fixtures/scene-parity.json")).unwrap();
    assert!(cases.len() > 100);
    for case in &cases {
        let name = case["name"].as_str().unwrap();
        let verdict = primary_surfaces(&case["doc"].to_string(), 8, 6);
        match case["optics"].as_bool().unwrap() {
            true => assert!(verdict.is_ok(), "{name}: {verdict:?}"),
            false => assert!(verdict.is_err(), "{name}: accepted"),
        }
        // Parity: an accepted web document is accepted here unless it is a tracked gap.
        assert_eq!(
            case["web"] == case["optics"],
            case.get("gap").is_none(),
            "{name}"
        );
    }
}
