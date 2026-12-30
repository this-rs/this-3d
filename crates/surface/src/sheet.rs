//! A surface laid flat: a grid of its points. How the grid stretches it is measured at each cell, and whoever asks for a way or a length gets it on the surface, in metres, not
//! on the picture.

use glam::{Vec2, Vec3};

#[derive(Debug, Clone)]
pub struct Sheet {
    wide: usize,
    high: usize,
    at: Vec<Vec3>,
    /// Where the surface goes when the picture goes on by one cell, along and across. None where nothing is laid.
    goes: Vec<Option<[Vec3; 2]>>,
    /// Two ways of it at a right angle.
    frames: Vec<Option<[Vec3; 2]>>,
    /// Of each cell, the two that its `goes` was measured between, along and across.
    between: Vec<[[u32; 2]; 2]>,
    /// Connected components of the physical neighbour links, independent of atlas layout.
    islands: Vec<u32>,
}

impl Sheet {
    /// `at`: the place of each cell, row after row, none where the picture is empty. Two cells side by side that are further than `torn` (metres) are not neighbours: the picture
    /// has a seam there.
    pub fn new(wide: usize, at: &[Option<Vec3>], torn: f32) -> Option<Self> {
        if wide < 2 || at.len() < 2 * wide || !at.len().is_multiple_of(wide) {
            return None;
        }
        let high = at.len() / wide;
        let joined = |a: usize, b: usize| match (at[a], at[b]) {
            (Some(p), Some(q)) => p.distance(q) < torn,
            _ => false,
        };
        let mut goes = vec![None; at.len()];
        let mut between = vec![[[0; 2]; 2]; at.len()];
        for i in 0..at.len() {
            if at[i].is_none() {
                continue;
            }
            let (x, y) = (i % wide, i / wide);
            let pair = |by: usize, k: usize, n: usize| {
                let a = if k > 0 && joined(i, i - by) {
                    i - by
                } else {
                    i
                };
                let b = if k + 1 < n && joined(i, i + by) {
                    i + by
                } else {
                    i
                };
                [a, b]
            };
            let pairs = [pair(1, x, wide), pair(wide, y, high)];
            let [u, v] = pairs.map(|[a, b]| {
                let steps = if b - a > (b - i).max(i - a) { 2.0 } else { 1.0 };
                (at[b].unwrap_or_default() - at[a].unwrap_or_default()) / steps
            });
            // (A cell alone, or a surface folded flat on itself, has no way to go.)
            if u.cross(v).length() > 1e-6 * u.length() * v.length() && u.length() * v.length() > 0.0
            {
                goes[i] = Some([u, v]);
                between[i] = pairs.map(|p| p.map(|k| k as u32));
            }
        }
        let frames = goes
            .iter()
            .map(|g| {
                g.map(|[u, v]: [Vec3; 2]| {
                    let a = u.normalize();
                    [a, (v - a * a.dot(v)).normalize()]
                })
            })
            .collect();
        let mut sheet = Self {
            wide,
            high,
            frames,
            at: at.iter().map(|p| p.unwrap_or_default()).collect(),
            goes,
            between,
            islands: vec![u32::MAX; at.len()],
        };
        let mut stack = Vec::new();
        for i in 0..sheet.cells() {
            if !sheet.there(i) || sheet.islands[i] != u32::MAX {
                continue;
            }
            stack.push(i);
            while let Some(k) = stack.pop() {
                if sheet.islands[k] == u32::MAX {
                    sheet.islands[k] = i as u32;
                    stack.extend(sheet.beside(k));
                }
            }
        }
        Some(sheet)
    }

