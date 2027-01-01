//! Static measured-assembly/1 verification from public #459 native transport.
//! No solver, geometry authoring, renderer or gameplay dependencies. This V1
//! deliberately accepts exact translated corner cells and exact listed surfaces
//! only. Dynamic transforms, arbitrary solids, material semantics, physics and
//! navigation require further versioned proofs. A self-consistent pair is not
//! in itself authorization: use `admit_expected` with trusted expected digests.
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::collections::BTreeSet;
fn err<T>(s: &str) -> Result<T, String> {
    Err(s.into())
}
fn uint(v: &Value) -> Result<usize, String> {
    v.as_u64()
        .and_then(|u| usize::try_from(u).ok())
        .ok_or("unsigned GLB index expected".into())
}
fn word(bytes: &[u8], at: usize) -> Result<u32, String> {
    let end = at.checked_add(4).ok_or("offset overflow")?;
    Ok(u32::from_le_bytes(
        bytes.get(at..end).ok_or("short GLB")?.try_into().unwrap(),
    ))
}
fn array3(v: &Value) -> Result<[f32; 3], String> {
    let a = v
        .as_array()
        .filter(|a| a.len() == 3)
        .ok_or("expected vec3")?;
    let mut out = [0.; 3];
    for i in 0..3 {
        out[i] = a[i]
            .as_f64()
            .filter(|x| x.is_finite() && x.abs() <= 1000.)
            .ok_or("invalid fixed coordinate")? as f32;
    }
    Ok(out)
}
fn parse(bytes: &[u8]) -> Result<(Value, &[u8]), String> {
    if bytes.len() > 64 * 1024 * 1024
        || bytes.get(..4) != Some(b"glTF")
        || word(bytes, 4)? != 2
        || word(bytes, 8)? as usize != bytes.len()
    {
        return err("invalid native GLB envelope");
    }
    let len = word(bytes, 12)? as usize;
    if word(bytes, 16)? != 0x4e4f534a || len % 4 != 0 {
        return err("invalid JSON chunk");
    }
    let end = 20usize.checked_add(len).ok_or("GLB overflow")?;
    let doc: Value = serde_json::from_slice(bytes.get(20..end).ok_or("short JSON chunk")?)
        .map_err(|e| e.to_string())?;
    let bin_len = word(bytes, end)? as usize;
    if word(bytes, end + 4)? != 0x004e4942
        || bin_len % 4 != 0
        || end.checked_add(8).and_then(|x| x.checked_add(bin_len)) != Some(bytes.len())
    {
        return err("invalid BIN chunk");
    }
    if doc["buffers"].as_array().is_none_or(|a| a.len() != 1)
        || doc["buffers"][0].get("uri").is_some()
        || uint(&doc["buffers"][0]["byteLength"])? > bin_len
    {
        return err("external or invalid native buffer");
    }
    if doc["asset"]["generator"] != "this-3d-places" || doc["asset"]["version"] != "2.0" {
        return err("unexpected native measured producer");
    }
    let logical = uint(&doc["buffers"][0]["byteLength"])?;
    if let Some(images) = doc.get("images") {
        for image in images.as_array().ok_or("invalid native images")? {
            if image.get("uri").is_some()
                || !matches!(image["mimeType"].as_str(), Some("image/png" | "image/jpeg"))
            {
                return err("external or unsupported native image");
            }
            let view = &doc["bufferViews"][uint(&image["bufferView"])?];
            if view["buffer"] != 0
                || uint(&view["byteOffset"])?
                    .checked_add(uint(&view["byteLength"])?)
                    .is_none_or(|n| n > logical)
            {
                return err("native image outside declared buffer");
            }
        }
    }
    Ok((doc, &bytes[end + 8..end + 8 + logical]))
}
fn accessor<'a>(
    doc: &Value,
    bin: &'a [u8],
    i: usize,
    kind: &str,
    component: u64,
    stride: usize,
) -> Result<&'a [u8], String> {
    let a = &doc["accessors"][i];
    if a["type"] != kind
        || a["componentType"] != component
        || a.get("sparse").is_some()
        || a["normalized"].as_bool() == Some(true)
    {
        return err("unexpected accessor in native authoring GLB");
    }
    let count = uint(&a["count"])?;
    if count == 0 || count > 3_000_000 {
        return err("native accessor count");
    }
    let view = &doc["bufferViews"][uint(&a["bufferView"])?];
    if view["buffer"] != 0 || view.get("byteStride").is_some() {
        return err("buffer view must be compact");
    }
    let offset = uint(&view["byteOffset"])?;
    let vlen = uint(&view["byteLength"])?;
    let sub = a.get("byteOffset").map(uint).transpose()?.unwrap_or(0);
    let len = count.checked_mul(stride).ok_or("accessor overflow")?;
    if offset.checked_add(vlen).is_none_or(|end| end > bin.len())
        || sub.checked_add(len).is_none_or(|end| end > vlen)
    {
        return err("accessor outside view");
    }
    let begin = offset.checked_add(sub).ok_or("offset overflow")?;
    let end = begin.checked_add(len).ok_or("offset overflow")?;
    bin.get(begin..end).ok_or("accessor outside BIN".into())
}
type P = [f32; 3];
type T = [u32; 3];
struct Mesh {
    p: Vec<P>,
    t: Vec<T>,
}
fn mesh(doc: &Value, bin: &[u8], node: &Value) -> Result<Mesh, String> {
    // Exact current native Dressing spots are translation-only. A later source
    // with rotations/scaling must explicitly implement them, not ignore them.
    let p = array3(&node["translation"])?;
    if array3(&node["scale"])? != [1.; 3]
        || node.get("matrix").is_some()
        || node.get("children").is_some()
        || node["rotation"] != json!([0., 0., 0., 1.])
    {
        return err("unsupported measured node pose");
    }
    let prims = doc["meshes"][uint(&node["mesh"])?]["primitives"]
        .as_array()
        .filter(|a| !a.is_empty())
        .ok_or("missing native mesh")?;
    let mut out = Mesh {
        p: vec![],
        t: vec![],
    };
    for a in prims {
        if a["mode"].as_u64().unwrap_or(4) != 4
            || !doc["materials"][uint(&a["material"])?].is_object()
            || !a["attributes"]["NORMAL"].is_number()
        {
            return err("native material or triangle topology missing");
        }
        let raw = accessor(
            doc,
            bin,
            uint(&a["attributes"]["POSITION"])?,
            "VEC3",
            5126,
            12,
        )?;
        let idx = accessor(doc, bin, uint(&a["indices"])?, "SCALAR", 5125, 4)?;
        if idx.len() % 12 != 0 {
            return err("incomplete triangle");
        }
        let base = u32::try_from(out.p.len()).map_err(|_| "too many native vertices")?;
        for q in raw.as_chunks::<12>().0 {
            let v = std::array::from_fn(|i| {
                f32::from_le_bytes(q[i * 4..i * 4 + 4].try_into().unwrap()) + p[i]
            });
            if v.iter().any(|x| !x.is_finite() || x.abs() > 1000.) {
                return err("nonfinite native vertex");
            }
            out.p.push(v);
        }
        for f in idx.as_chunks::<12>().0 {
            let t = std::array::from_fn(|i| {
                u32::from_le_bytes(f[i * 4..i * 4 + 4].try_into().unwrap())
            });
            if t.iter().any(|&i| i as usize >= raw.len() / 12) {
                return err("triangle index outside vertices");
            }
            out.t.push(t.map(|i| base + i));
        }
    }
    if out.p.len() > 300_000 || out.t.len() > 100_000 {
        return err("measured node mesh budget");
    }
    Ok(out)
}
fn verify_box(m: &Mesh, lo: [i32; 3], hi: [i32; 3]) -> Result<(), String> {
    // Each face must be an actual cover of exactly one expected plane, not
    // merely have matching overall AABB. Integer source remains authority.
    let lo = lo.map(|x| x as f64 / 1000.);
    let hi = hi.map(|x| x as f64 / 1000.);
    let eps = 0.000_1; // 0.1mm bound on float serialization, not extra collider thickness.
    let mut area = [0.; 6];
    for &t in &m.t {
        let p = t.map(|i| m.p[i as usize].map(f64::from));
        if p.iter()
            .any(|v| (0..3).any(|a| v[a] < lo[a] - eps || v[a] > hi[a] + eps))
        {
            return err("rendered solid outside measured bounds");
        }
        let a = std::array::from_fn::<_, 3, _>(|i| p[1][i] - p[0][i]);
        let b = std::array::from_fn::<_, 3, _>(|i| p[2][i] - p[0][i]);
        let cross = [
            a[1] * b[2] - a[2] * b[1],
            a[2] * b[0] - a[0] * b[2],
            a[0] * b[1] - a[1] * b[0],
        ];
        if cross.iter().all(|v| v.abs() < 1e-14) {
            continue;
        }
        let Some((axis, upper)) = (0..3)
            .flat_map(|i| [(i, false), (i, true)])
            .find(|&(i, u)| {
                p.iter()
                    .all(|x| (x[i] - if u { hi[i] } else { lo[i] }).abs() <= eps)
            })
        else {
            return err("triangle not on expected solid face");
        };
        if cross[axis] * (if upper { 1. } else { -1. }) <= 0. {
            return err("reversed measured solid face");
        }
        area[2 * axis + usize::from(upper)] += cross[axis].abs() / 2.;
    }
    for i in 0..3 {
        let expect = (hi[(i + 1) % 3] - lo[(i + 1) % 3]) * (hi[(i + 2) % 3] - lo[(i + 2) % 3]);
        if expect <= 0.
            || [area[2 * i], area[2 * i + 1]]
                .iter()
                .any(|a| (a - expect).abs() > 1e-5 * expect + 1e-6)
        {
            return err("measured solid triangle area differs");
        }
    }
    Ok(())
}

