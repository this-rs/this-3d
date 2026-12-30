//! CPU qualification: cargo run --release -p this-3d-flora --example qualify_lod.
//! CSV: 18 deterministic stand members and four orthographic directions.
//! Time excludes tree growth, texture generation, and silhouette rasterisation.
use glam::{Vec2, Vec3};
use std::time::Instant;
use this_3d_flora::{
    far::{Picture, PortraitAxes},
    model::{DETAILS, Mesh},
    stand::stand,
    twig,
};

const N: usize = 512;

fn mask(
    wood: &Mesh,
    leaves: &Mesh,
    texels: &[u8],
    size: [usize; 2],
    angle: f32,
    span: f32,
) -> Vec<bool> {
    let (sin, cos) = angle.sin_cos();
    let mut result = vec![false; N * N];
    for (opaque, mesh) in [(true, wood), (false, leaves)] {
        for t in mesh.index.as_chunks::<3>().0 {
            let ids = [t[0], t[1], t[2]].map(|i| i as usize);
            let p = ids.map(|i| {
                let v = mesh.at[i];
                Vec2::new(0.5 + (cos * v.x + sin * v.z) / span, (v.y + 0.5) / span) * N as f32
            });
            let low = p[0].min(p[1]).min(p[2]).max(Vec2::ZERO);
            let high = p[0].max(p[1]).max(p[2]).min(Vec2::splat(N as f32 - 0.5));
            let area = (p[1] - p[0]).perp_dot(p[2] - p[0]);
            if area.abs() < 1e-6 || low.x > high.x || low.y > high.y {
                continue;
            }
            for y in low.y as usize..=high.y as usize {
                for x in low.x as usize..=high.x as usize {
                    let k = y * N + x;
                    if result[k] {
                        continue;
                    }
                    let c = Vec2::new(x as f32 + 0.5, y as f32 + 0.5);
                    let a = (p[1] - c).perp_dot(p[2] - c) / area;
                    let b = (p[2] - c).perp_dot(p[0] - c) / area;
                    if a < 0.0 || b < 0.0 || a + b > 1.0 {
                        continue;
                    }
                    let uv =
                        a * mesh.uv[ids[0]] + b * mesh.uv[ids[1]] + (1.0 - a - b) * mesh.uv[ids[2]];
                    let u = ((uv.x * size[0] as f32) as usize).min(size[0] - 1);
                    let v = ((uv.y * size[1] as f32) as usize).min(size[1] - 1);
                    result[k] = opaque || texels[4 * (v * size[0] + u) + 3] > 127;
                }
            }
        }
    }
    result
}

#[test]
fn mask_includes_the_last_pixel_centre() {
    let wood = Mesh {
        // At angle zero and unit scale these cover (511.5, 511.5)
        // without reaching the lower edge of the last row or column.
        at: vec![
            Vec3::new(255.25, 510.75, 0.0),
            Vec3::new(255.875, 510.75, 0.0),
            Vec3::new(255.25, 511.375, 0.0),
        ],
        uv: vec![Vec2::ZERO; 3],
        index: vec![0, 1, 2],
        ..Mesh::default()
    };
    let pixels = mask(&wood, &Mesh::default(), &[], [1, 1], 0.0, N as f32);
    assert!(pixels[N * N - 1]);
    assert_eq!(pixels.iter().filter(|&&p| p).count(), 1);
}

fn radial_error(points: &[Vec3], cards: &Mesh) -> f64 {
    let half = cards.at.len() / 2;
    let rows: Vec<_> = (0..half)
        .step_by(2)
        .map(|i| Vec3::new(cards.at[half + i].x, cards.at[i].y, cards.at[i].z).as_dvec3())
        .collect();
    assert!(rows.len() >= 2 && rows.windows(2).all(|w| w[0].y < w[1].y));
    assert!(points.windows(2).all(|w| w[0].y <= w[1].y));
    let mut worst = 0.0f64;
    for w in points.windows(2) {
        for j in 0..=32 {
            let p = w[0].as_dvec3().lerp(w[1].as_dvec3(), f64::from(j) / 32.0);
            let i = rows
                .partition_point(|r| r.y <= p.y)
                .clamp(1, rows.len() - 1);
            let (a, b) = (rows[i - 1], rows[i]);
            let t = ((p.y - a.y) / (b.y - a.y)).clamp(0.0, 1.0);
            let r = a.lerp(b, t);
            worst = worst.max((r.x - p.x).hypot(r.z - p.z));
        }
    }
    worst
}

/// Intersection over union and signed relative area, each against the
/// *same* near reference. Counting opaque pixels alone misses shifted branches.
fn compare(reference: &[bool], mask: &[bool]) -> (f64, f64) {
    let n = reference.iter().filter(|&&b| b).count();
    let m = mask.iter().filter(|&&b| b).count();
    let common = reference
        .iter()
        .zip(mask)
        .filter(|(a, b)| **a && **b)
        .count();
    assert!(n > 0);
    (common as f64 / (n + m - common) as f64, m as f64 / n as f64)
}

