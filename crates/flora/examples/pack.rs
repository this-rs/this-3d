//! `cargo run --release -p this-3d-flora --example pack -- web/examples/descent`: the stand of Nadir, its bark, its leaves and its feet.
use this_3d_flora::{bark, litter, pack, stand::stand, twig};

fn main() {
    let out = std::env::args().nth(1).expect("where to write");
    let trees: Vec<_> = stand().iter().map(|i| (i.family, i.grown())).collect();
    let bytes = pack::pack(&trees);
    println!("{} trees, {} bytes", trees.len(), bytes.len());
    std::fs::write(format!("{out}/materials/trees.bin"), bytes).unwrap();

    let feet: Vec<_> = stand()
        .iter()
        .zip(&trees)
        .map(|(i, t)| t.1.foot(i.seed))
        .collect();
    let tall: Vec<f32> = trees.iter().map(|t| t.1.height()).collect();
    std::fs::write(
        format!("{out}/footprints.js"),
        pack::footprints(&feet, &tall),
    )
    .unwrap();

    let start = std::time::Instant::now();
    let kinds = [
        bark::grow(&bark::SPRUCE, 512, 1024, 11),
        bark::smooth(512, 1024, 12),
        bark::grow(&bark::PINE, 512, 1024, 13),
    ];
    let leaves = twig::leaves().map(|l| l.picture(256, 384));
    let twigs = [0, 1, 2].map(twig::twig);
    let small = leaves.each_ref().map(|l| l.half());
    let floors = [
        litter::leaves(&small, 512, 0.6, 11),
        litter::needles(512, 0.6, 12),
        litter::moss(512, 0.55, 13),
    ];
    let wood = pack::wood(&kinds, &leaves, &twigs, &feet, &floors);
    let small = miniz_oxide::deflate::compress_to_vec_zlib(&wood, 9);
    println!(
        "bark, leaves and feet: {} bytes, {} in the file, {:?}",
        wood.len(),
        small.len(),
        start.elapsed()
    );
    std::fs::write(format!("{out}/materials/wood.bin"), small).unwrap();
}
