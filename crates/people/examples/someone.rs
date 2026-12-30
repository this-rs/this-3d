//! A person in a file.
//!
//! - `someone <sheet.json, its text, or a seed> <out.glb>`: someone. What a sheet may say: `design::KEYS`.
//! - `… --wears <clothes.json, or its text>`: the same person, in clothes that are told apart (what a sheet says in `wears`; `nothing` for what is under them).
//! - `… --clothes`: only these clothes, with the skin that shows out of them, on this person's joints.
//! - `someone dress <person.glb> <clothes.glb> <out.glb>`: one puts on the other, in place of theirs.
//!
//! Whoever was not told what to wear wears something else when that does not hold as they move. Whoever has a fault all the same — skin that opens, cloth that goes through a limb, a head that lost its hair — is not written: it is said where. (`--even-so` writes them.)
use this_3d_people::{attire::Attire, design::Design, glb::Form, inspect::Someone, wardrobe};

type Bad = Box<dyn std::error::Error>;

fn text(what: &str) -> std::io::Result<String> {
    if what.trim_start().starts_with('{') {
        Ok(what.to_owned())
    } else {
        std::fs::read_to_string(what)
    }
}
/// Who has no fault, standing, walking, and holding their arms as people do.
fn sound(file: &[u8]) -> Result<(), Bad> {
    let who = Someone::read(file)?;
    let faults = who.faults(&who.moves());
    if faults.is_empty() {
        return Ok(());
    }
    // (The largest are enough to know where to look.)
    let all: Vec<String> = faults.iter().take(12).map(|f| format!("  {f}")).collect();
    Err(format!(
        "not written: {} to put right\n{}",
        faults.len(),
        all.join("\n")
    )
    .into())
}

fn main() -> Result<(), Bad> {
    let mut a: Vec<String> = std::env::args().skip(1).collect();
    let mut flag = |name: &str| {
        let is = a.iter().position(|x| x == name);
        is.map(|k| a.remove(k)).is_some()
    };
    let (only_clothes, even_so) = (flag("--clothes"), flag("--even-so"));
    if a.first().is_some_and(|x| x == "dress") {
        let [_, who, clothes, to] = &a[..] else {
            return Err("dress <person.glb> <clothes.glb> <out.glb>".into());
        };
        let f = wardrobe::dress(&std::fs::read(who)?, &std::fs::read(clothes)?)?;
        if !even_so {
            sound(&f)?;
        }
        return Ok(std::fs::write(to, f)?);
    }
    let wears = match a.iter().position(|x| x == "--wears") {
        Some(k) if k + 1 < a.len() => {
            a.remove(k);
            Some(a.remove(k))
        }
        Some(_) => return Err("--wears: then what".into()),
        None => None,
    };
    let (Some(what), Some(to)) = (a.first(), a.get(1)) else {
        return Err("a sheet (or a seed), then a file to write".into());
    };
    let seed = what.parse::<u64>().ok();
    let mut dressed = wears.is_some();
    let mut d = if let Some(seed) = seed.filter(|_| wears.is_none() && !only_clothes) {
        Design::anyone(seed)
    } else {
        let mut sheet: serde_json::Value = match seed {
            Some(seed) => serde_json::json!({"seed": seed, "for": "lead"}),
            None => serde_json::from_str(&text(what)?)?,
        };
        if let Some(w) = wears {
            sheet["wears"] = if w == "nothing" {
                w.into()
            } else {
                serde_json::from_str(&text(&w)?)?
            };
        }
        dressed |= sheet.get("wears").is_some();
        let mut d = Design::from_value(&sheet)?;
        d.wears.apart |= only_clothes;
        d
    };
    let g = d.genes.clone();
    println!(
        "{} of {:.0}, skin {:.2}, hair {:.2}/{:.2}, grey {:.2}",
        if g.sex > 0.0 { "a man" } else { "a woman" },
        g.age,
        g.melanin,
        g.hair.brown,
        g.hair.red,
        g.hair.grey
    );
    let t = std::time::Instant::now();
    let mut f = d.file()?;
    // (A head alone, or what an engine puts together itself, is not looked at here.)
    if d.finish.body && d.form != Form::Portrait && !even_so {
        // (Whoever did not say what they wear wears something else when that does not hold.)
        for turn in 1u64.. {
            match sound(&f) {
                Ok(()) => break,
                Err(_) if !dressed && turn < 4 => {
                    let apart = d.wears.apart;
                    d.wears = Attire::drawn(g.seed ^ (turn << 24));
                    d.wears.apart = apart;
                    println!("what they wore does not hold as they move: something else");
                    f = d.file()?;
                }
                Err(e) => return Err(e),
            }
        }
    }
    if only_clothes {
        f = wardrobe::clothes(&f)?;
    }
    println!("{} KB in {:?}", f.len() / 1024, t.elapsed());
    std::fs::write(to, f)?;
    Ok(())
}
