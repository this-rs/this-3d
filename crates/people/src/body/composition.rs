//! Changes to soft tissue on the fitted body, before the arms hang or clothes are cut.
//! All regions are assigned in the reference pose. A change of stature or leg length
//! cannot shift a depot across a joint. Depth is in metres, not a fraction of a radius.

use super::{Covered, Frame, normals};
use crate::genes::{Composition, lisse};
use glam::Vec3;
use std::sync::OnceLock;

/// Relative contributions of the abdominal wall and flanks, seat and proximal thigh,
/// and remaining subcutaneous cover. Fade towards the rib cage, groin and knee.
/// These are smooth anatomical approximations, not measured compartment volumes.
pub(crate) fn depots(q: Vec3) -> Vec3 {
    let x = q.x.abs();
    let band = |a, b, c, d| lisse(a, b, q.y) * lisse(d, c, q.y);
    let trunk = lisse(0.25, 0.18, x);
    let front = lisse(-0.02, 0.10, q.z);
    let flank = lisse(0.055, 0.15, x);
    let abdomen = band(0.89, 1.016, 1.094, 1.249) * trunk * (0.18 + 0.82 * front.max(0.75 * flank));
    let seat = band(0.74, 0.86, 0.935, 1.054) * lisse(0.012, 0.075, x) * lisse(0.06, -0.09, q.z);
    let outer = lisse(0.035, 0.157, x);
    let thigh = band(0.55, 0.735, 0.87, 1.01) * (0.19 + 0.81 * outer) * lisse(0.0, 0.052, x);
    let lower = seat + (1.0 - seat) * thigh;
    let back = band(1.05, 1.20, 1.31, 1.40) * trunk * lisse(0.0, -0.08, q.z);
    let arm = lisse(0.208, 0.285, x) * lisse(0.37, 0.30, x) * lisse(0.06, -0.04, q.z);
    Vec3::new(abdomen, lower, 0.33 * back + 0.36 * arm)
}

/// Subcutaneous insulation softens the fine detail of the atlas only where fat lies.
pub(crate) fn relief(c: Composition, q: Vec3) -> f32 {
    if c.fat == 0.0 && c.fat_distribution == 0.0 {
        return 1.0;
    }
    let d = depots(q);
    let cover = c.fat * d.element_sum() + c.fat_distribution * (d.x - d.y);
    (-0.48 * cover).exp().clamp(0.35, 1.45)
}

/// Smooth directions along the actual surface. Leave joint lines and bony ridges
/// free, even when the map of the muscle bellies is softened across a whole group.
fn smooth(v: &mut [Vec3], near: &[Vec<u32>], rounds: usize) {
    for _ in 0..rounds {
        let was = v.to_vec();
        for (i, around) in near.iter().enumerate() {
            if !around.is_empty() {
                let mean =
                    around.iter().map(|j| was[*j as usize]).sum::<Vec3>() / around.len() as f32;
                v[i] = was[i].lerp(mean, 0.55);
            }
        }
    }
}

fn muscles(f: &Frame, near: &[Vec<u32>]) -> &'static [Vec3] {
    static MAP: OnceLock<Vec<Vec3>> = OnceLock::new();
    MAP.get_or_init(|| {
        let looks = normals(&f.mean, &f.triangles);
        let mut map: Vec<Vec3> = f
            .mean
            .iter()
            .zip(looks)
            .map(|(&q, n)| {
                let bulk = (Covered::contractile(q, n) / 0.010).clamp(0.0, 1.15);
                let upper =
                    lisse(1.08, 1.25, q.y) * lisse(1.46, 1.39, q.y) * lisse(0.53, 0.42, q.x.abs());
                let lower = lisse(0.14, 0.26, q.y) * lisse(1.01, 0.88, q.y);
                Vec3::new(upper, lower, 0.0) * bulk
            })
            .collect();
        smooth(&mut map, near, 5);
        for (m, q) in map.iter_mut().zip(&f.mean) {
            m.y *= lisse(0.0, 0.046, q.x.abs());
        }
        map
    })
}

/// Signed volume (six times cubic metres). Only differences on the same topology
/// matter. The boundary at the neck never moves.
fn volume(mesh: &[Vec3], f: &Frame) -> f64 {
    f.triangles
        .iter()
        .map(|t| {
            let [a, b, c] = t.map(|i| mesh[i as usize].as_dvec3());
            a.dot((b - a).cross(c - a))
        })
        .sum()
}

/// Balance the volume removed and added on this person's actual skin. Both depths
/// are bounded. The larger of the two lobes gives way until their volumes match.
fn transfer(mesh: &mut [Vec3], f: &Frame, directions: &[Vec3], regions: &[Vec3], depth: f32) {
    if depth == 0.0 {
        return;
    }
    let original = mesh.to_vec();
    let target = volume(&original, f);
    let (mut low, mut high) = (-1.0_f32, 1.0_f32);
    for _ in 0..14 {
        let mid = 0.5 * (low + high);
        for i in 0..mesh.len() {
            let a = regions[i].x * (1.0 + mid.min(0.0));
            let b = regions[i].y * (1.0 - mid.max(0.0));
            mesh[i] = original[i] + directions[i] * (depth * (a - b));
        }
        if (volume(mesh, f) - target) * f64::from(depth) > 0.0 {
            high = mid;
        } else {
            low = mid;
        }
    }
}

