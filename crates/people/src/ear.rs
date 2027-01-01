//! An ear. The mean of a hundred ears is a shell with a rim; one ear is a set of folds that have names, and each of us has them: the rim, rolled, that dives into the bowl
//! by its root; inside it a groove; then the inner fold, which forks at the top around a three-cornered pit; the bowl, cut in two by the root of the rim; the flap that guards
//! the canal, the bump that faces it, the notch between them; the lobe. What lies inside the rim is laid out here as a map of heights over the plane of the ear, in millimetres:
//! forwards, up, and outwards. The rim itself, which rolls over, stays that of the model.

use crate::genes::{Dice, Genes, lisse};
use glam::{Vec2, Vec3};

/// The middle of the right ear on the neutral head, and its axes: forwards, up, outwards.
const MIDDLE: Vec3 = Vec3::new(-0.076, 0.009, 0.006);
fn axes() -> [Vec3; 3] {
    [
        Vec3::new(0.56, 0.0, 0.83).normalize(),
        Vec3::Y,
        Vec3::new(-0.83, 0.0, 0.56).normalize(),
    ]
}

/// The way out of the head, across an ear. `side`: −1 for the right one.
pub fn outwards(side: f32) -> Vec3 {
    let w = axes()[2];
    Vec3::new(-side * w.x, w.y, w.z)
}

/// The folds of one person's ear: the plate of cartilage they make, as heights over the plane of the ear.
#[derive(Debug, Clone)]
pub struct Folds {
    plate: Vec<f32>,
    flap: f32,
}

/// The plate is known on a grid: its first corner, its step (millimetres), and how many points it has across and up.
const FIRST: Vec2 = Vec2::new(-27.0, -26.0);
const STEP: f32 = 0.5;
const WIDE: usize = 80;
const HIGH: usize = 104;

/// A line of the ear — a crest or a valley: where it goes, and how high it is there.
type Line = Vec<Vec3>;
fn line(points: &[(f32, f32, f32)]) -> Line {
    points.iter().map(|p| Vec3::from(*p)).collect()
}

