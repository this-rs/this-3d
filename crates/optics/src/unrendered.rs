//! What a scene asks for that this path does not draw.
//!
//! The format is shared with the Three.js renderer; the tracer admits every
//! field of it and draws a subset. This pass runs on an admitted document and
//! names, by path, each authored field that changes the reference image but
//! not the traced one. A host shows the list, or falls back to another path.
//! An empty list means the traced image is not missing anything it was asked.
use super::{Object, Shape};
use serde_json::Value;

/// Reason shared by every field without a counterpart in the tracer.
const SKIPPED: &str = "accepted by the format, not rendered by this path";

fn items<'a>(doc: &'a Value, key: &str) -> impl Iterator<Item = &'a Value> {
    doc.get(key).and_then(Value::as_array).into_iter().flatten()
}
fn present(v: &Value) -> impl Iterator<Item = &str> {
    v.as_object()
        .into_iter()
        .flat_map(|m| m.keys().map(String::as_str))
}
fn positive(v: &Value, key: &str) -> bool {
    v.get(key).and_then(Value::as_f64).is_some_and(|x| x > 0.)
}

pub(super) fn list(doc: &Value, objects: &[Object]) -> Vec<String> {
    let mut out = Vec::new();
    let mut skip = |path: String| out.push(format!("{path}: {SKIPPED}"));

    for key in doc.get("post").map(present).into_iter().flatten() {
        skip(format!("post.{key}"));
    }
    let mut kinds: Vec<&str> = items(doc, "effects")
        .filter(|e| e["enabled"] != false)
        .filter_map(|e| e["kind"].as_str())
        .collect();
    if !kinds.is_empty() {
        let count = kinds.len();
        kinds.sort_unstable();
        kinds.dedup();
        skip(format!("effects ({count}: {})", kinds.join(", ")));
    }
    for (i, l) in items(doc, "lights").enumerate() {
        // Traced shadows are exact and hard: the map settings have no object
        // here, only the blur changes the picture.
        if positive(&l["shadow"], "softness") {
            skip(format!("lights[{i}].shadow.softness"));
        }
    }
    for n in items(doc, "nodes") {
        let id = n["id"].as_str().unwrap_or_default();
        if n.get("label").is_some() {
            out.push(format!("nodes.{id}.label: {SKIPPED}"));
        }
    }
    // Objects are sorted by name; the instances of a node share one mesh.
    let mut last = None;
    for o in objects.iter().filter(|o| o.shape == Shape::Mesh) {
        let skipped = o.mesh.as_ref().map_or(0, |m| m.skipped);
        if skipped > 0 && last != Some(&o.name) {
            out.push(format!(
                "nodes.{}.mesh: {skipped} triangles without area left out",
                o.name
            ));
        }
        last = Some(&o.name);
    }
    out
}

/// What the shader of the page leaves out besides. It samples no image, and takes each texture for its mean; it has one
/// background, no fog and no curve of tones.
#[cfg(feature = "gpu")]
pub(super) fn unsampled(doc: &Value) -> Vec<String> {
    let mut out = Vec::new();
    for key in doc.get("environment").map(present).into_iter().flatten() {
        out.push(format!("environment.{key}: {SKIPPED}"));
    }
    for t in items(doc, "textures") {
        if t["procedural"]["cutout"] == true {
            let id = t["id"].as_str().unwrap_or_default();
            out.push(format!("textures.{id}.procedural.cutout: {SKIPPED}"));
        }
    }
    for m in items(doc, "materials") {
        let id = m["id"].as_str().unwrap_or_default();
        for key in present(m) {
            let why = match key {
                "normalTexture" | "vertexColors" => SKIPPED,
                "clearcoat" | "sheen" if positive(m, key) => SKIPPED,
                "mapping" if m[key] == "triplanar" => SKIPPED,
                "baseColorTexture" | "emissiveTexture" => "reduced to its mean colour",
                "roughnessTexture" | "metallicTexture" => "reduced to its mean value",
                _ => continue,
            };
            out.push(format!("materials.{id}.{key}: {why}"));
        }
    }
    out
}
