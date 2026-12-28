//! A surface out of a GLB: what stands in its scene, put where its nodes have it, as one. What cannot be told in clusters is
//! refused by name, for a surface that is not what was drawn is worse than none.
use crate::geometry::{P, Tint, cross};
use crate::skin::{Bone, Skin};
use crate::weld::{FACETS, Source};
use serde_json::Value;
use std::collections::HashMap;

/// What a part of a surface is made of, by the factors that the file has of it.
#[derive(Clone, Debug, PartialEq)]
pub struct Matter {
    pub name: String,
    pub base_color: P,
    pub roughness: f32,
    pub metallic: f32,
    pub ior: f32,
    /// Less than nothing if lamps tell the light that it gives: then it shines by as much for whoever sees it, and lights nothing.
    pub emissive: P,
    /// Which of the pictures of the surface lies on it, if one does: it tells by how much of each factor there is.
    pub picture: Option<usize>,
    /// What the file says of it that is not told here, by the names that the file has for it.
    pub left_out: Vec<&'static str>,
}
impl Default for Matter {
    fn default() -> Self {
        Self {
            name: String::new(),
            base_color: [1.; 3],
            roughness: 1.,
            metallic: 1.,
            ior: 1.5,
            emissive: [0.; 3],
            picture: None,
            left_out: Vec::new(),
        }
    }
}

/// What was read, as `Source` wants it.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Surface {
    pub positions: Vec<P>,
    /// Of every vertex or of none.
    pub normals: Vec<P>,
    pub uvs: Vec<[f32; 2]>,
    /// Which way its pictures go, where the file says so: nothing for a vertex of which it does not.
    pub tangents: Vec<P>,
    /// What lies over its matter at each vertex (`COLOR_0`), if the file says so of any. The fourth of its numbers is how much is left of the
    /// roughness where the extras of the material have `"alpha": "roughness"`: no other file means that by it.
    pub tints: Vec<Tint>,
    pub triangles: Vec<[u32; 3]>,
    /// Which of `matters` each triangle is made of.
    pub materials: Vec<u16>,
    pub matters: Vec<Matter>,
    #[cfg(feature = "pictures")]
    pub pictures: Vec<crate::pictures::Picture>,
    /// Triangles that the file has shown from both sides: here they are seen from their front.
    pub two_sided: usize,
    /// Of what bends, what carries each vertex, by the number that it has among `bones`; and poses that these take in its clips, and others
    /// that are put together from parts of them, for how far a level is from it.
    pub skins: Vec<Skin>,
    pub bones: Vec<Carrier>,
    pub poses: Vec<Vec<Bone>>,
}
/// A bone: a node of the file, and what brings a place of the surface at rest into its axes. Where the node stands, times that, is what it
/// does with the surface.
#[derive(Clone, Debug, PartialEq)]
pub struct Carrier {
    pub node: usize,
    pub name: String,
    /// Column after column, as the file has matrices.
    pub offset: [f32; 16],
}
impl Surface {
    pub fn source(&self) -> Source<'_> {
        Source {
            positions: &self.positions,
            normals: &self.normals,
            uvs: &self.uvs,
            tangents: &self.tangents,
            tints: &self.tints,
            triangles: &self.triangles,
            materials: &self.materials,
            skins: &self.skins,
            poses: &self.poses,
        }
    }
}

type Matrix = [f64; 16];
const STILL: Matrix = [
    1., 0., 0., 0., 0., 1., 0., 0., 0., 0., 1., 0., 0., 0., 0., 1.,
];
fn times(a: &Matrix, b: &Matrix) -> Matrix {
    std::array::from_fn(|k| (0..4).map(|i| a[4 * i + k % 4] * b[k / 4 * 4 + i]).sum())
}
/// What undoes a matrix whose last row says nothing; none if it leaves nothing to undo.
fn undone(m: &Matrix) -> Option<Matrix> {
    let at = |row: usize, column: usize| m[4 * (column % 3) + row % 3];
    let over = |row: usize, column: usize| {
        at(column + 1, row + 1) * at(column + 2, row + 2)
            - at(column + 1, row + 2) * at(column + 2, row + 1)
    };
    let whole: f64 = (0..3).map(|k| at(0, k) * over(k, 0)).sum();
    if whole == 0. || !whole.is_finite() {
        return None;
    }
    let mut out = STILL;
    for row in 0..3 {
        for column in 0..3 {
            out[4 * column + row] = over(row, column) / whole;
        }
    }
    for row in 0..3 {
        out[12 + row] = -(0..3).map(|k| out[4 * k + row] * m[12 + k]).sum::<f64>();
    }
    Some(out)
}

/// How deep nodes may hang from one another, and how many may stand in a scene.
const DEEPEST: usize = 256;
const MOST_NODES: usize = 1 << 20;

/// A mesh that stands in the scene: which node has it, the bones that it hangs on, and where it is if there are none.
struct Stands {
    node: usize,
    mesh: usize,
    skin: Option<usize>,
    place: Matrix,
}
/// Nodes, each with the one that it hangs from.
type Tree = Vec<(usize, Option<usize>)>;

struct File<'a> {
    json: Value,
    bin: &'a [u8],
}

fn list<'v>(of: &'v Value, name: &str) -> &'v [Value] {
    of[name].as_array().map_or(&[], Vec::as_slice)
}
fn index(of: &Value, what: &str) -> Result<usize, String> {
    let at = of.as_u64().and_then(|at| usize::try_from(at).ok());
    at.ok_or_else(|| format!("{what} is not told by a number"))
}
fn numbers<const N: usize>(of: &Value, what: &str) -> Result<[f64; N], String> {
    let all = of.as_array().filter(|all| all.len() == N);
    let all: Option<Vec<f64>> = all.and_then(|all| all.iter().map(Value::as_f64).collect());
    let all = all.and_then(|all| all.try_into().ok());
    all.ok_or_else(|| format!("{what} is not {N} numbers"))
}

