//! The mason: cuts stones one by one and lays them on a surface that is told. A wall, a vault, a paving are
//! courses of stones with worn edges, whose joints are shared; a rib, a voussoir, a step are a profile that
//! follows a line, cut stone by stone; a pillar is a profile turned on a lathe.
//!
//! Two neighbouring stones end on the same edge, at the bottom of the joint: nothing opens between them. Along a course the
//! joints of the next one fall elsewhere, so the stones of a sheet are all decided before the first is laid: the edge between
//! two courses is cut wherever one or the other has a joint, and both go through the same points, even where the sheet turns.

use crate::bond::{Rules, Sheet as Board, bond};
use crate::noise::{Dice, hash, unit, value3};
use crate::shapes::Mesh;
use glam::Vec3;
use std::collections::HashMap;

/// How a stone is cut, in metres.
#[derive(Debug, Clone, Copy)]
pub struct Cutting {
    /// From what length to what length.
    pub long: [f32; 2],
    /// The depth of the joint, the width of the worn edge, the bumps of its face.
    pub joint: f32,
    pub edge: f32,
    pub bump: f32,
    pub tone: Vec3,
    /// Of a hundred stones, how many take two courses.
    pub tall: f32,
    /// Where the sheet turns along its courses: how far apart are the points through which its edges and its faces follow it. 0: it is straight along them.
    pub turns: f32,
}

/// A stone that is decided: along the course at its bottom then at its top (which may lean), across it, and whether it is above the cut.
#[derive(Debug, Clone, Copy)]
struct Due {
    low: [f32; 2],
    high: [f32; 2],
    b: [f32; 2],
    up_high: bool,
}

/// A stretch of a course, to be filled with stones.
#[derive(Debug, Clone, Copy)]
struct Course {
    b: [f32; 2],
    left: [f32; 2],
    right: [f32; 2],
    up_high: bool,
}

/// The triangles between two lines of vertices, each with how far along it stands (0 to 1).
fn between_lines(low: &[(u32, f32)], high: &[(u32, f32)], face: &mut impl FnMut(u32, u32, u32)) {
    let (mut i, mut j) = (0, 0);
    let on = |l: &[(u32, f32)], k: usize| l.get(k + 1).map_or(f32::INFINITY, |n| l[k].1 + n.1);
    while i + 1 < low.len() || j + 1 < high.len() {
        if on(low, i) <= on(high, j) {
            face(low[i].0, low[i + 1].0, high[j].0);
            i += 1;
        } else {
            face(low[i].0, high[j + 1].0, high[j].0);
            j += 1;
        }
    }
}

fn face_of(m: &mut Mesh, straight: bool, [a, b, c]: [u32; 3]) {
    m.indices
        .extend(if straight { [a, b, c] } else { [a, c, b] });
}

/// A surface that is covered with stones: the point and its normal at this place (in metres, along the courses then across).
pub type Sheet<'a> = &'a dyn Fn(f32, f32) -> (Vec3, Vec3);

/// A line that a profile follows: its points, what is beside it, what is in front of it.
#[derive(Debug, Clone, Default)]
pub struct Line {
    p: Vec<Vec3>,
    u: Vec<Vec3>,
    v: Vec<Vec3>,
    l: Vec<f32>,
}
impl Line {
    pub fn new(points: impl IntoIterator<Item = (Vec3, Vec3, Vec3)>) -> Self {
        let mut s = Line::default();
        for (p, u, v) in points {
            let l =
                s.p.last()
                    .map_or(0.0, |q| s.l[s.l.len() - 1] + q.distance(p));
            if s.p.last().is_some_and(|q| q.distance(p) < 1e-4) {
                continue;
            }
            s.p.push(p);
            s.u.push(u);
            s.v.push(v);
            s.l.push(l);
        }
        s
    }
    pub fn length(&self) -> f32 {
        self.l.last().copied().unwrap_or(0.0)
    }
    fn at(&self, l: f32) -> (Vec3, Vec3, Vec3) {
        let i = self
            .l
            .partition_point(|x| *x < l)
            .clamp(1, self.l.len() - 1);
        let t = ((l - self.l[i - 1]) / (self.l[i] - self.l[i - 1]).max(1e-6)).clamp(0.0, 1.0);
        let m = |x: &[Vec3]| x[i - 1].lerp(x[i], t);
        (
            m(&self.p),
            m(&self.u).normalize_or(Vec3::X),
            m(&self.v).normalize_or(Vec3::Y),
        )
    }
}

/// A ring of a turned profile: its height, its radius (as a share of that of the shaft), and how much its plan is the octagon rather than that of the shaft.
#[derive(Debug, Clone, Copy)]
pub struct Ring(pub f32, pub f32, pub f32);

