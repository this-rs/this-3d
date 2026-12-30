//! A tree, one year after the other.

use crate::Dice;
use crate::light::{Canopy, directions};
use glam::{Quat, Vec3};

/// How the axes of one order are: the trunk (0), the branches that it bears (1), what these bear (2)…
#[derive(Clone, Copy, Debug)]
pub struct Order {
    /// Laterals at the end of each shoot of the year, all at one height: a whorl.
    pub whorl: f32,
    /// Laterals along it.
    pub along: f32,
    /// Between a lateral and what bears it, in radians.
    pub angle: f32,
    /// The shoot of a lateral compared to that of its bearer.
    pub ratio: f32,
    /// How much a new shoot turns to the zenith.
    pub rise: f32,
    /// 1: laterals are to the left and to the right, as on a spruce's branch. 0: all around.
    pub flat: f32,
    /// Square metres of leaves by metre of shoot.
    pub leaves: f32,
    /// For how many years a dead axis stays on the tree.
    pub stays: u16,
}

/// The numbers of a species.
#[derive(Clone, Debug)]
pub struct Species {
    pub years: u16,
    /// The leader's shoot of one year, in metres, when it has all the light.
    pub leader: f32,
    /// How far from its foot water still gets to a shoot, in metres.
    pub reach: f32,
    pub orders: Vec<Order>,
    /// For how many years a leaf lives.
    pub leaf: u16,
    /// Under this share of the sky an axis lives on what it has, and dies after `patience` years.
    pub shade: f32,
    pub patience: u16,
    /// From this share of the sky on, a shoot is as long as can be.
    pub full: f32,
    /// How much a new shoot turns to the light.
    pub seeks: f32,
    /// The shortest shoot that is worth an axis of its own: what is shorter is in the leaves that its bearer has.
    pub least: f32,
    /// How much its direction is left to chance.
    pub strays: f32,
    /// The age at which its laterals are as strong as what bears them, if ever: its crown is a cone until then, and a dome after.
    pub yields: f32,
    /// How likely it is that a leader's bud dies in a winter: what is beside it takes over, and the trunk forks.
    pub forks: f32,
    /// Square metres of wood by square metre of leaves (Shinozaki), and by metre of twig.
    pub pipe: f32,
    /// Young's modulus of green wood, Pa, and how much more it gives with the years.
    pub stiff: f32,
    pub creep: f32,
    /// Kilograms by square metre of leaves.
    pub weight: f32,
    /// How far its leaves reach from a twig, in metres: at its very end, more for each metre from there on, and at most.
    pub tuft: (f32, f32, f32),
    /// How far they turn out of level, in radians.
    pub turns: f32,
    /// How much of what its joints ask for it gives way to: see [`Tree::settle`].
    pub joints: f32,
    pub roots: crate::root::Habit,
}

/// What stands around: what others leave of the sky.
#[derive(Clone, Copy, Debug)]
pub enum Site {
    /// Nothing does.
    Alone,
    /// Others as tall as it is on one side (a direction in the plane), and nothing on the other.
    Edge(f32, f32),
    /// Others all around.
    Among(f32),
}
impl Site {
    /// What comes from `d` to a place at `p`, when the others are `tall`.
    fn leaves(self, p: Vec3, d: Vec3, tall: f32) -> f32 {
        let gap = match self {
            Site::Alone => return 1.0,
            Site::Among(gap) => gap,
            Site::Edge(gap, to) => {
                let (s, c) = to.sin_cos();
                let along = d.x * c + d.z * s;
                if along < 0.12 * (1.0 - d.y * d.y).sqrt() {
                    return 1.0;
                }
                gap
            }
        };
        // Their crowns are cones: one has to look higher from the foot than from the top to see over them.
        let flat = (d.x * d.x + d.z * d.z).sqrt().max(1e-3);
        let over = p.y + (gap - 0.5 * (p.x * d.x + p.z * d.z) / flat) * d.y / flat;
        let t = ((over / tall.max(0.1) - 0.5) / 0.55).clamp(0.0, 1.0);
        0.05 + 0.95 * t * t * (3.0 - 2.0 * t)
    }
}

