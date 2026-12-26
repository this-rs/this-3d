//! Fixed-axis watch movement in SI units. The gear train has one degree of
//! freedom after eliminating the no-slip pitch constraints. The second is
//! the balance. Impulses at the pallets couple them only during a lift.
//! Inertias and spring rates describe a demonstrator, not a measured calibre.

use core::f64::consts::TAU;

pub const STEPS_PER_SECOND: u32 = 9600;
pub const TEETH: [u32; 5] = [59, 42, 47, 53, 19];
pub const ESCAPE_TEETH: u32 = 15;
pub const HALF_TOOTH: f64 = TAU / (2 * ESCAPE_TEETH) as f64;
const RATIO: f64 = TEETH[4] as f64 / TEETH[0] as f64;
const FULL: f64 = 12.0; // rad at the barrel
const MAIN: f64 = 1.65e-6; // N m/rad
const BALANCE: f64 = 1.15e-8; // kg m²
const SPIRAL: f64 = BALANCE * (2.5 * TAU) * (2.5 * TAU);
const LIFT: f64 = 0.14; // rad on either side of the impulse pin's centre
const SLOPE: f64 = 2.0 * LIFT / HALF_TOOTH;
const PIVOT: f64 = 1.0e-8; // N m
const DRAG: f64 = 5.0e-9; // N m s/rad
const TRAIN_PIVOT: f64 = 1.4e-7;
const TRAIN_DRAG: f64 = 3.0e-9;

// Reflect each rotor's kinetic energy into the escape coordinate. The
// barrel shares the 59T shaft. The 15T escape star shares the 19T pinion.
const TRAIN: f64 = {
    let inertia = [4.1e-9, 0.84e-9, 1.1e-9, 1.6e-9, 0.08e-9];
    let mut total = 0.0;
    let mut i = 0;
    while i < TEETH.len() {
        let ratio = TEETH[4] as f64 / TEETH[i] as f64;
        total += inertia[i] * ratio * ratio;
        i += 1;
    }
    total
};

/// Angles in radians, speed in radians/second, energy in joules.
/// Lever travel is normalised to [-1, 1], winding to [0, 1].
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Pose {
    pub escape: f64,
    pub balance: f64,
    pub speed: f64,
    pub lever: f64,
    pub beats: u64,
    pub winding: f64,
    pub energy: f64,
    pub locked: bool,
    pub braked: bool,
    pub stopped: bool,
}

/// A tick is always a physical substep. No wall clock or target beat
/// count is consulted by the escapement.
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct Movement {
    winding: f64,
    balance: f64,
    speed: f64,
    travel: f64,
    train_speed: f64,
    beats: u64,
    lifting: bool,
    braked: bool,
}

impl Movement {
    /// Add a fraction of a full wind through the barrel ratchet.
    /// Returns the external work delivered, in joules.
    pub fn wind(&mut self, fraction: f64) -> f64 {
        if !fraction.is_finite() || fraction <= 0.0 {
            return 0.0;
        }
        let before = self.spring_energy();
        self.winding = (self.winding + fraction * FULL).min(FULL);
        self.spring_energy() - before
    }

    /// Discharge the barrel independently. The balance keeps its momentum.
    pub fn discharge(&mut self) -> f64 {
        let removed = self.spring_energy();
        self.winding = 0.0;
        removed
    }

    /// Clamp just the balance. A pallet already in flight can take up the gap.
    pub fn brake(&mut self, applied: bool) {
        self.braked = applied;
        if applied {
            self.speed = 0.0;
        }
    }

    fn direction(&self) -> f64 {
        if self.beats % 2 == 0 { 1.0 } else { -1.0 }
    }

    fn spring_energy(&self) -> f64 {
        0.5 * MAIN * self.winding * self.winding
    }

    pub fn pose(&self) -> Pose {
        Pose {
            escape: self.beats as f64 * HALF_TOOTH + self.travel,
            balance: self.balance,
            speed: self.speed,
            lever: self.direction() * (2.0 * self.travel / HALF_TOOTH - 1.0),
            beats: self.beats,
            winding: self.winding / FULL,
            energy: self.spring_energy()
                + 0.5
                    * (BALANCE * self.speed * self.speed
                        + SPIRAL * self.balance * self.balance
                        + TRAIN * self.train_speed * self.train_speed),
            locked: !self.lifting,
            braked: self.braked,
            stopped: self.at_rest(),
        }
    }

    fn at_rest(&self) -> bool {
        if self.speed != 0.0 || self.train_speed != 0.0 {
            return false;
        }
        let mut next = *self;
        next.step(1.0 / STEPS_PER_SECOND as f64);
        next == *self
    }

