//! What a tailor does: takes the measures of a body, cuts flat pieces of cloth to them with the ease the garment wants, puts them around the body and sews them. `drape` does the rest.

use crate::body::Stand;
use crate::drape::{Cloth, Drape, Field, Stuff};
use crate::frame::{Bone, Follows, JOINTS, joint};
use crate::genes::{Dice, lisse};
use crate::rays::each;
use crate::shoe::Shoes;
use glam::{Quat, Vec2, Vec3};

/// How far apart the points of a cloth are.
const STEP: f32 = 0.0078;

// ---- Flat pieces.

/// A piece, cut flat: its points, its triangles, and the points of each of its edges, in order.
#[derive(Debug, Clone, Default)]
pub struct Piece {
    pub at: Vec<Vec2>,
    pub triangles: Vec<[u32; 3]>,
    pub edges: Vec<Vec<u32>>,
}

/// A line, as so many steps of the same length.
pub fn even(line: &[Vec2], steps: usize) -> Vec<Vec2> {
    let mut far = vec![0.0f32];
    for w in line.windows(2) {
        far.push(far[far.len() - 1] + w[0].distance(w[1]));
    }
    let all = far[far.len() - 1];
    let mut k = 0;
    (0..=steps)
        .map(|i| {
            let s = all * i as f32 / steps as f32;
            while k + 2 < line.len() && far[k + 1] < s {
                k += 1;
            }
            line[k].lerp(
                line[k + 1],
                ((s - far[k]) / (far[k + 1] - far[k]).max(1e-9)).clamp(0.0, 1.0),
            )
        })
        .collect()
}
pub fn long(line: &[Vec2]) -> f32 {
    line.windows(2).map(|w| w[0].distance(w[1])).sum()
}
fn steps(l: f32) -> usize {
    ((l / STEP).round() as usize).max(2)
}
/// A curve pulled by two points between its ends.
fn bend(a: Vec2, b: Vec2, c: Vec2, d: Vec2) -> Vec<Vec2> {
    (0..=24)
        .map(|i| {
            let t = i as f32 / 24.0;
            let s = 1.0 - t;
            a * (s * s * s) + b * (3.0 * s * s * t) + c * (3.0 * s * t * t) + d * (t * t * t)
        })
        .collect()
}

fn inside(p: Vec2, around: &[Vec2]) -> bool {
    let n = around.len();
    (0..n)
        .filter(|i| {
            let (a, b) = (around[*i], around[(i + 1) % n]);
            (a.y > p.y) != (b.y > p.y) && p.x < (b.x - a.x) * (p.y - a.y) / (b.y - a.y) + a.x
        })
        .count()
        % 2
        == 1
}
fn off(p: Vec2, a: Vec2, b: Vec2) -> f32 {
    let e = b - a;
    p.distance(a + e * ((p - a).dot(e) / e.length_squared().max(1e-12)).clamp(0.0, 1.0))
}

/// Cuts the piece whose edges, one after the other, counterclockwise, are these.
pub fn piece(edges: &[Vec<Vec2>]) -> Piece {
    let mut at: Vec<Vec2> = Vec::new();
    let mut ranks = Vec::new();
    for e in edges {
        let first = at.len() as u32;
        at.extend(&e[..e.len() - 1]);
        ranks.push((first..first + e.len() as u32).collect::<Vec<u32>>());
    }
    let around = at.clone();
    let n = around.len() as u32;
    for e in &mut ranks {
        for i in e.iter_mut() {
            *i %= n;
        }
    }
    let (low, high) = around
        .iter()
        .fold((Vec2::MAX, Vec2::MIN), |(a, b), p| (a.min(*p), b.max(*p)));
    let mut dice = Dice(0x7A110 ^ u64::from(n));
    let row = STEP * 0.866;
    for j in 0..((high.y - low.y) / row) as usize {
        for i in 0..((high.x - low.x) / STEP) as usize + 1 {
            let p =
                low + Vec2::new(
                    (i as f32 + 0.5 * (j % 2) as f32) * STEP,
                    (j as f32 + 0.5) * row,
                ) + Vec2::new(dice.both(), dice.both()) * (0.14 * STEP);
            if inside(p, &around)
                && (0..around.len())
                    .all(|k| off(p, around[k], around[(k + 1) % around.len()]) > 0.62 * STEP)
            {
                at.push(p);
            }
        }
    }
    let triangles = web(&at)
        .into_iter()
        .filter(|t| {
            let [a, b, c] = t.map(|i| at[i as usize]);
            (b - a).perp_dot(c - a) > 1e-9 && inside((a + b + c) / 3.0, &around)
        })
        .collect();
    Piece {
        at,
        triangles,
        edges: ranks,
    }
}

/// A point of a plane, finely enough to say on which side of a line it is.
#[derive(Clone, Copy)]
struct Fine(f64, f64);
impl Fine {
    fn less(self, o: Self) -> Self {
        Self(self.0 - o.0, self.1 - o.1)
    }
    fn cross(self, o: Self) -> f64 {
        self.0 * o.1 - self.1 * o.0
    }
    fn square(self) -> f64 {
        self.0 * self.0 + self.1 * self.1
    }
}

/// The triangles between points of a plane such that no circle around one holds another point (Delaunay), one point after the other.
fn web(p: &[Vec2]) -> Vec<[u32; 3]> {
    let n = p.len();
    let (low, high) = p
        .iter()
        .fold((Vec2::MAX, Vec2::MIN), |(a, b), q| (a.min(*q), b.max(*q)));
    let (mid, wide) = ((low + high) * 0.5, (high - low).max_element() * 20.0);
    let mut dice = Dice(5);
    // (Points on one line have no circle: each is moved by less than a hundredth of a millimetre, here only.)
    let mut q: Vec<Fine> = p
        .iter()
        .map(|q| {
            Fine(
                f64::from(q.x) + f64::from(dice.both()) * 4e-6,
                f64::from(q.y) + f64::from(dice.both()) * 4e-6,
            )
        })
        .collect();
    q.extend(
        [
            mid + Vec2::new(-wide, -wide),
            mid + Vec2::new(wide, -wide),
            mid + Vec2::new(0.0, wide),
        ]
        .map(|v| Fine(f64::from(v.x), f64::from(v.y))),
    );
    let mut order: Vec<usize> = (0..n).collect();
    let row = |i: usize| ((p[i].y - low.y) / (4.0 * STEP)) as i32;
    order.sort_by(|a, b| {
        row(*a).cmp(&row(*b)).then(if row(*a) % 2 == 0 {
            p[*a].x.total_cmp(&p[*b].x)
        } else {
            p[*b].x.total_cmp(&p[*a].x)
        })
    });
    #[derive(Clone, Copy)]
    struct T {
        v: [usize; 3],
        n: [usize; 3],
        alive: bool,
    }
    const NONE: usize = usize::MAX;
    let side = |a: usize, b: usize, c: Fine, q: &[Fine]| q[b].less(q[a]).cross(c.less(q[a]));
    let mut t = vec![T {
        v: [n, n + 1, n + 2],
        n: [NONE; 3],
        alive: true,
    }];
    let mut last = 0;
    for i in order {
        let c = q[i];
        // To the triangle that holds it, from the last one made.
        let mut k = last;
        'walk: for _ in 0..t.len() * 2 {
            for e in 0..3 {
                let (a, b) = (t[k].v[e], t[k].v[(e + 1) % 3]);
                if side(a, b, c, &q) < 0.0 && t[k].n[e] != NONE {
                    k = t[k].n[e];
                    continue 'walk;
                }
            }
            break;
        }
        // Every triangle whose circle holds it goes; what is around them is joined to it.
        let held = |x: &T| {
            let [a, b, d] = x.v.map(|v| q[v].less(c));
            a.square() * b.cross(d) - b.square() * a.cross(d) + d.square() * a.cross(b) > 0.0
        };
        let (mut gone, mut rim, mut stack) = (Vec::new(), Vec::new(), vec![k]);
        t[k].alive = false;
        while let Some(k) = stack.pop() {
            gone.push(k);
            for e in 0..3 {
                let m = t[k].n[e];
                let edge = (t[k].v[e], t[k].v[(e + 1) % 3]);
                if m == NONE {
                    rim.push((edge.0, edge.1, NONE));
                } else if t[m].alive {
                    if held(&t[m]) {
                        t[m].alive = false;
                        stack.push(m);
                    } else {
                        rim.push((edge.0, edge.1, m));
                    }
                } else if !gone.contains(&m) && !stack.contains(&m) {
                    rim.push((edge.0, edge.1, m));
                }
            }
        }
        let first = t.len();
        let mut from = std::collections::HashMap::new();
        for (a, b, m) in rim {
            let me = t.len();
            if m != NONE {
                for e in 0..3 {
                    if t[m].v[e] == b && t[m].v[(e + 1) % 3] == a {
                        t[m].n[e] = me;
                    }
                }
            }
            from.insert(a, me);
            t.push(T {
                v: [a, b, i],
                n: [m, NONE, NONE],
                alive: true,
            });
        }
        for k in first..t.len() {
            let next = from.get(&t[k].v[1]).copied().unwrap_or(NONE);
            t[k].n[1] = next;
            if next != NONE {
                t[next].n[2] = k;
            }
        }
        last = first;
    }
    t.iter()
        .filter(|t| t.alive && t.v.iter().all(|v| *v < n))
        .map(|t| t.v.map(|v| v as u32))
        .collect()
}