/// A run of shoots, one after the other, one a year.
#[derive(Clone, Debug)]
pub struct Axis {
    pub order: usize,
    /// What bears it, on which of its shoots, and how far along that one.
    pub on: Option<(usize, usize, f32)>,
    pub born: u16,
    pub died: Option<u16>,
    /// It has fallen: it is not there any more.
    pub gone: bool,
    /// Its shoots: a direction and a length each, and the year of each.
    pub shoots: Vec<(Vec3, f32, u16)>,
    /// Where each of them starts, and where the last one ends.
    pub points: Vec<Vec3>,
    /// The section of wood of each, in square metres.
    pub wood: Vec<f32>,
    /// Pipes of what has fallen from each: they are still there, and carry nothing.
    idle: Vec<f32>,
    moment: Vec<Vec3>,
    pub light: f32,
    vigour: f32,
    poor: u16,
    roll: f32,
}
impl Axis {
    pub fn alive(&self) -> bool {
        self.died.is_none()
    }
    pub fn radius(&self, i: usize) -> f32 {
        (self.wood[i.min(self.wood.len() - 1)] / std::f32::consts::PI).sqrt()
    }
}

pub struct Tree {
    pub axes: Vec<Axis>,
    pub species: Species,
    pub years: u16,
}

const MANY: usize = 150_000;
const HEAVY: f32 = 850.0; // Green wood, kg/m³.
const G: f32 = 9.81;

