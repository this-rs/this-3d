//! What the effects of a document are for a ray: particles, decals, signs, trails, water, mist and rims, by the law of a page
//! (`web/src/effects-shader.js`).
//!
//! An effect is light, and the share of what is behind that it hides, or that it adds. Nothing lights it, it shades nothing,
//! and no fog is over it. A ray goes through all that it meets before a surface, the furthest first.
use crate::particles::{Emitter, History};
use crate::scene::{Camera, Object};
use crate::trace::{BIAS, Ray};
use crate::tree;
use glam::{DAffine3, DMat3, DVec2, DVec3 as V, IVec2};
use std::{collections::BTreeMap, f64::consts::TAU};

/// What is fainter than this is not there.
const FAINT: f64 = 0.003;

#[derive(Clone, Copy, PartialEq, Debug)]
pub(crate) enum Mark {
    Disc,
    Star,
    Smoke,
    Ring,
    Cross,
    Arrow,
    Splat,
    Soft,
}

#[derive(Clone, PartialEq, Debug)]
pub(crate) struct Sea {
    pub size: [f64; 2],
    pub segments: u32,
    /// Wave vector in XZ, amplitude, initial phase and angular frequency.
    pub waves: Vec<[f64; 5]>,
    pub color: V,
    pub deep: V,
    pub sky: V,
    pub horizon: V,
    pub depth: f64,
    pub opacity: f64,
    pub foam: f64,
    pub tall: f64,
}
#[derive(Clone, PartialEq, Debug)]
pub(crate) struct Mist {
    pub half: V,
    pub color: V,
    pub dense: f64,
    pub noise: f64,
    pub shafts: f64,
    pub light: V,
    pub seed: f64,
}
#[derive(PartialEq, Debug)]
pub(crate) enum Kind {
    Particles {
        emitter: Emitter,
        mark: Mark,
    },
    /// Half of its sides, in its own frame, where it lies in the plane of the first two axes.
    Decal {
        half: [f64; 2],
        mark: Mark,
        seed: f64,
    },
    /// Half of its sides, before the scale of its node.
    Sign {
        half: [f64; 2],
        mark: Mark,
    },
    Trail {
        segments: usize,
        duration: f64,
        width: f64,
        node: V,
    },
    Water(Sea),
    Mist(Mist),
    /// The surface that is around the one of its node.
    Rim {
        shell: Box<Object>,
        strength: f64,
        power: f64,
    },
}
/// One of the effects of a document that show.
#[derive(PartialEq, Debug)]
pub(crate) struct Effect {
    pub id: String,
    pub kind: Kind,
    /// Its own frame in the world.
    pub frame: DAffine3,
    pub color: V,
    pub opacity: f64,
    /// Its light comes on top of what is behind.
    pub adds: bool,
}
impl Effect {
    /// Whether it is another one at another moment.
    pub fn moves(&self) -> bool {
        !matches!(
            self.kind,
            Kind::Decal { .. } | Kind::Sign { .. } | Kind::Rim { .. }
        )
    }
}
/// Where the nodes that leave a trail have been, by the trail.
pub(crate) type Memory = BTreeMap<String, History>;

/// A colour of the screen as light.
pub(crate) fn light(shown: V) -> V {
    V::from_array(shown.to_array().map(|c| {
        if c <= 0.04045 {
            c / 12.92
        } else {
            ((c + 0.055) / 1.055).powf(2.4)
        }
    }))
}