pub(super) fn apply(
    mesh: &mut [Vec3],
    rest: &[Vec3],
    near: &[Vec<u32>],
    c: Composition,
    covered: Covered,
    size: f32,
) {
    let f = Frame::shipped();
    let mut directions = normals(mesh, &f.triangles);
    smooth(&mut directions, near, 5);
    let regions: Vec<Vec3> = f.mean.iter().copied().map(depots).collect();
    // Use the existing estimate of under-skin thickness rather than total weight.
    // A very lean body has less available to move. Keep a layer in the donor region.
    let thickness = (covered.fat / 0.42).min(0.031) / size;
    for ((q, n), d) in mesh.iter_mut().zip(&directions).zip(&regions) {
        *q += *n * (thickness * 0.70 * c.fat * d.element_sum());
    }
    let available = thickness * (1.0 + 0.70 * c.fat);
    transfer(
        mesh,
        f,
        &directions,
        &regions,
        available * 0.56 * c.fat_distribution,
    );
    if c.muscle_distribution != 0.0 {
        // A belly thickens across the bones. Project off each fitted bone axis,
        // blending by the original rig weights. Taper before hinge and distal
        // joints on both sides. The gluteals and deltoids can wrap the root.
        let mut axes = vec![None; rest.len()];
        for side in ["l_", "r_"] {
            let at = |name: &str| crate::frame::joint(&format!("{side}{name}"));
            for (a, b, root) in [
                ("uparm", "lowarm", true),
                ("lowarm", "wrist", false),
                ("upleg", "lowleg", true),
                ("lowleg", "foot", false),
            ] {
                let d = rest[at(b)] - rest[at(a)];
                axes[at(a)] = Some((d.normalize(), d.length(), root));
            }
        }
        for (i, n) in directions.iter_mut().enumerate() {
            let normal = *n;
            for (j, w) in f.follows[i].iter() {
                if let Some((axis, length, root)) = axes[j] {
                    let t = (mesh[i] - rest[j]).dot(axis) / length;
                    let near = if root { 1.0 } else { lisse(0.07, 0.27, t) };
                    let radial = normal - axis * normal.dot(axis);
                    *n += w * (radial * (near * lisse(0.95, 0.75, t)) - normal);
                }
            }
        }
        transfer(
            mesh,
            f,
            &directions,
            muscles(f, near),
            0.012 * covered.flesh * c.muscle_distribution / size,
        );
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::frame::joint;
    use crate::{
        cut::{Limb, Measures},
        design::Design,
        genes::Genes,
    };
    use serde_json::json;

    #[test]
    fn tissue_controls_are_optional_and_bounded() {
        for key in ["fat", "fat_distribution", "muscle_distribution"] {
            let recipe = |x: f32| Design::from_value(&json!({"build":{(key):x}}));
            assert_eq!(
                recipe(0.0).unwrap().genes,
                Design::read("{}").unwrap().genes
            );
            for x in [-1.01, 1.01] {
                assert!(recipe(x).unwrap_err().contains(&format!("build.{key}")));
            }
        }
    }

    #[test]
    fn a_transfer_changes_tapes_not_the_skeleton_or_total_volume() {
        for (sex, age) in [(-1.0, 28.0), (1.0, 63.0)] {
            let mut g = Genes::drawn(3, sex, age, 0.3);
            g.build.weight = 0.7;
            g.build.muscle = 2.0;
            let make = |fat, fat_distribution, muscle_distribution| {
                let mut g = g.clone();
                g.build.composition = Composition {
                    fat,
                    fat_distribution,
                    muscle_distribution,
                };
                super::super::tests::stand(&g).0
            };
            let lean = make(-0.65, 0.0, 0.0);
            let broad = make(0.65, 0.0, 0.0);
            let central = make(0.65, 1.0, 0.0);
            let lower = make(0.65, -1.0, 0.0);
            let upper_body = make(-0.65, 0.0, 1.0);
            let lower_body = make(-0.65, 0.0, -1.0);
            let f = Frame::shipped();
            let litres = |s: &super::super::Stand| {
                volume(&s.spread.long, f) * f64::from(s.spread.size).powi(3) * 1000.0 / 6.0
            };
            assert!(litres(&broad) > litres(&lean) + 1.0);
            for (s, base) in [
                (&central, &broad),
                (&lower, &broad),
                (&upper_body, &lean),
                (&lower_body, &lean),
            ] {
                assert_eq!(s.spread.rest, lean.spread.rest);
                assert!((litres(s) - litres(base)).abs() < 0.003);
                assert!((s.ground - base.ground).abs() < 0.0001);
                assert!(s.places.iter().all(|q| q.is_finite()));
            }
            let tape = |s: &super::super::Stand| {
                let m = Measures::of(s);
                let at = |n: &str| m.joints[joint(n)];
                let hips = at("hips").y;
                let arm = at("l_uparm");
                let elbow = at("l_lowarm");
                let axis = (elbow - arm).normalize();
                [
                    m.level(Limb::Trunk, hips + 0.12).unwrap().round(),
                    m.level(Limb::Trunk, hips - 0.02).unwrap().round(),
                    m.level(Limb::Leg(false), at("l_upleg").lerp(at("l_lowleg"), 0.42).y)
                        .unwrap()
                        .round(),
                    m.ring(
                        Limb::Arm(false),
                        arm.lerp(elbow, 0.55),
                        axis.cross(Vec3::Z).normalize(),
                        Vec3::Z,
                    )
                    .unwrap()
                    .round(),
                ]
            };
            let (a, b) = (tape(&central), tape(&lower));
            assert!(
                a[0] > b[0] + 0.03 && a[1] + 0.02 < b[1] && a[2] + 0.01 < b[2],
                "{a:?} {b:?}"
            );
            let (u, l) = (tape(&upper_body), tape(&lower_body));
            assert!(u[3] > l[3] + 0.01 && l[2] > u[2] + 0.01, "{u:?} {l:?}");
        }
    }
}
