//! What stone is, worked out: not a noise that looks like it, but what made it, one thing after the other.
//!
//! A quarry has beds, some richer in iron and some full of shells; stone is grains that hold together, and where a shell went away
//! it left a hole. Someone dressed its face, in strokes that lie side by side; then feet, water and smoke went over it. All of that
//! is one relief and one body: colour, way of leaning, roughness and what light gets into a hollow are read from the same numbers,
//! as they are in a photograph of a wall, and that is what makes them hold together.
//!
//! A picture is a face of the quarry some metres wide, and no stone shows all of it: each is cut out where the quarry looks like what
//! that stone has to be (`Quarry::cut`), pale or black with smoke, and no two are cut at the same place.

pub mod book_finish;
pub mod plaster;
pub mod wood;

use crate::noise::{hash, smoothstep, unit};
use crate::shapes::{Mesh, STRIDE};
use glam::{Vec2, Vec3};
use std::collections::HashMap;

/// What a stone is made of, in metres and in the part of the light that it sends back.
#[derive(Debug, Clone, Copy)]
struct Kind {
    /// Its body where it is clean, that of its iron, and that of what water and smoke leave on it.
    body: [f32; 3],
    iron: [f32; 3],
    dirt: [f32; 3],
    /// How much its beds differ, how long its grains are, and how much one differs from the next.
    beds: f32,
    grain: f32,
    speckle: f32,
    /// Holes to a square metre, and shells.
    holes: f32,
    shells: f32,
    rough: f32,
}
/// Granite, limestone, sandstone, basalt: as `halls::STONES`.
const KINDS: [Kind; 4] = [
    Kind {
        body: [0.46, 0.44, 0.42],
        iron: [0.42, 0.31, 0.22],
        dirt: [0.16, 0.155, 0.14],
        beds: 0.03,
        grain: 0.0034,
        speckle: 0.31,
        holes: 60.0,
        shells: 0.0,
        rough: 0.8,
    },
    Kind {
        body: [0.62, 0.555, 0.45],
        iron: [0.55, 0.40, 0.235],
        dirt: [0.215, 0.195, 0.165],
        beds: 0.06,
        grain: 0.0022,
        speckle: 0.09,
        holes: 1100.0,
        shells: 520.0,
        rough: 0.9,
    },
    Kind {
        body: [0.56, 0.41, 0.28],
        iron: [0.46, 0.25, 0.13],
        dirt: [0.2, 0.16, 0.13],
        beds: 0.14,
        grain: 0.0018,
        speckle: 0.16,
        holes: 260.0,
        shells: 0.0,
        rough: 0.95,
    },
    Kind {
        body: [0.17, 0.168, 0.17],
        iron: [0.2, 0.15, 0.11],
        dirt: [0.07, 0.068, 0.062],
        beds: 0.02,
        grain: 0.0016,
        speckle: 0.2,
        holes: 2600.0,
        shells: 0.0,
        rough: 0.82,
    },
];

/// How its face was left.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum Face {
    /// Dressed with a toothed axe: walls, vaults, pillars.
    Dressed,
    /// Walked upon for centuries: strokes gone, what stands out polished, its hollows full of dust.
    Walked,
    /// Never dressed: as it broke.
    Broken,
}

/// A picture, as `this_3d_clusters::pictures::Picture` holds one: colour as a screen is told of it, the way it leans (green goes up), and
/// how much light gets there, how rough it is, and how much of a metal. It goes on into itself on all sides.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Picture {
    pub side: usize,
    pub metres: f32,
    pub colour: Vec<[u8; 3]>,
    pub lean: Vec<[u8; 3]>,
    pub grain: Vec<[u8; 3]>,
}

/// The strip at the foot of a picture that is mortar, as a part of its height; and what is kept free above it and at the top, for a
/// picture is looked at from afar too.
pub const MORTAR: f32 = 1.0 / 16.0;
const FREE: f32 = 1.0 / 64.0;
/// How high a stone may be, as a part of the height of a picture.
const ROOM: f32 = 1.0 - MORTAR - 2.0 * FREE;

