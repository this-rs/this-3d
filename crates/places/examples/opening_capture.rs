//! Export two rigid snapshots of a genuinely measured storefront door.
//! No camera-specific approximation, no collider or animated runtime claim.
//! cargo run --locked -p this-3d-places --example opening_capture -- out PARCEL LEVEL BAY divided
use serde_json::json;
use std::{collections::BTreeMap, f64::consts::FRAC_PI_2, path::Path};
use this_3d_places::{
    dress::{Matter, Surface},
    interior::{Face, Finish},
    opening::{Brief, TimberStyle, generate, world_pivots_m},
    parcel_plan::{ParcelFinishes, ParcelInteriorPlan},
};
fn main() -> Result<(), String> {
    let args: Vec<_> = std::env::args().skip(1).collect();
    let [directory, parcel, level, bay, style] = args.as_slice() else {
        return Err("opening_capture out PARCEL LEVEL BAY divided|tall".into());
    };
    let level: u32 = level.parse().map_err(|_| "invalid source floor key")?;
    let style = match style.as_str() {
        "divided" => TimberStyle::Divided,
        "tall" => TimberStyle::Tall,
        _ => return Err("unknown explicit timber style".into()),
    };
    let fixture: serde_json::Value =
        serde_json::from_str(include_str!("../tests/fixtures/waterfront-parcels.json"))
            .map_err(|e| e.to_string())?;
    let raw = fixture["parcels"]
        .as_array()
        .ok_or("missing source parcels")?
        .iter()
        .find(|p| p["parcel_id"].as_str() == Some(parcel.as_str()))
        .ok_or("unknown source parcel")?;
    let plan = ParcelInteriorPlan::read(raw)?;
    let brief = Brief::from_frontage(raw, &plan, level, bay, style)?;
    let door = generate(brief).map_err(|e| format!("{e:?}"))?;
    let stone = Matter::plain([0.35, 0.312, 0.262], [0.35, 0.312, 0.262])
        .of(Surface::CutStone, 1.5)
        .from(1);
    let plaster = Matter::plain([0.72, 0.68, 0.62], [0.72, 0.68, 0.62]);
    let wood = Matter::plain([0.35, 0.19, 0.09], [0.35, 0.19, 0.09]).of(Surface::Wood, 0.6);
    let finishes = ParcelFinishes {
        slab: wood,
        top_ceiling: plaster,
        corners: stone,
        walls: [
            Finish::Masonry {
                matter: stone,
                face: Face::PosZ,
                seed: 42,
            },
            Finish::Plain(plaster),
            Finish::Plain(plaster),
            Finish::Plain(plaster),
        ],
        fixtures: BTreeMap::new(),
    };
    let shell = plan.shell(level, &finishes)?.compile()?;
    let out = Path::new(directory);
    std::fs::create_dir_all(out).map_err(|e| e.to_string())?;
    for (name, angles) in [("closed.glb", [0.; 2]), ("open.glb", [FRAC_PI_2; 2])] {
        let bytes = door.geometry().snapshot_glb(&shell, angles, 256)?;
        let decoded = this_3d_clusters::glb::read(&bytes)?;
        if decoded.triangles.len() != shell.dressing.triangles() + door.evidence().triangles {
            return Err("native snapshot triangle count disagrees with source".into());
        }
        std::fs::write(out.join(name), bytes).map_err(|e| e.to_string())?;
    }
    let evidence = door.evidence();
    let receipt = json!({
        "edition":"native-articulated-opening/1","source_commit":fixture["source_commit"],
        "parcel":parcel,"level":level,"source_aperture":bay,"aperture_id":door.brief().aperture_id(),
        "style":format!("{style:?}"),"identities":door.geometry().part_ids().collect::<Vec<_>>(),
        "pivots_m":door.geometry().pivots_m(),"world_pivots_m":world_pivots_m(&door)?,
        "parts":evidence.parts,"triangles":evidence.triangles,"shell_triangles":shell.dressing.triangles(),
        "closed_largest_gap_m":evidence.closed_largest_gap_m,"open_clear_width_m":evidence.open_clear_width_m,
        "open_clear_height_m":evidence.open_clear_height_m,"opposing_sweep_gap_m":evidence.opposing_sweep_gap_m,
        "entry_reserve_m":evidence.entry_reserve_m,"sweep_intervals":evidence.sweep_intervals,
        "scope":"Actual native closed PBR solids and measured rigid snapshots; continuous conservative clearance bounds. No actuator, hinge stress, runtime capsule, lighting or GPU proof."
    });
    let bytes = serde_json::to_vec_pretty(&receipt).map_err(|e| e.to_string())?;
    std::fs::write(out.join("opening-receipt.json"), bytes).map_err(|e| e.to_string())?;
    println!(
        "{} door triangles + {} shell triangles",
        evidence.triangles,
        shell.dressing.triangles()
    );
    Ok(())
}
