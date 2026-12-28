//! What there is to draw of a tree: its wood as tubes, its leaves as sprays.

use crate::grow::Tree;
use glam::Vec3;

/// A twig with its leaves, flat or nearly: what a texture of a shoot is laid on.
#[derive(Clone, Copy, Debug)]
pub struct Spray {
    pub foot: Vec3,
    /// From its foot to its end.
    pub along: Vec3,
    /// To its side, half its width.
    pub across: Vec3,
    /// How old its wood is, from 0 (this year's) to 1.
    pub age: f32,
}
impl Spray {
    pub fn centre(&self) -> Vec3 {
        self.foot + 0.5 * self.along
    }
}

impl Tree {
    /// `long`: the length that one is cut to. `wide`: half its width compared to its length.
    pub fn sprays(&self, long: f32, wide: f32) -> Vec<Spray> {
        let mut out = vec![];
        for (k, a) in self.axes.iter().enumerate() {
            if !a.alive() || a.gone || a.shoots.is_empty() {
                continue;
            }
            let Some(first) = (0..a.shoots.len()).find(|&i| self.leaves_on(a, i) > 0.0) else {
                continue;
            };
            let run: f32 = a.shoots[first..].iter().map(|s| s.1).sum();
            if run < 0.03 {
                continue;
            }
            let many = (run / long).round().max(1.0) as usize;
            let point = |t: f32| {
                let mut left = t * run;
                for i in first..a.shoots.len() {
                    if left <= a.shoots[i].1 {
                        return a.points[i] + a.shoots[i].0 * left;
                    }
                    left -= a.shoots[i].1;
                }
                *a.points.last().unwrap()
            };
            for j in 0..many {
                let (p, q) = (
                    point(j as f32 / many as f32),
                    point((j + 1) as f32 / many as f32),
                );
                let along = (q - p) * if j + 1 == many { 1.12 } else { 1.25 };
                let l = along.length();
                if l < 0.02 {
                    continue;
                }
                let d = along / l;
                let mut dice = crate::Dice::new((k * 97 + j) as u64);
                let side = Vec3::Y.cross(d).normalize_or(Vec3::X);
                let up = d.cross(side);
                let (s, c) = (1.05 * dice.sign()).sin_cos();
                // A short twig has short side twigs, and yet it is never thinner than its needles are long.
                let half = (wide * l).clamp(0.05, wide * long * 1.3);
                out.push(Spray {
                    foot: p,
                    along,
                    across: (side * c + up * s) * half,
                    age: 1.0 - (j + 1) as f32 / many as f32,
                });
            }
        }
        out
    }

    /// Its wood: a line of points for each axis that is thick enough to be seen beside its leaves, with a radius at each.
    pub fn wood(&self) -> Vec<Vec<(Vec3, f32)>> {
        let mut out = vec![];
        for a in &self.axes {
            if a.gone || a.shoots.is_empty() {
                continue;
            }
            let dead = !a.alive();
            if a.radius(0) < if dead { 0.0035 } else { 0.0055 } {
                continue;
            }
            // From the middle of what bears it, so that there is no gap where it is thinner than the drawing of it.
            let mut line = vec![(a.points[0], a.radius(0))];
            let last = a.shoots.len();
            for i in 1..=last {
                let r = if i == last {
                    0.35 * a.radius(i - 1)
                } else {
                    a.radius(i)
                };
                let (p, q) = (line[line.len() - 1], a.points[i]);
                // What is straight, and hardly thinner, needs no point.
                let next = a.points.get(i + 1);
                let bends = next.is_none_or(|n| {
                    let d = (*n - p.0).normalize_or_zero();
                    (q - p.0).reject_from_normalized(d).length() > 0.012 + 0.4 * r
                });
                if bends || r < 0.72 * p.1 {
                    line.push((q, r));
                }
                if r < 0.0025 {
                    break;
                }
            }
            if line.len() > 1 {
                out.push(line);
            }
        }
        out
    }
}
