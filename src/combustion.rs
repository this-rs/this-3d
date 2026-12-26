//! Complete combustion of a metered dry fuel, optionally carrying water.
//! Masses in kg, time in seconds, energy in joules. See docs/combustion.md.
use crate::chimie::{Element, Fuel as HearthFuel};

/// Oxygen mass fraction of dry air. Other gases pass through unchanged.
pub const AIR_OXYGEN: f64 = 0.232;
/// Heat liquid water from 20 °C to 100 °C and evaporate it at 1 atm.
pub const DRYING_J_PER_KG: f64 = 4_180.0 * 80.0 + 2_257_000.0;
const C: f64 = Element::C.molar();
const H: f64 = Element::H.molar();
const O: f64 = Element::O.molar();
// At exact stoichiometry, (rate * ratio) * dt and (rate * dt) * ratio
// can differ by a few last bits. Avoid reporting throttling or a ghost flame.
const NEAR_FULL: f64 = 1.0 - 4.0 * f64::EPSILON;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Fuel {
    Wood,
    Charcoal,
    Ethanol,
    Methane,
    Propane,
    Wax,
}

/// Element counts per formula unit and dry-fuel coefficients.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Properties {
    pub carbon: u8,
    pub hydrogen: u8,
    pub oxygen: u8,
    pub molar_mass_g: f64,
    /// Lower heating value in MJ/kg, with product water as vapour.
    pub lhv_mj_kg: f64,
    pub oxygen_kg_per_kg: f64,
    pub air_kg_per_kg: f64,
}

impl Fuel {
    pub const ALL: [Self; 6] = [
        Self::Wood,
        Self::Charcoal,
        Self::Ethanol,
        Self::Methane,
        Self::Propane,
        Self::Wax,
    ];

