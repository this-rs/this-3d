//! A piece of surface told with fewer triangles: two vertices after the other become one, those that change least first, where
//! what was around them is best told. The border of the piece stays, so that its neighbours still meet it, and so does what the
//! surface is of: no hole is shut, no handle cut, no seam torn. The vertices of the source are kept as witnesses, hung over the
//! triangle that stands for them: how far the surface is from where it was is measured at them, not guessed.
use crate::cluster::{Table, edge};
use crate::geometry::{P, Tint, add, by, cross, dot, length, nearest, sub, unit};
use crate::skin::{Bone, Skin, apart};
use crate::weld::Vertices;
use std::cmp::Reverse;
use std::collections::BinaryHeap;

/// The vertices that there are, and the grid that every place is on.
pub struct Points<'a> {
    pub vertices: &'a Vertices,
    /// The first so many are of the source; the others were made.
    pub source: u32,
    pub step: f32,
    /// Of what bends, the poses in which it is measured how far off it is, besides as it is at rest.
    pub poses: &'a [Vec<Bone>],
}

/// A vertex that was made, for those that it stands for.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Made {
    pub position: P,
    pub normal: P,
    pub area: f32,
    pub uv: [f32; 2],
    pub tangent: P,
    pub tint: Tint,
    pub material: u16,
    pub skin: Option<Skin>,
}

/// How much light that falls otherwise than on the source counts, as a distance: how far normals turn, as an angle, times how
/// large the triangles are that do not show it, times this. A pixel of it is what a picture of the whole surface has too, with
/// one place looked at in each pixel (`crates/clusters-gpu/tests/frames.rs`).
const LIT: f32 = 2.;
/// And how much it weighs in which two vertices become one.
const BENT: f32 = 0.5;
/// And how much, that bones carry the one and the other to different places: what that really makes of it is measured when its turn comes.
const TORN: f32 = 0.05;
/// How much a stain counts that is shown lighter or darker than it is, or somewhere else, as a distance: by how much, times how large the triangles are
/// that show it so, times this. (A flat floor could be told with two triangles, but for what is on it.)
const STAINED: f32 = 0.7;
pub struct Reduced {
    /// Vertices of before, and those of `made` after them.
    pub triangles: Vec<[u32; 3]>,
    pub made: Vec<Made>,
    /// `(triangle, vertex of the source)`: who is hung over which.
    pub hung: Vec<(u32, u32)>,
    /// The furthest that any witness is from the surface that stands for it, and how far that is lit otherwise, as a distance.
    pub far: f32,
    pub lit: f32,
}

const NONE: u32 = u32::MAX;

#[derive(Clone, Copy, Default)]
struct Quadric([f64; 10], f64);
impl Quadric {
    fn plane(n: P, at: P, weight: f64) -> Self {
        let n = n.map(f64::from);
        let d = -(n[0] * f64::from(at[0]) + n[1] * f64::from(at[1]) + n[2] * f64::from(at[2]));
        let v = [n[0], n[1], n[2], d];
        let mut q = [0.; 10];
        let mut k = 0;
        for i in 0..4 {
            for j in i..4 {
                q[k] = v[i] * v[j] * weight;
                k += 1;
            }
        }
        Self(q, weight)
    }
    fn and(mut self, other: &Self) -> Self {
        for (a, b) in self.0.iter_mut().zip(&other.0) {
            *a += b;
        }
        self.1 += other.1;
        self
    }
    fn at(&self, p: P) -> f64 {
        let [x, y, z] = p.map(f64::from);
        let q = &self.0;
        q[0] * x * x
            + q[4] * y * y
            + q[7] * z * z
            + 2. * (q[1] * x * y + q[2] * x * z + q[5] * y * z + q[3] * x + q[6] * y + q[8] * z)
            + q[9]
    }
    /// How far `p` is from these planes, on the average.
    fn off(&self, p: P) -> f32 {
        (self.at(p).max(0.) / self.1.max(1e-300)).sqrt() as f32
    }
    /// Where they are best met, held a little to `near` for those directions in which they say nothing.
    fn least(&self, near: P) -> Option<P> {
        let q = &self.0;
        let hold = 1e-3 * (q[0] + q[4] + q[7]) / 3.;
        let n = near.map(f64::from);
        let (a, b, c, d, e, f) = (q[0] + hold, q[1], q[2], q[4] + hold, q[5], q[7] + hold);
        let r = [hold * n[0] - q[3], hold * n[1] - q[6], hold * n[2] - q[8]];
        let (m0, m1, m2) = (d * f - e * e, c * e - b * f, b * e - c * d);
        let det = a * m0 + b * m1 + c * m2;
        if det <= 0. || !det.is_finite() {
            return None;
        }
        let x = (m0 * r[0] + m1 * r[1] + m2 * r[2]) / det;
        let y = (m1 * r[0] + (a * f - c * c) * r[1] + (b * c - a * e) * r[2]) / det;
        let z = (m2 * r[0] + (b * c - a * e) * r[1] + (a * d - b * b) * r[2]) / det;
        let out = [x as f32, y as f32, z as f32];
        out.iter().all(|v| v.is_finite()).then_some(out)
    }
}

/// What keeps a place from going where it likes.
const STILL: u8 = 1;
const RIM: u8 = 2;
const SEAM: u8 = 4;

