//! Admission of the ray-traceable subset of scene v2, independent of JS.
use crate::air::Air;
use crate::around::Around;
use crate::authored;
use crate::caustics::Beams;
use crate::finish::Post;
use crate::layers::{Crossed, Effect, Memory};
use crate::shade::Shade;
use crate::trace::{HEAD, NECK};
use glam::{DQuat, DVec3 as V};
use serde_json::{Value, json};
use std::collections::{BTreeMap, BTreeSet};
use std::sync::{Arc, OnceLock};

#[path = "accel.rs"]
mod accel;
#[path = "effects.rs"]
mod effects;
pub(crate) use accel::Candidates;
#[path = "environment.rs"]
mod environment;
#[path = "scene_graph.rs"]
mod graph;
#[path = "scene_material.rs"]
mod material;
#[path = "mesh.rs"]
mod mesh;
#[cfg(feature = "gpu")]
pub(crate) use material::Skin;
pub(crate) use material::{Layers, Seen};
pub(crate) use mesh::{Geometry, MeshCache, Patch};
#[path = "static_assets.rs"]
mod static_assets;
#[path = "static_texture_budget.rs"]
mod static_texture_budget;
#[path = "unrendered.rs"]
mod unrendered;
#[cfg(not(target_arch = "wasm32"))]
pub use static_assets::{PreparedCpuHighDetailAssets, PreparedCpuMipAssets};
pub use static_assets::{PreparedStaticAssets, StaticAsset};

/// Traceable objects: every node (256) or, for an instanced node, each of its
/// instances (4096 per scene). Checked against `scene-table.json` by a test.
pub(crate) const MAX_OBJECTS: usize = 256 + 4096;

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
    /// Share of the surface colour kept; the rest comes from straight behind.
    pub opacity: f64,
    /// What its nodes have to hold for it: texture coordinates, unless they are projected, or vertex colours.
    pub textured: bool,
    pub triplanar: bool,
    pub vertex_colors: bool,
    /// Which of the skins of the scene it is seen through, if it has more than these numbers.
    pub skin: Option<u16>,
}
impl Surface {
    /// Whether the facets of a clear body are told apart.
    pub fn rough(&self) -> bool {
        self.roughness > crate::facets::SMOOTHEST
    }
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) enum Shape {
    Sphere,
    Box,
    Plane,
    Cylinder,
    /// Height of one cap over the half height: `radius / (halfHeight + radius)`.
    Capsule(f64),
    /// A shaft and its head, always in the same proportions.
    Arrow,
    /// Triangles of `Object::mesh`, in the unit frame of their bounding box.
    Mesh,
}