/// Where a node is by itself, as clips move it: how far it goes, how it turns and how large it is.
#[derive(Clone, Copy, Debug)]
struct Local {
    to: [f64; 3],
    turn: [f64; 4],
    scale: [f64; 3],
}
impl Local {
    fn of(node: &Value) -> Result<Self, String> {
        let or = |name: &str, none: &[f64]| {
            node.get(name)
                .cloned()
                .unwrap_or_else(|| Value::from(none.to_vec()))
        };
        Ok(Self {
            turn: numbers(&or("rotation", &[0., 0., 0., 1.]), "a rotation")?,
            scale: numbers(&or("scale", &[1.; 3]), "a scale")?,
            to: numbers(&or("translation", &[0.; 3]), "a translation")?,
        })
    }
    fn matrix(&self) -> Matrix {
        let [x, y, z, w] = self.turn;
        let turned = [
            [
                1. - 2. * (y * y + z * z),
                2. * (x * y + z * w),
                2. * (x * z - y * w),
            ],
            [
                2. * (x * y - z * w),
                1. - 2. * (x * x + z * z),
                2. * (y * z + x * w),
            ],
            [
                2. * (x * z + y * w),
                2. * (y * z - x * w),
                1. - 2. * (x * x + y * y),
            ],
        ];
        std::array::from_fn(|k| match (k / 4, k % 4) {
            (3, 3) => 1.,
            (3, row) => self.to[row],
            (_, 3) => 0.,
            (column, row) => turned[column][row] * self.scale[column],
        })
    }
}

/// Numbers of a buffer, one, two or three for each of `many`.
struct Held<'a> {
    bytes: &'a [u8],
    apart: usize,
    kind: u64,
    /// Whether whole numbers stand for shares of one.
    share: bool,
    many: usize,
}
impl Held<'_> {
    fn word(&self, at: usize) -> Option<u32> {
        let own = &self.bytes[at..];
        match self.kind {
            5121 => Some(u32::from(own[0])),
            5123 => Some(u32::from(u16::from_le_bytes([own[0], own[1]]))),
            5125 => Some(u32::from_le_bytes([own[0], own[1], own[2], own[3]])),
            _ => None,
        }
    }
    fn number(&self, item: usize, k: usize) -> f64 {
        let own = &self.bytes[item * self.apart + k * size_of(self.kind)..];
        let two = || [own[0], own[1]];
        let (x, most) = match self.kind {
            5120 => (f64::from(own[0] as i8), 127.),
            5121 => (f64::from(own[0]), 255.),
            5122 => (f64::from(i16::from_le_bytes(two())), 32767.),
            5123 => (f64::from(u16::from_le_bytes(two())), 65535.),
            _ => {
                let own = [own[0], own[1], own[2], own[3]];
                return f64::from(f32::from_le_bytes(own));
            }
        };
        if self.share { (x / most).max(-1.) } else { x }
    }
    fn tuple<const N: usize>(&self, item: usize) -> [f64; N] {
        std::array::from_fn(|k| self.number(item, k))
    }
}
fn size_of(kind: u64) -> usize {
    match kind {
        5120 | 5121 => 1,
        5122 | 5123 => 2,
        _ => 4,
    }
}

impl<'a> File<'a> {
    fn open(bytes: &'a [u8]) -> Result<Self, String> {
        let word = |at: usize| {
            let own = bytes
                .get(at..at + 4)
                .ok_or("the file ends before it should")?;
            Ok::<_, String>(u32::from_le_bytes([own[0], own[1], own[2], own[3]]))
        };
        if word(0)? != 0x4654_6c67 || word(4)? != 2 {
            return Err("this is not a GLB of version 2".into());
        }
        let whole = word(8)? as usize;
        if whole > bytes.len() {
            return Err("the file is shorter than it says".into());
        }
        let (mut at, mut json, mut bin) = (12, None, &[][..]);
        while at + 8 <= whole {
            let (long, kind) = (word(at)? as usize, word(at + 4)?);
            let own = bytes[..whole].get(at + 8..at + 8 + long);
            let own = own.ok_or("a chunk of the file is longer than what is left of it")?;
            match kind {
                0x4e4f_534a if json.is_none() => {
                    let read = serde_json::from_slice::<Value>(own);
                    json = Some(read.map_err(|error| format!("its JSON cannot be read: {error}"))?);
                }
                0x004e_4942 if bin.is_empty() => bin = own,
                _ => (),
            }
            at += 8 + long;
        }
        let json = json.ok_or("the file has no JSON")?;
        for name in list(&json, "extensionsRequired") {
            if name != "KHR_mesh_quantization" {
                return Err(format!(
                    "it cannot be read without {name}, that is not known here: expand the file first"
                ));
            }
        }
        Ok(Self { json, bin })
    }

