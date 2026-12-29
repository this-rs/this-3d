//! The foot of a tree: its main roots, the ridges that they make with the stem, and the one skin that is over all of it.
//!
//! The wind bends a stem, and its roots take that over to the ground. A root is a beam that lies on a bed that gives (Winkler): what it has to bear dies away on
//! the way out. Wood is laid down where it is asked for most, until it is asked for the same everywhere (Mattheck). Both together say how high a root is where it
//! leaves the stem and how soon it is flat: that is the ridge that goes up the foot of an old tree.
//!
//! Further out a root is as thick as what it feeds asks for, as a branch is. It turns away from its neighbours, forks, and goes under.

use crate::Dice;
use crate::grow::Tree;
use glam::{Vec2, Vec3};

/// What is read on a species.
#[derive(Clone, Copy, Debug)]
pub struct Habit {
    /// How many leave the stem, and how much wood they have together, by that of the stem.
    pub many: f32,
    pub share: f32,
    /// How high their ridges start on the stem, in radii of it.
    pub ridge: f32,
    /// How far out they are under the ground, in radii of the stem.
    pub sinks: f32,
    /// How much they turn on the way, and how often one forks before it is under.
    pub wanders: f32,
    pub forks: f32,
}
/// Beech: a few that are as thick as an arm, high ridges, and a long way over the ground.
pub const BEECH: Habit = Habit {
    many: 6.4,
    share: 1.05,
    ridge: 1.45,
    sinks: 4.8,
    wanders: 0.42,
    forks: 2.0,
};
/// Spruce: a flat plate of many.
pub const SPRUCE: Habit = Habit {
    many: 7.4,
    share: 0.95,
    ridge: 1.3,
    sinks: 5.0,
    wanders: 0.30,
    forks: 1.3,
};
/// Pine: a tap root holds it, and little is seen of the others.
pub const PINE: Habit = Habit {
    many: 5.2,
    share: 0.62,
    ridge: 1.15,
    sinks: 2.9,
    wanders: 0.28,
    forks: 0.7,
};

/// A place on a root: its middle, and half of its width.
#[derive(Clone, Copy, Debug)]
pub struct Knot {
    pub at: Vec3,
    pub r: f32,
}
#[derive(Clone, Debug)]
pub struct Root {
    /// Which one it comes from, if not from the stem.
    pub on: Option<usize>,
    pub line: Vec<Knot>,
}

/// The height of a beam that lies on a bed and is bent at its near end, everywhere just as much as makes it bear the same: 1 there, at each of `n` places over
/// `long` lengths. A length is that over which a beam as high as at its near end all along would let go of the load.
pub fn ridge(n: usize, long: f32) -> Vec<f32> {
    let step = long as f64 / (n - 1) as f64;
    let mut high = vec![1.0f64; n];
    for _ in 0..60 {
        let bent = lie(&high, step);
        for (h, m) in high.iter_mut().zip(&bent) {
            // What a section bears goes with the square of its height. A root is never thinner than what it feeds asks for: here a twelfth.
            let asked = m.abs().sqrt().max(1.0 / 12.0);
            *h = (0.7 * *h + 0.3 * asked).min(1.0);
        }
        // Nowhere higher than closer to the stem.
        for k in 1..n {
            high[k] = high[k].min(high[k - 1]);
        }
    }
    high.iter().map(|&h| h as f32).collect()
}

