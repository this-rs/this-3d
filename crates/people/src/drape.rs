//! Cloth that falls on a body. Each point of it keeps its distance to its neighbours — stiffly along the threads, loosely across them —, resists being folded, weighs, and stops at
//! the body with some friction: extended position-based dynamics, in small steps, on the flat pieces a tailor would cut. The folds are the ones this body gives this cut.

use glam::{IVec3, Vec2, Vec3};

/// How far one is from a closed surface, on a grid, less than nothing inside. Several surfaces that cross make one.
pub struct Field {
    from: Vec3,
    cell: f32,
    size: IVec3,
    d: Vec<f32>,
    ground: f32,
}

/// The nearest point of a triangle.
pub fn nearest(p: Vec3, [a, b, c]: [Vec3; 3]) -> Vec3 {
    let (ab, ac, ap) = (b - a, c - a, p - a);
    let (d1, d2) = (ab.dot(ap), ac.dot(ap));
    if d1 <= 0.0 && d2 <= 0.0 {
        return a;
    }
    let bp = p - b;
    let (d3, d4) = (ab.dot(bp), ac.dot(bp));
    if d3 >= 0.0 && d4 <= d3 {
        return b;
    }
    let vc = d1 * d4 - d3 * d2;
    if vc <= 0.0 && d1 >= 0.0 && d3 <= 0.0 {
        return a + ab * (d1 / (d1 - d3));
    }
    let cp = p - c;
    let (d5, d6) = (ab.dot(cp), ac.dot(cp));
    if d6 >= 0.0 && d5 <= d6 {
        return c;
    }
    let vb = d5 * d2 - d1 * d6;
    if vb <= 0.0 && d2 >= 0.0 && d6 <= 0.0 {
        return a + ac * (d2 / (d2 - d6));
    }
    let va = d3 * d6 - d5 * d4;
    if va <= 0.0 && d4 - d3 >= 0.0 && d5 - d6 >= 0.0 {
        return b + (c - b) * ((d4 - d3) / ((d4 - d3) + (d5 - d6)));
    }
    let k = 1.0 / (va + vb + vc);
    a + ab * (vb * k) + ac * (vc * k)
}

