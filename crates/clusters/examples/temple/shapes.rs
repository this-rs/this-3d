//! Stones that somebody cut and time has worn: every surface is closed, and what wears it goes by the place alone, so that two sides of an edge meet.
pub type P = [f32; 3];

fn hash(x: i32, y: i32, z: i32) -> u32 {
    let mut h = (x as u32).wrapping_mul(0x8da6_b343)
        ^ (y as u32).wrapping_mul(0xd816_3841)
        ^ (z as u32).wrapping_mul(0xcb1a_b31f);
    h = (h ^ (h >> 13)).wrapping_mul(0x9e37_79b1);
    h ^ (h >> 16)
}
fn fade(t: f32) -> f32 {
    t * t * t * (t * (t * 6. - 15.) + 10.)
}
fn mix(a: f32, b: f32, t: f32) -> f32 {
    a + (b - a) * t
}
/// Slopes at the corners of a grid, and between them as smooth as can be (Perlin 2002): from about -1 to 1.
pub fn noise(p: P) -> f32 {
    let c = p.map(f32::floor);
    let f = [0, 1, 2].map(|k| p[k] - c[k]);
    let s = f.map(fade);
    let corner = |x: i32, y: i32, z: i32| {
        let h = hash(c[0] as i32 + x, c[1] as i32 + y, c[2] as i32 + z) & 15;
        let d = [f[0] - x as f32, f[1] - y as f32, f[2] - z as f32];
        let u = if h < 8 { d[0] } else { d[1] };
        let v = if h < 4 {
            d[1]
        } else if h == 12 || h == 14 {
            d[0]
        } else {
            d[2]
        };
        (if h & 1 == 0 { u } else { -u }) + (if h & 2 == 0 { v } else { -v })
    };
    let line = |y, z| mix(corner(0, y, z), corner(1, y, z), s[0]);
    let face = |z| mix(line(0, z), line(1, z), s[1]);
    mix(face(0), face(1), s[2])
}
/// Bumps of every size from the first down to the finest.
pub fn bumps(p: P, first: f32, finest: f32) -> f32 {
    let (mut sum, mut tall, mut wide) = (0., 0.5, first);
    let mut q = p;
    while wide > finest {
        sum += tall * noise(q.map(|x| x / wide));
        tall *= 0.5;
        wide *= 0.5;
        q = [q[1] + 5.3, q[2] - 1.7, q[0] + 2.9];
    }
    sum
}
pub fn smooth(a: f32, b: f32, x: f32) -> f32 {
    let t = ((x - a) / (b - a)).clamp(0., 1.);
    t * t * (3. - 2. * t)
}

#[derive(Default)]
pub struct Shape {
    pub places: Vec<P>,
    pub laid: Vec<[f32; 2]>,
    pub triangles: Vec<[u32; 3]>,
}
/// How time wears it: how far its edges are broken, and how deep.
#[derive(Clone, Copy)]
pub struct Worn {
    pub seed: f32,
    pub edges: f32,
    pub deep: f32,
}
/// A place on a stone, with the way out there, and whether it is on an edge (1) or in the midst of a side (0).
fn worn(p: P, n: P, edge: f32, own: Worn) -> P {
    let q = [
        p[0] + 13.7 * own.seed,
        p[1] - 7.9 * own.seed,
        p[2] + 3.1 * own.seed,
    ];
    let broad = bumps(q, 0.5, 0.06) * 0.010;
    // Where it broke: larger pieces from the edges, and flakes from the sides.
    let broken = bumps([q[2], q[0], q[1]], 0.22, 0.012);
    let edges = smooth(0.0, 0.34, broken + own.edges * edge - 0.12) * edge * own.deep;
    let flakes = smooth(0.26, 0.42, broken) * 0.008;
    let grooves = (0.5
        + 0.5 * (170. * (q[0] * 0.6 + q[1] + q[2] * 0.45) + 6. * noise(q.map(|x| x / 0.09))).sin())
        * 0.0006;
    let pits = smooth(0.30, 0.62, noise(q.map(|x| x / 0.016)))
        * smooth(-0.15, 0.35, noise(q.map(|x| x / 0.17)))
        * 0.0035;
    let fine = bumps(q, 0.024, 0.005) * 0.0022;
    let off = broad - edges - flakes - grooves - pits + fine;
    [0, 1, 2].map(|k| p[k] + n[k] * off)
}

