//! A native host of one scene: it reads a world document and the assets that it approves, runs
//! the world, and draws some of its ticks. Nothing here is of a browser.
//!
//! In: `{fixture, assets, moments, width, height}`; out: `{trace, moments}`, each moment with the
//! scene as it stands there and its picture. `web/test/one-scene.test.mjs` holds it against the
//! world of a page, and `tests/one_scene.rs` runs it by itself.
use serde_json::{Value, json};
use this_3d_native_world::run_admitted;
use this_3d_optics::{PreparedStaticAssets, Renderer, StaticAsset};

#[path = "../../optics/tests/support/assets.rs"]
mod assets;

/// A renderer that knows what the asset nodes of the scenes to come are.
pub fn renderer(told: &Value) -> Result<Renderer, String> {
    let rows = assets::read(told);
    let rows: Vec<_> = (rows.iter())
        .map(|(id, sha256, glb)| StaticAsset {
            id,
            sha256: *sha256,
            glb,
        })
        .collect();
    let mut renderer = Renderer::default();
    renderer.set_assets(PreparedStaticAssets::new(&rows)?);
    Ok(renderer)
}

/// The run of a fixture whose scene this renderer can draw, a frame for each tick.
pub fn trace(fixture: &Value, renderer: &Renderer) -> Result<Value, String> {
    let input = fixture.to_string();
    let trace = run_admitted(input.as_bytes(), |scene| renderer.admit(scene));
    let trace = trace.map_err(|error| error.to_string())?;
    serde_json::to_value(trace).map_err(|error| error.to_string())
}

/// The scene as it stands at a frame: who is not there is not drawn, nor what hangs from it.
pub fn posed(world: &Value, frame: &Value) -> Value {
    let list = |value: &Value| value.as_array().cloned().unwrap_or_default();
    let named = |list: &[Value], id: &Value| list.iter().find(|one| one["id"] == *id).cloned();
    let simulation = &world["simulation"];
    let simulated = [list(&simulation["bodies"]), list(&simulation["actors"])].concat();
    let poses = list(&frame["poses"]);
    let mut kept: Vec<Value> = Vec::new();
    for mut node in list(&world["scene"]["nodes"]) {
        let pose = named(&poses, &node["id"]);
        let absent = match node.get("parent") {
            Some(parent) => named(&kept, parent).is_none(),
            None => named(&simulated, &node["id"]).is_some() && pose.is_none(),
        };
        if absent {
            continue;
        }
        if let (Some(pose), Some(node)) = (pose, node.as_object_mut()) {
            node.remove("rotation");
            node.insert("position".into(), pose["position"].clone());
            node.insert("quaternion".into(), pose["rotation"].clone());
        }
        kept.push(node);
    }
    let mut scene = world["scene"].clone();
    scene["nodes"] = kept.into();
    scene
}

/// A picture of a scene, three bytes for each pixel from the top left.
pub fn picture(
    renderer: &mut Renderer,
    scene: &Value,
    [width, height]: [u32; 2],
) -> Result<Vec<u8>, String> {
    let shown = renderer.render(&scene.to_string(), width, height, 0., true)?;
    if !renderer.unrendered().is_empty() {
        return Err(format!("not drawn: {:?}", renderer.unrendered()));
    }
    let opaque = |pixel: &[u8]| [pixel[0], pixel[1], pixel[2]];
    Ok(shown.chunks(4).flat_map(opaque).collect())
}

#[allow(dead_code)]
fn main() -> Result<(), Box<dyn std::error::Error>> {
    let asked: Value = serde_json::from_reader(std::io::stdin().lock())?;
    let mut renderer = renderer(&asked)?;
    let trace = trace(&asked["fixture"], &renderer)?;
    let size = ["width", "height"].map(|side| asked[side].as_u64().unwrap_or(0) as u32);
    let mut moments = Vec::new();
    for tick in asked["moments"].as_array().ok_or("moments")? {
        let tick = tick.as_u64().ok_or("a tick")?;
        let frame = &trace["frames"][tick as usize - 1];
        let scene = posed(&asked["fixture"]["world"], frame);
        let picture = picture(&mut renderer, &scene, size)?;
        moments.push(json!({"tick": tick, "scene": scene, "picture": picture}));
    }
    let told = json!({"trace": trace, "moments": moments});
    serde_json::to_writer(std::io::stdout().lock(), &told)?;
    Ok(())
}
