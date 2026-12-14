use serde_json::{Value, json};
use std::io::{self, Read};
use this_3d_cinematic::CinematicSequence;

type Window = (f64, f64, bool);
type Case = (Value, Vec<f64>, Vec<Window>);

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let mut input = String::new();
    io::stdin().read_to_string(&mut input)?;
    let cases: Vec<Case> = serde_json::from_str(&input)?;
    let results = cases
        .into_iter()
        .map(|(doc, times, windows)| {
            let seq = CinematicSequence::from_json(&doc.to_string(), None)?;
            let samples = times
                .into_iter()
                .map(|t| seq.sample(t))
                .collect::<Result<Vec<_>, _>>()?;
            let events = windows
                .into_iter()
                .map(|(a, b, start)| seq.events_between(a, b, start))
                .collect::<Result<Vec<_>, _>>()?;
            Ok(json!({"samples":samples,"events":events}))
        })
        .collect::<Result<Vec<_>, this_3d_cinematic::CinematicError>>()?;
    println!("{}", serde_json::to_string(&results)?);
    Ok(())
}
