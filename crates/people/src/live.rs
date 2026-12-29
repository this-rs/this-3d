//! A body as it lives, for an engine that draws it: what its flesh does when a joint turns, and what it becomes when it changes — fatter, stronger, older. All is told on a few
//! thousand points of its skin; every other point of the skin and of what is worn on it says which three it goes with. An engine asks once an image where those few have gone
//! (`Live::moved`), and its graphics card does the rest (`gpu::MOVE`).
//!
//! Nothing here needs what made the person: it is read from the file (`extras.this.live`).

/// The highest power of a turn that is looked at.
pub const DEGREE: usize = 4;
/// How many products of the three numbers of a turn that makes.
pub const TERMS: usize = 34;

/// The products of the three numbers of a turn (the axis, by the sine of half the angle), up to the fourth power. None is there when nothing turns.
pub fn terms(q: [f32; 4]) -> [f32; TERMS] {
    let s = if q[3] < 0.0 { -1.0 } else { 1.0 };
    let v = [q[0] * s, q[1] * s, q[2] * s];
    let mut out = [0.0; TERMS];
    // (Each product is one of the degree before, times a number that is not before its last.)
    let mut last = [0usize; TERMS];
    for k in 0..3 {
        (out[k], last[k]) = (v[k], k);
    }
    let (mut from, mut to) = (0, 3);
    for _ in 1..DEGREE {
        let mut n = to;
        for i in from..to {
            for (k, x) in v.iter().enumerate().skip(last[i]) {
                (out[n], last[n]) = (out[i] * x, k);
                n += 1;
            }
        }
        (from, to) = (to, n);
    }
    out
}

/// A shape: some points, and where they go (metres).
pub type Shape = Vec<(u32, [f32; 3])>;

/// What the skin around a joint does as it turns: shapes, and how much of each there is for each product of the turn.
#[derive(Debug, Clone, PartialEq)]
pub struct Bend {
    pub joint: usize,
    /// If it only bends one way, as a knee does: about what. What else a turn has is not its flesh's business. (Nothing: any way.)
    pub hinge: [f32; 3],
    /// What the turn of a file is told between, for it to be the one that was learnt: what bears the joint, as the file has it, then the joint itself.
    pub between: [[f32; 4]; 2],
    pub shapes: Vec<Shape>,
    pub by: Vec<[f32; TERMS]>,
    /// Between what the three numbers of a turn were when it was learnt, and how much there was then of each shape. Past that nothing was seen, and a polynomial says anything:
    /// a joint that an animation breaks has the flesh of one that is bent as far as people do.
    pub within: [[f32; 3]; 2],
    pub most: Vec<[f32; 2]>,
    /// Turns that people do there: those it was learnt on.
    pub seen: Vec<[f32; 4]>,
}
impl Default for Bend {
    fn default() -> Self {
        Self {
            joint: 0,
            hinge: [0.0; 3],
            between: [STILL; 2],
            shapes: Vec::new(),
            by: Vec::new(),
            within: [[-1.0; 3], [1.0; 3]],
            most: Vec::new(),
            seen: Vec::new(),
        }
    }
}
/// A joint that has not turned.
pub const STILL: [f32; 4] = [0.0, 0.0, 0.0, 1.0];
fn after(a: [f32; 4], b: [f32; 4]) -> [f32; 4] {
    let [ax, ay, az, aw] = a;
    let [bx, by, bz, bw] = b;
    [
        aw * bx + ax * bw + ay * bz - az * by,
        aw * by - ax * bz + ay * bw + az * bx,
        aw * bz + ax * by - ay * bx + az * bw,
        aw * bw - ax * bx - ay * by - az * bz,
    ]
}
impl Bend {
    /// What a turn is for it: that of the joint it was learnt on, about its hinge if it has one, no further than was seen.
    fn own(&self, q: [f32; 4]) -> [f32; 3] {
        let mut q = after(after(self.between[0], q), self.between[1]);
        if q[3] < 0.0 {
            q = q.map(|x| -x);
        }
        let h = self.hinge;
        let mut v = [q[0], q[1], q[2]];
        if h != [0.0; 3] {
            // (The part of it that is about the hinge.)
            let along = v[0] * h[0] + v[1] * h[1] + v[2] * h[2];
            let long = (along * along + q[3] * q[3]).sqrt().max(1e-9);
            v = h.map(|x| x * along / long);
        }
        let [low, high] = self.within;
        std::array::from_fn(|k| v[k].clamp(low[k], high[k]))
    }
    fn terms(&self, q: [f32; 4]) -> [f32; TERMS] {
        let [x, y, z] = self.own(q);
        terms([x, y, z, 1.0])
    }
    /// The products it answers to for this turn: none when it has not turned.
    pub fn told(&self, q: [f32; 4]) -> [f32; TERMS] {
        let (now, still) = (self.terms(q), self.terms(STILL));
        std::array::from_fn(|k| now[k] - still[k])
    }
    /// How much of each shape there is for this turn.
    pub fn parts(&self, q: [f32; 4]) -> impl Iterator<Item = f32> + '_ {
        let t = self.told(q);
        self.by.iter().enumerate().map(move |(k, b)| {
            let part: f32 = b.iter().zip(&t).map(|(a, b)| a * b).sum();
            self.most.get(k).map_or(part, |m| part.clamp(m[0], m[1]))
        })
    }
    /// Notes how far these turns went, the ones it was learnt on.
    pub fn bounded(mut self, turns: &[[f32; 4]]) -> Self {
        self.within = [[-1.0; 3], [1.0; 3]];
        self.most = Vec::new();
        let mut within = [[f32::MAX; 3], [f32::MIN; 3]];
        let mut most = vec![[0.0f32; 2]; self.by.len()];
        for q in turns {
            let own = self.own(*q);
            for k in 0..3 {
                within[0][k] = within[0][k].min(own[k]);
                within[1][k] = within[1][k].max(own[k]);
            }
            for (m, p) in most.iter_mut().zip(self.parts(*q)) {
                *m = [m[0].min(p), m[1].max(p)];
            }
        }
        if !turns.is_empty() {
            (self.within, self.most) = (within, most);
        }
        self
    }
    /// Adds what it does to these points.
    pub fn add(&self, q: [f32; 4], to: &mut [[f32; 3]]) {
        for (part, s) in self.parts(q).zip(&self.shapes) {
            if part != 0.0 {
                for (i, d) in s {
                    let p = &mut to[*i as usize];
                    for k in 0..3 {
                        p[k] += d[k] * part;
                    }
                }
            }
        }
    }
}

