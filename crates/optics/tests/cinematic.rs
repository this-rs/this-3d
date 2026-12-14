use serde_json::{Value, json};
use this_3d_optics::{check_cinematic, validate_cinematic};

/// The cases the JS validator runs in `web/test/cinematic-sequencer.test.mjs`.
const CASES: &str = include_str!("../../../web/test/support/cinematic-cases.json");

fn events(n: usize) -> Value {
    json!({"type":"events","events":vec![json!({"at":0,"name":"x"}); n]})
}
fn doc(tracks: Vec<Value>) -> String {
    json!({"format":"this.cinematic/1","duration":1,"tracks":tracks}).to_string()
}

#[test]
fn shared_cases_give_the_same_findings_as_the_web_validator() {
    let cases: Vec<Value> = serde_json::from_str(CASES).unwrap();
    let mut admitted = 0;
    for case in &cases {
        let name = case["name"].as_str().unwrap();
        let scene = case.get("scene").map(Value::to_string);
        let expected: Vec<&str> = case["errors"]
            .as_array()
            .unwrap()
            .iter()
            .map(|e| e.as_str().unwrap())
            .collect();
        let source = case["doc"].to_string();
        assert_eq!(
            check_cinematic(&source, scene.as_deref()),
            expected,
            "{name}"
        );
        let verdict = validate_cinematic(&source, scene.as_deref());
        match expected.first() {
            None => {
                admitted += 1;
                assert_eq!(verdict, Ok(()), "{name}");
            }
            Some(first) => assert_eq!(verdict, Err((*first).to_owned()), "{name}"),
        }
    }
    assert_eq!(admitted, 6);
    assert!(cases.len() - admitted >= 25);
}

#[test]
fn bounds_on_tracks_entries_keys_findings_and_bytes() {
    let none: [&str; 0] = [];
    assert_eq!(check_cinematic(&doc(vec![events(1); 32]), None), none);
    assert_eq!(
        check_cinematic(&doc(vec![events(1); 33]), None),
        ["tracks: expected an array of 1 to 32 tracks"]
    );
    assert_eq!(check_cinematic(&doc(vec![events(256)]), None), none);
    assert_eq!(
        check_cinematic(&doc(vec![events(257)]), None),
        ["tracks[0].events: expected an array of 1 to 256 entries"]
    );
    assert_eq!(check_cinematic(&doc(vec![events(256); 8]), None), none);
    let mut over = vec![events(256); 8];
    over.push(events(1));
    assert_eq!(
        check_cinematic(&doc(over), None),
        ["tracks: key budget exceeded: at most 2048 keys and events in total"]
    );
    let noisy = json!({"type":"events","events":vec![json!({"at":0,"name":"Bad Name"}); 100]});
    assert_eq!(check_cinematic(&doc(vec![noisy]), None).len(), 32);

    assert_eq!(
        check_cinematic("{", None),
        ["cinematic: expected a JSON document"]
    );
    let padded = format!("{}{}", doc(vec![events(1)]), " ".repeat(524_288));
    assert_eq!(
        check_cinematic(&padded, None),
        ["cinematic: document exceeds 512 KiB"]
    );
    assert_eq!(
        validate_cinematic(&doc(vec![events(1)]), Some("[]")),
        Err("scene: expected a SceneV2 document".to_owned())
    );
}
