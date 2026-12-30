//! Test-only identity proof for one exact derived geometry carrier.
use super::*;
use glam::DVec3 as V;
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::collections::BTreeSet;
fn sha(bytes: &[u8]) -> [u8; 32] {
    Sha256::digest(bytes).into()
}
fn hex(bytes: &[u8; 32]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}
fn glb_parts(bytes: &[u8]) -> std::result::Result<(serde_json::Value, &[u8]), String> {
    let get = |i: usize| -> std::result::Result<u32, String> {
        Ok(u32::from_le_bytes(
            bytes
                .get(i..i + 4)
                .ok_or("short GLB header")?
                .try_into()
                .unwrap(),
        ))
    };
    if bytes.get(..4) != Some(b"glTF")
        || get(4)? != 2
        || get(8)? as usize != bytes.len()
        || get(16)? != 0x4e4f534a
    {
        return Err("unsupported GLB header".into());
    }
    let end = 20usize
        .checked_add(get(12)? as usize)
        .ok_or("GLB JSON range")?;
    let doc: serde_json::Value =
        serde_json::from_slice(bytes.get(20..end).ok_or("short GLB JSON")?)
            .map_err(|e| e.to_string())?;
    if get(end + 4)? != 0x004e4942 {
        return Err("expected GLB BIN".into());
    }
    let bin = bytes.get(end + 8..).ok_or("short GLB BIN")?;
    if get(end)? as usize != bin.len() {
        return Err("unexpected GLB trailing bytes".into());
    }
    Ok((doc, bin))
}

fn raw_mesh_triangles(
    doc: &serde_json::Value,
    bin: &[u8],
) -> std::result::Result<(usize, Vec<[V; 3]>), String> {
    let number = |x: &serde_json::Value| {
        x.as_u64()
            .and_then(|n| usize::try_from(n).ok())
            .ok_or_else(|| "invalid accessor".to_string())
    };
    let offset = |x: &serde_json::Value| if x.is_null() { Ok(0usize) } else { number(x) };
    let accessor = |ix: usize,
                    expected: &str,
                    components: usize|
     -> std::result::Result<(usize, &[u8]), String> {
        let a = doc["accessors"].get(ix).ok_or("accessor index")?;
        if a["type"].as_str() != Some(expected) {
            return Err("accessor shape".into());
        }
        let ct = number(&a["componentType"])?;
        let width = match (expected, ct) {
            ("VEC3", 5126) | ("SCALAR", 5125) => 4,
            ("SCALAR", 5123) => 2,
            _ => return Err("accessor type".into()),
        };
        let view = doc["bufferViews"]
            .get(number(&a["bufferView"])?)
            .ok_or("view")?;
        let start = offset(&view["byteOffset"])?
            .checked_add(offset(&a["byteOffset"])?)
            .ok_or("accessor offset overflow")?;
        let length = number(&a["count"])?
            .checked_mul(components)
            .and_then(|v| v.checked_mul(width))
            .ok_or("accessor length overflow")?;
        let end = start.checked_add(length).ok_or("accessor end overflow")?;
        let bytes = bin.get(start..end).ok_or("accessor outside GLB")?;
        Ok((ct, bytes))
    };
    let mut total_vertices = 0;
    let mut triangles = Vec::new();
    for p in doc["meshes"][0]["primitives"]
        .as_array()
        .ok_or("primitives")?
    {
        let (_, pos) = accessor(number(&p["attributes"]["POSITION"])?, "VEC3", 3)?;
        let floats: Vec<f64> = pos
            .as_chunks::<4>()
            .0
            .iter()
            .map(|a| f64::from(f32::from_le_bytes(*a)))
            .collect();
        if floats.iter().any(|v| !v.is_finite()) {
            return Err("nonfinite positions".into());
        }
        let points: Vec<V> = floats
            .as_chunks::<3>()
            .0
            .iter()
            .map(|a| V::from_array(*a))
            .collect();
        total_vertices += points.len();
        let (ct, ind) = accessor(number(&p["indices"])?, "SCALAR", 1)?;
        let indices: Vec<usize> = if ct == 5123 {
            ind.as_chunks::<2>()
                .0
                .iter()
                .map(|a| u16::from_le_bytes(*a) as usize)
                .collect()
        } else {
            ind.as_chunks::<4>()
                .0
                .iter()
                .map(|a| u32::from_le_bytes(*a) as usize)
                .collect()
        };
        if !indices.len().is_multiple_of(3) || indices.iter().any(|&i| i >= points.len()) {
            return Err("bad triangle indices".into());
        }
        for t in indices.as_chunks::<3>().0 {
            let face = [points[t[0]], points[t[1]], points[t[2]]];
            if (face[1] - face[0])
                .cross(face[2] - face[0])
                .length_squared()
                <= 0.
            {
                return Err("degenerate raw face".into());
            }
            triangles.push(face);
        }
    }
    Ok((total_vertices, triangles))
}

