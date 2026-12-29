//! The blade of a leaf: where its veins go, how thick they are, and how the tissue between them bulges.
//!
//! The margin and the first two orders of veins are read on a species: how many pairs there are and at what angle they leave. All that is finer is worked out. The
//! tissue is a honeycomb of cells that each lose water, and every wall between two cells may be a vein. What flows in them follows Kirchhoff's laws; a vein is
//! as wide as what flows through it asks for, as a pipe is that costs least to keep (Bohn and Magnasco, 2007). A leaf is not in the sun everywhere at once: with
//! a load that changes from one hour to the next, such a network keeps its loops (Corson; Katifori, Szöllősi and Magnasco, 2010), and that is the mesh that one
//! sees against the light.
//!
//! The blade grew more than its veins: it is a skin held along them, that bulges as one does under pressure.

use crate::Dice;

/// What is read on a species.
#[derive(Clone, Copy, Debug)]
pub struct Form {
    /// Its width by its length.
    pub ratio: f32,
    /// How far from its base it is widest.
    pub widest: f32,
    /// How full its base and its tip are: 1 is a sine, less is rounder.
    pub full: (f32, f32),
    /// Veins on each side.
    pub pairs: usize,
    /// Between them and the midrib, at the base and at the tip, in radians.
    pub angle: (f32, f32),
    /// Its length, in millimetres.
    pub long: f32,
    /// The height of a bulge between two veins, by the way from one to the next.
    pub bulge: f32,
    /// How far its margin comes out where a vein ends.
    pub teeth: f32,
}

/// Beech, *Fagus sylvatica*.
pub const BEECH: Form = Form {
    ratio: 0.62,
    widest: 0.46,
    full: (0.50, 0.84),
    pairs: 8,
    angle: (0.92, 0.62),
    long: 82.0,
    bulge: 0.16,
    teeth: 0.018,
};

impl Form {
    /// Half of its width there, by its length: `t` from the base to the tip.
    pub fn margin(&self, t: f32) -> f32 {
        if !(0.0..1.0).contains(&t) {
            return 0.0;
        }
        let u = t.powf(0.5f32.ln() / self.widest.ln());
        let full = self.full.0 + (self.full.1 - self.full.0) * u;
        0.5 * self.ratio * (std::f32::consts::PI * u).sin().max(0.0).powf(full)
    }
    /// The veins of the second order: which side, where each leaves the midrib, and where it gets to the margin. (Along, across), by the length.
    fn ribs(&self, dice: &mut Dice) -> Vec<(f32, [[f32; 2]; 2])> {
        let mut out = vec![];
        for k in 0..2 * self.pairs {
            let side = if k % 2 == 0 { 1.0 } else { -1.0 };
            // In turn on one side and on the other, closer to each other towards the tip.
            let n = (k as f32 + 0.6 + 0.22 * dice.sign()) / (2 * self.pairs) as f32;
            let from = 0.02 + 0.86 * n * (1.12 - 0.12 * n);
            let angle = self.angle.0 + (self.angle.1 - self.angle.0) * n + 0.03 * dice.sign();
            let (s, c) = angle.sin_cos();
            // It goes on until it is at the margin, and bows a little to the tip.
            let mut l = 0.0;
            while l * s < self.margin(from + l * c + 0.10 * l * l) - 0.004 && l < 1.0 {
                l += 0.002;
            }
            out.push((
                side,
                [[from, 0.0], [from + l * c + 0.10 * l * l, side * l * s]],
            ));
        }
        out
    }
}

/// A blade that has been worked out.
pub struct Leaf {
    pub form: Form,
    /// Where two or three walls meet: along and across, in millimetres.
    pub nodes: Vec<[f32; 2]>,
    /// Between which two, and how wide it is, in millimetres (radius).
    pub veins: Vec<(usize, usize, f32)>,
    /// The first of them that come out of the midrib and of the ribs, for whoever wants to count.
    pub order: Vec<u8>,
    /// What went through each when it was last solved, by what the whole blade loses.
    pub flow: Vec<f32>,
}

