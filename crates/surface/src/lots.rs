//! A place within a place. Nothing ages, wears or weathers all at once: each part of it has its own lot — how much sun, how much it is bent, how firmly it is held —, most of which it
//! has from what it is part of. A cheek has the sun of its face, a lid that of its cheek but for the thinnest skin there is. So a thing is told as places that hold places, each saying
//! only what it does not have from the one around it; what is true of a point is what the last of them says, and the law that makes something of it is the same for all.
//!
//! Chance goes the same way: each place draws how far it is from what is usual, within what the place around it drew. So one person's hands are older than their face, and one eye a
//! little more than the other, without a wrinkle being drawn by chance alone.
//!
//! One only goes down as far as there is something to see: a place smaller than what is looked at is what the one around it is.

use glam::Vec3;

/// How much a point is in a place: 0, out of it; 1, in the middle of it.
pub type Within = Box<dyn Fn(Vec3) -> f32 + Send + Sync>;

/// A place, what sets it apart from the one around it, and those it holds. `N`: how many things a lot says.
pub struct Place<const N: usize> {
    pub name: &'static str,
    /// How far it goes (metres).
    pub wide: f32,
    within: Within,
    says: Vec<(usize, f32)>,
    holds: Vec<Place<N>>,
    /// How far it can be from what is usual for it, as the deviation of a logarithm.
    varies: f32,
}

impl<const N: usize> Place<N> {
    pub fn new(
        name: &'static str,
        wide: f32,
        within: impl Fn(Vec3) -> f32 + Send + Sync + 'static,
    ) -> Self {
        Self {
            name,
            wide,
            within: Box::new(within),
            says: Vec::new(),
            holds: Vec::new(),
            varies: 0.0,
        }
    }
    /// Of these things it has so much, whatever the place around it has.
    pub fn says(mut self, what: &[(usize, f32)]) -> Self {
        self.says.extend(what.iter().filter(|w| w.0 < N));
        self
    }
    pub fn varies(mut self, by: f32) -> Self {
        self.varies = by;
        self
    }
    pub fn holds(mut self, places: impl IntoIterator<Item = Self>) -> Self {
        self.holds.extend(places);
        self
    }
    /// How many places there are, itself among them.
    pub fn count(&self) -> usize {
        1 + self.holds.iter().map(Self::count).sum::<usize>()
    }

    /// The same places as one person has them: each with its own chance, drawn once.
    pub fn drawn(&self, chance: &mut dyn FnMut() -> f32) -> Drawn<'_, N> {
        let own = (self.varies * chance().clamp(-2.2, 2.2)).exp();
        Drawn {
            place: self,
            own,
            holds: self.holds.iter().map(|p| p.drawn(chance)).collect(),
        }
    }
}

/// Places, with the chance of one person.
pub struct Drawn<'a, const N: usize> {
    place: &'a Place<N>,
    own: f32,
    holds: Vec<Drawn<'a, N>>,
}

/// What is true of a point.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Lot<const N: usize> {
    pub has: [f32; N],
    /// How far this very place is from what is usual there: all the chances from the whole down to it.
    pub own: f32,
}

impl<const N: usize> Drawn<'_, N> {
    /// The lot of this point. `from`: that of the whole; `fine`: what is smaller than that (metres) is not looked into.
    pub fn at(&self, p: Vec3, from: [f32; N], fine: f32) -> Lot<N> {
        let mut lot = Lot {
            has: from,
            own: 1.0,
        };
        self.tell(p, fine, &mut lot);
        lot
    }
    fn tell(&self, p: Vec3, fine: f32, lot: &mut Lot<N>) {
        let much = (self.place.within)(p).clamp(0.0, 1.0);
        if much <= 1e-3 {
            return;
        }
        // (What it holds is told of it as if one were well inside; at its edge, that counts as much as it does.)
        let mut own = *lot;
        for (k, v) in &self.place.says {
            own.has[*k] = *v;
        }
        own.own *= self.own;
        for p_in in &self.holds {
            if p_in.place.wide >= fine {
                p_in.tell(p, fine, &mut own);
            }
        }
        for (a, b) in lot.has.iter_mut().zip(own.has) {
            *a += (b - *a) * much;
        }
        lot.own += (own.own - lot.own) * much;
    }
}
