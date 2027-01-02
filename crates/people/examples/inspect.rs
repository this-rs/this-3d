//! `cargo run --release -p this-3d-people --example inspect -- <one.glb> [poses.json]`: what is wrong with someone, as their file tells them (`inspect`).
//! `… --example inspect -- draw <from> <many> [folder]`: the same, of so many people drawn by lot; with a folder, those that are at fault are kept there. It fails once more than one in ten is.
use this_3d_people::{
    design::Design,
    glb,
    inspect::{Fault, Measures, Someone, poses},
    person::Finish,
};

fn inspected(f: &[u8], more: Option<&String>) -> Result<Vec<Fault>, Box<dyn std::error::Error>> {
    let who = Someone::read(f)?;
    let more = match more {
        Some(p) => poses(&std::fs::read_to_string(p)?)?,
        None => who.moves(),
    };
    Ok(who.faults(&more))
}

/// How much what is measured of someone may change without it being looked at: millimetres, or a part of what is counted.
fn may(name: &str, was: f32) -> f32 {
    if name.starts_with("hair") || name.starts_with("lashes") || name.starts_with("brows") {
        (0.04 * was.abs()).max(3.0)
    } else if name.contains("Hand") {
        // (A finger is as thick as a finger.)
        1.0
    } else {
        2.5
    }
}
fn apart(was: &Measures, is: &Measures) -> Vec<String> {
    let mut out: Vec<String> = was
        .iter()
        .filter_map(|(n, w)| match is.get(n) {
            None => Some(format!("{n}: was {w:.1}, is no more")),
            Some(i) if (i - w).abs() > may(n, *w) => Some(format!("{n}: was {w:.1}, is {i:.1}")),
            _ => None,
        })
        .collect();
    out.extend(
        is.iter()
            .filter(|(n, _)| !was.contains_key(*n))
            .map(|(n, i)| format!("{n}: was not, is {i:.1}")),
    );
    out
}
/// Those who are not to change: their sheets, and what they measure (`data/people.json`).
fn kept(file: &str, write: bool) -> Result<usize, Box<dyn std::error::Error>> {
    let mut all: Vec<serde_json::Value> = serde_json::from_str(&std::fs::read_to_string(file)?)?;
    let mut wrong = 0;
    for one in &mut all {
        let name = one["name"].as_str().unwrap_or("someone").to_string();
        let mut d = Design::from_value(&one["sheet"])?;
        // (Their shape is what is measured: their pictures are small.)
        d.finish.side = 256;
        let who = Someone::read(&d.file()?)?;
        let is = who.measures();
        let was: Measures = serde_json::from_value(one["measures"].clone()).unwrap_or_default();
        let changed = apart(&was, &is);
        println!("{name}: {} of {} changed", changed.len(), was.len());
        for c in &changed {
            println!("  {c}");
        }
        let faults = who.faults(&who.moves());
        for f in &faults {
            println!("  {f}");
        }
        wrong += usize::from(!changed.is_empty() || !faults.is_empty());
        one["measures"] = serde_json::to_value(
            is.into_iter()
                .map(|(n, v)| (n, (f64::from(v) * 10.0).round() / 10.0))
                .collect::<std::collections::BTreeMap<_, _>>(),
        )?;
    }
    if write {
        std::fs::write(file, serde_json::to_string_pretty(&all)? + "\n")?;
        return Ok(0);
    }
    Ok(wrong)
}

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let a: Vec<String> = std::env::args().skip(1).collect();
    let mut wrong = 0usize;
    // (`same <people.json>`: those that are written there still are what they were; `write <people.json>`: they are what they are now.)
    if let [what, file] = &a[..]
        && (what == "same" || what == "write")
    {
        let wrong = kept(file, what == "write")?;
        return if wrong > 0 {
            Err(format!("{wrong} are not what they were").into())
        } else {
            Ok(())
        };
    }
    // (`apart <was.glb> <is.glb>`: what one measures that the other does not.)
    if let [what, was, is] = &a[..]
        && what == "apart"
    {
        let of = |f: &str| -> Result<Measures, Box<dyn std::error::Error>> {
            Ok(Someone::read(&std::fs::read(f)?)?.measures())
        };
        let (was, is) = (of(was)?, of(is)?);
        println!("{} measures", was.len());
        for c in apart(&was, &is) {
            println!("{c}");
        }
        return Ok(());
    }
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
            let (f, faults, again) = d.sound(false)?;
            println!(
                "{seed}: {} of {:.0}, {} and {}{}, in {:.0} s: {}",
                if d.genes.sex > 0.0 {
                    "a man"
                } else {
                    "a woman"
                },
                d.genes.age,
                this_3d_people::attire::TOPS[d.wears.top.0].0,
                this_3d_people::attire::BOTTOMS[d.wears.bottom.0].0,
                match again {
                    0 => String::new(),
                    n => format!(" (dressed again: {n})"),
                },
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
        println!("{wrong} of {many} at fault: `someone` writes none of them");
        // (Nobody with a fault is written. That one in ten is refused, after four outfits, is what bones that carry a loose cloth cost; more would be a fault of ours.)
        wrong = wrong.saturating_sub(many as usize / 10);
    } else {
        let f = std::fs::read(a.first().ok_or("a file")?)?;
        // (`look <file.png> <round> <high> [phase of a stride]`: what is seen from there; `face <file.png> <round> <high> [expression]`: of the face.)
        if let Some(k) = a.iter().position(|a| a == "look" || a == "face") {
            let face = a[k] == "face";
            let n = |i: usize| a.get(k + i).and_then(|x| x.parse::<f32>().ok());
            let who = Someone::read(&f)?;
            // (`+3`: the fourth of what the inspector has them do.)
            let done = a
                .get(k + 4)
                .and_then(|s| s.strip_prefix('+')?.parse::<usize>().ok());
            // (Or bent as it is told: `LeftArm:z:80,LeftForeArm:x:-90`, a bone, around what, by how many degrees.)
            let bent: Vec<(usize, glam::Quat)> = a
                .get(k + 4)
                .into_iter()
                .flat_map(|s| s.split(','))
                .filter_map(|s| {
                    let mut p = s.split(':');
                    let bone = who.bone(p.next()?)?;
                    let way = match p.next()? {
                        "x" => glam::Vec3::X,
                        "y" => glam::Vec3::Y,
                        _ => glam::Vec3::Z,
                    };
                    let by = p.next()?.parse::<f32>().ok()?;
                    Some((bone, glam::Quat::from_axis_angle(way, by.to_radians())))
                })
                .collect();
            let bones = done
                .and_then(|k| who.moves().into_iter().nth(k))
                .unwrap_or_else(|| {
                    n(4).filter(|_| !face)
                        .map_or_else(|| who.placed(&bent), |t| who.stride(t))
                });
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