    fn held(&self, accessor: &Value, wide: &str) -> Result<Held<'a>, String> {
        let at = index(accessor, "an accessor")?;
        let own = list(&self.json, "accessors").get(at);
        let own = own.ok_or_else(|| format!("accessor {at} is not there"))?;
        if own.get("sparse").is_some() {
            return Err(format!("accessor {at} is sparse, which is not read"));
        }
        if own["type"] != wide {
            return Err(format!(
                "accessor {at} is of {}, and not of {wide}",
                own["type"]
            ));
        }
        let wide = match wide {
            "SCALAR" => 1,
            "VEC2" => 2,
            "VEC4" => 4,
            "MAT4" => 16,
            _ => 3,
        };
        let kind = own["componentType"].as_u64().unwrap_or(0);
        let share = own["normalized"] == true;
        if !matches!(kind, 5120..=5123 | 5125 | 5126) {
            return Err(format!("accessor {at} is of numbers that are not known"));
        }
        let many = index(&own["count"], "how many there are")?;
        let from = own
            .get("byteOffset")
            .map_or(Ok(0), |of| index(of, "an offset"))?;
        let view = index(&own["bufferView"], "the view of an accessor")?;
        let view = list(&self.json, "bufferViews").get(view);
        let view = view.ok_or_else(|| format!("accessor {at} has no view"))?;
        let buffer = index(&view["buffer"], "a buffer")?;
        if buffer != 0
            || list(&self.json, "buffers")
                .first()
                .is_some_and(|own| own.get("uri").is_some())
        {
            return Err("a buffer of it is in another file".into());
        }
        let start = view
            .get("byteOffset")
            .map_or(Ok(0), |of| index(of, "an offset"))?;
        let long = index(&view["byteLength"], "how long a view is")?;
        let tight = wide * size_of(kind);
        let apart = view
            .get("byteStride")
            .map_or(Ok(tight), |of| index(of, "a stride"))?;
        let short = || format!("accessor {at} goes past the end of what it is in");
        let own = start
            .checked_add(long)
            .and_then(|end| self.bin.get(start..end));
        let bytes = own.and_then(|own| own.get(from..)).ok_or_else(short)?;
        let last = many
            .checked_sub(1)
            .map_or(Some(0), |k| k.checked_mul(apart)?.checked_add(tight));
        if apart < tight || last.is_none_or(|last| last > bytes.len()) {
            return Err(short());
        }
        Ok(Held {
            bytes,
            apart,
            kind,
            share,
            many,
        })
    }

    /// Where a node is by itself.
    fn placed(node: &Value) -> Result<Matrix, String> {
        if let Some(matrix) = node.get("matrix") {
            return numbers::<16>(matrix, "a matrix");
        }
        Ok(Local::of(node)?.matrix())
    }

    /// Every mesh that stands in the scene, and where; and the nodes of it, each after the one that it hangs from.
    fn standing(&self) -> Result<(Vec<Stands>, Tree), String> {
        let nodes = list(&self.json, "nodes");
        let scene = self
            .json
            .get("scene")
            .map_or(Ok(0), |of| index(of, "the scene"))?;
        let scene = list(&self.json, "scenes")
            .get(scene)
            .ok_or("it has no scene")?;
        let mut open = Vec::new();
        for root in list(scene, "nodes").iter().rev() {
            open.push((index(root, "a node")?, STILL, 0, None));
        }
        let (mut found, mut tree, mut met) = (Vec::new(), Vec::new(), 0);
        while let Some((at, above, deep, from)) = open.pop() {
            let node = nodes
                .get(at)
                .ok_or_else(|| format!("node {at} is not there"))?;
            met += 1;
            if deep > DEEPEST || met > MOST_NODES {
                return Err("its nodes hang from one another without an end".into());
            }
            let here = times(&above, &Self::placed(node)?);
            tree.push((at, from));
            if let Some(mesh) = node.get("mesh") {
                found.push(Stands {
                    node: at,
                    mesh: index(mesh, "a mesh")?,
                    skin: (node.get("skin"))
                        .map_or(Ok(None), |of| index(of, "a skin").map(Some))?,
                    place: here,
                });
            }
            for child in list(node, "children").iter().rev() {
                open.push((index(child, "a node")?, here, deep + 1, Some(at)));
            }
        }
        Ok((found, tree))
    }

    fn matter(own: &Value) -> Matter {
        let told = &own["pbrMetallicRoughness"];
        let one = |of: &Value, none: f32| of.as_f64().map_or(none, |x| x as f32);
        let three = |of: &Value, none: P| {
            let all = |k: usize| of[k].as_f64().map(|x| x as f32);
            match (all(0), all(1), all(2)) {
                (Some(x), Some(y), Some(z)) => [x, y, z],
                _ => none,
            }
        };
        let extra = &own["extensions"];
        let strength = one(
            &extra["KHR_materials_emissive_strength"]["emissiveStrength"],
            1.,
        );
        // (What says that lamps tell its light is only to be seen: it is not to light anything twice.)
        let strength = if own["extras"]["lamp"] == true {
            -strength
        } else {
            strength
        };
        Matter {
            name: own["name"].as_str().unwrap_or("").to_owned(),
            base_color: three(&told["baseColorFactor"], [1.; 3]),
            roughness: one(&told["roughnessFactor"], 1.),
            metallic: one(&told["metallicFactor"], 1.),
            ior: one(&extra["KHR_materials_ior"]["ior"], 1.5),
            emissive: three(&own["emissiveFactor"], [0.; 3]).map(|x| x * strength),
            picture: None,
            left_out: [
                ("emissiveTexture", own.get("emissiveTexture").is_some()),
                (
                    "alphaMode",
                    own["alphaMode"]
                        .as_str()
                        .is_some_and(|mode| mode != "OPAQUE"),
                ),
            ]
            .into_iter()
            .filter_map(|(name, there)| there.then_some(name))
            .collect(),
        }
    }
}

/// How the places in a picture are changed before it is looked up: how far they are put aside, turned and stretched.
#[derive(Clone, Copy, Debug, PartialEq)]
struct Laid {
    offset: [f64; 2],
    turn: f64,
    scale: [f64; 2],
}
impl Laid {
    const PLAIN: Self = Self {
        offset: [0.; 2],
        turn: 0.,
        scale: [1.; 2],
    };
    fn put(&self, [u, v]: [f64; 2]) -> [f64; 2] {
        let (u, v) = (u * self.scale[0], v * self.scale[1]);
        let (s, c) = self.turn.sin_cos();
        [
            c * u + s * v + self.offset[0],
            c * v - s * u + self.offset[1],
        ]
    }
}

/// The pictures of a file, each once, whoever names it.
#[cfg(feature = "pictures")]
mod dressed {
    use super::{File, Laid, index, list, numbers};
    use crate::images::{self, Image};
    use crate::pictures::{Beyond, Picture, byte, light_of, told_of};
    use serde_json::Value;

    /// A map as a material names it: which image it is, what is beyond its sides, and how it is laid.
    type Named = (usize, [Beyond; 2], Laid);