/// `far`: the same stones, without their edges — what is seen of them from afar, and what casts their shadow (under the cut, then above it).
pub struct Mason {
    pub low: Mesh,
    pub high: Mesh,
    pub far: [Mesh; 2],
    pub a: Dice,
    pub up_high: bool,
    /// The height where a profile that rises goes above the cut.
    pub cut: f32,
    /// The sheet in hand, that `lay` lays: its courses, and the stones that are decided.
    courses: Vec<Course>,
    due: Vec<Due>,
    /// At the ends of the sheet it meets another one, across: whether its first course ends there with long stones, those of the other being short; course after
    /// course they take turns.
    pub corner: Option<bool>,
    /// How many sheets had no stones that keep to the rules, and were laid without.
    pub loose: usize,
    /// How far around the circle the last stone was, that all of them are told by.
    told: u32,
}
impl Mason {
    pub fn new(seed: u64) -> Self {
        Mason {
            low: Mesh::default(),
            high: Mesh::default(),
            far: Default::default(),
            a: Dice::new(seed),
            up_high: false,
            cut: f32::INFINITY,
            courses: Vec::new(),
            due: Vec::new(),
            corner: None,
            loose: 0,
            told: hash(seed as i32, (seed >> 32) as i32, 0x57),
        }
    }
    /// The tone of a stone: none has quite that of its neighbour.
    fn tone(&mut self, tone: Vec3) -> (Vec3, f32) {
        let a = &mut self.a;
        let light = (1.0 + 0.17 * a.sign()) * if a.draw() < 0.09 { 0.76 } else { 1.0 };
        let warm = a.sign();
        // The weight of a vertex, negative, says which piece of the matter this stone shows, and which stone it is: see `Mesh`. (Steps of the golden
        // section around a circle never come near a place again: of three million stones no two have the same.)
        self.told = self.told.wrapping_add(0x9E37_79B1);
        let weight = -(0.03 + 0.44 * unit(self.told));
        (
            tone * light * Vec3::new(1.0 + 0.045 * warm, 1.0, 1.0 - 0.07 * warm),
            weight,
        )
    }
    /// Covers a stretch of a course: from `b[0]` to `b[1]` between two limits (each at the bottom, then at the top). `lay` fills it, with all the others.
    pub fn course(&mut self, b: [f32; 2], left: [f32; 2], right: [f32; 2]) {
        self.courses.push(Course {
            b,
            left,
            right,
            up_high: self.up_high,
        });
    }
    /// Which stones fill the courses: see [`crate::bond`].
    fn decide(&mut self, cut: &Cutting) {
        let courses = std::mem::take(&mut self.courses);
        let mut beds: Vec<[f32; 2]> = courses.iter().map(|c| c.b).collect();
        beds.sort_by(|a, b| a[0].total_cmp(&b[0]));
        beds.dedup();
        let square = cut.long[0] / 5.0;
        let origin = (courses.iter()).fold(f32::INFINITY, |m, c| m.min(c.left[0]).min(c.left[1]));
        // Each stretch by its squares; one that has none is a stone by itself.
        let mut stretches: Vec<Vec<([usize; 2], Course)>> = vec![Vec::new(); beds.len()];
        for c in courses {
            let of = |x: f32| ((x - origin) / square).round().max(0.0) as usize;
            let ends = [of(c.left[0].max(c.left[1])), of(c.right[0].min(c.right[1]))];
            if ends[0] < ends[1] {
                let row = beds.iter().position(|b| *b == c.b).unwrap_or(0);
                stretches[row].push((ends, c));
            } else {
                self.due.push(Due {
                    low: [c.left[0], c.right[0].max(c.left[0])],
                    high: [c.left[1], c.right[1].max(c.left[1])],
                    b: c.b,
                    up_high: c.up_high,
                });
            }
        }
        let wide = stretches
            .iter()
            .flatten()
            .map(|(e, _)| e[1])
            .max()
            .unwrap_or(0);
        let own = |r: usize, c: usize| stretches[r].iter().find(|(e, _)| (e[0]..e[1]).contains(&c));
        let inside = |r: usize, c: usize| own(r, c).is_some();
        // A stone takes two courses only where they are level and neither low nor high together, and never at the end of a stretch, that may lean.
        let kept = |r: usize, c: usize| {
            let (a, b) = (beds[r - 1], beds[r]);
            let joined = a[1] == b[0] && b[1] - a[0] < 0.75 && (a[1] - a[0]).min(b[1] - b[0]) > 0.2;
            let whole = [r - 1, r]
                .iter()
                .all(|r| own(*r, c).is_some_and(|(e, _)| c > e[0] && c + 1 < e[1]));
            cut.tall == 0.0
                || !joined
                || !whole
                || own(r - 1, c).map(|x| x.1.up_high) != own(r, c).map(|x| x.1.up_high)
        };
        let corner = self.corner;
        let ends = |r: usize| [corner.map(|first| first == (r % 2 == 0)); 2];
        let sheet = Board {
            size: [wide, beds.len()],
            inside: &inside,
            kept: &kept,
            ends: &ends,
        };
        let rules = Rules {
            long: [5, (cut.long[1] / square).round() as usize],
            high: [1, 2],
            last: 3,
            over: 2,
            run: None,
            slab: None,
            tall: cut.tall,
        };
        let stones = bond(&sheet, &rules, &mut self.a).or_else(|| {
            self.loose += 1;
            bond(
                &Board {
                    ends: &|_| [None; 2],
                    ..sheet
                },
                &Rules {
                    over: 1,
                    last: 1,
                    ..rules
                },
                &mut self.a,
            )
        });
        // (The squares are not seen: each line of joints is a little beside them, the same for all that end there.)
        let seed = (self.a.draw() * 1e6) as u32;
        let line =
            |c: usize| origin + square * (c as f32 + 0.44 * (unit(hash(c as i32, 11, seed)) - 0.5));
        for s in stones.unwrap_or_default() {
            let (row, top) = (s.across[0], s.across[1] - 1);
            let Some((e, c)) = own(row, s.along[0]) else {
                continue;
            };
            let left = if s.along[0] == e[0] {
                c.left
            } else {
                [line(s.along[0]); 2]
            };
            let right = if s.along[1] == e[1] {
                c.right
            } else {
                [line(s.along[1]); 2]
            };
            self.due.push(Due {
                low: [left[0], right[0]],
                high: [left[1], right[1]],
                b: [beds[row][0], beds[top][1]],
                up_high: c.up_high,
            });
        }
    }
    /// Paves a floor, from one corner to the other: slabs of many sizes, whose joints stop at one another.
    pub fn pave(&mut self, at: Sheet, low: [f32; 2], high: [f32; 2], cut: &Cutting) {
        let square = cut.long[0] / 3.0;
        let size = [0, 1].map(|k| ((high[k] - low[k]) / square).round().max(2.0) as usize);
        let rules = Rules {
            long: [2, 5],
            high: [2, 4],
            last: 1,
            over: 1,
            run: Some([14, 10]),
            slab: Some([5, 4]),
            tall: 0.0,
        };
        let sheet = Board {
            size,
            inside: &|_, _| true,
            kept: &|_, _| false,
            ends: &|_| [None; 2],
        };
        let stones = bond(&sheet, &rules, &mut self.a).or_else(|| {
            self.loose += 1;
            bond(
                &sheet,
                &Rules {
                    run: None,
                    slab: None,
                    ..rules
                },
                &mut self.a,
            )
        });
        let seed = (self.a.draw() * 1e6) as u32;
        let line = |k: usize, c: usize| {
            let step = (high[k] - low[k]) / size[k] as f32;
            let off = if c == 0 || c == size[k] {
                0.0
            } else {
                0.4 * (unit(hash(c as i32, k as i32, seed)) - 0.5)
            };
            low[k] + step * (c as f32 + off)
        };
        for s in stones.unwrap_or_default() {
            let along = s.along.map(|c| line(0, c));
            self.due.push(Due {
                low: along,
                high: along,
                b: s.across.map(|r| line(1, r)),
                up_high: self.up_high,
            });
        }
        self.lay(at, cut);
    }
    /// Lays on this sheet all the stones that are decided for it, all cut the same way: were it a course's own affair, two that touch
    /// could follow the sheet through other points, or have joints of another depth, and open between them.
    pub fn lay(&mut self, at: Sheet, cut: &Cutting) {
        if !self.courses.is_empty() {
            self.decide(cut);
        }
        let due = std::mem::take(&mut self.due);
        // Where the edge at each height is cut, by the joints of the course below as by those of the course above.
        let mut cuts: HashMap<u32, Vec<f32>> = HashMap::new();
        for d in &due {
            for (b, ends) in [(d.b[0], d.low), (d.b[1], d.high)] {
                cuts.entry(b.to_bits()).or_default().extend(ends);
            }
        }
        // And each upright side, by the beds that end there.
        let mut sides: HashMap<u32, Vec<f32>> = HashMap::new();
        for d in &due {
            for k in 0..2 {
                if d.low[k] == d.high[k] {
                    sides.entry(d.low[k].to_bits()).or_default().extend(d.b);
                }
            }
        }
        for d in &due {
            let side = |k: usize| -> Vec<f32> {
                if d.low[k] != d.high[k] {
                    return Vec::new();
                }
                let mut l = sides[&d.low[k].to_bits()].clone();
                l.retain(|b| *b > d.b[0] && *b < d.b[1]);
                l.sort_by(f32::total_cmp);
                l.dedup();
                l
            };
            let edge = |b: f32, [start, end]: [f32; 2]| -> Vec<f32> {
                let mut l = vec![start, end];
                l.extend(&cuts[&b.to_bits()]);
                if cut.turns > 0.0 {
                    let (from, to) = (start / cut.turns, end / cut.turns);
                    l.extend(
                        (from.floor() as i32..=to.ceil() as i32).map(|k| k as f32 * cut.turns),
                    );
                }
                l.retain(|x| (start..=end).contains(x));
                l.sort_by(f32::total_cmp);
                l.dedup();
                l
            };
            self.stone(
                at,
                d,
                cut,
                [edge(d.b[0], d.low), edge(d.b[1], d.high)],
                [side(0), side(1)],
            );
        }
    }
    /// A stone whose face follows the sheet. `edges`: where its bottom and its top go through the points they share with the stones below and above; `sides`: the
    /// same for its left and its right.
    fn stone(
        &mut self,
        at: Sheet,
        d: &Due,
        t: &Cutting,
        edges: [Vec<f32>; 2],
        sides: [Vec<f32>; 2],
    ) {
        let (low, high, b) = (d.low, d.high, d.b);
        let (la, lb) = ((low[1] - low[0] + high[1] - high[0]) / 2.0, b[1] - b[0]);
        if la < 0.025 || lb < 0.02 {
            return;
        }
        let e = t.edge.min(la * 0.28).min(lb * 0.28);
        let lines = |l: f32, pitch: f32| {
            let n = (l / pitch).round().clamp(1.0, 24.0) as usize;
            let k = e / l;
            (0..=n)
                .map(move |i| k + (1.0 - 2.0 * k) * i as f32 / n as f32)
                .collect::<Vec<f32>>()
        };
        let along = if t.turns > 0.0 {
            t.turns
        } else {
            (la / 5.0).max(0.5)
        };
        let (us, vs) = (lines(la, along), lines(lb, 0.5));
        let (tone, weight) = self.tone(t.tone);
        let a = &mut self.a;
        let seed = (a.draw() * 1.0e6) as u32;
        let (pu, pv) = (a.sign() * t.bump * 1.6, a.sign() * t.bump * 1.6);
        let hollow = if a.draw() < 0.06 {
            -t.joint * a.between(0.3, 1.0)
        } else {
            0.0
        };
        let (nu, nv) = (us.len(), vs.len());
        let m = if d.up_high {
            &mut self.high
        } else {
            &mut self.low
        };
        let since = m.mark();
        let spot_at = |u: f32, v: f32| {
            let (g, d) = (
                low[0] + (high[0] - low[0]) * v,
                low[1] + (high[1] - low[1]) * v,
            );
            at(g + (d - g) * u, b[0] + lb * v)
        };
        // Its outline at the bottom of the joint, through the points that neighbouring stones share; then the face, set back by a worn edge.
        // (The sheet is asked for each point by the very numbers that the neighbour has: both get the same one, to the last bit.)
        let outline =
            |m: &mut Mesh, k: usize, depth: f32, tone: Vec3, weight: f32| -> Vec<(u32, f32)> {
                let [start, end] = [low, high][k];
                edges[k]
                    .iter()
                    .map(|x| {
                        let (p, n) = at(*x, b[k]);
                        let p = p - n * depth;
                        let v = m.vertex(p, n, tone, weight);
                        (v, (x - start) / (end - start).max(1e-9))
                    })
                    .collect()
            };
        // The points of its left or its right between those two, and how far up they are.
        let beside =
            |m: &mut Mesh, k: usize, depth: f32, tone: Vec3, weight: f32| -> Vec<(u32, f32)> {
                (sides[k].iter())
                    .map(|y| {
                        let (p, n) = at(low[k], *y);
                        let v = m.vertex(p - n * depth, n, tone, weight);
                        (v, (y - b[0]) / lb)
                    })
                    .collect()
            };
        let f = m.count();
        for (j, v) in vs.iter().enumerate() {
            for (i, u) in us.iter().enumerate() {
                let (ru, rv) = (i == 0 || i == nu - 1, j == 0 || j == nv - 1);
                let (mut u, mut v) = (*u, *v);
                let (x, y) = (0.5 - u, 0.5 - v);
                let (mut h, mut c) = (hollow + pu * (u - 0.5) * 2.0 + pv * (v - 0.5) * 2.0, 1.0);
                if ru || rv {
                    // The edge is worn here, sharp there; one corner in seven is gone. (Never as far as the middle: a thin stone would fold.)
                    let wear = a.draw() * 0.9 * e;
                    let push = |t: f32, toward: f32, start: f32| {
                        let m = 0.5 - 0.1 * toward.signum();
                        if toward > 0.0 {
                            (t + start).min(m)
                        } else {
                            (t - start).max(m)
                        }
                    };
                    if ru {
                        u = push(u, x, wear / la);
                    }
                    if rv {
                        v = push(v, y, wear / lb);
                    }
                    h -= a.draw() * 0.3 * t.joint;
                    c = 0.94;
                    if ru && rv && a.draw() < 0.15 {
                        u = push(u, x, 1.4 * e / la);
                        v = push(v, y, 1.4 * e / lb);
                        h -= 0.55 * t.joint;
                        c = 0.8;
                    }
                } else {
                    h += t.bump;
                }
                let (p, n) = spot_at(u, v);
                h += 1.6 * t.bump * (value3((p * 5.0).to_array(), seed) - 0.5);
                let p = p + n * h.max(-t.joint * 0.9);
                m.vertex(p, n, tone * c, weight);
            }
        }
        let (p0, pa, pb, n) = {
            let q = spot_at(0.5, 0.5);
            (q.0, spot_at(0.6, 0.5).0, spot_at(0.5, 0.6).0, q.1)
        };
        let straight = (pa - p0).cross(pb - p0).dot(n) > 0.0;
        let l = nu as u32;
        let h = nv as u32 - 1;
        // The mortar, from the outline to the face: vertices of its own, for a stone ends where its joint begins.
        let lime = weight - 0.5;
        let bottom = outline(m, 0, t.joint, Vec3::ONE, lime);
        let top = outline(m, 1, t.joint, Vec3::ONE, lime);
        let mut twin = |k: u32| {
            let at = k as usize * crate::shapes::STRIDE;
            let v: [f32; 6] = std::array::from_fn(|i| m.vertices[at + i]);
            let (p, n) = (Vec3::from_slice(&v), Vec3::from_slice(&v[3..]));
            m.vertex(p, n, Vec3::ONE, lime)
        };
        let mut row = |j: u32| -> Vec<(u32, f32)> {
            (0..l)
                .map(|i| (twin(f + j * l + i), us[i as usize]))
                .collect()
        };
        let (low_row, high_row) = (row(0), row(h));
        let mut column = |i: usize| -> Vec<(u32, f32)> {
            let mut c: Vec<_> = (1..h)
                .map(|j| (twin(f + j * l + i as u32), vs[j as usize]))
                .collect();
            c.insert(0, (low_row[i].0, vs[0]));
            c.push((high_row[i].0, vs[h as usize]));
            c
        };
        let (left_column, right_column) = (column(0), column(nu - 1));
        let turned = |l: &[(u32, f32)]| -> Vec<(u32, f32)> {
            l.iter().rev().map(|(k, x)| (*k, 1.0 - x)).collect()
        };
        let mut up = |k: usize, foot: u32, head: u32| {
            let mut l = vec![(foot, 0.0)];
            l.extend(beside(m, k, t.joint, Vec3::ONE, lime));
            l.push((head, 1.0));
            l
        };
        let left = turned(&up(0, bottom[0].0, top[0].0));
        let right = up(1, bottom[bottom.len() - 1].0, top[top.len() - 1].0);
        let mut face = |a: u32, b: u32, c: u32| {
            if straight {
                m.indices.extend([a, b, c]);
            } else {
                m.indices.extend([a, c, b]);
            }
        };
        for j in 0..h {
            for i in 0..l - 1 {
                let k = f + j * l + i;
                face(k, k + 1, k + l + 1);
                face(k, k + l + 1, k + l);
            }
        }
        between_lines(&bottom, &low_row, &mut face);
        between_lines(&right, &right_column, &mut face);
        between_lines(&turned(&top), &turned(&high_row), &mut face);
        between_lines(&left, &turned(&left_column), &mut face);
        m.smooth(since);
        // From afar: the same outline, level with the wall, of the mean tone of the stone and its joints.
        let far = &mut self.far[usize::from(d.up_high)];
        let bottom = outline(far, 0, 0.0, tone, weight);
        let top = outline(far, 1, 0.0, tone, weight);
        if sides.iter().all(Vec::is_empty) {
            between_lines(&bottom, &top, &mut |a, b, c| {
                face_of(far, straight, [a, b, c])
            });
            return;
        }
        // (Around its middle, where something ends on one of its sides.)
        let mut around: Vec<u32> = bottom.iter().map(|x| x.0).collect();
        around.extend(beside(far, 1, 0.0, tone, weight).iter().map(|x| x.0));
        around.extend(top.iter().rev().map(|x| x.0));
        around.extend(beside(far, 0, 0.0, tone, weight).iter().rev().map(|x| x.0));
        let middle = far.vertex(p0, n, tone, weight);
        for k in 0..around.len() {
            face_of(
                far,
                straight,
                [middle, around[k], around[(k + 1) % around.len()]],
            );
        }
    }
    /// A profile (beside, in front) that follows a line, cut into stones of about this length.
    pub fn follow(&mut self, line: &Line, pitch: f32, profile: &[[f32; 2]], edge: f32, tone: Vec3) {
        let total = line.length();
        if total < 0.02 {
            return;
        }
        let k = profile.len();
        let normals: Vec<[f32; 2]> = (0..k)
            .map(|i| {
                let (a, b) = (profile[i.saturating_sub(1)], profile[(i + 1).min(k - 1)]);
                let (x, y) = (b[0] - a[0], b[1] - a[1]);
                let l = x.hypot(y).max(1e-6);
                [-y / l, x / l]
            })
            .collect();
        let n = (total / pitch).round().max(1.0) as usize;
        for i in 0..n {
            let (l0, l1) = (
                total * i as f32 / n as f32,
                total * (i + 1) as f32 / n as f32,
            );
            let e = (0.6 * edge).min((l1 - l0) * 0.2);
            let (tone, weight) = self.tone(tone);
            let (dx, dv) = (self.a.sign() * 0.003, self.a.sign() * 0.004);
            let above = self.up_high || line.at((l0 + l1) / 2.0).0.y > self.cut;
            let m = if above { &mut self.high } else { &mut self.low };
            let since = m.mark();
            // (A rib is seen from below: a chord for each stone is enough. What frames an opening is seen from near.)
            let middles = if l1 - l0 > 0.5 {
                3
            } else {
                usize::from(k > 10)
            };
            let rings: Vec<(f32, bool)> = std::iter::once((l0, true))
                .chain([(l0 + e, false)])
                .chain(
                    (1..=middles)
                        .map(|q| (l0 + (l1 - l0) * q as f32 / (middles + 1) as f32, false)),
                )
                .chain([(l1 - e, false), (l1, true)])
                .collect();
            for (l, border) in &rings {
                let (p, u, v) = line.at(*l);
                for (q, nn) in profile.iter().zip(&normals) {
                    let r = if *border { -edge * 0.5 } else { 0.0 };
                    let here = p
                        + u * (q[0] + nn[0] * r + if *border { 0.0 } else { dx })
                        + v * (q[1] + nn[1] * r + if *border { 0.0 } else { dv });
                    let normal = (u * nn[0] + v * nn[1]).normalize_or(v);
                    m.vertex(here, normal, tone * if *border { 0.8 } else { 1.0 }, weight);
                }
            }
            let (p, u, v) = line.at((l0 + l1) / 2.0);
            let straight = u.cross(line.at(l1).0 - p).dot(v) > 0.0;
            for c in 0..rings.len() as u32 - 1 {
                for i in 0..k as u32 - 1 {
                    let a = since.0 + c * k as u32 + i;
                    let q = [a, a + 1, a + k as u32 + 1, a + k as u32];
                    if straight {
                        m.indices.extend([q[0], q[1], q[2], q[0], q[2], q[3]]);
                    } else {
                        m.indices.extend([q[0], q[2], q[1], q[0], q[3], q[2]]);
                    }
                }
            }
            m.smooth(since);
            // From afar: five points of the profile, from one end of the stone to the other.
            let m = &mut self.far[usize::from(above)];
            let base = m.count();
            for l in [l0, l1] {
                let (p, u, v) = line.at(l);
                for j in 0..5 {
                    let i = j * (k - 1) / 4;
                    let (q, nn) = (profile[i], normals[i]);
                    let (here, n) = (
                        p + u * q[0] + v * q[1],
                        (u * nn[0] + v * nn[1]).normalize_or(v),
                    );
                    m.vertex(here, n, tone * 0.94, weight);
                }
            }
            for i in 0..4 {
                let q = [base + i, base + i + 1, base + i + 6, base + i + 5];
                if straight {
                    m.indices.extend([q[0], q[1], q[2], q[0], q[2], q[3]]);
                } else {
                    m.indices.extend([q[0], q[2], q[1], q[0], q[3], q[2]]);
                }
            }
        }
    }
    /// Turned stones, one on the other: to each its rings. `plan`: the radius of the shaft by angle.
    pub fn turn(
        &mut self,
        c: Vec3,
        radius: f32,
        sides: u32,
        plan: &dyn Fn(f32) -> f32,
        stones: &[&[Ring]],
        tone: Vec3,
    ) {
        let eight = |t: f32| {
            let q = std::f32::consts::FRAC_PI_4;
            let d = (t + q / 2.0).rem_euclid(q) - q / 2.0;
            (q / 2.0).cos() / d.cos()
        };
        for p in stones {
            let (tone, weight) = self.tone(tone);
            let m = if self.up_high {
                &mut self.high
            } else {
                &mut self.low
            };
            let since = m.mark();
            for (k, Ring(y, r, oct)) in p.iter().enumerate() {
                // (The first and the last ring of a stone are at the bottom of their joint.)
                let joint = if k == 0 || k + 1 == p.len() { 0.8 } else { 1.0 };
                for i in 0..=sides {
                    let t = i as f32 / sides as f32 * std::f32::consts::TAU;
                    let (s, co) = t.sin_cos();
                    let here = c
                        + Vec3::new(co, 0.0, s)
                            * (radius * r * (plan(t) + (eight(t) - plan(t)) * oct))
                        + Vec3::Y * *y;
                    let n = Vec3::new(co, 0.0, s);
                    m.vertex(here, n, tone * joint, weight);
                }
            }
            let w = sides + 1;
            for k in 0..p.len() as u32 - 1 {
                for i in 0..sides {
                    let a = since.0 + k * w + i;
                    m.indices.extend([a, a + w, a + w + 1, a, a + w + 1, a + 1]);
                }
            }
            m.smooth(since);
            // The seam: both edges have the same normal.
            for k in 0..p.len() as u32 {
                let (a, b) = (
                    (since.0 + k * w) as usize * crate::shapes::STRIDE,
                    (since.0 + k * w + sides) as usize * crate::shapes::STRIDE,
                );
                let n = (Vec3::from_slice(&m.vertices[a + 3..])
                    + Vec3::from_slice(&m.vertices[b + 3..]))
                .normalize_or(Vec3::Y)
                .to_array();
                m.vertices[a + 3..a + 6].copy_from_slice(&n);
                m.vertices[b + 3..b + 6].copy_from_slice(&n);
            }
            // From afar: a third of the sides, one ring in three.
            let m = &mut self.far[usize::from(self.up_high)];
            let since = m.mark();
            let few = (sides / 3).max(6);
            let rings: Vec<&Ring> = p
                .iter()
                .enumerate()
                .filter(|(k, _)| k % 3 == 0 || k + 1 == p.len())
                .map(|x| x.1)
                .collect();
            for Ring(y, r, oct) in &rings {
                for i in 0..=few {
                    let t = i as f32 / few as f32 * std::f32::consts::TAU;
                    let n = Vec3::new(t.cos(), 0.0, t.sin());
                    let here = c
                        + n * (radius
                            * r.max(0.9 * f32::from(*r > 0.5))
                            * (plan(t) + (eight(t) - plan(t)) * oct))
                        + Vec3::Y * *y;
                    m.vertex(here, n, tone * 0.94, weight);
                }
            }
            for k in 0..rings.len() as u32 - 1 {
                for i in 0..few {
                    let a = since.0 + k * (few + 1) + i;
                    m.indices
                        .extend([a, a + few + 1, a + few + 2, a, a + few + 2, a + 1]);
                }
            }
            m.smooth(since);
        }
    }
    /// A block with six faces: its middle, its half sides.
    pub fn block(&mut self, c: Vec3, d: Vec3, edge: f32, tone: Vec3) {
        let f = crate::shapes::soft_box(d.x * 2.0, d.y * 2.0, d.z * 2.0, edge);
        let (tone, weight) = self.tone(tone);
        let turning = glam::Quat::from_rotation_y(self.a.sign() * 0.006)
            * glam::Quat::from_rotation_z(self.a.sign() * 0.004);
        let a = &mut self.a;
        let m = if self.up_high {
            &mut self.high
        } else {
            &mut self.low
        };
        let base = m.count();
        for (p, n) in f.p.iter().zip(&f.n) {
            let (p, n) = (c + turning * *p + *n * 0.15 * edge * a.sign(), turning * *n);
            m.vertex(p, n, tone, weight);
        }
        m.indices.extend(f.f.iter().flatten().map(|i| i + base));
        let (f, m) = (
            crate::shapes::cube(),
            &mut self.far[usize::from(self.up_high)],
        );
        let base = m.count();
        for (p, n) in f.p.iter().zip(&f.n) {
            let (p, n) = (c + turning * (*p * d * 2.0), turning * *n);
            m.vertex(p, n, tone, weight);
        }
        m.indices.extend(f.f.iter().flatten().map(|i| i + base));
    }
}