/// How much a beam of these heights is bent at each place, when it is bent by 1 at its near end and lies on a bed: (I y″)″ + 4 y = 0, with I = h³ and lengths of
/// (4 E I / k)^¼. Its far end is free.
fn lie(high: &[f64], step: f64) -> Vec<f64> {
    let n = high.len();
    // Unknown is how far it is moved at each place, with two more on each side for what holds at the ends.
    let m = n + 4;
    let stiff = |k: usize| high[k.clamp(2, n + 1) - 2].powi(3);
    let s2 = step * step;
    let mut a = vec![[0.0f64; 9]; m];
    let mut b = vec![0.0f64; m];
    // Row r, column c: a[r][c - r + 4].
    let put = |a: &mut Vec<[f64; 9]>, r: usize, c: usize, v: f64| a[r][c + 4 - r] += v;
    for k in 2..n + 2 {
        // The second difference of the moment, that is itself the stiffness by a second difference.
        for (j, w) in [(k - 1, 1.0), (k, -2.0), (k + 1, 1.0)] {
            for (c, v) in [(j - 1, 1.0), (j, -2.0), (j + 1, 1.0)] {
                put(&mut a, k, c, w * v * stiff(j) / (s2 * s2));
            }
        }
        put(&mut a, k, k, 4.0);
    }
    // At the stem: it is bent by 1, and pushed down as much as it is up.
    let moment = [(1, 1.0), (2, -2.0), (3, 1.0)];
    for (c, v) in moment {
        put(&mut a, 0, c, v * stiff(2) / s2);
    }
    b[0] = 1.0;
    for (j, w) in [(1usize, -1.0), (3, 1.0)] {
        for (c, v) in [(j - 1, 1.0), (j, -2.0), (j + 1, 1.0)] {
            put(&mut a, 1, c, w * v * stiff(j) / (2.0 * step * s2));
        }
    }
    // Free at the other end: nothing bends it there, and nothing pushes.
    for (c, v) in [(n, 1.0), (n + 1, -2.0), (n + 2, 1.0)] {
        put(&mut a, n + 2, c, v / s2);
    }
    for (j, w) in [(n, -1.0), (n + 2, 1.0)] {
        for (c, v) in [(j - 1, 1.0), (j, -2.0), (j + 1, 1.0)] {
            if c < m {
                put(&mut a, n + 3, c, w * v * stiff(j) / (2.0 * step * s2));
            }
        }
    }
    // Rows that are not zero further than four from the middle, solved with the largest first.
    let mut full = vec![vec![0.0f64; m]; m];
    for (r, row) in a.iter().enumerate() {
        for (d, v) in row.iter().enumerate() {
            if let Some(c) = (r + d).checked_sub(4).filter(|&c| c < m) {
                full[r][c] = *v;
            }
        }
    }
    for c in 0..m {
        let p = (c..m.min(c + 6))
            .max_by(|&i, &j| full[i][c].abs().total_cmp(&full[j][c].abs()))
            .unwrap();
        full.swap(c, p);
        b.swap(c, p);
        for r in c + 1..m.min(c + 6) {
            let f = full[r][c] / full[c][c];
            if f != 0.0 {
                let (above, below) = full.split_at_mut(r);
                (below[0][c..].iter_mut().zip(&above[c][c..])).for_each(|(x, y)| *x -= f * y);
                b[r] -= f * b[c];
            }
        }
    }
    for c in (0..m).rev() {
        let sum: f64 = (c + 1..m).map(|k| full[c][k] * b[k]).sum();
        b[c] = (b[c] - sum) / full[c][c];
    }
    (2..n + 2)
        .map(|k| stiff(k) * (b[k - 1] - 2.0 * b[k] + b[k + 1]) / s2)
        .collect()
}

/// How much wider a root is close to the stem than further out, `s` from it in radii of the stem.
fn widens(s: f32) -> f32 {
    0.36 + 0.64 * (-s / 1.8).exp()
}

/// The end of a root that is still to be grown.
#[derive(Clone, Copy)]
struct Bud {
    on: Option<usize>,
    at: Vec2,
    /// Which way it goes, and how far it has come from the middle of the stem.
    to: f32,
    out: f32,
    /// Half of its width, but for what is said by [`widens`].
    r: f32,
    forks: f32,
    /// How high its ridge is at the stem, how far out it is under the ground, and how it rises and falls on the way.
    ridge: f32,
    sinks: f32,
    phase: f32,
    sway: f32,
}

