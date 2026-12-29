//! What the solvers make, as pictures to be looked at beside photographs: `cargo run --release -p this-3d-flora --example look -- DIR`.

use std::io::Write;

fn ppm(path: &str, wide: usize, tall: usize, rgb: impl Fn(usize, usize) -> [f32; 3]) {
    let mut out = format!("P6 {wide} {tall} 255\n").into_bytes();
    for j in 0..tall {
        for i in 0..wide {
            out.extend(rgb(i, j).map(|v| (255.0 * v.clamp(0.0, 1.0).powf(1.0 / 2.2)) as u8));
        }
    }
    std::fs::File::create(path)
        .unwrap()
        .write_all(&out)
        .unwrap();
}

/// What lies under them, from above, with the sun low on one side.
fn floors(dir: &str) {
    use this_3d_flora::litter;
    let kinds = this_3d_flora::twig::leaves().map(|l| l.picture(128, 256));
    let start = std::time::Instant::now();
    let all = [
        litter::leaves(&kinds, 512, 0.6, 11),
        litter::needles(512, 0.6, 12),
        litter::moss(512, 0.55, 13),
    ];
    for f in &all {
        let most = f.rise.iter().copied().fold(0.0, f32::max);
        println!(
            "floor: {} fallen, {:.1} mm, {:?}",
            f.fallen,
            1000.0 * most,
            start.elapsed()
        );
    }
    ppm(&format!("{dir}/floors.ppm"), 3072, 1024, |i, j| {
        let kind = i / 1024;
        let f = &all[kind];
        let k = (j / 2 % 512) * 512 + i / 2 % 512;
        let [x, y] = f.lean(k);
        let n = glam::Vec3::new(x, 1.0, y).normalize();
        let sun = n
            .dot(glam::Vec3::new(-0.6, 0.65, -0.46).normalize())
            .max(0.0);
        litter::colour(kind, f.tone[k]).map(|c| c * (0.55 + 1.5 * sun))
    });
}

/// Limbs from above, and whole trees from three sides, as they stand for themselves further away.
fn far(dir: &str) {
    use this_3d_flora::{far::Picture, stand::stand, twig};
    let leaves = twig::leaves().map(|l| l.picture(256, 384));
    let show = |name: &str, all: &[Picture]| {
        let (wide, tall) = (all[0].wide, all[0].tall);
        ppm(
            &format!("{dir}/{name}.ppm"),
            wide * all.len(),
            tall,
            |i, j| {
                let (of, k) = (&all[i / wide], (tall - 1 - j) * wide + i % wide);
                let t = &of.texels[4 * k..4 * k + 4];
                let c = t[3] as f32 / 255.0;
                let [x, y, tissue] = [t[0], t[1], t[2]].map(|v| v as f32 / (t[3] as f32).max(1.0));
                let sun = (0.5 * (2.0 * x - 1.0) + 0.4 * (2.0 * y - 1.0) + 0.75).max(0.0);
                let own = if tissue < 0.1 {
                    [0.12, 0.09, 0.06]
                } else {
                    [0.05, 0.10, 0.03]
                };
                let light = (0.35 + 0.8 * sun) * (0.3 + 0.7 * of.open[k] as f32 / 255.0);
                own.map(|v| c * v * (0.6 + tissue) * light + (1.0 - c) * 0.6)
            },
        );
    };
    let of = |k: usize| {
        let one = &stand()[k];
        let twig = twig::twig(one.family).picture(&leaves);
        (one.grown(), one.family, twig)
    };
    show(
        "boughs",
        &[4, 10, 16].map(|k| {
            let (tree, family, twig) = of(k);
            tree.bough(family, &twig)
        }),
    );
    show(
        "portraits",
        &[3, 10, 16].map(|k| {
            let (tree, family, twig) = of(k);
            tree.portrait(family, &twig).0
        }),
    );
}

