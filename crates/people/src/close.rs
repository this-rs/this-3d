//! What is worn against the skin: it has no pattern and does not hang. A knitted cloth under tension takes the least area there is over what it covers: it bridges a hollow, and lies on
//! all that stands out. It is found as such: each point goes to the mean of its neighbours, and is never let under the skin.

use crate::frame::Follows;
use crate::genes::lisse;
use crate::noise::cloud;
use crate::person::Mesh;
use crate::rays::each;
use crate::skin::{Flat, Maps, Texel, pictures};
use glam::{FloatExt, Vec2, Vec3};
use std::collections::HashMap;

#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Piece {
    Briefs {
        man: bool,
    },
    /// A brassiere for sport: two broad straps, a scooped neck, and a band that holds. (How high its lower edge is on the ordinary body.)
    Top {
        under: f32,
    },
    /// The same down to the hips: a tank top.
    Tank,
    /// From a high waist to the ankle; or to over the knee.
    Leggings,
    Cyclers,
}

/// The names a sheet knows them by.
pub const NAMES: [&str; 5] = [
    "briefs",
    "sports top",
    "tank top",
    "leggings",
    "cycling shorts",
];

/// How thick the cloth is, and its hem (metres).
const THICK: f32 = 0.0011;
const HEM: f32 = 0.0011;

/// How far to the left of a line a point is, going along it (to its right: under 0). The line goes on straight past its ends.
fn left_of(line: &[Vec2], p: Vec2) -> f32 {
    let (mut best, mut far) = (f32::MAX, 0.0);
    let last = line.len() - 2;
    for (k, w) in line.windows(2).enumerate() {
        let e = w[1] - w[0];
        let t = (p - w[0]).dot(e) / e.length_squared();
        let t = t.clamp(
            if k == 0 { f32::MIN } else { 0.0 },
            if k == last { f32::MAX } else { 1.0 },
        );
        let d = p - w[0] - e * t;
        if d.length() < best {
            best = d.length();
            far = e.perp_dot(d).signum() * best;
        }
    }
    far
}
/// A line drawn with few points, made round (Catmull and Rom).
fn round(knots: &[[f32; 2]]) -> Vec<Vec2> {
    let at = |k: isize| Vec2::from(knots[k.clamp(0, knots.len() as isize - 1) as usize]);
    (0..knots.len() as isize - 1)
        .flat_map(|k| {
            let [a, b, c, d] = [at(k - 1), at(k), at(k + 1), at(k + 2)];
            (0..8).map(move |s| {
                let t = s as f32 / 8.0;
                0.5 * (2.0 * b
                    + (c - a) * t
                    + (2.0 * a - 5.0 * b + 4.0 * c - d) * t * t
                    + (3.0 * b - a - 3.0 * c + d) * t * t * t)
            })
        })
        .chain([at(knots.len() as isize - 1)])
        .collect()
}
/// The three lines that a top is cut along, on the ordinary body, arms out, from the shoulder down (aside, up): its neck in front, behind, and around an arm.
fn lines() -> &'static [Vec<Vec2>; 3] {
    static ONCE: std::sync::OnceLock<[Vec<Vec2>; 3]> = std::sync::OnceLock::new();
    ONCE.get_or_init(|| {
        [
            round(&[
                [0.083, 1.56],
                [0.083, 1.46],
                [0.081, 1.405],
                [0.074, 1.362],
                [0.055, 1.330],
                [0.028, 1.316],
                [0.0, 1.313],
                [-0.03, 1.313],
            ]),
            round(&[
                [0.083, 1.56],
                [0.083, 1.47],
                [0.079, 1.425],
                [0.066, 1.392],
                [0.040, 1.374],
                [0.0, 1.368],
                [-0.03, 1.368],
            ]),
            round(&[
                [0.126, 1.56],
                [0.126, 1.45],
                [0.129, 1.395],
                [0.137, 1.345],
                [0.152, 1.306],
                [0.172, 1.286],
                [0.200, 1.280],
                [0.30, 1.280],
            ]),
        ]
    })
}