// ---- Measures.

/// What part of a body a garment goes around.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Limb {
    Trunk,
    Arm(bool),
    Leg(bool),
}

/// A body as a tailor sees it: held-out arms, and how far around it is anywhere.
pub struct Measures {
    pub places: Vec<Vec3>,
    pub joints: Vec<Vec3>,
    limb: Vec<[f32; 5]>,
    triangles: Vec<[u32; 3]>,
}

/// A cut across a limb: the points of the shortest line around it, in the plane of the cut, starting in front and going to its left.
pub struct Ring {
    pub at: Vec<Vec2>,
    far: Vec<f32>,
}
impl Ring {
    pub fn round(&self) -> f32 {
        self.far[self.far.len() - 1]
    }
    /// A point of it, so far along it.
    pub fn along(&self, s: f32) -> Vec2 {
        let s = s.rem_euclid(self.round());
        let k = self
            .far
            .partition_point(|f| *f <= s)
            .clamp(1, self.at.len())
            - 1;
        let (a, b) = (self.at[k], self.at[(k + 1) % self.at.len()]);
        a.lerp(
            b,
            ((s - self.far[k]) / (self.far[k + 1] - self.far[k]).max(1e-9)).clamp(0.0, 1.0),
        )
    }
    /// How far along it the point that goes the furthest this way is.
    pub fn most(&self, way: Vec2) -> f32 {
        self.at
            .iter()
            .zip(&self.far)
            .max_by(|a, b| a.0.dot(way).total_cmp(&b.0.dot(way)))
            .map_or(0.0, |x| *x.1)
    }
}

impl Measures {
    /// How high its crotch is: where the trunk ends, between the legs, there a point goes with one as much as with the other. (Heavy thighs touch, further down, in the same place.)
    pub(crate) fn fork(&self) -> f32 {
        let (hips, knee) = (
            self.joints[joint("hips")].y,
            self.joints[joint("l_lowleg")].y,
        );
        self.places
            .iter()
            .zip(&self.limb)
            .filter(|(p, l)| {
                p.x.abs() < 0.012 && (l[3] - l[4]).abs() < 0.4 && p.y < hips && p.y > knee
            })
            .map(|(p, _)| p.y)
            .fold(f32::MAX, f32::min)
    }
    pub fn of(s: &Stand) -> Self {
        let limb = s
            .follows
            .iter()
            .map(|f| {
                let mut l = [0.0; 5];
                for (j, w) in f.iter() {
                    let n = JOINTS[j].0;
                    let k = if n.contains("leg") || n.contains("foot") || n.contains("ball") {
                        3
                    } else if n.contains("arm")
                        || n.contains("wrist")
                        || n.ends_with(['1', '2', '3']) && n.starts_with(['l', 'r'])
                    {
                        1
                    } else {
                        0
                    };
                    l[k + usize::from(k > 0 && n.starts_with('r'))] += w;
                }
                l
            })
            .collect();
        Self {
            places: s.lowered(0.0),
            joints: s.spread_joints(),
            limb,
            triangles: s.triangles.clone(),
        }
    }
    /// How much a point of the body is of its arms, and of its legs.
    pub fn share(&self, i: usize) -> (f32, f32) {
        let l = &self.limb[i];
        (l[1] + l[2], l[3] + l[4])
    }
    fn part(&self, i: u32, limb: Limb) -> bool {
        let l = &self.limb[i as usize];
        match limb {
            Limb::Trunk => l[1] + l[2] < 0.5,
            Limb::Arm(r) => l[1 + usize::from(r)] > 0.35,
            Limb::Leg(r) => l[3 + usize::from(r)] > 0.5,
        }
    }

    /// The shortest line around a limb where this plane cuts it: `x` and `z` are the plane's own axes.
    pub fn ring(&self, limb: Limb, at: Vec3, x: Vec3, z: Vec3) -> Option<Ring> {
        let up = z.cross(x);
        let mut p: Vec<Vec2> = Vec::new();
        for t in &self.triangles {
            if !t.iter().all(|i| self.part(*i, limb)) {
                continue;
            }
            for c in 0..3 {
                let (a, b) = (
                    self.places[t[c] as usize] - at,
                    self.places[t[(c + 1) % 3] as usize] - at,
                );
                let (u, v) = (a.dot(up), b.dot(up));
                if (u > 0.0) != (v > 0.0) {
                    let q = a.lerp(b, u / (u - v));
                    p.push(Vec2::new(q.dot(x), q.dot(z)));
                }
            }
        }
        if p.len() < 8 {
            return None;
        }
        p.sort_by(|a, b| a.x.total_cmp(&b.x).then(a.y.total_cmp(&b.y)));
        let half = |p: &mut dyn Iterator<Item = Vec2>| {
            let mut h: Vec<Vec2> = Vec::new();
            for q in p {
                while h.len() > 1
                    && (h[h.len() - 1] - h[h.len() - 2]).perp_dot(q - h[h.len() - 1]) <= 0.0
                {
                    h.pop();
                }
                h.push(q);
            }
            h.pop();
            h
        };
        let mut hull = half(&mut p.iter().copied());
        hull.extend(half(&mut p.iter().rev().copied()));
        // (From the front — the most along z, at the middle — towards x.)
        hull.reverse();
        let mid = hull.iter().map(|q| q.x).fold(f32::MAX, f32::min) * 0.5
            + hull.iter().map(|q| q.x).fold(f32::MIN, f32::max) * 0.5;
        let n = hull.len();
        let k = (0..n).find(|k| {
            let (a, b) = (hull[*k], hull[(k + 1) % n]);
            a.x <= mid && b.x > mid
        })?;
        let (a, b) = (hull[k], hull[(k + 1) % n]);
        let mut line = vec![a.lerp(b, (mid - a.x) / (b.x - a.x).max(1e-9))];
        line.extend((1..=n).map(|i| hull[(k + i) % n]));
        let mut far = vec![0.0];
        for i in 0..line.len() {
            far.push(far[i] + line[i].distance(line[(i + 1) % line.len()]));
        }
        Some(Ring { at: line, far })
    }
    /// Around the trunk or a leg, level.
    pub fn level(&self, limb: Limb, y: f32) -> Option<Ring> {
        self.ring(limb, Vec3::new(0.0, y, 0.0), Vec3::X, Vec3::Z)
    }
}

