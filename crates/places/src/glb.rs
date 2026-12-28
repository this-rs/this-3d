//! A dressing as a GLB, for whatever reads glTF: the clusters of this repository (`crates/clusters`), Three.js, a modeller.
//!
//! Each part is a mesh, each copy a node, each lamp a light (`KHR_lights_punctual`). A glTF knows neither the pictures nor the
//! fires that an engine works out: a material keeps in its `extras` the surface it is a picture of, how many metres that
//! picture covers and its kind; a flame and what would grow are nodes without a mesh, that their `extras` name.

use crate::dress::{Dressing, Kind, Plant, Seen, Spot, Surface};
use crate::shapes::STRIDE;
use glam::{Quat, Vec3};
use serde_json::{Value, json};

/// From where the place is looked at: under its vaults, or from above, its vaults gone and its rock cut.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum View {
    Inside,
    Above,
}

struct File {
    bin: Vec<u8>,
    views: Vec<Value>,
    accessors: Vec<Value>,
}
impl File {
    fn hold(
        &mut self,
        bytes: impl Iterator<Item = [u8; 4]>,
        target: u32,
        mut accessor: Value,
    ) -> usize {
        let start = self.bin.len();
        self.bin.extend(bytes.flatten());
        self.views.push(json!({"buffer": 0, "byteOffset": start, "byteLength": self.bin.len() - start, "target": target}));
        accessor["bufferView"] = json!(self.views.len() - 1);
        self.accessors.push(accessor);
        self.accessors.len() - 1
    }
    fn threes(&mut self, l: &[Vec3], bounded: bool) -> usize {
        let mut a = json!({"componentType": 5126, "count": l.len(), "type": "VEC3"});
        if bounded {
            let (low, high) = l
                .iter()
                .fold((Vec3::INFINITY, Vec3::NEG_INFINITY), |(b, h), p| {
                    (b.min(*p), h.max(*p))
                });
            a["min"] = json!(low.to_array());
            a["max"] = json!(high.to_array());
        }
        self.hold(
            l.iter().flat_map(|p| p.to_array().map(f32::to_le_bytes)),
            34962,
            a,
        )
    }
}

fn placed(s: &Spot) -> Value {
    json!({"translation": s.p.to_array(), "rotation": Quat::from_rotation_y(s.turn).to_array(), "scale": s.scale.to_array()})
}
fn surface(s: Surface) -> &'static str {
    match s {
        Surface::Rock => "rock",
        Surface::CutStone => "cut stone",
        Surface::Gravel => "gravel",
        Surface::Sand => "sand",
        Surface::Snow => "snow",
        Surface::Wood => "wood",
    }
}
/// A colour that a light may have (its largest part at one), and by how much it is multiplied.
fn strength(c: [f32; 3]) -> ([f32; 3], f32) {
    let k = c.into_iter().fold(1e-6, f32::max);
    (c.map(|x| x / k), k)
}

