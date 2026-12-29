//! Bark: a dead skin on a stem that goes on growing.
//!
//! A stem gets thicker every year, and the bark that it had cannot. It is stretched around the stem until it tears, and each tear takes the load off what is beside
//! it and puts it on what is at its ends: that is why cracks run on, why they run along the stem, and why there is a distance between them (Federl and
//! Prusinkiewicz, 2004). The wood grows a little at a time; a crack starts where the layer is asked for most beside what it
//! bears, runs square to the strongest pull, and eases what is around it, across itself, as far as the wood lets it slip. So one that comes near another turns
//! and meets it square, and what is left between them is a plate.
//!
//! Under a layer that has cracked there is a younger one. A plate that is loose falls, and shows it: that is all that a pine is, up in its stem.
//!
//! A beech has no such skin: its first one grows with it. Whatever marked it once is there for ever, and as much wider as the stem is thicker since.

use crate::Dice;

/// What is read on a species.
#[derive(Clone, Copy, Debug)]
pub struct Skin {
    /// How far a layer is stretched before it falls, around the stem and along it, by what it bears.
    pub stretch: (f32, f32),
    /// How far a crack takes the load off, in millimetres: a plate is two or three of these wide.
    pub grip: f32,
    /// How uneven its strength is.
    pub uneven: f32,
    /// How many layers there are to be seen, and how likely it is that a plate of one is still there.
    pub layers: usize,
    pub stays: f32,
    /// How thick a layer is, and how much the edge of a plate lifts, in millimetres.
    pub thick: f32,
    pub lifts: f32,
    /// How far the edge of a plate is worn round, in millimetres.
    pub worn: f32,
    /// How wide the oldest cracks are open, on each side, in millimetres.
    pub gapes: f32,
}

/// Norway spruce: small thin scales, a finger wide, that come loose at their edge.
pub const SPRUCE: Skin = Skin {
    stretch: (1.75, 1.45),
    grip: 24.0,
    uneven: 0.26,
    layers: 3,
    stays: 0.66,
    thick: 2.0,
    lifts: 1.3,
    worn: 1.6,
    gapes: 2.2,
};
/// Scots pine at the foot of its stem: thick plates, longer than wide, between furrows.
pub const PINE: Skin = Skin {
    stretch: (1.75, 1.18),
    grip: 46.0,
    uneven: 0.30,
    layers: 6,
    stays: 0.66,
    thick: 2.7,
    lifts: 0.8,
    worn: 1.3,
    gapes: 5.0,
};

/// A piece of bark that goes on over its four edges.
pub struct Relief {
    pub wide: usize,
    pub tall: usize,
    /// Millimetres by texel.
    pub texel: f32,
    /// In millimetres, over the deepest.
    pub rise: Vec<f32>,
    /// For how long it has been in the weather: 0 is what fell bare last.
    pub age: Vec<f32>,
    /// How much of the sky gets there.
    pub open: Vec<f32>,
}

/// How many millimetres of a stem a piece is.
pub const ACROSS: f32 = 550.0;

/// Smooth noise of about −1 to 1 that goes on over the edges: `low` bumps around, then twice as many half as high, `turns` times.
fn cloud(wide: usize, tall: usize, low: usize, turns: usize, dice: &mut Dice) -> Vec<f32> {
    let mut out = vec![0.0f32; wide * tall];
    let mut high = 1.0;
    for turn in 0..turns {
        let (nx, ny) = (low << turn, ((low << turn) * tall / wide).max(1));
        let knots: Vec<f32> = (0..nx * ny).map(|_| dice.sign()).collect();
        for (k, out) in out.iter_mut().enumerate() {
            let x = (k % wide) as f32 * nx as f32 / wide as f32;
            let y = (k / wide) as f32 * ny as f32 / tall as f32;
            let (i, j) = (x as usize, y as usize);
            let soft = |t: f32| t * t * (3.0 - 2.0 * t);
            let (u, v) = (soft(x - i as f32), soft(y - j as f32));
            let at = |i: usize, j: usize| knots[j % ny * nx + i % nx];
            let low = at(i, j) + (at(i + 1, j) - at(i, j)) * u;
            let top = at(i, j + 1) + (at(i + 1, j + 1) - at(i, j + 1)) * u;
            *out += high * (low + (top - low) * v);
        }
        high *= 0.5;
    }
    out
}

