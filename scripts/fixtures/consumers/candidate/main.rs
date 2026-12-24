//! A program that took a candidate by its commit, and the scene that it runs from the npm file of the same one: it has nothing
//! else of the repository. Prints what the scene does, a frame for each tick (`scripts/check-candidate.mjs`).
use serde_json::Value;
use this_3d_native_world::run_admitted;
use this_3d_optics::{PreparedStaticAssets, Renderer, StaticAsset};

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let folder = std::env::args().nth(1).ok_or("the folder of the scene")?;
    let folder = std::path::PathBuf::from(folder);
    let told: Value = serde_json::from_slice(&std::fs::read(folder.join("native.json"))?)?;
    let (glb, asset) = (std::fs::read(folder.join("bust.glb"))?, &told["assets"][0]);
    let (id, hex) = (
        asset["id"].as_str().ok_or("an ID")?,
        asset["sha256"].as_str().ok_or("a digest")?,
    );
    let sha256 =
        std::array::from_fn(|k| u8::from_str_radix(&hex[2 * k..2 * k + 2], 16).unwrap_or(0));
    let mut renderer = Renderer::default();
    let approved = [StaticAsset {
        id,
        sha256,
        glb: &glb,
    }];
    renderer.set_assets(PreparedStaticAssets::new(&approved)?);
    let fixture = told["fixture"].to_string();
    let trace = run_admitted(fixture.as_bytes(), |scene| renderer.admit(scene))?;
    println!("{}", serde_json::to_string(&trace)?);
    Ok(())
}