/// The file. What an eye sees from this side is in it, with the version of each thing that is seen from near.
pub fn write(d: &Dressing, view: View) -> Vec<u8> {
    let mut f = File {
        bin: Vec::new(),
        views: Vec::new(),
        accessors: Vec::new(),
    };
    let (mut meshes, mut materials, mut nodes, mut lights) =
        (Vec::new(), Vec::new(), Vec::new(), Vec::new());
    for s in &d.stands {
        let shown = match s.seen {
            Seen::Always => true,
            Seen::FromBelow(_) => view == View::Inside,
            Seen::FromAbove(_) => view == View::Above,
        };
        if !shown || s.range[0] > 0.0 {
            continue;
        }
        let part = &d.parts[s.part];
        let m = &part.matter;
        if m.kind == Kind::Flame {
            nodes.extend(s.spots.iter().map(|p| {
                let mut n = placed(p);
                n["name"] = json!("flame");
                n["extras"] = json!({"kind": "flame", "colour": m.colours[0]});
                n
            }));
            continue;
        }
        let of = |k: usize| -> Vec<Vec3> {
            part.mesh
                .vertices
                .as_chunks::<STRIDE>()
                .0
                .iter()
                .map(|v| Vec3::from_slice(&v[k..]))
                .collect()
        };
        // (A tint above one goes into the colour of the matter: a file may not say it at a vertex.)
        let tints = of(6);
        let most = tints.iter().map(|c| c.max_element()).fold(1e-3, f32::max);
        let count = part.mesh.count();
        let attributes = json!({
            "POSITION": f.threes(&of(0), true),
            "NORMAL": f.threes(&of(3).iter().map(|n| n.normalize_or(Vec3::Y)).collect::<Vec<_>>(), false),
            "COLOR_0": f.threes(&tints.iter().map(|c| (*c / most).max(Vec3::ZERO)).collect::<Vec<_>>(), false),
        });
        debug_assert!(part.mesh.indices.iter().all(|i| *i < count));
        let indices = f.hold(
            part.mesh.indices.iter().map(|i| i.to_le_bytes()),
            34963,
            json!({"componentType": 5125, "count": part.mesh.indices.len(), "type": "SCALAR"}),
        );
        meshes.push(json!({"primitives": [{"attributes": attributes, "indices": indices, "material": materials.len()}]}));
        let mean = [0, 1, 2].map(|k| (m.colours[0][k] + m.colours[1][k]) / 2.0);
        let mut material = json!({
            "pbrMetallicRoughness": {"baseColorFactor": [(mean[0] * most).min(1.0), (mean[1] * most).min(1.0), (mean[2] * most).min(1.0), 1.0], "roughnessFactor": m.roughness, "metallicFactor": m.metal},
            "doubleSided": m.kind == Kind::Cloth,
            "extras": {"kind": match m.kind { Kind::Solid => "solid", Kind::Cloth => "cloth", Kind::Flame => "flame", Kind::Glow => "glow", Kind::Lava => "lava", Kind::Sky => "sky" }},
        });
        if let Some(s) = m.surface {
            material["extras"]["surface"] = json!(surface(s));
            material["extras"]["metres"] = json!(m.metres);
        }
        if m.emission > 0.0 {
            let (c, k) = strength(mean);
            material["emissiveFactor"] = json!(c);
            material["extensions"] =
                json!({"KHR_materials_emissive_strength": {"emissiveStrength": k * m.emission}});
        }
        materials.push(material);
        nodes.extend(s.spots.iter().map(|p| {
            let mut n = placed(p);
            n["mesh"] = json!(meshes.len() - 1);
            n
        }));
    }
    for w in &d.waters {
        // A sheet, square after square: whoever draws water works out its waves.
        let corners: Vec<Vec3> = w
            .squares
            .iter()
            .flat_map(|q| {
                [(0.0, 0.0), (0.0, 1.0), (1.0, 1.0), (1.0, 0.0)]
                    .map(|(u, v)| Vec3::new(q[0] + u, w.height, q[1] + v))
            })
            .collect();
        if corners.is_empty() {
            continue;
        }
        let attributes = json!({"POSITION": f.threes(&corners, true), "NORMAL": f.threes(&vec![Vec3::Y; corners.len()], false)});
        let indices = f.hold(
            (0..w.squares.len() as u32)
                .flat_map(|k| [0, 1, 2, 0, 2, 3].map(|i| (4 * k + i).to_le_bytes())),
            34963,
            json!({"componentType": 5125, "count": 6 * w.squares.len(), "type": "SCALAR"}),
        );
        meshes.push(json!({"name": "water", "primitives": [{"attributes": attributes, "indices": indices, "material": materials.len()}]}));
        materials.push(json!({"name": "water", "alphaMode": "BLEND", "pbrMetallicRoughness": {"baseColorFactor": [0.012, 0.03, 0.035, 0.72], "roughnessFactor": 0.05, "metallicFactor": 0.0}, "extras": {"kind": "water"}}));
        nodes.push(json!({"name": "water", "mesh": meshes.len() - 1}));
    }
    nodes.extend(d.greens.iter().map(|g| {
        let mut n = placed(&g.spot);
        let name = match g.plant {
            Plant::Tuft => "tuft",
            Plant::Fern => "fern",
            Plant::Flower => "flower",
        };
        n["name"] = json!(name);
        n["extras"] = json!({"plant": name, "kin": g.kin});
        n
    }));
    let mut light = |place: Vec3, turn: Quat, l: Value| {
        nodes.push(json!({"translation": place.to_array(), "rotation": turn.to_array(), "extensions": {"KHR_lights_punctual": {"light": lights.len()}}}));
        lights.push(l);
    };
    for l in &d.lamps {
        let (c, k) = strength(l.colour);
        light(
            l.place,
            Quat::IDENTITY,
            json!({"type": "point", "color": c, "intensity": k, "range": l.reach}),
        );
    }
    for b in &d.beams {
        let (c, k) = strength(b.colour);
        light(
            b.place,
            Quat::from_rotation_arc(Vec3::NEG_Z, b.toward.normalize()),
            json!({"type": "spot", "color": c, "intensity": k, "range": b.reach, "spot": {"outerConeAngle": b.edge.clamp(0.0, 1.0).acos()}}),
        );
    }

    let mut told = json!({
        "asset": {"version": "2.0", "generator": "this-3d-places"},
        "extensionsUsed": ["KHR_lights_punctual", "KHR_materials_emissive_strength"],
        "scene": 0,
        "scenes": [{"nodes": (0..nodes.len()).collect::<Vec<_>>()}],
        "nodes": nodes, "meshes": meshes, "materials": materials,
        "buffers": [{"byteLength": f.bin.len()}], "bufferViews": f.views, "accessors": f.accessors,
    });
    if !lights.is_empty() {
        told["extensions"] = json!({"KHR_lights_punctual": {"lights": lights}});
    }
    let mut text = told.to_string().into_bytes();
    while !text.len().is_multiple_of(4) {
        text.push(b' ');
    }
    let whole = 12 + 8 + text.len() + 8 + f.bin.len();
    let mut out = Vec::with_capacity(whole);
    for w in [0x4654_6C67, 2, whole as u32, text.len() as u32, 0x4E4F_534A] {
        out.extend(u32::to_le_bytes(w));
    }
    out.extend(text);
    for w in [f.bin.len() as u32, 0x004E_4942] {
        out.extend(u32::to_le_bytes(w));
    }
    out.extend(f.bin);
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{cave::Cave, dress, halls::Halls};

    fn halls() -> Dressing {
        let v = json!({"id": "d", "seed": 3, "rooms": [[0, 0, 9, 9, 0, 1], [21, 0, 11, 11, -1.44, 2]], "corridors": [[0, 1, 0, 0]]});
        dress::halls::dress(&[Halls::read(&v).unwrap()], &[])
    }
    /// The clusters of this repository read what is written, with as many triangles as are seen from there.
    #[test]
    fn the_clusters_read_it() {
        let d = halls();
        for (view, kept) in [
            (View::Inside, Seen::FromBelow(0.0)),
            (View::Above, Seen::FromAbove(0.0)),
        ] {
            let near = |s: &&dress::Stand| {
                s.range[0] == 0.0
                    && d.parts[s.part].matter.kind != Kind::Flame
                    && (s.seen == Seen::Always
                        || std::mem::discriminant(&s.seen) == std::mem::discriminant(&kept))
            };
            let n: usize = d
                .stands
                .iter()
                .filter(near)
                .map(|s| d.parts[s.part].mesh.triangles() * s.spots.len())
                .sum();
            let read = this_3d_clusters::glb::read(&write(&d, view)).unwrap();
            assert_eq!(read.triangles.len(), n);
            assert!(
                read.normals.len() == read.positions.len()
                    && read.matters.iter().all(|m| m.left_out.is_empty())
            );
            // The floor of the lower room is where the document has it.
            assert!(
                read.positions
                    .iter()
                    .any(|p| (p[0] - 21.0).abs() < 4.0 && (p[1] + 1.44).abs() < 0.03)
            );
        }
    }
    /// A cave: its lake, its flames, what grows, its lights, all of them told.
    #[test]
    fn what_a_file_cannot_draw_is_named() {
        let v = json!({"id": "g", "seed": 6, "rows": ["########", "#......#", "#......#", "#......#", "#......#", "########"], "levels": ["########", "#111111#", "#1~~~11#", "#1~~~11#", "#111111#", "########"]});
        let d = dress::cave::dress(&[Cave::read(&v).unwrap()], &[]);
        let file = write(&d, View::Inside);
        let long = u32::from_le_bytes(file[12..16].try_into().unwrap()) as usize;
        let told: Value = serde_json::from_slice(&file[20..20 + long]).unwrap();
        let named = |n: &str| {
            told["nodes"]
                .as_array()
                .unwrap()
                .iter()
                .filter(|x| x["name"] == n)
                .count()
        };
        assert_eq!((named("water"), named("flame")), (1, d.lamps.len()));
        assert_eq!(
            named("fern") + named("tuft") + named("flower"),
            d.greens.len()
        );
        assert_eq!(
            told["extensions"]["KHR_lights_punctual"]["lights"]
                .as_array()
                .unwrap()
                .len(),
            d.lamps.len() + d.beams.len()
        );
        assert_eq!(
            u32::from_le_bytes(file[8..12].try_into().unwrap()) as usize,
            file.len()
        );
    }
}
