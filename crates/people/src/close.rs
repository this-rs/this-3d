//! What is worn against the skin: it has no pattern and does not hang. A knitted cloth under tension takes the least area there is over what it covers: it bridges a hollow, and lies on
//! all that stands out. It is found as such: each point goes to the mean of its neighbours, and is never let under the skin.

use crate::frame::Follows;
use crate::genes::lisse;
use crate::person::Mesh;
use crate::rays::each;
use glam::{Vec2, Vec3};
use std::collections::HashMap;

#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Piece {
    Briefs { man: bool },
    Top,
}

/// How thick the cloth is, and its hem (metres); how wide the hem is.
const THICK: f32 = 0.0009;
const HEM: f32 = 0.0011;
const BAND: f32 = 0.022;

impl Piece {
    /// How far inside its edge a place of the ordinary body is (metres, about; under 0: outside it).
    fn inside(self, q: Vec3) -> f32 {
        let x = q.x.abs();
        match self {
            Self::Briefs { man } => {
                let waist = if man { 0.990 } else { 0.972 } - 0.012 * lisse(-0.05, 0.08, q.z) - q.y;
                let leg = if man {
                    q.y - 0.775
                } else {
                    // (High on the hip, and lower behind than in front.)
                    let front = 0.842 + 0.62 * (x - 0.03).max(0.0);
                    let back = 0.822 + 0.42 * (x - 0.03).max(0.0);
                    (q.y - (back + (front - back) * lisse(-0.05, 0.05, q.z))) * 0.82
                };
                waist.min(leg)
            }
            Self::Top => {
                let under = q.y - 1.198;
                // (Two straps over the shoulders, as wide everywhere; under them, it widens to the sides.)
                // (On the shoulder, further out than where a body becomes its head.)
                let arm = 0.121 + 0.091 * lisse(1.345, 1.262, q.y) - x;
                let deep = if q.z > -0.02 { 1.322 } else { 1.352 };
                let neck = (x - 0.081 * lisse(deep - 0.01, 1.425, q.y)).max(deep - q.y);
                under.min(arm).min(neck)
            }
        }
    }
}

/// Which point stands for each: the first at the same place.
pub fn weld(key: &[Vec3]) -> Vec<u32> {
    let mut at: HashMap<[i32; 3], u32> = HashMap::with_capacity(key.len());
    key.iter()
        .enumerate()
        .map(|(i, q)| {
            *at.entry((*q * 1e6).round().as_ivec3().to_array())
                .or_insert(i as u32)
        })
        .collect()
}