fn mixed(mut h: u32) -> u32 {
    h = (h ^ (h >> 16)).wrapping_mul(0x7feb_352d);
    h = (h ^ (h >> 15)).wrapping_mul(0x846c_a68b);
    h ^ (h >> 16)
}
fn noise(p: DVec2) -> f64 {
    let low = p.floor();
    let f = p - low;
    let f = f * f * (3. - 2. * f);
    let i = low.as_ivec2();
    let at = |x: i32, y: i32| {
        // Bytes, again every 256 each way: a page has them in a picture.
        let at = i.wrapping_add(IVec2::new(x, y)) & 255;
        f64::from(mixed(at.x as u32 ^ mixed(at.y as u32)) >> 24) / 255.
    };
    let row = |y| at(0, y) + (at(1, y) - at(0, y)) * f.x;
    row(0) + (row(1) - row(0)) * f.y
}
fn cloud(mut p: DVec2) -> f64 {
    let (mut sum, mut share) = (0., 0.5);
    for _ in 0..4 {
        sum += share * noise(p);
        p *= 2.03;
        share *= 0.5;
    }
    sum
}
fn smooth(low: f64, high: f64, x: f64) -> f64 {
    let t = ((x - low) / (high - low)).clamp(0., 1.);
    t * t * (3. - 2. * t)
}
impl Mark {
    /// How much of it there is at a place of its square, from -1 to 1 both ways.
    fn at(self, q: DVec2, seed: f64) -> f64 {
        let r = q.length();
        let there = |yes: bool| if yes { 1. } else { 0. };
        match self {
            Mark::Disc => 1. - smooth(0.85, 1., r),
            Mark::Star => {
                let c = (q.y.atan2(q.x) * 2.5).cos();
                let far = 0.35 + 0.65 * c * c;
                1. - smooth(far * 0.9, far, r)
            }
            Mark::Smoke => {
                let puff = r + 0.9 * (cloud(q * 2.5 + seed * 7.) - 0.5);
                (1. - smooth(0.2, 1., puff)) * (1. - smooth(0.6, 1., r))
            }
            Mark::Ring => smooth(0.55, 0.7, r) * (1. - smooth(0.85, 1., r)),
            Mark::Cross => {
                let arm = |x: f64| 1. - smooth(0.18, 0.252, x.abs());
                there(r <= 1.) * arm(q.x).max(arm(q.y))
            }
            Mark::Arrow => {
                let head = q.x.abs() <= (0.9 - q.y) * 0.5 && q.y >= -0.1 && q.y <= 0.9;
                there(head || q.x.abs() <= 0.14 && q.y >= -0.9 && q.y <= 0.)
            }
            Mark::Splat => 1. - smooth(0.55, 0.95, r + 0.5 * (cloud(q * 3. + seed * 13.) - 0.5)),
            Mark::Soft => (1. - smooth(0., 1., r)).powf(1.5),
        }
    }
}