impl Tree {
    /// How many square metres of leaves there are on this shoot.
    pub fn leaves_on(&self, axis: &Axis, i: usize) -> f32 {
        let (_, long, year) = axis.shoots[i];
        if !axis.alive() || axis.gone || year + self.species.leaf < self.years {
            return 0.0;
        }
        let o = &self.species.orders[axis.order.min(self.species.orders.len() - 1)];
        o.leaves * long
    }
    pub fn leaves(&self) -> impl Iterator<Item = (Vec3, f32)> + Clone + '_ {
        self.axes.iter().flat_map(move |a| {
            (0..a.shoots.len()).filter_map(move |i| {
                let area = self.leaves_on(a, i);
                (area > 0.0).then(|| (0.5 * (a.points[i] + a.points[i + 1]), area))
            })
        })
    }
    pub fn height(&self) -> f32 {
        (self.axes.iter().filter(|a| a.alive()))
            .flat_map(|a| a.points.iter())
            .fold(0.0, |h, p| h.max(p.y))
    }
    /// What hangs lower than this is eaten, or broken by who walks there: that is why one can walk in a wood.
    pub fn browse(&mut self, under: f32) {
        for k in 0..self.axes.len() {
            let a = &self.axes[k];
            let on = a.on.is_some_and(|(b, ..)| self.axes[b].gone);
            let low = a.order > 0 && a.points.last().is_some_and(|p| p.y < under);
            self.axes[k].gone |= on || low;
        }
    }
    /// Puts each axis where what bears it has it.
    fn place(&mut self) {
        for k in 0..self.axes.len() {
            let foot = match self.axes[k].on {
                Some((b, i, t)) => {
                    let p = &self.axes[b].points;
                    p[i].lerp(p[i + 1], t)
                }
                None => Vec3::ZERO,
            };
            let a = &mut self.axes[k];
            a.points.clear();
            a.points.push(foot);
            let mut p = foot;
            for &(d, l, _) in &a.shoots {
                p += d * l;
                a.points.push(p);
            }
        }
    }
    /// Wood as thick as the pipes that go through it: those of the leaves above, and those of the leaves that there were.
    fn thicken(&mut self) {
        let n = self.axes.len();
        let mut on: Vec<Vec<(usize, f32)>> = vec![vec![]; n];
        for k in (0..n).rev() {
            let mut above = 0.0f32;
            for i in (0..self.axes[k].shoots.len()).rev() {
                above += (on[k].iter())
                    .filter(|o| o.0 == i)
                    .map(|o| o.1)
                    .sum::<f32>();
                let leaves = self.leaves_on(&self.axes[k], i);
                let a = &mut self.axes[k];
                above += a.idle[i] + self.species.pipe * (leaves + 0.06 * a.shoots[i].1);
                above = a.wood[i].max(above);
                a.wood[i] = above;
            }
            if let (Some((b, i, _)), Some(w)) = (self.axes[k].on, self.axes[k].wood.first()) {
                on[b].push((i, *w));
            }
        }
    }
    /// Forgets what has fallen.
    fn clear(&mut self) {
        let mut now = vec![usize::MAX; self.axes.len()];
        let mut kept = Vec::with_capacity(self.axes.len());
        for (k, mut a) in std::mem::take(&mut self.axes).into_iter().enumerate() {
            if let Some((b, i, t)) = a.on {
                if a.gone || now[b] == usize::MAX {
                    if now[b] != usize::MAX {
                        let bearer: &mut Axis = &mut kept[now[b]];
                        // Most of them have been taken over by what has grown since: what is left is heartwood.
                        bearer.idle[i] += 0.15 * a.wood.first().copied().unwrap_or(0.0);
                    }
                    continue;
                }
                a.on = Some((now[b], i, t));
            }
            now[k] = kept.len();
            kept.push(a);
        }
        self.axes = kept;
    }
    /// What each shoot carries: how heavy, and that times where.
    fn loads(&self) -> Vec<Vec<(f32, Vec3)>> {
        let n = self.axes.len();
        let mut loads: Vec<Vec<(f32, Vec3)>> = (self.axes.iter())
            .map(|a| vec![(0.0, Vec3::ZERO); a.shoots.len()])
            .collect();
        for k in (0..n).rev() {
            let a = &self.axes[k];
            if a.gone {
                continue;
            }
            let mut sum = (0.0, Vec3::ZERO);
            for i in (0..a.shoots.len()).rev() {
                let own =
                    a.wood[i] * a.shoots[i].1 * HEAVY + self.leaves_on(a, i) * self.species.weight;
                let at = 0.5 * (a.points[i] + a.points[i + 1]);
                let borne = loads[k][i];
                sum = (sum.0 + own + borne.0, sum.1 + own * at + borne.1);
                loads[k][i] = sum;
            }
            if let (Some((b, i, _)), true) = (a.on, !a.shoots.is_empty()) {
                let l = &mut loads[b][i];
                *l = (l.0 + sum.0, l.1 + sum.1);
            }
        }
        loads
    }
    /// Bends the wood under what this year has added to its load. (The wood of the year grows on a rod that is bent already, and keeps it so: only what comes
    /// after bends it further.)
    fn bend(&mut self) {
        let loads = self.loads();
        let mut turned: Vec<Vec<Quat>> = Vec::with_capacity(self.axes.len());
        for (k, load) in loads.iter().enumerate() {
            let mut turn = match self.axes[k].on {
                Some((b, i, _)) => turned[b][i],
                None => Quat::IDENTITY,
            };
            let mut mine = Vec::with_capacity(load.len());
            let (stiff, creep) = (self.species.stiff, self.species.creep);
            let a = &mut self.axes[k];
            for (i, &(w, wp)) in load.iter().enumerate() {
                let m = if w > 0.0 {
                    (wp - w * a.points[i]).cross(Vec3::new(0.0, -G, 0.0))
                } else {
                    Vec3::ZERO
                };
                let more = m - a.moment[i];
                a.moment[i] = m;
                if a.order == 0 {
                    // What stands straight makes the wood that keeps it so.
                    mine.push(turn);
                    continue;
                }
                let by = creep * a.shoots[i].1 * more / (stiff * second(a.wood[i]));
                // A rod that would turn by a radian in one shoot is not a rod: it has settled long before.
                let by = by * (0.35 / by.length().max(0.35));
                turn = (Quat::from_scaled_axis(by) * turn).normalize();
                a.shoots[i].0 = (turn * a.shoots[i].0).normalize();
                mine.push(turn);
            }
            turned.push(mine);
        }
        self.place();
    }
    /// Turns the wood at its joints to what costs the least skin.
    ///
    /// Of all the ways to join three thin branches, that with the least surface has their directions in balance, each as strong as it is thick:
    /// `r₀ d₀ = r₁ d₁ + r₂ d₂`. With wood as thick as its pipes, `r₀² = r₁² + r₂²`, that puts a branch and what goes on past it square to each other. A thin branch
    /// leaves sideways and turns nothing, a thick one pushes its bearer away by `atan(r₂ / r₁)`. That real networks, trees among them, go by their surface and
    /// not by their length has been shown with the minimal surfaces of string theory (Meng, Piazza, Both, Barzel, Barabási, Nature 649, 2026).
    ///
    /// Light and gravity ask for something else, and get it back a little further on: a shoot comes home to its own direction over twelve times its radius.
    fn settle(&mut self) {
        let mut turns: Vec<Vec<(usize, Vec3)>> = vec![vec![]; self.axes.len()];
        for (k, a) in self.axes.iter().enumerate() {
            let (Some((b, i, _)), false, false) = (a.on, a.gone, a.shoots.is_empty()) else {
                continue;
            };
            let bearer = &self.axes[b];
            if i + 1 >= bearer.shoots.len() {
                continue;
            }
            let (d, u) = (bearer.shoots[i].0, a.shoots[0].0);
            let across = (u - d * u.dot(d)).normalize_or_zero();
            let (own, on) = (a.radius(0), bearer.radius(i + 1).max(1e-5));
            turns[b].push((i + 1, -across * (own / on).min(1.0)));
            let (sn, cs) = (on / own.max(1e-5)).atan().sin_cos();
            turns[k].push((0, d * cs + across * sn - u));
        }
        for (a, turns) in self.axes.iter_mut().zip(&turns) {
            let mut left = Vec3::ZERO;
            for i in 0..a.shoots.len() {
                for (_, by) in turns.iter().filter(|t| t.0 == i) {
                    left += self.species.joints * *by;
                }
                let r = a.radius(i);
                let (d, long, _) = &mut a.shoots[i];
                *d = (*d + left).normalize();
                left *= (-*long / (12.0 * r)).exp();
            }
        }
        self.place();
    }
}

