//! Cook already-exported native parcel GLBs, preserving every level, material
//! picture and native point/spot light. No procedural geometry regeneration.
//! cargo run --release --locked -p this-3d-places --example parcel_asset_scene -- /absolute/parcel /absolute/scene
//! cd crates/clusters-gpu; cargo run --release --locked --example frames -- /absolute/scene/scene.json /absolute/scene/seen
use glam::{
    Quat, Vec3,
    camera::rh::{proj::directx::perspective_infinite_reverse, view::look_at_mat4},
};
use serde_json::{Value, json};
use std::path::Path;
use this_3d_clusters::{Options, cook, glb, pictures};
fn v<const N: usize>(x: &Value) -> Result<[f32; N], String> {
    let a = x
        .as_array()
        .filter(|a| a.len() == N)
        .ok_or("invalid native vector")?;
    let out = a
        .iter()
        .map(|n| {
            n.as_f64()
                .filter(|v| v.is_finite())
                .map(|v| v as f32)
                .ok_or("invalid vector component".to_owned())
        })
        .collect::<Result<Vec<_>, _>>()?;
    out.try_into().map_err(|_| "invalid vector length".into())
}
fn doc(raw: &[u8]) -> Result<Value, String> {
    let len = u32::from_le_bytes(
        raw.get(12..16)
            .ok_or("invalid header")?
            .try_into()
            .map_err(|_| "invalid header")?,
    ) as usize;
    serde_json::from_slice(raw.get(20..20 + len).ok_or("invalid GLB JSON")?)
        .map_err(|e| e.to_string())
}
fn main() -> Result<(), String> {
    let args: Vec<_> = std::env::args().skip(1).collect();
    let [source, to] = args.as_slice() else {
        return Err("parcel_asset_scene source_folder output_folder".into());
    };
    let read = |name: &str| std::fs::read(Path::new(source).join(name)).map_err(|e| e.to_string());
    let receipt: Value =
        serde_json::from_slice(&read("receipt.json")?).map_err(|e| e.to_string())?;
    if receipt["edition"] != "parcel-asset/1" {
        return Err("unexpected parcel receipt".into());
    }
    let [w, d] = v::<2>(&receipt["size_mm"])?.map(|n| n * 0.001);
    let mut files = vec![];
    let mut things = vec![];
    let mut matters = vec![];
    let mut all_pictures = vec![];
    let mut lamps = vec![];
    let mut triangles = 0;
    std::fs::create_dir_all(to).map_err(|e| e.to_string())?;
    let write = |name: &str, data: &[u8]| {
        std::fs::write(Path::new(to).join(name), data).map_err(|e| e.to_string())
    };
    for r in receipt["levels"].as_array().ok_or("missing levels")? {
        let key = r["key"].as_u64().ok_or("invalid level key")?;
        let y = r["elevation_mm"].as_i64().ok_or("invalid elevation")? as f32 * 0.001;
        let name = format!("level-{key}.glb");
        let raw = read(&name)?;
        if Some(raw.len() as u64) != r["native_glb_bytes"].as_u64() {
            return Err("GLB byte count mismatch".into());
        }
        let document = doc(&raw)?;
        let surface = glb::read(&raw)?;
        let cooked = cook(&surface.source(), Options::default()).map_err(|e| e.to_string())?;
        let name = format!("level-{key}.clus");
        write(&name, &cooked.bytes())?;
        things.push(json!({"surface":files.len(),"rows":[1.,0.,0.,0.,0.,1.,0.,y,0.,0.,1.,0.],"matter":matters.len()}));
        files.push(name);
        let offset = all_pictures.len();
        matters.extend(surface.matters.iter().map(|m| {
            json!({"baseColor":m.base_color,"roughness":m.roughness,"metallic":m.metallic,
            "ior":m.ior,"emissive":m.emissive,"picture":m.picture.map(|p|p+offset)})
        }));
        all_pictures.extend(surface.pictures);
        triangles += surface.triangles.len();
        let lights = document["extensions"]["KHR_lights_punctual"]["lights"]
            .as_array()
            .ok_or("missing authored lights")?;
        let mut count = 0;
        for node in document["nodes"].as_array().ok_or("missing GLB nodes")? {
            let Some(i) = node["extensions"]["KHR_lights_punctual"]["light"].as_u64() else {
                continue;
            };
            let l = lights.get(i as usize).ok_or("bad light reference")?;
            let mut pos = v::<3>(&node["translation"])?;
            pos[1] += y;
            let colour = v::<3>(&l["color"])?;
            let strength = l["intensity"].as_f64().ok_or("missing light intensity")? as f32;
            let mut lamp = json!({"position":pos,"color":colour.map(|c|c*strength),"intensity":1.0,
                "distance":l["range"],"decay":2.0,"radius":l["extras"]["radius"],"castsShadow":true});
            match l["type"].as_str() {
                Some("point") => {}
                Some("spot") => {
                    lamp["direction"] = json!(
                        (Quat::from_array(v::<4>(&node["rotation"])?) * Vec3::NEG_Z).to_array()
                    );
                    lamp["angle"] = json!(
                        l["spot"]["outerConeAngle"]
                            .as_f64()
                            .ok_or("missing cone")?
                            .to_degrees()
                    );
                    lamp["penumbra"] = json!(1.0);
                }
                _ => return Err("unsupported authored light".into()),
            }
            lamps.push(lamp);
            count += 1;
        }
        let expected = r["lamp_count"].as_u64().ok_or("missing lamp count")?
            + r["beam_count"].as_u64().ok_or("missing beam count")?;
        if expected != count || expected != lights.len() as u64 {
            return Err("light omission".into());
        }
    }
    let file =
        std::fs::File::create(Path::new(to).join("place.pics")).map_err(|e| e.to_string())?;
    pictures::cut(
        &all_pictures,
        pictures::Options::default(),
        &mut std::io::BufWriter::new(file),
    )
    .map_err(|e| e.to_string())?;
    let (width, height) = (1280, 720);
    let (fov, near) = (60f32.to_radians(), 0.05);
    let eye = Vec3::new(w * 0.83, 1.55, d * 0.69);
    let at = Vec3::new(w * 0.45, 1.25, 0.);
    let clip = perspective_infinite_reverse(fov, width as f32 / height as f32, near)
        * look_at_mat4(eye, at, Vec3::Y);
    let view = json!({"clip":clip.to_cols_array(),"eye":eye.to_array(),"focal":height as f32/2./(fov/2.).tan(),"near":near,
        "steady":true,"bounced":true,"whole":true,"calm":false});
    let mut views = vec![view; 16];
    views[15]["calm"] = json!(true);
    let scene = json!({"files":files,"pictures":"place.pics","width":width,"height":height,
        "rooms":{"near":8192,"leaves":1024},"things":things,"matters":matters,"lamps":lamps,
        "light":{"sun":[0,1,0,0],"sunlight":[0,0,0,0],"above":[0.004,0.004,0.004,1],"below":[0.004,0.004,0.004,1],"behind":[0,0,0,1],"environment":{"toneMapping":"photograph"}},"views":views});
    write("scene.json", scene.to_string().as_bytes())?;
    println!(
        "{} exact native triangles, {} source levels, {} pictures, {} authored lights",
        triangles,
        files.len(),
        all_pictures.len(),
        lamps.len()
    );
    Ok(())
}