impl Folds {
    pub fn of(g: &Genes) -> Self {
        let mut d = Dice(g.seed ^ 0x0EA5);
        let mut some = |a: f32, b: f32| d.within(a, b);
        let (groove, fold, upper, lower, pit) = (
            some(0.7, 1.5),
            some(0.15, 1.0),
            some(0.7, 1.35),
            some(0.6, 1.25),
            some(0.85, 1.4),
        );
        let (root, bowl, bump, lobe) = (
            some(0.6, 1.3),
            some(0.85, 1.12),
            some(0.75, 1.7),
            some(0.3, 1.2),
        );
        let (fork, lean, waist) = (
            Vec2::new(some(-1.2, 1.2), some(-2.2, 1.8)),
            some(-1.6, 1.6),
            some(-1.0, 1.0),
        );
        // Each line, crest or valley: forwards, up, and its height. What is near the fork follows it.
        let crest = 1.7 + 2.3 * fold;
        let mut lines = [
            // The groove under the rim, down to the lobe.
            line(&[
                (0.5, 21.4, -1.6 * groove),
                (-6.0, 22.6, -1.5 * groove),
                (-13.0, 21.4, -1.6 * groove),
                (-18.6, 17.0, -1.9 * groove),
                (-21.0, 10.0, -2.1 * groove),
                (-20.8, 2.0, -2.0 * groove),
                (-18.4, -6.0, -1.2 * groove),
                (-14.6, -12.6, -0.1),
                (-9.5, -17.6, 1.2),
            ]),
            // The inner fold, from the bump to the fork; its upper arm, that melts under the rim; its lower one, that dives under the root of the rim.
            line(&[
                (-1.0, -12.4, 1.4),
                (-6.0, -11.0, 0.55 * crest + 0.6),
                (-10.8, -7.8, crest),
                (-13.8 + waist, -2.6, crest + 0.4),
                (-14.8 + waist, 3.0, crest + 0.1),
                (-13.6, 8.4, crest - 0.5),
            ]),
            line(&[
                (-13.6, 8.4, crest - 0.5),
                (-14.4 + lean, 12.6, 0.8 + 1.3 * upper),
                (-12.6 + 1.5 * lean, 16.6, 0.1 + 1.1 * upper),
                (-9.0 + 2.0 * lean, 19.8, -0.5 + 0.6 * upper),
            ]),
            line(&[
                (-13.6, 8.4, crest - 0.5),
                (-9.4, 9.8, 1.0 + 1.4 * lower),
                (-4.6, 11.0, 0.7 + 1.5 * lower),
                (0.0, 12.1, 0.6 * lower - 0.4),
                (4.0, 13.2, -2.4),
            ]),
            // The three-cornered pit between the two.
            line(&[
                (-9.6, 13.2, -0.5 * pit),
                (-5.4, 15.4, -2.5 * pit),
                (-0.8, 17.0, -3.3 * pit),
                (3.4, 18.0, -3.2 * pit),
            ]),
            // The bowl: its upper part; the root of the rim, that crosses it and dies in its floor; its lower part, down to the canal.
            line(&[
                (-9.4, 3.4, -5.0 * bowl),
                (-6.0, 5.0, -6.0 * bowl),
                (-1.8, 6.5, -6.4 * bowl),
                (3.0, 7.9, -6.2 * bowl),
            ]),
            line(&[
                (6.4, 5.2, -1.4),
                (3.0, 3.6, -0.8 - 1.6 / root),
                (-1.0, 2.2, -2.2 - 1.6 / root),
                (-4.8, 1.2, -5.6 - 0.8 / root),
                (-8.4, 0.0, -7.4 * bowl),
            ]),
            line(&[
                (-8.4, -3.4, -8.0 * bowl),
                (-4.6, -4.8, -9.8 * bowl),
                (0.0, -4.0, -11.0 * bowl),
                (4.6, -2.6, -11.6 * bowl),
            ]),
            line(&[
                (-3.0, -8.0, -7.2 * bowl),
                (1.6, -8.2, -8.4 * bowl),
                (5.4, -7.4, -8.6 * bowl),
            ]),
            // The bump that faces the flap, the notch between them, the lobe.
            line(&[
                (-0.6, -12.6, 1.4 + 0.5 * bump),
                (1.8, -12.0, 1.6 + 1.2 * bump),
                (4.0, -12.4, 1.2 + 0.6 * bump),
            ]),
            line(&[(6.2, -9.6, -5.2), (7.2, -11.8, -2.0), (8.0, -14.0, 1.2)]),
            line(&[
                (-7.0, -21.0, 1.8),
                (-1.0, -20.0, 1.9 + 1.1 * lobe),
                (5.0, -19.0, 2.1 + 1.3 * lobe),
                (9.0, -18.4, 2.4),
            ]),
            line(&[(-2.0, -25.0, 1.6), (6.0, -25.0, 2.0)]),
            // Where the rim begins, and the skin stays that of the model.
            line(&[
                (4.0, 23.6, 4.0),
                (-3.0, 25.4, 4.2),
                (-12.0, 25.2, 3.6),
                (-20.6, 20.6, 2.4),
                (-24.4, 13.0, 1.6),
                (-24.6, 3.0, 1.0),
                (-22.0, -7.0, 0.6),
                (-17.0, -14.6, 0.8),
                (-11.0, -21.0, 1.0),
            ]),
        ];
        for l in &mut lines {
            for p in l.iter_mut() {
                let near =
                    (-(p.truncate() - Vec2::new(-11.0, 10.0)).length_squared() / 110.0).exp();
                *p += ((fork * near) + Vec2::new(some(-0.35, 0.35), some(-0.35, 0.35)))
                    .extend(some(-0.2, 0.2));
            }
        }
        Self {
            plate: bent(&lines),
            flap: some(0.5, 1.4),
        }
    }

