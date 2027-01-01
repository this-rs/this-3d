#![cfg(feature = "make")]
//! One native generation, two material bakes. This is not a follicle,
//! normal-world or perceived seam qualification; it excludes those claims.
use serde_json::Value;
use std::collections::BTreeSet;
use this_3d_people::{
    attire::Attire,
    genes::Genes,
    glb,
    person::{Finish, make, make_with_shared_head_material_pair},
};

fn rank(v: &Value) -> usize {
    usize::try_from(v.as_u64().unwrap()).unwrap()
}
fn doc(blob: &[u8]) -> (Value, &[u8]) {
    assert_eq!(&blob[..4], b"glTF");
    let n = u32::from_le_bytes(blob[12..16].try_into().unwrap()) as usize;
    assert_eq!(&blob[16..20], b"JSON");
    assert_eq!(&blob[24 + n..28 + n], b"BIN\0");
    (
        serde_json::from_slice(&blob[20..20 + n]).unwrap(),
        &blob[28 + n..],
    )
}
fn view<'a>(v: &Value, b: &'a [u8]) -> &'a [u8] {
    let start = v["byteOffset"].as_u64().unwrap_or(0) as usize;
    &b[start..start + rank(&v["byteLength"])]
}
fn strip_offsets(mut d: Value, images: &BTreeSet<usize>) -> Value {
    for (i, v) in d["bufferViews"].as_array_mut().unwrap().iter_mut().enumerate() {
        let v = v.as_object_mut().unwrap();
        v.remove("byteOffset");
        if images.contains(&i) {
            v.remove("byteLength");
        }
    }
    for v in d["buffers"].as_array_mut().unwrap() {
        v.as_object_mut().unwrap().remove("byteLength");
    }
    d
}

#[test]
fn actual_material_pair_keeps_every_nonimage_payload_and_reference() {
    let g = Genes::drawn(31, -1.0, 26.0, 0.4);
    let wears = Attire::drawn(31);
    let finish = Finish {
        side: 256,
        rounds: 0,
        hair: 0.03,
        close: false,
        body: false,
    };
    let (a, b) = make_with_shared_head_material_pair(&g, &wears, finish)
        .expect("unambiguous source anatomical field");
    // The pair is a clone of one native Person, not a second model draw.
    // Verify that the actual exporter reads the alternate material rather
    // than merely retaining a diagnostic sidecar.
    assert!(a.skins.iter().zip(&b.skins).any(|(x, y)| x.1.colour != y.1.colour));
    let aa = glb::write_as(&a, &[], glb::Form::Lead).unwrap();
    // Independent default route, identical seed and producer inputs.
    // Extra work here is only a regression oracle, not the pair producer.
    let legacy = make(&g, &wears, finish);
    assert_eq!(aa, glb::write_as(&legacy, &[], glb::Form::Lead).unwrap());
    let bb = glb::write_as(&b, &[], glb::Form::Lead).unwrap();
    let (ad, ab) = doc(&aa);
    let (bd, bin_b) = doc(&bb);
    assert_eq!(ad["images"], bd["images"]);
    let images: BTreeSet<_> = ad["images"]
        .as_array()
        .unwrap()
        .iter()
        .map(|x| rank(&x["bufferView"]))
        .collect();
    let av = ad["bufferViews"].as_array().unwrap();
    let bv = bd["bufferViews"].as_array().unwrap();
    assert_eq!(av.len(), bv.len());
    let mut changed_images = 0;
    for (i, (x, y)) in av.iter().zip(bv).enumerate() {
        if images.contains(&i) {
            changed_images += usize::from(view(x, ab) != view(y, bin_b));
        } else {
            assert_eq!(view(x, ab), view(y, bin_b), "nonimage view {i}");
        }
    }
    assert!(changed_images > 0);
    // Includes all meshes, skin/morph references, material/texture IDs,
    // hair extras and every accessor (including sparse accessors).
    let nonimage_views = av.len() - images.len();
    assert_eq!(strip_offsets(ad, &images), strip_offsets(bd, &images));
    println!("native GLB pair: {changed_images} changed image payloads; every nonimage view and reference unchanged");

    // Optional artifact only AFTER all original assertions succeeded. No second
    // producer, new draw or texture/raster transformation.
    if let Some(output) = std::env::var_os("THIS_HEAD_MATERIAL_VISUAL_OUTPUT") {
        let path = std::path::PathBuf::from(output);
        std::fs::create_dir(&path).expect("new disposable output directory");
        std::fs::write(path.join("baseline.glb"), &aa).unwrap();
        std::fs::write(path.join("candidate.glb"), &bb).unwrap();
        let receipt = serde_json::json!({
            "producer": "this_3d_people::person::make_with_shared_head_material_pair",
            "identity": "one public synthetic Person, not private Iris V55 or a real person",
            "seed": 31,
            "sex": -1.0,
            "age": 26.0,
            "melanin": 0.4,
            "finish": {"side": 256, "rounds": 0, "hair": 0.03, "close": false, "body": false},
            "form": "Lead",
            "baselineBytes": aa.len(),
            "candidateBytes": bb.len(),
            "changedImagePayloads": changed_images,
            "identicalNonimageViews": nonimage_views,
            "defaultRouteByteEquality": true,
            "nonimageReferencesUnchanged": true,
            "rendererQualified": false,
            "perceivedSeamQualified": false,
            "physicalAttachmentQualified": false
        });
        std::fs::write(
            path.join("receipt.json"),
            serde_json::to_vec_pretty(&receipt).unwrap(),
        ).unwrap();
        println!("native material visual inputs written after qualification");
    }
}