/// Unevenness of all sizes, from so many lumps across and down to one for each texel, that goes on into itself. Each size is `less` times
/// as high as the one twice as large. On stone that was photographed every size has as much contrast as any other, from a millimetre to a
/// metre: what looks worked out is what has less of the small. So colours are told with 1, and heights, whose slopes are then as steep
/// at any size, with a half. (A lattice is told again twice as fine, by the curve that cuts corners, and shaken anew.)
fn heap(side: usize, lumps: [usize; 2], less: f32, seed: u32) -> Vec<f32> {
    let [mut w, mut h] = lumps;
    let shake =
        |i: usize, j: usize, w: usize| unit(hash(i as i32, j as i32, seed ^ w as u32)) * 2.0 - 1.0;
    let mut l: Vec<f32> = (0..w * h).map(|k| shake(k % w, k / w, 0)).collect();
    let mut high = 1.0;
    while w < side || h < side {
        let (fx, fy) = (if w < side { 2 } else { 1 }, if h < side { 2 } else { 1 });
        let (nw, nh) = (w * fx, h * fy);
        high *= less;
        let mut out = vec![0f32; nw * nh];
        // The place that a half lies nearer to, and the one on its other side.
        let beside = |k: usize, f: usize, n: usize| {
            if f == 1 {
                (k, k)
            } else if k.is_multiple_of(2) {
                (k / 2, (k / 2 + n - 1) % n)
            } else {
                (k / 2, (k / 2 + 1) % n)
            }
        };
        rows(nw, &mut out, |j, row| {
            let (b, d) = beside(j, fy, h);
            for (i, x) in row.iter_mut().enumerate() {
                let (a, c) = beside(i, fx, w);
                let at = |j: usize| l[j * w + a] * 0.75 + l[j * w + c] * 0.25;
                *x = at(b) * 0.75 + at(d) * 0.25 + high * shake(i, j, nw + 7 * nh);
            }
        });
        (l, w, h) = (out, nw, nh);
    }
    l
}
/// The grain that a place is in: a number that is its own, and how near its edge is (0 there, 1 in its middle).
/// `cells`: how many of them across and down, a power of two.
fn grain_at(p: Vec2, cells: i32, seed: u32) -> (f32, f32) {
    let q = p * cells as f32;
    let i = q.floor();
    let (mut first, mut second, mut own) = (9.0f32, 9.0f32, 0);
    for y in -1..=1 {
        for x in -1..=1 {
            let c = i + Vec2::new(x as f32, y as f32);
            let h = hash(c.x as i32 & (cells - 1), c.y as i32 & (cells - 1), seed);
            let d =
                (c + Vec2::new(unit(h), unit(h.wrapping_mul(0x9E37_79B1))) - q).length_squared();
            if d < first {
                (second, first, own) = (first, d, h);
            } else if d < second {
                second = d;
            }
        }
    }
    (
        unit(own.wrapping_mul(0x85EB_CA77)),
        (second.sqrt() - first.sqrt()).min(1.0),
    )
}

/// Works on all rows of a square at once.
fn rows<T: Send>(side: usize, l: &mut [T], f: impl Fn(usize, &mut [T]) + Sync) {
    let threads = std::thread::available_parallelism().map_or(1, |n| n.get());
    let many = side.div_ceil(threads);
    std::thread::scope(|s| {
        for (k, part) in l.chunks_mut(many * side).enumerate() {
            let f = &f;
            s.spawn(move || {
                for (j, row) in part.chunks_mut(side).enumerate() {
                    f(k * many + j, row);
                }
            });
        }
    });
}
/// The mean of what is around each place, up to `r` texels off, twice over: nearly a bell.
fn around(side: usize, l: &[f32], r: usize) -> Vec<f32> {
    let mut l = l.to_vec();
    for _ in 0..4 {
        // Along the rows, and turned over: twice of that is back where it was.
        let mut out = vec![0.0; side * side];
        rows(side, &mut out, |j, row| {
            let from = |i: isize| l[i.rem_euclid(side as isize) as usize * side + j];
            let mut sum: f32 = (-(r as isize)..=r as isize).map(from).sum();
            for (i, x) in row.iter_mut().enumerate() {
                *x = sum / (2 * r + 1) as f32;
                sum += from((i + r + 1) as isize) - from(i as isize - r as isize);
            }
        });
        l = out;
    }
    l
}

/// How dirty the quarry is at this height of its picture (0 at its foot, 1 at its top): clean at the top, black at the foot.
fn dirt_at(v: f32) -> f32 {
    1.0 - smoothstep(MORTAR, 0.95, v)
}

