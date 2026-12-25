//! Pictures that are cut into pages: each texel of each level is where it is said to be, and is the mean of what it stands for.
use std::io::Cursor;
use this_3d_clusters::pictures::{
    Beyond, CutError, Index, NOOKS, OWN, Options, Picture, RIM, Refused, SHEETS, SMALL, Shelf,
    WIDE, Written, cut, opened,
};

/// Numbers by chance, that are the same each time.
struct Dice(u64);
impl Dice {
    fn next(&mut self) -> f64 {
        self.0 = self
            .0
            .wrapping_mul(6_364_136_223_846_793_005)
            .wrapping_add(1_442_695_040_888_963_407);
        (self.0 >> 33) as f64 / (1_u64 << 31) as f64
    }
}
/// Patches of all sizes, down to a texel: each as strong as the others, or, as a camera sees them, the smaller the weaker, and one going
/// over into the next.
fn made(size: [u32; 2], beyond: [Beyond; 2], seed: u64, seen: bool) -> Picture {
    let mut dice = Dice(seed);
    let many = (size[0] * size[1]) as usize;
    let mut maps = [(); 9].map(|()| vec![0.5; many]);
    for map in &mut maps {
        for step in [1_u32, 2, 4, 8, 16, 32, 64] {
            let [wide, high] = size.map(|side| side.div_ceil(step) + 1);
            let own: Vec<f64> = (0..wide * high).map(|_| dice.next() - 0.5).collect();
            let strong = if seen {
                1.2 * (f64::from(step) / 64.).powf(0.9)
            } else {
                0.35
            };
            for (k, x) in map.iter_mut().enumerate() {
                let at = [k as u32 % size[0], k as u32 / size[0]];
                let [u, v] = at.map(|x| x / step);
                let [s, t] = at.map(|x| {
                    if seen {
                        f64::from(x % step) / f64::from(step)
                    } else {
                        0.
                    }
                });
                let one = |i: u32, j: u32| own[((v + j) * wide + u + i) as usize];
                let row = |j: u32| one(0, j) * (1. - s) + one(1, j) * s;
                *x += strong * (row(0) * (1. - t) + row(1) * t);
            }
        }
    }
    let three = |from: usize| -> Vec<[u8; 3]> {
        (0..many)
            .map(|k| [0, 1, 2].map(|i| (maps[from + i][k].clamp(0., 1.) * 255.) as u8))
            .collect()
    };
    let mut bumps = three(3);
    // What leans out of it, and not into it.
    bumps.iter_mut().for_each(|n| n[2] = 128 + n[2] / 2);
    Picture {
        size,
        beyond,
        color: three(0),
        bumps,
        grain: three(6),
    }
}

fn light(told: u8) -> f64 {
    let x = f64::from(told) / 255.;
    if x <= 0.04045 {
        x / 12.92
    } else {
        ((x + 0.055) / 1.055).powf(2.4)
    }
}
fn as_told(light: f64) -> f64 {
    if light <= 0.0031308 {
        light * 12.92
    } else {
        1.055 * light.powf(1. / 2.4) - 0.055
    }
}
fn unit(n: [f64; 3]) -> [f64; 3] {
    let long = n.iter().map(|x| x * x).sum::<f64>().sqrt();
    n.map(|x| x / long)
}
/// What a texel of a level should say on each of the three sheets, from every texel of the picture that it stands for.
fn meant(of: &Picture, level: u32, at: [u32; 2]) -> [[f64; 3]; 3] {
    let from = [0, 1].map(|k| {
        if of.size[k] >> level > 0 {
            at[k] << level
        } else {
            0
        }
    });
    let to = [0, 1].map(|k| (from[k] + (1 << level)).min(of.size[k]));
    let (mut sums, mut many) = ([[0.; 3]; 3], 0.);
    let mut slopes = 0.;
    for y in from[1]..to[1] {
        for x in from[0]..to[0] {
            let k = (y * of.size[0] + x) as usize;
            let n = unit(of.bumps[k].map(|x| f64::from(x) / 127.5 - 1.));
            let own = [
                of.color[k].map(light),
                n,
                of.grain[k].map(|x| f64::from(x) / 255.),
            ];
            slopes += own[2][1].powi(4);
            for (sum, own) in sums.iter_mut().flatten().zip(own.iter().flatten()) {
                *sum += own;
            }
            many += 1.;
        }
    }
    let [color, lean, grain] = sums.map(|sum| sum.map(|x| x / many));
    let n = unit(lean);
    let agree = lean.iter().map(|x| x * x).sum::<f64>().sqrt();
    [
        color.map(as_told),
        [
            n[0] * 0.5 + 0.5,
            n[1] * 0.5 + 0.5,
            (slopes / many).powf(0.25),
        ],
        [grain[2], grain[0], agree],
    ]
}
/// Which texel is there where one looks beyond the sides, told in another way than the cook does.
fn within(beyond: Beyond, mut x: i64, wide: i64) -> u32 {
    while x < 0 || x >= wide {
        x = match beyond {
            Beyond::Again => x + if x < 0 { wide } else { -wide },
            Beyond::Mirrored => {
                if x < 0 {
                    -1 - x
                } else {
                    2 * wide - 1 - x
                }
            }
            Beyond::Last => {
                if x < 0 {
                    0
                } else {
                    wide - 1
                }
            }
        };
    }
    x as u32
}

