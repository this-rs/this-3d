//! Narrow CPU optics catalogue for host-verified, cooked static GLB geometry.
use super::{Geometry, MeshCache, graph, material};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{collections::BTreeMap, ops::Range};

const MAX_BYTES: usize = 8 * 1024 * 1024;
const MAX_CATALOG_BYTES: usize = 32 * 1024 * 1024;
const MAX_ASSETS: usize = 128;
type Result<T> = std::result::Result<T, String>;

/// One locally supplied GLB. The trusted host pins a SHA-256 independently of
/// its bytes and the scene; the digest is not a proof of authority by itself.
pub struct StaticAsset<'a> {
    pub id: &'a str,
    pub sha256: [u8; 32],
    pub glb: &'a [u8],
}

/// Immutable geometry; verification, decoding and hierarchy construction happen
/// at preparation, never at render. Replace the whole prepared catalogue to
/// point an ID at a different revision.
#[derive(Default)]
pub struct PreparedStaticAssets(BTreeMap<String, Entry>);

pub(super) struct Entry {
    pub geometry: Geometry,
    pub scalars: usize,
}

impl PreparedStaticAssets {
    /// Accept only the untextured static subset with one indexed triangle primitive of
    /// the existing cooker. Visual materials are assigned in SceneV2, not GLB.
    pub fn new(records: &[StaticAsset<'_>]) -> Result<Self> {
        ensure(
            records.len() <= MAX_ASSETS,
            "catalogue entry budget exceeded",
        )?;
        let mut ids = BTreeMap::new();
        let mut bytes = 0_usize;
        let mut scalars = 0;
        let mut cache = MeshCache::default();
        for record in records {
            let id = record.id;
            ensure(
                valid_id(id) && !ids.contains_key(id),
                "invalid or duplicate local asset ID",
            )?;
            ensure(record.glb.len() <= MAX_BYTES, "GLB byte budget exceeded")?;
            bytes += record.glb.len();
            ensure(bytes <= MAX_CATALOG_BYTES, "catalogue byte budget exceeded")?;
            ensure(
                Sha256::digest(record.glb).as_slice() == record.sha256,
                "GLB SHA-256 mismatch",
            )?;
            let mesh = decode(record.glb)?;
            let before = scalars;
            let geometry = graph::mesh(&mesh, &mut scalars, &mut cache)?;
            ids.insert(
                id.to_owned(),
                Entry {
                    geometry,
                    scalars: scalars - before,
                },
            );
        }
        Ok(Self(ids))
    }

    pub(super) fn get(&self, id: &str) -> Result<&Entry> {
        ensure(valid_id(id), "invalid local asset ID")?;
        self.0
            .get(id)
            .ok_or_else(|| "asset is not admitted by host catalogue".into())
    }
}

fn ensure(ok: bool, msg: &str) -> Result<()> {
    if ok { Ok(()) } else { Err(msg.into()) }
}

fn valid_id(s: &str) -> bool {
    let mut b = s.bytes();
    s.len() <= 63
        && b.next()
            .is_some_and(|c| c.is_ascii_lowercase() || c.is_ascii_digit())
        && b.all(|c| {
            c.is_ascii_lowercase() || c.is_ascii_digit() || matches!(c, b'.' | b'_' | b'-')
        })
}

fn keys(v: &Value, allowed: &[&str]) -> Result<()> {
    ensure(
        v.as_object()
            .is_some_and(|m| m.keys().all(|k| allowed.contains(&k.as_str()))),
        "unsupported GLB fields",
    )
}

fn index(v: &Value) -> Result<usize> {
    v.as_u64()
        .and_then(|x| x.try_into().ok())
        .ok_or_else(|| "invalid GLB index".into())
}

fn offset(v: &Value) -> Result<usize> {
    if v.is_null() { Ok(0) } else { index(v) }
}

fn add(a: usize, b: usize) -> Result<usize> {
    a.checked_add(b).ok_or_else(|| "GLB offset overflow".into())
}

fn word(data: &[u8], i: usize) -> Result<u32> {
    let bytes = data.get(i..add(i, 4)?).ok_or("truncated GLB")?;
    Ok(u32::from_le_bytes(
        bytes.try_into().expect("four-byte slice"),
    ))
}

fn accessor(
    doc: &Value,
    ix: usize,
    ty: &str,
    components: usize,
    bin_len: usize,
) -> Result<(usize, usize, Range<usize>)> {
    let a = doc["accessors"].get(ix).ok_or("missing GLB accessor")?;
    keys(
        a,
        &[
            "bufferView",
            "byteOffset",
            "componentType",
            "type",
            "count",
            "min",
            "max",
        ],
    )?;
    ensure(a["type"] == ty, "unsupported GLB accessor type")?;
    let ct = index(&a["componentType"])?;
    let width = match (ty, ct) {
        ("SCALAR", 5123) => 2,
        ("SCALAR", 5125) | ("VEC2" | "VEC3", 5126) => 4,
        _ => return Err("unsupported GLB component type".into()),
    };
    let view = doc["bufferViews"]
        .get(index(&a["bufferView"])?)
        .ok_or("missing GLB buffer view")?;
    keys(view, &["buffer", "byteOffset", "byteLength", "target"])?;
    ensure(view["buffer"] == 0, "external GLB buffer")?;
    let target = if ty == "SCALAR" { 34963 } else { 34962 };
    ensure(view["target"] == target, "wrong GLB buffer target")?;
    let count = index(&a["count"])?;
    let limit = if ty == "SCALAR" {
        material::limit("meshIndices")
    } else {
        material::limit("meshPositions") / 3
    };
    ensure((3..=limit).contains(&count), "GLB accessor count budget")?;
    let lo = offset(&view["byteOffset"])?;
    let hi = add(lo, index(&view["byteLength"])?)?;
    let start = add(lo, offset(&a["byteOffset"])?)?;
    let end = add(start, count * components * width)?;
    ensure(
        start.is_multiple_of(width) && end <= hi && hi <= bin_len,
        "GLB buffer bounds or alignment",
    )?;
    Ok((ct, count, start..end))
}

fn floats(doc: &Value, bin: &[u8], ix: usize, ty: &str, width: usize) -> Result<(usize, Vec<f32>)> {
    let (_, count, range) = accessor(doc, ix, ty, width, bin.len())?;
    let out = bin[range]
        .as_chunks::<4>()
        .0
        .iter()
        .map(|&x| f32::from_le_bytes(x))
        .collect::<Vec<_>>();
    ensure(
        out.iter().all(|x| x.is_finite()),
        "non-finite GLB vertex attribute",
    )?;
    Ok((count, out))
}

fn decode(glb: &[u8]) -> Result<Value> {
    ensure(
        word(glb, 0)? == 0x4654_6c67 && word(glb, 4)? == 2 && word(glb, 8)? as usize == glb.len(),
        "invalid GLB header",
    )?;
    let json_len = word(glb, 12)? as usize;
    ensure(
        json_len <= 256 * 1024 && json_len.is_multiple_of(4) && word(glb, 16)? == 0x4e4f_534a,
        "invalid GLB JSON chunk",
    )?;
    let offset = add(20, json_len)?;
    let start = add(offset, 8)?;
    ensure(
        word(glb, add(offset, 4)?)? == 0x004e_4942
            && add(start, word(glb, offset)? as usize)? == glb.len(),
        "invalid GLB BIN chunk",
    )?;
    let bin = glb.get(start..).ok_or("missing GLB BIN")?;
    ensure(bin.len().is_multiple_of(4), "unaligned GLB BIN")?;
    let doc: Value = serde_json::from_slice(&glb[20..offset]).map_err(|e| e.to_string())?;
    keys(
        &doc,
        &[
            "asset",
            "scene",
            "scenes",
            "nodes",
            "meshes",
            "materials",
            "buffers",
            "bufferViews",
            "accessors",
        ],
    )?;
    ensure(
        doc["asset"] == json!({"version":"2.0"})
            && doc["scene"] == 0
            && doc["scenes"] == json!([{"nodes":[0]}])
            && doc["nodes"] == json!([{"mesh":0}]),
        "unsupported static GLB scene",
    )?;
    ensure(
        doc["buffers"] == json!([{"byteLength":bin.len()}]),
        "external or mismatched GLB buffer",
    )?;
    ensure(
        doc["materials"]
            == json!([{"name":"slot-0","pbrMetallicRoughness":{"metallicFactor":0,"roughnessFactor":1}}]),
        "unsupported GLB material",
    )?;
    let len = |v: &Value| v.as_array().map_or(0, Vec::len);
    ensure(
        len(&doc["meshes"]) == 1 && len(&doc["meshes"][0]["primitives"]) == 1,
        "expected one static GLB primitive",
    )?;
    keys(&doc["meshes"][0], &["primitives"])?;
    let p = &doc["meshes"][0]["primitives"][0];
    keys(p, &["attributes", "indices", "material", "mode"])?;
    ensure(
        p["mode"] == 4 && p["material"] == 0,
        "unsupported GLB primitive mode",
    )?;
    let a = &p["attributes"];
    keys(a, &["POSITION", "NORMAL", "TEXCOORD_0"])?;
    let inputs = 3 + usize::from(a.get("TEXCOORD_0").is_some());
    ensure(
        len(&doc["accessors"]) == inputs && len(&doc["bufferViews"]) == inputs,
        "unsupported GLB data channels",
    )?;
    let (vertices, positions) = floats(&doc, bin, index(&a["POSITION"])?, "VEC3", 3)?;
    let (normal_count, normals) = floats(&doc, bin, index(&a["NORMAL"])?, "VEC3", 3)?;
    ensure(normal_count == vertices, "GLB normal count mismatch")?;
    let (ct, _, range) = accessor(&doc, index(&p["indices"])?, "SCALAR", 1, bin.len())?;
    let indices: Vec<u32> = if ct == 5123 {
        bin[range]
            .as_chunks::<2>()
            .0
            .iter()
            .map(|&a| u16::from_le_bytes(a).into())
            .collect()
    } else {
        bin[range]
            .as_chunks::<4>()
            .0
            .iter()
            .map(|&a| u32::from_le_bytes(a))
            .collect()
    };
    let mut mesh = json!({"positions":positions,"indices":indices,"normals":normals});
    if let Some(uv) = a.get("TEXCOORD_0") {
        let (count, uvs) = floats(&doc, bin, index(uv)?, "VEC2", 2)?;
        ensure(count == vertices, "GLB UV count mismatch")?;
        mesh["uvs"] = json!(uvs);
    }
    Ok(mesh)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{ColorRenderer, Scene};

    fn unhex(s: &str) -> Vec<u8> {
        s.as_bytes()
            .as_chunks::<2>()
            .0
            .iter()
            .map(|p| u8::from_str_radix(std::str::from_utf8(p).unwrap(), 16).unwrap())
            .collect()
    }

    fn parts() -> Vec<([u8; 32], Vec<u8>)> {
        // Actual cookStaticMeshGlbParts output, 1 triangle per GLB, default
        // material. The third asset is the first moved +0.5 in Z.
        let data: Value =
            serde_json::from_str(include_str!("../tests/fixtures/static-optics-assets.json"))
                .unwrap();
        data.as_array()
            .unwrap()
            .iter()
            .map(|a| {
                (
                    unhex(a["sha256"].as_str().unwrap()).try_into().unwrap(),
                    unhex(a["hex"].as_str().unwrap()),
                )
            })
            .collect()
    }

    fn source(nodes: Value) -> String {
        json!({"version":"2","camera":{"kind":"orthographic","position":[0,0,4],
            "target":[0,0,0],"left":-1.2,"right":1.2,"bottom":-1.2,"top":1.2},
            "lights":[{"kind":"ambient","color":"#ffffff","intensity":1}],
            "nodes":nodes})
        .to_string()
    }

    fn guides(s: &str, assets: Option<&PreparedStaticAssets>) -> Vec<(usize, u32)> {
        let scene = Scene::parse_with_assets(s, &mut MeshCache::default(), assets).unwrap();
        let view = scene.view(64, 64);
        (0..4096)
            .map(|i| {
                let (_, cosine, hit) = scene.primary(
                    i as f64 % 64. + 0.5 - 32.,
                    32. - (i / 64) as f64 - 0.5,
                    view,
                );
                hit.map_or((0, 0), |h| {
                    (h.object + 1, ((h.t * cosine) as f32).to_bits())
                })
            })
            .collect()
    }

    #[test]
    fn cooked_glb_matches_inline_and_two_parts_preserve_depth_and_coverage() {
        let f = parts();
        let assets = PreparedStaticAssets::new(&[
            StaticAsset {
                id: "a",
                sha256: f[0].0,
                glb: &f[0].1,
            },
            StaticAsset {
                id: "b",
                sha256: f[1].0,
                glb: &f[1].1,
            },
        ])
        .unwrap();
        let compare = |nodes, indices| {
            let reference = source(json!([{"id":"reference","mesh":{
                "positions":[-1,-1,0,1,-1,0,1,1,0,-1,1,0],"indices":indices}}]));
            let input = source(nodes);
            let plain = ColorRenderer::default()
                .render(&reference, 64, 64)
                .unwrap()
                .to_vec();
            let mut renderer = ColorRenderer::default();
            let actual = renderer
                .render_with_assets(&input, 64, 64, 1, &assets)
                .unwrap();
            assert_eq!(actual, plain);
            let expected = guides(&reference, None);
            let got = guides(&input, Some(&assets));
            assert!(got.iter().any(|(id, _)| *id == 1));
            for ((id, depth), (eid, edepth)) in got.iter().zip(expected) {
                assert_eq!((*id != 0, *depth), (eid != 0, edepth));
            }
            got
        };
        compare(json!([{"id":"left","asset":"a"}]), json!([0, 1, 2]));
        let split = compare(
            json!([{"id":"left","asset":"a"},{"id":"right","asset":"b"}]),
            json!([0, 1, 2, 0, 2, 3]),
        );
        assert!(split.iter().any(|(id, _)| *id == 2));
    }

    #[test]
    fn revision_is_revalidated_and_default_path_stays_fail_closed() {
        let f = parts();
        let one = || StaticAsset {
            id: "a",
            sha256: f[0].0,
            glb: &f[0].1,
        };
        let updated = || StaticAsset {
            id: "a",
            sha256: f[2].0,
            glb: &f[2].1,
        };
        let input = source(json!([{"id":"left","asset":"a"}]));
        let err = PreparedStaticAssets::new(&[StaticAsset {
            glb: &f[0].1,
            ..updated()
        }])
        .err()
        .unwrap();
        assert_eq!(err, "GLB SHA-256 mismatch");
        assert!(
            PreparedStaticAssets::new(&[one(), updated()])
                .err()
                .unwrap()
                .contains("duplicate")
        );
        let empty = PreparedStaticAssets::default();
        let ok = PreparedStaticAssets::new(&[one()]).unwrap();
        let new = PreparedStaticAssets::new(&[updated()]).unwrap();
        let mut renderer = ColorRenderer::default();
        let first = renderer
            .render_with_assets(&input, 64, 64, 1, &ok)
            .unwrap()
            .to_vec();
        assert!(
            renderer
                .render_with_assets(&input, 64, 64, 1, &empty)
                .unwrap_err()
                .contains("not admitted")
        );
        assert_eq!(
            renderer.render(&input, 64, 64).unwrap_err(),
            "catalog assets need a host asset catalog"
        );
        assert_eq!(
            renderer.render_with_assets(&input, 64, 64, 1, &ok).unwrap(),
            first
        );
        assert_eq!(
            renderer.traced_pixels(),
            0,
            "redraw should reuse immutable geometry"
        );
        let same = |digest: [u8; 32], bytes: &[u8]| {
            let err = PreparedStaticAssets::new(&[StaticAsset {
                id: "a",
                sha256: digest,
                glb: bytes,
            }])
            .err()
            .unwrap();
            assert!(!err.contains("SHA-256"), "test must reach data validation");
        };
        let broken = &f[0].1[..80];
        same(Sha256::digest(broken).into(), broken);
        assert_ne!(guides(&input, Some(&ok)), guides(&input, Some(&new)));
        renderer
            .render_with_assets(&input, 64, 64, 1, &new)
            .unwrap();
        assert!(
            renderer.traced_pixels() > 0,
            "new revision must invalidate cached frame"
        );
        for node in [
            json!({"id":"left","asset":"https://example.test/x.glb"}),
            json!({"id":"left","asset":"a","primitive":{"kind":"sphere"}}),
            json!({"id":"left","asset":"a","uri":"file.glb"}),
        ] {
            let invalid = source(json!([node]));
            assert!(
                renderer
                    .render_with_assets(&invalid, 64, 64, 1, &ok)
                    .is_err()
            );
        }
    }
}