/// A bone inside a limb. An arm that turns about its own length does not turn as a rod does: its skin stays by the shoulder, goes with the elbow, and between the two it is wrung little by
/// little. So a limb has several bones, one after the other, that take each their part of that turn: without them a shoulder that turns is crushed like the paper of a sweet.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Roll {
    pub joint: usize,
    /// Of whose turn it takes a part, and how much: that of the joint that bears the limb is given back (-1 at the shoulder, nothing at the elbow), that of the one at its end is
    /// taken before it comes (a wrist: 0 at the elbow, 1 at the hand).
    pub of: usize,
    pub part: f32,
    /// Whether that joint is the one at its end.
    pub end: bool,
    /// How the limb lies where the turn is told: along it, across it, and what it bends about.
    pub lies: [f32; 4],
    pub between: [[f32; 4]; 2],
    /// Its length in the file, and how far that joint is turned there.
    pub axis: [f32; 3],
    pub still: f32,
}
impl Roll {
    /// How far the joint is turned about the length of the limb (radians), what it bends left out.
    pub fn about(&self, q: [f32; 4]) -> f32 {
        let l = self.lies;
        let own = after(after(self.between[0], q), self.between[1]);
        let [x, y, z, w] = after([-l[0], -l[1], -l[2], l[3]], after(own, l));
        let (up, over) = (
            2.0 * (y * z + x * w),
            1.0 - 2.0 * (x * x + if self.end { z * z } else { y * y }),
        );
        // (Bent by a right angle both ways at once there is no telling: no joint goes there, and nothing jumps if one does.)
        let told = ((up * up + over * over - 0.01) / 0.05).clamp(0.0, 1.0);
        up.atan2(over) * told * told * (3.0 - 2.0 * told)
    }
    /// How it is then turned, in the bone that bears it.
    pub fn turn(&self, q: [f32; 4]) -> [f32; 4] {
        let (s, c) = (0.5 * self.part * (self.about(q) - self.still)).sin_cos();
        let [x, y, z] = self.axis;
        [x * s, y * s, z * s, c]
    }
}

/// One way a body changes: where its points and its joints go when it has gone all of it.
#[derive(Debug, Clone, PartialEq, Default)]
pub struct Way {
    pub name: String,
    pub moves: Shape,
    pub joints: Vec<[f32; 3]>,
    /// How much higher the whole of it then stands (metres): its soles stay on the ground.
    pub lift: f32,
}
/// What the expression of a face is called that goes with a way: what of it the points of the body do not say.
pub const WAY: &str = "way ";

#[derive(Debug, Clone, PartialEq, Default)]
pub struct Live {
    pub places: Vec<[f32; 3]>,
    pub triangles: Vec<[u32; 3]>,
    pub bends: Vec<Bend>,
    pub ways: Vec<Way>,
    pub rolls: Vec<Roll>,
    /// The four bones that bear each of its points, and how much each does (of 255).
    pub bears: Vec<([u8; 4], [u8; 4])>,
    /// Where it is closed on itself as the file has it — under an arm that hangs — its triangles do not say how it looks: these points, and how they do.
    pub folds: Vec<(u32, [f32; 3])>,
}
/// Where one of its points is in the file, where it is now (metres), and how it has turned.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Stands {
    pub from: [f32; 3],
    pub at: [f32; 3],
    pub turn: [f32; 4],
}
/// What takes a point of the file to where a bone has it now: three rows of four numbers, a turn and a place.
pub type Row = [[f32; 4]; 3];

/// What a shape is rounded to (metres).
const STEP: f32 = 1e-5;
const MAGIC: &[u8; 8] = b"THISLIV3";

fn cross(a: [f32; 3], b: [f32; 3]) -> [f32; 3] {
    [
        a[1] * b[2] - a[2] * b[1],
        a[2] * b[0] - a[0] * b[2],
        a[0] * b[1] - a[1] * b[0],
    ]
}

