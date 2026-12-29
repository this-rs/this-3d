//! The surface that is drawn: the faces of the model, each cut in four and rounded (Catmull and Clark), as many times as is wished. Every point of it is a sum of a
//! few points of the model, always the same: what moves the model — a gene, a smile — moves it by the same sums.

use crate::model::{Part, Quad, Shape};
use glam::{Vec2, Vec3};
use std::collections::HashMap;

/// For each point, the points of the model it comes from and the part of each.
#[derive(Debug, Clone)]
pub struct Sums {
    first: Vec<u32>,
    who: Vec<u32>,
    part: Vec<f32>,
}

impl Sums {
    fn from(rows: Vec<Vec<(u32, f32)>>) -> Self {
        let mut s = Self {
            first: vec![0],
            who: Vec::new(),
            part: Vec::new(),
        };
        for r in rows {
            for (w, p) in r {
                s.who.push(w);
                s.part.push(p);
            }
            s.first.push(s.who.len() as u32);
        }
        s
    }
    pub fn len(&self) -> usize {
        self.first.len() - 1
    }
    pub fn is_empty(&self) -> bool {
        self.len() == 0
    }
    pub fn row(&self, i: usize) -> impl Iterator<Item = (u32, f32)> + '_ {
        let r = self.first[i] as usize..self.first[i + 1] as usize;
        self.who[r.clone()]
            .iter()
            .copied()
            .zip(self.part[r].iter().copied())
    }
    pub fn apply(&self, p: &[Vec3]) -> Vec<Vec3> {
        (0..self.len())
            .map(|i| self.row(i).map(|(w, k)| p[w as usize] * k).sum())
            .collect()
    }
    pub fn values(&self, p: &[f32]) -> Vec<f32> {
        (0..self.len())
            .map(|i| self.row(i).map(|(w, k)| p[w as usize] * k).sum())
            .collect()
    }
    /// A shape that moves a few points of the model, on this surface.
    pub fn shape(&self, s: &Shape, points: usize) -> Vec<(u32, Vec3)> {
        let mut by = vec![Vec3::ZERO; points];
        for (i, d) in s.at.iter().zip(&s.by) {
            by[*i as usize] = *d;
        }
        (0..self.len())
            .filter_map(|i| {
                let d: Vec3 = self.row(i).map(|(w, k)| by[w as usize] * k).sum();
                (d.length() > 1e-5).then_some((i as u32, d))
            })
            .collect()
    }
}

pub struct Surface {
    pub sums: Sums,
    pub quads: Vec<Quad>,
    pub uv: Vec<Vec2>,
}

/// Cuts and rounds these faces `times` times. `points`: how many points the model has.
pub fn rounded(quads: &[Quad], uv: &[Vec2], points: usize, times: usize) -> Surface {
    let mut s = Surface {
        sums: Sums::from((0..points as u32).map(|i| vec![(i, 1.0)]).collect()),
        quads: quads.to_vec(),
        uv: uv.to_vec(),
    };
    for _ in 0..times {
        s = finer(&s, &|_, _| true);
    }
    s
}

/// Cuts and rounds, once more, the faces that are told of (by their part and the middle of their place on the picture); the others stay, and still join.
pub fn finer(s: &Surface, which: &dyn Fn(Part, Vec2) -> bool) -> Surface {
    finer_by_quad(s, &|q, uv| which(q.part, uv))
}

fn corners(q: &Quad) -> usize {
    if q.at[3] == q.at[2] { 3 } else { 4 }
}

