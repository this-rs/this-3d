//! The catalogue of a host, for the `asset` nodes of a scene: GLBs that the cooker of this
//! project wrote (`web/authoring/mesh-asset.js`), each under the digest that the host approved.
use super::mesh::Source;
use super::{Geometry, MeshCache};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{collections::BTreeMap, ops::Range};

// What one asset may be, and a catalogue of them: `ASSET_LIMITS` of web/src/asset-catalog.js.
const MAX_BYTES: usize = 8 * 1024 * 1024;
const MAX_CATALOG_BYTES: usize = 32 * 1024 * 1024;
const MAX_ASSETS: usize = 128;
const MAX_VERTICES: usize = 120_000;
const MAX_TRIANGLES: usize = 160_000;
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
/// point an ID at a different revision. A clone shares that geometry.
#[derive(Clone, Default)]
pub struct PreparedStaticAssets(BTreeMap<String, Entry>);

#[derive(Clone)]
pub(super) struct Entry {
    sha256: [u8; 32],
    pub geometry: Geometry,
    pub vertices: usize,
    pub triangles: usize,
    /// Whether all of it has texture coordinates, and colours of its own.
    pub uvs: bool,
    pub colors: bool,
}

impl PreparedStaticAssets {
    /// Accept what the cooker writes: one mesh, a primitive for each of its material slots,
    /// with or without texture coordinates and colours. No picture, joint or morph.
    pub fn new(records: &[StaticAsset<'_>]) -> Result<Self> {
        Self::default().revised(records)
    }

    /// The catalogue that comes after this one. Every digest is verified, and only what this
    /// one does not hold yet is decoded.
    pub fn revised(&self, records: &[StaticAsset<'_>]) -> Result<Self> {
        ensure(
            records.len() <= MAX_ASSETS,
            "catalogue entry budget exceeded",
        )?;
        let mut ids = BTreeMap::<String, Entry>::new();
        let mut bytes = 0_usize;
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
            let known = (self.0.values()).find(|entry| entry.sha256 == record.sha256);
            let entry = match known {
                Some(entry) => entry.clone(),
                None => {
                    let source = decode(record.glb)?;
                    Entry {
                        sha256: record.sha256,
                        vertices: source.positions.len() / 3,
                        triangles: source.indices.len() / 3,
                        uvs: source.uvs.is_some(),
                        colors: source.colors.is_some(),
                        geometry: cache.get(source)?,
                    }
                }
            };
            ids.insert(id.to_owned(), entry);
        }
        Ok(Self(ids))
    }

    /// The same from the bytes that a page wrote. Of each asset, how long its ID and its GLB are, both on 32 bits, lowest
    /// first; the SHA-256 that the host approved; its ID; its GLB.
    pub fn written(&self, bytes: &[u8]) -> Result<Self> {
        let (mut rest, mut records) = (bytes, Vec::new());
        let mut cut = |len: usize| {
            let (first, more) = rest.split_at_checked(len).ok_or("truncated catalogue")?;
            rest = more;
            Result::Ok(first)
        };
        while let Ok(said) = cut(40) {
            let (id, glb) = (word(said, 0)? as usize, word(said, 4)? as usize);
            records.push(StaticAsset {
                id: std::str::from_utf8(cut(id)?).map_err(|e| e.to_string())?,
                sha256: said[8..].try_into().expect("thirty-two bytes"),
                glb: cut(glb)?,
            });
        }
        ensure(rest.is_empty(), "truncated catalogue")?;
        self.revised(&records)
    }

    /// The assets by their IDs, in their order, each with the digest of its bytes.
    pub fn revisions(&self) -> impl Iterator<Item = (&str, &[u8; 32])> {
        self.0
            .iter()
            .map(|(id, entry)| (id.as_str(), &entry.sha256))
    }

    /// Whether one of them at least has colours of its own.
    pub(super) fn painted(&self) -> bool {
        self.0.values().any(|entry| entry.colors)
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

fn list(v: &Value) -> &[Value] {
    v.as_array().map_or(&[], Vec::as_slice)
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
        ("SCALAR", 5125) | ("VEC2" | "VEC3" | "VEC4", 5126) => 4,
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
        3 * MAX_TRIANGLES
    } else {
        MAX_VERTICES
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

/// `count` tuples of numbers from `lo` to `hi`, as an inline mesh has them.
fn floats(
    doc: &Value,
    bin: &[u8],
    ix: usize,
    (ty, width): (&str, usize),
    [lo, hi]: [f64; 2],
) -> Result<(usize, Vec<f64>)> {
    let (_, count, range) = accessor(doc, ix, ty, width, bin.len())?;
    let read = |&x: &[u8; 4]| f64::from(f32::from_le_bytes(x));
    let out: Vec<_> = bin[range].as_chunks::<4>().0.iter().map(read).collect();
    ensure(
        out.iter().all(|x| (lo..=hi).contains(x)),
        "non-finite GLB vertex attribute, or out of its range",
    )?;
    Ok((count, out))
}

/// The one mesh of a cooked GLB, all of its slots in one: what each wears by itself is the same.
fn decode(glb: &[u8]) -> Result<Source> {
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
        list(&doc["meshes"]).len() == 1,
        "expected one static GLB mesh",
    )?;
    keys(&doc["meshes"][0], &["primitives"])?;
    let (primitives, slots) = (
        list(&doc["meshes"][0]["primitives"]),
        list(&doc["materials"]),
    );
    ensure(
        (1..=128).contains(&primitives.len()) && slots.len() == primitives.len(),
        "expected a static GLB primitive for each of its slots",
    )?;
    let plain = json!({"metallicFactor":0,"roughnessFactor":1});
    for slot in slots {
        keys(slot, &["name", "pbrMetallicRoughness"])?;
        let name = slot["name"].as_str().and_then(|s| s.strip_prefix("slot-"));
        ensure(
            name.is_some_and(|n| n.parse::<u32>().is_ok()) && slot["pbrMetallicRoughness"] == plain,
            "unsupported GLB material",
        )?;
    }
    let mut out = Source {
        positions: vec![],
        indices: vec![],
        normals: Some(vec![]),
        uvs: Some(vec![]),
        colors: Some(vec![]),
        clockwise: false,
    };
    let mut channels = 0;
    for (k, p) in primitives.iter().enumerate() {
        keys(p, &["attributes", "indices", "material", "mode"])?;
        ensure(
            p["mode"] == 4 && p["material"] == k,
            "unsupported GLB primitive mode",
        )?;
        let a = &p["attributes"];
        keys(a, &["POSITION", "NORMAL", "TEXCOORD_0", "COLOR_0"])?;
        channels += 1 + a.as_object().map_or(0, |a| a.len());
        let before = out.positions.len() / 3;
        let (vertices, positions) = floats(
            &doc,
            bin,
            index(&a["POSITION"])?,
            ("VEC3", 3),
            [-1000., 1000.],
        )?;
        ensure(before + vertices <= MAX_VERTICES, "GLB vertex budget")?;
        out.positions.extend(positions);
        let channel = |name: &str, shape, range, kept: &mut Option<Vec<f64>>, take: usize| {
            let (count, values) = floats(&doc, bin, index(&a[name])?, shape, range)?;
            ensure(count == vertices, "GLB attribute count mismatch")?;
            if let Some(kept) = kept {
                kept.extend(values.chunks_exact(shape.1).flat_map(|v| &v[..take]));
            }
            Result::Ok(())
        };
        channel("NORMAL", ("VEC3", 3), [-1., 1.], &mut out.normals, 3)?;
        // Of a mesh whose slots do not all have some, none is told.
        if a.get("TEXCOORD_0").is_some() {
            channel("TEXCOORD_0", ("VEC2", 2), [-64., 64.], &mut out.uvs, 2)?;
        } else {
            out.uvs = None;
        }
        // Nothing lets through by its fourth channel: a material of its own is opaque.
        if a.get("COLOR_0").is_some() {
            channel("COLOR_0", ("VEC4", 4), [0., 1.], &mut out.colors, 3)?;
        } else {
            out.colors = None;
        }
        let (ct, count, range) = accessor(&doc, index(&p["indices"])?, "SCALAR", 1, bin.len())?;
        let read: Vec<u32> = if ct == 5123 {
            let words = bin[range].as_chunks::<2>().0.iter();
            words.map(|&a| u16::from_le_bytes(a).into()).collect()
        } else {
            let words = bin[range].as_chunks::<4>().0.iter();
            words.map(|&a| u32::from_le_bytes(a)).collect()
        };
        ensure(
            count.is_multiple_of(3) && read.iter().all(|&i| (i as usize) < vertices),
            "GLB triangles out of bounds",
        )?;
        ensure(
            out.indices.len() + count <= 3 * MAX_TRIANGLES,
            "GLB triangle budget",
        )?;
        out.indices
            .extend(read.into_iter().map(|i| i + before as u32));
    }
    ensure(
        list(&doc["accessors"]).len() == channels && list(&doc["bufferViews"]).len() == channels,
        "unsupported GLB data channels",
    )?;
    Ok(out)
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
            // What the cooker says of every slot.
            "materials":[{"id":"cooked","baseColor":[1,1,1],"roughness":1}],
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
            let reference = source(json!([{"id":"reference","material":"cooked","mesh":{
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

    type Row = (String, [u8; 32], Vec<u8>);
    /// Three bodies as the cooker wrote them: one, one of two slots that has colours, and a box that has coordinates.
    fn bodies() -> [Row; 3] {
        let scenes = include_str!("../tests/fixtures/same-picture-scenes.json");
        let rows = crate::approved::read(&serde_json::from_str(scenes).unwrap());
        rows.try_into().expect("three bodies")
    }
    fn records(rows: &[Row]) -> Vec<StaticAsset<'_>> {
        rows.iter()
            .map(|(id, sha256, glb)| StaticAsset {
                id,
                sha256: *sha256,
                glb,
            })
            .collect()
    }
    /// A GLB whose document was changed, approved as it is now.
    fn changed(glb: &[u8], change: impl FnOnce(&mut Value)) -> Row {
        let long = word(glb, 12).unwrap() as usize;
        let mut doc: Value = serde_json::from_slice(&glb[20..20 + long]).unwrap();
        change(&mut doc);
        let mut text = doc.to_string().into_bytes();
        text.resize(text.len().next_multiple_of(4), b' ');
        let rest = &glb[20 + long..];
        let all = (20 + text.len() + rest.len()) as u32;
        let mut out = glb[..8].to_vec();
        out.extend(
            [all, text.len() as u32, 0x4e4f_534a]
                .map(u32::to_le_bytes)
                .as_flattened(),
        );
        out.extend(text);
        out.extend(rest);
        ("changed".to_owned(), Sha256::digest(&out).into(), out)
    }

    #[test]
    fn the_slots_of_a_body_are_one_closed_surface_that_keeps_what_all_of_them_have() {
        let [bust, painted, crate_] = bodies();
        let all = PreparedStaticAssets::new(&records(&[bust, painted.clone(), crate_])).unwrap();
        let told = |id: &str| {
            let a = all.get(id).unwrap();
            let whole = (a.geometry.closed(), a.geometry.triangles() == a.triangles);
            (a.vertices, a.triangles, a.uvs, a.colors, whole)
        };
        assert_eq!(told("bust"), (262, 520, false, false, (true, true)));
        // The ring where its two slots meet is there twice, and they close all the same.
        assert_eq!(told("painted"), (290, 520, false, true, (true, true)));
        assert_eq!(told("crate"), (24, 12, true, false, (true, true)));
        let source = decode(&painted.2).unwrap();
        assert_eq!(source.colors.unwrap().len(), 3 * 290);
        // Of two slots, one of which has no coordinates, none is told.
        let half = changed(&bodies()[2].2, |doc| {
            let mut slot = doc["meshes"][0]["primitives"][0].clone();
            slot["attributes"]
                .as_object_mut()
                .unwrap()
                .remove("TEXCOORD_0");
            slot["material"] = 1.into();
            // It has arrays of its own.
            for (from, at) in [("POSITION", 0), ("NORMAL", 1)] {
                let index = doc["accessors"].as_array().unwrap().len();
                let accessor = doc["accessors"][at].clone();
                let view = doc["bufferViews"][at].clone();
                doc["accessors"].as_array_mut().unwrap().push(accessor);
                doc["bufferViews"].as_array_mut().unwrap().push(view);
                slot["attributes"][from] = index.into();
            }
            let index = slot["indices"].as_u64().unwrap() as usize;
            for list in ["accessors", "bufferViews"] {
                let one = doc[list][index].clone();
                doc[list].as_array_mut().unwrap().push(one);
            }
            slot["indices"] = (doc["accessors"].as_array().unwrap().len() - 1).into();
            doc["meshes"][0]["primitives"]
                .as_array_mut()
                .unwrap()
                .push(slot);
            let name = json!({"name":"slot-1","pbrMetallicRoughness":{"metallicFactor":0,"roughnessFactor":1}});
            doc["materials"].as_array_mut().unwrap().push(name);
        });
        let source = decode(&half.2).unwrap();
        assert_eq!((source.uvs, source.indices.len()), (None, 72));
        assert_eq!(source.indices[36], source.indices[0] + 24);
    }

    #[test]
    fn a_glb_that_says_more_than_the_cooker_does_is_refused() {
        let [_, painted, _] = bodies();
        let refused = |change: &dyn Fn(&mut Value), why: &str| {
            let row = changed(&painted.2, change);
            let error = PreparedStaticAssets::new(&records(&[row])).err();
            assert!(
                error.as_ref().is_some_and(|e| e.contains(why)),
                "{why}: {error:?}"
            );
        };
        let slot = |doc: &mut Value| doc["materials"][1]["pbrMetallicRoughness"].take();
        // As it is, it is taken: what follows is refused for what it changes.
        let same = changed(&painted.2, |_| {});
        assert!(PreparedStaticAssets::new(&records(&[same])).is_ok());
        refused(
            &|d| d["materials"][1]["pbrMetallicRoughness"]["baseColorFactor"] = json!([1, 0, 0, 1]),
            "material",
        );
        refused(
            &|d| d["materials"][0]["pbrMetallicRoughness"]["roughnessFactor"] = 0.5.into(),
            "material",
        );
        refused(&|d| drop(slot(d)), "material");
        refused(&|d| d["materials"][0]["name"] = "skin".into(), "material");
        refused(
            &|d| d["materials"][0]["doubleSided"] = true.into(),
            "fields",
        );
        refused(
            &|d| drop(d["materials"].as_array_mut().unwrap().pop()),
            "slots",
        );
        refused(
            &|d| d["meshes"][0]["primitives"][1]["material"] = 0.into(),
            "mode",
        );
        refused(&|d| d["nodes"][0]["scale"] = json!([2, 2, 2]), "scene");
        refused(&|d| d["images"] = json!([{"uri":"skin.png"}]), "fields");
        refused(&|d| d["buffers"][0]["uri"] = "figure.bin".into(), "buffer");
        refused(
            &|d| d["meshes"][0]["primitives"][0]["targets"] = json!([]),
            "fields",
        );
        refused(&|d| d["accessors"][0]["count"] = 120_001.into(), "budget");
        refused(
            &|d| {
                d["accessors"][0]["count"] =
                    (d["accessors"][0]["count"].as_u64().unwrap() - 1).into()
            },
            "count",
        );
        refused(
            &|d| d["bufferViews"][0]["byteOffset"] = 1_000_000.into(),
            "bounds",
        );
    }

    #[test]
    fn a_revision_decodes_what_changed_and_a_page_writes_the_same_catalogue() {
        let [bust, painted, crate_] = bodies();
        let first = PreparedStaticAssets::new(&records(&[bust.clone(), crate_.clone()])).unwrap();
        // The first body becomes the second one; the box stays.
        let next = [
            ("bust".to_owned(), painted.1, painted.2.clone()),
            crate_.clone(),
        ];
        let second = first.revised(&records(&next)).unwrap();
        let same = |a: &PreparedStaticAssets, b: &PreparedStaticAssets, id: &str| {
            std::ptr::eq(&*a.get(id).unwrap().geometry, &*b.get(id).unwrap().geometry)
        };
        assert_eq!(
            [
                same(&first, &second, "crate"),
                same(&first, &second, "bust")
            ],
            [true, false]
        );
        assert!(same(&second, &second.clone(), "bust"));
        let digests: Vec<_> = second
            .revisions()
            .map(|(id, sha256)| (id, *sha256))
            .collect();
        assert_eq!(digests, [("bust", painted.1), ("crate", crate_.1)]);

        let bytes = next.iter().flat_map(|(id, sha256, glb)| {
            let long = [id.len(), glb.len()].map(|n| (n as u32).to_le_bytes());
            [long.as_flattened(), sha256, id.as_bytes(), glb].concat()
        });
        let bytes: Vec<u8> = bytes.collect();
        let written = first.written(&bytes).unwrap();
        assert!(written.revisions().eq(second.revisions()) && same(&first, &written, "crate"));
        assert_eq!(first.written(&[]).unwrap().revisions().count(), 0);
        for cut in [1, 39, 40, 43, 100, bytes.len() - 1] {
            assert_eq!(
                first.written(&bytes[..cut]).err().unwrap(),
                "truncated catalogue"
            );
        }
    }

    #[test]
    fn a_scene_has_as_many_assets_vertices_and_triangles_as_a_page_admits() {
        let [bust, ..] = bodies();
        let mut all = PreparedStaticAssets::new(&records(&[bust])).unwrap();
        let mut verdict = |vertices, triangles, nodes| {
            let entry = all.0.get_mut("bust").unwrap();
            (entry.vertices, entry.triangles) = (vertices, triangles);
            let nodes: Vec<_> = (0..nodes)
                .map(|k| json!({"id":format!("n{k}"),"asset":"bust"}))
                .collect();
            Scene::parse_with_assets(&source(json!(nodes)), &mut MeshCache::default(), Some(&all))
                .err()
        };
        assert_eq!(verdict(120_000, 160_000, 2), None);
        assert!(verdict(80_001, 1, 3).unwrap().ends_with("assetVertices"));
        assert!(verdict(1, 106_667, 3).unwrap().ends_with("assetTriangles"));
        assert_eq!(verdict(7_500, 10_000, 32), None);
        assert!(verdict(1, 1, 33).unwrap().ends_with("assets"));
    }
}
