//! Where a surface folds, or tears. The thickest layer first: what presses it and how thick it is say how far apart its folds are, and that they run across what presses. Many
//! lines could be folds; no two may be nearer than that, a branch needs its stem, and those that take the most of what presses are the ones there are: that is a question for a
//! solver, asked of one window of the surface at a time. What they take, the thinner layers no longer have to; where something is left, the window is cut into smaller ones and
//! the same question is asked of the next layer. Where nothing is left, nobody goes.
//!
//! The law of a stiff layer on a soft ground, pressed: folds are `2 pi h (r / 3)^(1/3)` apart, begin when it is shortened by `(3 / r)^(2/3) / 4`, and are as deep as
//! `h sqrt(s / s0 - 1)`, for a thickness `h`, a stiffness `r` times that of the ground, and a shortening `s` (X. Chen and J. W. Hutchinson, 2004; Z. Huang, W. Hong and
//! Z. Suo, 2005).

use crate::load::{Load, Tensor};
use crate::sheet::Sheet;
use glam::{Vec2, Vec3};
use std::borrow::Cow;
use this_inert_generator::cdcl_open::Budget;
use this_inert_generator::descent::{Below, Descended, Limits, Question, Refusal, Scales, descend};

/// One thickness of a surface, at each of its cells.
#[derive(Debug, Clone)]
pub struct Layer {
    thick: Vec<f32>,
    /// From one line to the next, in thicknesses.
    apart: f32,
    /// How much it is pressed, or pulled, before anything is seen.
    bears: f32,
    /// How much of the depth of a fold stays when what pressed it is gone.
    stays: f32,
}

impl Layer {
    /// A layer that folds: so thick (metres), so many times stiffer than what is under it.
    pub fn folds(thick: Vec<f32>, stiff: f32, stays: f32) -> Self {
        let r = stiff.max(3.01);
        Self {
            thick,
            apart: std::f32::consts::TAU * (r / 3.0).cbrt(),
            bears: 0.25 * (3.0 / r).powf(2.0 / 3.0),
            stays,
        }
    }
    /// A layer that tears once it is pulled by more than `bears`. Beside a tear it is at rest, and is pulled again `apart` times its thickness further: that is for whoever
    /// knows what it is made of to say.
    pub fn tears(thick: Vec<f32>, apart: f32, bears: f32, stays: f32) -> Self {
        Self {
            thick,
            apart,
            bears,
            stays,
        }
    }
    /// How far apart its lines are at this cell, in metres.
    pub fn apart(&self, i: usize) -> f32 {
        self.thick[i] * self.apart
    }
    pub fn bears(&self) -> f32 {
        self.bears
    }
}

/// Chance that has a place: between minus one and one at this place, in patches of this size, another for each number.
pub type Chance<'a> = &'a (dyn Fn(Vec3, f32, u32) -> f32 + Sync);

pub struct Ask<'a> {
    pub sheet: &'a Sheet,
    pub load: &'a Load,
    /// From the thickest to the thinnest.
    pub layers: &'a [Layer],
    /// No matter is the same all over: how much what it bears changes from place to place, and what says where.
    pub uneven: f32,
    pub chance: Chance<'a>,
    pub seed: u64,
    /// What is let be: so many square millimetres pressed twice as much as they bear.
    pub enough: f32,
}

/// A line of the picture where the surface is folded.
#[derive(Debug, Clone, PartialEq)]
pub struct Fold {
    /// The rank of its layer.
    pub scale: usize,
    /// Whether it is of those that run across the others, where the surface is pressed both ways.
    pub crosses: bool,
    /// In cells of the sheet.
    pub points: Vec<Vec2>,
    /// How deep, and how wide the crease at its bottom is on each side, at each point (metres).
    pub deep: Vec<f32>,
    pub wide: Vec<f32>,
}

/// A layer is asked twice: across what presses it the most, then across what presses it at a right angle to that. Where both are more than it bears, its folds cross.
const WAYS: usize = 2;
/// How much more a layer bears across its folds, when they are as deep as it is thick.
const STIFFENS: f32 = 0.55;
/// How near two lines may come, in the distance that the law sets between them. (They are somewhat uneven: at the nearest, this; on average, that distance.)
const NEAR: f32 = 0.78;
/// Along a line, how far one of its points is from the next, in the same measure.
const STEP: f32 = 0.2;
/// How much a line turns at the most from one of its points to the next: as a cosine, that of a bend whose radius is the distance between two lines.
const BENDS: f32 = 0.98;
/// How long one can be.
const LONG: f32 = 11.0;
/// Around a line, how far the surface is at rest, and how much.
const RESTS: f32 = 0.32;
const REST: f32 = 0.85;
/// The side of a window.
const WINDOW: f32 = 5.0;
/// How many lines a question is about at the most: for the thickest layer, whose folds are seen one by one, and for the others.
const MANY: [usize; 2] = [56, 40];
/// Of a square millimetre pressed twice as much as it bears, the solver counts so many parts.
const PARTS: f32 = 100.0;

