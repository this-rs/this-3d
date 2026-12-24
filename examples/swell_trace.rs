//! Round-trip one spectrum or surface sample per line for check-swell-parity.mjs.
use std::io::{self, Write};
use this_3d::swell::Swell;

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let mut surface = None;
    let input = io::read_to_string(io::stdin().lock())?;
    let mut out = io::BufWriter::new(io::stdout().lock());
    for line in input.lines() {
        let words: Vec<_> = line.split_whitespace().collect();
        let fields = match words.as_slice() {
            ["new", wind, direction, depth, seed] => {
                let spectrum = Swell::new(
                    wind.parse()?,
                    direction.parse()?,
                    depth.parse()?,
                    seed.parse()?,
                );
                spectrum.map(|s| {
                    let fields = s
                        .waves()
                        .iter()
                        .flat_map(|w| [w.kx, w.kz, w.amplitude, w.omega, w.phase, w.steepness])
                        .collect::<Vec<_>>();
                    surface = Some(s);
                    fields
                })
            }
            ["sample", x, z, time] => surface
                .as_ref()
                .ok_or("missing spectrum")?
                .sample(x.parse()?, z.parse()?, time.parse()?)
                .map(|s| {
                    let mut fields = s.position.to_vec();
                    fields.extend(s.normal);
                    fields.extend(s.velocity);
                    fields.push(s.jacobian);
                    fields
                }),
            _ => return Err("unknown command".into()),
        };
        match fields {
            Ok(values) => writeln!(out, "{values:?}")?,
            Err(err) => writeln!(out, "{err:?}")?,
        }
    }
    Ok(())
}
