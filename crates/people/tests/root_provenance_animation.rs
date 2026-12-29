#![cfg(feature = "make")]
//! Provenance-only counter-test: animated native Lead pairs must keep all
//! original accessors, animation references and head/skin data unchanged.
use serde_json::Value;
use std::collections::BTreeSet;
use this_3d_people::{
    attire::Attire,
    genes::Genes,
    glb,
    model::Model,
    person::Finish,
    speech::{self, Reads},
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
fn view<'a>(d: &Value, b: &'a [u8], i: usize) -> &'a [u8] {
    let v = &d["bufferViews"][i];
    let start = v["byteOffset"].as_u64().unwrap_or(0) as usize;
    &b[start..start + rank(&v["byteLength"])]
}
fn accessor<'a>(d: &Value, b: &'a [u8], i: usize) -> &'a [u8] {
    let a = &d["accessors"][i];
    assert!(a.get("sparse").is_none());
    assert_eq!(a["byteOffset"].as_u64().unwrap_or(0), 0);
    view(d, b, rank(&a["bufferView"]))
}
fn without(mut v: Value, key: &str) -> Value {
    v.as_object_mut().unwrap().remove(key);
    v
}
fn hairs(d: &Value) -> &[Value] {
    d["meshes"]
        .as_array()
        .unwrap()
        .iter()
        .find_map(|m| m["extras"]["this"]["meches"].as_array())
        .unwrap()
        .as_slice()
}
fn remap_ref(a: &Value, b: &Value, old_to_new: &[usize]) {
    assert_eq!(old_to_new[rank(a)], rank(b));
}
fn compare_member(legacy: &[u8], provenance: &[u8]) -> (Vec<u8>, Vec<u8>, Value) {
    let (a, ab) = doc(legacy);
    let (b, bb) = doc(provenance);
    assert_eq!(a["nodes"], b["nodes"]);
    assert_eq!(a["materials"], b["materials"]);
    assert_eq!(a["textures"], b["textures"]);
    assert_eq!(a["scenes"], b["scenes"]);
    assert_eq!(
        a["images"].as_array().unwrap().len(),
        b["images"].as_array().unwrap().len()
    );
    for (x, y) in a["images"]
        .as_array()
        .unwrap()
        .iter()
        .zip(b["images"].as_array().unwrap())
    {
        assert_eq!(
            without(x.clone(), "bufferView"),
            without(y.clone(), "bufferView")
        );
        assert_eq!(
            view(&a, ab, rank(&x["bufferView"])),
            view(&b, bb, rank(&y["bufferView"]))
        );
    }
    let ha = hairs(&a);
    let hb = hairs(&b);
    assert_eq!(ha.len(), hb.len());
    let mut found = None;
    for (x, y) in ha.iter().zip(hb) {
        assert!(x.get("rootAnchors").is_none());
        if let Some(roots) = y.get("rootAnchors") {
            // (Long hair: twenty points, or as many as its turns ask for.)
            assert!((20..=36).contains(&rank(&y["noeuds"])));
            assert!(found.is_none());
            assert_eq!(roots["status"], "source-ground-only");
            assert_eq!(roots["physicalAttachmentQualified"], false);
            assert!(rank(&roots["count"]) > 0);
            found = Some((
                rank(&roots["ids"]),
                rank(&roots["fields"]),
                without(without(roots.clone(), "ids"), "fields"),
            ));
        }
    }
    let (ids, fields, metadata) = found.expect("exactly one nonempty native long-root group");
    let removed = BTreeSet::from([ids, fields]);
    assert_eq!(removed.len(), 2);
    // Compare every original accessor's schema and exact payload, retaining
    // order while skipping ONLY the two explicitly owned sidecar accessors.
    let ar = a["accessors"].as_array().unwrap();
    let br = b["accessors"].as_array().unwrap();
    assert_eq!(br.len(), ar.len() + 2);
    let old_to_new = (0..br.len())
        .filter(|i| !removed.contains(i))
        .collect::<Vec<_>>();
    for (i, &j) in old_to_new.iter().enumerate() {
        assert_eq!(
            without(ar[i].clone(), "bufferView"),
            without(br[j].clone(), "bufferView")
        );
        assert_eq!(accessor(&a, ab, i), accessor(&b, bb, j));
    }
    // Reference mapping as well as payload equality: unchanged buffers
    // would not detect a face/animation redirected to a different accessor.
    let ma = a["meshes"].as_array().unwrap();
    let mb = b["meshes"].as_array().unwrap();
    assert_eq!(ma.len(), mb.len());
    for (m, n) in ma.iter().zip(mb) {
        let ps = m["primitives"].as_array().unwrap();
        let qs = n["primitives"].as_array().unwrap();
        assert_eq!(ps.len(), qs.len());
        for (p, q) in ps.iter().zip(qs) {
            assert_eq!(p["material"], q["material"]);
            assert_eq!(p["mode"], q["mode"]);
            match (p.get("indices"), q.get("indices")) {
                (Some(i), Some(j)) => remap_ref(i, j, &old_to_new),
                (None, None) => {}
                _ => panic!("primitive index presence changed"),
            }
            let attrs = p["attributes"].as_object().unwrap();
            assert_eq!(attrs.len(), q["attributes"].as_object().unwrap().len());
            for (key, v) in attrs {
                remap_ref(v, &q["attributes"][key], &old_to_new);
            }
            match (p["targets"].as_array(), q["targets"].as_array()) {
                (Some(x), Some(y)) => {
                    assert_eq!(x.len(), y.len());
                    for (t, u) in x.iter().zip(y) {
                        let attrs = t.as_object().unwrap();
                        assert_eq!(attrs.len(), u.as_object().unwrap().len());
                        for (key, v) in attrs {
                            remap_ref(v, &u[key], &old_to_new);
                        }
                    }
                }
                (None, None) => {}
                _ => panic!("morph target presence changed"),
            }
            if let Some(x) = p["extras"]["this"].get("renderTopology") {
                let y = &q["extras"]["this"]["renderTopology"];
                for field in [
                    "sourceVertexIds",
                    "parentSourceRanks",
                    "parentBarycentrics",
                    "sourceTransport",
                ] {
                    if !x[field].is_null() {
                        remap_ref(&x[field], &y[field], &old_to_new);
                    } else {
                        assert!(y[field].is_null());
                    }
                }
            }
        }
    }
    for (x, y) in ha.iter().zip(hb) {
        for field in ["points", "teintes"] {
            remap_ref(&x[field], &y[field], &old_to_new);
        }
        for field in ["noeuds", "de", "grand", "vaut"] {
            assert_eq!(x[field], y[field]);
        }
    }
    let sa = a["skins"].as_array().unwrap();
    let sb = b["skins"].as_array().unwrap();
    assert_eq!(sa.len(), sb.len());
    for (x, y) in sa.iter().zip(sb) {
        remap_ref(
            &x["inverseBindMatrices"],
            &y["inverseBindMatrices"],
            &old_to_new,
        );
        assert_eq!(
            without(x.clone(), "inverseBindMatrices"),
            without(y.clone(), "inverseBindMatrices")
        );
    }
    let aa = a["animations"]
        .as_array()
        .expect("native nonempty animation");
    let ba = b["animations"]
        .as_array()
        .expect("native nonempty animation");
    assert_eq!(aa.len(), 1);
    assert_eq!(aa.len(), ba.len());
    for (x, y) in aa.iter().zip(ba) {
        assert_eq!(x["name"], "preuve-articulation");
        assert_eq!(x["name"], y["name"]);
        assert_eq!(x["channels"], y["channels"]);
        let sx = x["samplers"].as_array().unwrap();
        let sy = y["samplers"].as_array().unwrap();
        assert_eq!(sx.len(), 4);
        assert_eq!(sx.len(), sy.len());
        for (u, v) in sx.iter().zip(sy) {
            remap_ref(&u["input"], &v["input"], &old_to_new);
            remap_ref(&u["output"], &v["output"], &old_to_new);
        }
    }
    assert!(b["extras"]["this"].get("longHairAdmission").is_none());
    println!(
        "unchanged legacy accessors {}, explicit provenance only 2, native animation samplers 4",
        ar.len()
    );
    (
        accessor(&b, bb, ids).to_vec(),
        accessor(&b, bb, fields).to_vec(),
        metadata,
    )
}

#[test]
fn animated_native_pair_provenance_only_does_not_change_legacy_payload() {
    let seed = 31;
    let genes = Genes::drawn(seed, -1.0, 26.0, 0.4);
    let wear = Attire::drawn(seed);
    let finish = Finish {
        side: 256,
        rounds: 0,
        hair: 0.03,
        close: false,
        body: false,
    };
    let names = Model::shipped()
        .expressions
        .iter()
        .map(|(name, _)| name.clone())
        .collect::<Vec<_>>();
    // Native animation only: no recording or claim of physical speech.
    let play = speech::speak("Papa parle.", Reads::French, &names, &[], seed);
    assert!(play.times.len() > 1 && play.weights.iter().flatten().any(|w| *w != 0.));
    let plays = [("preuve-articulation", play)];
    let a = glb::write_lead_transition_pair(&genes, &wear, finish, &plays).unwrap();
    let b = glb::write_lead_transition_pair_with_root_anchors(&genes, &wear, finish, &plays, false)
        .unwrap();
    let source = compare_member(&a.source, &b.source);
    let conform = compare_member(&a.conforming, &b.conforming);
    assert_eq!(source, conform);
    println!(
        "native public source-ground sidecar unchanged across animation and conforming pair; not physical attachment"
    );
}
