//! Reproducible, public synthetic head-only Lead pair. No default
//! destination: the caller must provide a new disposable output directory.
use std::{env, fs, path::PathBuf};
use this_3d_people::{
    attire::Attire, genes::Genes, glb::write_lead_transition_pair, person::Finish,
};

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let mut args = env::args_os().skip(1);
    let path = PathBuf::from(
        args.next()
            .ok_or("provide a new disposable output directory")?,
    );
    if args.next().is_some() || path.exists() {
        return Err("output directory must be new; no existing data overwritten".into());
    }
    let seed = 31;
    let genes = Genes::drawn(seed, -1.0, 26.0, 0.4);
    let wears = Attire::drawn(seed);
    let finish = Finish {
        side: 256,
        rounds: 0,
        hair: 0.03,
        close: false,
        body: false,
    };
    let pair = write_lead_transition_pair(&genes, &wears, finish, &[])?;
    fs::create_dir(&path)?;
    fs::write(path.join("source.glb"), &pair.source)?;
    fs::write(path.join("conforming.glb"), &pair.conforming)?;
    let receipt = serde_json::json!({
        "producer":"this-3d-people/glb::write_lead_transition_pair",
        "identity":"one public synthetic Person, not Iris V55 or a real individual",
        "seed":seed,"sex":-1.0,"age":26.0,"melanin":0.4,
        "finish":{"side":256,"rounds":0,"hair":0.03,"close":false,"body":false},
        "form":"Lead diagnostic un-reduced source head and conforming head",
        "sourceBytes":pair.source.len(),"conformingBytes":pair.conforming.len(),
        "hairSource":"original native Person; equality requires separate paired GLB test","physicalAttachmentQualified":false,
        "rendererQualified":false,
        "note":"Record exact checkout and SHA-256 files independently in artifact harness."
    });
    fs::write(
        path.join("receipt.json"),
        serde_json::to_vec_pretty(&receipt)?,
    )?;
    Ok(())
}