fn verify_ordinal_receipt(
    receipt: &Value,
    owner: &Value,
    source: &[u8],
    derived: &[u8],
    owner_bytes: &[u8],
) -> std::result::Result<Vec<(usize, usize, String)>, String> {
    let source_digest = hex(&sha(source));
    let derived_digest = hex(&sha(derived));
    let owner_digest = hex(&sha(owner_bytes));
    if receipt["sourceGLBSHA256"].as_str() != Some(source_digest.as_str())
        || receipt["canonicalGLBSHA256"].as_str() != Some(derived_digest.as_str())
        || receipt["sourceOwnerSHA256"].as_str() != Some(owner_digest.as_str())
        || owner["glb_sha256"].as_str() != Some(source_digest.as_str())
    {
        return Err("receipt digest mismatch".into());
    }
    let source_groups = owner["groups"].as_array().ok_or("source groups")?;
    let slot_records = receipt["slots"].as_array().ok_or("derived slots")?;
    let rows = receipt["canonicalOrdinalToSourceAndSlot"]
        .as_array()
        .ok_or("missing canonical ordinal map")?;
    let source_slots = owner["sourceTriangleMaterial"]
        .as_array()
        .ok_or("source owners")?;
    if source_groups.len() != 4
        || slot_records.len() != 4
        || rows.len() != 52192
        || source_slots.len() != 52192
    {
        return Err("missing material IDs or face identities".into());
    }
    let ids = [
        "marble_HS102_dolomitic",
        "calcite_HS48_mineral",
        "calcite_dolomite_AMX8",
        "ferroan_dolomite_ML97_3",
    ];
    let mut out = Vec::new();
    let mut unique = BTreeSet::new();
    for (slot, g) in source_groups.iter().enumerate() {
        let record = &slot_records[slot];
        let id = g["sampleId"].as_str().ok_or("source sample ID")?;
        if id != ids[slot]
            || record["sampleID"].as_str() != Some(id)
            || record["slot"].as_u64() != Some(slot as u64)
            || g["primitive"].as_u64() != Some(slot as u64)
            || record["sourceMaterial"]["name"].as_str() != Some(id)
            || record["sourceMaterial"]["pbrMetallicRoughness"]["roughnessFactor"].as_f64()
                != Some(0.24)
            || record["sourceMaterial"]["extras"]["spectralSampleId"].as_str() != Some(id)
        {
            return Err("source material identity mismatch".into());
        }
        let ordinals = g["sourceTriangleOrdinals"]
            .as_array()
            .ok_or("source face ordinals")?;
        if record["sourceTriangleCount"].as_u64() != Some(ordinals.len() as u64) {
            return Err("slot face counts differ".into());
        }
        for order in ordinals {
            let order = order.as_u64().ok_or("invalid original ordinal")? as usize;
            if order >= source_slots.len()
                || !unique.insert(order)
                || source_slots[order].as_u64() != Some(slot as u64)
            {
                return Err("original ordinal missing, duplicate, or wrong material".into());
            }
            let Some(row) = rows.get(out.len()).and_then(Value::as_array) else {
                return Err("missing canonical row".into());
            };
            if row.len() != 2
                || row[0].as_u64() != Some(order as u64)
                || row[1].as_u64() != Some(slot as u64)
            {
                return Err("canonical ordinal/slot mismatch".into());
            }
            out.push((order, slot, id.to_owned()));
        }
    }
    if out.len() != rows.len() {
        return Err("incomplete canonical ordinal coverage".into());
    }
    Ok(out)
}

