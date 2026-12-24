//! `clusters IN.glb OUT.clus [--step=LENGTH] [--threads=N]`: cuts what stands in the scene of a GLB into clusters, in a file that a
//! page and a native host draw from (`docs/virtual-geometry.md`). It tells what came of it in one line of JSON, with what each part
//! is made of, as `make` of a drawing takes it.
use serde_json::json;
use std::{env, fs, process::ExitCode, time::Instant};
use this_3d_clusters::{Options, cook, glb};

fn run() -> Result<String, String> {
    let (options, names): (Vec<String>, Vec<String>) =
        env::args().skip(1).partition(|word| word.starts_with("--"));
    let [from, to] = names.as_slice() else {
        return Err("clusters IN.glb OUT.clus [--step=LENGTH] [--threads=N]".into());
    };
    let mut asked = Options::default();
    for option in &options {
        let (name, value) = option.split_once('=').unwrap_or((option, ""));
        let wrong = |_| format!("{name} is told by a number, and not by \"{value}\"");
        match name {
            "--step" => asked.step = value.parse().map_err(|_| wrong(()))?,
            "--threads" => asked.threads = value.parse().map_err(|_| wrong(()))?,
            _ => return Err(format!("{name} is not an option of this")),
        }
    }
    let bytes = fs::read(from).map_err(|error| format!("{from}: {error}"))?;
    let read = glb::read(&bytes).map_err(|error| format!("{from}: {error}"))?;
    drop(bytes);
    let start = Instant::now();
    let packed = cook(&read.source(), asked).map_err(|error| format!("{from}: {error}"))?;
    let seconds = start.elapsed().as_secs_f64();
    let bytes = packed.bytes();
    fs::write(to, &bytes).map_err(|error| format!("{to}: {error}"))?;
    let word = |k: usize| packed.words[k];
    let real = |k: usize| f32::from_bits(packed.words[k]);
    let matters: Vec<_> = read.matters.iter().map(|own| {
        json!({"name": own.name, "baseColor": own.base_color, "roughness": own.roughness, "metallic": own.metallic, "ior": own.ior, "emissive": own.emissive})
    }).collect();
    Ok(json!({"triangles": word(13), "clusters": word(5), "levels": word(12), "bytes": bytes.len(), "seconds": (seconds * 100.).round() / 100.,
        "center": [real(16), real(17), real(18)], "radius": real(19), "seenFromTheirFrontOnly": read.two_sided, "matters": matters})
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