impl Sea {
    /// Where a train of waves is at a moment, within a turn.
    pub fn turned(wave: &[f64; 5], time: f64) -> f64 {
        (wave[3] + time * wave[4]) % TAU
    }
    fn turn(wave: &[f64; 5], x: f64, z: f64, time: f64) -> f64 {
        wave[0] * x + wave[1] * z + Self::turned(wave, time)
    }
    fn high(&self, x: f64, z: f64, time: f64) -> f64 {
        self.waves
            .iter()
            .map(|w| w[2] * Self::turn(w, x, z, time).sin())
            .sum()
    }
    /// Up from the water, in its own frame.
    fn up(&self, x: f64, z: f64, time: f64) -> V {
        let mut up = V::Y;
        for w in &self.waves {
            let slope = w[2] * Self::turn(w, x, z, time).cos();
            up.x -= w[0] * slope;
            up.z -= w[1] * slope;
        }
        up
    }
    // Same diagonal as meets() and Three's PlaneGeometry. The shading
    // normal is a blend of unit vertex normals, not a triangle normal.
    pub fn sample(&self, x: f64, z: f64, time: f64) -> Option<crate::WaterSample> {
        let [width, length] = self.size;
        if !time.is_finite()
            || !x.is_finite()
            || !z.is_finite()
            || x.abs() > width / 2.
            || z.abs() > length / 2.
        {
            return None;
        }
        let n = f64::from(self.segments);
        let (dx, dz) = (width / n, length / n);
        let u = ((x + width / 2.) / dx).min(n);
        let v = ((z + length / 2.) / dz).min(n);
        let (i, j) = (u.floor().min(n - 1.), v.floor().min(n - 1.));
        let (a, b) = (u - i, v - j);
        let mut height = 0.;
        let mut vertical_velocity = 0.;
        let mut normal = V::ZERO;
        let mut corner = |ix: f64, iz: f64, weight: f64| {
            if weight == 0. {
                return;
            }
            let (px, pz) = (ix * dx - width / 2., iz * dz - length / 2.);
            let mut up = V::Y;
            for w in &self.waves {
                let (s, c) = Self::turn(w, px, pz, time).sin_cos();
                let slope = w[2] * c;
                height += weight * w[2] * s;
                vertical_velocity += weight * w[4] * slope;
                up.x -= w[0] * slope;
                up.z -= w[1] * slope;
            }
            normal += weight * up.normalize();
        };
        if a + b <= 1. {
            corner(i, j, 1. - a - b);
        } else {
            corner(i + 1., j + 1., a + b - 1.);
        }
        corner(i + 1., j, a.min(1. - b));
        corner(i, j + 1., b.min(1. - a));
        if !height.is_finite() {
            return None;
        }
        Some(crate::WaterSample {
            height,
            vertical_velocity,
            normal: normal.normalize().to_array(),
        })
    }
    /// Where a ray of its own frame first meets it from above: how far, and the shares of the corners of the triangle that is
    /// there. Its triangles are those of a page: cells from corner to corner, cut the same way.
    fn meets(&self, o: V, d: V, [low, high]: [f64; 2], time: f64) -> Option<(f64, [V; 3], V)> {
        let [w, l] = self.size;
        let tall = self.waves.iter().map(|w| w[2].abs()).sum::<f64>() + 1e-9;
        let (mut from, mut to) = (low, high);
        for (o, d, half) in [(o.x, d.x, w / 2.), (o.y, d.y, tall), (o.z, d.z, l / 2.)] {
            if d == 0. {
                if o.abs() > half {
                    return None;
                }
                continue;
            }
            let (a, b) = ((-half - o) / d, (half - o) / d);
            (from, to) = (from.max(a.min(b)), to.min(a.max(b)));
        }
        if from > to {
            return None;
        }
        let n = f64::from(self.segments);
        let last = self.segments as i64 - 1;
        let cell = DVec2::new(w / n, l / n);
        let place =
            |t: f64| (DVec2::new(o.x + t * d.x + w / 2., o.z + t * d.z + l / 2.) / cell).floor();
        let start = place(from);
        let mut at = [start.x as i64, start.y as i64].map(|k| k.clamp(0, last));
        let way = [d.x, d.z];
        let corner = |i: i64, j: i64| {
            let (x, z) = (i as f64 * cell.x - w / 2., j as f64 * cell.y - l / 2.);
            V::new(x, self.high(x, z, time), z)
        };
        // How far the ray goes until the next line of the grid, each way.
        let next = |k: usize, at: i64| {
            if way[k] == 0. {
                return f64::INFINITY;
            }
            let line =
                (at + i64::from(way[k] > 0.)) as f64 * [cell.x, cell.y][k] - self.size[k] / 2.;
            (line - [o.x, o.z][k]) / way[k]
        };
        loop {
            let [i, j] = at;
            let (a, b, c, e) = (
                corner(i, j),
                corner(i, j + 1),
                corner(i + 1, j + 1),
                corner(i + 1, j),
            );
            let met = [[a, b, e], [b, c, e]]
                .into_iter()
                .filter_map(|corners| {
                    let (t, shares, front) = pierced(o, d, corners)?;
                    (front && t >= low && t < high).then_some((t, corners, shares))
                })
                .min_by(|a, b| a.0.total_cmp(&b.0));
            if met.is_some() {
                return met;
            }
            let steps = [next(0, i), next(1, j)];
            let k = usize::from(steps[1] < steps[0]);
            if steps[k] > to {
                return None;
            }
            at[k] += if way[k] > 0. { 1 } else { -1 };
            if at[k] < 0 || at[k] > last {
                return None;
            }
        }
    }
    /// Its light at a place, and the share of what is under it that hides. `v` is the way to the eye.
    fn shows(&self, n: V, v: V, place: V, high: f64, time: f64) -> (V, f64) {
        let c = n.dot(v).clamp(0.02, 1.);
        let mirrored = 0.02 + 0.98 * (1. - c).powi(5);
        // Each colour fades towards that of the deep, the more the longer the way down is.
        let left = ((self.deep - 1.) * (self.depth / c * 0.35)).exp();
        let sky = self
            .horizon
            .lerp(self.sky, (2. * n.dot(v) * n - v).y.clamp(0., 1.));
        let crest = smooth(0.55, 1., high / self.tall.max(1e-4) * 0.5 + 0.5);
        let foam = self.foam
            * crest
            * smooth(
                0.35,
                0.7,
                cloud(DVec2::new(place.x, place.z) * 3. + time * 0.2),
            );
        let body = self.deep + (self.color - self.deep) * left;
        let hides = self.opacity * (1. - 0.6 * left.y);
        (
            body.lerp(sky, mirrored) + foam,
            (hides + (1. - hides) * mirrored + foam).clamp(0., 1.),
        )
    }
}
/// How far along a line a triangle is, the shares of its corners there, and whether it is seen from its front.
fn pierced(o: V, d: V, [a, b, c]: [V; 3]) -> Option<(f64, V, bool)> {
    let (e, f) = (b - a, c - a);
    let g = d.cross(f);
    let det = e.dot(g);
    if det == 0. {
        return None;
    }
    let r = o - a;
    let q = r.cross(e);
    let (u, v) = (r.dot(g) / det, d.dot(q) / det);
    // As wide as what another one of the same surface leaves out.
    (u >= -1e-9 && v >= -1e-9 && u + v <= 1. + 1e-9)
        .then(|| (f.dot(q) / det, V::new(1. - u - v, u, v), det > 0.))
}