// ---- Garments.

/// A garment on its way: pieces put around the body, then sewn.
#[derive(Default)]
struct Bench {
    at: Vec<Vec3>,
    flat: Vec<Vec2>,
    triangles: Vec<[u32; 3]>,
    stiff: Vec<f32>,
    same: Vec<(u32, u32)>,
    part: Vec<u8>,
    free: Vec<Vec<u32>>,
    lines: Vec<(u8, bool, Vec<Vec2>)>,
    seams: Vec<Vec<u32>>,
    carry: Vec<Vec<u32>>,
    pins: Vec<(u32, Vec3, usize, f32)>,
}

impl Bench {
    /// Puts a piece around the body; gives its edges. `turned`: it is seen from behind.
    fn put(
        &mut self,
        p: &Piece,
        part: u8,
        hems: &[usize],
        turned: bool,
        stiff: &dyn Fn(Vec2) -> f32,
        place: &dyn Fn(Vec2) -> Vec3,
    ) -> Vec<Vec<u32>> {
        // (The band around a neck has its two halves folded together: nothing is sewn at its edge.)
        for (k, e) in p.edges.iter().enumerate() {
            self.lines.push((
                part,
                hems.contains(&k),
                e.iter().map(|i| p.at[*i as usize]).collect(),
            ));
        }
        let first = self.at.len() as u32;
        self.at.extend(p.at.iter().map(|q| place(*q)));
        self.flat.extend(&p.at);
        for t in &p.triangles {
            let t = t.map(|i| i + first);
            self.triangles
                .push(if turned { [t[0], t[2], t[1]] } else { t });
            self.stiff.push(stiff(
                (self.flat[t[0] as usize] + self.flat[t[1] as usize] + self.flat[t[2] as usize])
                    / 3.0,
            ));
            self.part.push(part);
        }
        let edges: Vec<Vec<u32>> = p
            .edges
            .iter()
            .map(|e| e.iter().map(|i| i + first).collect())
            .collect();
        // (Not the band of a neck: it is cut short already.)
        if !(p.edges.len() == 4 && hems.is_empty()) {
            self.seams.extend(edges.iter().cloned());
        }
        edges
    }
    /// Sews two edges, point to point; the second one runs the other way.
    fn sew(&mut self, a: &[u32], b: &[u32]) {
        debug_assert_eq!(a.len(), b.len());
        self.same
            .extend(a.iter().copied().zip(b.iter().rev().copied()));
    }
    fn done(self, name: &'static str, stuff: Stuff, holds: Vec<(u32, Vec3, f32)>) -> Garment {
        let mut to: Vec<u32> = (0..self.at.len() as u32).collect();
        fn root(to: &mut [u32], mut i: u32) -> u32 {
            while to[i as usize] != i {
                to[i as usize] = to[to[i as usize] as usize];
                i = to[i as usize];
            }
            i
        }
        for (a, b) in &self.same {
            let (a, b) = (root(&mut to, *a), root(&mut to, *b));
            to[a.max(b) as usize] = a.min(b);
        }
        let mut rank = vec![u32::MAX; to.len()];
        let mut sum: Vec<(Vec3, f32)> = Vec::new();
        for i in 0..to.len() as u32 {
            let r = root(&mut to, i) as usize;
            if rank[r] == u32::MAX {
                rank[r] = sum.len() as u32;
                sum.push((Vec3::ZERO, 0.0));
            }
            rank[i as usize] = rank[r];
            let s = &mut sum[rank[r] as usize];
            s.0 += self.at[i as usize];
            s.1 += 1.0;
        }
        let flat = self
            .triangles
            .iter()
            .map(|t| t.map(|i| self.flat[i as usize]))
            .collect();
        // The edges of a piece that are sewn or hemmed.
        let mut drawn = std::collections::HashSet::new();
        for e in &self.seams {
            for w in e.windows(2) {
                let (a, b) = (rank[w[0] as usize], rank[w[1] as usize]);
                drawn.insert((a.min(b), a.max(b)));
            }
        }
        // Each point hangs from the nearest of those of its own piece that rest on the body.
        let mut of = vec![(u8::MAX, Vec2::ZERO); self.at.len()];
        for (t, p) in self.triangles.iter().zip(&self.part) {
            for i in t {
                of[*i as usize] = (*p, self.flat[*i as usize]);
            }
        }
        let mut tethers = Vec::new();
        let carriers: Vec<u32> = self.carry.iter().flatten().copied().collect();
        for (i, (part, q)) in of.iter().enumerate() {
            let Some((c, d)) = carriers
                .iter()
                .filter(|c| of[**c as usize].0 == *part)
                .map(|c| (*c, of[*c as usize].1.distance(*q)))
                .min_by(|a, b| a.1.total_cmp(&b.1))
            else {
                continue;
            };
            if d > 0.03 && rank[c as usize] != rank[i] {
                tethers.push((rank[i], rank[c as usize], d * (1.004 + 3.0 * stuff.threads)));
            }
        }
        let cloth = Cloth {
            drawn,
            tethers,
            levels: Vec::new(),
            places: sum.into_iter().map(|(p, n)| p / n).collect(),
            triangles: self
                .triangles
                .iter()
                .map(|t| t.map(|i| rank[i as usize]))
                .collect(),
            flat,
            stiff: self.stiff,
            eased: Vec::new(),
            holds: holds
                .into_iter()
                .map(|(i, p, g)| (rank[i as usize], p, g))
                .collect(),
        };
        let pins = self
            .pins
            .iter()
            .map(|(i, p, j, g)| (rank[*i as usize], *p, *j, *g))
            .collect();
        Garment {
            pins,
            name,
            stuff,
            spread: Vec::new(),
            part: self.part,
            lines: self.lines,
            free: self
                .free
                .into_iter()
                .map(|e| {
                    let mut e: Vec<u32> = e.into_iter().map(|i| rank[i as usize]).collect();
                    e.dedup();
                    e
                })
                .collect(),
            cloth,
            history: None,
        }
    }
}

/// Something worn: its cloth, on the body; `spread`, where it was before the arms came down; the piece each triangle was cut from; its free edges, each in order.
pub struct Garment {
    pub name: &'static str,
    pub stuff: Stuff,
    pub cloth: Cloth,
    pub history: Option<crate::drape::History>,
    pub spread: Vec<Vec3>,
    pub part: Vec<u8>,
    pub free: Vec<Vec<u32>>,
    /// Points that go with a bone — a cuff with its wrist —: where each is when the arms are held out, the bone, and how loosely it is held.
    pub pins: Vec<(u32, Vec3, usize, f32)>,
    /// The edges of each piece, as they were cut, and whether each is a hem (or is sewn to another).
    pub lines: Vec<(u8, bool, Vec<Vec2>)>,
}

pub const JERSEY: Stuff = Stuff {
    weight: 0.17,
    threads: 0.002,
    bias: 0.012,
    fold: 0.3e-5,
    thick: 0.003,
    grip: 0.40,
    keeps: 0.5,
};
pub const DENIM: Stuff = Stuff {
    weight: 0.40,
    threads: 0.0003,
    bias: 0.003,
    fold: 5.0e-5,
    thick: 0.004,
    grip: 0.45,
    keeps: 0.55,
};

pub const TWILL: Stuff = Stuff {
    weight: 0.27,
    threads: 0.0006,
    bias: 0.006,
    fold: 2.2e-5,
    thick: 0.0035,
    grip: 0.42,
    keeps: 0.4,
};
pub const WOOL: Stuff = Stuff {
    weight: 0.36,
    threads: 0.004,
    bias: 0.016,
    fold: 3.0e-5,
    thick: 0.0045,
    grip: 0.45,
    keeps: 0.4,
};

