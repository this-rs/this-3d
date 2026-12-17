//! Reference scene of the mesh budget, for a host outside Rust.
//!
//! `mesh_reference scene` prints the scene v2 document, `twin` its analytic
//! stand-in and `triangles` the number of traced triangles.
//! `mesh_reference digest WIDTH HEIGHT` prints the FNV-1a digest of the
//! native RGBA frame, which `web/scripts/optics-mesh-budget.mjs` compares
//! with the WebAssembly one. `ppm WIDTH HEIGHT` prints a plain PPM picture.
#[path = "../tests/support/mesh_reference.rs"]
mod reference;

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let args: Vec<_> = std::env::args().skip(1).collect();
    let args: Vec<_> = args.iter().map(String::as_str).collect();
    let frame = |w: &str, h: &str| -> Result<Vec<u8>, Box<dyn std::error::Error>> {
        let pixels = this_3d_optics::render_json(&reference::scene(), w.parse()?, h.parse()?)?;
        Ok(pixels)
    };
    match args.as_slice() {
        ["scene"] => print!("{}", reference::scene()),
        ["twin"] => print!("{}", reference::twin()),
        ["triangles"] => println!("{}", reference::TRIANGLES),
        ["digest", w, h] => println!("{}", reference::digest(&frame(w, h)?)),
        ["ppm", w, h] => {
            println!("P3\n{w} {h}\n255");
            for rgba in frame(w, h)?.as_chunks::<4>().0 {
                println!("{} {} {}", rgba[0], rgba[1], rgba[2]);
            }
        }
        _ => {
            return Err(
                "usage: mesh_reference scene | twin | triangles | digest W H | ppm W H".into(),
            );
        }
    }
    Ok(())
}
