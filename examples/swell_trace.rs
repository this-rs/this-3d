//! Round-trip spectra, surface, foam and wake samples for check-swell-parity.mjs.
use std::io::{self, Write};
use this_3d::swell::{Swell, release, trail, wake_height};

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
            ["foam", x, z, time] => surface
                .as_ref()
                .ok_or("missing spectrum")?
                .foam(x.parse()?, z.parse()?, time.parse()?)
                .map(|s| vec![s.source, s.fresh, s.residual]),
            ["wake", cross_track, aft, speed] => {
                wake_height(cross_track.parse()?, aft.parse()?, speed.parse()?).map(|h| vec![h])
            }
            ["release", time, entries @ ..] if entries.len() % 2 == 0 => {
                let mut course = Vec::new();
                for [stamp, speed] in entries.as_chunks::<2>().0 {
                    course.push((stamp.parse()?, speed.parse()?));
                }
                let mut scratch = vec![0.0; release::SCRATCH];
                let mut heights = vec![0.0; release::LEN];
                match release::release(time.parse()?, &course, &mut scratch, &mut heights) {
                    Err(error) => Err(error),
                    Ok(active) => {
                        write!(out, "{active} ")?;
                        for height in heights {
                            write!(out, "{:08x}", height.to_bits())?;
                        }
                        writeln!(out)?;
                        continue;
                    }
                }
            }
            ["wash", time, high, entries @ ..] if entries.len() % 2 == 0 => {
                let time = time.parse()?;
                let high = high.parse()?;
                let mut course = Vec::new();
                for [stamp, speed] in entries.as_chunks::<2>().0 {
                    course.push((stamp.parse()?, speed.parse()?));
                }
                let (w, h) = trail::dimensions(high);
                let mut cells = vec![0.0; w * h * 4];
                let mut image = vec![0; cells.len()];
                match trail::wash(time, &course, high, &mut cells, &mut image) {
                    Err(error) => Err(error),
                    Ok(active) => {
                        let (speed, distance) = trail::cruise(time, &course).unwrap();
                        write!(out, "[{speed:?},{distance:?},{active}] ")?;
                        for byte in image {
                            write!(out, "{byte:02x}")?;
                        }
                        writeln!(out)?;
                        continue;
                    }
                }
            }
            _ => return Err("unknown command".into()),
        };
        match fields {
            Ok(values) => writeln!(out, "{values:?}")?,
            Err(err) => writeln!(out, "{err:?}")?,
        }
    }
    Ok(())
}