/// How a top is cut: how far it goes around past the chest, how far down it falls past the hips, where its sleeves end (0 the shoulder, 1 the wrist), how wide they are.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Top {
    pub ease: f32,
    pub below: f32,
    pub sleeve: f32,
    pub wide: f32,
}

/// A top that is put on over the head: front, back, two sleeves and a band around the neck.
pub fn top(m: &Measures, cut: Top, stuff: Stuff) -> Option<Garment> {
    let of = |n: &str| m.joints[joint(n)];
    let (shoulder, elbow, wrist, hips) = (of("l_uparm"), of("l_lowarm"), of("l_wrist"), of("hips"));
    // The neck is measured where its line meets the shoulders.
    let line = -0.130 + (shoulder.y + 0.222).clamp(-0.02, 0.02);
    let neck = m.level(Limb::Trunk, line)?;
    let wide = neck
        .at
        .iter()
        .map(|q| q.x)
        .fold(0.0f32, f32::max)
        .min(0.076)
        + 0.019;
    let out = shoulder.x + 0.016 + 0.08 * (cut.ease - 0.10).max(0.0);
    // (Shoulders slope, more than they seem to when the arms are held out: a tailor cuts for arms that hang.)
    let drop = 0.040 * ((line - hips.y) / 0.52).clamp(0.85, 1.2);
    let axis = (elbow - shoulder).normalize();
    let arm = m.ring(
        Limb::Arm(false),
        shoulder + axis * 0.13,
        axis.cross(Vec3::Z).normalize(),
        Vec3::Z,
    )?;
    let round = arm.round() + 0.035 + cut.wide;
    let deep = round * 0.5 + 0.012;
    let under = -(drop + deep);
    let chest = (0..5)
        .filter_map(|k| m.level(Limb::Trunk, line + under - 0.02 * k as f32))
        .map(|r| r.round())
        .fold(0.0f32, f32::max);
    let hem = -(line - hips.y) - cut.below;
    let hip = m.level(Limb::Trunk, line + hem + 0.03)?.round();
    let (cw, hw) = (
        (chest + cut.ease) * 0.25,
        (hip.max(chest * 0.92) + cut.ease * 0.7) * 0.25,
    );
    let y = |v: f32| line + v;
    // (A crew neck: nine or ten centimetres deep in front, on the notch of the breastbone.)
    let front = 0.058 + 0.34 * wide;
    let body = |low: f32| -> Vec<Vec<Vec2>> {
        let p = |x: f32, y: f32| Vec2::new(x, y);
        let hole = bend(
            p(cw, under),
            p(out + 0.004, under),
            p(out - 0.022, under + 0.55 * deep),
            p(out, -drop),
        );
        let throat: Vec<Vec2> = (0..=40)
            .map(|i| {
                let a = i as f32 / 40.0 * std::f32::consts::PI;
                p(wide * a.cos(), -low * a.sin().max(0.0).powf(0.85))
            })
            .collect();
        let flip = |l: &[Vec2]| -> Vec<Vec2> { l.iter().rev().map(|q| p(-q.x, q.y)).collect() };
        let side = vec![p(hw, hem), p(cw, under)];
        let top = vec![p(out, -drop), p(wide, 0.0)];
        let (ns, nh, nt) = (steps(under - hem), steps(long(&hole)), steps(long(&top)));
        let (side, hole, top) = (even(&side, ns), even(&hole, nh), even(&top, nt));
        // (The neck counts as many points in front as it has behind, for its own length: the band is sewn to both.)
        // (Longer in the middle of the front, that has a chest and a belly to go over.)
        let end: Vec<Vec2> = (0..=16)
            .map(|i| {
                let t = i as f32 / 8.0 - 1.0;
                p(
                    hw * t,
                    hem - if low > 0.03 {
                        0.022 * (1.0 - t * t)
                    } else {
                        0.0
                    },
                )
            })
            .collect();
        vec![
            even(&end, steps(2.0 * hw)),
            side.clone(),
            hole.clone(),
            top.clone(),
            even(&throat, steps(long(&throat))),
            flip(&top),
            flip(&hole),
            flip(&side),
        ]
    };
    let (ahead, behind) = (piece(&body(front)), piece(&body(0.018)));
    let half = |v: f32| -> f32 {
        if v < under {
            cw + (hw - cw) * (v - under) / (hem - under)
        } else {
            cw
        }
    };
    // Around the trunk below the arms; above, over the chest and the back, up to the ridge of the shoulders.
    let around = |q: Vec2, back: bool| -> Vec3 {
        let at = q.y.min(under);
        let Some(r) = m.level(Limb::Trunk, y(at)) else {
            return Vec3::new(q.x, y(q.y), if back { -0.16 } else { 0.13 });
        };
        let side = r.most(Vec2::X);
        let t = (q.x.abs() / half(at)).min(1.0);
        let c = if back {
            r.along(r.round() * 0.5 + (side - r.round() * 0.5) * t)
        } else {
            r.along(side * t)
        };
        let mid = (r.at.iter().map(|q| q.y).fold(f32::MAX, f32::min)
            + r.at.iter().map(|q| q.y).fold(f32::MIN, f32::max))
            * 0.5;
        let c = Vec2::new(c.x.abs(), c.y)
            + (Vec2::new(c.x.abs(), c.y) - Vec2::new(0.0, mid)).normalize_or(Vec2::Y)
                // (Low, it goes over the trousers, and what is put on under them stays there.)
                * (0.012 + 0.030 * lisse(under, 0.5 * (under + hem), at));
        if q.y <= under {
            return Vec3::new(c.x * q.x.signum(), y(q.y), c.y);
        }
        let ridge = -drop * ((q.x.abs() - wide) / (out - wide)).max(0.0);
        let up = ((q.y - under) / (ridge - under).max(0.01)).clamp(0.0, 1.0);
        let z = shoulder.z + (c.y - shoulder.z) * (1.0 - up.powf(2.2)).max(0.0).sqrt();
        Vec3::new(
            (c.x + (q.x.abs() - c.x) * up) * q.x.signum(),
            y(q.y) + 0.012 * up,
            z,
        )
    };
    let mut b = Bench::default();
    let doubled = |q: Vec2| if q.y < hem + 0.022 { 3.0 } else { 1.0 };
    let f = b.put(&ahead, 0, &[0], false, &doubled, &|q| around(q, false));
    let k = b.put(&behind, 1, &[0], true, &doubled, &|q| around(q, true));
    // (Both are cut with their left at the same side: they are sewn edge to edge, each run the same way.)
    let along = |b: &mut Bench, x: &[u32], y: &[u32]| {
        let r: Vec<u32> = y.iter().rev().copied().collect();
        b.sew(x, &r);
    };
    for e in [1, 3, 5, 7] {
        along(&mut b, &f[e], &k[e]);
    }
    b.carry
        .extend([&f[3], &f[5], &k[3], &k[5]].map(|e| e.clone()));
    // The sleeves: as long at the top as the hole they are sewn to.
    let whole = shoulder.distance(elbow) + elbow.distance(wrist);
    let end = if cut.sleeve > 0.85 {
        m.ring(
            Limb::Arm(false),
            wrist - (wrist - elbow).normalize() * 0.03,
            (wrist - elbow).normalize().cross(Vec3::Z).normalize(),
            Vec3::Z,
        )?
        .round()
            + 0.032
            + 0.2 * cut.wide
    } else {
        round - 0.012
    };
    let hole = 2.0
        * long(
            &ahead.edges[2]
                .iter()
                .map(|i| ahead.at[*i as usize])
                .collect::<Vec<_>>(),
        );
    let cap = |h: f32| -> Vec<Vec2> {
        (0..=48)
            .map(|i| {
                let x = 1.0 - i as f32 / 24.0;
                Vec2::new(
                    x * round * 0.5,
                    h * (0.5 + 0.5 * (std::f32::consts::PI * x).cos())
                        .max(0.0)
                        .powf(0.85),
                )
            })
            .collect()
    };
    let (mut low, mut high) = (0.02f32, 0.25f32);
    for _ in 0..24 {
        let h = 0.5 * (low + high);
        if long(&cap(h)) < hole {
            low = h;
        } else {
            high = h;
        }
    }
    let (h, line) = (low, cap(low));
    let down = (h - cut.sleeve * whole + 0.0).min(-0.03);
    let n = ahead.edges[2].len() - 1;
    let ns = steps(-down);
    let sleeve = piece(&[
        even(
            &[Vec2::new(-end * 0.5, down), Vec2::new(end * 0.5, down)],
            steps(end),
        ),
        even(
            &[Vec2::new(end * 0.5, down), Vec2::new(round * 0.5, 0.0)],
            ns,
        ),
        even(&line[..=24], n),
        even(&line[24..], n),
        even(
            &[Vec2::new(-round * 0.5, 0.0), Vec2::new(-end * 0.5, down)],
            ns,
        ),
    ]);
    for right in [false, true] {
        let s = if right { -1.0 } else { 1.0 };
        let flip = |v: Vec3| Vec3::new(v.x * s, v.y, v.z);
        let e = b.put(
            &sleeve,
            2 + u8::from(right),
            &[0],
            !right,
            &|q: Vec2| if q.y < down + 0.022 { 3.0 } else { 1.0 },
            &|q| {
                // (Down along the arm from the ridge of the shoulder; around it from its top, the front first.)
                let far = h - q.y;
                let upper = shoulder.distance(elbow);
                let (at, way) = if far < upper {
                    (shoulder + axis * far, axis)
                } else {
                    let w = (wrist - elbow).normalize();
                    (elbow + w * (far - upper), w)
                };
                let up = way.cross(Vec3::Z).normalize() * -1.0;
                let up = if up.y < 0.0 { -up } else { up };
                let ahead = (Vec3::Z - way * way.z).normalize();
                let a = std::f32::consts::TAU * q.x
                    / (round + (end - round) * (q.y / down).clamp(0.0, 1.0));
                let r = (round * 0.16).max(0.062 - 0.02 * (far / whole).min(1.0)) + 0.012;
                flip(at + (up * a.cos() + ahead * a.sin()) * r)
            },
        );
        let (fh, kh) = if right {
            (&f[6], &k[6])
        } else {
            (&f[2], &k[2])
        };
        // (The front half of its top to the front, from the arm pit up; the rest to the back.)
        let same = |x: &[u32], y: &[u32], turn: bool| -> Vec<(u32, u32)> {
            if turn {
                x.iter().copied().zip(y.iter().rev().copied()).collect()
            } else {
                x.iter().copied().zip(y.iter().copied()).collect()
            }
        };
        b.same.extend(same(&e[2], fh, right));
        b.same.extend(same(&e[3], kh, !right));
        let (x, y) = (e[1].clone(), e[4].clone());
        b.sew(&x, &y);
        b.free.push(e[0].clone());
    }
    // The band: a seventh shorter than what it is sewn to, it draws the neck in, and its upper edge, that goes around less, does not wave.
    let all: Vec<u32> = f[4]
        .iter()
        .copied()
        .chain(k[4].iter().rev().copied().skip(1))
        .collect();
    let around: f32 = [&f[4], &k[4]]
        .iter()
        .map(|e| {
            e.windows(2)
                .map(|w| b.flat[w[0] as usize].distance(b.flat[w[1] as usize]))
                .sum::<f32>()
        })
        .sum();
    let (l, tall, n) = (around * 0.86, 0.019, all.len() - 1);
    let band = piece(&[
        even(&[Vec2::ZERO, Vec2::new(l, 0.0)], n),
        even(&[Vec2::new(l, 0.0), Vec2::new(l, tall)], 2),
        even(&[Vec2::new(l, tall), Vec2::new(0.0, tall)], n),
        even(&[Vec2::new(0.0, tall), Vec2::ZERO], 2),
    ]);
    let base: Vec<Vec3> = all.iter().map(|i| b.at[*i as usize]).collect();
    let axis = Vec3::new(0.0, 0.0, -0.03);
    let e = b.put(&band, 4, &[], true, &|_| 3.0, &|q| {
        let t = q.x / l * n as f32;
        let k = (t as usize).min(n - 1);
        let p = base[k].lerp(base[k + 1], t - k as f32);
        p + (Vec3::new(axis.x, p.y, axis.z) - p).normalize_or_zero() * q.y * 0.6
            + Vec3::Y * q.y * 0.8
    });
    b.same.extend(e[0].iter().copied().zip(all.iter().copied()));
    let (x, z) = (e[1].clone(), e[3].clone());
    b.sew(&x, &z);
    b.free.push(e[2].clone());
    let round: Vec<u32> = f[0]
        .iter()
        .copied()
        .chain(k[0].iter().rev().copied())
        .collect();
    b.free.push(round);
    Some(b.done("top", stuff, vec![]))
}