impl Field {
    /// Between `low` and `high`; as far as `reach` under the surface, and a cell over it; further, only that it is further.
    pub fn new(
        solids: &[(&[Vec3], &[[u32; 3]])],
        cell: f32,
        reach: f32,
        low: Vec3,
        high: Vec3,
    ) -> Self {
        let from = low - Vec3::splat(cell);
        let size = ((high - from) / cell).ceil().as_ivec3() + 2;
        let all: Vec<[Vec3; 3]> = solids
            .iter()
            .flat_map(|(p, t)| t.iter().map(|t| t.map(|i| p[i as usize])))
            .filter(|[a, b, c]| {
                let (most, least) = (a.max(*b).max(*c) - low, high - a.min(*b).min(*c));
                most.y > -cell && most.z > -cell && least.y > -cell && least.z > -cell
            })
            .collect();
        let (nx, ny, nz) = (size.x as usize, size.y as usize, size.z as usize);
        let at = |x: i32, y: i32, z: i32| (x as usize) + nx * ((y as usize) + ny * z as usize);
        let place = |x: i32, y: i32, z: i32| from + Vec3::new(x as f32, y as f32, z as f32) * cell;
        let mut who = vec![u32::MAX; nx * ny * nz];
        let mut d = vec![reach * reach; nx * ny * nz];
        for (k, t) in all.iter().enumerate() {
            let (a, b) = (
                (t[0].min(t[1]).min(t[2]) - from) / cell,
                (t[0].max(t[1]).max(t[2]) - from) / cell,
            );
            let (a, b) = (
                a.floor().as_ivec3().max(IVec3::ZERO),
                (b.ceil().as_ivec3()).min(size - 1),
            );
            for z in a.z..=b.z {
                for y in a.y..=b.y {
                    for x in a.x..=b.x {
                        let p = place(x, y, z);
                        let e = nearest(p, *t).distance_squared(p);
                        let i = at(x, y, z);
                        if e < d[i] {
                            d[i] = e;
                            who[i] = k as u32;
                        }
                    }
                }
            }
        }
        // Inside or outside: along each row of the grid, how many surfaces were entered and not left.
        let mut rows: Vec<Vec<(f32, i32)>> = vec![Vec::new(); ny * nz];
        for [a, b, c] in &all {
            let flat = |p: &Vec3| {
                Vec2::new(
                    (p.y - from.y) / cell + 1.3e-4,
                    (p.z - from.z) / cell + 0.7e-4,
                )
            };
            let (u, v, w) = (flat(a), flat(b), flat(c));
            let area = (v - u).perp_dot(w - u);
            if area.abs() < 1e-12 {
                continue;
            }
            let (low, high) = (u.min(v).min(w), u.max(v).max(w));
            for z in (low.y.ceil() as i32).max(0)..=(high.y.floor() as i32).min(size.z - 1) {
                for y in (low.x.ceil() as i32).max(0)..=(high.x.floor() as i32).min(size.y - 1) {
                    let q = Vec2::new(y as f32, z as f32);
                    let (r, s, t) = (
                        (v - q).perp_dot(w - q) / area,
                        (w - q).perp_dot(u - q) / area,
                        (u - q).perp_dot(v - q) / area,
                    );
                    if r < 0.0 || s < 0.0 || t < 0.0 {
                        continue;
                    }
                    rows[y as usize + ny * z as usize].push((
                        (a.x * r + b.x * s + c.x * t - from.x) / cell,
                        if area > 0.0 { -1 } else { 1 },
                    ));
                }
            }
        }
        let mut within = vec![false; nx * ny * nz];
        for (k, row) in rows.iter_mut().enumerate() {
            row.sort_by(|a, b| a.0.total_cmp(&b.0));
            let (mut n, mut i) = (0, 0usize);
            for x in 0..nx {
                while i < row.len() && row[i].0 < x as f32 {
                    n += row[i].1;
                    i += 1;
                }
                within[x + nx * k] = n != 0;
            }
        }
        // Each cell asks its neighbours which triangle is theirs, from every corner in turn.
        for turn in 0..4 {
            let (fx, fy, fz) = (turn & 1 == 0, turn & 1 == 0, turn & 2 == 0);
            let run = |n: i32, f: bool| -> Vec<i32> {
                if f {
                    (0..n).collect()
                } else {
                    (0..n).rev().collect()
                }
            };
            for z in run(size.z, fz) {
                for y in run(size.y, fy) {
                    for x in run(size.x, fx) {
                        let i = at(x, y, z);
                        for (q, w) in [
                            (x + if fx { -1 } else { 1 }, 0),
                            (y + if fy { -1 } else { 1 }, 1),
                            (z + if fz { -1 } else { 1 }, 2),
                        ] {
                            if q < 0 || q >= [size.x, size.y, size.z][w] {
                                continue;
                            }
                            let j = match w {
                                0 => at(q, y, z),
                                1 => at(x, q, z),
                                _ => at(x, y, q),
                            };
                            let k = who[j];
                            if k == u32::MAX || k == who[i] {
                                continue;
                            }
                            let p = place(x, y, z);
                            let e = nearest(p, all[k as usize]).distance_squared(p);
                            if e < d[i] {
                                d[i] = e;
                                who[i] = k;
                            }
                        }
                    }
                }
            }
        }
        for (e, w) in d.iter_mut().zip(&within) {
            *e = e.sqrt() * if *w { -1.0 } else { 1.0 };
        }
        Self {
            from,
            cell,
            size,
            d,
            ground: f32::MIN,
        }
    }
    /// The same, on a ground of this height.
    pub fn above(self, ground: f32) -> Self {
        Self { ground, ..self }
    }

