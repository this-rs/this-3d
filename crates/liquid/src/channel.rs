//! Fully developed flow between two stationary, no-slip plates.
//! The explicit diffusion step matches `web/src/viscous-channel.js`.
use this_3d_lattice::read::Error;

const MAX_SPEED: f64 = 1e6;
const MAX_DIFFUSION_NUMBER: f64 = 0.45;
const MAX_SUBSTEPS: usize = 256;

fn invalid(field: &str) -> Error {
    Error(format!("Invalid viscous-channel {field}"))
}

/// Longitudinal velocity sampled at evenly spaced nodes across the gap.
#[derive(Clone, Debug)]
pub struct Channel {
    spacing: f64,
    rate: f64,
    acceleration: f64,
    time: f64,
    velocity: Vec<f64>,
    staged: Vec<f64>,
    spare: Vec<f64>,
}

impl Channel {
    /// Gap in metres, kinematic viscosity in m²/s and acceleration in m/s².
    /// An initial profile in m/s includes both wall nodes. Omit it for rest.
    pub fn new(
        gap: f64,
        kinematic_viscosity: f64,
        acceleration: f64,
        intervals: usize,
        initial_velocity: Option<Vec<f64>>,
    ) -> Result<Self, Error> {
        if !(1e-4..=1e3).contains(&gap) {
            return Err(invalid("gap"));
        }
        if !(1e-9..=10.).contains(&kinematic_viscosity) {
            return Err(invalid("kinematicViscosity"));
        }
        if !(-1e3..=1e3).contains(&acceleration) {
            return Err(invalid("acceleration"));
        }
        if !(2..=4096).contains(&intervals) {
            return Err(invalid("intervals"));
        }
        let spacing = gap / intervals as f64;
        let n = intervals + 1;
        let mut velocity = initial_velocity.unwrap_or_else(|| vec![0.; n]);
        if velocity.len() != n {
            return Err(invalid("initialVelocity length"));
        }
        for (i, v) in velocity.iter_mut().enumerate() {
            if !(-MAX_SPEED..=MAX_SPEED).contains(v) {
                return Err(invalid(&format!("initialVelocity[{i}]")));
            }
            if *v == 0. {
                *v = 0.; // The web solver normalizes negative zero.
            }
        }
        if velocity[0] != 0. || velocity[intervals] != 0. {
            return Err(invalid("stationary no-slip wall velocities"));
        }
        Ok(Self {
            spacing,
            rate: kinematic_viscosity / (spacing * spacing),
            acceleration,
            time: 0.,
            velocity,
            staged: vec![0.; n],
            spare: vec![0.; n],
        })
    }

    pub fn time(&self) -> f64 {
        self.time
    }

    pub fn spacing(&self) -> f64 {
        self.spacing
    }

    pub fn velocity(&self) -> &[f64] {
        &self.velocity
    }

    /// Return the number of diffusion substeps. A rejected step leaves the
    /// clock and the entire velocity profile unchanged.
    pub fn advance(&mut self, seconds: f64) -> Result<usize, Error> {
        if !(1e-9..=60.).contains(&seconds) {
            return Err(invalid("duration"));
        }
        let end = self.time + seconds;
        if !end.is_finite() || end <= self.time {
            return Err(invalid("clock"));
        }
        let substeps = (seconds * self.rate / MAX_DIFFUSION_NUMBER).ceil() as usize;
        if substeps > MAX_SUBSTEPS {
            return Err(invalid("diffusion substep budget"));
        }
        let dt = seconds / substeps as f64;
        let r = self.rate * dt;
        let forcing = dt * self.acceleration;
        for step in 0..substeps {
            let u = if step == 0 {
                &self.velocity
            } else {
                &self.staged
            };
            for i in 1..u.len() - 1 {
                let value = u[i] + r * (u[i - 1] - 2. * u[i] + u[i + 1]) + forcing;
                if !(-MAX_SPEED..=MAX_SPEED).contains(&value) {
                    return Err(invalid("computed velocity bounds"));
                }
                self.spare[i] = value;
            }
            std::mem::swap(&mut self.staged, &mut self.spare);
        }
        std::mem::swap(&mut self.velocity, &mut self.staged);
        self.time = end;
        Ok(substeps)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_channel_started_from_rest_approaches_plane_poiseuille_flow() {
        let (gap, nu, a) = (1., 0.2, 0.8);
        let mut channel = Channel::new(gap, nu, a, 32, None).unwrap();
        for _ in 0..80 {
            assert!(channel.advance(0.1).unwrap() > 1);
            assert_eq!(channel.velocity()[0], 0.);
            assert_eq!(channel.velocity()[32], 0.);
        }
        assert!((channel.time() - 8.).abs() < 2e-14);
        for (i, &v) in channel.velocity().iter().enumerate() {
            let y = i as f64 * channel.spacing();
            let expected = a * y * (gap - y) / (2. * nu);
            assert!((v - expected).abs() < 1e-7);
        }
        let flux = channel.spacing() * channel.velocity().iter().sum::<f64>();
        assert!((flux - a * gap.powi(3) / (12. * nu)).abs() < 0.00034);
    }

    #[test]
    fn a_sine_mode_decays_at_second_order_under_diffusive_refinement() {
        let error = |n: usize| {
            let mode = |i: usize| (std::f64::consts::PI * i as f64 / n as f64).sin();
            let mut profile: Vec<_> = (0..=n).map(mode).collect();
            profile[n] = 0.;
            let mut channel = Channel::new(1., 0.1, 0., n, Some(profile)).unwrap();
            let steps = n * n / 4;
            for _ in 0..steps {
                assert_eq!(channel.advance(1. / steps as f64).unwrap(), 1);
            }
            let exact = (-0.1 * std::f64::consts::PI.powi(2)).exp();
            (channel.velocity()[n / 2] - exact).abs()
        };
        let (coarse, medium, fine) = (error(16), error(32), error(64));
        assert!(medium < 0.26 * coarse && fine < 0.26 * medium);
    }

    #[test]
    fn a_late_refusal_leaves_no_partial_profile_or_time() {
        let mut profile = vec![999600.; 11];
        profile[0] = 0.;
        profile[10] = 0.;
        let mut channel = Channel::new(1., 0.01, 500., 10, Some(profile.clone())).unwrap();
        // The middle crosses the speed limit on the third substep.
        let error = channel.advance(1.).unwrap_err();
        assert_eq!(
            error.to_string(),
            "Invalid viscous-channel computed velocity bounds"
        );
        assert_eq!(channel.velocity(), profile);
        assert_eq!(channel.time(), 0.);
        assert_eq!(channel.advance(0.1).unwrap(), 1);
        assert_eq!(channel.velocity()[5], 999650.);
    }
}
