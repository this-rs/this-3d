//! A temple in ruins for `experiments/temple`: seven thousand stones, cut from seventeen that are told to a few millimetres, on a ground that goes on to the
//! horizon, with the pictures that lie on them and the fires that stand among them; and for who walks there, how high the ground is and what is in the way.
//! `cargo run --release --example temple -- folder [step in millimetres]`.
mod paint;
mod shapes;

use serde_json::{Value, json};
use shapes::{P, Shape, Worn, bumps, noise, smooth};
use std::{fs, path::Path, time::Instant};
use this_3d_clusters::{Options, Source, cook, pictures};

struct Dice(u64);
impl Dice {
    fn next(&mut self) -> f32 {
        self.0 = self
            .0
            .wrapping_mul(6_364_136_223_846_793_005)
            .wrapping_add(1_442_695_040_888_963_407);
        ((self.0 >> 40) as f32) / 16_777_216.
    }
    fn between(&mut self, a: f32, b: f32) -> f32 {
        a + (b - a) * self.next()
    }
}

struct Yard {
    folder: String,
    surfaces: Vec<Value>,
    things: Vec<Value>,
    in_place: u64,
    unique: u64,
    bytes: u64,
}
impl Yard {
    fn cut(&mut self, name: &str, mut shape: Shape, matters: Option<Vec<u16>>) -> usize {
        let began = Instant::now();
        let at = |v: u32| shape.places[v as usize];
        let volume: f64 = shape
            .triangles
            .iter()
            .map(|t| {
                let [a, b, c] = t.map(at).map(|p| p.map(f64::from));
                a[0] * (b[1] * c[2] - b[2] * c[1])
                    + a[1] * (b[2] * c[0] - b[0] * c[2])
                    + a[2] * (b[0] * c[1] - b[1] * c[0])
            })
            .sum::<f64>()
            / 6.;
        if volume < 0. && name != "ground" && name != "hills" {
            shape.triangles.iter_mut().for_each(|t| t.swap(1, 2));
        }
        let source = Source {
            positions: &shape.places,
            uvs: &shape.laid,
            triangles: &shape.triangles,
            materials: matters.as_deref().unwrap_or(&[]),
            ..Source::default()
        };
        let told = cook(&source, Options::default()).expect(name);
        let bytes: Vec<u8> = told.words.iter().flat_map(|w| w.to_le_bytes()).collect();
        println!(
            "{name}: {} triangles, volume {volume:.3}, closed {}, {:.1} MB, {:.1} s",
            shape.triangles.len(),
            told.words[23],
            bytes.len() as f64 / 1e6,
            began.elapsed().as_secs_f32()
        );
        fs::write(Path::new(&self.folder).join(format!("{name}.bin")), &bytes).expect("a file");
        self.unique += shape.triangles.len() as u64;
        self.bytes += bytes.len() as u64;
        self.surfaces
            .push(json!({"name": name, "triangles": shape.triangles.len(), "bytes": bytes.len()}));
        self.surfaces.len() - 1
    }
    /// Stands somewhere, turned by a quaternion.
    fn put(&mut self, surface: usize, matter: usize, at: P, turn: [f32; 4], scale: f32) {
        self.in_place += self.surfaces[surface]["triangles"].as_u64().unwrap_or(0);
        let round = |x: f32| (x * 1e4).round() / 1e4;
        let mut told = vec![surface as f32, matter as f32];
        told.extend(at.iter().chain(&turn).map(|x| round(*x)));
        told.push(round(scale));
        self.things.push(json!(told));
    }
}
fn about(axis: P, turn: f32) -> [f32; 4] {
    let l = axis.iter().map(|x| x * x).sum::<f32>().sqrt();
    let (s, c) = (turn / 2.).sin_cos();
    [axis[0] / l * s, axis[1] / l * s, axis[2] / l * s, c]
}
fn upright(turn: f32) -> [f32; 4] {
    about([0., 1., 0.], turn)
}

