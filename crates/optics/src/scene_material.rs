//! Table-driven admission of textures and materials. Field lists, limits and
//! ranges come from `scene-table.json`, the file the JS validator is generated
//! from (`web/scripts/gen-scene-table.mjs`).
//!
//! The tracer is analytic and samples no image. Every authored field is
//! validated exactly like the web schema, then approximated:
//! - a procedural texture becomes its mean (colour: linear mid-mix of
//!   `colorA`/`colorB`; `solid` is `colorA`), multiplied into the matching
//!   base colour, emission, roughness (G) or metallic (B) channel;
//! - normal maps, clearcoat, sheen, triplanar mapping and vertex colours do
//!   not change the traced image (`unrendered.rs` reports them);
//! - `opacity` blends the surface with what lies straight behind it. A
//!   surface whose opacity is under its legacy `alphaCutoff` is not drawn,
//!   as in the browser.
use super::{Result, Surface, array, check, color, flag, identifier, number, object, scalar};
use glam::DVec3 as V;
use serde_json::{Value, json};
use std::collections::BTreeMap;
use std::sync::OnceLock;

pub(super) fn table() -> &'static Value {
    static TABLE: OnceLock<Value> = OnceLock::new();
    TABLE.get_or_init(|| {
        serde_json::from_str(include_str!("scene-table.json")).expect("valid scene-table.json")
    })
}
pub(super) fn limit(name: &str) -> usize {
    table()["limits"][name].as_u64().expect("known limit") as usize
}
pub(super) fn fields(group: &str) -> &'static str {
    table()["fields"][group]
        .as_str()
        .expect("known field group")
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub(super) struct Texture {
    /// Mean colour, linear working space.
    mean: V,
    /// Mean raw channels when the texture is read as data (roughness, metallic).
    data: V,
}

fn encode(c: V) -> V {
    let f = |v: f64| {
        let v = v.clamp(0., 1.);
        if v <= 0.0031308 {
            v * 12.92
        } else {
            1.055 * v.powf(1. / 2.4) - 0.055
        }
    };
    V::new(f(c.x), f(c.y), f(c.z))
}

fn procedural(q: &Value) -> Result<Texture> {
    object(q, fields("procedural"))?;
    let types = table()["procedural"]["types"].as_object().expect("types");
    let kind = q["type"].as_str().filter(|k| types.contains_key(*k));
    let kind = kind.ok_or("unsupported procedural type")?;
    for (name, r) in table()["procedural"]["params"].as_object().expect("params") {
        let Some(value) = q.get(name) else { continue };
        let n = number(
            value,
            r["min"].as_f64().unwrap(),
            r["max"].as_f64().unwrap(),
        )
        .map_err(|why| format!("texture.{name}: {why}"))?;
        check(
            r.get("int").is_none() || n.fract() == 0.,
            "texture parameter must be an integer",
        )?;
        let listed = types[kind]
            .as_array()
            .expect("list")
            .iter()
            .any(|k| k == name);
        check(
            name == "scale" || listed,
            "texture parameter not applicable to its type",
        )?;
    }
    flag(q, "cutout", false)?;
    let base = color(q, "color", V::ONE)?;
    let a = color(q, "colorA", base)?;
    let b = color(q, "colorB", color(&json!({"c": "#262f42"}), "c", V::ZERO)?)?;
    let solid = kind == "solid";
    Ok(Texture {
        mean: if solid { a } else { (a + b) * 0.5 },
        data: if solid {
            encode(a)
        } else {
            (encode(a) + encode(b)) * 0.5
        },
    })
}

pub(super) fn parse_textures(doc: &Value) -> Result<BTreeMap<&str, Texture>> {
    let mut out = BTreeMap::new();
    for t in array(doc, "textures", limit("textures"))? {
        object(t, fields("texture"))?;
        check(
            t["kind"] == "procedural",
            "only local procedural textures are supported",
        )?;
        let texture = procedural(&t["procedural"])?;
        check(
            out.insert(identifier(t)?, texture).is_none(),
            "duplicate texture",
        )?;
    }
    Ok(out)
}

fn enumerated(m: &Value, key: &str) -> Result<Option<&'static str>> {
    let Some(v) = m.get(key) else { return Ok(None) };
    let allowed = table()["enums"][key].as_array().expect("enum");
    allowed
        .iter()
        .find(|a| *a == v)
        .map(|a| a.as_str())
        .ok_or_else(|| format!("invalid {key}"))
}