/// Millimetres between two cells of the tissue.
const CELL: f32 = 0.68;
/// The midrib where it leaves the stalk, and the finest vein that is drawn (radius, millimetres).
const MIDRIB: f32 = 0.62;
const FINEST: f32 = 0.045;

pub fn grow(form: Form, seed: u64) -> Leaf {
    let mut dice = Dice::new(seed);
    let long = form.long;
    let ribs = form.ribs(&mut dice);
    // A honeycomb over the blade: two corners for each cell of a triangular lattice.
    let (dx, dy) = (CELL * 3f32.sqrt(), CELL * 1.5);
    let (cols, rows) = (
        (long / dy) as i32 + 3,
        (0.6 * form.ratio * long / dx) as i32 + 2,
    );
    let mut index = std::collections::HashMap::new();
    let mut nodes: Vec<[f32; 2]> = vec![];
    for j in -1..cols {
        for i in -rows..=rows {
            for half in 0..2 {
                let shift = if j.rem_euclid(2) == 1 { 0.5 } else { 0.0 };
                let across = (i as f32 + shift) * dx;
                let along = j as f32 * dy + half as f32 * CELL;
                let p = [
                    along + 0.32 * CELL * dice.sign(),
                    across + 0.32 * CELL * dice.sign(),
                ];
                if p[1].abs() < long * form.margin(p[0] / long) - 0.15 {
                    index.insert((j, i, half), nodes.len());
                    nodes.push(p);
                }
            }
        }
    }
    let mut walls: Vec<(usize, usize)> = vec![];
    for (&(j, i, half), &a) in &index {
        if half == 1 {
            continue;
        }
        // Up to the other corner of its own, and down to two of the row below.
        let odd = j.rem_euclid(2);
        for other in [(j, i, 1), (j - 1, i - 1 + odd, 1), (j - 1, i + odd, 1)] {
            if let Some(&b) = index.get(&other) {
                walls.push((a, b));
            }
        }
    }
    walls.sort_unstable();
    let mut by_node: Vec<Vec<usize>> = vec![vec![]; nodes.len()];
    for (k, &(a, b)) in walls.iter().enumerate() {
        by_node[a].push(k);
        by_node[b].push(k);
    }
    // The first two orders: the way through the walls that keeps closest to where such a vein goes, drawn onto it.
    let mut order = vec![0u8; walls.len()];
    let mut taken = vec![false; nodes.len()];
    let nearest = |nodes: &[[f32; 2]], p: [f32; 2]| {
        let far = |q: &[f32; 2]| (q[0] - p[0]).powi(2) + (q[1] - p[1]).powi(2);
        (0..nodes.len())
            .min_by(|&a, &b| far(&nodes[a]).total_cmp(&far(&nodes[b])))
            .unwrap()
    };
    let midrib = (1.0, [[0.0, 0.0], [0.985, 0.0]]);
    for (rank, (_, ends)) in std::iter::once(&midrib).chain(&ribs).enumerate() {
        let [mut a, mut b] = ends.map(|p| [p[0] * long, p[1] * long]);
        if rank > 0 {
            // It leaves the midrib at one of its nodes.
            let far = |n: &usize| (nodes[*n][0] - a[0]).abs() + 9.0 * nodes[*n][1].abs();
            let on = (0..nodes.len()).filter(|&n| taken[n] && nodes[n][1] == 0.0);
            let n = on.min_by(|m, n| far(m).total_cmp(&far(n))).unwrap();
            b[0] += nodes[n][0] - a[0];
            a = nodes[n];
        }
        let d = [b[0] - a[0], b[1] - a[1]];
        let l2 = d[0] * d[0] + d[1] * d[1];
        // A rib bows: see `Form::ribs`.
        let bow = if rank == 0 { 0.0 } else { 0.028 * l2.sqrt() };
        let line = |p: [f32; 2]| {
            let t = (((p[0] - a[0]) * d[0] + (p[1] - a[1]) * d[1]) / l2).clamp(0.0, 1.0);
            [a[0] + t * d[0] - bow * 4.0 * t * (1.0 - t), a[1] + t * d[1]]
        };
        let (from, to) = (nearest(&nodes, a), nearest(&nodes, b));
        let off = |p: [f32; 2]| {
            let q = line(p);
            (p[0] - q[0]).hypot(p[1] - q[1])
        };
        let path = way(&nodes, &walls, &by_node, from, to, |p| {
            1.0 + 7.0 * off(p) / CELL
        });
        for k in path {
            order[k] = order[k].max(if rank == 0 { 1 } else { 2 });
            if order[k] == 1 && rank > 0 {
                continue;
            }
            for n in [walls[k].0, walls[k].1] {
                if !std::mem::replace(&mut taken[n], true) {
                    nodes[n] = line(nodes[n]);
                }
            }
        }
    }
    let foot = nearest(&nodes, [0.0, 0.0]);
    let (radius, flow) = settle(&nodes, &walls, &by_node, &order, foot, long, seed);
    Leaf {
        form,
        veins: walls
            .iter()
            .zip(radius)
            .map(|(&(a, b), r)| (a, b, r))
            .collect(),
        nodes,
        order,
        flow,
    }
}

