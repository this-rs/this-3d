//! Matter and fire laws ported from obrain-demo `world/matter.js` and `world/laws.js`.
//!
//! Pure, `no_std` and allocation-free: a charge is a fixed array of masses (kg) indexed by
//! [`Substance`]. Reactions are balanced by element, so `react` conserves mass once the
//! gases drawn from the air are counted. [`Hearth::step`] advances a fire by `dt` seconds
//! and returns a per-step mass and heat balance that closes exactly.

/// Elements and their molar masses (g/mol).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Element {
    H,
    C,
    O,
    Al,
    Si,
    Ca,
    Fe,
    Cu,
    Sn,
}

impl Element {
    pub const fn molar(self) -> f64 {
        match self {
            Element::H => 1.008,
            Element::C => 12.011,
            Element::O => 15.999,
            Element::Al => 26.982,
            Element::Si => 28.085,
            Element::Ca => 40.078,
            Element::Fe => 55.845,
            Element::Cu => 63.546,
            Element::Sn => 118.71,
        }
    }
}

macro_rules! substances {
    ($($id:ident),* $(,)?) => {
        /// Every substance of the world (JS ids kept, `O2`/`CO2`/`CO` renamed in Rust case).
        #[derive(Clone, Copy, Debug, PartialEq, Eq)]
        #[repr(u8)]
        pub enum Substance { $($id),* }
        impl Substance {
            pub const ALL: [Substance; [$(Substance::$id),*].len()] = [$(Substance::$id),*];
        }
    };
}
substances!(
    Bois,
    Fibre,
    Charbon,
    Granit,
    Calcaire,
    Sable,
    Argile,
    TerreCuite,
    ChauxVive,
    ChauxEteinte,
    Eau,
    Hematite,
    Fer,
    Malachite,
    OxydeCuivre,
    Cuivre,
    Cassiterite,
    Etain,
    Bronze,
    O2,
    Co2,
    Co,
    Vapeur
);

pub const SUBSTANCE_COUNT: usize = Substance::ALL.len();

/// Mechanical and thermal data. Strengths in MPa, `e` in GPa, `fusion` in °C, `rho` in kg/m³.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Props {
    pub name: &'static str,
    pub formula: &'static [(Element, u8)],
    pub rho: f64,
    pub gas: bool,
    pub compression: Option<f64>,
    pub traction: Option<f64>,
    pub flexion: Option<f64>,
    pub e: Option<f64>,
    pub fusion: Option<f64>,
}

const fn p(name: &'static str, formula: &'static [(Element, u8)], rho: f64) -> Props {
    Props {
        name,
        formula,
        rho,
        gas: false,
        compression: None,
        traction: None,
        flexion: None,
        e: None,
        fusion: None,
    }
}
const fn solid(
    mut s: Props,
    c: Option<f64>,
    t: Option<f64>,
    f: Option<f64>,
    e: Option<f64>,
    fu: Option<f64>,
) -> Props {
    s.compression = c;
    s.traction = t;
    s.flexion = f;
    s.e = e;
    s.fusion = fu;
    s
}
const fn gas(mut s: Props) -> Props {
    s.gas = true;
    s
}

use Element::*;
const N: Option<f64> = None;
const fn v(x: f64) -> Option<f64> {
    Some(x)
}

