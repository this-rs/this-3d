//! What the tests judge with: nothing of it comes from the crate.
#![allow(dead_code)]

pub type P = [f32; 3];

fn hash(x: i32, y: i32, z: i32) -> f32 {
    let mut h = (x as u32).wrapping_mul(0x8da6_b343)
        ^ (y as u32).wrapping_mul(0xd816_3841)
        ^ (z as u32).wrapping_mul(0xcb1a_b31f);
    h = (h ^ (h >> 13)).wrapping_mul(0x9e37_79b1);
    h ^= h >> 16;
    h as f32 / 4_294_967_295. * 2. - 1.
}

fn noise(p: P) -> f32 {
    let c = p.map(f32::floor);
    let s = [0, 1, 2].map(|k| {
        let t = p[k] - c[k];
        t * t * t * (t * (t * 6. - 15.) + 10.)
    });
    (0..8)
        .map(|k| {
            let o = [k & 1, (k >> 1) & 1, k >> 2];
            let w: f32 = (0..3)
                .map(|a| if o[a] == 1 { s[a] } else { 1. - s[a] })
                .product();
            w * hash(c[0] as i32 + o[0], c[1] as i32 + o[1], c[2] as i32 + o[2])
        })
        .sum()
}

/// A stone: a ball of 12 n² triangles, bumpy at `octaves` scales. The corners that two of its six sides share are told twice,
/// at the same place.
pub fn stone(n: usize, octaves: u32) -> (Vec<P>, Vec<[u32; 3]>) {
    let (mut p, mut t) = (Vec::new(), Vec::new());
    let grid: Vec<f32> = (0..=n)
        .map(|k| {
            // The same numbers from both ends, so that the sides meet.
            let half = (2 * k) as i64 - n as i64;
            let at = (half.unsigned_abs() as f32 / n as f32 * std::f32::consts::FRAC_PI_4).tan();
            let at = if k == 0 || k == n { 1. } else { at };
            if half < 0 { -at } else { at }
        })
        .collect();
    for face in 0..6 {
        let from = p.len() as u32;
        for &v in &grid {
            for &u in &grid {
                let q: P = match face {
                    0 => [1., u, v],
                    1 => [-1., v, u],
                    2 => [v, 1., u],
                    3 => [u, -1., v],
                    4 => [u, v, 1.],
                    _ => [v, u, -1.],
                };
                let mut parts = q.map(|c| c * c);
                parts.sort_by(f32::total_cmp);
                let l = (parts[0] + parts[1] + parts[2]).sqrt();
                let d = q.map(|c| c / l);
                let (mut r, mut a, mut f) = (1., 0.22, 1.7);
                for _ in 0..octaves {
                    r += a * noise(d.map(|c| c * f + 11.3));
                    a *= 0.48;
                    f *= 2.03;
                }
                p.push(d.map(|c| c * r));
            }
        }
        let w = n as u32 + 1;
        for y in 0..n as u32 {
            for x in 0..n as u32 {
                let a = from + y * w + x;
                if (x + y) % 2 == 0 {
                    t.push([a, a + 1, a + w + 1]);
                    t.push([a, a + w + 1, a + w]);
                } else {
                    t.push([a, a + 1, a + w]);
                    t.push([a + 1, a + w + 1, a + w]);
                }
            }
        }
    }
    (p, t)
}

