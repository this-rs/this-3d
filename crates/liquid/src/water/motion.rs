//! Prescribed vertical motion of a closed reach. Displacements are linear
//! over the ramp, followed by a fixed bed.
use super::{Error, Grid, Water};

#[derive(Clone, Debug)]
pub struct BedMotion {
    pub offsets: Vec<f64>,
    pub duration: f64,
    /// Water density (kg/m³). Set this to enable load and work accounting.
    pub density: Option<f64>,
}

/// Downward forces in N and energies in J over the one-metre span.
#[derive(Clone, Debug, PartialEq)]
pub struct Hydrostatics {
    pub total_downward_load: f64,
    pub actuated_downward_load: f64,
    pub work_on_water: f64,
    pub kinetic_energy: f64,
    pub potential_energy: f64,
    pub energy_residual: f64,
}

impl BedMotion {
    pub(super) fn validate(&self, g: &Grid) -> Result<(), Error> {
        if g.nz != 1 || !g.reflect || g.allow_dry {
            return Err(g.error("bedMotion requires a closed strictly wet reach"));
        }
        if !(0.001..=600.).contains(&self.duration) {
            return Err(g.error("bedMotion duration"));
        }
        if self.density.is_some_and(|d| !(1.0..=25000.).contains(&d)) {
            return Err(g.error("bedMotion hydrostaticDensity"));
        }
        if self.offsets.len() != g.nx {
            return Err(g.error("bedMotion offsets"));
        }
        for (&offset, base) in self.offsets.iter().zip(&g.bed) {
            if !(-1.0..=1.).contains(&offset)
                || offset.abs() > self.duration
                || !(-1e4..=1e4).contains(&(base + offset))
            {
                return Err(g.error("bedMotion stroke bounds"));
            }
        }
        Ok(())
    }

    pub(super) fn fraction(&self, time: f64) -> f64 {
        (time / self.duration).min(1.)
    }
}

impl Water {
    pub fn bed_elevation(&self) -> Vec<f64> {
        let mut bed = self.grid.bed.clone();
        if let Some(motion) = &self.grid.motion {
            let f = motion.fraction(self.time);
            for (b, d) in bed.iter_mut().zip(&motion.offsets) {
                *b += d * f;
            }
        }
        bed
    }

    pub fn hydrostatics(&self) -> Option<Hydrostatics> {
        let motion = self.grid.motion.as_ref()?;
        let mass = motion.density? * self.grid.dx;
        let weight = self.grid.gravity * mass;
        let f = motion.fraction(self.time);
        let (mut total, mut actuated, mut kinetic, mut potential) = (0., 0., 0., 0.);
        for i in 0..self.grid.nx {
            let h = self.state.h[i];
            let q = self.state.x[i];
            total += h;
            if motion.offsets[i] != 0. {
                actuated += h;
            }
            kinetic += (q / h) * q / 2.;
            potential += h * (self.grid.bed[i] + motion.offsets[i] * f + h / 2.);
        }
        let kinetic_energy = mass * kinetic;
        let potential_energy = weight * potential;
        Some(Hydrostatics {
            total_downward_load: weight * total,
            actuated_downward_load: weight * actuated,
            work_on_water: self.work,
            kinetic_energy,
            potential_energy,
            energy_residual: kinetic_energy + potential_energy - self.initial_energy - self.work,
        })
    }
}