/// A face of the quarry. `stone`: as `halls::STONES`; `side`: how many texels, a power of two; `metres`: how wide it is.
pub fn quarry(stone: usize, face: Face, seed: u32, side: usize, metres: f32) -> Picture {
    let kind = &KINDS[stone];
    let texel = metres / side as f32;
    // So many to a side as makes them about so long: a power of two.
    let lumps = |long: f32| {
        ((metres / long) as usize)
            .next_power_of_two()
            .clamp(1, side)
    };
    let place = |i: usize, j: usize| {
        Vec2::new(
            (i as f32 + 0.5) / side as f32,
            1.0 - (j as f32 + 0.5) / side as f32,
        )
    };

    // Three heaps are enough, each looked at from several places far apart: what all sizes have alike, what lies in beds, and heights.
    let spots = heap(side, [lumps(0.4); 2], 1.0, seed ^ 1);
    // (A wall shows the edges of the beds, a floor is one of them.)
    let beds = heap(
        side,
        [
            lumps(1.6),
            lumps(if face == Face::Walked { 1.6 } else { 0.2 }),
        ],
        0.86,
        seed ^ 2,
    );
    let bumps = heap(side, [lumps(0.3); 2], 0.5, seed ^ 3);
    let of = |l: &[f32], i: usize, j: usize, k: usize| {
        l[((j + k * side * 5 / 16) & (side - 1)) * side + ((i + k * side * 7 / 16) & (side - 1))]
    };

    // ——— What was in it: shells, and the holes that they left ———
    let (mut holes, mut shells) = (vec![0f32; side * side], vec![0f32; side * side]);
    for (l, many, shell) in [
        (&mut holes, kind.holes, false),
        (&mut shells, kind.shells, true),
    ] {
        for c in 0..(many * metres * metres) as i32 {
            let d = |i: i32| unit(hash(c, i, seed ^ if shell { 0x57 } else { 0x31 }));
            let (ci, cj) = ((d(0) * side as f32) as usize, (d(1) * side as f32) as usize);
            // (Some beds are full of them, others have none.)
            if d(2) > 0.3 + 0.9 * of(&beds, ci, cj, 0) {
                continue;
            }
            // Few are large: of five hundred one is as long as ten of the others.
            let long = if shell {
                0.003 + 0.009 * d(3) * d(3)
            } else {
                (0.0012 * (1.0 / (1.0 - 0.99 * d(3))).powf(0.46)).min(0.014)
            };
            let (wide, (sin, cos)) = (long * (0.3 + 0.6 * d(4)), ((d(5) - 0.5) * 1.3).sin_cos());
            let r = (2.2 * long / texel).ceil() as i32 + 1;
            for (x, y) in (-r..=r).flat_map(|y| (-r..=r).map(move |x| (x, y))) {
                let q = Vec2::new(x as f32, y as f32) * texel;
                let q =
                    Vec2::new(q.x * cos + q.y * sin, q.y * cos - q.x * sin) / Vec2::new(long, wide);
                let (i, j) = (
                    (ci as i32 + x) as usize & (side - 1),
                    (cj as i32 + y) as usize & (side - 1),
                );
                let at = &mut l[j * side + i];
                if shell {
                    // A valve seen on its edge: a bow, thicker in its middle.
                    let thick = 0.3 * (1.0 - q.x * q.x);
                    *at = at.max(
                        (1.0 - (q.y - 0.8 * (1.0 - q.x * q.x)).abs() / thick.max(0.01))
                            .clamp(0.0, 1.0)
                            * f32::from(q.x.abs() < 1.0),
                    );
                } else {
                    // Its rim crumbled away, here more and there less.
                    let deep = 1.0 - q.length() * (1.0 + 0.7 * of(&bumps, i * 6, j * 6, 5));
                    *at = at.min(-wide * 0.9 * smoothstep(0.0, 0.7, deep));
                }
            }
        }
    }

    // ——— What was done to it: how it broke, the strokes that dressed it, what has come off since ———
    let grains = (metres / kind.grain.max(1.7 * texel)) as usize;
    let grains = grains.next_power_of_two() as i32 / if grains.is_power_of_two() { 1 } else { 2 };
    let mut relief = vec![0f32; side * side];
    rows(side, &mut relief, |j, row| {
        for (i, h) in row.iter_mut().enumerate() {
            let m = place(i, j) * metres;
            let (own, edge) = grain_at(place(i, j), grains, seed ^ 4);
            let hole = holes[j * side + i];
            let grit = (own - 0.5) * 0.00009 + 0.00007 * edge;
            let flake = of(&bumps, i, j, 1) + 0.1 * of(&bumps, i * 3, j * 3, 6);
            // It came off in a shell: deep along the edge where it was struck, and out again to nothing.
            // (And only here and there: an edge that comes back to where it began is a line on a map.)
            let struck = smoothstep(0.05, 0.5, of(&bumps, i, j, 8));
            let shell = |from: f32| {
                struck
                    * smoothstep(from, from + 0.035, flake)
                    * (-5.0 * (flake - from).max(0.0)).exp()
            };
            *h = match face {
                Face::Broken => {
                    // Broken rock keeps going below the mesh: dissolution
                    // cups with sharp crests, a crack network water has
                    // widened, grains standing out of their matrix. At the
                    // old strength the picture was a marbling on a smooth
                    // wall, however fine its texels.
                    let (_, crack_edge) = grain_at(place(i, j), 24, seed ^ 0x33);
                    let crack = (-crack_edge / 0.05).exp();
                    let cup = of(&bumps, i, j, 9).abs().sqrt();
                    hole + 0.034 * of(&bumps, i, j, 0)
                        + 0.012 * of(&bumps, i * 3, j * 3, 10)
                        + 0.01 * cup
                        - 0.006 * crack
                        - 0.009 * shell(0.35)
                        + 8.0 * grit
                }
                Face::Dressed => {
                    // Strokes lie side by side in bands, each band with its own slant; the hand is never twice the same.
                    let (sin, cos) = (1.2 + 0.25 * of(&bumps, i, j, 2)).sin_cos();
                    let (along, across) = (m.x * cos + m.y * sin, m.y * cos - m.x * sin);
                    let band = along / 0.075 + 0.5 * of(&bumps, i, j, 3);
                    let b = band.floor();
                    let s = across / 0.0062
                        + 7.0 * unit(hash(b as i32, 0, seed ^ 8))
                        + 0.6 * of(&bumps, i, j, 4);
                    let own = unit(hash(s.floor() as i32, b as i32, seed ^ 11));
                    let (x, y) = (2.0 * (s - s.floor()) - 1.0, 2.0 * (band - b) - 1.0);
                    let hit = smoothstep(0.1, 0.5, own)
                        * (0.3 + 0.7 * own)
                        * smoothstep(1.0, 0.5, y.abs() + 0.5 * of(&bumps, i * 3, j * 3, 6))
                        * (1.0 - x * x);
                    let kept = smoothstep(
                        -0.35,
                        0.5,
                        of(&bumps, i, j, 5) + 0.3 * of(&bumps, i * 4, j * 4, 7),
                    );
                    let gone = shell(0.42);
                    hole + 0.0016 * of(&bumps, i, j, 0)
                        - 0.0008 * hit * kept * (1.0 - gone)
                        - 0.0042 * gone
                        + grit
                }
                Face::Walked => {
                    (0.3 * hole).max(-0.0008) + 0.0016 * of(&bumps, i, j, 0) + 0.25 * grit
                        - 0.0016 * shell(0.6)
                }
            };
        }
    });

    // ——— What time left on it: dust in what is hollow, smoke and water over all, a polish on what stands out ———
    let reach = |long: f32| ((long / texel).ceil() as usize).max(1);
    let (near, wide) = (
        around(side, &relief, reach(0.0022)),
        around(side, &relief, reach(0.012)),
    );
    let mut texels = vec![[[0u8; 3]; 3]; side * side];
    rows(side, &mut texels, |j, row| {
        for (i, out) in row.iter_mut().enumerate() {
            let (at, p) = (j * side + i, place(i, j));
            // (Rock goes on for ever: it has no strip of mortar, and is as dirty anywhere as anywhere else.)
            let mortar = p.y < MORTAR && face != Face::Broken;
            let high =
                |x: usize, y: usize| relief[((j + y) & (side - 1)) * side + ((i + x) & (side - 1))];
            let mut slope = Vec2::new(
                high(1, 0) - high(side - 1, 0),
                high(0, side - 1) - high(0, 1),
            ) / (2.0 * texel);
            let hollow = ((near[at] - relief[at]) / 0.0008).clamp(-1.0, 1.0) * 0.5
                + ((wide[at] - relief[at]) / 0.0025).clamp(-1.0, 1.0) * 0.5;
            let (own, edge) = grain_at(p, grains, seed ^ 4);
            let mottled = of(&spots, i, j, 0);
            let mut open = (1.0 - 0.45 * hollow.max(0.0) + 180.0 * holes[at]).clamp(0.1, 1.0);
            let (mut colour, mut rough);
            if mortar {
                // Lime and sand, pressed in by hand.
                let sand = grain_at(p, grains / 2, seed ^ 21).0;
                let lump = |x: usize, y: usize| {
                    of(&spots, i + x, j + y, 2) * 0.00016 + of(&bumps, i + x, j + y, 6) * 0.004
                };
                slope = Vec2::new(lump(1, 0) - lump(0, 0), lump(0, 0) - lump(0, 1)) / texel;
                colour = Vec3::new(0.55, 0.51, 0.44)
                    * (0.95 + 0.07 * mottled)
                    * (1.0 + 0.5 * (sand - 0.5) * smoothstep(0.4, 0.9, sand));
                (rough, open) = (0.95, 0.96);
            } else {
                // Iron went along the beds with the water, and stopped where it dried.
                let bed = of(&beds, i, j, 0);
                let iron = smoothstep(
                    -0.6,
                    1.6,
                    0.5 * of(&beds, i, j, 1) + 0.6 * of(&spots, i, j, 1),
                ) * 0.5;
                colour = Vec3::from(kind.body).lerp(Vec3::from(kind.iron), iron);
                // Of a stone of large grains one sees which is what: quartz lets light through, feldspar is pale, mica is black.
                let tone = if kind.speckle > 0.3 {
                    [-1.3, -0.3, 0.1, 0.45, 0.6][(own * 4.99) as usize]
                } else {
                    2.0 * own - 1.0
                };
                colour *= 1.0 + kind.beds * bed + 0.085 * mottled + kind.speckle * tone
                    - 0.05 * (1.0 - edge);
                if face == Face::Broken {
                    // Broken rock is read by its grains: each stands in its
                    // own tone, its boundary dark, or the wall is marbling.
                    colour *= 1.0 + 0.07 * (2.0 * own - 1.0) - 0.06 * (1.0 - edge);
                }
                colour = colour.lerp(colour * 1.12 + 0.05, shells[at] * 0.75);
                // Smoke and water leave what they carry where air stands still, and in patches; what stands out is washed.
                let dirty = (if face == Face::Broken {
                    0.3
                } else {
                    dirt_at(p.y)
                } * 1.15
                    + 0.16 * of(&spots, i, j, 8)
                    + 0.1 * of(&beds, i, j, 2)
                    + 0.22 * hollow
                    - 0.12)
                    .clamp(0.0, 1.0);
                colour = colour.lerp(Vec3::from(kind.dirt) * (1.0 + 0.1 * mottled), dirty * 0.9);
                rough = kind.rough + 0.05 * hollow + 0.02 * mottled;
                if face == Face::Walked {
                    // Feet polish what stands out, and press dust into what does not.
                    let worn = smoothstep(0.3, -0.3, hollow + 0.12 * of(&spots, i, j, 9));
                    rough = 0.7 - 0.3 * worn + 0.05 * mottled;
                    colour *= 0.82 + 0.1 * worn;
                }
            }
            // (Into a small hollow light goes several times: its colour is darker than what gets there.)
            colour *= 0.6 + 0.4 * open;
            let lean = Vec3::new(-slope.x, -slope.y, 1.0).normalize();
            let byte = |x: f32| (x.clamp(0.0, 1.0) * 255.0 + 0.5) as u8;
            let screen = |c: f32| {
                byte(if c <= 0.003_130_8 {
                    12.92 * c
                } else {
                    1.055 * c.powf(1.0 / 2.4) - 0.055
                })
            };
            *out = [
                colour.to_array().map(screen),
                (lean * 0.5 + 0.5).to_array().map(byte),
                [byte(open), byte(rough), 0],
            ];
        }
    });
    let part = |k: usize| texels.iter().map(|t| t[k]).collect();
    Picture {
        side,
        metres,
        colour: part(0),
        lean: part(1),
        grain: part(2),
    }
}

