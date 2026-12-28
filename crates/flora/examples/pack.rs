//! `cargo run --release -p this-3d-flora --example pack -- web/examples/descent/materials/trees.bin`: the stand of Nadir.
use this_3d_flora::{pack::pack, stand::stand};

fn main() {
    let out = std::env::args().nth(1).expect("where to write");
    let trees: Vec<_> = stand().iter().map(|i| (i.family, i.grown())).collect();
    let bytes = pack(&trees);
    println!("{} trees, {} bytes", trees.len(), bytes.len());
    std::fs::write(out, bytes).unwrap();
}
