//! Test adapter for scripts/check-windshield-parity.mjs. Emit a sequence of
//! renderer inputs without serializing millions of floating-point strings.
use std::io::{self, Write};
use this_3d_liquid::windshield::Rain;

fn main() -> io::Result<()> {
    // Each case specifies a seed, a duration in ticks and manual wipe times.
    let input = std::env::args().nth(1).expect("expected a list of cases");
    let cases: Vec<(u32, usize, Vec<usize>)> = serde_json::from_str(&input)?;
    let mut out = io::BufWriter::new(io::stdout().lock());
    for (seed, ticks, wipes) in cases {
        let mut rain = Rain::new(seed);
        for tick in 0..=ticks {
            let count = rain.films.len() + rain.drops.len();
            out.write_all(&(count as u32).to_le_bytes())?;
            out.write_all(&(rain.blade as u32).to_le_bytes())?;
            out.write_all(&(rain.angle as f32).to_le_bytes())?;
            out.write_all(&(rain.drained as f32).to_le_bytes())?;
            for &volume in &rain.ridge {
                let width = (20.0 * (volume / 8.0).sqrt()).round();
                out.write_all(&[width as u8])?;
            }
            // Same order as the vertex attributes of the WebGL droplets.
            for f in &rain.films {
                for value in [f.x, f.y, f.r, -f64::from(f.life)] {
                    out.write_all(&(value as f32).to_le_bytes())?;
                }
            }
            for d in &rain.drops {
                for value in [d.x, d.y, d.r, d.vy] {
                    out.write_all(&(value as f32).to_le_bytes())?;
                }
            }
            for seed in rain
                .films
                .iter()
                .map(|f| f.seed)
                .chain(rain.drops.iter().map(|d| d.seed))
            {
                out.write_all(&(seed as f32).to_le_bytes())?;
            }
            if tick < ticks {
                if wipes.contains(&tick) {
                    rain.wipe();
                }
                rain.step(1.0 / 60.0);
            }
        }
    }
    out.flush()
}
