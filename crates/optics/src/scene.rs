//! Admission of the ray-traceable subset of scene v2, independent of JS.
use glam::{DQuat, DVec3 as V, EulerRot};
use serde_json::{Value, json};
use std::collections::{BTreeMap, BTreeSet};

#[path = "accel.rs"]
mod accel;
#[path = "effects.rs"]
mod effects;
pub(crate) use accel::Candidates;
#[path = "environment.rs"]
mod environment;

const MAX_NODES: usize = 256;
type Result<T> = std::result::Result<T, String>;

fn check(ok: bool, message: &str) -> Result<()> {
    ok.then_some(()).ok_or_else(|| message.to_owned())
}
fn object(v: &Value, allowed: &str) -> Result<()> {
    let fields = v.as_object().ok_or("expected an object")?;
    for (name, value) in fields {
        if value.is_null() || !allowed.split_ascii_whitespace().any(|k| k == name) {
            return Err(format!("unsupported or null scene property: {name}"));
        }
    }
    Ok(())
}
fn array<'a>(v: &'a Value, key: &str, max: usize) -> Result<&'a [Value]> {
    match v.get(key) {
        None => Ok(&[]),
        Some(Value::Array(a)) if a.len() <= max => Ok(a),
        _ => Err(format!("invalid array or budget exceeded: {key}")),
    }
}
fn number(v: &Value, lo: f64, hi: f64) -> Result<f64> {
    v.as_f64()
        .filter(|n| (lo..=hi).contains(n))
        .ok_or_else(|| format!("number outside {lo}..{hi}"))
}
fn scalar(v: &Value, key: &str, default: f64, lo: f64, hi: f64) -> Result<f64> {
    v.get(key).map_or(Ok(default), |x| {
        number(x, lo, hi).map_err(|why| format!("{key}: {why}"))
    })
}
fn flag(v: &Value, key: &str, default: bool) -> Result<bool> {
    v.get(key).map_or(Ok(default), |x| {
        x.as_bool().ok_or_else(|| format!("invalid {key} flag"))
    })
}
fn xyz(v: &Value, lo: f64, hi: f64) -> Result<V> {
    check(
        v.as_array().is_some_and(|a| a.len() == 3),
        "expected three components",
    )?;
    Ok(V::new(
        number(&v[0], lo, hi)?,
        number(&v[1], lo, hi)?,
        number(&v[2], lo, hi)?,
    ))
}
fn position(v: &Value, key: &str, default: V) -> Result<V> {
    v.get(key).map_or(Ok(default), |x| xyz(x, -1000., 1000.))
}
fn identifier(v: &Value) -> Result<&str> {
    let id = v["id"].as_str().ok_or("missing id")?;
    check(
        id.len() <= 64
            && id.split(['-', '.']).all(|word| {
                !word.is_empty()
                    && word
                        .bytes()
                        .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit())
            }),
        "invalid id",
    )?;
    Ok(id)
}