impl Live {
    /// How the bones inside its limbs are turned once its joints are: to be set before anything is drawn. (`turns`: as in `moved`, by joint; those of these bones are written there.)
    pub fn roll(&self, turns: &mut [[f32; 4]]) {
        for r in &self.rolls {
            if r.joint < turns.len() && r.of < turns.len() {
                turns[r.joint] = r.turn(turns[r.of]);
            }
        }
    }
    /// How each of its points looks as the file has it. (Each as those around it do: how one point of a fold looks is chance, how a finger's breadth of it does is not.)
    pub fn looks(&self) -> Vec<[f32; 3]> {
        let mut was = self.normals(&self.places);
        for (i, n) in &self.folds {
            if let Some(w) = was.get_mut(*i as usize) {
                *w = *n;
            }
        }
        self.evened(was)
    }
    /// Each among its neighbours, three times.
    fn evened(&self, mut n: Vec<[f32; 3]>) -> Vec<[f32; 3]> {
        for _ in 0..3 {
            let was = n.clone();
            n.fill([0.0; 3]);
            for t in &self.triangles {
                let [a, b, c] = t.map(|i| was[i as usize]);
                let s: [f32; 3] = std::array::from_fn(|k| a[k] + b[k] + c[k]);
                for i in t {
                    let n = &mut n[*i as usize];
                    for k in 0..3 {
                        n[k] += s[k];
                    }
                }
            }
            for n in &mut n {
                let l = (n[0] * n[0] + n[1] * n[1] + n[2] * n[2]).sqrt().max(1e-20);
                *n = n.map(|x| x / l);
            }
        }
        n
    }
    fn normals(&self, p: &[[f32; 3]]) -> Vec<[f32; 3]> {
        let mut n = vec![[0.0f32; 3]; p.len()];
        for t in &self.triangles {
            let [a, b, c] = t.map(|i| p[i as usize]);
            let f = cross(
                std::array::from_fn(|k| b[k] - a[k]),
                std::array::from_fn(|k| c[k] - a[k]),
            );
            for i in t {
                let n = &mut n[*i as usize];
                for k in 0..3 {
                    n[k] += f[k];
                }
            }
        }
        for n in &mut n {
            let l = (n[0] * n[0] + n[1] * n[1] + n[2] * n[2]).sqrt().max(1e-20);
            *n = n.map(|x| x / l);
        }
        n
    }
    /// What each of its points has more than in the file, before any bone moves it: its place, then its normal. `turns`: how each joint has turned since the file, in the frame of
    /// the one that bears it (a quaternion); `ways`: how far it has gone each way.
    pub fn moved(&self, turns: &[[f32; 4]], ways: &[f32]) -> Vec<[f32; 6]> {
        let mut by = vec![[0.0f32; 3]; self.places.len()];
        for (w, way) in ways.iter().zip(&self.ways) {
            if *w != 0.0 {
                for (i, d) in &way.moves {
                    let p = &mut by[*i as usize];
                    for k in 0..3 {
                        p[k] += d[k] * w;
                    }
                }
            }
        }
        for b in &self.bends {
            if let Some(q) = turns.get(b.joint) {
                b.add(*q, &mut by);
            }
        }
        let now: Vec<[f32; 3]> = self
            .places
            .iter()
            .zip(&by)
            .map(|(p, d)| std::array::from_fn(|k| p[k] + d[k]))
            .collect();
        let (was, is) = (self.normals(&self.places), self.normals(&now));
        by.iter()
            .zip(was.iter().zip(&is))
            .map(|(d, (a, b))| [d[0], d[1], d[2], b[0] - a[0], b[1] - a[1], b[2] - a[2]])
            .collect()
    }
    /// Where each of its points is once its bones have it (`bones`: what each bone takes the file by). A skin that goes with three of them goes where they are, and what it stands over them
    /// turns as they do (`on`), without its bones: a point holds on four at the most, and where a limb comes out of a trunk there are more that bear it.
    ///
    /// How it has turned: bones that have turned far from one another say little of it — under an arm held up, the mean of their two turns is nearly nothing. So it turns as they do on the
    /// whole, then by what is left for it to look where the skin itself does, where it has gone. All that lies on it has turned so: how it looks, the hairs that grow there.
    pub fn held(&self, gone: &[[f32; 6]], bones: &[Row]) -> Vec<Stands> {
        let turns: Vec<[f32; 4]> = bones.iter().map(turn_of).collect();
        let (at, about): (Vec<[f32; 3]>, Vec<[f32; 4]>) = self
            .places
            .iter()
            .zip(gone)
            .zip(&self.bears)
            .map(|((p, d), (who, much))| {
                let p: [f32; 3] = std::array::from_fn(|k| p[k] + d[k]);
                let (mut to, mut q) = ([0.0f32; 3], [0.0f32; 4]);
                for (b, w) in who.iter().zip(much).filter(|x| *x.1 > 0) {
                    let (Some(m), Some(r)) =
                        (bones.get(usize::from(*b)), turns.get(usize::from(*b)))
                    else {
                        continue;
                    };
                    let w = f32::from(*w) / 255.0;
                    for k in 0..3 {
                        let [x, y, z, t] = m[k];
                        to[k] += (x * p[0] + y * p[1] + z * p[2] + t) * w;
                    }
                    add(&mut q, *r, w);
                }
                (to, unit(q))
            })
            .unzip();
        // (A fold that is still closed looks as it did, whatever its triangles say: one that has opened looks as they do.)
        let mut now = self.normals(&at);
        if !self.folds.is_empty() {
            let raw = self.normals(&self.places);
            for (i, n) in &self.folds {
                let i = *i as usize;
                if let (Some(is), Some(was), Some(q)) = (now.get_mut(i), raw.get(i), about.get(i)) {
                    let (was, shut) = (rotated(*q, *was), rotated(*q, *n));
                    let same = was[0] * is[0] + was[1] * is[1] + was[2] * is[2];
                    let t = ((0.94 - same) / 0.30).clamp(0.0, 1.0);
                    let open = t * t * (3.0 - 2.0 * t);
                    let n: [f32; 3] = std::array::from_fn(|k| shut[k] + (is[k] - shut[k]) * open);
                    let l = (n[0] * n[0] + n[1] * n[1] + n[2] * n[2]).sqrt();
                    if l > 1e-6 {
                        *is = n.map(|x| x / l);
                    }
                }
            }
        }
        self.evened(now)
            .iter()
            .zip(self.looks())
            .zip(about)
            .zip(at.iter().zip(&self.places))
            .map(|(((is, was), q), (at, p))| {
                let [a, b] = [rotated(q, was), *is];
                let c = cross(a, b);
                let w = 1.0 + a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
                let turn = unit(after([c[0], c[1], c[2], w.max(1e-4)], q));
                Stands {
                    from: *p,
                    at: *at,
                    turn,
                }
            })
            .collect()
    }
    /// Where a joint has gone (metres) when the body has gone this far each way.
    pub fn joint(&self, k: usize, ways: &[f32]) -> [f32; 3] {
        ways.iter()
            .zip(&self.ways)
            .filter_map(|(w, way)| Some(way.joints.get(k)?.map(|x| x * w)))
            .fold([0.0; 3], |a, b| std::array::from_fn(|k| a[k] + b[k]))
    }

