//! A woman's breasts. Each is a gland and its fat, in a bag of skin that is held to the wall of the chest all around its foot. It has next to no stiffness of its own: what gives it
//! its shape is its weight. So it is not drawn, it is solved for: a sheet held at its edge that bears a liquid, `-T ∆h = p + ρ g (top - y)`, which on an ellipse has an exact
//! answer. That answer has its tip a fifth of the way down from the middle, a slope almost straight above it and a round below it: 61 parts over the tip to 39 under it, where women
//! measure 59 to 41 (Modern Plastic Surgery 2022, scirp.org paper 115831) and 60 to 40 (156 women, scanned: Applied Sciences 12, 8578, 2022). Nothing was told it of that.
//!
//! How wide its foot is, how far its tip stands out, how far apart the two are and how far they are under the notch of the breastbone are measures of people, and differ from one woman to
//! the next: see `Breast::of`.

use crate::frame::{Follows, Frame, JOINTS};
use crate::genes::{Genes, lisse};
use crate::survey::Of;
use crate::tailor::Measures;
use glam::{Vec2, Vec3};

/// The measures of a breast of someone who stands (metres).
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Breast {
    /// How much there is of it (cubic metres).
    pub volume: f32,
    /// From the middle of the body to its tip.
    pub span: f32,
    /// From the notch over the breastbone to its tip, along the skin.
    pub notch: f32,
    /// From its tip to each side of its foot, along the chest; and how far it stands out of its foot.
    pub inner: f32,
    pub outer: f32,
    pub upper: f32,
    pub lower: f32,
    pub deep: f32,
    /// How much of it is held by more than its skin (0: it hangs), and how much its skin has given (0 to 1).
    pub held: f32,
    pub fallen: f32,
}

/// Where one of them is held, on its side of the body told as the left one: the middle of its foot, across it, up it and out of it; half as high as it is; how far its weight draws its
/// tip down from where the sheet has it.
#[derive(Debug, Clone, Copy)]
struct Foot {
    mid: Vec3,
    /// How far its foot goes to the breastbone from under its tip.
    inner: f32,
    across: Vec3,
    up: Vec3,
    out: Vec3,
    /// Where it goes for each metre that it stands out: ribs look aside more than what lies on them does.
    goes: Vec3,
    high: f32,
    drop: f32,
}

/// How far from the middle of the body the skin over the breastbone is held to it (metres).
const SIDE: f32 = 0.019;

fn arm(w: &Follows) -> f32 {
    w.iter()
        .filter(|(j, _)| JOINTS[*j].0.contains("arm") || JOINTS[*j].0.contains("wrist"))
        .map(|x| x.1)
        .sum()
}

impl Breast {
    /// Those of this woman, if she is one. (The means of four kinds of breasts — flat, fallen, upward and large — in the 156 women above, against how much there is of them; how far
    /// apart tips are and how far under the notch, and how much both vary: Archives of Plastic Surgery and others, PMC10413273 and PMC6756646.)
    pub fn of(g: &Genes) -> Option<Self> {
        let woman = lisse(0.3, -0.5, g.sex);
        if woman <= 0.01 {
            return None;
        }
        let b = &g.build;
        let volume =
            (0.000_40 * (0.45 * b.bust + 0.25 * b.weight).exp()).clamp(0.000_08, 0.001_6) * woman;
        let (big, tall) = ((volume / 0.000_47).ln(), b.height / 1.64);
        // (What of her chest is on her side is less the smaller it is around.)
        let round = Measures::drawn(g).read(Of::Chest) / 0.97;
        // (Skin that has borne more for longer has given more.)
        let fallen =
            (0.16 + 0.55 * lisse(25.0, 75.0, g.age) + 0.12 * big + 0.24 * b.fall).clamp(0.0, 1.0);
        let gave = fallen - 0.16;
        Some(Self {
            volume,
            span: (0.099 * tall * (0.14 * big).exp() + 0.0085 * b.set - 0.006 * gave)
                .clamp(0.075, 0.150),
            notch: 0.190 * tall + 0.014 * big + 0.050 * gave,
            inner: 0.064 * (0.12 * big).exp() * round.sqrt() + 0.003 * b.set,
            outer: 0.077 * (0.30 * big).exp() * round,
            upper: 0.087 * (0.24 * big).exp() + 0.022 * gave,
            lower: 0.061 * (0.28 * big).exp() - 0.010 * gave,
            deep: 0.061 * (0.42 * big).exp() - 0.006 * gave,
            held: 0.5 * (1.0 - fallen).powi(2),
            fallen,
        })
    }

