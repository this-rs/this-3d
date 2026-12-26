//! Table-driven admission of textures and materials. Field lists, limits and
//! ranges come from `scene-table.json`, the file the JS validator is generated
//! from (`web/scripts/gen-scene-table.mjs`).
//!
//! A material is a few plain numbers, `Surface`, and for those that have more
//! a `Skin`: textures, relief, projection, vertex colours, coat and sheen. A
//! surface is seen through its skin at the point that a ray meets
//! (`Scene::seen`). A path that samples no image takes each texture for its
//! mean and says so (`Skin::flat`).
use super::{MeshCache, Object, Result, Surface};
use super::{array, check, color, flag, identifier, number, object, scalar};
use crate::texture::{Kind, Spec, Texels, Usage};
use crate::trace::Contact;
use glam::DVec3 as V;
use serde_json::{Value, json};
use std::collections::BTreeMap;
use std::sync::{Arc, OnceLock};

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

/// What a material has beyond its plain numbers: its pictures and its layers.
#[derive(Debug, PartialEq)]
pub(crate) struct Skin {
    pub base: Option<Arc<Texels>>,
    pub emissive: Option<Arc<Texels>>,
    pub roughness: Option<Arc<Texels>>,
    pub metallic: Option<Arc<Texels>>,
    /// Slopes, and how much of them is taken.
    pub relief: Option<(Arc<Texels>, f64)>,
    /// Explicit glTF tangent frames; absent on procedural relief.
    pub bitmap_tangents: Option<Arc<Vec<[f64; 4]>>>,
    /// Tiles a metre along the axes of the object, in place of its texture coordinates.
    pub triplanar: Option<f64>,
    pub vertex_colors: bool,
    /// Under this alpha there is nothing.
    pub cutoff: f64,
    /// Whether the alpha of the texture lets what is behind show.
    pub fades: bool,
    pub layers: Layers,
}
/// What lies over the surface: a clear coat, how much of it and how rough, and a sheen, its colour and how rough.
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub(crate) struct Layers {
    pub coat: Option<(f64, f64)>,
    pub sheen: Option<(V, f64)>,
}
impl Layers {
    pub const NONE: Self = Self {
        coat: None,
        sheen: None,
    };
}
/// A surface where a ray meets it.
pub(crate) struct Seen {
    pub surface: Surface,
    /// The way it looks there, relief included, on the side of the ray.
    pub shading: V,
    pub layers: Layers,
}

