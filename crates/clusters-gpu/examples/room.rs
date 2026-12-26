//! Writes the room in which the light that goes on is measured, for this engine and for others: each part of it as triangles and as a file
//! of clusters, what lights it, from where it is seen, and what falls from all around on places that a picture of it shows in the shade.
//! `cargo run --release --example room -- folder [width] [height]`.
#[path = "../tests/around/mod.rs"]
mod around;
#[path = "../../clusters/tests/support/mod.rs"]
mod support;

use around::{World, cross, dot, room, unit};
use serde_json::json;
use std::{fs, path::Path};
use support::{Dice, P};
use this_3d_clusters::{Options, Source, cook};

const FOV: f32 = 50.;
const NEAR: f32 = 0.05;

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let to = Path::new(&args[0]);
    let side = |k: usize, none: usize| args.get(k).map_or(none, |x| x.parse().expect("a side"));
    let (width, height) = (side(1, 1280), side(2, 720));
    fs::create_dir_all(to).expect("a folder");
    let parts = room();
    let mut world = World::new(&parts);
    world.sun = unit([0.1, 1., 0.25]);
    world.sunlight = [6., 5.6, 5.];
    world.above = [0.5, 0.6, 0.8];
    world.below = [0.3, 0.25, 0.2];
    let mut told = Vec::new();
    for (k, part) in parts.iter().enumerate() {
        let (p, n, t) = &part.0;
        let source = Source {
            positions: p,
            normals: n,
            tangents: &[],
            triangles: t,
            ..Source::default()
        };
        let options = Options {
            step: 0.002,
            ..Options::default()
        };
        let words = cook(&source, options).expect("a surface").words;
        let bytes: Vec<u8> = words.iter().flat_map(|w| w.to_le_bytes()).collect();
        let file = format!("part-{k}.clus");
        fs::write(to.join(&file), bytes).expect("a file");
        // Each triangle has corners of its own.
        let corners = |from: &[P]| -> Vec<f32> {
            t.iter().flatten().flat_map(|v| from[*v as usize]).collect()
        };
        told.push(json!({"file": file, "positions": corners(p), "normals": corners(n), "rows": world.rows[k], "color": part.3}));
    }

    let (eye, at): (P, P) = ([0., 1.6, 6.2], [0., 1.45, 0.]);
    let back = unit([0, 1, 2].map(|k| eye[k] - at[k]));
    let right = unit(cross([0., 1., 0.], back));
    let top = cross(back, right);
    let tall = (FOV / 2.).to_radians().tan();
    let through = |x: usize, y: usize| {
        let u = (2. * (x as f32 + 0.5) / width as f32 - 1.) * tall * width as f32 / height as f32;
        let v = (1. - 2. * (y as f32 + 0.5) / height as f32) * tall;
        let way = unit([0, 1, 2].map(|k| right[k] * u + top[k] * v - back[k]));
        let (far, across, which) = world.ways.first(eye, way, 0.)?;
        Some(([0, 1, 2].map(|k| eye[k] + far * way[k]), across, which))
    };
    // Those that no light falls on straight, nor on what is seen within three pixels: there an engine shows nothing else.
    let shaded = |x: usize, y: usize| {
        let own = through(x, y)?;
        for (i, j) in [
            (0, 3),
            (6, 3),
            (3, 0),
            (3, 6),
            (0, 0),
            (6, 6),
            (0, 6),
            (6, 0),
            (3, 3),
        ] {
            let (place, across, _) = through(x + i - 3, y + j - 3)?;
            if world.straight(place, across).iter().sum::<f32>() > 0. || dot(across, own.1) < 0.999
            {
                return None;
            }
        }
        Some(own)
    };
    let asked: Vec<(usize, usize)> = (6..height - 6)
        .step_by(12)
        .flat_map(|y| (6..width - 6).step_by(12).map(move |x| (x, y)))
        .collect();
    let tell = |&(x, y): &(usize, usize)| {
        let (place, across, which) = shaded(x, y)?;
        let own = y * width + x;
        let (light, off) = world.around(place, across, 1600, &mut Dice(own as u64));
        Some((own, light, off, world.colours[which]))
    };
    let truth: Vec<_> = std::thread::scope(|scope| {
        let threads: Vec<_> = (0..4)
            .map(|k| (asked.iter().skip(k).step_by(4), &tell))
            .map(|(asked, tell)| scope.spawn(move || asked.filter_map(tell).collect::<Vec<_>>()))
            .collect();
        (threads.into_iter())
            .flat_map(|t| t.join().expect("a thread"))
            .collect()
    });
    let sum = |from: &dyn Fn(usize) -> P| -> f32 { (0..truth.len()).flat_map(from).sum() };
    let unsure = sum(&|k| truth[k].2) / sum(&|k| truth[k].1);
    let told = json!({
        "size": [width, height], "fov": FOV, "near": NEAR, "eye": eye, "at": at,
        "sun": world.sun, "sunlight": world.sunlight, "above": world.above, "below": world.below, "parts": told,
        "truth": truth.iter().map(|(at, light, _, color)| json!([at, light, color])).collect::<Vec<_>>(), "unsure": unsure,
    });
    fs::write(to.join("room.json"), told.to_string()).expect("a file");
    println!(
        "{} parts; what falls on {} places in the shade, to {:.1} %",
        parts.len(),
        truth.len(),
        100. * unsure
    );
}