/// The way of a ray through a mist: where it goes in, how long each of the 24 pieces of it is, and how much of it is in each for
/// a metre of the ray.
pub(crate) struct Course {
    from: f64,
    part: f64,
    thick: [f64; 24],
}
impl Course {
    /// The share that it hides from one place of the ray to another.
    fn hides(&self, start: f64, end: f64) -> f64 {
        let sum: f64 = (0..24)
            .map(|k| {
                let low = self.from + k as f64 * self.part;
                self.thick[k] * (end.min(low + self.part) - start.max(low)).max(0.)
            })
            .sum();
        1. - (-sum).exp()
    }
}
impl Mist {
    /// The way through it of a ray told in its own frame, whose metres are not those of the ray, between two places of that.
    fn course(&self, o: V, d: V, [low, high]: [f64; 2], time: f64) -> Option<Course> {
        let unit = d.length();
        let (d, mut from, mut to) = (d / unit, low * unit, high * unit);
        for k in 0..3 {
            let by = 1. / if d[k] == 0. { 1e-20 } else { d[k] };
            let (a, b) = ((-self.half[k] - o[k]) * by, (self.half[k] - o[k]) * by);
            (from, to) = (from.max(a.min(b)), to.min(a.max(b)));
        }
        if to <= from {
            return None;
        }
        let part = (to - from) / 24.;
        let facing = (-d.dot(self.light)).max(0.).powi(3);
        let (across, over) = (self.light.cross(V::Z), self.light.cross(V::X));
        let thick: [f64; 24] = std::array::from_fn(|k| {
            let p = o + d * (from + (k as f64 + 0.5) * part);
            let cloud = cloud(DVec2::new(p.x, p.z) * 0.8 + p.y * 0.3 + self.seed + time * 0.05);
            let lit = 1.
                + self.shafts * 3. * facing * noise(DVec2::new(p.dot(across), p.dot(over)) * 2.5);
            (1. + self.noise * (cloud * 2. - 1.)).max(0.) * lit * self.dense
        });
        let [from, part] = [from, part].map(|v| v / unit);
        Some(Course {
            from,
            part,
            thick: thick.map(|v| v * unit),
        })
    }
}