/// How trousers are cut: how far they go around past the hips, how wide a leg is at its end, where it ends above the ground.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Trousers {
    pub ease: f32,
    pub end: f32,
    pub above: f32,
}

pub fn trousers(m: &Measures, cut: Trousers, ground: f32, stuff: Stuff) -> Option<Garment> {
    let of = |n: &str| m.joints[joint(n)];
    let (hips, thigh, knee, ankle) = (of("hips"), of("l_upleg"), of("l_lowleg"), of("l_foot"));
    let size = (thigh.y - ankle.y) / 0.83;
    let fork = m.fork();
    let belt = hips.y + 0.085 * size;
    let waist = m.level(Limb::Trunk, belt)?;
    let widest = (1..12)
        .filter_map(|k| {
            m.level(
                Limb::Trunk,
                fork + 0.03 + (belt - fork - 0.03) * k as f32 / 12.0,
            )
        })
        .map(|r| r.round())
        .fold(0.0f32, f32::max);
    // (Under the hips, both thighs count: what a tape goes around there.)
    let both = (0..4)
        .map(|k| {
            let at = fork + 0.01 + 0.02 * k as f32;
            crate::tailor::tight(
                m.places
                    .iter()
                    .zip(&m.limb)
                    .filter(|(p, l)| l[1] + l[2] < 0.5 && (p.y - at).abs() < 0.012)
                    .flat_map(|(p, _)| [Vec2::new(p.x, p.z), Vec2::new(-p.x, p.z)])
                    .collect(),
            )
        })
        .fold(0.0f32, f32::max);
    let widest = widest.max(both);
    let round = widest + cut.ease;
    let (rise, long_) = (belt - fork + 0.022, belt - ground - cut.above);
    let y = |v: f32| belt + v;
    let at_knee = m.level(Limb::Leg(false), knee.y)?.round() + 0.5 * cut.ease + 0.062;
    let kn = belt - knee.y;
    // (Shorts are as wide at their end as the thigh needs at its top, or almost: narrower, they would stand out over it like breeches.)
    let end = if long_ < kn + 0.02 {
        let around = |y: f32| m.level(Limb::Leg(false), y).map_or(0.0, |r| r.round());
        cut.end
            .max(around(ground + cut.above) + 0.10)
            .max(0.92 * around(fork - 0.05))
    } else {
        cut.end.max(0.24)
    };
    let p = |x: f32, y: f32| Vec2::new(x, y);
    // From the belt to the hips, the side is as wide as the body is at each height, and what is asked over that: cut wide at once, it stands out under the belt.
    const DOWN: usize = 10;
    let sides: Vec<(f32, f32)> = {
        let mut most = 0.0f32;
        (0..=DOWN)
            .map(|k| {
                let v = 0.92 * rise * k as f32 / DOWN as f32;
                let body = m.level(Limb::Trunk, belt - v).map_or(0.0, |r| r.round());
                // (Where the thighs begin, a slice of the trunk is not all of it.)
                let body = body.max(widest * lisse(0.55 * rise, 0.90 * rise, v));
                most = most.max(body);
                (
                    v,
                    (most + cut.ease * lisse(0.10 * rise, 0.95 * rise, v)) * 0.25,
                )
            })
            .collect()
    };
    // (How much narrower the front and the back are made at each height, by their darts.)
    let darts = std::cell::RefCell::new(Vec::<(bool, f32, f32)>::new());
    // One leg, one side of it: from the middle of the body (x = 0) to its side.
    let leg = |back: bool| -> (Vec<Vec<Vec2>>, f32) {
        let (hip, w) = (
            round * 0.25 + if back { 0.006 } else { -0.006 },
            waist.round() * 0.25 + 0.004,
        );
        let out = round * if back { 0.105 } else { 0.048 };
        let mid = (hip - out) * 0.5;
        let (k, e) = (
            at_knee * 0.25 + if back { 0.006 } else { -0.006 },
            end * 0.25 + if back { 0.006 } else { -0.006 },
        );
        let (lean, up) = if back { (0.024, 0.020) } else { (0.006, 0.0) };
        let fork = p(-out, -rise - if back { 0.006 } else { 0.0 });
        let own = if back { 0.006 } else { -0.006 };
        let down: Vec<Vec2> = sides
            .iter()
            .rev()
            .map(|(v, x)| {
                let t = v / (0.92 * rise);
                // (From the belt's own quarter to that of the hips.)
                let at = (lean + w).max(x + own + (lean + 0.004) * (1.0 - t));
                p((lean + w) + (at - lean - w) * lisse(0.0, 0.12, t), -v)
            })
            .collect();
        let hip_ = down[0].x;
        // (From a small waist to wide hips a flat piece cannot go by its side alone: past three centimetres and a half it would stand out there. The rest is taken in by darts.)
        let takes = (hip_ - lean - w - 0.035).clamp(0.0, 0.07);
        let down: Vec<Vec2> = down
            .into_iter()
            .map(|q| {
                let dart = takes * lisse(-0.80 * rise, 0.0, q.y);
                darts.borrow_mut().push((back, q.y, q.x / (q.x + dart)));
                p(q.x + dart, q.y)
            })
            .collect();
        let w = w + takes;
        let side: Vec<Vec2> = [
            bend(
                p(mid + e, -long_),
                p(mid + e, -long_ + 0.2),
                p(mid + k, -kn - 0.14),
                p(mid + k, -kn),
            ),
            bend(
                p(mid + k, -kn),
                p(mid + k + 0.30 * (hip - mid - k), -kn + 0.36 * (kn - rise)),
                // (Past the hips it comes in at once: held as wide down to the thigh, a leg stands out there like that of one who rides.)
                p(hip_ - 0.002, -rise * 1.10),
                p(hip_, -rise * 0.92),
            ),
            down.clone(),
        ]
        .concat();
        let front = bend(
            p(lean, up),
            p(lean * 0.4, -rise * 0.55),
            p(-out * 0.12, -rise * 1.0),
            fork,
        );
        let seam: Vec<Vec2> = [
            bend(
                fork,
                p(-out * 0.72, -rise - 0.06),
                p(mid - k - 0.004, -kn + 0.16),
                p(mid - k, -kn),
            ),
            bend(
                p(mid - k, -kn),
                p(mid - k, -kn - 0.14),
                p(mid - e, -long_ + 0.2),
                p(mid - e, -long_),
            ),
        ]
        .concat();
        // (Shorts stop before the knee: straight from the hip to their end.)
        let (side, seam) = if long_ < kn + 0.02 {
            (
                [
                    bend(
                        p(mid + e, -long_),
                        p(mid + e + 0.004, -long_ + 0.08),
                        p(hip_, -rise * 0.95 - 0.05),
                        p(hip_, -rise * 0.92),
                    ),
                    down,
                ]
                .concat(),
                bend(
                    fork,
                    p(-out * 0.72, -rise - 0.04),
                    p(mid - e, -long_ + 0.08),
                    p(mid - e, -long_),
                ),
            )
        } else {
            (side, seam)
        };
        let thin = |mut l: Vec<Vec2>| {
            l.dedup_by(|a, b| a.distance(*b) < 1e-5);
            l
        };
        // (Its end is cut shorter over the instep than behind the heel.)
        let rise_ = if long_ < kn + 0.02 {
            0.0
        } else if back {
            -0.009
        } else {
            0.021
        };
        let low: Vec<Vec2> = (0..=16)
            .map(|i| {
                let t = i as f32 / 8.0 - 1.0;
                p(mid + e * t, -long_ + rise_ * (1.0 - t * t))
            })
            .collect();
        (
            vec![
                even(&low, steps(2.0 * e)),
                thin(side),
                vec![p(lean + w, 0.0), p(lean, up)],
                front,
                thin(seam),
            ],
            out,
        )
    };
    let ((mut a, ea), (mut k, ek)) = (leg(false), leg(true));
    let (ns, ni) = (steps(long(&a[1])), steps(long(&a[4])));
    for l in [&mut a, &mut k] {
        l[1] = even(&l[1], ns);
        l[4] = even(&l[4], ni);
        let (w, c) = (steps(long(&l[2])), steps(long(&l[3])));
        l[2] = even(&l[2], w);
        l[3] = even(&l[3], c);
    }
    let (ahead, behind) = (piece(&a), piece(&k));
    let span = |line: &[Vec2], v: f32| -> f32 {
        line.windows(2)
            .find(|w| (w[0].y - v) * (w[1].y - v) <= 0.0)
            .map_or(
                if (v - line[0].y).abs() < (v - line[line.len() - 1].y).abs() {
                    line[0].x
                } else {
                    line[line.len() - 1].x
                },
                |w| {
                    if (w[1].y - w[0].y).abs() < 1e-9 {
                        w[0].x
                    } else {
                        w[0].x + (w[1].x - w[0].x) * (v - w[0].y) / (w[1].y - w[0].y)
                    }
                },
            )
    };
    let place = |q: Vec2, back: bool, edges: &[Vec<Vec2>], ext: f32| -> Vec3 {
        let sign = if back { -1.0 } else { 1.0 };
        let grown = |c: Vec2, mid: Vec2| c + (c - mid).normalize_or(Vec2::Y) * 0.012;
        let height = y(q.y).min(belt + 0.02);
        let low = -rise - 0.015;
        if q.y > low {
            let Some(r) = m.level(Limb::Trunk, height.max(fork + 0.035)) else {
                return Vec3::new(q.x, height, 0.1 * sign);
            };
            let side = r.most(Vec2::X);
            let t = (q.x / span(&edges[1], q.y)).clamp(0.0, 1.0);
            let c = grown(
                if back {
                    r.along(r.round() * 0.5 + (side - r.round() * 0.5) * t)
                } else {
                    r.along(side * t)
                },
                Vec2::new(0.0, hips.z),
            );
            // (Past the middle, the fork goes under, from the front and from behind.)
            let under = (-q.x / ext).clamp(0.0, 1.0);
            return Vec3::new(
                c.x.abs().max(0.004),
                height - 0.02 * under * lisse(-rise * 0.7, -rise, q.y),
                c.y + (hips.z - c.y) * under,
            );
        }
        let Some(r) = m.level(Limb::Leg(false), height.max(ankle.y + 0.02)) else {
            return Vec3::new(ankle.x, height, 0.06 * sign);
        };
        let (inner, outer) = (r.most(-Vec2::X), r.most(Vec2::X));
        let (x0, x1) = (span(&edges[4], q.y), span(&edges[1], q.y));
        let t = ((q.x - x0) / (x1 - x0).max(1e-6)).clamp(0.0, 1.0);
        let c = if back {
            r.along(inner + (outer - inner) * t)
        } else {
            let from = inner - r.round();
            r.along(from + (outer - from) * t)
        };
        let mid = (r.at.iter().fold(Vec2::MAX, |a, b| a.min(*b))
            + r.at.iter().fold(Vec2::MIN, |a, b| a.max(*b)))
            * 0.5;
        let c = grown(c, mid);
        // (Its end goes around the shoe: over the instep in front, behind the heel at the back.)
        let near = lisse(ankle.y + 0.085, ankle.y + 0.02, height);
        let r = end / std::f32::consts::TAU * 1.12;
        let way = (c - mid).normalize_or(Vec2::Y);
        let c = c.lerp(Vec2::new(ankle.x, ankle.z + r - 0.066) + way * r, near);
        Vec3::new(c.x, y(q.y), c.y)
    };
    let mut b = Bench::default();
    let mut sides = Vec::new();
    let mut holds = Vec::new();
    for right in [false, true] {
        let flip = |v: Vec3| if right { Vec3::new(-v.x, v.y, v.z) } else { v };
        let doubled = |q: Vec2| {
            if q.y < -long_ + 0.035 || q.y > -0.04 {
                5.0
            } else {
                1.0
            }
        };
        let f = b.put(&ahead, u8::from(right), &[0, 2], right, &doubled, &|q| {
            flip(place(q, false, &a, ea))
        });
        let g = b.put(
            &behind,
            2 + u8::from(right),
            &[0, 2],
            !right,
            &doubled,
            &|q| flip(place(q, true, &k, ek)),
        );
        b.carry.extend([f[2].clone(), g[2].clone()]);
        for e in [1, 4] {
            b.same
                .extend(f[e].iter().copied().zip(g[e].iter().copied()));
        }
        for (e, back) in [(&f[2], false), (&g[2], true)] {
            for i in e {
                let q = b.flat[*i as usize];
                let (edges, x) = if back { (&k, ek) } else { (&a, ea) };
                let mut to = flip(place(Vec2::new(q.x, 0.0), back, edges, x));
                let c = Vec2::new(to.x, to.z - hips.z);
                let c = c * (1.0 - 0.009 / c.length());
                to = Vec3::new(c.x, y(q.y), c.y + hips.z);
                holds.push((*i, to, 0.004));
            }
        }
        b.free.push(
            f[0].iter()
                .copied()
                .chain(g[0].iter().rev().copied())
                .collect(),
        );
        sides.push((f, g));
    }
    let [(lf, lg), (rf, rg)] = &sides[..] else {
        return None;
    };
    b.same
        .extend(lf[3].iter().copied().zip(rf[3].iter().copied()));
    b.same
        .extend(lg[3].iter().copied().zip(rg[3].iter().copied()));
    b.free.push(
        lf[2]
            .iter()
            .rev()
            .copied()
            .chain(lg[2].iter().copied())
            .chain(rg[2].iter().rev().copied())
            .chain(rf[2].iter().copied())
            .collect(),
    );
    let mut g = b.done("trousers", stuff, holds);
    let darts = darts.into_inner();
    g.cloth.eased = g
        .cloth
        .flat
        .iter()
        .zip(&g.part)
        .map(|(t, part)| {
            let v = (t[0].y + t[1].y + t[2].y) / 3.0;
            // (Told from the hips up.)
            let own: Vec<_> = darts.iter().filter(|d| d.0 == (*part > 1)).collect();
            own.windows(2).find(|w| w[0].1 <= v && v <= w[1].1).map_or(
                if v > -0.01 {
                    own.last().map_or(1.0, |d| d.2)
                } else {
                    1.0
                },
                |w| {
                    let t = (v - w[0].1) / (w[1].1 - w[0].1).max(1e-6);
                    w[0].2 + (w[1].2 - w[0].2) * t
                },
            )
        })
        .collect();
    Some(g)
}

