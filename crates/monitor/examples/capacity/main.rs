//! Independently initialized capillary challenges, each with a detached reference.
//! See PROTOCOL.md, HOLDOUT.md and FRESH.md for the frozen inputs and limits.
use serde::Deserialize;
use serde_json::{Value, json};
use this_3d_monitor::{Input, Readings, Stamp};

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Case {
    family: String,
    cuts: [u32; 4],
    novel: u32,
    coupon: Input,
}

fn cases() -> Result<[Case; 18], String> {
    serde_json::from_str(include_str!("cases.json")).map_err(|e| e.to_string())
}

fn holdout() -> Result<[Case; 24], String> {
    serde_json::from_str(include_str!("holdout.json")).map_err(|e| e.to_string())
}

fn fresh() -> Result<[Case; 24], String> {
    serde_json::from_str(include_str!("fresh.json")).map_err(|e| e.to_string())
}

impl Case {
    fn stimulus(&self, probe: usize) -> Result<(Input, &'static str), String> {
        let (available_nl, role) = match probe {
            0..=3 => (self.cuts[probe], "challenge-bit"),
            4 => (self.coupon.available_nl, "excess-nl"),
            5 => (self.novel, "novel-bit"),
            _ => return Err("expected probe 0..5".into()),
        };
        Ok((
            Input {
                available_nl,
                ..self.coupon
            },
            role,
        ))
    }
}

// Positive root in nL. The engine instead brackets the increment in SI.
// Rationalization avoids subtracting two close numbers in a wet patch.
fn reference(p: Input) -> i64 {
    let area = f64::from(p.area_mm2);
    let phi = f64::from(p.porosity_permille) / 1000.;
    let b = f64::from(p.absorbed_nl);
    let capacity = area * phi * f64::from(p.thickness_um);
    let target = area
        * area
        * phi
        * f64::from(p.permeability_nm2)
        * f64::from(p.suction_pa)
        * f64::from(p.duration_ms)
        / (1000. * f64::from(p.viscosity_upas));
    let root = if target > 0. {
        2. * target / (b + (b * b + 4. * target).sqrt())
    } else {
        0.
    };
    root.min(capacity - b)
        .min(f64::from(p.available_nl))
        .round() as i64
}

fn check_balance(p: Input, r: Readings) -> Result<(), String> {
    if r.available_before != i64::from(p.available_nl)
        || r.absorbed_before != i64::from(p.absorbed_nl)
        || r.available_after < 0
        || r.absorbed_after > r.capacity
        || r.transferred < 0
        || r.available_before - r.available_after != r.transferred
        || r.absorbed_after - r.absorbed_before != r.transferred
    {
        return Err(format!("invalid committed balance in nL: {r:?}"));
    }
    Ok(())
}

fn run(bank: &[Case], namespace: &str, index: usize, probe: usize) -> Result<Value, String> {
    let case = bank
        .get(index)
        .ok_or_else(|| format!("expected index 0..{}", bank.len() - 1))?;
    let (p, role) = case.stimulus(probe)?;

    // One observer callback on a fresh inventory. No other probes are run.
    let r = p
        .advance()
        .map_err(|e| format!("patch {index}/{probe}: {e:?}"))?;
    check_balance(p, r)?;
    let value = if probe == 4 {
        r.transferred
    } else {
        i64::from(r.transferred == r.available_before && r.available_after == 0)
    };
    let expected = reference(p);
    let oracle = if probe == 4 {
        expected
    } else {
        i64::from(expected == i64::from(p.available_nl))
    };

    let name = format!("3d/{namespace}-{index}-{probe}");
    let context = format!("horizontal/{}/{role}/v1", case.family);
    let mut frame = json!(Stamp {
        object: &name,
        version: 1,
        context: &context,
        stream: &name,
        epoch: 1,
        capture: (index * 6 + probe + 1) as u64,
        tick: u64::from(p.duration_ms),
        hz: 1000,
    });
    frame["input"] = json!(p);
    frame["readings"] = json!({"value": value});
    Ok(json!({"frame": frame, "oracle": oracle}))
}