impl Substance {
    pub const fn props(self) -> Props {
        match self {
            Substance::Bois => solid(
                p("bois de chêne", &[(C, 6), (H, 10), (O, 5)], 700.0),
                v(50.0),
                v(90.0),
                v(80.0),
                v(11.0),
                N,
            ),
            Substance::Fibre => solid(
                p("fibre végétale", &[(C, 6), (H, 10), (O, 5)], 400.0),
                N,
                v(300.0),
                N,
                v(20.0),
                N,
            ),
            Substance::Charbon => solid(
                p("charbon de bois", &[(C, 1)], 300.0),
                v(2.0),
                v(0.5),
                v(0.5),
                v(1.0),
                N,
            ),
            Substance::Granit => solid(
                p("granit", &[(Si, 1), (O, 2)], 2700.0),
                v(150.0),
                v(8.0),
                v(12.0),
                v(50.0),
                v(1700.0),
            ),
            Substance::Calcaire => solid(
                p("calcaire", &[(Ca, 1), (C, 1), (O, 3)], 2600.0),
                v(80.0),
                v(5.0),
                v(8.0),
                v(40.0),
                N,
            ),
            Substance::Sable => solid(
                p("sable", &[(Si, 1), (O, 2)], 1600.0),
                N,
                N,
                N,
                N,
                v(1700.0),
            ),
            Substance::Argile => solid(
                p("argile crue", &[(Al, 2), (Si, 2), (O, 9), (H, 4)], 1800.0),
                v(2.0),
                v(0.2),
                v(0.3),
                v(0.5),
                N,
            ),
            Substance::TerreCuite => solid(
                p("terre cuite", &[(Al, 2), (Si, 2), (O, 7)], 1900.0),
                v(25.0),
                v(3.0),
                v(6.0),
                v(15.0),
                v(1600.0),
            ),
            Substance::ChauxVive => solid(
                p("chaux vive", &[(Ca, 1), (O, 1)], 1100.0),
                N,
                N,
                N,
                N,
                v(2600.0),
            ),
            Substance::ChauxEteinte => p("chaux éteinte", &[(Ca, 1), (O, 2), (H, 2)], 1000.0),
            Substance::Eau => p("eau", &[(H, 2), (O, 1)], 1000.0),
            Substance::Hematite => solid(
                p("minerai de fer (hématite)", &[(Fe, 2), (O, 3)], 5000.0),
                v(60.0),
                v(5.0),
                N,
                N,
                N,
            ),
            Substance::Fer => solid(
                p("fer", &[(Fe, 1)], 7870.0),
                v(250.0),
                v(300.0),
                v(300.0),
                v(200.0),
                v(1538.0),
            ),
            Substance::Malachite => solid(
                p(
                    "minerai de cuivre (malachite)",
                    &[(Cu, 2), (C, 1), (O, 5), (H, 2)],
                    3900.0,
                ),
                v(40.0),
                v(4.0),
                N,
                N,
                N,
            ),
            Substance::OxydeCuivre => p("oxyde de cuivre", &[(Cu, 1), (O, 1)], 6300.0),
            Substance::Cuivre => solid(
                p("cuivre", &[(Cu, 1)], 8960.0),
                v(200.0),
                v(210.0),
                v(200.0),
                v(120.0),
                v(1085.0),
            ),
            Substance::Cassiterite => solid(
                p("minerai d'étain (cassitérite)", &[(Sn, 1), (O, 2)], 6900.0),
                v(80.0),
                v(5.0),
                N,
                N,
                N,
            ),
            Substance::Etain => solid(
                p("étain", &[(Sn, 1)], 7300.0),
                v(20.0),
                v(20.0),
                v(20.0),
                v(50.0),
                v(232.0),
            ),
            Substance::Bronze => solid(
                p("bronze", &[(Cu, 7), (Sn, 1)], 8800.0),
                v(350.0),
                v(300.0),
                v(300.0),
                v(110.0),
                v(950.0),
            ),
            Substance::O2 => gas(p("dioxygène", &[(O, 2)], 1.4)),
            Substance::Co2 => gas(p("dioxyde de carbone", &[(C, 1), (O, 2)], 2.0)),
            Substance::Co => gas(p("monoxyde de carbone", &[(C, 1), (O, 1)], 1.25)),
            Substance::Vapeur => gas(p("vapeur d'eau", &[(H, 2), (O, 1)], 0.6)),
        }
    }
    pub const fn idx(self) -> usize {
        self as usize
    }
    pub const fn is_gas(self) -> bool {
        self.props().gas
    }
    /// g/mol.
    pub fn molar_mass(self) -> f64 {
        self.props()
            .formula
            .iter()
            .map(|&(el, n)| el.molar() * n as f64)
            .sum()
    }
}

