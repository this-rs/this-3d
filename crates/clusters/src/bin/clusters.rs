//! `clusters IN.glb OUT.clus [--step=LENGTH] [--threads=N] [--quality=1..100] [--smooth]`: cuts what stands in the scene of a GLB into
//! clusters, in a file that a page and a native host draw from (`docs/virtual-geometry.md`), and the pictures that lie on it into pages,
//! in a second one beside it, `OUT.pics`, if there are any. It tells what came of it in one line of JSON, with what each part is made
//! of, as `make` of a drawing takes it, and the bones of one that bends: the node of the file that each is, and what brings a place of the
//! surface into its axes.
use serde_json::json;
use std::{env, fs, io, path::Path, process::ExitCode, time::Instant};
use this_3d_clusters::{Options, cook, glb, pictures};

const USE: &str =
    "clusters IN.glb OUT.clus [--step=LENGTH] [--threads=N] [--quality=1..100] [--smooth]";

fn run() -> Result<String, String> {
    let (options, names): (Vec<String>, Vec<String>) =
        env::args().skip(1).partition(|word| word.starts_with("--"));
    let [from, to] = names.as_slice() else {
        return Err(USE.into());
    };
    let mut asked = Options::default();
    let mut written = pictures::Options::default();
    let mut read = glb::read as fn(&[u8]) -> Result<glb::Surface, String>;
    for option in &options {
        let (name, value) = option.split_once('=').unwrap_or((option, ""));
        let wrong = |_| format!("{name} is told by a number, and not by \"{value}\"");
        match name {
            "--step" => asked.step = value.parse().map_err(|_| wrong(()))?,
            "--threads" => asked.threads = value.parse().map_err(|_| wrong(()))?,
            "--quality" => {
                let quality = value.parse().ok().filter(|x| (1. ..=100.).contains(x));
                written.quality = quality.ok_or_else(|| wrong(()))?;
            }
            "--smooth" => read = glb::read_smooth,
            _ => return Err(format!("{name} is not an option of this")),
        }
    }
    let bytes = fs::read(from).map_err(|error| format!("{from}: {error}"))?;
    let read = read(&bytes).map_err(|error| format!("{from}: {error}"))?;
    drop(bytes);
    let start = Instant::now();
    let packed = cook(&read.source(), asked).map_err(|error| format!("{from}: {error}"))?;
    let seconds = start.elapsed().as_secs_f64();
    let bytes = packed.bytes();
    fs::write(to, &bytes).map_err(|error| format!("{to}: {error}"))?;
    let start = Instant::now();
    let beside = Path::new(to).with_extension("pics");
    let cut = if read.pictures.is_empty() {
        None
    } else {
        let told = |error: &dyn std::fmt::Display| format!("{}: {error}", beside.display());
        let mut file = io::BufWriter::new(fs::File::create(&beside).map_err(|error| told(&error))?);
        let threads = asked.threads;
        let cut = pictures::cut(
            &read.pictures,
            pictures::Options { threads, ..written },
            &mut file,
        );
        Some(cut.map_err(|error| told(&error))?)
    };
    let cut = cut.map(|cut| {
        let seconds = (start.elapsed().as_secs_f64() * 100.).round() / 100.;
        json!({"file": beside, "many": read.pictures.len(), "pages": cut.pages, "bytes": cut.bytes, "seconds": seconds})
    });
    let word = |k: usize| packed.words[k];
    let real = |k: usize| f32::from_bits(packed.words[k]);
    let matters: Vec<_> = read.matters.iter().map(|own| {
        json!({"name": own.name, "baseColor": own.base_color, "roughness": own.roughness, "metallic": own.metallic, "ior": own.ior, "emissive": own.emissive,
            "picture": own.picture, "leftOut": own.left_out})
    }).collect();
    let bones: Vec<_> = (read.bones.iter())
        .map(|own| json!({"node": own.node, "name": own.name, "offset": own.offset}))
        .collect();
    Ok(json!({"triangles": word(13), "clusters": word(5), "levels": word(12), "bytes": bytes.len(), "seconds": (seconds * 100.).round() / 100.,
        "center": [real(16), real(17), real(18)], "radius": real(19), "seenFromTheirFrontOnly": read.two_sided, "matters": matters, "pictures": cut, "bones": bones, "poses": read.poses.len()})
    .to_string())
}

fn main() -> ExitCode {
    match run() {
        Ok(told) => {
            println!("{told}");
            ExitCode::SUCCESS
        }
        Err(error) => {
            eprintln!("{error}");
            ExitCode::FAILURE
        }
    }
}