/// How far each cell is from the nearest that is `on`, in cells, over the edges too, and which one that is.
fn away(on: &[bool], wide: usize, tall: usize) -> Vec<(f32, usize)> {
    // Where the nearest one is, passed on from cell to cell with steps that get shorter (Rong and Tan, 2006).
    let mut near: Vec<Option<[i32; 2]>> = (0..on.len())
        .map(|k| on[k].then_some([(k % wide) as i32, (k / wide) as i32]))
        .collect();
    let off = |k: usize, p: [i32; 2]| {
        let part = |a: i32, b: i32, n: usize| {
            let d = (a - b).rem_euclid(n as i32);
            d.min(n as i32 - d) as f32
        };
        part((k % wide) as i32, p[0], wide).hypot(part((k / wide) as i32, p[1], tall))
    };
    let mut step = (wide.max(tall) / 2).next_power_of_two();
    let mut last = false;
    loop {
        let before = near.clone();
        for (k, own) in near.iter_mut().enumerate() {
            for dj in -1..=1i32 {
                for di in -1..=1i32 {
                    let i = ((k % wide) as i32 + di * step as i32).rem_euclid(wide as i32) as usize;
                    let j = ((k / wide) as i32 + dj * step as i32).rem_euclid(tall as i32) as usize;
                    if let Some(p) = before[j * wide + i]
                        && own.is_none_or(|q| off(k, p) < off(k, q))
                    {
                        *own = Some(p);
                    }
                }
            }
        }
        if last {
            break;
        }
        last = step == 1;
        step = (step / 2).max(1);
    }
    (0..on.len())
        .map(|k| {
            near[k].map_or((1e3, k), |p| {
                (off(k, p), p[1] as usize * wide + p[0] as usize)
            })
        })
        .collect()
}

/// A layer of bark as it tears.
struct Layer {
    wide: usize,
    tall: usize,
    /// How far a crack takes the load off, in cells.
    grip: f32,
    /// How much each place bears, and how far its fibres are from straight up.
    strong: Vec<f32>,
    grain: Vec<f32>,
    /// For each way that a crack may look, how much the nearest one that looks there takes off.
    eased: Vec<[f32; WAYS]>,
    /// When a crack went through, from 0 to 1, and which one.
    torn: Vec<Option<f32>>,
    whose: Vec<u32>,
    ways: [[f32; 2]; WAYS],
    /// How much of what is taken off one way is so another way, that many further round.
    shared: [f32; WAYS],
}
const WAYS: usize = 12;
impl Layer {
    fn at(&self, p: [f32; 2]) -> usize {
        let i = (p[0].floor() as i32).rem_euclid(self.wide as i32) as usize;
        let j = (p[1].floor() as i32).rem_euclid(self.tall as i32) as usize;
        j * self.wide + i
    }
    /// The strongest pull there, and which way it goes: what the growth of the wood asks for, less what the cracks nearby have taken off across themselves.
    fn pull(&self, k: usize, by: [f32; 2]) -> (f32, [f32; 2]) {
        let mut most = (0.0, [1.0, 0.0]);
        for (a, e) in self.ways.iter().enumerate() {
            let left = (self.eased[k].iter().enumerate())
                .map(|(b, part)| part * self.shared[(a + WAYS - b) % WAYS])
                .fold(0.0, f32::max);
            let pull = (by[0] * e[0] * e[0] + by[1] * e[1] * e[1]) * (1.0 - left);
            if pull > most.0 {
                most = (pull, *e);
            }
        }
        most
    }
    fn open(&mut self, k: usize, when: f32, whose: u32) {
        if self.torn[k].is_none() {
            self.torn[k] = Some(when);
            self.whose[k] = whose;
        }
    }
    /// A crack goes through there, `along`: what is around it is eased.
    fn cut(&mut self, p: [f32; 2], along: [f32; 2]) {
        let way = (along[0].atan2(-along[1]) / std::f32::consts::PI * WAYS as f32).round() as i32;
        let way = way.rem_euclid(WAYS as i32) as usize;
        let far = (3.5 * self.grip).ceil() as i32;
        for dj in -far..=far {
            for di in -far..=far {
                let part = (-((di * di + dj * dj) as f32).sqrt() / self.grip).exp();
                let m = self.at([p[0] + di as f32, p[1] + dj as f32]);
                let eased = &mut self.eased[m][way];
                *eased = eased.max(part);
            }
        }
    }
    /// From `p` on, as long as it is pulled apart by more than a part of what it bears, or until there is a crack already. Where it stopped, if it may go on when
    /// it is pulled more.
    fn run(
        &mut self,
        mut p: [f32; 2],
        mut along: [f32; 2],
        by: [f32; 2],
        when: f32,
        whose: u32,
        dice: &mut Dice,
    ) -> Option<([f32; 2], [f32; 2])> {
        // At the end of a crack the pull is more than it is anywhere else, so that it goes on where none would start.
        const GOES_ON: f32 = 0.55;
        let mut own: std::collections::VecDeque<([f32; 2], [f32; 2])> = Default::default();
        // What it has just torn does not ease what is ahead of it: it is eased a little later.
        let late = (1.5 * self.grip).ceil() as usize;
        let mut tip = None;
        for _ in 0..8 * self.tall {
            let k = self.at(p);
            let (pull, across) = self.pull(k, by);
            if pull < GOES_ON * self.strong[k] {
                tip = Some((p, along));
                break;
            }
            // Square to the strongest pull, and it does not turn on the spot.
            let mut to = [-across[1], across[0]];
            if to[0] * along[0] + to[1] * along[1] < 0.0 {
                to = [-to[0], -to[1]];
            }
            let shake = 0.9 * self.grain[k] + 0.2 * dice.sign();
            let keep = 0.6;
            let next = [
                keep * along[0] + (1.0 - keep) * (to[0] - shake * to[1]),
                keep * along[1] + (1.0 - keep) * (to[1] + shake * to[0]),
            ];
            let l = next[0].hypot(next[1]).max(1e-3);
            along = [next[0] / l, next[1] / l];
            // Half a cell at a time, and no way through between two of them.
            let mut met = false;
            for _ in 0..2 {
                let before = self.at(p);
                p = [p[0] + 0.5 * along[0], p[1] + 0.5 * along[1]];
                let k = self.at(p);
                if k == before {
                    continue;
                }
                if self.torn[k].is_some() && self.whose[k] != whose {
                    met = true;
                    break;
                }
                self.open(k, when, whose);
                let corner = self.at([p[0], p[1] - 0.5 * along[1]]);
                self.open(corner, when, whose);
            }
            own.push_back((p, along));
            if own.len() > late {
                let (p, along) = own.pop_front().unwrap();
                self.cut(p, along);
            }
            if met {
                break;
            }
        }
        for (p, along) in own {
            self.cut(p, along);
        }
        tip
    }
}

