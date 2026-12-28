//! What furnishes halls: hooped barrels, crates of boards, braziers, banners. (The tombs are of stone: the
//! mason builds them with the walls.) Each model has its foot at y = 0.

use crate::noise::blur;
use crate::shapes::{self, Form, Mesh, tube};
use glam::{Quat, Vec3};
use std::f32::consts::TAU;

/// Pours a form into a mesh, turned then moved.
fn pour(m: &mut Mesh, f: &Form, turning: Quat, d: Vec3) {
    let base = m.count();
    for (i, (p, n)) in f.p.iter().zip(&f.n).enumerate() {
        m.vertex(
            turning * *p + d,
            turning * *n,
            f.c.get(i).copied().unwrap_or(Vec3::ONE),
            0.0,
        );
    }
    m.indices.extend(f.f.iter().flatten().map(|i| i + base));
}

/// A board seen from the front (its back and its edges are not seen): its grain, its worn edges that go down.
fn board(l: f32, h: f32, e: f32, tone: Vec3, rank: f32) -> Form {
    let (n, m) = ((l / 0.1).ceil() as u32 + 2, 7u32);
    let side = |k: u32, n: u32, long: f32| {
        let b = 0.006 / long;
        match k {
            0 => 0.0,
            1 => b,
            k if k == n - 1 => 1.0 - b,
            k if k == n => 1.0,
            k => b + (1.0 - 2.0 * b) * (k - 1) as f32 / (n - 2) as f32,
        }
    };
    let mut f = Form::default();
    for j in 0..=m {
        for i in 0..=n {
            let (u, v) = (side(i, n, l), side(j, m, h));
            let border = i == 0 || j == 0 || i == n || j == m;
            let (x, y) = ((u - 0.5) * l, (v - 0.5) * h);
            let grain = blur(Vec3::new(x * 2.6, y * 70.0, rank * 1.7));
            f.p.push(Vec3::new(
                x,
                y,
                if border {
                    -e * 0.5
                } else {
                    e * 0.5 + 0.002 * grain
                },
            ));
            f.n.push(Vec3::Z);
            f.c.push(
                tone * (1.0 + 0.22 * grain + 0.2 * blur(Vec3::new(x * 3.0, y * 5.0, rank * 3.0)))
                    * if border {
                        0.4
                    } else if i == 1 || j == 1 || i == n - 1 || j == m - 1 {
                        0.72
                    } else {
                        1.0
                    },
            );
        }
    }
    for j in 0..m {
        for i in 0..n {
            let k = j * (n + 1) + i;
            f.f.extend([[k, k + 1, k + n + 2], [k, k + n + 2, k + n + 1]]);
        }
    }
    f.smooth()
}