/// Masses in kg, one slot per substance.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Masses(pub [f64; SUBSTANCE_COUNT]);

impl Default for Masses {
    fn default() -> Self {
        Masses([0.0; SUBSTANCE_COUNT])
    }
}

impl Masses {
    pub fn get(&self, s: Substance) -> f64 {
        self.0[s.idx()]
    }
    pub fn add(&mut self, s: Substance, kg: f64) {
        self.0[s.idx()] += kg;
    }
    pub fn with(mut self, s: Substance, kg: f64) -> Self {
        self.add(s, kg);
        self
    }
    pub fn total(&self) -> f64 {
        self.0.iter().sum()
    }
    pub fn solids(&self) -> f64 {
        Substance::ALL
            .iter()
            .filter(|s| !s.is_gas())
            .map(|&s| self.get(s))
            .sum()
    }
    /// Kilograms of each element contained (indexed like `Element as usize`).
    pub fn elements(&self) -> [f64; 9] {
        let mut out = [0.0; 9];
        for s in Substance::ALL {
            let moles = self.get(s) * 1000.0 / s.molar_mass();
            for &(el, n) in s.props().formula {
                out[el as usize] += moles * n as f64 * el.molar() / 1000.0;
            }
        }
        out
    }
}

/// Air requirement of a reaction (`air` in JS: undefined, true, false).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Air {
    Any,
    Open,
    Covered,
}

/// A balanced reaction in moles. `min_c`: minimal temperature; `mj`: MJ per kg of charge.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Reaction {
    pub id: &'static str,
    pub name: &'static str,
    pub inputs: &'static [(Substance, u8)],
    pub outputs: &'static [(Substance, u8)],
    pub min_c: f64,
    pub air: Air,
    pub slow: bool,
    pub mj: f64,
}

use Substance as S;
const fn r(
    id: &'static str,
    name: &'static str,
    inputs: &'static [(Substance, u8)],
    outputs: &'static [(Substance, u8)],
    min_c: f64,
    mj: f64,
) -> Reaction {
    Reaction {
        id,
        name,
        inputs,
        outputs,
        min_c,
        air: Air::Any,
        slow: false,
        mj,
    }
}

pub const REACTIONS: [Reaction; 9] = [
    Reaction {
        air: Air::Covered,
        ..r(
            "pyrolyse",
            "carbonisation du bois",
            &[(S::Bois, 1)],
            &[(S::Charbon, 6), (S::Vapeur, 5)],
            350.0,
            0.5,
        )
    },
    r(
        "calcination",
        "cuisson du calcaire",
        &[(S::Calcaire, 1)],
        &[(S::ChauxVive, 1), (S::Co2, 1)],
        850.0,
        1.8,
    ),
    r(
        "extinction",
        "extinction de la chaux",
        &[(S::ChauxVive, 1), (S::Eau, 1)],
        &[(S::ChauxEteinte, 1)],
        -50.0,
        0.0,
    ),
    Reaction {
        slow: true,
        ..r(
            "prise",
            "prise de la chaux à l'air",
            &[(S::ChauxEteinte, 1), (S::Co2, 1)],
            &[(S::Calcaire, 1), (S::Vapeur, 1)],
            -50.0,
            0.0,
        )
    },
    r(
        "cuisson",
        "cuisson de l'argile",
        &[(S::Argile, 1)],
        &[(S::TerreCuite, 1), (S::Vapeur, 2)],
        600.0,
        0.9,
    ),
    r(
        "fer",
        "réduction du minerai de fer",
        &[(S::Hematite, 1), (S::Charbon, 3)],
        &[(S::Fer, 2), (S::Co, 3)],
        1200.0,
        3.0,
    ),
    r(
        "grillage",
        "grillage de la malachite",
        &[(S::Malachite, 1)],
        &[(S::OxydeCuivre, 2), (S::Co2, 1), (S::Vapeur, 1)],
        300.0,
        0.4,
    ),
    r(
        "cuivre",
        "réduction du cuivre",
        &[(S::OxydeCuivre, 2), (S::Charbon, 1)],
        &[(S::Cuivre, 2), (S::Co2, 1)],
        1090.0,
        1.2,
    ),
    r(
        "etain",
        "réduction de l'étain",
        &[(S::Cassiterite, 1), (S::Charbon, 2)],
        &[(S::Etain, 1), (S::Co, 2)],
        900.0,
        2.0,
    ),
];

