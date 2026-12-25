//! A plot of ground with a picture of any size on it, for `experiments/engines/plots.mjs`: as clusters and pages for this engine, and for
//! others as a mesh, with the same picture as files of each size that they may be able to hold.
//! `cargo run --release --example plots -- folder [side]`.
#[path = "../tests/support/mod.rs"]
mod support;

use std::{env, fs, path::Path, time::Instant};
use support::{Dice, P, patches, three};
use this_3d_clusters::pictures::{self, Picture};
use this_3d_clusters::{Options, Source, cook};

/// How many metres a plot is wide, and in how many squares each side of it goes.
const WIDE: f32 = 8.;
const SQUARES: u32 = 96;

/// It is flat along its sides, so that any two fit together.
fn high(x: f32, z: f32) -> f32 {
    let side = |x: f32| (std::f32::consts::PI * (x / WIDE + 0.5)).sin().powi(2);
    let hills = (1.3 * x + 0.7).sin() * (1.1 * z - 0.4).cos() + 0.4 * (2.9 * x - 1.7 * z).sin();
    0.35 * side(x) * side(z) * hills
}

fn main() {
    let folder = env::args().nth(1).expect("a folder to write to");
    let side: u32 = env::args()
        .nth(2)
        .map_or(8192, |told| told.parse().expect("a side"));
    let folder = Path::new(&folder);
    fs::create_dir_all(folder).expect("a folder");
    let began = Instant::now();
    let place = |k: u32| WIDE * (k as f32 / SQUARES as f32 - 0.5);
    let row = SQUARES + 1;
    let at = |k: u32| (place(k % row), place(k / row));
    let positions: Vec<P> = (0..row * row)
        .map(|k| {
            let (x, z) = at(k);
            [x, high(x, z), z]
        })
        .collect();
    let normals: Vec<P> = (0..row * row)
        .map(|k| {
            let ((x, z), e) = (at(k), 1e-2);
            let (a, b) = (
                (high(x - e, z) - high(x + e, z)) / (2. * e),
                (high(x, z - e) - high(x, z + e)) / (2. * e),
            );
            let long = (a * a + b * b + 1.).sqrt();
            [a / long, 1. / long, b / long]
        })
        .collect();
    let uvs: Vec<[f32; 2]> = (0..row * row)
        .map(|k| [k % row, k / row].map(|k| k as f32 / SQUARES as f32))
        .collect();
    let triangles: Vec<[u32; 3]> = (0..SQUARES * SQUARES)
        .flat_map(|k| {
            let a = k / SQUARES * row + k % SQUARES;
            [[a, a + row, a + row + 1], [a, a + row + 1, a + 1]]
        })
        .collect();
    let source = Source {
        positions: &positions,
        normals: &normals,
        uvs: &uvs,
        tangents: &[],
        triangles: &triangles,
        materials: &[],
        ..Source::default()
    };
    let cooked = cook(&source, Options::default()).expect("a surface");
    fs::write(folder.join("plot.clus"), cooked.bytes()).expect("a place to write");
    // Positions, normals and places in the picture, one after the other, and then the triangles.
    let numbers = positions
        .as_flattened()
        .iter()
        .chain(normals.as_flattened());
    let numbers = numbers.chain(uvs.as_flattened());
    let mut mesh: Vec<u8> = numbers.flat_map(|x| x.to_le_bytes()).collect();
    mesh.extend(
        triangles
            .as_flattened()
            .iter()
            .flat_map(|k| k.to_le_bytes()),
    );
    fs::write(folder.join("plot.bin"), mesh).expect("a place to write");

    let mut dice = Dice(5);
    let mut map = |fine: f32, coarse: f32| {
        patches(
            [side; 2],
            &mut dice,
            |step| {
                if step <= 2 { fine } else { coarse }
            },
        )
    };
    let tall = map(0.06, 0.22);
    let bumps: Vec<[u8; 3]> = (0..tall.len())
        .map(|k| {
            let one = |by: usize| tall[(k + by) % tall.len()] - tall[k];
            let (x, y) = (-5. * one(1), 5. * one(side as usize));
            let long = (x * x + y * y + 1.).sqrt();
            [x / long, y / long, 1. / long].map(|n| ((n * 0.5 + 0.5) * 255. + 0.5) as u8)
        })
        .collect();
    // What is low is dark and rough, and what is high worn.
    let own = map(0.05, 0.12);
    let mix = |of: [f32; 3]| -> Vec<f32> {
        (tall.iter().zip(&own))
            .map(|(a, b)| of[0] * a + of[1] * b + of[2])
            .collect()
    };
    let color = three([
        &mix([0.7, 0.4, -0.05]),
        &mix([0.6, 0.5, -0.08]),
        &mix([0.45, 0.5, -0.1]),
    ]);
    let grain = three([
        &mix([0.8, 0., 0.45]),
        &mix([-0.5, 0.3, 0.95]),
        &mix([0., 0., 0.]),
    ]);
    drop((tall, own));
    let whole = Picture {
        size: [side; 2],
        color,
        bumps,
        grain,
        ..Picture::default()
    };
    let mut to = fs::File::create(folder.join("plot.pics")).expect("a place to write");
    let told = pictures::cut(
        std::slice::from_ref(&whole),
        pictures::Options::default(),
        &mut to,
    )
    .expect("a file");
    println!(
        "{} pages in {} bytes, {:?}",
        told.pages,
        told.bytes,
        began.elapsed()
    );

    // The same for others, as fine as it is and by halves less so.
    let mut maps = [
        ("color", whole.color),
        ("bumps", whole.bumps),
        ("grain", whole.grain),
    ];
    let (mut side, mut sizes) = (side, Vec::new());
    while side >= 1024 {
        sizes.push(side);
        for (name, map) in &mut maps {
            let path = folder.join(format!("{name}-{side}.jpg"));
            let mut own = jpeg_encoder::Encoder::new_file(path, 95).expect("a place to write");
            own.set_sampling_factor(jpeg_encoder::SamplingFactor::R_4_4_4);
            let kind = jpeg_encoder::ColorType::Rgb;
            own.encode(map.as_flattened(), side as u16, side as u16, kind)
                .expect("a file");
            let half = side as usize / 2;
            *map = (0..half * half)
                .map(|k| {
                    let at = 2 * (k / half) * side as usize + 2 * (k % half);
                    let four = [at, at + 1, at + side as usize, at + side as usize + 1];
                    [0, 1, 2].map(|c| {
                        (four.iter().map(|&k| u32::from(map[k][c])).sum::<u32>() / 4) as u8
                    })
                })
                .collect();
        }
        side /= 2;
    }
    let told = format!(
        "{{\"wide\": {WIDE}, \"vertices\": {}, \"triangles\": {}, \"sizes\": {sizes:?}, \"pages\": {}}}",
        positions.len(),
        triangles.len(),
        told.pages
    );
    fs::write(folder.join("plot.json"), told).expect("a place to write");
    println!("sizes {sizes:?}, {:?}", began.elapsed());
}
