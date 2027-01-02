//! A dressing as a GLB, for whatever reads glTF: the clusters of this repository (`crates/clusters`), Three.js, a modeller.
//!
//! Each part is a mesh, each copy a node, each lamp a light (`KHR_lights_punctual`). Stone is worked out (`matter::quarry`) and lies on it as
//! pictures, that any reader shows: nothing has to be asked for. Of what has no picture yet a material keeps in its `extras` the surface it is
//! one of, how many metres that covers and its kind; a flame and what would grow are nodes without a mesh, that their `extras` name.

use crate::dress::{Dressing, Kind, Plant, Seen, Spot, Surface, of_fire};
use crate::matter::{Face, Picture, book_finish, cover, cut, plaster, quarry, wood};
use crate::shapes::{Mesh, STRIDE, tube};
use glam::{DVec2, Quat, Vec2, Vec3, Vec4};
use serde_json::{Value, json};
use std::collections::HashMap;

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
    /// A picture, as a JPEG. (Of noise a file without loss would be five times as long, and nobody sees which one it is.)
    fn picture(&mut self, side: usize, l: &[[u8; 3]]) -> usize {
        self.picture_rect([side, side], l)
    }
    fn picture_rect(&mut self, size: [usize; 2], l: &[[u8; 3]]) -> usize {
        let start = self.bin.len();
        let mut e = jpeg_encoder::Encoder::new(&mut self.bin, 92);
        e.set_sampling_factor(jpeg_encoder::SamplingFactor::F_1_1);
        e.encode(
            l.as_flattened(),
            size[0] as u16,
            size[1] as u16,
            jpeg_encoder::ColorType::Rgb,
        )
        .expect("a picture of 65,535 texels at most, into memory");
        self.views
            .push(json!({"buffer": 0, "byteOffset": start, "byteLength": self.bin.len() - start}));
        self.bin.resize(self.bin.len().next_multiple_of(4), 0);
        self.views.len() - 1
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
    /// Colours with a fourth part, in two bytes each.
    fn fours(&mut self, l: impl ExactSizeIterator<Item = Vec4>) -> usize {
        let count = l.len();
        self.hold(
            l.flat_map(|c| {
                let [r, g, b, a] = c.to_array().map(|x| (x * 65535.0).round() as u32);
                [r | (g << 16), b | (a << 16)].map(u32::to_le_bytes)
            }),
            34962,
            json!({"componentType": 5123, "normalized": true, "count": count, "type": "VEC4"}),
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
        Surface::Plaster => "plaster",
        Surface::Paper => "paper",
        Surface::BookCloth => "book cloth",
        Surface::BookLeather => "book leather-like",
        Surface::BookBoard => "book board",
    }
}
/// A colour that a light may have (its largest part at one), and by how much it is multiplied.
fn strength(c: [f32; 3]) -> ([f32; 3], f32) {
    let k = c.into_iter().fold(1e-6, f32::max);
    (c.map(|x| x / k), k)
}

/// How wide a face of the quarry is, in metres, and how many texels it has on a side: about one to a millimetre.
const QUARRY: (f32, usize) = (4.0, 4096);

/// A fire as it is at one moment, one high: three tongues that lean on one another, each thin at its foot and gone at its tip.
fn tongue() -> Mesh {
    let mut m = Mesh::default();
    for (k, (high, wide, off)) in [
        (1.0f32, 0.2f32, 0.0f32),
        (0.66, 0.13, 0.11),
        (0.5, 0.1, -0.12),
    ]
    .into_iter()
    .enumerate()
    {
        let line: Vec<(Vec3, f32)> = (0..=14)
            .map(|i| {
                let t = i as f32 / 14.0;
                let sway = 0.09 * t * (5.0 * t + 2.1 * k as f32).sin();
                let round = (1.0 - (1.0 - (t / 0.24).min(1.0)).powi(2)).sqrt()
                    * (1.0 - ((t - 0.24) / 0.76).max(0.0).powf(1.25));
                (
                    Vec3::new(
                        off * (1.0 - 0.6 * t) + sway,
                        high * t - 0.02,
                        0.6 * off + 0.7 * sway,
                    ),
                    wide * round.max(0.004),
                )
            })
            .collect();
        tube(&mut m, &line, 12, &|_, _| 1.0);
    }
    m
}

/// The file. What an eye sees from this side is in it, with the version of each thing that is seen from near.
pub fn write(d: &Dressing, view: View) -> Vec<u8> {
    write_with(d, view, QUARRY.1)
}
/// The same with pictures of so many texels on a side, a power of two: for whoever looks from afar, or has no time.
pub fn write_with(d: &Dressing, view: View, side: usize) -> Vec<u8> {
    write_impl(d, view, side, side, false, None, None)
}

// The checked path refuses malformed picture finishes; legacy write_with has no error return.
fn finish_axis(part: &crate::dress::Part, side: usize) -> Option<usize> {
    let m = &part.matter;
    if m.kind != Kind::Solid
        || m.emission != 0.0
        || m.metal != 0.0
        || !m.roughness.is_finite()
        || !(0.0..=1.0).contains(&m.roughness)
        || !m
            .colours
            .iter()
            .flatten()
            .all(|c| c.is_finite() && (0.0..=1.0).contains(c))
        || !wood::valid(side, m.metres)
    {
        return None;
    }
    if m.surface.is_some_and(book_finish::is_book) {
        wood::authored_sheets_period(&part.mesh, m.metres, side, false)
            .ok()
            .map(|_| 0)
    } else if m.surface == Some(Surface::Wood) && part.mesh.material_chart.is_some() {
        wood::authored_sheets(&part.mesh, m.metres, side)
            .ok()
            .map(|_| 0)
    } else {
        wood::axis(&part.mesh)
    }
}

/// The same exporter, with one editable object name for each stand (a group may name several
/// parts). No alternate material or mesh path is used. Names are attached only to mesh nodes;
/// ordinary halls and caves keep their existing output when no labels are supplied.
pub fn write_labeled(
    d: &Dressing,
    view: View,
    side: usize,
    labels: &[String],
) -> Result<Vec<u8>, String> {
    write_labeled_with_material_profile(d, view, side, side, false, labels)
}

/// Explicit authoring/qualification profile only. Existing exporters keep
/// the same square finishes and quarry atlas dimensions. The source chart
/// decisions and measured solid geometry do not depend on these resolutions.
pub(crate) fn write_labeled_with_material_profile(
    d: &Dressing,
    view: View,
    side: usize,
    stone_side: usize,
    organic_wood: bool,
    labels: &[String],
) -> Result<Vec<u8>, String> {
    if [side, stone_side]
        .into_iter()
        .any(|n| !(16..=4096).contains(&n) || !n.is_power_of_two())
    {
        return Err("invalid material picture size".into());
    }
    if labels.len() != d.stands.len() || labels.iter().any(|id| id.is_empty() || id.len() > 128) {
        return Err("labels do not match the dressing stands".into());
    }
    validate_labeled_materials(d, side)?;
    Ok(write_impl(
        d,
        view,
        side,
        stone_side,
        organic_wood,
        Some(labels),
        None,
    ))
}

/// Same GLB exporter and shared meshes, with one stable editable source
/// label for each actual instance (spot). Distinct owners can reuse one
/// native geometry/material profile without duplicating mesh payloads.
pub fn write_spot_labeled(
    d: &Dressing,
    view: View,
    side: usize,
    labels: &[Vec<String>],
) -> Result<Vec<u8>, String> {
    if !(16..=4096).contains(&side) || !side.is_power_of_two() {
        return Err("invalid quarry picture size".into());
    }
    if labels.len() != d.stands.len()
        || labels.iter().zip(&d.stands).any(|(ids, s)| {
            ids.len() != s.spots.len()
                || ids.iter().any(|id| id.is_empty() || id.len() > 128)
                || ids.iter().collect::<std::collections::BTreeSet<_>>().len() != ids.len()
        })
    {
        return Err("instance labels do not match unique native spots".into());
    }
    let mut ids = std::collections::BTreeSet::new();
    if labels.iter().flatten().any(|id| !ids.insert(id)) {
        return Err("duplicate source instance identity".into());
    }
    validate_labeled_materials(d, side)?;
    Ok(write_impl(d, view, side, side, false, None, Some(labels)))
}
pub(crate) fn validate_labeled_materials(d: &Dressing, side: usize) -> Result<(), String> {
    for (i, p) in d.parts.iter().enumerate() {
        if p.matter.surface == Some(Surface::Wood) && p.mesh.material_chart.is_some() {
            wood::authored_sheets(&p.mesh, p.matter.metres, side)
                .map_err(|e| format!("authored wood chart: {e}"))?;
            if d.stands
                .iter()
                .filter(|s| s.part == i)
                .flat_map(|s| &s.spots)
                .any(|s| s.scale != Vec3::ONE)
            {
                return Err("metric authored wood chart needs scale baked into geometry".into());
            }
        }
    }
    for (i, p) in d.parts.iter().enumerate() {
        if p.matter.surface.is_some_and(book_finish::is_book) {
            wood::authored_sheets_period(&p.mesh, p.matter.metres, side, false)
                .map_err(|e| format!("authored book chart: {e}"))?;
            if d.stands
                .iter()
                .filter(|s| s.part == i)
                .flat_map(|s| &s.spots)
                .any(|s| s.scale != Vec3::ONE)
            {
                return Err("metric authored book chart needs scale baked into geometry".into());
            }
        }
    }
    if d.parts.iter().any(|p| {
        (matches!(p.matter.surface, Some(Surface::Wood | Surface::Plaster))
            || p.matter.surface.is_some_and(book_finish::is_book))
            && finish_axis(p, side).is_none()
    }) {
        return Err("invalid picture finish or local chart".into());
    }
    Ok(())
}
fn write_impl(
    d: &Dressing,
    view: View,
    side: usize,
    stone_side: usize,
    organic_wood: bool,
    labels: Option<&[String]>,
    spot_labels: Option<&[Vec<String>]>,
) -> Vec<u8> {
    let mut f = File {
        bin: Vec::new(),
        views: Vec::new(),
        accessors: Vec::new(),
    };
    let (mut meshes, mut materials, mut nodes, mut lights) =
        (Vec::new(), Vec::new(), Vec::new(), Vec::new());
    // The faces of the quarry that something shows, dressed then walked upon, and the first of the three pictures of each.
    let mut faces: HashMap<(usize, bool), (Vec<Picture>, Vec<usize>)> = HashMap::new();
    #[derive(Clone, Copy, PartialEq, Eq, Hash)]
    enum FinishFace {
        Wood(wood::Face),
        Plaster,
        Book(Surface),
    }
    let mut finish_faces: HashMap<(FinishFace, u32, u32, usize), usize> = HashMap::new();
    let mut images: Vec<Value> = Vec::new();
    let mut flame = None;
    for (stand, s) in d.stands.iter().enumerate() {
        let name = |n: &mut Value, spot: usize| {
            if let Some(id) = spot_labels
                .map(|labels| &labels[stand][spot])
                .or_else(|| labels.map(|labels| &labels[stand]))
            {
                n["name"] = json!(id);
                n["extras"]["placeObject"] = json!(id);
            }
        };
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
            // What a camera sees of a fire is a tongue of light, too bright to have a colour. Whoever can has it burn, by the extras.
            let own = *flame.get_or_insert_with(|| {
                let mesh = tongue();
                let of = |k: usize| -> Vec<Vec3> { mesh.vertices.as_chunks::<STRIDE>().0.iter().map(|v| Vec3::from_slice(&v[k..])).collect() };
                let attributes = json!({"POSITION": f.threes(&of(0), true), "NORMAL": f.threes(&of(3), false)});
                let indices = f.hold(mesh.indices.iter().map(|i| i.to_le_bytes()), 34963, json!({"componentType": 5125, "count": mesh.indices.len(), "type": "SCALAR"}));
                meshes.push(json!({"name": "flame", "primitives": [{"attributes": attributes, "indices": indices, "material": materials.len()}]}));
                let (c, k) = strength(of_fire(40.0));
                materials.push(json!({"name": "flame", "pbrMetallicRoughness": {"baseColorFactor": [0.0, 0.0, 0.0, 1.0], "metallicFactor": 0.0},
                    "emissiveFactor": c, "extensions": {"KHR_materials_emissive_strength": {"emissiveStrength": k}}, "extras": {"kind": "flame", "lamp": true}}));
                meshes.len() - 1
            });
            nodes.extend(s.spots.iter().enumerate().map(|(i, p)| {
                let mut n = placed(p);
                n["name"] = json!("flame");
                n["mesh"] = json!(own);
                n["rotation"] =
                    json!(Quat::from_rotation_y(40.0 * (p.p.x + 1.7 * p.p.z)).to_array());
                n["extras"] = json!({"kind": "flame", "colour": m.colours[0]});
                name(&mut n, i);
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
        if m.stone < 4 && matches!(m.surface, Some(Surface::CutStone | Surface::Rock)) {
            let raw = m.surface == Some(Surface::Rock);
            let (pictures, first) = faces.entry((m.stone, raw)).or_insert_with(|| {
                let faces: &[Face] = if raw {
                    &[Face::Broken]
                } else {
                    &[Face::Dressed, Face::Walked]
                };
                faces
                    .iter()
                    .map(|face| {
                        // Keep the original atlas's cut/colour-placement
                        // decisions fixed even when the displayed picture
                        // is sampled more finely from the same source recipe.
                        let made = quarry(m.stone, *face, 7, side, QUARRY.0);
                        let fine = (stone_side != side)
                            .then(|| quarry(m.stone, *face, 7, stone_side, QUARRY.0));
                        let shown = fine.as_ref().unwrap_or(&made);
                        for l in [&shown.colour, &shown.lean, &shown.grain] {
                            images.push(
                                json!({"mimeType": "image/jpeg", "bufferView": f.picture(stone_side, l)}),
                            );
                        }
                        (made, images.len() - 3)
                    })
                    .unzip()
            });
            let sheets = if raw {
                // (The matter says over how many metres its picture is
                // spread: a wall and a dripstone do not show the quarry at
                // the same size, or the small thing is marbled smooth.)
                vec![cover(&part.mesh, m.metres)]
            } else {
                cut(&part.mesh, &pictures[0], &pictures[1]).to_vec()
            };
            let mut primitives = Vec::new();
            for (sheet, first) in sheets.iter().zip(first.iter().copied()) {
                if sheet.indices.is_empty() {
                    continue;
                }
                let (places, normals) = (of(0), of(3));
                let own = |l: &[Vec3]| -> Vec<Vec3> {
                    sheet
                        .vertices
                        .iter()
                        .map(|v| l[v.vertex as usize])
                        .collect()
                };
                let count = sheet.vertices.len();
                let attributes = json!({
                    "POSITION": f.threes(&own(&places), true),
                    "NORMAL": f.threes(&own(&normals).iter().map(|n| n.normalize_or(Vec3::Y)).collect::<Vec<_>>(), false),
                    "COLOR_0": f.fours(sheet.vertices.iter().map(|v| {
                        let over = part.mesh.over.get(v.vertex as usize).map_or(Vec4::ONE, |o| Vec4::from_array(*o));
                        (over * v.tint.extend(1.0)).clamp(Vec4::ZERO, Vec4::ONE)
                    })),
                    "TEXCOORD_0": f.hold(sheet.vertices.iter().flat_map(|v| v.at.map(f32::to_le_bytes)), 34962, json!({"componentType": 5126, "count": count, "type": "VEC2"})),
                });
                let indices = f.hold(
                    sheet.indices.iter().map(|i| i.to_le_bytes()),
                    34963,
                    json!({"componentType": 5125, "count": sheet.indices.len(), "type": "SCALAR"}),
                );
                primitives.push(json!({"attributes": attributes, "indices": indices, "material": materials.len()}));
                materials.push(json!({
                    "pbrMetallicRoughness": {"baseColorTexture": {"index": first}, "metallicRoughnessTexture": {"index": first + 2}, "metallicFactor": 0.0},
                    "normalTexture": {"index": first + 1}, "occlusionTexture": {"index": first + 2},
                    "extras": {"kind": "solid", "surface": if raw { "rock" } else { "cut stone" }, "metres": if raw { m.metres } else { QUARRY.0 }, "alpha": "roughness"},
                }));
            }
            meshes.push(json!({"primitives": primitives}));
            nodes.extend(s.spots.iter().enumerate().map(|(i, p)| {
                let mut n = placed(p);
                n["mesh"] = json!(meshes.len() - 1);
                name(&mut n, i);
                n
            }));
            continue;
        }
        let metric_scale_ok =
            part.mesh.material_chart.is_none() || s.spots.iter().all(|p| p.scale == Vec3::ONE);
        if let Some(axis) = (metric_scale_ok
            && (matches!(m.surface, Some(Surface::Wood | Surface::Plaster))
                || m.surface.is_some_and(book_finish::is_book)))
        .then(|| finish_axis(part, side))
        .flatten()
        {
            let sheets = if m.surface.is_some_and(book_finish::is_book) {
                wood::authored_sheets_period(&part.mesh, m.metres, side, false)
                    .expect("checked native book metric chart")
                    .into_iter()
                    .map(|a| {
                        (
                            a.sheet,
                            FinishFace::Book(m.surface.unwrap()),
                            a.repeat_v,
                            Some(a.tangents),
                        )
                    })
                    .collect()
            } else if m.surface == Some(Surface::Wood) && part.mesh.material_chart.is_some() {
                wood::authored_sheets(&part.mesh, m.metres, side)
                    .expect("checked authored metric chart")
                    .into_iter()
                    .map(|a| {
                        (
                            a.sheet,
                            FinishFace::Wood(a.face),
                            a.repeat_v,
                            Some(a.tangents),
                        )
                    })
                    .collect()
            } else if m.surface == Some(Surface::Wood) {
                let [along, across] = wood::sheets(&part.mesh, m.metres, axis);
                vec![
                    (along, FinishFace::Wood(wood::Face::Along), m.metres, None),
                    (across, FinishFace::Wood(wood::Face::Across), m.metres, None),
                ]
            } else {
                vec![(
                    cover(&part.mesh, m.metres),
                    FinishFace::Plaster,
                    m.metres,
                    None,
                )]
            };
            let (places, normals, tints) = (of(0), of(3), of(6));
            // Same tint and linear base factor as the ordinary material path.
            let most = tints.iter().map(|c| c.max_element()).fold(1e-3, f32::max);
            let mean = [0, 1, 2].map(|k| (m.colours[0][k] + m.colours[1][k]) / 2.0);
            let mut primitives = Vec::new();
            for (mut sheet, face, repeat_v, tangents) in sheets {
                let (repeat_u, width) = match face {
                    FinishFace::Wood(which) if organic_wood => {
                        wood::stretch_along(&mut sheet, m.metres, which, side)
                    }
                    _ => (m.metres, side),
                };
                // Local part-slot variation, with no extra images. All stands of
                // one part share its grain. Labels only name output nodes; adding
                // or changing a label must not change exported material/mesh data.
                // Compositions retain the source part slot for each grain.
                if matches!(face, FinishFace::Wood(_)) {
                    let seed = (d.material_slot(s.part) as u32)
                        .wrapping_mul(16_777_619)
                        .wrapping_add(2_166_136_261);
                    let shift = [
                        crate::noise::unit(crate::noise::hash(0, 0, seed)),
                        crate::noise::unit(crate::noise::hash(1, 0, seed)),
                    ];
                    for vertex in &mut sheet.vertices {
                        vertex.at[0] += shift[0];
                        vertex.at[1] += shift[1];
                    }
                }
                if sheet.indices.is_empty() {
                    continue;
                }
                // The shared picture writer and reader, as for stone. A repeat at
                // this physical size is generated once per type of cut.
                let first = *finish_faces
                    .entry((face, repeat_u.to_bits(), repeat_v.to_bits(), width))
                    .or_insert_with(|| {
                        if let FinishFace::Wood(which) = face {
                            let made = wood::finish_metric_rect(
                                which, 17, width, side, [repeat_u, repeat_v], organic_wood,
                            )
                            .expect("checked metric dimensions");
                            for l in [&made.colour, &made.lean, &made.grain] {
                                images.push(
                                    json!({"mimeType": "image/jpeg", "bufferView": f.picture_rect(made.size, l)}),
                                );
                            }
                        } else {
                            let made = match face {
                                FinishFace::Plaster => plaster::finish(17, side, m.metres),
                                FinishFace::Book(kind) => book_finish::finish(kind, 17, side, m.metres),
                                FinishFace::Wood(_) => unreachable!(),
                            }
                            .expect("checked dimensions");
                            for l in [&made.colour, &made.lean, &made.grain] {
                                images.push(
                                    json!({"mimeType": "image/jpeg", "bufferView": f.picture(side, l)}),
                                );
                            }
                        }
                        images.len() - 3
                    });
                let own = |l: &[Vec3]| -> Vec<Vec3> {
                    sheet
                        .vertices
                        .iter()
                        .map(|v| l[v.vertex as usize])
                        .collect()
                };
                let mut attributes = json!({
                    "POSITION": f.threes(&own(&places), true),
                    "NORMAL": f.threes(&own(&normals).iter().map(|n| n.normalize_or(Vec3::Y)).collect::<Vec<_>>(), false),
                    "COLOR_0": f.threes(&own(&tints).iter().map(|c| (*c / most).max(Vec3::ZERO)).collect::<Vec<_>>(), false),
                    "TEXCOORD_0": f.hold(sheet.vertices.iter().flat_map(|v| v.at.map(f32::to_le_bytes)), 34962, json!({"componentType": 5126, "count": sheet.vertices.len(), "type": "VEC2"})),
                });
                if let Some(tv) = &tangents {
                    attributes["TANGENT"] = json!(f.hold(
                        tv.iter().flat_map(|v| v.map(f32::to_le_bytes)),
                        34962,
                        json!({"componentType":5126,"count":tv.len(),"type":"VEC4"})
                    ));
                }
                let indices = f.hold(
                    sheet.indices.iter().map(|i| i.to_le_bytes()),
                    34963,
                    json!({"componentType": 5125, "count": sheet.indices.len(), "type": "SCALAR"}),
                );
                primitives.push(json!({"attributes": attributes, "indices": indices, "material": materials.len()}));
                let mut made = json!({
                    "pbrMetallicRoughness": {
                        "baseColorFactor": [(mean[0] * most).min(1.0), (mean[1] * most).min(1.0), (mean[2] * most).min(1.0), 1.0],
                        "baseColorTexture": {"index": first}, "metallicRoughnessTexture": {"index": first+2},
                        "roughnessFactor": m.roughness, "metallicFactor": 0.0,
                    },
                    "normalTexture": {"index": first+1}, "occlusionTexture": {"index": first+2},
                    "extras": {"kind": "solid", "surface": surface(m.surface.expect("checked finish")), "metres": repeat_u, "cut": match face { FinishFace::Wood(wood::Face::Along) => "along", FinishFace::Wood(wood::Face::Across) => "across", FinishFace::Plaster => "trowel", FinishFace::Book(_) => "binding-microfinish" }},
                });
                if tangents.is_some() {
                    made["extras"]["metric_chart"] = json!(true);
                }
                if repeat_u != m.metres {
                    made["extras"]["base_repeat_m"] = json!(m.metres);
                }
                if tangents.is_some() || repeat_u != repeat_v {
                    made["extras"]["metres_v"] = json!(repeat_v);
                }
                materials.push(made);
            }
            meshes.push(json!({"primitives": primitives}));
            nodes.extend(s.spots.iter().enumerate().map(|(i, p)| {
                let mut n = placed(p);
                n["mesh"] = json!(meshes.len() - 1);
                name(&mut n, i);
                n
            }));
            continue;
        }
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
        if m.kind == Kind::Sky {
            material["extras"]["lamp"] = json!(true);
        }
        if m.emission > 0.0 {
            let (c, k) = strength(mean);
            material["emissiveFactor"] = json!(c);
            material["extensions"] =
                json!({"KHR_materials_emissive_strength": {"emissiveStrength": k * m.emission}});
        }
        materials.push(material);
        nodes.extend(s.spots.iter().enumerate().map(|(i, p)| {
            let mut n = placed(p);
            n["mesh"] = json!(meshes.len() - 1);
            name(&mut n, i);
            n
        }));
    }
    for w in &d.waters {
        // A sheet, square after square: its structure is the squares, and
        // they are not redrawn here. Its relief is the world's own water:
        // the swell spectrum (`this_3d::swell`, 24 Gerstner modes at
        // finite-depth dispersion) read at the scale of a still cave lake —
        // a breath of wind, the lake's own depth — displacing the sheet and
        // tilting its normals together, as the ocean is drawn. The sine
        // ripple this replaces had one wavelength and no spectrum, and a
        // torch found one white nail on blue glass. The relief fades at
        // the shore, so the waterline the rock was cut for does not move.
        // Only a quarter of the vertical displacement reaches the sheet.
        // Its horizontal coordinates stay fixed to the surveyed shoreline.
        const FINE: usize = 8;
        let seed = w
            .squares
            .first()
            .map_or(1, |q| (q[0] * 131.0 + q[1] * 17.0) as i32 as u32 ^ 0x1A4E);
        let sea = this_3d::swell::Swell::new(6.0, 0.42, 0.95, seed)
            .expect("a cave lake is inside the swell's ranges");
        let wet: std::collections::HashSet<(i32, i32)> = w
            .squares
            .iter()
            .map(|q| (q[0].floor() as i32, q[1].floor() as i32))
            .collect();
        // How far from dry rock, near enough: the nearest square that is
        // not water, within two cells.
        let ashore = |x: f32, z: f32| {
            let (cx, cz) = (x.floor() as i32, z.floor() as i32);
            let mut near = 2.0f32;
            let (mut low, mut high) = (Vec2::ZERO, Vec2::ZERO);
            for j in cz - 2..=cz + 2 {
                for i in cx - 2..=cx + 2 {
                    if wet.contains(&(i, j)) {
                        continue;
                    }
                    let p = Vec2::new(x - i as f32, z - j as f32);
                    let delta = p - p.clamp(Vec2::ZERO, Vec2::ONE);
                    let distance = delta.length();
                    if distance < near {
                        near = distance;
                        low = delta;
                        high = delta;
                    } else if distance == near {
                        // At a tie, take the centred slope on each axis.
                        low = low.min(delta);
                        high = high.max(delta);
                    }
                }
            }
            const WIDTH: f32 = 0.8;
            let t = (near / WIDTH).clamp(0.0, 1.0);
            // In the derivative of smoothstep the factor t cancels the
            // distance denominator, including the zero slope at the bank.
            let gradient = (low + high) * (3.0 * (1.0 - t) / (WIDTH * WIDTH));
            (t * t * (3.0 - 2.0 * t), gradient)
        };
        let mut corners: Vec<Vec3> = Vec::new();
        let mut normals: Vec<Vec3> = Vec::new();
        let mut tris: Vec<u32> = Vec::new();
        for q in &w.squares {
            let base = corners.len() as u32;
            for j in 0..=FINE {
                for i in 0..=FINE {
                    let (x, z) = (q[0] + i as f32 / FINE as f32, q[1] + j as f32 / FINE as f32);
                    let (fade, bank) = ashore(x, z);
                    let at = DVec2::new(f64::from(x), f64::from(z));
                    let s = sea
                        .sample(at.x, at.y, 0.0)
                        .expect("a cave lake is inside the swell's ranges");
                    let rise = s.position[1] as f32;
                    corners.push(Vec3::new(x, w.height + fade * 0.25 * rise, z));
                    // The full Gerstner normal includes horizontal motion.
                    // Differentiate the vertical modes at time zero and
                    // the shore mask that multiplies their sum.
                    let slope = sea.waves().iter().fold(DVec2::ZERO, |sum, wave| {
                        let k = DVec2::new(wave.kx, wave.kz);
                        sum + k * (wave.amplitude * (k.dot(at) + wave.phase).cos())
                    });
                    let tilt = (slope.as_vec2() * fade + bank * rise) * 0.25;
                    normals.push(Vec3::new(-tilt.x, 1.0, -tilt.y).normalize());
                }
            }
            for j in 0..FINE as u32 {
                for i in 0..FINE as u32 {
                    let k = base + j * (FINE as u32 + 1) + i;
                    tris.extend([
                        k,
                        k + FINE as u32 + 1,
                        k + 1,
                        k + 1,
                        k + FINE as u32 + 1,
                        k + FINE as u32 + 2,
                    ]);
                }
            }
        }
        if corners.is_empty() {
            continue;
        }
        let attributes =
            json!({"POSITION": f.threes(&corners, true), "NORMAL": f.threes(&normals, false)});
        let indices = f.hold(
            tris.iter().map(|i| i.to_le_bytes()),
            34963,
            json!({"componentType": 5125, "count": tris.len(), "type": "SCALAR"}),
        );
        meshes.push(json!({"name": "water", "primitives": [{"attributes": attributes, "indices": indices, "material": materials.len()}]}));
        materials.push(json!({"name": "water", "alphaMode": "BLEND", "pbrMetallicRoughness": {"baseColorFactor": [0.004, 0.007, 0.007, 0.72], "roughnessFactor": 0.2, "metallicFactor": 0.0}, "extras": {"kind": "water"}}));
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
            json!({"type": "point", "color": c, "intensity": k, "range": l.reach, "extras": {"radius": l.radius}}),
        );
    }
    for b in &d.beams {
        let (c, k) = strength(b.colour);
        light(
            b.place,
            Quat::from_rotation_arc(Vec3::NEG_Z, b.toward.normalize()),
            json!({"type": "spot", "color": c, "intensity": k, "range": b.reach, "spot": {"outerConeAngle": b.edge.clamp(0.0, 1.0).acos()}, "extras": {"radius": b.radius}}),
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
    if !images.is_empty() {
        told["samplers"] = json!([{"wrapS": 10497, "wrapT": 10497}]);
        told["textures"] = (0..images.len())
            .map(|k| json!({"source": k, "sampler": 0}))
            .collect();
        told["images"] = json!(images);
    }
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
                    && (s.seen == Seen::Always
                        || std::mem::discriminant(&s.seen) == std::mem::discriminant(&kept))
            };
            let n: usize = d
                .stands
                .iter()
                .filter(near)
                .map(|s| {
                    // (A flame is told by its envelope, and drawn as a tongue.)
                    let own = &d.parts[s.part];
                    let flame = own.matter.kind == Kind::Flame;
                    let each = if flame {
                        tongue().triangles()
                    } else {
                        own.mesh.triangles()
                    };
                    each * s.spots.len()
                })
                .sum();
            let read = this_3d_clusters::glb::read(&write_with(&d, view, 64)).unwrap();
            assert_eq!(read.triangles.len(), n);
            assert!(
                read.normals.len() == read.positions.len()
                    && read.matters.iter().all(|m| m.left_out.is_empty())
            );
            // Its walls and its floors have a picture each, whoever reads the file; and what lamps tell the light of lights nothing twice.
            let dressed = read.matters.iter().filter(|m| m.picture.is_some());
            assert!(dressed.count() >= 2);
            // Keep the original quarry gate (two exact stone pictures). Wood may
            // now add images, but must not replace or alter these stone maps.
            let mut plain_wood = d.clone();
            for part in &mut plain_wood.parts {
                if part.matter.surface == Some(Surface::Wood) {
                    part.matter.surface = None;
                }
            }
            let old = this_3d_clusters::glb::read(&write_with(&plain_wood, view, 64)).unwrap();
            assert_eq!(old.pictures.len(), 2);
            assert!(old.pictures.iter().all(|p| read.pictures.contains(p)));
            assert!(
                read.matters
                    .iter()
                    .any(|m| m.name == "flame" && m.emissive[0] < -10.0)
            );
            // The floor of the lower room is where the document has it.
            assert!(
                read.positions
                    .iter()
                    .any(|p| (p[0] - 21.0).abs() < 4.0 && (p[1] + 1.44).abs() < 0.03)
            );
        }
    }
    #[test]
    fn water_normals_follow_the_exported_height_through_the_shore() {
        // A three-metre square with a corner missing. This gives straight
        // banks, a rounded inner bank and points equally near two shores.
        let mut d = Dressing::default();
        let squares = (0..3)
            .flat_map(|x| (0..3).map(move |z| [x as f32, z as f32]))
            .filter(|q| *q != [2.0, 2.0])
            .collect();
        d.waters.push(dress::Water {
            height: 1.5,
            squares,
        });
        let lake = this_3d_clusters::glb::read(&write_with(&d, View::Inside, 64)).unwrap();
        let sea = this_3d::swell::Swell::new(6.0, 0.42, 0.95, 0x1A4E).unwrap();
        let height = |x: f64, z: f64| {
            let corner = (2.0 - x).max(0.0).hypot((2.0 - z).max(0.0));
            let bank = x.min(z).min(3.0 - x).min(3.0 - z).min(corner);
            let t = (bank / 0.8).clamp(0.0, 1.0);
            1.5 + 0.25 * t * t * (3.0 - 2.0 * t) * sea.sample(x, z, 0.0).unwrap().position[1]
        };
        assert_eq!(lake.positions.len(), 8 * 9 * 9);
        assert_eq!(lake.normals.len(), lake.positions.len());
        for (&p, &n) in lake.positions.iter().zip(&lake.normals) {
            let [x, y, z] = p.map(f64::from);
            assert!((height(x, z) - y).abs() < 1e-6);
            let e = 1e-5;
            let dx = (height(x + e, z) - height(x - e, z)) / (2.0 * e);
            let dz = (height(x, z + e) - height(x, z - e)) / (2.0 * e);
            let expected = Vec3::new(-dx as f32, 1.0, -dz as f32).normalize();
            assert!(
                Vec3::from(n).distance(expected) < 1e-5,
                "{p:?}: {n:?} vs {expected}"
            );
        }
    }

    /// A cave: its lake, its flames, what grows, its lights, all of them told.
    #[test]
    fn what_a_file_cannot_draw_is_named() {
        let v = json!({"id": "g", "seed": 6, "rows": ["########", "#......#", "#......#", "#......#", "#......#", "########"], "levels": ["########", "#111111#", "#1~~~11#", "#1~~~11#", "#111111#", "########"]});
        let d = dress::cave::dress(&[Cave::read(&v).unwrap()], &[]);
        let file = write_with(&d, View::Inside, 64);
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

    #[test]
    fn wood_finish_flows_through_the_real_glb_and_cluster_reader() {
        let mut d = Dressing::default();
        let mut mesh = crate::shapes::Mesh::default();
        let cube = crate::shapes::cube();
        for (p, n) in cube.p.iter().zip(&cube.n) {
            mesh.vertex(*p * Vec3::new(0.2, 1.0, 0.3), *n, Vec3::ONE, 0.0);
        }
        mesh.indices = cube.f.into_iter().flatten().collect();
        let mut matter =
            dress::Matter::plain([0.3, 0.16, 0.07], [0.3, 0.16, 0.07]).of(Surface::Wood, 0.5);
        matter.roughness = 0.62;
        d.parts.push(dress::Part { mesh, matter });
        d.stands.push(dress::Stand {
            part: 0,
            spots: vec![
                Spot {
                    p: Vec3::ZERO,
                    turn: 0.0,
                    scale: Vec3::ONE,
                    tone: 0.0,
                },
                Spot {
                    p: Vec3::new(2.0, 0.0, 0.0),
                    turn: std::f32::consts::FRAC_PI_2,
                    scale: Vec3::ONE,
                    tone: 0.0,
                },
            ],
            shadow: true,
            range: [0.0, 100.0],
            seen: Seen::Always,
        });
        let labels = ["board".to_owned()];
        let file = write_labeled(&d, View::Inside, 128, &labels).unwrap();
        assert_eq!(file, write_labeled(&d, View::Inside, 128, &labels).unwrap());
        let long = u32::from_le_bytes(file[12..16].try_into().unwrap()) as usize;
        let json: Value = serde_json::from_slice(&file[20..20 + long]).unwrap();
        let mats = json["materials"].as_array().unwrap();
        assert_eq!(mats.len(), 2);
        for (m, cut) in mats.iter().zip(["along", "across"]) {
            assert_eq!(m["extras"]["surface"], "wood");
            assert_eq!(m["extras"]["cut"], cut);
            assert!(m["pbrMetallicRoughness"]["baseColorTexture"]["index"].is_number());
            assert!(m["pbrMetallicRoughness"]["metallicRoughnessTexture"]["index"].is_number());
            assert!(
                m["normalTexture"]["index"].is_number()
                    && m["occlusionTexture"]["index"].is_number()
            );
        }
        let read = this_3d_clusters::glb::read(&file).unwrap();
        assert_eq!(read.triangles.len(), 24);
        assert_eq!(read.pictures.len(), 2);
        assert!(read.matters.iter().all(|m| m.picture.is_some()
            && m.base_color == [0.3, 0.16, 0.07]
            && m.roughness == 0.62
            && m.metallic == 0.0
            && m.left_out.is_empty()));
        for picture in &read.pictures {
            assert_eq!(picture.size, [128, 128]);
            assert!(
                picture.color.len() == 128 * 128
                    && picture.bumps.len() == 128 * 128
                    && picture.grain.len() == 128 * 128
            );
            assert!(picture.bumps.iter().any(|p| p[0] != 128 || p[1] != 128));
        }
        assert!(read.uvs.iter().flatten().all(|v| v.is_finite()));
        // Rotating the board at node level doesn't change its local UVs; the
        // loaded positions move while geometry and repeat size stay the same.
        let mid = read.uvs.len() / 2;
        assert_eq!(&read.uvs[..mid], &read.uvs[mid..]);
        assert_ne!(&read.positions[..mid], &read.positions[mid..]);
        assert_eq!(d.triangles(), read.triangles.len());
        // Explicit organic rectangle keeps source shape and metric density.
        assert_eq!(
            file,
            write_labeled_with_material_profile(&d, View::Inside, 128, 128, false, &labels)
                .unwrap()
        );
        let organic = this_3d_clusters::glb::read(
            &write_labeled_with_material_profile(&d, View::Inside, 128, 128, true, &labels)
                .unwrap(),
        )
        .unwrap();
        assert_eq!(organic.positions, read.positions);
        assert_eq!(organic.normals, read.normals);
        assert_eq!(organic.triangles, read.triangles);
        assert_eq!(organic.materials, read.materials);
        assert_eq!(organic.matters, read.matters);
        assert_eq!(organic.tints, read.tints);
        assert_eq!(organic.pictures[0].size, [256, 128]);
        assert_eq!(organic.pictures[1], read.pictures[1]);
        assert_eq!(
            this_3d_clusters::pictures::Shelf::new(organic.pictures[0].size)
                .unwrap()
                .pages(),
            4
        );
        assert!(
            write_labeled_with_material_profile(&d, View::Inside, 128, 8192, false, &labels)
                .is_err()
        );
        assert!(
            write_labeled_with_material_profile(&d, View::Inside, 128, 63, false, &labels).is_err()
        );

        // Resolution control on shared source stone: fixed cut decisions, UV,
        // geometry and all nonstone map bytes. Only stone image data changes.
        let mut mixed = d.clone();
        let mut part = mixed.parts[0].clone();
        part.matter = part.matter.of(Surface::CutStone, 0.55);
        mixed.parts.push(part);
        let mut stand = mixed.stands[0].clone();
        stand.part = 1;
        for s in &mut stand.spots {
            s.p.z += 2.0;
        }
        mixed.stands.push(stand);
        let mixed_labels = ["board".to_owned(), "stone".to_owned()];
        let render = |stone_side| {
            this_3d_clusters::glb::read(
                &write_labeled_with_material_profile(
                    &mixed,
                    View::Inside,
                    64,
                    stone_side,
                    false,
                    &mixed_labels,
                )
                .unwrap(),
            )
            .unwrap()
        };
        let (a, b) = (render(64), render(128));
        assert_eq!(a.positions, b.positions);
        assert_eq!(a.normals, b.normals);
        assert_eq!(a.uvs, b.uvs);
        assert_eq!(a.tints, b.tints);
        assert_eq!(a.triangles, b.triangles);
        assert_eq!(a.materials, b.materials);
        assert_eq!(a.matters, b.matters);
        assert_eq!(&a.pictures[..2], &b.pictures[..2]);
        assert!(a.pictures.len() > 2);
        assert_eq!(a.pictures.len(), b.pictures.len());
        assert!(a.pictures[2..].iter().all(|p| p.size == [64, 64]));
        assert!(b.pictures[2..].iter().all(|p| p.size == [128, 128]));

        let other = this_3d_clusters::glb::read(
            &write_labeled(&d, View::Inside, 128, &["second-board".into()]).unwrap(),
        )
        .unwrap();
        assert_eq!(other.positions, read.positions);
        assert_eq!(other.triangles, read.triangles);
        assert_eq!(other.pictures, read.pictures);
        assert_eq!(other.uvs, read.uvs);
        d.parts.push(d.parts[0].clone());
        d.stands[0].part = 1;
        let other_part =
            this_3d_clusters::glb::read(&write_labeled(&d, View::Inside, 128, &labels).unwrap())
                .unwrap();
        assert_eq!(other_part.positions, read.positions);
        assert_eq!(other_part.triangles, read.triangles);
        assert_eq!(other_part.pictures, read.pictures);
        assert_ne!(other_part.uvs, read.uvs);
        d.parts[1].matter.metres = 0.0;
        assert!(write_labeled(&d, View::Inside, 128, &labels).is_err());
    }
    #[test]
    fn plaster_is_explicit_and_uses_the_same_loaded_geometry_and_metric_uv() {
        let mut d = Dressing::default();
        let mut mesh = crate::shapes::Mesh::default();
        let cube = crate::shapes::cube();
        for (p, n) in cube.p.iter().zip(&cube.n) {
            mesh.vertex(*p * Vec3::new(1.0, 2.0, 0.2), *n, Vec3::ONE, 0.0);
        }
        mesh.indices = cube.f.into_iter().flatten().collect();
        let plain = dress::Matter::plain([0.72, 0.68, 0.62], [0.72, 0.68, 0.62]);
        d.parts.push(dress::Part {
            mesh,
            matter: plain,
        });
        d.stands.push(dress::Stand {
            part: 0,
            spots: vec![Spot {
                p: Vec3::ZERO,
                turn: 0.0,
                scale: Vec3::ONE,
                tone: 0.0,
            }],
            shadow: true,
            range: [0.0, 100.0],
            seen: Seen::Always,
        });
        let labels = ["wall".to_owned()];
        let original = write_labeled(&d, View::Inside, 128, &labels).unwrap();
        let a = this_3d_clusters::glb::read(&original).unwrap();
        assert!(a.matters.iter().all(|m| m.picture.is_none()));
        d.parts[0].matter = plain.of(Surface::Plaster, 0.6);
        let bfile = write_labeled(&d, View::Inside, 128, &labels).unwrap();
        assert_eq!(
            bfile,
            write_labeled(&d, View::Inside, 128, &labels).unwrap()
        );
        let b = this_3d_clusters::glb::read(&bfile).unwrap();
        assert_eq!(a.triangles.len(), b.triangles.len());
        // Compare world-space triangle positions independent of seam-vertex splitting.
        for (x, y) in a.triangles.iter().zip(&b.triangles) {
            assert_eq!(
                x.map(|i| a.positions[i as usize]),
                y.map(|i| b.positions[i as usize])
            );
        }
        assert_eq!(b.pictures.len(), 1);
        assert!(b.matters.iter().all(|m| m.picture.is_some()
            && m.roughness == 0.9
            && m.metallic == 0.0
            && m.base_color == [0.72, 0.68, 0.62]));
        assert!(
            b.pictures[0]
                .bumps
                .iter()
                .any(|n| n[0] != 128 || n[1] != 128)
        );
        let long = u32::from_le_bytes(bfile[12..16].try_into().unwrap()) as usize;
        let json: Value = serde_json::from_slice(&bfile[20..20 + long]).unwrap();
        assert_eq!(json["materials"][0]["extras"]["surface"], "plaster");
        assert_eq!(json["materials"][0]["extras"]["cut"], "trowel");
        let uvs = cover(&d.parts[0].mesh, 0.6);
        for triangle in uvs.indices.as_chunks::<3>().0 {
            let points = triangle.map(|i| uvs.vertices[i as usize]);
            for i in 1..3 {
                let p = d.parts[0].mesh.place(points[i].vertex)
                    - d.parts[0].mesh.place(points[0].vertex);
                let ab =
                    glam::Vec2::from_array(points[i].at) - glam::Vec2::from_array(points[0].at);
                assert!((ab.length() * 0.6 - p.length()).abs() < 1e-5);
            }
        }
        d.parts[0].matter.metres = 0.0;
        assert!(write_labeled(&d, View::Inside, 128, &labels).is_err());
    }
    #[test]
    fn native_curved_charts_reach_real_picture_loader_and_tangents() {
        use crate::chair::{Brief, Design, parts};
        let brief = Brief {
            footprint_mm: [460, 450],
            height_mm: 900,
            seat_width_at_least_mm: 380,
            seat_depth_at_least_mm: 340,
            seat_height_mm: [420, 460],
            support_mm: [100, 100],
            seed: 17,
        };
        let design = Design::solve(brief).unwrap();
        let pieces = parts(&design, brief).unwrap();
        let mut d = Dressing::default();
        for p in pieces.into_iter().filter(|p| {
            p.name == "seat-shell"
                || p.name == "continuous-rear-bentwood-frame"
                || p.name == "molded-back"
        }) {
            let k = d.parts.len();
            assert!(p.mesh.material_chart.is_some());
            d.parts.push(dress::Part {
                mesh: p.mesh,
                matter: dress::Matter::plain([0.3, 0.16, 0.07], [0.3, 0.16, 0.07])
                    .of(Surface::Wood, 0.6),
            });
            d.stands.push(dress::Stand {
                part: k,
                spots: vec![Spot {
                    p: Vec3::ZERO,
                    turn: 0.0,
                    scale: Vec3::ONE,
                    tone: 0.0,
                }],
                shadow: true,
                range: [0.0, 100.0],
                seen: Seen::Always,
            });
        }
        assert_eq!(d.parts.len(), 3);
        let labels = ["seat".into(), "frame".into(), "back".into()];
        let file = write_labeled(&d, View::Inside, 128, &labels).unwrap();
        let len = u32::from_le_bytes(file[12..16].try_into().unwrap()) as usize;
        let json: Value = serde_json::from_slice(&file[20..20 + len]).unwrap();
        assert!(
            json["materials"]
                .as_array()
                .unwrap()
                .iter()
                .all(|m| m["extras"]["metric_chart"] == true)
        );
        assert!(
            json["materials"]
                .as_array()
                .unwrap()
                .iter()
                .any(|m| m["extras"]["metres_v"].as_f64().unwrap() < 0.2)
        );
        for mesh in json["meshes"].as_array().unwrap() {
            for primitive in mesh["primitives"].as_array().unwrap() {
                assert!(
                    primitive["attributes"]["TANGENT"].is_number()
                        && primitive["attributes"]["TEXCOORD_0"].is_number()
                );
            }
        }
        let read = this_3d_clusters::glb::read(&file).unwrap();
        assert_eq!(read.triangles.len(), d.triangles());
        assert_eq!(read.tangents.len(), read.positions.len());
        for (t, n) in read.tangents.iter().zip(&read.normals) {
            let t = Vec3::from_array(*t);
            let n = Vec3::from_array(*n);
            assert!((t.length() - 1.0).abs() < 2e-5);
            assert!(t.dot(n).abs() < 2e-4);
        }
        // Compare all geometric triangles to the source with no dependence
        // on UV seam vertex splits or grouping by wood cut/period.
        let key = |points: [[f32; 3]; 3]| {
            let mut k = points.map(|v| v.map(|x| if x == 0.0 { 0 } else { x.to_bits() }));
            k.sort_unstable();
            k
        };
        let mut expected = Vec::new();
        for p in &d.parts {
            for t in p.mesh.indices.as_chunks::<3>().0 {
                expected.push(key(t.map(|i| p.mesh.place(i).to_array())));
            }
        }
        let mut actual: Vec<_> = read
            .triangles
            .iter()
            .map(|t| key(t.map(|i| read.positions[i as usize])))
            .collect();
        expected.sort_unstable();
        actual.sort_unstable();
        assert_eq!(expected, actual);
        let mut invalid = d.clone();
        invalid.parts[0].mesh.material_chart.as_mut().unwrap()[0].uv_m = [[0.0, 0.0]; 3];
        assert!(write_labeled(&invalid, View::Inside, 128, &labels).is_err());
        let mut stretched = d.clone();
        for uv in &mut stretched.parts[0].mesh.material_chart.as_mut().unwrap()[0].uv_m {
            uv[0] *= 0.001;
        }
        assert!(write_labeled(&stretched, View::Inside, 128, &labels).is_err());
        d.stands[0].spots[0].scale = Vec3::new(1.0, 1.2, 1.0);
        assert!(write_labeled(&d, View::Inside, 128, &labels).is_err());
    }
}