impl Skin {
    /// Whether its texture lets what is behind show.
    pub fn fades(&self) -> bool {
        self.fades && self.base.is_some()
    }
    /// Whether some of its surface is not there.
    pub fn holed(&self) -> bool {
        self.cutoff > 0. && self.base.is_some()
    }
    /// The surface of a node at a place, seen along `d`. Nothing where a texture leaves a hole.
    pub fn seen(&self, object: &Object, c: &Contact, point: V, d: V) -> Option<Seen> {
        self.seen_with_base(object, c, point, d, None)
    }
    /// The checked primary mip path provides the exact sampled base colour.
    /// Other slots and all ordinary material lookups retain their old logic.
    pub(crate) fn seen_with_base(
        &self,
        object: &Object,
        c: &Contact,
        point: V,
        d: V,
        base: Option<(V, f64)>,
    ) -> Option<Seen> {
        let mut m = object.surface;
        let back = d.dot(c.outward) > 0.;
        let smooth = if back { -c.shading } else { c.shading };
        let chart = if self.triplanar.is_none() {
            object.chart(c, point)
        } else {
            None
        };
        let across = self.triplanar.map(|tiles| {
            let (place, facing) = object.authored(point, c.shading);
            let w = facing * facing;
            let w = w * w;
            (place * tiles, facing, w / w.element_sum())
        });
        let read = |t: &Arc<Texels>| match (&across, &chart) {
            (Some((p, _, w)), _) => {
                let sides = [t.at(p.z, p.y), t.at(p.x, p.z), t.at(p.x, p.y)];
                let sum = |k: usize| sides[k].0 * w[k];
                (
                    sum(0) + sum(1) + sum(2),
                    sides[0].1 * w.x + sides[1].1 * w.y + sides[2].1 * w.z,
                )
            }
            (_, Some(chart)) => t.at(chart.uv.x, chart.uv.y),
            _ => (V::ONE, 1.),
        };
        let mut alpha = m.opacity;
        if let Some((rgb, a)) = base.or_else(|| self.base.as_ref().map(read)) {
            m.color *= rgb;
            alpha *= a;
        }
        if self.vertex_colors
            && let Some(own) = object.mesh.as_ref().and_then(|mesh| mesh.color(c.patch))
        {
            m.color *= own;
        }
        if self.holed() && alpha < self.cutoff {
            return None;
        }
        m.opacity = if self.fades { alpha } else { m.opacity };
        if let Some(t) = &self.roughness {
            m.roughness *= read(t).0.y;
        }
        if let Some(t) = &self.metallic {
            m.metal *= read(t).0.z;
        }
        if let Some(t) = &self.emissive {
            m.emission *= read(t).0;
        }
        let shading = if let Some(tangents) = &self.bitmap_tangents {
            // The profile requires a certified non-singular authored glTF frame, uniform scale,
            // UV0 and an opaque front side. No normal generation or derivative approximation.
            let bitmap = || {
                let (t, strength) = self.relief.as_ref()?;
                let uv = chart.as_ref()?.uv;
                let frame =
                    object
                        .mesh
                        .as_ref()?
                        .bitmap_frame(c.patch, tangents, object.rotation)?;
                let n = t.at(uv.x, uv.y).0 * 2. - 1.;
                let side = if back { -1. } else { 1. };
                let tangent = frame[0] * (n.x * strength);
                let bitangent = frame[1] * (n.y * strength);
                (side * (tangent + bitangent + frame[2] * n.z)).try_normalize()
            };
            // Only alpha admission may remove the face. The other sampled
            // material properties remain valid if its normal cannot be made.
            bitmap().unwrap_or(smooth)
        } else {
            self.relief.as_ref().map_or(smooth, |(t, strength)| {
                let slopes = |t: (V, f64)| {
                    let n = t.0 * 2. - 1.;
                    V::new(n.x * strength, n.y * strength, n.z)
                };
                match (&across, &chart) {
                    (Some((p, n, w)), _) => {
                        // The slopes of each projection over the normal that it is of ("whiteout").
                        let (x, y, z) = (
                            slopes(t.at(p.z, p.y)),
                            slopes(t.at(p.x, p.z)),
                            slopes(t.at(p.x, p.y)),
                        );
                        let x = V::new(x.x + n.z, x.y + n.y, x.z.abs() * n.x);
                        let y = V::new(y.x + n.x, y.y + n.z, y.z.abs() * n.y);
                        let z = V::new(z.x + n.x, z.y + n.y, z.z.abs() * n.z);
                        let sum =
                            V::new(x.z, x.y, x.x) * w.x + V::new(y.x, y.z, y.y) * w.y + z * w.z;
                        let turned = object.turned(sum.normalize_or_zero());
                        if back { -turned } else { turned }
                    }
                    (_, Some(chart)) => {
                        // Along the texture, across the normal: the longer of the two is of length one.
                        let flat = |v: V| v - smooth * v.dot(smooth);
                        let (du, dv) = (flat(chart.du), flat(chart.dv));
                        let long = du.length_squared().max(dv.length_squared()).sqrt();
                        if long == 0. {
                            return smooth;
                        }
                        let n = slopes(t.at(chart.uv.x, chart.uv.y));
                        let side = if back { -1. } else { 1. };
                        ((du * n.x + dv * n.y) * (side / long) + smooth * n.z)
                            .try_normalize()
                            .unwrap_or(smooth)
                    }
                    _ => smooth,
                }
            })
        };
        Some(Seen {
            surface: m,
            shading,
            layers: self.layers,
        })
    }
}

fn procedural(q: &Value) -> Result<Spec> {
    object(q, fields("procedural"))?;
    let types = table()["procedural"]["types"].as_object().expect("types");
    let kind = q["type"].as_str().filter(|k| types.contains_key(*k));
    let kind = kind.ok_or("unsupported procedural type")?;
    let mut given = BTreeMap::new();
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
        given.insert(name.as_str(), n);
    }
    let base = color(q, "color", V::ONE)?;
    let a = color(q, "colorA", base)?;
    let b = color(q, "colorB", color(&json!({"c": "#262f42"}), "c", V::ZERO)?)?;
    let told = |name: &str, usual: f64| given.get(name).copied().unwrap_or(usual);
    let kind = Kind::named(kind).ok_or("unsupported procedural type")?;
    Ok(Spec {
        kind,
        scale: told("scale", 8.) as u32,
        seed: told("seed", 1.) as u32,
        octaves: told("octaves", 4.) as u32,
        jitter: told("jitter", if kind == Kind::Dots { 0.4 } else { 1. }),
        mortar: told("mortar", 0.08),
        radius: told("radius", 0.3),
        angle: told("angle", 0.),
        turbulence: told("turbulence", if kind == Kind::Marble { 3. } else { 1.5 }),
        cutout: flag(q, "cutout", false)?,
        colors: [a, b],
    })
}