fn sub(a: P, b: P) -> P {
    [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
}
fn dot(a: P, b: P) -> f32 {
    a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}
fn cross(a: P, b: P) -> P {
    [
        a[1] * b[2] - a[2] * b[1],
        a[2] * b[0] - a[0] * b[2],
        a[0] * b[1] - a[1] * b[0],
    ]
}

/// How far `p` is from a triangle, by the three sides and the plane, each looked at in full.
pub fn apart(p: P, [a, b, c]: [P; 3]) -> f32 {
    let side = |a: P, b: P| {
        let (along, to) = (sub(b, a), sub(p, a));
        let t = (dot(to, along) / dot(along, along)).clamp(0., 1.);
        let off = sub(to, along.map(|x| x * t));
        dot(off, off)
    };
    let mut best = side(a, b).min(side(b, c)).min(side(c, a));
    let n = cross(sub(b, a), sub(c, a));
    let inside = [(a, b), (b, c), (c, a)]
        .iter()
        .all(|&(a, b)| dot(cross(sub(b, a), sub(p, a)), n) >= 0.);
    if inside {
        let d = dot(sub(p, a), n);
        best = best.min(d * d / dot(n, n));
    }
    best.sqrt()
}

/// Triangles by the boxes of a grid that they go through.
pub struct Grid {
    low: P,
    step: f32,
    many: [i32; 3],
    first: Vec<u32>,
    held: Vec<u32>,
    triangles: Vec<[P; 3]>,
}
impl Grid {
    pub fn new(triangles: Vec<[P; 3]>) -> Self {
        let (mut low, mut high) = ([f32::INFINITY; 3], [f32::NEG_INFINITY; 3]);
        for p in triangles.iter().flatten() {
            for k in 0..3 {
                low[k] = low[k].min(p[k]);
                high[k] = high[k].max(p[k]);
            }
        }
        let long = (0..3).fold(0_f32, |m, k| m.max(high[k] - low[k]));
        let across = ((triangles.len() as f32 / 2.).sqrt() * 0.7).clamp(1., 160.);
        let step = long / across * 1.0001;
        let many = [0, 1, 2].map(|k| ((high[k] - low[k]) / step) as i32 + 1);
        let mut out = Self {
            low,
            step,
            many,
            first: vec![0; (many[0] * many[1] * many[2]) as usize + 1],
            held: Vec::new(),
            triangles,
        };
        let mut pairs = Vec::new();
        for (t, corners) in out.triangles.iter().enumerate() {
            let at = corners.map(|p| out.cell(p));
            let span = [0, 1, 2].map(|k| {
                let v = at.map(|c| c[k]);
                (v[0].min(v[1]).min(v[2]), v[0].max(v[1]).max(v[2]))
            });
            for z in span[2].0..=span[2].1 {
                for y in span[1].0..=span[1].1 {
                    for x in span[0].0..=span[0].1 {
                        pairs.push((((z * many[1] + y) * many[0] + x) as u32, t as u32));
                    }
                }
            }
        }
        pairs.sort_unstable();
        for &(c, _) in &pairs {
            out.first[c as usize + 1] += 1;
        }
        for c in 1..out.first.len() {
            out.first[c] += out.first[c - 1];
        }
        out.held = pairs.into_iter().map(|(_, t)| t).collect();
        out
    }
    fn cell(&self, p: P) -> [i32; 3] {
        [0, 1, 2]
            .map(|k| (((p[k] - self.low[k]) / self.step).floor() as i32).clamp(0, self.many[k] - 1))
    }
    /// How far `p` is from the nearest of them.
    pub fn apart(&self, p: P) -> f32 {
        let at = self.cell(p);
        let mut best = f32::INFINITY;
        for ring in 0..=self.many.iter().copied().max().unwrap_or(1) {
            if best <= (ring - 1) as f32 * self.step {
                break;
            }
            for z in (at[2] - ring).max(0)..=(at[2] + ring).min(self.many[2] - 1) {
                for y in (at[1] - ring).max(0)..=(at[1] + ring).min(self.many[1] - 1) {
                    let shell = (z - at[2]).abs() == ring || (y - at[1]).abs() == ring;
                    let mut x = at[0] - ring;
                    while x <= at[0] + ring {
                        if x >= 0 && x < self.many[0] {
                            let c = ((z * self.many[1] + y) * self.many[0] + x) as usize;
                            for &t in &self.held[self.first[c] as usize..self.first[c + 1] as usize]
                            {
                                best = best.min(apart(p, self.triangles[t as usize]));
                            }
                        }
                        x += if shell || ring == 0 { 1 } else { 2 * ring };
                    }
                }
            }
        }
        best
    }
}

/// What a view needs of a packed surface, read by what `docs/virtual-geometry.md` says of it.
/// Which four bones carry a vertex, and how much of it each, of 255.
pub type Hung = ([u16; 4], [u8; 4]);
/// Where bones carry a place: three rows of a matrix for each of them.
pub fn carried((bones, weights): &Hung, pose: &[[f32; 12]], p: P) -> P {
    let mut out = [0.; 3];
    for (bone, weight) in bones.iter().zip(weights).filter(|(_, weight)| **weight > 0) {
        let m = &pose[usize::from(*bone)];
        for (k, x) in out.iter_mut().enumerate() {
            let own = m[4 * k] * p[0] + m[4 * k + 1] * p[1] + m[4 * k + 2] * p[2] + m[4 * k + 3];
            *x += f32::from(*weight) / 255. * own;
        }
    }
    out
}

pub struct Read<'a> {
    pub words: &'a [u32],
    pub step: f32,
    pub uv_step: f32,
}
#[derive(Clone, Debug)]
pub struct Drawn {
    pub center: P,
    pub half: P,
    /// How far its places are off, and its light.
    pub far: f32,
    pub lit: f32,
    pub sphere: (P, f32),
    pub cone: (P, f32),
    pub material: u32,
    pub level: u32,
    /// How many of the vertices have a triangle that begins with them, and their number.
    pub led: u32,
    pub triangles: Vec<[u32; 3]>,
    /// Which of them comes when they are taken eight by eight.
    pub by_eight: Vec<u32>,
    pub positions: Vec<P>,
    pub normals: Vec<P>,
    /// How far those agree that each stands for.
    pub lengths: Vec<f32>,
    pub uvs: Vec<[f32; 2]>,
    /// Which way its picture goes at each vertex, or nothing.
    pub ways: Vec<P>,
    /// What carries each vertex, if it bends; and where at rest is what each of its bones carries.
    pub skins: Vec<Hung>,
    pub bones: Vec<(u32, P, P)>,
}
#[derive(Clone, Copy, Debug)]
pub struct Child {
    pub center: P,
    pub half: P,
    pub far: f32,
    pub lit: f32,
    pub sphere: (P, f32),
    /// Clusters: the first, and how many; or a node.
    pub what: Result<(u32, u32), u32>,
}