impl Tree {
    /// Its main roots, as far as something of them is to be seen. One comes after what bears it.
    pub fn roots(&self, seed: u64) -> Vec<Root> {
        let habit = self.species.roots;
        let mut dice = Dice::new(seed ^ 0x7007);
        let stem = self.axes[0].radius(0);
        // An older tree has fought the wind for longer.
        let old = (stem / 0.22).clamp(0.45, 1.25);
        let many = (habit.many * old.powf(0.3) + 0.8 * dice.sign())
            .round()
            .max(3.0) as usize;
        let high = ridge(49, 6.0);
        let start = std::f32::consts::TAU * dice.draw();
        let mut out: Vec<Root> = vec![];
        let mut buds: std::collections::VecDeque<Bud> = (0..many)
            .map(|k| {
                let to =
                    start + std::f32::consts::TAU * (k as f32 + 0.30 * dice.sign()) / many as f32;
                let r = stem * (habit.share / many as f32).sqrt() * dice.between(0.80, 1.20);
                Bud {
                    on: None,
                    at: 0.45 * stem * Vec2::from_angle(to),
                    to,
                    out: 0.45 * stem,
                    r,
                    forks: habit.forks,
                    ridge: habit.ridge * stem * old * dice.between(0.72, 1.28),
                    sinks: habit.sinks * stem * dice.between(0.75, 1.3),
                    phase: std::f32::consts::TAU * dice.draw(),
                    sway: dice.between(0.4, 1.0),
                }
            })
            .collect();
        while let Some(mut bud) = buds.pop_front() {
            let me = out.len();
            let step = (0.30 * stem).clamp(0.02, 0.10);
            let next_fork = bud.out + stem * dice.between(0.9, 2.4);
            let mut line: Vec<Knot> = vec![];
            let mut turn = 0.0f32;
            while line.len() < 90 {
                let s = (bud.out / stem - 0.45).max(0.0);
                let share = bud.out / bud.sinks;
                // What it feeds is less and less.
                let thins = widens(s)
                    * (1.0 - 0.5 * share.min(1.0).powi(2))
                    * (1.0 - 0.6 * (share - 0.9).clamp(0.0, 0.8));
                let r = bud.r * thins;
                // Further out it lies on the ground: half of it is over it at first, then less and less, with a rise here and there.
                let rises =
                    0.20 * (bud.out / (0.8 * stem) + bud.phase).sin() * bud.sway * (1.0 - share);
                let lies = r * (0.28 + rises - 2.0 * share * share);
                // A length of the beam is as long as the stem is wide.
                let at = (s / 2.0 * 8.0).min(47.999);
                let up =
                    high[at as usize] + (high[at as usize + 1] - high[at as usize]) * at.fract();
                let y = (bud.ridge * (up - 1.0 / 12.0) - r * (1.0 + 4.0 * share * share)).max(lies);
                line.push(Knot {
                    at: Vec3::new(bud.at.x, y, bud.at.y),
                    r,
                });
                if y < -1.7 * r {
                    // From there on it goes down: nothing of it comes up again, whatever the ground does.
                    for k in 1..=4 {
                        let k = k as f32;
                        let at = bud.at + 0.35 * k * step * Vec2::from_angle(bud.to);
                        line.push(Knot {
                            at: Vec3::new(at.x, y - 0.12 * k * stem, at.y),
                            r: r * (1.0 - 0.18 * k),
                        });
                    }
                    break;
                }
                if bud.forks > dice.draw() && bud.out > next_fork && share < 0.7 && r > 0.02 {
                    // The two that go on have its wood between them, and part as branches do: the thinner one turns more.
                    let thin = dice.between(0.28, 0.5);
                    let wide = dice.between(0.7, 1.15) * if dice.draw() < 0.5 { 1.0 } else { -1.0 };
                    for (part, by) in [(1.0 - thin, -thin * wide), (thin, (1.0 - thin) * wide)] {
                        let (r, forks) = (r / thins * part.sqrt(), bud.forks - 1.0);
                        buds.push_back(Bud {
                            on: Some(me),
                            to: bud.to + by,
                            r,
                            forks,
                            sinks: bud.sinks * dice.between(0.85, 1.15),
                            ..bud
                        });
                    }
                    break;
                }
                // Straight on, away from the stem and from the others, with turns of its own.
                turn = 0.80 * turn + 0.5 * habit.wanders * dice.sign();
                let mut to = Vec2::from_angle(bud.to + turn) + 0.16 * bud.at.normalize_or_zero();
                for (k, other) in out.iter().enumerate() {
                    for o in other
                        .line
                        .iter()
                        .filter(|_| bud.on != Some(k) || line.len() > 6)
                    {
                        let away = bud.at - Vec2::new(o.at.x, o.at.z);
                        let (l, room) = (away.length(), 2.6 * (r + o.r));
                        if l < room {
                            to += 0.12 * (1.0 - l / room) * away / l.max(1e-3);
                        }
                    }
                }
                bud.to = to.to_angle();
                bud.at += step * Vec2::from_angle(bud.to);
                bud.out += step;
            }
            out.push(Root { on: bud.on, line });
        }
        out
    }