#[derive(Clone, Debug)]
struct Line {
    island: u32,
    points: Vec<Vec2>,
    places: Vec<Vec3>,
    /// How much more than it bears it is pressed.
    over: Vec<f32>,
    apart: Vec<f32>,
    /// The line it leaves, and how many of its points are still beside it.
    stem: Option<(usize, usize)>,
    worth: f32,
}

/// The points of the lines of one scale, by where they are on the picture.
struct Places {
    /// The side of a box, in cells.
    side: usize,
    wide: usize,
    of: Vec<Vec<(u32, u32, Vec3)>>,
}
impl Places {
    fn new(size: [usize; 2], side: usize) -> Self {
        let wide = size[0].div_ceil(side);
        Self {
            side,
            wide,
            of: vec![Vec::new(); wide * size[1].div_ceil(side)],
        }
    }
    fn of(&self, p: Vec2) -> usize {
        p.y as usize / self.side * self.wide + p.x as usize / self.side
    }
    fn put(&mut self, line: u32, l: &Line) {
        for (p, q) in l.points.iter().zip(&l.places) {
            let k = self.of(*p);
            self.of[k].push((line, l.island, *q));
        }
    }
    fn drop(&mut self, line: u32, l: &Line) {
        for p in &l.points {
            let k = self.of(*p);
            self.of[k].retain(|(l, _, _)| *l != line);
        }
    }
    /// How far the nearest is from `q`, the place of `p`, if it is within so many cells.
    fn nearest(&self, p: Vec2, q: Vec3, within: f32, island: u32) -> f32 {
        let high = self.of.len() / self.wide;
        let boxes = |x: f32, n: usize| {
            let k = |x: f32| (x.max(0.0) as usize / self.side).min(n - 1);
            k(x - within)..=k(x + within)
        };
        let mut d = f32::MAX;
        for y in boxes(p.y, high) {
            for x in boxes(p.x, self.wide) {
                for (_, chart, o) in &self.of[y * self.wide + x] {
                    if *chart == island {
                        d = d.min(o.distance_squared(q));
                    }
                }
            }
        }
        d.sqrt()
    }
}

/// A window of the picture, at one scale: from which cell to which (that one left out).
#[derive(Clone, Debug)]
struct Window {
    /// The rank of the layer, `WAYS` times, and which way.
    scale: usize,
    from: [usize; 2],
    to: [usize; 2],
}

struct Folding<'a> {
    ask: &'a Ask<'a>,
    /// The side of a window at each scale, in cells.
    sides: Vec<usize>,
    lines: Vec<(usize, Line)>,
    near: Vec<Places>,
    /// Those that the last question was about.
    asked: Vec<Line>,
}