fn verify_root_scene(doc: &Value) -> Result<(), String> {
    let nodes = doc["nodes"].as_array().ok_or("missing native nodes")?;
    let scenes = doc["scenes"]
        .as_array()
        .filter(|s| s.len() == 1)
        .ok_or("one native scene required")?;
    if doc["scene"] != 0
        || nodes.is_empty()
        || nodes.len() > 4096
        || doc["skins"].as_array().is_some_and(|a| !a.is_empty())
        || doc["animations"].as_array().is_some_and(|a| !a.is_empty())
    {
        return err("unsupported measured active scene");
    }
    let roots = scenes[0]["nodes"]
        .as_array()
        .ok_or("native root nodes required")?;
    let mut ids = BTreeSet::new();
    for i in roots {
        let i = uint(i)?;
        if i >= nodes.len() || !ids.insert(i) {
            return err("duplicate or unknown native root");
        }
    }
    if ids.len() != nodes.len()
        || nodes.iter().any(|n| {
            !n["mesh"].is_number()
                || n.get("skin").is_some()
                || n.get("children").is_some()
                || n.get("matrix").is_some()
        })
    {
        return err("measured GLB must draw every exact root mesh");
    }
    Ok(())
}
/// Current measured solid producer emits exactly two oriented triangles per
/// rectangular face. Reject equal-area duplicates/holes, not just area sums.
/// More general tessellation will need its own conforming coverage proof.
fn verify_box_corners(m: &Mesh, lo: [i32; 3], hi: [i32; 3]) -> Result<(), String> {
    if m.t.len() != 12 || (0..3).any(|i| i64::from(hi[i]) - i64::from(lo[i]) < 1) {
        return err("measured v1 solid must have 12 corner triangles");
    }
    let lo = lo.map(|x| f64::from(x) / 1000.);
    let hi = hi.map(|x| f64::from(x) / 1000.);
    let mut faces: [Vec<[u8; 3]>; 6] = std::array::from_fn(|_| vec![]);
    for t in &m.t {
        let mut keys = [0u8; 3];
        for (i, &v) in t.iter().enumerate() {
            let p = m.p[v as usize].map(f64::from);
            for k in 0..3 {
                if (p[k] - lo[k]).abs() <= 0.0001 {
                } else if (p[k] - hi[k]).abs() <= 0.0001 {
                    keys[i] |= 1 << k;
                } else {
                    return err("measured v1 solid contains a noncorner vertex");
                }
            }
        }
        if keys[0] == keys[1] || keys[1] == keys[2] || keys[2] == keys[0] {
            return err("degenerate measured corner triangle");
        }
        let mut plane = None;
        for k in 0..3 {
            let bit = 1 << k;
            if keys.iter().all(|v| v & bit == keys[0] & bit) {
                if plane.is_some() {
                    return err("invalid measured face");
                }
                plane = Some(2 * k + usize::from(keys[0] & bit != 0));
            }
        }
        faces[plane.ok_or("measured face not planar")?].push(keys);
    }
    for f in faces {
        if f.len() != 2 {
            return err("measured face has missing/extra triangles");
        }
        let sa: BTreeSet<_> = f[0].into_iter().collect();
        let sb: BTreeSet<_> = f[1].into_iter().collect();
        let both: Vec<_> = sa.intersection(&sb).copied().collect();
        if sa.union(&sb).count() != 4 || both.len() != 2 || (both[0] ^ both[1]).count_ones() != 2 {
            return err("measured face covers overlap or hole");
        }
    }
    Ok(())
}