    /// The two answers of the equation on an ellipse so high (half of it), for what bears evenly and for what grows with depth.
    fn bears(&self, high: f32) -> [f32; 2] {
        let wide = 0.5 * (self.inner + self.outer);
        [
            (1.0 + self.held) * high / (2.0 / wide.powi(2) + 2.0 / high.powi(2)),
            high / (2.0 / wide.powi(2) + 6.0 / high.powi(2)),
        ]
    }
    /// How far out the sheet is at a place of its foot (from its middle, in half widths and half heights), against its tip.
    fn sheet(&self, at: Vec2, high: f32) -> f32 {
        let [even, more] = self.bears(high);
        let u = |a: f32, b: f32| (1.0 - a * a - b * b) * (even - more * b).max(0.2 * even);
        u(at.x, at.y) / u(0.0, self.tip(high))
    }
    /// Where on its height that sheet is highest (in half heights): where the slope of `(1 - b²)(even - more b)` is nil.
    fn tip(&self, high: f32) -> f32 {
        let [even, more] = self.bears(high);
        (even - (even * even + 3.0 * more * more).sqrt()) / (3.0 * more)
    }

    /// Where it is held on this wall. `far`: how far out the wall is at a height and a side; `notch`: the point over the breastbone.
    fn foot(&self, far: impl Fn(f32, f32) -> Vec3, notch: Vec3) -> Foot {
        let mut tip = Vec3::new(self.span, notch.y - 0.8 * self.notch, notch.z + 0.09);
        let (mut at, mut across, mut up, mut out) = (tip, Vec3::X, Vec3::Y, Vec3::Z);
        let (mut goes, mut inner) = (Vec3::Z, self.inner);
        for _ in 0..8 {
            let (top, low) = (tip.y + self.upper, tip.y - self.lower);
            let mid = 0.5 * (top + low);
            // (It is held to the edge of the breastbone, and goes no further in.)
            inner = self.inner.min((at.x - SIDE) / across.x);
            let i = far(at.x - inner * across.x, mid);
            let o = far(at.x + self.outer * across.x, mid);
            let (t, l) = (far(at.x, top), far(at.x, low));
            across = (o - i).normalize();
            up = (t - l).normalize();
            up = (up - across * across.dot(up)).normalize();
            out = across.cross(up);
            goes = Vec3::new(0.6 * out.x, out.y, out.z);
            goes /= goes.dot(out);
            // (A plane through its edge: what of the wall is over that is part of how far it stands out.)
            at = i + across * inner;
            at += out * (0.5 * (t + l) - at).dot(out) * 0.5;
            at += across * ((self.span - goes.x * self.deep - at.x) / across.x);
            // The tip is as far from the notch as it is along the skin, which goes down, out and forward.
            let z = at.z + goes.z * self.deep;
            let down = ((0.96 * self.notch).powi(2) - self.span.powi(2) - (z - notch.z).powi(2))
                .max(0.006)
                .sqrt();
            tip = Vec3::new(self.span, notch.y - down, z);
        }
        let (top, low) = (tip.y + self.upper, tip.y - self.lower);
        let high = 0.5 * (top - low) / up.y;
        let mid = at + up * ((0.5 * (top + low) - at.y) / up.y);
        let is = mid + up * (high * self.tip(high)) + goes * self.deep;
        Foot {
            mid,
            inner,
            across,
            up,
            out,
            goes,
            high,
            drop: is.y - tip.y,
        }
    }