fn cut_to(pictures: &[Picture], written: Written) -> (Vec<u8>, Index) {
    let mut to = Cursor::new(Vec::new());
    let told = cut(
        pictures,
        Options {
            written,
            threads: 2,
        },
        &mut to,
    )
    .unwrap();
    let bytes = to.into_inner();
    let index = Index::read(&bytes).unwrap();
    assert_eq!(
        (told.pages as usize, told.bytes as usize),
        (index.pages.len(), bytes.len())
    );
    (bytes, index)
}
fn page(bytes: &[u8], (at, long): (u64, u32)) -> Vec<u8> {
    opened(&bytes[at as usize..at as usize + long as usize]).unwrap()
}

/// By how much each byte of a file is another than it should be: the most of all, and the mean of each sheet.
fn off(pictures: &[Picture], written: Written) -> (f64, [f64; 3]) {
    let (bytes, index) = cut_to(pictures, written);
    let (mut most, mut sums, mut many) = (0_f64, [0.; 3], 0.);
    for (own, held) in pictures.iter().zip(&index.pictures) {
        assert_eq!((held.shelf.size, held.beyond), (own.size, own.beyond));
        let mut known = std::collections::HashMap::new();
        for which in 0..held.shelf.pages() {
            let texels = page(&bytes, index.pages[(held.first + which) as usize]);
            assert_eq!(texels.len(), (4 * SHEETS * WIDE * WIDE) as usize);
            let (level, at) = held.shelf.page(which);
            // What is looked at of it: from which level, from where on, how much of it and where on the page.
            let looks: Vec<(u32, [u32; 2], u32, [u32; 2])> = if level < held.shelf.large() {
                vec![(level, at.map(|k| k * OWN), WIDE, [0, 0])]
            } else {
                (level..held.shelf.levels())
                    .map(|k| {
                        let side = held.shelf.size[0].max(held.shelf.size[1]) >> k;
                        (
                            k,
                            [0, 0],
                            side + 2 * RIM,
                            NOOKS[(SMALL / side).ilog2() as usize],
                        )
                    })
                    .collect()
            };
            for (level, first, wide, to) in looks {
                let size = held.shelf.size_of(level);
                for y in (0..wide).step_by(3) {
                    for x in (0..wide).step_by(3) {
                        let texel = [0, 1].map(|k| {
                            let x = i64::from(first[k]) + i64::from([x, y][k]) - i64::from(RIM);
                            within(own.beyond[k], x, i64::from(size[k]))
                        });
                        let meant = *known
                            .entry((level, texel))
                            .or_insert_with(|| meant(own, level, texel));
                        for sheet in 0..SHEETS {
                            let at = 4
                                * ((to[1] + y) * SHEETS * WIDE + sheet * WIDE + to[0] + x) as usize;
                            for k in 0..3 {
                                let off = (f64::from(texels[at + k])
                                    - 255. * meant[sheet as usize][k].clamp(0., 1.))
                                .abs();
                                most = most.max(off);
                                sums[sheet as usize] += off / 3.;
                            }
                        }
                        many += 1.;
                    }
                }
            }
        }
    }
    (most, sums.map(|x| x / many))
}