fn color(v: &Value, key: &str, fallback: V) -> Result<V> {
    match v.get(key) {
        None => Ok(fallback),
        Some(Value::String(s)) => {
            let code = s.strip_prefix('#').unwrap_or(s);
            check(
                matches!(code.len(), 3 | 6) && code.bytes().all(|b| b.is_ascii_hexdigit()),
                "invalid hex color",
            )?;
            let stride = code.len() / 3;
            let linear = |i: usize| {
                let b = u8::from_str_radix(&code[i * stride..(i + 1) * stride], 16).unwrap();
                let c = f64::from(b) / if stride == 1 { 15. } else { 255. };
                if c <= 0.04045 {
                    c / 12.92
                } else {
                    ((c + 0.055) / 1.055).powf(2.4)
                }
            };
            Ok(V::new(linear(0), linear(1), linear(2)))
        }
        Some(value) => xyz(value, 0., 1.),
    }
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) struct Surface {
    pub color: V,
    pub emission: V,
    pub metal: f64,
    pub roughness: f64,
    pub transmit: f64,
    pub ior: f64,
    pub absorption: V,
    pub two_sided: bool,
}
impl Surface {
    fn parse(m: &Value) -> Result<Self> {
        object(
            m,
            "id baseColor emissive emissiveIntensity metallic roughness ior transmission thickness attenuationColor attenuationDistance doubleSided opacity alphaCutoff",
        )?;
        let transmit = scalar(m, "transmission", 0., 0., 1.)?;
        let metal = scalar(m, "metallic", 0., 0., 1.)?;
        let h = scalar(m, "thickness", 0., 0., 100.)?;
        check(
            scalar(m, "opacity", 1., 0., 1.)? == 1. && scalar(m, "alphaCutoff", 0., 0., 1.)? == 0.,
            "alpha blending and cutouts are unsupported",
        )?;
        check(
            if transmit > 0. {
                metal == 0.
            } else {
                m.get("thickness").is_none()
            },
            "invalid transmission material",
        )?;
        let mut absorption = V::ZERO;
        if m.get("attenuationColor").is_some() || m.get("attenuationDistance").is_some() {
            check(
                h > 0.
                    && m.get("attenuationColor").is_some()
                    && m.get("attenuationDistance").is_some(),
                "incomplete attenuation",
            )?;
            let c = color(m, "attenuationColor", V::ONE)?;
            let distance = number(&m["attenuationDistance"], 1e-6, 1e6)?;
            // A zero channel absorbs all energy in that band for any positive path.
            absorption = V::new(-c.x.ln(), -c.y.ln(), -c.z.ln()) / distance;
        }
        Ok(Self {
            color: color(m, "baseColor", V::ONE)?,
            emission: color(m, "emissive", V::ZERO)? * scalar(m, "emissiveIntensity", 1., 0., 64.)?,
            metal,
            roughness: scalar(m, "roughness", 0.65, 0., 1.)?,
            transmit,
            ior: scalar(m, "ior", 1.5, 1., 2.333)?,
            absorption,
            two_sided: flag(m, "doubleSided", false)?,
        })
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Shape {
    Sphere,
    Box,
    Plane,
    Cylinder,
}

#[derive(Debug, PartialEq)]
pub(crate) struct Object {
    pub name: String,
    pub shape: Shape,
    pub position: V,
    pub rotation: DQuat,
    aligned: bool,
    pub half: V,
    pub surface: Surface,
    pub casts: bool,
    pub receives: bool,
}
impl Object {
    #[inline]
    pub fn local(&self, point: V) -> V {
        self.to_local(point - self.position)
    }
    #[inline]
    pub fn to_local(&self, direction: V) -> V {
        (if self.aligned {
            direction
        } else {
            self.rotation.conjugate() * direction
        }) / self.half
    }
    #[inline]
    pub fn rotate(&self, direction: V) -> V {
        if self.aligned {
            direction
        } else {
            self.rotation * direction
        }
    }
    pub fn world(&self, point: V) -> V {
        self.position + self.rotate(point * self.half)
    }
    fn parse(node: &Value, materials: &BTreeMap<&str, Surface>, fallback: Surface) -> Result<Self> {
        object(
            node,
            "id position rotation quaternion scale primitive material visible label castsShadow receivesShadow",
        )?;
        let p = &node["primitive"];
        let dim = |k| scalar(p, k, 1., 0.01, 100.).map(|v| v * 0.5);
        let radius = || scalar(p, "radius", 0.5, 0.01, 100.);
        let kind = p["kind"].as_str();
        let quad = kind == Some("quad");
        let (shape, mut half) = match kind {
            Some("sphere") => {
                object(p, "kind radius")?;
                (Shape::Sphere, V::splat(radius()?))
            }
            Some("box") => {
                object(p, "kind width height depth")?;
                (
                    Shape::Box,
                    V::new(dim("width")?, dim("height")?, dim("depth")?),
                )
            }
            Some("plane") => {
                object(p, "kind width depth")?;
                (Shape::Plane, V::new(dim("width")?, 1., dim("depth")?))
            }
            Some("quad") => {
                object(p, "kind width height")?;
                (Shape::Plane, V::new(dim("width")?, 1., dim("height")?))
            }
            Some("cylinder") => {
                object(p, "kind radius height")?;
                (
                    Shape::Cylinder,
                    V::new(radius()?, dim("height")?, radius()?),
                )
            }
            _ => {
                return Err(
                    "unsupported primitive, expected sphere, box, cylinder, plane or quad".into(),
                );
            }
        };
        let surface = match node.get("material") {
            None => fallback,
            Some(id) => *materials
                .get(id.as_str().ok_or("invalid material id")?)
                .ok_or("unknown material")?,
        };
        check(
            shape != Shape::Plane || surface.transmit == 0.,
            "use a closed solid for a transmissive material",
        )?;
        if let Some(scale) = node.get("scale") {
            let scale = if scale.is_array() {
                xyz(scale, 0.0001, 100.)?
            } else {
                V::splat(number(scale, 0.0001, 100.)?)
            };
            half *= if quad {
                V::new(scale.x, scale.z, scale.y)
            } else {
                scale
            };
        }
        let rotation = if let Some(q) = node.get("quaternion") {
            check(
                q.as_array().is_some_and(|v| v.len() == 4) && node.get("rotation").is_none(),
                "invalid quaternion or duplicate rotation",
            )?;
            let component = |i: usize| number(&q[i], -1., 1.);
            let r = DQuat::from_xyzw(component(0)?, component(1)?, component(2)?, component(3)?);
            check((r.length() - 1.).abs() <= 1e-4, "expected unit quaternion")?;
            r.normalize()
        } else if let Some(angles) = node.get("rotation") {
            let r = xyz(angles, -360., 360.)? * std::f64::consts::PI / 180.;
            DQuat::from_euler(EulerRot::XYZ, r.x, r.y, r.z)
        } else {
            DQuat::IDENTITY
        };
        // The analytic plane is XZ/+Y. Lower XY/+Z into the same kernel
        // after permuting scale in authored local axes. Both Rust renderers
        // consume this transform; no branch is needed in the ray or shader.
        let rotation = if quad {
            rotation * DQuat::from_rotation_x(std::f64::consts::FRAC_PI_2)
        } else {
            rotation
        };
        Ok(Self {
            name: identifier(node)?.into(),
            shape,
            position: position(node, "position", V::ZERO)?,
            rotation,
            aligned: rotation == DQuat::IDENTITY,
            half,
            surface,
            casts: flag(node, "castsShadow", false)?,
            receives: flag(node, "receivesShadow", false)?,
        })
    }
}

#[derive(Debug, PartialEq)]
pub(crate) enum Light {
    Ambient(V),
    Directional {
        toward: V,
        power: V,
        shadow: bool,
    },
    Point {
        position: V,
        power: V,
        distance: f64,
        decay: f64,
    },
}
fn lights(doc: &Value) -> Result<Vec<Light>> {
    if doc.get("lights").is_none() {
        return Ok(vec![
            Light::Ambient(V::splat(1.6)),
            Light::Directional {
                toward: V::new(3., 5., 3.).normalize(),
                power: V::splat(2.),
                shadow: false,
            },
        ]);
    }
    let mut result = Vec::new();
    let mut has_shadow = false;
    for l in array(doc, "lights", 16)? {
        let power = color(l, "color", V::ONE)? * scalar(l, "intensity", 1., 0., 100.)?;
        let shadow = flag(l, "castsShadow", false)?;
        check(
            !shadow || (l["kind"] == "directional" && !has_shadow),
            "only one directional shadow source",
        )?;
        has_shadow |= shadow;
        environment::shadow(l)?;
        // Spot and hemisphere lights are validated but not traced.
        if matches!(l["kind"].as_str(), Some("spot" | "hemisphere")) {
            environment::extra_light(l)?;
            continue;
        }
        result.push(match l["kind"].as_str() {
            Some("ambient") => {
                object(l, "kind color intensity castsShadow")?;
                Light::Ambient(power)
            }
            Some("directional") => {
                object(
                    l,
                    "kind color intensity direction castsShadow shadowExtent shadow",
                )?;
                if let Some(extent) = l.get("shadowExtent") {
                    check(shadow, "shadow extent without shadows")?;
                    number(extent, 1., 100.)?;
                }
                let toward = -xyz(&l["direction"], -1000., 1000.)?
                    .try_normalize()
                    .ok_or("degenerate light")?;
                Light::Directional {
                    toward,
                    power,
                    shadow,
                }
            }
            Some("point") => {
                object(
                    l,
                    "kind color intensity position distance decay castsShadow",
                )?;
                Light::Point {
                    position: position(l, "position", V::Y * 3.)?,
                    power,
                    distance: scalar(l, "distance", 0., 0., 10000.)?,
                    decay: scalar(l, "decay", 2., 0., 4.)?,
                }
            }
            _ => return Err("unsupported light".into()),
        });
    }
    Ok(result)
}

#[derive(Debug, PartialEq)]
pub(crate) struct Camera {
    pub eye: V,
    pub forward: V,
    pub right: V,
    pub up: V,
    pub tan: f64,
    pub near: f64,
    pub far: f64,
}
impl Camera {
    fn parse(c: &Value) -> Result<Self> {
        object(c, "kind position target up fov near far")?;
        check(
            c.get("kind").is_none_or(|v| v == "perspective"),
            "only perspective cameras are supported",
        )?;
        let eye = position(c, "position", V::new(4., 3., 6.))?;
        let to = position(c, "target", V::ZERO)? - eye;
        let up = position(c, "up", V::Y)?;
        check(to.cross(up).length() > 1e-6, "degenerate camera")?;
        let forward = to.normalize();
        let right = forward.cross(up).normalize();
        let near = scalar(c, "near", 0.1, 0.001, 10000.)?;
        let far = scalar(c, "far", 100., 0.002, 100000.)?;
        check(far > near, "invalid camera clip range")?;
        Ok(Self {
            eye,
            forward,
            right,
            up: right.cross(forward),
            tan: (scalar(c, "fov", 45., 1., 120.)?.to_radians() / 2.).tan(),
            near,
            far,
        })
    }
}

pub(crate) struct Scene {
    pub camera: Camera,
    pub lights: Vec<Light>,
    pub objects: Vec<Object>,
    /// Innermost medium wins for strictly nested glass.
    pub media: Vec<usize>,
    pub bvh: accel::Bvh,
    pub primary: accel::Primary,
}
impl Scene {
    pub fn parse(source: &str) -> Result<Self> {
        check(source.len() <= 524288, "scene exceeds 512 KiB")?;
        let doc: Value = serde_json::from_str(source).map_err(|e| e.to_string())?;
        object(
            &doc,
            "version title caption camera lights materials textures nodes environment post effects",
        )?;
        environment::environment(&doc)?;
        environment::post(&doc)?;
        array(&doc, "textures", 0)?;
        check(doc["version"] == "2", "expected scene v2")?;
        for (key, n) in [("title", 120), ("caption", 300)] {
            if let Some(value) = doc.get(key) {
                check(
                    value
                        .as_str()
                        .is_some_and(|s| s.encode_utf16().count() <= n),
                    "invalid metadata",
                )?;
            }
        }
        let camera = Camera::parse(doc.get("camera").unwrap_or(&json!({})))?;
        let mut materials = BTreeMap::new();
        for m in array(&doc, "materials", 64)? {
            check(
                materials
                    .insert(identifier(m)?, Surface::parse(m)?)
                    .is_none(),
                "duplicate material",
            )?;
        }
        let fallback = Surface::parse(&json!({"baseColor":"#b8c6df"}))?;
        let nodes = array(&doc, "nodes", MAX_NODES)?;
        check(!nodes.is_empty(), "expected at least one node")?;
        let mut names = BTreeSet::new();
        let mut labels = 0;
        let mut objects = Vec::new();
        for n in nodes {
            let o = Object::parse(n, &materials, fallback)?;
            check(names.insert(identifier(n)?), "duplicate node")?;
            if let Some(label) = n.get("label") {
                labels += 1;
                check(
                    labels <= 64
                        && label.as_str().is_some_and(|s| {
                            !s.trim().is_empty() && s.encode_utf16().count() <= 120
                        }),
                    "invalid label",
                )?;
            }
            if flag(n, "visible", true)? {
                objects.push(o);
            }
        }
        effects::validate(&doc, &names)?;
        // IDs are deterministic lexical slots. A change to this list resets history.
        objects.sort_by(|a, b| a.name.cmp(&b.name));
        let mut media: Vec<_> = (0..objects.len())
            .filter(|&i| objects[i].surface.transmit > 0.)
            .collect();
        let volume = |i: usize| {
            let o = &objects[i];
            let factor = match o.shape {
                Shape::Sphere => 4. * std::f64::consts::PI / 3.,
                Shape::Cylinder => 2. * std::f64::consts::PI,
                Shape::Box => 8.,
                Shape::Plane => unreachable!(),
            };
            o.half.element_product() * factor
        };
        media.sort_by(|&a, &b| volume(a).total_cmp(&volume(b)));
        Ok(Self {
            bvh: accel::Bvh::build(&objects),
            primary: accel::Primary::build(&objects, &camera),
            media,
            objects,
            camera,
            lights: lights(&doc)?,
        })
    }
}