/// The cracks of one layer: when each cell was torn, if it was. The wood grows a little, and then whatever is asked for more than it bears tears, the weakest
/// place first.
fn tear(skin: &Skin, wide: usize, tall: usize, cell: f32, dice: &mut Dice) -> Vec<Option<f32>> {
    let around = |mm: f32| ((ACROSS * wide as f32 * cell / ACROSS / mm).round() as usize).max(2);
    // Weak here and strong there, over a few of its plates and over a part of one.
    let broad = cloud(wide, tall, around(9.0 * skin.grip), 2, dice);
    let near = cloud(wide, tall, around(1.6 * skin.grip), 2, dice);
    let strong = (0..wide * tall)
        .map(|k| (1.0 + skin.uneven * (0.5 * broad[k] + 0.7 * near[k])).max(0.3))
        .collect();
    let mut layer = Layer {
        wide,
        tall,
        grip: skin.grip / cell,
        strong,
        grain: cloud(wide, tall, around(0.8 * skin.grip), 2, dice),
        eased: vec![[0.0; WAYS]; wide * tall],
        ways: std::array::from_fn(|a| {
            let (s, c) = (a as f32 * std::f32::consts::PI / WAYS as f32).sin_cos();
            [c, s]
        }),
        shared: std::array::from_fn(|a| {
            (a as f32 * std::f32::consts::PI / WAYS as f32)
                .cos()
                .powi(2)
        }),
        torn: vec![None; wide * tall],
        whose: vec![0; wide * tall],
    };
    let mut many = 0;
    let mut tips: Vec<([f32; 2], [f32; 2], u32)> = vec![];
    let steps = 48;
    for n in 1..=steps {
        let t = n as f32 / steps as f32;
        let by = [skin.stretch.0 * t, skin.stretch.1 * t];
        let asked = |l: &Layer, k: usize| l.pull(k, by).0 / l.strong[k];
        for (p, along, whose) in std::mem::take(&mut tips) {
            tips.extend(
                layer
                    .run(p, along, by, t, whose, dice)
                    .map(|(p, along)| (p, along, whose)),
            );
        }
        let mut weak: Vec<(f32, usize)> = (0..wide * tall)
            .map(|k| (asked(&layer, k), k))
            .filter(|w| w.0 > 1.0)
            .collect();
        weak.sort_by(|a, b| b.0.total_cmp(&a.0));
        for (_, k) in weak {
            // One that tore since may have eased it.
            if layer.torn[k].is_some() || asked(&layer, k) <= 1.0 {
                continue;
            }
            let p = [(k % wide) as f32 + 0.5, (k / wide) as f32 + 0.5];
            let (_, across) = layer.pull(k, by);
            let along = [-across[1], across[0]];
            many += 1;
            layer.open(k, t, many);
            for along in [along, [-along[0], -along[1]]] {
                tips.extend(
                    layer
                        .run(p, along, by, t, many, dice)
                        .map(|(p, along)| (p, along, many)),
                );
            }
        }
    }
    layer.torn
}

