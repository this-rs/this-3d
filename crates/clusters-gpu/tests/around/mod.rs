//! The light that falls on a place from all around, worked out along many ways, one after the other, that go on until chance ends them;
//! and the scenes in which that of a frame is held to it. Nothing of it comes from what it judges.
#![allow(dead_code)]

use crate::support::{Dice, P, stone};
use this_3d_clusters_gpu::{Lamp, View};

pub fn dot(a: P, b: P) -> f32 {
    a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}

pub fn cross(a: P, b: P) -> P {
    [
        a[1] * b[2] - a[2] * b[1],
        a[2] * b[0] - a[0] * b[2],
        a[0] * b[1] - a[1] * b[0],
    ]
}

pub fn unit(a: P) -> P {
    let long = dot(a, a).sqrt();
    a.map(|x| x / long)
}

/// A surface as it is given: its places, how it is lit there, and its triangles.
pub type Given = (Vec<P>, Vec<P>, Vec<[u32; 3]>);

/// Lit as flat as it is: each triangle has corners of its own.
pub fn flat((p, t): (Vec<P>, Vec<[u32; 3]>)) -> Given {
    let (mut places, mut normals) = (Vec::new(), Vec::new());
    for corners in &t {
        let own = corners.map(|v| p[v as usize]);
        let [x, y] = [1, 2].map(|c: usize| [0, 1, 2].map(|k| own[c][k] - own[0][k]));
        places.extend(own);
        normals.extend([unit(cross(x, y)); 3]);
    }
    let faces = (0..t.len() as u32).map(|k| [3 * k, 3 * k + 1, 3 * k + 2]);
    (places, normals, faces.collect())
}

/// A block, by its middle and half its size.
pub fn block(middle: P, half: P) -> (Vec<P>, Vec<[u32; 3]>) {
    let (mut p, mut t) = (Vec::new(), Vec::new());
    for axis in 0..3 {
        for side in [-1., 1.] {
            let from = p.len() as u32;
            let (u, v) = ((axis + 1) % 3, (axis + 2) % 3);
            for (a, b) in [(-1., -1.), (1., -1.), (1., 1.), (-1., 1.)] {
                let mut at = middle;
                at[axis] += side * half[axis];
                at[u] += side * a * half[u];
                at[v] += b * half[v];
                p.push(at);
            }
            t.push([from, from + 1, from + 2]);
            t.push([from, from + 2, from + 3]);
        }
    }
    (p, t)
}

/// Whether a way is free, by a tree of boxes over triangles: a reference of its own, that has nothing of what it is held to.
pub struct Ways {
    /// With the place that each had in the list that was given.
    triangles: Vec<([P; 3], usize)>,
    /// The corners of a box, and what is in it: two boxes that follow, or, if the second is not nothing, so many triangles.
    boxes: Vec<(P, P, usize, usize)>,
}

