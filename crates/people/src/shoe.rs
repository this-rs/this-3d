//! Shoes, made on the foot that wears them: an outline around it, a sole under it, an upper that goes from the one to the opening around the ankle — and what a shoemaker adds: a
//! cap over the toes, a counter behind the heel, the two flaps the laces close, the laces.

use crate::body::Stand;
use crate::frame::{Follows, joint};
use crate::genes::lisse;
use glam::{Vec2, Vec3};

/// What a point of a shoe is made of.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
#[repr(u8)]
pub enum Part {
    Upper = 0,
    Trim = 1,
    Sole = 2,
    Lining = 3,
    Lace = 4,
}

/// How shoes are made: how thick their sole is under the foot, whether it is cut in front of the heel (a boot's), how high they go around the ankle.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Last {
    pub sole: f32,
    pub heeled: bool,
    pub high: f32,
}
pub const TRAINER: Last = Last {
    sole: 0.022,
    heeled: false,
    high: 0.0,
};
pub const BOOT: Last = Last {
    sole: 0.024,
    heeled: true,
    high: 0.055,
};

/// Both shoes, on the feet: their points, their places on their own material (metres), what each is made of.
#[derive(Debug, Clone, Default)]
pub struct Shoes {
    pub places: Vec<Vec3>,
    pub normals: Vec<Vec3>,
    pub uv: Vec<Vec2>,
    pub parts: Vec<Part>,
    pub triangles: Vec<[u32; 3]>,
    pub follows: Vec<Follows>,
    /// The solid they make, closed, for what falls on them.
    pub solid: (Vec<Vec3>, Vec<[u32; 3]>),
    pub solid_follows: Vec<Follows>,
}

/// A line through these points, its corners rounded.
fn read(line: &[(f32, f32)], x: f32) -> f32 {
    let at = |x: f32| {
        let k = line
            .windows(2)
            .position(|w| x <= w[1].0)
            .unwrap_or(line.len() - 2);
        let (a, b) = (line[k], line[k + 1]);
        a.1 + (b.1 - a.1) * ((x - a.0) / (b.0 - a.0)).clamp(-0.5, 1.5)
    };
    (-4..=4)
        .map(|k| at(x + 0.022 * k as f32) * (5 - i32::abs(k)) as f32)
        .sum::<f32>()
        / 25.0
}
/// Half the width of the outline, on the outer side or the inner one, for a shoe one wide, `u` from the heel to the toe.
fn half(u: f32, outer: bool) -> f32 {
    let table: &[(f32, f32)] = if outer {
        &[
            (0.0, 0.33),
            (0.12, 0.345),
            (0.3, 0.36),
            (0.45, 0.41),
            (0.62, 0.50),
            (0.74, 0.50),
            (0.88, 0.42),
            (1.0, 0.30),
        ]
    } else {
        &[
            (0.0, 0.33),
            (0.12, 0.345),
            (0.3, 0.325),
            (0.45, 0.33),
            (0.62, 0.43),
            (0.74, 0.47),
            (0.88, 0.43),
            (1.0, 0.33),
        ]
    };
    let end = |t: f32| (1.0 - (1.0 - t.clamp(0.0, 1.0)).powi(2)).max(0.0).sqrt();
    read(table, u) * end(u / 0.13) * end((1.0 - u) / 0.17)
}

const AROUND: usize = 132;
const UP: usize = 34;