pub(crate) fn finer_by_quad(s: &Surface, which: &dyn Fn(&Quad, Vec2) -> bool) -> Surface {
    let n = s.sums.len();
    let cut: Vec<bool> = s
        .quads
        .iter()
        .map(|q| {
            let k = corners(q);
            which(
                q,
                q.uv[..k].iter().map(|i| s.uv[*i as usize]).sum::<Vec2>() / k as f32,
            )
        })
        .collect();
    // (A point that a face left whole shares does not move.)
    let mut held = vec![false; n];
    for (q, c) in s.quads.iter().zip(&cut) {
        if !c {
            for a in q.at {
                held[a as usize] = true;
            }
        }
    }
    // Each edge: the faces on both sides of it, and its rank.
    let mut edges: HashMap<(u32, u32), (usize, Vec<usize>)> = HashMap::new();
    let mut order: Vec<(u32, u32)> = Vec::new();
    for (f, q) in s.quads.iter().enumerate() {
        let k = corners(q);
        for i in 0..k {
            let (a, b) = (q.at[i], q.at[(i + 1) % k]);
            let key = (a.min(b), a.max(b));
            let e = edges.entry(key).or_insert_with(|| {
                order.push(key);
                (order.len() - 1, Vec::new())
            });
            e.1.push(f);
        }
    }
    // In the points of the level before: first those of the vertices, then of the edges, then of the faces.
    type Row = Vec<(u32, f32)>;
    let face = |f: usize| -> Row {
        let q = &s.quads[f];
        let k = corners(q);
        q.at[..k].iter().map(|a| (*a, 1.0 / k as f32)).collect()
    };
    let (mut around, mut rims) = (
        vec![(0u32, Vec::<(u32, f32)>::new()); n],
        vec![Vec::<u32>::new(); n],
    );
    for (f, q) in s.quads.iter().enumerate() {
        let k = corners(q);
        for a in &q.at[..k] {
            let e = &mut around[*a as usize];
            e.0 += 1;
            e.1.extend(face(f));
        }
    }
    let mut across = vec![Vec::<u32>::new(); n];
    for key in &order {
        let e = &edges[key];
        if e.1.len() == 1 {
            rims[key.0 as usize].push(key.1);
            rims[key.1 as usize].push(key.0);
        }
        across[key.0 as usize].push(key.1);
        across[key.1 as usize].push(key.0);
    }
    let mut rows: Vec<Row> = Vec::with_capacity(n + order.len() + s.quads.len());
    for v in 0..n {
        let me = v as u32;
        rows.push(if across[v].is_empty() || held[v] {
            vec![(me, 1.0)]
        } else if rims[v].len() == 2 {
            vec![(me, 0.75), (rims[v][0], 0.125), (rims[v][1], 0.125)]
        } else if !rims[v].is_empty() || around[v].0 < 3 {
            vec![(me, 1.0)]
        } else {
            let k = around[v].0 as f32;
            let mut r: Row = vec![(me, (k - 3.0) / k + 1.0 / k)];
            r.extend(around[v].1.iter().map(|(w, p)| (*w, p / (k * k))));
            r.extend(across[v].iter().map(|w| (*w, 1.0 / (k * k))));
            r
        });
    }
    for key in &order {
        let e = &edges[key];
        rows.push(if e.1.len() == 2 && e.1.iter().all(|f| cut[*f]) {
            let mut r = vec![(key.0, 0.25), (key.1, 0.25)];
            for f in &e.1 {
                r.extend(face(*f).into_iter().map(|(w, p)| (w, p * 0.25)));
            }
            r
        } else {
            vec![(key.0, 0.5), (key.1, 0.5)]
        });
    }
    for f in 0..s.quads.len() {
        rows.push(face(f));
    }
    // And from there in the points of the model.
    let mut to = Vec::with_capacity(rows.len());
    for r in rows {
        let mut whole: Row = Vec::new();
        for (w, k) in r {
            for (x, p) in s.sums.row(w as usize) {
                match whole.iter_mut().find(|y| y.0 == x) {
                    Some(y) => y.1 += p * k,
                    None => whole.push((x, p * k)),
                }
            }
        }
        to.push(whole);
    }
    let mut uv = s.uv.clone();
    let mut middles: HashMap<(u32, u32), u32> = HashMap::new();
    let mut middle = |uv: &mut Vec<Vec2>, a: u32, b: u32| {
        *middles.entry((a.min(b), a.max(b))).or_insert_with(|| {
            let m = (uv[a as usize] + uv[b as usize]) * 0.5;
            uv.push(m);
            uv.len() as u32 - 1
        })
    };
    let mut quads = Vec::with_capacity(s.quads.len() * 4);
    for (f, q) in s.quads.iter().enumerate() {
        if !cut[f] {
            quads.push(*q);
            continue;
        }
        let k = corners(q);
        let edge = |i: usize| {
            let (a, b) = (q.at[i % k], q.at[(i + 1) % k]);
            (n + edges[&(a.min(b), a.max(b))].0) as u32
        };
        let mids: Vec<u32> = (0..k)
            .map(|i| middle(&mut uv, q.uv[i], q.uv[(i + 1) % k]))
            .collect();
        let centre = q.uv[..k].iter().map(|i| uv[*i as usize]).sum::<Vec2>() / k as f32;
        uv.push(centre);
        let c = uv.len() as u32 - 1;
        for i in 0..k {
            let before = (i + k - 1) % k;
            quads.push(Quad {
                at: [q.at[i], edge(i), (n + order.len() + f) as u32, edge(before)],
                uv: [q.uv[i], mids[i], c, mids[before]],
                part: q.part,
            });
        }
    }
    // (Points that nothing uses are left out.)
    let mut rank = vec![u32::MAX; to.len()];
    let mut kept = Vec::with_capacity(to.len());
    for a in quads.iter_mut().flat_map(|q| &mut q.at) {
        let r = &mut rank[*a as usize];
        if *r == u32::MAX {
            *r = kept.len() as u32;
            kept.push(std::mem::take(&mut to[*a as usize]));
        }
        *a = *r;
    }
    Surface {
        sums: Sums::from(kept),
        quads,
        uv,
    }
}

