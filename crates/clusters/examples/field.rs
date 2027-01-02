//! A field of boulders, ready to be looked at: a billion triangles stand in it, ten million of them unlike one another.
//! `cargo run --release -p this-3d-clusters --example field -- folder [unique, in millions] [--weathered]`
use std::{fs, path::Path, time::Instant};
use this_3d_clusters::{Options, Source, cook};

type P = [f32; 3];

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
    let corner = |x: i32, y: i32, z: i32| hash(c[0] as i32 + x, c[1] as i32 + y, c[2] as i32 + z);
    let mix = |a: f32, b: f32, t: f32| a + (b - a) * t;
    let line = |y, z| mix(corner(0, y, z), corner(1, y, z), s[0]);
    let face = |z| mix(line(0, z), line(1, z), s[1]);
    mix(face(0), face(1), s[2])
}

/// Bumps at every size from the first down to that of an edge, sharper on their ridges than in their valleys.
fn rough(p: P, first: f32, finest: f32) -> f32 {
    let (mut sum, mut tall, mut across) = (0., 0.5, first);
    while across > finest {
        let n = noise(p.map(|x| x / across));
        sum += tall * (1. - 2. * n.abs()) * 0.6 + tall * n * 0.6;
        tall *= 0.47;
        across *= 0.49;
    }
    sum
}

/// A ball of 12 n² triangles, made into a boulder.
fn boulder(n: usize, seed: f32, weathered: bool) -> (Vec<P>, Vec<[u32; 3]>) {
    let (mut p, mut t) = (Vec::new(), Vec::new());
    let grid: Vec<f32> = (0..=n)
        .map(|k| {
            let half = (2 * k) as i64 - n as i64;
            let at = (half.unsigned_abs() as f32 / n as f32 * std::f32::consts::FRAC_PI_4).tan();
            let at = if k == 0 || k == n { 1. } else { at };
            if half < 0 { -at } else { at }
        })
        .collect();
    let stretch = [
        1. + 0.35 * noise([seed, 0.3, 0.1]),
        0.75 + 0.2 * noise([0.7, seed, 0.2]),
        1.,
    ];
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
                // Summed in an order that is the same from both sides of an edge.
                let mut parts = q.map(|c| c * c);
                parts.sort_by(f32::total_cmp);
                let l = (parts[0] + parts[1] + parts[2]).sqrt();
                let d = q.map(|c| c / l);
                // Flat sides, as of something that broke, then bumps of every size.
                let mut r = 1.25_f32;
                for k in 0..14 {
                    let a = [seed + 1.7 * k as f32, 3.1 * k as f32, 0.5].map(|x: f32| x);
                    let n = [noise(a), noise([a[1], a[0], 7.]), noise([a[2], a[1], a[0]])];
                    let long = n.iter().map(|x| x * x).sum::<f32>().sqrt().max(1e-3);
                    let along = (0..3).map(|k| n[k] / long * d[k]).sum::<f32>();
                    if along > 0.2 {
                        let plane = (0.72 + 0.25 * noise([k as f32, seed, 9.])) / along;
                        if weathered {
                            // A smooth minimum rounds only the joins between fracture planes.
                            let width = 0.16;
                            let join = (width - (r - plane).abs()).max(0.);
                            r = r.min(plane) - join * join / (4. * width);
                        } else {
                            r = r.min(plane);
                        }
                    }
                }
                let at = d.map(|c| c * r + seed * 13.);
                let relief = if weathered { 0.19 } else { 0.09 };
                r += relief * rough(at, 0.7, 2. / n as f32);
                p.push([0, 1, 2].map(|k| d[k] * r * stretch[k]));
            }
        }
        quads(&mut t, from, n as u32);
    }
    (p, t)
}