struct Dice(u64);
impl Dice {
    fn one(&mut self) -> f32 {
        self.0 = self.0.wrapping_add(0x9E37_79B9_7F4A_7C15);
        let mut z = self.0;
        z = (z ^ (z >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
        ((z ^ (z >> 31)) >> 40) as f32 / (1u64 << 24) as f32
    }
}

fn soft(a: f32, b: f32, x: f32) -> f32 {
    let t = ((x - a) / (b - a)).clamp(0.0, 1.0);
    t * t * (3.0 - 2.0 * t)
}

/// What a point of the surface is, for one layer.
struct Here {
    cell: usize,
    island: u32,
    place: Vec3,
    /// The way a line goes on here, and how much more than it bears the layer is pressed.
    on: Vec3,
    over: f32,
    apart: f32,
}

impl Folding<'_> {
    fn load(&self, p: Vec2) -> Option<(usize, Tensor)> {
        let sheet = self.ask.sheet;
        let i = sheet.cell(p)?;
        // (Between the four cells around: a line does not break where a cell ends.)
        let mut sum = Tensor::default();
        let mut whole = 0.0;
        for (j, w) in sheet.around(p).into_iter().flatten() {
            sum.add(&self.ask.load.on[j], w);
            whole += w;
        }
        if whole <= 0.0 {
            return None;
        }
        let mut mean = Tensor::default();
        mean.add(&sum, 1.0 / whole);
        Some((i, mean))
    }

    fn here(&self, level: usize, p: Vec2) -> Option<Here> {
        let (i, load) = self.load(p)?;
        let sheet = self.ask.sheet;
        let (rank, crosses) = (level / WAYS, level % WAYS == 1);
        let layer = &self.ask.layers[rank];
        let place = sheet.place(p)?;
        let frame = sheet.frame(i)?;
        let apart = layer.apart(i);
        if apart <= 0.0 {
            return None;
        }
        let up = frame[0].cross(frame[1]);
        // (Folded one way, a sheet is stiff the other way: the more it is, the more it takes to fold it across.)
        let (way, much) = match load.most(frame) {
            (way, much, _) if !crosses => (way, much),
            (way, most, other) => {
                let folded = (most / layer.bears - 1.0).max(0.0);
                (up.cross(way), other / (1.0 + STIFFENS * folded.sqrt()))
            }
        };
        let chance = |size: f32, s: u32| (self.ask.chance)(place, size, 16 * level as u32 + s);
        let mut much = much * (1.0 + self.ask.uneven * chance(2.5 * apart, 1));
        // (What the folds of the thicker layers took: those that run this way.)
        for k in 0..rank {
            let near = &self.near[WAYS * k + level % WAYS];
            let rests = (RESTS * self.ask.layers[k].apart(i)).max(1e-9);
            // (Past twice as far, less than a fiftieth of it is left.)
            let d = near.nearest(p, place, sheet.reach(i, 2.0 * rests), sheet.island(i)) / rests;
            much *= 1.0 - REST * (-d * d).exp();
        }
        let over = much / layer.bears - 1.0;
        if over <= 0.0 {
            return None;
        }
        let across = up.cross(way);
        let (s, c) = (0.8 * self.ask.uneven * chance(1.7 * apart, 2)).sin_cos();
        Some(Here {
            cell: i,
            island: sheet.island(i),
            place,
            on: (across * c + way * s).normalize_or(across),
            over,
            apart,
        })
    }

    /// From this point on, one way, as far as a line can go.
    fn trace(
        &self,
        scale: usize,
        from: Vec2,
        first: Vec3,
        bend: f32,
        most: f32,
    ) -> Vec<(Vec2, Here)> {
        let mut out: Vec<(Vec2, Here)> = Vec::new();
        let (mut p, mut way, mut long) = (from, first, 0.0);
        while let Some(h) = self.here(scale, p) {
            let near = NEAR * h.apart;
            if out.last().is_some_and(|(_, prev)| prev.island != h.island)
                || long > most * h.apart
                || self.near[scale].nearest(
                    p,
                    h.place,
                    self.ask.sheet.reach(h.cell, near),
                    h.island,
                ) < near
            {
                break;
            }
            let own = if h.on.dot(way) < 0.0 { -h.on } else { h.on };
            // (A layer that is so thick does not turn shorter than that: where what presses it does, the fold ends.)
            if own.dot(way) < BENDS && !out.is_empty() {
                break;
            }
            // (A branch leaves at a slant, and comes round to the way of all the others.)
            let turn = bend * (-(long / (1.4 * h.apart)).powi(2)).exp();
            let side = self
                .ask
                .sheet
                .frame(h.cell)
                .map_or(Vec3::ZERO, |[a, b]| a.cross(b).cross(own));
            let go = (own * turn.cos() + side * turn.sin()).normalize_or(own);
            let step = STEP * h.apart;
            p += self.ask.sheet.way(h.cell, go) * step;
            long += step;
            way = own;
            out.push((p, h));
        }
        // (Each place with the point it is the place of.)
        let mut at = from;
        for (p, _) in &mut out {
            std::mem::swap(&mut at, p);
        }
        out
    }

    fn line(of: Vec<(Vec2, Here)>, stem: Option<(usize, usize)>) -> Line {
        let mm = 1e6;
        let worth = of
            .iter()
            .map(|(_, h)| STEP * h.apart * h.apart * h.over.min(6.0) * mm)
            .sum();
        Line {
            island: of[0].1.island,
            points: of.iter().map(|x| x.0).collect(),
            places: of.iter().map(|x| x.1.place).collect(),
            over: of.iter().map(|x| x.1.over).collect(),
            apart: of.iter().map(|x| x.1.apart).collect(),
            stem,
            worth,
        }
    }

    /// The lines that could be folds in this window.
    fn could(&self, w: &Window) -> Vec<Line> {
        let sheet = self.ask.sheet;
        let [wide, _] = sheet.size();
        // Where there is something to take, and how much.
        let mut sums: Vec<(usize, f32)> = Vec::new();
        let (mut sum, mut room) = (0.0, 0.0);
        for y in w.from[1]..w.to[1] {
            for x in w.from[0]..w.to[0] {
                let i = y * wide + x;
                if let Some(h) = self.here(w.scale, sheet.middle(i)) {
                    // (A fold begins where it is pressed the most.)
                    sum += sheet.area(i) * h.over.min(6.0).powi(2);
                    room += sheet.area(i) / (h.apart * h.apart);
                    sums.push((i, sum));
                }
            }
        }
        if sums.is_empty() || sum <= 0.0 {
            return Vec::new();
        }
        let mut dice = Dice(
            self.ask.seed
                ^ ((w.scale as u64) << 58)
                ^ ((w.from[1] * wide + w.from[0]) as u64).wrapping_mul(0xD134_2543_DE82_EF95),
        );
        let many = MANY[usize::from(w.scale >= WAYS)];
        let tries = ((room * 4.0).ceil() as usize).clamp(3, many * 3 / 4);
        let mut out: Vec<Line> = Vec::new();
        for _ in 0..tries {
            let at = dice.one() * sum;
            let i = sums[sums.partition_point(|s| s.1 < at).min(sums.len() - 1)].0;
            let p = sheet.middle(i) + Vec2::new(dice.one() - 0.5, dice.one() - 0.5) * 0.999;
            let Some(h) = self.here(w.scale, p) else {
                continue;
            };
            // (Some are long, most are not.)
            let most = LONG * (0.10 + 0.40 * dice.one());
            let mut back = self.trace(w.scale, p, -h.on, 0.0, most);
            let ahead = self.trace(w.scale, p, h.on, 0.0, most);
            back.reverse();
            back.pop();
            back.extend(ahead);
            if back.len() < 6 {
                continue;
            }
            out.push(Self::line(back, None));
        }
        // Branches: some of the longer ones fork.
        let stems = out.len();
        for k in 0..stems {
            if out.len() >= many || out[k].points.len() < 14 || dice.one() > 0.45 {
                continue;
            }
            let n = out[k].points.len();
            let at = 3 + (dice.one() * (n - 6) as f32) as usize;
            let p = out[k].points[at];
            let ahead = out[k].places[at + 1] - out[k].places[at];
            let ahead = if dice.one() < 0.5 { ahead } else { -ahead };
            let slant = (0.45 + 0.35 * dice.one()) * if dice.one() < 0.5 { 1.0 } else { -1.0 };
            let branch = self.trace(w.scale, p, ahead, slant, 0.2 * LONG);
            // How long it stays beside its stem: as far as it is not yet a line of its own.
            let beside = branch
                .iter()
                .take_while(|(_, h)| {
                    let d = out[k]
                        .places
                        .iter()
                        .map(|q| q.distance_squared(h.place))
                        .fold(f32::MAX, f32::min);
                    d.sqrt() < NEAR * h.apart
                })
                .count();
            // (One that never leaves is not a branch.)
            if branch.len() < 8 || beside + 2 > branch.len() {
                continue;
            }
            let mut l = Self::line(branch, Some((k, beside)));
            // (What it takes beside its stem, the stem has taken.)
            l.worth *= 1.0 - beside as f32 / l.points.len() as f32;
            out.push(l);
        }
        out
    }
}

/// Whether two lines come too near one another.
fn clash(a: &Line, b: &Line, a_from: usize, b_from: usize) -> bool {
    if a.island != b.island {
        return false;
    }
    let far = |l: &Line| l.apart.iter().fold(0.0f32, |m, x| m.max(*x)) * NEAR;
    let near = far(a).max(far(b));
    let bounds = |l: &Line, from: usize| {
        l.places[from..]
            .iter()
            .fold((Vec3::MAX, Vec3::MIN), |(x, y), p| (x.min(*p), y.max(*p)))
    };
    let ((l, h), (m, i)) = (bounds(a, a_from), bounds(b, b_from));
    if (l - Vec3::splat(near)).cmpgt(i).any() || (m - Vec3::splat(near)).cmpgt(h).any() {
        return false;
    }
    a.places[a_from..]
        .iter()
        .zip(&a.apart[a_from..])
        .any(|(p, d)| {
            b.places[b_from..]
                .iter()
                .zip(&b.apart[b_from..])
                .any(|(q, e)| p.distance_squared(*q) < (NEAR * 0.5 * (d + e)).powi(2))
        })
}

impl Scales for Folding<'_> {
    type Part = Window;

