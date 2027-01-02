//! What is worn, finished: hems turned in, seams and their stitches, the dye and what wear took from it, and what each point of it follows when the body moves.

use crate::body::Stand;
use crate::cut::{Garment, Measures};
use crate::frame::Follows;
use crate::genes::lisse;
use crate::noise::cloud;
use crate::person::Mesh;
use crate::skin::{Flat, Maps, Texel, pictures};
use glam::{Vec2, Vec3};
use std::collections::HashMap;

/// What a thing that is worn is made of. An engine that knows them draws their threads (`living_cloth`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
#[repr(u8)]
pub enum Weave {
    Jersey = 1,
    Denim = 2,
    Wool = 3,
    Leather = 4,
    Rubber = 5,
    Cord = 6,
    Twill = 7,
}
impl Weave {
    fn rough(self) -> f32 {
        match self {
            Self::Jersey => 0.86,
            Self::Denim => 0.84,
            Self::Wool => 0.93,
            Self::Leather => 0.46,
            Self::Rubber => 0.62,
            Self::Cord => 0.88,
            Self::Twill => 0.80,
        }
    }
}

/// Something worn, ready to be drawn. (When it has no pictures: `mesh.colours`, the colour of each point and how much it sees of the outside; `mesh.kinds`, its weave.)
#[derive(Clone)]
pub struct Worn {
    pub name: &'static str,
    pub mesh: Mesh,
    pub follows: Vec<Follows>,
    pub maps: Option<Maps>,
    /// How far each of its points is under the cloth, where that is turned in (`Sewn::under`); empty where nothing is.
    pub under: Vec<f32>,
    /// Which three points of the body that lives each goes with (`live::link`): those that the skin under it goes with.
    pub links: Vec<[u16; 4]>,
    /// How far each of its points goes with that flesh, from 0 (it goes with its bones) to 1, as what is worn close does; empty: none of it does.
    pub holds: Vec<f32>,
    pub weave: Weave,
    pub native_cloth: Option<crate::cloth_state::Record>,
    pub fitted_cloth: Option<crate::close_fit::Record>,
}

fn along(p: Vec2, line: &[Vec2]) -> (f32, f32) {
    let (mut best, mut far, mut at) = (f32::MAX, 0.0, 0.0);
    for w in line.windows(2) {
        let e = w[1] - w[0];
        let l = e.length().max(1e-9);
        let t = ((p - w[0]).dot(e) / (l * l)).clamp(0.0, 1.0);
        let d = p.distance(w[0] + e * t);
        if d < best {
            best = d;
            at = far + t * l;
        }
        far += l;
    }
    (best, at)
}

/// Pieces side by side on a square picture: where each one's lowest corner goes, and the side of the square, in metres.
fn lay(sizes: &[Vec2]) -> (Vec<Vec2>, f32) {
    const GAP: f32 = 0.012;
    let mut order: Vec<usize> = (0..sizes.len()).collect();
    order.sort_by(|a, b| sizes[*b].y.total_cmp(&sizes[*a].y));
    let mut side = 0.3f32;
    loop {
        let (mut at, mut x, mut y, mut tall) = (vec![Vec2::ZERO; sizes.len()], GAP, GAP, 0.0f32);
        let mut fits = true;
        for k in &order {
            let s = sizes[*k];
            if x + s.x + GAP > side {
                x = GAP;
                y += tall + GAP;
                tall = 0.0;
            }
            fits &= x + s.x + GAP <= side && y + s.y + GAP <= side;
            at[*k] = Vec2::new(x, y);
            x += s.x + GAP;
            tall = tall.max(s.y);
        }
        if fits {
            return (at, side);
        }
        side *= 1.03;
    }
}

/// How a garment is dyed and sewn.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Dye {
    pub colour: Vec3,
    pub thread: Vec3,
    pub weave: Weave,
    pub worn: f32,
    pub seed: u32,
}

/// Finishes a garment: its mesh, whose first triangles (so many corners) are the cloth itself and the others what is turned in at its ends.
/// Its points follow what they follow of the body under them, as they did before the arms came down.
/// What is turned in where a cloth ends, in three strips: how far each goes in, and how much further under the cloth than it is thick. (One of two centimetres would go straight where the
/// cloth goes round, and come out through it.)
pub(crate) const STRIPS: [(f32, f32); 3] = [(0.002, 0.0), (0.010, 0.0025), (0.020, 0.0050)];

/// Three points of a cloth, and how much each counts at a place between them.
pub(crate) type Shares = [(u32, f32); 3];