struct Maker {
    out: Shoes,
    at: Vec3,
    ahead: Vec3,
    aside: Vec3,
    right: bool,
    ball: f32,
    foot: u8,
    toe: u8,
}
impl Maker {
    fn world(&self, p: Vec3) -> Vec3 {
        self.at + self.aside * p.x + Vec3::Y * p.y + self.ahead * p.z
    }
    fn follow(&self, p: Vec3) -> Follows {
        let t = lisse(self.ball - 0.035, self.ball + 0.03, p.z);
        Follows::of(vec![(self.foot, 1.0 - t), (self.toe, t)])
    }
    fn point(&mut self, p: Vec3, uv: Vec2, part: Part) -> u32 {
        let w = self.world(p);
        let f = self.follow(p);
        self.out.places.push(w);
        self.out.uv.push(uv);
        self.out.parts.push(part);
        self.out.follows.push(f);
        self.out.places.len() as u32 - 1
    }
    /// (A shoe of the other foot is this one in a mirror: its triangles turn the other way.)
    fn face(&mut self, t: [u32; 3]) {
        self.out
            .triangles
            .push(if self.right { [t[0], t[2], t[1]] } else { t });
    }
    /// Rings of so many points each, one above the other, joined.
    fn skirt(&mut self, rings: &[Vec<u32>]) {
        for w in rings.windows(2) {
            let n = w[0].len();
            for i in 0..n {
                let j = (i + 1) % n;
                self.face([w[0][i], w[1][i], w[0][j]]);
                self.face([w[0][j], w[1][i], w[1][j]]);
            }
        }
    }
    /// A lace: a flat cord along a line.
    fn cord(&mut self, line: &[Vec3], out: &[Vec3], wide: f32) {
        const SIDES: usize = 7;
        let mut last: Option<Vec<u32>> = None;
        let mut far = 0.0;
        for (k, p) in line.iter().enumerate() {
            let way = (line[(k + 1).min(line.len() - 1)] - line[k.saturating_sub(1)])
                .normalize_or(Vec3::X);
            let up = (out[k] - way * out[k].dot(way)).normalize_or(Vec3::Y);
            let side = way.cross(up);
            if k > 0 {
                far += p.distance(line[k - 1]);
            }
            let ring: Vec<u32> = (0..SIDES)
                .map(|i| {
                    let a = i as f32 / SIDES as f32 * std::f32::consts::TAU;
                    self.point(
                        *p + side * (a.cos() * wide * 0.5) + up * (a.sin() * wide * 0.27),
                        Vec2::new(i as f32 / SIDES as f32 * wide * 2.2, far),
                        Part::Lace,
                    )
                })
                .collect();
            if let Some(l) = last {
                for i in 0..SIDES {
                    let j = (i + 1) % SIDES;
                    self.face([l[i], ring[i], l[j]]);
                    self.face([l[j], ring[i], ring[j]]);
                }
            }
            last = Some(ring);
        }
    }
}