/// How high the ground is: flat around the temple, and hills farther away.
fn ground(x: f32, z: f32) -> f32 {
    let far = (x * x + z * z).sqrt();
    let open = smooth(17., 60., far);
    0.05 * bumps([x, 0.3, z], 3., 0.4) + open * (1.6 * bumps([x, 5., z], 34., 4.) + 0.9) - 0.02
        + 26. * smooth(70., 300., far) * (0.55 + 0.75 * bumps([x, 9., z], 170., 12.))
}

fn main() {
    let folder = std::env::args().nth(1).expect("a folder to write to");
    let step = std::env::args()
        .nth(2)
        .map_or(9., |s| s.parse::<f32>().expect("a number"))
        / 1000.;
    fs::create_dir_all(&folder).expect("a folder");
    let mut own = Yard {
        folder: folder.clone(),
        surfaces: vec![],
        things: vec![],
        in_place: 0,
        unique: 0,
        bytes: 0,
    };
    let age = |seed: f32, edges: f32, deep: f32| Worn { seed, edges, deep };
    let whole = |_: f32, _: f32| 1.;
    // A drum of a column is a tenth part of the ratio by which the next one is smaller.
    let (wide, tall, taper) = (0.64_f32, 1.06_f32, 0.955_f32);
    let drum = |c: f32| {
        vec![
            [0., 0.],
            [wide - c, 0.],
            [wide, c],
            [wide * taper + c * 0.05, tall - c],
            [wide * taper - c, tall],
            [0., tall],
        ]
    };
    let around = |s: f32| ((std::f32::consts::TAU * wide / s / 20.).round() as usize * 20).max(160);
    let drums = [
        own.cut(
            "drum-a",
            Shape::turned(
                &drum(0.012),
                around(step),
                20.,
                step,
                age(1., 0.34, 0.055),
                whole,
            ),
            None,
        ),
        own.cut(
            "drum-b",
            Shape::turned(
                &drum(0.016),
                around(step),
                20.,
                step,
                age(2.3, 0.55, 0.085),
                whole,
            ),
            None,
        ),
    ];
    let broken = own.cut(
        "drum-broken",
        Shape::turned(
            &drum(0.02),
            around(step),
            20.,
            step,
            age(4.1, 0.6, 0.09),
            |x, z| {
                (0.62 + 0.42 * x + 0.2 * z + 0.32 * bumps([x, 3.3, z], 0.5, 0.03)).clamp(0.16, 1.)
            },
        ),
        None,
    );
    let bell = [
        [0., 0.],
        [0.50, 0.],
        [0.515, 0.03],
        [0.505, 0.05],
        [0.53, 0.07],
        [0.62, 0.17],
        [0.72, 0.25],
        [0.745, 0.30],
        [0.72, 0.335],
        [0., 0.335],
    ];
    let bell = own.cut(
        "bell",
        Shape::turned(
            &bell,
            around(step * 1.2),
            0.,
            step * 1.2,
            age(5.2, 0.4, 0.05),
            whole,
        ),
        None,
    );
    let half = |a: f32, b: f32, c: f32| [a / 2., b / 2., c / 2.];
    let slab = own.cut(
        "slab",
        Shape::block(half(1.5, 0.22, 1.5), step * 1.25, age(6.4, 0.35, 0.06)),
        None,
    );
    let beam = own.cut(
        "beam",
        Shape::block(half(2.44, 0.74, 0.92), step * 1.35, age(7.7, 0.42, 0.10)),
        None,
    );
    let blocks = [
        own.cut(
            "block-a",
            Shape::block(half(1.22, 0.56, 0.62), step, age(8.1, 0.36, 0.06)),
            None,
        ),
        own.cut(
            "block-b",
            Shape::block(half(1.22, 0.56, 0.62), step, age(9.6, 0.5, 0.09)),
            None,
        ),
        own.cut(
            "block-c",
            Shape::block(half(1.22, 0.56, 0.62), step, age(10.9, 0.62, 0.13)),
            None,
        ),
    ];
    let boulders = [
        own.cut(
            "boulder-a",
            Shape::boulder((0.55 / step) as usize, 3.1),
            None,
        ),
        own.cut(
            "boulder-b",
            Shape::boulder((0.55 / step) as usize, 8.7),
            None,
        ),
    ];
    let line = [
        [0., 0.],
        [0.17, 0.],
        [0.175, 0.03],
        [0.13, 0.06],
        [0.055, 0.12],
        [0.05, 0.24],
        [0.09, 0.31],
        [0.20, 0.36],
        [0.27, 0.45],
        [0.275, 0.49],
        [0.245, 0.49],
        [0.17, 0.42],
        [0., 0.40],
    ];
    let bowl = own.cut(
        "bowl",
        Shape::turned(&line, 128, 0., 0.010, age(11.3, 0.25, 0.02), whole),
        None,
    );
    let ground_ = own.cut(
        "ground",
        Shape::ground(72., (72. / 0.14) as usize, 3., ground),
        None,
    );
    // The hills begin where the ground ends.
    let mut hills = Shape::ground(700., 280, 3., |x, z| {
        ground(x, z) - 0.25 * smooth(40., 34., x.abs().max(z.abs()))
    });
    let places = std::mem::take(&mut hills.places);
    hills.triangles.retain(|t| {
        t.iter().any(|v| {
            let p = places[*v as usize];
            p[0].abs() > 35.5 || p[2].abs() > 35.5
        })
    });
    hills.places = places;
    let hills = own.cut("hills", hills, None);
    let mut dice = Dice(20_261_226);

    // Matters: 0 the ground, and stones of six tints from 1 on.
    own.put(ground_, 0, [0.; 3], upright(0.), 1.);
    own.put(hills, 0, [0.; 3], upright(0.), 1.);
    let tint = |dice: &mut Dice| 1 + (dice.next() * 5.999) as usize;
    let quarter =
        |dice: &mut Dice| upright((dice.next() * 4.).floor() * std::f32::consts::FRAC_PI_2);

    // Three steps and the floor. The floor is 9 by 17 slabs.
    let (nx, nz, one) = (9_i32, 17_i32, 1.51_f32);
    // How high one stands on it.
    let floor = 0.968_f32;
    for level in 0..3 {
        let (x, z, y) = (
            nx + 2 * (2 - level),
            nz + 2 * (2 - level),
            0.11 + 0.327 * level as f32,
        );
        for i in 0..x {
            for j in 0..z {
                // Below the floor only what shows of it.
                let rim = i.min(x - 1 - i).min(j).min(z - 1 - j);
                if level < 2 && rim > 1 {
                    continue;
                }
                let at = [
                    (i as f32 - (x - 1) as f32 / 2.)
                        * one
                        * if level < 2 {
                            0.9 + 0.02 * level as f32
                        } else {
                            1.
                        },
                    y + dice.between(-0.012, 0.012),
                    (j as f32 - (z - 1) as f32 / 2.)
                        * one
                        * if level < 2 {
                            0.955 + 0.01 * level as f32
                        } else {
                            1.
                        },
                ];
                let turn = quarter(&mut dice);
                // Three that nothing goes by: without them all that comes after would lie elsewhere.
                (0..3).for_each(|_| {
                    dice.next();
                });
                let tone = tint(&mut dice);
                own.put(slab, tone, [at[0], at[1] + 0.11, at[2]], turn, 1.);
            }
        }
    }

    // Columns around it, five drums and what bears the beams. Some lost their head, and some lie on the ground.
    let (cx, cz) = (6_i32, 11_i32);
    let (wx, wz) = (
        (nx - 1) as f32 * one / 2. - 0.05,
        (nz - 1) as f32 * one / 2. - 0.05,
    );
    let place = |i: i32, j: i32| {
        [
            (2. * i as f32 / (cx - 1) as f32 - 1.) * wx,
            (2. * j as f32 / (cz - 1) as f32 - 1.) * wz,
        ]
    };
    let mut stands = std::collections::HashMap::new();
    let mut lamps: Vec<P> = Vec::new();
    for i in 0..cx {
        for j in 0..cz {
            if i > 0 && i < cx - 1 && j > 0 && j < cz - 1 {
                continue;
            }
            let [x, z] = place(i, j);
            // More of it is left at one end.
            let luck = dice.next() + 0.55 * (z / wz) + if i == 0 { 0.12 } else { 0. };
            let many = if luck > 0.12 {
                5
            } else if luck > -0.12 {
                2 + (dice.next() * 3.) as i32
            } else {
                (dice.next() * 2.2) as i32
            };
            let (mut y, mut scale) = (floor, 1_f32);
            let tone = tint(&mut dice);
            for k in 0..many {
                let which = drums[(dice.next() * 1.999) as usize];
                let turn = (dice.next() * 20.).floor() * std::f32::consts::TAU / 20.;
                let aside = if many < 5 { 0.02 * k as f32 } else { 0.004 };
                own.put(
                    which,
                    if dice.next() < 0.7 {
                        tone
                    } else {
                        tint(&mut dice)
                    },
                    [
                        x + dice.between(-aside, aside),
                        y,
                        z + dice.between(-aside, aside),
                    ],
                    upright(turn),
                    scale,
                );
                y += tall * scale;
                scale *= taper;
            }
            if many == 5 {
                own.put(
                    bell,
                    tone,
                    [x, y - 0.004, z],
                    upright(dice.next() * 6.3),
                    1.,
                );
                own.put(slab, tone, [x, y + 0.331 + 0.11, z], quarter(&mut dice), 1.);
                stands.insert((i, j), y + 0.331 + 0.21);
            } else {
                own.put(broken, tone, [x, y, z], upright(dice.next() * 6.3), scale);
                // What fell from it.
                let out = if i == 0 {
                    [-1., 0.]
                } else if i == cx - 1 {
                    [1., 0.]
                } else {
                    [0., if j == 0 { -1. } else { 1. }]
                };
                for k in 0..(5 - many).min(3) {
                    let far = 4.0 + 1.35 * k as f32 + dice.between(-0.2, 0.2);
                    let (px, pz) = (x + out[0] * far, z + out[1] * far + dice.between(-0.7, 0.7));
                    let which = drums[(dice.next() * 1.999) as usize];
                    let turn = about(
                        [out[1], 0., -out[0]],
                        std::f32::consts::FRAC_PI_2 + dice.between(-0.05, 0.05),
                    );
                    own.put(
                        which,
                        tint(&mut dice),
                        [px, ground(px, pz) + 0.57, pz],
                        turn,
                        0.92,
                    );
                }
            }
        }
    }
    // Beams, from one column to the next where both stand.
    for (&(i, j), &y) in &stands {
        for (di, dj) in [(1, 0), (0, 1)] {
            let next = (i + di, j + dj);
            let edge = if di == 1 {
                j == 0 || j == cz - 1
            } else {
                i == 0 || i == cx - 1
            };
            if !edge || !stands.contains_key(&next) {
                continue;
            }
            let ([ax, az], [bx, bz]) = (place(i, j), place(next.0, next.1));
            let long = ((ax - bx).powi(2) + (az - bz).powi(2)).sqrt();
            let turn = if di == 1 {
                0.
            } else {
                std::f32::consts::FRAC_PI_2
            };
            // As long as the gap is: two halves that lie over one another do for what is longer.
            let scale = long / 2.44;
            let seed = noise([i as f32 * 3.7, j as f32 * 1.3, 0.4]);
            own.put(
                beam,
                1 + ((seed + 1.) * 2.9) as usize,
                [(ax + bx) / 2., y + 0.37 * scale, (az + bz) / 2.],
                upright(turn),
                scale,
            );
        }
    }

    // Walls within, of which more is left at that end too, with a door.
    let (rx, rz) = (3.35_f32, 8.4_f32);
    let course = 0.565_f32;
    for side in 0..4 {
        let (long, across) = if side < 2 { (rz, rx) } else { (rx, rz) };
        let many = (2. * long / 1.235).round() as i32;
        for row in 0..9 {
            for k in 0..=many {
                let s = (k as f32 + if row % 2 == 1 { 0.5 } else { 0. }) * 2. * long / many as f32
                    - long;
                if s.abs() > long + 0.35 {
                    continue;
                }
                let (x, z, turn) = match side {
                    0 => (-across, s, std::f32::consts::FRAC_PI_2),
                    1 => (across, s, std::f32::consts::FRAC_PI_2),
                    2 => (s, -across, 0.),
                    _ => (s, across, 0.),
                };
                if side == 3 && s.abs() < 1.15 && row < 6 {
                    continue;
                }
                let left = 4.6 + 3.4 * (z / rz) + 5.5 * bumps([x * 0.7, 1.7, z * 0.7], 3.2, 0.8);
                if (row as f32) > left {
                    continue;
                }
                let which = blocks
                    [((dice.next() + 0.35 * (row as f32 / left.max(0.5))) * 2.2) as usize % 3];
                let flip = if dice.next() < 0.5 {
                    std::f32::consts::PI
                } else {
                    0.
                };
                own.put(
                    which,
                    tint(&mut dice),
                    [
                        x + dice.between(-0.008, 0.008),
                        floor + 0.28 + course * row as f32,
                        z + dice.between(-0.008, 0.008),
                    ],
                    upright(turn + flip),
                    1.,
                );
            }
        }
    }

    // What fell from the walls and the roof, around it and within; and stones, from a metre down to a pebble.
    let turned = |dice: &mut Dice| {
        let axis = [
            dice.between(-1., 1.),
            dice.between(-1., 1.),
            dice.between(-1., 1.),
        ];
        about(axis, dice.between(0., 3.1))
    };
    for _ in 0..90 {
        let a = dice.between(0., std::f32::consts::TAU);
        let far = dice.between(1.25, 2.0);
        let (x, z) = (a.cos() * 7.6 * far, a.sin() * 13.6 * far);
        let which = blocks[1 + (dice.next() * 1.999) as usize];
        let scale = dice.between(0.55, 1.);
        let turn = turned(&mut dice);
        own.put(
            which,
            tint(&mut dice),
            [x, ground(x, z) + 0.17 * scale, z],
            turn,
            scale,
        );
    }
    for _ in 0..46 {
        let (x, z) = (dice.between(-2.6, 2.6), dice.between(-7.4, 6.4));
        let scale = dice.between(0.25, 0.8);
        let turn = turned(&mut dice);
        own.put(
            blocks[2],
            tint(&mut dice),
            [x, floor + 0.2 * scale, z],
            turn,
            scale,
        );
    }
    for k in 0..5200 {
        let a = dice.between(0., std::f32::consts::TAU);
        let far = 10. + 25. * dice.next().powf(1.4);
        let (x, z) = (a.cos() * far * 0.8, a.sin() * far * 1.12);
        if x.abs() < 9.4 && z.abs() < 15.6 {
            continue;
        }
        let scale = if k < 160 {
            dice.between(0.35, 1.5)
        } else {
            0.035 + 0.24 * dice.next().powi(4)
        };
        let turn = turned(&mut dice);
        let which = boulders[(dice.next() * 1.999) as usize];
        own.put(
            which,
            tint(&mut dice),
            [x, ground(x, z) + 0.12 * scale, z],
            turn,
            scale,
        );
    }
    for _ in 0..900 {
        let (x, z) = (dice.between(-6.7, 6.7), dice.between(-12.7, 12.7));
        let turn = turned(&mut dice);
        own.put(
            boulders[(dice.next() * 1.999) as usize],
            tint(&mut dice),
            [x, floor + 0.01, z],
            turn,
            0.02 + 0.13 * dice.next().powi(4),
        );
    }

    // Lamps: between the columns, along the walls, and on the way up to it.
    for j in 0..(cz - 1) {
        for i in [0, cx - 1] {
            let ([x, z], [_, z1]) = (place(i, j), place(i, j + 1));
            lamps.push([x * 0.97, floor, (z + z1) / 2.]);
        }
    }
    for i in 0..(cx - 1) {
        for j in [0, cz - 1] {
            if j == cz - 1 && i == (cx - 1) / 2 {
                continue;
            }
            let ([x, z], [x1, _]) = (place(i, j), place(i + 1, j));
            lamps.push([(x + x1) / 2., floor, z * 0.985]);
        }
    }
    for j in 0..6 {
        for x in [-2.45, 2.45] {
            lamps.push([x, floor, -7. + 2.7 * j as f32]);
        }
    }
    for k in 0..9 {
        for x in [-1.9, 1.9] {
            let z = 16.6 + 2.1 * k as f32;
            lamps.push([x, ground(x, z), z]);
        }
    }
    for k in 0..14 {
        let a = 0.5 + 0.42 * k as f32;
        let (x, z) = (-a.cos() * 13.5, -a.sin() * 18.5);
        lamps.push([x, ground(x, z), z]);
    }
    // Each is a bowl of stone on a foot, with embers in it.
    for (k, &[x, y, z]) in lamps.iter().enumerate() {
        own.put(
            bowl,
            tint(&mut dice),
            [x, y - 0.01, z],
            upright(k as f32),
            1.,
        );
        // Coal, that glows the more the deeper it lies in the heap.
        for n in 0..26 {
            let (r, turn) = (
                0.215 * dice.next().sqrt(),
                std::f32::consts::TAU * dice.next(),
            );
            let up = 0.425 + 0.075 * (1. - (r / 0.22).powi(2)) + 0.03 * dice.next();
            let hot = 1. - r / 0.22 + dice.between(-0.4, 0.3);
            let matter = 7 + [0.1, 0.4, 0.75].iter().filter(|x| hot > **x).count();
            let lies = about(
                [dice.between(-1., 1.), dice.between(-1., 1.), 0.3],
                6. * dice.next(),
            );
            own.put(
                boulders[n % 2],
                matter,
                [x + r * turn.cos(), y + up, z + r * turn.sin()],
                lies,
                dice.between(0.055, 0.1),
            );
        }
    }
    let told = |p: &Path| fs::metadata(p).map_or(0, |m| m.len());
    let began = Instant::now();
    let pics = Path::new(&folder).join("pictures.bin");
    let mut to = fs::File::create(&pics).expect("a file");
    let quality = pictures::Options {
        quality: 82.,
        ..Default::default()
    };
    pictures::cut(&[paint::earth(), paint::stone()], quality, &mut to).expect("pictures");
    println!(
        "pictures: {:.1} MB, {:.1} s",
        told(&pics) as f64 / 1e6,
        began.elapsed().as_secs_f32()
    );
    println!(
        "{} things, {} triangles unlike one another, {} in place, {:.1} MB",
        own.things.len(),
        own.unique,
        own.in_place,
        own.bytes as f64 / 1e6
    );
    // For who walks there: how high the ground is, in centimetres, each half metre; what is round and in the way; and the walls.
    let high: Vec<i32> = (0..145 * 145)
        .map(|k| {
            (100. * ground((k % 145) as f32 * 0.5 - 36., (k / 145) as f32 * 0.5 - 36.)).round()
                as i32
        })
        .collect();
    let mut round: Vec<[f32; 3]> = lamps.iter().map(|&[x, _, z]| [x, z, 0.30]).collect();
    for i in 0..cx {
        for j in 0..cz {
            if i > 0 && i < cx - 1 && j > 0 && j < cz - 1 {
                continue;
            }
            let [x, z] = place(i, j);
            round.push([x, z, 0.62]);
        }
    }
    let round: Vec<[f32; 3]> = round
        .iter()
        .map(|own| own.map(|x| (x * 100.).round() / 100.))
        .collect();
    let walls = [
        [-rx - 0.3, -rz - 0.3, -rx + 0.3, rz + 0.3],
        [rx - 0.3, -rz - 0.3, rx + 0.3, rz + 0.3],
        [-rx, -rz - 0.3, rx, -rz + 0.3],
        [-rx, rz - 0.3, -1.05, rz + 0.3],
        [1.05, rz - 0.3, rx, rz + 0.3],
    ];
    let scene = json!({"surfaces": own.surfaces, "things": own.things, "lamps": lamps, "unique": own.unique, "inPlace": own.in_place, "pictureBytes": told(&pics), "ground": high, "round": round, "walls": walls});
    fs::write(Path::new(&folder).join("ruins.json"), scene.to_string()).expect("a file");
}