/// Something that a ray may go through, of the effect of that rank.
#[derive(PartialEq, Debug)]
pub(crate) enum Item {
    /// A square that faces the eye, half as wide as this along the picture and up it.
    Square {
        at: V,
        half: [f64; 2],
        mark: Mark,
        seed: f64,
        light: V,
        share: f64,
    },
    /// One that lies there: what tells where a point of its plane is along its two sides.
    Laid {
        at: V,
        normal: V,
        across: V,
        up: V,
        mark: Mark,
        seed: f64,
        light: V,
        share: f64,
    },
    Piece {
        corners: [V; 3],
        fades: V,
    },
    Sea {
        inverse: DAffine3,
    },
    Mist {
        inverse: DAffine3,
    },
    Rim,
}
/// All that a ray may cross at a moment, for the eye that sees it.
#[derive(Default)]
pub(crate) struct Crossed {
    pub items: Vec<(usize, Item)>,
    /// The box that holds each of them.
    pub bounds: Vec<(V, V)>,
    nodes: Vec<tree::Node>,
    order: Vec<u32>,
    pub time: f64,
    right: V,
    up: V,
    forward: V,
}
/// One that a ray goes through.
struct Crossing {
    t: f64,
    rank: u32,
    sent: Sent,
}
enum Sent {
    /// Light, the share of it that is seen, and whether that hides nothing.
    Light(V, f64, bool),
    /// The light of a mist, and the way through it.
    Mist(V, Course),
}
impl Crossed {
    /// A trail remembers from a call to the next, in `memory`.
    pub fn new(effects: &[Effect], camera: &Camera, time: f64, memory: &mut Memory) -> Self {
        let mut all = Self {
            time,
            right: camera.right,
            up: camera.up,
            forward: camera.forward,
            ..Self::default()
        };
        for (rank, effect) in effects.iter().enumerate() {
            let mut add = |item, low, high| {
                all.items.push((rank, item));
                all.bounds.push((low, high));
            };
            let frame = &effect.frame;
            match &effect.kind {
                Kind::Particles { emitter, mark } => {
                    let first = f64::from(emitter.seed % 1024) / 1024.;
                    for p in emitter.alive(time) {
                        let at = frame.transform_point3(p.at);
                        let reach = V::splat(p.size * std::f64::consts::FRAC_1_SQRT_2);
                        let item = Item::Square {
                            at,
                            half: [p.size / 2.; 2],
                            mark: *mark,
                            seed: first + p.color.x,
                            light: light(p.color),
                            share: p.alpha,
                        };
                        add(item, at - reach, at + reach);
                    }
                }
                Kind::Sign { half: [w, h], mark } => {
                    let half = [
                        w * frame.matrix3.x_axis.length(),
                        h * frame.matrix3.y_axis.length(),
                    ];
                    let reach = V::splat(half[0].hypot(half[1]));
                    let at = frame.translation;
                    add(
                        Item::Square {
                            at,
                            half,
                            mark: *mark,
                            seed: 0.,
                            light: effect.color,
                            share: effect.opacity,
                        },
                        at - reach,
                        at + reach,
                    );
                }
                Kind::Decal {
                    half: [w, h],
                    mark,
                    seed,
                } => {
                    let (x, y, at) = (
                        frame.matrix3.x_axis * *w,
                        frame.matrix3.y_axis * *h,
                        frame.translation,
                    );
                    let normal = x.cross(y).normalize();
                    let (across, up) = (y.cross(normal), normal.cross(x));
                    let reach = x.abs() + y.abs();
                    let item = Item::Laid {
                        at,
                        normal,
                        across: across / across.dot(x),
                        up: up / up.dot(y),
                        mark: *mark,
                        seed: *seed,
                        light: effect.color,
                        share: effect.opacity,
                    };
                    add(item, at - reach, at + reach);
                }
                Kind::Trail {
                    segments,
                    duration,
                    width,
                    node,
                } => {
                    let history = memory.entry(effect.id.clone()).or_default();
                    history.push(time, *node, *segments, *duration);
                    let level = camera.ortho.is_some();
                    let ribbon = history.ribbon(time, *width, *duration, |at| {
                        if level {
                            -camera.forward
                        } else {
                            camera.eye - at
                        }
                    });
                    for pair in ribbon.windows(2) {
                        let [(a, u, f), (b, v, g)] = [pair[0], pair[1]];
                        let [left, right, next, over] = [a - u, a + u, b - v, b + v];
                        for (corners, fades) in [
                            ([left, right, next], V::new(f, f, g)),
                            ([right, over, next], V::new(f, g, g)),
                        ] {
                            let [p, q, r] = corners;
                            add(
                                Item::Piece { corners, fades },
                                p.min(q).min(r),
                                p.max(q).max(r),
                            );
                        }
                    }
                }
                Kind::Water(sea) => {
                    let tall = sea.waves.iter().map(|w| w[2].abs()).sum::<f64>();
                    let half = V::new(sea.size[0] / 2., tall, sea.size[1] / 2.);
                    let (low, high) = boxed(frame, half);
                    add(
                        Item::Sea {
                            inverse: frame.inverse(),
                        },
                        low,
                        high,
                    );
                }
                Kind::Mist(mist) => {
                    let (low, high) = boxed(frame, mist.half);
                    add(
                        Item::Mist {
                            inverse: frame.inverse(),
                        },
                        low,
                        high,
                    );
                }
                Kind::Rim { shell, .. } => {
                    let (low, high) = shell.bounds();
                    add(Item::Rim, low, high);
                }
            }
        }
        // What is there no more is not remembered.
        memory.retain(|id, _| effects.iter().any(|effect| effect.id == *id));
        (all.nodes, all.order) = tree::build(&all.bounds, 2, 48);
        all
    }
    pub fn none(&self) -> bool {
        self.items.is_empty()
    }