/// The cheapest way from one node to another, by the walls (Dijkstra).
fn way(
    nodes: &[[f32; 2]],
    walls: &[(usize, usize)],
    by_node: &[Vec<usize>],
    from: usize,
    to: usize,
    cost: impl Fn([f32; 2]) -> f32,
) -> Vec<usize> {
    let mut best = vec![(f32::MAX, usize::MAX); nodes.len()];
    let mut open = std::collections::BTreeSet::from([(0u32, from)]);
    best[from].0 = 0.0;
    while let Some((_, n)) = open.pop_first() {
        if n == to {
            break;
        }
        for &k in &by_node[n] {
            let m = walls[k].0 + walls[k].1 - n;
            let (p, q) = (nodes[n], nodes[m]);
            let middle = [0.5 * (p[0] + q[0]), 0.5 * (p[1] + q[1])];
            let c = best[n].0 + (p[0] - q[0]).hypot(p[1] - q[1]) * cost(middle);
            if c < best[m].0 {
                best[m] = (c, k);
                open.insert(((c * 1e4) as u32, m));
            }
        }
    }
    let (mut out, mut n) = (vec![], to);
    while n != from && best[n].1 != usize::MAX {
        let k = best[n].1;
        out.push(k);
        n = walls[k].0 + walls[k].1 - n;
    }
    out
}

/// How often the load is another, and how often the veins give way to it.
const HOURS: usize = 5;
const TURNS: usize = 22;