    /// How much higher it then stands.
    pub fn lift(&self, ways: &[f32]) -> f32 {
        ways.iter()
            .zip(&self.ways)
            .map(|(w, way)| w * way.lift)
            .sum()
    }

    pub fn write(&self) -> Vec<u8> {
        let mut o = MAGIC.to_vec();
        let int = |o: &mut Vec<u8>, n: usize| o.extend((n as u32).to_le_bytes());
        for n in [
            self.places.len(),
            self.triangles.len(),
            self.bends.len(),
            self.ways.len(),
            self.rolls.len(),
            self.folds.len(),
        ] {
            int(&mut o, n);
        }
        // (A body that nothing bears is borne by its first bone.)
        for i in 0..self.places.len() {
            let (who, much) = self
                .bears
                .get(i)
                .copied()
                .unwrap_or(([0; 4], [255, 0, 0, 0]));
            o.extend(who);
            o.extend(much);
        }
        for (i, n) in &self.folds {
            o.extend(i.to_le_bytes());
            for x in n {
                o.extend(x.to_le_bytes());
            }
        }
        for r in &self.rolls {
            for n in [r.joint, r.of, usize::from(r.end)] {
                int(&mut o, n);
            }
            for x in [r.part, r.still]
                .iter()
                .chain(&r.axis)
                .chain(&r.lies)
                .chain(r.between.iter().flatten())
            {
                o.extend(x.to_le_bytes());
            }
        }
        for x in self.places.iter().flatten() {
            o.extend(x.to_le_bytes());
        }
        for i in self.triangles.iter().flatten() {
            o.extend(i.to_le_bytes());
        }
        for b in &self.bends {
            bend_to(b, &mut o);
        }
        for w in &self.ways {
            int(&mut o, w.name.len());
            o.extend(w.name.as_bytes());
            int(&mut o, w.joints.len());
            for x in w.joints.iter().flatten() {
                o.extend(x.to_le_bytes());
            }
            o.extend(w.lift.to_le_bytes());
            shape_to(&w.moves, &mut o);
        }
        o
    }
    pub fn read(file: &[u8]) -> Result<Self, String> {
        let mut r = Reader { o: file, at: 0 };
        if r.take(8)? != MAGIC {
            return Err("not a body of this edition".into());
        }
        let [points, triangles, bends, ways] = [r.int()?, r.int()?, r.int()?, r.int()?];
        let (many, folds) = (r.int()?, r.int()?);
        let bears = r
            .take(points.saturating_mul(8))?
            .as_chunks::<8>()
            .0
            .iter()
            .map(|[a, b, c, d, e, f, g, h]| ([*a, *b, *c, *d], [*e, *f, *g, *h]))
            .collect();
        let folds: Vec<(u32, [f32; 3])> = r
            .take(folds.saturating_mul(16))?
            .as_chunks::<16>()
            .0
            .iter()
            .map(|b| (whole(b), std::array::from_fn(|k| float(&b[4 + 4 * k..]))))
            .collect();
        let rolls = (0..many)
            .map(|_| {
                let [joint, of, end] = [r.int()?, r.int()?, r.int()?];
                let b = r.take(17 * 4)?;
                let x: [f32; 17] = std::array::from_fn(|k| float(&b[4 * k..]));
                Ok(Roll {
                    joint,
                    of,
                    end: end != 0,
                    part: x[0],
                    still: x[1],
                    axis: std::array::from_fn(|k| x[2 + k]),
                    lies: std::array::from_fn(|k| x[5 + k]),
                    between: std::array::from_fn(|b| std::array::from_fn(|k| x[9 + 4 * b + k])),
                })
            })
            .collect::<Result<Vec<_>, String>>()?;
        let mut live = Self {
            rolls,
            bears,
            folds,
            places: r
                .take(points.saturating_mul(12))?
                .as_chunks::<12>()
                .0
                .iter()
                .map(|b| std::array::from_fn(|k| float(&b[4 * k..])))
                .collect(),
            triangles: r
                .take(triangles.saturating_mul(12))?
                .as_chunks::<12>()
                .0
                .iter()
                .map(|b| std::array::from_fn(|k| whole(&b[4 * k..])))
                .collect(),
            ..Self::default()
        };
        for _ in 0..bends {
            live.bends.push(r.bend()?);
        }
        for _ in 0..ways {
            let n = r.int()?;
            let name = String::from_utf8_lossy(r.take(n)?).into_owned();
            let n = r.int()?;
            let joints = r
                .take(n.saturating_mul(12))?
                .as_chunks::<12>()
                .0
                .iter()
                .map(|b| std::array::from_fn(|k| float(&b[4 * k..])))
                .collect();
            let lift = float(r.take(4)?);
            live.ways.push(Way {
                name,
                joints,
                lift,
                moves: r.shape()?,
            });
        }
        let within = |i: &u32| (*i as usize) < points;
        if !(live.triangles.iter().flatten().all(within)
            && live
                .bends
                .iter()
                .flat_map(|b| &b.shapes)
                .chain(live.ways.iter().map(|w| &w.moves))
                .flatten()
                .all(|(i, _)| within(i)))
        {
            return Err("a body that moves points it does not have".into());
        }
        Ok(live)
    }
}

fn float(b: &[u8]) -> f32 {
    f32::from_le_bytes([b[0], b[1], b[2], b[3]])
}
fn whole(b: &[u8]) -> u32 {
    u32::from_le_bytes([b[0], b[1], b[2], b[3]])
}