/// The normal of every point: the faces around it, by their size.
pub fn normals(p: &[Vec3], quads: &[Quad]) -> Vec<Vec3> {
    let mut n = vec![Vec3::ZERO; p.len()];
    for q in quads {
        let [a, b, c, d] = q.at.map(|i| p[i as usize]);
        let f = (c - a).cross(d - b);
        for i in 0..corners(q) {
            n[q.at[i] as usize] += f;
        }
    }
    n.into_iter().map(|n| n.normalize_or(Vec3::Y)).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_cube_rounds_towards_a_ball_and_sums_add_up() {
        let p: Vec<Vec3> = (0..8)
            .map(|i| Vec3::new((i & 1) as f32, (i >> 1 & 1) as f32, (i >> 2) as f32) * 2.0 - 1.0)
            .collect();
        let q = [
            [0, 2, 3, 1],
            [4, 5, 7, 6],
            [0, 1, 5, 4],
            [2, 6, 7, 3],
            [0, 4, 6, 2],
            [1, 3, 7, 5],
        ]
        .map(|at| Quad {
            at,
            uv: [0, 1, 2, 3],
            part: Part::Face,
        });
        let uv = [Vec2::ZERO, Vec2::X, Vec2::ONE, Vec2::Y];
        let s = rounded(&q, &uv, 8, 3);
        assert_eq!((s.quads.len(), s.sums.len()), (6 * 64, 6 * 64 + 2));
        let r = s.sums.apply(&p);
        let (a, b) = r
            .iter()
            .map(|p| p.length())
            .fold((f32::MAX, 0.0f32), |(a, b), r| (a.min(r), b.max(r)));
        assert!(a > 0.8 && b < 1.0, "{a} {b}");
        for i in 0..s.sums.len() {
            assert!((s.sums.row(i).map(|x| x.1).sum::<f32>() - 1.0).abs() < 1e-5);
        }
        assert!(
            normals(&r, &s.quads)
                .iter()
                .zip(&r)
                .all(|(n, p)| n.dot(p.normalize()) > 0.95)
        );
        // The place in the picture runs straight between the corners it had.
        // Cut again on one side only: it still joins, point for point.
        let t = finer(&rounded(&q, &uv, 8, 2), &|_, at| at.x < 0.5);
        let r = t.sums.apply(&p);
        let mut edges: HashMap<(u32, u32), u32> = HashMap::new();
        for q in &t.quads {
            for i in 0..4 {
                let (a, b) = (q.at[i], q.at[(i + 1) % 4]);
                *edges.entry((a.min(b), a.max(b))).or_default() += 1;
            }
        }
        for ((a, b), n) in &edges {
            if *n == 1 {
                let (a, b) = (r[*a as usize], r[*b as usize]);
                assert!(
                    r.iter().any(|m| m.distance((a + b) * 0.5) < 1e-6)
                        || edges.iter().any(|((c, d), _)| {
                            let (c, d) = (r[*c as usize], r[*d as usize]);
                            [c, d]
                                .iter()
                                .any(|e| e.distance(a) < 1e-6 || e.distance(b) < 1e-6)
                                && ((c + d) * 0.5 - a)
                                    .length()
                                    .min(((c + d) * 0.5 - b).length())
                                    < 1e-6
                        }),
                    "an edge that nothing meets"
                );
            }
        }
        assert!(
            s.uv.iter()
                .all(|u| (0.0..=1.0).contains(&u.x) && (0.0..=1.0).contains(&u.y))
        );
    }
}
