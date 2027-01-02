//! #454, adapted to the current native compiler. No extra scene or GLB writer.
//! Set THIS_3D_WATERFRONT_WEB to the absolute path of the live source's web/
//! to run the independent chart, GLB byte and receipt mutation checks as well.
use serde_json::{Value, json};
use std::collections::{BTreeMap, BTreeSet};
use std::io::Write;
use std::process::{Command, Stdio};
use this_3d_places::{
    dress::{Lamp, Matter, Surface},
    furnish::{Layout, Program},
    interior::{Face, Finish},
    parcel_plan::{ApertureKind, ParcelFinishes, ParcelInteriorPlan},
};

fn palette() -> ParcelFinishes {
    let plain = Matter::plain([0.6; 3], [0.6; 3]);
    let stone = Matter::plain([0.4; 3], [0.4; 3])
        .of(Surface::CutStone, 1.5)
        .from(1);
    let wood = Matter::plain([0.35, 0.19, 0.09], [0.35, 0.19, 0.09]).of(Surface::Wood, 0.6);
    ParcelFinishes {
        slab: wood,
        top_ceiling: plain,
        corners: stone,
        walls: [
            Finish::Masonry {
                matter: stone,
                face: Face::PosZ,
                seed: 42,
            },
            Finish::Plain(plain),
            Finish::Plain(plain),
            Finish::Plain(plain),
        ],
        fixtures: ["tabletop", "frame", "seat", "worktop", "cabinet"]
            .into_iter()
            .map(|k| (k.into(), Finish::Plain(wood)))
            .collect::<BTreeMap<_, _>>(),
    }
}

#[test]
fn actual_source_cafe_assets_preserve_ids_collision_cells_and_native_materials() {
    let fixture: Value =
        serde_json::from_str(include_str!("fixtures/waterfront-parcels.json")).unwrap();
    let cafes: Vec<_> = fixture["parcels"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|v| {
            v["source"]["frontage"]["openings"]
                .as_array()
                .unwrap()
                .iter()
                .any(|a| a["cafe"] == true)
        })
        .collect();
    assert_eq!(cafes.len(), 2);
    let finishes = palette();
    for item in cafes {
        let source = ParcelInteriorPlan::read(item).unwrap();
        let layout = Layout::generate(
            &source,
            Program::from_frontage(&source, &item["source"]).unwrap(),
        )
        .unwrap();
        let mut fitted = item.clone();
        let level = fitted["levels"]
            .as_array_mut()
            .unwrap()
            .iter_mut()
            .find(|l| l["key"] == layout.level)
            .unwrap();
        level["fixtures"] = layout.fixture_json();
        let plan = ParcelInteriorPlan::read(&fitted).unwrap();
        let mut levels = Vec::new();
        let mut glbs = Vec::new();
        let mut ids = BTreeSet::new();
        for l in plan.levels() {
            let mut shell = plan.shell(l.key, &finishes).unwrap();
            shell.lamps.push(Lamp {
                place: glam::Vec3::new(1.0, 2.0, 1.0),
                colour: [2.0; 3],
                radius: 0.1,
                reach: 10.0,
                room: None,
            });
            let c = shell.compile().unwrap();
            let glb = c.glb(128).unwrap();
            let decoded = this_3d_clusters::glb::read(&glb).unwrap();
            assert_eq!(decoded.triangles.len(), c.dressing.triangles());
            assert!(decoded.pictures.len() >= 2);
            let len = u32::from_le_bytes(glb[12..16].try_into().unwrap()) as usize;
            let doc: Value = serde_json::from_slice(&glb[20..20 + len]).unwrap();
            let nodes: Vec<_> = doc["nodes"]
                .as_array()
                .unwrap()
                .iter()
                .enumerate()
                .filter(|(_, n)| n["mesh"].is_number())
                .collect();
            assert_eq!(nodes.len(), c.envelopes.len());
            assert_eq!(c.ids.len(), c.envelopes.len());
            let mut solids = Vec::new();
            for (i, ((node, n), (object, bounds))) in nodes.iter().zip(&c.envelopes).enumerate() {
                let min = bounds.min();
                let max = bounds.max();
                let id = format!(
                    "{object}/solid/{}/{}/{}/{}/{}/{}",
                    min[0], min[1], min[2], max[0], max[1], max[2]
                );
                assert!(ids.insert(id.clone()));
                assert_eq!(n["extras"]["placeObject"], object.as_str());
                assert_eq!(&c.ids[i], object);
                let [spot] = c.dressing.stands[i].spots.as_slice() else {
                    panic!("expected exactly one native placement per solid");
                };
                let pos = n["translation"].as_array().unwrap();
                assert_eq!(pos.len(), 3);
                for (a, b) in pos.iter().zip(spot.p.to_array()) {
                    assert!((a.as_f64().unwrap() - f64::from(b)).abs() <= 1e-6);
                }
                solids.push(
                    json!({"solid_id":id,"object_id":object,"node":node,"min_mm":min,"max_mm":max}),
                );
            }
            let apertures: Vec<_> = l
                .apertures
                .iter()
                .map(|a| {
                    json!({
                        "id":plan.aperture_id(l.key,&a.source_id).unwrap(),"source_id":a.source_id,
                        "kind":if a.kind==ApertureKind::Door{"door"}else{"window"},
                        "along_mm":a.along_mm,"y_mm":a.y_mm
                    })
                })
                .collect();
            levels.push(json!({
                "key":l.key,"room_id":plan.room_id(l.key).unwrap(),"elevation_mm":l.elevation_mm,
                "clear_height_mm":l.clear_height_mm,"apertures":apertures,"solids":solids,
                "threshold":"unqualified","upper_access":"unqualified","native_glb_bytes":glb.len(),
                "lamp_count":c.dressing.lamps.len(),"beam_count":c.dressing.beams.len()
            }));
            glbs.push(glb);
        }
        // Keep the receipt private to this test. The live consumer independently
        // regenerates the source chart and compares against the original GLB bytes.
        if let Some(web) = std::env::var_os("THIS_3D_WATERFRONT_WEB") {
            let o = plan.frame().chart_m(0, 0);
            let x = plan.frame().chart_m(1000, 0);
            let z = plan.frame().chart_m(0, 1000);
            let receipt = json!({
                "edition":"parcel-asset/1","parcel_id":plan.id(),"size_mm":plan.size_mm(),"wall_mm":plan.wall_mm(),
                "frame":{"origin_m":o,"x":[x[0]-o[0],x[1]-o[1]],"z":[z[0]-o[0],z[1]-o[1]]},
                "levels":levels,"provenance":"this-3d-places/measured-compile"
            });
            let mut child = Command::new("node")
                .arg("tests/fixtures/parcel-source-live.mjs")
                .arg(web)
                .arg("--native")
                .stdin(Stdio::piped())
                .spawn()
                .unwrap();
            let mut input = child.stdin.take().unwrap();
            writeln!(input, "{}", json!({"plan":fitted,"receipt":receipt})).unwrap();
            for glb in glbs {
                input.write_all(&glb).unwrap();
            }
            drop(input);
            assert!(child.wait().unwrap().success());
        }
    }
}
