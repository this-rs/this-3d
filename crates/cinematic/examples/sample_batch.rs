use std::io::{self, Read};
use this_3d_cinematic::Cinematic;

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let mut input = String::new();
    io::stdin().read_to_string(&mut input)?;
    let cases: Vec<(String, Vec<f64>)> = serde_json::from_str(&input)?;
    let results: Vec<_> = cases
        .into_iter()
        .map(|(document, ticks)| {
            Cinematic::from_json(&document).ok().map(|seq| {
                ticks
                    .into_iter()
                    .map(|t| seq.sample(t).ok())
                    .collect::<Vec<_>>()
            })
        })
        .collect();
    println!("{}", serde_json::to_string(&results)?);
    Ok(())
}
