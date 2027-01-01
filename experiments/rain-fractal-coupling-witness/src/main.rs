//! Bounded synthetic three-region rain coupling witness. The existing native
//! This descent chooses each supported regime, then a measured detail level.
//! No prediction of individual hair droplets or People dynamics is claimed.
#[path = "../../../crates/liquid/tests/support/rain_patch.rs"]
mod rain_patch;
use rain_patch::{Measurement, native_patch};
use serde_json::{Value, json};
use std::collections::BTreeSet;
use this_inert_generator::descent::{self, Below, Limits, Question, Scales};
use this_inert_generator::resolve::{self, Query, Rule, Theory};
type R<T> = Result<T, String>;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Material {
    ImpermeableFixture,
    EffectiveFibreBundleFixture,
    EffectiveTextileFixture,
    UnknownIndividualFibre,
}
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Regime {
    FilmOnly,
    Soaking,
}
const REGIMES: [Regime; 2] = [Regime::FilmOnly, Regime::Soaking];
const LEVELS: [(usize, usize); 2] = [(12, 4), (24, 8)];
const HOLDOUT: (usize, usize) = (48, 16);
const TICKS: usize = 8;
const VOLUME_EPS_M3: f64 = 1e-13;
const HELD_ERROR_FRACTION: f64 = 0.15; // synthetic acceptance gate, fixed before running
#[derive(Clone, Copy)]
struct Packet {
    id: u64,
    epoch: u64,
    volume_pl: u64,
    contact_admitted: bool,
}
#[derive(Clone)]
struct Region {
    material: Material,
    packets: Vec<Packet>,
}
fn exact_deposits(regions: &[Region], epoch: u64) -> R<Vec<u64>> {
    let mut ids = BTreeSet::new();
    let mut total = 0u64;
    let mut out = Vec::new();
    for r in regions {
        let mut v = 0u64;
        for p in &r.packets {
            if p.epoch != epoch || !p.contact_admitted || p.volume_pl == 0 || !ids.insert(p.id) {
                return Err("unadmitted, stale or duplicate capture".into());
            }
            v = v.checked_add(p.volume_pl).ok_or("volume overflow")?;
        }
        total = total.checked_add(v).ok_or("scene volume overflow")?;
        if v == 0 || v > 10_000_000_000 {
            return Err("outside bounded fixture".into());
        }
        out.push(v);
    }
    if total == 0 {
        return Err("empty capture".into());
    }
    Ok(out)
}
fn m3(pl: u64) -> f64 {
    pl as f64 * 1e-15
}
fn supported(m: Material, r: Regime) -> bool {
    matches!(
        (m, r),
        (Material::ImpermeableFixture, Regime::FilmOnly)
            | (Material::EffectiveFibreBundleFixture, Regime::Soaking)
            | (Material::EffectiveTextileFixture, Regime::Soaking)
    )
}
fn permeability(m: Material) -> Option<f64> {
    match m {
        Material::ImpermeableFixture => Some(0.0),
        Material::EffectiveFibreBundleFixture => Some(2e-13),
        Material::EffectiveTextileFixture => Some(1e-12),
        Material::UnknownIndividualFibre => None,
    }
}
/// Independent conservation and sign oracle. It checks measured native
/// quantities but does not calculate the solver's flow or constitutive law.
fn admissible(m: &Measurement, exact_pl: u64, r: Regime) -> bool {
    let v = m3(exact_pl);
    [
        m.film_m3,
        m.held_m3,
        m.left_m3,
        m.fallen_m3,
        m.dried_m3,
        m.capacity_m3,
        m.film_residual_m3,
        m.pore_residual_m3,
        m.entered_m3,
    ]
    .iter()
    .all(|x| x.is_finite())
        && m.film_m3 >= 0.0
        && m.held_m3 >= 0.0
        && m.held_m3 <= m.capacity_m3
        && m.left_m3 == 0.0
        && m.fallen_m3 == 0.0
        && m.dried_m3 == 0.0
        && m.entered_m3 == 0.0
        && (m.accounted() - v).abs() <= VOLUME_EPS_M3
        && m.film_residual_m3.abs() <= VOLUME_EPS_M3
        && m.pore_residual_m3.abs() <= VOLUME_EPS_M3
        && m.ticks == TICKS
        && match r {
            Regime::FilmOnly => m.held_m3 == 0.0,
            Regime::Soaking => m.held_m3 > 0.0 && m.held_m3 < v,
        }
}
/// This checked logical proof is conditional on independently measured
/// admissibility predicates, not a proof of physical material properties.
fn prove_finite(eligible: &[bool]) -> R<Value> {
    let mut t = Theory::new();
    let target = t.claim("eligible")?;
    let mut labels = Vec::new();
    for (i, &yes) in eligible.iter().enumerate() {
        let l = t.claim(&format!("candidate_{i}"))?;
        t.known(if yes { l } else { !l })?;
        t.implies(l, target)?;
        labels.push(l);
    }
    if eligible.iter().any(|&v| v) {
        t.rule(Rule::when([target]).then_any(labels.iter().copied()))?;
    } else {
        for l in labels {
            t.implies(target, l)?;
        }
    }
    let ans = t.resolve(
        &Query {
            why: vec![target],
            ..Query::default()
        },
        resolve::Limits::DEFAULT,
    );
    let j = ans.json(&t);
    if !ans.known_holds()
        || !ans.matches_theory(&t)
        || j["why"][0]["proved"] != true
        || j["why"][0]["verdict"]
            != if eligible.iter().any(|&v| v) {
                "follows"
            } else {
                "ruled_out"
            }
    {
        return Err("unreplayed candidate proof".into());
    }
    Ok(j)
}
#[derive(Clone, Debug)]
struct Bank {
    volume_pl: u64,
    material: Material,
    regime: Regime,
    holdout: Measurement,
    measured: Vec<Measurement>,
    eligible: Vec<bool>,
}
fn bank(region: &Region, volume_pl: u64) -> R<Bank> {
    let p = permeability(region.material).ok_or("unsupported material")?;
    let regime = if p == 0.0 {
        Regime::FilmOnly
    } else {
        Regime::Soaking
    };
    let measure = |(nx, layers)| native_patch(m3(volume_pl), p, nx, layers, TICKS);
    let holdout = measure(HOLDOUT)?;
    if !admissible(&holdout, volume_pl, regime) {
        return Err("heldout native volume/refusal".into());
    }
    let measured = LEVELS.into_iter().map(measure).collect::<R<Vec<_>>>()?;
    let eligible = measured
        .iter()
        .map(|m| {
            admissible(m, volume_pl, regime)
                && ((m.held_m3 - holdout.held_m3).abs() / m3(volume_pl)) <= HELD_ERROR_FRACTION
        })
        .collect::<Vec<_>>();
    Ok(Bank {
        volume_pl,
        material: region.material,
        regime,
        holdout,
        measured,
        eligible,
    })
}
#[derive(Clone, Copy)]
enum Part {
    Regime(usize),
    Detail(usize),
}
struct Host<'a> {
    banks: &'a [Bank],
    budget_cells: usize,
    modes: Vec<Option<usize>>,
    details: Vec<Option<usize>>,
}
fn exact_one(eligible: &[bool], worth: Vec<i64>) -> Question {
    let ranks = (0..eligible.len() as u32).collect::<Vec<_>>();
    Question {
        worth,
        apart: ranks
            .iter()
            .flat_map(|&a| ranks.iter().filter(move |&&b| b > a).map(move |&b| [a, b]))
            .collect(),
        needs: eligible
            .iter()
            .enumerate()
            .filter(|(_, ok)| !**ok)
            .map(|(i, _)| (i as u32, vec![]))
            .collect(),
        one_of: vec![ranks],
    }
}
impl Scales for Host<'_> {
    type Part = Part;
    fn question(&mut self, p: &Part) -> Question {
        match *p {
            Part::Regime(i) => exact_one(
                &REGIMES.map(|r| supported(self.banks[i].material, r)),
                vec![1, 1],
            ),
            Part::Detail(i) => {
                let b = &self.banks[i];
                let eligible = b
                    .eligible
                    .iter()
                    .zip(&b.measured)
                    .map(|(&ok, m)| ok && m.cells <= self.budget_cells)
                    .collect::<Vec<_>>();
                exact_one(
                    &eligible,
                    b.measured
                        .iter()
                        .map(|m| 10_000_000 - m.cells as i64)
                        .collect(),
                )
            }
        }
    }
    fn settle(&mut self, p: &Part, taken: &[u32]) -> Vec<Below<Part>> {
        match *p {
            Part::Regime(i) => {
                self.modes[i] = Some(taken[0] as usize);
                vec![Below {
                    part: Part::Detail(i),
                    left: 2,
                    because: taken.to_vec(),
                }]
            }
            Part::Detail(i) => {
                self.details[i] = Some(taken[0] as usize);
                vec![]
            }
        }
    }
    fn unsettle(&mut self, p: &Part, _: &[u32]) {
        match *p {
            Part::Regime(i) => self.modes[i] = None,
            Part::Detail(i) => self.details[i] = None,
        }
    }
}
fn solve(banks: &[Bank], budget_cells: usize) -> R<(Vec<usize>, Value)> {
    let mut host = Host {
        banks,
        budget_cells,
        modes: vec![None; banks.len()],
        details: vec![None; banks.len()],
    };
    let roots = (0..banks.len())
        .map(|i| Below {
            part: Part::Regime(i),
            left: 2,
            because: vec![],
        })
        .collect();
    let receipt = descent::descend(
        &mut host,
        roots,
        Limits {
            steps: 100000,
            parts: 32,
            enough: 1,
            ..Default::default()
        },
    )
    .map_err(|e| format!("{e:?}"))?;
    if receipt.scales.len() != 2
        || receipt
            .scales
            .iter()
            .any(|s| s.proved != banks.len() || s.worth != s.most || s.cut != 0 || s.let_be != 0)
    {
        return Err("partial/unproved multiscale selection".into());
    }
    let mut chosen = Vec::new();
    let mut logical = Vec::new();
    for (i, b) in banks.iter().enumerate() {
        if host.modes[i].map(|m| REGIMES[m]) != Some(b.regime) {
            return Err("wrong regime".into());
        }
        let selected = host.details[i].ok_or("detail not selected")?;
        let eligibility = b
            .eligible
            .iter()
            .zip(&b.measured)
            .map(|(&ok, m)| ok && m.cells <= budget_cells)
            .collect::<Vec<_>>();
        let oracle = b
            .measured
            .iter()
            .enumerate()
            .filter(|(j, _)| eligibility[*j])
            .min_by_key(|(_, m)| m.cells)
            .map(|(j, _)| j);
        if Some(selected) != oracle {
            return Err("independent minimum differs".into());
        }
        logical.push(json!({"regime":prove_finite(&REGIMES.map(|r|supported(b.material,r)))?,"detail":prove_finite(&eligibility)?}));
        chosen.push(selected);
    }
    Ok((
        chosen,
        json!({"steps":receipt.steps,"returned":receipt.returned,"scales":receipt.scales.iter().map(|s|json!({"parts":s.parts,"proved":s.proved,"worth":s.worth,"most":s.most})).collect::<Vec<_>>(),"proofs":logical}),
    ))
}
fn fixture() -> Vec<Region> {
    [
        Material::ImpermeableFixture,
        Material::EffectiveFibreBundleFixture,
        Material::EffectiveTextileFixture,
    ]
    .into_iter()
    .enumerate()
    .map(|(i, material)| Region {
        material,
        packets: (0..800)
            .map(|j| Packet {
                id: i as u64 * 1000 + j,
                epoch: 1,
                volume_pl: 2_000_000,
                contact_admitted: true,
            })
            .collect(),
    })
    .collect()
}
// The executable receipt must also exercise the unsupported material, not
// only its test target. Do not construct a fictitious fibre measurement.
fn verify_unknown_material_refusal() -> R<()> {
    let material = Material::UnknownIndividualFibre;
    let eligible = REGIMES.map(|mode| supported(material, mode));
    if permeability(material).is_some()
        || eligible.iter().any(|&v| v)
        || prove_finite(&eligible)?["why"][0]["verdict"] != "ruled_out"
        || exact_one(&eligible, vec![1, 1])
            .choose(0, Limits::default().each)
            .is_ok()
    {
        return Err("unsupported individual fibre admitted".into());
    }
    Ok(())
}
fn demonstrate() -> R<Value> {
    verify_unknown_material_refusal()?;
    let regions = fixture();
    let deposits = exact_deposits(&regions, 1)?;
    let total_pl = regions
        .iter()
        .flat_map(|r| &r.packets)
        .try_fold(0u64, |sum, p| sum.checked_add(p.volume_pl))
        .ok_or("oracle overflow")?;
    if deposits.iter().sum::<u64>() != total_pl {
        return Err("independent packet sum differs".into());
    }
    let banks = regions
        .iter()
        .zip(&deposits)
        .map(|(r, &v)| bank(r, v))
        .collect::<R<Vec<_>>>()?;
    let (selected, proof) = solve(&banks, usize::MAX)?;
    if solve(&banks, 0).is_ok() {
        return Err("impossible budget admitted".into());
    }
    let mut accounted = 0.0;
    let mut records = Vec::new();
    for (b, i) in banks.iter().zip(selected) {
        let m = &b.measured[i];
        if !admissible(m, b.volume_pl, b.regime) {
            return Err("native volume oracle failed".into());
        }
        accounted += m.accounted();
        let mut wrong = m.clone();
        wrong.film_m3 += 1e-7;
        if admissible(&wrong, b.volume_pl, b.regime) {
            return Err("mass creation admitted".into());
        }
        records.push(json!({"material":format!("{:?}",b.material),"regime":format!("{:?}",b.regime),"volume_pl":b.volume_pl,"level":LEVELS[i],"held_m3":m.held_m3,"film_m3":m.film_m3,"holdout_held_m3":b.holdout.held_m3,"accounted_m3":m.accounted()}));
    }
    if (accounted - m3(total_pl)).abs() > VOLUME_EPS_M3 * banks.len() as f64 {
        return Err("global volume mismatch".into());
    }
    Ok(
        json!({"scope":"synthetic effective continuum; prescribed capture only","total_pl":total_pl,"accounted_m3":accounted,"regions":records,"descent":proof,"authority":false}),
    )
}
fn main() -> R<()> {
    println!("{}", demonstrate()?);
    Ok(())
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn actual_native_multiscale() {
        println!("RAIN_FRACTAL_RECEIPT={}", demonstrate().unwrap());
    }
    #[test]
    fn contradictory_and_unknown_inputs_refuse() {
        let mut r = fixture();
        r[1].packets[0].id = r[0].packets[0].id;
        assert!(exact_deposits(&r, 1).is_err());
        let mut r = fixture();
        r[0].packets[0].epoch = 2;
        assert!(exact_deposits(&r, 1).is_err());
        let mut r = fixture();
        r[0].packets[0].contact_admitted = false;
        assert!(exact_deposits(&r, 1).is_err());
        verify_unknown_material_refusal().unwrap();
    }
}