    /// The height of what lies inside the rim, at this place of the plane of the ear (millimetres).
    pub(crate) fn height(&self, p: Vec2) -> f32 {
        let q = ((p - FIRST) / STEP)
            .clamp(Vec2::ONE, Vec2::new(WIDE as f32 - 2.01, HIGH as f32 - 2.01));
        // (Between the points, a curve with no edge: each weighs by a parabola.)
        let near = (q + 0.5).floor();
        let t = q - near;
        let w = |t: f32| {
            [
                0.5 * (0.5 - t) * (0.5 - t),
                0.75 - t * t,
                0.5 * (0.5 + t) * (0.5 + t),
            ]
        };
        let (wx, wy) = (w(t.x), w(t.y));
        let (x, y) = (near.x as usize - 1, near.y as usize - 1);
        (0..3)
            .map(|j| {
                wy[j]
                    * (0..3)
                        .map(|i| {
                            wx[i]
                                * self.plate[((y + j).min(HIGH - 1)) * WIDE + (x + i).min(WIDE - 1)]
                        })
                        .sum::<f32>()
            })
            .sum()
    }
}

/// A line through these points, with no corner, as places close to each other.
fn drawn(l: &Line) -> Vec<Vec3> {
    let at = |i: isize| l[i.clamp(0, l.len() as isize - 1) as usize];
    let mut out = vec![];
    for i in 0..l.len() as isize - 1 {
        let (a, b, c, d) = (at(i - 1), at(i), at(i + 1), at(i + 2));
        let n = (b.distance(c) / (0.8 * STEP)).ceil().max(1.0) as usize;
        for k in 0..n {
            let t = k as f32 / n as f32;
            out.push(
                0.5 * (2.0 * b
                    + (c - a) * t
                    + (2.0 * a - 5.0 * b + 4.0 * c - d) * t * t
                    + (3.0 * b - a - 3.0 * c + d) * t * t * t),
            );
        }
    }
    out.push(at(isize::MAX));
    out
}

/// Cartilage is a plate: held along its crests and its valleys, it takes, in between, the shape that bends least. That shape is the solution of a linear system, which
/// conjugate gradients solve.
fn bent(lines: &[Line]) -> Vec<f32> {
    let (mut held, mut pull) = (vec![0.0f32; WIDE * HIGH], vec![0.0f32; WIDE * HIGH]);
    for l in lines {
        for p in drawn(l) {
            let q = (p.truncate() - FIRST) / STEP;
            if q.x < 0.0 || q.y < 0.0 || q.x >= WIDE as f32 - 1.0 || q.y >= HIGH as f32 - 1.0 {
                continue;
            }
            let (i, j, t) = (q.x as usize, q.y as usize, q.fract());
            for (di, dj, w) in [
                (0, 0, (1.0 - t.x) * (1.0 - t.y)),
                (1, 0, t.x * (1.0 - t.y)),
                (0, 1, (1.0 - t.x) * t.y),
                (1, 1, t.x * t.y),
            ] {
                let k = (j + dj) * WIDE + i + di;
                held[k] += 0.5 * w;
                pull[k] += 0.5 * w * p.z;
            }
        }
    }
    // What bending costs, and a little of what stretching does (it keeps a crest from overshooting).
    let force = |h: &[f32], out: &mut Vec<f32>| {
        out.clear();
        out.extend(h.iter().zip(&held).map(|(h, w)| h * w));
        for j in 0..HIGH {
            for i in 0..WIDE {
                let k = j * WIDE + i;
                if i > 0 && i + 1 < WIDE {
                    let l = h[k - 1] + h[k + 1] - 2.0 * h[k];
                    out[k - 1] += l;
                    out[k + 1] += l;
                    out[k] -= 2.0 * l;
                }
                if j > 0 && j + 1 < HIGH {
                    let l = h[k - WIDE] + h[k + WIDE] - 2.0 * h[k];
                    out[k - WIDE] += l;
                    out[k + WIDE] += l;
                    out[k] -= 2.0 * l;
                }
                if i + 1 < WIDE && j + 1 < HIGH {
                    let l = 1.414 * (h[k] + h[k + WIDE + 1] - h[k + 1] - h[k + WIDE]);
                    out[k] += 1.414 * l;
                    out[k + WIDE + 1] += 1.414 * l;
                    out[k + 1] -= 1.414 * l;
                    out[k + WIDE] -= 1.414 * l;
                }
                if i + 1 < WIDE {
                    let g = 0.03 * (h[k + 1] - h[k]);
                    out[k + 1] += g;
                    out[k] -= g;
                }
                if j + 1 < HIGH {
                    let g = 0.03 * (h[k + WIDE] - h[k]);
                    out[k + WIDE] += g;
                    out[k] -= g;
                }
            }
        }
    };
    let dot = |a: &[f32], b: &[f32]| {
        a.iter()
            .zip(b)
            .map(|(a, b)| (*a as f64) * (*b as f64))
            .sum::<f64>()
    };
    let (mut h, mut push) = (vec![0.0f32; WIDE * HIGH], vec![]);
    let mut rest = pull.clone();
    let mut way = rest.clone();
    let (start, mut now) = (dot(&rest, &rest), dot(&rest, &rest));
    for _ in 0..2500 {
        force(&way, &mut push);
        let step = (now / dot(&way, &push).max(1e-30)) as f32;
        for k in 0..h.len() {
            h[k] += step * way[k];
            rest[k] -= step * push[k];
        }
        let next = dot(&rest, &rest);
        if next < 1e-9 * start {
            break;
        }
        let keep = (next / now) as f32;
        for k in 0..way.len() {
            way[k] = rest[k] + keep * way[k];
        }
        now = next;
    }
    h
}