/// (Its points are in order: each is told by how far it is from the one before; what is further than a word holds goes through points that do not move.)
fn shape_to(s: &Shape, o: &mut Vec<u8>) {
    let mut all: Vec<(u16, [i16; 3])> = Vec::with_capacity(s.len());
    let mut last = 0;
    for (i, d) in s {
        while i - last > 65535 {
            all.push((65535, [0; 3]));
            last += 65535;
        }
        all.push(((i - last) as u16, d.map(|x| (x / STEP).round() as i16)));
        last = *i;
    }
    o.extend((all.len() as u32).to_le_bytes());
    for (i, _) in &all {
        o.extend(i.to_le_bytes());
    }
    for k in 0..3 {
        for (_, d) in &all {
            o.extend(d[k].to_le_bytes());
        }
    }
}
fn bend_to(b: &Bend, o: &mut Vec<u8>) {
    for n in [b.joint, b.shapes.len(), b.seen.len()] {
        o.extend((n as u32).to_le_bytes());
    }
    for x in b
        .hinge
        .iter()
        .chain(b.between.iter().flatten())
        .chain(b.within.iter().flatten())
        .chain(b.seen.iter().flatten())
    {
        o.extend(x.to_le_bytes());
    }
    for (k, (s, by)) in b.shapes.iter().zip(&b.by).enumerate() {
        let most = b.most.get(k).unwrap_or(&[f32::MIN, f32::MAX]);
        for x in by.iter().chain(most) {
            o.extend(x.to_le_bytes());
        }
        shape_to(s, o);
    }
}
/// These bends alone, one after the other.
pub fn bends_to(all: &[Bend]) -> Vec<u8> {
    let mut o = (all.len() as u32).to_le_bytes().to_vec();
    for b in all {
        bend_to(b, &mut o);
    }
    o
}
pub fn bends_from(o: &[u8]) -> Result<Vec<Bend>, String> {
    let mut r = Reader { o, at: 0 };
    (0..r.int()?).map(|_| r.bend()).collect()
}

struct Reader<'a> {
    o: &'a [u8],
    at: usize,
}
impl<'a> Reader<'a> {
    fn take(&mut self, n: usize) -> Result<&'a [u8], String> {
        let b = self
            .at
            .checked_add(n)
            .and_then(|to| self.o.get(self.at..to))
            .ok_or("a body cut short")?;
        self.at += n;
        Ok(b)
    }
    fn int(&mut self) -> Result<usize, String> {
        Ok(whole(self.take(4)?) as usize)
    }
    fn shape(&mut self) -> Result<Shape, String> {
        let n = self.int()?;
        let mut last = 0u32;
        let who: Vec<u32> = self
            .take(n.saturating_mul(2))?
            .as_chunks::<2>()
            .0
            .iter()
            .map(|b| {
                last = last.saturating_add(u32::from(u16::from_le_bytes([b[0], b[1]])));
                last
            })
            .collect();
        let d = self.take(n.saturating_mul(6))?;
        let of = |k: usize, i: usize| {
            let j = 2 * (k * n + i);
            f32::from(i16::from_le_bytes([d[j], d[j + 1]])) * STEP
        };
        Ok(who
            .iter()
            .enumerate()
            .map(|(i, w)| (*w, [of(0, i), of(1, i), of(2, i)]))
            .collect())
    }
    fn bend(&mut self) -> Result<Bend, String> {
        let (joint, shapes, seen) = (self.int()?, self.int()?, self.int()?);
        let head = self.take(68)?;
        let mut b = Bend {
            joint,
            hinge: std::array::from_fn(|k| float(&head[4 * k..])),
            between: std::array::from_fn(|n| {
                std::array::from_fn(|k| float(&head[12 + 16 * n + 4 * k..]))
            }),
            within: std::array::from_fn(|n| {
                std::array::from_fn(|k| float(&head[44 + 12 * n + 4 * k..]))
            }),
            seen: self
                .take(seen.saturating_mul(16))?
                .as_chunks::<16>()
                .0
                .iter()
                .map(|b| std::array::from_fn(|k| float(&b[4 * k..])))
                .collect(),
            ..Bend::default()
        };
        for _ in 0..shapes {
            let by = self.take(4 * TERMS + 8)?;
            b.by.push(std::array::from_fn(|k| float(&by[4 * k..])));
            b.most
                .push([float(&by[4 * TERMS..]), float(&by[4 * TERMS + 4..])]);
            b.shapes.push(self.shape()?);
        }
        Ok(b)
    }
}

/// Which three points one goes with, and how much with each: as a file says it (`_LIVE`, four whole numbers of sixteen bits: the three points, then the shares of the first two in
/// parts of 255, eight bits each). `NONE` as the first: with none.
pub const NONE: u16 = u16::MAX;
pub fn link(who: [u16; 3], shares: [f32; 2]) -> [u16; 4] {
    let a = (shares[0].clamp(0.0, 1.0) * 255.0).round() as u16;
    let b = (shares[1].clamp(0.0, 1.0) * 255.0).round().min(255.0) as u16;
    [who[0], who[1], who[2], a | b.min(255 - a) << 8]
}
pub fn linked(l: [u16; 4], moved: &[[f32; 6]]) -> [f32; 6] {
    if l[0] == NONE {
        return [0.0; 6];
    }
    let (a, b) = (f32::from(l[3] & 255) / 255.0, f32::from(l[3] >> 8) / 255.0);
    let of = |k: usize| moved.get(l[k] as usize).copied().unwrap_or([0.0; 6]);
    let (x, y, z) = (of(0), of(1), of(2));
    std::array::from_fn(|k| x[k] * a + y[k] * b + z[k] * (1.0 - a - b))
}