/// The plates between the cracks: a number for each cell, 0 for a crack.
fn plates(torn: &[Option<f32>], wide: usize, tall: usize) -> Vec<u32> {
    let mut of = vec![0u32; torn.len()];
    let mut n = 0;
    for start in 0..torn.len() {
        if of[start] != 0 || torn[start].is_some() {
            continue;
        }
        n += 1;
        of[start] = n;
        let mut todo = vec![start];
        while let Some(k) = todo.pop() {
            let (i, j) = (k % wide, k / wide);
            for m in [
                j * wide + (i + 1) % wide,
                j * wide + (i + wide - 1) % wide,
                (j + 1) % tall * wide + i,
                (j + tall - 1) % tall * wide + i,
            ] {
                if of[m] == 0 && torn[m].is_none() {
                    of[m] = n;
                    todo.push(m);
                }
            }
        }
    }
    of
}

/// A piece of bark, `wide` texels around and as many times that along as `tall` says. The sheet has half as many nodes on each side.
pub fn grow(skin: &Skin, wide: usize, tall: usize, seed: u64) -> Relief {
    let (w, h) = (wide / 2, tall / 2);
    let cell = ACROSS / w as f32;
    let mut dice = Dice::new(seed);
    let mut rise = vec![0.0f32; w * h];
    let mut age = vec![0.0f32; w * h];
    let rough = cloud(w, h, 9, 4, &mut dice);
    // From the inside out: what is on top hides what is under it.
    for layer in 0..skin.layers {
        let torn = tear(skin, w, h, cell, &mut dice);
        let of = plates(&torn, w, h);
        let most = of.iter().copied().max().unwrap_or(0) as usize;
        let mut size = vec![0usize; most + 1];
        of.iter().for_each(|&n| size[n as usize] += 1);
        // The deepest layer is all there; of the others a plate may have fallen, and a small one more likely than a large one.
        let there: Vec<bool> = (0..=most)
            .map(|n| {
                let grips = (size[n] as f32 * cell * cell / (skin.grip * skin.grip))
                    .min(1.0)
                    .powf(0.35);
                layer == 0 || dice.draw() < skin.stays * (0.55 + 0.6 * grips)
            })
            .collect();
        let gone: Vec<bool> = of.iter().map(|&n| n == 0 || !there[n as usize]).collect();
        let edge = away(&gone, w, h);
        // One layer in the weather for longer than the one under it.
        let old = (layer + 1) as f32 / skin.layers as f32;
        let tilt: Vec<[f32; 3]> = (0..=most)
            .map(|_| [dice.sign(), dice.sign(), dice.draw()])
            .collect();
        for k in 0..w * h {
            // A crack that is there for long is open wide: the stem has grown under it since.
            let (far, from) = edge[k];
            let since = torn[from].map_or(0.0, |t| 1.0 - t);
            let d = (far - 0.5).max(0.0) * cell - skin.gapes * since;
            if d <= 0.0 || gone[k] {
                // A crack goes down to the layer under it, and into the deepest.
                if layer == 0 {
                    rise[k] = -0.6 * skin.thick;
                }
                continue;
            }
            // The edge is worn round, and has come up a little from what it was on.
            let worn = 1.0 - (-d / skin.worn).exp();
            let lift =
                skin.lifts * (-(d - 1.2 * skin.worn).max(0.0) / (0.2 * skin.grip)).exp() * worn;
            let [a, b, c] = tilt[of[k] as usize];
            let lean = 0.12
                * skin.thick
                * (a * (k % w) as f32 * cell / skin.grip + b * (k / w) as f32 * cell / skin.grip)
                    .sin();
            let under = rise[k].max(0.0);
            rise[k] = under
                + skin.thick * (0.35 + 0.65 * worn) * (0.75 + 0.5 * c)
                + lift
                + lean
                + 0.07 * skin.thick * rough[k];
            age[k] = old * (0.55 + 0.45 * c);
        }
    }
    let low = rise.iter().copied().fold(f32::MAX, f32::min);
    rise.iter_mut().for_each(|r| *r -= low);
    finish(
        finer(&rise, w, h),
        finer(&age, w, h),
        wide,
        tall,
        0.10 * skin.thick,
        &mut dice,
    )
}

