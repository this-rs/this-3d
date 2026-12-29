//! Lead dynamics on the unsplit, arms-out reference surface. Each record has the
//! index of the corresponding Live point, independent of UV splits and pose.
//! The field describes relative response, not measured clinical properties.

use super::{Covered, Kind, STRANDS, along};
use crate::frame::{Frame, joint};
use crate::genes::{Genes, lisse};
use crate::{body, noise};
use glam::Vec3;

/// Wire order after the three tissue channels. The same point may be pulled by
/// several muscle groups. Each path dies away towards its tendinous ends.
#[derive(Clone, Copy)]
pub(super) enum Group {
    Quad,
    Hamstrings,
    Calf,
    Glute,
    UpperArm,
}

fn support(q: Vec3, n: Vec3) -> ([f32; 5], f32) {
    let mut groups = [0.0f32; 5];
    let mut bone = 0.0f32;
    for strand in STRANDS {
        if strand.kind == Kind::Flesh && strand.group.is_none() {
            continue;
        }
        let faces = lisse(-0.2, 0.65, n.dot(Vec3::from(strand.looks).normalize()));
        if faces == 0.0 {
            continue;
        }
        let (distance, t, same) = along(strand.way, q, n);
        let [a, b, c] = strand.wide;
        let before = lisse(0.0, strand.belly, t);
        let after = lisse(1.0, strand.belly, t);
        let width = if t < strand.belly {
            a + (b - a) * before
        } else {
            c + (b - c) * after
        };
        let strength = faces * same * lisse(2.2, 0.25, distance / width);
        if let Some(group) = strand.group {
            let w = &mut groups[group as usize];
            *w = w.max(strength * before * after);
        } else {
            bone = bone.max(strength);
        }
    }
    (groups, bone)
}