    /// The skin of its foot.
    pub fn foot(&self, seed: u64) -> Foot {
        let stem = &self.axes[0];
        let line = (stem.points.iter().enumerate())
            .map(|(i, p)| (*p, stem.radius(i)))
            .take_while(|p| p.0.y < 4.0 + 6.0 * stem.radius(0));
        Foot {
            stem: line.collect(),
            roots: self.roots(seed),
            tall: self.height(),
        }
    }
}

/// What there is of a tree where it meets the ground: the lower part of its stem and its roots, under one skin.
#[derive(Clone)]
pub struct Foot {
    pub stem: Vec<(Vec3, f32)>,
    pub roots: Vec<Root>,
    /// How tall its tree is.
    pub tall: f32,
}

/// A piece of skin as triangles.
#[derive(Default)]
pub struct Skin {
    pub at: Vec<Vec3>,
    pub normal: Vec<Vec3>,
    /// Where its bark comes from: around the stem, as a share of its girth (from x to −z), and along it, in metres.
    pub bark: Vec<Vec2>,
    /// How much of the sky is left by what is beside it, from 0 to 1.
    pub open: Vec<f32>,
    pub index: Vec<u32>,
}

impl Skin {
    /// Bark goes around, and its last place is its first. A triangle that is on both sides of there gets corners of its own.
    fn closed(mut self) -> Self {
        let mut twin = std::collections::HashMap::new();
        for k in 0..self.index.len() / 3 {
            let t = [0, 1, 2].map(|c| self.index[3 * k + c]);
            let around = t.map(|i| self.bark[i as usize].x);
            let most = around.iter().copied().fold(f32::MIN, f32::max);
            for c in 0..3 {
                if most - around[c] > 0.5 {
                    self.index[3 * k + c] = *twin.entry(t[c]).or_insert_with(|| {
                        let i = t[c] as usize;
                        self.at.push(self.at[i]);
                        self.normal.push(self.normal[i]);
                        self.bark.push(self.bark[i] + Vec2::X);
                        self.open.push(self.open[i]);
                        self.at.len() as u32 - 1
                    });
                }
            }
        }
        self
    }
    /// Without the points that no triangle has.
    fn used(mut self) -> Self {
        let mut number = vec![u32::MAX; self.at.len()];
        let mut n = 0;
        for i in &mut self.index {
            let k = &mut number[*i as usize];
            if *k == u32::MAX {
                *k = n;
                n += 1;
            }
            *i = *k;
        }
        fn put<T: Copy + Default>(from: &[T], number: &[u32], n: u32) -> Vec<T> {
            let mut to = vec![T::default(); n as usize];
            (from.iter().zip(number))
                .filter(|(_, k)| **k != u32::MAX)
                .for_each(|(v, k)| to[*k as usize] = *v);
            to
        }
        self.at = put(&self.at, &number, n);
        self.normal = put(&self.normal, &number, n);
        self.bark = put(&self.bark, &number, n);
        self.open = put(&self.open, &number, n);
        self
    }
}

/// How much wider a stem is at `y` over the ground than its wood says: the wind asks for it all around too.
pub fn flares(y: f32, thick: f32) -> f32 {
    1.0 + 0.22 * (-(y.max(0.0)) / (1.2 * thick)).exp()
}