/// A lichen of the crust kind goes on from where it has started by as much each year on every side, and stops where it meets another one: there both leave a dark
/// line. For each place which one is there, how far it is from its edge in millimetres, and whether that is another lichen.
fn lichens(w: usize, h: usize, cell: f32, dice: &mut Dice) -> Vec<Option<(usize, f32, bool)>> {
    let mut first = vec![(f32::MAX, usize::MAX); w * h];
    let mut second = vec![f32::MAX; w * h];
    let area = w as f32 * h as f32 * cell * cell / 1e4;
    // They come where one has done well: in groups, and more of them small than large.
    let rich = cloud(w, h, 4, 3, dice);
    let bent = [cloud(w, h, 17, 4, dice), cloud(w, h, 17, 4, dice)];
    let mut n = 0;
    while n < (5.5 * area) as usize {
        let (x, y) = (dice.draw() * w as f32, dice.draw() * h as f32);
        n += 1;
        if dice.draw() > 0.5 + 0.9 * rich[y as usize % h * w + x as usize % w] {
            continue;
        }
        let grown = 2.0 + 34.0 * dice.draw().powf(4.5);
        let reach = (1.5 * grown / cell).ceil() as i32;
        for dj in -reach..=reach {
            for di in -reach..=reach {
                let k = (y as i32 + dj).rem_euclid(h as i32) as usize * w
                    + (x as i32 + di).rem_euclid(w as i32) as usize;
                let (u, v) = (
                    di as f32 * cell + 0.42 * grown * bent[0][k],
                    dj as f32 * cell + 0.42 * grown * bent[1][k],
                );
                // How long it takes to get there: less than nothing is within what it has had time for.
                let late = u.hypot(1.15 * v) - grown;
                if late < first[k].0 {
                    if first[k].1 != n {
                        second[k] = first[k].0;
                    }
                    first[k] = (late, n);
                } else if late < second[k] {
                    second[k] = late;
                }
            }
        }
    }
    (first.iter().zip(&second))
        .map(|(&(late, n), &next)| {
            (late < 0.0).then(|| (n, (-late).min(0.5 * (next - late)), next < 0.0))
        })
        .collect()
}