impl Shape {
    fn grid(
        &mut self,
        across: usize,
        down: usize,
        at: impl Fn(usize, usize) -> (P, [f32; 2]),
        turned: bool,
    ) {
        let first = self.places.len() as u32;
        for j in 0..=down {
            for i in 0..=across {
                let (p, uv) = at(i, j);
                self.places.push(p);
                self.laid.push(uv);
            }
        }
        let row = across as u32 + 1;
        for j in 0..down as u32 {
            for i in 0..across as u32 {
                let a = first + j * row + i;
                let (b, c, d) = (a + 1, a + row, a + row + 1);
                if turned {
                    self.triangles.extend([[a, c, b], [b, c, d]]);
                } else {
                    self.triangles.extend([[a, b, c], [b, d, c]]);
                }
            }
        }
    }

    /// A block of so many metres, half of it each way, told every so many metres.
    pub fn block(half: P, step: f32, own: Worn) -> Self {
        let many = half.map(|h| (2. * h / step).round().max(8.) as usize);
        // More of them near the edges, where more happens.
        let along = |axis: usize, k: usize| {
            if k == 0 {
                return -half[axis];
            }
            if k == many[axis] {
                return half[axis];
            }
            let t = 2. * k as f32 / many[axis] as f32 - 1.;
            half[axis] * (t + 0.45 * (std::f32::consts::PI * t).sin() / std::f32::consts::PI)
        };
        let radius = 0.012_f32;
        let place = |p: P| -> P {
            let inner = [0, 1, 2].map(|k| p[k].clamp(radius - half[k], half[k] - radius));
            let out = [0, 1, 2].map(|k| p[k] - inner[k]);
            let long = out.iter().map(|x| x * x).sum::<f32>().sqrt().max(1e-9);
            let n = out.map(|x| x / long);
            let mut far: Vec<f32> = (0..3).map(|k| half[k] - p[k].abs()).collect();
            far.sort_by(f32::total_cmp);
            let edge = (-far[1] / 0.045).exp();
            worn([0, 1, 2].map(|k| inner[k] + n[k] * radius), n, edge, own)
        };
        let mut out = Self::default();
        for axis in 0..3 {
            let (u, v) = ((axis + 1) % 3, (axis + 2) % 3);
            for side in [false, true] {
                let at = |i: usize, j: usize| {
                    let mut p = [0.; 3];
                    p[axis] = if side { half[axis] } else { -half[axis] };
                    p[u] = along(u, i);
                    p[v] = along(v, j);
                    // Upright where it stands.
                    let uv = match axis {
                        0 => [p[2], -p[1]],
                        1 => [p[0], p[2]],
                        _ => [p[0], -p[1]],
                    };
                    let aside = own.seed * 0.37 + axis as f32 * 0.21 + if side { 0.11 } else { 0. };
                    (place(p), [uv[0] / 2. + aside, uv[1] / 2. + 1.7 * aside])
                };
                out.grid(many[u], many[v], at, !side);
            }
        }
        out
    }

    /// What a line from the axis out, up and back to it makes when it goes around: `line` tells how far out and how high, from below, and `flutes` hollows go
    /// around it. `top` says how high it is over a place, of 1.
    pub fn turned(
        line: &[[f32; 2]],
        around: usize,
        flutes: f32,
        step: f32,
        own: Worn,
        top: impl Fn(f32, f32) -> f32,
    ) -> Self {
        // The line in steps of its own length.
        let long =
            |a: [f32; 2], b: [f32; 2]| ((a[0] - b[0]).powi(2) + (a[1] - b[1]).powi(2)).sqrt();
        let whole = line.windows(2).map(|w| long(w[0], w[1])).sum::<f32>();
        let many = (whole / step).round() as usize;
        let mut told = Vec::new();
        for k in 0..=many {
            let mut left = whole * k as f32 / many as f32;
            let mut own = line[line.len() - 1];
            for w in line.windows(2) {
                let l = long(w[0], w[1]);
                if left <= l {
                    let t = left / l;
                    own = [mix(w[0][0], w[1][0], t), mix(w[0][1], w[1][1], t)];
                    break;
                }
                left -= l;
            }
            told.push(own);
        }
        told[0][0] = 0.;
        told[many][0] = 0.;
        let widest = line.iter().fold(0_f32, |m, p| m.max(p[0]));
        let high = line.iter().fold(0_f32, |m, p| m.max(p[1]));
        let at = |i: usize, j: usize| {
            let turn = std::f32::consts::TAU * (i % around) as f32 / around as f32;
            let [r, y] = told[j];
            let (a, b) = (told[j.saturating_sub(1)], told[(j + 1).min(many)]);
            let (dr, dy) = (b[0] - a[0], b[1] - a[1]);
            let l = (dr * dr + dy * dy).sqrt().max(1e-9);
            let (c, s) = (turn.cos(), turn.sin());
            let mut n = [dy / l * c, -dr / l, dy / l * s];
            if r == 0. {
                n = [0., n[1].signum(), 0.];
            }
            let (mut out, mut edge) = (r, 0.);
            if flutes > 0. {
                let f = (turn / std::f32::consts::TAU * flutes).fract() * 2. - 1.;
                let rim = smooth(0.55, 1., r / widest);
                out -= widest * 0.055 * (1. - f * f) * rim;
                edge = (-(1. - f.abs()) / 0.10).exp() * rim;
            }
            // Where it goes over from its side to its ends.
            let rim = (-(widest - r).abs() / 0.03).exp() * (-(y.min(high - y)) / 0.03).exp();
            edge = edge.max(rim);
            let (x, z) = (out * c, out * s);
            let lift = top(x, z);
            let p = worn([x, y * lift, z], n, edge, own);
            let uv = if n[1].abs() > 0.8 {
                [x / 2., z / 2.]
            } else {
                [
                    i as f32 / around as f32
                        * (std::f32::consts::TAU * widest / 2.).round().max(1.),
                    -y / 2.,
                ]
            };
            (p, [uv[0] + 0.31 * own.seed, uv[1] + 0.17 * own.seed])
        };
        let mut out = Self::default();
        out.grid(around, many, at, true);
        // On the axis there is one place, and no triangles without a width.
        let places = &out.places;
        out.triangles.retain(|t| {
            let [a, b, c] = t.map(|v| places[v as usize]);
            a != b && b != c && c != a
        });
        out
    }