/// A barrel of ninety-two centimetres: its bulging staves, their joints, its sunk heads, its four hoops.
pub fn barrel(seed: u32) -> [Mesh; 2] {
    const STAVES: u32 = 18;
    let (mut wood, mut iron) = (Mesh::default(), Mesh::default());
    let (r, h) = (0.33f32, 0.92f32);
    let bulge = |t: f32| r * (1.0 - 0.17 * (2.0 * t - 1.0).powi(2));
    let g = seed as f32 * 7.3;
    for k in 0..STAVES {
        let tone = 0.82
            + 0.3 * blur(Vec3::new(k as f32 * 3.7, g, 1.0)).abs()
            + 0.12 * blur(Vec3::new(k as f32 * 9.1, g, 5.0));
        let since = wood.mark();
        let (wide, tall) = (5u32, 22u32);
        for j in 0..=tall {
            for i in 0..=wide {
                let (u, t) = (i as f32 / wide as f32, j as f32 / tall as f32);
                let a = (k as f32 + u) / STAVES as f32 * TAU;
                let border = (u.min(1.0 - u) * wide as f32).min(1.0);
                let grain = blur(Vec3::new(a * 22.0, t * 2.3 + k as f32, g));
                let q = bulge(t) - 0.007 * (1.0 - border) + 0.0015 * grain;
                let dirty = 1.0
                    - 0.45 * (1.0 - (t / 0.12).min(1.0))
                    - 0.2 * (1.0 - ((1.0 - t) / 0.08).min(1.0));
                wood.vertex(
                    Vec3::new(a.cos() * q, t * h, a.sin() * q),
                    Vec3::Y,
                    Vec3::splat(tone * (0.45 + 0.55 * border) * (0.86 + 0.28 * grain) * dirty),
                    0.0,
                );
            }
        }
        let w = wide + 1;
        for j in 0..tall {
            for i in 0..wide {
                let a = since.0 + j * w + i;
                wood.indices
                    .extend([a, a + w, a + w + 1, a, a + w + 1, a + 1]);
            }
        }
        wood.smooth(since);
    }
    // The chime: the top of the staves, then the head, six boards a little lower.
    for (y, way) in [(h, 1.0f32), (0.0, -1.0)] {
        let (outward, inside) = (bulge(0.0), bulge(0.0) - 0.022);
        let b = wood.count();
        for k in 0..=36 {
            let (s, c) = (k as f32 / 36.0 * TAU).sin_cos();
            for (q, y, n) in [
                (outward, y, Vec3::Y * way),
                (inside, y, Vec3::Y * way),
                (inside, y, Vec3::new(-c, 0.0, -s)),
                (inside, y - 0.035 * way, Vec3::new(-c, 0.0, -s)),
            ] {
                wood.vertex(Vec3::new(c * q, y, s * q), n, Vec3::splat(0.62), 0.0);
            }
        }
        for k in 0..36u32 {
            let a = b + k * 4;
            for i in [0, 2] {
                let t = [a + i, a + i + 1, a + i + 5, a + i, a + i + 5, a + i + 4];
                if way > 0.0 {
                    wood.indices.extend([t[0], t[1], t[2], t[3], t[4], t[5]]);
                } else {
                    wood.indices.extend([t[0], t[2], t[1], t[3], t[5], t[4]]);
                }
            }
        }
        if way < 0.0 {
            continue;
        }
        for k in 0..6 {
            let (x0, x1) = (
                -inside + 2.0 * inside * k as f32 / 6.0,
                -inside + 2.0 * inside * (k + 1) as f32 / 6.0,
            );
            let tone = 0.75 + 0.3 * blur(Vec3::new(k as f32 * 5.1, g, 9.0)).abs();
            let b = wood.count();
            for i in 0..=4u32 {
                for j in 0..=12u32 {
                    let x = x0 + (x1 - x0) * i as f32 / 4.0;
                    let z = (inside * inside - x * x).max(0.0).sqrt() * (j as f32 / 6.0 - 1.0);
                    let border = (i.min(4 - i)) as f32;
                    wood.vertex(
                        Vec3::new(x, y - 0.034 - 0.004 * (1.0 - border.min(1.0)), z),
                        Vec3::Y,
                        Vec3::splat(
                            tone * (0.5 + 0.5 * border.min(1.0))
                                * (0.85 + 0.25 * blur(Vec3::new(x * 60.0, z * 4.0, g))),
                        ),
                        0.0,
                    );
                }
            }
            for i in 0..4u32 {
                for j in 0..12u32 {
                    let a = b + i * 13 + j;
                    wood.indices.extend([a, a + 1, a + 14, a, a + 14, a + 13]);
                }
            }
        }
    }
    for (t, l) in [(0.055, 0.045), (0.27, 0.035), (0.73, 0.035), (0.945, 0.045)] {
        let (y0, y1) = (t * h - l / 2.0, t * h + l / 2.0);
        let (a, b) = (bulge(y0 / h), bulge(y1 / h));
        pour(
            &mut iron,
            &shapes::lathe(
                &[
                    [a - 0.004, y0],
                    [a + 0.004, y0],
                    [a + 0.0045, y0 + 0.002],
                    [b + 0.0045, y1 - 0.002],
                    [b + 0.004, y1],
                    [b - 0.004, y1],
                ],
                40,
            ),
            Quat::IDENTITY,
            Vec3::ZERO,
        );
    }
    [wood, iron]
}