    impl File<'_> {
        fn image(&self, at: usize) -> Result<Image, String> {
            let own = list(&self.json, "images").get(at);
            let own = own.ok_or_else(|| format!("image {at} is not there"))?;
            let Some(view) = own.get("bufferView") else {
                return Err(format!("image {at} is in another file"));
            };
            let view = list(&self.json, "bufferViews").get(index(view, "the view of an image")?);
            let view = view.ok_or_else(|| format!("image {at} has no view"))?;
            let start = (view.get("byteOffset")).map_or(Ok(0), |of| index(of, "an offset"))?;
            let long = index(&view["byteLength"], "how long a view is")?;
            let bytes = start
                .checked_add(long)
                .and_then(|end| self.bin.get(start..end));
            images::read(bytes.ok_or_else(|| format!("image {at} goes past the end of the file"))?)
        }
        fn named(&self, map: &Value) -> Result<Named, String> {
            let texture = index(&map["index"], "a texture")?;
            let laid = &map["extensions"]["KHR_texture_transform"];
            let set = laid.get("texCoord").or(map.get("texCoord"));
            if set.is_some_and(|set| *set != 0) {
                return Err("a picture of it lies by places of its own, and a surface has but one for each vertex".into());
            }
            let own = list(&self.json, "textures").get(texture);
            let own = own.ok_or_else(|| format!("texture {texture} is not there"))?;
            let Some(source) = own.get("source") else {
                return Err(format!("texture {texture} has no image that is known here"));
            };
            let sampler = match own.get("sampler") {
                None => &Value::Null,
                Some(of) => list(&self.json, "samplers")
                    .get(index(of, "a sampler")?)
                    .ok_or("a sampler is not there")?,
            };
            let beyond = |name: &str| match sampler[name].as_u64() {
                Some(33071) => Beyond::Last,
                Some(33648) => Beyond::Mirrored,
                _ => Beyond::Again,
            };
            let two = |name: &str, none: f64| match laid.get(name) {
                None => Ok([none; 2]),
                Some(of) => numbers::<2>(of, name),
            };
            let laid = Laid {
                offset: two("offset", 0.)?,
                turn: laid["rotation"].as_f64().unwrap_or(0.),
                scale: two("scale", 1.)?,
            };
            Ok((
                index(source, "an image")?,
                [beyond("wrapS"), beyond("wrapT")],
                laid,
            ))
        }
        /// The maps of a material as one picture: as large as the largest of them, and as powers of two.
        pub(super) fn dressed(
            &self,
            own: &Value,
            held: &mut Vec<([Option<Named>; 4], [f64; 2])>,
            pictures: &mut Vec<Picture>,
        ) -> Result<Option<(usize, Laid)>, String> {
            let told = &own["pbrMetallicRoughness"];
            let maps = [
                &told["baseColorTexture"],
                &own["normalTexture"],
                &told["metallicRoughnessTexture"],
                &own["occlusionTexture"],
            ];
            let named = maps.map(|map| {
                if map.is_null() {
                    Ok(None)
                } else {
                    self.named(map).map(Some)
                }
            });
            let [a, b, c, d] = named;
            let named = [a?, b?, c?, d?];
            let Some(&(_, beyond, laid)) = named.iter().flatten().next() else {
                return Ok(None);
            };
            if named
                .iter()
                .flatten()
                .any(|own| (own.1, own.2) != (beyond, laid))
            {
                return Err("the pictures of a material of it do not lie alike, and a surface has but one place in them for each vertex".into());
            }
            // By how much the bumps lean, and how much of the light from all around is kept away.
            let strong = [
                own["normalTexture"]["scale"].as_f64().unwrap_or(1.),
                own["occlusionTexture"]["strength"].as_f64().unwrap_or(1.),
            ];
            let key = (named, strong);
            if let Some(at) = held.iter().position(|own| *own == key) {
                return Ok(Some((at, laid)));
            }
            let mut read = [None, None, None, None];
            for k in 0..4 {
                if let Some((image, ..)) = named[k] {
                    // How rough it is and how much light gets there are mostly in the same image: it is read twice then.
                    read[k] = Some(self.image(image)?);
                }
            }
            let size = [0, 1].map(|k| {
                read.iter()
                    .flatten()
                    .map(|own| own.size[k].next_power_of_two())
                    .max()
                    .unwrap_or(1)
            });
            let [color, bumps, grain, hollow] = read;
            let share = |x: u8| f32::from(x) / 255.;
            let color = color.map_or(Vec::new(), |own| {
                images::enlarged(own, size, light_of, |x| byte(told_of(x)))
            });
            let mut bumps =
                bumps.map_or(Vec::new(), |own| images::enlarged(own, size, share, byte));
            if strong[0] != 1. {
                for n in &mut bumps {
                    let [x, y, z] = n.map(|x| f64::from(x) / 127.5 - 1.);
                    let n_ = [x * strong[0], y * strong[0], z];
                    let long = n_.iter().map(|x| x * x).sum::<f64>().sqrt().max(1e-6);
                    *n = n_.map(|x| byte((x / long * 0.5 + 0.5) as f32));
                }
            }
            let grain = grain.map(|own| images::enlarged(own, size, share, byte));
            let hollow = hollow.map(|own| images::enlarged(own, size, share, byte));
            let grain = match (grain, hollow) {
                (None, None) => Vec::new(),
                (grain, hollow) => (0..size[0] as usize * size[1] as usize)
                    .map(|k| {
                        let [_, rough, metal] = grain.as_ref().map_or([255; 3], |own| own[k]);
                        let light = hollow
                            .as_ref()
                            .map_or(1., |own| f64::from(own[k][0]) / 255.);
                        [byte((1. + strong[1] * (light - 1.)) as f32), rough, metal]
                    })
                    .collect(),
            };
            held.push(key);
            pictures.push(Picture {
                size,
                beyond,
                color,
                bumps,
                grain,
            });
            Ok(Some((pictures.len() - 1, laid)))
        }
    }
}

