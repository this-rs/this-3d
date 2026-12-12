#![no_std]
#![forbid(unsafe_code)]
//! Callable fitted-planar force/pressure substep. No geometry or clock advance.
//! See SPEC.md for physical, arithmetic, indexing and transaction contracts.
mod certificate;
mod geometry;
mod incidence;
mod projection;
mod stage;

pub use certificate::{Interval, MomentumStageReport, PressureKind};
pub use geometry::{Axis, Cell, Face, FaceKind, GridSpec, Orientation, PlanarSlab};
pub use stage::prepare_planar_momentum_stage;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Error {
    Geometry,
    Length,
    Index,
    Epoch,
    Input,
    Arithmetic,
    Solver,
    Volume,
    Impulse,
    Work,
    Injected(Fault),
}
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum Fault {
    #[default]
    None,
    AfterForce,
    AfterSolve,
    AfterCorrection,
    AfterPressure,
    AfterCertificate,
    BeforeCommit,
}
#[derive(Clone, Copy, Debug)]
pub struct StageOptions {
    pub atmosphere: f64,
    pub max_iterations: usize,
    pub fault: Fault,
}
impl Default for StageOptions {
    fn default() -> Self {
        Self {
            atmosphere: 0.0,
            max_iterations: 2000,
            fault: Fault::None,
        }
    }
}
#[derive(Clone, Copy)]
pub struct MomentumAtGeometry<'a> {
    pub geometry_epoch: u64,
    pub source_revision: u64,
    pub momentum: &'a [f64],
}
#[derive(Clone, Copy)]
pub struct FaceAcceleration<'a> {
    pub geometry_epoch: u64,
    pub source_revision: u64,
    pub values: &'a [f64],
}
pub struct MomentumStageOutput<'a> {
    pub momentum: &'a mut [f64],
    pub velocity: &'a mut [f64],
    pub body_impulse: &'a mut [f64],
    pub pressure_impulse: &'a mut [f64],
    pub wall_impulse: &'a mut [f64],
    pub atmosphere_impulse: &'a mut [f64],
    pub impulse_upper: &'a mut [f64],
    pub lambda: &'a mut [f64],
    pub pressure_pa: &'a mut [f64],
    pub volume_upper: &'a mut [f64],
    pub conversion_upper: &'a mut [f64],
    pub report: &'a mut MomentumStageReport,
}
pub(crate) fn checked(x: f64) -> Result<f64, Error> {
    if x.is_finite() && (x == 0.0 || x.is_normal()) {
        Ok(x)
    } else {
        Err(Error::Arithmetic)
    }
}
pub(crate) fn fault(actual: Fault, at: Fault) -> Result<(), Error> {
    if actual == at {
        Err(Error::Injected(at))
    } else {
        Ok(())
    }
}
