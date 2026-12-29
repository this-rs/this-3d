//! Locks that are never undone. A head is parted into sections, as many as have room, which is a question for the solver (`this_3d_surface::strew`); all that grows in one winds into a single
//! rope, as thick as the hair that is in it says. The ropes hang together: each keeps its length, bends no shorter than it is thick, lies on the head and on the shoulders, and none goes
//! through another.

use crate::genes::{Dice, Genes, lisse};
use crate::locks::Around;
use glam::{IVec3, Vec3};
use std::collections::HashMap;
use this_3d_surface::strew;

/// How far apart two points of a rope are (metres).
const STEP: f32 = 0.008;
/// How much of a rope is hair: the rest is air.
const FULL: f32 = 0.16;

/// One rope: where it leaves the head, its points, a step apart, and how thick it is (its radius, metres).
#[derive(Debug, Clone)]
pub struct Rope {
    pub root: Vec3,
    pub points: Vec<Vec3>,
    pub thick: f32,
}

/// Where a rope can be: a place of the scalp.
pub struct Seat {
    pub place: Vec3,
    pub normal: Vec3,
    /// On the neutral head, in centimetres.
    pub neutral: Vec3,
    /// How much grows there (0 to 1), and how long (metres).
    pub thick: f32,
    pub length: f32,
}

/// The ropes of a head, and where they came to rest.
pub fn hang(g: &Genes, seats: &[Seat], around: &Around) -> Vec<Rope> {
    let mut d = Dice(g.seed ^ 0x10C6);
    // (From many thin ones to fewer thick ones; closer to one another at the edge, where they are parted finer.)
    let wide = d.within(0.019, 0.027);
    let places: Vec<Vec3> = seats.iter().map(|s| s.place).collect();
    let worth: Vec<f32> = seats
        .iter()
        .map(|s| if s.thick > 0.45 { s.thick } else { 0.0 })
        .collect();
    let room: Vec<f32> = seats
        .iter()
        .map(|s| wide * (0.78 + 0.22 * s.thick))
        .collect();
    let taken = strew(&places, &worth, &room, g.seed).map_or(Vec::new(), |s| s.taken);
    let mut ropes: Vec<Rope> = taken
        .iter()
        .map(|i| {
            let s = &seats[*i];
            // (What two hundred hairs to the square centimetre make of so much of a head, wound.)
            let hairs = 2.0e6 * room[*i] * room[*i] * 0.87 * s.thick;
            let thick = (hairs * 35e-6f32.powi(2) / FULL).sqrt() * d.within(0.88, 1.15);
            let n = ((s.length * d.within(0.86, 1.06)) / STEP).round().max(3.0) as usize;
            Rope {
                root: s.place,
                points: (0..=n)
                    .map(|k| s.place + s.normal * (STEP * k as f32 * 0.6) + Vec3::Y * 0.0)
                    .collect(),
                thick,
            }
        })
        .collect();
    let out: Vec<(Vec3, Vec3)> = taken
        .iter()
        .map(|i| (seats[*i].normal, seats[*i].neutral))
        .collect();
    settle(&mut ropes, &out, around);
    ropes
}