    pub const fn properties(self) -> Properties {
        let (carbon, hydrogen, oxygen, lhv_mj_kg) = match self {
            Self::Wood => (6, 10, 5, HearthFuel::Bois.calorific()),
            Self::Charcoal => (1, 0, 0, HearthFuel::Charbon.calorific()),
            Self::Ethanol => (2, 6, 1, 26.8),
            Self::Methane => (1, 4, 0, 50.0),
            Self::Propane => (3, 8, 0, 46.35),
            Self::Wax => (25, 52, 0, 43.0),
        };
        let (c, h, o) = (carbon as f64, hydrogen as f64, oxygen as f64);
        let molar_mass_g = c * C + h * H + o * O;
        let oxygen_kg_per_kg = (c + h / 4.0 - o / 2.0) * (2.0 * O) / molar_mass_g;
        Properties {
            carbon,
            hydrogen,
            oxygen,
            molar_mass_g,
            lhv_mj_kg,
            oxygen_kg_per_kg,
            air_kg_per_kg: oxygen_kg_per_kg / AIR_OXYGEN,
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Error {
    InvalidMass,
    InvalidMoisture,
    InvalidAir,
    InvalidFeed,
    InvalidTime,
    NumericalRange,
}

#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct Balance {
    /// Dry mass converted to gas.
    pub burned_kg: f64,
    /// Remaining wet stock at the end of the interval.
    pub remaining_kg: f64,
    /// Total supplied dry air, including inert gas.
    pub air_kg: f64,
    /// Consumed oxygen only.
    pub oxygen_kg: f64,
    pub excess_oxygen_kg: f64,
    pub co2_kg: f64,
    /// All water vapour, including evaporated moisture.
    pub water_kg: f64,
    pub evaporated_kg: f64,
    pub released_j: f64,
    pub drying_j: f64,
    /// Released energy after removing the cost of drying.
    pub net_j: f64,
    /// For cumulative balances, at least one step was air limited.
    pub air_limited: bool,
}

#[derive(Clone, Copy, Debug, PartialEq)]
struct Charge {
    props: Properties,
    mass: f64,
    moisture: f64,
    dry: f64,
}

impl Charge {
    fn new(fuel: Fuel, mass: f64, moisture: f64) -> Result<Self, Error> {
        if !(mass > 0.0 && mass <= 1e6) {
            return Err(Error::InvalidMass);
        }
        if !(0.0..=0.8).contains(&moisture)
            || (moisture != 0.0 && !matches!(fuel, Fuel::Wood | Fuel::Charcoal))
        {
            return Err(Error::InvalidMoisture);
        }
        let dry = mass * (1.0 - moisture);
        if !dry.is_normal() {
            return Err(Error::NumericalRange);
        }
        Ok(Self {
            props: fuel.properties(),
            mass,
            moisture,
            dry,
        })
    }

    fn remaining(&self, burned: f64) -> f64 {
        if burned == 0.0 {
            self.mass
        } else {
            ((self.dry - burned) / (1.0 - self.moisture)).clamp(0.0, self.mass)
        }
    }

    /// Products and heat depend linearly on dry extent. Use the same
    /// equations for a batch, a single step and the accumulated extent.
    fn products(&self, burned: f64, air: f64, limited: bool) -> Balance {
        let p = self.props;
        let available = air * AIR_OXYGEN;
        let needed = burned * p.oxygen_kg_per_kg;
        let oxygen = if needed >= available * NEAR_FULL {
            available
        } else {
            needed
        };
        let co2 = burned * (f64::from(p.carbon) * (C + 2.0 * O) / p.molar_mass_g);
        let water = burned * (f64::from(p.hydrogen) / 2.0 * (2.0 * H + O) / p.molar_mass_g);
        let evaporated = burned / (1.0 - self.moisture) * self.moisture;
        let released = burned * (p.lhv_mj_kg * 1e6);
        let drying = evaporated * DRYING_J_PER_KG;
        Balance {
            burned_kg: burned,
            remaining_kg: self.remaining(burned),
            air_kg: air,
            oxygen_kg: oxygen,
            excess_oxygen_kg: available - oxygen,
            co2_kg: co2,
            water_kg: water + evaporated,
            evaporated_kg: evaporated,
            released_j: released,
            drying_j: drying,
            net_j: released - drying,
            air_limited: limited,
        }
    }

    fn burn(&self, demand: f64, air: f64) -> Result<Balance, Error> {
        if air > 0.0 && !(air * AIR_OXYGEN).is_normal() {
            return Err(Error::NumericalRange);
        }
        let limited = air < demand * self.props.air_kg_per_kg * NEAR_FULL;
        let burned = if limited {
            air / self.props.air_kg_per_kg
        } else {
            demand
        };
        if demand > 0.0 && air > 0.0 && !burned.is_normal() {
            return Err(Error::NumericalRange);
        }
        let out = self.products(burned, air, limited);
        if burned > 0.0 && self.moisture > 0.0 && !out.evaporated_kg.is_normal() {
            return Err(Error::NumericalRange);
        }
        Ok(out)
    }
}

/// Burn up to `mass_kg` of wet stock in the given mass of dry air.
/// `None` supplies exactly the air required. Moisture is water / wet mass.
pub fn combustion(
    fuel: Fuel,
    mass_kg: f64,
    moisture: f64,
    air_kg: Option<f64>,
) -> Result<Balance, Error> {
    let charge = Charge::new(fuel, mass_kg, moisture)?;
    let air = air_kg.unwrap_or(charge.dry * charge.props.air_kg_per_kg);
    if !(0.0..=1e9).contains(&air) {
        return Err(Error::InvalidAir);
    }
    charge.burn(charge.dry, air)
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Step {
    pub balance: Balance,
    /// Mean net thermal power over the requested interval, including any idle tail.
    pub power_w: f64,
    /// State after this interval.
    pub lit: bool,
}

// Compensate repeated small steps, especially near exhaustion.
#[derive(Clone, Copy, Debug, Default, PartialEq)]
struct Sum {
    value: f64,
    correction: f64,
}
impl Sum {
    fn add(&mut self, amount: f64) {
        if amount == 0.0 {
            return;
        }
        let y = amount - self.correction;
        let next = self.value + y;
        self.correction = (next - self.value) - y;
        self.value = next;
    }
}

/// A finite, uniform charge. Unused air leaves on each step. The caller
/// prescribes the dry feed limit and air supply, both in kg/s.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Fire {
    charge: Charge,
    burned: Sum,
    air: Sum,
    limited: bool,
    lit: bool,
}

impl Fire {
    /// A new fire starts unlit.
    pub fn new(fuel: Fuel, mass_kg: f64, moisture: f64) -> Result<Self, Error> {
        Ok(Self {
            charge: Charge::new(fuel, mass_kg, moisture)?,
            burned: Sum::default(),
            air: Sum::default(),
            limited: false,
            lit: false,
        })
    }
    pub fn remaining_kg(&self) -> f64 {
        self.charge.remaining(self.burned.value)
    }
    pub fn lit(&self) -> bool {
        self.lit
    }
    pub fn ignite(&mut self) -> bool {
        self.lit = self.remaining_kg() > 0.0;
        self.lit
    }
    pub fn stop(&mut self) {
        self.lit = false;
    }
    pub fn totals(&self) -> Balance {
        self.charge
            .products(self.burned.value, self.air.value, self.limited)
    }
    /// No combustion until ignition. Zero feed, zero air, or exhaustion
    /// extinguishes the fire. A refused step leaves all state untouched.
    pub fn step(&mut self, dt: f64, feed_kg_s: f64, air_kg_s: f64) -> Result<Step, Error> {
        if !(dt > 0.0 && dt <= 60.0) {
            return Err(Error::InvalidTime);
        }
        if !(0.0..=1e6).contains(&feed_kg_s) {
            return Err(Error::InvalidFeed);
        }
        if !(0.0..=1e6).contains(&air_kg_s) {
            return Err(Error::InvalidAir);
        }
        let feed = feed_kg_s * dt;
        let air = air_kg_s * dt;
        if (feed_kg_s > 0.0 && !feed.is_normal()) || (air_kg_s > 0.0 && !air.is_normal()) {
            return Err(Error::NumericalRange);
        }
        let left = self.charge.dry - self.burned.value;
        let demand = if self.lit { feed.min(left) } else { 0.0 };
        let mut balance = self.charge.burn(demand, air)?;
        let power_w = balance.net_j / dt;
        if !power_w.is_finite() {
            return Err(Error::NumericalRange);
        }
        self.air.add(air);
        self.burned.add(balance.burned_kg);
        if balance.burned_kg >= left || self.burned.value >= self.charge.dry * NEAR_FULL {
            self.burned.value = self.charge.dry;
        }
        self.limited |= balance.air_limited;
        balance.remaining_kg = self.remaining_kg();
        self.lit = balance.burned_kg > 0.0 && balance.remaining_kg > 0.0;
        Ok(Step {
            balance,
            power_w,
            lit: self.lit,
        })
    }
}