/// Feet of trees as the solver makes them, side by side, from a man's height.
fn feet(dir: &str, kinds: &[this_3d_flora::bark::Relief; 3]) {
    use glam::{Mat3, Vec2, Vec3};
    let (wide, tall) = (620usize, 620usize);
    let stand = this_3d_flora::stand::stand();
    let mut out = vec![[0.0f32; 3]; wide * tall * 3];
    for (n, which) in [3usize, 10, 16].into_iter().enumerate() {
        let one = &stand[which];
        let (tree, family) = (one.grown(), one.family);
        let start = std::time::Instant::now();
        let foot = tree.foot(one.seed);
        let skin = foot.skin(0.17 * foot.thick(), 0.25);
        println!(
            "foot {which}: {:.2} m thick, {} roots, {} points, {} triangles, {:.1} m far, {:?}",
            2.0 * foot.thick(),
            foot.roots.len(),
            skin.at.len(),
            skin.index.len() / 3,
            foot.reach(),
            start.elapsed()
        );
        let eye = Vec3::new(0.0, 1.55, 3.6);
        let to = (Vec3::new(0.0, 0.42, 0.0) - eye).normalize();
        let side = to.cross(Vec3::Y).normalize();
        let view = Mat3::from_cols(side, side.cross(to), -to).transpose();
        let sun = Vec3::new(-0.62, 0.62, 0.48).normalize();
        let mut deep = vec![f32::MAX; wide * tall];
        // The ground first.
        let ray = |i: usize, j: usize| {
            view.transpose()
                * Vec3::new(
                    (i as f32 + 0.5) / wide as f32 - 0.5,
                    0.5 - (j as f32 + 0.5) / tall as f32,
                    -0.95,
                )
        };
        for j in 0..tall {
            for i in 0..wide {
                let d = ray(i, j);
                let c = &mut out[j * wide * 3 + n * wide + i];
                *c = [0.35, 0.42, 0.40];
                if d.y < 0.0 {
                    let t = -eye.y / d.y;
                    let p = eye + t * d;
                    deep[j * wide + i] = t * 0.95;
                    let near = foot.off(p).clamp(0.0, 0.5) / 0.5;
                    let grain = (p.x * 41.0).sin() * (p.z * 37.0).sin() * 0.02;
                    *c = [0.16, 0.10, 0.055].map(|v| (v + grain) * (0.35 + 0.65 * near.sqrt()));
                }
            }
        }
        let relief = &kinds[family];
        let place = |p: Vec3| {
            let q = view * (p - eye);
            (
                Vec2::new(
                    (q.x / -q.z * 0.95 + 0.5) * wide as f32,
                    (0.5 - q.y / -q.z * 0.95) * tall as f32,
                ),
                -q.z,
            )
        };
        for t in skin.index.chunks(3) {
            let k = [t[0], t[1], t[2]].map(|i| i as usize);
            let s = k.map(|i| place(skin.at[i]));
            let area = (s[1].0 - s[0].0).perp_dot(s[2].0 - s[0].0);
            if area.abs() < 1e-6 {
                continue;
            }
            // Which way each of the two pictures of the bark goes across it.
            let ways = [0, 1].map(|of| {
                let b = k.map(|i| skin.bark[i][of]);
                let (u, v) = (b[1] - b[0], b[2] - b[0]);
                let (p, q) = (skin.at[k[1]] - skin.at[k[0]], skin.at[k[2]] - skin.at[k[0]]);
                let turn = u.perp_dot(v).signum();
                ((p * v.y - q * u.y) * turn, (q * u.x - p * v.x) * turn)
            });
            let low = s
                .iter()
                .fold(Vec2::splat(1e9), |a, b| a.min(b.0))
                .max(Vec2::ZERO);
            let high = s
                .iter()
                .fold(Vec2::splat(-1e9), |a, b| a.max(b.0))
                .min(Vec2::new(wide as f32 - 1.0, tall as f32 - 1.0));
            for j in low.y as usize..=high.y.max(0.0) as usize {
                for i in low.x as usize..=high.x.max(0.0) as usize {
                    let p = Vec2::new(i as f32 + 0.5, j as f32 + 0.5);
                    let w0 = (s[1].0 - p).perp_dot(s[2].0 - p) / area;
                    let w1 = (s[2].0 - p).perp_dot(s[0].0 - p) / area;
                    let w = [w0, w1, 1.0 - w0 - w1];
                    if w.iter().any(|&v| v < 0.0) {
                        continue;
                    }
                    let z = 1.0 / (0..3).map(|a| w[a] / s[a].1).sum::<f32>();
                    if z >= deep[j * wide + i] {
                        continue;
                    }
                    deep[j * wide + i] = z;
                    let mix = |a: usize| w[a] / s[a].1 * z;
                    let n3: Vec3 = (0..3)
                        .map(|a| skin.normal[k[a]] * mix(a))
                        .sum::<Vec3>()
                        .normalize();
                    let open: f32 = (0..3).map(|a| skin.open[k[a]] * mix(a)).sum();
                    let second: f32 = (0..3).map(|a| skin.blend[k[a]] * mix(a)).sum();
                    let (mut m, mut deep, mut age) = (Vec3::ZERO, 0.0, 0.0);
                    for (of, share) in [(0, 1.0 - second), (1, second)] {
                        let b: Vec2 = (0..3).map(|a| skin.bark[k[a]][of] * mix(a)).sum();
                        let on = |v: f32, n: usize| (v.rem_euclid(1.0) * n as f32) as usize % n;
                        let texel = on(b.y, relief.tall) * relief.wide + on(b.x, relief.wide);
                        let [lx, ly] = relief.lean(texel);
                        let (across, along) = ways[of];
                        let flat = |v: Vec3| (v - n3 * n3.dot(v)).normalize_or(Vec3::X);
                        m += share
                            * (n3 * (1.0 - lx * lx - ly * ly).max(0.05).sqrt()
                                + flat(across) * lx
                                + flat(along) * ly);
                        deep += share * relief.open[texel];
                        age += share * relief.age[texel];
                    }
                    let m = m.normalize();
                    let (fresh, old) = [
                        ([0.17, 0.085, 0.05], [0.21, 0.19, 0.165]),
                        ([0.062, 0.066, 0.052], [0.30, 0.31, 0.27]),
                        ([0.34, 0.13, 0.05], [0.20, 0.165, 0.14]),
                    ][family];
                    let light = 1.15 * m.dot(sun).max(0.0) * open.min(0.9)
                        + 0.42 * open * (0.6 + 0.4 * m.y) * (0.4 + 0.6 * deep);
                    out[j * wide * 3 + n * wide + i] = std::array::from_fn(|a: usize| {
                        light * (fresh[a] + (old[a] - fresh[a]) * age)
                    });
                }
            }
        }
    }
    ppm(&format!("{dir}/feet.ppm"), wide * 3, tall, |i, j| {
        out[j * wide * 3 + i]
    });
}

