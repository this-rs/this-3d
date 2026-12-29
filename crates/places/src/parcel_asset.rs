//! Engine-authored receipt. Native visual nodes and conservative collision
//! cells come from the same compiled level. Not authority to lower asset gates.
use crate::interior::Compiled;
use crate::parcel_plan::{ApertureKind, ParcelFinishes, ParcelInteriorPlan};
use serde_json::{Value, json};
use std::collections::BTreeSet;

pub const EDITION: &str = "parcel-asset/1";
pub struct LevelAsset {
    pub key: u32,
    pub glb: Vec<u8>,
    pub receipt: Value,
}
pub struct ParcelAsset {
    pub receipt: Value,
    pub levels: Vec<LevelAsset>,
}

fn solid_id(object: &str, min: [i32; 3], max: [i32; 3]) -> String {
    format!(
        "{object}/solid/{}/{}/{}/{}/{}/{}",
        min[0], min[1], min[2], max[0], max[1], max[2]
    )
}
fn node_manifest(c: &Compiled, glb: &[u8]) -> Result<Vec<Value>, String> {
    let len = u32::from_le_bytes(
        glb.get(12..16)
            .ok_or("short GLB header")?
            .try_into()
            .map_err(|_| "invalid GLB")?,
    ) as usize;
    let doc: Value = serde_json::from_slice(glb.get(20..20 + len).ok_or("short GLB JSON")?)
        .map_err(|e| e.to_string())?;
    let nodes = doc["nodes"].as_array().ok_or("missing native nodes")?;
    let native: Vec<_> = nodes
        .iter()
        .enumerate()
        .filter(|(_, n)| n["mesh"].is_number())
        .collect();
    if native.len() != c.envelopes.len() || c.ids.len() != c.envelopes.len() {
        return Err("mesh and measured solids count differ".into());
    }
    let mut ids = BTreeSet::new();
    native.iter().zip(&c.envelopes).enumerate().map(|(i,((node,n),(object,b)))|{
        let id=solid_id(object,b.min(),b.max());
        if n["extras"]["placeObject"].as_str()!=Some(object.as_str())||c.ids[i].as_str()!=object.as_str()||!ids.insert(id.clone()){
            return Err("unmatched or duplicate measured geometry node".into());
        }
        let stand=&c.dressing.stands[i];
        if stand.spots.len()!=1{return Err("expected one native placement per solid".into());}
        let p=stand.spots[0].p.to_array();
        let authored=n["translation"].as_array().ok_or("missing native placement")?;
        if authored.len()!=3||authored.iter().zip(p).any(|(a,b)|a.as_f64().is_none_or(|a|(a-f64::from(b)).abs()>1e-6)){
            return Err("render placement differs from physical solid".into());
        }
        Ok(json!({"solid_id":id,"object_id":object,"node":node,"min_mm":b.min(),"max_mm":b.max()}))
    }).collect()
}
impl ParcelAsset {
    pub fn from_plan(
        plan: &ParcelInteriorPlan,
        finishes: &ParcelFinishes,
        picture_side: usize,
    ) -> Result<Self, String> {
        Self::from_plan_with_lighting(plan, finishes, picture_side, |_| (vec![], vec![]))
    }
    /// Explicit lighting stays in the same native asset. No fake thresholds or
    /// stair apertures; until separately qualified access remains unqualified.
    pub fn from_plan_with_lighting(
        plan: &ParcelInteriorPlan,
        finishes: &ParcelFinishes,
        picture_side: usize,
        light: impl Fn(u32) -> (Vec<crate::dress::Lamp>, Vec<crate::dress::Beam>),
    ) -> Result<Self, String> {
        let mut levels = vec![];
        for l in plan.levels() {
            let mut shell = plan.shell(l.key, finishes)?;
            (shell.lamps, shell.beams) = light(l.key);
            let c = shell.compile()?;
            let glb = c.glb(picture_side)?;
            let solids = node_manifest(&c, &glb)?;
            let apertures = l
                .apertures
                .iter()
                .map(|a| {
                    Ok(json!({
                        "id":plan.aperture_id(l.key,&a.source_id)?,"source_id":a.source_id,
                        "kind":if a.kind==ApertureKind::Door{"door"}else{"window"},
                        "along_mm":a.along_mm,"y_mm":a.y_mm
                    }))
                })
                .collect::<Result<Vec<_>, String>>()?;
            let receipt = json!({"key":l.key,"room_id":plan.room_id(l.key)?,"elevation_mm":l.elevation_mm,
                "clear_height_mm":l.clear_height_mm,"apertures":apertures,"solids":solids,
                "threshold":"unqualified","upper_access":"unqualified","native_glb_bytes":glb.len(),
                "lamp_count":c.dressing.lamps.len(),"beam_count":c.dressing.beams.len()});
            levels.push(LevelAsset {
                key: l.key,
                glb,
                receipt,
            });
        }
        let o = plan.frame().chart_m(0, 0);
        let x = plan.frame().chart_m(1000, 0);
        let z = plan.frame().chart_m(0, 1000);
        let receipt = json!({"edition":EDITION,"parcel_id":plan.id(),"size_mm":plan.size_mm(),"wall_mm":plan.wall_mm(),
            "frame":{"origin_m":o,"x":[x[0]-o[0],x[1]-o[1]],"z":[z[0]-o[0],z[1]-o[1]]},
            "levels":levels.iter().map(|l|&l.receipt).collect::<Vec<_>>(),
            "provenance":"this-3d-places/measured-compile"});
        Ok(Self { receipt, levels })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{
        dress::{Matter, Surface},
        furnish::{Layout, Program},
        interior::{Face, Finish},
    };
    use std::collections::BTreeMap;

    #[test]
    fn actual_source_cafe_assets_preserve_ids_collision_cells_and_native_materials() {
        let f: Value =
            serde_json::from_str(include_str!("../tests/fixtures/waterfront-parcels.json"))
                .unwrap();
        let cafes = f["parcels"].as_array().unwrap().iter().filter(|v| {
            v["source"]["frontage"]["openings"]
                .as_array()
                .unwrap()
                .iter()
                .any(|a| a["cafe"] == true)
        });
        let m = Matter::plain([0.6; 3], [0.6; 3]);
        let stone = Matter::plain([0.4; 3], [0.4; 3])
            .of(Surface::CutStone, 1.5)
            .from(1);
        let wood = Matter::plain([0.35, 0.19, 0.09], [0.35, 0.19, 0.09]).of(Surface::Wood, 0.6);
        let finishes = ParcelFinishes {
            slab: wood,
            top_ceiling: m,
            corners: stone,
            walls: [
                Finish::Masonry {
                    matter: stone,
                    face: Face::PosZ,
                    seed: 42,
                },
                Finish::Plain(m),
                Finish::Plain(m),
                Finish::Plain(m),
            ],
            fixtures: ["tabletop", "frame", "seat", "worktop", "cabinet"]
                .into_iter()
                .map(|k| (k.into(), Finish::Plain(wood)))
                .collect::<BTreeMap<_, _>>(),
        };
        for item in cafes {
            let plan = ParcelInteriorPlan::read(item).unwrap();
            let layout = Layout::generate(
                &plan,
                Program::from_frontage(&plan, &item["source"]).unwrap(),
            )
            .unwrap();
            let mut item = item.clone();
            item["levels"][0]["fixtures"] = layout.fixture_json();
            let plan = ParcelInteriorPlan::read(&item).unwrap();
            let bundle = ParcelAsset::from_plan_with_lighting(&plan, &finishes, 128, |_| {
                (
                    vec![crate::dress::Lamp {
                        place: glam::Vec3::new(1.0, 2.0, 1.0),
                        colour: [2.0; 3],
                        radius: 0.1,
                        reach: 10.0,
                        room: None,
                    }],
                    vec![],
                )
            })
            .unwrap();
            assert_eq!(bundle.receipt["parcel_id"], plan.id());
            assert_eq!(bundle.levels.len(), plan.levels().len());
            for a in &bundle.levels {
                let c = plan.shell(a.key, &finishes).unwrap().compile().unwrap();
                assert_eq!(
                    a.receipt["solids"].as_array().unwrap().len(),
                    c.envelopes.len()
                );
                assert_eq!(a.receipt["lamp_count"], 1);
                let decoded = this_3d_clusters::glb::read(&a.glb).unwrap();
                assert_eq!(decoded.triangles.len(), c.dressing.triangles());
                assert!(decoded.pictures.len() >= 2);
                for (s, (id, b)) in a.receipt["solids"]
                    .as_array()
                    .unwrap()
                    .iter()
                    .zip(&c.envelopes)
                {
                    assert_eq!(s["object_id"], id.as_str());
                    assert_eq!(s["min_mm"], json!(b.min()));
                    assert_eq!(s["max_mm"], json!(b.max()));
                }
            }
        }
    }
}