/// Lets them fall until they rest.
fn settle(ropes: &mut [Rope], out: &[(Vec3, Vec3)], around: &Around) {
    const TURNS: usize = 420;
    let mut was: Vec<Vec<Vec3>> = ropes.iter().map(|r| r.points.clone()).collect();
    for turn in 0..TURNS {
        let last = turn + 60 >= TURNS;
        // Its weight, and what is left of how it was moving.
        if !last {
            for ((r, was), (_, q)) in ropes.iter_mut().zip(&mut was).zip(out) {
                for k in 2..r.points.len() {
                    let p = r.points[k];
                    let goes = (p - was[k]) * 0.90;
                    let c = p * 100.0;
                    // (Nobody lets them hang over their eyes: they go to the side they come from.)
                    let face =
                        lisse(6.5, 9.0, c.z) * lisse(6.8, 4.5, c.x.abs()) * lisse(-10.0, -7.0, c.y);
                    let side = if q.x.abs() > 0.4 { q.x.signum() } else { 1.0 };
                    let push = Vec3::new(side, 0.0, -0.55) * (face * 0.000_9)
                        + Vec3::NEG_Z * (0.000_10 * lisse(0.0, 6.0, c.z));
                    was[k] = p;
                    r.points[k] = p + goes.clamp_length_max(0.004) + Vec3::NEG_Y * 0.000_30 + push;
                }
            }
        }
        for _ in 0..if last { 2 } else { 4 } {
            // Off one another: who is in each cell, then each with those of the cells around.
            let cell = 2.2 * ropes.iter().map(|r| r.thick).fold(0.001, f32::max);
            let mut near: HashMap<IVec3, Vec<(u32, u32)>> = HashMap::new();
            for (i, r) in ropes.iter().enumerate() {
                for (k, p) in r.points.iter().enumerate() {
                    near.entry((*p / cell).floor().as_ivec3())
                        .or_default()
                        .push((i as u32, k as u32));
                }
            }
            let mut moves: Vec<(u32, u32, Vec3)> = Vec::new();
            for (i, r) in ropes.iter().enumerate() {
                for (k, p) in r.points.iter().enumerate().skip(1) {
                    let c = (*p / cell).floor().as_ivec3();
                    let mut by = Vec3::ZERO;
                    for n in 0..27 {
                        let c = c + IVec3::new(n % 3 - 1, n / 3 % 3 - 1, n / 9 - 1);
                        for (j, m) in near.get(&c).into_iter().flatten() {
                            if *j as usize == i {
                                continue;
                            }
                            let o = &ropes[*j as usize];
                            // (To the nearest place of the stretch that begins there, not to its end.)
                            let a = o.points[*m as usize];
                            let b = o.points.get(*m as usize + 1).copied().unwrap_or(a);
                            let t = ((*p - a).dot(b - a) / (b - a).length_squared().max(1e-12))
                                .clamp(0.0, 1.0);
                            let away = *p - a.lerp(b, t);
                            let (far, room) = (away.length(), r.thick + o.thick);
                            if far < room {
                                let way = away.normalize_or(if i < *j as usize {
                                    Vec3::X
                                } else {
                                    Vec3::NEG_X
                                });
                                by += way * ((room - far) * 0.28);
                            }
                        }
                    }
                    if by != Vec3::ZERO {
                        moves.push((i as u32, k as u32, by.clamp_length_max(0.003)));
                    }
                }
            }
            for (i, k, by) in moves {
                ropes[i as usize].points[k as usize] += by;
            }
            for (r, (normal, _)) in ropes.iter_mut().zip(out) {
                let n = r.points.len();
                // It leaves the head standing.
                r.points[0] = r.root;
                r.points[1] = r.root + *normal * STEP;
                // It bends no shorter than it is thick,
                for k in 1..n - 1 {
                    let mid = (r.points[k - 1] + r.points[k + 1]) * 0.5;
                    let bend = mid - r.points[k];
                    let most = STEP * STEP / (2.0 * 2.6 * r.thick);
                    let over = bend.length() - most;
                    if over > 0.0 && k > 1 {
                        r.points[k] += bend.normalize_or_zero() * over * 0.7;
                    }
                }
                // keeps its length,
                for k in 1..n {
                    let (a, b) = (r.points[k - 1], r.points[k]);
                    let way = (b - a).normalize_or(Vec3::NEG_Y);
                    let lacks = STEP - a.distance(b);
                    if k <= 2 {
                        r.points[k] = b + way * lacks;
                    } else {
                        r.points[k] = b + way * (lacks * 0.6);
                        r.points[k - 1] = a - way * (lacks * 0.4);
                    }
                }
                // and lies on the skin.
                for k in 2..n {
                    let p = r.points[k];
                    let lacks = r.thick * 0.95 + 0.000_5 - around.read(p);
                    if lacks > 0.0 {
                        r.points[k] = p + around.slope(p) * lacks;
                    }
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A ball for a head, on a post for a neck: its points and which way they look.
    fn head() -> (Vec<Vec3>, Vec<Vec3>) {
        let (mut p, mut n) = (Vec::new(), Vec::new());
        for i in 0..90 {
            for j in 0..180 {
                let (a, b) = (
                    i as f32 / 89.0 * std::f32::consts::PI,
                    j as f32 / 180.0 * std::f32::consts::TAU,
                );
                let v = Vec3::new(a.sin() * b.cos(), a.cos(), a.sin() * b.sin());
                p.push(Vec3::new(0.0, 0.05, -0.01) + v * 0.095);
                n.push(v);
            }
        }
        for i in 0..60 {
            for j in 0..80 {
                let b = j as f32 / 80.0 * std::f32::consts::TAU;
                let v = Vec3::new(b.cos(), 0.0, b.sin());
                p.push(Vec3::new(0.0, -0.03 - 0.0035 * i as f32, -0.01) + v * 0.058);
                n.push(v);
            }
        }
        (p, n)
    }

    #[test]
    fn ropes_hang_and_none_goes_through_another_or_the_head() {
        let (p, n) = head();
        let around = Around::new(&p, &n, &vec![true; p.len()]);
        let seats: Vec<Seat> = (0..p.len())
            .step_by(3)
            .filter(|i| p[*i].y > 0.075 || p[*i].z < 0.0 && p[*i].y > 0.02)
            .map(|i| Seat {
                place: p[i],
                normal: n[i],
                neutral: p[i] * 100.0,
                thick: 1.0,
                length: 0.22,
            })
            .collect();
        let ropes = hang(&Genes::drawn(3, 1.0, 30.0, 0.9), &seats, &around);
        assert!((45..160).contains(&ropes.len()), "{} ropes", ropes.len());
        for (i, r) in ropes.iter().enumerate() {
            assert!((0.002..0.009).contains(&r.thick), "{} thick", r.thick);
            let long: f32 = r.points.windows(2).map(|w| w[0].distance(w[1])).sum();
            assert!(
                (long / (STEP * (r.points.len() - 1) as f32) - 1.0).abs() < 0.10,
                "{long}"
            );
            assert!(r.points.last().unwrap().y < r.root.y, "rope {i} stands");
            for q in &r.points[2..] {
                assert!(
                    around.read(*q) > 0.6 * r.thick,
                    "rope {i} is in the head: {}",
                    around.read(*q)
                );
            }
            // (Past where they leave the head.)
            let mut near = f32::MAX;
            for o in &ropes[..i] {
                for a in &r.points[2..] {
                    for w in o.points[2..].windows(2) {
                        let t = ((*a - w[0]).dot(w[1] - w[0]) / w[0].distance_squared(w[1]))
                            .clamp(0.0, 1.0);
                        near = near.min(a.distance(w[0].lerp(w[1], t)) / (r.thick + o.thick));
                    }
                }
            }
            assert!(near > 0.72, "rope {i} goes through another: {near}");
        }
    }
}
