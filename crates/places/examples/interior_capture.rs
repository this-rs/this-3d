//! Measured interior fixture, cooked by the same native renderer path as `drawn`.
//!
//! `cargo run --release --locked -p this-3d-places --example interior_capture -- /absolute/folder 3.65 1.55 1.55 0.8 1.25 1.55`
//! `(cd crates/clusters-gpu && cargo run --release --locked --example frames -- /absolute/folder/scene.json /absolute/folder/seen)`
//!
//! Demonstration fixture, not a city generator or a photoreal furniture catalog.

use glam::{
    Vec3,
    camera::rh::{proj::directx::perspective_infinite_reverse, view::look_at_mat4},
};
use serde_json::json;
use this_3d_clusters::{Options, cook, glb as read, pictures};
use this_3d_places::{
    dress::{Beam, Lamp, Matter, Surface},
    interior::*,
};

/// How many lamps are lit, the nearest to the eye; how many frames are drawn; the picture.
const LAMPS: usize = 12;
const FRAMES: usize = 16;
const SIZE: (u32, u32) = (1280, 720);

fn fixture() -> Interior {
    let plain = Finish::Plain(Matter::plain([0.6; 3], [0.6; 3]));
    let wood =
        Finish::Plain(Matter::plain([0.35, 0.19, 0.09], [0.35, 0.19, 0.09]).of(Surface::Wood, 0.6));
    let stone = Finish::Masonry {
        matter: Matter::plain([0.35, 0.312, 0.262], [0.35, 0.312, 0.262])
            .of(Surface::CutStone, 1.5)
            .from(1),
        face: Face::NegZ,
        seed: 42,
    };
    let b = |min, max| BoxMm::new(min, max).unwrap();
    let solid = |id, min, max, finish| Object::solid(id, b(min, max), finish);
    Interior {
        objects: vec![
            solid("floor", [0, -120, 0], [4000, 0, 3200], plain),
            Object::wall(
                "north",
                b([0, 0, 3200], [4000, 2600, 3400]),
                Face::NegZ,
                &[Opening {
                    along: [1250, 2150],
                    y: [0, 2040],
                }],
                stone,
            )
            .unwrap(),
            solid("west", [-160, 0, 0], [0, 2600, 3200], plain),
            solid("east", [4000, 0, 0], [4160, 2600, 3200], plain),
            Object::wall(
                "south",
                b([0, 0, -160], [4000, 2600, 0]),
                Face::PosZ,
                &[Opening {
                    along: [1900, 3300],
                    y: [900, 2150],
                }],
                plain,
            )
            .unwrap(),
            solid("cabinet-a", [0, 0, 0], [600, 900, 620], wood),
            solid("cabinet-b", [600, 0, 0], [1200, 900, 620], wood),
            solid("cabinet-c", [1200, 0, 0], [1800, 900, 620], wood),
            solid("counter", [0, 900, 0], [1800, 930, 620], plain),
        ],
        lamps: vec![Lamp {
            place: Vec3::new(1.0, 2.4, 1.13),
            colour: [2.0, 1.9, 1.8],
            radius: 0.06,
            reach: 5.0,
            room: None,
        }],
        beams: vec![Beam {
            place: Vec3::new(2.6, 1.5, -0.01),
            toward: Vec3::new(0.0, -0.5, 1.0),
            colour: [1.0, 1.1, 1.4],
            reach: 6.0,
            edge: 0.9,
            radius: 0.3,
        }],
    }
}

fn main() -> Result<(), String> {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let [to, numbers @ ..] = args.as_slice() else {
        return Err("interior_capture folder ex ey ez ax ay az".into());
    };
    let n: Vec<f32> = numbers.iter().filter_map(|x| x.parse().ok()).collect();
    let [ex, ey, ez, ax, ay, az] = n[..] else {
        return Err("interior_capture folder ex ey ez ax ay az".into());
    };
    let (eye, at) = (Vec3::new(ex, ey, ez), Vec3::new(ax, ay, az));
    let compiled = fixture().compile()?;
    let raw = compiled.glb(2048)?;
    let place = compiled.dressing;
    let surface = read::read(&raw)?;
    let cooked = cook(&surface.source(), Options::default()).map_err(|e| e.to_string())?;
    std::fs::create_dir_all(to).map_err(|e| e.to_string())?;
    std::fs::write(format!("{to}/place.glb"), raw).map_err(|e| e.to_string())?;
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
    let view = json!({"clip": clip.to_cols_array(), "eye": eye.to_array(), "focal": height as f32 / 2.0 / (fov / 2.0).tan(), "near": near, "steady": true, "bounced": true, "whole": true, "calm": false});
    let mut views = vec![view; FRAMES];
    views[FRAMES - 1]["calm"] = json!(true);
    let scene = json!({
        "files": ["place.clus"], "pictures": "place.pics", "width": width, "height": height, "rooms": {"near": 8192, "leaves": 1024},
        "things": [{"surface": 0, "rows": [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0], "matter": 0}],
        "matters": surface.matters.iter().map(|m| json!({"baseColor": m.base_color, "roughness": m.roughness, "metallic": m.metallic, "ior": m.ior, "emissive": m.emissive, "picture": m.picture})).collect::<Vec<_>>(),
        "lamps": lamps.into_iter().take(LAMPS).map(|l| l.1).collect::<Vec<_>>(),
        "light": {"sun": [0, 1, 0, 0], "sunlight": [0, 0, 0, 0], "above": [0.004, 0.004, 0.004, 1], "below": [0.004, 0.004, 0.004, 1], "behind": [0, 0, 0, 1], "environment": {"toneMapping": "photograph"}},
        "views": views,
    });
    std::fs::write(format!("{to}/scene.json"), scene.to_string()).map_err(|e| e.to_string())?;
    println!("{} triangles; {to}/scene.json", surface.triangles.len());
    Ok(())
}