fn main() -> Result<(), String> {
    const USAGE: &str = "usage: capacity <index 0..17> <probe 0..5> | capacity (--holdout | --fresh) [<index 0..23> <probe 0..5>]";
    let args: Vec<_> = std::env::args().skip(1).collect();
    let address = |bank: &[Case], namespace: &str, index: &str, probe: &str| {
        run(
            bank,
            namespace,
            index.parse().map_err(|_| USAGE)?,
            probe.parse().map_err(|_| USAGE)?,
        )
    };
    let (bank, namespace, tail) = match args.as_slice() {
        [flag, rest @ ..] if flag == "--holdout" => (holdout()?, "holdout", rest),
        [flag, rest @ ..] if flag == "--fresh" => (fresh()?, "fresh", rest),
        [index, probe] => {
            println!("{}", address(&cases()?, "run", index, probe)?);
            return Ok(());
        }
        _ => return Err(USAGE.into()),
    };
    match tail {
        [index, probe] => println!("{}", address(&bank, namespace, index, probe)?),
        [] => {
            for index in 0..bank.len() {
                for probe in 0..6 {
                    println!("{}", run(&bank, namespace, index, probe)?);
                }
            }
        }
        _ => return Err(USAGE.into()),
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::{BTreeMap, BTreeSet};

    #[test]
    fn all_probes_are_consistent_and_addressable() {
        let bank = cases().unwrap();
        for (index, case) in bank.iter().enumerate() {
            assert_eq!(case.novel, [200, 600, 1200, 2400, 4800][index % 5]);
        }
        check_grid(&bank, "run");
    }

    #[test]
    fn allocation_holdout_has_fresh_coupons_and_separate_streams() {
        let bank = holdout().unwrap();
        let mut seen = BTreeSet::new();
        for case in cases().unwrap().iter().chain(&bank) {
            assert!(seen.insert(serde_json::to_string(&case.coupon).unwrap()));
        }
        // Audit the frozen stimuli themselves. See README.md for the two
        // exceptions to the planned per-family wetting balance.
        let mut conditions = BTreeMap::new();
        for case in &bank {
            let counts = conditions.entry(case.family.as_str()).or_insert([0; 2]);
            counts[usize::from(case.coupon.absorbed_nl > 0)] += 1;
        }
        assert_eq!(
            conditions,
            BTreeMap::from([
                ("cellulose", [2, 2]),
                ("ceramic", [2, 2]),
                ("felt", [3, 1]),
                ("sandstone", [2, 2]),
                ("textile", [1, 3]),
                ("wood", [2, 2]),
            ])
        );
        check_grid(&bank, "holdout");
    }

    #[test]
    fn fresh_panel_is_disjoint_and_checks_every_address() {
        let bank = fresh().unwrap();
        let mut stimuli = BTreeSet::new();
        let mut families = BTreeSet::new();
        for case in cases().unwrap().into_iter().chain(holdout().unwrap()) {
            stimuli.insert(serde_json::to_string(&case.coupon).unwrap());
            families.insert(case.family);
        }
        let mut conditions = BTreeMap::new();
        for case in &bank {
            assert!(stimuli.insert(serde_json::to_string(&case.coupon).unwrap()));
            assert!(!families.contains(&case.family));
            let counts = conditions.entry(&case.family).or_insert([0; 2]);
            counts[usize::from(case.coupon.absorbed_nl > 0)] += 1;
        }
        assert_eq!(conditions.len(), 6);
        assert!(conditions.values().all(|n| *n == [2, 2]));
        check_grid(&bank, "fresh");
    }

    fn check_grid(bank: &[Case], namespace: &str) {
        let mut streams = BTreeSet::new();
        let mut errors = vec![];
        for (index, case) in bank.iter().enumerate() {
            assert_eq!(case.cuts, [400, 800, 1600, 3200]);
            assert!(!case.cuts.contains(&case.novel));
            assert_eq!(case.coupon.available_nl, 250000);
            let mut observed = [0; 6];
            for (probe, value) in observed.iter_mut().enumerate() {
                let record = match run(bank, namespace, index, probe) {
                    Ok(record) => record,
                    Err(e) => {
                        errors.push(format!("{index}/{probe}: {e}"));
                        continue;
                    }
                };
                let frame = &record["frame"];
                assert_eq!(frame["object"], format!("3d/{namespace}-{index}-{probe}"));
                assert_eq!(frame["object"], frame["stream"]);
                assert_eq!(frame["capture"], index * 6 + probe + 1);
                assert!(streams.insert(frame["stream"].as_str().unwrap().to_owned()));
                assert_eq!(frame["input"], json!(case.stimulus(probe).unwrap().0));
                assert!(frame.get("oracle").is_none());
                *value = frame["readings"]["value"].as_i64().unwrap();
                assert_eq!(frame["readings"], json!({"value": *value}));
                if record["oracle"] != *value {
                    errors.push(format!("{index}/{probe}: {record}"));
                }
            }
            // Cross-check only after all six independent captures.
            for probe in [0, 1, 2, 3, 5] {
                let supply = case.stimulus(probe).unwrap().0.available_nl;
                if observed[probe] != i64::from(i64::from(supply) <= observed[4]) {
                    errors.push(format!("{index}/{probe}: inconsistent response to supply"));
                }
            }
        }
        assert!(errors.is_empty(), "{}", errors.join("\n"));
        assert_eq!(streams.len(), bank.len() * 6);
        assert!(run(bank, namespace, bank.len(), 0).is_err());
        assert!(run(bank, namespace, 0, 6).is_err());
    }

    #[test]
    fn unbalanced_readings_are_refused() {
        let bank = cases().unwrap();
        let p = bank[0].coupon;
        let r = p.advance().unwrap();
        for bad in [
            Readings {
                absorbed_after: r.absorbed_after + 1,
                ..r
            },
            Readings {
                available_after: r.available_after + 1,
                ..r
            },
            Readings {
                capacity: r.absorbed_after - 1,
                ..r
            },
            Readings {
                transferred: -1,
                ..r
            },
        ] {
            assert!(check_balance(p, bad).is_err());
        }
    }
}