struct Piece<'a> {
    points: &'a Points<'a>,
    /// Vertices of the piece: who each is, or nobody if it was made here; at which of its places; how it is lit, and where it is
    /// in its picture.
    who: Vec<u32>,
    at: Vec<u32>,
    lit: Vec<P>,
    area: Vec<f32>,
    uv: Vec<[f32; 2]>,
    /// Which way its picture goes there, or nothing for all.
    way: Vec<P>,
    /// What lies over it, or nothing for all.
    tint: Vec<Tint>,
    material: Vec<u16>,
    /// What carries it, or nothing for all.
    skin: Vec<Skin>,
    /// The places: where, from `zero` on, and what is known of them.
    zero: P,
    p: Vec<P>,
    kind: Vec<u8>,
    quadric: Vec<Quadric>,
    /// The faces around a place are `rows[around.0..][..around.1]`; some of them may be gone.
    around: Vec<(u32, u32)>,
    rows: Vec<u32>,
    corners: Vec<[u32; 3]>,
    gone: Vec<bool>,
    /// Scratch: which places were seen, and when.
    seen: Vec<u32>,
    now: u32,
    /// Witnesses, hung in a list over each face.
    first: Vec<u32>,
    next: Vec<u32>,
    hung: Vec<u32>,
    spots: Vec<P>,
    /// Where each place is in each pose, one pose after the other for each of them, and where each witness is.
    posed: Vec<P>,
    borne: Vec<P>,
}

/// Two places that become one: `u` goes onto `v`, and both to `to`.
#[derive(Clone, Copy)]
struct Pair {
    v: u32,
    to: P,
    /// Whether `v` leaves where it was.
    moves: bool,
    cost: f32,
}

/// Triangles looked at four by four, for how far points are from the nearest of them.
#[derive(Default)]
struct Bench {
    faces: Vec<[P; 3]>,
    fours: Vec<Four>,
    /// The places that the corners of each are at, or nobody's for the one that two are to become; and where that one is in each pose.
    spots: Vec<[u32; 3]>,
    new: Vec<P>,
    /// What lies over the corners of each, if anything does.
    tints: Vec<[Tint; 3]>,
}
/// How far one tint is from another, as an eye has it: by the roots of the light that they leave.
fn differ(a: &Tint, b: &Tint) -> f32 {
    let of = |k: usize| (a[k].max(0.).sqrt() - b[k].max(0.).sqrt()).abs();
    of(0).max(of(1)).max(of(2)).max(0.5 * of(3))
}
fn mixed(a: &Tint, b: &Tint, t: f32) -> Tint {
    std::array::from_fn(|k| a[k] * (1. - t) + b[k] * t)
}
fn blend(of: &[Tint; 3], share: [f32; 3]) -> Tint {
    std::array::from_fn(|k| of[0][k] * share[0] + of[1][k] * share[1] + of[2][k] * share[2])
}
/// How large a triangle is, as the side of a square.
fn size(face: [P; 3]) -> f32 {
    (0.5 * length(cross(sub(face[1], face[0]), sub(face[2], face[0])))).sqrt()
}
type F = [f32; 4];
/// Three sides, each from where it starts, along, and one over the square of its length; and the plane.
struct Four {
    from: [[F; 3]; 3],
    along: [[F; 3]; 3],
    over: [F; 3],
    normal: [F; 3],
    flat: F,
}
impl Four {
    fn new(faces: &[[P; 3]]) -> Self {
        let face = |k: usize| faces[k.min(faces.len() - 1)];
        let mut out = Self {
            from: [[[0.; 4]; 3]; 3],
            along: [[[0.; 4]; 3]; 3],
            over: [[0.; 4]; 3],
            normal: [[0.; 4]; 3],
            flat: [0.; 4],
        };
        for k in 0..4 {
            let corners = face(k);
            for side in 0..3 {
                let (a, b) = (corners[side], corners[(side + 1) % 3]);
                let along = sub(b, a);
                let square = dot(along, along);
                out.over[side][k] = if square > 0. { 1. / square } else { 0. };
                for axis in 0..3 {
                    out.from[side][axis][k] = a[axis];
                    out.along[side][axis][k] = along[axis];
                }
            }
            let normal = cross(sub(corners[1], corners[0]), sub(corners[2], corners[0]));
            let square = dot(normal, normal);
            out.flat[k] = if square > 0. { 1. / square } else { 0. };
            for (to, own) in out.normal.iter_mut().zip(normal) {
                to[k] = own;
            }
        }
        out
    }
    /// The squares of how far `p` is from each.
    #[inline]
    fn apart(&self, p: P) -> F {
        let mut best = [f32::INFINITY; 4];
        let mut inside = [true; 4];
        let mut height = [0.; 4];
        for side in 0..3 {
            let (from, along, over) = (&self.from[side], &self.along[side], &self.over[side]);
            for k in 0..4 {
                let to = [p[0] - from[0][k], p[1] - from[1][k], p[2] - from[2][k]];
                let d = [along[0][k], along[1][k], along[2][k]];
                let t = ((to[0] * d[0] + to[1] * d[1] + to[2] * d[2]) * over[k]).clamp(0., 1.);
                let off = [to[0] - d[0] * t, to[1] - d[1] * t, to[2] - d[2] * t];
                best[k] = best[k].min(off[0] * off[0] + off[1] * off[1] + off[2] * off[2]);
                let n = [self.normal[0][k], self.normal[1][k], self.normal[2][k]];
                // On the same side of all three, seen along the normal.
                let turn = (d[1] * to[2] - d[2] * to[1]) * n[0]
                    + (d[2] * to[0] - d[0] * to[2]) * n[1]
                    + (d[0] * to[1] - d[1] * to[0]) * n[2];
                inside[k] &= turn >= 0.;
                height[k] = to[0] * n[0] + to[1] * n[1] + to[2] * n[2];
            }
        }
        for k in 0..4 {
            let plane = height[k] * height[k] * self.flat[k];
            if inside[k] && plane < best[k] {
                best[k] = plane;
            }
        }
        best
    }
}
impl Bench {
    fn set(&mut self) {
        self.fours.clear();
        self.fours.extend(self.faces.chunks(4).map(Four::new));
    }
    /// The nearest, and the square of how far it is.
    fn nearest(&self, p: P) -> (usize, f32) {
        let mut out = (0, f32::INFINITY);
        for (k, four) in self.fours.iter().enumerate() {
            for (i, d) in four.apart(p).into_iter().enumerate() {
                if d < out.1 {
                    out = (4 * k + i, d);
                }
            }
        }
        (out.0.min(self.faces.len().max(1) - 1), out.1)
    }
    /// The furthest of `most` and of what `p` is from the nearest: once that is known to be `most`, nothing more is looked at.
    fn worst(&self, p: P, most: f32) -> f32 {
        let mut best = f32::INFINITY;
        for four in &self.fours {
            for d in four.apart(p) {
                best = best.min(d);
            }
            if best <= most {
                return most;
            }
        }
        best
    }
}