    fn question(&mut self, w: &Window) -> Question {
        self.asked = self.could(w);
        let l = &self.asked;
        let mut q = Question {
            worth: l.iter().map(|l| (l.worth * PARTS) as i64).collect(),
            ..Question::default()
        };
        for b in 0..l.len() {
            if let Some((stem, _)) = l[b].stem {
                q.needs.push((b as u32, vec![stem as u32]));
            }
            for a in 0..b {
                // (A branch and its stem: only past where they part.)
                let from = match l[b].stem {
                    Some((k, beside)) if k == a => beside,
                    _ => 0,
                };
                if clash(&l[a], &l[b], 0, from) {
                    q.apart.push([a as u32, b as u32]);
                }
            }
        }
        q
    }

    fn settle(&mut self, w: &Window, taken: &[u32]) -> Vec<Below<Window>> {
        for t in taken {
            let l = self.asked[*t as usize].clone();
            self.near[w.scale].put(self.lines.len() as u32, &l);
            self.lines.push((w.scale, l));
        }
        let scale = w.scale + WAYS;
        if scale >= WAYS * self.ask.layers.len() {
            return Vec::new();
        }
        windows(w.from, w.to, self.sides[scale / WAYS])
            .map(|(from, to)| {
                let part = Window { scale, from, to };
                Below {
                    left: self.left(&part),
                    part,
                    because: Vec::new(),
                }
            })
            .collect()
    }