    /// Where on its foot a point is (from its middle, in half widths and half heights).
    fn on(&self, foot: &Foot, q: Vec3) -> Vec2 {
        let d = q - foot.mid;
        let a = d.dot(foot.across);
        Vec2::new(
            a / if a < 0.0 { foot.inner } else { self.outer },
            d.dot(foot.up) / foot.high,
        )
    }

    /// The two of them on a trunk. `places`: it stands, or holds its arms out, and looks at +z; `near`: the points around each; `notch`: the one over its breastbone.
    pub fn held(&self, places: &[Vec3], normals: &[Vec3], near: &[Vec<u32>], notch: usize) -> Held {
        let f = Frame::shipped();
        let front: Vec<usize> = (0..places.len())
            .filter(|i| Held::may(f.mean[*i], &f.follows[*i]) && normals[*i].z > -0.35)
            .collect();
        let mut wall = places.to_vec();
        let sides = [Vec3::ONE, Vec3::new(-1.0, 1.0, 1.0)];
        let foot = |wall: &[Vec3], side: Vec3| {
            // (How far out it is, there: the mean of what is within a centimetre or two.)
            let far = |x: f32, y: f32| {
                let (mut sum, mut all) = (0.0, 1e-9);
                for i in &front {
                    let q = wall[*i] * side;
                    let w = (-Vec2::new(q.x - x, q.y - y).length_squared() / 0.000_2).exp();
                    sum += q.z * w;
                    all += w;
                }
                Vec3::new(x, y, sum / all)
            };
            self.foot(far, places[notch])
        };
        // What was there of a breast goes: the wall is as even as what is around it.
        for side in sides {
            let foot = foot(&wall, side);
            let much: Vec<(usize, f32)> = front
                .iter()
                .map(|k| (*k, self.on(&foot, wall[*k] * side).length()))
                .filter(|(_, r)| *r < 1.35)
                .map(|(k, r)| (k, 0.7 * lisse(1.35, 0.95, r)))
                .collect();
            let along = foot.out * side;
            for _ in 0..25 {
                let was = wall.clone();
                for (k, w) in &much {
                    let of = &near[*k];
                    let m =
                        of.iter().map(|j| was[*j as usize]).sum::<Vec3>() / of.len().max(1) as f32;
                    wall[*k] += along * ((m - was[*k]).dot(along) * w);
                }
            }
        }
        let feet = sides.map(|side| (side, foot(&wall, side)));
        // (Where the lowest line of its foot is on the ordinary body: what is worn is cut there.)
        let low = feet
            .iter()
            .map(|(side, foot)| {
                let low = (foot.mid - foot.up * foot.high) * *side;
                front
                    .iter()
                    .min_by(|a, b| {
                        wall[**a]
                            .distance_squared(low)
                            .total_cmp(&wall[**b].distance_squared(low))
                    })
                    .map_or(1.2, |i| f.mean[*i].y - (wall[*i].y - low.y))
            })
            .fold(f32::MAX, f32::min);
        Held {
            of: *self,
            feet,
            wall,
            low,
        }
    }
}

/// A pair of them where it is held.
#[derive(Debug, Clone)]
pub struct Held {
    pub of: Breast,
    feet: [(Vec3, Foot); 2],
    /// Each point of the body without them.
    pub wall: Vec<Vec3>,
    /// How high the fold under them is, on the ordinary body.
    pub low: f32,
}

