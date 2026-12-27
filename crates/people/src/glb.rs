//! A person in a file: a GLB that any engine opens — the skin and its pictures, the mouth, the eyes, an expression per morph target, what it plays as animations —, and
//! what an engine that knows it can do more with, under `extras.this`: hair as points with a direction, what an eye sees, what a mouth is made of.

use crate::hair::Strand;
use crate::locks::{Long, NODES};
use crate::neck;
use crate::person::{Mesh, Moved, Person};
use crate::speech::Play;
use glam::Vec3;
use image::RgbImage;
use serde_json::{Value, json};

#[derive(Default)]
struct File { bin: Vec<u8>, views: Vec<Value>, reads: Vec<Value> }

fn numbers(v: impl Iterator<Item = f32>) -> Vec<u8> { v.flat_map(f32::to_le_bytes).collect() }
/// Ranks among `many`, in two bytes each when they fit.
fn ranks(v: &[u32], many: usize) -> (Vec<u8>, u32) { if many <= 65_535 { (v.iter().flat_map(|i| (*i as u16).to_le_bytes()).collect(), 5123) } else { (v.iter().flat_map(|i| i.to_le_bytes()).collect(), 5125) } }
fn bounds(v: impl Iterator<Item = Vec3>) -> (Vec3, Vec3) { v.fold((Vec3::MAX, Vec3::MIN), |(a, b), p| (a.min(p), b.max(p))) }