/// Sixteen bytes per point: adipose depth in quarter millimetres, skin firmness,
/// mobility and the five muscle weights in Group order (all except depth UNORM8),
/// then four bind joint indices followed by their four UNORM8 weights.
pub(crate) fn tissue(g: &Genes) -> Vec<u8> {
    let frame = Frame::shipped();
    let normals = body::normals(&frame.mean, &frame.triangles);
    let at = |name| frame.joints[joint(name)];
    let shoulder = at("l_uparm");
    let arm = at("l_lowarm") - shoulder;
    let knee = at("l_lowleg").y;
    let covered = Covered::of(g);
    let c = g.build.composition;
    let age = lisse(25.0, 85.0, g.age);
    let seed = (g.seed ^ (g.seed >> 32)) as u32;
    let mut out = Vec::with_capacity(16 * frame.mean.len());
    let byte = |v: f32| (v.clamp(0.0, 1.0) * 255.0).round() as u8;
    for ((&p, mut n), link) in frame.mean.iter().zip(normals).zip(&frame.follows) {
        let q = Vec3::new(p.x.abs(), p.y, p.z);
        if p.x < 0.0 {
            n.x = -n.x;
        }
        // Exclude the hands, feet and neck. The inner elbow and knee fold
        // stay attached even if the surface on either side moves freely.
        let arm_t = (q - shoulder).dot(arm) / arm.length_squared();
        let limb = if q.x > 0.21 {
            lisse(0.99, 0.72, arm_t)
        } else {
            lisse(0.12, 0.24, q.y) * lisse(0.035, 0.106, (q.y - knee).abs())
        };
        let free = limb * lisse(1.46, 1.32, q.y) * lisse(0.45, 0.34, q.x);
        if free == 0.0 {
            out.extend([0, 255, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
            continue;
        }
        let (groups, bone) = support(q, n);
        let free = free * (1.0 - bone);
        let upper = lisse(1.04, 1.23, q.y);
        let strength = covered.flesh * (1.0 + 0.28 * c.muscle_distribution * (2.0 * upper - 1.0));
        let muscle = groups.iter().copied().fold(0.0f32, f32::max);
        let depots = body::depots(q);
        let shift = 0.56 * c.fat_distribution;
        let layer = depots.x * (1.0 + shift) + depots.y * (1.0 - shift) + depots.z;
        let variation = noise::cloud(p, 0.105, seed);
        let mm = 1000.0
            * (covered.fat / 0.42).min(0.031)
            * (1.0 + 0.70 * c.fat)
            * (0.20 + 0.80 * layer)
            * (1.0 + 0.09 * variation)
            * free;
        let tone = (0.61 - 0.31 * age + 0.16 * strength * muscle - 0.19 * lisse(2.0, 32.0, mm)
            + 0.05 * variation)
            .clamp(0.0, 1.0);
        let mobility =
            free * (0.30 + 0.54 * lisse(0.0, 25.0, mm) + 0.16 * muscle) * (1.0 - 0.40 * tone);
        out.extend([
            (4.0 * mm).round() as u8,
            byte(1.0 - free * (1.0 - tone)),
            byte(mobility),
        ]);
        out.extend(groups.map(|w| byte(w * free * strength.sqrt())));
        out.extend(link.who);
        out.extend(link.much.map(byte));
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn channels_follow_the_reference_body_and_spare_the_joints() {
        let f = Frame::shipped();
        let g = Genes::drawn(8, 0.0, 30.0, 0.4);
        let field = tissue(&g);
        assert_eq!(field.len(), 16 * f.mean.len());
        assert_eq!(field, tissue(&g));
        let mut strong = [0; 5];
        let mut active = 0;
        for (row, p) in field.as_chunks::<16>().0.iter().zip(&f.mean) {
            let x = p.x.abs();
            if p.y < 0.12 || p.y > 1.46 || x > 0.46 || (p.y - 0.49).abs() < 0.025 {
                assert_eq!(&row[2..8], &[0; 6], "{p}");
            }
            if row[2] > 0 {
                active += 1;
                let sum: i32 = row[12..].iter().map(|&x| i32::from(x)).sum();
                assert!((253..=257).contains(&sum) && row[8..12].iter().all(|&x| x < 53));
            }
            for (k, v) in row[3..8].iter().enumerate() {
                if *v < 64 {
                    continue;
                }
                let expected = match k {
                    0 => (0.53..0.92).contains(&p.y) && p.z > -0.02,
                    1 => (0.53..0.86).contains(&p.y) && p.z < 0.0,
                    2 => (0.14..0.47).contains(&p.y) && p.z < 0.0,
                    3 => (0.78..1.02).contains(&p.y) && p.z < 0.0,
                    _ => x > 0.165 && p.y > 1.18,
                };
                assert!(expected, "channel {k} at {p}: {row:?}");
                strong[k] += 1;
            }
        }
        println!(
            "{} records, {active} mobile, groups >=64: {strong:?}",
            field.len() / 16
        );
        assert!(strong.iter().all(|n| *n > 20), "{strong:?}");
    }

    #[test]
    fn age_and_tissue_change_local_response() {
        let f = Frame::shipped();
        let mut g = Genes::drawn(17, 0.0, 25.0, 0.4);
        let young = tissue(&g);
        g.age = 85.0;
        let old = tissue(&g);
        g.build.composition.fat_distribution = 1.0;
        let central = tissue(&g);
        g.build.composition.fat_distribution = -1.0;
        let lower = tissue(&g);
        let abdomen = Vec3::new(0.0, 1.05, 0.15);
        let glute = Vec3::new(0.09, 0.9, -0.13);
        let at = |q: Vec3| {
            f.mean
                .iter()
                .enumerate()
                .min_by(|(_, a), (_, b)| a.distance_squared(q).total_cmp(&b.distance_squared(q)))
                .unwrap()
                .0
                * 16
        };
        let (a, b) = (at(abdomen), at(glute));
        assert!(central[a] > lower[a] && central[b] < lower[b]);
        assert!(young[a + 1] > old[a + 1] && young[b + 1] > old[b + 1]);
        g.build.composition.fat = 1.0;
        let full = tissue(&g);
        g.build.composition.fat = -1.0;
        let thin = tissue(&g);
        assert!(full[b] > thin[b] && full[b + 2] > thin[b + 2]);
    }
}