#[derive(Clone, Debug, PartialEq)]
pub(crate) struct Object {
    pub name: String,
    pub shape: Shape,
    pub position: V,
    pub rotation: DQuat,
    aligned: bool,
    pub half: V,
    /// Half extents before any scale, and where their middle is in the authored geometry.
    pub own: V,
    pub origin: V,
    /// A quad: the floor that it is drawn as was turned up.
    pub upright: bool,
    pub surface: Surface,
    pub casts: bool,
    pub receives: bool,
    /// Shared by every instance of the node, and by later frames.
    pub mesh: Option<Geometry>,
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
    /// The corners of the box, along the axes of the world, that holds it.
    pub fn bounds(&self) -> (V, V) {
        let half = if self.shape == Shape::Plane {
            self.half * V::new(1., 0., 1.)
        } else {
            self.half
        };
        let axes = [V::X, V::Y, V::Z].map(|axis| self.rotate(axis).abs() * axis.dot(half));
        let wide = axes[0] + axes[1] + axes[2];
        (self.position - wide, self.position + wide)
    }
    /// So many times as large, around a point.
    pub fn around(self, point: V, scale: f64) -> Self {
        Self {
            position: point + (self.position - point) * scale,
            half: self.half * scale,
            ..self
        }
    }
    /// The same shape where another transform of its node puts it.
    fn at(&self, w: graph::Trs) -> Self {
        // The frame of a mesh is centred on its bounds: the innermost offset,
        // applied before the instance and the node.
        let w = if self.mesh.is_some() {
            w.then(graph::Trs {
                translation: self.origin,
                ..graph::Trs::IDENTITY
            })
        } else {
            w
        };
        // The analytic plane is XZ/+Y. Lower XY/+Z into the same kernel
        // after permuting scale in authored local axes. Both Rust renderers
        // consume this transform; no branch is needed in the ray or shader.
        let (rotation, scale) = if self.upright {
            (
                w.rotation * DQuat::from_rotation_x(std::f64::consts::FRAC_PI_2),
                V::new(w.scale.x, w.scale.z, w.scale.y),
            )
        } else {
            (w.rotation, w.scale)
        };
        Self {
            position: w.translation,
            rotation,
            aligned: rotation == DQuat::IDENTITY,
            half: self.own * scale,
            ..self.clone()
        }
    }
    /// In cubic metres: a point within several media belongs to the smallest.
    pub fn volume(&self) -> f64 {
        let pi = std::f64::consts::PI;
        let factor = match self.shape {
            Shape::Sphere => 4. * pi / 3.,
            Shape::Cylinder => 2. * pi,
            Shape::Capsule(cap) => 2. * pi * (1. - cap / 3.),
            Shape::Arrow => pi * ((1. + NECK) / (HEAD * HEAD) + (1. - NECK) / 3.),
            Shape::Box => 8.,
            Shape::Mesh => self.mesh.as_ref().map_or(8., |m| m.volume()),
            Shape::Plane => 0.,
        };
        self.half.element_product() * factor
    }
    /// Admit one node and expand its declarative instances. `world` is the
    /// parent-resolved transform of the node.
    fn parse(
        node: &Value,
        materials: &BTreeMap<&str, Surface>,
        fallback: Surface,
        world: graph::Trs,
        budget: &mut Budget<'_>,
    ) -> Result<Vec<Self>> {
        object(node, material::fields("node"))?;
        let asset = node
            .get("asset")
            .map(|id| {
                let catalog = budget
                    .assets
                    .ok_or("catalog assets need a host asset catalog")?;
                catalog.get(id.as_str().ok_or("invalid local asset ID")?)
            })
            .transpose()?;
        check(
            ["asset", "mesh", "primitive"]
                .into_iter()
                .filter(|field| node.get(*field).is_some())
                .count()
                == 1,
            "expected exactly one mesh, primitive or asset",
        )?;
        let lookup = |id: Option<&Value>| match id {
            None => Ok(None),
            Some(id) => materials
                .get(id.as_str().ok_or("invalid material id")?)
                .copied()
                .map(Some)
                .ok_or("unknown material"),
        };
        let mut surface = lookup(node.get("material"))?;
        let mut centre = V::ZERO;
        let mut geometry = None;
        let (shape, half, quad) = if let Some(asset) = asset {
            check(
                node.get("instances").is_none(),
                "catalog assets cannot be instanced",
            )?;
            budget.admit(asset)?;
            // Where the scene says nothing of it, it wears what its own file says.
            let used = if let Some(bitmap) = &asset.bitmap {
                check(
                    surface.is_none(),
                    "bitmap asset does not support a scene material override",
                )?;
                let mut m = budget.cooked[usize::from(asset.colors)];
                m.metal = bitmap.metallic;
                m.roughness = bitmap.roughness;
                check(
                    bitmap.normal.is_none()
                        || (world.scale.x > 0.
                            && world.scale.x == world.scale.y
                            && world.scale.x == world.scale.z),
                    "bitmap normal frame requires uniform positive scale",
                )?;
                let skin = material::Skin {
                    base: Some(bitmap.base.clone()),
                    emissive: None,
                    roughness: bitmap.metallic_roughness.clone(),
                    metallic: bitmap.metallic_roughness.clone(),
                    relief: bitmap
                        .normal
                        .as_ref()
                        .map(|t| (t.clone(), bitmap.normal_scale)),
                    bitmap_tangents: bitmap.tangents.clone(),
                    triplanar: None,
                    vertex_colors: asset.colors,
                    cutoff: 0.,
                    fades: false,
                    layers: material::Layers::NONE,
                };
                m.skin = Some(u16::try_from(budget.skins.len()).map_err(|_| "skin limit")?);
                m.textured = true;
                budget.skins.push(skin);
                surface = Some(m);
                m
            } else {
                *surface.get_or_insert(budget.cooked[usize::from(asset.colors)])
            };
            check(
                asset.uvs || !used.textured || used.triplanar,
                "a textured material needs an asset that has texture coordinates",
            )?;
            check(
                asset.colors || !used.vertex_colors,
                "vertexColors requires an asset that has colors",
            )?;
            let g = asset.geometry.clone();
            let half = g.half;
            centre = g.centre;
            geometry = Some(g);
            (Shape::Mesh, half, false)
        } else if let Some(m) = node.get("mesh") {
            let inline = lookup(m.get("material"))?;
            surface = surface.or(inline);
            let g = graph::mesh(m, &mut budget.mesh, budget.cache)?;
            let half = g.half;
            centre = g.centre;
            geometry = Some(g);
            let uvs = m.get("uvs").is_some();
            let used = surface.unwrap_or(fallback);
            check(
                uvs || !used.textured || used.triplanar,
                "mesh.uvs required for textured material",
            )?;
            check(
                m.get("colors").is_some() == used.vertex_colors,
                "mesh colors and a vertexColors material must be used together",
            )?;
            (Shape::Mesh, half, false)
        } else {
            let used = surface.unwrap_or(fallback);
            check(
                !used.vertex_colors,
                "vertexColors requires an inline mesh with colors",
            )?;
            let (shape, half, quad) = Self::primitive(&node["primitive"])?;
            check(
                !matches!(node["primitive"]["kind"].as_str(), Some("arrow"))
                    || used.triplanar
                    || !used.textured,
                "procedural texture coordinates are not supported for arrows",
            )?;
            (shape, half, quad)
        };
        let surface = surface.unwrap_or(fallback);
        check(
            shape != Shape::Plane || surface.transmit == 0.,
            "use a closed solid for a transmissive material",
        )?;
        if let Some(g) = geometry.as_ref().filter(|_| surface.transmit > 0.) {
            // Refraction needs an inside: every edge shared by two faces
            // that both look outwards.
            check(
                g.closed() && g.volume() > 0.,
                "use a closed solid for a transmissive material: \
                 the mesh is open or its faces look inwards",
            )?;
        }
        let (casts, receives) = (
            flag(node, "castsShadow", false)?,
            flag(node, "receivesShadow", false)?,
        );
        let template = Self {
            name: identifier(node)?.into(),
            shape,
            position: V::ZERO,
            rotation: DQuat::IDENTITY,
            aligned: true,
            half,
            own: half,
            origin: centre,
            upright: quad,
            surface,
            casts,
            receives,
            mesh: geometry,
        };
        Ok(graph::instances(node, &mut budget.instances)?
            .into_iter()
            .map(|instance| template.at(world.then(instance)))
            .collect())
    }