/// Combustion of a fuel in air (absent from the JS model, where fuel simply vanishes).
pub const BURN_WOOD: Reaction = Reaction {
    air: Air::Open,
    ..r(
        "combustion_bois",
        "combustion du bois",
        &[(S::Bois, 1), (S::O2, 6)],
        &[(S::Co2, 6), (S::Vapeur, 5)],
        250.0,
        0.0,
    )
};
pub const BURN_CHARCOAL: Reaction = Reaction {
    air: Air::Open,
    ..r(
        "combustion_charbon",
        "combustion du charbon",
        &[(S::Charbon, 1), (S::O2, 1)],
        &[(S::Co2, 1)],
        250.0,
        0.0,
    )
};

/// Result of a reaction on a charge.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Outcome {
    pub left: Masses,
    pub made: Masses,
    /// Gas inputs taken from the air (kg); `left + made == charge + air_drawn`.
    pub air_drawn: f64,
    pub moles: f64,
}

impl Reaction {
    /// Largest extent (moles) the non-gas inputs of `charge` allow.
    pub fn max_moles(&self, charge: &Masses) -> f64 {
        let mut m = f64::INFINITY;
        for &(s, n) in self.inputs.iter().filter(|(s, _)| !s.is_gas()) {
            let x = charge.get(s) * 1000.0 / s.molar_mass() / n as f64;
            if x < m {
                m = x;
            }
        }
        m
    }

    /// Run exactly `moles` (clamped to what the charge allows). Gas inputs come from the air.
    pub fn react_moles(&self, charge: &Masses, moles: f64) -> Option<Outcome> {
        let moles = moles.min(self.max_moles(charge));
        if moles.is_nan() || moles <= 0.0 {
            return None;
        }
        let mut left = *charge;
        let mut air_drawn = 0.0;
        for &(s, n) in self.inputs {
            let kg = moles * n as f64 * s.molar_mass() / 1000.0;
            if s.is_gas() {
                air_drawn += kg;
            } else {
                let slot = &mut left.0[s.idx()];
                // The limiting reagent may undershoot by rounding: clamp, never go negative.
                *slot = if *slot - kg < 1e-12 { 0.0 } else { *slot - kg };
            }
        }
        let mut made = Masses::default();
        for &(s, n) in self.outputs {
            made.add(s, moles * n as f64 * s.molar_mass() / 1000.0);
        }
        Some(Outcome {
            left,
            made,
            air_drawn,
            moles,
        })
    }

    /// Port of JS `react`: the scarcest reagent limits, nothing is lost.
    pub fn react(&self, charge: &Masses) -> Option<Outcome> {
        self.react_moles(charge, f64::INFINITY)
    }
}

// ---------- laws.js : chaleur ----------

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Fuel {
    Bois,
    Charbon,
}

impl Fuel {
    /// MJ/kg.
    pub const fn calorific(self) -> f64 {
        match self {
            Fuel::Bois => 16.0,
            Fuel::Charbon => 30.0,
        }
    }
    pub const fn substance(self) -> Substance {
        match self {
            Fuel::Bois => S::Bois,
            Fuel::Charbon => S::Charbon,
        }
    }
    pub const fn combustion(self) -> Reaction {
        match self {
            Fuel::Bois => BURN_WOOD,
            Fuel::Charbon => BURN_CHARCOAL,
        }
    }
}