/// Where a cloth is nearest to a place, which way it faces there, and which of its points that is between, by how much each. (`n`: which way, if it has none. Of the same limb: a cuff
/// that hangs against a hem is nearer to it than its own cloth. `sleeves`: whether its third and its fourth pieces are.)
pub(crate) fn inside(
    cloth: &crate::drape::Cloth,
    parts: &[u8],
    sleeves: bool,
    normals: &[Vec3],
    q: Vec3,
    n: Vec3,
    part: u8,
) -> Option<(Vec3, Vec3, Shares)> {
    let sleeve = |p: u8| sleeves && (p == 2 || p == 3);
    let (_, on, t) = cloth
        .triangles
        .iter()
        .zip(parts)
        .filter(|(t, p)| {
            sleeve(**p) == sleeve(part)
                && cloth.places[t[0] as usize].distance_squared(q) < 0.045 * 0.045
        })
        .map(|(t, _)| {
            let on = crate::drape::nearest(q, t.map(|i| cloth.places[i as usize]));
            (on.distance_squared(q), on, t)
        })
        .min_by(|a, b| a.0.total_cmp(&b.0))?;
    let [a, b, c] = t.map(|i| cloth.places[i as usize]);
    let m = (b - a).cross(c - a);
    let share = |p: Vec3, q: Vec3| {
        ((p - on).cross(q - on).dot(m) / m.length_squared().max(1e-20)).clamp(0.0, 1.0)
    };
    let much = [share(b, c), share(c, a), share(a, b)];
    let n = t
        .iter()
        .zip(much)
        .map(|(i, w)| normals[*i as usize] * w)
        .sum::<Vec3>()
        .normalize_or(n);
    Some((on, n, [(t[0], much[0]), (t[1], much[1]), (t[2], much[2])]))
}

/// Compatibility entry point for callers that only need the render mesh.
pub fn finish(
    g: &Garment,
    s: &Stand,
    m: &Measures,
    below: Option<(&[Vec3], &[Follows])>,
) -> (Mesh, Vec<Follows>, Vec<Sewn>, usize) {
    let Finished {
        mesh,
        follows,
        sewn,
        own,
        ..
    } = finish_retained(g, s, m, below);
    (mesh, follows, sewn, own)
}

/// Native render result with physical point provenance for every render rank.
pub struct Finished {
    pub mesh: Mesh,
    pub follows: Vec<Follows>,
    pub sewn: Vec<Sewn>,
    pub own: usize,
    pub render: Vec<crate::cloth_state::RenderPoint>,
}

