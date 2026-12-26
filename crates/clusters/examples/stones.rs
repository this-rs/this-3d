//! The surfaces that a page and the native host are compared on: a bumpy stone; and a hilly ground that has places in a picture and
//! is made of two matters. `cargo run --release --example stones -- folder`.
#[path = "../tests/support/mod.rs"]
mod support;

use std::{env, fs, path::Path};
use support::{P, stone};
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
            triangles: &triangles,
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
            triangles: &triangles,
            materials: &materials,
            ..Source::default()
        },
    );
}