    /// Analytic solid of an authored primitive: shape, unscaled half extents,
    /// and whether it is a quad (XY plane).
    fn primitive(p: &Value) -> Result<(Shape, V, bool)> {
        let kind = p["kind"].as_str().ok_or("unsupported primitive")?;
        let names = material::table()["primitives"][kind]
            .as_array()
            .ok_or("unsupported primitive")?;
        let allowed: Vec<&str> = std::iter::once("kind")
            .chain(names.iter().filter_map(Value::as_str))
            .collect();
        object(p, &allowed.join(" "))?;
        let dim = |k| scalar(p, k, 1., 0.01, 100.).map(|v| v * 0.5);
        let radius = || scalar(p, "radius", 0.5, 0.01, 100.);
        Ok(match kind {
            "sphere" => (Shape::Sphere, V::splat(radius()?), false),
            "box" => (
                Shape::Box,
                V::new(dim("width")?, dim("height")?, dim("depth")?),
                false,
            ),
            "plane" => (
                Shape::Plane,
                V::new(dim("width")?, 1., dim("depth")?),
                false,
            ),
            "quad" => (
                Shape::Plane,
                V::new(dim("width")?, 1., dim("height")?),
                true,
            ),
            "cylinder" => (
                Shape::Cylinder,
                V::new(radius()?, dim("height")?, radius()?),
                false,
            ),
            "capsule" => {
                let (r, h) = (radius()?, scalar(p, "halfHeight", 0.5, 0.01, 100.)?);
                (Shape::Capsule(r / (h + r)), V::new(r, h + r, r), false)
            }
            _ => {
                let length = scalar(p, "length", 1., 0.01, 100.)?;
                // The contract gives the radius of the shaft; the head is wider.
                let r = scalar(p, "radius", length * 0.035, 0.01, 100.)? * HEAD;
                (Shape::Arrow, V::new(r, length * 0.5, r), false)
            }
        })
    }
}