/// A crate of a metre a side (it is put at its size): boards, a frame that holds them, nails.
pub fn crate_(seed: u32) -> [Mesh; 2] {
    let (mut wood, mut iron) = (Mesh::default(), Mesh::default());
    let g = seed as f32 * 11.0;
    let c = Vec3::Y * 0.5;
    let faces = [
        Quat::IDENTITY,
        Quat::from_rotation_y(TAU / 4.0),
        Quat::from_rotation_y(TAU / 2.0),
        Quat::from_rotation_y(-TAU / 4.0),
        Quat::from_rotation_x(-TAU / 4.0),
    ];
    for (k, q) in faces.into_iter().enumerate() {
        for i in 0..5 {
            let tone =
                Vec3::ONE * (0.8 + 0.32 * blur(Vec3::new(i as f32 * 3.3, k as f32 * 7.7, g)).abs());
            pour(
                &mut wood,
                &board(0.95, 0.184, 0.024, tone, g + (k * 5 + i) as f32),
                q,
                c + q * Vec3::new(
                    0.0,
                    (i as f32 - 2.0) * 0.19,
                    0.455 + 0.004 * blur(Vec3::new(i as f32, k as f32, g)),
                ),
            );
        }
        let mut batten = |p: Vec3, long: f32, turning: f32, r: f32| {
            pour(
                &mut wood,
                &board(
                    long,
                    0.11,
                    0.03,
                    Vec3::splat(0.95 + 0.2 * blur(Vec3::new(r, g, 3.0))),
                    g + r,
                ),
                q * Quat::from_rotation_z(turning),
                c + q * p,
            )
        };
        let r = (k * 9) as f32;
        for s in [-1.0f32, 1.0] {
            batten(
                Vec3::new(s * 0.445, 0.0, 0.483),
                1.0,
                TAU / 4.0,
                r + 40.0 + s,
            );
            batten(Vec3::new(0.0, s * 0.445, 0.482), 0.78, 0.0, r + 44.0 + s);
        }
        if k < 4 {
            batten(
                Vec3::new(0.0, 0.0, 0.48),
                1.05,
                if (k + seed as usize).is_multiple_of(2) {
                    TAU / 8.0
                } else {
                    -TAU / 8.0
                },
                r + 48.0,
            );
        }
        for (x, y) in [
            (-0.445f32, -0.42f32),
            (-0.445, 0.42),
            (0.445, -0.42),
            (0.445, 0.42),
            (-0.445, 0.0),
            (0.445, 0.0),
        ] {
            let f = shapes::sphere(7, 4).scaled(Vec3::new(0.011, 0.011, 0.005));
            pour(&mut iron, &f, q, c + q * Vec3::new(x, y, 0.4985));
        }
    }
    [wood, iron]
}

/// A brazier of ninety centimetres: its iron bowl on three wrought feet, its embers.
pub fn brazier() -> [Mesh; 2] {
    let (mut iron, mut embers) = (Mesh::default(), Mesh::default());
    let rust = |p: Vec3| {
        Vec3::splat(0.8 + 0.4 * blur(p * 9.0)).lerp(
            Vec3::new(1.5, 0.95, 0.7),
            (blur(p * 5.0 + Vec3::splat(3.0)) * 0.8).clamp(0.0, 0.6),
        )
    };
    let tinted = |mut f: Form| {
        f.c = f.p.iter().map(|p| rust(*p)).collect();
        f
    };
    pour(
        &mut iron,
        &tinted(shapes::lathe(
            &[
                [0.0, 0.6],
                [0.1, 0.605],
                [0.19, 0.65],
                [0.25, 0.73],
                [0.275, 0.84],
                [0.29, 0.845],
                [0.29, 0.875],
                [0.268, 0.875],
                [0.262, 0.85],
                [0.235, 0.75],
                [0.17, 0.68],
                [0.0, 0.66],
            ],
            36,
        )),
        Quat::IDENTITY,
        Vec3::ZERO,
    );
    for k in 0..3 {
        let (s, c) = (k as f32 / 3.0 * TAU + 0.4).sin_cos();
        let q = |r: f32, y: f32| (Vec3::new(c * r, y, s * r), 0.014);
        tube(
            &mut iron,
            &[
                (Vec3::new(c * 0.283, 0.86, s * 0.283), 0.002),
                q(0.295, 0.86),
                q(0.285, 0.72),
                q(0.21, 0.52),
                q(0.17, 0.32),
                q(0.2, 0.14),
                q(0.27, 0.03),
                q(0.3, 0.008),
                (Vec3::new(c * 0.33, 0.012, s * 0.33), 0.003),
            ],
            7,
            &|t, _| 0.8 + 0.2 * t,
        );
    }
    let ring = shapes::torus(0.185, 0.009, 7, 30).rotated(Quat::from_rotation_x(TAU / 4.0));
    pour(&mut iron, &tinted(ring), Quat::IDENTITY, Vec3::Y * 0.36);
    for k in 0..26 {
        let a = k as f32 * 2.399;
        let r = 0.19 * ((k as f32 + 0.5) / 26.0).sqrt();
        let (d, f) = shapes::icosphere(1);
        let b = embers.count();
        let c = Vec3::new(
            a.cos() * r,
            0.8 - 0.5 * r * r + 0.02 * blur(Vec3::splat(k as f32)),
            a.sin() * r,
        );
        let warm =
            0.25 + 0.75 * (0.5 + 0.5 * blur(Vec3::new(k as f32 * 1.7, 2.0, 5.0))) * (1.0 - r / 0.3);
        for v in &d {
            let q = *v
                * Vec3::new(0.05, 0.035, 0.05)
                * (1.0 + 0.4 * blur(*v * 2.0 + Vec3::splat(k as f32 * 3.0)));
            embers.vertex(
                c + q,
                *v,
                Vec3::splat(warm * (0.35 + 0.65 * (0.5 - 0.5 * v.y))),
                0.0,
            );
        }
        embers.indices.extend(f.iter().flatten().map(|i| i + b));
    }
    [iron, embers]
}