#[derive(Default)]
struct Scratch {
    near: Vec<u32>,
    /// Who takes over from whom.
    map: Vec<(u32, u32)>,
    told: Vec<Pair>,
    loose: Vec<u32>,
    under: Bench,
    kept: Vec<u32>,
}

impl<'a> Piece<'a> {
    fn new(
        points: &'a Points<'a>,
        triangles: &[[u32; 3]],
        hung: &[(u32, u32)],
        locked: impl Fn(u32) -> bool,
    ) -> Self {
        let mut names: Table<u32, u32> = Table::default();
        let mut places: Table<u32, u32> = Table::default();
        let (mut who, mut at, mut p, mut kind) = (Vec::new(), Vec::new(), Vec::new(), Vec::new());
        // Near nought there are more numbers to tell places by.
        let zero = points.vertices.positions[triangles[0][0] as usize];
        let corners: Vec<[u32; 3]> = triangles
            .iter()
            .map(|corners| {
                corners.map(|v| {
                    *names.entry(v).or_insert_with(|| {
                        let place = points.vertices.place[v as usize];
                        let here = *places
                            .entry(place)
                            .and_modify(|here| kind[*here as usize] |= SEAM)
                            .or_insert_with(|| {
                                p.push(sub(points.vertices.positions[place as usize], zero));
                                kind.push(if locked(place) { STILL } else { 0 });
                                p.len() as u32 - 1
                            });
                        who.push(v);
                        at.push(here);
                        who.len() as u32 - 1
                    })
                })
            })
            .collect();
        let many = p.len();
        let mut count = vec![0_u32; many + 1];
        for face in &corners {
            for &c in face {
                count[at[c as usize] as usize + 1] += 1;
            }
        }
        for k in 0..many {
            count[k + 1] += count[k];
        }
        let around: Vec<(u32, u32)> = (0..many)
            .map(|k| (count[k], count[k + 1] - count[k]))
            .collect();
        let mut fill = count;
        let mut rows = vec![0; 3 * corners.len()];
        for (f, face) in corners.iter().enumerate() {
            for &c in face {
                let k = at[c as usize] as usize;
                rows[fill[k] as usize] = f as u32;
                fill[k] += 1;
            }
        }
        let mut piece = Self {
            points,
            lit: who
                .iter()
                .map(|&v| points.vertices.normals[v as usize])
                .collect(),
            area: who
                .iter()
                .map(|&v| points.vertices.areas[v as usize])
                .collect(),
            uv: who
                .iter()
                .map(|&v| points.vertices.uvs[v as usize])
                .collect(),
            way: if points.vertices.tangents.is_empty() {
                Vec::new()
            } else {
                (who.iter())
                    .map(|&v| points.vertices.tangents[v as usize])
                    .collect()
            },
            tint: (who.iter())
                .filter_map(|&v| points.vertices.tints.get(v as usize).copied())
                .collect(),
            material: who
                .iter()
                .map(|&v| points.vertices.materials[v as usize])
                .collect(),
            skin: (who.iter())
                .filter_map(|&v| points.vertices.skins.get(v as usize).copied())
                .collect(),
            who,
            at,
            zero,
            p,
            kind,
            quadric: vec![Quadric::default(); many],
            around,
            rows,
            gone: vec![false; corners.len()],
            seen: vec![0; many],
            now: 0,
            first: vec![NONE; corners.len()],
            next: Vec::new(),
            hung: Vec::new(),
            spots: Vec::new(),
            posed: Vec::new(),
            borne: Vec::new(),
            corners,
        };
        piece.look();
        piece.stand_in_poses();
        piece.take(hung);
        piece
    }