/// A beech: its first skin, with all that ever marked it.
pub fn smooth(w: usize, h: usize, seed: u64) -> Relief {
    let cell = ACROSS / w as f32;
    let mut dice = Dice::new(seed);
    let mut rise = vec![0.0f32; w * h];
    let mut dark = vec![0.0f32; w * h];
    // Pores and small wounds are round when they are made. A stem that is `t` times as thick since has drawn each out around it, and as flat.
    let mut mark = |x: f32, y: f32, a: f32, b: f32, up: f32, tone: f32, soft: f32| {
        let (ni, nj) = (
            (1.6 * a / cell).ceil() as i32 + 1,
            (1.6 * b / cell).ceil() as i32 + 1,
        );
        let least = 0.6 * cell;
        // Finer than a texel: as faint as it is thin.
        let share = (b / least).min(1.0);
        for dj in -nj..=nj {
            for di in -ni..=ni {
                let r = (di as f32 * cell / a).hypot(dj as f32 * cell / b.max(least));
                let t = share * (1.0 - ((r - 1.0) / soft + 0.5).clamp(0.0, 1.0));
                let i = ((x / cell) as i32 + di).rem_euclid(w as i32) as usize;
                let j = ((y / cell) as i32 + dj).rem_euclid(h as i32) as usize;
                let k = j * w + i;
                rise[k] += up * t;
                dark[k] += tone * t * (1.0 - dark[k].abs().min(1.0));
            }
        }
    };
    let long = ACROSS * h as f32 / w as f32;
    let area = ACROSS * long / 1e4;
    for _ in 0..(16.0 * area) as usize {
        let t = 1.0 + 13.0 * dice.draw().powi(3);
        let r = dice.between(0.4, 1.2);
        let (x, y) = (ACROSS * dice.draw(), long * dice.draw());
        mark(
            x,
            y,
            r * t,
            r / t.powf(0.25),
            dice.between(0.15, 0.5),
            dice.between(0.35, 0.9),
            0.8,
        );
    }
    // Folds across: the skin is pressed together along the stem where it leans or bears something. Each is a few short arcs, no two as long.
    for _ in 0..(0.55 * area) as usize {
        let (x, y) = (ACROSS * dice.draw(), long * dice.draw());
        let (half, up) = (12.0 + 60.0 * dice.draw().powi(2), dice.between(0.10, 0.45));
        let pitch = dice.between(2.5, 7.0);
        for k in 0..2 + (5.0 * dice.draw()) as usize {
            let l = half * dice.between(0.3, 1.0);
            let bow = dice.between(-0.02, 0.05);
            let (x, y) = (
                x + 0.4 * half * dice.sign(),
                y + (k as f32 + 0.3 * dice.sign()) * pitch,
            );
            for m in -6..=6 {
                let u = m as f32 / 6.0;
                mark(
                    x + u * l,
                    y - bow * l * u * u * 4.0,
                    l / 7.0,
                    0.8 * (1.1 - u.abs()),
                    -up,
                    0.30,
                    0.9,
                );
            }
        }
    }
    // Scars of branches that fell long ago: a low eye, wider than high, and its two brows.
    for _ in 0..(0.016 * area) as usize {
        let (x, y) = (ACROSS * dice.draw(), long * dice.draw());
        let r = dice.between(9.0, 20.0);
        for k in 0..6 {
            let k = k as f32;
            mark(
                x,
                y,
                r * (1.7 - 0.22 * k),
                r * (0.75 - 0.10 * k),
                if k as i32 % 2 == 0 { 0.8 } else { -0.6 },
                0.12,
                0.35,
            );
        }
        for m in -14..=14 {
            let u = m as f32 / 14.0;
            for k in 0..3 {
                let k = k as f32;
                mark(
                    x + 2.6 * r * u,
                    y + r * (1.1 + 0.35 * k - 1.9 * u * u),
                    0.16 * r,
                    0.9,
                    -0.35,
                    0.34,
                    0.9,
                );
            }
        }
    }
    let (far, near, grain) = (
        cloud(w, h, 3, 3, &mut dice),
        cloud(w, h, 24, 4, &mut dice),
        cloud(w, h, 130, 2, &mut dice),
    );
    let crust = lichens(w, h, cell, &mut dice);
    // It is no paper on a pole: soft hollows as wide as a hand, and smaller ones between them, that no layer has ever fallen from.
    let (soft, crimped) = (cloud(w, h, 6, 2, &mut dice), cloud(w, h, 21, 3, &mut dice));
    let tones: Vec<[f32; 2]> = (0..997).map(|_| [dice.draw(), dice.draw()]).collect();
    // Rain runs down the same ways for years, and what it feeds is dark.
    let wet = streaks(w, h, &mut dice);
    let mut age = vec![0.0f32; w * h];
    for k in 0..w * h {
        let speck = 0.10 * grain[k] + 0.07 * dice.sign();
        let mut tone =
            0.47 + 0.18 * far[k] + 0.16 * near[k] + speck - 0.42 * dark[k] - 0.20 * wet[k];
        rise[k] += 0.05 * grain[k] + 2.4 * soft[k] + 0.75 * crimped[k];
        if let Some((n, edge, met)) = crust[k] {
            let [a, b] = tones[n % 997];
            let whole = (edge / 0.8).min(1.0);
            // Pale at the rim, where it grows. Older ones are grained with their fruit.
            let rim = (-edge / 3.5).exp();
            let fruit = if b > 0.55 {
                ((grain[k] - 0.30) / 0.15).clamp(0.0, 1.0) * (1.0 - rim)
            } else {
                0.0
            };
            let own = 0.52 + 0.36 * a + 0.12 * rim + 1.3 * speck
                - 0.40 * fruit
                - 0.5 * 0.42 * dark[k]
                - 0.10 * wet[k];
            tone += (own - tone) * whole * (0.55 + 0.45 * a);
            if met {
                tone -= 0.30 * (-edge / 0.7).exp();
            }
            rise[k] += (0.10 + 0.14 * a) * whole + 0.10 * fruit;
        }
        age[k] = tone;
    }
    finish(rise, age, w, h, 0.03, &mut dice)
}

