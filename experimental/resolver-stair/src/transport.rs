use crate::{Decorated, Plan, Request, decorate, design};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, BTreeSet};

pub struct Asset {
    pub glb: Vec<u8>,
    pub receipt: Value,
}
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
    if word(bytes, end + 4)? != 0x004e4942 || bin_len % 4 != 0 || end + 8 + bin_len != bytes.len() {
        return err("invalid BIN chunk");
    }
    if doc["buffers"].as_array().is_none_or(|a| a.len() != 1)
        || doc["buffers"][0].get("uri").is_some()
        || uint(&doc["buffers"][0]["byteLength"])? > bin_len
    {
        return err("external or invalid native buffer");
    }
    Ok((doc, &bytes[end + 8..]))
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
    if sub.checked_add(len).is_none_or(|end| end > vlen) {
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
        for q in raw.chunks_exact(12) {
            let v = std::array::from_fn(|i| {
                f32::from_le_bytes(q[i * 4..i * 4 + 4].try_into().unwrap()) + p[i]
            });
            if v.iter().any(|x| !x.is_finite() || x.abs() > 1000.) {
                return err("nonfinite native vertex");
            }
            out.p.push(v);
        }
        for f in idx.chunks_exact(12) {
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
type Key = [u32; 3];
fn key(p: P) -> Key {
    p.map(|v| if v == 0. { 0 } else { v.to_bits() })
}
fn faces(p: &[P], t: &[T]) -> Result<BTreeMap<[Key; 3], usize>, String> {
    let mut map = BTreeMap::new();
    for &f in t {
        let mut a = [key([0.; 3]); 3];
        for i in 0..3 {
            a[i] = key(*p.get(f[i] as usize).ok_or("triangle index")?);
        }
        // Rotation of triangle corner order is harmless; reflection isn't.
        let k = (0..3).min_by_key(|&i| a[i]).unwrap();
        let k = [a[k], a[(k + 1) % 3], a[(k + 2) % 3]];
        *map.entry(k).or_default() += 1;
    }
    Ok(map)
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
/// Verify exact source labels, native physical surfaces, and actual GLB
/// material/mesh arrays. Solids stay integer millimetres. Guard surfaces come
/// from the decoded native GLB, preserving each oriented source triangle.
pub fn from_stair(d: &Decorated, glb: Vec<u8>) -> Result<Asset, String> {
    let (doc, bin) = parse(&glb)?;
    let c = &d.structure.compiled;
    let nodes = doc["nodes"].as_array().ok_or("missing native nodes")?;
    let meshes: Vec<_> = nodes
        .iter()
        .enumerate()
        .filter(|(_, n)| n["mesh"].is_number())
        .collect();
    if meshes.len() != d.ids.len() || d.ids.len() != c.envelopes.len() + d.guards.len() {
        return err("native labeled mesh count differs");
    }
    let mut ids = BTreeSet::new();
    let mut solids = vec![];
    let mut surfaces = vec![];
    for (i, (index, n)) in meshes.into_iter().enumerate() {
        let label = &d.ids[i];
        if n["extras"]["placeObject"].as_str() != Some(label.as_str()) {
            return err("native source identity mismatch");
        }
        let m = mesh(&doc, bin, n)?;
        if let Some((object, b)) = c.envelopes.get(i) {
            if object != label {
                return err("native solid id differs");
            }
            let lo = b.min();
            let hi = b.max();
            let id = format!(
                "{object}/solid/{}/{}/{}/{}/{}/{}",
                lo[0], lo[1], lo[2], hi[0], hi[1], hi[2]
            );
            if !ids.insert(id.clone()) {
                return err("duplicate solid identity");
            }
            verify_box(&m, lo, hi)?;
            solids.push(json!({"id":id,"object":object,"node":index,"min_mm":lo,"max_mm":hi}));
        } else {
            let g = &d.guards[i - c.envelopes.len()];
            if g.id != *label || !ids.insert(g.id.clone()) {
                return err("duplicate/mismatched guard identity");
            }
            if faces(&m.p, &m.t)? != faces(&g.vertices, &g.triangles)? {
                return err("native GLB/collision guard triangles differ");
            }
            surfaces.push(json!({"id":g.id,"object":g.id,"node":index,
                "vertices":m.p,"triangles":m.t}));
        }
    }
    let sha256 = format!("{:x}", Sha256::digest(&glb));
    let receipt = json!({"edition":"measured-assembly/1","sha256":sha256,"native_glb_bytes":glb.len(),
        "solids":solids,"surfaces":surfaces,"provenance":"this-3d-places/native-labeled-glb",
        "upper_access":"unqualified-game"});
    Ok(Asset { glb, receipt })
}
pub fn stair(req: &Request, id: &str, picture_side: usize) -> Result<(Plan, Asset), String> {
    let p = design(req).map_err(|e| format!("{e:?}"))?;
    let d = decorate(req, &p, id)?;
    let glb = d.glb(picture_side)?;
    Ok((p, from_stair(&d, glb)?))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{Layout, Rect, Style};
    fn req(style: Style, straight: bool) -> Request {
        let (w, h) = if straight { (1400, 7600) } else { (5200, 5200) };
        Request {
            room: Rect {
                x: [0, w],
                z: [0, h],
            },
            rise: 2800,
            slab: 200,
            upper_headroom: 2700,
            style,
            options: vec![
                Layout {
                    turn: 0,
                    rotation: 0,
                    origin: [0, 0],
                    width: 1200,
                    landing: 1200,
                    run1: 5000,
                    run2: 0,
                },
                Layout {
                    turn: 1,
                    rotation: 0,
                    origin: [0, 0],
                    width: 1200,
                    landing: 1200,
                    run1: 2400,
                    run2: 2400,
                },
            ],
            blocked: vec![],
            seed: 17,
        }
    }
    #[test]
    fn exact_serialization_admits_native_geometry_and_rejects_changed_vertices() {
        for style in [Style::Stone, Style::Wood, Style::Steel] {
            for straight in [false, true] {
                let r = req(style, straight);
                let p = design(&r).unwrap();
                let d = decorate(&r, &p, "actual").unwrap();
                let bytes = d.glb(64).unwrap();
                let a = from_stair(&d, bytes.clone()).unwrap();
                verify_receipt(&a.glb, &a.receipt).unwrap();
                let mut extent = a.receipt.clone();
                let x = extent["solids"][0]["min_mm"][0].as_i64().unwrap();
                extent["solids"][0]["min_mm"][0] = json!(x + 5);
                assert!(verify_receipt(&a.glb, &extent).is_err());
                let mut guard = a.receipt.clone();
                let x = guard["surfaces"][0]["vertices"][0][0].as_f64().unwrap();
                guard["surfaces"][0]["vertices"][0][0] = json!(x + 0.005);
                assert!(verify_receipt(&a.glb, &guard).is_err());
                let mut duplicate = a.receipt.clone();
                let e = duplicate["surfaces"][0].clone();
                duplicate["surfaces"].as_array_mut().unwrap().push(e);
                assert!(verify_receipt(&a.glb, &duplicate).is_err());
                assert_eq!(a.glb, bytes);
                assert_eq!(
                    a.receipt["solids"].as_array().unwrap().len(),
                    d.structure.compiled.envelopes.len()
                );
                assert_eq!(
                    a.receipt["surfaces"].as_array().unwrap().len(),
                    d.guards.len()
                );
                assert_eq!(a.receipt["upper_access"], "unqualified-game");
                // Mutate a real guard POSITION float in the serialized BIN.
                let node = a.receipt["surfaces"][0]["node"].as_u64().unwrap() as usize;
                let (doc, _) = parse(&bytes).unwrap();
                let g = &doc["nodes"][node];
                let mi = uint(&g["mesh"]).unwrap();
                let ai =
                    uint(&doc["meshes"][mi]["primitives"][0]["attributes"]["POSITION"]).unwrap();
                let vi = uint(&doc["accessors"][ai]["bufferView"]).unwrap();
                let off = 20
                    + word(&bytes, 12).unwrap() as usize
                    + 8
                    + uint(&doc["bufferViews"][vi]["byteOffset"]).unwrap();
                let mut bad = bytes;
                let x = f32::from_le_bytes(bad[off..off + 4].try_into().unwrap());
                bad[off..off + 4].copy_from_slice(&(x + 0.03).to_le_bytes());
                assert!(from_stair(&d, bad).is_err());
            }
        }
    }
}

pub fn verify_receipt(glb: &[u8], r: &Value) -> Result<(), String> {
    let (doc, bin) = parse(glb)?;
    if r["edition"] != "measured-assembly/1"
        || r["sha256"] != format!("{:x}", Sha256::digest(glb))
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