    fn spot(&self, corner: u32) -> P {
        self.p[self.at[corner as usize] as usize]
    }
    fn face(&self, f: u32) -> [P; 3] {
        self.corners[f as usize].map(|c| self.spot(c))
    }
    fn is(&self, place: u32, what: u8) -> bool {
        self.kind[place as usize] & what != 0
    }
    fn has(&self, f: u32, place: u32) -> bool {
        self.corners[f as usize]
            .iter()
            .any(|&c| self.at[c as usize] == place)
    }
    fn faces(&self, place: u32) -> impl Iterator<Item = u32> + '_ {
        let (from, many) = self.around[place as usize];
        self.rows[from as usize..(from + many) as usize]
            .iter()
            .copied()
            .filter(|&f| !self.gone[f as usize])
    }

    /// The planes that meet at each place, and which edges have one side only.
    fn look(&mut self) {
        let mut edges: Vec<(u64, u32)> = Vec::with_capacity(3 * self.corners.len());
        for f in 0..self.corners.len() {
            let spots = self.corners[f].map(|c| self.at[c as usize]);
            let [a, b, c] = self.face(f as u32);
            let normal = cross(sub(b, a), sub(c, a));
            let area = f64::from(length(normal));
            let plane = Quadric::plane(unit(normal), a, area);
            for k in 0..3 {
                let q = &mut self.quadric[spots[k] as usize];
                *q = q.and(&plane);
                edges.push((edge(spots[k], spots[(k + 1) % 3]), f as u32));
            }
        }
        edges.sort_unstable();
        for same in edges.chunk_by(|a, b| a.0 == b.0) {
            let (key, f) = same[0];
            let (a, b) = ((key >> 32) as usize, (key & 0xffff_ffff) as usize);
            if same.len() == 1 {
                self.kind[a] |= RIM;
                self.kind[b] |= RIM;
                // A border is held by a wall that stands on it.
                let [x, y, z] = self.face(f);
                let along = sub(self.p[b], self.p[a]);
                let wall = unit(cross(along, cross(sub(y, x), sub(z, x))));
                let weight = f64::from(dot(along, along)) * 2.;
                let plane = Quadric::plane(wall, self.p[a], weight);
                self.quadric[a] = self.quadric[a].and(&plane);
                self.quadric[b] = self.quadric[b].and(&plane);
            } else if same.len() > 2 {
                self.kind[a] |= STILL;
                self.kind[b] |= STILL;
            }
        }
    }

    /// Hangs the witnesses that come from before: every vertex of the source that is no longer one of the surface.
    fn take(&mut self, hung: &[(u32, u32)]) {
        for &(f, v) in hung {
            let w = self.witness(v);
            self.next[w as usize] = self.first[f as usize];
            self.first[f as usize] = w;
        }
    }
    fn witness(&mut self, v: u32) -> u32 {
        self.next.push(NONE);
        self.hung.push(v);
        let at = self.points.vertices.positions[v as usize];
        self.spots.push(sub(at, self.zero));
        if let Some(skin) = self.points.vertices.skins.get(v as usize) {
            let poses = self.points.poses.iter();
            self.borne.extend(poses.map(|pose| skin.carries(pose, at)));
        }
        self.next.len() as u32 - 1
    }

    /// Where each place is in each pose.
    fn stand_in_poses(&mut self) {
        if self.skin.is_empty() || self.points.poses.is_empty() {
            return;
        }
        let many = self.points.poses.len();
        self.posed = vec![[0.; 3]; many * self.p.len()];
        for (skin, &at) in self.skin.iter().zip(&self.at) {
            let place = add(self.p[at as usize], self.zero);
            for (k, pose) in self.points.poses.iter().enumerate() {
                self.posed[at as usize * many + k] = skin.carries(pose, place);
            }
        }
    }
    /// Where a place of a triangle is in a pose, as far as its corners say: `share` of each. A corner that is nobody's is at `new`.
    fn stands_in(&self, pose: usize, corners: [u32; 3], share: [f32; 3], new: P) -> P {
        let many = self.points.poses.len();
        let mut out = [0.; 3];
        for (corner, share) in corners.into_iter().zip(share) {
            let at = if corner == NONE {
                new
            } else {
                self.posed[corner as usize * many + pose]
            };
            for (to, x) in out.iter_mut().zip(at) {
                *to += share * x;
            }
        }
        out
    }
    /// The vertex of the piece that some face has at a place.
    fn vertex_at(&self, place: u32) -> Option<u32> {
        let f = self.faces(place).next()?;
        (self.corners[f as usize].into_iter()).find(|&c| self.at[c as usize] == place)
    }
    /// What carries the place that two become, and as much as which part of the second.
    fn both(&self, u: u32, pair: &Pair) -> Option<Skin> {
        let (a, b) = (self.vertex_at(u)?, self.vertex_at(pair.v)?);
        let t = self.along(u, pair);
        Some(self.skin[a as usize].between(&self.skin[b as usize], t))
    }
    /// How far the place that `u` and `v` become is from the one to the other.
    fn along(&self, u: u32, pair: &Pair) -> f32 {
        let (from, to) = (self.p[u as usize], self.p[pair.v as usize]);
        let along = sub(to, from);
        (dot(sub(pair.to, from), along) / dot(along, along)).clamp(0., 1.)
    }

    /// Notes who is beside a place.
    fn beside(&mut self, place: u32, out: &mut Vec<u32>) {
        out.clear();
        self.now += 1;
        self.seen[place as usize] = self.now;
        let (from, many) = self.around[place as usize];
        for k in from..from + many {
            let f = self.rows[k as usize];
            if self.gone[f as usize] {
                continue;
            }
            for c in self.corners[f as usize] {
                let other = self.at[c as usize];
                if self.seen[other as usize] != self.now {
                    self.seen[other as usize] = self.now;
                    out.push(other);
                }
            }
        }
    }

    /// Whether a face stays a face, and on its side, when the place `from` goes to `to`.
    fn stands(&self, f: u32, from: u32, to: P) -> bool {
        let [a, b, c] = self.face(f);
        let before = cross(sub(b, a), sub(c, a));
        let [a, b, c] = self.corners[f as usize].map(|c| {
            if self.at[c as usize] == from {
                to
            } else {
                self.spot(c)
            }
        });
        let (ab, bc, ca) = (sub(b, a), sub(c, b), sub(a, c));
        let after = cross(ab, sub(c, a));
        let long = dot(ab, ab).max(dot(bc, bc)).max(dot(ca, ca));
        let wide = dot(after, after);
        let same = dot(before, after);
        // No more than some seventy degrees, and no thinner than a fiftieth of its length.
        same > 0. && same * same > 0.09 * dot(before, before) * wide && wide > 0.0004 * long * long
    }

    /// Whether `u` may go onto `v`, and both to where the pair says. `near` has who is beside `u`; `map` is given who takes over
    /// from whom.
    fn may(&mut self, u: u32, pair: &Pair, near: &[u32], map: &mut Vec<(u32, u32)>) -> bool {
        let v = pair.v;
        map.clear();
        let mut shared = 0;
        for f in self.faces(u) {
            let (mut own, mut other) = (NONE, NONE);
            for c in self.corners[f as usize] {
                if self.at[c as usize] == u {
                    own = c;
                } else if self.at[c as usize] == v {
                    other = c;
                }
            }
            if other == NONE {
                continue;
            }
            shared += 1;
            match map.iter().find(|pair| pair.0 == own) {
                Some(&(_, known)) if known != other => return false,
                Some(_) => {}
                None => map.push((own, other)),
            }
        }
        // Along a border from a place that is on one, and across a surface from one that is not.
        if shared != if self.is(u, RIM) { 1 } else { 2 } {
            return false;
        }
        // Who is beside both is across one of these faces, or a handle would be pinched.
        self.now += 1;
        let stamp = self.now;
        for &n in near {
            self.seen[n as usize] = stamp;
        }
        let mut both = 0;
        let (from, many) = self.around[v as usize];
        for k in from..from + many {
            let f = self.rows[k as usize];
            if self.gone[f as usize] {
                continue;
            }
            for c in self.corners[f as usize] {
                let n = self.at[c as usize];
                if n != v && self.seen[n as usize] == stamp {
                    self.seen[n as usize] = 0;
                    both += 1;
                }
            }
        }
        if both != shared {
            return false;
        }
        for f in self.faces(u) {
            if self.has(f, v) {
                continue;
            }
            // Each of its vertices has somebody who takes over.
            let known = self.corners[f as usize]
                .iter()
                .any(|&c| self.at[c as usize] == u && map.iter().any(|pair| pair.0 == c));
            if !known || !self.stands(f, u, pair.to) {
                return false;
            }
        }
        !pair.moves
            || self
                .faces(v)
                .all(|f| self.has(f, u) || self.stands(f, v, pair.to))
    }

    /// Whom `u` is best put together with.
    fn best(&mut self, u: u32, scratch: &mut Scratch) -> Option<Pair> {
        if self.is(u, STILL) {
            return None;
        }
        let mut near = std::mem::take(&mut scratch.near);
        self.beside(u, &mut near);
        scratch.told.clear();
        for &v in &near {
            let pair = self.pair(u, v);
            scratch.told.push(pair);
        }
        scratch
            .told
            .sort_unstable_by(|a, b| a.cost.total_cmp(&b.cost).then(a.v.cmp(&b.v)));
        let mut found = None;
        for pair in &scratch.told {
            if self.may(u, pair, &near, &mut scratch.map) {
                found = Some(*pair);
                break;
            }
        }
        scratch.near = near;
        found
    }

    fn pair(&self, u: u32, v: u32) -> Pair {
        let (from, to) = (self.p[u as usize], self.p[v as usize]);
        let both = self.quadric[u as usize].and(&self.quadric[v as usize]);
        let along = sub(to, from);
        let long = length(along);
        // How far the light turns from one to the other.
        let turn = {
            let lit = |place: u32| {
                let f = self.faces(place).next();
                f.and_then(|f| {
                    self.corners[f as usize]
                        .iter()
                        .find(|&&c| self.at[c as usize] == place)
                })
                .map_or([0.; 3], |&c| self.lit[c as usize])
            };
            (2. * (1. - dot(unit(lit(u)), unit(lit(v)))).max(0.)).sqrt()
        };
        // And how far bones carry them apart, that are to be one.
        let torn = match (self.posed.is_empty(), self.vertex_at(u), self.vertex_at(v)) {
            (false, Some(a), Some(b)) if self.skin[a as usize] != self.skin[b as usize] => {
                let (own, at) = (&self.skin[b as usize], add(from, self.zero));
                let many = self.points.poses.len();
                let worst =
                    (self.points.poses.iter().enumerate()).fold(0_f32, |worst, (k, pose)| {
                        worst.max(apart(
                            own.carries(pose, at),
                            self.posed[u as usize * many + k],
                        ))
                    });
                worst.sqrt()
            }
            _ => 0.,
        };
        let stained = match (self.tint.is_empty(), self.vertex_at(u), self.vertex_at(v)) {
            (false, Some(a), Some(b)) => {
                0.25 * STAINED * differ(&self.tint[a as usize], &self.tint[b as usize])
            }
            _ => 0.,
        };
        let told =
            |at: P| both.off(at) + (BENT * 0.5 * turn + stained + 0.002) * long + TORN * torn;
        let mut out = Pair {
            v,
            to,
            moves: false,
            cost: told(to),
        };
        if self.kind[u as usize] | self.kind[v as usize] == 0 {
            // Even where it stays, it stands for both from now on.
            out.moves = true;
            let middle = by(add(from, to), 0.5);
            if let Some(best) = both.least(middle) {
                let step = self.points.step;
                let best = best.map(|x| (x / step).round() * step);
                let away = sub(best, middle);
                if dot(away, away) <= long * long {
                    let cost = told(best);
                    if cost < out.cost {
                        out = Pair {
                            v,
                            to: best,
                            moves: true,
                            cost,
                        };
                    }
                }
            }
        }
        out
    }

    /// The furthest that any witness of `u` and `v` would be, if they were put together, or `most` if none is further than that.
    fn trial(&self, u: u32, pair: &Pair, most: f32, under: &mut Bench) -> f32 {
        under.faces.clear();
        under.spots.clear();
        let v = pair.v;
        for (place, other) in [(u, v), (v, u)] {
            if place == v && !pair.moves {
                break;
            }
            for f in self.faces(place) {
                if !self.has(f, other) {
                    under.faces.push(self.corners[f as usize].map(|c| {
                        if self.at[c as usize] == place {
                            pair.to
                        } else {
                            self.spot(c)
                        }
                    }));
                    if !self.posed.is_empty() {
                        under.spots.push(self.corners[f as usize].map(|c| {
                            let at = self.at[c as usize];
                            if at == place { NONE } else { at }
                        }));
                    }
                }
            }
        }
        if under.faces.is_empty() {
            return most;
        }
        under.set();
        if !self.posed.is_empty() {
            return self.trial_in_poses(u, pair, most, under);
        }
        let mut worst = under.worst(self.p[u as usize], most * most);
        if pair.moves {
            worst = under.worst(self.p[v as usize], worst);
        }
        for (place, other) in [(u, NONE), (v, u)] {
            if place == v && !pair.moves {
                break;
            }
            for f in self.faces(place) {
                if other != NONE && self.has(f, other) {
                    continue;
                }
                let mut w = self.first[f as usize];
                while w != NONE {
                    worst = under.worst(self.spots[w as usize], worst);
                    w = self.next[w as usize];
                }
            }
        }
        if self.tint.is_empty() {
            return worst.sqrt();
        }
        worst.sqrt().max(STAINED * self.stains(u, pair, under))
    }

    /// The most that a witness of `u` and `v` would be stained otherwise than it is, times how large the triangle is that shows it so.
    fn stains(&self, u: u32, pair: &Pair, under: &mut Bench) -> f32 {
        let v = pair.v;
        let (Some(a), Some(b)) = (self.vertex_at(u), self.vertex_at(v)) else {
            return 0.;
        };
        let (a, b) = (self.tint[a as usize], self.tint[b as usize]);
        let new = if pair.moves {
            mixed(&a, &b, self.along(u, pair))
        } else {
            b
        };
        under.tints.clear();
        for (place, other) in [(u, v), (v, u)] {
            if place == v && !pair.moves {
                break;
            }
            for f in self.faces(place).filter(|&f| !self.has(f, other)) {
                under.tints.push(self.corners[f as usize].map(|c| {
                    if self.at[c as usize] == place {
                        new
                    } else {
                        self.tint[c as usize]
                    }
                }));
            }
        }
        let shown = |p: P, own: &Tint| {
            let (face, _) = under.nearest(p);
            let (share, _) = nearest(p, under.faces[face]);
            differ(own, &blend(&under.tints[face], share)) * size(under.faces[face])
        };
        let mut worst = shown(self.p[u as usize], &a);
        if pair.moves {
            worst = worst.max(shown(self.p[v as usize], &b));
        }
        for (place, other) in [(u, NONE), (v, u)] {
            if place == v && !pair.moves {
                break;
            }
            for f in self.faces(place) {
                if other != NONE && self.has(f, other) {
                    continue;
                }
                let mut w = self.first[f as usize];
                while w != NONE {
                    let own = self.hung[w as usize] as usize;
                    worst = worst.max(shown(
                        self.spots[w as usize],
                        &self.points.vertices.tints[own],
                    ));
                    w = self.next[w as usize];
                }
            }
        }
        worst
    }

    /// The same for what bends: in no pose, nor at rest.
    fn trial_in_poses(&self, u: u32, pair: &Pair, most: f32, under: &mut Bench) -> f32 {
        let v = pair.v;
        let many = self.points.poses.len();
        under.new.clear();
        if pair.moves {
            let Some(skin) = self.both(u, pair) else {
                return most;
            };
            let at = add(pair.to, self.zero);
            (under.new).extend(self.points.poses.iter().map(|pose| skin.carries(pose, at)));
        } else {
            let from = v as usize * many;
            under.new.extend_from_slice(&self.posed[from..from + many]);
        }
        let mut worst = most * most;
        let mut look = |p: P, borne: &[P]| {
            let (face, off) = under.nearest(p);
            let (share, _) = nearest(p, under.faces[face]);
            worst = worst.max(off);
            for (k, (at, new)) in borne.iter().zip(&under.new).enumerate() {
                let stands = self.stands_in(k, under.spots[face], share, *new);
                worst = worst.max(apart(stands, *at));
            }
        };
        let of = |place: u32| &self.posed[place as usize * many..][..many];
        look(self.p[u as usize], of(u));
        if pair.moves {
            look(self.p[v as usize], of(v));
        }
        for (place, other) in [(u, NONE), (v, u)] {
            if place == v && !pair.moves {
                break;
            }
            for f in self.faces(place) {
                if other != NONE && self.has(f, other) {
                    continue;
                }
                let mut w = self.first[f as usize];
                while w != NONE {
                    let own = w as usize;
                    look(self.spots[own], &self.borne[own * many..][..many]);
                    w = self.next[own];
                }
            }
        }
        worst.sqrt()
    }

    /// `u` goes onto `v`. What comes back is how many faces are gone.
    fn go(&mut self, u: u32, pair: &Pair, scratch: &mut Scratch) -> u32 {
        let v = pair.v;
        let (loose, kept) = (&mut scratch.loose, &mut scratch.kept);
        loose.clear();
        kept.clear();
        // Who leaves its place is a witness from now on, if it is of the source.
        let leaves = |piece: &mut Self, place: u32, loose: &mut Vec<u32>| {
            let (from, many) = piece.around[place as usize];
            let mut told = [NONE; 8];
            for k in from..from + many {
                let f = piece.rows[k as usize];
                if piece.gone[f as usize] {
                    continue;
                }
                for c in piece.corners[f as usize] {
                    let own = piece.who[c as usize];
                    if piece.at[c as usize] == place
                        && own < piece.points.source
                        && !told.contains(&own)
                    {
                        if let Some(free) = told.iter().position(|&t| t == NONE) {
                            told[free] = own;
                        }
                        loose.push(piece.witness(own));
                    }
                }
            }
        };
        leaves(self, u, loose);
        if pair.moves {
            leaves(self, v, loose);
        }
        let (mut lost, mut star) = (0, 0);
        for (place, other) in [(u, v), (v, u)] {
            let (from, many) = self.around[place as usize];
            let listens = place == u || pair.moves;
            for k in from..from + many {
                let f = self.rows[k as usize];
                if self.gone[f as usize] {
                    continue;
                }
                let goes = self.has(f, other);
                // Its witnesses are to be hung again, over whichever is nearest.
                if listens || goes {
                    let mut w = std::mem::replace(&mut self.first[f as usize], NONE);
                    while w != NONE {
                        loose.push(w);
                        w = self.next[w as usize];
                    }
                }
                if goes {
                    self.gone[f as usize] = true;
                    lost += 1;
                    continue;
                }
                if place == u {
                    let mut corners = self.corners[f as usize];
                    for c in &mut corners {
                        if self.at[*c as usize] == u {
                            *c = scratch
                                .map
                                .iter()
                                .find(|pair| pair.0 == *c)
                                .expect("a vertex that somebody takes over from")
                                .1;
                        }
                    }
                    self.corners[f as usize] = corners;
                }
                kept.push(f);
            }
            // Those that changed: around `u`, and around `v` where it moves.
            if place == u || pair.moves {
                star = kept.len();
            }
        }
        if pair.moves {
            let (a, b) = scratch.map[0];
            let t = self.along(u, pair);
            let (a, b) = (a as usize, b as usize);
            // It is lit as all that it stands for is, on the average.
            let whole = self.area[a] + self.area[b];
            let part = if whole > 0. {
                self.area[a] / whole
            } else {
                0.5
            };
            self.lit[b] = add(by(self.lit[a], part), by(self.lit[b], 1. - part));
            self.area[b] = whole;
            let uv = [0, 1].map(|k| self.uv[a][k] * (1. - t) + self.uv[b][k] * t);
            self.uv[b] = uv;
            if !self.tint.is_empty() {
                self.tint[b] = mixed(&self.tint[a], &self.tint[b], t);
            }
            if !self.way.is_empty() {
                self.way[b] = add(by(self.way[a], part), by(self.way[b], 1. - part));
            }
            if !self.skin.is_empty() {
                let skin = self.skin[a].between(&self.skin[b], t);
                let (at, many) = (add(pair.to, self.zero), self.points.poses.len());
                for (k, pose) in self.points.poses.iter().enumerate() {
                    self.posed[v as usize * many + k] = skin.carries(pose, at);
                }
                self.skin[b] = skin;
            }
            self.who[b] = NONE;
            self.p[v as usize] = pair.to;
        }
        self.quadric[v as usize] = self.quadric[v as usize].and(&self.quadric[u as usize]);
        self.kind[v as usize] |= self.kind[u as usize] & SEAM;
        self.around[v as usize] = (self.rows.len() as u32, kept.len() as u32);
        self.around[u as usize].1 = 0;
        self.rows.extend_from_slice(kept);
        // Over those that took the place of what was there; where all of it is gone, over those that are left beside it.
        let under = if star > 0 { &kept[..star] } else { &kept[..] };
        if !under.is_empty() {
            let bench = &mut scratch.under;
            bench.faces.clear();
            bench.faces.extend(under.iter().map(|&f| self.face(f)));
            bench.set();
            for &w in loose.iter() {
                let best = under[bench.nearest(self.spots[w as usize]).0];
                self.next[w as usize] = self.first[best as usize];
                self.first[best as usize] = w;
            }
        }
        lost
    }
}