impl Piece {
    /// How far inside its edge a place of the ordinary body is (metres, about; under 0: outside it); how far from the edge that is held by a band; how far from a seam.
    fn told(self, q: Vec3) -> [f32; 3] {
        let x = q.x.abs();
        // (Two halves are sewn at the sides, and at the inside of a leg.)
        let side = |z: f32| (q.z - z).abs();
        let leg_side = (q.z - middle(q.y).y).abs();
        let waist = |y: f32| y - 0.012 * lisse(-0.05, 0.08, q.z) - q.y;
        match self {
            Self::Briefs { man } => {
                let top = waist(if man { 0.990 } else { 0.972 });
                let leg = if man {
                    q.y - 0.775
                } else {
                    // (High on the hip, and lower behind than in front.)
                    let front = 0.829 + 0.66 * (x - 0.03).max(0.0);
                    let back = 0.812 + 0.46 * (x - 0.03).max(0.0);
                    (q.y - (back + (front - back) * lisse(-0.05, 0.05, q.z))) * 0.82
                };
                [top.min(leg).min(0.30 - x), top, leg_side]
            }
            Self::Leggings | Self::Cyclers => {
                // (Over the navel.)
                let top = waist(1.098);
                let leg = q.y - if self == Self::Leggings { 0.098 } else { 0.590 };
                // (A hand hangs lower than a hip, and is no part of it.)
                [top.min(leg).min(0.30 - x), top, leg_side]
            }
            Self::Top { .. } | Self::Tank => {
                let under = q.y
                    - if let Self::Top { under } = self {
                        under
                    } else {
                        0.930
                    };
                let [front, back, arm] = lines();
                let p = Vec2::new(x, q.y);
                let behind = lisse(0.000, -0.045, q.z);
                let neck = left_of(front, p) + (left_of(back, p) - left_of(front, p)) * behind;
                // (What is over an arm is no part of a trunk.)
                let arm = (-left_of(arm, p)).min(0.205 - x);
                let edge = under.min(arm).min(neck);
                let band = if self == Self::Tank { f32::MAX } else { under };
                [edge, band, side(-0.012)]
            }
        }
    }
    fn inside(self, q: Vec3) -> f32 {
        self.told(q)[0]
    }
    /// How wide its band is: a knit of its own, ribbed, that holds the rest.
    fn band(self) -> f32 {
        match self {
            Self::Top { .. } => 0.030,
            Self::Leggings | Self::Cyclers => 0.085,
            Self::Briefs { .. } => 0.028,
            Self::Tank => 0.0,
        }
    }
    /// How wide what goes around its other edges is.
    fn trim(self) -> f32 {
        match self {
            Self::Top { .. } | Self::Tank => 0.0095,
            _ => 0.012,
        }
    }
    pub fn name(self) -> &'static str {
        match self {
            Self::Briefs { .. } => NAMES[0],
            Self::Top { .. } => NAMES[1],
            Self::Tank => NAMES[2],
            Self::Leggings => NAMES[3],
            Self::Cyclers => NAMES[4],
        }
    }
}