/// The width of each vein, and what flows in it.
fn settle(
    nodes: &[[f32; 2]],
    walls: &[(usize, usize)],
    by_node: &[Vec<usize>],
    order: &[u8],
    foot: usize,
    long: f32,
    seed: u64,
) -> (Vec<f32>, Vec<f32>) {
    let length: Vec<f32> = walls
        .iter()
        .map(|&(a, b)| {
            (nodes[a][0] - nodes[b][0])
                .hypot(nodes[a][1] - nodes[b][1])
                .max(0.2 * CELL)
        })
        .collect();
    let mut dice = Dice::new(seed ^ 0x51);
    // The sun is on one part of the blade and then on another: a few waves over it for each hour.
    let load: Vec<Vec<f32>> = (0..HOURS)
        .map(|_| {
            let waves: Vec<[f32; 3]> = (0..4)
                .map(|_| {
                    let (s, c) = (std::f32::consts::TAU * dice.draw()).sin_cos();
                    let k = dice.between(2.0, 9.0) * std::f32::consts::PI / long;
                    [k * c, k * s, std::f32::consts::TAU * dice.draw()]
                })
                .collect();
            let mut out: Vec<f32> = nodes
                .iter()
                .map(|p| {
                    let sun: f32 = waves
                        .iter()
                        .map(|w| (w[0] * p[0] + w[1] * p[1] + w[2]).sin())
                        .sum();
                    (0.45 * sun).exp()
                })
                .collect();
            let all: f32 = out.iter().sum();
            out.iter_mut().for_each(|v| *v /= -all);
            out[foot] += 1.0;
            out
        })
        .collect();
    // Where the first veins are, more flows from the start on: that is what makes them the first.
    let mut wide: Vec<f32> = order
        .iter()
        .map(|o| match o {
            1 => 1.0,
            2 => 0.08,
            _ => 1e-4,
        })
        .collect();
    let mut press = vec![vec![0.0f32; nodes.len()]; HOURS];
    let mut flow = vec![0.0f32; walls.len()];
    for _ in 0..TURNS {
        let conduct: Vec<f32> = wide.iter().zip(&length).map(|(w, l)| w / l).collect();
        flow.fill(0.0);
        for (load, press) in load.iter().zip(&mut press) {
            solve(walls, by_node, &conduct, load, press);
            for (k, &(a, b)) in walls.iter().enumerate() {
                flow[k] += (conduct[k] * (press[a] - press[b])).powi(2) / HOURS as f32;
            }
        }
        // A pipe carries as the fourth power of its radius and costs as the square of it: what costs least has a conductance in the power 2/3 of the
        // square of its flow, and that is Murray's law.
        for (w, q) in wide.iter_mut().zip(&flow) {
            *w = 0.5 * *w + 0.5 * q.powf(2.0 / 3.0).max(1e-7);
        }
    }
    let radius = wide
        .iter()
        .map(|w| (MIDRIB * w.powf(0.25)).max(FINEST))
        .collect();
    (radius, flow.into_iter().map(f32::sqrt).collect())
}

/// The pressure at each node, for what comes in there (conjugate gradients, with the diagonal before them).
fn solve(
    walls: &[(usize, usize)],
    by_node: &[Vec<usize>],
    conduct: &[f32],
    load: &[f32],
    x: &mut [f32],
) {
    let n = x.len();
    let diagonal: Vec<f64> = by_node
        .iter()
        .map(|w| w.iter().map(|&k| conduct[k] as f64).sum::<f64>().max(1e-12))
        .collect();
    let apply = |v: &[f64], out: &mut [f64]| {
        out.fill(0.0);
        for (k, &(a, b)) in walls.iter().enumerate() {
            let q = conduct[k] as f64 * (v[a] - v[b]);
            out[a] += q;
            out[b] -= q;
        }
    };
    let mut at: Vec<f64> = x.iter().map(|&v| v as f64).collect();
    let mut image = vec![0.0; n];
    apply(&at, &mut image);
    let mut rest: Vec<f64> = load
        .iter()
        .zip(&image)
        .map(|(l, a)| *l as f64 - a)
        .collect();
    let mut way: Vec<f64> = rest.iter().zip(&diagonal).map(|(r, d)| r / d).collect();
    let mut size: f64 = rest.iter().zip(&way).map(|(r, z)| r * z).sum();
    let enough = 1e-10
        * load
            .iter()
            .zip(&diagonal)
            .map(|(l, d)| (*l as f64).powi(2) / d)
            .sum::<f64>();
    for _ in 0..4 * n {
        if size < enough {
            break;
        }
        apply(&way, &mut image);
        let step = size
            / way
                .iter()
                .zip(&image)
                .map(|(p, a)| p * a)
                .sum::<f64>()
                .max(1e-300);
        for k in 0..n {
            at[k] += step * way[k];
            rest[k] -= step * image[k];
        }
        let next: f64 = rest.iter().zip(&diagonal).map(|(r, d)| r * r / d).sum();
        let keep = next / size;
        for k in 0..n {
            way[k] = rest[k] / diagonal[k] + keep * way[k];
        }
        size = next;
    }
    for (x, v) in x.iter_mut().zip(at) {
        *x = v as f32;
    }
}

