//! Where the particles of an emitter are at a moment: the same as in a page (`web/src/scene-effects-sim.js`), from the same
//! draws. A particle is a closed-form function of its seed, its rank and the time, whatever was asked before.
use glam::DVec3 as V;
use std::f64::consts::TAU;

/// 32-bit hash of three whole numbers.
pub(crate) fn hash(a: u32, b: u32, c: u32) -> u32 {
    let mut h =
        a.wrapping_mul(0x9e37_79b1) ^ b.wrapping_mul(0x85eb_ca6b) ^ c.wrapping_mul(0xc2b2_ae35);
    h = (h ^ (h >> 16)).wrapping_mul(0x7feb_352d);
    h = (h ^ (h >> 15)).wrapping_mul(0x846c_a68b);
    h ^ (h >> 16)
}
/// From zero to one, never one.
pub(crate) fn rand(seed: u32, k: u32, channel: u32) -> f64 {
    f64::from(hash(seed, k, channel)) / 4_294_967_296.
}

#[derive(Clone, Copy, PartialEq, Debug)]
pub(crate) enum Source {
    Point,
    /// Half of its sides.
    Box(V),
    Sphere(f64),
    /// The cosine of its half angle.
    Cone(f64),
}
/// Numbers or colours at even steps of a life.
pub(crate) fn curve<
    T: Copy + std::ops::Add<Output = T> + std::ops::Sub<Output = T> + std::ops::Mul<f64, Output = T>,
>(
    steps: &[T],
    life: f64,
) -> T {
    let x = life.clamp(0., 1.) * (steps.len() - 1) as f64;
    let i = (x as usize).min(steps.len() - 2);
    steps[i] + (steps[i + 1] - steps[i]) * (x - i as f64)
}

#[derive(Clone, PartialEq, Debug)]
pub(crate) struct Emitter {
    pub seed: u32,
    pub rate: f64,
    pub lifetime: f64,
    /// Alive at once, at most.
    pub count: u32,
    pub position: V,
    pub source: Source,
    pub direction: V,
    pub speed: [f64; 2],
    pub gravity: V,
    pub sizes: Vec<f64>,
    pub alphas: Vec<f64>,
    /// As a screen shows them.
    pub colors: Vec<V>,
}
pub(crate) struct Particle {
    pub at: V,
    pub size: f64,
    pub alpha: f64,
    pub color: V,
}
impl Emitter {
    /// The particle of a place among those that can be alive, if it is.
    fn particle(&self, slot: u32, t: f64) -> Option<Particle> {
        let born = (t * self.rate + 1e-9).floor();
        if t < 0. || born < f64::from(slot) {
            return None;
        }
        let turns = ((born - f64::from(slot)) / f64::from(self.count)).floor();
        let k = f64::from(slot) + f64::from(self.count) * turns;
        let age = t - k / self.rate;
        if !(0. ..self.lifetime).contains(&age) {
            return None;
        }
        // The rank goes round after 2^32 of them, as it does in a page.
        let rank = k.rem_euclid(4_294_967_296.) as u32;
        let r = |channel| rand(self.seed, rank, channel);
        let (mut from, mut way) = (V::ZERO, self.direction);
        match self.source {
            Source::Point => {}
            Source::Box(half) => from = (V::new(r(1), r(2), r(3)) * 2. - 1.) * half,
            Source::Sphere(radius) => {
                let (z, turn) = (r(1) * 2. - 1., r(2) * TAU);
                let across = (1. - z * z).sqrt();
                from = V::new(across * turn.cos(), z, across * turn.sin()) * (radius * r(3).cbrt());
                let far = from.length();
                way = from / if far > 0. { far } else { 1. };
            }
            Source::Cone(cosine) => {
                let n = self.direction;
                let aside = if n.y.abs() < 0.9 { V::Y } else { V::X };
                let u = aside.cross(n).normalize();
                let v = n.cross(u);
                let (lean, turn) = ((1. - r(1) * (1. - cosine)).acos(), r(2) * TAU);
                way = n * lean.cos() + (u * turn.cos() + v * turn.sin()) * lean.sin();
            }
        }
        let speed = self.speed[0] + (self.speed[1] - self.speed[0]) * r(4);
        let life = age / self.lifetime;
        Some(Particle {
            at: self.position + from + way * (speed * age) + self.gravity * (0.5 * age * age),
            size: curve(&self.sizes, life),
            alpha: curve(&self.alphas, life),
            color: curve(&self.colors, life),
        })
    }
    /// Those that are alive, in the order that a page writes them.
    pub fn alive(&self, t: f64) -> impl Iterator<Item = Particle> {
        (0..self.count).filter_map(move |slot| self.particle(slot, t))
    }
}