impl Foot {
    /// Half as wide as the stem is just over its roots.
    pub fn thick(&self) -> f32 {
        self.stem[0].1
    }
    /// How far up there is something of a root.
    pub fn top(&self) -> f32 {
        let high = self
            .roots
            .iter()
            .flat_map(|r| &r.line)
            .map(|k| k.at.y + k.r)
            .fold(0.0, f32::max);
        1.12 * high + 0.4 * self.thick()
    }
    /// The middle of the stem at that height, and half of its width.
    pub fn stem_at(&self, y: f32) -> (Vec3, f32) {
        let i = self
            .stem
            .partition_point(|p| p.0.y <= y)
            .clamp(1, self.stem.len().max(2) - 1);
        let (a, b) = (self.stem[i - 1], self.stem[i.min(self.stem.len() - 1)]);
        let t = ((y - a.0.y) / (b.0.y - a.0.y).max(1e-3)).clamp(0.0, 1.0);
        let r = a.1 + (b.1 - a.1) * t;
        let mut p = a.0.lerp(b.0, t);
        p.y = y;
        (p, r * flares(y, self.thick()))
    }
    /// How far a place is from the skin: less than 0 in the wood.
    pub fn off(&self, p: Vec3) -> f32 {
        let thick = self.thick();
        // Where two come together there is a soft hollow between them.
        let soft = 0.18 * thick;
        let (middle, r) = self.stem_at(p.y);
        let mut sum = (-((p - middle).length() - r) / soft)
            .clamp(-40.0, 40.0)
            .exp();
        for root in &self.roots {
            let mut least = f32::MAX;
            for k in root.line.windows(2) {
                let (a, b) = (k[0], k[1]);
                let (d, to) = (
                    Vec2::new(b.at.x - a.at.x, b.at.z - a.at.z),
                    Vec2::new(p.x - a.at.x, p.z - a.at.z),
                );
                let t = (to.dot(d) / d.length_squared().max(1e-9)).clamp(0.0, 1.0);
                let across = (to - t * d).length();
                let r = a.r + (b.r - a.r) * t;
                if across - 1.6 * r > least {
                    continue;
                }
                // Over its middle it is round. Under it, it goes down into the ground as a wall does, a little wider.
                let over = p.y - (a.at.y + (b.at.y - a.at.y) * t);
                least = least.min(if over > 0.0 {
                    across.hypot(over) - r
                } else {
                    across - r * (1.0 + 0.25 * (-over / r).min(1.6))
                });
            }
            if least < 6.0 * soft {
                sum += (-least / soft).min(40.0).exp();
            }
        }
        -soft * sum.ln()
    }
    fn slope(&self, p: Vec3, e: f32) -> Vec3 {
        let d = |v: Vec3| self.off(p + v) - self.off(p - v);
        Vec3::new(d(Vec3::X * e), d(Vec3::Y * e), d(Vec3::Z * e)) / (2.0 * e)
    }
    /// How far out something of a root is over the ground.
    pub fn reach(&self) -> f32 {
        self.out_to(0.0)
    }
    fn out_to(&self, deep: f32) -> f32 {
        let seen = self
            .roots
            .iter()
            .flat_map(|r| &r.line)
            .filter(|k| k.at.y + k.r > -deep);
        seen.map(|k| Vec2::new(k.at.x, k.at.z).length() + k.r)
            .fold(1.3 * self.thick(), f32::max)
    }