const INSIDE: &[(f32, f32)] = &[
    (5.0, 14.0),
    (3.6, 19.0),
    (-3.0, 23.4),
    (-11.6, 23.6),
    (-18.6, 21.0),
    (-22.6, 15.6),
    (-23.6, 8.0),
    (-22.8, -1.0),
    (-19.6, -9.0),
    (-14.0, -16.2),
    (-6.0, -21.5),
    (6.0, -23.0),
    (11.0, -16.0),
    (10.0, -4.0),
    (8.0, 6.0),
];

/// How far inside a closed line a point is (negative: outside).
fn within(p: Vec2, line: &[(f32, f32)]) -> f32 {
    let (mut near, mut inside) = (f32::MAX, false);
    for i in 0..line.len() {
        let (a, b) = (Vec2::from(line[i]), Vec2::from(line[(i + 1) % line.len()]));
        let t = ((p - a).dot(b - a) / (b - a).length_squared()).clamp(0.0, 1.0);
        near = near.min(p.distance(a.lerp(b, t)));
        if (a.y > p.y) != (b.y > p.y) && p.x < (b.x - a.x) * (p.y - a.y) / (b.y - a.y) + a.x {
            inside = !inside;
        }
    }
    if inside { near } else { -near }
}

/// How much of an ear a point of the skin is, from zero (the skull, the cheek) to one: what stands off the head there, and the front of the shell. `p`: on the neutral head;
/// `on`: on the picture of the face, for what is there.
pub fn leaf(p: Vec3, on: Option<Vec2>) -> f32 {
    leaf_with_front(p, on.map_or(0.0, front_mask))
}

// Only the originally UV-dependent component needs a source owner. The
// three-dimensional ear geometry and its analytic falloff stay unchanged.
pub(crate) fn front_mask(on: Vec2) -> f32 {
    lisse(114.0, 100.0, on.x) * lisse(326.0, 336.0, on.y) * lisse(548.0, 520.0, on.y)
}

