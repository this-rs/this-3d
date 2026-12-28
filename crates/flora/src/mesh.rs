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
    /// `long`: how long the twig is that a drawing shows from end to end; it is as wide. A shorter one is the end of it, and never a smaller drawing of the
    /// whole: a leaf has its size on any twig.
    pub fn sprays(&self, long: f32) -> Vec<Spray> {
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
            let many = (run / long).ceil() as usize;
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
                let half = 0.5 * long * (self.species.tuft + 1.3 * l / long).min(1.0);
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

    /// Its wood: a line of points for each axis, with a radius at each. Of what is too thin to be seen beside its leaves, only the bare foot: from what bears
    /// it to its first leaf, so that no spray is without its twig.
    pub fn wood(&self) -> Vec<Vec<(Vec3, f32)>> {
        let mut out = vec![];
        for a in &self.axes {
            if a.gone || a.shoots.is_empty() {
                continue;
            }
            let dead = !a.alive();
            let thin = a.radius(0) < if dead { 0.0035 } else { 0.0055 };
            let last = if !thin {
                a.shoots.len()
            } else if dead {
                0
            } else {
                (0..a.shoots.len())
                    .find(|&i| self.leaves_on(a, i) > 0.0)
                    .unwrap_or(0)
            };
            if last == 0 {
                continue;
            }
            // From the middle of what bears it, so that there is no gap where it is thinner than the drawing of it.
            let mut line = vec![(a.points[0], a.radius(0))];
            for i in 1..=last {
                let r = if thin {
                    a.radius(i).max(0.0014)
                } else if i == last {
                    // What has lost its end is worn down to a point.
                    (0.35 * a.radius(i - 1)).min(0.004)
                } else {
                    a.radius(i)
                };
                let (p, q) = (line[line.len() - 1], a.points[i]);
                // What is straight, and hardly thinner, needs no point.
                let next = a.points.get(i + 1).filter(|_| i < last);
                let bends = next.is_none_or(|n| {
                    let d = (*n - p.0).normalize_or_zero();
                    (q - p.0).reject_from_normalized(d).length() > 0.012 + 0.4 * r
                });
                if bends || r < 0.72 * p.1 {
                    line.push((q, r));
                }
                if r < 0.0025 && !thin {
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

#[cfg(test)]
mod tests {
    use crate::grow::{Site, grow};
    use crate::pack::TWIG;
    use crate::species::{beech, pine, spruce};
    use glam::Vec3;

    fn away(p: Vec3, a: Vec3, b: Vec3) -> f32 {
        let d = b - a;
        let t = ((p - a).dot(d) / d.length_squared().max(1e-9)).clamp(0.0, 1.0);
        p.distance(a + t * d)
    }

    /// No leaves in the air: each spray starts on some wood that is drawn, or on the twig of another one. (Within the width of a hand: a twig bends, and the
    /// drawing of it is straight.)
    #[test]
    fn every_spray_is_borne() {
        for species in [spruce(15), beech(14), pine(15)] {
            let tree = grow(&species, Site::Among(6.0), 11);
            let (wood, sprays) = (tree.wood(), tree.sprays(TWIG));
            assert!(sprays.len() > 200);
            let mut worst = 0.0f32;
            for (k, s) in sprays.iter().enumerate() {
                let lines = wood.iter().flat_map(|l| l.windows(2));
                let near = lines.map(|w| away(s.foot, w[0].0, w[1].0) - w[0].1);
                let twigs = sprays.iter().enumerate().filter(|(j, _)| *j != k);
                let near = near.chain(twigs.map(|(_, o)| away(s.foot, o.foot, o.foot + o.along)));
                worst = worst.max(near.fold(f32::MAX, f32::min));
            }
            assert!(worst < 0.05, "a spray {worst} m from what bears it");
        }
    }

    /// What has lost its end is not cut square.
    #[test]
    fn wood_ends_in_a_point() {
        for line in grow(&beech(30), Site::Among(5.0), 3).wood() {
            assert!(line.last().unwrap().1 <= 0.0055);
        }
    }
}