/// The surface that stands in the scene of a GLB. A part of it that has no normals is seen in facets, as the format has it.
pub fn read(bytes: &[u8]) -> Result<Surface, String> {
    read_as(bytes, false)
}
/// The same, but what has no normals is lit as if it were round: a scan of many small triangles, say, that was not made to be seen in facets.
pub fn read_smooth(bytes: &[u8]) -> Result<Surface, String> {
    read_as(bytes, true)
}
fn read_as(bytes: &[u8], round: bool) -> Result<Surface, String> {
    let file = File::open(bytes)?;
    let mut out = Surface {
        matters: list(&file.json, "materials")
            .iter()
            .map(File::matter)
            .collect(),
        ..Surface::default()
    };
    if out.matters.len() > usize::from(u16::MAX) {
        return Err("it has more materials than a cluster can name".into());
    }
    // What a part without one is made of comes last, if there is such a part.
    let plain = out.matters.len() as u16;
    let mut laid = vec![Laid::PLAIN; out.matters.len() + 1];
    #[cfg(feature = "pictures")]
    {
        let mut held = Vec::new();
        for (k, own) in list(&file.json, "materials").iter().enumerate() {
            if let Some((picture, how)) = file.dressed(own, &mut held, &mut out.pictures)? {
                out.matters[k].picture = Some(picture);
                laid[k] = how;
            }
        }
    }
    let two_sided: Vec<bool> = list(&file.json, "materials")
        .iter()
        .map(|own| own["doubleSided"] == true)
        .collect();
    // The materials whose tints tell of their roughness.
    let wets: Vec<bool> = list(&file.json, "materials")
        .iter()
        .map(|own| own["extras"]["alpha"] == "roughness")
        .collect();
    let (mut lit, mut dressed, mut turns, mut tinted) = (false, false, false, false);
    let (standing, tree) = file.standing()?;
    let meshes = list(&file.json, "meshes");
    let mut frame = if standing.iter().any(|own| own.skin.is_some()) {
        Some(Skeleton::new(&file, &tree)?)
    } else {
        None
    };
    for own in &standing {
        let mesh =
            (meshes.get(own.mesh)).ok_or_else(|| format!("mesh {} is not there", own.mesh))?;
        let hung = match &mut frame {
            None => None,
            Some(frame) => Some(frame.hangs(&file, own)?),
        };
        let place = hung.as_ref().map_or(&own.place, |hung| &hung.place);
        for part in list(mesh, "primitives") {
            let own = &part["attributes"];
            if part.get("targets").is_some() {
                return Err(
                    "a mesh of it has other shapes to take, which is not told in clusters".into(),
                );
            }
            if part.get("mode").is_some_and(|mode| *mode != 4) {
                return Err("a mesh of it is not made of triangles by themselves".into());
            }
            let matter = match part.get("material") {
                None => plain,
                Some(of) => {
                    let at = index(of, "a material")?;
                    if at >= usize::from(plain) {
                        return Err(format!("material {at} is not there"));
                    }
                    at as u16
                }
            };
            let facets = own.get("NORMAL").is_none() && !round;
            lit |= own.get("NORMAL").is_some() || facets;
            dressed |= own.get("TEXCOORD_0").is_some();
            let first = out.positions.len();
            let places = file.held(&own["POSITION"], "VEC3")?;
            if first + places.many > u32::MAX as usize {
                return Err("it has more vertices than there are numbers for".into());
            }
            let column = |k: usize| [place[4 * k], place[4 * k + 1], place[4 * k + 2]];
            let put = |by: [[f64; 3]; 3], p: [f64; 3], to: [f64; 3]| {
                [0, 1, 2].map(|k| by[0][k] * p[0] + by[1][k] * p[1] + by[2][k] * p[2] + to[k])
            };
            let along = [column(0), column(1), column(2)];
            for v in 0..places.many {
                let spot = put(along, places.tuple(v), column(3));
                out.positions.push(spot.map(|x| x as f32));
            }
            // A normal goes with the planes that it is across.
            let over = |a: [f64; 3], b: [f64; 3]| {
                [
                    a[1] * b[2] - a[2] * b[1],
                    a[2] * b[0] - a[0] * b[2],
                    a[0] * b[1] - a[1] * b[0],
                ]
            };
            let across = [
                over(column(1), column(2)),
                over(column(2), column(0)),
                over(column(0), column(1)),
            ];
            let turned_over = (0..3).map(|k| across[0][k] * column(0)[k]).sum::<f64>() < 0.;
            if own.get("NORMAL").is_some() {
                let normals = file.held(&own["NORMAL"], "VEC3")?;
                if normals.many != places.many {
                    return Err("there are not as many normals as there are places".into());
                }
                let sign = if turned_over { -1. } else { 1. };
                for v in 0..normals.many {
                    let n = put(across, normals.tuple(v), [0.; 3]);
                    let long = n.iter().map(|x| x * x).sum::<f64>().sqrt();
                    out.normals.push(n.map(|x| {
                        if long > 0. {
                            (x / long * sign) as f32
                        } else {
                            0.
                        }
                    }));
                }
            } else {
                out.normals.resize(out.positions.len(), [0.; 3]);
            }
            if own.get("TEXCOORD_0").is_some() {
                let uvs = file.held(&own["TEXCOORD_0"], "VEC2")?;
                if uvs.many != places.many {
                    return Err(
                        "there are not as many places in the pictures as there are places".into(),
                    );
                }
                out.uvs.extend((0..uvs.many).map(|v| {
                    laid[usize::from(matter)]
                        .put(uvs.tuple(v))
                        .map(|x| x as f32)
                }));
            } else {
                out.uvs.resize(out.positions.len(), [0.; 2]);
            }
            // A way along the surface goes with it. To which side its bumps go follows from its triangles.
            if own.get("TANGENT").is_some() && own.get("TEXCOORD_0").is_some() && !facets {
                let ways = file.held(&own["TANGENT"], "VEC4")?;
                if ways.many != places.many {
                    return Err("there are not as many tangents as there are places".into());
                }
                for v in 0..ways.many {
                    let [x, y, z, _] = ways.tuple(v);
                    let way = put(along, [x, y, z], [0.; 3]);
                    let long = way.iter().map(|x| x * x).sum::<f64>().sqrt();
                    out.tangents
                        .push(way.map(|x| if long > 0. { (x / long) as f32 } else { 0. }));
                }
                turns = true;
            } else {
                out.tangents.resize(out.positions.len(), [0.; 3]);
            }
            if own.get("COLOR_0").is_some() {
                let four = file.held(&own["COLOR_0"], "VEC4");
                let wet =
                    usize::from(matter) < wets.len() && wets[usize::from(matter)] && four.is_ok();
                let tints = four.or_else(|_| file.held(&own["COLOR_0"], "VEC3"))?;
                if tints.many != places.many {
                    return Err("there are not as many tints as there are places".into());
                }
                out.tints.extend((0..tints.many).map(|v| {
                    let [r, g, b] = tints.tuple(v).map(|x| x as f32);
                    [r, g, b, if wet { tints.number(v, 3) as f32 } else { 1. }]
                }));
                tinted = true;
            } else {
                out.tints.resize(out.positions.len(), [1.; 4]);
            }
            let named: Vec<u32> = match part.get("indices") {
                None => (0..places.many as u32).collect(),
                Some(of) => {
                    let held = file.held(of, "SCALAR")?;
                    let all: Option<Vec<u32>> =
                        (0..held.many).map(|k| held.word(k * held.apart)).collect();
                    all.ok_or("corners are not named by whole numbers")?
                }
            };
            if !named.len().is_multiple_of(3) {
                return Err("a triangle of it lacks a corner".into());
            }
            if named.iter().any(|&v| v as usize >= places.many) {
                return Err("a triangle names a vertex that is not there".into());
            }
            if two_sided.get(usize::from(matter)) == Some(&true) {
                out.two_sided += named.len() / 3;
            }
            if let Some(hung) = &hung {
                file.carried(own, hung, places.many, &mut out.skins)?;
            }
            let from = first as u32;
            for corners in named.as_chunks::<3>().0 {
                let [a, b, c] = [corners[0], corners[1], corners[2]].map(|v| from + v);
                out.triangles
                    .push(if turned_over { [a, c, b] } else { [a, b, c] });
                // What bends has other normals in each pose.
                let own = if facets && hung.is_some() { FACETS } else { 0 };
                out.materials.push(matter | own);
            }
            if facets {
                cut_apart(&mut out, first, named.len() / 3)?;
            } else if own.get("NORMAL").is_none() {
                smooth(&mut out, first, named.len() / 3);
            }
        }
    }
    if out.triangles.is_empty() {
        return Err("nothing stands in its scene that is made of triangles".into());
    }
    // Without any the cook takes the surface's own, across what was cut in two for its pictures as well.
    if !lit {
        out.normals.clear();
    }
    if !dressed {
        out.uvs.clear();
    }
    if !turns {
        out.tangents.clear();
    }
    if !tinted {
        out.tints.clear();
    }
    if out.materials.iter().any(|own| own & !FACETS == plain) {
        out.matters.push(Matter::default());
    }
    if let Some(frame) = frame {
        out.poses = frame.poses(&file, &tree, &out)?;
        out.bones = frame.bones;
    }
    Ok(out)
}