/// Scene-wide admission counters shared by every node.
struct Budget<'a> {
    mesh: usize,
    instances: usize,
    cache: &'a mut MeshCache,
    assets: Option<&'a PreparedStaticAssets>,
    /// How many nodes show an asset, its vertices and its triangles, each time that it is shown.
    shown: [usize; 3],
    /// The material that the cooker gives to every slot, and the same over colours of its own.
    cooked: [Surface; 2],
    skins: &'a mut Vec<material::Skin>,
}
impl Budget<'_> {
    fn admit(&mut self, asset: &static_assets::Entry) -> Result<()> {
        let more = [1, asset.vertices, asset.triangles];
        let most = ["assets", "assetVertices", "assetTriangles"];
        for ((all, more), key) in self.shown.iter_mut().zip(more).zip(most) {
            *all += more;
            check(
                *all <= material::limit(key),
                &format!("asset budget exceeded: {key}"),
            )?;
        }
        Ok(())
    }
}

#[derive(Debug, PartialEq)]
pub(crate) enum Light {
    Ambient(V),
    Directional {
        toward: V,
        power: V,
        /// Where it casts shadows, if it does.
        shade: Option<Shade>,
        /// Clear bodies bend its light instead of tinting it on the way.
        caustics: bool,
    },
    Point {
        position: V,
        power: V,
        distance: f64,
        decay: f64,
    },
    /// A point light restricted to a cone about `axis` (light to target).
    /// `cone` and `inner` are the cosines where it ends and where it is full.
    Spot {
        position: V,
        axis: V,
        power: V,
        distance: f64,
        decay: f64,
        cone: f64,
        inner: f64,
    },
    /// Diffuse light from above (`sky`) fading to `ground` from below.
    Hemisphere {
        sky: V,
        ground: V,
    },
}
fn lights(doc: &Value) -> Result<Vec<Light>> {
    if doc.get("lights").is_none() {
        return Ok(vec![
            Light::Ambient(V::splat(1.6)),
            Light::Directional {
                toward: V::new(3., 5., 3.).normalize(),
                power: V::splat(2.),
                shade: None,
                caustics: false,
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
        if matches!(l["kind"].as_str(), Some("spot" | "hemisphere")) {
            // Same defaults as the Three.js lights built from this block.
            environment::extra_light(l)?;
            result.push(if l["kind"] == "hemisphere" {
                let intensity = scalar(l, "intensity", 1., 0., 100.)?;
                let dim = color(&json!({"c": "#444444"}), "c", V::ZERO)?;
                Light::Hemisphere {
                    sky: color(l, "skyColor", V::ONE)? * intensity,
                    ground: color(l, "groundColor", dim)? * intensity,
                }
            } else {
                let angle = scalar(l, "angle", 45., 1., 90.)?;
                let penumbra = scalar(l, "penumbra", 0., 0., 1.)?;
                Light::Spot {
                    position: position(l, "position", V::Y * 3.)?,
                    axis: xyz(&l["direction"], -1000., 1000.)?.normalize(),
                    power,
                    distance: scalar(l, "distance", 0., 0., 10000.)?,
                    decay: scalar(l, "decay", 2., 0., 4.)?,
                    cone: angle.to_radians().cos(),
                    inner: (angle * (1. - penumbra)).to_radians().cos(),
                }
            });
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
                let extent = scalar(l, "shadowExtent", 8., 1., 100.)?;
                let without = l.get("shadowExtent").is_some() && !shadow;
                check(!without, "shadow extent without shadows")?;
                let toward = -xyz(&l["direction"], -1000., 1000.)?
                    .try_normalize()
                    .ok_or("degenerate light")?;
                let caustics = flag(&l["shadow"], "caustics", false)?;
                let softness = scalar(&l["shadow"], "softness", 0., 0., 16.)?;
                let parts = scalar(&l["shadow"], "mapSize", 1024., 256., 4096.)?;
                Light::Directional {
                    toward,
                    power,
                    shade: shadow.then(|| Shade::new(toward, extent, parts, softness)),
                    caustics,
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
    /// Perspective: the centre of projection. Orthographic: the point of the
    /// camera plane that the centre of the viewport looks through, so an
    /// off-centre authored frustum is already folded in.
    pub eye: V,
    pub forward: V,
    pub right: V,
    pub up: V,
    pub tan: f64,
    pub near: f64,
    pub far: f64,
    /// Orthographic only: authored half width and half height in world
    /// units, after zoom. `tan` is then unused.
    pub ortho: Option<[f64; 2]>,
}
impl Camera {
    fn parse(c: &Value) -> Result<Self> {
        object(
            c,
            "kind position target up fov near far left right bottom top zoom",
        )?;
        let orthographic = match c.get("kind").map(Value::as_str) {
            None | Some(Some("perspective")) => false,
            Some(Some("orthographic")) => true,
            _ => return Err("unsupported camera".into()),
        };
        let mut eye = position(c, "position", V::new(4., 3., 6.))?;
        let to = position(c, "target", V::ZERO)? - eye;
        let up = position(c, "up", V::Y)?;
        check(to.cross(up).length() > 1e-6, "degenerate camera")?;
        let forward = to.normalize();
        let right = forward.cross(up).normalize();
        let up = right.cross(forward);
        let near = scalar(c, "near", 0.1, 0.001, 10000.)?;
        let far = scalar(c, "far", 100., 0.002, 100000.)?;
        check(far > near, "invalid camera clip range")?;
        let (tan, ortho) = if orthographic {
            check(c.get("fov").is_none(), "invalid orthographic camera")?;
            let left = scalar(c, "left", -3., -1000., 1000.)?;
            let right_edge = scalar(c, "right", 3., -1000., 1000.)?;
            let bottom = scalar(c, "bottom", -3., -1000., 1000.)?;
            let top = scalar(c, "top", 3., -1000., 1000.)?;
            let zoom = scalar(c, "zoom", 1., 0.01, 1000.)?;
            check(
                left < right_edge && bottom < top,
                "invalid orthographic camera",
            )?;
            // Zoom scales the frustum about its own centre, as in the web path.
            eye += right * ((left + right_edge) * 0.5) + up * ((bottom + top) * 0.5);
            let half = [
                (right_edge - left) * 0.5 / zoom,
                (top - bottom) * 0.5 / zoom,
            ];
            (1., Some(half))
        } else {
            check(
                ["left", "right", "bottom", "top", "zoom"]
                    .iter()
                    .all(|k| c.get(k).is_none()),
                "unexpected perspective bounds",
            )?;
            let fov = scalar(c, "fov", 45., 1., 120.)?;
            ((fov.to_radians() / 2.).tan(), None)
        };
        Ok(Self {
            eye,
            forward,
            right,
            up,
            tan,
            near,
            far,
            ortho,
        })
    }

    /// Orthographic "contain" fit: both authored extents stay visible in a
    /// viewport of any shape. Returns the ratio of the visible half height to
    /// the authored one (at least 1); 1 for a perspective camera.
    pub fn fit(&self, width: u32, height: u32) -> f64 {
        self.ortho.map_or(1., |[x, y]| {
            (x * f64::from(height) / (f64::from(width) * y)).max(1.)
        })
    }
}

pub(crate) struct Scene {
    #[cfg(feature = "spectral")]
    pub(crate) spectral_conductors: Vec<Option<crate::spectral::BandSample>>,
    #[cfg(feature = "spectral")]
    pub(crate) spectral_diffuse: Vec<Option<f64>>,
    #[cfg(all(feature = "spectral", test))]
    pub(crate) spectral_test_phase_required: Option<usize>,
    #[cfg(all(feature = "spectral", test))]
    pub(crate) spectral_test_phase_rho: Option<(usize, Vec<f64>)>,
    #[cfg(all(feature = "spectral", test))]
    pub(crate) spectral_test_layered_required: bool,
    #[cfg(all(feature = "spectral", test))]
    pub(crate) spectral_test_layered:
        Option<(usize, Vec<crate::spectral::image::TestLayeredSample>)>,
    #[cfg(feature = "spectral")]
    pub(crate) spectral_area_cache:
        Option<std::sync::Arc<crate::spectral::image::AreaGeometryCache>>,

    pub camera: Camera,
    pub lights: Vec<Light>,
    pub air: Air,
    /// What comes after the picture.
    pub post: Post,
    /// The light of the sky from all around, and how much of it, for a scene that it lights.
    pub around: Option<(Arc<Around>, f64)>,
    pub objects: Vec<Object>,
    pub skins: Vec<material::Skin>,
    /// Innermost medium wins for strictly nested glass.
    pub media: Vec<usize>,
    pub bvh: accel::Bvh,
    pub primary: accel::Primary,
    /// What a ray goes through on its way, as the document says it, and where that is at the moment of the picture.
    pub effects: Vec<Effect>,
    pub crossed: Crossed,
    /// The kinds of its effects, whether their nodes show or not.
    #[cfg(feature = "gpu")]
    pub kinds: BTreeSet<String>,
    /// Authored fields this path does not draw, one `path: reason` each.
    pub unrendered: Vec<String>,
    /// Facets of a rough clear body that each sample looks through.
    pub facets: u32,
    /// Direct surface-emission integration quality; zero is the historical path.
    pub direct_emissive_samples: u32,
    /// Some: integrate each admitted rectangular emitter once, by area.
    /// None: preserve the hemisphere estimator (or zero-quality legacy).
    pub direct_emissive_planes: Option<Vec<usize>>,
    /// Where in each pixel the centre ray goes, from its middle.
    pub aside: [f64; 2],
    /// The light that clear bodies bend, followed once it is asked for.
    pub beams: OnceLock<Beams>,
    pub beams_across: f64,
}
impl Scene {
    /// What its effects are at a moment. Those that remember find it in `memory`.
    pub fn moment(&mut self, seconds: f64, memory: &mut Memory) {
        self.crossed = Crossed::new(&self.effects, &self.camera, seconds, memory);
    }

    /// Whether a ray goes through the same things as in another picture.
    pub fn goes_through_the_same(&self, other: &Self) -> bool {
        let (ours, theirs) = (&self.crossed, &other.crossed);
        let still = ours.time == theirs.time || !self.effects.iter().any(Effect::moves);
        self.effects == other.effects && ours.items == theirs.items && still
    }

    pub fn parse(source: &str) -> Result<Self> {
        Self::parse_with(source, &mut MeshCache::default())
    }

    /// Admit a scene, reusing the mesh hierarchies the cache already holds.
    /// A refused scene leaves the cache as it was.
    pub fn parse_with(source: &str, cache: &mut MeshCache) -> Result<Self> {
        Self::parse_with_assets(source, cache, None)
    }

    pub(crate) fn parse_with_assets(
        source: &str,
        cache: &mut MeshCache,
        assets: Option<&PreparedStaticAssets>,
    ) -> Result<Self> {
        cache.begin();
        let scene = Self::admit(source, cache, assets)?;
        cache.commit();
        Ok(scene)
    }

    fn admit(
        source: &str,
        cache: &mut MeshCache,
        assets: Option<&PreparedStaticAssets>,
    ) -> Result<Self> {
        check(source.len() <= 524288, "scene exceeds 512 KiB")?;
        let doc: Value = serde_json::from_str(source).map_err(|e| e.to_string())?;
        object(
            &doc,
            "version title caption camera lights materials textures nodes environment post effects effectLimits",
        )?;
        let air = environment::environment(&doc)?;
        let post = environment::post(&doc)?;
        let textures = material::parse_textures(&doc)?;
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
        let mut skins = Vec::new();
        for m in array(&doc, "materials", material::limit("materials"))? {
            check(
                materials
                    .insert(
                        identifier(m)?,
                        Surface::parse(m, &textures, cache, &mut skins)?,
                    )
                    .is_none(),
                "duplicate material",
            )?;
        }
        let plain = json!({"baseColor":"#b8c6df"});
        let fallback = Surface::parse(&plain, &textures, cache, &mut skins)?;
        let mut cooked = |painted: bool| {
            let said = json!({"baseColor":[1,1,1],"roughness":1,"vertexColors":painted});
            Surface::parse(&said, &textures, cache, &mut skins)
        };
        let painted = assets.is_some_and(PreparedStaticAssets::painted);
        let cooked = [cooked(false)?, cooked(painted)?];
        let nodes = array(&doc, "nodes", material::limit("nodes"))?;
        check(!nodes.is_empty(), "expected at least one node")?;
        let placed = graph::place(nodes)?;
        let mut labels = 0;
        let mut objects = Vec::new();
        let mut budget = Budget {
            mesh: 0,
            instances: 0,
            cache,
            assets,
            shown: [0; 3],
            cooked,
            skins: &mut skins,
        };
        // Where each node is, whether it shows, and what it draws, without its instances: what effects are attached to.
        let mut hosts = BTreeMap::new();
        for (n, at) in nodes.iter().zip(placed) {
            let parsed = Object::parse(n, &materials, fallback, at.world, &mut budget)?;
            let first = parsed.first().map(|object| Object {
                surface: fallback,
                ..object.at(at.world)
            });
            hosts.insert(identifier(n)?, (at.world, at.visible, first));
            if let Some(label) = n.get("label") {
                labels += 1;
                check(
                    labels <= material::limit("labels")
                        && label.as_str().is_some_and(|s| {
                            !s.trim().is_empty() && s.encode_utf16().count() <= 120
                        }),
                    "invalid label",
                )?;
            }
            if at.visible {
                objects.extend(parsed);
            }
        }
        let names = nodes
            .iter()
            .map(identifier)
            .collect::<Result<BTreeSet<_>>>()?;
        effects::validate(&doc, &names)?;
        let effects = authored::read(&doc, &air.sky, |id| {
            let (world, visible, first) = &hosts[id];
            authored::Host {
                frame: world.matrix(),
                visible: *visible,
                first: first.as_ref(),
            }
        });
        // IDs are deterministic lexical slots; instances of one node keep their
        // declared order. A change to this list resets history.
        objects.sort_by(|a, b| a.name.cmp(&b.name));
        let mut media: Vec<_> = (0..objects.len())
            .filter(|&i| objects[i].surface.transmit > 0.)
            .collect();
        media.sort_by(|&a, &b| objects[a].volume().total_cmp(&objects[b].volume()));
        let mut lights = lights(&doc)?;
        let around = air.lights.map(|share| {
            // The disc of the sun is a lamp: no map of the sky holds one so small and so bright.
            if let Some((toward, power)) = air.sky.sun() {
                lights.push(Light::Directional {
                    toward,
                    power: power * share,
                    shade: None,
                    caustics: false,
                });
            }
            (cache.around(&air.sky), share)
        });
        Ok(Self {
            #[cfg(feature = "spectral")]
            spectral_conductors: Vec::new(),
            #[cfg(feature = "spectral")]
            spectral_diffuse: Vec::new(),
            #[cfg(all(feature = "spectral", test))]
            spectral_test_phase_required: None,
            #[cfg(all(feature = "spectral", test))]
            spectral_test_phase_rho: None,
            #[cfg(all(feature = "spectral", test))]
            spectral_test_layered_required: false,
            #[cfg(all(feature = "spectral", test))]
            spectral_test_layered: None,
            #[cfg(feature = "spectral")]
            spectral_area_cache: None,

            unrendered: unrendered::list(&doc, &objects),
            #[cfg(feature = "gpu")]
            kinds: authored::kinds(&doc),
            effects,
            crossed: Crossed::default(),
            post,
            facets: crate::facets::FACETS,
            direct_emissive_samples: 0,
            direct_emissive_planes: None,
            aside: [0.; 2],
            beams: OnceLock::new(),
            beams_across: crate::caustics::ACROSS,
            bvh: accel::Bvh::build(&objects),
            primary: accel::Primary::build(&objects, &camera),
            media,
            objects,
            skins,
            camera,
            lights,
            around,
            air,
        })
    }
}
