//! A place as the native renderer of this repository takes it: cooked into clusters, with the scene that its `frames` example draws.
//!
//! ```text
//! cargo run --release -p this-3d-places --example drawn -- place.json folder 13 0.2 0 24 -0.2 2
//! (cd crates/clusters-gpu && cargo run --release --example frames -- folder/scene.json folder/seen)
//! ```
//! The six numbers: where the eye is, and what it looks at. The last of the pictures has the light that went on from wall to wall.

use glam::{
    Vec3,
    camera::rh::{proj::directx::perspective_infinite_reverse, view::look_at_mat4},
};
use serde_json::json;
use this_3d_clusters::{Options, cook, glb as read, pictures};
use this_3d_places::{cave::Cave, dress, glb, halls::Halls};

/// How many lamps are lit, the nearest to the eye; how many frames are drawn; the picture.
const LAMPS: usize = 12;
const FRAMES: usize = 48;
const SIZE: (u32, u32) = (1280, 720);

fn main() -> Result<(), String> {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let [from, to, numbers @ ..] = args.as_slice() else {
        return Err("drawn place.json folder x y z x y z".into());
    };
    let n: Vec<f32> = numbers.iter().filter_map(|x| x.parse().ok()).collect();
    let [ex, ey, ez, ax, ay, az] = n[..] else {
        return Err("drawn place.json folder x y z x y z".into());
    };
    let (eye, at) = (Vec3::new(ex, ey, ez), Vec3::new(ax, ay, az));
    let document: serde_json::Value =
        serde_json::from_str(&std::fs::read_to_string(from).map_err(|e| e.to_string())?)
            .map_err(|e| e.to_string())?;
    let place = if document.get("rows").is_some() {
        dress::cave::dress(&[Cave::read(&document)?], &[])
    } else {
        dress::halls::dress(&[Halls::read(&document)?], &[])
    };

    let surface = read::read(&glb::write(&place, glb::View::Inside))?;
    let cooked = cook(&surface.source(), Options::default()).map_err(|e| e.to_string())?;
    std::fs::create_dir_all(to).map_err(|e| e.to_string())?;
    std::fs::write(format!("{to}/place.clus"), cooked.bytes()).map_err(|e| e.to_string())?;
    let file = std::fs::File::create(format!("{to}/place.pics")).map_err(|e| e.to_string())?;
    pictures::cut(
        &surface.pictures,
        pictures::Options::default(),
        &mut std::io::BufWriter::new(file),
    )
    .map_err(|e| e.to_string())?;

    let mut lamps: Vec<(f32, serde_json::Value)> = place.lamps.iter().map(|l| (l.place.distance(eye), json!({"position": l.place.to_array(), "color": l.colour, "intensity": 1.0, "distance": l.reach, "decay": 2.0, "radius": l.radius, "castsShadow": true}))).collect();
    lamps.extend(place.beams.iter().map(|b| (b.place.distance(eye), json!({"position": b.place.to_array(), "color": b.colour, "intensity": 1.0, "distance": b.reach, "decay": 2.0, "radius": b.radius, "castsShadow": true, "direction": b.toward.to_array(), "angle": b.edge.acos().to_degrees(), "penumbra": 1.0}))));
    lamps.sort_by(|a, b| a.0.total_cmp(&b.0));
    let (width, height) = SIZE;
    let (fov, near) = (60f32.to_radians(), 0.05);
    let clip = perspective_infinite_reverse(fov, width as f32 / height as f32, near)
        * look_at_mat4(eye, at, Vec3::Y);
    let view = json!({"clip": clip.to_cols_array(), "eye": eye.to_array(), "focal": height as f32 / 2.0 / (fov / 2.0).tan(), "near": near, "steady": true, "bounced": true, "whole": true});
    let scene = json!({
        "files": ["place.clus"], "pictures": "place.pics", "width": width, "height": height, "rooms": {"near": 8192, "leaves": 1024},
        "things": [{"surface": 0, "rows": [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0], "matter": 0}],
        "matters": surface.matters.iter().map(|m| json!({"baseColor": m.base_color, "roughness": m.roughness, "metallic": m.metallic, "ior": m.ior, "emissive": m.emissive, "picture": m.picture})).collect::<Vec<_>>(),
        "lamps": lamps.into_iter().take(LAMPS).map(|l| l.1).collect::<Vec<_>>(),
        "light": {"sun": [0, 1, 0, 0], "sunlight": [0, 0, 0, 0], "above": [0.0012, 0.0012, 0.0012, 1], "below": [0.0012, 0.0012, 0.0012, 1], "behind": [0, 0, 0, 1], "environment": {"toneMapping": "photograph"}},
        "views": vec![view; FRAMES],
    });
    std::fs::write(format!("{to}/scene.json"), scene.to_string()).map_err(|e| e.to_string())?;
    println!("{} triangles; {to}/scene.json", surface.triangles.len());
    Ok(())
}