fn unit(q: [f32; 4]) -> [f32; 4] {
    let l = q.iter().map(|x| x * x).sum::<f32>().sqrt();
    if l < 1e-9 { STILL } else { q.map(|x| x / l) }
}
/// (A turn and the same one said the other way round are one: they are added on the same side.)
fn add(to: &mut [f32; 4], q: [f32; 4], much: f32) {
    let side: f32 = to.iter().zip(&q).map(|(a, b)| a * b).sum();
    let much = if side < 0.0 { -much } else { much };
    for (a, b) in to.iter_mut().zip(q) {
        *a += b * much;
    }
}
/// The turn of what a bone takes the file by.
fn turn_of(m: &Row) -> [f32; 4] {
    // (The largest of the four first: none is found by a root of nearly nothing.)
    let [a, b, c] = m;
    let four = [
        1.0 + a[0] - b[1] - c[2],
        1.0 - a[0] + b[1] - c[2],
        1.0 - a[0] - b[1] + c[2],
        1.0 + a[0] + b[1] + c[2],
    ];
    let k = (0..4)
        .max_by(|i, j| four[*i].total_cmp(&four[*j]))
        .unwrap_or(3);
    unit(match k {
        0 => [four[0], b[0] + a[1], a[2] + c[0], c[1] - b[2]],
        1 => [b[0] + a[1], four[1], c[1] + b[2], a[2] - c[0]],
        2 => [a[2] + c[0], c[1] + b[2], four[2], b[0] - a[1]],
        _ => [c[1] - b[2], a[2] - c[0], b[0] - a[1], four[3]],
    })
}
/// Something that lies that way, turned so.
pub fn rotated(q: [f32; 4], v: [f32; 3]) -> [f32; 3] {
    let own = [q[0], q[1], q[2]];
    let t = cross(own, v).map(|x| 2.0 * x);
    let u = cross(own, t);
    std::array::from_fn(|k| v[k] + q[3] * t[k] + u[k])
}
/// The three points that one goes with, and how much with each: nothing if it goes with none.
pub fn three(l: [u16; 4]) -> Option<[(usize, f32); 3]> {
    if l[0] == NONE {
        return None;
    }
    let (a, b) = (f32::from(l[3] & 255) / 255.0, f32::from(l[3] >> 8) / 255.0);
    let [x, y, z] = [l[0], l[1], l[2]].map(usize::from);
    Some([(x, a), (y, b), (z, 1.0 - a - b)])
}
/// Where a point of the file is, and how it has turned, when it goes with three points (`link`) that stand so (`Live::held`): nothing if it goes with none.
pub fn on(l: [u16; 4], p: [f32; 3], held: &[Stands]) -> Option<([f32; 3], [f32; 4])> {
    let (mut at, mut over, mut own, mut q) = ([0.0f32; 3], p, [0.0f32; 3], [0.0f32; 4]);
    for (k, w) in three(l)? {
        let s = held.get(k)?;
        let by = rotated(s.turn, std::array::from_fn(|c| p[c] - s.from[c]));
        for c in 0..3 {
            at[c] += s.at[c] * w;
            own[c] += by[c] * w;
            over[c] -= s.from[c] * w;
        }
        add(&mut q, s.turn, w);
    }
    let q = unit(q);
    let over = rotated(q, over);
    // (Three points are flat, and flesh is round: it is as far over them as they have turned from one another. Between two points of a circle that is half of what each says.)
    Some((std::array::from_fn(|c| at[c] + 0.5 * (over[c] + own[c])), q))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn one() -> Live {
        let by: [[f32; TERMS]; 2] =
            std::array::from_fn(|s| std::array::from_fn(|k| if k == 2 * s { 1.0 } else { 0.0 }));
        Live {
            places: vec![[0.0; 3], [1.0, 0.0, 0.0], [0.0, 1.0, 0.0], [1.0, 1.0, 0.0]],
            triangles: vec![[0, 1, 2], [1, 3, 2]],
            bends: vec![Bend {
                joint: 1,
                shapes: vec![
                    vec![(1, [0.0, 0.0, 0.1])],
                    vec![(0, [0.02, 0.0, 0.0]), (3, [0.0, 0.03, 0.0])],
                ],
                by: by.to_vec(),
                seen: vec![STILL],
                ..Bend::default()
            }],
            ways: vec![Way {
                name: "heavier".into(),
                moves: vec![(2, [0.0, 0.05, 0.0])],
                joints: vec![[0.0; 3], [0.0, 0.01, 0.0]],
                lift: 0.02,
            }],
            rolls: vec![Roll {
                joint: 2,
                of: 1,
                part: -0.75,
                end: false,
                lies: STILL,
                between: [STILL; 2],
                axis: [1.0, 0.0, 0.0],
                still: 0.0,
            }],
            bears: vec![([0, 1, 0, 0], [205, 50, 0, 0]); 4],
            folds: vec![(3, [0.0, 0.6, 0.8])],
        }
    }
    /// Three points of flesh are flat, and what lies between them is not: where a limb bends, the skin over it is on the round that they tell, not on the chord.
    #[test]
    fn a_skin_is_as_round_as_the_flesh_under_it() {
        let (long, bent) = (0.04f32, 1.0f32);
        let r = long / bent;
        // (On a circle, from half a turn before its top to half a turn after.)
        let on_it = |a: f32| [r * a.sin(), r * a.cos(), 0.0];
        let held: Vec<Stands> = [(0.0, -0.5 * bent), (long, 0.5 * bent), (0.5 * long, 0.0)]
            .iter()
            .map(|(x, a)| Stands {
                from: [*x, 0.0, 0.0],
                at: on_it(*a),
                turn: turn(Z, -a),
            })
            .collect();
        let over = 0.001;
        let (at, _) = on(link([0, 1, 2], [0.5, 0.5]), [0.5 * long, over, 0.0], &held).unwrap();
        let flat = r * (1.0 - (0.5 * bent).cos());
        let far = r + over - at[1];
        assert!(
            far.abs() < 0.12 * flat && at[0].abs() < 1e-5,
            "{at:?}: {far} m under it, of {flat}"
        );
    }

    /// Under an arm that hangs a skin is closed on itself, and how it looks there is told apart: while nothing moves, nothing of it turns; and once it is open, it looks where its triangles do.
    #[test]
    fn a_fold_turns_only_once_it_opens() {
        let l = one();
        let row = |q: [f32; 4]| -> Row {
            let [x, y, z] = [X, Y, Z].map(|v| rotated(q, v));
            std::array::from_fn(|k| [x[k], y[k], z[k], 0.0])
        };
        let none = vec![[0.0; 6]; 4];
        for q in [STILL, turn(Z, 0.7)] {
            for s in l.held(&none, &[row(q); 2]) {
                let side: f32 = s.turn.iter().zip(&q).map(|(a, b)| a * b).sum();
                assert!(side.abs() > 1.0 - 1e-5, "{s:?} and not {q:?}");
            }
        }
        // (Its last point goes up: its triangles look aside, and so does it.)
        let mut gone = none.clone();
        gone[3][2] = 1.5;
        let is = l.held(&gone, &[row(STILL); 2]);
        assert!(is[3].turn[3].abs() < 0.97, "{:?}", is[3]);
    }

    /// Skin between two bones that have turned away from one another looks where it is, not where the mean of the two does; and what lies on it turns as it has, all the way round.
    #[test]
    fn a_skin_looks_where_it_has_gone() {
        let mut l = one();
        l.folds.clear();
        l.bears = [0u8, 0, 1, 1]
            .map(|b| ([b, 0, 0, 0], [255, 0, 0, 0]))
            .to_vec();
        let row = |q: [f32; 4]| -> Row {
            let [x, y, z] = [X, Y, Z].map(|v| rotated(q, v));
            std::array::from_fn(|k| [x[k], y[k], z[k], 0.0])
        };
        let none = vec![[0.0; 6]; 4];
        let near = |a: [f32; 3], b: [f32; 3]| a.iter().zip(b).all(|(a, b)| (a - b).abs() < 1e-5);
        let was = l.normals(&l.places);
        for a in [-2.8f32, -1.2, 0.3, 1.57, 2.9] {
            // (The second bone turns about the side that both have: all of the skin does, whichever bone it goes with.)
            let is = l.held(&none, &[row(STILL), row(turn(X, a))]);
            for (s, n) in is.iter().zip(&was) {
                let to = [0.0, -a.sin(), a.cos()];
                assert!(near(rotated(s.turn, *n), to), "{a}: {s:?}");
            }
            // (One that turns about the way it looks still turns: a vein on it goes round. And what lies on it, a centimetre over it, goes with it.)
            let is = l.held(&none, &[row(turn(Z, a)); 2]);
            let to = [a.cos(), a.sin(), 0.0];
            assert!(is.iter().all(|s| near(rotated(s.turn, X), to)));
            let (at, q) = on(link([0, 1, 2], [0.2, 0.5]), [0.5, 0.3, 0.01], &is).unwrap();
            let there = rotated(turn(Z, a), [0.5, 0.3, 0.01]);
            assert!(near(at, there) && near(rotated(q, X), to));
        }
        assert!(on([NONE, 0, 0, 0], X, &[]).is_none());
    }
    fn turn(axis: [f32; 3], a: f32) -> [f32; 4] {
        let s = (a * 0.5).sin();
        [axis[0] * s, axis[1] * s, axis[2] * s, (a * 0.5).cos()]
    }
    const X: [f32; 3] = [1.0, 0.0, 0.0];
    const Y: [f32; 3] = [0.0, 1.0, 0.0];
    const Z: [f32; 3] = [0.0, 0.0, 1.0];

    /// An arm goes up, aside, and turns about itself: the bones inside it know how far of the last, whatever the others, and each gives back its part of it. A hand that turns takes the
    /// forearm along, and one that only bends does not.
    #[test]
    fn a_bone_inside_a_limb_takes_its_part_of_what_turns_about_it() {
        let near = one().rolls[0];
        let far = Roll {
            end: true,
            part: 0.6,
            ..near
        };
        for a in [-1.4f32, -0.3, 0.0, 0.8, 1.5] {
            for (b, c) in [(0.0, 0.0), (0.6, -0.4), (-1.0, 1.9), (0.3, 1.2)] {
                let bent = after(turn(Z, c), turn(Y, b));
                assert!((near.about(after(bent, turn(X, a))) - a).abs() < 1e-5);
                let c = 0.5 * c;
                let bent = after(turn(Z, c), turn(Y, b));
                assert!((far.about(after(turn(X, a), bent)) - a).abs() < 1e-5);
            }
        }
        let is = near.turn(turn(X, 0.8));
        assert!(
            is.iter()
                .zip(turn(X, -0.6))
                .all(|(a, b)| (a - b).abs() < 1e-6)
        );
        let mut turns = [STILL, after(turn(Z, 1.0), turn(X, 0.8)), STILL];
        one().roll(&mut turns);
        assert!((turns[2][0] - (-0.3f32).sin()).abs() < 1e-6);
        // Where a file already has it turned, nothing is until it turns more.
        let mut on = near;
        on.between = [STILL, turn(X, 0.5)];
        on.still = on.about(STILL);
        assert!(on.turn(STILL)[0].abs() < 1e-7);
        assert!((on.turn(turn(X, 0.4))[0] - (-0.15f32).sin()).abs() < 1e-6);
    }

    #[test]
    fn the_products_of_a_turn_are_all_there_once() {
        let t = terms([2.0, 3.0, 5.0, 0.5]);
        let mut all: Vec<i64> = t.iter().map(|x| x.round() as i64).collect();
        all.sort_unstable();
        let mut wanted = Vec::new();
        for n in 1..=DEGREE as u32 {
            for a in 0..=n {
                for b in 0..=n - a {
                    wanted.push(2i64.pow(a) * 3i64.pow(b) * 5i64.pow(n - a - b));
                }
            }
        }
        wanted.sort_unstable();
        assert_eq!(all, wanted);
        // The same turn said the other way round.
        assert_eq!(terms([-2.0, -3.0, -5.0, -0.5]), t);
        assert_eq!(terms([0.0, 0.0, 0.0, 1.0]), [0.0; TERMS]);
    }

    #[test]
    fn a_hinge_answers_to_its_own_way_alone_and_a_file_starts_where_it_stands() {
        let (x, y) = (X, Y);
        let mut b = one().bends.remove(0);
        // (Its shape would answer to the other way too, if it were asked.)
        b.by[0][1] = 1.0;
        b.hinge = x;
        let part = |b: &Bend, q| b.parts(q).next().unwrap();
        assert!((part(&b, turn(x, 1.0)) - 0.5f32.sin()).abs() < 1e-6);
        assert!(part(&b, turn(y, 1.0)).abs() < 1e-6);
        assert!((part(&b, after(turn(x, 1.0), turn(y, 0.7))) - 0.5f32.sin()).abs() < 0.03);
        // A file whose joint stands bent by 0.4 already: nothing there, and what more it bends counts from there.
        b.between = [turn(y, 0.9), after(turn(y, -0.9), turn(x, 0.4))];
        assert!(part(&b, STILL).abs() < 1e-6);
        let more = after(after(turn(y, -0.9), turn(x, 0.6)), turn(y, 0.9));
        assert!((part(&b, more) - (0.5f32.sin() - 0.2f32.sin())).abs() < 1e-5);
    }

    #[test]
    fn a_joint_that_is_broken_has_the_flesh_of_one_bent_as_far_as_people_do() {
        let turn = |a: f32| [(a * 0.5).sin(), 0.0, 0.0, (a * 0.5).cos()];
        let b = one().bends.remove(0);
        let b = b.bounded(&[turn(-0.4), turn(1.0)]);
        let part = |q| b.parts(q).next().unwrap();
        assert!((part(turn(0.7)) - 0.35f32.sin()).abs() < 1e-6);
        for far in [1.0, 2.0, 3.1] {
            assert!((part(turn(far)) - 0.5f32.sin()).abs() < 1e-6, "{far}");
        }
        assert!((part(turn(-2.5)) + 0.2f32.sin()).abs() < 1e-6);
        // And it is read as it was written.
        let mut l = one();
        l.bends[0] = b.clone();
        let r = Live::read(&l.write()).unwrap();
        assert_eq!((r.bends[0].within, &r.bends[0].most), (b.within, &b.most));
    }

    #[test]
    fn a_body_is_read_as_it_was_written_and_moves_as_it_says() {
        let l = one();
        let r = Live::read(&l.write()).unwrap();
        assert_eq!(
            (&r.places, &r.triangles, r.bends[0].joint, &r.ways[0].name),
            (&l.places, &l.triangles, 1, &l.ways[0].name)
        );
        assert_eq!(
            (&r.rolls, &r.bears, &r.folds),
            (&l.rolls, &l.bears, &l.folds)
        );
        let still = [[0.0, 0.0, 0.0, 1.0]; 2];
        assert!(r.moved(&still, &[0.0]).iter().flatten().all(|x| *x == 0.0));
        // Half a turn about x: all of the first shape, none of the second.
        let m = r.moved(&[still[0], [0.5, 0.0, 0.0, 0.75f32.sqrt()]], &[1.0]);
        assert!(
            (m[1][2] - 0.05).abs() < 1e-6 && m[0][..3] == [0.0; 3],
            "{m:?}"
        );
        assert!((m[2][1] - 0.05).abs() < 1e-6 && r.joint(1, &[0.5])[1] == 0.005);
        // What was flat no longer is, and its normals say so.
        assert!(m[1][3] < -0.01, "{m:?}");
        for cut in [0, 7, 30, 90, l.write().len() - 1] {
            assert!(Live::read(&l.write()[..cut]).is_err(), "{cut}");
        }
        let mut wrong = l;
        wrong.ways[0].moves[0].0 = 9;
        assert!(Live::read(&wrong.write()).is_err());
    }

    #[test]
    fn a_point_goes_with_its_three_and_far_ones_are_written_too() {
        let m = [
            [1.0, 0.0, 0.0, 0.0, 0.0, 0.0],
            [0.0, 1.0, 0.0, 0.0, 0.0, 0.0],
            [0.0, 0.0, 1.0, 0.0, 0.0, 0.0],
        ];
        let d = linked(link([0, 1, 2], [0.2, 0.6]), &m);
        assert!(
            d.iter()
                .zip([0.2, 0.6, 0.2])
                .all(|(a, b)| (a - b).abs() < 0.003),
            "{d:?}"
        );
        assert_eq!(linked([NONE, 0, 0, 0], &m), [0.0; 6]);
        let s: Shape = vec![(3, [0.01, 0.0, -0.02]), (200_000, [0.0, 0.3, 0.0])];
        let mut o = Vec::new();
        shape_to(&s, &mut o);
        let r = Reader { o: &o, at: 0 }.shape().unwrap();
        assert_eq!((r[0].0, r.last().unwrap().0), (3, 200_000));
        assert!((r.last().unwrap().1[1] - 0.3).abs() < 1e-5 && (r[0].1[2] + 0.02).abs() < 1e-5);
    }
}
