//! Produce a native consumer witness from an accepted parcel.
//! cargo run --locked -p this-3d-places --example parcel_asset -- /absolute/out '<parcel_id>'
//! The same plan drives every GLB and collision receipt. Consumer remains inactive.
use glam::Vec3;
use serde_json::Value;
use this_3d_places::{
    dress::{Beam, Lamp, Matter, Surface},
    furnish::{Layout, Program},
    interior::{Face, Finish},
    parcel_asset::ParcelAsset,
    parcel_plan::{ParcelFinishes, ParcelInteriorPlan},
};
fn main() -> Result<(), String> {
    let args: Vec<_> = std::env::args().skip(1).collect();
    let [to, id] = args.as_slice() else {
        return Err("parcel_asset directory parcel_id".into());
    };
    let raw: Value =
        serde_json::from_str(include_str!("../tests/fixtures/waterfront-parcels.json"))
            .map_err(|e| e.to_string())?;
    let item = raw["parcels"]
        .as_array()
        .unwrap()
        .iter()
        .find(|v| v["parcel_id"] == *id)
        .ok_or("unknown source parcel")?;
    let source = ParcelInteriorPlan::read(item)?;
    let layout = Layout::generate(&source, Program::from_frontage(&source, &item["source"])?)?;
    let mut fitted = item.clone();
    fitted["levels"]
        .as_array_mut()
        .unwrap()
        .iter_mut()
        .find(|l| l["key"] == layout.level)
        .ok_or("missing source programme level")?["fixtures"] = layout.fixture_json();
    let plan = ParcelInteriorPlan::read(&fitted)?;
    let plain = Matter::plain([0.72, 0.68, 0.62], [0.72, 0.68, 0.62]);
    let stone = Matter::plain([0.35, 0.312, 0.262], [0.35, 0.312, 0.262])
        .of(Surface::CutStone, 1.5)
        .from(1);
    let wood = Matter::plain([0.35, 0.19, 0.09], [0.35, 0.19, 0.09]).of(Surface::Wood, 0.6);
    let palette = ParcelFinishes {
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
        fixtures: [
            ("tabletop", [0.46, 0.28, 0.13], 0.44),
            ("frame", [0.19, 0.10, 0.045], 0.56),
            ("seat", [0.34, 0.19, 0.08], 0.51),
            ("worktop", [0.29, 0.16, 0.07], 0.39),
            ("cabinet", [0.24, 0.125, 0.065], 0.60),
        ]
        .into_iter()
        .map(|(slot, colour, roughness)| {
            let mut m = Matter::plain(colour, colour).of(Surface::Wood, 0.6);
            m.roughness = roughness;
            (slot.into(), Finish::Plain(m))
        })
        .collect(),
    };
    let [w, d] = plan.size_mm().map(|n| n as f32 * 0.001);
    let asset = ParcelAsset::from_plan_with_lighting(&plan, &palette, 2048, |key| {
        let level = plan.levels().iter().find(|l| l.key == key).unwrap();
        (
            vec![Lamp {
                place: Vec3::new(w * 0.5, level.clear_height_mm as f32 * 0.001 - 0.2, d * 0.6),
                colour: [3.5, 2.9, 2.2],
                radius: 0.12,
                reach: 12.,
                room: None,
            }],
            level
                .apertures
                .first()
                .map(|opening| Beam {
                    place: Vec3::new(
                        (opening.along_mm[0] + opening.along_mm[1]) as f32 * 0.0005,
                        (opening.y_mm[0] + opening.y_mm[1]) as f32 * 0.0005,
                        -0.4,
                    ),
                    toward: Vec3::new(0., -0.25, 1.).normalize(),
                    colour: [2.1, 2.6, 3.5],
                    reach: 14.,
                    edge: 0.88,
                    radius: 0.35,
                })
                .into_iter()
                .collect(),
        )
    })?;
    std::fs::create_dir_all(to).map_err(|e| e.to_string())?;
    let write = |name: &str, data: &[u8]| {
        std::fs::write(format!("{to}/{name}"), data).map_err(|e| e.to_string())
    };
    write("receipt.json", asset.receipt.to_string().as_bytes())?;
    write("plan.json", fitted.to_string().as_bytes())?;
    for l in asset.levels {
        write(&format!("level-{}.glb", l.key), &l.glb)?;
    }
    Ok(())
}