/// Ambient temperature (°C) and charge heat capacity (MJ/kg/K) from `fuelNeeded`.
pub const AMBIENT_C: f64 = 20.0;
pub const HEAT_CAPACITY_MJ: f64 = 0.9 / 1000.0;

/// Fire temperature: fuel, a furnace that keeps heat, a bellows.
pub fn fire_temperature(fuel: Fuel, furnace: bool, bellows: bool) -> f64 {
    (match fuel {
        Fuel::Bois => 750.0,
        Fuel::Charbon => 950.0,
    }) + if furnace { 200.0 } else { 0.0 }
        + if bellows { 250.0 } else { 0.0 }
}

/// Fraction of the released heat that reaches the charge.
pub fn efficiency(furnace: bool) -> f64 {
    if furnace { 0.2 } else { 0.05 }
}

/// Fuel (kg) needed to bring `charge_kg` to `temperature` and run a reaction of `reaction_mj` MJ/kg.
pub fn fuel_needed(
    fuel: Fuel,
    furnace: bool,
    charge_kg: f64,
    temperature: f64,
    reaction_mj: f64,
) -> f64 {
    let useful = charge_kg * (HEAT_CAPACITY_MJ * (temperature - AMBIENT_C) + reaction_mj);
    useful / (fuel.calorific() * efficiency(furnace))
}

/// Reaction a fire drives on a charge (same rule as world.js `chauffer`).
pub fn select_reaction(
    charge: &Masses,
    temperature: f64,
    covered: bool,
) -> Result<&'static Reaction, Option<&'static Reaction>> {
    let mut first = None;
    for r in REACTIONS.iter() {
        let air_ok = r.air != Air::Covered || covered;
        let present = r
            .inputs
            .iter()
            .all(|&(s, _)| s.is_gas() || charge.get(s) > 0.0);
        if r.slow || r.min_c <= 0.0 || !air_ok || !present {
            continue;
        }
        if r.min_c <= temperature {
            return Ok(r);
        }
        if first.is_none() {
            first = Some(r);
        }
    }
    Err(first)
}

// ---------- pas de temps ----------

/// Default burn rate (kg of fuel per second). Not in the JS model, which is instantaneous.
pub const BURN_RATE: f64 = 0.01;

/// A fire heating a charge, advanced by fixed steps.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Hearth {
    pub fuel: Fuel,
    pub fuel_kg: f64,
    pub furnace: bool,
    pub bellows: bool,
    pub covered: bool,
    pub burn_rate: f64,
    pub charge: Masses,
    /// Gases produced (combustion and charge), kept apart from the charge.
    pub exhaust: Masses,
    pub charge_c: f64,
    /// Initial charge mass: the heat capacity basis, as in `fuelNeeded`.
    pub charge_kg0: f64,
    pub reaction: Option<&'static Reaction>,
    /// Extent still to run and total extent (moles), and MJ per mole.
    pub moles_left: f64,
    pub mj_per_mole: f64,
}

/// Balances of one step. `released == sensible + reaction + lost`;
/// `fuel_burned + air_drawn == (charge + exhaust after) - (charge + exhaust before)` in kg.
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct StepReport {
    pub fuel_burned: f64,
    pub air_drawn: f64,
    pub released_mj: f64,
    pub sensible_mj: f64,
    pub reaction_mj: f64,
    pub lost_mj: f64,
    pub moles: f64,
}