/// Lines of courses from `start` to `until`, about every `pitch`, that go through each of `forced`.
pub fn beds(a: &mut Dice, start: f32, until: f32, forced: &[f32], pitch: f32) -> Vec<f32> {
    let mut l: Vec<f32> = [start, until]
        .into_iter()
        .chain(
            forced
                .iter()
                .copied()
                .filter(|x| *x > start + 0.03 && *x < until - 0.03),
        )
        .collect();
    l.sort_by(f32::total_cmp);
    l.dedup_by(|a, b| (*a - *b).abs() < 0.02);
    let mut r = vec![l[0]];
    for w in l.windows(2) {
        let n = ((w[1] - w[0]) / pitch).round().max(1.0) as usize;
        let parts: Vec<f32> = (0..n).map(|_| a.between(0.82, 1.2)).collect();
        let total: f32 = parts.iter().sum();
        let mut y = w[0];
        for (k, p) in parts.iter().enumerate() {
            y += p / total * (w[1] - w[0]);
            r.push(if k + 1 == n { w[1] } else { y });
        }
    }
    r
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Nothing opens between two stones, from near as from afar: every edge belongs to two triangles, to the last bit of its two ends,
    /// but for the border of the sheet. On a shaft of stone whose courses turn (their joints fall apart: an arc of 84 cm in one
    /// piece here, in two there, would leave 11 cm between their chords), and on a wall that is not quite straight.
    #[test]
    fn stones_that_touch_share_their_edges() {
        const HIGH: f32 = 2.4;
        let t = Cutting {
            long: [0.42, 0.86],
            joint: 0.016,
            edge: 0.016,
            bump: 0.004,
            tone: Vec3::ONE,
            // (Many that take two courses: another stone's corners are on their sides.)
            tall: 30.0,
            turns: 0.0,
        };
        let r = 0.78;
        let shaft = Cutting {
            turns: std::f32::consts::TAU * r / 48.0,
            ..t
        };
        let round = 48.0 * shaft.turns;
        let turned = |a: f32, h: f32| {
            let (sin, cos) = (if a >= round { 0.0 } else { a } / r).sin_cos();
            (Vec3::new(r * cos, h, r * sin), Vec3::new(-cos, 0.0, -sin))
        };
        let warped = |a: f32, h: f32| {
            let z = 0.05 * (value3([a * 1.3, h * 1.3, 0.0], 9) - 0.5);
            (Vec3::new(a, h, z), Vec3::Z)
        };
        let on_shaft = |p: Vec3| p.y == 0.0 || p.y == HIGH;
        let on_wall = |p: Vec3| p.x == 0.0 || p.x == 6.0 || p.y == 0.0 || p.y == HIGH;
        type Border<'a> = &'a dyn Fn(Vec3) -> bool;
        let sheets: [(&str, Sheet, Cutting, f32, Border); 2] = [
            ("shaft", &turned, shaft, round, &on_shaft),
            ("wall", &warped, t, 6.0, &on_wall),
        ];
        for (name, at, t, end, border) in sheets {
            for seed in 0..12 {
                let mut m = Mason::new(seed);
                for w in beds(&mut m.a, 0.0, HIGH, &[], 0.3).windows(2) {
                    m.course([w[0], w[1]], [0.0; 2], [end; 2]);
                }
                m.lay(at, &t);
                assert_eq!(m.loose, 0);
                for (which, mesh) in [("near", &m.low), ("far", &m.far[0])] {
                    let key = |i: u32| mesh.place(i).to_array().map(|x| (x + 0.0).to_bits());
                    // How many triangles go through each edge one way, then the other. (Neighbours also look the same way.)
                    let mut edges: HashMap<_, [u32; 2]> = HashMap::new();
                    for t in mesh.indices.as_chunks::<3>().0 {
                        assert!(
                            (0..3).all(|i| key(t[i]) != key(t[(i + 1) % 3])),
                            "{name}, {which}, seed {seed}: a triangle has lost a side"
                        );
                        for (a, b) in [(t[0], t[1]), (t[1], t[2]), (t[2], t[0])] {
                            let (a, b) = (key(a), key(b));
                            let back = usize::from(b < a);
                            edges.entry((a.min(b), a.max(b))).or_default()[back] += 1;
                        }
                    }
                    let on_border = |(a, b): &([u32; 3], [u32; 3])| {
                        [a, b].map(|k| border(Vec3::from_array(k.map(f32::from_bits)))) == [true; 2]
                    };
                    let open = edges
                        .iter()
                        .filter(|(e, n)| **n != [1, 1] && !(on_border(e) && n[0] + n[1] == 1))
                        .count();
                    assert!(
                        edges.len() > 100,
                        "{name}, {which}, seed {seed}: {} edges",
                        edges.len()
                    );
                    assert!(
                        open == 0,
                        "{name}, {which}, seed {seed}: {open} open edges of {}",
                        edges.len()
                    );
                }
            }
        }
    }

    /// Stones are told from one another by their weight: a mason never gives the same twice, wherever each of them is laid.
    #[test]
    fn no_two_stones_are_told_by_the_same_weight() {
        let mut m = Mason::new(143);
        let mut l: Vec<u32> = (0..300_000)
            .map(|_| m.tone(Vec3::ONE).1.to_bits())
            .collect();
        assert!((l.iter()).all(|w| (-0.471..-0.029).contains(&f32::from_bits(*w))));
        l.sort_unstable();
        l.dedup();
        assert_eq!(l.len(), 300_000);
    }

    /// A wall is covered from one edge to the other, turned to whoever looks at it, and no stone leaves its place.
    #[test]
    fn a_wall_is_covered() {
        let mut m = Mason::new(5);
        let at = |a: f32, b: f32| (Vec3::new(a, b, 0.0), Vec3::Z);
        let t = Cutting {
            long: [0.4, 0.8],
            joint: 0.02,
            edge: 0.02,
            bump: 0.006,
            tone: Vec3::ONE,
            tall: 0.0,
            turns: 0.0,
        };
        let l = beds(&mut m.a, 0.0, 3.0, &[1.3], 0.32);
        assert!(
            l.contains(&1.3)
                && l[0] == 0.0
                && l[l.len() - 1] == 3.0
                && l.windows(2)
                    .all(|w| w[1] - w[0] > 0.15 && w[1] - w[0] < 0.6),
            "{l:?}"
        );
        for w in l.windows(2) {
            m.course([w[0], w[1]], [0.0; 2], [5.0; 2]);
        }
        m.lay(&at, &t);
        let area: f32 = m
            .low
            .indices
            .as_chunks::<3>()
            .0
            .iter()
            .map(|t| {
                let q = [0, 1, 2].map(|k| m.low.place(t[k]));
                (q[1] - q[0]).cross(q[2] - q[0]).z / 2.0
            })
            .sum();
        assert!((area - 15.0).abs() < 0.05, "{area} m² seen from the front");
        assert!(
            m.low.vertices.iter().all(|x| x.is_finite())
                && (0..m.low.count()).all(|i| {
                    let p = m.low.place(i);
                    p.x > -1e-3 && p.x < 5.001 && p.z.abs() < 0.05
                })
        );
        // A rib and a shaft look outward.
        let line = Line::new((0..=10).map(|k| (Vec3::X * k as f32 * 0.2, Vec3::Z, Vec3::Y)));
        m.low = Mesh::default();
        m.follow(
            &line,
            0.4,
            &[
                [-0.1, 0.0],
                [-0.08, 0.1],
                [0.0, 0.14],
                [0.08, 0.1],
                [0.1, 0.0],
            ],
            0.01,
            Vec3::ONE,
        );
        assert!((0..m.low.count()).all(|i| {
            let n = Vec3::from_slice(&m.low.vertices[i as usize * 10 + 3..]);
            n.y > -0.2
        }));
        m.low = Mesh::default();
        m.turn(
            Vec3::ZERO,
            0.4,
            16,
            &|_| 1.0,
            &[&[
                Ring(0.0, 0.97, 0.0),
                Ring(0.02, 1.0, 0.0),
                Ring(0.5, 1.0, 0.5),
                Ring(0.52, 0.97, 1.0),
            ]],
            Vec3::ONE,
        );
        assert!((0..m.low.count()).all(|i| {
            let s = &m.low.vertices[i as usize * 10..];
            s[0] * s[3] + s[2] * s[5] > 0.0
        }));
    }
}