    /// How far, and the way out.
    pub fn at(&self, p: Vec3) -> (f32, Vec3) {
        let (d, n) = self.near(p);
        if p.y - self.ground < d {
            (p.y - self.ground, Vec3::Y)
        } else {
            (d, n)
        }
    }
    fn near(&self, p: Vec3) -> (f32, Vec3) {
        let q = (p - self.from) / self.cell;
        let i = q.floor().as_ivec3();
        if i.min_element() < 0 || (self.size - 2 - i).min_element() < 0 {
            return (1.0, Vec3::Y);
        }
        let f = q - i.as_vec3();
        let (nx, ny) = (self.size.x as usize, self.size.y as usize);
        let o = i.x as usize + nx * (i.y as usize + ny * i.z as usize);
        let v = |x: usize, y: usize, z: usize| self.d[o + x + nx * (y + ny * z)];
        let c = [
            v(0, 0, 0),
            v(1, 0, 0),
            v(0, 1, 0),
            v(1, 1, 0),
            v(0, 0, 1),
            v(1, 0, 1),
            v(0, 1, 1),
            v(1, 1, 1),
        ];
        let m = |a: f32, b: f32, t: f32| a + (b - a) * t;
        let (x0, x1, x2, x3) = (
            m(c[0], c[1], f.x),
            m(c[2], c[3], f.x),
            m(c[4], c[5], f.x),
            m(c[6], c[7], f.x),
        );
        let (y0, y1) = (m(x0, x1, f.y), m(x2, x3, f.y));
        let gx = m(
            m(c[1] - c[0], c[3] - c[2], f.y),
            m(c[5] - c[4], c[7] - c[6], f.y),
            f.z,
        );
        (
            m(y0, y1, f.z),
            Vec3::new(gx, m(x1 - x0, x3 - x2, f.z), y1 - y0).normalize_or(Vec3::Y),
        )
    }
}

/// What a cloth is: its weight (kg/m²), how much it gives along its threads and across them (metres per newton), how much it resists being folded (N·m), how thick it is, how much it
/// grips the skin, and how much of a fold it keeps once worn.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Stuff {
    pub weight: f32,
    pub threads: f32,
    pub bias: f32,
    pub fold: f32,
    pub thick: f32,
    pub grip: f32,
    pub keeps: f32,
}

/// A cloth: its points, its triangles, and each corner of a triangle on the flat piece it was cut from.
#[derive(Debug, Clone, Default)]
pub struct Cloth {
    pub places: Vec<Vec3>,
    pub triangles: Vec<[u32; 3]>,
    pub flat: Vec<[Vec2; 3]>,
    /// How many times stiffer than one layer each triangle is: a hem is folded on itself, a collar is lined.
    pub stiff: Vec<f32>,
    /// How much narrower each triangle was made than it is on its piece (1: as it is): what a tailor takes in darts, for a flat cloth to go around what is round. (None: none is.)
    pub eased: Vec<f32>,
    /// Edges that a thread draws in (each from its lower point to its higher one).
    pub drawn: std::collections::HashSet<(u32, u32)>,
    /// How far each point can be, at the most, from one of those that carry it: a long cloth does not lengthen under its own weight, however few steps it is given.
    pub tethers: Vec<(u32, u32, f32)>,
    /// Points kept level with a plane (its way, and how far along it), and how loosely: a cuff stays at its wrist, and turns around it as it likes.
    pub levels: Vec<(u32, Vec3, f32, f32)>,
    /// Points held where they are told, and how loosely (metres per newton).
    pub holds: Vec<(u32, Vec3, f32)>,
}

struct Link {
    a: u32,
    b: u32,
    length: f32,
    give: f32,
}
/// (`kept`: how folded it stays by itself: a cloth that was worn remembers.)
struct Hinge {
    who: [u32; 4],
    k: [f32; 4],
    give: f32,
    kept: f32,
}

/// Non-derived state of a running drape. Rest metric, seam constraints,
/// thickness, and material are in its Cloth and Stuff. Hinge identities
/// guard against resuming memory on a changed topology or solver revision.
#[derive(Clone, Debug, PartialEq, Default)]
pub struct History {
    pub speed: Vec<Vec3>,
    pub hinges: Vec<([u32; 4], f32)>,
}

/// The cloth in motion.
pub struct Drape {
    pub cloth: Cloth,
    speed: Vec<Vec3>,
    light: Vec<f32>,
    links: Vec<Link>,
    hinges: Vec<Hinge>,
    stuff: Stuff,
}

/// The steps of a sixtieth of a second.
const STEPS: usize = 10;