/// What of a surface that bends is known while it is read: where each node of it stands, and the bones that were met so far.
struct Skeleton {
    worlds: HashMap<usize, Matrix>,
    bones: Vec<Carrier>,
    named: HashMap<(usize, [u32; 16]), u16>,
}
/// What a mesh hangs on: the bones of it, in the order in which the file names them, and where it is put for its place at rest.
struct Hangs {
    bones: Vec<u16>,
    skinned: bool,
    place: Matrix,
}
impl Skeleton {
    fn new(file: &File<'_>, tree: &Tree) -> Result<Self, String> {
        let nodes = list(&file.json, "nodes");
        let locals: Result<HashMap<usize, Matrix>, String> = (tree.iter())
            .map(|&(at, _)| Ok((at, File::placed(&nodes[at])?)))
            .collect();
        Ok(Self {
            worlds: worlds(tree, &locals?),
            bones: Vec::new(),
            named: HashMap::new(),
        })
    }
    /// The number of a bone.
    fn bone(&mut self, file: &File<'_>, node: usize, offset: &Matrix) -> Result<u16, String> {
        let offset = offset.map(|x| x as f32);
        let key = (node, offset.map(f32::to_bits));
        if let Some(known) = self.named.get(&key) {
            return Ok(*known);
        }
        let own = u16::try_from(self.bones.len()).map_err(|_| "it has too many bones")?;
        let name = list(&file.json, "nodes")[node]["name"].as_str();
        self.bones.push(Carrier {
            node,
            name: name.unwrap_or_default().to_owned(),
            offset,
        });
        self.named.insert(key, own);
        Ok(own)
    }
    fn hangs(&mut self, file: &File<'_>, own: &Stands) -> Result<Hangs, String> {
        const FLAT: &str = "a node of it leaves nothing of what hangs from it";
        let Some(skin) = own.skin else {
            // What has no bones goes with its node.
            let back = undone(&own.place).ok_or(FLAT)?;
            return Ok(Hangs {
                bones: vec![self.bone(file, own.node, &back)?],
                skinned: false,
                place: own.place,
            });
        };
        let skin = list(&file.json, "skins").get(skin);
        let skin =
            skin.ok_or_else(|| format!("node {} hangs on bones that are not there", own.node))?;
        let joints: Result<Vec<usize>, String> = (list(skin, "joints").iter())
            .map(|of| index(of, "a joint"))
            .collect();
        let joints = joints?;
        let binds = match skin.get("inverseBindMatrices") {
            None => vec![STILL; joints.len()],
            Some(of) => {
                let held = file.held(of, "MAT4")?;
                if held.many < joints.len() {
                    return Err("there are not as many matrices as there are bones".into());
                }
                (0..joints.len()).map(|k| held.tuple(k)).collect()
            }
        };
        let world = |joint: usize| {
            (self.worlds.get(&joint))
                .ok_or_else(|| format!("bone {joint} does not stand in the scene"))
        };
        // At rest it is as it was hung on its bones, and stands where the first of them has it: all of them do, if the scene is as it was then.
        let (Some(&first), Some(bind)) = (joints.first(), binds.first()) else {
            return Err("a mesh of it hangs on no bones".into());
        };
        let place = times(world(first)?, bind);
        let back = undone(&place).ok_or(FLAT)?;
        for &joint in &joints {
            world(joint)?;
        }
        let bones: Result<Vec<u16>, String> = (joints.iter().zip(&binds))
            .map(|(&joint, bind)| self.bone(file, joint, &times(bind, &back)))
            .collect();
        Ok(Hangs {
            bones: bones?,
            skinned: true,
            place,
        })
    }

    /// What the bones do with the surface where the nodes stand so.
    fn pose(&self, worlds: &HashMap<usize, Matrix>) -> Vec<Bone> {
        (self.bones.iter())
            .map(|bone| {
                let own = times(&worlds[&bone.node], &bone.offset.map(f64::from));
                std::array::from_fn(|k| own[4 * (k % 4) + k / 4] as f32)
            })
            .collect()
    }