impl Ways {
    pub fn new(p: &[P], t: &[[u32; 3]]) -> Self {
        let triangles = (t.iter().enumerate())
            .map(|(k, t)| (t.map(|v| p[v as usize]), k))
            .collect();
        let mut own = Self {
            triangles,
            boxes: vec![([0.; 3], [0.; 3], 0, 0)],
        };
        own.split(0, 0, t.len());
        own
    }
    fn split(&mut self, at: usize, from: usize, many: usize) {
        let own = &mut self.triangles[from..from + many];
        let all = || own.iter().flat_map(|t| t.0.iter());
        let low = [0, 1, 2].map(|k| all().map(|p| p[k]).fold(f32::MAX, f32::min));
        let high = [0, 1, 2].map(|k| all().map(|p| p[k]).fold(f32::MIN, f32::max));
        if many <= 4 {
            self.boxes[at] = (low, high, from, many);
            return;
        }
        let k = (0..3)
            .max_by(|a, b| (high[*a] - low[*a]).total_cmp(&(high[*b] - low[*b])))
            .unwrap_or(0);
        let middle = |(t, _): &([P; 3], usize)| t[0][k] + t[1][k] + t[2][k];
        own.select_nth_unstable_by(many / 2, |a, b| middle(a).total_cmp(&middle(b)));
        let next = self.boxes.len();
        self.boxes[at] = (low, high, next, 0);
        self.boxes.extend([([0.; 3], [0.; 3], 0, 0); 2]);
        self.split(next, from, many / 2);
        self.split(next + 1, from + many / 2, many - many / 2);
    }
    /// How far along a way, one long, something is met first, what that is across there, and which triangle it is; nothing within
    /// `slack` counts.
    pub fn first(&self, from: P, way: P, slack: f32) -> Option<(f32, P, usize)> {
        let mut best: Option<(f32, P, usize)> = None;
        let mut left = vec![0];
        while let Some(at) = left.pop() {
            let (low, high, first, many) = self.boxes[at];
            let (mut enter, mut leave) = (slack, best.map_or(f32::MAX, |b| b.0));
            for k in 0..3 {
                let (a, b) = ((low[k] - from[k]) / way[k], (high[k] - from[k]) / way[k]);
                enter = enter.max(a.min(b));
                leave = leave.min(a.max(b));
            }
            if enter > leave {
                continue;
            }
            if many == 0 {
                left.extend([first, first + 1]);
                continue;
            }
            for ([a, b, c], own) in &self.triangles[first..first + many] {
                let x = [0, 1, 2].map(|k| b[k] - a[k]);
                let y = [0, 1, 2].map(|k| c[k] - a[k]);
                let across = cross(way, y);
                let det = dot(x, across);
                let off = [0, 1, 2].map(|k| from[k] - a[k]);
                let u = dot(off, across) / det;
                let other = cross(off, x);
                let v = dot(way, other) / det;
                let far = dot(y, other) / det;
                if u >= 0.
                    && v >= 0.
                    && u + v <= 1.
                    && far > slack
                    && best.is_none_or(|b| far < b.0)
                {
                    best = Some((far, unit(cross(x, y)), *own));
                }
            }
        }
        best
    }
    /// From one place to another, but for `slack` at the beginning.
    pub fn free(&self, from: P, to: P, slack: f32) -> bool {
        let way = [0, 1, 2].map(|k| to[k] - from[k]);
        let begin = slack / dot(way, way).sqrt();
        let mut left = vec![0];
        while let Some(at) = left.pop() {
            let (low, high, first, many) = self.boxes[at];
            let (mut enter, mut leave) = (begin, 1_f32);
            for k in 0..3 {
                let (a, b) = ((low[k] - from[k]) / way[k], (high[k] - from[k]) / way[k]);
                enter = enter.max(a.min(b));
                leave = leave.min(a.max(b));
            }
            if enter > leave {
                continue;
            }
            if many == 0 {
                left.extend([first, first + 1]);
                continue;
            }
            for ([a, b, c], _) in &self.triangles[first..first + many] {
                let (x, y) = (
                    [0, 1, 2].map(|k| b[k] - a[k]),
                    [0, 1, 2].map(|k| c[k] - a[k]),
                );
                let across = cross(way, y);
                let det = dot(x, across);
                let off = [0, 1, 2].map(|k| from[k] - a[k]);
                let u = dot(off, across) / det;
                let other = cross(off, x);
                let v = dot(way, other) / det;
                let far = dot(y, other) / det;
                if u >= 0. && v >= 0. && u + v <= 1. && far > begin && far < 1. {
                    return false;
                }
            }
        }
        true
    }
}

/// One of the things that a world is made of: a surface, flat as each of its triangles is; where it stands; how far it is turned; and
/// its colour.
pub struct Part(pub Given, pub P, pub f32, pub P);

pub fn stood(middle: P, half: P, turn: f32, colour: P) -> Part {
    Part(flat(block([0.; 3], half)), middle, turn, colour)
}

pub const NONE: P = [0.; 3];

pub const WHITE: P = [0.7, 0.68, 0.64];

/// A room that is open towards the eye, with a red wall and a green one, two blocks in it, and a gap in its ceiling for the sun.
pub fn room() -> Vec<Part> {
    vec![
        stood([0., -0.1, 0.], [2.2, 0.1, 2.2], 0., WHITE),
        stood([-1.2, 3.1, 0.], [1., 0.1, 2.2], 0., WHITE),
        stood([1.3, 3.1, 0.], [0.9, 0.1, 2.2], 0., WHITE),
        stood([0., 1.5, -2.1], [2.2, 1.7, 0.1], 0., WHITE),
        stood([-2.1, 1.5, 0.], [0.1, 1.7, 2.2], 0., [0.63, 0.06, 0.05]),
        stood([2.1, 1.5, 0.], [0.1, 1.7, 2.2], 0., [0.14, 0.45, 0.09]),
        stood([-0.7, 0.9, -0.7], [0.45, 0.9, 0.45], 0.3, WHITE),
        stood([0.8, 0.45, 0.6], [0.45, 0.45, 0.45], -0.3, WHITE),
    ]
}