pub fn shoes(s: &Stand, last: Last) -> Shoes {
    let mut all = Shoes::default();
    for right in [false, true] {
        let side = if right { "r_" } else { "l_" };
        let (foot, toe) = (joint(&format!("{side}foot")), joint(&format!("{side}ball")));
        let of: Vec<Vec3> = s
            .places
            .iter()
            .zip(&s.follows)
            .filter(|(_, f)| {
                f.iter()
                    .filter(|(j, _)| *j == foot || *j == toe)
                    .map(|x| x.1)
                    .sum::<f32>()
                    > 0.6
            })
            .map(|(p, _)| *p)
            .collect();
        let ahead =
            ((s.joints[toe] - s.joints[foot]) * Vec3::new(1.0, 0.0, 1.0)).normalize_or(Vec3::Z);
        let aside = Vec3::Y.cross(ahead) * if right { -1.0 } else { 1.0 };
        let floor = s.joints[foot] * Vec3::new(1.0, 0.0, 1.0) + Vec3::Y * s.ground;
        let local = |p: Vec3| {
            let d = p - floor;
            Vec3::new(d.dot(aside), d.y, d.dot(ahead))
        };
        let of: Vec<Vec3> = of.into_iter().map(local).collect();
        let low: Vec<&Vec3> = of.iter().filter(|p| p.y < 0.045).collect();
        let (back, front) = low
            .iter()
            .fold((f32::MAX, f32::MIN), |(a, b), p| (a.min(p.z), b.max(p.z)));
        let long = front - back + 0.004 + 0.016;
        let heel = back - 0.005;
        // As wide as this foot asks, and where it asks.
        let u_of = |z: f32| (z - heel) / long;
        let (mut left, mut wide) = (0.0f32, 0.09f32);
        for _ in 0..6 {
            let (a, b) = low.iter().fold((0.0f32, 0.0f32), |(a, b), p| {
                let u = u_of(p.z);
                if !(0.08..0.93).contains(&u) {
                    return (a, b);
                }
                (
                    a.max((p.x - left + 0.004) / half(u, true).max(0.05)),
                    b.max((left - p.x + 0.004) / half(u, false).max(0.05)),
                )
            });
            left += (a - b) * 0.18;
            wide = a.max(b);
        }
        let high = |u: f32| {
            of.iter()
                .filter(|p| (u_of(p.z) - u).abs() < 0.03 && (p.x - left).abs() < 0.03)
                .map(|p| p.y)
                .fold(0.0f32, f32::max)
        };
        let tops: Vec<f32> = (0..=20).map(|k| high(k as f32 / 20.0)).collect();
        // The line of its top, from the heel over the instep to the toe: over the foot, and never less than a shoe has.
        let collar =
            |u: f32| 0.070 + 0.012 * lisse(0.10, 0.0, u) + 0.020 * lisse(0.24, 0.42, u) + last.high;
        let crown = |u: f32| {
            if u < 0.40 {
                return collar(u);
            }
            let t = u * 20.0;
            let k = (t as usize).min(19);
            let f = tops[k] + (tops[k + 1] - tops[k]) * (t - k as f32);
            let shoe = read(
                &[
                    (0.40, 0.088),
                    (0.55, 0.069),
                    (0.70, 0.050),
                    (0.85, 0.039),
                    (1.0, 0.035),
                ],
                u,
            );
            let over = shoe.max((f + 0.005) * lisse(1.02, 0.86, u));
            over + (collar(0.40) - over) * lisse(0.50, 0.40, u)
        };
        let mut m = Maker {
            out: Shoes::default(),
            at: floor,
            ahead,
            aside,
            right,
            ball: local(s.joints[toe]).z,
            foot: foot as u8,
            toe: toe as u8,
        };
        let around = |i: usize| i as f32 / AROUND as f32 * std::f32::consts::TAU;
        // (Seen from above, from the heel along the outer side to the toe, and back.)
        let plan = |i: usize, more: f32| -> Vec2 {
            let a = around(i);
            let u = 0.5 - 0.5 * a.cos();
            let outer = a.sin() >= 0.0;
            let w = half(u, outer) * wide + more * a.sin().abs().clamp(0.2, 1.0);
            Vec2::new(
                left + if outer { w } else { -w },
                heel + u * long + more * -a.cos(),
            )
        };
        let outline: Vec<Vec2> = (0..AROUND).map(|i| plan(i, 0.0)).collect();
        let edge = |p: Vec2| {
            (0..AROUND)
                .map(|i| {
                    let (a, b) = (outline[i], outline[(i + 1) % AROUND]);
                    let e = b - a;
                    p.distance(
                        a + e * ((p - a).dot(e) / e.length_squared().max(1e-12)).clamp(0.0, 1.0),
                    )
                })
                .fold(f32::MAX, f32::min)
        };
        // (Its sides go up straight: what is before the ankle runs to the front of the opening, all the rest of it to its sides.)
        let open = |i: usize| -> Vec2 {
            let a = around(i);
            let b = {
                let (t, s) = if a > std::f32::consts::PI {
                    (std::f32::consts::TAU - a, -1.0)
                } else {
                    (a, 1.0)
                };
                let t = t.to_degrees();
                (if t < 76.0 {
                    t * 136.0 / 76.0
                } else {
                    136.0 + (t - 76.0) * 44.0 / 104.0
                })
                .to_radians()
                    * s
            };
            let u = 0.034 + (0.415 - 0.034) * (0.5 - 0.5 * b.cos());
            let most = half(u, b >= 0.0) * wide - 0.0125;
            Vec2::new(
                left + (0.345 * wide * b.sin().abs() * (1.0 - 0.25 * lisse(0.25, 0.42, u)))
                    .min(most)
                    * if b >= 0.0 { 1.0 } else { -1.0 },
                heel + u * long,
            )
        };
        let step = |x: f32, at: f32| lisse(at - 0.0016, at + 0.0016, x);

        // The upper, from the sole to the opening.
        let lip = 0.006;
        let mut rings: Vec<Vec<u32>> = Vec::new();
        let mut far = vec![0.0f32; AROUND];
        let mut before: Vec<Vec3> = Vec::new();
        for k in 0..=UP {
            let t = k as f32 / UP as f32;
            let a = 0.45 * t * t + 0.55 * (1.0 - (t * std::f32::consts::FRAC_PI_2).cos());
            let mut ring = Vec::new();
            let mut now = Vec::new();
            for i in 0..AROUND {
                let p = outline[i].lerp(open(i), a);
                let u = u_of(p.y);
                let d = edge(p);
                let h = half(u.clamp(0.02, 0.98), p.x > left) * wide;
                let r = (0.013 + (0.86 * h - 0.013).max(0.0) * lisse(0.36, 0.60, u)).min(
                    0.013 + 0.021 * lisse(0.0, 0.25, 1.0 - u) + 0.02 * lisse(0.25, 0.4, 1.0 - u),
                );
                let bulge = (1.0 - (1.0 - (d / r).min(1.0)).powi(2)).max(0.0).sqrt();
                // (Its walls rise before they lean: near the sole the surface goes straight up.)
                let mut q = Vec3::new(p.x, lip + (crown(u) - lip) * bulge, p.y);
                // What is laid over it: the cap, the counter, the flaps of the laces. Each is a thickness of leather, by a step.
                let x = (p.x - left).abs() / wide;
                let cap = step(
                    (p.y - heel) / long * 0.27 - 0.27 * (0.775 + 0.35 * x * x),
                    0.0,
                );
                let counter = step(0.27 * (0.20 - 0.10 * (q.y / 0.07).min(1.2)) - 0.27 * u, 0.0);
                let flap = step(
                    0.0225 - (p.x - left).abs() + 0.10 * (u - 0.62).max(0.0),
                    0.0,
                ) * step(
                    0.27 * (0.665 - u) - 1.2 * (p.x - left).abs().powi(2) / 0.0225,
                    0.0,
                ) * lisse(0.30, 0.36, u);
                let gap = step(0.0072 - (p.x - left).abs(), 0.0)
                    * step(0.27 * (0.635 - u), 0.0)
                    * lisse(0.36, 0.40, u);
                let laid = cap.max(counter).max(flap) * 0.0013 - 0.0030 * gap;
                q.y += laid;
                now.push(q);
                if let Some(b) = before.get(i) {
                    far[i] += b.distance(q);
                }
                ring.push(m.point(
                    q,
                    Vec2::new(i as f32 / AROUND as f32 * long * 2.3, far[i]),
                    if counter > 0.5 || flap > 0.5 && gap < 0.5 {
                        Part::Trim
                    } else {
                        Part::Upper
                    },
                ));
            }
            before = now;
            rings.push(ring);
        }
        // Its edge is turned in, over a padding, and goes down inside.
        for (k, (w, y)) in [
            (0.0012, 0.0016),
            (0.0035, 0.0020),
            (0.0060, 0.0002),
            (0.0070, -0.0040),
            (0.0072, -0.016),
            (0.0072, -0.034),
            // (And it has a bottom: a heel that rises shows the inside of a shoe.)
            (0.0100, -0.050),
            (0.5, -0.052),
            (1.0, -0.052),
        ]
        .into_iter()
        .enumerate()
        {
            let c = Vec2::new(left * 0.6, heel + 0.2225 * long);
            let ring = (0..AROUND)
                .map(|i| {
                    let b = before[i];
                    let p = Vec2::new(b.x, b.z);
                    let p = if w < 0.1 {
                        p + (c - p).normalize_or_zero() * w
                    } else {
                        p.lerp(c, w)
                    };
                    m.point(
                        Vec3::new(
                            p.x,
                            (b.y + y).max(if y < -0.03 { 0.012 } else { f32::MIN }),
                            p.y,
                        ),
                        Vec2::new(i as f32 / AROUND as f32 * long, far[i] + 0.004 * k as f32),
                        if k > 2 { Part::Lining } else { Part::Trim },
                    )
                })
                .collect();
            rings.push(ring);
        }
        m.skirt(&rings);

        // The sole: its wall comes out a little, stands a little over the upper, and curves under; the toe is lifted.
        let toe_up = |u: f32| 0.010 * lisse(0.76, 1.0, u).powi(2) + 0.003 * lisse(0.10, 0.0, u);
        let notch = |u: f32| {
            if last.heeled {
                0.009 * lisse(0.27, 0.285, u) * lisse(0.50, 0.38, u)
            } else {
                0.0
            }
        };
        let deep = last.sole;
        let mut rings: Vec<Vec<u32>> = Vec::new();
        let wall: &[(f32, f32)] = &[
            (0.0004, 0.0090),
            (0.0022, 0.0098),
            (0.0040, 0.0088),
            (0.0046, 0.0060),
            (0.0046, 0.0050),
            (0.0036, 0.0042),
            (0.0036, 0.0034),
            (0.0047, 0.0026),
            (0.0049, -0.25),
            (0.0049, -0.62),
            (0.0042, -0.90),
            (0.0022, -0.985),
            (-0.004, -1.0),
            (-0.016, -1.0),
        ];
        for (k, (more, y)) in wall.iter().enumerate() {
            let ring = (0..AROUND)
                .map(|i| {
                    let p = plan(i, *more);
                    let u = u_of(p.y).clamp(0.0, 1.0);
                    let y = if *y > 0.0 {
                        *y
                    } else {
                        y * deep + (toe_up(u) + notch(u)) * (-y).powi(2)
                    };
                    m.point(
                        Vec3::new(p.x, y, p.y),
                        Vec2::new(i as f32 / AROUND as f32 * long * 2.3, 0.0022 * k as f32),
                        Part::Sole,
                    )
                })
                .collect();
            rings.push(ring);
        }
        rings.reverse();
        m.skirt(&rings);
        // (Under it, no one looks: the middle is filled.)
        let first = rings[0].clone();
        for i in 0..AROUND / 2 {
            let (a, b, c, d) = (
                first[i],
                first[i + 1],
                first[(AROUND - i) % AROUND],
                first[AROUND - i - 1],
            );
            if i > 0 {
                m.face([a, b, c]);
            }
            // At the last strip b and d meet: a triangle with that
            // repeated endpoint is not a face of the cap.
            if b != d {
                m.face([b, d, c]);
            }
        }

        // The laces: bars from a flap to the other, over the tongue, and a knot.
        let over = |x: f32, u: f32| -> Vec3 {
            let z = heel + u * long;
            let p = Vec2::new(left + x, z);
            let d = edge(p);
            let h = half(u, x > 0.0) * wide;
            let r = 0.013 + (0.86 * h - 0.013).max(0.0) * lisse(0.36, 0.60, u);
            Vec3::new(
                p.x,
                lip + (crown(u) - lip) * (1.0 - (1.0 - (d / r).min(1.0)).powi(2)).max(0.0).sqrt(),
                z,
            )
        };
        for k in 0..6 {
            let u = 0.620 - 0.040 * k as f32;
            let w = 0.0150;
            let line: Vec<Vec3> = (0..=10)
                .map(|i| {
                    let t = i as f32 / 5.0 - 1.0;
                    over(w * t, u + 0.004 * t)
                        + Vec3::Y * (0.0036 * (1.0 - t.powi(6)) - 0.0012 * t.powi(6))
                })
                .collect();
            m.cord(&line, &[Vec3::Y; 11], 0.0062);
        }
        let knot = over(0.0, 0.405) + Vec3::new(0.0, 0.0055, 0.0);
        for (sx, reach, drop, lobe) in [
            (1.0f32, 0.034, 0.018, true),
            (-1.0, 0.036, 0.016, true),
            (1.0, 0.045, 0.030, false),
            (-1.0, 0.042, 0.032, false),
        ] {
            let n = 14;
            let line: Vec<Vec3> = (0..=n)
                .map(|i| {
                    let t = i as f32 / n as f32;
                    let (a, b) = if lobe {
                        let a = t * std::f32::consts::TAU;
                        ((1.0 - a.cos()) * 0.5, a.sin() * 0.010)
                    } else {
                        (t, 0.012 * t)
                    };
                    let p = knot
                        + Vec3::new(
                            sx * reach * a,
                            0.0045 * (std::f32::consts::PI * a).sin() - drop * a * a,
                            b + if lobe { 0.004 } else { 0.010 * t },
                        );
                    let on = over(
                        (p.x - left).clamp(-0.036, 0.036),
                        u_of(p.z).clamp(0.36, 0.7),
                    );
                    Vec3::new(p.x, p.y.max(on.y + 0.0032), p.z)
                })
                .collect();
            m.cord(&line, &vec![Vec3::Y; n + 1], 0.0052);
        }
        // The solid it makes: the sole, and the upper closed over the foot.
        let (mut p, mut t): (Vec<Vec3>, Vec<[u32; 3]>) = (Vec::new(), Vec::new());
        let mut follows = Vec::new();
        const RINGS: usize = 9;
        for k in 0..=RINGS {
            for i in 0..AROUND {
                let q = if k == 0 {
                    let q = plan(i, 0.005);
                    Vec3::new(q.x, -deep, q.y)
                } else if k == 1 {
                    let q = plan(i, 0.005);
                    Vec3::new(q.x, 0.010, q.y)
                } else {
                    before_at(&m.out, &m, (k - 1) * UP / (RINGS - 1), i)
                };
                follows.push(m.follow(q));
                p.push(m.world(q));
            }
        }
        let n = AROUND as u32;
        for k in 0..RINGS as u32 {
            for i in 0..n {
                let j = (i + 1) % n;
                t.push([k * n + i, k * n + n + i, k * n + j]);
                t.push([k * n + j, k * n + n + i, k * n + n + j]);
            }
        }
        for (row, up) in [(0u32, false), (RINGS as u32, true)] {
            let c = p.len() as u32;
            let mid = (0..n).map(|i| p[(row * n + i) as usize]).sum::<Vec3>() / n as f32;
            p.push(mid);
            follows.push(m.follow(Vec3::ZERO));
            for i in 0..n {
                let (a, b) = (row * n + i, row * n + (i + 1) % n);
                t.push(if up { [b, a, c] } else { [a, b, c] });
            }
        }
        if right {
            for t in &mut t {
                t.swap(1, 2);
            }
        }
        let base = all.places.len() as u32;
        all.places.extend(m.out.places);
        all.uv.extend(m.out.uv);
        all.parts.extend(m.out.parts);
        all.follows.extend(m.out.follows);
        all.triangles
            .extend(m.out.triangles.iter().map(|t| t.map(|i| i + base)));
        let base = all.solid.0.len() as u32;
        all.solid.0.extend(p);
        all.solid.1.extend(t.iter().map(|t| t.map(|i| i + base)));
        all.solid_follows.extend(follows);
    }
    all.normals = crate::body::normals(&all.places, &all.triangles);
    all
}
/// A point of the upper, in the frame of its foot.
fn before_at(o: &Shoes, m: &Maker, k: usize, i: usize) -> Vec3 {
    let d = o.places[k * AROUND + i] - m.at;
    Vec3::new(d.dot(m.aside), d.y, d.dot(m.ahead))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::genes::Genes;
    use crate::model::{Model, Part as Of};

    #[test]
    fn a_shoe_holds_its_foot_and_is_closed() {
        let m = Model::shipped();
        let t: Vec<[u32; 3]> = m
            .quads
            .iter()
            .filter(|q| matches!(q.part, Of::Face | Of::Scalp))
            .flat_map(|q| [[q.at[0], q.at[1], q.at[2]], [q.at[0], q.at[2], q.at[3]]])
            .collect();
        let top = m.neutral.iter().map(|p| p.y).fold(f32::MIN, f32::max);
        for (seed, sex) in [(3, 1.0), (4, -1.0)] {
            let s = Stand::new(
                crate::body::Posed::new(&Genes::drawn(seed, sex, 30.0, 0.3), top),
                &m.neutral,
                &m.neutral,
                &t,
                crate::neck::JOINTS,
            );
            for last in [TRAINER, BOOT] {
                let h = shoes(&s, last);
                assert!(
                    h.triangles
                        .iter()
                        .flatten()
                        .all(|i| (*i as usize) < h.places.len())
                        && h.places.iter().all(|p| p.is_finite())
                );
                // Both actual render soles close with two proper triangles per
                // interior strip and one at each endpoint.
                assert!(
                    h.triangles
                        .iter()
                        .all(|t| t[0] != t[1] && t[1] != t[2] && t[2] != t[0])
                );
                // (A closed surface that faces out holds a volume: that of two shoes.)
                let volume: f32 = h
                    .solid
                    .1
                    .iter()
                    .map(|t| {
                        let [a, b, c] = t.map(|i| h.solid.0[i as usize]);
                        a.dot(b.cross(c)) / 6.0
                    })
                    .sum();
                assert!((0.002..0.008).contains(&volume), "{volume}");
                let low = h.places.iter().map(|p| p.y).fold(f32::MAX, f32::min);
                assert!((s.ground - low - last.sole).abs() < 0.004);
                let f = crate::drape::Field::new(
                    &[(&h.solid.0, &h.solid.1)],
                    0.006,
                    0.03,
                    Vec3::new(-0.3, s.ground - 0.06, -0.3),
                    Vec3::new(0.3, s.ground + 0.2, 0.3),
                );
                let toes: Vec<f32> = s
                    .places
                    .iter()
                    .filter(|p| p.y < s.ground + 0.05)
                    .map(|p| f.at(*p).0)
                    .collect();
                let out = toes.iter().filter(|d| **d > 0.0005).count();
                assert!(
                    out * 50 < toes.len(),
                    "{out} of {} points of the feet are out of the shoes",
                    toes.len()
                );
            }
        }
    }
}