pub(crate) fn leaf_with_front(p: Vec3, front: f32) -> f32 {
    let p = Vec3::new(-p.x.abs(), p.y, p.z);
    if p.distance_squared(MIDDLE) > 0.05 * 0.05 {
        return 0.0;
    }
    let [a, b, c] = axes();
    let d = (p - MIDDLE) * 1000.0;
    let (q, now) = (Vec2::new(d.dot(a), d.dot(b)), d.dot(c));
    // (The skull goes away behind it, and the ear does not.)
    let head = 2.0 + if q.x < 0.0 { 0.75 * q.x } else { 0.3 * q.x } - 0.8 * (-13.0 - q.y).max(0.0);
    let low = 6.0 * lisse(-12.0, -18.0, q.y);
    let round = lisse(-14.0, -9.0, within(q, INSIDE));
    let stands = lisse(1.2, 5.5, now - head) * round * lisse(7.0 + low, 1.0 + low, q.x);
    let front = front * lisse(14.0, 7.0, q.x) * round;
    stands.max(front)
}

/// How much the folds of this ear raise (or sink) the skin outwards, in metres, at this point of the neutral head — `p`, seen as on the right ear — and this place of its
/// picture (in the units of `zones`).
pub fn relief(f: &Folds, p: Vec3, on: Vec2) -> f32 {
    if on.x < 17.0 || on.x > 106.0 || !(318.0..530.0).contains(&on.y) {
        return 0.0;
    }
    let [a, b, c] = axes();
    let d = (p - MIDDLE) * 1000.0;
    let (q, now) = (Vec2::new(d.dot(a), d.dot(b)), d.dot(c));
    // Inside the rim only: past it, and on the flap, the skin rolls over, and a map of heights says nothing of it.
    let much = lisse(0.2, 2.8, within(q, INSIDE))
        * lisse(17.0, 24.0, on.x)
        * lisse(103.0, 95.0, on.x)
        * lisse(530.0, 508.0, on.y)
        * lisse(3.4, 1.8, now - f.height(q)).max(lisse(-1.0, -4.0, now));
    let mut mm = if much > 0.0 {
        (f.height(q) - now) * much
    } else {
        0.0
    };
    // (The flap that guards the canal.)
    mm += 1.1 * (f.flap - 0.6) * {
        let r = (on - Vec2::new(102.0, 446.0)) / Vec2::new(5.0, 11.0);
        (-r.length_squared()).exp()
    };
    mm * 0.001
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_ear_has_its_folds_and_no_two_are_alike() {
        let ears: Vec<Folds> = (1..5).map(|s| Folds::of(&Genes::anyone(s))).collect();
        for f in &ears {
            let at = |x: f32, y: f32| f.height(Vec2::new(x, y));
            // Seen across, from the back: the groove, the fold, the bowl.
            let along = |y: f32, a: f32, b: f32| {
                (0..60)
                    .map(move |k| at(a + (b - a) * k as f32 / 59.0, y))
                    .fold((f32::MAX, f32::MIN), |(l, h), v| (l.min(v), h.max(v)))
            };
            assert!(
                along(2.0, -17.5, -11.0).1 > along(2.0, -23.0, -18.0).0 + 1.5,
                "the inner fold stands over the groove"
            );
            assert!(
                at(-2.0, 16.6)
                    < (0..12)
                        .map(|k| at(-3.0, 9.0 + 0.4 * k as f32))
                        .fold(f32::MIN, f32::max)
                        - 2.0,
                "a pit over the lower arm of the fork"
            );
            assert!(
                at(-4.0, -4.0) < -7.0 && at(-1.0, 2.6) > at(-4.0, -4.0) + 2.0,
                "a bowl, and the root that crosses it"
            );
            // Nowhere a cliff that the points of the skin could not follow.
            for i in 0..60 {
                for j in 0..80 {
                    let (x, y) = (-24.0 + i as f32 * 0.5, -20.0 + j as f32 * 0.5);
                    assert!(
                        (at(x + 0.25, y) - at(x, y)).abs() < 1.2,
                        "a cliff at {x}, {y}"
                    );
                }
            }
        }
        assert!((0..40).any(|k| {
            let p = Vec2::new(-20.0 + 0.5 * k as f32, 6.0);
            (ears[0].height(p) - ears[1].height(p)).abs() > 0.6
        }));
        assert_eq!(relief(&ears[0], Vec3::ZERO, Vec2::new(300.0, 400.0)), 0.0);
    }
}