/// A number told at each point of a skin, evened out along it: `rounds` times, each point goes to the mean of those around it, by the angles that look at each side (so that what goes straight stays
/// where it is, however the skin is cut into triangles).
fn eased(mut told: Vec<f32>, skin: &Mesh, one: &[u32], rounds: usize) -> Vec<f32> {
    let mut sides: HashMap<(u32, u32), f32> = HashMap::new();
    for t in skin.indices.as_chunks::<3>().0.iter() {
        for k in 0..3 {
            let [a, b, c] = [t[k], t[(k + 1) % 3], t[(k + 2) % 3]];
            let [p, q, r] = [a, b, c].map(|i| skin.places[i as usize]);
            let (u, v) = (p - r, q - r);
            let w = u.dot(v) / u.cross(v).length().max(1e-9);
            let (a, b) = (one[a as usize], one[b as usize]);
            *sides.entry((a.min(b), a.max(b))).or_default() += w;
        }
    }
    let mut around: Vec<Vec<(u32, f32)>> = vec![Vec::new(); told.len()];
    for ((a, b), w) in sides {
        let w = w.clamp(0.02, 6.0);
        around[a as usize].push((b, w));
        around[b as usize].push((a, w));
    }
    for a in &mut around {
        a.sort_unstable_by_key(|(i, _)| *i);
    }
    for _ in 0..rounds {
        told = each(told.len(), |i| {
            let (sum, of) = around[i].iter().fold((0.0, 0.0), |(s, o), (j, w)| {
                (s + told[*j as usize] * w, o + w)
            });
            if of > 0.0 && told[i].abs() < 0.06 {
                told[i].lerp(sum / of, 0.7)
            } else {
                told[i]
            }
        });
    }
    (0..told.len()).map(|i| told[one[i] as usize]).collect()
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

/// What a close garment is put on: a skin whose points are at `mean` on the ordinary body, how soft it is (metres of fat), what already covers it, and the picture its cloth is to have.
pub struct On<'a> {
    pub skin: &'a Mesh,
    pub follows: &'a [Follows],
    pub mean: &'a [Vec3],
    pub fat: f32,
    /// Another garment that is worn under this one.
    pub over: Option<Piece>,
    /// How wide its picture is (pixels), and what sets its small differences apart.
    pub side: usize,
    pub seed: u32,
}
/// One that is worn: its cloth, what each of its points follows, its pictures; which triangles of the skin it hides, and how far it moves each point of it: an elastic sinks into what is
/// soft, that comes up beside it.
pub struct Put {
    pub mesh: Mesh,
    pub follows: Vec<Follows>,
    pub maps: Maps,
    pub hides: Vec<bool>,
    pub press: Vec<f32>,
    /// How far inside its edge each point of the skin is.
    pub far: Vec<f32>,
    pub fitted: crate::close_fit::Record,
}

/// The middle of a leg of the ordinary body, at a height: how far aside, and how far forward. (It goes out as it goes down, and back from the knee.)
fn middle(y: f32) -> Vec2 {
    Vec2::new(
        0.095 + 0.1 * (0.86 - y).max(0.0),
        -0.012 - 0.054 * lisse(0.72, 0.36, y),
    )
}
/// Which piece of its pattern a place is on: of which leg, and whether it is behind.
fn panel(piece: Piece, q: Vec3) -> usize {
    if matches!(piece, Piece::Top { .. } | Piece::Tank) {
        usize::from(q.z < -0.012)
    } else {
        usize::from(q.z < middle(q.y).y) + 2 * usize::from(q.x < 0.0)
    }
}
/// Where a place is on that piece, laid flat (metres, around and up).
fn laid(piece: Piece, of: usize, q: Vec3) -> Vec2 {
    let fore = if of % 2 == 1 { -1.0 } else { 1.0 };
    let (x, z, r) = if matches!(piece, Piece::Top { .. } | Piece::Tank) {
        (q.x, q.z + 0.012, 0.150)
    } else {
        let m = middle(q.y);
        let side = if of >= 2 { -1.0 } else { 1.0 };
        (q.x * side - m.x, q.z - m.y, 0.085)
    };
    Vec2::new(x.atan2(fore * z) * r, q.y)
}

pub(crate) fn smooth_up(normals: &[Vec3], around: &[Vec<u32>]) -> Vec<Vec3> {
    let mut up = normals.to_vec();
    for _ in 0..24 {
        up = each(up.len(), |i| {
            around[i]
                .iter()
                .fold(up[i], |n, j| n + up[*j as usize])
                .normalize_or(up[i])
        });
    }
    up
}

/// The exact native static height constraint, used by close::put and its retained replay.
pub(crate) fn heights(
    on: &[Vec3],
    up: &[Vec3],
    edge: &[f32],
    least: &[f32],
    most: &[f32],
    around: &[Vec<u32>],
) -> Vec<f32> {
    let mut high = least.to_vec();
    for _ in 0..160 {
        let was: Vec<Vec3> = each(on.len(), |i| on[i] + up[i] * high[i]);
        high = each(on.len(), |i| {
            if edge[i] <= 0.0 {
                return least[i];
            }
            let mean = around[i].iter().map(|j| was[*j as usize]).sum::<Vec3>()
                / around[i].len().max(1) as f32;
            (mean - on[i]).dot(up[i]).clamp(least[i], most[i])
        });
    }
    high
}