/// A blade as it is drawn: `wide` texels from one margin to the other and `tall` from the base to the tip.
pub struct Picture {
    pub wide: usize,
    pub tall: usize,
    /// Which way it looks, to its side and to its tip (−1 to 1), from above.
    pub lean: Vec<[f32; 2]>,
    /// How much of a texel is a vein, weighed by how thick that is: 1 is the midrib.
    pub vein: Vec<f32>,
    /// How much of a texel is in the blade.
    pub cover: Vec<f32>,
    /// Its height, in millimetres.
    pub rise: Vec<f32>,
}
impl Picture {
    /// Which texel is there: `x` from side to side (−1 to 1), `t` from the foot to the tip.
    pub fn at(&self, x: f32, t: f32) -> usize {
        let i = ((0.5 + 0.5 * x) * self.wide as f32) as usize;
        let j = (t * self.tall as f32) as usize;
        j.min(self.tall - 1) * self.wide + i.min(self.wide - 1)
    }
    /// The same, half as wide and as tall.
    pub fn half(&self) -> Picture {
        let (wide, tall) = (self.wide / 2, self.tall / 2);
        let of = |k: usize| {
            let (i, j) = (2 * (k % wide), 2 * (k / wide));
            [
                j * self.wide + i,
                j * self.wide + i + 1,
                (j + 1) * self.wide + i,
                (j + 1) * self.wide + i + 1,
            ]
        };
        let mean = |from: &[f32]| {
            (0..wide * tall)
                .map(|k| of(k).iter().map(|&k| 0.25 * from[k]).sum())
                .collect()
        };
        let lean = (0..wide * tall)
            .map(|k| {
                of(k).iter().fold([0.0; 2], |s, &k| {
                    [s[0] + 0.25 * self.lean[k][0], s[1] + 0.25 * self.lean[k][1]]
                })
            })
            .collect();
        Picture {
            wide,
            tall,
            lean,
            vein: mean(&self.vein),
            cover: mean(&self.cover),
            rise: mean(&self.rise),
        }
    }
}
/// How much further than its margin a picture goes, on each side.
pub const FRAME: f32 = 1.04;

