//! What there is to draw of a tree: its wood as tubes, its leaves as sprays.

use crate::grow::Tree;
use glam::Vec3;

/// A stretch of a twig with the leaves that stand on it, nearly straight. One follows the other along the wood, and the leaves of all of them go on as those of
/// one twig do: what is drawn on a stretch depends on how far it is from the end of the twig.
#[derive(Clone, Copy, Debug)]
pub struct Spray {
    /// The axis that it is a part of.
    pub axis: usize,
    pub foot: Vec3,
    /// From its foot to its end, on the wood.
    pub along: Vec3,
    /// To its side, as far as its leaves reach.
    pub across: Vec3,
    /// How far from the end of the twig it ends, as the drawing has it: 0 is the end itself.
    pub beyond: f32,
}
/// The wood of an axis: points in its middle, and a radius at each.
#[derive(Clone, Debug)]
pub struct Wood {
    pub axis: usize,
    pub line: Vec<(Vec3, f32)>,
}
impl Spray {
    pub fn centre(&self) -> Vec3 {
        self.foot + 0.5 * self.along
    }
}

/// The drawing of a twig is this long, from its end on. A longer one goes on with the older part of it, again and again.
pub const DRAWN: f32 = 0.57;
const OLDER: f32 = 0.22;
/// How far a stretch may be from the wood that it stands for.
const NEAR: f32 = 0.006;

/// Where that is in the drawing, and how much of the drawing is left from there on.
fn drawn(from_end: f32) -> (f32, f32) {
    let at = if from_end < DRAWN - 1e-4 {
        from_end
    } else {
        OLDER + ((from_end - DRAWN).max(0.0) + 1e-4) % (DRAWN - OLDER)
    };
    (at, DRAWN - at)
}

impl Tree {
    /// What bears leaves, cut into stretches.
    pub fn sprays(&self) -> Vec<Spray> {
        let mut out = vec![];
        for (k, a) in self.axes.iter().enumerate() {
            if !a.alive() || a.gone || a.shoots.is_empty() {
                continue;
            }
            let Some(first) = (0..a.shoots.len()).find(|&i| self.leaves_on(a, i) > 0.0) else {
                continue;
            };
            let run: f32 = a.shoots[first..].iter().map(|s| s.1).sum();
            if run < 0.008 {
                continue;
            }
            let mut dice = crate::Dice::new(k as u64 * 97);
            let (sn, cs) = (self.species.turns * dice.sign()).sin_cos();
            let mut level = Vec3::X;
            // From the end back: that is where the drawing starts from.
            let (mut end, mut from_end) = (*a.points.last().unwrap(), 0.0f32);
            let (mut i, mut left) = (a.shoots.len(), 0.0f32);
            let mut behind = vec![];
            while run - from_end > 1e-4 {
                let (beyond, room) = drawn(from_end);
                let (mut foot, mut l) = (end, 0.0f32);
                behind.clear();
                while l < room - 1e-5 {
                    if left <= 1e-6 {
                        if i == first {
                            break;
                        }
                        i -= 1;
                        left = a.shoots[i].1;
                    }
                    let step = left.min(room - l);
                    let next = foot - a.shoots[i].0 * step;
                    // It ends where the twig turns away from it.
                    let d = (end - next).normalize_or_zero();
                    if (behind.iter())
                        .any(|p: &Vec3| (*p - next).reject_from_normalized(d).length() > NEAR)
                    {
                        break;
                    }
                    behind.push(next);
                    (foot, l, left) = (next, l + step, left - step);
                }
                if l < 1e-6 {
                    break;
                }
                from_end += l;
                let along = end - foot;
                let d = along.normalize_or(Vec3::Y);
                let side = Vec3::Y.cross(d);
                level = if side.length() > 0.2 {
                    side.normalize()
                } else {
                    level
                        .reject_from_normalized(d)
                        .normalize_or(d.any_orthonormal_vector())
                };
                let up = d.cross(level);
                let (tip, fans, most) = self.species.tuft;
                out.push(Spray {
                    axis: k,
                    foot,
                    along,
                    across: (level * cs + up * sn) * (tip + fans * (beyond + l)).min(most),
                    beyond,
                });
                end = foot;
            }
        }
        out
    }