impl File {
    fn put(&mut self, bytes: Vec<u8>) -> usize { while !self.bin.len().is_multiple_of(4) { self.bin.push(0); } self.views.push(json!({"buffer": 0, "byteOffset": self.bin.len(), "byteLength": bytes.len()})); self.bin.extend(bytes); self.views.len() - 1 }
    fn read(&mut self, bytes: Vec<u8>, kind: u32, many: usize, of: &str) -> usize { let v = self.put(bytes); self.reads.push(json!({"bufferView": v, "componentType": kind, "count": many, "type": of})); self.reads.len() - 1 }
    fn places(&mut self, p: &[Vec3]) -> usize { let (a, b) = bounds(p.iter().copied()); let i = self.read(numbers(p.iter().flat_map(|p| p.to_array())), 5126, p.len(), "VEC3"); self.reads[i]["min"] = json!(a.to_array()); self.reads[i]["max"] = json!(b.to_array()); i }
    fn vectors(&mut self, p: &[Vec3]) -> usize { self.read(numbers(p.iter().flat_map(|p| p.to_array())), 5126, p.len(), "VEC3") }
    fn indices(&mut self, v: &[u32], many: usize) -> usize { let (bytes, kind) = ranks(v, many); self.read(bytes, kind, v.len(), "SCALAR") }
    /// What each expression adds to a few vertices out of `many`; the others have nothing. In whole steps (`KHR_mesh_quantization`): places in parts of a metre by 32767 (three
    /// hundredths of a millimetre), slopes by 127. A face has sixty expressions, and most of the file is here.
    fn targets(&mut self, shapes: &[Moved], many: usize) -> Vec<Value> {
        shapes.iter().map(|s| {
            let at = (!s.at.is_empty()).then(|| { let (bytes, kind) = ranks(&s.at, many); (self.put(bytes), kind) });
            let mut few = |kind: u32, most: f32, v: &[Vec3]| {
                let steps: Vec<[i32; 3]> = v.iter().map(|p| p.to_array().map(|x| (x.clamp(-1.0, 1.0) * most).round() as i32)).collect();
                let (low, high) = steps.iter().fold(([0i32; 3], [0i32; 3]), |(a, b), p| (std::array::from_fn(|k| a[k].min(p[k])), std::array::from_fn(|k| b[k].max(p[k]))));
                let mut r = json!({"componentType": kind, "normalized": true, "count": many, "type": "VEC3", "min": low, "max": high});
                if let Some((i, of)) = at { let w = self.put(steps.iter().flatten().flat_map(|x| if kind == 5122 { (*x as i16).to_le_bytes().to_vec() } else { vec![*x as i8 as u8] }).collect()); r["sparse"] = json!({"count": v.len(), "indices": {"bufferView": i, "componentType": of}, "values": {"bufferView": w}}); }
                self.reads.push(r);
                self.reads.len() - 1
            };
            let (p, n) = (few(5122, 32767.0, &s.places), few(5120, 127.0, &s.normals));
            json!({"POSITION": p, "NORMAL": n})
        }).collect()
    }
    fn mesh(&mut self, m: &Mesh, material: usize) -> Value {
        let mut a = json!({"POSITION": self.places(&m.places), "NORMAL": self.vectors(&m.normals), "TEXCOORD_0": self.read(numbers(m.uv.iter().flat_map(|u| u.to_array())), 5126, m.uv.len(), "VEC2")});
        if !m.colours.is_empty() { a["COLOR_0"] = json!(self.read(numbers(m.colours.iter().flatten().copied()), 5126, m.colours.len(), "VEC4")); }
        let mut p = json!({"attributes": a, "indices": self.indices(&m.indices, m.places.len()), "material": material});
        let (mut bones, mut much) = (Vec::with_capacity(4 * m.places.len()), Vec::with_capacity(4 * m.places.len()));
        for i in 0..m.places.len() {
            // (The head first: it is what most of them follow. Their sum stays 255.)
            let [chest, neck, _] = m.follows.get(i).copied().unwrap_or([0.0, 0.0, 1.0]).map(|x| (x * 255.0).round() as u8);
            bones.extend([2, 1, 0, 0]); much.extend([255 - neck.saturating_add(chest), neck, chest, 0]);
        }
        p["attributes"]["JOINTS_0"] = json!(self.read(bones, 5121, m.places.len(), "VEC4"));
        let w = self.read(much, 5121, m.places.len(), "VEC4");
        self.reads[w]["normalized"] = json!(true);
        p["attributes"]["WEIGHTS_0"] = json!(w);
        if !m.shapes.is_empty() { p["targets"] = json!(self.targets(&m.shapes, m.places.len())); }
        p
    }
    /// Hair: a point each — its root, the skin it stands on, its way and width, its colour and length, the triangle that holds it.
    fn hair(&mut self, s: &[Strand], material: usize, on: usize) -> Value {
        let small = |v: Vec3, w: f32| [v.x, v.y, v.z, w].map(|x| (x.clamp(-1.0, 1.0) * 127.0).round() as i8 as u8);
        let roots: Vec<Vec3> = s.iter().map(|s| s.root).collect();
        let mut signed = |v: Vec<u8>| { let i = self.read(v, 5120, s.len(), "VEC4"); self.reads[i]["normalized"] = json!(true); i };
        let (n, d) = (signed(s.iter().flat_map(|s| small(s.normal, 0.0)).collect()), signed(s.iter().flat_map(|s| small(s.towards, s.wide / 0.0002)).collect()));
        // (Its colour by its square root; its length in parts of six centimetres, by its square root too.)
        let c = self.read(s.iter().flat_map(|s| [s.colour.x, s.colour.y, s.colour.z, s.length / 0.06].map(|x| (x.clamp(0.0, 1.0).sqrt() * 255.0).round() as u8)).collect(), 5121, s.len(), "VEC4");
        self.reads[c]["normalized"] = json!(true);
        let t = self.read(s.iter().flat_map(|s| s.on.to_le_bytes()).collect(), 5125, s.len(), "SCALAR");
        json!({"mode": 0, "attributes": {"POSITION": self.places(&roots), "_NORMALE": n, "_VERS": d, "_COULEUR": c, "_TRIANGLE": t}, "material": material, "extras": {"this": {"sur": on}}})
    }
    /// Long hair: `NODES` points each, one after the other — their place, their colour and width —, and, for each of them, the triangle that holds the hair.
    fn locks(&mut self, s: &[Long], material: usize, on: usize) -> Value {
        let nodes: Vec<Vec3> = s.iter().flat_map(|l| l.nodes).collect();
        // (Its colour by its square root; its width in parts of four tenths of a millimetre. It thins towards its tip.)
        let c = self.read(s.iter().flat_map(|l| (0..NODES).flat_map(move |k| { let t = k as f32 / (NODES - 1) as f32; [l.colour.x.sqrt(), l.colour.y.sqrt(), l.colour.z.sqrt(), l.wide * (1.0 - 0.55 * t.powi(3)) / 0.0004] }).map(|x| (x.clamp(0.0, 1.0) * 255.0).round() as u8)).collect(), 5121, nodes.len(), "VEC4");
        self.reads[c]["normalized"] = json!(true);
        let t = self.read(s.iter().flat_map(|l| l.on.to_le_bytes()).collect(), 5125, s.len(), "SCALAR");
        json!({"mode": 0, "attributes": {"POSITION": self.places(&nodes), "_COULEUR": c}, "material": material, "extras": {"this": {"sur": on, "noeuds": NODES, "triangles": t}}})
    }
}