/// The second moment of a round section.
fn second(area: f32) -> f32 {
    (area * area / (4.0 * std::f32::consts::PI)).max(1e-14)
}

/// Any direction square to this one.
fn square(d: Vec3) -> Vec3 {
    let side = Vec3::Y.cross(d);
    if side.length() > 0.05 {
        side.normalize()
    } else {
        Vec3::X
    }
}

/// Grows one.
pub fn grow(species: &Species, site: Site, seed: u64) -> Tree {
    let mut dice = Dice::new(seed);
    let sky: Vec<Vec3> = directions(44).into_iter().filter(|d| d.y > 0.02).collect();
    // An overcast sky is three times as bright at the zenith as at the horizon.
    let bright: Vec<f32> = sky.iter().map(|d| (1.0 + 2.0 * d.y) / 3.0).collect();
    let whole: f32 = bright.iter().sum();
    let mut tree = Tree {
        species: species.clone(),
        years: 0,
        axes: vec![axis(0, None, 0, 1.0, 0.0)],
    };
    for year in 0..species.years {
        let tall = 1.0 + tree.height();
        let canopy = Canopy::new(0.34, tree.leaves());
        let n = tree.axes.len();
        for k in 0..n {
            // What bears it has died: it dies too.
            if let Some((b, ..)) = tree.axes[k].on {
                if let (Some(when), None) = (tree.axes[b].died, tree.axes[k].died) {
                    tree.axes[k].died = Some(when);
                }
                if tree.axes[b].gone {
                    tree.axes[k].gone = true;
                }
            }
            let a = &tree.axes[k];
            if a.vigour == 0.0 {
                continue;
            }
            let o = species.orders[a.order.min(species.orders.len() - 1)];
            if let Some(when) = a.died {
                let left = year.saturating_sub(when);
                if left > o.stays || (left > 1 && dice.draw() < 0.6 / (o.stays as f32 + 0.5)) {
                    tree.axes[k].gone = true;
                }
                continue;
            }
            let tip = *a.points.last().unwrap();
            let (mut sum, mut to) = (0.0, Vec3::ZERO);
            for (d, b) in sky.iter().zip(&bright) {
                let l = b * canopy.through(tip, *d) * site.leaves(tip, *d, tall);
                sum += l;
                to += l * *d;
            }
            let light = sum / whole;
            tree.axes[k].light = light;
            if light < species.shade && year > 2 {
                tree.axes[k].poor += 1;
                if tree.axes[k].poor > species.patience && k > 0 {
                    tree.axes[k].died = Some(year);
                    continue;
                }
            } else {
                tree.axes[k].poor = 0;
            }
            shoot(
                &mut tree,
                k,
                year,
                light,
                to.normalize_or(Vec3::Y),
                &mut dice,
            );
            // A bud that has not opened never will, and an axis whose last leaf has fallen is dead.
            let a = &mut tree.axes[k];
            match a.shoots.last() {
                _ if k == 0 => {}
                None => (a.died, a.gone) = (Some(year), true),
                Some(s) if s.2 + species.leaf < year => a.died = Some(year),
                _ => {}
            }
        }
        tree.years = year + 1;
        tree.clear();
        // The light keeps the number of branches down. Where it does not, the numbers of the species are wrong, and memory would be next.
        assert!(
            tree.axes.len() < MANY,
            "more branches than a tree has at {year} years"
        );
        tree.place();
        tree.thicken();
        tree.bend();
    }
    tree.settle();
    tree
}