    /// Its wood: a line of points for each axis, with a radius at each. Of what is too thin to be seen beside its leaves, only the bare foot: from what bears
    /// it to its first leaf, so that no spray is without its twig.
    pub fn wood(&self) -> Vec<Wood> {
        // What bears a branch at its very end does not end there.
        let mut goes_on = vec![false; self.axes.len()];
        for a in &self.axes {
            if let (Some((b, i, t)), false, false) = (a.on, a.gone, a.shoots.is_empty()) {
                goes_on[b] |= i + 1 == self.axes[b].shoots.len()
                    && t > 0.9
                    && a.radius(0) > 0.3 * self.axes[b].radius(i);
            }
        }
        let mut out = vec![];
        for (k, a) in self.axes.iter().enumerate() {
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
                    .unwrap_or(a.shoots.len())
            };
            if last == 0 {
                continue;
            }
            // From the middle of what bears it, so that there is no gap where it is thinner than the drawing of it.
            let mut line = vec![(a.points[0], a.radius(0))];
            for i in 1..=last {
                let r = if thin {
                    a.radius(i).max(0.0014)
                } else if i == last && goes_on[k] {
                    a.radius(i - 1)
                } else if i == last {
                    // What has lost its end is worn down to a point.
                    (0.35 * a.radius(i - 1)).min(0.004)
                } else {
                    a.radius(i)
                };
                let (p, q) = (line[line.len() - 1], a.points[i]);
                // What is straight, and hardly thinner, needs no point. (What stands on it starts from its middle, and must not come out of it on the way.)
                let next = a.points.get(i + 1).filter(|_| i < last);
                let bends = next.is_none_or(|n| {
                    let d = (*n - p.0).normalize_or_zero();
                    (q - p.0).reject_from_normalized(d).length() > 0.003 + 0.1 * r
                });
                // From there on it is one of the twigs with leaves, which are drawn with them.
                let ends = r < 0.0025 && !thin && (dead || i == last || self.leaves_on(a, i) > 0.0);
                if bends || ends || r < 0.72 * p.1 {
                    line.push((q, r));
                }
                if ends {
                    break;
                }
            }
            if line.len() > 1 {
                out.push(Wood { axis: k, line });
            }
        }
        out
    }
}

#[cfg(test)]
mod tests {
    use crate::grow::{Site, grow};
    use crate::species::{beech, pine, spruce};
    use glam::Vec3;

    fn away(p: Vec3, a: Vec3, b: Vec3) -> f32 {
        let d = b - a;
        let t = ((p - a).dot(d) / d.length_squared().max(1e-9)).clamp(0.0, 1.0);
        p.distance(a + t * d)
    }

    /// The leaves are the end of the wood and not something put beside it: whatever is drawn, a branch or a stretch of a twig with its leaves, starts inside
    /// something else that is drawn.
    #[test]
    fn all_comes_out_of_the_wood() {
        for species in [spruce(24), beech(22), pine(26)] {
            let tree = grow(&species, Site::Edge(4.0, 1.0), 7);
            let (wood, sprays) = (tree.wood(), tree.sprays());
            assert!(wood.len() > 100 && sprays.len() > 500);
            // Its foot and the end next to it, and how thick it is.
            let mut all = vec![];
            let lines = (wood.iter().skip(1)).map(|w| (w.line[0].0, w.line[1].0));
            let feet: Vec<_> = lines
                .chain(sprays.iter().map(|s| (s.foot, s.foot + s.along)))
                .collect();
            for l in &wood {
                all.extend((l.line.windows(2)).map(|w| (w[0].0, w[1].0, w[0].1.min(w[1].1))));
            }
            all.extend((sprays.iter()).map(|s| (s.foot, s.foot + s.along, 0.0015)));
            for own in feet {
                let others = all.iter().filter(|o| (o.0, o.1) != own);
                let out = others
                    .map(|o| away(own.0, o.0, o.1) - o.2)
                    .fold(f32::MAX, f32::min);
                assert!(out < 0.008, "{out} m from what bears it");
            }
        }
    }

    /// One stretch of a twig starts where the one before it ends, and its drawing goes on there.
    #[test]
    fn stretches_follow_each_other() {
        let tree = grow(&beech(20), Site::Among(6.0), 11);
        let sprays = tree.sprays();
        let mut after = 0;
        for w in sprays.windows(2) {
            let (end, before) = (&w[0], &w[1]);
            if before.beyond == 0.0 {
                continue;
            }
            after += 1;
            assert!((before.foot + before.along).distance(end.foot) < 1e-4);
            let drawn = end.beyond + end.along.length();
            assert!((before.beyond - drawn).abs() < 0.002 || drawn > super::DRAWN - 0.002);
        }
        assert!(after > 100);
    }

    /// What has lost its end is not cut square.
    #[test]
    fn wood_ends_in_a_point() {
        let tree = grow(&beech(30), Site::Among(5.0), 3);
        let (wood, sprays) = (tree.wood(), tree.sprays());
        for w in &wood {
            let (end, r) = *w.line.last().unwrap();
            let feet = (wood
                .iter()
                .filter(|o| o.axis != w.axis)
                .map(|o| o.line[0].0))
            .chain(sprays.iter().map(|s| s.foot));
            let on = feet.into_iter().any(|p| p.distance(end) < 0.05);
            assert!(r <= 0.0055 || on, "{r} m wide at its end");
        }
    }
}