/// `triangles` told with `aim` of them, or with as few as it can.
pub fn reduce(
    points: &Points<'_>,
    triangles: &[[u32; 3]],
    hung: &[(u32, u32)],
    locked: impl Fn(u32) -> bool,
    aim: usize,
) -> Reduced {
    let mut piece = Piece::new(points, triangles, hung, locked);
    let many = piece.p.len();
    let mut left = triangles.len();
    let mut stamp = vec![0_u32; many];
    let mut tried = vec![false; many];
    let mut goes: Vec<Option<Pair>> = vec![None; many];
    let mut heap = BinaryHeap::with_capacity(2 * many);
    let mut scratch = Scratch::default();
    let mut link = Vec::new();
    for u in 0..many as u32 {
        goes[u as usize] = piece.best(u, &mut scratch);
        if let Some(pair) = &goes[u as usize] {
            heap.push(Reverse((pair.cost.to_bits(), u, 0)));
        }
    }
    while left > aim {
        let Some(Reverse((cost, u, told))) = heap.pop() else {
            break;
        };
        if stamp[u as usize] != told || piece.around[u as usize].1 == 0 {
            continue;
        }
        let Some(pair) = goes[u as usize] else {
            continue;
        };
        // What it would really cost is only looked at when its turn comes.
        if !tried[u as usize] {
            let far = piece.trial(u, &pair, f32::from_bits(cost), &mut scratch.under);
            if far.to_bits() > cost {
                tried[u as usize] = true;
                heap.push(Reverse((far.to_bits(), u, told)));
                continue;
            }
        }
        let mut near = std::mem::take(&mut scratch.near);
        piece.beside(u, &mut near);
        let still = near.contains(&pair.v) && piece.may(u, &pair, &near, &mut scratch.map);
        scratch.near = near;
        link.clear();
        if still {
            left -= piece.go(u, &pair, &mut scratch) as usize;
            stamp[u as usize] += 1;
            goes[u as usize] = None;
            piece.beside(pair.v, &mut link);
        }
        let v = if still { pair.v } else { u };
        link.push(v);
        for &n in &link {
            // Only what has to do with the two that were put together is another matter than before.
            let old = goes[n as usize].filter(|old| n != v && old.v != u && old.v != v);
            let new = if let Some(old) = old {
                let new = piece.pair(n, v);
                if new.cost >= old.cost {
                    tried[n as usize] = false;
                    continue;
                }
                let mut near = std::mem::take(&mut scratch.near);
                piece.beside(n, &mut near);
                let may = piece.may(n, &new, &near, &mut scratch.map);
                scratch.near = near;
                if !may {
                    tried[n as usize] = false;
                    continue;
                }
                Some(new)
            } else {
                piece.best(n, &mut scratch)
            };
            stamp[n as usize] += 1;
            tried[n as usize] = false;
            goes[n as usize] = new;
            if let Some(pair) = new {
                heap.push(Reverse((pair.cost.to_bits(), n, stamp[n as usize])));
            }
        }
    }
    finish(&piece)
}

