//! A surface out of a GLB: what stands in its scene, put where its nodes have it, as one. What cannot be told in clusters is
//! refused by name, for a surface that is not what was drawn is worse than none.
use crate::geometry::{P, cross};
use crate::weld::Source;
use serde_json::Value;

/// What a part of a surface is made of, by the factors that the file has of it. Its pictures are not read.
#[derive(Clone, Debug, PartialEq)]
pub struct Matter {
    pub name: String,
    pub base_color: P,
    pub roughness: f32,
    pub metallic: f32,
    pub ior: f32,
    pub emissive: P,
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
    pub triangles: Vec<[u32; 3]>,
    /// Which of `matters` each triangle is made of.
    pub materials: Vec<u16>,
    pub matters: Vec<Matter>,
    /// Triangles that the file has shown from both sides: here they are seen from their front.
    pub two_sided: usize,
}
impl Surface {
    pub fn source(&self) -> Source<'_> {
        Source {
            positions: &self.positions,
            normals: &self.normals,
            uvs: &self.uvs,
            triangles: &self.triangles,
            materials: &self.materials,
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

/// How deep nodes may hang from one another, and how many may stand in a scene.
const DEEPEST: usize = 256;
const MOST_NODES: usize = 1 << 20;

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
        let or = |name: &str, none: &[f64]| {
            node.get(name)
                .cloned()
                .unwrap_or_else(|| Value::from(none.to_vec()))
        };
        let [x, y, z, w] = numbers::<4>(&or("rotation", &[0., 0., 0., 1.]), "a rotation")?;
        let scale = numbers::<3>(&or("scale", &[1.; 3]), "a scale")?;
        let to = numbers::<3>(&or("translation", &[0.; 3]), "a translation")?;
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
        Ok(std::array::from_fn(|k| match (k / 4, k % 4) {
            (3, 3) => 1.,
            (3, row) => to[row],
            (_, 3) => 0.,
            (column, row) => turned[column][row] * scale[column],
        }))
    }

    /// Every mesh that stands in the scene, and where.
    fn standing(&self) -> Result<Vec<(usize, Matrix)>, String> {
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
            open.push((index(root, "a node")?, STILL, 0));
        }
        let (mut found, mut met) = (Vec::new(), 0);
        while let Some((at, above, deep)) = open.pop() {
            let node = nodes
                .get(at)
                .ok_or_else(|| format!("node {at} is not there"))?;
            met += 1;
            if deep > DEEPEST || met > MOST_NODES {
                return Err("its nodes hang from one another without an end".into());
            }
            let here = times(&above, &Self::placed(node)?);
            if node.get("skin").is_some() {
                return Err(format!(
                    "node {at} has bones: what bends is not told in clusters"
                ));
            }
            if let Some(mesh) = node.get("mesh") {
                found.push((index(mesh, "a mesh")?, here));
            }
            for child in list(node, "children").iter().rev() {
                open.push((index(child, "a node")?, here, deep + 1));
            }
        }
        Ok(found)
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
        Matter {
            name: own["name"].as_str().unwrap_or("").to_owned(),
            base_color: three(&told["baseColorFactor"], [1.; 3]),
            roughness: one(&told["roughnessFactor"], 1.),
            metallic: one(&told["metallicFactor"], 1.),
            ior: one(&extra["KHR_materials_ior"]["ior"], 1.5),
            emissive: three(&own["emissiveFactor"], [0.; 3]).map(|x| x * strength),
        }
    }
}

/// The surface that stands in the scene of a GLB.
pub fn read(bytes: &[u8]) -> Result<Surface, String> {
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
    let two_sided: Vec<bool> = list(&file.json, "materials")
        .iter()
        .map(|own| own["doubleSided"] == true)
        .collect();
    let (mut lit, mut dressed) = (false, false);
    let standing = file.standing()?;
    let meshes = list(&file.json, "meshes");
    for (mesh, place) in &standing {
        let mesh = meshes
            .get(*mesh)
            .ok_or_else(|| format!("mesh {mesh} is not there"))?;
        for part in list(mesh, "primitives") {
            let own = &part["attributes"];
            if part.get("targets").is_some() {
                return Err(
                    "a mesh of it has other shapes to take: what bends is not told in clusters"
                        .into(),
                );
            }
            if part.get("mode").is_some_and(|mode| *mode != 4) {
                return Err("a mesh of it is not made of triangles by themselves".into());
            }
            lit |= own.get("NORMAL").is_some();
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
                out.uvs
                    .extend((0..uvs.many).map(|v| uvs.tuple::<2>(v).map(|x| x as f32)));
            } else {
                out.uvs.resize(out.positions.len(), [0.; 2]);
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
            if two_sided.get(usize::from(matter)) == Some(&true) {
                out.two_sided += named.len() / 3;
            }
            let from = first as u32;
            for corners in named.as_chunks::<3>().0 {
                let [a, b, c] = [corners[0], corners[1], corners[2]].map(|v| from + v);
                out.triangles
                    .push(if turned_over { [a, c, b] } else { [a, b, c] });
                out.materials.push(matter);
            }
            if own.get("NORMAL").is_none() {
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
    if out.materials.contains(&plain) {
        out.matters.push(Matter::default());
    }
    Ok(out)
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
