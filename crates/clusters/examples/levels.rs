//! The surfaces of a field, each as a few whole meshes from fine to coarse, for engines that draw nothing else: what a scene has
//! to be told as for them. `cargo run --release -p this-3d-clusters --example levels -- folder`, after `field`; or of surfaces of any other
//! folder, by their names after it. Of one that bends each vertex has four bones, and how much of it each carries.
#[path = "../tests/support/mod.rs"]
mod support;

use std::{collections::HashMap, fs, path::Path};
use support::{Hung, Read, bits};

/// What makes a corner another one: where it is, how it is lit, and what carries it.
type Corner = ([u32; 3], [i8; 3], Option<Hung>);

fn main() {
    let mut names = std::env::args().skip(1);
    let folder = names.next().expect("the folder of a field");
    let folder = Path::new(&folder);
    let mut names: Vec<String> = names.collect();
    if names.is_empty() {
        names = ["ground", "boulder-1", "boulder-2", "boulder-3", "boulder-4"]
            .map(String::from)
            .into();
    }
    let mut told = Vec::new();
    for name in &names {
        let bytes = fs::read(folder.join(format!("{name}.clus"))).expect("a surface of the field");
        let words: Vec<u32> = bytes
            .as_chunks::<4>()
            .0
            .iter()
            .map(|b| u32::from_le_bytes(*b))
            .collect();
        let read = Read::new(&words);
        let parents = read.parents();
        let all: Vec<_> = (0..read.clusters()).map(|c| read.cluster(c)).collect();
        let whole: usize = all
            .iter()
            .filter(|c| c.level == 0)
            .map(|c| c.triangles.len())
            .sum();
        let mut errors: Vec<f32> = all.iter().map(|c| c.far).collect();
        errors.sort_by(f32::total_cmp);
        errors.dedup();
        let cut = |e: f32| {
            let held = move |(c, p): &(&support::Drawn, &((support::P, f32), f32, f32))| {
                c.far <= e && p.1 > e
            };
            all.iter().zip(&parents).filter(held).map(|(c, _)| c)
        };
        let size = |e: f32| cut(e).map(|c| c.triangles.len()).sum::<usize>();
        // Each has a quarter of the triangles of the one before it.
        let (mut data, mut levels, mut aim) = (Vec::<u8>::new(), Vec::new(), whole);
        while aim > 300 {
            let k = errors
                .partition_point(|&e| size(e) > aim)
                .min(errors.len() - 1);
            let e = if levels.is_empty() { 0. } else { errors[k] };
            let mut names: HashMap<Corner, u32> = HashMap::new();
            let (mut vertices, mut indices) = (Vec::<u8>::new(), Vec::<u8>::new());
            for own in cut(e) {
                for &v in own.triangles.iter().flatten() {
                    let (p, n) = (own.positions[v as usize], own.normals[v as usize]);
                    let n = n.map(|x| (x * 127.).round() as i8);
                    let next = names.len() as u32;
                    let hung = own.skins.get(v as usize).copied();
                    let name = *names.entry((bits(p), n, hung)).or_insert_with(|| {
                        vertices.extend(p.iter().flat_map(|x| x.to_le_bytes()));
                        vertices.extend(n.map(|x| x as u8));
                        vertices.push(0);
                        if let Some((bones, weights)) = hung {
                            vertices.extend(bones.map(|bone| bone as u8));
                            vertices.extend(weights);
                        }
                        next
                    });
                    indices.extend(name.to_le_bytes());
                }
            }
            levels.push(format!(
                "{{\"far\":{e},\"vertices\":{},\"triangles\":{},\"at\":{}}}",
                names.len(),
                indices.len() / 12,
                data.len()
            ));
            data.extend(vertices);
            data.extend(indices);
            aim /= 4;
        }
        println!(
            "{name}: {} levels, {:.1} MB",
            levels.len(),
            data.len() as f64 / 1e6
        );
        fs::write(folder.join(format!("{name}.levels")), data).expect("a place to write");
        let ball = |k: usize| f32::from_bits(words[k]);
        told.push(format!(
            "{{\"file\":\"{name}.levels\",\"center\":[{},{},{}],\"radius\":{},\"bones\":{},\"levels\":[{}]}}",
            ball(16),
            ball(17),
            ball(18),
            ball(19),
            if words[1] == 2 { words[24] } else { 0 },
            levels.join(",")
        ));
    }
    fs::write(
        folder.join("levels.json"),
        format!("[\n{}\n]\n", told.join(",\n")),
    )
    .expect("a place to write");
}
