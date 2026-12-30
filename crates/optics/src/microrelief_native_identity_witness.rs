//! Test-only microrelief native witness. Reuses the exact qualified heterogeneous decoder.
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
    attribute: &str,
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
        let (_, pos) = accessor(number(&p["attributes"][attribute])?, "VEC3", 3)?;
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
            if attribute == "POSITION"
                && (face[1] - face[0])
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

const SOURCE: &str = "621cd6d0b9ea8b7883f95c8adec72e6c82c04f8b3db6a12b500a8443c1426c06";
const SOURCE_OWNER: &str = "faeaeb079cd794438926e563174b7bfef0b29ae2ecd50fcb83bd026c23f74d76";
const CARRIER: &str = "ab5c32a1ea4fa82f14529a695418c3a92c616eca88e1bc963bc1cf01df95e144";
const CARRIER_RECEIPT: &str = "90950a3785619b7fa08ce9d5c333fb238e63cd7be58be652d3e9d7c1d908f378";
const ORIGINAL: &str = "2f356e2020caaa98ee29cf3a27eeffeb83ca46a8a273dca9fb53806af28f2928";
const ORIGINAL_OWNER: &str = "804b3e8c548a9bd898e2b7f37e4b29250a40b9b73998c9116e3ab23703eedf70";
const FACE_COUNT: usize = 155_212;
const PARENT_COUNT: usize = 52_192;
const VERTEX_COUNT: usize = 79_472;
const SLOT_COUNTS: [usize; 4] = [78_840, 6_240, 63_476, 6_656];
const IDS: [&str; 4] = [
    "marble_HS102_dolomitic",
    "calcite_HS48_mineral",
    "calcite_dolomite_AMX8",
    "ferroan_dolomite_ML97_3",
];
fn fixture(env: &str, expected: &str) -> Vec<u8> {
    let bytes = std::fs::read(std::env::var(env).unwrap()).unwrap();
    assert_eq!(hex(&sha(&bytes)), expected, "exact fixture {env}");
    bytes
}
fn identity(
    receipt: &Value,
    owner: &Value,
    original: &Value,
) -> std::result::Result<Vec<(usize, usize)>, String> {
    if receipt["sourceGLBSHA256"].as_str() != Some(SOURCE)
        || receipt["sourceOwnerSHA256"].as_str() != Some(SOURCE_OWNER)
        || receipt["canonicalGLBSHA256"].as_str() != Some(CARRIER)
        || receipt["originalBaseSHA256"].as_str() != Some(ORIGINAL)
        || receipt["originalBaseOwnerSHA256"].as_str() != Some(ORIGINAL_OWNER)
        || owner["input"].as_str() != Some(ORIGINAL)
        || owner["output"].as_str() != Some(SOURCE)
        || original["glb_sha256"].as_str() != Some(ORIGINAL)
    {
        return Err("sealed identity mismatch".into());
    }
    let groups = owner["groups"].as_array().ok_or("source groups")?;
    let slots = receipt["slots"].as_array().ok_or("carrier slots")?;
    let rows = receipt["canonicalOrdinalToSourceAndSlot"]
        .as_array()
        .ok_or("source rows")?;
    let parents = receipt["canonicalOrdinalToOriginalBaseParent"]
        .as_array()
        .ok_or("parent rows")?;
    let old = original["sourceTriangleMaterial"]
        .as_array()
        .ok_or("old owners")?;
    if groups.len() != 4
        || slots.len() != 4
        || rows.len() != FACE_COUNT
        || parents.len() != FACE_COUNT
        || old.len() != PARENT_COUNT
    {
        return Err("identity count".into());
    }
    let mut out = Vec::with_capacity(FACE_COUNT);
    let mut unique = BTreeSet::new();
    for (slot, g) in groups.iter().enumerate() {
        let record = &slots[slot];
        let list = g["parentSourceOrdinal"]
            .as_array()
            .ok_or("parent ordinals")?;
        if g["material"].as_u64() != Some(slot as u64)
            || g["sampleId"].as_str() != Some(IDS[slot])
            || record["sampleID"].as_str() != Some(IDS[slot])
            || record["slot"].as_u64() != Some(slot as u64)
            || record["sourceMaterial"]["extras"]["spectralSampleId"].as_str() != Some(IDS[slot])
            || record["sourceMaterial"]["pbrMetallicRoughness"]["roughnessFactor"].as_f64()
                != Some(0.24)
            || list.len() != SLOT_COUNTS[slot]
            || record["sourceTriangleCount"].as_u64() != Some(list.len() as u64)
        {
            return Err("slot provenance mismatch".into());
        }
        for p in list {
            let parent = p.as_u64().ok_or("invalid parent")? as usize;
            let ord = out.len();
            if parent >= PARENT_COUNT
                || old[parent].as_u64() != Some(slot as u64)
                || parents[ord].as_u64() != Some(parent as u64)
                || rows[ord].as_array().map(Vec::len) != Some(2)
                || rows[ord][0].as_u64() != Some(ord as u64)
                || rows[ord][1].as_u64() != Some(slot as u64)
            {
                return Err("wrong source ordinal/slot/parent".into());
            }
            unique.insert(parent);
            out.push((slot, parent));
        }
    }
    if out.len() != FACE_COUNT || unique.len() != PARENT_COUNT {
        return Err("incomplete source/parent identity".into());
    }
    Ok(out)
}
fn bits(f: [V; 3]) -> [[u64; 3]; 3] {
    f.map(|p| p.to_array().map(f64::to_bits))
}
#[test]
#[ignore = "external exact microrelief fixtures required; see spectral witness instructions"]
fn actual_microrelief_geometry_carrier_retains_all_native_leaf_ordinals_and_normals() {
    let source = fixture("MICRO_SOURCE_GLB", SOURCE);
    let owner_bytes = fixture("MICRO_SOURCE_OWNER", SOURCE_OWNER);
    let carrier = fixture("MICRO_CANONICAL_GLB", CARRIER);
    let receipt_bytes = fixture("MICRO_CANONICAL_RECEIPT", CARRIER_RECEIPT);
    let base = fixture("MICRO_ORIGINAL_GLB", ORIGINAL);
    let base_owner_bytes = fixture("MICRO_ORIGINAL_OWNER", ORIGINAL_OWNER);
    let owner: Value = serde_json::from_slice(&owner_bytes).unwrap();
    let base_owner: Value = serde_json::from_slice(&base_owner_bytes).unwrap();
    let receipt: Value = serde_json::from_slice(&receipt_bytes).unwrap();
    let identity_rows = identity(&receipt, &owner, &base_owner).unwrap();
    for (field, val) in [
        ("canonicalOrdinalToSourceAndSlot", json!([0, 3])),
        ("canonicalOrdinalToOriginalBaseParent", json!(999999)),
    ] {
        let mut bad = receipt.clone();
        bad[field][0] = val;
        assert!(identity(&bad, &owner, &base_owner).is_err());
    }
    let mut dup = receipt.clone();
    dup["canonicalOrdinalToSourceAndSlot"][1] = dup["canonicalOrdinalToSourceAndSlot"][0].clone();
    assert!(identity(&dup, &owner, &base_owner).is_err());
    let mut wrong_id = receipt.clone();
    wrong_id["slots"][0]["sampleID"] = json!("other");
    assert!(identity(&wrong_id, &owner, &base_owner).is_err());
    // The raw authored GLB is not a native neutral carrier. Do not weaken admission.
    let raw_attempt = PreparedStaticAssets::new(&[StaticAsset {
        id: "micro-raw",
        sha256: sha(&source),
        glb: &source,
    }]);
    let raw_refusal = raw_attempt.err().expect("raw carrier must refuse");
    let mut changed = carrier.clone();
    let last = changed.len() - 1;
    changed[last] ^= 1;
    assert!(
        PreparedStaticAssets::new(&[StaticAsset {
            id: "micro-mutant",
            sha256: sha(&carrier),
            glb: &changed
        }])
        .is_err()
    );
    let catalog = PreparedStaticAssets::new(&[StaticAsset {
        id: "microrelief-carrier",
        sha256: sha(&carrier),
        glb: &carrier,
    }])
    .unwrap();
    let entry = catalog.get("microrelief-carrier").unwrap();
    let geom = &entry.geometry;
    assert_eq!(entry.vertices, VERTEX_COUNT);
    assert_eq!(entry.triangles, FACE_COUNT);
    assert_eq!(geom.triangles(), FACE_COUNT);
    assert!(geom.closed() && geom.volume() > 0. && geom.skipped == 0);
    let (a, ab) = glb_parts(&source).unwrap();
    let (_, source_faces) = raw_mesh_triangles(&a, ab, "POSITION").unwrap();
    let (b, bb) = glb_parts(&carrier).unwrap();
    let (_, carrier_faces) = raw_mesh_triangles(&b, bb, "POSITION").unwrap();
    let (_, carrier_normals) = raw_mesh_triangles(&b, bb, "NORMAL").unwrap();
    let (old, oldb) = glb_parts(&base).unwrap();
    let (_, base_faces) = raw_mesh_triangles(&old, oldb, "POSITION").unwrap();
    assert_eq!(source_faces.len(), FACE_COUNT);
    assert_eq!(base_faces.len(), PARENT_COUNT);
    let mut original_faces = vec![[V::ZERO; 3]; PARENT_COUNT];
    let mut k = 0;
    for group in base_owner["groups"].as_array().unwrap() {
        for ord in group["sourceTriangleOrdinals"].as_array().unwrap() {
            original_faces[ord.as_u64().unwrap() as usize] = base_faces[k];
            k += 1;
        }
    }
    assert_eq!(k, PARENT_COUNT);
    let mut counts = [0usize; 4];
    let mut parent_count = vec![0usize; PARENT_COUNT];
    let mut permutation = BTreeSet::new();
    let mut rows = Vec::with_capacity(FACE_COUNT);
    for leaf in 0..geom.triangles() {
        let (ord, face) = geom.test_source_face(leaf).unwrap();
        let ord = ord as usize;
        assert!(permutation.insert(ord));
        let (slot, parent) = identity_rows[ord];
        assert_eq!(bits(face), bits(source_faces[ord]));
        assert_eq!(bits(face), bits(carrier_faces[ord]));
        counts[slot] += 1;
        parent_count[parent] += 1;
        rows.push(json!([leaf, ord, ord, slot, IDS[slot], parent]));
    }
    assert_eq!(permutation.len(), FACE_COUNT);
    assert_eq!(counts, SLOT_COUNTS);
    assert!(parent_count.iter().all(|&n| n > 0));
    let mut untouched = 0;
    for (ord, &(_, parent)) in identity_rows.iter().enumerate() {
        if parent_count[parent] == 1 {
            assert_eq!(bits(source_faces[ord]), bits(original_faces[parent]));
            untouched += 1;
        }
    }
    assert_eq!(untouched, 52_172);
    // Broad unchanged-source face normal tests and narrow top relief vertical rays.
    // Vertical rays are metric: direction = -Y / unit-frame half; native t is metres.
    let mut probes = Vec::new();
    let mut max_t = 0f64;
    let mut max_geom_normal = 0f64;
    let mut max_shading_normal = 0f64;
    let mut max_bary = 0f64;
    let mut max_relief = 0f64;
    let mut probe = |ord: usize, focus: bool| {
        let f = source_faces[ord];
        let p = (f[0] + f[1] + f[2]) / 3.;
        let normal = (f[1] - f[0]).cross(f[2] - f[0]).normalize();
        let direction = if focus { -V::Y } else { -normal };
        let origin = (p - direction * 0.00005 - geom.centre) / geom.half;
        let h = geom
            .hit(origin, direction / geom.half, 1e-10, 0.0001, true, false)
            .expect("source face ray");
        assert!(h.front);
        let (actual, _) = geom.test_source_face(h.patch.0 as usize).unwrap();
        assert_eq!(actual as usize, ord, "native triangle identity");
        let t = (h.t - 0.00005).abs();
        let g = ((h.normal / geom.half).normalize() - normal).length();
        let expected =
            (carrier_normals[ord][0] + carrier_normals[ord][1] + carrier_normals[ord][2])
                .normalize();
        let sh = ((h.shading / geom.half).normalize() - expected).length();
        let b = h
            .patch
            .1
            .iter()
            .map(|x| (x - 1. / 3.).abs())
            .fold(0., f64::max);
        assert!(
            t < 1e-9 && g < 1e-8 && sh < 1e-7 && b < 1e-7,
            "native metric normal/t/barycentric"
        );
        max_t = max_t.max(t);
        max_geom_normal = max_geom_normal.max(g);
        max_shading_normal = max_shading_normal.max(sh);
        max_bary = max_bary.max(b);
        if focus {
            max_relief = max_relief.max((p.y - 0.006).abs());
        }
        probes.push(json!({"focus":focus,"canonical":ord,"sourceParent":identity_rows[ord].1,"slot":identity_rows[ord].0,"pointM":p.to_array(),"nativeNormal":(h.normal/geom.half).normalize().to_array(),"nativeShading":(h.shading/geom.half).normalize().to_array(),"metricTError":t,"geometricNormalError":g,"shadingNormalError":sh,"barycentricError":b}));
    };
    for slot in 0..4 {
        let candidates: Vec<_> = identity_rows
            .iter()
            .enumerate()
            .filter(|(_, r)| r.0 == slot && parent_count[r.1] == 1)
            .map(|(i, _)| i)
            .collect();
        assert!(candidates.len() >= 16);
        for j in 0..16 {
            probe(candidates[(candidates.len() - 1) * (2 * j + 1) / 32], false)
        }
    }
    for slot in [0, 2] {
        let candidates: Vec<_> = identity_rows
            .iter()
            .enumerate()
            .filter(|(i, r)| {
                let f = source_faces[*i];
                let p = (f[0] + f[1] + f[2]) / 3.;
                r.0 == slot
                    && parent_count[r.1] > 1
                    && (p.y - 0.006).abs() < 0.00003
                    && (p.x + 0.0125).hypot(p.z) < 0.00030
            })
            .map(|(i, _)| i)
            .collect();
        assert!(candidates.len() >= 32, "actual patch material {slot}");
        for j in 0..32 {
            probe(candidates[(candidates.len() - 1) * (2 * j + 1) / 64], true)
        }
    }
    assert_eq!(probes.len(), 128);
    assert!(
        max_relief > 1e-6,
        "probe must encounter actual geometric relief"
    );
    let output = std::env::var("MICRO_NATIVE_ORDINAL_OUTPUT").unwrap();
    std::fs::write(output,serde_json::to_string(&json!({"sourceGLBSHA256":SOURCE,"canonicalGLBSHA256":CARRIER,"sourceOwnerSHA256":SOURCE_OWNER,"canonicalReceiptSHA256":CARRIER_RECEIPT,"originalBaseSHA256":ORIGINAL,"originalDefaultImporterRefusal":raw_refusal,"nativeLeafCount":geom.triangles(),"canonicalVertices":entry.vertices,"nativeClosed":geom.closed(),"nativeSkipped":geom.skipped,"nativeUnitVolume":geom.volume(),"slotCounts":counts,"originalUntouchedParents":untouched,"leafToCanonicalSourceSlotParent":rows,"nativeRayProbes":probes,"maxMetricTError":max_t,"maxGeomNormalError":max_geom_normal,"maxShadingNormalError":max_shading_normal,"maxBarycentricError":max_bary,"maxMeasuredProbeReliefM":max_relief,"scope":"Native identity and metric geometry rays; no BRDF or image"})).unwrap()).unwrap();
    println!(
        "native microrelief carrier {FACE_COUNT} faces, {VERTEX_COUNT} vertices, 128 rays, max t error {max_t}, geom/shading errors {max_geom_normal}/{max_shading_normal}"
    );
}