/// What someone does in a day, as poses to go through: `t` from 0 to 1 is one who sits down, turns and reaches; from 1 to 2, one who stands and stretches the other way.
fn lived(t: f32, legs: f32) -> Vec<(usize, Quat)> {
    if t <= 0.0 {
        return Vec::new();
    }
    let (a, b) = (1.0 - (t - 1.0).abs(), (t - 1.0).clamp(0.0, 1.0));
    let (a, b) = (a.max(0.0), (std::f32::consts::PI * b).sin().max(0.0));
    let of = |n: &str, [x, y, z]: [f32; 3], [u, v, w]: [f32; 3]| {
        let k = if n.contains("leg") { legs } else { 1.0 };
        (
            joint(n),
            Quat::from_rotation_z((z * a + w * b) * k)
                * Quat::from_rotation_y((y * a + v * b) * k)
                * Quat::from_rotation_x((x * a + u * b) * k),
        )
    };
    vec![
        of("spine0", [0.10, 0.06, 0.0], [-0.04, -0.06, 0.0]),
        of("spine1", [0.16, 0.07, 0.0], [-0.05, -0.07, 0.0]),
        of("spine2", [0.12, 0.07, 0.0], [-0.05, -0.07, 0.0]),
        of("l_upleg", [-0.75, 0.0, 0.10], [0.0, 0.0, 0.0]),
        of("r_upleg", [-0.60, 0.0, -0.08], [-0.2, 0.0, 0.0]),
        of("l_lowleg", [0.80, 0.0, 0.0], [0.05, 0.0, 0.0]),
        of("r_lowleg", [0.70, 0.0, 0.0], [0.3, 0.0, 0.0]),
        of("l_uparm", [-0.7, 0.0, 0.35], [0.0, 0.0, 0.35]),
        of("r_uparm", [-0.45, 0.0, -0.3], [-0.4, 0.0, -0.30]),
        of("l_lowarm", [-1.1, 0.0, 0.0], [-0.3, 0.0, 0.0]),
        of("r_lowarm", [-1.25, 0.0, 0.0], [-0.9, 0.0, 0.0]),
    ]
}

