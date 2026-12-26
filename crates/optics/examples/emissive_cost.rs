//! What light from emitting surfaces costs, and how far it is from a dense count: `cargo run --release --locked -p
//! this-3d-optics --example emissive_cost`. The table of `docs/same-picture.md` is what this prints.

use std::time::Instant;
use this_3d_optics::Renderer;

/// A room of forty matte things that stand between each other and four panels: shadows overlap all over it. The tests of
/// the native and of the WebAssembly tracer draw it too.
const HALL: &str = include_str!("../tests/fixtures/glowing-hall.json");

fn main() {
    let mut renderer = Renderer::default();
    let (width, height, panels) = (96, 54, 4_u64);
    let mut colours = |quality: u32, area: bool| {
        let rays = u64::from(width)
            * u64::from(height)
            * u64::from(quality)
            * if area { panels } else { 1 };
        let began = Instant::now();
        let drawn = if area {
            renderer.render_with_direct_emissive_area(HALL, width, height, 1, quality, rays)
        } else {
            renderer.render_with_direct_emissive(HALL, width, height, 1, quality, rays)
        };
        drawn.expect("within the budget");
        let took = began.elapsed().as_secs_f64() * 1e3;
        (renderer.guides().expect("drawn").color.clone(), took, rays)
    };
    // The most cells that there are: what the others are held to.
    let (dense, ..) = colours(512, true);
    let mean =
        dense.iter().flatten().map(|&c| f64::from(c)).sum::<f64>() / (3 * dense.len()) as f64;
    println!("{width} x {height}, {panels} panels, 40 things; mean linear light {mean:.4}");
    println!(
        "sampled      | each | secondary rays | ms   | rms off, share of the mean | worst pixel"
    );
    for area in [true, false] {
        for quality in [32, 64, 128, 256, 512] {
            let (seen, took, rays) = colours(quality, area);
            let off = |a: &[f32; 3], b: &[f32; 3]| {
                (0..3)
                    .map(|c| f64::from((a[c] - b[c]).abs()))
                    .fold(0., f64::max)
            };
            let rms = (seen
                .iter()
                .zip(&dense)
                .map(|(a, b)| off(a, b).powi(2))
                .sum::<f64>()
                / seen.len() as f64)
                .sqrt();
            let worst = seen
                .iter()
                .zip(&dense)
                .map(|(a, b)| off(a, b))
                .fold(0., f64::max);
            let name = if area { "panels" } else { "hemisphere" };
            println!(
                "{name:12} | {quality:4} | {rays:14} | {took:4.0} | {:26.1} % | {worst:.3}",
                100. * rms / mean
            );
        }
    }
}
