//! Reproduce the complete static composition checked in tests/bouture.rs.
#[path = "bouture/scene.rs"]
mod scene;
use std::{fs::File, io::Write, sync::Arc};

fn main() -> Result<(), String> {
    let output = std::env::args_os()
        .nth(1)
        .ok_or("expected a new .glb path")?;
    let cafe = Arc::new(scene::cafe());
    let stack = Arc::new(scene::books());
    let plan = scene::compose(&cafe, &stack);
    let bytes = plan.scene.glb(128)?;
    for item in &plan.instances {
        eprintln!(
            "{}  {:?} mm  {} stands",
            item.path,
            item.offset_mm,
            item.source.ids.len()
        );
    }
    File::create_new(output)
        .and_then(|mut f| f.write_all(&bytes))
        .map_err(|e| e.to_string())
}