    /// As triangles, `cell` metres wide, from `deep` under the ground to [`Foot::top`], open at both ends.
    pub fn skin(&self, cell: f32, deep: f32) -> Skin {
        // A root is no thinner than such triangles can show, and what it has more is under the ground.
        let mut thicker = self.clone();
        for k in thicker.roots.iter_mut().flat_map(|r| &mut r.line) {
            let r = k.r.max(0.55 * cell);
            k.at.y -= r - k.r;
            k.r = r;
        }
        thicker.surface(cell, deep)
    }
    fn surface(&self, cell: f32, deep: f32) -> Skin {
        let reach = self.out_to(deep) + 2.0 * cell;
        let side = (2.0 * reach / cell).ceil() as usize + 1;
        let tall = ((self.top() + deep) / cell).ceil() as usize + 1;
        let place = |i: usize, j: usize, k: usize| {
            Vec3::new(
                i as f32 * cell - reach,
                j as f32 * cell - deep,
                k as f32 * cell - reach,
            )
        };
        let slot = |i: usize, j: usize, k: usize| (j * side + k) * side + i;
        let mut field = vec![0.0f32; side * side * tall];
        for j in 0..tall {
            for k in 0..side {
                // What is far from the skin is asked for once, for all that is nearer to here than that.
                let mut i = 0;
                while i < side {
                    let d = self.off(place(i, j, k));
                    let skip = if d > 3.0 * cell {
                        ((0.7 * d / cell) as usize).clamp(1, 6)
                    } else {
                        1
                    };
                    for i in i..(i + skip).min(side) {
                        field[slot(i, j, k)] = d;
                    }
                    i += skip;
                }
            }
        }
        // One point for each cell that the skin goes through, in the middle of where it does (surface nets), and then put on it.
        let mut out = Skin::default();
        let mut index = vec![];
        let mut number = vec![u32::MAX; field.len()];
        for j in 0..tall - 1 {
            for k in 0..side - 1 {
                for i in 0..side - 1 {
                    let corner = |c: usize| (i + (c & 1), j + (c >> 1 & 1), k + (c >> 2 & 1));
                    let value: [f32; 8] = std::array::from_fn(|c| {
                        let (i, j, k) = corner(c);
                        field[slot(i, j, k)]
                    });
                    let (mut sum, mut n) = (Vec3::ZERO, 0.0);
                    for a in 0..8usize {
                        for b in [a | 1, a | 2, a | 4] {
                            if b != a && (value[a] < 0.0) != (value[b] < 0.0) {
                                let (p, q) = (corner(a), corner(b));
                                sum += place(p.0, p.1, p.2)
                                    .lerp(place(q.0, q.1, q.2), value[a] / (value[a] - value[b]));
                                n += 1.0;
                            }
                        }
                    }
                    if n == 0.0 {
                        continue;
                    }
                    let mut p = sum / n;
                    for _ in 0..2 {
                        let slope = self.slope(p, 0.15 * cell);
                        let to = slope * (self.off(p) / slope.length_squared().max(0.2));
                        p -= to.clamp_length_max(0.45 * cell);
                    }
                    let normal = self.slope(p, 0.25 * cell).normalize_or(Vec3::Y);
                    number[slot(i, j, k)] = out.at.len() as u32;
                    out.at.push(p);
                    out.normal.push(normal);
                    out.bark.push(self.bark(p));
                    out.open.push(self.open(p, normal));
                }
            }
        }
        // Two triangles for each edge between a place in the wood and one out of it. What is well under the ground beside the stem is never seen.
        let seen = |i: u32| {
            let p = out.at[i as usize];
            p.y > -0.12 - 0.5 * cell || Vec2::new(p.x, p.z).length() < 2.0 * self.thick()
        };
        for j in 1..tall - 1 {
            for k in 1..side - 1 {
                for i in 1..side - 1 {
                    let here = field[slot(i, j, k)] < 0.0;
                    let across = [
                        (
                            field[slot(i + 1, j, k)],
                            [
                                slot(i, j, k),
                                slot(i, j - 1, k),
                                slot(i, j - 1, k - 1),
                                slot(i, j, k - 1),
                            ],
                        ),
                        (
                            field[slot(i, j + 1, k)],
                            [
                                slot(i, j, k),
                                slot(i, j, k - 1),
                                slot(i - 1, j, k - 1),
                                slot(i - 1, j, k),
                            ],
                        ),
                        (
                            field[slot(i, j, k + 1)],
                            [
                                slot(i, j, k),
                                slot(i - 1, j, k),
                                slot(i - 1, j - 1, k),
                                slot(i, j - 1, k),
                            ],
                        ),
                    ];
                    for (there, around) in across {
                        if here == (there < 0.0) {
                            continue;
                        }
                        let [a, b, c, d] = around.map(|s| number[s]);
                        if [a, b, c, d].contains(&u32::MAX) || ![a, b, c, d].into_iter().any(seen) {
                            continue;
                        }
                        let quad = if here { [a, b, c, d] } else { [a, d, c, b] };
                        // Along the shorter diagonal.
                        let far = |x: u32, y: u32| {
                            out.at[x as usize].distance_squared(out.at[y as usize])
                        };
                        let [a, b, c, d] = quad;
                        if far(a, c) < far(b, d) {
                            index.extend([a, b, c, a, c, d]);
                        } else {
                            index.extend([a, b, d, b, c, d]);
                        }
                    }
                }
            }
        }
        out.index = index;
        out.closed().used()
    }