impl Held {
    /// Whether they may move a point of the skin, by where it is on the ordinary body and what it follows.
    fn may(mean: Vec3, w: &Follows) -> bool {
        mean.x.abs() < 0.26 && (1.02..1.46).contains(&mean.y) && arm(w) < 0.6
    }
    /// How far they move a point of the wall (metres), and how much of one is under it (1: its tip).
    pub fn on(&self, q: Vec3, mean: Vec3, w: &Follows) -> (Vec3, f32) {
        let (mut by, mut much, mut all) = (Vec3::ZERO, 0.0f32, 1e-12f32);
        if !Self::may(mean, w) || mean.z < -0.09 {
            return (by, much);
        }
        let b = &self.of;
        for (side, foot) in &self.feet {
            let q = q * *side;
            let at = b.on(foot, q);
            // (Beyond its foot the ribs turn away: nothing goes after them.)
            let free = lisse(0.6, 0.2, arm(w)) * lisse(1.35, 1.0, at.length());
            let is = (q - foot.mid).dot(foot.out);
            if free <= 0.0 || is < -0.12 {
                continue;
            }
            let to = b.deep * b.sheet(at, foot.high);
            // (It leaves the chest little by little above and towards the breastbone; under it is a fold.)
            let soft = 0.0030 + 0.0052 * lisse(-0.30, 0.45, at.y);
            let rise = soft * (1.0 + ((to - is) / soft).exp()).ln() * free;
            let hangs = (rise / b.deep).powf(1.0 + 0.5 * b.fallen);
            // (Between the two, each has as much of it as it is there.)
            let part = hangs * hangs;
            by += (foot.goes * rise - Vec3::Y * (foot.drop * hangs)) * *side * part;
            all += part;
            much = much.max(hangs);
        }
        (by / all, much.min(1.0))
    }
    /// Where their tips are, and where they look.
    pub fn tips(&self) -> [(Vec3, Vec3); 2] {
        self.feet.map(|(side, foot)| {
            let b = &self.of;
            let tip = foot.mid + foot.up * (foot.high * b.tip(foot.high)) + foot.goes * b.deep;
            (
                (tip - Vec3::Y * foot.drop) * side,
                foot.goes.normalize() * side,
            )
        })
    }
    /// The same for each point of the body it was held on, from where it was.
    pub fn moves(&self) -> Vec<Vec3> {
        let f = Frame::shipped();
        self.wall
            .iter()
            .zip(f.mean.iter().zip(&f.follows))
            .map(|(q, (m, w))| self.on(*q, *m, w).0)
            .collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Nothing but its weight was put in the equation: its tip is where women have theirs, and firmer flesh has it higher.
    #[test]
    fn what_hangs_from_a_chest_has_its_tip_two_fifths_up() {
        let mut g = Genes::drawn(7, -1.0, 30.0, 0.2);
        (g.build.bust, g.build.weight) = (0.0, 0.0);
        let b = Breast::of(&g).unwrap_or_else(|| unreachable!());
        let over = |held: f32| {
            let b = Breast { held, ..b };
            100.0 * (1.0 - b.tip(0.074)) / 2.0
        };
        // (58.9 of 100 parts are over it in one study, 60 in the other; a firm one has 58, a fallen one 62.)
        assert!((59.0..62.5).contains(&over(0.0)), "{}", over(0.0));
        assert!((56.0..59.5).contains(&over(0.6)), "{}", over(0.6));
        // It is what the equation says: the sheet pulls as much as what it bears, everywhere.
        let (wide, high) = (0.5 * (b.inner + b.outer), 0.074f32);
        let [even, more] = b.bears(high);
        let u = |x: f32, y: f32| {
            let (a, c) = (x / wide, y / high);
            (1.0 - a * a - c * c) * (even - more * c)
        };
        let step = 0.002f32;
        for (x, y) in [(0.0, 0.0), (0.02, -0.03), (-0.03, 0.02), (0.01, 0.04)] {
            let bent = (u(x + step, y) + u(x - step, y) + u(x, y + step) + u(x, y - step)
                - 4.0 * u(x, y))
                / (step * step);
            let bears = (1.0 + b.held) * high - y;
            assert!(
                (bent + bears).abs() < 0.03 * high,
                "{x} {y}: {bent} {bears}"
            );
        }
    }

    #[test]
    fn men_have_none() {
        assert!(Breast::of(&Genes::drawn(7, 1.0, 30.0, 0.2)).is_none());
    }
}