impl Drape {
    pub fn new(cloth: Cloth, stuff: Stuff) -> Self {
        let n = cloth.places.len();
        let laid = |k: usize| {
            let much = cloth.eased.get(k).copied().unwrap_or(1.0);
            cloth.flat[k].map(|q| Vec2::new(q.x * much, q.y))
        };
        let mut mass = vec![0.0f32; n];
        // Each edge with the triangles on its sides.
        let mut edges: std::collections::BTreeMap<(u32, u32), Vec<(usize, usize)>> =
            std::collections::BTreeMap::new();
        for (k, (t, f)) in cloth.triangles.iter().zip(&cloth.flat).enumerate() {
            let area = (f[1] - f[0]).perp_dot(f[2] - f[0]).abs() * 0.5;
            for i in t {
                mass[*i as usize] += stuff.weight * area / 3.0;
            }
            for c in 0..3 {
                let (a, b) = (t[c], t[(c + 1) % 3]);
                edges.entry((a.min(b), a.max(b))).or_default().push((k, c));
            }
        }
        let light: Vec<f32> = mass.iter().map(|m| 1.0 / m.max(1e-7)).collect();
        let (mut links, mut hinges) = (
            Vec::with_capacity(edges.len()),
            Vec::with_capacity(edges.len()),
        );
        for ((a, b), sides) in &edges {
            let on = |(k, c): (usize, usize)| {
                let f = laid(k);
                f[(c + 1) % 3] - f[c]
            };
            let length = sides.iter().map(|s| on(*s).length()).sum::<f32>() / sides.len() as f32;
            // Along the threads (up or across the piece) a cloth hardly gives; at forty-five degrees, it does.
            let way = on(sides[0]).normalize_or(Vec2::X);
            let bias = (2.0 * way.x * way.y).powi(2);
            // (A seam is drawn a little by its thread, and so is a hem: the cloth beside them ripples.)
            let length = if cloth.drawn.contains(&(*a, *b)) {
                length * 0.972
            } else {
                length
            };
            links.push(Link {
                a: *a,
                b: *b,
                length,
                give: stuff.threads + (stuff.bias - stuff.threads) * bias,
            });
            if let [s, t] = sides[..] {
                // How the two triangles would lie flat, side by side: what folds them away from that is resisted.
                let away = |(k, c): (usize, usize)| {
                    let f = laid(k);
                    let (p, q, r) = (f[c], f[(c + 1) % 3], f[(c + 2) % 3]);
                    let e = q - p;
                    let l = e.length().max(1e-6);
                    (
                        e.dot(r - p) / l,
                        (e.perp_dot(r - p) / l).abs(),
                        l,
                        cloth.triangles[k][(c + 2) % 3],
                        cloth.triangles[k][c],
                    )
                };
                let (s, t) = (away(s), away(t));
                let (x2, y2) = (if s.4 == *a { s.0 } else { s.2 - s.0 }, s.1.max(1e-5));
                let (x3, y3) = (if t.4 == *a { t.0 } else { t.2 - t.0 }, t.1.max(1e-5));
                // (Cotangents at both ends of the edge, on either side.)
                let (c1, c2) = (x2 / y2, x3 / y3);
                let (c3, c4) = ((length - x2) / y2, (length - x3) / y3);
                let area = 0.5 * length * (y2 + y3);
                let stiff = cloth
                    .stiff
                    .get(sides[0].0)
                    .copied()
                    .unwrap_or(1.0)
                    .max(cloth.stiff.get(sides[1].0).copied().unwrap_or(1.0));
                hinges.push(Hinge {
                    who: [*a, *b, s.3, t.3],
                    k: [c3 + c4, c1 + c2, -(c1 + c3), -(c2 + c4)],
                    give: area / (3.0 * stuff.fold * stiff),
                    kept: 0.0,
                });
            }
        }
        // (In any order: a sweep from one end to the other would pull the cloth that way.)
        let mut dice = crate::genes::Dice(0xC107);
        let mut mix = |n: usize| -> Vec<usize> {
            let mut v: Vec<usize> = (0..n).collect();
            for i in (1..n).rev() {
                v.swap(i, (dice.one() * (i + 1) as f32) as usize % (i + 1));
            }
            v
        };
        let order = mix(links.len());
        let mut old: Vec<Option<Link>> = links.into_iter().map(Some).collect();
        let links = order.into_iter().filter_map(|i| old[i].take()).collect();
        let order = mix(hinges.len());
        let mut old: Vec<Option<Hinge>> = hinges.into_iter().map(Some).collect();
        let hinges = order.into_iter().filter_map(|i| old[i].take()).collect();
        Self {
            speed: vec![Vec3::ZERO; n],
            light,
            links,
            hinges,
            cloth,
            stuff,
        }
    }

