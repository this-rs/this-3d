//! Offline renderer. P6 PPM needs no image library or display server.
use std::io::{BufWriter, Write};
use this_3d_optics::render_json;

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let args: Vec<_> = std::env::args().skip(1).collect();
    let [source, width, height, output] = args.as_slice() else {
        return Err("usage: render scene.json width height output.ppm".into());
    };
    let (w, h) = (width.parse()?, height.parse()?);
    let source = std::fs::read_to_string(source)?;
    let pixels = render_json(&source, w, h)?;
    let mut out = BufWriter::new(std::fs::File::create_new(output)?);
    write!(out, "P6\n{w} {h}\n255\n")?;
    for rgba in pixels.as_chunks::<4>().0 {
        out.write_all(&rgba[..3])?;
    }
    out.flush()?;
    Ok(())
}