/// What runs down a stem: from 0 to 1, in lines that part and come together again.
fn streaks(w: usize, h: usize, dice: &mut Dice) -> Vec<f32> {
    let mut out = vec![0.0f32; w * h];
    let (bend, some) = (cloud(w, h, 7, 3, dice), cloud(w, h, 5, 2, dice));
    let lines: Vec<f32> = (0..w).map(|_| dice.sign()).collect();
    let at = |x: f32, wide: f32| {
        let t = x / wide;
        let n = (w as f32 / wide) as i32;
        let (i, f) = (t.floor() as i32, t - t.floor());
        let f = f * f * (3.0 - 2.0 * f);
        lines[(i.rem_euclid(n)) as usize] * (1.0 - f) + lines[((i + 1).rem_euclid(n)) as usize] * f
    };
    for k in 0..w * h {
        let x = (k % w) as f32 + 16.0 * bend[k];
        let t = 0.6 * at(x, 32.0) + 0.4 * at(x, 8.0) + 0.5 * some[k];
        out[k] = ((t - 0.15) / 0.6).clamp(0.0, 1.0);
    }
    out
}

/// Twice as fine, through a cubic: no facets of the coarse grid.
fn finer(from: &[f32], w: usize, h: usize) -> Vec<f32> {
    (0..4 * w * h)
        .map(|k| {
            let (x, y) = (
                (k % (2 * w)) as f32 * 0.5 - 0.25,
                (k / (2 * w)) as f32 * 0.5 - 0.25,
            );
            let (i, j) = (x.floor(), y.floor());
            let weigh = |t: f32| {
                let (a, b) = (t * t, t * t * t);
                [
                    (1.0 - 3.0 * t + 3.0 * a - b) / 6.0,
                    (4.0 - 6.0 * a + 3.0 * b) / 6.0,
                    (1.0 + 3.0 * t + 3.0 * a - 3.0 * b) / 6.0,
                    b / 6.0,
                ]
            };
            let (wx, wy) = (weigh(x - i), weigh(y - j));
            let mut sum = 0.0;
            for (dj, wy) in wy.iter().enumerate() {
                for (di, wx) in wx.iter().enumerate() {
                    let i = (i as i32 + di as i32 - 1).rem_euclid(w as i32) as usize;
                    let j = (j as i32 + dj as i32 - 1).rem_euclid(h as i32) as usize;
                    sum += wx * wy * from[j * w + i];
                }
            }
            sum
        })
        .collect()
}

/// The grain that the sheet is too coarse for, and how much sky gets into each place.
fn finish(
    mut rise: Vec<f32>,
    age: Vec<f32>,
    wide: usize,
    tall: usize,
    grain: f32,
    dice: &mut Dice,
) -> Relief {
    let texel = ACROSS / wide as f32;
    let dust = cloud(wide, tall, 60, 2, dice);
    rise.iter_mut()
        .zip(&dust)
        .for_each(|(r, d)| *r += grain * (0.7 * d + 0.4 * dice.sign()));
    let low = rise.iter().copied().fold(f32::MAX, f32::min);
    rise.iter_mut().for_each(|r| *r -= low);
    // The horizon in eight directions, as far as three centimetres.
    let open = (0..wide * tall)
        .map(|k| {
            let (i, j) = ((k % wide) as i32, (k / wide) as i32);
            let mut sky = 0.0;
            for (di, dj) in [
                (1, 0),
                (1, 1),
                (0, 1),
                (-1, 1),
                (-1, 0),
                (-1, -1),
                (0, -1),
                (1, -1),
            ] {
                let mut steep = 0.0f32;
                for step in [1, 2, 3, 5, 8, 13, 20] {
                    let m = (i + di * step).rem_euclid(wide as i32) as usize
                        + wide * (j + dj * step).rem_euclid(tall as i32) as usize;
                    let far = step as f32 * texel * ((di * di + dj * dj) as f32).sqrt();
                    steep = steep.max((rise[m] - rise[k]) / far);
                }
                sky += 1.0 - steep / (1.0 + steep * steep).sqrt();
            }
            sky / 8.0
        })
        .collect();
    Relief {
        wide,
        tall,
        texel,
        rise,
        age: age.iter().map(|a| a.clamp(0.0, 1.0)).collect(),
        open,
    }
}

