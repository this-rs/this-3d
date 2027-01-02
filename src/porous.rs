//! Bounded planar capillary uptake with a finite, well-mixed liquid supply.
//! This is an imbibition model, not an outlet boundary or a Richards solver.

/// Homogeneous, horizontal porous patch with a sharp wetting front.
/// All quantities use SI. Capacity is the newly fillable pore volume, not
/// the bulk solid volume. The liquid is incompressible, with constant viscosity.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Patch {
    thickness: f64,
    void_area: f64,
    capacity: f64,
    diffusivity: f64,
}

/// Volumes of the same liquid, before or after a committed transfer.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Inventory {
    available: f64,
    absorbed: f64,
}

/// Accepted liquid transfer in m³ and wet-front depth in m.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Uptake {
    pub transferred: f64,
    pub wet_depth: f64,
}

/// Snapshot of one committed step. All volumes in m³, duration in s.
/// The uptake also gives the wet depth in m.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Transfer {
    pub before: Inventory,
    pub after: Inventory,
    pub duration: f64,
    pub capacity: f64,
    pub uptake: Uptake,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum UptakeError {
    Material,
    Inventory,
    TimeStep,
}

impl Patch {
    /// Area (m²), thickness (m), fillable porosity (dimensionless),
    /// intrinsic permeability (m²), wetting suction (Pa), viscosity (Pa·s).
    /// Zero permeability or suction is allowed and gives an impermeable or
    /// undriven control. Negative suction (drainage) is not part of this model.
    pub fn new(
        area: f64,
        thickness: f64,
        fillable_porosity: f64,
        permeability: f64,
        suction: f64,
        viscosity: f64,
    ) -> Result<Self, UptakeError> {
        if !(1e-12..=1e6).contains(&area)
            || !(1e-6..=1e3).contains(&thickness)
            || !(1e-6..=1.).contains(&fillable_porosity)
            || !(0. ..=1e-2).contains(&permeability)
            || !(0. ..=1e9).contains(&suction)
            || !(1e-8..=1e6).contains(&viscosity)
        {
            return Err(UptakeError::Material);
        }
        let void_area = area * fillable_porosity;
        Ok(Self {
            thickness,
            void_area,
            capacity: void_area * thickness,
            diffusivity: permeability * suction / (viscosity * fillable_porosity),
        })
    }

    pub fn capacity(self) -> f64 {
        self.capacity
    }

    /// Advance once and report the transition to a caller-owned observer.
    /// No callback runs on rejection. A failed observer cannot undo a transfer.
    pub fn advance_observed<T>(
        self,
        inventory: &mut Inventory,
        dt: f64,
        observe: impl FnOnce(Transfer) -> T,
    ) -> Result<(Uptake, T), UptakeError> {
        let before = *inventory;
        let uptake = self.advance(inventory, dt)?;
        let result = observe(Transfer {
            before,
            after: *inventory,
            duration: dt,
            capacity: self.capacity(),
            uptake,
        });
        Ok((uptake, result))
    }

    /// Take one backward-Euler step of x dx/dt = D, with x the wet depth.
    /// Solve d(x + d) = D dt monotonically, limiting d by remaining pore
    /// space and liquid supply. No state publication occurs on rejection.
    pub fn advance(self, inventory: &mut Inventory, dt: f64) -> Result<Uptake, UptakeError> {
        if !(0. ..=3600.).contains(&dt) {
            return Err(UptakeError::TimeStep);
        }
        if inventory.absorbed > self.capacity {
            return Err(UptakeError::Inventory);
        }
        let bound = inventory.available.min(self.capacity - inventory.absorbed);
        let x = inventory.absorbed / self.void_area;
        let target = self.diffusivity * dt;
        if bound == 0. || target == 0. {
            return Ok(Uptake {
                transferred: 0.,
                wet_depth: x.min(self.thickness),
            });
        }
        let limit = bound / self.void_area;
        let requested = if limit * (x + limit) <= target {
            bound
        } else {
            // Search in volume so both resource bounds stay explicit. Retain
            // the lower root bracket, never the overshooting upper bracket.
            let (mut lo, mut hi) = (0., bound);
            for _ in 0..64 {
                let mid = lo + (hi - lo) * 0.5;
                if mid == lo || mid == hi {
                    break;
                }
                let d = mid / self.void_area;
                if d * (x + d) <= target {
                    lo = mid;
                } else {
                    hi = mid;
                }
            }
            lo
        };
        let mut absorbed = (inventory.absorbed + requested).min(self.capacity);
        let mut transferred = absorbed - inventory.absorbed;
        if transferred > inventory.available {
            // requested <= available, so only an upward-rounded credit can
            // overdraw the supply. Its predecessor is at or below the exact
            // sum and at least the old balance. Recompute the same debit from
            // that credit, leaving any unrepresentable residue in the supply.
            absorbed = absorbed.next_down();
            transferred = absorbed - inventory.absorbed;
        }
        // Never credit the patch if the reservoir cannot record the debit.
        let available = inventory.available - transferred;
        if transferred > inventory.available
            || (transferred > 0. && available == inventory.available)
        {
            return Ok(Uptake {
                transferred: 0.,
                wet_depth: x.min(self.thickness),
            });
        }
        *inventory = Inventory {
            available,
            absorbed,
        };
        Ok(Uptake {
            transferred,
            wet_depth: (absorbed / self.void_area).min(self.thickness),
        })
    }
}

impl Inventory {
    /// Accept absolute water volumes (m³). The patch validates capacity on use.
    pub fn new(available: f64, absorbed: f64) -> Result<Self, UptakeError> {
        if !(0. ..=1e12).contains(&available) || !(0. ..=1e12).contains(&absorbed) {
            return Err(UptakeError::Inventory);
        }
        Ok(Self {
            available,
            absorbed,
        })
    }

    pub fn available(self) -> f64 {
        self.available
    }

    pub fn absorbed(self) -> f64 {
        self.absorbed
    }
}