impl Hearth {
    pub fn new(
        fuel: Fuel,
        fuel_kg: f64,
        furnace: bool,
        bellows: bool,
        covered: bool,
        charge: Masses,
    ) -> Self {
        let temperature = fire_temperature(fuel, furnace, bellows);
        let reaction = select_reaction(&charge, temperature, covered).ok();
        let charge_kg0 = charge.total();
        let (moles_left, mj_per_mole) = match reaction {
            Some(r) => {
                let m = r.max_moles(&charge);
                (m, if m > 0.0 { r.mj * charge_kg0 / m } else { 0.0 })
            }
            None => (0.0, 0.0),
        };
        Hearth {
            fuel,
            fuel_kg,
            furnace,
            bellows,
            covered,
            burn_rate: BURN_RATE,
            charge,
            exhaust: Masses::default(),
            charge_c: AMBIENT_C,
            charge_kg0,
            reaction,
            moles_left,
            mj_per_mole,
        }
    }

    pub fn temperature(&self) -> f64 {
        fire_temperature(self.fuel, self.furnace, self.bellows)
    }
    pub fn done(&self) -> bool {
        self.reaction.is_none() || self.moles_left <= 0.0
    }
    pub fn mass(&self) -> f64 {
        self.charge.total() + self.exhaust.total()
    }