/// A corridor that is closed at both ends, and beside it a room with the sun in it: there is a door between them, a little open.
pub fn corridor(open: f32) -> Vec<Part> {
    let wall = |low: P, high: P| {
        stood(
            [0, 1, 2].map(|k| (low[k] + high[k]) / 2.),
            [0, 1, 2].map(|k| (high[k] - low[k]) / 2.),
            0.,
            WHITE,
        )
    };
    let (s, c) = open.to_radians().sin_cos();
    let mut all = vec![
        wall([-0.9, 2.5, -0.1], [5., 2.6, 8.1]),
        wall([-0.9, 0., -0.1], [-0.8, 2.5, 8.1]),
        wall([-0.8, 0., -0.1], [0.8, 2.5, 0.]),
        wall([-0.8, 0., 8.], [0.8, 2.5, 8.1]),
        wall([0.8, 0., -0.1], [0.9, 2.5, 5.]),
        wall([0.8, 0., 5.9], [0.9, 2.5, 8.1]),
        wall([0.8, 2.1, 5.], [0.9, 2.5, 5.9]),
        wall([4.9, 0., 3.9], [5., 2.5, 8.1]),
        wall([0.9, 0., 3.9], [4.9, 2.5, 4.]),
        wall([0.9, 0., 8.], [1.8, 2.5, 8.1]),
        wall([4.5, 0., 8.], [4.9, 2.5, 8.1]),
        wall([1.8, 0., 8.], [4.5, 0.5, 8.1]),
        wall([1.8, 2.3, 8.], [4.5, 2.5, 8.1]),
        wall([-0.9, -0.1, -0.1], [5., 0., 8.1]),
        stood(
            [0.92 + 0.45 * s, 1.05, 5.88 - 0.45 * c],
            [0.02, 1.04, 0.44],
            -open.to_radians(),
            [0.6, 0.35, 0.15],
        ),
    ];
    all[7].3 = [0.15, 0.3, 0.6];
    all[13].3 = [0.45, 0.33, 0.22];
    all
}

/// Stones that lie about on a ground, under the sky.
pub fn stones() -> Vec<Part> {
    let mut dice = Dice(5);
    let mut all = vec![stood(
        [0., -0.1, 0.],
        [30., 0.1, 30.],
        0.,
        [0.35, 0.31, 0.2],
    )];
    for k in 0..14 {
        let (mut p, t) = stone(12, 3 + k % 3);
        let size = dice.between(0.4, 1.3);
        p.iter_mut().for_each(|p| *p = p.map(|x| x * size));
        let at = [dice.between(-4., 4.), 0.6 * size, dice.between(-5., 3.)];
        let colour = [[0.55, 0.5, 0.45], [0.62, 0.3, 0.2], [0.7, 0.68, 0.6]][k as usize % 3];
        all.push(Part(flat((p, t)), at, dice.between(0., 6.), colour));
    }
    all
}

/// A room with walls of ten centimetres, that nothing gets into, with a few things in it.
pub fn closed() -> Vec<Part> {
    vec![
        stood([0., -0.05, 0.], [2.1, 0.05, 2.1], 0., WHITE),
        stood([0., 2.55, 0.], [2.1, 0.05, 2.1], 0., WHITE),
        stood([0., 1.25, -2.05], [2.1, 1.25, 0.05], 0., WHITE),
        stood([0., 1.25, 2.05], [2.1, 1.25, 0.05], 0., WHITE),
        stood([-2.05, 1.25, 0.], [0.05, 1.25, 2.], 0., WHITE),
        stood([2.05, 1.25, 0.], [0.05, 1.25, 2.], 0., WHITE),
        stood([-0.9, 0.5, -1.], [0.4, 0.5, 0.4], 0.4, WHITE),
    ]
}

/// A world of such parts, and what lights it.
pub struct World {
    pub ways: Ways,
    /// Of each triangle.
    pub colours: Vec<P>,
    /// Of each part, the first three rows of the matrix that puts it there.
    pub rows: Vec<[f32; 12]>,
    pub lamps: Vec<Lamp>,
    pub sun: P,
    pub sunlight: P,
    pub above: P,
    pub below: P,
}
impl World {
    pub fn new(parts: &[Part]) -> Self {
        let (mut p, mut t) = (Vec::new(), Vec::new());
        let (mut colours, mut all) = (Vec::new(), Vec::new());
        for Part(shape, at, turn, colour) in parts {
            let (s, c) = turn.sin_cos();
            let rows = [c, 0., s, at[0], 0., 1., 0., at[1], -s, 0., c, at[2]];
            let from = p.len() as u32;
            p.extend(shape.0.iter().map(|p| {
                [0, 1, 2].map(|k| {
                    rows[4 * k] * p[0]
                        + rows[4 * k + 1] * p[1]
                        + rows[4 * k + 2] * p[2]
                        + rows[4 * k + 3]
                })
            }));
            t.extend(shape.2.iter().map(|t| t.map(|v| v + from)));
            colours.resize(t.len(), *colour);
            all.push(rows);
        }
        Self {
            ways: Ways::new(&p, &t),
            colours,
            rows: all,
            lamps: Vec::new(),
            sun: [0., 1., 0.],
            sunlight: NONE,
            above: NONE,
            below: NONE,
        }
    }
    /// Lit as a view says.
    pub fn lit_by(&mut self, view: &View) {
        let three = |from: [f32; 4]| [from[0], from[1], from[2]];
        self.sun = three(view.sun);
        self.sunlight = three(view.sunlight);
        self.above = three(view.above);
        self.below = three(view.below);
    }