    /// A stone that nobody cut, of about a metre.
    pub fn boulder(n: usize, seed: f32) -> Self {
        let mut out = Self::default();
        let line: Vec<f32> = (0..=n)
            .map(|k| {
                if k == 0 {
                    -1.
                } else if k == n {
                    1.
                } else {
                    ((2. * k as f32 / n as f32 - 1.) * std::f32::consts::FRAC_PI_4).tan()
                }
            })
            .collect();
        let long = [1., 0.72 + 0.12 * noise([seed, 0.3, 0.1]), 0.86];
        let sides: Vec<(P, f32)> = (0..13)
            .map(|k| {
                let a = [seed + 1.7 * k as f32, 3.1 * k as f32 + 0.21, 0.53];
                let n = [
                    noise(a),
                    noise([a[1], a[0], 7.3]),
                    noise([a[2], a[1], a[0] + 0.4]),
                ];
                let l = n.iter().map(|x| x * x).sum::<f32>().sqrt().max(1e-3);
                (
                    n.map(|x| x / l),
                    0.78 + 0.16 * noise([k as f32 * 2.3, seed, 1.9]),
                )
            })
            .collect();
        let place = |q: P| -> P {
            let mut parts = q.map(|c| c * c);
            parts.sort_by(f32::total_cmp);
            let l = (parts[0] + parts[1] + parts[2]).sqrt();
            let d = q.map(|c| c / l);
            let r = sides.iter().fold(1.15_f32, |r, (n, far)| {
                let t = n[0] * d[0] + n[1] * d[1] + n[2] * d[2];
                if t > 0.05 { r.min(far / t) } else { r }
            });
            let s = [d[0] + seed, d[1], d[2] - seed];
            let r = 0.5 * (r * (1. + 0.10 * bumps(s, 0.9, 0.1)) + 0.05 * bumps(s, 0.12, 0.008));
            [0, 1, 2].map(|k| d[k] * r * long[k])
        };
        for axis in 0..3 {
            let (u, v) = ((axis + 1) % 3, (axis + 2) % 3);
            for side in [false, true] {
                let at = |i: usize, j: usize| {
                    let mut q = [0.; 3];
                    q[axis] = if side { 1. } else { -1. };
                    q[u] = line[i];
                    q[v] = line[j];
                    let p = place(q);
                    (
                        p,
                        [
                            p[u] / 2. + 0.13 * axis as f32 + 0.37 * seed,
                            p[v] / 2. + 0.29 * seed,
                        ],
                    )
                };
                out.grid(n, n, at, !side);
            }
        }
        out
    }

    /// Ground, so many metres on each side.
    pub fn ground(wide: f32, many: usize, picture: f32, high: impl Fn(f32, f32) -> f32) -> Self {
        let mut out = Self::default();
        out.grid(
            many,
            many,
            |i, j| {
                let [x, z] = [i, j].map(|k| wide * (k as f32 / many as f32 - 0.5));
                ([x, high(x, z), z], [x / picture, z / picture])
            },
            true,
        );
        out
    }
}
