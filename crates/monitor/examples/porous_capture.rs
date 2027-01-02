//! Ten frozen independent patches or a projection of a trusted This Monitor view.
use serde_json::{Value, json};
use std::io::{self, Read};
use this_3d_monitor::{Input, Readings, Stamp, inspect};

const INPUTS: &str = include_str!("inputs.ndjson");

// Independent closed form in nL and µm. No call to the SI kernel or its
// bracketing solver. The rationalized root avoids subtracting close depths.
fn reference(p: Input) -> Readings {
    let phi = f64::from(p.porosity_permille) / 1000.;
    let area = f64::from(p.area_mm2) * phi;
    let capacity = area * f64::from(p.thickness_um);
    let initial = f64::from(p.absorbed_nl);
    let available = f64::from(p.available_nl);
    let x = initial / area;
    let target = f64::from(p.permeability_nm2) * f64::from(p.suction_pa) * f64::from(p.duration_ms)
        / (1000. * f64::from(p.viscosity_upas) * phi);
    let d = if target == 0. {
        0.
    } else {
        2. * target / (x + (x * x + 4. * target).sqrt())
    };
    let uptake = (area * d).min(capacity - initial).min(available);
    Readings {
        available_before: p.available_nl.into(),
        absorbed_before: p.absorbed_nl.into(),
        available_after: (available - uptake).round() as i64,
        absorbed_after: (initial + uptake).round() as i64,
        transferred: uptake.round() as i64,
        capacity: capacity.round() as i64,
        wet_depth: ((initial + uptake) / area).round() as i64,
    }
}

fn capture(n: usize, input: Input) -> Result<Value, String> {
    let object = format!("3d/patch-{n:02}");
    let stamp = Stamp {
        object: &object,
        version: 1,
        context: "porous::Patch::advance / horizontal / SI / v1",
        stream: &object,
        epoch: 1,
        capture: n as u64,
        tick: u64::from(input.duration_ms),
        hz: 1000,
    };
    let mut record =
        this_3d_monitor::capture(stamp, input).map_err(|e| format!("patch {n}: {e:?}"))?;
    record["oracle"] = json!(reference(input));
    Ok(record)
}

fn main() -> Result<(), Box<dyn std::error::Error>> {
    match std::env::args().skip(1).collect::<Vec<_>>().as_slice() {
        [] => {
            for (i, line) in INPUTS.lines().enumerate() {
                println!("{}", capture(i + 1, serde_json::from_str(line)?)?);
            }
        }
        [mode] if mode == "--inspect" => {
            const LIMIT: u64 = 64 * 1024 * 1024;
            let mut input = Vec::new();
            io::stdin().take(LIMIT + 1).read_to_end(&mut input)?;
            if input.len() as u64 > LIMIT {
                return Err("monitor view exceeds 64 MiB".into());
            }
            println!("{}", inspect(&serde_json::from_slice(&input)?)?);
        }
        _ => return Err("usage: porous_capture [--inspect]".into()),
    }
    Ok(())
}

#[test]
fn all_frozen_transfers_agree_at_instrument_resolution() {
    assert_eq!(INPUTS.lines().count(), 10);
    for line in INPUTS.lines() {
        let input: Input = serde_json::from_str(line).unwrap();
        let r = input.advance().unwrap();
        assert_eq!(r, reference(input), "{line}");
        assert_eq!(r.available_before - r.available_after, r.transferred);
        assert_eq!(r.absorbed_after - r.absorbed_before, r.transferred);
        assert!(r.available_after >= 0 && r.absorbed_after <= r.capacity);
        if input.suction_pa == 0 || input.permeability_nm2 == 0 {
            assert_eq!(r.transferred, 0);
        }
    }
}
