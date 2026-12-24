//! What a GLB says of a surface, held to numbers that this test puts into one, and what it may not say.
#![cfg(feature = "glb")]
mod support;

use serde_json::{Value, json};
use support::{P, stone};
use this_3d_clusters::glb::read;
use this_3d_clusters::{Options, cook};

/// A file under construction: its JSON, and the numbers that it speaks of.
struct Glb {
    json: Value,
    bin: Vec<u8>,
}
impl Glb {
    fn new() -> Self {
        let json = json!({"asset": {"version": "2.0"}, "scene": 0, "scenes": [{"nodes": []}], "nodes": [], "meshes": [],
            "materials": [], "accessors": [], "bufferViews": [], "buffers": [{"byteLength": 0}]});
        Self {
            json,
            bin: Vec::new(),
        }
    }
    fn push(&mut self, list: &str, value: Value) -> usize {
        let list = self.json[list].as_array_mut().expect("a list");
        list.push(value);
        list.len() - 1
    }
    /// An accessor of `each` bytes for every item, `apart` from one another.
    fn held(&mut self, kind: u32, of: &str, items: &[Vec<u8>], apart: Option<usize>) -> usize {
        self.bin.resize(self.bin.len().next_multiple_of(4), 0);
        let from = self.bin.len();
        for item in items {
            let at = self.bin.len();
            self.bin.extend(item);
            self.bin.resize(at + apart.unwrap_or(item.len()), 0xee);
        }
        let mut view =
            json!({"buffer": 0, "byteOffset": from, "byteLength": self.bin.len() - from});
        if let Some(apart) = apart {
            view["byteStride"] = json!(apart);
        }
        let view = self.push("bufferViews", view);
        self.push(
            "accessors",
            json!({"bufferView": view, "componentType": kind, "count": items.len(), "type": of}),
        )
    }
    fn floats<const N: usize>(
        &mut self,
        of: &str,
        items: &[[f32; N]],
        apart: Option<usize>,
    ) -> usize {
        let items: Vec<Vec<u8>> = items
            .iter()
            .map(|item| item.iter().flat_map(|x| x.to_le_bytes()).collect())
            .collect();
        self.held(5126, of, &items, apart)
    }
    fn corners(&mut self, triangles: &[[u32; 3]]) -> usize {
        let items: Vec<Vec<u8>> = triangles
            .iter()
            .flatten()
            .map(|&v| (v as u16).to_le_bytes().to_vec())
            .collect();
        self.held(5123, "SCALAR", &items, None)
    }
    fn stand(&mut self, node: Value) {
        let at = self.push("nodes", node);
        self.json["scenes"][0]["nodes"]
            .as_array_mut()
            .expect("a list")
            .push(json!(at));
    }
    fn bytes(&self) -> Vec<u8> {
        let mut json = self.json.clone();
        if json["buffers"][0].get("uri").is_none() {
            json["buffers"][0]["byteLength"] = json!(self.bin.len());
        }
        let mut text = json.to_string().into_bytes();
        text.resize(text.len().next_multiple_of(4), b' ');
        let mut out = Vec::new();
        let whole = 28 + text.len() + self.bin.len();
        for word in [0x4654_6c67, 2, whole as u32, text.len() as u32, 0x4e4f_534a] {
            out.extend(word.to_le_bytes());
        }
        out.extend(text);
        for word in [self.bin.len() as u32, 0x004e_4942] {
            out.extend(word.to_le_bytes());
        }
        out.extend(&self.bin);
        out
    }
}
/// Two triangles in the plane of x and y, that show their face to z.
const SQUARE: [P; 4] = [[0., 0., 0.], [1., 0., 0.], [1., 1., 0.], [0., 1., 0.]];
const HALVES: [[u32; 3]; 2] = [[0, 1, 2], [0, 2, 3]];

fn square() -> Glb {
    let mut file = Glb::new();
    let places = file.floats("VEC3", &SQUARE, Some(16));
    let normals = file.floats("VEC3", &[[0., 0., 1.]; 4], None);
    let corners = file.corners(&HALVES);
    let part = json!({"attributes": {"POSITION": places, "NORMAL": normals}, "indices": corners});
    file.push("meshes", json!({"primitives": [part]}));
    file
}
fn off(a: P, b: P) -> f32 {
    (0..3).map(|k| (a[k] - b[k]).abs()).fold(0., f32::max)
}

