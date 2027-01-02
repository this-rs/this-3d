//! Check the actual emitted buffers, independent of global GLB resource numbers.
use serde_json::Value;

pub struct Glb<'a> {
    json: Value,
    bin: &'a [u8],
}

fn index(v: &Value) -> usize {
    v.as_u64().unwrap() as usize
}

impl<'a> Glb<'a> {
    pub fn read(bytes: &'a [u8]) -> Self {
        let n = u32::from_le_bytes(bytes[12..16].try_into().unwrap()) as usize;
        Self {
            json: serde_json::from_slice(&bytes[20..20 + n]).unwrap(),
            bin: &bytes[28 + n..],
        }
    }

    fn view(&self, id: &Value) -> &[u8] {
        let v = &self.json["bufferViews"][index(id)];
        let start = index(&v["byteOffset"]);
        &self.bin[start..start + index(&v["byteLength"])]
    }

    fn accessor(&self, id: &Value) -> (Value, &[u8]) {
        let mut a = self.json["accessors"][index(id)].clone();
        let data = self.view(&a["bufferView"].take());
        (a, data)
    }

    fn material(&self, id: &Value) -> (Value, Vec<&[u8]>) {
        let mut m = self.json["materials"][index(id)].clone();
        let mut images = vec![];
        for path in [
            "/normalTexture/index",
            "/occlusionTexture/index",
            "/pbrMetallicRoughness/baseColorTexture/index",
            "/pbrMetallicRoughness/metallicRoughnessTexture/index",
        ] {
            if let Some(texture) = m.pointer_mut(path) {
                let t = &self.json["textures"][index(&texture.take())];
                let img = &self.json["images"][index(&t["source"])];
                images.push(self.view(&img["bufferView"]));
            }
        }
        (m, images)
    }

    fn meshes(&self) -> impl Iterator<Item = (&Value, &[Value])> {
        self.json["nodes"]
            .as_array()
            .unwrap()
            .iter()
            .filter(|n| n.get("mesh").is_some())
            .map(|n| {
                (
                    n,
                    self.json["meshes"][index(&n["mesh"])]["primitives"]
                        .as_array()
                        .unwrap()
                        .as_slice(),
                )
            })
    }

    pub fn check(&self, sources: &[(&str, &Self, f32)]) {
        let mut actual = self.meshes();
        for &(path, src, x) in sources {
            for (node, primitives) in src.meshes() {
                let (placed, got) = actual.next().unwrap();
                let id = format!("{path}/{}", node["extras"]["placeObject"].as_str().unwrap());
                assert_eq!(placed["extras"]["placeObject"], id);
                let mut expected: [f32; 3] =
                    serde_json::from_value(node["translation"].clone()).unwrap();
                expected[0] += x;
                let found: [f32; 3] =
                    serde_json::from_value(placed["translation"].clone()).unwrap();
                assert_eq!(found, expected, "{id}");
                assert_eq!(placed["rotation"], node["rotation"]);
                assert_eq!(placed["scale"], node["scale"]);
                assert_eq!(primitives.len(), got.len());
                for (p, q) in primitives.iter().zip(got) {
                    assert!(
                        src.accessor(&p["indices"]) == self.accessor(&q["indices"]),
                        "{id} indices"
                    );
                    let attrs = p["attributes"].as_object().unwrap();
                    assert_eq!(attrs.len(), q["attributes"].as_object().unwrap().len());
                    for (key, v) in attrs {
                        assert!(
                            src.accessor(v) == self.accessor(&q["attributes"][key]),
                            "{id} {key}"
                        );
                    }
                    assert!(
                        src.material(&p["material"]) == self.material(&q["material"]),
                        "{id} PBR"
                    );
                }
            }
        }
        assert!(actual.next().is_none());
    }
}
