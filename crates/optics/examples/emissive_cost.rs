//! What light from emitting surfaces costs, and how far it is from a dense count: `cargo run --release --locked -p
//! this-3d-optics --example emissive_cost`. The table of `docs/same-picture.md` is what this prints.

use std::time::Instant;
use this_3d_optics::Renderer;

/// A room of forty matte things that stand between each other and four panels: shadows overlap all over it.
fn hall() -> String {
    let mut nodes = vec![
        r#"{"id":"floor","rotation":[-90,0,0],"primitive":{"kind":"quad","width":10,"height":10},"material":"white"}"#.to_string(),
        r#"{"id":"wall","position":[0,2.5,-5],"primitive":{"kind":"quad","width":10,"height":5},"material":"white"}"#.to_string(),
    ];
    for k in 0..40 {
        let (x, z) = (f64::from(k % 8) - 3.5, f64::from(k / 8) * 1.3 - 2.8);
        let tall = 0.3 + 0.17 * f64::from((k * 7) % 5);
        nodes.push(if k % 3 == 0 {
            format!(r#"{{"id":"ball{k}","position":[{x},0.3,{z}],"primitive":{{"kind":"sphere","radius":0.3}},"material":"grey"}}"#)
        } else {
            format!(r#"{{"id":"post{k}","position":[{x},{},{z}],"primitive":{{"kind":"box","width":0.35,"height":{tall},"depth":0.35}},"material":"white"}}"#, tall / 2.)
        });
    }
    // Four panels that look down.
    for (k, (x, z, matter)) in [
        (-2.5, -1.5, "red"),
        (2.5, -1.5, "green"),
        (-2.5, 1.5, "blue"),
        (2.5, 1.5, "warm"),
    ]
    .into_iter()
    .enumerate()
    {
        nodes.push(format!(r#"{{"id":"panel{k}","position":[{x},3,{z}],"rotation":[90,0,0],"primitive":{{"kind":"quad","width":1.2,"height":0.6}},"material":"{matter}"}}"#));
    }
    format!(
        r##"{{"version":"2","camera":{{"position":[0,4.2,7],"target":[0,0.4,-0.8]}},"lights":[],
      "materials":[{{"id":"white","baseColor":[0.8,0.8,0.8],"roughness":0.7}},{{"id":"grey","baseColor":[0.4,0.4,0.45],"roughness":0.5}},
      {{"id":"red","baseColor":[0,0,0],"emissive":"#ff4030","emissiveIntensity":6}},{{"id":"green","baseColor":[0,0,0],"emissive":"#40ff60","emissiveIntensity":6}},
      {{"id":"blue","baseColor":[0,0,0],"emissive":"#3050ff","emissiveIntensity":6}},{{"id":"warm","baseColor":[0,0,0],"emissive":"#ffd090","emissiveIntensity":6}}],
      "nodes":[{}]}}"##,
        nodes.join(",")
    )
}

fn main() {
    let (source, mut renderer) = (hall(), Renderer::default());
    let (width, height, panels) = (96, 54, 4_u64);
    let mut colours = |quality: u32, area: bool| {
        let rays = u64::from(width)
            * u64::from(height)
            * u64::from(quality)
            * if area { panels } else { 1 };
        let began = Instant::now();
        let drawn = if area {
            renderer.render_with_direct_emissive_area(&source, width, height, 1, quality, rays)
        } else {
            renderer.render_with_direct_emissive(&source, width, height, 1, quality, rays)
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