    /// Poses that it takes: those of its clips that differ the most, and others in which each node is as it is at some moment of any of
    /// them, for whoever moves it otherwise. Of a file without clips, its nodes turned by chance.
    fn poses(
        &self,
        file: &File<'_>,
        tree: &Tree,
        surface: &Surface,
    ) -> Result<Vec<Vec<Bone>>, String> {
        /// How many of each.
        const EACH: usize = 12;
        const MOMENTS: usize = 24;
        let nodes = list(&file.json, "nodes");
        let mut rest: HashMap<usize, Result<Local, Matrix>> = HashMap::new();
        for &(at, _) in tree {
            let own = match nodes[at].get("matrix") {
                Some(own) => Err(numbers::<16>(own, "a matrix")?),
                None => Ok(Local::of(&nodes[at])?),
            };
            rest.insert(at, own);
        }
        let matrix = |own: &Result<Local, Matrix>| match own {
            Ok(own) => own.matrix(),
            Err(own) => *own,
        };
        let still: HashMap<usize, Matrix> =
            rest.iter().map(|(at, own)| (*at, matrix(own))).collect();
        // Which nodes stand elsewhere, at each moment.
        let mut moments: Vec<HashMap<usize, Local>> = Vec::new();
        for clip in list(&file.json, "animations") {
            let clip = file.clip(clip)?;
            for k in 0..MOMENTS {
                let at = clip.0 + (clip.1 - clip.0) * k as f64 / (MOMENTS - 1) as f64;
                let mut own = HashMap::new();
                for channel in &clip.2 {
                    if let Some(Ok(local)) = rest.get(&channel.node) {
                        channel.tell(at, own.entry(channel.node).or_insert(*local));
                    }
                }
                moments.push(own);
            }
        }
        let pose = |moved: &HashMap<usize, Local>| {
            let mut locals = still.clone();
            locals.extend(moved.iter().map(|(at, own)| (*at, own.matrix())));
            self.pose(&worlds(tree, &locals))
        };
        // Where the middle is of what each bone carries: how far these go is how much two poses differ.
        let mut spots = vec![([0_f64; 3], 0_f64); self.bones.len()];
        for (skin, at) in surface.skins.iter().zip(&surface.positions) {
            for (bone, weight) in skin.held() {
                let spot = &mut spots[usize::from(bone)];
                for (sum, x) in spot.0.iter_mut().zip(at) {
                    *sum += f64::from(weight * x);
                }
                spot.1 += f64::from(weight);
            }
        }
        let spots: Vec<Option<P>> = (spots.iter())
            .map(|(sum, all)| (*all > 0.).then(|| sum.map(|x| (x / all) as f32)))
            .collect();
        let apart = |a: &[Bone], b: &[Bone]| {
            (a.iter().zip(b).zip(&spots))
                .filter_map(|((a, b), spot)| {
                    let spot = (*spot)?;
                    Some(crate::skin::apart(
                        crate::skin::moved(a, spot),
                        crate::skin::moved(b, spot),
                    ))
                })
                .fold(0_f32, f32::max)
        };
        let mut left: Vec<Vec<Bone>> = moments.iter().map(&pose).collect();
        let mut out: Vec<Vec<Bone>> = Vec::new();
        let base = self.pose(&self.worlds);
        let mut far: Vec<f32> = left.iter().map(|own| apart(own, &base)).collect();
        while out.len() < EACH {
            let Some(best) =
                (0..left.len()).max_by(|&a, &b| far[a].total_cmp(&far[b]).then(b.cmp(&a)))
            else {
                break;
            };
            if far[best] == 0. {
                break;
            }
            far.swap_remove(best);
            let own = left.swap_remove(best);
            for (far, other) in far.iter_mut().zip(&left) {
                *far = far.min(apart(other, &own));
            }
            out.push(own);
        }
        // By chance, but always by the same.
        let mut state = 0x9e37_79b9_7f4a_7c15_u64;
        let mut chance = || {
            state ^= state << 13;
            state ^= state >> 7;
            state ^= state << 17;
            (state >> 11) as f64 / (1_u64 << 53) as f64
        };
        let mut moving: Vec<usize> = moments.iter().flat_map(|own| own.keys().copied()).collect();
        let turned = moving.is_empty();
        if turned {
            moving.extend(self.bones.iter().map(|bone| bone.node));
        }
        moving.sort_unstable();
        moving.dedup();
        for _ in 0..EACH {
            let mut own = HashMap::new();
            for &at in &moving {
                if turned {
                    // Up to two thirds of a right angle, about any axis.
                    let Some(Ok(local)) = rest.get(&at) else {
                        continue;
                    };
                    let axis = [0; 3].map(|_| 2. * chance() - 1.);
                    let long = axis.iter().map(|x| x * x).sum::<f64>().sqrt().max(1e-6);
                    let half = chance() * std::f64::consts::FRAC_PI_6;
                    let [a, b, c] = axis.map(|x| x / long * half.sin());
                    let (w, [x, y, z, s]) = (half.cos(), local.turn);
                    let turn = [
                        s * a + x * w + y * c - z * b,
                        s * b - x * c + y * w + z * a,
                        s * c + x * b - y * a + z * w,
                        s * w - x * a - y * b - z * c,
                    ];
                    own.insert(at, Local { turn, ..*local });
                } else {
                    let k = (chance() * moments.len() as f64) as usize;
                    if let Some(local) = moments[k.min(moments.len() - 1)].get(&at) {
                        own.insert(at, *local);
                    }
                }
            }
            out.push(pose(&own));
        }
        Ok(out)
    }
}

/// Where each node stands, by where it is from the one that it hangs from.
fn worlds(tree: &Tree, locals: &HashMap<usize, Matrix>) -> HashMap<usize, Matrix> {
    let mut out: HashMap<usize, Matrix> = HashMap::with_capacity(tree.len());
    for (at, from) in tree {
        let own = &locals[at];
        let here = from.as_ref().map_or(*own, |from| times(&out[from], own));
        out.insert(*at, here);
    }
    out
}

