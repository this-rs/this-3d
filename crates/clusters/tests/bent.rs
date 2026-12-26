//! Surfaces that bend, judged from outside: whole in every pose, and in none further from what was given than it says.
mod support;
#[path = "support/arm.rs"]
mod the_arm;
use std::collections::HashMap;
use support::{Dice, Drawn, Grid, Hung, P, Read, bits, carried, volume};
use the_arm::{arm, pose};
use this_3d_clusters::{Bone, Options, Packed, Skin, Source, cook};

/// What is drawn if nothing of it may be off by more than so much, and by how much it says that it is.
fn cut(read: &Read<'_>, most: f32) -> (Vec<Drawn>, f32) {
    let parents = read.parents();
    let own: Vec<Drawn> = (0..read.clusters())
        .map(|c| read.cluster(c))
        .zip(&parents)
        .filter(|(own, parent)| own.far <= most && parent.1 > most)
        .map(|(own, _)| own)
        .collect();
    let off = own.iter().fold(0_f32, |m, c| m.max(c.far));
    (own, off)
}

fn cooked(poses: &[Vec<Bone>]) -> (Vec<P>, Vec<Skin>, Packed) {
    let (positions, triangles, skins) = arm(48, 260);
    // It has an inside, and shows its outside.
    let corners: Vec<_> = (triangles.iter())
        .map(|t| t.map(|v| positions[v as usize]))
        .collect();
    assert!(volume(&corners) > 0.1, "{}", volume(&corners));
    let source = Source {
        positions: &positions,
        triangles: &triangles,
        skins: &skins,
        poses,
        ..Source::default()
    };
    let packed = cook(&source, Options::default()).expect("a surface");
    (positions, skins, packed)
}
fn hung(skin: &Skin) -> Hung {
    (skin.bones, skin.weights)
}

#[test]
fn it_is_whole_in_every_pose_and_no_further_off_than_it_says() {
    let mut dice = Dice(3);
    let poses: Vec<_> = (0..16).map(|_| pose(&mut dice, 1.6)).collect();
    let (positions, skins, packed) = cooked(&poses);
    let read = Read::new(&packed.words);
    assert_eq!((packed.words[1], packed.words[24]), (3, 5));
    let others: Vec<_> = (0..200).map(|_| pose(&mut dice, 1.6)).collect();
    // Each bone where it was bound.
    let rest = vec![[1., 0., 0., 0., 0., 1., 0., 0., 0., 0., 1., 0.]; poses[0].len()];
    let mut levels = Vec::new();
    for most in [0., 0.0004, 0.001, 0.0025, 0.006, 0.015, 0.04] {
        let (drawn, off) = cut(&read, most);
        // Whoever meets at an edge has the same places there, that the same bones carry: so they meet in every pose.
        type Corner = ([u32; 3], Hung);
        let mut edges: HashMap<(Corner, Corner), i32> = HashMap::new();
        for own in &drawn {
            for t in &own.triangles {
                let at = t.map(|v| (bits(own.positions[v as usize]), own.skins[v as usize]));
                for k in 0..3 {
                    let (a, b) = (at[k], at[(k + 1) % 3]);
                    let (key, way) = if a < b { ((a, b), 1) } else { ((b, a), -1) };
                    *edges.entry(key).or_default() += way;
                }
            }
        }
        assert!(edges.values().all(|way| *way == 0), "open at {most}");
        let many: usize = drawn.iter().map(|c| c.triangles.len()).sum();
        let mut worst = [0_f32; 2];
        // As it is at rest, in the poses that it was given, and in others.
        for (which, pose) in (std::iter::once((0, &rest)))
            .chain(poses.iter().map(|pose| (0, pose)))
            .chain(others.iter().map(|pose| (1, pose)))
        {
            let shape = drawn.iter().flat_map(|own| {
                (own.triangles.iter()).map(|t| {
                    t.map(|v| carried(&own.skins[v as usize], pose, own.positions[v as usize]))
                })
            });
            let grid = Grid::new(shape.collect());
            for (p, skin) in positions
                .iter()
                .zip(&skins)
                .step_by(if which == 0 { 7 } else { 37 })
            {
                worst[which] = worst[which].max(grid.apart(carried(&hung(skin), pose, *p)));
            }
        }
        println!(
            "{many} triangles: off by {off:.5} at the most, as it says; {:.5} in the poses that it was given, {:.5} in others",
            worst[0], worst[1]
        );
        // As far as places are rounded.
        assert!(
            worst.iter().all(|worst| *worst <= off + 2. * read.step),
            "{worst:?} for {off}"
        );
        levels.push(many);
    }
    assert!(
        levels[0] > 20_000 && levels.is_sorted_by(|a, b| a >= b) && levels[6] < 700,
        "{levels:?}"
    );
}