/// Internal consistency only; external provenance/authorization is not inferred.
pub fn verify_receipt(glb: &[u8], r: &Value) -> Result<(), String> {
    let (doc, bin) = parse(glb)?;
    verify_root_scene(&doc)?;
    if r["edition"] != "measured-assembly/1"
        || r["sha256"]
            != Sha256::digest(glb)
                .iter()
                .map(|b| format!("{b:02x}"))
                .collect::<String>()
        || r["native_glb_bytes"].as_u64() != Some(glb.len() as u64)
        || r["provenance"] != "this-3d-places/native-labeled-glb"
        || r["upper_access"] != "unqualified-game"
    {
        return err("native asset receipt not bound to GLB");
    }
    let nodes = doc["nodes"].as_array().ok_or("missing native nodes")?;
    let count = nodes.iter().filter(|n| n["mesh"].is_number()).count();
    let solids = r["solids"].as_array().ok_or("missing solids")?;
    let surfaces = r["surfaces"].as_array().ok_or("missing surfaces")?;
    if count != solids.len() + surfaces.len() {
        return err("native node coverage mismatch");
    }
    let mut ids = BTreeSet::new();
    let mut used = BTreeSet::new();
    for (surface, entries) in [(false, solids), (true, surfaces)] {
        for e in entries {
            let i = uint(&e["node"])?;
            let n = nodes.get(i).ok_or("receipt node index")?;
            let label = e["object"].as_str().ok_or("receipt object identity")?;
            let id = e["id"].as_str().ok_or("receipt part identity")?;
            if !used.insert(i)
                || !ids.insert(id)
                || id.is_empty()
                || label.is_empty()
                || n["extras"]["placeObject"].as_str() != Some(label)
            {
                return err("receipt identity duplication or source mismatch");
            }
            let m = mesh(&doc, bin, n)?;
            if surface {
                if id != label {
                    return err("guard must retain actual source identity");
                }
                let p: Vec<P> =
                    serde_json::from_value(e["vertices"].clone()).map_err(|e| e.to_string())?;
                let t: Vec<T> =
                    serde_json::from_value(e["triangles"].clone()).map_err(|e| e.to_string())?;
                if p != m.p || t != m.t {
                    return err("document surface differs from native binary");
                }
            } else {
                let lo: [i32; 3] =
                    serde_json::from_value(e["min_mm"].clone()).map_err(|e| e.to_string())?;
                let hi: [i32; 3] =
                    serde_json::from_value(e["max_mm"].clone()).map_err(|e| e.to_string())?;
                let key = format!(
                    "{label}/solid/{}/{}/{}/{}/{}/{}",
                    lo[0], lo[1], lo[2], hi[0], hi[1], hi[2]
                );
                if id != key {
                    return err("measured solid identity differs");
                }
                verify_box(&m, lo, hi)?;
                verify_box_corners(&m, lo, hi)?;
            }
        }
    }
    if nodes
        .iter()
        .enumerate()
        .any(|(i, n)| n["mesh"].is_number() && !used.contains(&i))
    {
        return err("native visual mesh lacking collision receipt");
    }
    Ok(())
}

