//! `cargo run --release -p this-3d-flora --features glb --example tree -- DIR [WHICH] [LEVEL] [AZIMUTH_DEGREES]`: a tree of the stand (0 to 17) as a file that any engine reads, `LEVEL` from 0 (beside
//! it) to 3 (on the horizon).
//! At levels 2 and 3, supply a known viewing angle to bake the nearest pair.
//! A GLB has fixed cards and does not change bakes when the camera moves.
use this_3d_flora::far::{Picture, PortraitAxes};
use this_3d_flora::model::DETAILS;
use this_3d_flora::{bark, glb, stand::stand, twig};

fn main() {
    let mut words = std::env::args().skip(1);
    let dir = words.next().expect("where to write");
    let mut number = |or: usize| words.next().map_or(or, |w| w.parse().expect("a number"));
    let (which, level) = (number(10), number(0));
    let azimuth = words
        .next()
        .map_or(0.0, |s| s.parse::<f32>().expect("degrees"));
    assert!(azimuth.is_finite(), "expected a finite azimuth");
    let axes = PortraitAxes::nearest(azimuth.to_radians());
    let one = &stand()[which];
    let relief = match one.family {
        0 => bark::grow(&bark::SPRUCE, 512, 1024, 11),
        1 => bark::smooth(512, 1024, 12),
        _ => bark::grow(&bark::PINE, 512, 1024, 13),
    };
    let leaves = twig::leaves().map(|l| l.picture(256, 384));
    let tree = one.grown();
    let mut picture = Picture::twig(twig::twig(one.family).picture(&leaves));
    let detail = &DETAILS[level];
    let mut model = tree.model(one.family, one.seed, detail);
    if detail.sprays == 0 {
        (picture, model.leaves) = tree.portrait_on(one.family, &picture.texels, axes);
    }
    let bytes = glb::write(one.family, &model, &relief, &picture);
    let name = format!(
        "{dir}/{}-{which}-{level}.glb",
        ["spruce", "beech", "pine"][one.family]
    );
    println!(
        "{name}: {} triangles, {} bytes",
        model.triangles(),
        bytes.len()
    );
    std::fs::write(name, bytes).unwrap();
}