/// A vertex of a mesh, and where the quarry is that it shows; and by how much it is darker there than its stone is all over.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Shown {
    pub vertex: u32,
    pub at: [f32; 2],
    pub tint: Vec3,
}
/// What of a mesh shows one face of the quarry.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Sheet {
    pub vertices: Vec<Shown>,
    pub indices: Vec<u32>,
}

/// Which way a picture lies on what faces that way: along it, and up it. Beds stay level.
fn way(n: Vec3) -> (Vec3, Vec3) {
    let along = if n.y.abs() > 0.9 {
        Vec3::Z.cross(n)
    } else {
        Vec3::Y.cross(n)
    }
    .normalize_or(Vec3::X);
    (along, n.cross(along))
}

/// Lays a rock that broke over a mesh, from each of six sides.
pub fn cover(mesh: &Mesh, metres: f32) -> Sheet {
    let of = |i: u32, k: usize| Vec3::from_slice(&mesh.vertices[i as usize * STRIDE + k..]);
    let mut out = Sheet::default();
    let mut told: HashMap<(u32, u8), u32> = HashMap::new();
    for t in mesh.indices.as_chunks::<3>().0 {
        let [a, b, c] = t.map(|i| of(i, 0));
        let (side, n) = side_of((b - a).cross(c - a));
        let (along, up) = way(n);
        for i in t {
            let next = out.vertices.len() as u32;
            let at = *told.entry((*i, side)).or_insert(next);
            if at == next {
                let p = of(*i, 0);
                // (None of the six begins where another does.)
                let q = Vec2::new(p.dot(along), p.dot(up)) / metres
                    + Vec2::splat(0.37 * f32::from(side));
                out.vertices.push(Shown {
                    vertex: *i,
                    at: [q.x, 1.0 - q.y],
                    tint: of(*i, 6).min(Vec3::ONE),
                });
            }
            out.indices.push(at);
        }
    }
    out
}
/// Which of the six sides of a box faces that way, and which way that is.
fn side_of(n: Vec3) -> (u8, Vec3) {
    let axis = (1..3).fold(0, |m, i| if n[i].abs() > n[m].abs() { i } else { m });
    let mut own = Vec3::ZERO;
    own[axis] = if n[axis] < 0.0 { -1.0 } else { 1.0 };
    (2 * axis as u8 + u8::from(n[axis] < 0.0), own)
}

