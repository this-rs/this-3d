//! `cargo run --release -p this-3d-people --example someone -- <sheet.json, or a seed> <out.glb>`: a person in a file. What a sheet may say: `design::KEYS`.
use this_3d_people::design::Design;

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let a: Vec<String> = std::env::args().skip(1).collect();
    let (Some(what), Some(to)) = (a.first(), a.get(1)) else {
        return Err("a sheet (or a seed), then a file to write".into());
    };
    let d = match what.parse::<u64>() {
        Ok(seed) => Design::anyone(seed),
        Err(_) if what.trim_start().starts_with('{') => Design::read(what)?,
        Err(_) => Design::read(&std::fs::read_to_string(what)?)?,
    };
    let g = &d.genes;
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
    let f = d.file()?;
    println!("{} KB in {:?}", f.len() / 1024, t.elapsed());
    std::fs::write(to, f)?;
    Ok(())
}