/// Puts it on a skin, and takes away the skin that it hides. `mean`: where each point of the skin is on the ordinary body.
pub fn put(
    piece: Piece,
    skin: &mut Mesh,
    follows: &[Follows],
    mean: &[Vec3],
    colour: Vec3,
    seen: impl Fn(&Follows, Vec3, Vec3, usize) -> f32 + Sync,
) -> (Mesh, Vec<Follows>) {
    let one = weld(mean);
    let far: Vec<f32> = each(mean.len(), |i| piece.inside(mean[i]));
    // The part of the skin that it covers, cut along its edge.
    let mut out = Mesh::default();
    let (mut who, mut edge) = (Vec::new(), Vec::new());
    let mut ranks: HashMap<(u32, u32), u32> = HashMap::new();
    let mut point = |a: u32, b: u32, out: &mut Mesh| {
        // (`a` is inside; the same point when `b` is.)
        let (a, b) = (one[a as usize], one[b as usize]);
        *ranks.entry((a, b)).or_insert_with(|| {
            let (i, j) = (a as usize, b as usize);
            let t = if a == b {
                0.0
            } else {
                far[i] / (far[i] - far[j])
            };
            out.places.push(skin.places[i].lerp(skin.places[j], t));
            out.normals
                .push(skin.normals[i].lerp(skin.normals[j], t).normalize());
            edge.push(if a == b { far[i] } else { 0.0 });
            who.push(Follows::between([(&follows[i], 1.0 - t), (&follows[j], t)]));
            // (Its threads: around, and up.)
            let q = mean[i].lerp(mean[j], t);
            // (Cut smaller than who wears it: it is worn drawn out. The same on both sides, from the middle of the front.)
            out.uv
                .push(Vec2::new(q.z.atan2(q.x.abs()) * 0.135, q.y * 0.96));
            who.len() as u32 - 1
        })
    };
    let mut left = Vec::with_capacity(skin.indices.len());
    for t in skin.indices.chunks_exact(3) {
        let t = [t[0], t[1], t[2]];
        let d = t.map(|i| far[i as usize]);
        if !d.iter().all(|d| *d > 0.016) {
            left.extend(t);
        }
        let kept = d.iter().filter(|d| **d > 0.0).count();
        if kept == 0 {
            continue;
        }
        // Turned so that what is alone comes first.
        let k = match kept {
            1 => (0..3).find(|k| d[*k] > 0.0).unwrap_or(0),
            2 => (0..3).find(|k| d[*k] <= 0.0).unwrap_or(0),
            _ => 0,
        };
        let [a, b, c] = [t[k], t[(k + 1) % 3], t[(k + 2) % 3]];
        let mut p = |a: u32, b: u32| point(a, b, &mut out);
        let f = match kept {
            3 => vec![[p(a, a), p(b, b), p(c, c)]],
            1 => vec![[p(a, a), p(a, b), p(a, c)]],
            _ => {
                let (x, y) = (p(b, a), p(c, a));
                let (b, c) = (p(b, b), p(c, c));
                vec![[x, b, c], [x, c, y]]
            }
        };
        out.indices.extend(f.iter().flatten());
    }
    skin.indices = left;

    // Drawn tight over the skin.
    let mut around: Vec<Vec<u32>> = vec![Vec::new(); out.places.len()];
    for t in out.indices.chunks_exact(3) {
        for k in 0..3 {
            around[t[k] as usize].extend([t[(k + 1) % 3], t[(k + 2) % 3]]);
        }
    }
    for a in &mut around {
        a.sort_unstable();
        a.dedup();
    }
    // (Its edge is one line, not the steps of the triangles that it was cut through.)
    let mut sides: HashMap<(u32, u32), i32> = HashMap::new();
    for t in out.indices.chunks_exact(3) {
        for k in 0..3 {
            let (a, b) = (t[k], t[(k + 1) % 3]);
            *sides.entry((a.min(b), a.max(b))).or_default() += 1;
        }
    }
    let mut next: HashMap<u32, Vec<u32>> = HashMap::new();
    for ((a, b), _) in sides.iter().filter(|(_, n)| **n == 1) {
        next.entry(*a).or_default().push(*b);
        next.entry(*b).or_default().push(*a);
    }
    // (What is near it slides with it, on the skin.)
    let near: Vec<usize> = (0..edge.len()).filter(|i| edge[*i] < 0.03).collect();
    let mut around: Vec<Vec<u32>> = vec![Vec::new(); out.places.len()];
    for t in out.indices.chunks_exact(3) {
        for k in 0..3 {
            around[t[k] as usize].extend([t[(k + 1) % 3], t[(k + 2) % 3]]);
        }
    }
    for a in &mut around {
        a.sort_unstable();
        a.dedup();
    }
    for i in &near {
        if let Some(n) = next.get(&(*i as u32)) {
            around[*i] = n.clone();
        }
    }
    let (low, high) = near.iter().fold((Vec3::MAX, Vec3::MIN), |(a, b), i| {
        (a.min(out.places[*i]), b.max(out.places[*i]))
    });
    let skins: Vec<usize> = (0..skin.places.len())
        .filter(|i| {
            one[*i] as usize == *i
                && far[*i] > -0.03
                && far[*i] < 0.05
                && skin.places[*i].cmpge(low - 0.02).all()
                && skin.places[*i].cmple(high + 0.02).all()
        })
        .collect();
    for turn in 1..=90 {
        let was = out.places.clone();
        for i in &near {
            let a = &around[*i];
            let mean = a.iter().map(|j| was[*j as usize]).sum::<Vec3>() / a.len().max(1) as f32;
            let d = mean - was[*i];
            out.places[*i] = was[*i] + (d - out.normals[*i] * d.dot(out.normals[*i])) * 0.5;
        }
        if turn % 10 == 0 {
            let on = each(near.len(), |k| {
                let q = out.places[near[k]];
                let mut best = [(f32::MAX, 0usize); 3];
                for i in &skins {
                    let d = skin.places[*i].distance_squared(q);
                    if d < best[2].0 {
                        best[2] = (d, *i);
                        best.sort_by(|a, b| a.0.total_cmp(&b.0));
                    }
                }
                let (mut sum, mut off, mut n) = (0.0, 0.0, Vec3::ZERO);
                for (d, i) in best {
                    let much = 1.0 / (d + 1e-7);
                    sum += much;
                    off += (q - skin.places[i]).dot(skin.normals[i]) * much;
                    n += skin.normals[i] * much;
                }
                let n = n.normalize_or(Vec3::Y);
                (q - n * (off / sum), n)
            });
            for (i, (q, n)) in near.iter().zip(on) {
                (out.places[*i], out.normals[*i]) = (q, n);
            }
        }
    }
    let on = out.places.clone();
    let up = out.normals.clone();
    // (Its hem is folded and sewn: twice as thick, and drawn tighter.)
    let least: Vec<f32> = edge
        .iter()
        .map(|d| {
            THICK * lisse(-0.0005, 0.0012, *d)
                + HEM * lisse(0.0, 0.002, *d) * lisse(BAND + 0.001, BAND - 0.001, *d)
        })
        .collect();
    let mut high = least.clone();
    for _ in 0..160 {
        let was: Vec<Vec3> = each(on.len(), |i| on[i] + up[i] * high[i]);
        high = each(on.len(), |i| {
            if edge[i] <= 0.0 {
                return least[i];
            }
            let mean = around[i].iter().map(|j| was[*j as usize]).sum::<Vec3>()
                / around[i].len().max(1) as f32;
            (mean - on[i]).dot(up[i]).clamp(least[i], 0.03)
        });
    }
    out.places = each(on.len(), |i| on[i] + up[i] * high[i]);
    let mut n = vec![Vec3::ZERO; on.len()];
    for t in out.indices.chunks_exact(3) {
        let [a, b, c] = [t[0], t[1], t[2]].map(|i| out.places[i as usize]);
        for i in t {
            n[*i as usize] += (b - a).cross(c - a);
        }
    }
    out.normals = n.into_iter().map(|n| n.normalize_or(Vec3::Y)).collect();
    // (The stitches of the hem, and what each point sees.)
    out.colours = each(on.len(), |i| {
        let v = seen(
            &who[i],
            out.places[i] + out.normals[i] * 0.002,
            out.normals[i],
            i,
        );
        let c = colour * if edge[i] < BAND { 0.88 } else { 1.0 };
        [c.x, c.y, c.z, 1.02 + 0.95 * v.clamp(0.0, 1.0)]
    });
    (out, who)
}