    fn unsettle(&mut self, w: &Window, taken: &[u32]) {
        for _ in taken {
            if let Some((_, l)) = self.lines.pop() {
                self.near[w.scale].drop(self.lines.len() as u32, &l);
            }
        }
    }
}

impl Folding<'_> {
    /// What presses this window more than its layer bears, in parts of a square millimetre.
    fn left(&self, w: &Window) -> i64 {
        let sheet = self.ask.sheet;
        let mut sum = 0.0;
        for y in w.from[1]..w.to[1] {
            for x in w.from[0]..w.to[0] {
                let i = y * sheet.size()[0] + x;
                if let Some(h) = self.here(w.scale, sheet.middle(i)) {
                    sum += sheet.area(i) * h.over.min(6.0);
                }
            }
        }
        (sum * 1e6 * PARTS) as i64
    }
}

fn windows(
    from: [usize; 2],
    to: [usize; 2],
    side: usize,
) -> impl Iterator<Item = ([usize; 2], [usize; 2])> {
    let cuts = move |k: usize| {
        let long = to[k] - from[k];
        let n = long.div_ceil(side).max(1);
        (0..n).map(move |i| (from[k] + long * i / n, from[k] + long * (i + 1) / n))
    };
    cuts(1).flat_map(move |(a, b)| cuts(0).map(move |(c, d)| ([c, a], [d, b])))
}

/// The indexed lines can be read through `Folds` but never reordered in place.
pub struct FoldLines {
    pub lines: Vec<Fold>,
}

/// The folds of a surface, and what they make of its height.
///
/// ```compile_fail
/// fn invalidate(folds: &mut this_3d_surface::Folds) {
///     folds.lines.clear();
/// }
/// ```
pub struct Folds {
    sheet: Sheet,
    geometry: FoldLines,
    /// What was asked of the solver, scale by scale.
    pub told: Descended,
    touch: Vec<Touch>,
}

impl std::ops::Deref for Folds {
    type Target = FoldLines;
    fn deref(&self) -> &FoldLines {
        &self.geometry
    }
}

/// Which stretches of the lines of a scale touch each box of the picture, or come near it.
struct Touch {
    /// How many boxes there are to a cell, along and across.
    boxes: usize,
    wide: usize,
    /// How far every stretch has already been indexed on either side, in cells.
    padding: f32,
    /// Of each box, the first of its stretches; after the last box, how many there are.
    first: Vec<u32>,
    of: Vec<(u32, u32)>,
}
impl Touch {
    fn new(sheet: &Sheet, lines: &[Fold], scale: usize, boxes: usize) -> Self {
        let [wide, high] = sheet.size().map(|n| n * boxes);
        let mut met: Vec<(u32, u32, u32)> = Vec::new();
        let mut padding = f32::INFINITY;
        for (rank, l) in lines.iter().enumerate().filter(|(_, l)| l.scale == scale) {
            for k in 0..l.points.len().saturating_sub(1) {
                let (a, b) = (l.points[k], l.points[k + 1]);
                let Some(i) = sheet.cell(a) else { continue };
                let r = sheet.reach(i, SEEN * l.wide[k].max(l.wide[k + 1]));
                padding = padding.min(r);
                let n = boxes as f32;
                let (low, top) = ((a.min(b) - r) * n, (a.max(b) + r) * n);
                for y in (low.y.max(0.0) as usize)..=(top.y.max(0.0) as usize).min(high - 1) {
                    for x in (low.x.max(0.0) as usize)..=(top.x.max(0.0) as usize).min(wide - 1) {
                        met.push(((y * wide + x) as u32, rank as u32, k as u32));
                    }
                }
            }
        }
        met.sort_unstable();
        let mut first = vec![0u32; wide * high + 1];
        for m in &met {
            first[m.0 as usize + 1] += 1;
        }
        for i in 0..wide * high {
            first[i + 1] += first[i];
        }
        Self {
            boxes,
            wide,
            padding,
            first,
            of: met.into_iter().map(|m| (m.1, m.2)).collect(),
        }
    }
    fn at(&self, p: Vec2, reach: Vec2) -> Cow<'_, [(u32, u32)]> {
        if self.of.is_empty() {
            return Cow::Borrowed(&[]);
        }
        // A wide pixel can make a crease visible beyond the boxes it was indexed in.
        let extra = (reach - self.padding).max(Vec2::ZERO);
        let low = (p - extra) * self.boxes as f32;
        let top = (p + extra) * self.boxes as f32;
        let high = (self.first.len() - 1) / self.wide;
        let (x0, y0) = (low.x as usize, low.y as usize);
        let x1 = (top.x as usize).min(self.wide - 1);
        let y1 = (top.y as usize).min(high - 1);
        let row = |y: usize| {
            let i = y * self.wide;
            &self.of[self.first[i + x0] as usize..self.first[i + x1 + 1] as usize]
        };
        if x0 == x1 && y0 == y1 {
            return Cow::Borrowed(row(y0));
        }
        // A stretch may be in several boxes. Compare all stretches of each line together.
        let mut of: Vec<_> = (y0..=y1).flat_map(row).copied().collect();
        of.sort_unstable();
        of.dedup();
        Cow::Owned(of)
    }
}

