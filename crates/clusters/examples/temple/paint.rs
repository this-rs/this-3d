//! Pictures of stone and of the ground, that go on without an end: made of bumps whose grid comes back where the picture does.
use this_3d_clusters::pictures::{Beyond, Picture};

pub const SIDE: usize = 2048;

fn hash(x: u32, y: u32, k: u32) -> f32 {
    let mut h =
        x.wrapping_mul(0x8da6_b343) ^ y.wrapping_mul(0xd816_3841) ^ k.wrapping_mul(0xcb1a_b31f);
    h = (h ^ (h >> 13)).wrapping_mul(0x9e37_79b1);
    h ^= h >> 16;
    h as f32 / 4_294_967_295.
}
fn fade(t: f32) -> f32 {
    t * t * t * (t * (t * 6. - 15.) + 10.)
}
/// Slopes on a grid of so many cells across the picture: from -1 to 1, or nearly.
fn waves(x: f32, y: f32, cells: u32, k: u32) -> f32 {
    let (x, y) = (x * cells as f32, y * cells as f32);
    let (i, j) = (x.floor(), y.floor());
    let (s, t) = (x - i, y - j);
    let corner = |a: u32, b: u32| {
        let turn = std::f32::consts::TAU * hash((i as u32 + a) % cells, (j as u32 + b) % cells, k);
        turn.cos() * (s - a as f32) + turn.sin() * (t - b as f32)
    };
    let (u, v) = (fade(s), fade(t));
    let line = |b| corner(0, b) + (corner(1, b) - corner(0, b)) * u;
    1.5 * (line(0) + (line(1) - line(0)) * v)
}
fn bumps(x: f32, y: f32, first: u32, times: u32, k: u32) -> f32 {
    (0..times)
        .map(|n| waves(x, y, first << n, k + 17 * n) * 0.5_f32.powi(n as i32))
        .sum()
}
/// How far the nearest of some places is, one in each cell, and how far the next one: in cells; and which one it is.
fn cells(x: f32, y: f32, many: u32, k: u32) -> (f32, f32, f32) {
    let (x, y) = (x * many as f32, y * many as f32);
    let (i, j) = (x.floor() as i32, y.floor() as i32);
    let (mut one, mut two, mut who) = (9_f32, 9_f32, 0.);
    for b in -1..=1 {
        for a in -1..=1 {
            let [p, q] = [i + a, j + b].map(|c| c.rem_euclid(many as i32) as u32);
            let (u, v) = (
                (i + a) as f32 + 0.15 + 0.7 * hash(p, q, k),
                (j + b) as f32 + 0.15 + 0.7 * hash(p, q, k + 1),
            );
            let d = ((u - x).powi(2) + (v - y).powi(2)).sqrt();
            if d < one {
                (two, one, who) = (one, d, hash(p, q, k + 2));
            } else if d < two {
                two = d;
            }
        }
    }
    (one, two, who)
}
fn smooth(a: f32, b: f32, x: f32) -> f32 {
    let t = ((x - a) / (b - a)).clamp(0., 1.);
    t * t * (3. - 2. * t)
}
fn told(light: f32) -> u8 {
    let x = light.clamp(0., 1.);
    (255.
        * if x <= 0.003_130_8 {
            12.92 * x
        } else {
            1.055 * x.powf(1. / 2.4) - 0.055
        }
        + 0.5) as u8
}
fn mix(a: [f32; 3], b: [f32; 3], t: f32) -> [f32; 3] {
    [0, 1, 2].map(|k| a[k] + (b[k] - a[k]) * t)
}

/// What is told of a place: its colour as light, how high it is in texels, how much light from all around gets there, and how rough it is.
struct Spot([f32; 3], f32, f32, f32);

fn painted(spot: impl Fn(f32, f32) -> Spot + Sync) -> Picture {
    let mut spots: Vec<Spot> = Vec::new();
    let rows = SIDE / 4;
    std::thread::scope(|scope| {
        let parts: Vec<_> = (0..4)
            .map(|part| {
                let spot = &spot;
                scope.spawn(move || {
                    (part * rows * SIDE..(part + 1) * rows * SIDE)
                        .map(|k| {
                            spot(
                                (k % SIDE) as f32 / SIDE as f32,
                                (k / SIDE) as f32 / SIDE as f32,
                            )
                        })
                        .collect::<Vec<_>>()
                })
            })
            .collect();
        parts
            .into_iter()
            .for_each(|part| spots.extend(part.join().expect("a part")));
    });
    let high = |x: usize, y: usize| spots[(y % SIDE) * SIDE + x % SIDE].1;
    let color = spots.iter().map(|own| own.0.map(told)).collect();
    let bumps = (0..SIDE * SIDE)
        .map(|k| {
            let (x, y) = (k % SIDE + SIDE, k / SIDE + SIDE);
            let right = (high(x + 1, y) - high(x - 1, y)) / 2.;
            let down = (high(x, y + 1) - high(x, y - 1)) / 2.;
            let l = (right * right + down * down + 1.).sqrt();
            [-right / l, down / l, 1. / l].map(|c| ((c * 0.5 + 0.5) * 255. + 0.5) as u8)
        })
        .collect();
    let grain = spots
        .iter()
        .map(|own| {
            [
                (own.2.clamp(0., 1.) * 255.) as u8,
                (own.3.clamp(0., 1.) * 255.) as u8,
                0,
            ]
        })
        .collect();
    Picture {
        size: [SIDE as u32; 2],
        beyond: [Beyond::Again; 2],
        color,
        bumps,
        grain,
    }
}

