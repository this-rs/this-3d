use super::{Error, Grid, validate_concentrations};
use crate::{fluid::FluidError, fluid3d};

/// Prescribed, stationary-in-time face speeds for one field step.
/// The caller may supply a different flow at the next step.
#[derive(Clone, Copy, Debug)]
pub struct Flow<'a> {
    /// Same dimensions and spacing as the field, all axes bounded by walls.
    pub grid: &'a fluid3d::Grid,
    /// X, Y, Z normal velocities in m/s in the MAC grid's face layout.
    pub velocity: [&'a [f64]; 3],
    /// Maximum sum of outgoing Courant numbers per cell, in (0,1].
    pub max_cfl: f64,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum TransportError {
    /// Incompatible dimensions, spacing or boundary conditions.
    GridMismatch,
    Flow(FluidError),
    Field(Error),
}

impl Grid {
    /// Advect both concentrations, diffuse, then react, for `dt` seconds.
    ///
    /// The donor-cell pass uses the same face layout, local flux balance
    /// and outgoing CFL checks as [`fluid3d::Grid::advect_fraction`]. Values
    /// are concentrations in the range accepted by [`Grid::step`], including
    /// values above one. The scheme is first-order and numerically diffusive.
    /// A pressure projection that met only an RMS tolerance can still fail
    /// local balance. No velocity correction, pressure or feedback is applied.
    ///
    /// Input, output and scratch each require exactly [`Grid::len_values`]
    /// entries. On failure only scratch may change. The caller retains
    /// ownership of any prior, independently committed fluid step.
    pub fn step_with_flow(
        &self,
        dt: f64,
        input: &[f64],
        output: &mut [f64],
        flow: Flow<'_>,
        scratch: &mut [f64],
    ) -> Result<(), TransportError> {
        use TransportError::*;
        if !flow.grid.matches_closed_box(self.size, self.spacing) {
            return Err(GridMismatch);
        }
        let count = self.len_values().map_err(Field)?;
        if input.len() != count || output.len() != count || scratch.len() != count {
            return Err(Field(Error::InvalidLength));
        }
        if !(dt > 0.0 && dt.is_finite()) {
            return Err(Field(Error::InvalidTimeStep));
        }
        validate_concentrations(input).map_err(Field)?;
        let n = flow.grid.cell_count();
        for (src, dst) in input.chunks_exact(n).zip(scratch.chunks_exact_mut(n)) {
            flow.grid
                .concentration_candidate(src, flow.velocity, dt, flow.max_cfl, dst)
                .map_err(Flow)?;
        }
        self.step(dt, scratch, output).map_err(Field)
    }
}