    /// What a ray goes through between two distances, `straight` if it still comes from the eye as it was sent.
    fn crossed(
        &self,
        effects: &[Effect],
        ray: Ray,
        [low, high]: [f64; 2],
        straight: bool,
    ) -> Vec<Crossing> {
        let mut met = Vec::new();
        let by = V::from_array(
            ray.direction
                .to_array()
                .map(|d| 1. / if d == 0. { 1e-300 } else { d }),
        );
        let mut jobs = if self.nodes.is_empty() {
            vec![]
        } else {
            vec![0]
        };
        while let Some(k) = jobs.pop() {
            let node = &self.nodes[k];
            let (a, b) = ((node.lo - ray.origin) * by, (node.hi - ray.origin) * by);
            if a.min(b).max_element().max(low) > a.max(b).min_element().min(high) {
                continue;
            }
            if node.count == 0 {
                jobs.extend([k + 1, node.start as usize]);
                continue;
            }
            let start = node.start as usize;
            for &rank in &self.order[start..start + node.count as usize] {
                let (of, item) = &self.items[rank as usize];
                let effect = &effects[*of];
                // Each side of a shell that looks this way, and one place of anything else.
                let mut from = low;
                while let Some((t, sent)) = self.shows(effect, item, ray, [from, high], straight) {
                    if !matches!(sent, Sent::Light(_, share, _) if share < FAINT) {
                        met.push(Crossing { t, rank, sent });
                    }
                    if !matches!(item, Item::Rim) {
                        break;
                    }
                    from = t + BIAS;
                }
            }
        }
        // The nearest first; of two at one distance the later one is before the other.
        met.sort_by(|a, b| a.t.total_cmp(&b.t).then(b.rank.cmp(&a.rank)));
        met
    }
    /// The light that comes along a ray past all of this, `light` where it ends. `takes` is what the body that the ray is in
    /// takes of each colour for a metre.
    pub fn over(
        &self,
        effects: &[Effect],
        ray: Ray,
        reach: [f64; 2],
        straight: bool,
        takes: V,
        light: V,
    ) -> V {
        let [low, high] = reach;
        let dims = |t: f64| (-(t - low) * takes).exp();
        // What has come through so far, and the share of what is further that does.
        let (mut sum, mut left) = (V::ZERO, 1.);
        // The mist that the ray is in, and since where that has not been counted. What is in it is seen through as much of it as
        // is before that; of two of them the one that is entered first is over the other.
        let mut within: Option<(V, Course, f64)> = None;
        let mut crossed = self.crossed(effects, ray, reach, straight).into_iter();
        loop {
            let next = crossed.next();
            let until = match &next {
                Some(Crossing {
                    t,
                    sent: Sent::Light(..),
                    ..
                }) => *t,
                _ => high,
            };
            if let Some((light, course, since)) = &mut within {
                let share = course.hides(*since, until);
                sum += left * *light * share * dims(*since);
                left *= 1. - share;
                *since = until;
            }
            match next {
                None => return sum + left * light,
                Some(Crossing { t, sent, .. }) => match sent {
                    Sent::Mist(light, course) => within = Some((light, course, t)),
                    Sent::Light(light, share, adds) => {
                        sum += left * light * share * dims(t);
                        left *= if adds { 1. } else { 1. - share };
                    }
                },
            }
        }
    }
    /// How far the nearest water is that a ray goes into.
    pub fn water(&self, effects: &[Effect], ray: Ray, [low, high]: [f64; 2]) -> Option<f64> {
        let near = |(of, item): &(usize, Item)| match (item, &effects[*of].kind) {
            (Item::Sea { inverse }, Kind::Water(sea)) => sea
                .meets(
                    inverse.transform_point3(ray.origin),
                    inverse.transform_vector3(ray.direction),
                    [low, high],
                    self.time,
                )
                .map(|(t, ..)| t),
            _ => None,
        };
        self.items.iter().filter_map(near).min_by(f64::total_cmp)
    }

