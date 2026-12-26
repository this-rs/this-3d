//! Numeric stdin/stdout adapter for scripts/check-structures-parity.mjs.
use std::io::{self, BufRead};
use this_3d::structures::*;

fn solve(values: &[f64]) -> Result<[f64; 14], CheckError> {
    let beam = RectangularBeam {
        span_m: values[0],
        width_m: values[1],
        height_m: values[2],
        density_kg_m3: values[3],
    };
    let young = PressurePa(values[4]);
    let loads: Vec<_> = values[6..]
        .as_chunks::<2>()
        .0
        .iter()
        .map(|p| PointLoad {
            position_m: p[0],
            force: LoadN(p[1]),
        })
        .collect();
    let r = beam_response(beam, &loads, young)?;
    let cut = beam_section(beam, &loads, young, values[5])?;
    Ok([
        r.left_reaction_n,
        r.right_reaction_n,
        r.peak_shear_n,
        r.peak_shear_stress_pa,
        r.peak_moment_nm,
        r.peak_moment_at_m,
        r.peak_bending_stress_pa,
        r.peak_deflection_m,
        r.peak_deflection_at_m,
        cut.shear_left_n,
        cut.shear_right_n,
        cut.moment_nm,
        cut.deflection_m,
        cut.slope,
    ])
}

fn main() -> Result<(), Box<dyn std::error::Error>> {
    for line in io::stdin().lock().lines() {
        let values = line?
            .split_whitespace()
            .map(str::parse::<f64>)
            .collect::<Result<Vec<_>, _>>()?;
        if values.len() < 6 || !values.len().is_multiple_of(2) {
            return Err("expected L b h density E x [offset force]...".into());
        }
        match solve(&values) {
            Ok(fields) => println!("{fields:?}"),
            Err(error) => println!("{error:?}"),
        }
    }
    Ok(())
}
