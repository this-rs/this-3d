//! Pictures that are cut into pages: each texel of each level is where it is said to be, and is the mean of what it stands for.
mod support;

use std::io::Cursor;
use support::{Dice, patches, three};
use this_3d_clusters::pictures::{
    Beyond, CutError, Index, NOOKS, OWN, Options, Picture, RIM, Refused, SMALL, Shelf, WIDE, cut,
};
use this_3d_clusters::waves::{self, PLANES, Told, is_whole, opened};

/// Maps with patches of all sizes: each as strong as the others, or, `seen`, the weaker the finer from four texels on, as a lens has them.
fn made(size: [u32; 2], beyond: [Beyond; 2], seed: u64, seen: bool) -> Picture {
    let mut dice = Dice(seed);
    let maps = [(); 9].map(|()| {
        patches(size, &mut dice, |step| match step {
            1 if seen => 0.02,
            2 if seen => 0.08,
            4 if seen => 0.2,
            _ => 0.35,
        })
    });
    let map = |k: usize| three([&maps[k], &maps[k + 1], &maps[k + 2]]);
    let mut bumps = map(3);
    // What leans out of it, and not into it.
    bumps.iter_mut().for_each(|n| n[2] = 128 + n[2] / 2);
    Picture {
        size,
        beyond,
        color: map(0),
        bumps,
        grain: map(6),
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
/// What a texel of a level should say, from every texel of the picture that it stands for.
fn meant(of: &Picture, level: u32, at: [u32; 2]) -> [f64; PLANES] {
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
    let [r, g, b] = color.map(as_told);
    let lean = |x: f64| x * 0.5 + 0.5;
    let rough = (slopes / many).powf(0.25);
    let spread = (1. - agree).max(0.).sqrt();
    let all = [
        r,
        g,
        b,
        grain[2],
        lean(n[0]),
        lean(n[1]),
        rough,
        spread,
        grain[0],
    ];
    all.map(|x| 255. * x)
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

fn cut_to(pictures: &[Picture], quality: f32) -> (Vec<u8>, Index) {
    let mut to = Cursor::new(Vec::new());
    let told = cut(
        pictures,
        Options {
            quality,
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
fn page(bytes: &[u8], (at, long): (u64, u32)) -> Vec<Told> {
    opened(&bytes[at as usize..at as usize + long as usize]).unwrap()
}

/// By how much what is told of each texel is off, of 255: the most of all, and the mean of each plane.
fn off(pictures: &[Picture], quality: f32) -> (f64, [f64; PLANES]) {
    let (bytes, index) = cut_to(pictures, quality);
    let (mut most, mut sums, mut many) = (0_f64, [0.; PLANES], 0.);
    for (own, held) in pictures.iter().zip(&index.pictures) {
        assert_eq!((held.shelf.size, held.beyond), (own.size, own.beyond));
        let mut known = std::collections::HashMap::new();
        for which in 0..held.shelf.pages() {
            let texels = page(&bytes, index.pages[(held.first + which) as usize]);
            assert_eq!(texels.len(), (WIDE * WIDE) as usize);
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
                let mut meant = |x: u32, y: u32| {
                    let texel = [0, 1].map(|k| {
                        let x = i64::from(first[k]) + i64::from([x, y][k]) - i64::from(RIM);
                        within(own.beyond[k], x, i64::from(size[k]))
                    });
                    *known
                        .entry((level, texel))
                        .or_insert_with(|| meant(own, level, texel))
                };
                for y in (0..wide).step_by(3) {
                    for x in (0..wide).step_by(3) {
                        let mut all = meant(x, y);
                        // How much light gets there is told half as fine: by the mean of four, wherever the page has them.
                        let four = [x, x ^ 1, x, x ^ 1].map(|x| x.min(wide - 1));
                        all[PLANES - 1] = (0..4)
                            .map(|k| 0.25 * meant(four[k], y ^ (k as u32 >> 1))[PLANES - 1])
                            .sum();
                        let told = texels[((to[1] + y) * WIDE + to[0] + x) as usize];
                        for k in 0..PLANES {
                            let off = (f64::from(told[k]) - all[k]).abs();
                            most = most.max(off);
                            sums[k] += off;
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
        made([512, 256], [Beyond::Again; 2], 1, true),
        made([64, 256], [Beyond::Mirrored, Beyond::Last], 2, true),
        made([256, 256], [Beyond::Last, Beyond::Mirrored], 3, true),
        made([16, 4], [Beyond::Again; 2], 4, true),
        made([1, 1], [Beyond::Again; 2], 5, true),
    ];
    let (most, mean) = off(&pictures, 100.);
    println!("off by {most:.2} of 255 at the most, {mean:.2?} on the average of each plane");
    // A page that would be too long is told a little more coarsely.
    assert!(
        most < 3. && mean.into_iter().all(|x| x < 0.2),
        "{most} {mean:?}"
    );
}

/// Whoever looks at a part of a picture has few parts of the file to ask for: a square of two, or of four, pages on each side is one of them.
#[test]
fn what_lies_together_on_a_picture_does_so_in_the_file() {
    let (_, index) = cut_to(&[made([1024, 1024], [Beyond::Again; 2], 9, false)], 20.);
    let mut order: Vec<usize> = (0..index.pages.len()).collect();
    order.sort_by_key(|&which| index.pages[which].0);
    // Nothing lies between two of them.
    assert!(order.is_sorted_by(|&a, &b| {
        let ((at, long), (next, _)) = (index.pages[a], index.pages[b]);
        next == at + u64::from(long)
    }));
    let mut rank = vec![0; order.len()];
    for (k, which) in order.into_iter().enumerate() {
        rank[which] = k;
    }
    // Eight pages by eight, then four by four, two by two, and one.
    let mut first = 0;
    for side in [8, 4, 2, 1] {
        for square in [2, 4] {
            for from in (0..side * side).filter(|k| k % side % square + k / side % square == 0) {
                let own = (0..square.min(side) * square.min(side)).map(|k| {
                    rank[first + from + k / square.min(side) * side + k % square.min(side)]
                });
                let (least, most) = own.fold((usize::MAX, 0), |(a, b), k| (a.min(k), b.max(k)));
                assert_eq!(
                    most - least + 1,
                    square.min(side) * square.min(side),
                    "{side}: {from}"
                );
            }
        }
        first += side * side;
    }
}

#[test]
fn a_page_that_is_told_in_less_is_next_to_the_same() {
    let own = made([256, 256], [Beyond::Again; 2], 7, true);
    let (most, mean) = off(std::slice::from_ref(&own), 90.);
    let long = |quality| cut_to(std::slice::from_ref(&own), quality).0.len();
    let (less, all) = (long(90.), long(100.));
    println!(
        "off by {most:.1} at the most, {mean:.2?} on the average; {less} bytes instead of {all}"
    );
    assert!(
        mean.into_iter().all(|x| x < 2.3) && 2 * less < all,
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
    let (bytes, _) = cut_to(&[good], 100.);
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

/// A page tells where each row of its planes begins, and by how many steps: that is looked at before a graphics processor is given it.
#[test]
fn of_a_page_is_known_whether_it_is_whole() {
    let made = made([128, 128], [Beyond::Again; 2], 3, true);
    let texels: Vec<Told> = (0..(WIDE * WIDE) as usize)
        .map(|k| {
            let [x, y] = [k % WIDE as usize, k / WIDE as usize].map(|x| x % 128);
            let [r, g, b] = made.color[y * 128 + x].map(f32::from);
            [r, g, b, 0., 127.5, 127.5, 200., 0., 255.]
        })
        .collect();
    let page = waves::written(&texels, 2.);
    // Three planes are told by waves, and the six others are the same all over.
    assert_eq!(u16::from_le_bytes([page[0], page[1]]), 0b111);
    let halves = |change: &dyn Fn(&mut [u16])| -> Vec<u8> {
        let mut own: Vec<u16> = (page.as_chunks::<2>().0.iter())
            .map(|b| u16::from_le_bytes(*b))
            .collect();
        change(&mut own);
        own.iter().flat_map(|x| x.to_le_bytes()).collect()
    };
    assert!(is_whole(&page) && is_whole(&halves(&|_| ())));
    let last = waves::HEAD + 3 * 18 - 1;
    let end = (page.len() / 2) as u16;
    for (why, own) in [
        ("nothing", Vec::new()),
        ("a byte less", page[..page.len() - 1].to_vec()),
        ("its head alone", page[..4 * 16].to_vec()),
        ("another plane", halves(&|all| all[0] |= 1 << PLANES)),
        ("no step", halves(&|all| all[1] = 0)),
        ("a row in the head", halves(&|all| all[waves::HEAD] = 12)),
        (
            "one before the last",
            halves(&|all| all[last] = all[last - 2]),
        ),
        ("one after the end", halves(&|all| all[last] = end)),
    ] {
        assert!(!is_whole(&own) && opened(&own).is_err(), "{why}");
    }
    // What its rows say may be anything: whoever reads it comes to an end, and to numbers.
    let torn = halves(&|all| {
        let mut dice = Dice(9);
        for half in &mut all[last + 1..] {
            *half = (65536. * dice.between(0., 1.)) as u16;
        }
    });
    let told = opened(&torn).unwrap();
    assert!(told.iter().flatten().all(|x| (0. ..=255.).contains(x)));
}