impl Surface {
    pub(super) fn parse(m: &Value, textures: &BTreeMap<&str, Texture>) -> Result<Self> {
        object(m, fields("material"))?;
        for (key, r) in table()["materialRanges"].as_object().expect("ranges") {
            if m.get(key).is_some() {
                scalar(m, key, 0., r[0].as_f64().unwrap(), r[1].as_f64().unwrap())?;
            }
        }
        for key in ["baseColor", "emissive", "attenuationColor", "sheenColor"] {
            color(m, key, V::ZERO)?;
        }
        let vertex_colors = flag(m, "vertexColors", false)?;
        let two_sided = flag(m, "doubleSided", false)?;
        let triplanar = enumerated(m, "mapping")? == Some("triplanar");
        let mode = enumerated(m, "alphaMode")?;
        let has = |k: &str| m.get(k).is_some();
        let positive = |k: &str| m.get(k).and_then(Value::as_f64).is_some_and(|v| v > 0.);
        let opacity = scalar(m, "opacity", 1., 0., 1.)?;
        let cutoff = scalar(m, "alphaCutoff", 0., 0., 1.)?;
        let transmit = scalar(m, "transmission", 0., 0., 1.)?;
        let metal = scalar(m, "metallic", 0., 0., 1.)?;
        let h = scalar(m, "thickness", 0., 0., 100.)?;
        if transmit > 0. {
            check(
                opacity == 1. && metal == 0. && cutoff == 0. && mode.is_none_or(|k| k == "opaque"),
                "transmission requires opacity 1, metallic 0 and alphaCutoff 0",
            )?;
        } else {
            check(
                !has("thickness") && !has("attenuationColor") && !has("attenuationDistance"),
                "thickness and attenuation require positive transmission",
            )?;
        }
        let mut absorption = V::ZERO;
        if has("attenuationColor") || has("attenuationDistance") {
            check(
                h > 0. && has("attenuationColor") && has("attenuationDistance"),
                "incomplete attenuation",
            )?;
            let c = color(m, "attenuationColor", V::ONE)?;
            let distance = number(&m["attenuationDistance"], 1e-6, 1e6)?;
            // A zero channel absorbs all energy in that band for any positive path.
            absorption = V::new(-c.x.ln(), -c.y.ln(), -c.z.ln()) / distance;
        }
        check(
            !has("clearcoatRoughness") || positive("clearcoat"),
            "clearcoatRoughness requires clearcoat",
        )?;
        check(
            !(has("sheenColor") || has("sheenRoughness")) || positive("sheen"),
            "sheenColor and sheenRoughness require sheen",
        )?;
        let mut slot = BTreeMap::new();
        let mut textured = false;
        for key in table()["textureSlots"].as_array().expect("slots") {
            let key = key.as_str().expect("slot");
            if let Some(id) = m.get(key) {
                let tex = id.as_str().and_then(|id| textures.get(id));
                slot.insert(key, *tex.ok_or_else(|| format!("unknown texture: {key}"))?);
                textured = true;
            }
        }
        check(
            !has("normalScale") || has("normalTexture"),
            "normalScale requires normalTexture",
        )?;
        check(!triplanar || textured, "triplanar needs a texture slot")?;
        check(
            !has("mappingScale") || triplanar,
            "mappingScale requires triplanar mapping",
        )?;
        // Without an explicit mode opacity and alphaCutoff keep their legacy independent meaning.
        check(
            match mode {
                None => true,
                Some("opaque") => opacity == 1. && cutoff == 0.,
                Some("blend") => cutoff == 0.,
                _ => cutoff > 0. && opacity == 1.,
            },
            "alphaMode inconsistent with opacity or alphaCutoff",
        )?;
        let tex = |key: &str, pick: fn(&Texture) -> V| slot.get(key).map_or(V::ONE, pick);
        let roughness =
            scalar(m, "roughness", 0.65, 0., 1.)? * tex("roughnessTexture", |t| t.data).y;
        Ok(Self {
            color: color(m, "baseColor", V::ONE)? * tex("baseColorTexture", |t| t.mean),
            emission: color(m, "emissive", V::ZERO)?
                * scalar(m, "emissiveIntensity", 1., 0., 64.)?
                * tex("emissiveTexture", |t| t.mean),
            metal: metal * tex("metallicTexture", |t| t.data).z,
            roughness,
            transmit,
            ior: scalar(m, "ior", 1.5, 1., 2.333)?,
            absorption,
            two_sided,
            // Without a mode, the cutoff discards a uniformly fainter surface.
            opacity: if mode.is_none() && opacity < cutoff {
                0.
            } else {
                opacity
            },
            textured,
            triplanar,
            vertex_colors,
        })
    }
}