impl Drawn {
    pub fn faces(&self) -> impl Iterator<Item = [P; 3]> + '_ {
        let at = |v: u32| self.positions[v as usize];
        self.triangles.iter().map(move |t| t.map(at))
    }
}

/// How large an error looks from `eye`, in pixels, for a view that shows one of size 1 at distance 1 in `focal` of them.
pub fn seen(eye: P, focal: f32, sphere: (P, f32), error: f32) -> f32 {
    let to = sub(sphere.0, eye);
    let apart = (dot(to, to).sqrt() - sphere.1).max(1e-3);
    error * focal / apart
}

impl<'a> Read<'a> {
    pub fn new(words: &'a [u32]) -> Self {
        assert_eq!(words[0], u32::from_le_bytes(*b"CLUS"));
        assert_eq!(words[1], 3);
        // A surface that bends has a box for each of its bones, after all else.
        assert_eq!(words.len() as u32, words[6] + words[7] + 6 * words[24]);
        Self {
            words,
            step: f32::from_bits(words[8]),
            uv_step: f32::from_bits(words[10]),
        }
    }
    fn p(&self, at: usize) -> P {
        [0, 1, 2].map(|k| f32::from_bits(self.words[at + k]))
    }
    fn f(&self, at: usize) -> f32 {
        f32::from_bits(self.words[at])
    }
    fn off(&self, at: usize) -> (f32, f32) {
        let long = |short: u32| match short {
            0 => 0.,
            0xffff => f32::INFINITY,
            _ => f32::from_bits((short + (125 << 11)) << 12) * self.step,
        };
        let told = self.words[at];
        (long(told & 0xffff), long(told >> 16))
    }
    pub fn children(&self, node: u32) -> Vec<Child> {
        (0..8)
            .map(|k| self.words[2] as usize + (node as usize * 8 + k) * 12)
            .filter(|&at| self.words[at..at + 12].iter().any(|&w| w != 0))
            .map(|at| {
                let what = self.words[at + 7];
                Child {
                    center: self.p(at),
                    far: self.off(at + 3).0,
                    lit: self.off(at + 3).1,
                    half: self.p(at + 4),
                    sphere: (self.p(at + 8), self.f(at + 11)),
                    what: if what >> 31 == 1 {
                        Ok((what & ((1 << 27) - 1), ((what >> 27) & 15) + 1))
                    } else {
                        Err(what)
                    },
                }
            })
            .collect()
    }
    pub fn clusters(&self) -> u32 {
        self.words[5]
    }
    pub fn cluster(&self, c: u32) -> Drawn {
        let at = self.words[4] as usize + c as usize * 20;
        let w = &self.words[at..at + 20];
        let (center, half) = (self.p(at), self.p(at + 4));
        let (triangles, vertices) = ((w[12] & 127) + 1, ((w[12] >> 7) & 127) + 1);
        let bits = [(w[12] >> 14) & 31, (w[12] >> 19) & 31, (w[12] >> 24) & 31];
        // Two numbers a vertex, or four, or eight where a place takes more than 48 bits; and on a line of four what comes next.
        let line = |at: usize| at.next_multiple_of(4);
        let each = match ((w[12] >> 29) & 1, bits.iter().sum::<u32>() > 48) {
            (0, _) => 2,
            (_, false) => 4,
            _ => 8,
        };
        let geometry = (self.words[6] + w[7]) as usize;
        assert_eq!(geometry % 4, 0, "what is read together lies on a line");
        let mut from = line(geometry + each * vertices as usize);
        let told = &self.words[from..from + triangles as usize];
        let corners = (told.iter())
            .map(|own| [0, 8, 16].map(|k| (own >> k) & 255))
            .collect();
        let by_eight = told.iter().map(|own| own >> 24).collect();
        from = line(from + triangles as usize);
        // The box was let out a little: its corner is the whole number that is nearest.
        let low = [0, 1, 2].map(|k| ((center[k] - half[k]) / self.step).round());
        let laid = (w[12] >> 30) & 1 == 1;
        let (mut positions, mut normals, mut lengths) = (Vec::new(), Vec::new(), Vec::new());
        let (mut uvs, mut ways) = (Vec::new(), Vec::new());
        for own in self.words[geometry..].chunks(each).take(vertices as usize) {
            let mut told = u64::from(own[0]) | u64::from(own[1]) << 32;
            let (look, agree) = if each == 2 {
                told &= (1 << 34) - 1;
                (u64::from(own[1] >> 2), own[1] >> 24)
            } else {
                told &= (1 << 48) - 1;
                if each == 8 {
                    told |= u64::from(own[4]) << 48;
                    assert_eq!(own[5..], [0; 3]);
                }
                (u64::from(own[2]) | u64::from(own[3]) << 32, own[3] >> 24)
            };
            let x = told & ((1 << bits[0]) - 1);
            let y = (told >> bits[0]) & ((1 << bits[1]) - 1);
            let z = (told >> (bits[0] + bits[1])) & ((1 << bits[2]) - 1);
            positions.push([
                (low[0] + x as f32) * self.step,
                (low[1] + y as f32) * self.step,
                (low[2] + z as f32) * self.step,
            ]);
            let back = |c: u64| (c & 2047) as f32 / 1023. - 1.;
            let (x, y) = (back(look), back(look >> 11));
            let z = 1. - x.abs() - y.abs();
            let n = if z >= 0. {
                [x, y, z]
            } else {
                let sign = |v: f32| if v < 0. { -1. } else { 1. };
                [(1. - y.abs()) * sign(x), (1. - x.abs()) * sign(y), z]
            };
            let n = n.map(|c| c / dot(n, n).sqrt());
            normals.push(n);
            lengths.push(agree as f32 / 255.);
            if self.uv_step > 0. {
                let of = (1 << 17) - 1;
                let step = self.uv_step * (1 << ((w[14] >> 21) & 15)) as f32;
                uvs.push([
                    (w[16] as i32 as f32 + ((look >> 22) & of) as f32) * step,
                    (w[17] as i32 as f32 + ((look >> 39) & of) as f32) * step,
                ]);
            }
            if laid {
                let side = if n[0].abs() < 0.5 {
                    [0., -n[2], n[1]]
                } else {
                    [-n[1], n[0], 0.]
                };
                let side = side.map(|x| x / dot(side, side).sqrt());
                let (sin, cos) =
                    ((own[1] >> 16) as f32 / 65536. * std::f32::consts::TAU).sin_cos();
                let over = cross(n, side);
                ways.push([0, 1, 2].map(|k| side[k] * cos + over[k] * sin));
            }
        }
        let (mut skins, mut bones) = (Vec::new(), Vec::new());
        if w[12] >> 31 == 1 {
            for own in self.words[from..].chunks(4).take(vertices as usize) {
                let of = [own[0], own[0] >> 16, own[1], own[1] >> 16];
                skins.push((of.map(|bone| bone as u16), own[2].to_le_bytes()));
            }
            from += 4 * vertices as usize;
            for at in (from..).step_by(8).take((w[18] & 0xffff) as usize) {
                bones.push((self.words[at + 3], self.p(at), self.p(at + 4)));
            }
        }
        let byte = |k: u32| ((w[13] >> k) & 255) as u8 as i8 as f32 / 127.;
        Drawn {
            center,
            half,
            far: self.off(at + 3).0,
            lit: self.off(at + 3).1,
            sphere: (self.p(at + 8), self.f(at + 11)),
            cone: ([byte(0), byte(8), byte(16)], (w[13] >> 24) as f32 / 127.),
            material: w[14] & 0xffff,
            level: (w[14] >> 16) & 31,
            led: vertices - (w[14] >> 25),
            triangles: corners,
            by_eight,
            positions,
            normals,
            lengths,
            uvs,
            ways,
            skins,
            bones,
        }
    }
    /// What would take the place of each cluster, by the leaf that has it.
    pub fn parents(&self) -> Vec<((P, f32), f32, f32)> {
        let mut out = vec![None; self.clusters() as usize];
        let mut open = vec![0];
        while let Some(node) = open.pop() {
            for child in self.children(node) {
                match child.what {
                    Err(node) => open.push(node),
                    Ok((first, many)) => {
                        for c in first..first + many {
                            let told =
                                out[c as usize].replace((child.sphere, child.far, child.lit));
                            assert!(told.is_none(), "a cluster that is in two leaves");
                            // The cluster names the leaf too.
                            let leaf = self.words[self.words[4] as usize + c as usize * 20 + 15];
                            let at = (self.words[2] + leaf) as usize;
                            assert_eq!(self.off(at + 3), (child.far, child.lit));
                            assert_eq!(self.words[at + 7] & ((1 << 27) - 1), first);
                        }
                    }
                }
            }
        }
        out.into_iter()
            .map(|told| told.expect("a cluster that is in a leaf"))
            .collect()
    }
    /// What a view draws, found from the first node down.
    pub fn view(&self, eye: P, focal: f32) -> Vec<u32> {
        let mut out = Vec::new();
        let mut open = vec![0];
        let mut deep = 0;
        while !open.is_empty() {
            deep += 1;
            assert!(deep <= self.words[11], "deeper than it says");
            let mut next = Vec::new();
            for node in open {
                for child in self.children(node) {
                    if seen(eye, focal, child.sphere, child.far.max(child.lit)) <= 1. {
                        continue;
                    }
                    match child.what {
                        Err(node) => next.push(node),
                        Ok((first, many)) => out.extend((first..first + many).filter(|&c| {
                            let at = self.words[4] as usize + c as usize * 20;
                            let (far, lit) = self.off(at + 3);
                            seen(eye, focal, (self.p(at + 8), self.f(at + 11)), far.max(lit)) <= 1.
                        })),
                    }
                }
            }
            open = next;
        }
        out.sort_unstable();
        out
    }
}