/// Finish the garment and retain the physical-to-render vertex embedding,
/// including distinct UV ranks and the five returned hem rows.
/// (`below`: what it falls over, if it does: its points, and what they follow. It goes with that, or the one would come through the other at each step.)
pub fn finish_retained(
    g: &Garment,
    s: &Stand,
    m: &Measures,
    below: Option<(&[Vec3], &[Follows])>,
) -> Finished {
    let parts = usize::from(g.part.iter().copied().max().unwrap_or(0)) + 1;
    let mut boxes = vec![(Vec2::MAX, Vec2::MIN); parts];
    for (f, p) in g.cloth.flat.iter().zip(&g.part) {
        let b = &mut boxes[usize::from(*p)];
        for q in f {
            b.0 = b.0.min(*q);
            b.1 = b.1.max(*q);
        }
    }
    let (at, side) = lay(&boxes.iter().map(|b| b.1 - b.0).collect::<Vec<_>>());
    let normals = crate::body::normals(&g.cloth.places, &g.cloth.triangles);
    // What each point follows: what the nearest points of the body do, of the same limb.
    let of: Vec<Follows> = {
        let mut limb = vec![0u8; g.cloth.places.len()];
        for (t, p) in g.cloth.triangles.iter().zip(&g.part) {
            for i in t {
                let l = &mut limb[*i as usize];
                *l = (*l).max(if g.name == "top" {
                    if *p == 2 || *p == 3 { 2 } else { 1 }
                } else if g.spread[*i as usize].x > 0.0 {
                    3
                } else {
                    4
                });
            }
        }
        let near = |i: usize| -> Follows {
            let p = g.spread[i];
            let mut best = [(f32::MAX, 0usize); 4];
            for (k, q) in m.places.iter().enumerate() {
                let d = q.distance_squared(p);
                if d >= best[3].0 {
                    continue;
                }
                let (arm, _) = m.share(k);
                if match limb[i] {
                    1 => arm > 0.65,
                    2 => arm < 0.15 || q.x * p.x < 0.0,
                    3 => arm > 0.1 || q.x < -0.004,
                    _ => arm > 0.1 || q.x > 0.004,
                } {
                    continue;
                }
                best[3] = (d, k);
                best.sort_by(|a, b| a.0.total_cmp(&b.0));
            }
            Follows::between(
                best.iter()
                    .filter(|b| b.0 < f32::MAX)
                    .map(|b| (&s.follows[b.1], 1.0 / (b.0 + 1e-5))),
            )
        };
        let mut f = crate::rays::each(g.cloth.places.len(), near);
        let mut around: Vec<Vec<u32>> = vec![Vec::new(); f.len()];
        for t in &g.cloth.triangles {
            for k in 0..3 {
                around[t[k] as usize].push(t[(k + 1) % 3]);
            }
        }
        // (Evened out among its neighbours.)
        let even = |f: &mut Vec<Follows>, times: usize, who: &(dyn Fn(usize) -> bool + Sync)| {
            for _ in 0..times {
                let was = f.clone();
                *f = crate::rays::each(was.len(), |i| {
                    if !who(i) {
                        return was[i];
                    }
                    Follows::between(
                        std::iter::once((&was[i], 1.5)).chain(
                            around[i]
                                .iter()
                                .map(|j| (&was[*j as usize], 1.0 / around[i].len() as f32)),
                        ),
                    )
                });
            }
        };
        even(&mut f, 10, &|_| true);
        // (Between the legs a pair of trousers goes from the one to the other in a hand's breadth: in less, a step folds it over itself there.)
        if g.name != "top" {
            let hips = s.joints[crate::frame::joint("hips")].y;
            even(&mut f, 40, &|i| {
                let p = g.cloth.places[i];
                p.x.abs() < 0.055 && p.y < hips - 0.03 && p.y > hips - 0.24
            });
        }
        if let Some((places, follows)) = below {
            let hip = s.joints[crate::frame::joint("l_upleg")].y;
            // (A sleeve hangs beside them, and goes with its arm.)
            let hangs: Vec<bool> = g
                .cloth
                .places
                .iter()
                .zip(&limb)
                .map(|(p, l)| *l == 1 && p.y < hip + 0.16)
                .collect();
            let to = crate::rays::each(f.len(), |i| {
                let p = g.cloth.places[i];
                if !hangs[i] {
                    return f[i];
                }
                let mut best = [(f32::MAX, 0usize); 4];
                for (k, q) in places.iter().enumerate() {
                    let d = q.distance_squared(p);
                    if d < best[3].0 {
                        best[3] = (d, k);
                        best.sort_by(|a, b| a.0.total_cmp(&b.0));
                    }
                }
                let much =
                    lisse(0.080, 0.040, best[0].0.sqrt()) * lisse(hip + 0.16, hip + 0.10, p.y);
                let sum: f32 = best.iter().map(|b| 1.0 / (b.0 + 1e-5)).sum();
                Follows::between(
                    std::iter::once((&f[i], 1.0 - much)).chain(
                        best.iter()
                            .map(|b| (&follows[b.1], much / (b.0 + 1e-5) / sum)),
                    ),
                )
            });
            f = to;
            // (And from one thigh to the other, it is one cloth.)
            even(&mut f, 60, &|i| hangs[i]);
        }
        f
    };
    let mut mesh = Mesh::default();
    let (mut follows, mut sewn) = (Vec::new(), Vec::new());
    let mut render = Vec::new();
    // (A piece sewn to itself — a sleeve — has two places for the same point of its seam.)
    let key = |i: u32, part: u8, q: Vec2| {
        (
            i,
            part,
            (q.x * 1e4).round() as i32,
            (q.y * 1e4).round() as i32,
        )
    };
    let mut ranks: HashMap<(u32, u8, i32, i32), u32> = HashMap::new();
    // (Then whether it is of the inner side, and how far under the cloth; and which point of the cloth it is, in which row of its hem.)
    let mut point = |mesh: &mut Mesh,
                     p: Vec3,
                     n: Vec3,
                     q: Vec2,
                     part: u8,
                     f: Follows,
                     (inner, under): (bool, f32),
                     (vertex, row): (u32, u8)|
     -> u32 {
        let b = &boxes[usize::from(part)];
        let u = (at[usize::from(part)] + q - b.0) / side;
        mesh.places.push(p);
        mesh.normals.push(n);
        mesh.uv.push(Vec2::new(u.x, 1.0 - u.y));
        render.push(crate::cloth_state::RenderPoint {
            vertex,
            row,
            part,
            flat: q,
            uv: Vec2::new(u.x, 1.0 - u.y),
        });
        follows.push(f);
        let (mut hem, mut seam) = ((1.0f32, 0.0f32), (1.0f32, 0.0f32));
        for (k, is_hem, line) in &g.lines {
            if *k == part {
                let d = along(q, line);
                let to = if *is_hem { &mut hem } else { &mut seam };
                if d.0 < to.0 {
                    *to = d;
                }
            }
        }
        sewn.push(Sewn {
            at: q,
            hem,
            seam,
            inner: f32::from(u8::from(inner)),
            under,
        });
        mesh.places.len() as u32 - 1
    };
    for ((t, f), part) in g.cloth.triangles.iter().zip(&g.cloth.flat).zip(&g.part) {
        for (i, q) in t.iter().zip(f) {
            let r = *ranks.entry(key(*i, *part, *q)).or_insert_with(|| {
                point(
                    &mut mesh,
                    g.cloth.places[*i as usize],
                    normals[*i as usize],
                    *q,
                    *part,
                    of[*i as usize],
                    (false, 0.0),
                    (*i, 0),
                )
            });
            mesh.indices.push(r);
        }
    }
    let own = mesh.indices.len();
    // Where it ends, it is turned in: the thickness that is seen, and a strip of its other side.
    let mut edges: HashMap<(u32, u32), (usize, usize)> = HashMap::new();
    for (k, t) in g.cloth.triangles.iter().enumerate() {
        for c in 0..3 {
            let e = (t[c], t[(c + 1) % 3]);
            if edges.remove(&(e.1, e.0)).is_none() {
                edges.insert(e, (k, c));
            }
        }
    }
    let mut open: Vec<_> = edges.into_iter().collect();
    open.sort_unstable();
    let mut turned: HashMap<(u32, u8, i32, i32), [u32; 5]> = HashMap::new();
    let thick = g.stuff.thick * 0.55;
    // (Into the cloth, from each point of the edge.)
    let mut inward: HashMap<u32, (Vec3, Vec2)> = HashMap::new();
    for ((a, b), (k, c)) in &open {
        let o = g.cloth.triangles[*k][(c + 2) % 3];
        let (fa, fb, fo) = (
            g.cloth.flat[*k][*c],
            g.cloth.flat[*k][(c + 1) % 3],
            g.cloth.flat[*k][(c + 2) % 3],
        );
        for (i, f) in [(a, fa), (b, fb)] {
            let e = inward.entry(*i).or_default();
            let _ = f;
            e.0 += g.cloth.places[o as usize]
                - (g.cloth.places[*a as usize] + g.cloth.places[*b as usize]) * 0.5;
            e.1 += fo - (fa + fb) * 0.5;
        }
    }
    // (Under the cloth at a place: where it is there, which way it faces, what it follows. A strip that went straight in would come out wherever the cloth goes round, or moves.)
    // (Of the same limb: a cuff that hangs against a hem is nearer to it than its own cloth.)
    let sleeves = g.name == "top";
    let under = |q: Vec3, d: f32, n: Vec3, f: Follows, part: u8| -> (Vec3, Vec3, Follows) {
        let Some((on, n, of_)) = inside(&g.cloth, &g.part, sleeves, &normals, q, n, part) else {
            return (q - n * d, -n, f);
        };
        let f = Follows::between(of_.iter().map(|(i, w)| (&of[*i as usize], *w)));
        (on - n * d, -n, f)
    };
    for ((a, b), (k, c)) in &open {
        let part = g.part[*k];
        let flat = [g.cloth.flat[*k][*c], g.cloth.flat[*k][(c + 1) % 3]];
        let mut row = |i: u32, q: Vec2| -> [u32; 5] {
            *turned.entry(key(i, part, q)).or_insert_with(|| {
                let (p, n, f) = (
                    g.cloth.places[i as usize],
                    normals[i as usize],
                    of[i as usize],
                );
                let (d, u) = inward[&i];
                let (d, u) = (
                    (d - n * d.dot(n)).normalize_or_zero(),
                    u.normalize_or_zero(),
                );
                // (In three strips: one of two centimetres would go straight where the cloth goes round, and come out through it.)
                let edge = [
                    point(
                        &mut mesh,
                        p,
                        (n - d).normalize_or(n),
                        q,
                        part,
                        f,
                        (false, 0.0),
                        (i, 1),
                    ),
                    point(
                        &mut mesh,
                        p - n * thick,
                        (-n - d).normalize_or(n),
                        q,
                        part,
                        f,
                        (false, thick),
                        (i, 2),
                    ),
                ];
                let mut turn = |k: usize| {
                    let (far, more) = STRIPS[k];
                    let (to, m, f) = under(p + d * far, thick + more, n, f, part);
                    let of = (i, 3 + k as u8);
                    point(
                        &mut mesh,
                        to,
                        m,
                        q + u * far,
                        part,
                        f,
                        (true, thick + more),
                        of,
                    )
                };
                let [x, y, z] = [turn(0), turn(1), turn(2)];
                [edge[0], edge[1], x, y, z]
            })
        };
        let (x, y) = (row(*a, flat[0]), row(*b, flat[1]));
        for w in 0..4 {
            mesh.indices
                .extend([y[w], x[w], y[w + 1], x[w], x[w + 1], y[w + 1]]);
        }
    }
    Finished {
        mesh,
        follows,
        sewn,
        own,
        render,
    }
}