    /// Where the bark of a place comes from. It goes down the stem and on along the roots.
    fn bark(&self, p: Vec3) -> Vec2 {
        let round = std::f32::consts::TAU;
        let (middle, r) = self.stem_at(p.y);
        let flat = |p: Vec3| Vec2::new(p.x - middle.x, middle.z - p.z);
        let from = flat(p);
        let (angle, out) = (from.to_angle(), (from.length() - r).max(0.0));
        // On a root it is as wide as that is, and not as what is around the stem would be so far out.
        let roots = self.roots.iter().flat_map(|r| &r.line).map(|k| flat(k.at));
        let nearest = roots.min_by(|a, b| {
            a.distance_squared(from)
                .total_cmp(&b.distance_squared(from))
        });
        let apart = nearest.map_or(0.0, |to| {
            (angle - to.to_angle() + 0.5 * round).rem_euclid(round) - 0.5 * round
        });
        Vec2::new(
            angle / round + apart * out / (round * self.thick()),
            p.y - out,
        )
    }

    /// What is left of the sky beside a place: the skin itself, and the ground, are nearer than they would be on something flat.
    fn open(&self, p: Vec3, n: Vec3) -> f32 {
        let thick = self.thick();
        let (mut shut, mut weigh) = (0.0, 1.0);
        for far in [0.12, 0.3, 0.65, 1.2] {
            let far = far * thick;
            let q = p + far * n;
            shut += weigh * (far - self.off(q).min(q.y.max(0.0))).max(0.0) / far;
            weigh *= 0.72;
        }
        (1.0 - 0.52 * shut).clamp(0.12, 1.0)
    }