fn quads(t: &mut Vec<[u32; 3]>, from: u32, n: u32) {
    let w = n + 1;
    for y in 0..n {
        for x in 0..n {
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

/// How high the ground is; it is the same `SIDE` further on, in both directions.
const SIDE: f32 = 40.;
fn ground(x: f32, z: f32) -> f32 {
    // Four grounds, each let go of on the way to its own edge.
    let (u, v) = ((x / SIDE).rem_euclid(1.), (z / SIDE).rem_euclid(1.));
    let one = |x: f32, z: f32| {
        1.6 * noise([x / 11., 0.5, z / 11.]) + 0.16 * rough([x, 2.5, z], 2.4, 0.05)
    };
    let (x, z) = (u * SIDE, v * SIDE);
    let ease = |t: f32| t * t * (3. - 2. * t);
    let (a, b) = (ease(u), ease(v));
    (one(x, z) * (1. - a) + one(x - SIDE, z) * a) * (1. - b)
        + (one(x, z - SIDE) * (1. - a) + one(x - SIDE, z - SIDE) * a) * b
}

/// A tile of it of `n` squares a side, and how it is lit: as the ground is there, whichever tile tells of it. It goes on a little
/// under the next one, for each is told with as many triangles as it takes, and the one beside it with others.
fn land(n: usize) -> (Vec<P>, Vec<P>, Vec<[u32; 3]>) {
    let over = (n / 100).max(1);
    let own = n - 2 * over;
    let step = SIDE / own as f32;
    // The same numbers for the same place, whichever tile it is of.
    let high: Vec<f32> = (0..own * own)
        .map(|k| ground((k % own) as f32 * step, (k / own) as f32 * step))
        .collect();
    let high = |x: usize, z: usize| high[z % own * own + x % own];
    let (mut p, mut lit) = (
        Vec::with_capacity((n + 1) * (n + 1)),
        Vec::with_capacity((n + 1) * (n + 1)),
    );
    for z in 0..=n {
        for x in 0..=n {
            // Counted from one tile before, so that nothing is less than nought.
            let (u, v) = (x + own - over, z + own - over);
            let at = |k: usize| (k as f32 - own as f32) * step;
            p.push([at(u), high(u, v), at(v)]);
            let slope = [
                high(u + 1, v) - high(u - 1, v),
                high(u, v + 1) - high(u, v - 1),
            ];
            let across = 2. * step;
            let long = (slope[0] * slope[0] + across * across + slope[1] * slope[1]).sqrt();
            lit.push([-slope[0] / long, across / long, -slope[1] / long]);
        }
    }
    let mut t = Vec::with_capacity(2 * n * n);
    quads(&mut t, 0, n as u32);
    for corners in &mut t {
        corners.swap(1, 2);
    }
    (p, lit, t)
}

struct Dice(u64);
impl Dice {
    fn between(&mut self, a: f32, b: f32) -> f32 {
        self.0 = self.0.wrapping_add(0x9e37_79b9_7f4a_7c15);
        let mut z = self.0;
        z = (z ^ (z >> 30)).wrapping_mul(0xbf58_476d_1ce4_e5b9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94d0_49bb_1331_11eb);
        a + (b - a) * (((z ^ (z >> 31)) >> 40) as f32 / (1 << 24) as f32)
    }
}

/// Sample the triangles of the ground, including the alternating diagonals in
/// quads(). A small chip can float if we use the finer procedural height.
fn tile_height(land: &[P], n: usize, x: f32, z: f32) -> f32 {
    let over = (n / 100).max(1);
    let step = SIDE / (n - 2 * over) as f32;
    let grid = |v: f32| v.rem_euclid(SIDE) / step + over as f32;
    let (u, v) = (grid(x), grid(z));
    let (i, j) = (u as usize, v as usize);
    let a = j * (n + 1) + i;
    let [mut left, mut right, mut top, mut end] =
        [a, a + 1, a + n + 1, a + n + 2].map(|k| land[k][1]);
    let (mut u, v) = (u.fract(), v.fract());
    if (i + j) % 2 == 1 {
        std::mem::swap(&mut left, &mut right);
        std::mem::swap(&mut top, &mut end);
        u = 1. - u;
    }
    let middle = if u > v { right } else { top };
    (1. - u.max(v)) * left + (u - v).abs() * middle + u.min(v) * end
}

/// Small fragments collect in patches along the sides of the trail.
/// Keep their random sequence independent of the camera and large stones.
fn fragments(land: &[P], n: usize, mut place: impl FnMut(usize, f32, f32, P)) {
    let mut dice = Dice(219);
    for _ in 0..195 {
        let z = dice.between(-63., 63.);
        let bank = if dice.between(0., 1.) > 0.5 { 1. } else { -1. };
        let x = path(z) + bank * dice.between(0.45, 6.5);
        let largest = dice.between(0.26, 0.65).powi(3);
        for i in 0..9 {
            let size = largest / (1. + 0.48 * i as f32);
            let x = x + dice.between(-1., 1.);
            let z = z + dice.between(-1., 1.);
            if size > 0.1 && (x - path(z)).abs() < 0.8 {
                continue;
            }
            place(
                5 + i % 2,
                dice.between(0., std::f32::consts::TAU),
                size,
                [x, tile_height(land, n, x, z), z],
            );
        }
    }
}

fn main() {
    let mut args: Vec<String> = std::env::args().skip(1).collect();
    let weathered = args.iter().any(|a| a == "--weathered");
    args.retain(|a| a != "--weathered");
    let folder = Path::new(args.first().expect("a folder to write to"));
    let millions: f64 = args
        .get(1)
        .map_or(10., |m| m.parse().expect("how many millions"));
    fs::create_dir_all(folder).expect("a folder");
    // A fifth of it is the ground, and each of four boulders another.
    let each = millions * 1e6 / 5.;
    let (mut files, mut told, mut unique) = (Vec::new(), Vec::new(), Vec::new());
    let n = (each / 2.).sqrt() as usize;
    let mut tile = Vec::new();
    for k in 0..if weathered { 7 } else { 5 } {
        let (p, normals, t) = if k == 0 {
            land(n)
        } else {
            let n = if k < 5 {
                (each / 12.).sqrt() as usize
            } else {
                5
            };
            let (p, t) = boulder(n, k as f32, weathered);
            (p, Vec::new(), t)
        };
        let start = Instant::now();
        let source = Source {
            positions: &p,
            normals: &normals,
            tangents: &[],
            triangles: &t,
            ..Source::default()
        };
        let packed = cook(&source, Options::default()).expect("a surface");
        let name = if k == 0 {
            "ground.clus".to_string()
        } else {
            format!("boulder-{k}.clus")
        };
        let bytes = packed.bytes();
        fs::write(folder.join(&name), &bytes).expect("a place to write");
        let took = start.elapsed().as_secs_f64();
        println!(
            "{name}: {} triangles, {:.1} MB, {:.1} bytes each, {took:.1} s",
            t.len(),
            bytes.len() as f64 / 1e6,
            bytes.len() as f64 / t.len() as f64
        );
        files.push(format!("\"{name}\""));
        told.push(took);
        unique.push(t.len());
        if weathered && k == 0 {
            tile = p;
        }
    }
    // Tiles of ground around, and boulders on it, as many as make a billion.
    let mut things = Vec::new();
    let mut place = |surface: usize, turn: f32, scale: f32, at: P| {
        let (s, c) = turn.sin_cos();
        let rows = [
            scale * c,
            0.,
            scale * s,
            at[0],
            0.,
            scale,
            0.,
            at[1],
            -scale * s,
            0.,
            scale * c,
            at[2],
        ];
        things.push(format!(
            "{{\"surface\":{surface},\"scale\":{scale},\"rows\":{rows:?}}}"
        ));
        unique[surface]
    };
    let mut in_place = 0;
    for z in -3..3 {
        for x in -3..3 {
            in_place += place(0, 0., 1., [x as f32 * SIDE, 0., z as f32 * SIDE]);
        }
    }
    let mut dice = Dice(5);
    let most = (unique[..5].iter().sum::<usize>() * 100).min(1_000_000_000);
    let mut k = 0;
    while in_place < most {
        let (x, z) = (dice.between(-110., 110.), dice.between(-110., 110.));
        // A path is left free, along which one walks.
        let scale = dice.between(0.6, 1.9).powi(3);
        if (x - path(z)).abs() < scale * 1.3 + 1. {
            continue;
        }
        k += 1;
        in_place += place(
            1 + k % 4,
            dice.between(0., std::f32::consts::TAU),
            scale,
            [x, ground(x, z) + 0.3 * scale, z],
        );
    }
    if weathered {
        fragments(&tile, n, |surface, turn, scale, at| {
            in_place += place(surface, turn, scale, at);
        });
    }
    let walk: Vec<String> = (0..=60)
        .map(|k| {
            let z = 60. - 2. * k as f32;
            format!("[{:.3},{:.3},{:.3}]", path(z), ground(path(z), z) + 1.8, z)
        })
        .collect();
    let scene = format!(
        "{{\"files\":[{}],\"unique\":{},\"inPlace\":{in_place},\"cooked\":{told:?},\"walk\":[{}],\"things\":[\n{}\n]}}\n",
        files.join(","),
        unique.iter().sum::<usize>(),
        walk.join(","),
        things.join(",\n")
    );
    fs::write(folder.join("field.json"), scene).expect("a place to write");
    println!("{} things, {in_place} triangles in place", things.len());
}

fn path(z: f32) -> f32 {
    9. * (z / 23.).sin() + 4. * (z / 9.).cos()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn chips_rest_on_the_ground_triangles_across_tile_boundaries() {
        let n = 34;
        let (p, _, faces) = land(n);
        for face in faces {
            let [a, b, c] = face.map(|i| p[i as usize]);
            let point: P = [0, 1, 2].map(|i| 0.21 * a[i] + 0.37 * b[i] + 0.42 * c[i]);
            for shift in [-SIDE, 0., SIDE] {
                let h = tile_height(&p, n, point[0] + shift, point[2] - shift);
                assert!(
                    (h - point[1]).abs() < 1e-5,
                    "{point:?} at {shift} gives {h}"
                );
            }
        }
    }

    #[test]
    fn weathering_rounds_edges_without_opening_the_mesh() {
        let (points, faces) = boulder(14, 3., true);
        let packed = cook(
            &Source {
                positions: &points,
                triangles: &faces,
                ..Source::default()
            },
            Options::default(),
        )
        .unwrap();
        assert_eq!(packed.words[23], 1);
    }
}