/// What a point of a garment is of its cut: its place on its piece, how far it is from a hem and from a seam and how far along each, and whether it is of its inner side.
#[derive(Debug, Clone, Copy, Default)]
pub struct Sewn {
    pub at: Vec2,
    pub hem: (f32, f32),
    pub seam: (f32, f32),
    pub inner: f32,
    /// How far under the cloth it is, where that is turned in; nothing, on the cloth itself (metres).
    pub under: f32,
}

/// The pictures of a garment, `side` pixels wide. `seen`: what each of its points sees of the outside; `faded`: how much the wear shows there.
/// (`own`: the triangles that are laid on them; what is turned in shows the same cloth.)
pub fn dye(
    mesh: &Mesh,
    own: &[u32],
    sewn: &[Sewn],
    seen: &[f32],
    faded: &[f32],
    d: Dye,
    side: usize,
) -> Maps {
    let flat = Flat::laid(
        &mut own.as_chunks::<3>().0.iter().map(|t| {
            let t = [t[0], t[1], t[2]];
            (t, t.map(|i| mesh.uv[i as usize]))
        }),
        side,
    );
    let column = |f: &dyn Fn(&Sewn) -> f32| -> Vec<f32> { sewn.iter().map(f).collect() };
    let (x, y) = (column(&|s| s.at.x), column(&|s| s.at.y));
    let (hem, along_hem, seam, along_seam, inner) = (
        column(&|s| s.hem.0),
        column(&|s| s.hem.1),
        column(&|s| s.seam.0),
        column(&|s| s.seam.1),
        column(&|s| s.inner),
    );
    let sewn_twice = matches!(d.weave, Weave::Denim | Weave::Twill);
    // A row of stitches at this distance of an edge: how much of a thread is here, and its height.
    // (A picture too coarse for them keeps their line, paler where they stop.)
    let pixel = {
        let (mut cloth, mut picture) = (0.0f32, 0.0f32);
        for t in own.as_chunks::<3>().0 {
            let [a, b, c] = [t[0], t[1], t[2]].map(|i| i as usize);
            cloth += (mesh.places[b] - mesh.places[a])
                .cross(mesh.places[c] - mesh.places[a])
                .length();
            picture += (mesh.uv[b] - mesh.uv[a])
                .perp_dot(mesh.uv[c] - mesh.uv[a])
                .abs();
        }
        (cloth / picture.max(1e-9)).sqrt() / side as f32
    };
    let clear = lisse(0.000_65, 0.000_35, pixel);
    let half = 0.000_32f32.max(0.62 * pixel);
    let stitch = |far: f32, along: f32, at: f32, long: f32| -> f32 {
        let t = (along / long).fract();
        let dash = lisse(0.0, 0.12, t) * lisse(0.86, 0.72, t);
        lisse(1.7 * half, 0.6 * half, (far - at).abs())
            * (0.55 + (dash - 0.55) * clear)
            * (0.000_32 / half).sqrt()
    };
    pictures(&flat, &mesh.places, d.colour, |i| {
        let q = flat.read(i, &mesh.places);
        let at = Vec3::new(
            flat.read(i, &x),
            flat.read(i, &y),
            0.7 * d.seed as f32 % 13.0,
        );
        let (hem, ah, seam, as_, inner) = (
            flat.read(i, &hem),
            flat.read(i, &along_hem),
            flat.read(i, &seam),
            flat.read(i, &along_seam),
            flat.read(i, &inner),
        );
        let (seen, faded) = (
            flat.read(i, seen).clamp(0.0, 1.0),
            flat.read(i, faded).clamp(0.0, 1.0),
        );
        // Its own small creases: a cloth that was washed is never flat.
        let crumple = |s: f32, k: u32| {
            cloud(
                at + Vec3::splat(0.4 * s * cloud(at, s * 1.7, d.seed + k + 7)),
                s,
                d.seed + k,
            )
        };
        let much = match d.weave {
            Weave::Denim => 0.55,
            Weave::Twill => 0.7,
            Weave::Wool => 0.5,
            _ => 1.0,
        };
        let mut high = much
            * (0.000_75 * crumple(0.036, 1)
                + 0.000_30 * crumple(0.015, 2)
                + 0.000_05 * crumple(0.0052, 3));
        let mut c = d.colour;
        // The dye never took evenly, and leaves first where the cloth rubs.
        let tone = 0.022 * cloud(at, 0.11, d.seed + 11)
            + 0.015 * cloud(at, 0.02, d.seed + 12)
            + 0.02 * cloud(at, 0.004, d.seed + 13);
        c *= 1.0 + tone;
        let pale = if d.weave == Weave::Denim {
            (c * 0.35 + Vec3::new(0.30, 0.36, 0.42) * 0.75).max(c)
        } else {
            (c * 0.86 + Vec3::splat(c.element_sum() / 3.0) * 0.14) * 1.16
        };
        let mut worn = d.worn
            * faded
            * (0.80
                + 0.14 * cloud(at, 0.05, d.seed + 14)
                + 0.30 * cloud(at * Vec3::new(1.0, 0.16, 1.0), 0.0042, d.seed + 15));
        let mut thread = 0.0f32;
        if hem < 0.05 && inner < 0.5 {
            // A hem is folded on itself: a step where it ends, two rows of stitches just before.
            let end = if d.weave == Weave::Denim {
                0.0155
            } else {
                0.0205
            };
            high += 0.000_55 * lisse(end + 0.0010, end - 0.0006, hem);
            let rows: &[f32] = if d.weave == Weave::Denim {
                &[0.0125]
            } else if d.weave == Weave::Twill {
                &[]
            } else {
                &[0.0170, 0.0195]
            };
            for r in rows {
                let t = stitch(hem, ah, *r, 0.0030);
                thread = thread.max(t);
                high -= 0.000_22 * lisse(0.0022, 0.0004, (hem - r).abs());
            }
            // (It draws the cloth in: small waves, across it.)
            high += 0.000_22
                * lisse(end + 0.006, end - 0.004, hem)
                * cloud(Vec3::new(ah, 0.0, hem * 0.2), 0.0075, d.seed + 21);
            worn += d.worn * 0.55 * lisse(0.0026, 0.0004, hem)
                + d.worn * 0.25 * lisse(0.004, 0.0, (hem - end).abs());
        }
        if seam < 0.03 && inner < 0.5 {
            // A seam is a groove, with what was turned in raised beside it.
            high += 0.000_40 * lisse(0.0095, 0.0075, seam) - 0.000_75 * lisse(0.0022, 0.0, seam);
            high += 0.000_30
                * lisse(0.022, 0.004, seam)
                * cloud(Vec3::new(as_, 1.0, seam * 0.35), 0.0095, d.seed + 22);
            if sewn_twice {
                for r in [0.0018f32, 0.0080] {
                    let t = stitch(seam, as_, r, 0.0033);
                    thread = thread.max(t);
                    high -= 0.000_18 * lisse(0.0018, 0.0004, (seam - r).abs());
                }
            }
            worn += d.worn * 0.35 * lisse(0.0045, 0.0015, (seam - 0.0085).abs());
            c *= 1.0 - 0.22 * lisse(0.0016, 0.0, seam);
        }
        c = c.lerp(pale, worn.clamp(0.0, 1.0));
        c = c.lerp(
            d.thread * (0.85 + 0.2 * cloud(at, 0.0008, d.seed + 16)),
            thread * 0.95,
        );
        high += 0.000_38 * thread;
        if inner > 0.5 {
            c = c * 0.55 + pale * 0.30;
        }
        let _ = q;
        Texel {
            colour: c,
            high,
            seen: seen * (1.0 - 0.2 * lisse(0.002, 0.0, seam)),
            rough: (d.weave.rough() - 0.05 * thread + 0.03 * worn).min(1.0),
            flesh: 0.0,
            grain: 0.0,
        }
    })
}
