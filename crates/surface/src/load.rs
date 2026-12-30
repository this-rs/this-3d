//! What presses a surface, or pulls it, and which way: at each cell, how much of it is taken away (or added) along each way of the surface. Moves add up: a surface remembers a
//! little of each.

use crate::sheet::Sheet;
use glam::Vec3;

/// Which half of what a move does is looked at.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Way {
    /// Where the surface is made shorter: it folds.
    Pressed,
    /// Where it is made longer: it tears.
    Pulled,
}

/// So much along this way, so much along that one: a symmetric table of nine numbers, in space, that is read along the surface.
#[derive(Debug, Clone, Copy, Default, PartialEq)]
pub struct Tensor([f32; 6]);

impl Tensor {
    /// This much, one way (a unit vector).
    pub fn along(a: Vec3, much: f32) -> Self {
        Self(
            [
                a.x * a.x,
                a.y * a.y,
                a.z * a.z,
                a.x * a.y,
                a.x * a.z,
                a.y * a.z,
            ]
            .map(|x| x * much),
        )
    }
    pub fn add(&mut self, o: &Self, much: f32) {
        for (a, b) in self.0.iter_mut().zip(o.0) {
            *a += b * much;
        }
    }
    fn times(&self, k: f32) -> Self {
        Self(self.0.map(|x| x * k))
    }
    fn between(&self, a: Vec3, b: Vec3) -> f32 {
        let [xx, yy, zz, xy, xz, yz] = self.0;
        let t = Vec3::new(
            xx * a.x + xy * a.y + xz * a.z,
            xy * a.x + yy * a.y + yz * a.z,
            xz * a.x + yz * a.y + zz * a.z,
        );
        t.dot(b)
    }
    /// The way in which there is the most of it on the surface whose ways are these, and how much; and how much there is across it.
    pub fn most(&self, [e, f]: [Vec3; 2]) -> (Vec3, f32, f32) {
        let (a, b, c) = (self.between(e, e), self.between(e, f), self.between(f, f));
        let (mid, half) = (
            0.5 * (a + c),
            (0.25 * (a - c) * (a - c) + b * b).max(0.0).sqrt(),
        );
        let t = 0.5 * (2.0 * b).atan2(a - c);
        (e * t.cos() + f * t.sin(), mid + half, mid - half)
    }
}

#[derive(Debug, Clone)]
pub struct Load {
    pub on: Vec<Tensor>,
}

impl Load {
    pub fn none(sheet: &Sheet) -> Self {
        Self {
            on: vec![Tensor::default(); sheet.cells()],
        }
    }

    /// What this move does to the surface, `much` times. (`moved`: where each cell goes; a cell that is not there may be anywhere.)
    /// Returns false without changing the load if either array does not match the sheet.
    pub fn add(&mut self, sheet: &Sheet, moved: &[Vec3], which: Way, much: f32) -> bool {
        if moved.len() != sheet.cells() || self.on.len() != sheet.cells() {
            return false;
        }
        for (i, on) in self.on.iter_mut().enumerate() {
            let (Some([[u, v], [p, q]]), Some([a, b])) =
                (sheet.goes_once(i, moved), sheet.frame(i))
            else {
                continue;
            };
            // Where one metre of `a`, then of `b`, goes: `u` was `ua` of the first, `v` so much of both.
            let (ua, va, vb) = (u.dot(a), v.dot(a), v.dot(b));
            let to_a = p / ua;
            let to_b = (q - to_a * va) / vb;
            let (aa, ab, bb) = (to_a.dot(to_a), to_a.dot(to_b), to_b.dot(to_b));
            let (mid, half) = (
                0.5 * (aa + bb),
                (0.25 * (aa - bb) * (aa - bb) + ab * ab).max(0.0).sqrt(),
            );
            let t = 0.5 * (2.0 * ab).atan2(aa - bb);
            let longest = a * t.cos() + b * t.sin();
            let across = b * t.cos() - a * t.sin();
            for (way, long) in [(longest, mid + half), (across, mid - half)] {
                let more = long.max(0.0).sqrt() - 1.0;
                let s = match which {
                    Way::Pressed => -more,
                    Way::Pulled => more,
                };
                if s > 0.0 {
                    on.add(&Tensor::along(way, s), much);
                }
            }
        }
        true
    }

    /// Leaves only this part of it on a cell: something else bears the rest.
    pub fn ease(&mut self, i: usize, keeps: f32) {
        self.on[i] = self.on[i].times(keeps);
    }

    /// Shares it out around, over about this many metres: a layer passes on what presses it, over a few times its thickness.
    pub fn spread(&mut self, sheet: &Sheet, over: f32) {
        let near: Vec<Vec<(usize, f32)>> = (0..sheet.cells())
            .map(|i| {
                sheet
                    .beside(i)
                    .map(|k| (k, sheet.at(i).distance(sheet.at(k)).max(1e-9)))
                    .collect()
            })
            .collect();
        let mean = {
            let (s, n) = near
                .iter()
                .flatten()
                .fold((0.0f64, 0u32), |(s, n), (_, d)| (s + f64::from(*d), n + 1));
            if n == 0 {
                return;
            }
            (s / f64::from(n)) as f32
        };
        // (Each turn gives a quarter of what is there to those around: it goes half a cell further.)
        let turns = ((over / mean).powi(2) * 2.0).ceil().min(4000.0) as usize;
        for _ in 0..turns {
            let was = self.on.clone();
            for ((i, near), on) in near.iter().enumerate().zip(&mut self.on) {
                if near.is_empty() {
                    continue;
                }
                let mut sum = Tensor::default();
                let mut whole = 0.0;
                for (k, d) in near {
                    let w = (mean / d).min(4.0);
                    sum.add(&was[*k], w);
                    whole += w;
                }
                let mut t = was[i].times(0.5);
                t.add(&sum, 0.5 / whole);
                *on = t;
            }
        }
    }
}