    /// How far each place of the ground is from the bark, less than 0 where that is: `side` by `side` of them, as far as `reach` from the middle of the stem.
    pub fn ground(&self, side: usize, reach: f32) -> Vec<f32> {
        (0..side * side)
            .map(|c| {
                let at = |i: usize| (2.0 * (i as f32 + 0.5) / side as f32 - 1.0) * reach;
                self.off(Vec3::new(at(c % side), 0.02, at(c / side)))
            })
            .collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::grow::{Site, grow};
    use crate::species::{beech, pine, spruce};

    /// A beam as high everywhere, bent at one end on a bed: e^(−x) (cos x + sin x), from any book (Hetényi, 1946).
    #[test]
    fn a_beam_on_a_bed() {
        let (n, long) = (161, 8.0);
        let step = long / (n - 1) as f64;
        let bent = lie(&vec![1.0; n], step);
        for (k, m) in bent.iter().enumerate().take(120) {
            let x = k as f64 * step;
            let book = (-x).exp() * (x.cos() + x.sin());
            assert!(
                (m - book).abs() < 0.01,
                "{m} at {x}, and {book} in the book"
            );
        }
    }

    /// Once it is asked for the same everywhere, no place bears more than the near end does, and where the ridge is still high each bears that.
    #[test]
    fn a_ridge_bears_the_same_everywhere() {
        let high: Vec<f64> = ridge(97, 6.0).iter().map(|&h| h as f64).collect();
        let bent = lie(&high, 6.0 / 96.0);
        for k in 0..97 {
            let asked = bent[k].abs() / high[k].powi(2);
            assert!(asked < 1.06, "{asked} at {k}");
            if high[k] > 0.25 {
                assert!(asked > 0.90, "{asked} at {k}, {} high", high[k]);
            }
        }
        assert!(high.windows(2).all(|h| h[1] <= h[0] + 1e-9));
        // It is flat sooner than one that is as high everywhere would let go.
        let half = high.iter().position(|&h| h < 0.5).unwrap() as f64 * 6.0 / 96.0;
        assert!(
            (0.3..1.2).contains(&half),
            "half as high {half} lengths out"
        );
    }

    #[test]
    fn roots_hold_the_stem_and_go_under() {
        for (species, over) in [(spruce(40), 0.95), (beech(40), 1.05), (pine(40), 0.62)] {
            let tree = grow(&species, Site::Among(6.0), 5);
            let stem = tree.axes[0].radius(0);
            let roots = tree.roots(5);
            // Together they have as much wood as is said, where they leave the stem.
            let wood: f32 = roots
                .iter()
                .filter(|r| r.on.is_none())
                .map(|r| (r.line[0].r / stem).powi(2))
                .sum();
            assert!((wood / over - 1.0).abs() < 0.35, "{wood}");
            for (k, root) in roots.iter().enumerate() {
                let forks = roots.iter().any(|r| r.on == Some(k));
                let end = root.line.last().unwrap();
                assert!(
                    forks || end.at.y + end.r < -0.3 * stem,
                    "one ends over the ground, or close to it"
                );
                if let Some(on) = root.on {
                    assert!(on < k);
                    let from = roots[on].line.last().unwrap();
                    assert!(
                        (from.at - root.line[0].at).length() < 0.35 * stem,
                        "one does not come out of what bears it"
                    );
                    assert!(root.line[0].r <= from.r * 1.01);
                }
            }
        }
    }

    /// The skin is where it is said to be, looks outwards, and has no hole between its two open ends.
    #[test]
    fn one_skin() {
        let tree = grow(&beech(44), Site::Among(6.0), 104);
        let foot = tree.foot(104);
        let (cell, deep) = (0.05, 0.25);
        let skin = foot.skin(cell, deep);
        assert!(
            skin.at.len() > 800 && skin.at.len() < 30000,
            "{} points",
            skin.at.len()
        );
        for (p, n) in skin.at.iter().zip(&skin.normal) {
            assert!(
                p.y < 0.0 || foot.off(*p).abs() < 0.55 * cell,
                "{} m off",
                foot.off(*p)
            );
            assert!((n.length() - 1.0).abs() < 1e-3);
        }
        // In a corner between two roots there is more than one way out.
        let wrong = skin
            .at
            .iter()
            .zip(&skin.normal)
            .filter(|(p, n)| foot.off(**p + 0.5 * cell * **n) <= foot.off(**p))
            .count();
        assert!(wrong < skin.at.len() / 100, "{wrong} look into the wood");
        // Where the bark closes a place is there twice.
        let mut same = std::collections::HashMap::new();
        let one: Vec<usize> = (skin.at.iter().enumerate())
            .map(|(i, p)| *same.entry(p.to_array().map(f32::to_bits)).or_insert(i))
            .collect();
        let mut wrong = 0;
        let mut edges = std::collections::HashMap::new();
        for t in skin.index.chunks(3) {
            let around = [t[0], t[1], t[2]].map(|i| skin.bark[i as usize].x);
            assert!(
                around.iter().all(|x| (x - around[0]).abs() < 0.5),
                "one that is around half of the stem"
            );
            let t = [t[0], t[1], t[2]].map(|i| one[i as usize]);
            for (a, b) in [(t[0], t[1]), (t[1], t[2]), (t[2], t[0])] {
                *edges.entry((a, b)).or_insert(0) += 1;
            }
            let [a, b, c] = t.map(|i| skin.at[i]);
            let looks = (b - a).cross(c - a);
            let n = skin.normal[t[0]] + skin.normal[t[1]] + skin.normal[t[2]];
            wrong += (looks.dot(n) < 0.0) as usize;
        }
        assert!(
            wrong < skin.index.len() / 3 / 200,
            "{wrong} triangles look into the wood"
        );
        let top = foot.top();
        for (&(a, b), n) in &edges {
            let y = skin.at[a].y;
            // Four meet in an edge where two walls come closer than a triangle is wide.
            assert!(
                edges.get(&(b, a)) == Some(n) || y < -0.1 || y > top - 2.5 * cell,
                "a hole at {y}"
            );
        }
    }
}