/// The radius of a chandelier and how many candles it carries.
pub const CHANDELIER: (f32, u32) = (0.82, 10);
/// A chandelier of iron hung by four chains from a point `high` metres above its ring (at y = 0): its iron, its wax.
pub fn chandelier(high: f32) -> [Mesh; 2] {
    let (mut iron, mut wax) = (Mesh::default(), Mesh::default());
    let (r, n) = CHANDELIER;
    let flat_way = Quat::from_rotation_x(TAU / 4.0);
    // The ring, an upright flat bar between two rods; four arms to the ring in the middle.
    pour(
        &mut iron,
        &shapes::lathe(
            &[
                [r - 0.006, -0.05],
                [r + 0.006, -0.05],
                [r + 0.006, 0.05],
                [r - 0.006, 0.05],
                [r - 0.006, -0.05],
            ],
            48,
        ),
        Quat::IDENTITY,
        Vec3::ZERO,
    );
    for y in [-0.05f32, 0.05] {
        pour(
            &mut iron,
            &shapes::torus(r, 0.011, 6, 48).rotated(flat_way),
            Quat::IDENTITY,
            Vec3::Y * y,
        );
    }
    pour(
        &mut iron,
        &shapes::torus(0.12, 0.013, 6, 20).rotated(flat_way),
        Quat::IDENTITY,
        Vec3::ZERO,
    );
    let rod = |m: &mut Mesh, a: Vec3, b: Vec3, e: f32| {
        tube(m, &[(a, 0.001), (a, e), (b, e), (b, 0.001)], 6, &|_, _| 1.0)
    };
    for k in 0..4 {
        let (s, c) = ((k as f32 + 0.5) / 4.0 * TAU).sin_cos();
        let d = Vec3::new(c, 0.0, s);
        rod(&mut iron, d * 0.12, d * r, 0.012);
        // A chain: links, every other one edgeways.
        let (a, b) = (d * r + Vec3::Y * 0.05, Vec3::Y * high);
        let (l, toward) = ((b - a).length(), (b - a).normalize());
        let how_many = (l / 0.085).round() as u32;
        let upright = Quat::from_rotation_arc(Vec3::Y, toward);
        for i in 0..how_many {
            let m = shapes::torus(0.026, 0.006, 4, 8).scaled(Vec3::new(1.0, 1.95, 1.0));
            pour(
                &mut iron,
                &m,
                upright * Quat::from_rotation_y(if i % 2 == 0 { 0.0 } else { TAU / 4.0 }),
                a.lerp(b, (i as f32 + 0.5) / how_many as f32),
            );
        }
    }
    for k in 0..n {
        let (s, c) = (k as f32 / n as f32 * TAU).sin_cos();
        let p = Vec3::new(c * r, 0.06, s * r);
        pour(
            &mut iron,
            &shapes::lathe(
                &[
                    [0.0, 0.0],
                    [0.02, 0.0],
                    [0.046, 0.018],
                    [0.05, 0.03],
                    [0.044, 0.03],
                    [0.0, 0.018],
                ],
                12,
            ),
            Quat::IDENTITY,
            p,
        );
        let h = 0.1 + 0.05 * blur(Vec3::new(k as f32 * 3.1, 1.0, 2.0)).abs();
        let f = shapes::lathe(
            &[
                [0.0, 0.015],
                [0.026, 0.015],
                [0.021, 0.03],
                [0.0195, h],
                [0.014, h + 0.006],
                [0.0, h],
            ],
            9,
        );
        pour(&mut wax, &f, Quat::IDENTITY, p);
    }
    [iron, wax]
}