fn finish(piece: &Piece<'_>) -> Reduced {
    let mut out = Reduced {
        triangles: Vec::new(),
        made: Vec::new(),
        hung: Vec::new(),
        far: 0.,
        lit: 0.,
    };
    let base = piece.points.vertices.positions.len() as u32;
    let mut names = vec![NONE; piece.who.len()];
    let (mut sum, mut many, mut stained) = (0., 0., 0_f32);
    for f in 0..piece.corners.len() {
        if piece.gone[f] {
            continue;
        }
        let corners = piece.corners[f];
        let to = out.triangles.len() as u32;
        out.triangles.push(corners.map(|c| {
            let k = c as usize;
            if piece.who[k] != NONE {
                return piece.who[k];
            }
            if names[k] == NONE {
                names[k] = base + out.made.len() as u32;
                out.made.push(Made {
                    position: add(piece.spot(c), piece.zero),
                    normal: piece.lit[k],
                    area: piece.area[k],
                    uv: piece.uv[k],
                    tangent: piece.way.get(k).copied().unwrap_or_default(),
                    tint: piece.tint.get(k).copied().unwrap_or_default(),
                    material: piece.material[k],
                    skin: piece.skin.get(k).copied(),
                });
            }
            names[k]
        }));
        let face = piece.face(f as u32);
        let area = 0.5 * length(cross(sub(face[1], face[0]), sub(face[2], face[0])));
        let lit = corners.map(|c| piece.lit[c as usize]);
        let tints = (!piece.tint.is_empty()).then(|| corners.map(|c| piece.tint[c as usize]));
        let mut w = piece.first[f];
        while w != NONE {
            let v = piece.hung[w as usize];
            out.hung.push((to, v));
            let (share, off) = nearest(piece.spots[w as usize], face);
            out.far = out.far.max(off);
            if !piece.posed.is_empty() {
                let (own, many) = (w as usize, piece.points.poses.len());
                let at = corners.map(|c| piece.at[c as usize]);
                for (k, borne) in piece.borne[own * many..][..many].iter().enumerate() {
                    let stands = piece.stands_in(k, at, share, [0.; 3]);
                    out.far = out.far.max(apart(stands, *borne));
                }
            }
            let normal = unit(
                [0, 1, 2]
                    .map(|k| lit[0][k] * share[0] + lit[1][k] * share[1] + lit[2][k] * share[2]),
            );
            let turn = 2. * (1. - dot(normal, piece.points.vertices.normals[v as usize])).max(0.);
            sum += turn * area;
            many += 1.;
            if let Some(tints) = &tints {
                let own = &piece.points.vertices.tints[v as usize];
                stained = stained.max(differ(own, &blend(tints, share)) * area.sqrt());
            }
            w = piece.next[w as usize];
        }
    }
    out.far = out.far.sqrt();
    if many > 0. {
        out.lit = LIT * (sum / many as f32).sqrt();
    }
    out.lit = out.lit.max(STAINED * stained);
    out
}