/// Cuts every stone of a mesh out of the quarry: where that is as dark as the stone has to be, and nowhere twice. What is dressed, then what
/// is walked upon. A stone is what follows one another in the mesh and has one weight (see `Mesh`): two in a row are to have two.
pub fn cut(mesh: &Mesh, dressed: &Picture, walked: &Picture) -> [Sheet; 2] {
    let of = |i: u32, k: usize| Vec3::from_slice(&mesh.vertices[i as usize * STRIDE + k..]);
    let weight = |i: u32| mesh.vertices[i as usize * STRIDE + 9];
    let corners = |t: &[u32; 3]| t.map(|i| of(i, 0));
    let triangles = mesh.indices.as_chunks::<3>().0;
    // (Its triangles follow one another. Another one far from there may have been given the same weight: of the many stones of a hall two often are.)
    let mut stones: Vec<(u32, Vec<usize>)> = Vec::new();
    for (k, t) in triangles.iter().enumerate() {
        let w = weight(t[0]).min(0.0).to_bits();
        match stones.last_mut() {
            Some((last, own)) if *last == w => own.push(k),
            _ => stones.push((w, vec![k])),
        }
    }
    let mut out = [Sheet::default(), Sheet::default()];
    for (bits, own) in &stones {
        let weight = f32::from_bits(*bits);
        let (mut face, mut area, mut tint, mut middle) = (Vec3::ZERO, 0.0, Vec3::ZERO, Vec3::ZERO);
        for k in own {
            let [a, b, c] = corners(&triangles[*k]);
            let n = (b - a).cross(c - a);
            face += n;
            area += n.length();
            tint += n.length() * triangles[*k].iter().map(|i| of(*i, 6)).sum::<Vec3>() / 3.0;
            middle += n.length() * (a + b + c) / 3.0;
        }
        let (face, tint, middle) = (
            face / area.max(1e-12),
            tint / area.max(1e-12),
            middle / area.max(1e-12),
        );
        let light = |c: Vec3| c.dot(Vec3::new(0.21, 0.72, 0.07));
        // Flat, it is looked at from its front; a drum is unrolled; of anything else each side is, one by one.
        let lime = weight <= -0.5;
        let flat = face.length() > if lime { 0.4 } else { 0.8 };
        let drum = !flat && face.x.hypot(face.z) < 0.12 && own.len() > 60;
        let walked_on = usize::from(flat && face.normalize().y > 0.8);
        let picture = [dressed, walked][walked_on];
        // (As wide as it is on the whole: its picture is drawn out where it is wider, and pressed together where it is not.)
        let radius = if drum {
            own.iter()
                .map(|k| {
                    let [a, b, c] = corners(&triangles[*k]);
                    let out = ((a + b + c) / 3.0 - middle).with_y(0.0).length();
                    out * (b - a).cross(c - a).length()
                })
                .sum::<f32>()
                / area
        } else {
            0.0
        };
        let sides: Vec<u8> = own
            .iter()
            .map(|k| {
                let [a, b, c] = corners(&triangles[*k]);
                if flat || drum {
                    return u8::from(
                        drum && [a, b, c].iter().any(|p| p.x < middle.x && p.z < middle.z)
                            && [a, b, c].iter().any(|p| p.x > middle.x && p.z < middle.z),
                    );
                }
                side_of((b - a).cross(c - a)).0
            })
            .collect();
        let shown = |i: u32, side: u8| -> Vec2 {
            let p = of(i, 0) - middle;
            if drum {
                // (A triangle that goes over the seam behind has its corners on the far side of it.)
                let turn = p.x.atan2(p.z);
                let turn = if side == 1 && turn < 0.0 {
                    turn + std::f32::consts::TAU
                } else {
                    turn
                };
                return Vec2::new(turn * radius, p.y);
            }
            let (along, up) = way(if flat {
                face.normalize_or(Vec3::Y)
            } else {
                let mut n = [0.0; 3];
                n[usize::from(side / 2)] = if side % 2 == 1 { -1.0 } else { 1.0 };
                Vec3::from(n)
            });
            Vec2::new(p.dot(along), p.dot(up))
        };
        let (mut low, mut high) = (Vec2::INFINITY, Vec2::NEG_INFINITY);
        for (k, side) in own.iter().zip(&sides) {
            for i in triangles[*k] {
                let q = shown(i, *side);
                (low, high) = (low.min(q), high.max(q));
            }
        }
        let draw = |k: i32| unit(hash(*bits as i32, k, 0x5E1F));
        // (What is higher than the quarry is shown smaller than it is: nothing of it is to lie outside.)
        let half = (high.y - low.y) / 2.0 / picture.metres;
        let fits = if lime {
            1.0
        } else {
            (ROOM / 2.0 / half.max(1e-9)).min(1.0)
        };
        let start = Vec2::new(
            draw(0),
            if lime {
                MORTAR / 2.0
            } else {
                picture.as_dark_as(light(tint), half * fits, draw(1))
            },
        );
        let sheet = &mut out[walked_on];
        let mut told: HashMap<(u32, u8), u32> = HashMap::new();
        for (k, side) in own.iter().zip(&sides) {
            let t = triangles[*k];
            // A joint is long and narrow: whichever of the four sides of its stone it is on, it lies along the strip of mortar.
            let q = t.map(|i| shown(i, *side));
            let long = q[0].max(q[1]).max(q[2]) - q[0].min(q[1]).min(q[2]);
            let far = (q[0] + q[1] + q[2]) / 3.0 - (low + high) / 2.0;
            let upright = long.y > long.x;
            let side = if lime && flat {
                16 + 2 * u8::from(upright)
                    + u8::from(if upright { far.x > 0.0 } else { far.y > 0.0 })
            } else {
                *side
            };
            for i in t {
                let next = sheet.vertices.len() as u32;
                let at = *told.entry((i, side)).or_insert(next);
                if at == next {
                    let q = shown(i, if side > 15 { 0 } else { side });
                    let edge = if side & 1 == 1 { high } else { low };
                    let q = match side {
                        16 | 17 => Vec2::new(q.x, (q.y - edge.y).clamp(-0.09, 0.09)),
                        18 | 19 => Vec2::new(q.y, (edge.x - q.x).clamp(-0.09, 0.09)),
                        _ if lime => Vec2::new(q.x, q.y.clamp(-0.09, 0.09)),
                        _ => q - Vec2::Y * (low.y + high.y) / 2.0,
                    };
                    let p = start + q * fits / picture.metres;
                    let tint = if lime {
                        of(i, 6)
                    } else {
                        of(i, 6) / tint.max(Vec3::splat(1e-3))
                    };
                    sheet.vertices.push(Shown {
                        vertex: i,
                        at: [p.x, 1.0 - p.y],
                        tint: tint.min(Vec3::ONE),
                    });
                }
                sheet.indices.push(at);
            }
        }
    }
    out
}
impl Picture {
    /// How high in it something of this height (its half, as a part of the picture) has to be cut to be as dark as `light` says, 1 being a clean stone.
    fn as_dark_as(&self, light: f32, half: f32, draw: f32) -> f32 {
        // (`dirt_at` goes evenly enough from the top to the strip of mortar for its opposite to be looked for in steps.)
        let wanted = ((0.92 - light) * 1.1).clamp(0.0, 1.0);
        let y = (0..=64)
            .map(|k| k as f32 / 64.0)
            .min_by(|a, b| {
                (dirt_at(*a) - wanted)
                    .abs()
                    .total_cmp(&(dirt_at(*b) - wanted).abs())
            })
            .unwrap_or(0.5);
        let (low, high) = (MORTAR + FREE + half, 1.0 - FREE - half);
        (y + (draw - 0.5) * 0.12).min(high).max(low)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{dress, halls::Halls};

    /// How bright a texel is, as light is.
    fn light([r, g, b]: [u8; 3]) -> f32 {
        let of = |x: u8| {
            let c = f32::from(x) / 255.0;
            if c <= 0.04045 {
                c / 12.92
            } else {
                ((c + 0.055) / 1.055).powf(2.4)
            }
        };
        0.2126 * of(r) + 0.7152 * of(g) + 0.0722 * of(b)
    }
    /// How much each size counts, from two texels to 128: what is left of a picture made so much smaller, against what is left of it at half that.
    /// (Of two photographs of rock, of Poly Haven, neighbouring sizes are never more than a third apart from 2 to 32 texels: `docs/places.md`.)
    fn by_size(l: &[f32], side: usize) -> Vec<f32> {
        let mean = l.iter().sum::<f32>() / l.len() as f32;
        let (mut l, mut side, mut out) = (l.to_vec(), side, Vec::new());
        while out.len() < 7 {
            let half = side / 2;
            let small: Vec<f32> = (0..half * half)
                .map(|k| {
                    let at = 2 * (k / half) * side + 2 * (k % half);
                    (l[at] + l[at + 1] + l[at + side] + l[at + side + 1]) / 4.0
                })
                .collect();
            let lost = (0..side * side)
                .map(|k| (l[k] - small[k / side / 2 * half + k % side / 2]).powi(2))
                .sum::<f32>();
            out.push((lost / (side * side) as f32).sqrt() / mean);
            (l, side) = (small, half);
        }
        out
    }

    /// What looks worked out has less of the small than of the large. Stone has as much of each.
    #[test]
    fn every_size_has_as_much_contrast_as_any_other() {
        for (stone, face) in
            (0..4).flat_map(|k| [Face::Dressed, Face::Walked, Face::Broken].map(|f| (k, f)))
        {
            let p = quarry(stone, face, 7, 1024, 1.0);
            // (Above the mortar, where the quarry is neither clean nor black.)
            let part: Vec<f32> = (0..512 * 512)
                .map(|k| light(p.colour[(128 + k / 512) * 1024 + 256 + k % 512]))
                .collect();
            let sizes = by_size(&part, 512);
            let (low, high) = sizes
                .iter()
                .fold((f32::INFINITY, 0.0f32), |(a, b), x| (a.min(*x), b.max(*x)));
            assert!(
                low > 0.02 && high < 0.3 && high < 4.0 * low,
                "{stone}, {face:?}: {sizes:.3?}"
            );
            assert!(
                sizes[0] > 0.5 * sizes[4],
                "{stone}, {face:?}: too smooth from near, {sizes:.3?}"
            );
        }
    }

    /// A picture goes on into itself: from its last column to its first there is no more of a step than from any to the next.
    #[test]
    fn a_picture_goes_on_into_itself() {
        let p = quarry(1, Face::Broken, 3, 256, 1.0);
        let step = |a: usize, b: usize, down: bool| -> f32 {
            (0..256)
                .map(|k| {
                    let at = |i: usize| if down { i * 256 + k } else { k * 256 + i };
                    (light(p.colour[at(a)]) - light(p.colour[at(b)])).abs()
                })
                .sum::<f32>()
        };
        for down in [false, true] {
            let inside = (0..255).map(|k| step(k, k + 1, down)).fold(0.0, f32::max);
            assert!(
                step(255, 0, down) <= inside,
                "{down}: {} against {inside}",
                step(255, 0, down)
            );
        }
    }

    /// Two stones that were given the same weight, far from one another, are two; and one that is higher than the quarry lies in it all the same.
    #[test]
    fn a_stone_is_what_follows_one_another_and_lies_in_the_quarry() {
        let mut mesh = Mesh::default();
        let mut slab = |[x, y]: [f32; 2], high: f32, weight: f32| {
            let k = mesh.count();
            for (a, b) in [(0.0, 0.0), (0.8, 0.0), (0.8, high), (0.0, high)] {
                mesh.vertex(Vec3::new(x + a, y + b, 0.0), Vec3::Z, Vec3::ONE, weight);
            }
            mesh.indices.extend([k, k + 1, k + 2, k, k + 2, k + 3]);
        };
        slab([0.0, 0.0], 0.3, -0.372_955);
        slab([1.0, 0.0], 0.3, -0.1);
        slab([38.0, 9.0], 0.3, -0.372_955);
        slab([50.0, 0.0], 9.0, -0.2);
        let p = quarry(1, Face::Dressed, 7, 64, 4.0);
        let [sheet, none] = cut(&mesh, &p, &p);
        assert!(none.indices.is_empty() && sheet.vertices.len() == 16);
        for k in 0..4 {
            // (Each by its own corners, wherever they come in the sheet.)
            let own: Vec<Shown> = (sheet.vertices.iter())
                .filter(|v| v.vertex / 4 == k)
                .copied()
                .collect();
            assert_eq!(own.len(), 4);
            let wide = |f: fn(&Shown) -> f32| {
                own.iter().map(f).fold(f32::NEG_INFINITY, f32::max)
                    - own.iter().map(f).fold(f32::INFINITY, f32::min)
            };
            let (across, up) = (wide(|v| v.at[0]), wide(|v| v.at[1]));
            assert!(
                own.iter()
                    .all(|v| 1.0 - v.at[1] >= MORTAR + FREE - 1e-5 && v.at[1] >= FREE - 1e-5),
                "{k}: {own:?}"
            );
            // As large as it is, or, of the highest one, as large as there is room for.
            assert!(
                if k < 3 {
                    (across - 0.2).abs() < 1e-4 && (up - 0.075).abs() < 1e-4
                } else {
                    (up - ROOM).abs() < 1e-4
                },
                "{k}: {across} by {up}"
            );
        }
    }

    /// Each stone of a hall is cut out where the quarry is as dark as it has to be; none shows any mortar, a joint nothing else; and
    /// a picture is laid as large on all of them.
    #[test]
    fn a_stone_is_cut_where_the_quarry_looks_like_it() {
        let v = serde_json::json!({"id": "d", "seed": 3, "stone": "limestone", "rooms": [[0, 0, 9, 9, 0, 1]], "corridors": []});
        let d = dress::halls::dress(&[Halls::read(&v).unwrap()], &[]);
        let pictures = [Face::Dressed, Face::Walked].map(|f| quarry(1, f, 7, 256, 4.0));
        let (mut joints, mut stones, mut by_tone, mut ways) = (0, 0, Vec::new(), Vec::new());
        for s in d.stands.iter().filter(|s| {
            s.range[0] == 0.0 && d.parts[s.part].matter.surface == Some(dress::Surface::CutStone)
        }) {
            let mesh = &d.parts[s.part].mesh;
            let sheets = cut(mesh, &pictures[0], &pictures[1]);
            assert_eq!(
                sheets.iter().map(|s| s.indices.len()).sum::<usize>(),
                mesh.indices.len()
            );
            for sheet in &sheets {
                for t in sheet.indices.as_chunks::<3>().0 {
                    let own = t.map(|i| sheet.vertices[i as usize]);
                    let place = own.map(|v| mesh.place(v.vertex));
                    let at = own.map(|v| Vec2::from(v.at) * 4.0);
                    let mortar = own.iter().all(|v| 1.0 - v.at[1] < MORTAR);
                    assert!(
                        mortar || own.iter().all(|v| 1.0 - v.at[1] > MORTAR && v.at[1] > 0.0),
                        "{own:?}"
                    );
                    let lime = mesh.vertices[own[0].vertex as usize * STRIDE + 9] <= -0.5;
                    assert_eq!(mortar, lime);
                    ways.push((at[1] - at[0]).length() / (place[1] - place[0]).length().max(1e-4));
                    if lime { joints += 1 } else { stones += 1 }
                }
                // How dark a stone is told to be, and where it was cut.
                let mut told: HashMap<u32, (f32, f32)> = HashMap::new();
                for v in &sheet.vertices {
                    let k = v.vertex as usize * STRIDE;
                    if mesh.vertices[k + 9] > -0.5 {
                        told.entry(mesh.vertices[k + 9].to_bits())
                            .or_insert((mesh.vertices[k + 7], v.at[1]));
                    }
                }
                by_tone.extend(told.into_values());
            }
        }
        assert!(joints > 5000 && stones > 5000, "{joints} and {stones}");
        // (But where a stone is turned, or carved.)
        ways.sort_by(f32::total_cmp);
        let of = |part: f32| ways[(part * (ways.len() - 1) as f32) as usize];
        assert!(
            of(0.1) > 0.7 && of(0.95) < 1.3,
            "{} to {}",
            of(0.1),
            of(0.95)
        );
        by_tone.sort_by(|a, b| a.0.total_cmp(&b.0));
        let mean = |l: &[(f32, f32)]| l.iter().map(|x| x.1).sum::<f32>() / l.len() as f32;
        let quarter = by_tone.len() / 4;
        let (dark, pale) = (mean(&by_tone[..quarter]), mean(&by_tone[3 * quarter..]));
        assert!(
            dark > pale + 0.15,
            "the dark ones are cut at {dark}, and the pale ones at {pale}, from the top"
        );
    }
}