    pub fn advance(&mut self, steps: u32) {
        for _ in 0..steps {
            self.step(1.0 / STEPS_PER_SECOND as f64);
        }
    }
    fn step(&mut self, dt: f64) {
        let s = self.direction();
        let x = self.balance * s;
        let v = self.speed * s;
        let torque = MAIN * RATIO * self.winding;
        if !self.lifting
            && !self.braked
            && torque > TRAIN_PIVOT
            && (-LIFT..=LIFT).contains(&x)
            && v >= 0.0
        {
            self.lifting = true;
        }

        // During free swing, solve for mean velocity. Implicit midpoint
        // preserves energy in the undamped oscillator. Use the dissipative
        // contact step instead at direction changes to resolve stiction.
        if !self.lifting && !self.braked {
            let half = dt * 0.5;
            let p = BALANCE * v - half * SPIRAL * x;
            let mean = p.signum() * (p.abs() - PIVOT * half).max(0.0)
                / (BALANCE + half * (DRAG + half * SPIRAL));
            let end = 2.0 * mean - v;
            if end * v > 0.0 {
                self.balance += dt * s * mean;
                self.speed = s * end;
                return;
            }
        }

        // Backward Euler with a Coulomb dead band and viscous pivot drag.
        let mb = BALANCE + dt * (DRAG + dt * SPIRAL);
        let p = BALANCE * v - dt * SPIRAL * x;
        let free = if self.braked {
            0.0
        } else {
            p.signum() * (p.abs() - PIVOT * dt).max(0.0) / mb
        };
        let mut b = free;
        if self.lifting {
            let mt = TRAIN + dt * (TRAIN_DRAG + dt * MAIN * RATIO * RATIO);
            let pt = TRAIN * self.train_speed + dt * (torque - TRAIN_PIVOT);
            // Project the two free velocities in the implicit mass metric.
            // Ratchet and opposite banking stop: 0 <= q' <= remaining/dt.
            // Unilateral fork contact: x' >= SLOPE*q' - gap/dt.
            // The roller can outrun the lever but cannot be pulled by it.
            let gap_rate = (x + LIFT - SLOPE * self.travel).max(0.0) / dt;
            let limit = (HALF_TOOTH - self.travel) / dt;
            let mut q = (pt / mt).clamp(0.0, limit);
            if SLOPE * q > free + gap_rate {
                if self.braked {
                    q = gap_rate / SLOPE;
                } else {
                    // Reduce along the active contact b = SLOPE*q - gap_rate.
                    // Apply dry friction once, to this combined momentum.
                    // Thresholding the isolated balance instead permits creep.
                    let slope2 = SLOPE * SLOPE;
                    let z = SLOPE * pt + slope2 * p - mt * gap_rate;
                    let coupled =
                        z.signum() * (z.abs() - slope2 * PIVOT * dt).max(0.0) / (mt + mb * slope2);
                    q = ((coupled + gap_rate) / SLOPE).clamp(0.0, limit);
                    b = free.max(SLOPE * q - gap_rate);
                }
            }
            self.winding = (self.winding - RATIO * dt * q).max(0.0);
            self.travel += dt * q;
            self.train_speed = q;
            if self.travel >= HALF_TOOTH {
                // Inelastic landing. Index the next tooth only on contact.
                self.train_speed = 0.0;
                self.travel = 0.0;
                self.lifting = false;
                self.beats += 1;
            }
        }
        self.speed = if b == 0.0 { 0.0 } else { s * b };
        self.balance += dt * self.speed;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_weak_barrel_stalls_against_the_fork_and_can_be_rewound() {
        for fraction in [0.022, 0.023, 0.024, 0.025, 0.026, 0.028, 0.03] {
            let mut m = Movement::default();
            m.wind(fraction);
            m.advance(STEPS_PER_SECOND);
            let held = m.pose();
            assert!(held.stopped && !held.braked);
            assert_eq!(held.beats, 0);
            m.advance(STEPS_PER_SECOND);
            assert_eq!(held, m.pose());
            m.wind(0.25);
            m.advance(STEPS_PER_SECOND);
            assert!(m.pose().beats > 0);
        }
    }

    #[test]
    fn free_swing_loses_only_the_work_of_the_bearings() {
        // Stay clear of reversals. Each direction must satisfy the same
        // discrete work/energy identity, to floating-point roundoff.
        for sign in [-1.0, 1.0] {
            let mut m = Movement {
                balance: sign * 0.25,
                speed: sign * 17.0,
                ..Movement::default()
            };
            let initial = m.pose().energy;
            let mut work = 0.0;
            let dt = 1.0 / STEPS_PER_SECOND as f64;
            for _ in 0..STEPS_PER_SECOND / 20 {
                let v0 = m.speed;
                m.advance(1);
                assert!(v0 * m.speed > 0.0);
                let mean = 0.5 * (v0 + m.speed);
                work += dt * (PIVOT * mean.abs() + DRAG * mean * mean);
            }
            assert!((initial - m.pose().energy - work).abs() < 1e-12 * initial);
        }
    }

    #[test]
    fn only_external_work_starts_an_empty_movement() {
        let mut m = Movement::default();
        for invalid in [f64::NAN, f64::INFINITY, -1.0, 0.0] {
            assert_eq!(m.wind(invalid), 0.0);
        }
        m.advance(STEPS_PER_SECOND);
        assert!(m.pose().stopped);
        assert_eq!(m.pose().energy, 0.0);
        assert_eq!(m.wind(0.5), 0.5 * MAIN * (FULL / 2.0) * (FULL / 2.0));
        m.wind(2.0);
        assert_eq!(m.wind(1.0), 0.0);
        assert_eq!(m.pose().winding, 1.0);
        m.advance(STEPS_PER_SECOND);
        assert!(m.pose().beats > 0);
        let before = m.pose();
        let removed = m.discharge();
        let after = m.pose();
        assert_eq!(before.speed, after.speed);
        assert!((before.energy - after.energy - removed).abs() < 1e-18);
        assert!(after.energy > 0.0);
        m.advance(30 * STEPS_PER_SECOND);
        assert!(m.pose().stopped);
    }

    #[test]
    fn no_energy_gain_no_crossing_and_no_motion_after_run_down() {
        let mut previous_beats = 0;
        for fraction in [0.25, 0.5, 0.75, 1.0] {
            let mut m = Movement::default();
            m.wind(fraction);
            let mut old = m.pose();
            for _ in 0..50 * STEPS_PER_SECOND {
                m.advance(1);
                let p = m.pose();
                assert!(p.energy <= old.energy + 1e-18);
                assert!(p.escape >= old.escape);
                assert!(p.winding <= old.winding);
                assert!(p.lever.abs() <= 1.0);
                assert!(p.balance.abs() < 2.2);
                if p.locked {
                    assert_eq!(p.escape, HALF_TOOTH * p.beats as f64);
                } else {
                    assert!(m.direction() * (p.balance - p.lever * LIFT) >= -1e-12);
                }
                if p.beats != old.beats {
                    assert_eq!(p.beats, old.beats + 1);
                    assert!(p.locked);
                }
                old = p;
                if p.stopped {
                    break;
                }
            }
            assert!(old.stopped);
            assert!(old.beats > previous_beats);
            previous_beats = old.beats;
            m.advance(STEPS_PER_SECOND);
            assert_eq!(old, m.pose());
            m.wind(0.25);
            m.advance(STEPS_PER_SECOND);
            assert!(m.pose().beats > old.beats);
        }
    }

    #[test]
    fn brake_during_both_lift_and_lock_blocks_the_train_then_releases() {
        let mut base = Movement::default();
        base.wind(0.75);
        base.advance(2 * STEPS_PER_SECOND);
        let mut lifts = 0;
        for _ in 0..200 {
            let mut m = base;
            if !m.pose().locked {
                lifts += 1;
            }
            let before = m.pose();
            m.brake(true);
            m.advance(STEPS_PER_SECOND / 4);
            let parked = m.pose();
            assert!(parked.stopped && parked.braked);
            assert!(parked.energy <= before.energy);
            assert_eq!(parked.balance, before.balance);
            m.advance(STEPS_PER_SECOND);
            assert_eq!(m.pose(), parked);
            m.brake(false);
            m.advance(STEPS_PER_SECOND);
            assert!(m.pose().beats >= parked.beats + 3);
            base.advance(STEPS_PER_SECOND / 1000 + 1);
        }
        assert!(lifts > 0 && lifts < 200);
    }

    #[test]
    fn chunking_has_no_effect_and_half_steps_resolve_the_same_beats() {
        let mut m = Movement::default();
        m.wind(0.75);
        let mut chunked = m;
        let mut finer = m;
        m.advance(12 * STEPS_PER_SECOND);
        for _ in 0..720 {
            chunked.advance(STEPS_PER_SECOND / 60);
        }
        assert_eq!(m, chunked);
        for _ in 0..24 * STEPS_PER_SECOND {
            finer.step(0.5 / STEPS_PER_SECOND as f64);
        }
        assert_eq!(m.pose().beats, finer.pose().beats);
        assert!((m.pose().energy / finer.pose().energy - 1.0).abs() < 0.03);
    }
}