fn main() {
    let dir = std::env::args().nth(1).unwrap_or(".".into());
    floors(&dir);
    far(&dir);
    if std::env::args().nth(2).as_deref() == Some("floors") {
        return;
    }
    let start = std::time::Instant::now();
    let leaf = this_3d_flora::leaf::grow(this_3d_flora::leaf::BEECH, 3);
    println!(
        "leaf: {} cells, {:?}",
        leaf.veins.len() + 1 - leaf.nodes.len(),
        start.elapsed()
    );
    let p = leaf.picture(512, 768);
    println!("picture: {:?}", start.elapsed());
    // On the left as it lies in the sun, on the right against it.
    ppm(&format!("{dir}/leaf.ppm"), 1024, 768, |i, j| {
        let k = (767 - j) * 512 + i % 512;
        let (v, c) = (p.vein[k], p.cover[k]);
        let [x, y] = p.lean[k];
        let light = 0.35
            + 0.9 * (0.62 * x + 0.45 * y + 0.64 * (1.0 - x * x - y * y).max(0.0).sqrt()).max(0.0);
        let (leaf, vein) = if i < 512 {
            ([0.07, 0.15, 0.03], [0.20, 0.27, 0.09])
        } else {
            ([0.20, 0.33, 0.05], [0.42, 0.45, 0.16])
        };
        let vein: [f32; 3] = if i < 512 {
            vein
        } else {
            vein.map(|a: f32| a * (0.4 + 0.6 * v))
        };
        let light = if i < 512 { light } else { 1.0 };
        std::array::from_fn(|a| {
            c * light * (leaf[a] + (vein[a] - leaf[a]) * v.min(1.0)) + (1.0 - c) * 0.6
        })
    });

    use this_3d_flora::twig;
    let leaves = twig::leaves().map(|l| l.picture(256, 384));
    let start = std::time::Instant::now();
    let twigs = [0, 1, 2].map(|family| twig::twig(family).picture(&leaves));
    println!("twigs: {:?}", start.elapsed());
    ppm(
        &format!("{dir}/twigs.ppm"),
        3 * twig::WIDE,
        twig::TALL,
        |i, j| {
            let k = 4 * ((twig::TALL - 1 - j) * twig::WIDE + i % twig::WIDE);
            let t: [f32; 4] = std::array::from_fn(|c| twigs[i / twig::WIDE][k + c] as f32 / 255.0);
            let cover = t[3];
            let [x, y, tone] = [0, 1, 2].map(|c| t[c] / cover.max(0.004));
            let (x, y) = (2.0 * x - 1.0, 2.0 * y - 1.0);
            let light = 0.3
                + 0.9
                    * (0.55 * x + 0.40 * y + 0.72 * (1.0 - x * x - y * y).max(0.0).sqrt()).max(0.0);
            let c = if tone < 0.14 {
                [0.10, 0.07, 0.045]
            } else {
                [0.05 + 0.10 * tone, 0.10 + 0.22 * tone, 0.03 + 0.05 * tone]
            };
            c.map(|c| cover * light * c + (1.0 - cover) * 0.75)
        },
    );

    use this_3d_flora::bark;
    let start = std::time::Instant::now();
    // Any second word: the beech alone, and quickly.
    let quick = std::env::args().nth(2).is_some();
    let kinds = if quick {
        std::array::from_fn(|_| bark::smooth(512, 1024, 12))
    } else {
        [
            bark::grow(&bark::SPRUCE, 512, 1024, 11),
            bark::smooth(512, 1024, 12),
            bark::grow(&bark::PINE, 512, 1024, 13),
        ]
    };
    println!("bark: {:?}", start.elapsed());
    ppm(&format!("{dir}/bark.ppm"), 1536, 1024, |i, j| {
        let (b, k) = (&kinds[i / 512], (1023 - j) * 512 + i % 512);
        let [x, y] = b.lean(k);
        let light = 0.30 * b.open[k]
            + 1.1
                * (0.60 * x + 0.35 * y + 0.72 * (1.0 - x * x - y * y).max(0.0).sqrt()).max(0.0)
                * (0.3 + 0.7 * b.open[k]);
        let (fresh, old) = [
            ([0.17, 0.085, 0.05], [0.21, 0.19, 0.165]),
            ([0.062, 0.066, 0.052], [0.30, 0.31, 0.27]),
            ([0.34, 0.13, 0.05], [0.20, 0.165, 0.14]),
        ][i / 512];
        std::array::from_fn(|a: usize| light * (fresh[a] + (old[a] - fresh[a]) * b.age[k]))
    });
    feet(&dir, &kinds);
}
