//! What it takes to cut a stone of so many millions of triangles: time, and memory at the most, the stone itself told apart.
//! `cargo run --release --example cost -- 1 10 50`. Each is cut by a process of its own, for its memory to be its own.
#[path = "../tests/support/mod.rs"]
mod support;

use std::{env, fs, process::Command, time::Instant};
use support::stone;
use this_3d_clusters::{Options, Source, cook};

/// The most memory that this process ever had, in millions of bytes; where the system does not say, nothing.
fn peak() -> Option<f64> {
    let told = fs::read_to_string("/proc/self/status").ok()?;
    let line = told.lines().find(|line| line.starts_with("VmHWM"))?;
    let kilobytes: f64 = line.split_whitespace().nth(1)?.parse().ok()?;
    Some(kilobytes * 1024. / 1e6)
}

fn one(millions: f64) {
    let n = (millions * 1e6 / 12.).sqrt().round() as usize;
    let (positions, triangles) = stone(n, 8);
    let given = peak();
    let source = Source {
        positions: &positions,
        tangents: &[],
        triangles: &triangles,
        ..Source::default()
    };
    let start = Instant::now();
    let packed = cook(&source, Options::default()).expect("a surface");
    let seconds = start.elapsed().as_secs_f64();
    let hands = std::thread::available_parallelism().map_or(1, usize::from);
    let bytes = 4. * packed.words.len() as f64;
    let memory = match (given, peak()) {
        (Some(given), Some(most)) => {
            format!("{most:.0} MB at the most, {given:.0} of them the stone")
        }
        _ => "memory not told by this system".into(),
    };
    println!(
        "{} triangles: {seconds:.1} s on {hands} processors, {memory}; {} clusters in {} levels, a file of {:.1} MB, {:.1} bytes a triangle",
        triangles.len(),
        packed.words[5],
        packed.words[12],
        bytes / 1e6,
        bytes / triangles.len() as f64
    );
}

fn main() {
    let asked: Vec<String> = env::args().skip(1).collect();
    if let [word, millions] = asked.as_slice()
        && word == "--one"
    {
        return one(millions.parse().expect("how many millions"));
    }
    let own = env::current_exe().expect("this program");
    let asked = if asked.is_empty() {
        vec!["1".into()]
    } else {
        asked
    };
    for millions in asked {
        let done = Command::new(&own).args(["--one", &millions]).status();
        assert!(done.expect("a process").success(), "{millions} millions");
    }
}