fn oblique(selected: &[usize], twigs: &[Vec<u8>; 3]) {
    println!(
        "tree,family,seed,level,azimuth,diagonal,old_iou,new_iou,old_area,new_area,old_triangles,new_triangles,diagonal_us"
    );
    for (which, one) in stand().iter().enumerate() {
        if !selected.is_empty() && !selected.contains(&which) {
            continue;
        }
        let tree = one.grown();
        let twig = &twigs[one.family];
        let span = (tree.height() * 1.7 + 1.0).max(8.0);
        let cardinal = tree.portrait(one.family, twig);
        let start = Instant::now();
        let diagonal = tree.portrait_on(one.family, twig, PortraitAxes::Diagonal);
        let cost = start.elapsed().as_micros();
        let near = tree.model(one.family, one.seed, &DETAILS[0]);
        let far = [2, 3].map(|level| tree.model(one.family, one.seed, &DETAILS[level]));
        for degrees in (0..16)
            .map(|k| k as f32 * 11.25)
            .chain([30., 60., 120., 150.])
        {
            let angle = degrees.to_radians();
            let use_diagonal = PortraitAxes::nearest(angle) == PortraitAxes::Diagonal;
            let reference = mask(
                &near.wood,
                &near.leaves,
                twig,
                [twig::WIDE, twig::TALL],
                angle,
                span,
            );
            for (model, level) in far.iter().zip([2, 3]) {
                let score = |(p, m): &(Picture, Mesh)| {
                    let silhouette = mask(&model.wood, m, &p.texels, [p.wide, p.tall], angle, span);
                    let (iou, area) = compare(&reference, &silhouette);
                    (iou, area, (model.wood.index.len() + m.index.len()) / 3)
                };
                let (i, a, t) = score(&cardinal);
                let (j, b, u) = if use_diagonal {
                    score(&diagonal)
                } else {
                    (i, a, t)
                };
                println!(
                    "{which},{},{},{level},{degrees},{use_diagonal},{i:.6},{j:.6},{a:.6},{b:.6},{t},{u},{cost}",
                    one.family, one.seed
                );
            }
        }
    }
}

fn main() {
    let small = twig::leaves().map(|l| l.picture(64, 96));
    let twigs = [0, 1, 2].map(|i| twig::twig(i).picture(&small));
    let selected: Vec<usize> = std::env::args()
        .skip(1)
        .filter(|s| s != "--oblique")
        .map(|s| s.parse().expect("tree index"))
        .collect();
    if std::env::args().any(|a| a == "--oblique") {
        return oblique(&selected, &twigs);
    }
    println!(
        "tree,family,seed,level,azimuth,radial_m,portrait_us,model_us,cards_triangles,total_triangles,area_ratio,iou"
    );
    let trees = stand();
    for (which, one) in trees.iter().enumerate() {
        if !selected.is_empty() && !selected.contains(&which) {
            continue;
        }
        let tree = one.grown();
        let twig = &twigs[one.family];
        let start = Instant::now();
        let (picture, cards) = tree.portrait(one.family, twig);
        let portrait_us = start.elapsed().as_micros();
        let off = radial_error(&tree.axes[0].points, &cards);
        let span = (tree.height() * 1.7 + 1.0).max(8.0);
        let directions = [0.0f32, 45.0, 90.0, 135.0];
        let mut reference = Vec::new();
        for (level, detail) in DETAILS.iter().enumerate() {
            let start = Instant::now();
            let model = tree.model(one.family, one.seed, detail);
            let model_us = start.elapsed().as_micros();
            let (leaves, texels, size) = if detail.sprays > 0 {
                (&model.leaves, twig.as_slice(), [twig::WIDE, twig::TALL])
            } else {
                (
                    &cards,
                    picture.texels.as_slice(),
                    [picture.wide, picture.tall],
                )
            };
            for (d, angle) in directions.iter().enumerate() {
                let silhouette = mask(&model.wood, leaves, texels, size, angle.to_radians(), span);
                let count = silhouette.iter().filter(|x| **x).count();
                if level == 0 {
                    reference.push(silhouette.clone());
                }
                let base = &reference[d];
                let original = base.iter().filter(|x| **x).count();
                let both = base
                    .iter()
                    .zip(&silhouette)
                    .filter(|(a, b)| **a && **b)
                    .count();
                assert!(
                    original > 0,
                    "empty LOD0 mask for tree {which} at {angle} degrees"
                );
                let either = count + original - both;
                println!(
                    "{which},{},{},{level},{angle},{off:.9},{portrait_us},{model_us},{},{},{:.6},{:.6}",
                    one.family,
                    one.seed,
                    cards.index.len() / 3,
                    (model.wood.index.len() + leaves.index.len()) / 3,
                    count as f64 / original as f64,
                    both as f64 / either as f64
                );
            }
        }
    }
}

#[test]
fn oblique_bakes_recover_the_near_outline() {
    let trees = stand();
    let small = twig::leaves().map(|l| l.picture(64, 96));
    for which in [3, 7, 17] {
        let one = &trees[which];
        let tree = one.grown();
        let twig = twig::twig(one.family).picture(&small);
        let span = (tree.height() * 1.7 + 1.0).max(8.0);
        let near = tree.model(one.family, one.seed, &DETAILS[0]);
        let old = tree.portrait(one.family, &twig);
        let new = tree.portrait_on(one.family, &twig, PortraitAxes::Diagonal);
        for degrees in [45.0_f32, 135.0] {
            let angle = degrees.to_radians();
            let reference = mask(
                &near.wood,
                &near.leaves,
                &twig,
                [twig::WIDE, twig::TALL],
                angle,
                span,
            );
            for detail in &DETAILS[2..] {
                let far = tree.model(one.family, one.seed, detail);
                let iou = |(p, m): &(Picture, Mesh)| {
                    compare(
                        &reference,
                        &mask(&far.wood, m, &p.texels, [p.wide, p.tall], angle, span),
                    )
                    .0
                };
                assert!(
                    iou(&new) > iou(&old) + 0.1,
                    "tree {which} at {degrees} degrees"
                );
            }
        }
    }
}