#[test]
#[ignore = "external exact asset fixtures required; see spectral witness instructions"]
fn actual_heterogeneous_geometry_carrier_retains_all_native_leaf_ordinals() {
    let source_path = std::env::var("HETERO_ORIGINAL_GLB").unwrap();
    let owner_path = std::env::var("HETERO_ORIGINAL_OWNER").unwrap();
    let derived_path = std::env::var("HETERO_CANONICAL_GLB").unwrap();
    let receipt_path = std::env::var("HETERO_CANONICAL_RECEIPT").unwrap();
    let output = std::env::var("HETERO_NATIVE_ORDINAL_OUTPUT").unwrap();
    let source = std::fs::read(source_path).unwrap();
    let owner_bytes = std::fs::read(owner_path).unwrap();
    let derived = std::fs::read(derived_path).unwrap();
    let receipt_bytes = std::fs::read(receipt_path).unwrap();
    assert_eq!(
        hex(&sha(&source)),
        "2f356e2020caaa98ee29cf3a27eeffeb83ca46a8a273dca9fb53806af28f2928"
    );
    assert_eq!(
        hex(&sha(&derived)),
        "eeabacb565b162eacec90aec746754d62f5aa429c8377640098343a8405407ec"
    );
    assert_eq!(
        hex(&sha(&receipt_bytes)),
        "7060f6f27d539cfd11c7592cef98ab4fc05c270629cf440aeb6792b412829c74"
    );
    let owner: Value = serde_json::from_slice(&owner_bytes).unwrap();
    let receipt: Value = serde_json::from_slice(&receipt_bytes).unwrap();
    let identity =
        verify_ordinal_receipt(&receipt, &owner, &source, &derived, &owner_bytes).unwrap();
    let mut missing = receipt.clone();
    missing["slots"][2]
        .as_object_mut()
        .unwrap()
        .remove("sampleID");
    assert!(verify_ordinal_receipt(&missing, &owner, &source, &derived, &owner_bytes).is_err());
    let mut wrong = receipt.clone();
    wrong["canonicalOrdinalToSourceAndSlot"][0][1] = json!(3);
    assert!(verify_ordinal_receipt(&wrong, &owner, &source, &derived, &owner_bytes).is_err());
    let mut duplicate = receipt.clone();
    duplicate["canonicalOrdinalToSourceAndSlot"][1] =
        duplicate["canonicalOrdinalToSourceAndSlot"][0].clone();
    assert!(verify_ordinal_receipt(&duplicate, &owner, &source, &derived, &owner_bytes).is_err());
    let mut changed = derived.clone();
    let last = changed.len() - 1;
    changed[last] ^= 1;
    assert!(verify_ordinal_receipt(&receipt, &owner, &source, &changed, &owner_bytes).is_err());
    // Default importer retains its original refusal. Explicitly derived
    // canonical carrier enters the unchanged static profile, not a bypass.
    let original = PreparedStaticAssets::new(&[StaticAsset {
        id: "hetero-original",
        sha256: sha(&source),
        glb: &source,
    }]);
    let refusal = original.err().expect("original profile must refuse");
    let catalog = PreparedStaticAssets::new(&[StaticAsset {
        id: "hetero-geometry-carrier",
        sha256: sha(&derived),
        glb: &derived,
    }])
    .unwrap();
    let entry = catalog.get("hetero-geometry-carrier").unwrap();
    let geom = &entry.geometry;
    assert!(geom.closed() && geom.volume() > 0. && geom.skipped == 0);
    assert_eq!(entry.vertices, 27762);
    assert_eq!(entry.triangles, 52192);
    assert_eq!(geom.triangles(), 52192);
    let (raw_doc, raw_bin) = glb_parts(&source).unwrap();
    let (_, source_faces) = raw_mesh_triangles(&raw_doc, raw_bin).unwrap();
    assert_eq!(source_faces.len(), 52192);
    let (canonical_doc, canonical_bin) = glb_parts(&derived).unwrap();
    let (_, canonical_faces) = raw_mesh_triangles(&canonical_doc, canonical_bin).unwrap();
    let mut permutation = BTreeSet::new();
    let mut rows = Vec::new();
    let mut counts = [0usize; 4];
    for leaf in 0..geom.triangles() {
        let (canonical_ordinal, face) = geom.test_source_face(leaf).unwrap();
        let ordinal = canonical_ordinal as usize;
        assert!(permutation.insert(ordinal));
        let (source_ordinal, slot, id) = &identity[ordinal];
        for ((a, b), c) in face
            .iter()
            .zip(source_faces[ordinal])
            .zip(canonical_faces[ordinal])
        {
            assert_eq!(
                a.to_array().map(f64::to_bits),
                b.to_array().map(f64::to_bits)
            );
            assert_eq!(
                a.to_array().map(f64::to_bits),
                c.to_array().map(f64::to_bits)
            );
        }
        counts[*slot] += 1;
        rows.push(json!([leaf, ordinal, source_ordinal, slot, id]));
    }
    assert_eq!(permutation.len(), 52192);
    assert_eq!(counts, [37632, 6240, 1664, 6656]);
    // 16 midpoint probes per original material group through the actual native
    // watertight BVH. Hit.patch.0 is a BVH leaf index, not a source ordinal.
    let mut probes = 0;
    let mut max_t_error = 0.0f64;
    for slot in 0..4 {
        let eligible: Vec<_> = identity
            .iter()
            .enumerate()
            .filter(|(_, r)| r.1 == slot)
            .map(|(i, _)| i)
            .collect();
        for j in 0..16 {
            let canonical = eligible[(eligible.len() - 1) * (2 * j + 1) / 32];
            let f = source_faces[canonical].map(|p| (p - geom.centre) / geom.half);
            let normal = (f[1] - f[0]).cross(f[2] - f[0]).normalize();
            let origin = (f[0] + f[1] + f[2]) / 3. + normal * 1e-4;
            let h = geom
                .hit(origin, -normal, 1e-9, 1e-3, true, false)
                .expect("actual source face");
            let leaf = h.patch.0 as usize;
            let (ordinal, _) = geom.test_source_face(leaf).unwrap();
            assert_eq!(
                ordinal as usize, canonical,
                "actual native hit retains exact source face"
            );
            assert_eq!(identity[ordinal as usize].1, slot);
            let err = (h.t - 1e-4).abs();
            max_t_error = max_t_error.max(err);
            assert!(err < 1e-9);
            probes += 1;
        }
    }
    assert_eq!(probes, 64);
    let receipt = json!({
        "sourceGLBSHA256":hex(&sha(&source)),"canonicalGLBSHA256":hex(&sha(&derived)),
        "sidecarSHA256":hex(&sha(&receipt_bytes)),"originalDefaultImporterRefusal":refusal,
        "nativeLeafCount":geom.triangles(),"canonicalVertices":entry.vertices,"nativeUnitVolume":geom.volume(),
        "nativeClosed":geom.closed(),"nativeSkipped":geom.skipped,"slotCounts":counts,
        "leafToCanonicalSourceSlot":rows,"nativeRayProbes":probes,"maxUnitTError":max_t_error,
        "scope":"Actual native geometry/ordinal witness only; no material BRDF/render or GPU claim"
    });
    std::fs::write(output, serde_json::to_string(&receipt).unwrap()).unwrap();
    println!(
        "native closed carrier {} faces, {} vert, exact slot counts {:?}, {} native ray probes, max t error {}",
        geom.triangles(),
        entry.vertices,
        counts,
        probes,
        max_t_error
    );
}
