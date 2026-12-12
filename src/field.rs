//! Two scalar concentrations on a closed grid of cubic, cell-centred volumes.
//!
//! [`Grid::step`] diffuses each species independently, then converts A ⇌ B
//! locally in a one-for-one exchange. [`Grid::step_with_flow`] adds passive
//! transport on prescribed MAC faces before the same operations. The sum of
//! both concentrations times the cell volume is conserved up to rounding.
//! No heat balance, external sources or particular real substance is implied.

mod transport;
pub use transport::{Flow, TransportError};

/// A box with reflecting (zero normal flux) walls on all six sides.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Grid {
    /// Cell counts along X, Y, Z. A singleton axis contributes no flux.
    pub size: [usize; 3],
    /// Side of a cell in metres.
    pub spacing: f64,
    /// Diffusivities of A and B in m²/s.
    pub diffusion: [f64; 2],
    /// First-order conversion rates A → B and B → A, respectively, in s⁻¹.
    pub rates: [f64; 2],
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Error {
    InvalidGrid,
    InvalidLength,
    InvalidTimeStep,
    InvalidCoefficient,
    InvalidConcentration,
    /// Diffusive outflow would exceed the available concentration.
    UnstableStep,
    /// A positive intermediate coefficient cannot be represented as a normal f64.
    NumericalRange,
}

impl Grid {
    /// Required number of f64 values in each buffer (both species).
    pub fn len_values(&self) -> Result<usize, Error> {
        self.size
            .into_iter()
            .try_fold(2usize, usize::checked_mul)
            .filter(|&n| n != 0)
            .ok_or(Error::InvalidGrid)
    }

    /// Advance by `dt` seconds using first-order operator splitting.
    ///
    /// Both slices have exactly [`Self::len_values`] entries. The first half is
    /// A, then B, both with offset `x + nx * (y + ny * z)`. The caller can swap
    /// buffers on success. A rejected step leaves both buffers unchanged.
    ///
    /// Diffusion is explicit Euler with a shared conductance across each
    /// internal face. For each diffusivity D require `d * (D * dt / h²) <= 1`,
    /// where `h = spacing` and `d = sum(min(size[i] - 1, 2))` is the maximum
    /// neighbour count. Conversion uses backward Euler, unconditionally
    /// nonnegative but still requiring time refinement for accuracy.
    ///
    /// Times and lengths must be finite and positive, coefficients finite and
    /// nonnegative. Squared spacing, positive scaled coefficients and nonzero
    /// reaction weights must be normal. Concentrations must be in
    /// `[0, f64::MAX / 8]` to leave headroom for the six neighbours and exchange.
    pub fn step(&self, dt: f64, input: &[f64], output: &mut [f64]) -> Result<(), Error> {
        let n = self.len_values()?;
        if input.len() != n || output.len() != n {
            return Err(Error::InvalidLength);
        }
        if !(self.spacing.is_finite() && self.spacing > 0.0) {
            return Err(Error::InvalidGrid);
        }
        if !(dt.is_finite() && dt > 0.0) {
            return Err(Error::InvalidTimeStep);
        }
        if !self
            .diffusion
            .iter()
            .chain(&self.rates)
            .all(|&v| v.is_finite() && v >= 0.0)
        {
            return Err(Error::InvalidCoefficient);
        }

        let h2 = self.spacing * self.spacing;
        if !h2.is_normal() {
            return Err(Error::NumericalRange);
        }
        let scaled = |value: f64, divisor: f64| {
            let product = value * dt;
            let coefficient = product / divisor;
            if value != 0.0 && !(product.is_normal() && coefficient.is_normal()) {
                return Err(Error::NumericalRange);
            }
            Ok(coefficient)
        };
        let [da, db] = self.diffusion;
        let wa = scaled(da, h2)?;
        let wb = scaled(db, h2)?;
        let degree: usize = self.size.iter().map(|&s| (s - 1).min(2)).sum();
        if degree as f64 * wa.max(wb) > 1.0 {
            return Err(Error::UnstableStep);
        }

        // Invert the local 2×2 system once. Compute retained fractions
        // directly, since 1 - transferred can round to zero for fast rates.
        let forward = scaled(self.rates[0], 1.0)?;
        let reverse = scaled(self.rates[1], 1.0)?;
        let denominator = 1.0 + (forward + reverse);
        let aa = (1.0 + reverse) / denominator;
        let ba = reverse / denominator;
        let ab = forward / denominator;
        let bb = (1.0 + forward) / denominator;
        if !aa.is_normal()
            || !bb.is_normal()
            || (forward > 0.0 && !ab.is_normal())
            || (reverse > 0.0 && !ba.is_normal())
        {
            return Err(Error::NumericalRange);
        }
        validate_concentrations(input)?;

        let [nx, ny, nz] = self.size;
        let (a, b) = input.split_at(n / 2);
        let (out_a, out_b) = output.split_at_mut(n / 2);
        for z in 0..nz {
            for y in 0..ny {
                for x in 0..nx {
                    let i = x + nx * (y + ny * z);
                    let mut count = 0;
                    let mut sum_a = 0.0;
                    let mut sum_b = 0.0;
                    let mut include = |j| {
                        count += 1;
                        sum_a += a[j];
                        sum_b += b[j];
                    };
                    for (pos, size, stride) in [(x, nx, 1), (y, ny, nx), (z, nz, nx * ny)] {
                        if pos > 0 {
                            include(i - stride);
                        }
                        if pos + 1 < size {
                            include(i + stride);
                        }
                    }
                    // Separate retained and incoming terms to avoid cancellation
                    // at the stability boundary. No clamping or renormalisation.
                    let a_star = (1.0 - count as f64 * wa) * a[i] + wa * sum_a;
                    let b_star = (1.0 - count as f64 * wb) * b[i] + wb * sum_b;
                    out_a[i] = aa * a_star + ba * b_star;
                    out_b[i] = ab * a_star + bb * b_star;
                }
            }
        }
        Ok(())
    }
}

fn validate_concentrations(values: &[f64]) -> Result<(), Error> {
    if values.iter().all(|c| (0.0..=f64::MAX / 8.0).contains(c)) {
        Ok(())
    } else {
        Err(Error::InvalidConcentration)
    }
}