fn axis(order: usize, on: Option<(usize, usize, f32)>, born: u16, vigour: f32, roll: f32) -> Axis {
    Axis {
        order,
        on,
        born,
        died: None,
        gone: false,
        shoots: vec![],
        points: vec![Vec3::ZERO],
        wood: vec![],
        idle: vec![],
        moment: vec![],
        light: 1.0,
        vigour,
        poor: 0,
        roll,
    }
}

/// The shoot of the year at the end of an axis, and the buds that it bears.
fn shoot(tree: &mut Tree, k: usize, year: u16, light: f32, to: Vec3, dice: &mut Dice) {
    let s = tree.species.clone();
    let order = tree.axes[k].order;
    let o = s.orders[order.min(s.orders.len() - 1)];
    // How far water has come to get here.
    let (mut path, mut at) = (0.0, (k, tree.axes[k].shoots.len()));
    loop {
        let a = &tree.axes[at.0];
        path += a.shoots[..at.1].iter().map(|s| s.1).sum::<f32>();
        match a.on {
            Some((b, i, _)) => at = (b, i),
            None => break,
        }
    }
    let far = (path / s.reach).min(1.0);
    let water = 1.0 - far * far * far;
    let fed = ((light - 0.6 * s.shade) / (s.full - 0.6 * s.shade)).clamp(0.0, 1.0);
    let a = &tree.axes[k];
    // A seedling is slow for its first years.
    let young = ((year as f32 + 3.0) / 12.0).min(1.0);
    let old = (year as f32 / s.yields).min(1.0);
    let strong = a.vigour.powf(1.0 - 0.85 * old * old);
    let long = s.leader * strong * water * fed.powf(0.8) * young * dice.between(0.78, 1.18);
    if long < s.least && k > 0 {
        // Not enough for a shoot. An axis that has light keeps its place all the same, with new leaves on the wood that it has.
        if let (Some(last), true) = (tree.axes[k].shoots.last_mut(), light > s.shade) {
            last.2 = year;
        }
        return;
    }
    let straight = match (a.shoots.last(), a.on) {
        (Some(s), _) => s.0,
        (None, None) => Vec3::Y,
        (None, Some((b, i, _))) => {
            // A bud: beside what bears it.
            let d = tree.axes[b].shoots[i].0;
            let side = square(d);
            let up = d.cross(side).normalize();
            let up = if up.y < 0.0 { -up } else { up };
            let bearer = s.orders[tree.axes[b].order.min(s.orders.len() - 1)];
            let (sn, cs) = a.roll.sin_cos();
            let out = (side * cs + up * sn * (1.0 - bearer.flat)).normalize_or(side);
            let (sa, ca) = (bearer.angle * dice.between(0.85, 1.15)).sin_cos();
            d * ca + out * sa
        }
    };
    let stray = Vec3::new(dice.sign(), dice.sign(), dice.sign()) * s.strays;
    let d = (straight + Vec3::Y * o.rise + to * s.seeks + stray).normalize();
    let a = &mut tree.axes[k];
    let i = a.shoots.len();
    a.shoots.push((d, long, year));
    let tip = *a.points.last().unwrap() + d * long;
    a.points.push(tip);
    a.wood.push(0.0);
    a.idle.push(0.0);
    a.moment.push(Vec3::ZERO);
    let (vigour, born) = (a.vigour, year);
    if order + 1 >= s.orders.len() + 4 || (order + 1 >= s.orders.len() && o.along + o.whorl == 0.0)
    {
        return;
    }
    // Weak shoots have fewer buds.
    let some = |many: f32, dice: &mut Dice| (many * fed.powf(0.5) + dice.draw()).floor() as usize;
    let next = s.orders[(order + 1).min(s.orders.len() - 1)];
    let from = dice.between(0.0, std::f32::consts::TAU);
    let many = some(o.whorl, dice);
    for j in 0..many {
        let turn = if o.flat > 0.5 {
            std::f32::consts::PI * ((j + i) % 2) as f32 + 0.5 * dice.sign()
        } else {
            from + std::f32::consts::TAU * (j as f32 + 0.3 * dice.sign()) / many as f32
        };
        let v = vigour * next.ratio * dice.between(0.75, 1.15);
        tree.axes
            .push(axis(order + 1, Some((k, i, 0.985)), born, v, turn));
    }
    let many = some(o.along, dice);
    for j in 0..many {
        let t = (j as f32 + dice.between(0.35, 0.95)) / many as f32;
        let turn = if o.flat > 0.5 {
            std::f32::consts::PI * ((j + i) % 2) as f32 + 0.5 * dice.sign()
        } else {
            from + 2.4 * (j as f32 + 1.0) + 0.5 * dice.sign()
        };
        // Buds nearer to the end make longer shoots.
        let v = vigour * next.ratio * (0.45 + 0.5 * t) * dice.between(0.75, 1.15);
        tree.axes
            .push(axis(order + 1, Some((k, i, t)), born, v, turn));
    }
    if dice.draw() < s.forks && long > 0.05 && i > 3 {
        // What is beside takes over: two or three as strong as it was.
        for j in 0..2 {
            let turn = from + std::f32::consts::PI * j as f32 + 0.4 * dice.sign();
            let v = vigour * dice.between(0.8, 1.0);
            let mut one = axis(order, Some((k, i, 0.99)), born, v, turn);
            one.poor = 0;
            tree.axes.push(one);
        }
        // It is not dead wood, it only ends there: what goes on from it is alive.
        tree.axes[k].vigour = 0.0;
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::species::{beech, pine, spruce};

    /// A rod held at one end comes down by `w L⁴ / 8 E I` under its own weight (Euler and Bernoulli).
    #[test]
    fn a_branch_bends_as_a_rod_does() {
        let mut species = spruce(1);
        species.creep = 1.0;
        species.orders[1].leaves = 0.0;
        let (many, long, area) = (160, 2.0f32, 3.0e-4f32);
        let mut trunk = axis(0, None, 0, 1.0, 0.0);
        trunk.shoots = vec![(Vec3::Y, 3.0, 0)];
        let mut rod = axis(1, Some((0, 0, 1.0)), 0, 1.0, 0.0);
        rod.shoots = vec![(Vec3::X, long / many as f32, 0); many];
        for a in [&mut trunk, &mut rod] {
            a.wood = vec![area; a.shoots.len()];
            a.idle = vec![0.0; a.shoots.len()];
            a.moment = vec![Vec3::ZERO; a.shoots.len()];
        }
        let mut tree = Tree {
            axes: vec![trunk, rod],
            species,
            years: 1,
        };
        tree.place();
        tree.bend();
        let down = 3.0 - tree.axes[1].points.last().unwrap().y;
        let told = area * HEAVY * G * long.powi(4) / (8.0 * tree.species.stiff * second(area));
        assert!(
            (down / told - 1.0).abs() < 0.03,
            "{down} m, and {told} m by the book"
        );
        // Nothing has been added since: it stays where it is.
        tree.bend();
        assert!((3.0 - tree.axes[1].points.last().unwrap().y - down).abs() < 0.02 * down);
    }

    /// Shinozaki's pipes: what bears is at least as thick as all that it bears, down to the foot, and as its leaves ask for.
    #[test]
    fn wood_is_as_thick_as_what_it_feeds() {
        for species in [spruce(24), pine(24), beech(20)] {
            let tree = grow(&species, Site::Among(6.0), 5);
            let mut borne: Vec<Vec<f32>> = tree
                .axes
                .iter()
                .map(|a| vec![0.0; a.shoots.len()])
                .collect();
            for a in &tree.axes {
                if let (Some((b, i, _)), Some(w)) = (a.on, a.wood.first()) {
                    borne[b][i] += w;
                }
            }
            for (a, borne) in tree.axes.iter().zip(&borne) {
                for i in 0..a.wood.len() {
                    let next = a.wood.get(i + 1).copied().unwrap_or(0.0);
                    assert!(a.wood[i] >= 0.999 * (next + borne[i]));
                }
            }
            let leaves: f32 = tree.leaves().map(|l| l.1).sum();
            assert!(tree.axes[0].wood[0] >= 0.999 * species.pipe * leaves && leaves > 5.0);
        }
    }

    /// How high the lowest twentieth of the leaves goes, compared to the whole tree.
    fn bare(tree: &Tree) -> f32 {
        let mut all: Vec<f32> = tree.leaves().map(|l| l.0.y).collect();
        all.sort_by(f32::total_cmp);
        all[all.len() / 20] / tree.height()
    }

    /// The same species has a crown down to the ground in the open, and a bare stem in a wood. Nothing says so but the light.
    #[test]
    fn shade_bares_the_stem() {
        for species in [spruce(45), pine(45), beech(42)] {
            let (open, wood) = (
                bare(&grow(&species, Site::Alone, 3)),
                bare(&grow(&species, Site::Among(4.0), 3)),
            );
            assert!(
                open < 0.25 && wood > 0.38,
                "{open} in the open, {wood} in a wood"
            );
        }
    }

    /// The balance at a joint, all of it given way to: what goes on and the branch are square to each other, and the thicker of them turns less.
    #[test]
    fn a_joint_is_in_balance() {
        for (r1, r2) in [(0.1f32, 0.1f32), (0.1, 0.05), (0.1, 0.01)] {
            let mut species = beech(1);
            species.joints = 1.0;
            let mut trunk = axis(0, None, 0, 1.0, 0.0);
            trunk.shoots = vec![(Vec3::Y, 1.0, 0), (Vec3::Y, 1.0, 0)];
            let mut branch = axis(1, Some((0, 0, 0.99)), 0, 1.0, 0.0);
            branch.shoots = vec![(Vec3::new(0.6, 0.8, 0.0), 1.0, 0)];
            let area = |r: f32| std::f32::consts::PI * r * r;
            trunk.wood = vec![area(r1) + area(r2), area(r1)];
            branch.wood = vec![area(r2)];
            let mut tree = Tree {
                axes: vec![trunk, branch],
                species,
                years: 1,
            };
            tree.place();
            tree.settle();
            let (on, out) = (tree.axes[0].shoots[1].0, tree.axes[1].shoots[0].0);
            assert!(on.dot(out).abs() < 1e-3, "{on} and {out}");
            let r0 = (r1 * r1 + r2 * r2).sqrt();
            assert!((r0 * Vec3::Y - r1 * on - r2 * out).length() < 1e-3 * r0);
        }
    }

    /// How the ranks of two things go together, from −1 to 1 (Spearman).
    fn together(a: &[f32], b: &[f32]) -> f32 {
        let ranks = |v: &[f32]| {
            let mut order: Vec<usize> = (0..v.len()).collect();
            order.sort_by(|i, j| v[*i].total_cmp(&v[*j]));
            let mut ranks = vec![0.0f64; v.len()];
            for (k, i) in order.into_iter().enumerate() {
                ranks[i] = k as f64 - 0.5 * (v.len() - 1) as f64;
            }
            ranks
        };
        let (a, b) = (ranks(a), ranks(b));
        let dot = |a: &[f64], b: &[f64]| a.iter().zip(b).map(|(x, y)| x * y).sum::<f64>();
        (dot(&a, &b) / (dot(&a, &a) * dot(&b, &b)).sqrt()) as f32
    }

    /// Twenty-nine tropical trees have been measured: the thicker a branch is beside its bearer, the more that one turns away from
    /// it, with a rank correlation of 0.44 (Meng et al. 2026). Here it was 0 before joints had a say.
    #[test]
    fn thick_branches_turn_what_bears_them() {
        for species in [spruce(30), beech(30), pine(30)] {
            let tree = grow(&species, Site::Among(6.0), 11);
            let (mut thick, mut turn, mut out) = (vec![], vec![], vec![]);
            for a in tree.axes.iter().filter(|a| !a.gone && !a.shoots.is_empty()) {
                let Some((b, i, t)) = a.on else { continue };
                let bearer = &tree.axes[b];
                if t < 0.9 || i + 1 >= bearer.shoots.len() || bearer.radius(i) < 0.004 {
                    continue;
                }
                let d = bearer.shoots[i].0;
                thick.push(a.radius(0) / bearer.radius(i));
                turn.push(d.angle_between(bearer.shoots[i + 1].0));
                out.push(d.angle_between(a.shoots[0].0));
            }
            let (turns, leaves) = (together(&thick, &turn), together(&thick, &out));
            assert!(
                thick.len() > 200 && turns > 0.2 && turns < 0.6 && leaves < -0.2,
                "{turns} and {leaves} over {} joints",
                thick.len()
            );
        }
    }

    /// At the edge of a wood branches live lower on the side of the light.
    #[test]
    fn an_edge_tree_leans_its_crown_out() {
        let tree = grow(&spruce(45), Site::Edge(4.0, 0.0), 9);
        let (mut out, mut inside) = (0.0, 0.0);
        for (p, a) in tree.leaves().filter(|l| l.0.y < 0.4 * tree.height()) {
            *if p.x < 0.0 { &mut out } else { &mut inside } += a;
        }
        assert!(out > 1.5 * inside, "{out} m² outside, {inside} m² inside");
    }

    #[test]
    fn a_seed_gives_one_tree() {
        let tips = |seed| {
            let t = grow(&beech(18), Site::Alone, seed);
            t.axes
                .iter()
                .map(|a| *a.points.last().unwrap())
                .collect::<Vec<_>>()
        };
        assert_eq!(tips(4), tips(4));
        assert_ne!(tips(4), tips(5));
    }

    #[test]
    fn what_is_browsed_leaves_nothing_in_the_air() {
        let mut tree = grow(&beech(40), Site::Edge(4.0, 1.0), 2);
        tree.browse(2.6);
        for a in tree.axes.iter().filter(|a| !a.gone) {
            assert!(a.order == 0 || a.points.last().unwrap().y >= 2.6);
            assert!(a.on.is_none_or(|(b, ..)| !tree.axes[b].gone));
        }
    }
}