/// Corners as numbers that are the same for the same place.
pub fn bits(p: P) -> [u32; 3] {
    p.map(|x| (x + 0.).to_bits())
}

/// The edges that do not have one triangle on each side, and nothing else.
pub fn open_edges(triangles: &[[P; 3]]) -> Vec<([u32; 3], [u32; 3])> {
    let mut edges = std::collections::HashMap::new();
    for t in triangles {
        for k in 0..3 {
            let (a, b) = (bits(t[k]), bits(t[(k + 1) % 3]));
            let (key, by) = if a < b { ((a, b), 1) } else { ((b, a), -1) };
            let told = edges.entry(key).or_insert((0, 0));
            told.0 += by;
            told.1 += 1;
        }
    }
    let mut out: Vec<_> = edges
        .into_iter()
        .filter(|(_, told)| *told != (0, 2))
        .map(|(key, _)| key)
        .collect();
    out.sort_unstable();
    out
}

/// What a closed surface holds.
pub fn volume(triangles: &[[P; 3]]) -> f64 {
    triangles
        .iter()
        .map(|&[a, b, c]| f64::from(dot(a, cross(b, c))) / 6.)
        .sum()
}

/// Numbers that look like chance, and are the same each time.
pub struct Dice(pub u64);
impl Dice {
    pub fn next(&mut self) -> f32 {
        self.0 = self.0.wrapping_add(0x9e37_79b9_7f4a_7c15);
        let mut z = self.0;
        z = (z ^ (z >> 30)).wrapping_mul(0xbf58_476d_1ce4_e5b9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94d0_49bb_1331_11eb);
        ((z ^ (z >> 31)) >> 40) as f32 / (1 << 24) as f32
    }
    pub fn between(&mut self, a: f32, b: f32) -> f32 {
        a + (b - a) * self.next()
    }
}