#[test]
fn each_texel_of_each_level_is_on_the_page_that_should_have_it() {
    let pictures = [
        made([512, 256], [Beyond::Again; 2], 1, false),
        made([64, 256], [Beyond::Mirrored, Beyond::Last], 2, false),
        made([256, 256], [Beyond::Last, Beyond::Mirrored], 3, false),
        made([16, 4], [Beyond::Again; 2], 4, false),
        made([1, 1], [Beyond::Again; 2], 5, false),
    ];
    let (most, mean) = off(&pictures, Written::Png);
    println!("off by {most:.2} of 255 at the most, {mean:.2?} on the average of each sheet");
    // Half of one for being told by a whole number, and a little for the levels before it that were.
    assert!(most <= 1., "{most}");
}

#[test]
fn a_page_that_is_told_in_less_is_next_to_the_same() {
    let own = made([256, 256], [Beyond::Again; 2], 7, true);
    let (most, mean) = off(std::slice::from_ref(&own), Written::Jpeg(95));
    let long = |written| cut_to(std::slice::from_ref(&own), written).0.len();
    let (less, all) = (long(Written::Jpeg(95)), long(Written::Png));
    println!(
        "off by {most:.1} at the most, {mean:.2?} on the average; {less} bytes instead of {all}"
    );
    assert!(
        mean.into_iter().all(|x| x < 2.3) && 5 * less < 2 * all,
        "{mean:?} {less} {all}"
    );
}

#[test]
fn what_is_no_picture_is_refused_by_name() {
    let refused = |own: Picture| match cut(&[own], Options::default(), &mut Cursor::new(Vec::new()))
    {
        Err(CutError::Refused(why)) => why,
        other => panic!("{other:?}"),
    };
    let good = made([4, 4], [Beyond::Again; 2], 1, false);
    assert_eq!(
        refused(Picture {
            size: [4, 3],
            ..good.clone()
        }),
        Refused::Size([4, 3])
    );
    assert_eq!(
        refused(Picture {
            size: [0, 4],
            ..good.clone()
        }),
        Refused::Size([0, 4])
    );
    assert_eq!(
        refused(Picture {
            size: [1 << 16, 1],
            ..good.clone()
        }),
        Refused::Size([1 << 16, 1])
    );
    let mut short = good.clone();
    short.bumps.pop();
    assert_eq!(refused(short), Refused::Map("bumps"));
    let (bytes, _) = cut_to(&[good], Written::Png);
    let read = |change: &dyn Fn(&mut Vec<u8>)| {
        let mut own = bytes.clone();
        change(&mut own);
        Index::read(&own).unwrap_err()
    };
    assert!(read(&|own| own[0] = 0).contains("not a file of pictures"));
    assert!(read(&|own| own[4] = 9).contains("edition 9"));
    assert!(read(&|own| own.truncate(40)).contains("ends before"));
    assert!(
        read(&|own| own[44] = 3).contains("not known"),
        "{}",
        read(&|own| own[44] = 3)
    );
    assert!(opened(b"nothing").is_err());
    // How many pages a picture has, and which is which.
    let shelf = Shelf::new([1024, 256]).unwrap();
    assert_eq!(
        (shelf.levels(), shelf.large(), shelf.pages()),
        (11, 4, 16 + 4 + 2 + 1 + 1)
    );
    assert_eq!(
        [0, 15, 16, 21, 22, 23].map(|k| shelf.page(k)),
        [
            (0, [0, 0]),
            (0, [7, 1]),
            (1, [0, 0]),
            (2, [1, 0]),
            (3, [0, 0]),
            (4, [0, 0])
        ]
    );
}