/// Folds a surface.
pub fn fold(ask: &Ask) -> Result<Folds, Refusal> {
    let sheet = ask.sheet;
    let n = sheet.cells();
    if ask.load.on.len() != n || ask.layers.iter().any(|l| l.thick.len() != n) {
        return Err(Refusal::Invalid);
    }
    let there: Vec<usize> = (0..n).filter(|i| sheet.there(*i)).collect();
    let middle = |f: &dyn Fn(usize) -> f32| {
        let mut v: Vec<f32> = there.iter().map(|i| f(*i)).collect();
        v.sort_by(f32::total_cmp);
        v.get(v.len() / 2).copied().unwrap_or(0.0)
    };
    let cell = middle(&|i| sheet.area(i).sqrt()).max(1e-9);
    let mut of = Folding {
        ask,
        sides: ask
            .layers
            .iter()
            .map(|l| ((WINDOW * middle(&|i| l.apart(i)) / cell).round() as usize).max(3))
            .collect(),
        lines: Vec::new(),
        near: (0..WAYS * ask.layers.len())
            .map(|level| {
                let l = &ask.layers[level / WAYS];
                let cells = NEAR * middle(&|i| l.apart(i)) / cell;
                Places::new(sheet.size(), ((0.6 * cells) as usize).max(1))
            })
            .collect(),
        asked: Vec::new(),
    };
    let mut told = Descended::default();
    if !ask.layers.is_empty() && !there.is_empty() {
        let [wide, high] = sheet.size();
        let tops = (0..WAYS)
            .flat_map(|way| windows([0, 0], [wide, high], of.sides[0]).map(move |w| (way, w)))
            .map(|(scale, (from, to))| {
                let part = Window { scale, from, to };
                Below {
                    // (Where the thickest layer holds, a thinner one may not: every window is looked into.)
                    left: i64::MAX / 4,
                    part,
                    because: Vec::new(),
                }
            })
            .collect();
        told = descend(
            &mut of,
            tops,
            Limits {
                seed: ask.seed,
                each: Budget {
                    conflicts: 3_000,
                    decisions: 100_000,
                    propagations: 2_000_000,
                    steps: 20_000_000,
                },
                enough: ((ask.enough * PARTS) as i64).max(1),
                ..Limits::default()
            },
        )?;
    }
    let lines: Vec<Fold> = of
        .lines
        .iter()
        .map(|(scale, l)| {
            let layer = &ask.layers[*scale / WAYS];
            let n = l.points.len();
            let end = 0.7 / STEP;
            Fold {
                scale: *scale / WAYS,
                crosses: *scale % WAYS == 1,
                points: l.points.clone(),
                deep: (0..n)
                    .map(|k| {
                        let thick = l.apart[k] / layer.apart;
                        // (It comes out of nothing at both ends; a branch, sooner, beside its stem.)
                        let from = if l.stem.is_some() { 0.4 * end } else { end };
                        (layer.stays * thick * l.over[k].sqrt()).min(thick)
                            * soft(0.0, from, k as f32)
                            * soft(0.0, end, (n - 1 - k) as f32)
                    })
                    .collect(),
                wide: l.apart.iter().map(|a| a * WIDE).collect(),
            }
        })
        .collect();
    let touch = ask
        .layers
        .iter()
        .enumerate()
        .map(|(scale, l)| {
            // (A box is about half as wide as two folds are apart, or a cell.)
            let boxes = (2.0 * cell / middle(&|i| l.apart(i)).max(1e-9)).ceil();
            Touch::new(sheet, &lines, scale, (boxes as usize).clamp(1, 8))
        })
        .collect();
    Ok(Folds {
        sheet: sheet.clone(),
        geometry: FoldLines { lines },
        told,
        touch,
    })
}

