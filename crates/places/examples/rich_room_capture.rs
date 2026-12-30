//! Joint source programme design, actual native source GLB and shared CLUS/PICS cook.
use glam::{
    Vec3,
    camera::rh::{proj::directx::perspective_infinite_reverse, view::look_at_mat4},
};
use serde_json::{Value, json};
use this_3d_clusters::{CLUSTER, Options, cook, glb as read, pictures};
use this_3d_generation::Budget;
use this_3d_places::{
    furnish::{
        LayoutBrief, Program,
        rich::{FinishStyle, RichBrief, generate},
    },
    parcel_plan::ParcelInteriorPlan,
};
fn main() -> Result<(), String> {
    let args: Vec<_> = std::env::args().skip(1).collect();
    let [
        to,
        parcel_id,
        programme,
        style,
        min_groups,
        min_aisle,
        min_storage,
        min_lamps,
    ] = args.as_slice()
    else {
        return Err("rich_room_capture folder parcel_id cafe|dining-work warm|pale groups aisle_mm storage lights".into());
    };
    let read_i = |s: &String| s.parse::<i32>().map_err(|e| e.to_string());
    let programme = match programme.as_str() {
        "cafe" => Program::Cafe,
        "dining-work" => Program::DiningWork,
        _ => return Err("unknown programme".into()),
    };
    let style = match style.as_str() {
        "warm" => FinishStyle::WarmTimber,
        "pale" => FinishStyle::PaleTimber,
        _ => return Err("unknown finish".into()),
    };
    let fixture: Value =
        serde_json::from_str(include_str!("../tests/fixtures/waterfront-parcels.json"))
            .map_err(|e| e.to_string())?;
    let item = fixture["parcels"]
        .as_array()
        .ok_or("source parcels")?
        .iter()
        .find(|p| p["parcel_id"] == *parcel_id)
        .ok_or("unknown source parcel")?;
    let plan = ParcelInteriorPlan::read(item)?;
    let brief = RichBrief {
        layout: LayoutBrief {
            program: programme,
            min_groups: read_i(min_groups)?,
            min_aisle_mm: read_i(min_aisle)?,
            preferred_lane_start_mm: None,
        },
        min_storage: read_i(min_storage)?,
        min_lights: read_i(min_lamps)?,
        min_knee_clear_mm: 640,
    };
    let room = generate(
        item,
        brief,
        style,
        9,
        Budget {
            conflicts: 60000,
            decisions: 100000,
            propagations: 10000000,
            steps: 20000000,
        },
        512,
    )?;
    let surface = read::read(&room.open_glb)?;
    let cooked = cook(
        &surface.source(),
        Options {
            step: 0.00005,
            threads: 2,
            ..Default::default()
        },
    )
    .map_err(|e| e.to_string())?;
    let clusters = cooked
        .words
        .get(cooked.parts().clusters)
        .ok_or("native cluster range")?;
    if clusters.len() % CLUSTER != 0 {
        return Err("incomplete native cluster record".into());
    }
    let finest = clusters
        .as_chunks::<CLUSTER>()
        .0
        .iter()
        .filter(|c| ((c[14] >> 16) & 31) == 0)
        .map(|c| ((c[12] & 127) + 1) as usize)
        .sum::<usize>();
    if finest != surface.triangles.len() || cooked.words[13] as usize != surface.triangles.len() {
        return Err(format!(
            "native cooker lost actual admitted finest surface: {finest} vs {}",
            surface.triangles.len()
        ));
    }
    std::fs::create_dir_all(to).map_err(|e| e.to_string())?;
    let write = |name: &str, data: &[u8]| {
        std::fs::write(format!("{to}/{name}"), data).map_err(|e| e.to_string())
    };
    write("place.glb", &room.open_glb)?;
    write("place.clus", &cooked.bytes())?;
    write(
        "source.json",
        serde_json::to_string_pretty(item)
            .map_err(|e| e.to_string())?
            .as_bytes(),
    )?;
    let mut receipt = room.receipt.clone();
    receipt["native_glb_triangles"] = json!(surface.triangles.len());
    receipt["source_materials"] = json!(surface.matters.len());
    receipt["native_clus_finest_triangles"] = json!(finest);
    receipt["native_clus_step_m"] = json!(f32::from_bits(cooked.words[8]));
    receipt["native_picture_side"] = json!(512);
    write(
        "furnishing.json",
        serde_json::to_string_pretty(&receipt)
            .map_err(|e| e.to_string())?
            .as_bytes(),
    )?;
    pictures::cut(
        &surface.pictures,
        pictures::Options::default(),
        &mut std::io::BufWriter::new(
            std::fs::File::create(format!("{to}/place.pics")).map_err(|e| e.to_string())?,
        ),
    )
    .map_err(|e| e.to_string())?;
    let [w, d] = plan.size_mm().map(|n| n as f32 * 0.001);
    let eye = Vec3::new(w * 0.83, 1.56, d * 0.69);
    let at = Vec3::new(w * 0.43, 1.32, 0.);
    let (width, height) = (1280, 720);
    let (fov, near) = (60f32.to_radians(), 0.05);
    let clip = perspective_infinite_reverse(fov, width as f32 / height as f32, near)
        * look_at_mat4(eye, at, Vec3::Y);
    let view = json!({"clip":clip.to_cols_array(),"eye":eye.to_array(),"focal":height as f32/2.0/(fov/2.0).tan(),"near":near,"steady":true,"bounced":true,"whole":true,"calm":true});
    let lamps=room.compiled.dressing.lamps.iter().map(|l|json!({"position":l.place.to_array(),"color":l.colour,"intensity":1.0,"distance":l.reach,"decay":2.0,"radius":l.radius,"castsShadow":true})).collect::<Vec<_>>();
    let scene = json!({"files":["place.clus"],"pictures":"place.pics","width":width,"height":height,"rooms":{"near":8192,"leaves":1024},"things":[{"surface":0,"rows":[1,0,0,0,0,1,0,0,0,0,1,0],"matter":0}],"matters":surface.matters.iter().map(|m|json!({"baseColor":m.base_color,"roughness":m.roughness,"metallic":m.metallic,"ior":m.ior,"emissive":m.emissive,"picture":m.picture})).collect::<Vec<_>>(),"lamps":lamps,"light":{"sun":[0,1,0,0],"sunlight":[0,0,0,0],"above":[0.004,0.004,0.004,1],"below":[0.004,0.004,0.004,1],"behind":[0,0,0,1],"environment":{"toneMapping":"photograph"}},"views":vec![view;20]});
    write("scene.json", scene.to_string().as_bytes())?;
    println!(
        "{} triangles; ACTUAL native GLB/CLUS/PICS, not a rendered image",
        surface.triangles.len()
    );
    Ok(())
}
