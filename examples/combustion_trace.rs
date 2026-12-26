//! One command per line from scripts/check-combustion-parity.mjs.
//! Return each binary64 field as a round-trippable decimal, or the rejection.
use std::io::{self, Write};
use this_3d::combustion::{Balance, Fire, Fuel, combustion};

fn balance(b: Balance) -> Vec<f64> {
    vec![
        b.burned_kg,
        b.remaining_kg,
        b.air_kg,
        b.oxygen_kg,
        b.excess_oxygen_kg,
        b.co2_kg,
        b.water_kg,
        b.evaporated_kg,
        b.released_j,
        b.drying_j,
        b.net_j,
        f64::from(b.air_limited),
    ]
}

fn state(fire: &Fire) -> Vec<f64> {
    let mut fields = balance(fire.totals());
    fields.extend([fire.remaining_kg(), f64::from(fire.lit())]);
    fields
}

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let mut current = None;
    let mut out = io::BufWriter::new(io::stdout().lock());
    // Drain input before writing this much larger trace through a pipe.
    let input = io::read_to_string(io::stdin().lock())?;
    for line in input.lines() {
        let mut words = line.split_whitespace();
        let command = words.next().ok_or("missing command")?;
        let result = if matches!(command, "properties" | "burn" | "start") {
            let index: usize = words.next().ok_or("missing fuel index")?.parse()?;
            let fuel = *Fuel::ALL.get(index).ok_or("unknown fuel")?;
            let args = words
                .map(str::parse::<f64>)
                .collect::<Result<Vec<_>, _>>()?;
            match (command, args.as_slice()) {
                ("properties", []) => {
                    let p = fuel.properties();
                    Ok(vec![
                        p.carbon.into(),
                        p.hydrogen.into(),
                        p.oxygen.into(),
                        p.molar_mass_g,
                        p.lhv_mj_kg,
                        p.oxygen_kg_per_kg,
                        p.air_kg_per_kg,
                    ])
                }
                ("burn", &[mass, moisture]) => combustion(fuel, mass, moisture, None).map(balance),
                ("burn", &[mass, moisture, air]) => {
                    combustion(fuel, mass, moisture, Some(air)).map(balance)
                }
                ("start", &[mass, moisture]) => {
                    Fire::new(fuel, mass, moisture).map(|fire| state(current.insert(fire)))
                }
                _ => return Err("invalid fuel command arguments".into()),
            }
        } else {
            let fire = current.as_mut().ok_or("start a fire first")?;
            let args = words
                .map(str::parse::<f64>)
                .collect::<Result<Vec<_>, _>>()?;
            match (command, args.as_slice()) {
                ("ignite", []) => {
                    fire.ignite();
                    Ok(state(fire))
                }
                ("stop", []) => {
                    fire.stop();
                    Ok(state(fire))
                }
                ("state", []) => Ok(state(fire)),
                ("step", &[dt, feed, air]) => fire.step(dt, feed, air).map(|step| {
                    let mut fields = balance(step.balance);
                    fields.extend([step.power_w, f64::from(step.lit)]);
                    fields
                }),
                _ => return Err("invalid fire command or arguments".into()),
            }
        };
        match result {
            Ok(fields) => writeln!(out, "{fields:?}")?,
            Err(error) => writeln!(out, "{error:?}")?,
        }
    }
    out.flush()?;
    Ok(())
}