    /// The light that falls on a place from the sun and the lamps.
    pub fn straight(&self, place: P, across: P) -> P {
        let mut sum = NONE;
        let from = [0, 1, 2].map(|k| place[k] + 1e-3 * across[k]);
        let slant = dot(across, self.sun);
        let far = [0, 1, 2].map(|k| from[k] + 100. * self.sun[k]);
        if slant > 0. && self.ways.free(from, far, 0.) {
            sum = self.sunlight.map(|x| x * slant);
        }
        for lamp in &self.lamps {
            let to = [0, 1, 2].map(|k| lamp.position[k] - from[k]);
            let d2 = dot(to, to);
            let slant = dot(across, to) / d2.sqrt();
            if slant > 0. && self.ways.free(from, lamp.position, 0.) {
                sum = [0, 1, 2]
                    .map(|k| sum[k] + lamp.color[k] * lamp.intensity * slant / d2.max(0.01));
            }
        }
        sum
    }
    /// What comes from beyond all things: as much, on what has nothing before it, as `above` and `below` say.
    pub fn beyond(&self, way: P) -> P {
        [0, 1, 2].map(|k| {
            let all = (self.above[k] + self.below[k]) / std::f32::consts::TAU;
            let more = (self.above[k] - self.below[k]) * 1.5 / std::f32::consts::TAU;
            (all + more * way[1]).max(0.)
        })
    }
    /// What one way brings that leaves a place by these two numbers: straight out is likelier, by as much as it counts for more.
    pub fn along(&self, mut place: P, mut across: P, first: [f32; 2], dice: &mut Dice) -> P {
        let (mut sum, mut left, mut chance) = (NONE, [1.; 3], first);
        for leg in 0.. {
            let aside = if across[0].abs() < 0.5 {
                [1., 0., 0.]
            } else {
                [0., 1., 0.]
            };
            let side = unit(cross(across, aside));
            let other = cross(across, side);
            let (s, c) = (chance[1] * std::f32::consts::TAU).sin_cos();
            let (r, up) = (chance[0].sqrt(), (1. - chance[0]).max(0.).sqrt());
            let way = unit([0, 1, 2].map(|i| side[i] * r * c + other[i] * r * s + across[i] * up));
            let from = [0, 1, 2].map(|i| place[i] + 1e-3 * across[i]);
            let Some((far, face, which)) = self.ways.first(from, way, 0.) else {
                let light = self.beyond(way);
                return [0, 1, 2].map(|i| sum[i] + left[i] * light[i] * std::f32::consts::PI);
            };
            if dot(face, way) > 0. {
                return sum;
            }
            place = [0, 1, 2].map(|i| from[i] + far * way[i]);
            across = face;
            let light = self.straight(place, across);
            left = [0, 1, 2].map(|i| left[i] * self.colours[which][i]);
            sum = [0, 1, 2].map(|i| sum[i] + left[i] * light[i]);
            if leg > 2 {
                let on = left.iter().copied().fold(0., f32::max).min(0.95);
                if dice.between(0., 1.) >= on {
                    return sum;
                }
                left = left.map(|x| x / on);
            }
            chance = [dice.between(0., 1.), dice.between(0., 1.)];
        }
        sum
    }
    /// What falls on a place from all others, by so many ways from there; and how far off that may be: how far each half of them is from
    /// what all say.
    pub fn around(&self, place: P, across: P, many: usize, dice: &mut Dice) -> (P, P) {
        let each = 2. / many as f32;
        let [a, b] = [0., 0.5].map(|half| {
            let mut sum = NONE;
            for k in 0..many / 2 {
                let first = [
                    (k as f32 + dice.between(0., 1.)) * each,
                    (k as f32 * 0.618_034 + half).fract(),
                ];
                let light = self.along(place, across, first, dice);
                sum = [0, 1, 2].map(|i| sum[i] + light[i] * each);
            }
            sum
        });
        (
            [0, 1, 2].map(|k| (a[k] + b[k]) / 2.),
            [0, 1, 2].map(|k| (a[k] - b[k]).abs() / 2.),
        )
    }
}
