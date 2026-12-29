//! How a hair coils. It comes out of its root bent, always the same way, and would go round and round; but it hangs, and what hangs under each of its points pulls it straight. Those are the
//! two things that make every shape hair has. Bent a little, it is drawn out into waves, longer near the root, where more hangs, and closer towards the tip; bent more, into ringlets; bent so
//! much that its own weight is nothing beside it, it stands in tight coils, and looks a third as long as it is.
//!
//! It is a spring that keeps its length and the number of its turns: what hangs opens the slope `a` of its coil, which goes further at each turn and closes in on itself as `cos a`.

use crate::genes::lisse;
use std::f32::consts::TAU;

/// What a metre of hair weighs (newtons), and how hard it is to twist (newtons, square metres): a hair of seventy thousandths of a millimetre.
const WEIGHS: f32 = 4.9e-5;
const TWISTS: f32 = 3.1e-9;

/// How a head's hair is bent as it grows.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Coil {
    /// The radius of the ring it would make (metres).
    ring: f32,
    /// How open its coil is when nothing hangs from it: the sine of its slope.
    open: f32,
    /// Whether it is bent at all (0 to 1).
    much: f32,
}

/// One point of a hair: how far along the way it goes (metres), how far off that way (metres), and how far round (turns).
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Turned {
    pub along: f32,
    pub off: f32,
    pub round: f32,
}

impl Coil {
    /// From straight hair (0) to the tightest (1).
    pub fn of(curl: f32) -> Self {
        let c = curl.clamp(0.0, 1.0);
        Self {
            ring: 0.022 * (-2.2 * c).exp(),
            open: 1.0 - 0.66 * lisse(0.04, 1.0, c).powf(0.8),
            much: lisse(0.0, 0.10, c),
        }
    }
    /// The sine of its slope where so much of it hangs below (metres).
    fn slope(&self, hangs: f32) -> f32 {
        let pulled = 1.5 * WEIGHS * hangs * self.ring * self.ring / TWISTS;
        // (The straighter it is, the less there is left to draw out.)
        let left = (1.0 - self.open).max(1e-4);
        (self.open + left * (1.0 - (-pulled / left).exp())).min(0.9995)
    }
    /// A hair so long (metres), at `n` points as far apart along it. `hangs`: how long the hair it hangs with is (one that is shorter keeps with the others); none: it stands, or is borne.
    pub fn path(&self, length: f32, n: usize, hangs: Option<f32>) -> Vec<Turned> {
        let step = length / (n.max(2) - 1) as f32;
        let under = |s: f32| hangs.map_or(0.0, |all| (all.max(length) - s).max(0.0));
        let mut at = Turned {
            along: 0.0,
            off: 0.0,
            round: 0.0,
        };
        let mut v = Vec::with_capacity(n);
        let flat = (1.0 - self.open * self.open).sqrt();
        for i in 0..n {
            let s = i as f32 * step;
            let sine = self.slope(under(s));
            at.off = self.much * self.ring * flat * (1.0 - sine * sine).sqrt();
            v.push(at);
            let next = self.slope(under(s + 0.5 * step));
            // (Unbent, it goes straight on.)
            at.along += step * (1.0 + (next - 1.0) * self.much);
            at.round += step / (self.ring * flat.max(0.05) * TAU);
        }
        v
    }
    /// How long a hair looks that is so long, and how many turns it makes.
    pub fn reach(&self, length: f32, free: bool) -> (f32, f32) {
        let end = self.path(length, 48, (!free).then_some(length))[47];
        (end.along, end.round * self.much)
    }
    /// How long a hair is that looks so long, when nothing hangs from it.
    pub fn uncoiled(&self, looks: f32) -> f32 {
        looks / (1.0 + (self.open - 1.0) * self.much)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn straight_hair_is_straight_and_the_tightest_looks_a_third_as_long() {
        let (straight, tight) = (Coil::of(0.0), Coil::of(1.0));
        let (looks, turns) = straight.reach(0.3, false);
        assert!(
            (looks - 0.3).abs() < 1e-4 && turns == 0.0,
            "{looks} {turns}"
        );
        assert!(
            straight
                .path(0.3, 24, Some(0.3))
                .iter()
                .all(|p| p.off == 0.0)
        );
        let (looks, turns) = tight.reach(0.12, false);
        assert!(
            (0.25..0.45).contains(&(looks / 0.12)) && turns > 5.0,
            "{looks} {turns}"
        );
        assert!((tight.uncoiled(looks) - 0.12).abs() < 0.004);
    }

    #[test]
    fn a_hair_keeps_its_length() {
        for curl in [0.1f32, 0.25, 0.4, 0.6, 0.8, 1.0] {
            let c = Coil::of(curl);
            let n = 1200;
            let v = c.path(0.25, n, Some(0.25));
            // The way from point to point, on a coil of that radius: as long as the hair was cut.
            let long: f32 = v
                .windows(2)
                .map(|w| {
                    let turn = (w[1].round - w[0].round) * TAU;
                    let across = 0.5 * (w[0].off + w[1].off) * turn;
                    (w[1].along - w[0].along).hypot(across)
                })
                .sum();
            assert!((long - 0.25).abs() < 0.012, "{curl}: {long}");
        }
    }

    #[test]
    fn what_hangs_draws_out_a_wave_and_not_a_tight_coil() {
        // How far off its way it goes near the tip, beside near the root, for a hair of forty centimetres.
        let ratio = |curl: f32| {
            let v = Coil::of(curl).path(0.40, 400, Some(0.40));
            v[380].off / v[20].off
        };
        let (wave, ringlet, tight) = (ratio(0.22), ratio(0.5), ratio(1.0));
        assert!(wave > 2.0 && ringlet > 1.5, "{wave} {ringlet}");
        assert!((1.0..1.1).contains(&tight), "{tight}");
        // And the more there is of it, the straighter it is: long hair waves less than short.
        let c = Coil::of(0.3);
        let share = |l: f32| c.reach(l, false).0 / l;
        assert!(share(0.5) > share(0.1) + 0.03);
    }
}