#[test]
fn what_stands_in_a_scene_is_where_its_nodes_have_it() {
    let mut file = square();
    // Turned a quarter around y: x goes to -z, and z to x. Then twice as wide, and seen in a mirror.
    let s = 0.5_f64.sqrt();
    let child = file.push("nodes", json!({"mesh": 0, "scale": [2, 1, 1]}));
    file.stand(json!({"rotation": [0, s, 0, s], "translation": [5, 0, 0], "children": [child]}));
    file.stand(json!({"mesh": 0, "scale": [-1, 1, 1]}));
    file.stand(json!({"mesh": 0, "matrix": [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 7, 1]}));
    let read = read(&file.bytes()).expect("a surface");
    assert_eq!((read.positions.len(), read.triangles.len()), (12, 6));
    let there: [(usize, P); 5] = [
        (1, [5., 0., -2.]),
        (3, [5., 1., 0.]),
        (5, [-1., 0., 0.]),
        (6, [-1., 1., 0.]),
        (9, [1., 0., 7.]),
    ];
    for (v, at) in there {
        assert!(
            off(read.positions[v], at) < 1e-6,
            "vertex {v} is at {:?}, and not at {at:?}",
            read.positions[v]
        );
    }
    let faces: [P; 3] = [[1., 0., 0.], [0., 0., 1.], [0., 0., 1.]];
    for (t, corners) in read.triangles.iter().enumerate() {
        let [a, b, c] = corners.map(|v| read.positions[v as usize]);
        let (u, v) = (
            [0, 1, 2].map(|k| b[k] - a[k]),
            [0, 1, 2].map(|k| c[k] - a[k]),
        );
        let n = [
            u[1] * v[2] - u[2] * v[1],
            u[2] * v[0] - u[0] * v[2],
            u[0] * v[1] - u[1] * v[0],
        ];
        let long = n.iter().map(|x| x * x).sum::<f32>().sqrt();
        // Both what a triangle is turned to and what it is lit by, in the mirror too.
        assert!(
            off(n.map(|x| x / long), faces[t / 2]) < 1e-6,
            "triangle {t} shows its back"
        );
        assert!(
            off(read.normals[corners[0] as usize], faces[t / 2]) < 1e-6,
            "triangle {t} is lit from its back"
        );
    }
}

#[test]
fn whole_numbers_and_names_of_matters_are_read_as_they_are_meant() {
    let mut file = Glb::new();
    file.json["extensionsRequired"] = json!(["KHR_mesh_quantization"]);
    let whole = |items: &[[i32; 3]]| -> Vec<Vec<u8>> {
        items
            .iter()
            .map(|p| p.iter().flat_map(|x| (*x as i16).to_le_bytes()).collect())
            .collect()
    };
    let places = file.held(
        5122,
        "VEC3",
        &whole(&[
            [0, 0, 0],
            [32767, 0, 0],
            [32767, 16384, 0],
            [0, 16384, -32768],
        ]),
        Some(8),
    );
    file.json["accessors"][places]["normalized"] = json!(true);
    let uvs: Vec<Vec<u8>> = [[0, 0], [255, 0], [255, 51], [0, 51]]
        .iter()
        .map(|uv: &[u8; 2]| uv.to_vec())
        .collect();
    let uvs = file.held(5121, "VEC2", &uvs, Some(4));
    file.json["accessors"][uvs]["normalized"] = json!(true);
    let corners = file.held(5121, "SCALAR", &[0, 1, 2, 0, 2, 3].map(|v| vec![v]), None);
    file.push("materials", json!({"name": "moss", "doubleSided": true, "pbrMetallicRoughness": {"baseColorFactor": [0.1, 0.2, 0.05, 1], "roughnessFactor": 0.9, "metallicFactor": 0},
        "emissiveFactor": [1, 0, 0.5], "extensions": {"KHR_materials_emissive_strength": {"emissiveStrength": 4}, "KHR_materials_ior": {"ior": 1.3}}}));
    let own = json!({"POSITION": places, "TEXCOORD_0": uvs});
    let parts = json!([{"attributes": own, "indices": corners, "material": 0}, {"attributes": {"POSITION": places}}]);
    file.push("meshes", json!({"primitives": parts}));
    file.stand(json!({"mesh": 0}));
    // Without corners of its own the second part would be four vertices, and a triangle and a third.
    assert!(
        read(&file.bytes())
            .expect_err("a corner that is not there")
            .contains("lacks a corner")
    );
    file.json["meshes"][0]["primitives"][1]["indices"] = json!(corners);
    let read = read(&file.bytes()).expect("a surface");
    assert_eq!(read.positions[1], [1., 0., 0.]);
    assert!(off(read.positions[3], [0., 16384. / 32767., -1.]) < 1e-6);
    assert_eq!(read.uvs[2], [1., 0.2]);
    assert_eq!(read.uvs[6], [0., 0.]);
    assert_eq!(
        (read.materials.as_slice(), read.two_sided),
        (&[0, 0, 1, 1][..], 2)
    );
    assert!(read.normals.is_empty());
    let moss = &read.matters[0];
    assert_eq!(
        (
            moss.name.as_str(),
            moss.base_color,
            moss.roughness,
            moss.metallic
        ),
        ("moss", [0.1, 0.2, 0.05], 0.9, 0.)
    );
    assert_eq!((moss.emissive, moss.ior), ([4., 0., 2.], 1.3));
    // What has no matter is as the format has it.
    assert_eq!(
        (
            read.matters.len(),
            read.matters[1].metallic,
            read.matters[1].base_color
        ),
        (2, 1., [1.; 3])
    );
}