/// The exact close::put edge projection. Keep the final native query/ranks, not an invented skin anchor.
pub(crate) fn project_skin(
    q: Vec3,
    skins: &[usize],
    positions: &[Vec3],
    normals: &[Vec3],
) -> (Vec3, Vec3, [(f32, usize); 3]) {
    let mut best = [(f32::MAX, 0usize); 3];
    for i in skins {
        let d = positions[*i].distance_squared(q);
        if d < best[2].0 {
            best[2] = (d, *i);
            best.sort_by(|a, b| a.0.total_cmp(&b.0));
        }
    }
    let (mut sum, mut off, mut n) = (0.0, 0.0, Vec3::ZERO);
    for (d, i) in best {
        let much = 1.0 / (d + 1e-7);
        sum += much;
        off += (q - positions[i]).dot(normals[i]) * much;
        n += normals[i] * much;
    }
    let n = n.normalize_or(Vec3::Y);
    (q - n * (off / sum), n, best)
}

/// Same candidate selection on the given skin, in native source-rank order.
pub(crate) fn skin_candidates(
    near: &[usize],
    pos: &[Vec3],
    support: &[Vec3],
    one: &[u32],
    far: &[f32],
) -> Vec<usize> {
    let (low, high) = near.iter().fold((Vec3::MAX, Vec3::MIN), |(a, b), i| {
        (a.min(pos[*i]), b.max(pos[*i]))
    });
    (0..support.len())
        .filter(|i| {
            one[*i] as usize == *i
                && far[*i] > -0.03
                && far[*i] < 0.05
                && support[*i].cmpge(low - 0.02).all()
                && support[*i].cmple(high + 0.02).all()
        })
        .collect()
}
/// Same native 90-step edge relaxation and every-tenth skin projection.
pub(crate) fn slide(
    pos: &mut [Vec3],
    normals: &mut [Vec3],
    near: &[usize],
    skins: &[usize],
    around: &[Vec<u32>],
    support: &[Vec3],
    support_normals: &[Vec3],
) -> Vec<crate::close_fit::Projection> {
    let mut last_projection = Vec::new();
    for turn in 1..=90 {
        let was = pos.to_vec();
        for i in near {
            let a = &around[*i];
            let mean = a.iter().map(|j| was[*j as usize]).sum::<Vec3>() / a.len().max(1) as f32;
            let d = mean - was[*i];
            pos[*i] = was[*i] + (d - normals[*i] * d.dot(normals[*i])) * 0.5;
        }
        if turn % 10 == 0 {
            let on = each(near.len(), |k| {
                let q = pos[near[k]];
                let (p, n, best) = project_skin(q, skins, support, support_normals);
                (p, n, best, q)
            });
            for (i, (q, n, best, query)) in near.iter().zip(on) {
                if turn == 90 {
                    last_projection.push(crate::close_fit::Projection {
                        physical: *i,
                        query,
                        best,
                    });
                }
                (pos[*i], normals[*i]) = (q, n);
            }
        }
    }

    last_projection
}