impl Leaf {
    /// Millimetres by texel.
    pub fn picture(&self, wide: usize, tall: usize) -> Picture {
        let (long, form) = (self.form.long, self.form);
        let half = 0.5 * form.ratio * long * FRAME;
        let texel = [2.0 * half / wide as f32, long / tall as f32];
        let n = wide * tall;
        let ends: Vec<[f32; 2]> = (self.order.iter().zip(&self.veins))
            .filter(|(o, _)| **o == 2)
            .flat_map(|(_, v)| [self.nodes[v.0], self.nodes[v.1]])
            .collect();
        let place = |i: usize, j: usize| {
            [
                (j as f32 + 0.5) * texel[1],
                (i as f32 + 0.5) * texel[0] - half,
            ]
        };
        let mut cover = vec![0.0f32; n];
        for j in 0..tall {
            let t = (j as f32 + 0.5) / tall as f32;
            let edge = long * form.margin(t);
            // A vein ends in a point of the margin, and it draws back between two of them.
            for side in [-1.0f32, 1.0] {
                let near = (ends.iter())
                    .filter(|p| p[1] * side > 0.82 * long * form.margin(p[0] / long))
                    .map(|p| (p[0] / long - t).abs())
                    .fold(1.0f32, f32::min);
                let apart = 0.5 / form.pairs as f32;
                let tooth = 1.0 + form.teeth * (1.0 - 2.0 * (near / apart).min(1.0));
                for i in 0..wide {
                    let p = place(i, j);
                    if p[1] * side > 0.0 {
                        cover[j * wide + i] =
                            ((edge * tooth - p[1].abs()) / texel[0] + 0.5).clamp(0.0, 1.0);
                    }
                }
            }
        }
        let mut vein = vec![0.0f32; n];
        let mut stiff = vec![0.0f32; n];
        for &(a, b, r) in &self.veins {
            let (p, q) = (self.nodes[a], self.nodes[b]);
            let reach = r + texel[0].max(texel[1]);
            let span = |k: usize, by: f32, from: f32| {
                let (lo, hi) = (p[k].min(q[k]) - reach, p[k].max(q[k]) + reach);
                (
                    ((lo - from) / by).floor().max(0.0) as usize,
                    ((hi - from) / by).ceil().max(0.0) as usize,
                )
            };
            let (j0, j1) = span(0, texel[1], 0.0);
            let (i0, i1) = span(1, texel[0], -half);
            let d = [q[0] - p[0], q[1] - p[1]];
            let l2 = (d[0] * d[0] + d[1] * d[1]).max(1e-6);
            for j in j0..j1.min(tall) {
                for i in i0..i1.min(wide) {
                    let c = place(i, j);
                    let t = (((c[0] - p[0]) * d[0] + (c[1] - p[1]) * d[1]) / l2).clamp(0.0, 1.0);
                    let off = (c[0] - p[0] - t * d[0]).hypot(c[1] - p[1] - t * d[1]);
                    let size = 0.5 * (texel[0] + texel[1]);
                    let share = ((r - off) / size + 0.5).clamp(0.0, 1.0).min(2.0 * r / size);
                    let k = j * wide + i;
                    vein[k] = vein[k].max(share * (r / MIDRIB).powf(0.42).min(1.0));
                    stiff[k] = stiff[k].max(share * (r / MIDRIB).powi(3));
                }
            }
        }
        let rise = self.bulges(&cover, &stiff, wide, tall, texel);
        let mut lean = vec![[0.0f32; 2]; n];
        for j in 0..tall {
            for i in 0..wide {
                let k = j * wide + i;
                if cover[k] <= 0.0 {
                    continue;
                }
                let at = |i: usize, j: usize| {
                    if cover[j * wide + i] > 0.0 {
                        rise[j * wide + i]
                    } else {
                        rise[k]
                    }
                };
                let x =
                    (at((i + 1).min(wide - 1), j) - at(i.saturating_sub(1), j)) / (2.0 * texel[0]);
                let y =
                    (at(i, (j + 1).min(tall - 1)) - at(i, j.saturating_sub(1))) / (2.0 * texel[1]);
                let l = (1.0 + x * x + y * y).sqrt();
                lean[k] = [-x / l, -y / l];
            }
        }
        Picture {
            wide,
            tall,
            lean,
            vein,
            cover,
            rise,
        }
    }