pub(super) fn parse_textures(doc: &Value) -> Result<BTreeMap<&str, Spec>> {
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
    /// `skins` takes what the material has beyond plain numbers.
    pub(super) fn parse(
        m: &Value,
        textures: &BTreeMap<&str, Spec>,
        cache: &mut MeshCache,
        skins: &mut Vec<Skin>,
    ) -> Result<Self> {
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
        for key in table()["textureSlots"].as_array().expect("slots") {
            let key = key.as_str().expect("slot");
            if let Some(id) = m.get(key) {
                let spec = id.as_str().and_then(|id| textures.get(id));
                let spec = *spec.ok_or_else(|| format!("unknown texture: {key}"))?;
                let usage = match key {
                    "normalTexture" => Usage::Normal,
                    "roughnessTexture" | "metallicTexture" => Usage::Data,
                    _ => Usage::Color,
                };
                slot.insert(key, cache.texels(spec, usage));
            }
        }
        let textured = !slot.is_empty();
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
        let layers = Layers {
            coat: positive("clearcoat")
                .then(|| {
                    Ok::<_, String>((
                        scalar(m, "clearcoat", 0., 0., 1.)?,
                        scalar(m, "clearcoatRoughness", 0., 0., 1.)?,
                    ))
                })
                .transpose()?,
            sheen: positive("sheen")
                .then(|| {
                    let share = scalar(m, "sheen", 0., 0., 1.)?;
                    Ok::<_, String>((
                        color(m, "sheenColor", V::ONE)? * share,
                        scalar(m, "sheenRoughness", 1., 0., 1.)?,
                    ))
                })
                .transpose()?,
        };
        let skin = (textured || vertex_colors || layers != Layers::default()).then(|| {
            let mut take = |key: &str| slot.remove(key);
            skins.push(Skin {
                base: take("baseColorTexture"),
                emissive: take("emissiveTexture"),
                roughness: take("roughnessTexture"),
                metallic: take("metallicTexture"),
                relief: take("normalTexture").map(|t| (t, m["normalScale"].as_f64().unwrap_or(1.))),
                bitmap_tangents: None,
                triplanar: triplanar.then(|| m["mappingScale"].as_f64().unwrap_or(1.)),
                vertex_colors,
                cutoff,
                fades: mode == Some("blend") || (mode.is_none() && opacity < 1.),
                layers,
            });
            (skins.len() - 1) as u16
        });
        Ok(Self {
            color: color(m, "baseColor", V::ONE)?,
            emission: color(m, "emissive", V::ZERO)? * scalar(m, "emissiveIntensity", 1., 0., 64.)?,
            metal,
            roughness: scalar(m, "roughness", 0.65, 0., 1.)?,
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
            skin,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// FNV-1a, 32 bits.
    fn sum(bytes: &[[u8; 4]]) -> u32 {
        bytes.iter().flatten().fold(0x811c_9dc5, |h, byte| {
            (h ^ u32::from(*byte)).wrapping_mul(0x0100_0193)
        })
    }

    #[test]
    fn a_texture_is_the_same_bytes_as_the_one_a_page_wraps_around_a_node() {
        // Told by `web/examples/same-picture/generate.mjs`, from the code that makes them for the page.
        let doc: Value =
            serde_json::from_str(include_str!("../tests/fixtures/same-picture-scenes.json"))
                .unwrap();
        let told = doc["textures"].as_array().unwrap();
        assert!(told.len() > 20);
        for t in told {
            let spec = procedural(&t["procedural"]).unwrap();
            for (name, usage) in [
                ("color", Usage::Color),
                ("data", Usage::Data),
                ("normal", Usage::Normal),
            ] {
                assert_eq!(
                    u64::from(sum(&spec.pixels(usage))),
                    t["sums"][name],
                    "{} as {name}",
                    t["procedural"]
                );
            }
        }
    }
}