#[test]
fn a_part_without_normals_takes_its_own_beside_one_that_has_them() {
    let mut file = square();
    let mut part = file.json["meshes"][0]["primitives"][0].clone();
    part["attributes"]
        .as_object_mut()
        .expect("attributes")
        .remove("NORMAL");
    file.json["meshes"][0]["primitives"]
        .as_array_mut()
        .expect("parts")
        .push(part);
    file.stand(json!({"mesh": 0}));
    let read = read(&file.bytes()).expect("a surface");
    assert_eq!(read.normals[4..], [[0., 0., 1.]; 4]);
}

#[test]
fn what_cannot_be_told_in_clusters_is_refused_by_name() {
    type Break = fn(&mut Glb);
    let cases: [(&str, Break); 16] = [
        ("KHR_draco_mesh_compression", |f| {
            f.json["extensionsRequired"] = json!(["KHR_draco_mesh_compression"])
        }),
        ("has bones", |f| f.json["nodes"][0]["skin"] = json!(0)),
        ("other shapes", |f| {
            f.json["meshes"][0]["primitives"][0]["targets"] = json!([{"POSITION": 0}])
        }),
        ("not made of triangles", |f| {
            f.json["meshes"][0]["primitives"][0]["mode"] = json!(5)
        }),
        ("is sparse", |f| {
            f.json["accessors"][0]["sparse"] = json!({"count": 1})
        }),
        ("in another file", |f| {
            f.json["buffers"][0]["uri"] = json!("elsewhere.bin")
        }),
        ("past the end", |f| {
            f.json["accessors"][0]["count"] = json!(5)
        }),
        ("past the end", |f| {
            f.json["accessors"][0]["count"] = json!(u64::MAX)
        }),
        ("past the end", |f| {
            f.json["bufferViews"][1]["byteLength"] = json!(1_u64 << 40)
        }),
        ("past the end", |f| {
            f.json["bufferViews"][0]["byteStride"] = json!(8)
        }),
        ("not as many normals", |f| {
            f.json["accessors"][1]["count"] = json!(3)
        }),
        ("a vertex that is not there", |f| {
            f.json["accessors"][0]["count"] = json!(3)
        }),
        ("material 3 is not there", |f| {
            f.json["meshes"][0]["primitives"][0]["material"] = json!(3)
        }),
        ("mesh 9 is not there", |f| {
            f.json["nodes"][0]["mesh"] = json!(9)
        }),
        ("without an end", |f| {
            f.json["nodes"][0]["children"] = json!([0])
        }),
        ("nothing stands", |f| {
            f.json["scenes"][0]["nodes"] = json!([])
        }),
    ];
    let mut whole = square();
    whole.stand(json!({"mesh": 0}));
    assert!(read(&whole.bytes()).is_ok());
    for (k, (named, broken)) in cases.into_iter().enumerate() {
        let mut file = square();
        file.stand(json!({"mesh": 0}));
        broken(&mut file);
        // Fewer places and fewer normals by the same number are no difference between them.
        if named.starts_with("a vertex") {
            file.json["accessors"][1]["count"] = json!(3);
        }
        let error = read(&file.bytes()).expect_err(named);
        assert!(error.contains(named), "case {k}: {error}");
    }
    // Cut anywhere, it is refused, and nothing falls over.
    let bytes = whole.bytes();
    for long in 0..bytes.len() {
        assert!(read(&bytes[..long]).is_err(), "cut at {long}");
    }
}

#[test]
fn a_stone_goes_through_a_file_and_is_the_same() {
    let (p, t) = stone(20, 4);
    let mut file = Glb::new();
    let places = file.floats("VEC3", &p, None);
    let corners = file.corners(&t);
    file.push(
        "meshes",
        json!({"primitives": [{"attributes": {"POSITION": places}, "indices": corners}]}),
    );
    file.stand(json!({"mesh": 0}));
    let read = read(&file.bytes()).expect("a surface");
    assert_eq!((&read.positions, &read.triangles), (&p, &t));
    let source = this_3d_clusters::Source {
        positions: &p,
        triangles: &t,
        ..Default::default()
    };
    let cook = |source| cook(&source, Options::default()).expect("a surface").words;
    assert_eq!(cook(read.source()), cook(source));
}