/// Limestone that has stood in the weather: two metres on each side.
pub fn stone() -> Picture {
    painted(|x, y| {
        let broad = bumps(x, y, 3, 4, 1);
        let middle = bumps(x, y, 14, 4, 40);
        let grain = bumps(x, y, 150, 3, 90);
        // Holes of every size, where there are any, and here and there a crack.
        let holes = bumps(x, y, 70, 3, 7) + 0.45 * bumps(x, y, 9, 3, 300);
        let pore = smooth(0.62, 0.80, holes);
        let seam = 0.7
            * smooth(0.035, 0.0, bumps(x, y, 3, 6, 200).abs())
            * smooth(0.25, 0.5, bumps(x, y, 4, 2, 260));
        let warm = [0.60, 0.50, 0.36];
        let pale = [0.72, 0.66, 0.55];
        let grey = [0.36, 0.34, 0.31];
        let mut c = mix(warm, pale, smooth(-0.5, 0.6, broad + 0.35 * middle));
        c = mix(
            c,
            grey,
            0.65 * smooth(0.05, 0.75, bumps(x, y, 6, 5, 400) + 0.25 * middle),
        );
        // Lichen, in patches with a sharp border.
        let patch = bumps(x, y, 7, 6, 500);
        c = mix(
            c,
            [0.52, 0.42, 0.13],
            0.55 * smooth(0.52, 0.60, patch) * smooth(-0.4, 0.4, middle),
        );
        c = mix(
            c,
            [0.62, 0.64, 0.56],
            0.6 * smooth(0.60, 0.66, bumps(x, y, 8, 6, 600)),
        );
        let dark = 1. - 0.75 * pore - 0.5 * seam;
        let c = c.map(|v| v * dark * (1. + 0.20 * grain));
        let high = 2.6 * middle + 1.1 * grain - 3.2 * pore - 1.8 * seam;
        Spot(
            c,
            high,
            1. - 0.55 * pore - 0.45 * seam,
            0.90 - 0.12 * smooth(0., 1., broad) + 0.05 * grain,
        )
    })
}

/// Dry ground with small stones in it: three metres on each side.
pub fn earth() -> Picture {
    painted(|x, y| {
        let broad = bumps(x, y, 3, 4, 11);
        let middle = bumps(x, y, 20, 5, 60);
        let fine = bumps(x, y, 170, 3, 130);
        let mut c = mix(
            [0.34, 0.25, 0.155],
            [0.50, 0.40, 0.27],
            smooth(-0.6, 0.6, broad + 0.4 * middle),
        );
        let mut high = 3.0 * middle + 1.2 * fine;
        let mut open = 1.;
        for (many, k, least) in [(26, 700, 0.62), (70, 800, 0.45), (170, 900, 0.35)] {
            let (near, _, who) = cells(x, y, many, k);
            let wide = 0.16 + 0.26 * who;
            let there = if who > least {
                smooth(wide, wide * 0.72, near + 0.05 * middle)
            } else {
                0.
            };
            let round = (1. - (near / wide).powi(2)).max(0.).sqrt();
            let size = SIDE as f32 / many as f32 * wide;
            high = high * (1. - there) + there * (high * 0.3 + 0.55 * size * round + 0.8 * fine);
            let tone = hash((who * 9999.) as u32, many, 5);
            let stone = mix([0.30, 0.27, 0.23], [0.62, 0.56, 0.46], tone);
            c = mix(c, stone.map(|v| v * (0.92 + 0.12 * fine)), there);
            open *= 1.
                - 0.45
                    * smooth(wide * 1.35, wide, near)
                    * (1. - there)
                    * if who > least { 1. } else { 0. };
        }
        // A little dry grass and moss where it is low.
        c = mix(
            c,
            [0.20, 0.20, 0.075],
            0.55 * smooth(0.25, 0.7, bumps(x, y, 5, 6, 1000)) * smooth(0.6, -0.2, middle),
        );
        Spot(c.map(|v| v * (0.94 + 0.12 * fine)), high, open, 0.95)
    })
}