/// A banner hung from its pole, the cloth toward +z, its pole at y = 0: its folds, its trim, its lozenge, its pointed hem. A metre ten wide, two and a half long.
pub fn banner(seed: u32) -> [Mesh; 3] {
    let (mut bottom, mut trim, mut pole) = (Mesh::default(), Mesh::default(), Mesh::default());
    let g = seed as f32 * 5.3;
    const L: f32 = 1.1;
    const H: f32 = 2.5;
    // It hangs in folds, wider toward the hem, and stands a little off the wall.
    let sheet = |u: f32, v: f32, front: f32| {
        let crease = (u * 15.0 + 1.3 * blur(Vec3::new(u * 2.0, v * 0.7, g)) * 3.0 + g).sin();
        let ample = 0.012 + 0.03 * v;
        let x = (u - 0.5) * L * (1.0 - 0.035 * v)
            + 0.01 * blur(Vec3::new(u * 3.0, v * 2.0, g + 4.0)) * v;
        Vec3::new(
            x,
            -v * H,
            0.075
                + 0.02 * v
                + ample * crease
                + 0.03 * blur(Vec3::new(u * 1.4, v * 1.6, g + 9.0)) * v
                + front,
        )
    };
    let tip = |u: f32| 0.82 + 0.18 * (1.0 - (2.0 * u - 1.0).abs());
    let panel = |m: &mut Mesh,
                 u: [f32; 2],
                 start: &dyn Fn(f32) -> f32,
                 a: &dyn Fn(f32) -> f32,
                 n: [u32; 2],
                 front: f32| {
        let since = m.mark();
        for j in 0..=n[1] {
            for i in 0..=n[0] {
                let uu = u[0] + (u[1] - u[0]) * i as f32 / n[0] as f32;
                let v = start(uu) + (a(uu) - start(uu)) * j as f32 / n[1] as f32;
                let p = sheet(uu, v, front);
                // Faded, stained, darker in the hollow of the folds.
                let wear = 0.78 + 0.3 * blur(Vec3::new(uu * 5.0, v * 9.0, g)) - 0.22 * v * v;
                m.vertex(
                    p,
                    Vec3::Z,
                    Vec3::splat(
                        wear * (0.8 + 6.0 * (p.z - 0.075 - 0.02 * v - front)).clamp(0.55, 1.15),
                    ),
                    0.0,
                );
            }
        }
        let w = n[0] + 1;
        for j in 0..n[1] {
            for i in 0..n[0] {
                let k = since.0 + j * w + i;
                m.indices.extend([k, k + w, k + w + 1, k, k + w + 1, k + 1]);
            }
        }
        m.smooth(since);
    };
    let zero = |_: f32| 0.0;
    panel(&mut bottom, [0.0, 1.0], &zero, &tip, [44, 40], 0.0);
    let border = 0.065;
    for u in [[0.0, border], [1.0 - border, 1.0]] {
        panel(&mut trim, u, &zero, &tip, [4, 40], 0.003);
    }
    panel(
        &mut trim,
        [0.0, 1.0],
        &|u| tip(u) - 0.03,
        &tip,
        [44, 2],
        0.003,
    );
    panel(
        &mut trim,
        [border * 1.6, 1.0 - border * 1.6],
        &|_| 0.045,
        &|_| 0.057,
        [40, 1],
        0.003,
    );
    // A hollow lozenge, a cross in its middle.
    let half = |u: f32| 0.17 * (1.0 - (2.0 * u - 1.0).abs() / 0.62);
    for s in [-1.0f32, 1.0] {
        let (high, low) = (
            move |u: f32| 0.42 + s * half(u).max(0.0),
            move |u: f32| 0.42 + s * (half(u) - 0.035).max(0.0),
        );
        if s < 0.0 {
            panel(&mut trim, [0.19, 0.81], &high, &low, [28, 2], 0.004);
        } else {
            panel(&mut trim, [0.19, 0.81], &low, &high, [28, 2], 0.004);
        }
    }
    panel(
        &mut trim,
        [0.475, 0.525],
        &|_| 0.33,
        &|_| 0.51,
        [2, 12],
        0.004,
    );
    panel(
        &mut trim,
        [0.37, 0.63],
        &|_| 0.395,
        &|_| 0.418,
        [12, 1],
        0.004,
    );
    tube(
        &mut pole,
        &[
            (Vec3::new(-0.66, 0.0, 0.075), 0.002),
            (Vec3::new(-0.655, 0.0, 0.075), 0.03),
            (Vec3::new(-0.6, 0.0, 0.075), 0.03),
            (Vec3::new(-0.595, 0.0, 0.075), 0.017),
            (Vec3::new(0.595, 0.0, 0.075), 0.017),
            (Vec3::new(0.6, 0.0, 0.075), 0.03),
            (Vec3::new(0.655, 0.0, 0.075), 0.03),
            (Vec3::new(0.66, 0.0, 0.075), 0.002),
        ],
        9,
        &|_, _| 1.0,
    );
    for s in [-1.0f32, 1.0] {
        tube(
            &mut pole,
            &[
                (Vec3::new(s * 0.5, 0.05, -0.06), 0.012),
                (Vec3::new(s * 0.5, 0.045, 0.05), 0.012),
                (Vec3::new(s * 0.5, 0.0, 0.1), 0.012),
                (Vec3::new(s * 0.5, -0.025, 0.075), 0.01),
                (Vec3::new(s * 0.5, -0.01, 0.055), 0.003),
            ],
            6,
            &|_, _| 0.6,
        );
    }
    [bottom, trim, pole]
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Each model is whole, stands on its foot, is of its size, and looks outward.
    #[test]
    fn props_are_whole_and_of_their_size() {
        let frame = |l: &[Mesh]| {
            l.iter()
                .flat_map(|m| (0..m.count()).map(|i| m.place(i)))
                .fold((Vec3::INFINITY, Vec3::NEG_INFINITY), |(b, h), p| {
                    (b.min(p), h.max(p))
                })
        };
        let (t, c, b, f, l) = (barrel(1), crate_(1), brazier(), banner(1), chandelier(2.0));
        for (name, l, low, high) in [
            ("barrel", &t[..], [-0.36, -0.01, -0.36], [0.36, 0.95, 0.36]),
            ("crate", &c[..], [-0.51, -0.01, -0.51], [0.51, 1.01, 0.51]),
            ("brazier", &b[..], [-0.36, -0.01, -0.36], [0.36, 0.95, 0.36]),
            ("banner", &f[..], [-0.7, -2.55, -0.08], [0.7, 0.08, 0.3]),
            ("chandelier", &l[..], [-0.9, -0.08, -0.9], [0.9, 2.1, 0.9]),
        ] {
            let (x, y) = frame(l);
            assert!(
                x.cmpge(Vec3::from_array(low)).all() && y.cmple(Vec3::from_array(high)).all(),
                "{name}: {x} {y}"
            );
            assert!(
                l.iter()
                    .all(|m| m.vertices.iter().all(|v| v.is_finite()) && m.triangles() > 20),
                "{name}"
            );
            let n: usize = l.iter().map(Mesh::triangles).sum();
            assert!(n < 16_000, "{name}: {n} triangles");
        }
        // The staves look outward, the cloth toward the room.
        let toward = |m: &Mesh, f: &dyn Fn(Vec3, Vec3) -> f32| {
            (0..m.count())
                .map(|i| {
                    let s = &m.vertices[i as usize * 10..];
                    f(Vec3::from_slice(s), Vec3::from_slice(&s[3..]))
                })
                .filter(|d| *d > 0.0)
                .count() as f32
                / m.count() as f32
        };
        assert!(
            toward(&t[1], &|p, n| p.x * n.x + p.z * n.z) > 0.6 && toward(&f[0], &|_, n| n.z) > 0.99
        );
    }
}