/// How wide the crease of a fold is on each side, of the distance between two.
const WIDE: f32 = 0.075;
/// A fold is a crease at the bottom of a hollow: the share of its depth that is the crease, and how many times wider the hollow is. What is between two folds is round.
const CREASE: f32 = 0.42;
const HOLLOW: f32 = 3.1;
/// How much of its depth a fold goes up over the width of its crease, from its bottom: what the two shapes below give.
const STEEP: f32 = 0.344;
/// Past so many widths, nothing of a fold is seen.
const SEEN: f32 = 8.5;
/// And over the last of them it fades, so that there is no step where it ends.
const FADES: f32 = 3.0;

impl Folds {
    /// Take ownership of the lines, discarding the spatial index.
    pub fn into_lines(self) -> Vec<Fold> {
        self.geometry.lines
    }

    /// How much the folds raise or sink the surface at a point of the picture (in cells), in metres. `point`: how much of the surface one point of the finer picture that this
    /// is for covers, in metres: what is thinner than that is told as wide as it, and as much shallower.
    pub fn height(&self, p: Vec2, point: f32) -> f32 {
        self.carved(p, point).0
    }

    /// The same, and how much of the sky the folds hide there, from 0 to 1. At the bottom of a groove whose sides rise at an angle `a`, a sky that shines the same all over
    /// gives `cos(a)^2` of what it gives on a plain.
    pub fn carved(&self, p: Vec2, point: f32) -> (f32, f32) {
        let Some(cell) = self.sheet.cell(p) else {
            return (0.0, 0.0);
        };
        let island = self.sheet.island(cell);
        // (How the picture stretches the surface is blended from cell to cell: a fold has no steps.)
        let [u, v] = self.sheet.goes_at(p);
        let (uu, uv, vv) = (u.dot(u), u.dot(v), v.dot(v));
        // The circle covered on the surface is an ellipse on the picture. Its extents
        // come from the lengths of the two dual basis vectors, including any skew.
        let pixel = (0.9 * point).max(0.0);
        let reach = if pixel == 0.0 {
            Vec2::ZERO
        } else {
            let area = u.cross(v).length();
            if area > 0.0 {
                Vec2::new(vv.sqrt(), uu.sqrt()) * (SEEN * pixel / area)
            } else {
                // Blending can flatten the basis at a seam.
                Vec2::splat(f32::INFINITY)
            }
        };
        let on = |d: Vec2, e: Vec2| uu * d.x * e.x + uv * (d.x * e.y + d.y * e.x) + vv * d.y * e.y;
        let (mut h, mut seen) = (0.0, 1.0f32);
        for touch in &self.touch {
            let (mut sinks, mut rises) = (0.0f32, 0.0f32);
            // (Of each line, the stretch that is the nearest: its rims run beside it, not across it.)
            for of in touch.at(p, reach).chunk_by(|a, b| a.0 == b.0) {
                let l = &self.lines[of[0].0 as usize];
                if self
                    .sheet
                    .cell(l.points[0])
                    .is_none_or(|i| self.sheet.island(i) != island)
                {
                    continue;
                }
                let mut near = (f32::MAX, 0, 0.0);
                for (_, k) in of {
                    let k = *k as usize;
                    let (a, b) = (l.points[k], l.points[k + 1]);
                    // (At a right angle on the surface, not on the picture.)
                    let t = (on(p - a, b - a) / on(b - a, b - a).max(1e-20)).clamp(0.0, 1.0);
                    let d = p - a.lerp(b, t);
                    let d = on(d, d);
                    if d < near.0 {
                        near = (d, k, t);
                    }
                }
                let (d, k, t) = near;
                let own = l.wide[k] + (l.wide[k + 1] - l.wide[k]) * t;
                let wide = own.max(pixel);
                let x = d.sqrt() / wide;
                if x > SEEN {
                    continue;
                }
                let deep = (l.deep[k] + (l.deep[k + 1] - l.deep[k]) * t) * own / wide;
                let fades = soft(SEEN, SEEN - FADES, x);
                // (The more it is pressed, the sharper it is: a wave, then a crease.)
                let steep = STEEP * deep / wide;
                let bend = 1.5 - 0.45 * soft(0.03, 0.22, steep);
                let crease = (-x.powf(bend)).exp();
                let hollow = (-(x / HOLLOW).powf(1.7)).exp();
                sinks = sinks.max(fades * deep * (CREASE * crease + (1.0 - CREASE) * hollow));
                rises = rises.max(fades * 0.12 * deep * (-((x - 5.6) / 2.4).powi(2)).exp());
                seen = seen.min(1.0 - steep * steep / (1.0 + steep * steep) * crease);
            }
            h += rises - sinks;
        }
        (h, 1.0 - seen)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn islands() -> Sheet {
        // Neighbours on the picture but 99 mm apart and facing opposite ways.
        let points: Vec<_> = (0..8)
            .map(|i| {
                let x = [0.0, 1.0, 100.0, 99.0][i % 4];
                Some(Vec3::new(x, (i / 4) as f32, 0.0) * 0.001)
            })
            .collect();
        Sheet::new(4, &points, 0.02).unwrap()
    }

    #[test]
    fn a_short_move_does_not_change_the_load() {
        let sheet = islands();
        let mut load = Load::none(&sheet);
        let before = load.on.clone();
        assert!(!load.add(&sheet, &[Vec3::ZERO], crate::Way::Pressed, 1.0));
        assert!(!load.add(&sheet, &[Vec3::ZERO; 9], crate::Way::Pressed, 1.0));
        assert_eq!(load.on, before);
    }

    #[test]
    fn interpolation_stops_at_a_seam() {
        let sheet = islands();
        let p = Vec2::new(1.99, 0.5);
        let dx = sheet.goes_at(p)[0].x;
        assert!((dx - 0.001).abs() < 1e-8, "{dx}");
        assert!(
            sheet
                .around(p)
                .into_iter()
                .flatten()
                .all(|(i, _)| i % 4 < 2)
        );
    }

    #[test]
    fn a_trace_cannot_jump_to_the_next_island() {
        let sheet = islands();
        let mut load = Load::none(&sheet);
        load.on.fill(Tensor::along(Vec3::Y, 0.2));
        let layers = [Layer::tears(vec![0.0005; 8], 4.0, 0.08, 0.3)];
        let ask = Ask {
            sheet: &sheet,
            load: &load,
            layers: &layers,
            uneven: 0.0,
            chance: &|_, _, _| 0.0,
            seed: 1,
            enough: 1.0,
        };
        let folding = Folding {
            ask: &ask,
            lines: vec![],
            asked: vec![],
            sides: vec![4],
            near: vec![Places::new(sheet.size(), 1)],
        };
        let line = folding.trace(0, Vec2::new(0.6, 0.5), Vec3::X, 0.0, 4.0);
        assert!(line.len() >= 3);
        for pair in line.windows(2) {
            let step = pair[0].1.place.distance(pair[1].1.place);
            assert!((step - 0.0004).abs() < 1e-7, "{step}");
        }
        assert!(line.iter().all(|(p, _)| p.x < 2.0));
    }

    #[test]
    fn a_wide_pixel_cannot_pick_up_a_fold_on_another_island() {
        let sheet = islands();
        let lines = vec![Fold {
            scale: 0,
            crosses: false,
            points: vec![Vec2::new(2.5, 0.5), Vec2::new(2.5, 1.5)],
            wide: vec![0.0001; 2],
            deep: vec![0.0002; 2],
        }];
        let folds = Folds {
            touch: vec![Touch::new(&sheet, &lines, 0, 2)],
            sheet,
            geometry: FoldLines { lines },
            told: Descended::default(),
        };
        assert!(folds.height(Vec2::new(2.5, 1.0), 0.001) < 0.0);
        assert_eq!(folds.carved(Vec2::new(1.5, 1.0), 0.001), (0.0, 0.0));
    }

    #[test]
    fn a_pixel_wider_than_a_crease_also_widens_its_reach() {
        check_reach(0.0, Vec2::new(3.5, 2.0));
        check_reach(0.0, Vec2::new(8.5, 2.0));
        // A shift of twelve cells across and four down is just four millimetres on this plate.
        check_reach(3.0, Vec2::new(13.5, 6.0));
    }

    fn check_reach(shear: f32, p: Vec2) {
        let mm = 0.001;
        let points: Vec<_> = (0..16 * 8)
            .map(|i| {
                let (x, y) = ((i % 16) as f32, (i / 16) as f32);
                Some(Vec3::new(x - shear * y, y, 0.0) * mm)
            })
            .collect();
        let sheet = Sheet::new(16, &points, 0.02).unwrap();
        let crease = |wide: f32, deep: f32| {
            let lines = vec![Fold {
                scale: 0,
                crosses: false,
                points: vec![
                    Vec2::new(1.5, 0.5),
                    Vec2::new(1.5, 2.5),
                    Vec2::new(1.5, 4.5),
                ],
                wide: vec![wide; 3],
                deep: vec![deep; 3],
            }];
            Folds {
                sheet: sheet.clone(),
                touch: vec![Touch::new(&sheet, &lines, 0, 2)],
                geometry: FoldLines { lines },
                told: Descended::default(),
            }
        };
        let narrow = crease(0.1 * mm, 0.2 * mm);
        let point = 1.5 * mm;
        let wide = 0.9 * point;
        let equivalent = crease(wide, 0.2 * mm * (0.1 * mm) / wide);
        assert_eq!(narrow.carved(p, 0.0), (0.0, 0.0));
        let expected = equivalent.carved(p, 0.0);
        assert_ne!(expected.0, 0.0);
        assert_eq!(narrow.carved(p, point), expected);
    }
}
