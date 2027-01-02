//! Optional host bridge for [committed porous transfers](this_3d::porous::Transfer).
//! The solver remains independent of serialization and receipt inspection.
use serde::{Deserialize, Serialize};
use this_3d::porous::{Inventory, Patch, Transfer, UptakeError};

mod inspect;
pub use inspect::inspect;

/// Parameters of a single step on a horizontal coupon, in fixed units.
/// Permeability is in nm², viscosity in µPa·s and both volumes in nL.
#[derive(Clone, Copy, Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Input {
    pub area_mm2: u32,
    pub thickness_um: u32,
    pub porosity_permille: u32,
    pub permeability_nm2: u32,
    pub suction_pa: u32,
    pub viscosity_upas: u32,
    pub duration_ms: u32,
    pub available_nl: u32,
    pub absorbed_nl: u32,
}

impl Input {
    /// Advance the native model once from the supplied initial state.
    pub fn advance(self) -> Result<Readings, UptakeError> {
        // Keep the entire pore volume within 10^12 nL for this wire format.
        if self.area_mm2 > 1_000_000 || self.thickness_um > 1_000_000 {
            return Err(UptakeError::Material);
        }
        let patch = Patch::new(
            f64::from(self.area_mm2) / 1e6,
            f64::from(self.thickness_um) / 1e6,
            f64::from(self.porosity_permille) / 1e3,
            f64::from(self.permeability_nm2) / 1e18,
            f64::from(self.suction_pa),
            f64::from(self.viscosity_upas) / 1e6,
        )?;
        let mut inventory = Inventory::new(
            f64::from(self.available_nl) / 1e12,
            f64::from(self.absorbed_nl) / 1e12,
        )?;
        let (_, readings) = patch.advance_observed(
            &mut inventory,
            f64::from(self.duration_ms) / 1e3,
            Readings::try_from,
        )?;
        readings
    }
}

/// Integer measurements of simulated state. All volumes in nL, depth in µm.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
pub struct Readings {
    pub available_before: i64,
    pub absorbed_before: i64,
    pub available_after: i64,
    pub absorbed_after: i64,
    pub transferred: i64,
    pub capacity: i64,
    pub wet_depth: i64,
}

impl TryFrom<Transfer> for Readings {
    type Error = UptakeError;

    /// Can be passed directly to `Patch::advance_observed`. Refuse an
    /// out-of-range transition rather than silently saturating integer codes.
    fn try_from(t: Transfer) -> Result<Self, Self::Error> {
        let volume = |v: f64| {
            if (0.0..=1.0).contains(&v) {
                Ok((v * 1e12).round() as i64)
            } else {
                Err(UptakeError::Inventory)
            }
        };
        if !(0.0..=1.0).contains(&t.uptake.wet_depth) {
            return Err(UptakeError::Material);
        }
        Ok(Self {
            available_before: volume(t.before.available())?,
            absorbed_before: volume(t.before.absorbed())?,
            available_after: volume(t.after.available())?,
            absorbed_after: volume(t.after.absorbed())?,
            transferred: volume(t.uptake.transferred)?,
            capacity: volume(t.capacity)?,
            wet_depth: (t.uptake.wet_depth * 1e6).round() as i64,
        })
    }
}

/// Provenance supplied by the owning host. The same object can have
/// successive versions. The receiver enforces ordering across captures.
#[derive(Clone, Copy, Debug, Serialize)]
pub struct Stamp<'a> {
    pub object: &'a str,
    pub version: u64,
    pub context: &'a str,
    pub stream: &'a str,
    pub epoch: u64,
    pub capture: u64,
    pub tick: u64,
    pub hz: u64,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum CaptureError {
    Stamp,
    Physics(UptakeError),
}

/// Build a transport record by running the supplied step once. Reference
/// readings, thresholds and receipt status are deliberately absent.
pub fn capture(stamp: Stamp<'_>, input: Input) -> Result<serde_json::Value, CaptureError> {
    let named = |s: &str| !s.trim().is_empty() && s.len() <= 1024;
    if !stamp.object.starts_with("3d/")
        || stamp.object[3..].trim().is_empty()
        || ![stamp.object, stamp.context, stamp.stream]
            .into_iter()
            .all(named)
        || stamp.version == 0
        || stamp.hz == 0
    {
        return Err(CaptureError::Stamp);
    }
    let readings = input.advance().map_err(CaptureError::Physics)?;
    let mut record = serde_json::json!(stamp);
    record["input"] = serde_json::json!(input);
    record["readings"] = serde_json::json!(readings);
    Ok(record)
}