/// Native geometric normals, preserving physical triangle order.
pub(crate) fn surface_normals(positions: &[Vec3], indices: &[u32]) -> Vec<Vec3> {
    let mut n = vec![Vec3::ZERO; positions.len()];
    for t in indices.as_chunks::<3>().0.iter() {
        let [a, b, c] = [t[0], t[1], t[2]].map(|i| positions[i as usize]);
        for i in t {
            n[*i as usize] += (b - a).cross(c - a);
        }
    }
    n.into_iter().map(|n| n.normalize_or(Vec3::Y)).collect()
}
/// Puts it on a skin. `seen`: how much of the sky a point of it sees.
pub fn put(
    piece: Piece,
    colour: Vec3,
    on_: &On,
    seen: impl Fn(&Follows, Vec3, Vec3, usize) -> f32 + Sync,
) -> Put {
    let On {
        skin,
        follows,
        mean,
        ..
    } = *on_;
    let one = weld(mean);
    let mut told: Vec<[f32; 3]> = each(mean.len(), |i| piece.told(mean[i]));
    // Its edges are drawn: on who wears it they run smooth, whatever its lines on the ordinary body became there.
    let far = eased(told.iter().map(|t| t[0]).collect(), skin, &one, 60);
    for (t, far) in told.iter_mut().zip(&far) {
        t[0] = *far;
    }
    // The part of the skin that it covers, cut along its edge.
    let mut out = Mesh::default();
    let (mut who, mut edge, mut most, mut places) =
        (Vec::new(), Vec::new(), Vec::new(), Vec::new());
    let mut says: Vec<[f32; 3]> = Vec::new();
    let mut cut_sources = Vec::new();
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
            cut_sources.push((a, b, t));
            out.places.push(skin.places[i].lerp(skin.places[j], t));
            out.normals
                .push(skin.normals[i].lerp(skin.normals[j], t).normalize());
            edge.push(if a == b { far[i] } else { 0.0 });
            who.push(Follows::between([(&follows[i], 1.0 - t), (&follows[j], t)]));
            let q = mean[i].lerp(mean[j], t);
            // (How far off the skin it may be drawn. A top holds each breast on its own side: between them it comes back towards the breastbone.)
            most.push(match piece {
                Piece::Top { .. } | Piece::Tank if q.z > 0.0 && q.y > 1.17 => {
                    0.008 + 0.022 * lisse(0.008, 0.060, q.x.abs())
                }
                _ => 0.03,
            });
            places.push(q);
            says.push(std::array::from_fn(|k| told[i][k].lerp(told[j][k], t)));
            who.len() as u32 - 1
        })
    };
    let mut hides = Vec::with_capacity(skin.indices.len() / 3);
    for t in skin.indices.as_chunks::<3>().0.iter() {
        let t = [t[0], t[1], t[2]];
        let d = t.map(|i| far[i as usize]);
        hides.push(d.iter().all(|d| *d > 0.016));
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

    // Drawn tight over the skin.
    let mut around: Vec<Vec<u32>> = vec![Vec::new(); out.places.len()];
    for t in out.indices.as_chunks::<3>().0.iter() {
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
    for t in out.indices.as_chunks::<3>().0.iter() {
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
    for t in out.indices.as_chunks::<3>().0.iter() {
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
    let skins = skin_candidates(&near, &out.places, &skin.places, &one, &far);
    let last_projection = slide(
        &mut out.places,
        &mut out.normals,
        &near,
        &skins,
        &around,
        &skin.places,
        &skin.normals,
    );
    let on = out.places.clone();
    // (Over a pit — a navel — it has one way to go, not one for each side of it.)
    let up = smooth_up(&out.normals, &around);
    // (Its hem is folded and sewn: twice as thick, and drawn tighter.)
    let (band, trim) = (piece.band(), piece.trim());
    let least: Vec<f32> = edge
        .iter()
        .zip(places.iter().zip(&says))
        .map(|(d, (q, [_, low, _]))| {
            let twice = (lisse(trim + 0.001, trim - 0.001, *d)).max(lisse(
                band + 0.001,
                band - 0.001,
                *low,
            ));
            let under = on_
                .over
                .map_or(0.0, |o| 0.0021 * lisse(-0.004, 0.002, o.inside(*q)));
            under + THICK * lisse(-0.0005, 0.0012, *d) + HEM * lisse(0.0, 0.002, *d) * twice
        })
        .collect();
    let high = heights(&on, &up, &edge, &least, &most, &around);
    out.places = each(on.len(), |i| on[i] + up[i] * high[i]);
    out.normals = surface_normals(&out.places, &out.indices);
    // An elastic, where it ends, draws in what is under it, and that comes up beside it: the more, the softer it is.
    let soft = lisse(0.002, 0.012, on_.fat);
    let press = each(mean.len(), |i| {
        let x = -far[i] / 0.0075;
        if (0.0..6.0).contains(&x) {
            (0.0006 + 0.0026 * soft) * x * (1.0 - x).exp()
        } else {
            0.0
        }
    });
    let light: Vec<f32> = each(on.len(), |i| {
        seen(
            &who[i],
            out.places[i] + out.normals[i] * 0.002,
            out.normals[i],
            i,
        )
    });
    // Its pieces are laid flat, side by side, on a picture.
    let sheets = if matches!(piece, Piece::Top { .. } | Piece::Tank) {
        2
    } else {
        4
    };
    let mut boxes = vec![(Vec2::MAX, Vec2::MIN); sheets];
    let mut mesh = Mesh::default();
    let (mut whose, mut laid_out, mut flat) = (Vec::new(), Vec::new(), Vec::new());
    let mut ranks: HashMap<(u32, usize), u32> = HashMap::new();
    for t in out.indices.as_chunks::<3>().0.iter() {
        let middle = t.iter().map(|i| places[*i as usize]).sum::<Vec3>() / 3.0;
        let of = panel(piece, middle);
        for i in t {
            let r = *ranks.entry((*i, of)).or_insert_with(|| {
                let k = *i as usize;
                let at = laid(piece, of, places[k]);
                boxes[of].0 = boxes[of].0.min(at);
                boxes[of].1 = boxes[of].1.max(at);
                mesh.places.push(out.places[k]);
                mesh.normals.push(out.normals[k]);
                whose.push(who[k]);
                laid_out.push(Told {
                    at,
                    sewn: says[k],
                    body: places[k],
                    sky: light[k],
                });
                flat.push((of, at));
                whose.len() as u32 - 1
            });
            mesh.indices.push(r);
        }
    }
    let fit_height = high;
    let (gap, high) = (
        0.006,
        boxes.iter().map(|b| b.1.y - b.0.y).fold(0.0f32, f32::max),
    );
    let wide: f32 = boxes.iter().map(|b| (b.1.x - b.0.x).max(0.0) + gap).sum();
    let side = wide.max(high + gap);
    let mut left = 0.5 * gap;
    let from: Vec<Vec2> = boxes
        .iter()
        .map(|b| {
            let at = Vec2::new(left - b.0.x, 0.5 * gap - b.0.y);
            left += (b.1.x - b.0.x).max(0.0) + gap;
            at
        })
        .collect();
    mesh.uv = flat
        .iter()
        .map(|(of, at)| {
            let u = (*at + from[*of]) / side;
            Vec2::new(u.x, 1.0 - u.y)
        })
        .collect();
    let maps = painted(piece, colour, &mesh, &laid_out, side, on_);
    let mut render_rank = vec![(0u32, 0usize); mesh.places.len()];
    for ((physical, panel), render) in ranks {
        render_rank[render as usize] = (physical, panel);
    }
    let fitted = crate::close_fit::Record {
        piece,
        over: on_.over,
        fat: on_.fat,
        seed: on_.seed,
        texture_side: on_.side,
        colour,
        thickness: THICK,
        hem: HEM,
        candidates: skins,
        last_projection,
        support_positions: skin.places.clone(),
        support_normals: skin.normals.clone(),
        support_indices: skin.indices.clone(),
        support_follows: follows.to_vec(),
        support_mean: mean.to_vec(),
        canonical: one,
        cut_sources,
        physical_indices: out.indices,
        positions: out.places,
        normals: out.normals,
        follows: who,
        on,
        up,
        edge,
        least,
        most,
        height: fit_height,
        around,
        ordinary: places,
        sewn: says,
        light,
        render_rank,
        render_uv: mesh.uv.clone(),
        flat: flat.into_iter().map(|(_, p)| p).collect(),
        render_indices: mesh.indices.clone(),
        pressure: press.clone(),
        coverage: far.clone(),
        hides: hides.clone(),
    };
    Put {
        mesh,
        follows: whose,
        maps,
        hides,
        press,
        far,
        fitted,
    }
}

/// Where cloth that is drawn tight has too much of itself: over what bends, and it lies there in creases. How high they are (metres), at a place of the ordinary body.
fn creases(piece: Piece, q: Vec3, seed: u32) -> f32 {
    // (Long one way, narrow the other; and sharp on top, as cloth folds.)
    let lie = |along: Vec3, across: Vec3, long: f32, wide: f32, s: u32| {
        let p = Vec3::new(q.dot(along) / long, q.dot(across) / wide, 0.7 * q.z / long);
        let n = cloud(p, 1.0, seed + s);
        (1.0 - (n * 1.7).abs().min(1.0)).powi(2)
    };
    let mut high = 0.0;
    let x = q.x.abs();
    let own = Vec3::new(q.x.signum(), 1.0, 1.0);
    if !matches!(piece, Piece::Top { .. } | Piece::Tank) {
        let m = middle(q.y);
        // The bend of the hip: from between the legs up to the side, in front.
        let line = Vec3::new(0.62, 0.78, 0.0) * own;
        let off = (q.y - 0.835) - (x - 0.03) * 1.05;
        let hip = lisse(0.060, 0.012, off.abs()) * lisse(0.0, 0.05, q.z) * lisse(0.17, 0.11, x);
        high += 0.000_85 * hip * lie(line, Vec3::new(-0.78, 0.62, 0.0) * own, 0.055, 0.011, 41);
        // (Between the legs it is drawn from one to the other.)
        let between = lisse(0.075, 0.02, x) * lisse(0.09, 0.02, (q.y - 0.80).abs());
        high += 0.000_60 * between * lie(Vec3::X, Vec3::Y, 0.05, 0.009, 42);
        // Behind the knee, and over it.
        let behind = lisse(m.y + 0.01, m.y - 0.03, q.z);
        let knee = lisse(0.075, 0.015, (q.y - 0.495).abs());
        high += 0.000_80 * knee * (0.25 + 0.75 * behind) * lie(Vec3::X, Vec3::Y, 0.045, 0.0085, 43);
        // At the ankle there is some left.
        let ankle = lisse(0.21, 0.125, q.y);
        high += 0.000_75 * ankle * lie(Vec3::X, Vec3::Y, 0.05, 0.0075, 44);
        // Under the seat.
        let seat = lisse(0.045, 0.012, (q.y - 0.795).abs()) * lisse(0.0, -0.05, q.z);
        high += 0.000_55 * seat * lie(Vec3::X, Vec3::Y, 0.05, 0.010, 45);
    } else {
        // From the side of the chest towards the arm; and at the waist, where it bends.
        let arm = lisse(0.09, 0.02, (q.y - 1.265).abs()) * lisse(0.085, 0.13, x);
        high += 0.000_55
            * arm
            * lie(
                Vec3::new(0.75, 0.66, 0.0) * own,
                Vec3::new(-0.66, 0.75, 0.0) * own,
                0.05,
                0.010,
                46,
            );
        let waist = lisse(0.10, 0.02, (q.y - 1.06).abs());
        high += 0.000_75 * waist * lie(Vec3::X, Vec3::Y, 0.07, 0.013, 47);
    }
    high
}

/// What a point of its cloth is told by: where it is laid flat; how far it is from its edge, from its band and from a seam; where it is on the ordinary body; how much of the sky it sees.
struct Told {
    at: Vec2,
    sewn: [f32; 3],
    body: Vec3,
    sky: f32,
}

/// Its cloth, laid flat: a fine knit that is smooth where it is drawn out; ribs across its band; its edges bound in a strip of the same, stitched twice; its seams flat, held by a thread that goes
/// from one side to the other.
fn painted(piece: Piece, colour: Vec3, mesh: &Mesh, told: &[Told], wide: f32, on: &On) -> Maps {
    let flat = Flat::laid(
        &mut mesh.indices.as_chunks::<3>().0.iter().map(|t| {
            let t = [t[0], t[1], t[2]];
            (t, t.map(|i| mesh.uv[i as usize]))
        }),
        on.side,
    );
    let column = |f: &dyn Fn(&Told) -> f32| -> Vec<f32> { told.iter().map(f).collect() };
    let (x, y) = (column(&|t| t.at.x), column(&|t| t.at.y));
    let (edge, low, seam) = (
        column(&|t| t.sewn[0]),
        column(&|t| t.sewn[1].min(9.0)),
        column(&|t| t.sewn[2]),
    );
    let sky = column(&|t| t.sky);
    let body: Vec<Vec3> = told.iter().map(|t| t.body).collect();
    let (band, trim, seed) = (piece.band(), piece.trim(), on.seed);
    // (What is finer than two of its points cannot be told by them.)
    let fine = |every: f32| lisse(2.0, 3.4, every * on.side as f32 / wide);
    let (ribs, sews) = (fine(0.0027), fine(0.0026));
    // (A row of stitches: threads two millimetres and a half long, that sink into the cloth.)
    let row = |far: f32, along: f32| -> f32 {
        let t = (along / 0.0026).fract().abs();
        lisse(0.000_55, 0.000_20, far.abs())
            * (lisse(0.02, 0.14, t) * lisse(0.92, 0.80, t)).lerp(0.75, 1.0 - sews)
    };
    pictures(&flat, &mesh.places, colour, |i| {
        let q = Vec3::new(
            flat.read(i, &x),
            flat.read(i, &y),
            0.31 * (seed % 97) as f32,
        );
        let (edge, low, seam) = (flat.read(i, &edge), flat.read(i, &low), flat.read(i, &seam));
        let on_body = flat.read(i, &body);
        let sky = flat.read(i, &sky).clamp(0.0, 1.0);
        let mut c = colour
            * (1.0
                + 0.030 * cloud(q, 0.050, seed + 1)
                + 0.045 * cloud(q * Vec3::new(1.0, 0.35, 1.0), 0.0011, seed + 2)
                + 0.030 * cloud(q, 0.004, seed + 3));
        let mut high = 0.000_10 * cloud(q, 0.030, seed + 4) + 0.000_05 * cloud(q, 0.009, seed + 5);
        high += creases(piece, on_body, seed);
        let (mut rough, mut thread) = (0.80f32, 0.0f32);
        let in_band = lisse(band + 0.000_6, band - 0.000_6, low);
        if in_band > 0.0 {
            let rib = 0.5 + 0.5 * ribs * (q.x / 0.0027 * std::f32::consts::TAU).cos();
            high += in_band * (0.000_30 * rib.sqrt() + 0.000_25);
            c *= 1.0 - in_band * (0.26 * (1.0 - rib) + 0.06);
            // (Where it is sewn on: a groove, and a row on each side.)
        }
        if band > 0.0 {
            high -= 0.000_45 * lisse(0.0013, 0.0, (low - band).abs());
            c *= 1.0 - 0.25 * lisse(0.0009, 0.0, (low - band).abs());
            for r in [-0.0024f32, 0.0024] {
                let t = row(low - band - r, q.x);
                thread = thread.max(t);
                high -= 0.000_16 * lisse(0.0013, 0.000_3, (low - band - r).abs());
            }
        }
        // (An edge that is not of the band.)
        if edge < low - 0.002 && edge < trim + 0.004 {
            let inside = lisse(trim + 0.000_5, trim - 0.000_5, edge);
            let t = (edge / trim).clamp(0.0, 1.0);
            high += inside * 0.000_42 * (1.0 - (2.0 * t - 1.0).powi(4));
            high -= 0.000_30 * lisse(0.0010, 0.0, (edge - trim).abs());
            c *= 1.0 - 0.20 * lisse(0.0008, 0.0, (edge - trim).abs()) - 0.05 * inside;
            for r in [trim - 0.0016, trim - 0.0040] {
                let t = row(edge - r, q.x + q.y);
                thread = thread.max(t);
                high -= 0.000_14 * lisse(0.0012, 0.000_3, (edge - r).abs());
            }
        } else if low > band + 0.003 && seam < 0.006 {
            // A flat seam: two edges that meet, under a zigzag.
            let zig = ((q.y / 0.0030).fract().abs() - 0.5).abs() * 2.0;
            let t = lisse(0.000_65, 0.000_25, (seam - 0.0026 * zig).abs());
            thread = thread.max(0.9 * t);
            high += 0.000_16 * lisse(0.0040, 0.0030, seam);
            c *= 1.0 - 0.10 * lisse(0.0042, 0.0034, seam);
        }
        high += 0.000_22 * thread;
        c *= 1.0 + 0.30 * thread;
        rough -= 0.10 * thread;
        Texel {
            colour: c,
            high,
            seen: sky,
            rough,
            flesh: 0.0,
            grain: 0.0,
        }
    })
}