/// Patches of all sizes, from 128 texels down to one, each size as strong as `strong` says of it and one going over into the next, around a
/// half: with all of them alike it is as what a camera sees (Field 1987). It goes on where it ends.
pub fn patches([wide, high]: [u32; 2], dice: &mut Dice, strong: impl Fn(u32) -> f32) -> Vec<f32> {
    let mut all = vec![0.5; (wide * high) as usize];
    for step in (0..8).map(|k| 1 << k) {
        let [w, h] = [wide, high].map(|side: u32| (side / step).max(1));
        let own: Vec<f32> = (0..w * h).map(|_| dice.between(-0.5, 0.5)).collect();
        let by = strong(step);
        for (k, to) in all.iter_mut().enumerate() {
            let at = [k as u32 % wide, k as u32 / wide];
            let [u, v] = at.map(|x| x / step);
            let [s, t] = at.map(|x| (x % step) as f32 / step as f32);
            let one = |a: u32, b: u32| own[((v + b) % h * w + (u + a) % w) as usize];
            let row = |b: u32| one(0, b) * (1. - s) + one(1, b) * s;
            *to += by * (row(0) * (1. - t) + row(1) * t);
        }
    }
    all
}
/// Three of them as the bytes of a map.
pub fn three(maps: [&[f32]; 3]) -> Vec<[u8; 3]> {
    (0..maps[0].len())
        .map(|k| maps.map(|map| (map[k].clamp(0., 1.) * 255. + 0.5) as u8))
        .collect()
}