/// How one node goes, turns or grows in a clip: 0, 1 and 2.
struct Channel<'a> {
    node: usize,
    what: u8,
    times: Held<'a>,
    values: Held<'a>,
    /// Whether it leaps from one moment to the next, and how many values there are for each, of which that in the middle counts.
    leaps: bool,
    each: usize,
}
impl Channel<'_> {
    fn tell(&self, at: f64, local: &mut Local) {
        let many = self.times.many;
        let time = |k: usize| self.times.number(k, 0);
        let next = (0..many).find(|&k| time(k) > at).unwrap_or(many);
        let (a, b) = (next.saturating_sub(1), next.min(many - 1));
        let part = if a == b || self.leaps {
            0.
        } else {
            ((at - time(a)) / (time(b) - time(a))).clamp(0., 1.)
        };
        let place = |k: usize| k * self.each + self.each / 2;
        if self.what == 1 {
            let (from, to): ([f64; 4], [f64; 4]) =
                (self.values.tuple(place(a)), self.values.tuple(place(b)));
            let along: f64 = (0..4).map(|k| from[k] * to[k]).sum();
            let turn: [f64; 4] =
                std::array::from_fn(|k| from[k] * (1. - part) + to[k] * part * along.signum());
            let long = turn.iter().map(|x| x * x).sum::<f64>().sqrt();
            if long > 0. {
                local.turn = turn.map(|x| x / long);
            }
        } else {
            let (from, to): ([f64; 3], [f64; 3]) =
                (self.values.tuple(place(a)), self.values.tuple(place(b)));
            let own = std::array::from_fn(|k| from[k] * (1. - part) + to[k] * part);
            if self.what == 0 {
                local.to = own;
            } else {
                local.scale = own;
            }
        }
    }
}
impl<'a> File<'a> {
    /// When a clip begins and ends, and what it moves.
    fn clip(&self, clip: &Value) -> Result<(f64, f64, Vec<Channel<'a>>), String> {
        let (mut from, mut to, mut channels) = (f64::INFINITY, f64::NEG_INFINITY, Vec::new());
        for own in list(clip, "channels") {
            let what = match own["target"]["path"].as_str() {
                Some("translation") => 0,
                Some("rotation") => 1,
                Some("scale") => 2,
                _ => continue,
            };
            let Some(node) = own["target"].get("node") else {
                continue;
            };
            let sampler = list(clip, "samplers").get(index(&own["sampler"], "a sampler")?);
            let sampler = sampler.ok_or("a sampler of a clip is not there")?;
            let times = self.held(&sampler["input"], "SCALAR")?;
            let values = self.held(&sampler["output"], if what == 1 { "VEC4" } else { "VEC3" })?;
            let each = if sampler["interpolation"] == "CUBICSPLINE" {
                3
            } else {
                1
            };
            if times.many == 0 || values.many < each * times.many {
                return Err("a clip of it has not a value for each moment".into());
            }
            from = from.min(times.number(0, 0));
            to = to.max(times.number(times.many - 1, 0));
            channels.push(Channel {
                node: index(node, "a node")?,
                what,
                leaps: sampler["interpolation"] == "STEP",
                times,
                values,
                each,
            });
        }
        if channels.is_empty() {
            (from, to) = (0., 0.);
        }
        Ok((from, to, channels))
    }

    /// What carries each vertex of a part.
    fn carried(
        &self,
        part: &Value,
        hung: &Hangs,
        many: usize,
        out: &mut Vec<Skin>,
    ) -> Result<(), String> {
        if !hung.skinned || part.get("JOINTS_0").is_none() {
            let own = Skin::new([(hung.bones[0], 1.)]);
            out.extend(std::iter::repeat_n(own, many));
            return Ok(());
        }
        let mut sets = Vec::new();
        for set in 0..8 {
            let (Some(joints), Some(weights)) = (
                part.get(format!("JOINTS_{set}")),
                part.get(format!("WEIGHTS_{set}")),
            ) else {
                break;
            };
            let (joints, weights) = (self.held(joints, "VEC4")?, self.held(weights, "VEC4")?);
            if joints.many != many || weights.many != many {
                return Err("there are not as many bones told as there are places".into());
            }
            sets.push((joints, weights));
        }
        for v in 0..many {
            let mut held = Vec::with_capacity(4 * sets.len());
            for (joints, weights) in &sets {
                let (bones, weights): ([f64; 4], [f64; 4]) = (joints.tuple(v), weights.tuple(v));
                for (bone, weight) in bones.iter().zip(weights) {
                    if weight > 0. {
                        let bone = hung.bones.get(*bone as usize);
                        held.push((
                            *bone.ok_or("a vertex hangs on a bone that is not there")?,
                            weight as f32,
                        ));
                    }
                }
            }
            out.push(Skin::new(held));
        }
        Ok(())
    }
}

/// Gives each triangle of a part corners of its own, all of which look as it does.
fn cut_apart(out: &mut Surface, first: usize, many: usize) -> Result<(), String> {
    if first + 3 * many > u32::MAX as usize {
        return Err("it has more vertices than there are numbers for".into());
    }
    let from = out.triangles.len() - many;
    let corners = out.triangles[from..].as_flattened().to_vec();
    fn each<T: Copy>(list: &mut Vec<T>, first: usize, corners: &[u32]) {
        if list.len() > first {
            let own: Vec<T> = corners.iter().map(|&v| list[v as usize]).collect();
            list.truncate(first);
            list.extend(own);
        }
    }
    each(&mut out.positions, first, &corners);
    each(&mut out.uvs, first, &corners);
    each(&mut out.tangents, first, &corners);
    each(&mut out.tints, first, &corners);
    each(&mut out.skins, first, &corners);
    out.normals.truncate(first);
    for (k, own) in out.triangles[from..].iter_mut().enumerate() {
        *own = [0, 1, 2].map(|c| (first + 3 * k + c) as u32);
        let [a, b, c] = own.map(|v| out.positions[v as usize]);
        let n = cross(
            [0, 1, 2].map(|k| b[k] - a[k]),
            [0, 1, 2].map(|k| c[k] - a[k]),
        );
        let long = n.iter().map(|x| x * x).sum::<f32>().sqrt();
        out.normals
            .extend([n.map(|x| if long > 0. { x / long } else { 0. }); 3]);
    }
    Ok(())
}

/// Normals for a part that has none among others that do: the mean of its triangles around each vertex, by how large they are.
fn smooth(out: &mut Surface, first: usize, many: usize) {
    let from = out.triangles.len() - many;
    for t in from..out.triangles.len() {
        let corners = out.triangles[t];
        let [a, b, c] = corners.map(|v| out.positions[v as usize]);
        let n = cross(
            [0, 1, 2].map(|k| b[k] - a[k]),
            [0, 1, 2].map(|k| c[k] - a[k]),
        );
        for v in corners {
            for (to, n) in out.normals[v as usize].iter_mut().zip(n) {
                *to += n;
            }
        }
    }
    for n in &mut out.normals[first..] {
        let long = n.iter().map(|x| x * x).sum::<f32>().sqrt();
        *n = n.map(|x| if long > 0. { x / long } else { 0. });
    }
}