    fn shows(
        &self,
        effect: &Effect,
        item: &Item,
        ray: Ray,
        [low, high]: [f64; 2],
        straight: bool,
    ) -> Option<(f64, Sent)> {
        let sent = |t: f64, light: V, share: f64| (t, Sent::Light(light, share, effect.adds));
        let (o, d) = (ray.origin, ray.direction);
        let within = |t: f64| (t >= low && t < high).then_some(t);
        match item {
            &Item::Square {
                at,
                half,
                mark,
                seed,
                light,
                share,
            } => {
                // It faces the picture; seen in a mirror or through glass, whoever looks.
                let (normal, across, up) = if straight {
                    (self.forward, self.right, self.up)
                } else {
                    let across = d.cross(self.up).try_normalize().unwrap_or(self.right);
                    (d, across, across.cross(d))
                };
                let t = within((at - o).dot(normal) / d.dot(normal))?;
                let p = o + d * t - at;
                let q = DVec2::new(p.dot(across) / half[0], p.dot(up) / half[1]);
                (q.abs().max_element() <= 1.).then(|| sent(t, light, share * mark.at(q, seed)))
            }
            &Item::Laid {
                at,
                normal,
                across,
                up,
                mark,
                seed,
                light,
                share,
            } => {
                let falls = d.dot(normal);
                let t = within(if falls == 0. {
                    f64::NAN
                } else {
                    (at - o).dot(normal) / falls
                })?;
                let p = o + d * t - at;
                let q = DVec2::new(p.dot(across), p.dot(up));
                (q.abs().max_element() <= 1.).then(|| sent(t, light, share * mark.at(q, seed)))
            }
            Item::Piece { corners, fades } => {
                let (t, shares, _) = pierced(o, d, *corners)?;
                // Where two of them meet a ray goes through one.
                if shares.x <= 0. || shares.y < 0. || shares.z < 0. {
                    return None;
                }
                let share = shares.dot(*fades) * effect.opacity;
                Some(sent(within(t)?, effect.color, share))
            }
            Item::Sea { inverse } => {
                let Kind::Water(sea) = &effect.kind else {
                    return None;
                };
                let (from, along) = (inverse.transform_point3(o), inverse.transform_vector3(d));
                let (t, corners, shares) = sea.meets(from, along, [low, high], self.time)?;
                // What is told at its corners is even across a triangle.
                let turned: DMat3 = effect.frame.matrix3;
                let up = |c: V| (turned * sea.up(c.x, c.z, self.time)).normalize();
                let n = up(corners[0]) * shares.x
                    + up(corners[1]) * shares.y
                    + up(corners[2]) * shares.z;
                let place = from + along * t;
                let (light, share) = sea.shows(n.normalize(), -d, o + d * t, place.y, self.time);
                Some(sent(t, light, share))
            }
            Item::Mist { inverse } => {
                let Kind::Mist(mist) = &effect.kind else {
                    return None;
                };
                let (from, along) = (inverse.transform_point3(o), inverse.transform_vector3(d));
                let course = mist.course(from, along, [low, high], self.time)?;
                Some((course.from, Sent::Mist(effect.color, course)))
            }
            Item::Rim => {
                let Kind::Rim {
                    shell,
                    strength,
                    power,
                } = &effect.kind
                else {
                    return None;
                };
                // The shell of something flat is where that is, and shows before it.
                let c = shell.intersect(ray, low, high + 1e-6 * high.clamp(1., 1e9))?;
                let f = (1. - c.shading.dot(d).abs().min(1.)).powf(*power) * strength;
                Some(sent(c.t, effect.color * f, f.min(1.)))
            }
        }
    }
}
fn boxed(frame: &DAffine3, half: V) -> (V, V) {
    let m = frame.matrix3;
    let reach = m.x_axis.abs() * half.x + m.y_axis.abs() * half.y + m.z_axis.abs() * half.z;
    (frame.translation - reach, frame.translation + reach)
}