/// Expected byte identities from a trusted source manifest. A caller must not
/// merely copy expected digests from an unverified incoming receipt.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct ExpectedAsset {
    pub glb_sha256: [u8; 32],
    pub receipt_sha256: [u8; 32],
}
pub fn digest(bytes: &[u8]) -> [u8; 32] {
    Sha256::digest(bytes).into()
}
/// Immutable V1 pair bound to both independently expected byte identities.
/// It cannot authorize collider activation or upper access.
#[derive(Debug)]
pub struct VerifiedAsset<'a> {
    glb: &'a [u8],
    receipt: &'a [u8],
    parsed: Value,
    expected: ExpectedAsset,
}
impl<'a> VerifiedAsset<'a> {
    pub fn glb(&self) -> &'a [u8] {
        self.glb
    }
    pub fn receipt_bytes(&self) -> &'a [u8] {
        self.receipt
    }
    pub fn receipt(&self) -> &Value {
        &self.parsed
    }
    pub fn expected(&self) -> ExpectedAsset {
        self.expected
    }
}
pub fn admit_expected<'a>(
    glb: &'a [u8],
    receipt: &'a [u8],
    expected: ExpectedAsset,
) -> Result<VerifiedAsset<'a>, String> {
    if glb.len() > 64 * 1024 * 1024
        || receipt.len() > 64 * 1024 * 1024
        || digest(glb) != expected.glb_sha256
        || digest(receipt) != expected.receipt_sha256
    {
        return err("measured asset bytes differ from expected source manifest");
    }
    let parsed = serde_json::from_slice(receipt).map_err(|e| e.to_string())?;
    verify_receipt(glb, &parsed)?;
    Ok(VerifiedAsset {
        glb,
        receipt,
        parsed,
        expected,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    /// Minimal independent V1-format box witness (synthetic, not a stair or
    /// authentic producer run). Six face normals and two triangles per face.
    fn fixture(overlap: bool, external: bool) -> (Vec<u8>, Value) {
        let corners: [[f32; 3]; 8] = std::array::from_fn(|i| {
            [
                if i & 1 != 0 { 0.2 } else { 0. },
                if i & 2 != 0 { 0.3 } else { 0. },
                if i & 4 != 0 { 0.4 } else { 0. },
            ]
        });
        let faces = [
            [0, 4, 6, 2],
            [1, 3, 7, 5],
            [0, 1, 5, 4],
            [2, 6, 7, 3],
            [0, 2, 3, 1],
            [4, 5, 7, 6],
        ];
        let normals = [
            [-1., 0., 0.],
            [1., 0., 0.],
            [0., -1., 0.],
            [0., 1., 0.],
            [0., 0., -1.],
            [0., 0., 1.],
        ];
        let mut bin = Vec::new();
        for f in faces {
            for i in f {
                for x in corners[i] {
                    bin.extend(x.to_le_bytes());
                }
            }
        }
        for n in normals {
            for _ in 0..4 {
                for x in n {
                    bin.extend((x as f32).to_le_bytes());
                }
            }
        }
        for f in 0..6u32 {
            let i = f * 4;
            let tail = if overlap && f == 0 {
                [0, 1, 2]
            } else {
                [0, 2, 3]
            };
            for j in [0, 1, 2, tail[0], tail[1], tail[2]] {
                bin.extend((i + j).to_le_bytes());
            }
        }
        let mut doc = json!({"asset":{"generator":"this-3d-places","version":"2.0"},"scene":0,"scenes":[{"nodes":[0]}],"nodes":[{"mesh":0,"translation":[0.,0.,0.],"scale":[1.,1.,1.],"rotation":[0.,0.,0.,1.],"extras":{"placeObject":"test/cell"}}],"meshes":[{"primitives":[{"material":0,"attributes":{"POSITION":0,"NORMAL":1},"indices":2}]}],"materials":[{}],"buffers":[{"byteLength":bin.len()}],"bufferViews":[{"buffer":0,"byteOffset":0,"byteLength":288},{"buffer":0,"byteOffset":288,"byteLength":288},{"buffer":0,"byteOffset":576,"byteLength":144}],"accessors":[{"bufferView":0,"componentType":5126,"count":24,"type":"VEC3"},{"bufferView":1,"componentType":5126,"count":24,"type":"VEC3"},{"bufferView":2,"componentType":5125,"count":36,"type":"SCALAR"}]});
        if external {
            doc["images"] =
                json!([{"uri":"https://invalid.invalid/not-native.jpg","mimeType":"image/jpeg"}]);
        }
        let mut json_bytes = serde_json::to_vec(&doc).unwrap();
        while json_bytes.len() % 4 != 0 {
            json_bytes.push(b' ');
        }
        let mut glb = Vec::new();
        glb.extend(b"glTF");
        glb.extend(2u32.to_le_bytes());
        glb.extend(((28 + bin.len() + json_bytes.len()) as u32).to_le_bytes());
        glb.extend((json_bytes.len() as u32).to_le_bytes());
        glb.extend(0x4e4f534au32.to_le_bytes());
        glb.extend(json_bytes);
        glb.extend((bin.len() as u32).to_le_bytes());
        glb.extend(0x004e4942u32.to_le_bytes());
        glb.extend(bin);
        let receipt = json!({"edition":"measured-assembly/1","sha256":digest(&glb).iter().map(|v|format!("{v:02x}")).collect::<String>(),"native_glb_bytes":glb.len(),"provenance":"this-3d-places/native-labeled-glb","upper_access":"unqualified-game","solids":[{"id":"test/cell/solid/0/0/0/200/300/400","object":"test/cell","node":0,"min_mm":[0,0,0],"max_mm":[200,300,400]}],"surfaces":[]});
        (glb, receipt)
    }
    #[test]
    fn expected_v1_pair_admission_and_recomputed_digest_counterexamples() {
        let (glb, receipt) = fixture(false, false);
        verify_receipt(&glb, &receipt).unwrap();
        let bytes = serde_json::to_vec(&receipt).unwrap();
        let expected = ExpectedAsset {
            glb_sha256: digest(&glb),
            receipt_sha256: digest(&bytes),
        };
        let verified = admit_expected(&glb, &bytes, expected).unwrap();
        assert_eq!(verified.glb(), glb);
        assert_eq!(verified.receipt(), &receipt);
        let mut changed = bytes.clone();
        changed.push(b' ');
        assert!(admit_expected(&glb, &changed, expected).is_err());
        let mut bad = receipt.clone();
        bad["edition"] = json!("measured-assembly/2");
        assert!(verify_receipt(&glb, &bad).is_err());
        let mut bad = receipt;
        bad["solids"][0]["min_mm"][0] = json!(5);
        assert!(verify_receipt(&glb, &bad).is_err());
        for (g, r) in [fixture(true, false), fixture(false, true)] {
            assert!(verify_receipt(&g, &r).is_err());
        }
    }
}