/// One budget between emitters, by priority and then by name: each is given what it asks for until nothing is left. One that
/// gets less emits more slowly, and what it emits lives as long.
pub(crate) fn share(emitters: &mut [(&str, f64, &mut Emitter)], budget: u32) {
    emitters.sort_by(|a, b| b.1.total_cmp(&a.1).then(a.0.cmp(b.0)));
    let mut left = budget;
    for (_, _, emitter) in emitters {
        let granted = emitter.count.min(left);
        left -= granted;
        if granted != emitter.count {
            emitter.rate = f64::from(granted) / emitter.lifetime;
            emitter.count = granted;
        }
    }
}

/// Where something has been: at most so many places, none older than so long.
#[derive(Clone, Default, Debug)]
pub(crate) struct History {
    places: Vec<(f64, V)>,
}
impl History {
    pub fn push(&mut self, t: f64, at: V, segments: usize, duration: f64) {
        // Time that goes backwards starts it again.
        if self.places.last().is_some_and(|last| t < last.0) {
            self.places.clear();
        }
        match self.places.last_mut() {
            Some(last) if last.0 == t => last.1 = at,
            _ => self.places.push((t, at)),
        }
        self.places.retain(|(then, _)| t - then <= duration);
        let extra = self.places.len().saturating_sub(segments);
        self.places.drain(..extra);
    }
    /// The ribbon along it, turned to the eye: its middle, half its width across the view, and what is left of it there.
    pub fn ribbon(
        &self,
        t: f64,
        width: f64,
        duration: f64,
        eye: impl Fn(V) -> V,
    ) -> Vec<(V, V, f64)> {
        let place = |i: usize| self.places[i.min(self.places.len() - 1)].1;
        self.places
            .iter()
            .enumerate()
            .map(|(i, &(then, at))| {
                let side = (place(i + 1) - place(i.saturating_sub(1))).cross(eye(at));
                let side = if side.length() > 1e-9 {
                    side.normalize()
                } else {
                    V::Y
                };
                let fades = (1. - (t - then) / duration).clamp(0., 1.);
                (at, side * (width / 2. * fades), fades)
            })
            .collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// What JavaScript gives, whose numbers are doubles cut to 32 bits: what the page sends is what the tracer sends.
    #[test]
    fn the_draws_are_those_of_a_page_whatever_their_rank() {
        let near = |a: f64, b: f64| assert!((a - b).abs() < 1e-7, "{a} for {b}");
        near(rand(11, 3, 2), 0.330_556_999_891_996_4);
        near(rand(u32::MAX, u32::MAX, 7), 0.885_444_588_726_386_4);
        // After four thousand million of them their ranks start again.
        let stream = Emitter {
            seed: 7,
            rate: 3000.,
            lifetime: 1.,
            count: 3000,
            position: V::ZERO,
            source: Source::Box(V::ONE),
            direction: V::Y,
            speed: [0., 0.],
            gravity: V::ZERO,
            sizes: vec![1., 1.],
            alphas: vec![1., 1.],
            colors: vec![V::ONE; 2],
        };
        let alive: Vec<_> = stream.alive(4_294_967_298. / 3000. + 0.0001).collect();
        assert_eq!(alive.len(), 3000);
        let theirs = [
            (0, [-0.336_590_170_9, 0.990_871_131_4, -0.366_175_860_2]),
            (2295, [0.305_866_986_5, 0.237_275_540_8, -0.525_395_512_6]),
            // The rank of this one is the first that has no number of 32 bits.
            (2296, [0.061_449_188_7, -0.682_837_665_1, -0.854_116_022_6]),
            (2297, [-0.534_145_891_7, 0.315_770_834_7, -0.090_546_429_2]),
            (2298, [0.589_752_495_3, 0.828_605_473, 0.810_236_692_4]),
        ];
        for (slot, theirs) in theirs {
            let ours = alive[slot].at;
            assert!(
                (ours - V::from_array(theirs)).length() < 1e-6,
                "{slot}: {ours:?}"
            );
        }
    }
    #[test]
    fn a_trail_keeps_so_many_places_and_none_that_is_older_than_it_lasts() {
        let mut history = History::default();
        let along = |t: f64| V::X * t;
        for k in 0..20 {
            history.push(f64::from(k) / 10., along(f64::from(k)), 4, 1.);
        }
        let shown = |h: &History, t: f64| h.ribbon(t, 1., 1., |_| V::Z);
        let ribbon = shown(&history, 1.9);
        assert_eq!(ribbon.len(), 4);
        assert_eq!(ribbon[3], (along(19.), V::NEG_Y * 0.5, 1.));
        assert!((ribbon[0].2 - 0.7).abs() < 1e-9);
        // The same moment again is another place of it, and one before it starts it again.
        history.push(1.9, V::Y, 4, 1.);
        assert_eq!(shown(&history, 1.9)[3].0, V::Y);
        history.push(2.75, V::Z, 4, 1.);
        assert_eq!(shown(&history, 2.75).len(), 3);
        history.push(0.5, V::Z, 4, 1.);
        assert_eq!(shown(&history, 0.5).len(), 1);
    }
}
