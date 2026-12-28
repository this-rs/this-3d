//! Writes a place as a GLB: `cargo run --release -p this-3d-places --example place -- place.json place.glb [--above]`.
//! The document has `rooms` (halls) or `rows` (a cave), as `docs/places.md` tells them.

use this_3d_places::{cave::Cave, dress, glb, halls::Halls};

fn main() -> Result<(), String> {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let [from, to, view @ ..] = args.as_slice() else {
        return Err("place place.json place.glb [--above]".into());
    };
    let text = std::fs::read_to_string(from).map_err(|e| format!("{from}: {e}"))?;
    let document: serde_json::Value =
        serde_json::from_str(&text).map_err(|e| format!("{from}: {e}"))?;
    let start = std::time::Instant::now();
    let dressing = if document.get("rows").is_some() {
        dress::cave::dress(&[Cave::read(&document)?], &[])
    } else {
        dress::halls::dress(&[Halls::read(&document)?], &[])
    };
    let seconds = start.elapsed().as_secs_f32();
    let file = glb::write(
        &dressing,
        if view.first().is_some_and(|v| v == "--above") {
            glb::View::Above
        } else {
            glb::View::Inside
        },
    );
    println!(
        "{} parts, {} triangles with their copies, {} lamps, laid in {seconds:.1} s; {:.1} MB",
        dressing.parts.len(),
        dressing.triangles(),
        dressing.lamps.len(),
        file.len() as f32 / 1e6
    );
    std::fs::write(to, file).map_err(|e| format!("{to}: {e}"))
}