/// The colours of a bark that has just come to light, and of an old one, that the weather and lichens have made (linear), `up` the stem from 0 to 1. A pine sheds that of
/// its upper stem, and is orange there. Family by family, as in [`crate::stand`].
pub fn tones(family: usize, up: f32) -> ([f32; 3], [f32; 3]) {
    let high = ((up - 0.26) / 0.32).clamp(0.0, 1.0);
    let mix = |a: [f32; 3], b: [f32; 3]| std::array::from_fn(|c| a[c] + (b[c] - a[c]) * high);
    match family {
        0 => ([0.105, 0.056, 0.034], [0.135, 0.118, 0.100]),
        1 => ([0.050, 0.053, 0.042], [0.126, 0.129, 0.111]),
        _ => (
            mix([0.205, 0.092, 0.044], [0.30, 0.135, 0.055]),
            mix([0.128, 0.102, 0.084], [0.235, 0.125, 0.062]),
        ),
    }
}

impl Relief {
    /// Which way it looks: around the stem and along it, −1 to 1.
    pub fn lean(&self, k: usize) -> [f32; 2] {
        let (w, h) = (self.wide, self.tall);
        let (i, j) = (k % w, k / w);
        let x = (self.rise[j * w + (i + 1) % w] - self.rise[j * w + (i + w - 1) % w])
            / (2.0 * self.texel);
        let y = (self.rise[(j + 1) % h * w + i] - self.rise[(j + h - 1) % h * w + i])
            / (2.0 * self.texel);
        let l = (1.0 + x * x + y * y).sqrt();
        [-x / l, -y / l]
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A layer that is stretched evenly, and hardly uneven: cracks across it stand apart by what each has eased (between one and a few grips), and where one
    /// comes to another it meets it square.
    #[test]
    fn cracks_keep_their_distance() {
        let even = Skin {
            stretch: (2.4, 0.0),
            uneven: 0.05,
            grip: 12.0,
            ..SPRUCE
        };
        let (w, h, cell) = (192, 96, 2.0);
        let torn = tear(&even, w, h, cell, &mut Dice::new(4));
        let mut gaps = vec![];
        for j in 0..h {
            let at: Vec<usize> = (0..w)
                .filter(|&i| torn[j * w + i].is_some() && torn[j * w + (i + 1) % w].is_none())
                .collect();
            gaps.extend(at.windows(2).map(|p| (p[1] - p[0]) as f32 * cell));
        }
        gaps.sort_by(f32::total_cmp);
        // It tears again where 1 − exp(−d / grip) of 2.4 is more than 1: 6.5 mm from a crack at the soonest, and what is left between two that stand
        // twice that apart bears it.
        let soonest = -12.0 * (1.0f32 - 1.0 / 2.4).ln();
        let middle = gaps[gaps.len() / 2];
        assert!(
            middle > soonest && middle < 6.0 * soonest,
            "{middle} mm between two, and {soonest} at least"
        );
    }

    /// Stretched around the stem more than along it: a plate goes on along the stem for longer than around it, and those of a pine are larger than the scales of a spruce.
    #[test]
    fn it_cracks_along_the_stem() {
        let shape = |skin: &Skin| {
            let (w, h) = (128, 256);
            let of = plates(&tear(skin, w, h, ACROSS / 128.0, &mut Dice::new(5)), w, h);
            // How often two places that are so far apart are on one plate.
            let same = |di: usize, dj: usize| {
                let on = |k: usize| of[k] != 0 && of[k] == of[(k / w + dj) % h * w + (k + di) % w];
                (0..w * h).filter(|&k| on(k)).count()
            };
            (same(0, 6), same(6, 0), of.iter().max().copied().unwrap())
        };
        let (up, aside, pines) = shape(&PINE);
        assert!(
            5 * up > 6 * aside,
            "{up} go on up the stem and {aside} around it"
        );
        let (_, _, scales) = shape(&SPRUCE);
        assert!(
            pines > 12 && scales > 3 * pines,
            "{pines} plates and {scales} scales"
        );
    }

    #[test]
    fn it_goes_on_over_its_edges() {
        for piece in [grow(&SPRUCE, 128, 256, 2), smooth(128, 256, 2)] {
            let step = |a: usize, b: usize| (piece.rise[a] - piece.rise[b]).abs();
            let (w, h) = (128, 256);
            let seam: f32 = (0..h).map(|j| step(j * w, j * w + w - 1)).sum::<f32>() / h as f32;
            let within: f32 = (0..h).map(|j| step(j * w + 60, j * w + 61)).sum::<f32>() / h as f32;
            assert!(
                seam < 2.2 * within + 0.05,
                "{seam} mm at the seam and {within} within"
            );
            assert!(piece.open.iter().all(|&o| (0.0..=1.0).contains(&o)));
        }
    }
}