/// Writes it. `plays`: what it can play, by name.
pub fn write(p: &Person, plays: &[(&str, Play)]) -> Result<Vec<u8>, String> {
    let jpeg = |i: &RgbImage, q: u8| -> Result<Vec<u8>, String> { let mut s = Vec::new(); image::codecs::jpeg::JpegEncoder::new_with_quality(&mut s, q).encode_image(i).map_err(|e| e.to_string())?; Ok(s) };
    let mut f = File::default();
    let mut primitives = vec![f.mesh(&p.skins[0].0, 0), f.mesh(&p.skins[1].0, 1), f.mesh(&p.mouth, 2)];
    for (k, (_, _, s)) in p.skins.iter().enumerate() { if !s.is_empty() { primitives.push(f.hair(s, 3, k)); } }
    for (k, l) in p.locks.iter().enumerate() { if !l.is_empty() { primitives.push(f.locks(l, 3, k)); } }
    // The person, its eyes, then its joints, each in the frame of the one that bears it; the eyes are in the head.
    let [chest, neck, head] = p.joints;
    let mut nodes = vec![json!({"name": "person", "mesh": 0, "skin": 0})];
    let unbound: Vec<f32> = p.joints.iter().flat_map(|j| glam::Mat4::from_translation(-*j).to_cols_array()).collect();
    let unbound = f.read(numbers(unbound.into_iter()), 5126, 3, "MAT4");
    let mut meshes = vec![json!({"primitives": primitives, "weights": vec![0.0; p.names.len()], "extras": {"targetNames": p.names}})];
    for (k, (centre, b)) in p.eyes.iter().enumerate() {
        let places: Vec<Vec3> = b.places.iter().map(|q| *q - *centre).collect();
        let a = json!({"POSITION": f.places(&places), "NORMAL": f.vectors(&b.normals), "TEXCOORD_0": f.read(numbers(b.plane.iter().flat_map(|u| u.to_array())), 5126, b.plane.len(), "VEC2"),
            // (What it sees of the outside, in the place of a colour: whereto, then how much.)
            "COLOR_0": f.read(numbers(b.seen.iter().flat_map(|[x, y, z, w]| [x * 0.5 + 0.5, y * 0.5 + 0.5, z * 0.5 + 0.5, *w])), 5126, b.seen.len(), "VEC4")});
        meshes.push(json!({"primitives": [{"attributes": a, "indices": f.indices(&b.indices, b.places.len()), "material": 4}]}));
        nodes.push(json!({"name": (if k == 0 { "eye_left" } else { "eye_right" }), "mesh": meshes.len() - 1, "translation": (*centre - head).to_array()}));
    }
    for (k, (place, holds)) in [(chest, vec![4]), (neck - chest, vec![5]), (head - neck, vec![1, 2])].into_iter().enumerate() { nodes.push(json!({"name": neck::NAMES[k], "translation": place.to_array(), "children": holds})); }
    let mut animations = Vec::new();
    for (name, play) in plays.iter().filter(|(_, p)| p.times.len() > 1) {
        let t = f.read(numbers(play.times.iter().copied()), 5126, play.times.len(), "SCALAR");
        f.reads[t]["min"] = json!([play.times[0]]);
        f.reads[t]["max"] = json!([play.times[play.times.len() - 1]]);
        let w = f.read(numbers(play.weights.iter().flatten().copied()), 5126, play.times.len() * p.names.len(), "SCALAR");
        let q = f.read(numbers(play.gaze.iter().flat_map(|[side, up]| glam::Quat::from_euler(glam::EulerRot::YXZ, *side, -*up, 0.0).to_array())), 5126, play.times.len(), "VEC4");
        // (A head that turns does it with its neck as much as with itself.)
        let turns = neck::SHARES.map(|s| f.read(numbers(play.head.iter().flat_map(|[side, up, lean]| glam::Quat::from_euler(glam::EulerRot::YXZ, side * s, -up * s, lean * s).to_array())), 5126, play.times.len(), "VEC4"));
        animations.push(json!({"name": name, "samplers": [{"input": t, "output": w}, {"input": t, "output": q}, {"input": t, "output": turns[0]}, {"input": t, "output": turns[1]}], "channels": [{"sampler": 2, "target": {"node": 4, "path": "rotation"}}, {"sampler": 3, "target": {"node": 5, "path": "rotation"}}, {"sampler": 0, "target": {"node": 0, "path": "weights"}}, {"sampler": 1, "target": {"node": 1, "path": "rotation"}}, {"sampler": 1, "target": {"node": 2, "path": "rotation"}}]}));
    }
    let mut images = Vec::new();
    for (_, m, _) in &p.skins { for (i, q) in [(&m.colour, 92), (&m.normal, 92), (&m.sheet, 90), (&m.flesh, 88)] { let v = f.put(jpeg(i, q)?); images.push(json!({"bufferView": v, "mimeType": "image/jpeg"})); } }
    let g = &p.genes;
    let skin = |name: &str, k: usize| json!({"name": name, "pbrMetallicRoughness": {"baseColorTexture": {"index": k}, "metallicFactor": 0.0, "metallicRoughnessTexture": {"index": k + 2}}, "normalTexture": {"index": k + 1}, "occlusionTexture": {"index": k + 2}, "emissiveTexture": {"index": k + 3}, "extras": {"this": {"corps": true, "teint": true, "age": g.age, "plis": name == "face"}}});
    let mut doc = json!({
        "asset": {"version": "2.0", "generator": "this-3d people", "copyright": "Face shapes: ICT-FaceKit, (c) 2020 USC Institute for Creative Technologies, MIT"},
        "extensionsUsed": ["KHR_mesh_quantization"], "extensionsRequired": ["KHR_mesh_quantization"],
        "scene": 0, "scenes": [{"nodes": [0, 3]}], "nodes": nodes, "skins": [{"joints": [3, 4, 5], "skeleton": 3, "inverseBindMatrices": unbound}], "meshes": meshes, "animations": animations,
        "accessors": f.reads, "images": images, "textures": (0..8).map(|i| json!({"source": i})).collect::<Vec<_>>(),
        "materials": [skin("face", 0), skin("head", 4), {"name": "mouth", "pbrMetallicRoughness": {"metallicFactor": 0.0, "roughnessFactor": 0.3}, "extras": {"this": {"bouche": true}}},
            {"name": "hair", "pbrMetallicRoughness": {"metallicFactor": 0.0, "roughnessFactor": 0.4}, "extras": {"this": {"fil": true}}},
            {"name": "eyes", "pbrMetallicRoughness": {"baseColorFactor": [g.iris.x, g.iris.y, g.iris.z, 1.0], "metallicFactor": 0.0, "roughnessFactor": 0.1}, "extras": {"this": {"oeil": true}}}],
        "bufferViews": f.views, "buffers": [{"byteLength": f.bin.len()}],
    });
    if animations.is_empty() { doc.as_object_mut().map(|o| o.remove("animations")); }
    let mut text = serde_json::to_vec(&doc).map_err(|e| e.to_string())?;
    while !text.len().is_multiple_of(4) { text.push(b' '); }
    while !f.bin.len().is_multiple_of(4) { f.bin.push(0); }
    let mut s = Vec::with_capacity(28 + text.len() + f.bin.len());
    for x in [0x4654_6C67u32, 2, (28 + text.len() + f.bin.len()) as u32, text.len() as u32, 0x4E4F_534A] { s.extend(x.to_le_bytes()); }
    s.extend(&text);
    for x in [f.bin.len() as u32, 0x004E_4942] { s.extend(x.to_le_bytes()); }
    s.extend(&f.bin);
    Ok(s)
}