    /// The non-derived state after this step, in the deterministic native hinge order.
    pub fn history(&self) -> History {
        History {
            speed: self.speed.clone(),
            hinges: self.hinges.iter().map(|h| (h.who, h.kept)).collect(),
        }
    }

    /// Resume the same cloth, rather than deriving rest lengths from a rendered mesh.
    /// A changed topology or missing/lost hinge state is a refusal.
    pub fn resume(cloth: Cloth, stuff: Stuff, history: History) -> Result<Self, &'static str> {
        let n = cloth.places.len();
        let rank = |i: u32| (i as usize) < n;
        let scalar = |x: f32| x.is_finite() && x >= 0.0;
        if n == 0
            || n > 1_000_000
            || cloth.triangles.len() > 2_000_000
            || cloth.triangles.len() != cloth.flat.len()
            || !cloth.places.iter().all(|p| p.is_finite())
            || !cloth.triangles.iter().all(|t| t.iter().copied().all(rank))
            || !cloth.flat.iter().flatten().all(|p| p.is_finite())
            || !cloth.stiff.iter().copied().all(scalar)
            || !cloth.drawn.iter().all(|(a, b)| rank(*a) && rank(*b))
            || !cloth
                .tethers
                .iter()
                .all(|(a, b, l)| rank(*a) && rank(*b) && scalar(*l))
            || !cloth.levels.iter().all(|(i, way, far, give)| {
                rank(*i) && way.is_finite() && far.is_finite() && scalar(*give)
            })
            || !cloth
                .holds
                .iter()
                .all(|(i, p, give)| rank(*i) && p.is_finite() && scalar(*give))
            || ![
                stuff.weight,
                stuff.threads,
                stuff.bias,
                stuff.fold,
                stuff.thick,
            ]
            .into_iter()
            .all(scalar)
            || stuff.weight <= 0.0
            || stuff.fold <= 0.0
            || !(0.0..=1.0).contains(&stuff.grip)
            || !(0.0..=1.0).contains(&stuff.keeps)
            || history.speed.len() != n
            || !history.speed.iter().all(|v| v.is_finite())
        {
            return Err("invalid cloth state");
        }
        let mut d = Self::new(cloth, stuff);
        if d.hinges.len() != history.hinges.len()
            || d.hinges
                .iter()
                .zip(&history.hinges)
                .any(|(a, (who, kept))| a.who != *who || !kept.is_finite())
        {
            return Err("incompatible hinge memory");
        }
        d.speed = history.speed;
        for (h, (_, kept)) in d.hinges.iter_mut().zip(history.hinges) {
            h.kept = kept;
        }
        Ok(d)
    }

    /// A sixtieth of a second later, `frames` times: `weight`, how much of its weight it has, `still`, how much of its speed it loses in each.
    pub fn run(&mut self, body: &Field, frames: usize, weight: f32, still: f32) {
        let dt = 1.0 / 60.0 / STEPS as f32;
        let (soft, keep) = (1.0 / (dt * dt), (1.0 - still).powf(1.0 / STEPS as f32));
        let p = &mut self.cloth.places;
        for _ in 0..frames * STEPS {
            let before = p.clone();
            for (q, v) in p.iter_mut().zip(&mut self.speed) {
                v.y -= 9.81 * weight * dt;
                *q += (*v * dt).clamp_length_max(0.004);
            }
            for l in &self.links {
                let (a, b) = (l.a as usize, l.b as usize);
                let d = p[a] - p[b];
                let far = d.length();
                if far < 1e-9 {
                    continue;
                }
                let (wa, wb) = (self.light[a], self.light[b]);
                let by = d * ((l.length - far) / far / (wa + wb + l.give * soft));
                p[a] += by * wa;
                p[b] -= by * wb;
            }
            // (A thread gives a little, then no more: what is over that is shared with its neighbours at once, and none is drawn out alone.)
            for _ in 0..4 {
                for l in &self.links {
                    let (a, b) = (l.a as usize, l.b as usize);
                    let d = p[a] - p[b];
                    let far = d.length();
                    let most = l.length * 1.10;
                    if far <= most {
                        continue;
                    }
                    let (wa, wb) = (self.light[a], self.light[b]);
                    let by = d * ((most - far) / far / (wa + wb).max(1e-9));
                    p[a] += by * wa;
                    p[b] -= by * wb;
                }
            }
            for h in &self.hinges {
                let w = h.who.map(|i| i as usize);
                let mut c: Vec3 = (0..4).map(|i| p[w[i]] * h.k[i]).sum();
                if h.kept != 0.0 {
                    c -= across(p, h) * h.kept;
                }
                let s: f32 = (0..4).map(|i| self.light[w[i]] * h.k[i] * h.k[i]).sum();
                let by = c / (s + h.give * soft);
                for i in 0..4 {
                    p[w[i]] -= by * (self.light[w[i]] * h.k[i]);
                }
            }
            for (i, to, long) in &self.cloth.tethers {
                let (a, b) = (p[*i as usize], p[*to as usize]);
                let far = a.distance(b);
                // (What hangs, only: around a neck, one side does not carry the other, and would be torn from it.)
                if far > *long && b.y - a.y > 0.5 * far {
                    p[*i as usize] = b + (a - b) * (*long / far);
                }
            }
            for (i, way, far, give) in &self.cloth.levels {
                let i = *i as usize;
                let w = self.light[i];
                let by = *way * ((far - p[i].dot(*way)) * w / (w + give * soft));
                p[i] += by;
            }
            for (i, to, give) in &self.cloth.holds {
                let i = *i as usize;
                let w = self.light[i];
                let by = (*to - p[i]) * (w / (w + give * soft));
                p[i] += by;
            }
            for (i, q) in p.iter_mut().enumerate() {
                let (d, out) = body.at(*q);
                let deep = self.stuff.thick - d;
                if deep <= 0.0 {
                    continue;
                }
                *q += out * deep;
                // What slides along the skin is held back, as much as it is pressed on it.
                let slid = *q - before[i];
                let slid = slid - out * slid.dot(out);
                let far = slid.length();
                if far > 1e-9 {
                    *q -= slid * (self.stuff.grip * deep / far).min(1.0);
                }
            }
            for ((q, v), b) in p.iter().zip(&mut self.speed).zip(&before) {
                *v = (*q - *b) / dt * keep;
            }
        }
    }

    /// How much it grips what it lies on, from now on.
    pub fn grips(&mut self, grip: f32) {
        self.stuff.grip = grip;
    }
    /// The box it is in, and what it may reach soon.
    pub fn around(&self) -> (Vec3, Vec3) {
        let (a, b) = self
            .cloth
            .places
            .iter()
            .fold((Vec3::MAX, Vec3::MIN), |(a, b), p| (a.min(*p), b.max(*p)));
        (a - 0.25, b + 0.25)
    }
    /// Its folds of now become its own, for this part: it goes back to them.
    pub fn keep(&mut self, part: f32) {
        let p = &self.cloth.places;
        for h in &mut self.hinges {
            let c: Vec3 = (0..4).map(|i| p[h.who[i] as usize] * h.k[i]).sum();
            h.kept += part * (c.dot(across(p, h)) - h.kept);
        }
    }

    /// The mean of how much its edges are longer than they were cut.
    pub fn drawn(&self) -> f32 {
        self.links
            .iter()
            .map(|l| {
                self.cloth.places[l.a as usize].distance(self.cloth.places[l.b as usize]) / l.length
                    - 1.0
            })
            .sum::<f32>()
            / self.links.len().max(1) as f32
    }
}

