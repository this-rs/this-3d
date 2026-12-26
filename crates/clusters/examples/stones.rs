//! The surfaces that a page and the native host are compared on: a bumpy stone; a hilly ground that is made of two matters, with a picture
//! for each; and an arm that bends. `cargo run --release --example stones -- folder`.
#[path = "../tests/support/arm.rs"]
#[allow(dead_code)]
mod arm;
#[path = "../tests/support/mod.rs"]
mod support;

use std::{env, fs, path::Path};
use support::{Dice, P, patches, stone, three};
use this_3d_clusters::pictures::{self, Picture};
use this_3d_clusters::{Options, Source, cook};

fn main() {
    let folder = env::args().nth(1).expect("a folder to write to");
    let folder = Path::new(&folder);
    fs::create_dir_all(folder).expect("a folder");
    let write = |name: &str, source: Source<'_>| {
        let packed = cook(&source, Options::default()).expect("a surface");
        let told = (packed.words[13], packed.words[5], packed.words[12]);
        println!(
            "{name}: {} triangles, {} clusters in {} levels",
            told.0, told.1, told.2
        );
        fs::write(folder.join(name), packed.bytes()).expect("a place to write");
    };
    let (positions, triangles) = stone(76, 6);
    write(
        "stone.clus",
        Source {
            positions: &positions,
            tangents: &[],
            triangles: &triangles,
            ..Source::default()
        },
    );
    let (positions, triangles, skins) = arm::arm(48, 160);
    write(
        "arm.clus",
        Source {
            positions: &positions,
            triangles: &triangles,
            skins: &skins,
            ..Source::default()
        },
    );
    let n = 150_u32;
    let at = |k: u32| (k as f32 / n as f32 - 0.5) * 6.;
    let high =
        |x: f32, z: f32| 0.4 * (1.7 * x).sin() * (1.3 * z).cos() + 0.03 * (23. * x + 5. * z).sin();
    let (mut positions, mut uvs) = (Vec::<P>::new(), Vec::new());
    for z in 0..=n {
        for x in 0..=n {
            positions.push([at(x), high(at(x), at(z)), at(z)]);
            uvs.push([x as f32 / 10., z as f32 / 10.]);
        }
    }
    let (mut triangles, mut materials) = (Vec::new(), Vec::new());
    for z in 0..n {
        for x in 0..n {
            let a = z * (n + 1) + x;
            triangles.push([a, a + n + 1, a + 1]);
            triangles.push([a + 1, a + n + 1, a + n + 2]);
            // A path that winds through it.
            let path = (x as f32 - 75. - 22. * (z as f32 / 19.).sin()).abs() < 9.;
            materials.extend([u16::from(path); 2]);
        }
    }
    write(
        "ground.clus",
        Source {
            positions: &positions,
            uvs: &uvs,
            tangents: &[],
            triangles: &triangles,
            materials: &materials,
            ..Source::default()
        },
    );
    // One with everything that a picture can tell, and one of a colour that goes on for ever.
    let mut dice = Dice(8);
    let mut map = |side: u32, by: f32| {
        patches(
            [side; 2],
            &mut dice,
            |step| if step == 1 { 0.1 } else { by },
        )
    };
    let side = 1024;
    let high = map(side, 0.3);
    let bumps = (0..high.len())
        .map(|k| {
            let one = |by: usize| high[(k + by) % high.len()] - high[k];
            let (x, y) = (-4. * one(1), 4. * one(side as usize));
            let long = (x * x + y * y + 1.).sqrt();
            [x / long, y / long, 1. / long].map(|n| ((n * 0.5 + 0.5) * 255. + 0.5) as u8)
        })
        .collect();
    let colour = |own: &[f32], [r, g, b]: P| {
        let one = |by: f32| own.iter().map(|x| x * by).collect::<Vec<_>>();
        three([&one(r), &one(g), &one(b)])
    };
    let grain = [map(side, 0.2), map(side, 0.3), map(side, 0.1)];
    let own = [
        Picture {
            size: [side; 2],
            color: colour(&map(side, 0.35), [0.9, 1.1, 0.7]),
            bumps,
            grain: three([&grain[0], &grain[1], &grain[2]]),
            ..Picture::default()
        },
        Picture {
            size: [512, 256],
            color: colour(
                &patches([512, 256], &mut Dice(9), |_| 0.25),
                [1.3, 1.1, 0.9],
            ),
            ..Picture::default()
        },
    ];
    let mut to = fs::File::create(folder.join("ground.pics")).expect("a place to write");
    let told = pictures::cut(&own, pictures::Options::default(), &mut to).expect("a file");
    println!("ground.pics: {} pages in {} bytes", told.pages, told.bytes);
}