/// Puts a garment on: it is drawn to the body, falls on it, and the arms come down in it. `under`: what is worn below it.
pub fn wear(mut g: Garment, s: &Stand, shoes: &Shoes, under: &[&Garment]) -> Garment {
    let ground = shoes.solid.0.iter().map(|p| p.y).fold(s.ground, f32::min);
    // (What hangs from the shoulders is not sat in.)
    let legs = if g.name == "top" { 0.2 } else { 1.0 };
    let mut d = Drape::new(std::mem::take(&mut g.cloth), g.stuff);
    // (What is under it goes with the body: each of its points with the nearest of the skin.)
    let held: Vec<Vec<Follows>> = under
        .iter()
        .map(|u| {
            each(u.cloth.places.len(), |i| {
                let p = u.cloth.places[i];
                let k = (0..s.places.len())
                    .min_by(|a, b| {
                        s.places[*a]
                            .distance_squared(p)
                            .total_cmp(&s.places[*b].distance_squared(p))
                    })
                    .unwrap_or(0);
                s.follows[k]
            })
        })
        .collect();
    let hands = ["l_", "r_"].map(|side| {
        let of = |j: usize| {
            let n = JOINTS[j].0;
            n.starts_with(side)
                && ["wrist", "thumb", "index", "middle", "ring", "pinky"]
                    .iter()
                    .any(|h| n[2..].starts_with(h))
        };
        let mine: Vec<usize> = (0..s.places.len())
            .filter(|i| {
                s.follows[*i]
                    .iter()
                    .filter(|(j, _)| of(*j))
                    .map(|(_, m)| m)
                    .sum::<f32>()
                    > 0.4
            })
            .collect();
        (joint(&format!("{side}wrist")), mine)
    });
    // (Not the skin of the head: the neck of the body goes on under it, whole, where that one is cut and would leave a side of the neck open.)
    let field = |t: f32, bent: f32, near: (Vec3, Vec3)| {
        let mut body = s.moved(t, &lived(bent, legs));
        // (Hands are held out of the way of what is put on: a finger would catch a hem and carry it off. What is left of each is a stump.)
        let to = s.moves(t, &lived(bent, legs));
        for (j, mine) in &hands {
            let wrist = to[*j].turn * s.joints[*j] + to[*j].at;
            for i in mine {
                body[*i] = wrist + (body[*i] - wrist).clamp_length_max(0.045);
            }
        }
        let low = body.iter().fold(Vec3::MAX, |a, b| a.min(*b)) - 0.05;
        let high = body
            .iter()
            .fold(Vec3::MIN, |a, b| a.max(*b))
            .max(Vec3::new(0.0, 0.0, 0.0))
            + 0.05;
        let bones = s.moves(t, &lived(bent, legs));
        let more: Vec<(Vec<Vec3>, Vec<[u32; 3]>)> = under
            .iter()
            .zip(&held)
            .map(|(u, held)| u.closed(t, (bent > 0.0).then_some((&bones[..], &held[..]))))
            .collect();
        let shod: Vec<Vec3> = shoes
            .solid
            .0
            .iter()
            .zip(&shoes.solid_follows)
            .map(|(p, f)| {
                f.iter()
                    .map(|(j, w)| (bones[j].turn * *p + bones[j].at) * w)
                    .sum()
            })
            .collect();
        let low = low.min(shod.iter().fold(Vec3::MAX, |a, b| a.min(*b)) - 0.02);
        let mut all: Vec<(&[Vec3], &[[u32; 3]])> =
            vec![(&body, &s.triangles), (&shod, &shoes.solid.1)];
        all.extend(more.iter().map(|(p, t)| (&p[..], &t[..])));
        Field::new(&all, 0.009, 0.05, low.max(near.0), high.min(near.1)).above(if bent == 0.0 {
            ground
        } else {
            f32::MIN
        })
    };
    let (first, rest) = (s.moves(0.0, &[]), s.spread_joints());
    let pins = g.pins.clone();
    let pin = |d: &mut Drape, t: f32, bent: f32| {
        let to = s.moves(t, &lived(bent, legs));
        d.cloth.levels = pins
            .iter()
            .map(|(i, p, j, give)| {
                let turn = to[*j].turn * first[*j].turn.conjugate();
                let q = turn * (*p - first[*j].at) + to[*j].at;
                let way = turn
                    * (rest[JOINTS
                        .iter()
                        .position(|x| x.1 == *j && x.0.contains("wrist"))
                        .unwrap_or(*j)]
                        - rest[*j])
                        .normalize_or(Vec3::Y);
                (*i, way, q.dot(way), *give)
            })
            .collect();
    };
    pin(&mut d, 0.0, 0.0);
    let spread = field(0.0, 0.0, d.around());
    d.run(&spread, 30, 0.0, 0.35);
    d.run(&spread, 40, 1.0, 0.12);
    g.spread = d.cloth.places.clone();
    const TURNS: usize = 24;
    for k in 1..=TURNS {
        let t = k as f32 / TURNS as f32;
        pin(&mut d, t, 0.0);
        let f = field(t, 0.0, d.around());
        d.run(&f, 3, 1.0, 0.10);
    }
    // Trousers have been sat in, and keep it at the knees and the hips. What hangs from the shoulders is only let fall: moved in, it rides up and stays askew, and no one leaves it so.
    if g.name != "top" {
        for k in 1..=TURNS {
            let t = k as f32 / TURNS as f32;
            pin(&mut d, 1.0, t);
            let f = field(1.0, t, d.around());
            d.run(&f, 3, 1.0, 0.12);
        }
        for k in 1..=2 * TURNS {
            let t = 1.0 + k as f32 / (2 * TURNS) as f32;
            pin(&mut d, 1.0, t);
            let f = field(1.0, t, d.around());
            d.run(&f, 2, 1.0, 0.10);
        }
        pin(&mut d, 1.0, 0.0);
        let last = field(1.0, 0.0, d.around());
        // What it keeps of all that is what is left of it once its wearer stands again: creases, not the pose.
        // Whoever stands up again pulls their clothes straight: they slide back to where they hang from.
        let grip = g.stuff.grip;
        d.grips(0.03);
        d.run(&last, 90, 1.0, 0.06);
        d.grips(grip);
        d.run(&last, 20, 1.0, 0.08);
    }
    let last = field(1.0, 0.0, d.around());
    d.run(&last, 20, 1.0, 0.08);
    d.keep(g.stuff.keeps);
    d.run(&last, 90, 1.0, 0.03);
    d.run(&last, 25, 1.0, 0.25);
    g.history = Some(d.history());
    g.cloth = d.cloth;
    g
}