    pub fn size(&self) -> [usize; 2] {
        [self.wide, self.high]
    }
    pub fn cells(&self) -> usize {
        self.at.len()
    }
    pub fn there(&self, i: usize) -> bool {
        self.goes[i].is_some()
    }
    pub(crate) fn island(&self, i: usize) -> u32 {
        self.islands[i]
    }
    pub fn at(&self, i: usize) -> Vec3 {
        self.at[i]
    }
    /// What the surface of this cell is, in square metres.
    pub fn area(&self, i: usize) -> f32 {
        self.goes[i].map_or(0.0, |[u, v]| u.cross(v).length())
    }
    /// Two ways at a right angle on the surface.
    pub fn frame(&self, i: usize) -> Option<[Vec3; 2]> {
        self.frames[i]
    }
    /// The same differences as those the surface was measured by, of its points once `moved`.
    pub(crate) fn goes_once(&self, i: usize, moved: &[Vec3]) -> Option<[[Vec3; 2]; 2]> {
        self.goes[i]?;
        let of = |p: &[Vec3]| {
            self.between[i].map(|[a, b]| {
                let steps = if b - a > (b - i as u32).max(i as u32 - a) {
                    2.0
                } else {
                    1.0
                };
                (p[b as usize] - p[a as usize]) / steps
            })
        };
        Some([of(&self.at), of(moved)])
    }
    /// The cells beside this one that the surface goes on in.
    pub(crate) fn beside(&self, i: usize) -> impl Iterator<Item = usize> + '_ {
        let far = self.goes[i].map(|_| self.between[i]);
        far.into_iter()
            .flatten()
            .flatten()
            .map(|k| k as usize)
            .filter(move |k| *k != i && self.there(*k))
    }

    /// The cell a point of the picture is in (in cells: the middle of the first is at one half).
    pub fn cell(&self, p: Vec2) -> Option<usize> {
        if !(p.x >= 0.0 && p.y >= 0.0 && p.x < self.wide as f32 && p.y < self.high as f32) {
            return None;
        }
        let i = p.y as usize * self.wide + p.x as usize;
        self.there(i).then_some(i)
    }
    /// The cells around a point of the picture, and the share of each.
    pub(crate) fn around(&self, p: Vec2) -> [Option<(usize, f32)>; 4] {
        let Some(center) = self.cell(p) else {
            return [None; 4];
        };
        let c = p - Vec2::splat(0.5);
        let (low, t) = (c.floor(), c - c.floor());
        std::array::from_fn(|k| {
            let d = Vec2::new((k % 2) as f32, (k / 2) as f32);
            let w = (1.0 - (d.x - t.x).abs()) * (1.0 - (d.y - t.y).abs());
            self.cell(low + d + Vec2::splat(0.5))
                .filter(|&i| w > 0.0 && self.island(i) == self.island(center))
                .map(|i| (i, w))
        })
    }
    /// Where the surface goes when the picture goes on by a cell, at this very point.
    pub(crate) fn goes_at(&self, p: Vec2) -> [Vec3; 2] {
        let (mut u, mut v, mut whole) = (Vec3::ZERO, Vec3::ZERO, 0.0);
        for (i, w) in self.around(p).into_iter().flatten() {
            if let Some([a, b]) = self.goes[i] {
                (u, v, whole) = (u + a * w, v + b * w, whole + w);
            }
        }
        [u, v].map(|x| x / f32::max(whole, 1e-9))
    }
    /// The place on the surface of a point of the picture.
    pub fn place(&self, p: Vec2) -> Option<Vec3> {
        let i = self.cell(p)?;
        let [u, v] = self.goes[i]?;
        let d = p - self.middle(i);
        Some(self.at[i] + u * d.x + v * d.y)
    }
    pub fn middle(&self, i: usize) -> Vec2 {
        Vec2::new((i % self.wide) as f32 + 0.5, (i / self.wide) as f32 + 0.5)
    }
    /// How the picture goes on when the surface goes this way, a metre of it.
    pub fn way(&self, i: usize, to: Vec3) -> Vec2 {
        let Some([u, v]) = self.goes[i] else {
            return Vec2::ZERO;
        };
        let (a, b, c) = (u.dot(u), u.dot(v), v.dot(v));
        let (p, q) = (u.dot(to), v.dot(to));
        Vec2::new(c * p - b * q, a * q - b * p) / (a * c - b * b)
    }
    /// How far on the surface, in metres, a step on the picture goes, near this cell.
    pub fn far(&self, i: usize, d: Vec2) -> f32 {
        self.goes[i].map_or(f32::MAX, |[u, v]| (u * d.x + v * d.y).length())
    }
    /// How many cells a length on the surface can be, at the most, near this cell.
    pub fn reach(&self, i: usize, metres: f32) -> f32 {
        let Some([u, v]) = self.goes[i] else {
            return 0.0;
        };
        // (The way the picture is the most crowded.)
        let (a, b, c) = (u.dot(u), u.dot(v), v.dot(v));
        let least = 0.5 * (a + c - ((a - c).powi(2) + 4.0 * b * b).sqrt());
        metres / least.max(1e-14).sqrt()
    }
}
