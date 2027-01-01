#![cfg(feature = "make")]
//! Joint physical lock/wisp aggregation of actual legacy source candidates.
//! Fresh chart-free follicle emission, physical radius contact and perceived
//! hairline remain outside this witness.
use serde_json::Value;
use this_3d_people::{
    attire::Attire,
    genes::Genes,
    glb,
    person::{Finish, make_with_shared_head_locks_pair, make_with_root_anchors},
};
fn doc(blob: &[u8]) -> (Value, &[u8]) {
    assert_eq!(&blob[..4], b"glTF");
    let n = u32::from_le_bytes(blob[12..16].try_into().unwrap()) as usize;
    assert_eq!(&blob[16..20], b"JSON");
    assert_eq!(&blob[24 + n..28 + n], b"BIN\0");
    (serde_json::from_slice(&blob[20..20 + n]).unwrap(), &blob[28 + n..])
}
fn view<'a>(d: &Value, b: &'a [u8], i: usize) -> &'a [u8] {
    let v = &d["bufferViews"][i];
    let start = v["byteOffset"].as_u64().unwrap_or(0) as usize;
    &b[start..start + v["byteLength"].as_u64().unwrap() as usize]
}
fn accessor<'a>(d: &Value, b: &'a [u8], i: usize) -> &'a [u8] {
    view(d, b, d["accessors"][i]["bufferView"].as_u64().unwrap() as usize)
}
fn roots(d: &Value) -> Vec<[usize; 2]> {
    d["meshes"].as_array().unwrap().iter().filter_map(
        |m| m["extras"]["this"]["meches"].as_array(),
    ).flatten().filter_map(|m| {
        let a = m.get("rootAnchors")?;
        Some([a["ids"].as_u64()? as usize, a["fields"].as_u64()? as usize])
    }).collect()
}

#[test]
fn actual_native_joint_lock_cells_preserve_retained_source_identity() {
    let g = Genes::drawn(31, -1.0, 26.0, 0.4);
    let wears = Attire::drawn(31);
    let finish = Finish {
        side: 256,
        rounds: 0,
        hair: 0.03,
        close: false,
        body: false,
    };
    let pair = make_with_shared_head_locks_pair(&g, &wears, finish)
        .expect("joint paths must preserve every retained source root");
    let r = &pair.receipt;
    assert!(r.common_locks > 0, "fixture must contain a lock crossing the charts");
    assert!(r.common_wisps > 0, "fixture must contain a wisp crossing the charts");
    assert_eq!(r.solved_locks + r.common_locks, r.separate_locks.iter().sum::<usize>());
    assert_eq!(r.solved_wisps + r.common_wisps, r.separate_wisps.iter().sum::<usize>());
    assert_eq!(pair.source.root_anchors(), pair.candidate.root_anchors());
    let mut changed = 0;
    for part in 0..2 {
        let a = pair.source.source_guides(part).unwrap();
        let b = pair.candidate.source_guides(part).unwrap();
        assert_eq!(a.len(), b.len());
        for (x, y) in a.iter().zip(&b) {
            assert_eq!(x.anchor, y.anchor);
            assert_eq!((x.on, x.nodes[0], x.wide, x.colour), (y.on, y.nodes[0], y.wide, y.colour));
            changed += usize::from(x.nodes != y.nodes);
        }
    }
    assert!(changed > 0);
    assert_eq!(
        pair.source.person().locks.iter().map(Vec::len).sum::<usize>()
            + pair.not_in_legacy.iter().sum::<usize>() + r.rejected.len(),
        r.candidates.iter().sum::<usize>()
    );
    let a = glb::write_with_root_anchors(&pair.source, &[], glb::Form::Lead).unwrap();
    let b = glb::write_with_root_anchors(&pair.candidate, &[], glb::Form::Lead).unwrap();
    let legacy = make_with_root_anchors(&g, &wears, finish);
    assert_eq!(a, glb::write_with_root_anchors(&legacy, &[], glb::Form::Lead).unwrap());
    assert_ne!(a, b);
    let (ad, ab) = doc(&a);
    let (bd, bin_b) = doc(&b);
    assert_eq!(ad["images"], bd["images"]);
    for img in ad["images"].as_array().unwrap() {
        let i = img["bufferView"].as_u64().unwrap() as usize;
        assert_eq!(view(&ad, ab, i), view(&bd, bin_b, i));
    }
    let ar = roots(&ad);
    let br = roots(&bd);
    assert!(!ar.is_empty());
    assert_eq!(ar.len(), br.len());
    for (x, y) in ar.into_iter().zip(br) {
        for f in 0..2 {
            assert_eq!(accessor(&ad, ab, x[f]), accessor(&bd, bin_b, y[f]));
        }
    }
    println!("Actual joint cells: {} locks, {} wisps; shared {}/{}; {} retained guide paths changed; {} unadmitted rejected", r.solved_locks, r.solved_wisps, r.common_locks, r.common_wisps, changed, r.rejected.len());
    assert!(make_with_shared_head_locks_pair(&g, &wears, Finish { hair: 0.0, ..finish }).is_err());
}