impl Garment {
    /// Its surface, each of its openings closed: what is worn over it rests on it. (`t`: how far the arms have come down; `moved`: the bones of another pose, and what each point follows.)
    pub fn closed(
        &self,
        t: f32,
        moved: Option<(&[Bone], &[Follows])>,
    ) -> (Vec<Vec3>, Vec<[u32; 3]>) {
        let mut p: Vec<Vec3> = match moved {
            Some((bones, held)) => self
                .cloth
                .places
                .iter()
                .zip(held)
                .map(|(p, f)| {
                    f.iter()
                        .map(|(j, w)| (bones[j].turn * *p + bones[j].at) * w)
                        .sum()
                })
                .collect(),
            None => self
                .spread
                .iter()
                .zip(&self.cloth.places)
                .map(|(a, b)| a.lerp(*b, t))
                .collect(),
        };
        let mut triangles = self.cloth.triangles.clone();
        for e in &self.free {
            let c = p.len() as u32;
            p.push(e.iter().map(|i| p[*i as usize]).sum::<Vec3>() / e.len() as f32);
            // (Which way round: the edge is run by its own triangle one way, by its lid the other.)
            let own = self
                .cloth
                .triangles
                .iter()
                .any(|t| (0..3).any(|k| t[k] == e[0] && t[(k + 1) % 3] == e[1]));
            for k in 0..e.len() {
                let (a, b) = (e[k], e[(k + 1) % e.len()]);
                if a != b {
                    triangles.push(if own { [b, a, c] } else { [a, b, c] });
                }
            }
        }
        (p, triangles)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_piece_is_covered_by_even_triangles_and_nothing_else() {
        let p = |x: f32, y: f32| Vec2::new(x, y);
        let ell = [
            p(0.0, 0.0),
            p(0.3, 0.0),
            p(0.3, 0.1),
            p(0.1, 0.1),
            p(0.1, 0.4),
            p(0.0, 0.4),
        ];
        let c = piece(
            &(0..6)
                .map(|k| {
                    let (a, b) = (ell[k], ell[(k + 1) % 6]);
                    even(&[a, b], steps(a.distance(b)))
                })
                .collect::<Vec<_>>(),
        );
        let area: f32 = c
            .triangles
            .iter()
            .map(|t| {
                let [a, b, d] = t.map(|i| c.at[i as usize]);
                (b - a).perp_dot(d - a) * 0.5
            })
            .sum();
        assert!((area - 0.06).abs() < 1e-4, "{area}");
        assert_eq!(c.edges.len(), 6);
        for t in &c.triangles {
            for k in 0..3 {
                let l = c.at[t[k] as usize].distance(c.at[t[(k + 1) % 3] as usize]);
                assert!(l < 2.1 * STEP && l > 0.3 * STEP, "{l}");
            }
        }
    }
}