/// The way out of a cloth at a hinge: between those of its two triangles.
fn across(p: &[Vec3], h: &Hinge) -> Vec3 {
    let [a, b, c, d] = h.who.map(|i| p[i as usize]);
    ((b - a).cross(c - a) - (b - a).cross(d - a)).normalize_or_zero()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ball(r: f32) -> (Vec<Vec3>, Vec<[u32; 3]>) {
        let (n, m) = (32u32, 48u32);
        let p = (0..=n)
            .flat_map(|j| {
                (0..m).map(move |i| {
                    let (a, b) = (
                        i as f32 / m as f32 * std::f32::consts::TAU,
                        j as f32 / n as f32 * std::f32::consts::PI,
                    );
                    Vec3::new(b.sin() * a.sin(), b.cos(), b.sin() * a.cos()) * r
                })
            })
            .collect();
        let t = (0..n)
            .flat_map(|j| {
                (0..m).flat_map(move |i| {
                    let (a, b) = (j * m + i, j * m + (i + 1) % m);
                    [[a, a + m, b], [b, a + m, b + m]]
                })
            })
            .collect();
        (p, t)
    }
    fn sheet(side: f32, n: u32, y: f32) -> Cloth {
        let at = |i: u32| {
            Vec2::new((i % (n + 1)) as f32, (i / (n + 1)) as f32) * (side / n as f32)
                - Vec2::splat(side * 0.5)
        };
        let triangles: Vec<[u32; 3]> = (0..n)
            .flat_map(|j| {
                (0..n).flat_map(move |i| {
                    let a = j * (n + 1) + i;
                    [[a, a + 1, a + n + 1], [a + 1, a + n + 2, a + n + 1]]
                })
            })
            .collect();
        Cloth {
            eased: Vec::new(),
            places: (0..(n + 1) * (n + 1))
                .map(|i| {
                    let q = at(i);
                    Vec3::new(q.x, y, q.y)
                })
                .collect(),
            flat: triangles.iter().map(|t| t.map(at)).collect(),
            triangles,
            ..Cloth::default()
        }
    }
    const COTTON: Stuff = Stuff {
        weight: 0.18,
        threads: 0.004,
        bias: 0.25,
        fold: 1.5e-5,
        thick: 0.002,
        grip: 0.5,
        keeps: 0.0,
    };

    #[test]
    fn a_field_knows_how_far_and_on_which_side() {
        let (p, t) = ball(0.1);
        let f = Field::new(
            &[(&p, &t)],
            0.01,
            0.05,
            Vec3::splat(-0.17),
            Vec3::splat(0.17),
        );
        for (q, d) in [
            (Vec3::new(0.12, 0.0, 0.0), 0.02),
            (Vec3::new(0.0, 0.08, 0.0), -0.02),
            (Vec3::new(0.0, 0.0, -0.1), 0.0),
            (Vec3::new(0.06, 0.06, 0.06), 0.0039),
        ] {
            let (e, n) = f.at(q);
            assert!((e - d).abs() < 0.002, "{q}: {e} against {d}");
            assert!(n.dot(q.normalize()) > 0.97, "{q}: {n}");
        }
    }

    #[test]
    fn a_field_cut_through_a_solid_still_knows_its_inside() {
        // A ball that the box of the field holds only a part of: what is inside it is inside, on either side of the cut.
        let (p, t) = ball(0.1);
        let f = Field::new(
            &[(&p, &t)],
            0.01,
            0.05,
            Vec3::new(0.02, -0.05, -0.05),
            Vec3::new(0.2, 0.05, 0.05),
        );
        assert!(
            f.at(Vec3::new(0.06, 0.0, 0.0)).0 < -0.02 && f.at(Vec3::new(0.14, 0.0, 0.0)).0 > 0.02
        );
    }

    #[test]
    fn a_cloth_falls_on_a_ball_hangs_in_folds_and_does_not_stretch() {
        let (p, t) = ball(0.12);
        let f = Field::new(&[(&p, &t)], 0.01, 0.05, Vec3::splat(-0.2), Vec3::splat(0.2));
        let mut d = Drape::new(sheet(0.5, 40, 0.125), COTTON);
        d.run(&f, 90, 1.0, 0.05);
        let q = &d.cloth.places;
        assert!(
            q.iter().all(|p| p.length() > 0.12),
            "nothing went in: {}",
            q.iter().map(|p| p.length()).fold(f32::MAX, f32::min)
        );
        assert!(
            q.iter().map(|p| p.y).fold(f32::MAX, f32::min) < -0.06,
            "it hangs"
        );
        assert!(d.drawn().abs() < 0.02, "{}", d.drawn());
        // (Around, at the same height, it goes in and out: folds.)
        let mut ring: Vec<(f32, f32)> = q
            .iter()
            .filter(|p| (p.y + 0.03).abs() < 0.008)
            .map(|p| (p.x.atan2(p.z), Vec2::new(p.x, p.z).length()))
            .collect();
        ring.sort_by(|a, b| a.0.total_cmp(&b.0));
        let (low, high) = ring
            .iter()
            .fold((f32::MAX, 0.0f32), |(a, b), r| (a.min(r.1), b.max(r.1)));
        assert!(high - low > 0.02, "{low}..{high}");
    }
}