    /// A skin that is held along the veins, as firmly as they are stiff, and that wants to be larger than it is: −∇²h + s·h = p.
    fn bulges(
        &self,
        cover: &[f32],
        stiff: &[f32],
        wide: usize,
        tall: usize,
        texel: [f32; 2],
    ) -> Vec<f32> {
        // Between two ribs `apart` from each other a skin rises by p·apart²/8.
        let apart = 0.84 * self.form.long / self.form.pairs as f32 * self.form.angle.0.sin();
        let push = 8.0 * self.form.bulge / apart;
        let (cx, cy) = (1.0 / texel[0].powi(2), 1.0 / texel[1].powi(2));
        let mut h = vec![0.0f32; wide * tall];
        // The finest veins give a little, and the first two orders do not.
        let hold: Vec<f32> = stiff.iter().map(|s| 1500.0 * s).collect();
        for turn in 0..700 {
            for odd in 0..2 {
                for j in 0..tall {
                    for i in ((j + odd) % 2..wide).step_by(2) {
                        let k = j * wide + i;
                        if cover[k] <= 0.0 {
                            continue;
                        }
                        // Nothing pulls at its margin.
                        let (mut sum, mut all) = (0.0, hold[k]);
                        for (there, m, c) in [
                            (i > 0, k.wrapping_sub(1), cx),
                            (i + 1 < wide, k + 1, cx),
                            (j > 0, k.wrapping_sub(wide), cy),
                            (j + 1 < tall, k + wide, cy),
                        ] {
                            if there && cover[m] > 0.0 {
                                sum += c * h[m];
                                all += c;
                            }
                        }
                        let new = (sum + push) / all;
                        let over = if turn < 20 { 1.0 } else { 1.86 };
                        h[k] += over * (new - h[k]);
                    }
                }
            }
        }
        h
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// What comes to a node leaves it again, but for what is lost there.
    #[test]
    fn what_flows_in_flows_out() {
        // A square of pipes with one that crosses it, from a book: 1 comes in at one corner and leaves at the other.
        let walls = [(0, 1), (0, 2), (1, 2), (1, 3), (2, 3)];
        let by_node: Vec<Vec<usize>> = (0..4)
            .map(|n| {
                (0..5)
                    .filter(|&k| walls[k].0 == n || walls[k].1 == n)
                    .collect()
            })
            .collect();
        let conduct = [1.0f32, 2.0, 3.0, 2.0, 1.0];
        let mut x = vec![0.0; 4];
        solve(&walls, &by_node, &conduct, &[1.0, 0.0, 0.0, -1.0], &mut x);
        let q = |k: usize| conduct[k] * (x[walls[k].0] - x[walls[k].1]);
        // Solved by hand: 9/13 between its ends.
        assert!((q(0) + q(1) - 1.0).abs() < 1e-5 && (q(3) + q(4) - 1.0).abs() < 1e-5);
        assert!((q(0) - q(2) - q(3)).abs() < 1e-5);
        assert!((x[0] - x[3] - 9.0 / 13.0).abs() < 1e-4, "{}", x[0] - x[3]);
    }

    #[test]
    fn a_beech_leaf() {
        let leaf = grow(BEECH, 3);
        let whole: f32 = 1.0;
        // Murray: at each fork the cubes of the radii that go on add up to the cube of what comes, for all that is wider than the finest.
        let mut by_node: Vec<Vec<usize>> = vec![vec![]; leaf.nodes.len()];
        for (k, v) in leaf.veins.iter().enumerate() {
            by_node[v.0].push(k);
            by_node[v.1].push(k);
        }
        let (mut off, mut n) = (0.0, 0);
        for at in &by_node {
            let mut r: Vec<f32> = at.iter().map(|&k| leaf.veins[k].2).collect();
            r.sort_by(|a, b| b.total_cmp(a));
            if r.len() == 3 && r[2] > 1.3 * FINEST {
                off += ((r[1].powi(3) + r[2].powi(3)) / r[0].powi(3) - 1.0).abs();
                n += 1;
            }
        }
        assert!(
            n > 25 && off / (n as f32) < 0.12,
            "{} at {n} forks",
            off / n as f32
        );
        // The stalk carries all of it, and a rib a few hundredths.
        let widest = leaf.veins.iter().map(|v| v.2).fold(0.0, f32::max);
        assert!(
            (widest / MIDRIB - 1.0).abs() < 0.12
                && leaf.flow.iter().cloned().fold(0.0, f32::max) < 1.02 * whole
        );
        // No cell is open, and none is without a vein: a mesh and not a tree.
        let loops = leaf.veins.len() + 1 - leaf.nodes.len();
        assert!((1800..3600).contains(&loops), "{loops} cells");
        let second = leaf.order.iter().filter(|&&o| o == 2).count();
        assert!(second > 200);
    }

    #[test]
    fn it_bulges_between_its_ribs() {
        let leaf = grow(BEECH, 3);
        let p = leaf.picture(96, 144);
        let of = |keep: &dyn Fn(usize) -> bool| {
            let all: Vec<f32> = (0..p.rise.len())
                .filter(|&k| p.cover[k] > 0.99 && keep(k))
                .map(|k| p.rise[k])
                .collect();
            all.iter().sum::<f32>() / all.len() as f32
        };
        let (on, between) = (of(&|k| p.vein[k] > 0.45), of(&|k| p.vein[k] < 0.3));
        assert!(
            on < 0.45 * between && between > 0.2 && between < 2.5,
            "{on} mm on them and {between} between"
        );
        // Two thirds as wide as it is long.
        let area = p.cover.iter().sum::<f32>() / p.cover.len() as f32 * FRAME * BEECH.ratio;
        assert!(
            (0.44..0.60).contains(&area),
            "{area} of the square of its length"
        );
    }
}