    /// Burn fuel for `dt` seconds: heat the charge up to the reaction threshold, drive the
    /// reaction, then heat up to the fire temperature; the rest is lost to the surroundings.
    pub fn step(&mut self, dt: f64) -> StepReport {
        let mut rep = StepReport::default();
        let burned = (self.burn_rate * dt).min(self.fuel_kg).max(0.0);
        if burned <= 0.0 {
            return rep;
        }
        self.fuel_kg -= burned;
        let mut fuel_mass = Masses::default().with(self.fuel.substance(), burned);
        if let Some(o) = self.fuel.combustion().react(&fuel_mass) {
            fuel_mass = o.left; // rounding residue only
            for i in 0..SUBSTANCE_COUNT {
                self.exhaust.0[i] += o.made.0[i] + fuel_mass.0[i];
            }
            rep.air_drawn += o.air_drawn;
        }
        rep.fuel_burned = burned;
        rep.released_mj = burned * self.fuel.calorific();
        let mut useful = rep.released_mj * efficiency(self.furnace || self.covered);
        let cap = self.charge_kg0 * HEAT_CAPACITY_MJ;
        let heat = |to: f64, useful: &mut f64, charge_c: &mut f64, sensible: &mut f64| {
            if cap <= 0.0 || *charge_c >= to {
                return;
            }
            let need = cap * (to - *charge_c);
            // Snap to the target when the heat covers it, so rounding never strands the charge 1 ulp short.
            let q = if *useful >= need {
                *charge_c = to;
                need
            } else {
                *charge_c += *useful / cap;
                *useful
            };
            *useful -= q;
            *sensible += q;
        };
        let top = self.temperature();
        if let Some(r) = self.reaction.filter(|_| self.moles_left > 0.0) {
            heat(
                r.min_c.min(top),
                &mut useful,
                &mut self.charge_c,
                &mut rep.sensible_mj,
            );
            if self.charge_c >= r.min_c {
                let moles = if self.mj_per_mole > 0.0 {
                    (useful / self.mj_per_mole).min(self.moles_left)
                } else {
                    self.moles_left
                };
                if let Some(o) = r.react_moles(&self.charge, moles) {
                    let q = o.moles * self.mj_per_mole;
                    useful -= q;
                    rep.reaction_mj += q;
                    rep.moles = o.moles;
                    self.charge = o.left;
                    // Never promise more extent than the charge still holds (rounding of the limiting reagent).
                    self.moles_left = (self.moles_left - o.moles).min(r.max_moles(&self.charge));
                    if self.moles_left < 1e-12 {
                        self.moles_left = 0.0;
                    }
                    rep.air_drawn += o.air_drawn;
                    for s in Substance::ALL {
                        let kg = o.made.get(s);
                        if s.is_gas() {
                            self.exhaust.add(s, kg)
                        } else {
                            self.charge.add(s, kg)
                        }
                    }
                }
            }
        }
        heat(top, &mut useful, &mut self.charge_c, &mut rep.sensible_mj);
        rep.lost_mj = rep.released_mj - rep.sensible_mj - rep.reaction_mj;
        rep
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn close(a: f64, b: f64, tol: f64) -> bool {
        (a - b).abs() <= tol * (1.0 + a.abs().max(b.abs()))
    }

    #[test]
    fn every_reaction_is_balanced_by_element() {
        for r in REACTIONS.iter().chain([BURN_WOOD, BURN_CHARCOAL].iter()) {
            let mut a = [0i32; 9];
            for &(s, n) in r.inputs {
                for &(el, k) in s.props().formula {
                    a[el as usize] += (n * k) as i32;
                }
            }
            for &(s, n) in r.outputs {
                for &(el, k) in s.props().formula {
                    a[el as usize] -= (n * k) as i32;
                }
            }
            assert_eq!(a, [0; 9], "{}", r.id);
        }
    }

    #[test]
    fn react_conserves_mass_and_elements() {
        let charge = Masses::default()
            .with(S::Hematite, 10.0)
            .with(S::Charbon, 3.0)
            .with(S::Granit, 1.0);
        for r in REACTIONS.iter() {
            let charge = Substance::ALL.iter().fold(charge, |m, &s| m.with(s, 0.7));
            let o = r.react(&charge).unwrap();
            let after = o.left.total() + o.made.total();
            assert!(
                close(after, charge.total() + o.air_drawn, 1e-12),
                "{}",
                r.id
            );
            let (mut before_el, after_l, after_m) =
                (charge.elements(), o.left.elements(), o.made.elements());
            for &(s, n) in r.inputs.iter().filter(|(s, _)| s.is_gas()) {
                let kg = o.moles * n as f64 * s.molar_mass() / 1000.0;
                let air = Masses::default().with(s, kg).elements();
                for i in 0..9 {
                    before_el[i] += air[i];
                }
            }
            for i in 0..9 {
                assert!(
                    close(after_l[i] + after_m[i], before_el[i], 1e-12),
                    "{} el {}",
                    r.id,
                    i
                );
            }
        }
    }

    #[test]
    fn scarcest_reagent_limits_like_js() {
        // 1 kg hématite needs 3 mol C per mol: 1000/159.687*3*12.011 g ≈ 0.2257 kg charbon.
        let charge = Masses::default()
            .with(S::Hematite, 1.0)
            .with(S::Charbon, 1.0);
        let o = REACTIONS[5].react(&charge).unwrap();
        assert_eq!(o.left.get(S::Hematite), 0.0);
        assert!(close(o.left.get(S::Charbon), 1.0 - 0.225_646, 1e-5));
        assert!(close(o.made.get(S::Fer), 2.0 * 55.845 / 159.687, 1e-9));
        assert!(
            REACTIONS[5]
                .react(&Masses::default().with(S::Hematite, 1.0))
                .is_none()
        );
    }

    #[test]
    fn fire_laws_match_fixed_examples() {
        assert_eq!(fire_temperature(Fuel::Bois, false, false), 750.0);
        assert_eq!(fire_temperature(Fuel::Charbon, true, true), 1400.0);
        // useful = 10 * (0.9*830/1000 + 1.8) = 25.47 MJ ; / (30 * 0.2)
        assert!(close(
            fuel_needed(Fuel::Charbon, true, 10.0, 850.0, 1.8),
            25.47 / 6.0,
            1e-12
        ));
        let ok = select_reaction(&Masses::default().with(S::Calcaire, 1.0), 950.0, false);
        assert_eq!(ok.map(|r| r.id), Ok("calcination"));
        let too_cold = select_reaction(
            &Masses::default()
                .with(S::Hematite, 1.0)
                .with(S::Charbon, 1.0),
            950.0,
            false,
        );
        assert_eq!(too_cold.err().flatten().map(|r| r.id), Some("fer"));
        let uncovered = select_reaction(&Masses::default().with(S::Bois, 1.0), 950.0, false);
        assert_eq!(uncovered, Err(None));
    }

    fn run(mut h: Hearth, dt: f64, steps: usize) -> Hearth {
        for _ in 0..steps {
            let (m0, fuel0) = (h.mass(), h.fuel_kg);
            let rep = h.step(dt);
            // Mass balance per step: what entered (fuel + air) is in the charge or the exhaust.
            assert!(close(h.mass() - m0, rep.fuel_burned + rep.air_drawn, 1e-9));
            assert!(close(fuel0 - h.fuel_kg, rep.fuel_burned, 1e-12));
            // Heat balance per step.
            assert!(rep.sensible_mj >= 0.0 && rep.reaction_mj >= 0.0 && rep.lost_mj >= -1e-12);
            assert!(close(
                rep.released_mj,
                rep.sensible_mj + rep.reaction_mj + rep.lost_mj,
                1e-12
            ));
            assert!(h.charge_c <= h.temperature() + 1e-9);
        }
        h
    }

    #[test]
    fn stepped_calcination_closes_mass_and_heat_each_step() {
        let charge = Masses::default().with(S::Calcaire, 10.0);
        let h0 = Hearth::new(Fuel::Charbon, 20.0, true, false, false, charge);
        let total0 = h0.mass() + h0.fuel_kg;
        let h = run(h0, 1.0 / 60.0, 60 * 600);
        assert!(h.done());
        assert!(close(
            h.charge.get(S::ChauxVive),
            10.0 * S::ChauxVive.molar_mass() / S::Calcaire.molar_mass(),
            1e-6
        ));
        // Exhaust CO2 = calcination CO2 + combustion CO2 of the charcoal burned.
        let burned = 20.0 - h.fuel_kg;
        let co2 = 10.0 * 44.009 / S::Calcaire.molar_mass() + burned * 44.009 / 12.011;
        assert!(close(h.exhaust.get(S::Co2), co2, 1e-6));
        // Global: charge + exhaust + fuel left = start + O2 drawn from the air.
        let o2 = burned * 31.998 / 12.011;
        assert!(close(h.mass() + h.fuel_kg, total0 + o2, 1e-9));
        assert!(h.charge_c > 850.0);
    }

    #[test]
    fn stepped_fuel_matches_fuel_needed() {
        let charge = Masses::default().with(S::Calcaire, 10.0);
        let mut h = Hearth::new(Fuel::Charbon, 50.0, true, false, false, charge);
        let (mut burned, mut air, mut heat_in) = (0.0, 0.0, 0.0);
        let m0 = h.mass();
        while !h.done() {
            let rep = h.step(0.01);
            burned += rep.fuel_burned;
            air += rep.air_drawn;
            heat_in += rep.sensible_mj + rep.reaction_mj;
        }
        let need = fuel_needed(Fuel::Charbon, true, 10.0, 850.0, 1.8);
        assert!(
            (burned - need).abs() <= BURN_RATE * 0.01 + 1e-9,
            "{burned} vs {need}"
        );
        assert!(close(
            heat_in,
            10.0 * (HEAT_CAPACITY_MJ * 830.0 + 1.8),
            1e-6
        ));
        assert!(close(h.mass(), m0 + burned + air, 1e-9));
    }

    #[test]
    fn cold_fire_only_loses_heat_and_no_fuel_no_change() {
        let charge = Masses::default()
            .with(S::Hematite, 2.0)
            .with(S::Charbon, 1.0);
        let h = run(
            Hearth::new(Fuel::Bois, 5.0, false, false, false, charge),
            0.5,
            2000,
        );
        assert!(h.reaction.is_none());
        assert_eq!(h.charge, charge);
        assert!(close(h.charge_c, 750.0, 1e-9));
        let mut empty = Hearth::new(Fuel::Bois, 0.0, false, false, false, charge);
        assert_eq!(empty.step(1.0), StepReport::default());
    }
}
