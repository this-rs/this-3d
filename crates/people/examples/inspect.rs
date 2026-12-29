//! `cargo run --release -p this-3d-people --example inspect -- <one.glb> [poses.json]`: what is wrong with someone, as their file tells them (`inspect`).
//! `… --example inspect -- draw <from> <many> [folder]`: the same, of so many people drawn by lot; with a folder, those that are at fault are kept there.
use this_3d_people::{
    design::Design,
    glb,
    inspect::{Fault, Someone, poses},
    person::Finish,
};

fn inspected(f: &[u8], more: Option<&String>) -> Result<Vec<Fault>, Box<dyn std::error::Error>> {
    let who = Someone::read(f)?;
    let more = match more {
        Some(p) => poses(&std::fs::read_to_string(p)?)?,
        None => (0..4).map(|k| who.stride(k as f32 / 4.0)).collect(),
    };
    Ok(who.faults(&more))
}

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let a: Vec<String> = std::env::args().skip(1).collect();
    let mut wrong = 0;
    if a.first().is_some_and(|a| a == "draw") {
        let n = |i: usize| a.get(i).and_then(|x| x.parse::<u64>().ok());
        let (from, many) = (n(1).unwrap_or(1), n(2).unwrap_or(10));
        for seed in from..from + many {
            let t = std::time::Instant::now();
            let mut d = Design::anyone(seed);
            d.form = glb::Form::Lead;
            // (Its shape is what is looked at: its pictures are small.)
            d.finish = Finish {
                side: 256,
                ..d.finish
            };
            let f = d.file()?;
            let faults = inspected(&f, None)?;
            println!(
                "{seed}: {} of {:.0}, {} and {}, in {:.0} s: {}",
                if d.genes.sex > 0.0 {
                    "a man"
                } else {
                    "a woman"
                },
                d.genes.age,
                this_3d_people::attire::TOPS[d.wears.top.0].0,
                this_3d_people::attire::BOTTOMS[d.wears.bottom.0].0,
                t.elapsed().as_secs_f32(),
                if faults.is_empty() { "nothing" } else { "" }
            );
            // (Each thing once: where, or in the pose in which, it is worst.)
            let mut told: Vec<&Fault> = Vec::new();
            for f in &faults {
                let same = |o: &&mut &Fault| {
                    o.kind == f.kind
                        && o.what == f.what
                        && (o.by == f.by || o.at.distance(f.at) < 0.1)
                };
                if let Some(o) = told.iter_mut().find(same) {
                    if f.much > o.much {
                        *o = f;
                    }
                } else {
                    told.push(f);
                }
            }
            for f in told {
                println!("  {f}");
            }
            if !faults.is_empty() {
                wrong += 1;
                if let Some(to) = a.get(3) {
                    std::fs::write(format!("{to}/{seed}.glb"), f)?;
                }
            }
        }
        println!("{wrong} of {many} at fault");
    } else {
        let f = std::fs::read(a.first().ok_or("a file")?)?;
        // (`look <file.png> <round> <high> [phase of a stride]`: what is seen from there; `face <file.png> <round> <high> [expression]`: of the face.)
        if let Some(k) = a.iter().position(|a| a == "look" || a == "face") {
            let face = a[k] == "face";
            let n = |i: usize| a.get(k + i).and_then(|x| x.parse::<f32>().ok());
            let who = Someone::read(&f)?;
            let bones = n(4)
                .filter(|_| !face)
                .map_or_else(|| who.placed(&[]), |t| who.stride(t));
            let (w, h, p) = who.picture(
                &bones,
                (n(2).unwrap_or(0.0), n(3).unwrap_or(0.0)),
                face.then(|| n(4).map(|x| x as usize)),
            );
            image::RgbImage::from_raw(w as u32, h as u32, p)
                .ok_or("no picture")?
                .save(&a[k + 1])?;
            return Ok(());
        }
        for f in inspected(&f, a.get(1))? {
            println!("{f}");
            wrong += 1;
        }
    }
    if wrong > 0 {
        return Err(format!("{wrong} at fault").into());
    }
    Ok(())
}
