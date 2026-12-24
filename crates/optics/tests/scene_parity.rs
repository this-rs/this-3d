//! The web validator (web/test/scene-parity.test.mjs) loads the same file.
use serde_json::Value;
use this_3d_optics::{PreparedStaticAssets, Renderer, StaticAsset};

#[path = "support/assets.rs"]
mod assets;

#[test]
fn optics_gives_the_documented_verdict_for_every_shared_document() {
    let cases: Vec<Value> =
        serde_json::from_str(include_str!("fixtures/scene-parity.json")).unwrap();
    assert!(cases.len() > 100);
    // What the documents that have assets show: a body as it is, one with colours and one with texture coordinates.
    let scenes = include_str!("fixtures/same-picture-scenes.json");
    let rows = assets::read(&serde_json::from_str(scenes).unwrap());
    let rows: Vec<_> = (rows.iter())
        .map(|(id, sha256, glb)| StaticAsset {
            id,
            sha256: *sha256,
            glb,
        })
        .collect();
    let catalogue = PreparedStaticAssets::new(&rows).unwrap();
    for case in &cases {
        let name = case["name"].as_str().unwrap();
        let mut renderer = Renderer::default();
        if case.get("assets").is_some() {
            renderer.set_assets(catalogue.clone());
        }
        let verdict = renderer.render(&case["doc"].to_string(), 8, 6, 0., true);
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
