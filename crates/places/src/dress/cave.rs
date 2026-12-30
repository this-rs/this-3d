//! The dressing of a cave. Its rock is that of [`crate::cave`], that physics bumps into as well; the dressing
//! gives it its matter and what lives there: dripstones, scree, torches, crystals, mushrooms, and under the
//! shaft of daylight the places where the light makes things grow.
//!
//! What stands where one walks is in the rock (its columns, its slope); all the rest is at the foot of the
//! walls, above heads, or low enough to be stepped over.

mod speleothem;

use super::{
    Beam, Dressing, Green, Kind, Lamp, Levels, Matter, Part, Plant, Seen, Spot, Surface, Water,
};
use crate::age::{Aged, Past};
use crate::cave::{Cave, GATE, Rock, SHAFT, Sheet, Shell, relief::Ground};
use crate::everywhere;
use crate::noise::{Dice, hash, unit, value3};
use crate::shapes::{Mesh, STRIDE, icosphere, tube};
use glam::Vec3;
use speleothem::{Drip, grow_all};
use std::f32::consts::TAU;

/// The side of the pieces of rock.
const PIECE: f32 = 12.0;
/// How fine the surface is that water runs over.
const WET: f32 = 0.12;
/// How far the small things are seen.
const DETAILS: f32 = 45.0;
/// How many lights a cave has at most. (A cave is dark between its fires:
/// at thirty-two the whole of it was lit like a museum, and nothing in a
/// photograph of one is.)
const FIRES: usize = 16;
/// The lamps that the lava of a cave carries, at most.
const GLOWS: usize = 10;
/// The height, above the foot of the walls, where the vault goes away when the cave is seen from above.
const CUT: f32 = 2.7;

struct Tints {
    rock: [[f32; 3]; 2],
    second: Surface,
    floor: [f32; 3],
    gloss: f32,
    glow: [f32; 3],
}
/// A rock for each name of `cave::ROCKS`: limestone, basalt, sandstone, ice.
const TINTS: [Tints; 4] = [
    Tints {
        rock: [[0.30, 0.262, 0.21], [0.235, 0.21, 0.18]],
        second: Surface::Gravel,
        floor: [0.42, 0.36, 0.29],
        gloss: 0.72,
        glow: [0.32, 0.74, 1.0],
    },
    Tints {
        rock: [[0.085, 0.085, 0.09], [0.062, 0.062, 0.07]],
        second: Surface::Gravel,
        floor: [1.0, 0.98, 0.95],
        gloss: 0.66,
        glow: [0.95, 0.42, 0.72],
    },
    Tints {
        rock: [[0.42, 0.22, 0.115], [0.34, 0.17, 0.09]],
        second: Surface::Sand,
        floor: [1.15, 1.2, 1.25],
        gloss: 0.9,
        glow: [0.4, 1.0, 0.75],
    },
    Tints {
        rock: [[0.42, 0.6, 0.74], [0.5, 0.68, 0.8]],
        second: Surface::Snow,
        floor: [1.5, 1.25, 1.12],
        gloss: 0.32,
        glow: [0.5, 0.6, 1.0],
    },
];

/// A fallen block: plain faces, cut by a few planes.
pub(crate) fn block(seed: u32, level: u32) -> Mesh {
    let mut a = Dice::new(u64::from(seed) * 313 + 11);
    let plans: Vec<(Vec3, f32)> = (0..9)
        .map(|_| {
            (
                Vec3::new(a.sign(), a.sign() * 0.9, a.sign()).normalize_or(Vec3::Y),
                a.between(0.5, 0.82),
            )
        })
        .collect();
    let (d, f) = icosphere(level);
    let mut m = Mesh::default();
    for v in &d {
        let mut r = 1.0f32;
        for (n, k) in &plans {
            let c = v.dot(*n);
            if c > 0.05 {
                r = r.min(k / c);
            }
        }
        r *= 1.0
            + 0.1 * (value3((*v * 3.1 + Vec3::splat(5.0)).to_array(), seed) - 0.5)
            + 0.05 * (value3((*v * 8.0).to_array(), seed ^ 3) - 0.5);
        m.vertex(
            *v * r * Vec3::new(1.0, 0.78, 0.92),
            *v,
            Vec3::splat(0.38 + 0.14 * v.y + 0.16 * (value3((*v * 2.0).to_array(), seed ^ 9) - 0.5)),
            0.0,
        );
    }
    m.indices.extend(f.iter().flatten());
    m.smooth((0, 0));
    m
}
/// A cluster of crystals, planted at y = 0: prisms with six sides, their points; the inside glows, more so at the foot.
fn crystals(seed: u32) -> Mesh {
    let mut a = Dice::new(u64::from(seed) * 911 + 3);
    let mut m = Mesh::default();
    for k in 0..a.between(6.0, 10.0) as u32 {
        let (angle, lean) = (
            a.draw() * TAU,
            if k == 0 { 0.12 } else { a.between(0.25, 0.95) },
        );
        let axis = Vec3::new(angle.cos() * lean, 1.0, angle.sin() * lean).normalize();
        let (long, r) = if k == 0 {
            (1.0, 0.15)
        } else {
            (a.between(0.3, 0.8), a.between(0.05, 0.12))
        };
        let foot = Vec3::new(angle.cos(), 0.0, angle.sin()) * a.between(0.0, 0.16) - axis * 0.1;
        let u = axis.any_orthonormal_vector();
        let v = axis.cross(u);
        let turning = a.draw() * TAU;
        let corner = |j: u32| {
            let t = turning + j as f32 * TAU / 6.0;
            u * t.cos() + v * t.sin()
        };
        let (high, tip) = (foot + axis * long * 0.8, foot + axis * long);
        for j in 0..6 {
            let (c, d) = (corner(j) * r, corner(j + 1) * r);
            // (Each face has its vertices: its edges stay sharp.)
            let n = (c + d).normalize();
            let i = m.vertex(foot + c, n, Vec3::splat(1.0), 0.0);
            m.vertex(foot + d, n, Vec3::splat(1.0), 0.0);
            m.vertex(high + d * 0.92, n, Vec3::splat(0.42), 0.0);
            m.vertex(high + c * 0.92, n, Vec3::splat(0.42), 0.0);
            let n2 = (n * long * 0.2 + axis * r).normalize();
            let q = m.vertex(high + c * 0.92, n2, Vec3::splat(0.42), 0.0);
            m.vertex(high + d * 0.92, n2, Vec3::splat(0.42), 0.0);
            m.vertex(tip, n2, Vec3::splat(0.3), 0.0);
            m.indices
                .extend([i, i + 2, i + 1, i, i + 3, i + 2, q, q + 2, q + 1]);
        }
    }
    // (The faces turned outward, whichever way the axis has laid its sides.)
    for t in m
        .indices
        .clone()
        .as_chunks::<3>()
        .0
        .iter()
        .enumerate()
        .filter_map(|(k, t)| {
            let (a, b, c) = (m.place(t[0]), m.place(t[1]), m.place(t[2]));
            let n = Vec3::from_slice(&m.vertices[t[0] as usize * STRIDE + 3..]);
            ((b - a).cross(c - a).dot(n) < 0.0).then_some(k)
        })
        .collect::<Vec<_>>()
    {
        m.indices.swap(t * 3 + 1, t * 3 + 2);
    }
    m
}
/// A tuft of mushrooms: their pale feet, and their caps that glow from below.
fn mushrooms(seed: u32) -> [Mesh; 2] {
    let mut a = Dice::new(u64::from(seed) * 577 + 13);
    let (mut feet, mut caps) = (Mesh::default(), Mesh::default());
    for _ in 0..a.between(6.0, 11.0) as u32 {
        let (angle, far) = (a.draw() * TAU, a.draw().sqrt() * 0.34);
        let h = a.between(0.08, 0.34) * (1.15 - far);
        let r = h * a.between(0.32, 0.55);
        let foot = Vec3::new(angle.cos() * far, -0.03, angle.sin() * far);
        let head = foot + Vec3::new(angle.cos() * h * 0.25, h, angle.sin() * h * 0.25);
        tube(
            &mut feet,
            &[
                (foot, r * 0.24),
                (foot.lerp(head, 0.5) + Vec3::Y * h * 0.05, r * 0.16),
                (head, r * 0.15),
            ],
            6,
            &|t, _| 0.6 + 0.4 * t,
        );
        let profile = [
            (0.02, -0.02),
            (0.62, -0.06),
            (0.98, -0.1),
            (1.0, -0.02),
            (0.86, 0.24),
            (0.52, 0.44),
            (0.0, 0.52),
        ];
        let base = caps.count();
        for (k, (x, y)) in profile.iter().enumerate() {
            for j in 0..=10u32 {
                let t = j as f32 / 10.0 * TAU;
                let d = Vec3::new(t.cos(), 0.0, t.sin());
                // The underside glows strongly, the top hardly.
                let glow = if k < 3 { 1.0 } else { 0.42 - 0.05 * k as f32 };
                caps.vertex(
                    head + (d * *x + Vec3::Y * *y) * r,
                    (d * *x + Vec3::Y * if k < 3 { -1.0 } else { *y * 1.6 }).normalize_or(Vec3::Y),
                    Vec3::splat(glow),
                    0.0,
                );
            }
        }
        for k in 0..profile.len() as u32 - 1 {
            for j in 0..10 {
                let (p, q) = (base + k * 11 + j, base + (k + 1) * 11 + j);
                caps.indices.extend([p, q, p + 1, p + 1, q, q + 1]);
            }
        }
    }
    [feet, caps]
}
/// A torch: its wooden handle held in an iron ring sealed in the wall (that is toward −z), and its head of blackened rag.
pub(crate) fn torch() -> [Mesh; 3] {
    let (mut wood, mut iron, mut head) = (Mesh::default(), Mesh::default(), Mesh::default());
    let axis = |t: f32| Vec3::new(0.0, -0.34 + 0.66 * t, 0.1 + 0.2 * t);
    tube(
        &mut wood,
        &[
            (axis(0.0), 0.004),
            (axis(0.02), 0.02),
            (axis(0.5), 0.025),
            (axis(1.0), 0.03),
        ],
        9,
        &|_, j| 0.8 + 0.08 * (j % 3) as f32,
    );
    tube(
        &mut head,
        &[
            (axis(0.86), 0.028),
            (axis(0.9), 0.05),
            (axis(1.02), 0.058),
            (axis(1.13), 0.048),
            (axis(1.17), 0.01),
        ],
        11,
        &|t, j| 0.5 + 0.4 * t + 0.12 * (j % 2) as f32,
    );
    let bar = |m: &mut Mesh, a: Vec3, b: Vec3, r: f32| {
        tube(m, &[(a, 0.001), (a, r), (b, r), (b, 0.001)], 6, &|_, _| 1.0)
    };
    bar(&mut iron, Vec3::new(0.0, -0.1, -0.25), axis(0.4), 0.013);
    bar(&mut iron, Vec3::new(0.0, -0.32, -0.25), axis(0.1), 0.011);
    let ring = |m: &mut Mesh, t: f32, r: f32| {
        let l: Vec<(Vec3, f32)> = (0..=12)
            .map(|k| {
                let a = k as f32 / 12.0 * TAU;
                (
                    axis(t) + Vec3::new(a.cos() * r, a.sin() * -0.28 * r, a.sin() * r),
                    0.008,
                )
            })
            .collect();
        tube(m, &l, 5, &|_, _| 1.0);
    };
    ring(&mut iron, 0.4, 0.036);
    ring(&mut iron, 0.12, 0.031);
    ring(&mut iron, 0.88, 0.05);
    // The plate against the rock.
    let (d, f) = icosphere(1);
    let b = iron.count();
    for v in &d {
        iron.vertex(
            Vec3::new(v.x * 0.06, v.y * 0.17 - 0.2, v.z * 0.02 - 0.24),
            *v,
            Vec3::ONE,
            0.0,
        );
    }
    iron.indices.extend(f.iter().flatten().map(|i| i + b));
    [wood, iron, head]
}
/// The envelope of a flame, one high, its foot at y = 0: whoever draws it works out the fire inside (`Kind::Flame`).
pub(crate) fn envelope() -> Mesh {
    let mut m = Mesh::default();
    tube(
        &mut m,
        &[
            (Vec3::Y * -0.06, 0.001),
            (Vec3::Y * -0.06, 0.3),
            (Vec3::Y * 0.3, 0.38),
            (Vec3::Y * 0.7, 0.34),
            (Vec3::Y * 1.05, 0.2),
            (Vec3::Y * 1.05, 0.001),
        ],
        10,
        &|_, _| 1.0,
    );
    m
}

/// The surface that is seen, with what each point lives through: the shadow of the hollows, its veins, the gravel that the floor puts on it.
fn clothe(r: &Rock, shell: &Shell, keep: impl Fn(&[Vec3; 3]) -> bool) -> Mesh {
    let g = r.cave.seed;
    let mut m = Mesh::default();
    let mut rank = vec![u32::MAX; shell.places.len()];
    for t in &shell.triangles {
        if !keep(&t.map(|i| shell.places[i as usize])) {
            continue;
        }
        for i in t {
            let i = *i as usize;
            if rank[i] == u32::MAX {
                let (p, n) = (shell.places[i], shell.normals[i]);
                // The open air there is in front: a hollow stays dark, an edge takes the light.
                let front = (r.clearance(p + n * 0.35) / 0.35).clamp(0.0, 1.0) * 0.45
                    + (r.clearance(p + n * 1.1) / 1.1).clamp(0.0, 1.0) * 0.55;
                let at = |f: f32, k: u32| value3((p * f + Vec3::splat(50.0)).to_array(), g ^ k);
                // Paler beds, others laden with iron; the bottom dirtied. (What water does comes after: see `age`.)
                let layer = p.y * 1.1 + 1.6 * at(0.16, 41);
                let bed = value3([layer * 2.3, 0.5, 0.5], g ^ 42);
                let iron = ((at(0.21, 43) - 0.52) * 4.0).clamp(0.0, 1.0);
                // (Kept within the range dressed stone is kept in: this tint
                // multiplies the picture, and at 0.14 to 1.57 it mottled
                // and burnt where the halls' stone stays even. The hollows
                // still darken, the beds still tell, by less.)
                let mut c = Vec3::splat(0.52 + 0.52 * front * front) * (0.8 + 0.4 * bed);
                c *= Vec3::ONE.lerp(Vec3::new(1.2, 0.84, 0.6), 0.55 * iron);
                // The floor: flat and low; the gravel goes a little up the slope. (The deck of a bridge is one.)
                let (bottom, bridge) = (r.bottom(p.x, p.z), r.footing(p.x, p.z));
                let low = p.y
                    - if (p.y - bridge).abs() < (p.y - bottom).abs() {
                        bridge
                    } else {
                        bottom
                    };
                let floor =
                    ((n.y - 0.62) / 0.3).clamp(0.0, 1.0) * ((0.7 - low) / 0.6).clamp(0.0, 1.0);
                let dirty = 0.75 + 0.4 * at(0.5, 45);
                c = c.lerp(
                    Vec3::splat(0.4 * dirty * (0.45 + 0.55 * front))
                        * Vec3::from(TINTS[r.cave.rock].floor),
                    floor,
                );
                // Water has run here: dark wet streaks down the wall, and
                // where it carried calcite, pale flowstone over the rock.
                let streak = value3([p.x * 2.6, p.y * 0.22, p.z * 2.6], g ^ 0x61);
                let wet =
                    ((streak - 0.58) * 3.2).clamp(0.0, 1.0) * (1.0 - n.y.abs()).clamp(0.0, 1.0);
                c *= 1.0 - 0.2 * wet;
                let flow = ((value3([p.x * 0.55 + 31.0, p.y * 0.3, p.z * 0.55], g ^ 0x62) - 0.62)
                    * 3.4)
                    .clamp(0.0, 1.0)
                    * (1.0 - floor);
                c = c.lerp(Vec3::new(0.98, 0.9, 0.74), 0.35 * flow);
                // The shore is wet rock, not a line: darkening up to a
                // hand's breadth over the water, fading with height.
                if let Some(level) = r.water(p.x, p.z) {
                    let soak = ((level + 0.22 - p.y) / 0.3).clamp(0.0, 1.0);
                    c *= 1.0 - 0.45 * soak;
                }
                // Thin beds tell in the tint as well as in the ledge.
                let thin = 0.5 + 0.5 * (p.y * 16.0 + 3.0 * at(0.4, 63)).sin();
                c *= 0.94 + 0.1 * thin;
                rank[i] = m.vertex(p, n, c, floor);
            }
            m.indices.push(rank[i]);
        }
    }
    m
}

/// A sheet cut in two by a surface: what is below (`f` negative), what is above.
fn slice_by(m: &Shell, f: impl Fn(Vec3) -> f32) -> [Shell; 2] {
    let d: Vec<f32> = m.places.iter().map(|p| f(*p)).collect();
    let mut two = [Shell::default(), Shell::default()];
    for (side, out) in two.iter_mut().enumerate() {
        let inside = |i: u32| (d[i as usize] >= 0.0) == (side == 1);
        let (mut rank, mut cuts) = (
            vec![u32::MAX; m.places.len()],
            std::collections::HashMap::<(u32, u32), u32>::new(),
        );
        for t in &m.triangles {
            let mut poly: Vec<u32> = Vec::new();
            for k in 0..3 {
                let (a, b) = (t[k], t[(k + 1) % 3]);
                if inside(a) {
                    if rank[a as usize] == u32::MAX {
                        rank[a as usize] = out.places.len() as u32;
                        out.places.push(m.places[a as usize]);
                        out.normals.push(m.normals[a as usize]);
                    }
                    poly.push(rank[a as usize]);
                }
                if inside(a) != inside(b) {
                    poly.push(*cuts.entry((a.min(b), a.max(b))).or_insert_with(|| {
                        let (a, b) = (a.min(b) as usize, a.max(b) as usize);
                        let k = d[a] / (d[a] - d[b]);
                        out.places.push(m.places[a].lerp(m.places[b], k));
                        out.normals
                            .push(m.normals[a].lerp(m.normals[b], k).normalize_or(Vec3::Y));
                        out.places.len() as u32 - 1
                    }));
                }
            }
            for k in 1..poly.len().saturating_sub(1) {
                out.triangles.push([poly[0], poly[k], poly[k + 1]]);
            }
        }
    }
    two
}

/// The squares of a metre that a sheet of water covers: its cells, its shore that wavers, and nothing where it would be in the rock.
fn squares(r: &Rock, n: &Sheet) -> Vec<[f32; 2]> {
    let (g, c) = (&r.cave, r.cave.corner());
    let mut seen = std::collections::BTreeSet::new();
    for (i, j) in &n.cells {
        let (x, z) = (c[0] + *i as f32 * g.cell, c[1] + *j as f32 * g.cell);
        for b in (z - 1.4).floor() as i32..=(z + g.cell + 0.4).floor() as i32 {
            for a in (x - 1.4).floor() as i32..=(x + g.cell + 0.4).floor() as i32 {
                seen.insert((a, b));
            }
        }
    }
    seen.into_iter()
        .map(|(a, b)| [a as f32, b as f32])
        .filter(|q| {
            let f: Vec<f32> = [(0.0, 0.0), (1.0, 0.0), (0.0, 1.0), (1.0, 1.0), (0.5, 0.5)]
                .iter()
                .map(|(u, v)| r.bottom(q[0] + u, q[1] + v))
                .collect();
            // (Lower than its own bed: it is no longer its basin.)
            let bed = if n.lava {
                f32::NEG_INFINITY
            } else {
                n.high - 1.3
            };
            f.iter().any(|y| *y < n.high + 0.05) && f.iter().all(|y| *y > bed)
        })
        .collect()
}

/// The frame of a built doorway, at the origin, crossed along z: two piles of dressed stones and their lintel.
pub(crate) fn doorway(seed: u32) -> Mesh {
    let mut m = Mesh::default();
    let mut a = Dice::new(u64::from(seed) * 41 + 3);
    // A stone: its worn edges, its faces a little bumped.
    let mut stone = |c: Vec3, d: Vec3| {
        let f = crate::shapes::soft_box(d.x * 2.0, d.y * 2.0, d.z * 2.0, 0.035);
        let turning = glam::Quat::from_rotation_y(a.sign() * 0.02)
            * glam::Quat::from_rotation_z(a.sign() * 0.008);
        let (shade, base) = (a.between(0.8, 1.15), m.count());
        for (p, n) in f.p.iter().zip(&f.n) {
            m.vertex(
                c + turning * *p + *n * 0.012 * a.sign(),
                turning * *n,
                Vec3::splat(shade * (0.85 + 0.15 * n.y)),
                0.0,
            );
        }
        m.indices.extend(f.f.iter().flatten().map(|i| i + base));
    };
    let (l, h, e) = GATE;
    for s in [-1.0f32, 1.0] {
        let mut y = -0.05;
        for k in 0..5 {
            let dy = (h + 0.05) / 10.0;
            let wide = if k % 2 == 0 { 0.36 } else { 0.27 };
            stone(
                Vec3::new(s * (l - 0.03 + wide), y + dy, 0.0),
                Vec3::new(wide, dy - 0.006, e + 0.07),
            );
            y += 2.0 * dy;
        }
        // The corbel that carries the lintel.
        stone(
            Vec3::new(s * (l + 0.1), h - 0.02, 0.0),
            Vec3::new(0.24, 0.12, e + 0.1),
        );
    }
    stone(
        Vec3::new(0.0, h + 0.27, 0.0),
        Vec3::new(l + 0.62, 0.2, e + 0.12),
    );
    m
}

/// The rock cut at this height above the floor, seen from above: light at the edge, black farther away.
fn cap_of(r: &Rock, frame: [f32; 4], mesh: f32, cut: f32) -> Mesh {
    let mut m = Mesh::default();
    let (nx, nz) = (
        ((frame[2] - frame[0]) / mesh).round() as usize,
        ((frame[3] - frame[1]) / mesh).round() as usize,
    );
    // (It goes a little over the wall: no gap between the two.)
    let field: Vec<(Vec3, f32)> = (0..=nz)
        .flat_map(|j| (0..=nx).map(move |i| (i, j)))
        .map(|(i, j)| {
            let (x, z) = (frame[0] + i as f32 * mesh, frame[1] + j as f32 * mesh);
            let p = Vec3::new(x, r.base(x, z) + cut, z);
            (p, r.clearance(p) - 0.3)
        })
        .collect();
    for j in 0..nz {
        for i in 0..nx {
            let q = [(i, j), (i, j + 1), (i + 1, j + 1), (i + 1, j)]
                .map(|(i, j)| field[j * (nx + 1) + i]);
            if q.iter().all(|c| c.1 >= 0.0 || c.1 < -5.0) {
                continue;
            }
            let mut poly: Vec<(Vec3, f32)> = Vec::new();
            for k in 0..4 {
                let (a, b) = (q[k], q[(k + 1) % 4]);
                if a.1 < 0.0 {
                    poly.push(a);
                }
                if (a.1 < 0.0) != (b.1 < 0.0) {
                    poly.push((a.0.lerp(b.0, a.1 / (a.1 - b.1)), 0.0));
                }
            }
            let base = m.count();
            for (p, d) in &poly {
                m.vertex(
                    *p,
                    Vec3::Y,
                    Vec3::splat(0.5 * (d * 0.9).exp() * ((d + 5.0) / 2.0).clamp(0.0, 1.0)),
                    0.0,
                );
            }
            for k in 1..poly.len() as u32 - 1 {
                m.indices.extend([base, base + k, base + k + 1]);
            }
        }
    }
    m
}

/// Where this ray touches the rock, and which way it looks.
fn hit(r: &Rock, o: Vec3, d: Vec3, far: f32) -> Option<(Vec3, Vec3)> {
    let mut t = 0.0;
    while t < far {
        let v = r.clearance(o + d * t);
        if v < 0.02 {
            let p = o + d * t;
            return Some((p, r.normal(p, 0.15, false)));
        }
        t += (v * 0.6).max(0.03);
    }
    None
}

/// Dresses these caves. `avoid`: where the host puts something (x, z).
pub fn dress(caves: &[Cave], avoid: &[[f32; 2]]) -> Dressing {
    let mut h = Dressing::default();
    for g in caves {
        one(g, avoid, &mut h);
    }
    h
}

fn one(g: &Cave, avoid: &[[f32; 2]], h: &mut Dressing) {
    let r = Rock::new(g);
    let tints = &TINTS[g.rock];
    let open = g.plan.iter().flatten().filter(|o| **o).count();
    // (Fine enough that the rock's smallest octave, a hand's breadth, is
    // carried by the mesh and not only by the picture: at 0.24 the walls
    // had nothing between half a metre and the texel, and read as wax.
    // The clusters' level of detail is what makes this affordable to draw.)
    let mesh = if open as f32 * g.cell * g.cell < 3000.0 {
        0.10
    } else {
        0.16
    };
    let cut = (CUT / mesh).round() * mesh;
    let facing = Matter {
        roughness: tints.gloss,
        second: Some(tints.second),
        tighter: if tints.second == Surface::Gravel {
            4.4
        } else {
            2.6
        },
        ..Matter::plain(tints.rock[0], tints.rock[1])
            // (The quarry picture is four metres wide and its grains, holes
            // and shells are told at that size: spread over less, every grain
            // shrinks and the wall marbles instead of graining.)
            .of(Surface::Rock, 4.0)
            // (Its rocks are in another order than the stones of a hall, and ice is none.)
            .from([1, 3, 2, 4][g.rock])
    };
    let raw = Matter {
        second: None,
        ..facing
    };
    // ——— The rock ———
    // Each piece on a core: its surface, what its points live through, its cut.
    let (waters, lavas): (Vec<_>, Vec<_>) = r.sheets().into_iter().partition(|n| !n.lava);
    let waters: Vec<Water> = waters
        .iter()
        .map(|n| Water {
            height: n.high,
            squares: squares(&r, n),
        })
        .collect();
    let pieces = r.pieces(PIECE);
    let made = everywhere(&pieces, |c| {
        let s = r.surface(mesh, *c, true);
        if s.triangles.is_empty() {
            return None;
        }
        let cap = cap_of(&r, *c, mesh, cut);
        if g.relief.is_some() {
            let [low, high] = slice_by(&s, |p| p.y - r.base(p.x, p.z) - cut);
            return Some((clothe(&r, &low, |_| true), clothe(&r, &high, |_| true), cap));
        }
        let up_high = |t: &[Vec3; 3]| t.iter().all(|p| p.y > cut - 0.02);
        Some((
            clothe(&r, &s, |t| !up_high(t)),
            clothe(&r, &s, up_high),
            cap,
        ))
    });
    // Then water goes through it, for as long as it has been there: all of it at once, for what runs down one piece goes on over the next.
    let (mut rock, mut caps) = (Vec::new(), Vec::new());
    for (low, high, cap) in made.into_iter().flatten() {
        rock.extend([low, high]);
        caps.push(cap);
    }
    if g.rock != 3 {
        let stands = |p: Vec3, _: Vec3| {
            let in_it = waters.iter().any(|w| {
                p.y < w.height + 0.05
                    && (w.squares.iter())
                        .any(|q| (p.x - q[0] - 0.5).abs() < 1.1 && (p.z - q[1] - 0.5).abs() < 1.1)
            });
            f32::from(u8::from(in_it))
        };
        let floor = |p: Vec3| r.footing(p.x, p.z);
        let past = Past {
            seed: g.seed,
            fires: Vec::new(),
            doors: Vec::new(),
            open: r.shaft.map(|p| (p, SHAFT.0)),
            floor: &floor,
            wet: &stands,
            clean: Vec3::ONE,
            leaks: 0.6,
            rock: true,
        };
        let aged = Aged::new(&rock.iter().collect::<Vec<_>>(), &past, WET);
        rock = everywhere(&rock, |m| {
            let mut m = m.clone();
            aged.lay_on(&mut m, true);
            m
        });
    }
    // ——— What hangs from the vault ———
    let mut a = Dice::new(u64::from(g.seed) * 6151 + 17);
    let mut drips: Vec<Drip> = Vec::new();
    let mut blocks: [Vec<Spot>; 5] = Default::default();
    let mut stones: [Vec<Spot>; 3] = Default::default();
    // (A built doorway stays clear, on one side as on the other.)
    let thresholds: Vec<[f32; 2]> = g
        .gates
        .iter()
        .flat_map(|p| {
            let c = g.passage(p);
            let along_x = p.along_x;
            [-1.6f32, -0.8, 0.0, 0.8, 1.6].map(|u| {
                if along_x {
                    [c[0] + u, c[1]]
                } else {
                    [c[0], c[1] + u]
                }
            })
        })
        .collect();
    let free = |x: f32, z: f32, m: f32| {
        avoid.iter().all(|e| (e[0] - x).hypot(e[1] - z) > m)
            && thresholds
                .iter()
                .all(|e| (e[0] - x).hypot(e[1] - z) > m + 0.25)
    };
    let c0 = g.corner();
    for j in 0..g.high() {
        for i in 0..g.wide() {
            if !g.is_open(i as isize, j as isize) {
                continue;
            }
            let pit = matches!(
                g.relief.as_ref().and_then(|r| r.at(i as isize, j as isize)),
                Some(Ground::Pit(_))
            );
            let q = [c0[0] + i as f32 * g.cell, c0[1] + j as f32 * g.cell];
            let seeps = value3([q[0] * 0.11 + 9.0, 0.5, q[1] * 0.11 + 9.0], g.seed ^ 91);
            // Water comes through fissures, in clusters where it seeps:
            // the place is chosen on a fracture line, not uniformly, or the
            // ceiling is sown like a field.
            for _ in 0..((seeps - 0.24) * 2.1 * g.cell * g.cell).max(0.0) as u32 {
                let (mut x, mut z, mut best) = (0.0, 0.0, -1.0f32);
                for _ in 0..7 {
                    let (cx, cz) = (q[0] + a.draw() * g.cell, q[1] + a.draw() * g.cell);
                    let fissure = 1.0
                        - (2.0 * value3([cx * 0.34 + 7.0, 0.5, cz * 0.34 - 3.0], g.seed ^ 0x71)
                            - 1.0)
                            .abs();
                    let score =
                        fissure * fissure + 0.5 * value3([cx * 0.9, 0.5, cz * 0.9], g.seed ^ 0x72);
                    if score > best {
                        (x, z, best) = (cx, cz, score);
                    }
                }
                let (t, e) = (a.draw(), a.draw());
                if r.wide(x, z) < 0.3
                    || r.shaft
                        .is_some_and(|p| (p[0] - x).hypot(p[1] - z) < SHAFT.0 + 0.8)
                {
                    continue;
                }
                let foot = if pit || r.gapes(x, z) {
                    r.base(x, z)
                } else {
                    r.footing(x, z)
                };
                let Some((p, n)) = hit(&r, Vec3::new(x, foot + 1.6, z), Vec3::Y, 20.0) else {
                    continue;
                };
                if n.y > -0.42 {
                    continue;
                }
                let room = (p.y - foot - 2.2).clamp(0.0, 3.2);
                if room < 0.1 {
                    continue;
                }
                drips.push(Drip {
                    root: p,
                    normal: n,
                    // Nothing rises out of the lake or the pit: the drop
                    // falls into water, its other half is not built.
                    floor: if r.water(x, z).is_some() || pit {
                        -1.0e4
                    } else {
                        foot
                    },
                    room,
                    flow: (seeps * 0.7 + 0.5 * t).clamp(0.0, 1.0),
                    age: e,
                    seed: g.seed
                        ^ ((x * 131.0) as i32 as u32).wrapping_mul(2654435761)
                        ^ ((z * 197.0) as i32 as u32),
                });
            }
            for _ in 0..(4.5 * g.cell * g.cell) as u32 {
                let (x, z) = (q[0] + a.draw() * g.cell, q[1] + a.draw() * g.cell);
                let (v, t, e) = ((a.draw() * 60.0) as usize, a.draw(), a.draw());
                let foot = r.footing(x, z);
                let d = r.clearance(Vec3::new(x, foot + 0.9, z));
                // (Nothing in a pit, nor astride an edge: the floor is missing there.)
                if pit
                    || r.gapes(x, z)
                    || d < 0.02
                    || !free(x, z, 0.7)
                    || (g.relief.is_some() && foot > r.bottom(x, z) + 1.0)
                {
                    continue;
                }
                let y = foot + {
                    let mut y = 0.9;
                    while y > -0.2 && r.fine(Vec3::new(x, foot + y, z)) > 0.01 {
                        y -= 0.02;
                    }
                    y
                };
                if y < foot - 0.18 {
                    continue;
                }
                // At the foot of the walls: blocks, stalagmites under the water that drips. Elsewhere: stones that are stepped over.
                if d < 0.42 && t < 0.06 {
                    let k = 0.16 + 0.42 * e * e;
                    blocks[v % 5].push(Spot {
                        p: Vec3::new(x, y + 0.25 * k, z),
                        turn: e * 40.0,
                        scale: Vec3::new(k, k * (0.7 + 0.5 * t), k),
                        tone: t * 16.0,
                    });
                } else if t > 0.2 + 0.62 * (d / 1.6).min(1.0) {
                    let k = 0.015 + 0.09 * e * e * e;
                    stones[v % 3].push(Spot {
                        p: Vec3::new(x, y + 0.3 * k, z),
                        turn: e * 40.0,
                        scale: Vec3::new(k, k * 0.8, k),
                        tone: (v % 7) as f32 / 6.0,
                    });
                }
            }
        }
    }
    // A dominant drip captures its fissure: straws cluster around it along
    // the line the water follows, each rooted where it meets the rock.
    let parents = drips.clone();
    for d in &parents {
        let mut b = Dice::new(u64::from(d.seed) * 97 + 3);
        let along = Vec3::new(b.sign(), 0.0, b.sign()).normalize_or(Vec3::X);
        for k in 0..(b.between(0.0, 5.0) as usize) {
            let off = along * b.sign() * (0.12 + 0.16 * k as f32)
                + Vec3::new(b.sign(), 0.0, b.sign()) * 0.09;
            let (x, z) = (d.root.x + off.x, d.root.z + off.z);
            if r.wide(x, z) < 0.25 {
                continue;
            }
            let Some((p, n)) = hit(&r, Vec3::new(x, d.root.y - 2.4, z), Vec3::Y, 6.0) else {
                continue;
            };
            if n.y > -0.42 || (p.y - d.root.y).abs() > 1.2 {
                continue;
            }
            drips.push(Drip {
                root: p,
                normal: n,
                floor: d.floor,
                room: if d.floor < -100.0 {
                    0.9
                } else {
                    (p.y - d.floor - 2.2).clamp(0.05, 1.6)
                },
                flow: d.flow * b.between(0.15, 0.55),
                age: d.age * b.between(0.2, 0.8),
                seed: d.seed ^ (0x5A17 + k as u32 * 7919),
            });
        }
    }
    speleothem::anchor(&mut drips, &rock);
    let mut vaults = Vec::new();
    for (k, m) in rock.into_iter().enumerate() {
        if k % 2 == 0 {
            h.once(m, facing, true);
        } else {
            vaults.push(m);
        }
    }
    let threshold = g.height * 1.12 + 0.5;
    // (What is over heads goes away when the cave is seen from above, where the cut of its rock shows.)
    let under = Seen::FromBelow(threshold);
    h.seen(under, |h| {
        for m in vaults {
            h.once(m, raw, true);
        }
    });
    // Calcite is wet, banded and a little translucent where it is thin;
    // ice is the same growth with another matter. Neither is bare rock.
    let grown_matter = if g.rock == 3 {
        Matter {
            roughness: 0.16,
            varnish: 1.0,
            ..Matter::plain([0.62, 0.78, 0.9], [0.8, 0.9, 0.97])
        }
    } else {
        Matter {
            roughness: 0.38,
            varnish: 0.85,
            ..Matter::plain([0.66, 0.58, 0.44], [0.5, 0.43, 0.34])
                .of(Surface::Rock, 0.5)
                .from(1)
        }
    };
    let grown = grow_all(&drips, g.rock == 3);
    h.seen(under, |h| {
        h.once(grown.mesh, grown_matter, true);
    });
    h.seen(Seen::FromAbove(threshold), |h| {
        for m in caps {
            h.once(
                m,
                Matter {
                    roughness: 0.95,
                    ..raw
                },
                false,
            );
        }
    });
    for (v, l) in blocks.iter().enumerate() {
        h.sow(
            vec![Part {
                mesh: block(v as u32, 3),
                matter: Matter {
                    roughness: 0.85,
                    ..Matter::plain([0.26, 0.23, 0.19], [0.19, 0.17, 0.14])
                },
            }],
            l,
            true,
            90.0,
        );
    }
    for (v, l) in stones.iter().enumerate() {
        h.sow(
            vec![Part {
                mesh: block(30 + v as u32, 1),
                matter: Matter {
                    roughness: 0.8,
                    varnish: 0.4,
                    ..Matter::plain([0.3, 0.27, 0.22], [0.21, 0.19, 0.16])
                },
            }],
            l,
            false,
            DETAILS,
        );
    }
    let passages: Vec<Spot> = g
        .gates
        .iter()
        .map(|p| {
            let c = g.passage(p);
            Spot {
                p: Vec3::new(c[0], r.footing(c[0], c[1]), c[1]),
                turn: if p.along_x { TAU / 4.0 } else { 0.0 },
                scale: Vec3::ONE,
                tone: 0.5,
            }
        })
        .collect();
    let size = Matter {
        roughness: 0.88,
        ..Matter::plain([0.33, 0.31, 0.28], [0.33, 0.31, 0.28]).of(Surface::Rock, 0.9)
    };
    h.sow(
        vec![Part {
            mesh: doorway(g.seed),
            matter: size,
        }],
        &passages,
        true,
        200.0,
    );
    // Rimstone where the lake meets the rock: calcite dams the shore in
    // irregular gours, so the water's edge is a grown rim, not the straight
    // side of the squares the sheet is told in. The sheet itself is untouched.
    {
        let mut rim: Vec<Spot> = Vec::new();
        let mut d = Dice::new(u64::from(g.seed) * 733 + 19);
        for w in &waters {
            let inside: std::collections::BTreeSet<(i32, i32)> = w
                .squares
                .iter()
                .map(|q| (q[0].round() as i32, q[1].round() as i32))
                .collect();
            for q in &w.squares {
                let (a, b) = (q[0].round() as i32, q[1].round() as i32);
                for (da, db) in [(1, 0), (-1, 0), (0, 1), (0, -1)] {
                    if inside.contains(&(a + da, b + db)) {
                        continue;
                    }
                    // Along this side of the square, a few stones of the rim,
                    // jittered off the line and sunk to their own heights.
                    for k in 0..3 {
                        let t = (k as f32 + 0.5) / 3.0;
                        let (x, z) = if da != 0 {
                            (q[0] + if da > 0 { 1.0 } else { 0.0 }, q[1] + t)
                        } else {
                            (q[0] + t, q[1] + if db > 0 { 1.0 } else { 0.0 })
                        };
                        if d.draw() < 0.35 {
                            continue;
                        }
                        let (x, z) = (x + d.sign() * 0.14, z + d.sign() * 0.14);
                        if r.bottom(x, z) > w.height + 0.35 {
                            continue;
                        }
                        let s = 0.06 + 0.11 * d.draw();
                        rim.push(Spot {
                            p: Vec3::new(x, w.height - 0.045 + 0.04 * d.draw(), z),
                            turn: if da != 0 { 0.0 } else { TAU / 4.0 } + d.sign() * 0.4,
                            scale: Vec3::new(s, s * (0.35 + 0.3 * d.draw()), s * 1.8),
                            tone: d.draw(),
                        });
                    }
                }
            }
        }
        if !rim.is_empty() {
            h.sow(
                vec![Part {
                    mesh: block(41, 2),
                    matter: Matter {
                        roughness: 0.45,
                        varnish: 0.7,
                        ..Matter::plain([0.3, 0.26, 0.2], [0.22, 0.19, 0.15])
                    },
                }],
                &rim,
                true,
                DETAILS,
            );
        }
    }
    let fires = set_aglow(&r, &lavas, h);
    light_up(&r, h, &free, FIRES - fires);
    if let Some(p) = r.shaft {
        daylight(&r, p, h, &free);
    }
    h.waters.extend(waters);
    h.floors.push(Levels::of(r.frame(), |x, z| r.base(x, z)));
}

/// The lava at the bottom of the pits: its sheet, whose crust is worked out by whoever draws it (`Kind::Lava`), and what it lights. Gives how many lamps it took.
fn set_aglow(r: &Rock, lavas: &[Sheet], h: &mut Dressing) -> usize {
    let g = &r.cave;
    let mut places: Vec<Vec3> = Vec::new();
    for n in lavas {
        let mut m = Mesh::default();
        for q in squares(r, n) {
            let k = m.count();
            for (u, v) in [(0.0, 0.0), (0.0, 1.0), (1.0, 1.0), (1.0, 0.0)] {
                m.vertex(
                    Vec3::new(q[0] + u, n.high, q[1] + v),
                    Vec3::Y,
                    Vec3::ONE,
                    0.0,
                );
            }
            m.indices.extend([k, k + 1, k + 2, k, k + 2, k + 3]);
        }
        h.once(
            m,
            Matter {
                kind: Kind::Lava,
                emission: 0.42,
                roughness: 0.8,
                ..Matter::plain([1.0, 0.27, 0.045], [1.0, 0.27, 0.045])
            },
            false,
        );
        for (i, j) in &n.cells {
            let m = g.middle(*i, *j);
            let p = Vec3::new(m[0], n.high + 1.9, m[1]);
            if places.len() < GLOWS
                && places.iter().all(|q| q.distance(p) > 1.9 * g.cell)
                && r.clearance(p) > 0.5
            {
                places.push(p);
            }
        }
    }
    h.lamps.extend(places.iter().map(|p| Lamp {
        place: *p,
        colour: [11.0, 2.7, 0.42],
        radius: 0.6,
        reach: 13.0,
        room: None,
    }));
    places.len()
}

/// The lights: on the walls, near enough to one another to go from one to the next, far enough for it to be dark between them.
fn light_up(r: &Rock, h: &mut Dressing, free: &dyn Fn(f32, f32, f32) -> bool, fires: usize) {
    let g = &r.cave;
    if g.light == 3 {
        return;
    }
    let mut cells: Vec<(u32, usize, usize)> = (0..g.high())
        .flat_map(|j| (0..g.wide()).map(move |i| (i, j)))
        .filter(|(i, j)| g.is_open(*i as isize, *j as isize) && g.floor(*i, *j).is_some())
        .map(|(i, j)| (hash(i as i32, j as i32, g.seed ^ 0xF3), i, j))
        .collect();
    // (The goals first: what one comes for is seen from afar.)
    cells.sort_unstable_by_key(|(k, i, j)| {
        (
            g.goals
                .iter()
                .position(|b| *b == (*i, *j))
                .unwrap_or(usize::MAX),
            *k,
        )
    });
    let gap = (1.95 * g.cell)
        .max((cells.len() as f32 * g.cell * g.cell / fires.max(1) as f32).sqrt() * 0.9);
    let mut laid: Vec<Vec3> = Vec::new();
    let (mut handles, mut flames, mut clusters): (Vec<Spot>, Vec<Spot>, Vec<Spot>) =
        Default::default();
    let mut around = Vec::new();
    for (k, i, j) in cells {
        if laid.len() >= fires {
            break;
        }
        let m = g.middle(i, j);
        let goal = g.goals.contains(&(i, j));
        if laid
            .iter()
            .any(|p| (p.x - m[0]).hypot(p.z - m[1]) < if goal { 0.6 * g.cell } else { gap })
            || r.shaft
                .is_some_and(|p| (p[0] - m[0]).hypot(p[1] - m[1]) < 1.5 * g.cell)
        {
            continue;
        }
        // The nearest wall, at the height of a hand or close to the floor.
        let torch = g.light == 0;
        // (Above the water, when there is some.)
        let level = r.water(m[0], m[1]).unwrap_or_else(|| r.footing(m[0], m[1]));
        let y = level + if torch { 1.75 } else { 0.35 };
        let best = (0..16).filter_map(|t| { let (s, c) = ((t as f32 + unit(k)) / 16.0 * TAU).sin_cos(); hit(r, Vec3::new(m[0], y, m[1]), Vec3::new(c, 0.0, s), 2.2 * g.cell) })
            .filter(|(p, n)| n.y.abs() < 0.6 && free(p.x, p.z, 0.9) && r.columns.iter().all(|c| (c[0] - p.x).hypot(c[1] - p.z) > c[2] + 1.6)
                // (Its flame, or the cluster, stands in the open.)
                && { let l = Vec3::new(n.x, 0.0, n.z).normalize_or(Vec3::Z); [(0.52, 0.0), (0.52, 0.3), (0.57, 0.56), (0.57, 0.85), (0.8, 0.5), (0.82, 0.64)].iter().all(|(d, y)| r.clearance(*p + l * *d + Vec3::Y * *y) > 0.2) }).min_by(|a, b| (a.0.x - m[0]).hypot(a.0.z - m[1]).total_cmp(&(b.0.x - m[0]).hypot(b.0.z - m[1])));
        let Some((p, n)) = best else { continue };
        let outward = Vec3::new(n.x, 0.0, n.z).normalize_or(Vec3::Z);
        laid.push(p);
        if torch {
            // (Its plate a little into the rock, its head thirty centimetres from the wall.)
            // (Bounded: the fine rock now draws back further, and an
            // unbounded search would sink the plate, and its lamp with it,
            // into the coarse rock behind.)
            let hollow = (0..10)
                .map(|k| k as f32 * 0.02)
                .find(|t| r.fine(p - outward * *t - Vec3::Y * 0.2) <= 0.0)
                .unwrap_or(0.18);
            let here = p + outward * (0.2 - hollow);
            handles.push(Spot {
                p: here,
                turn: outward.x.atan2(outward.z),
                scale: Vec3::ONE,
                tone: unit(k ^ 5),
            });
            let fire = here + outward * 0.32 + Vec3::Y * 0.36;
            flames.push(Spot {
                p: fire,
                turn: 0.0,
                scale: Vec3::new(0.3, 0.5, 0.3),
                tone: unit(k ^ 9),
            });
            // (The lamp stands a little in front of the flame: the wall behind it does not burn out.)
            h.lamps.push(Lamp {
                // (Well out from the wall and a flame's true size: close in,
                // the inverse square burns a white patch behind every torch
                // and the rest of the cave falls off a cliff.)
                place: fire + Vec3::Y * 0.28 + outward * 0.7,
                colour: super::of_fire(5.6),
                radius: 0.16,
                reach: 13.0,
                room: None,
            });
        } else {
            let size = 0.55 + 0.7 * unit(k ^ 5);
            let foot = Vec3::new(p.x, level, p.z) + outward * if g.light == 1 { 0.1 } else { 0.3 };
            let floor = |x: f32, z: f32| {
                let mut y = 1.2;
                while y > -1.1 && r.fine(Vec3::new(x, level + y, z)) > 0.0 {
                    y -= 0.02;
                }
                level + y
            };
            clusters.push(Spot {
                p: Vec3::new(foot.x, floor(foot.x, foot.z).min(level + 0.8), foot.z),
                turn: unit(k) * TAU,
                scale: Vec3::splat(size),
                tone: 0.5,
            });
            for t in 0..3 {
                let (s, c) = (unit(k.rotate_left(t * 7)) * TAU).sin_cos();
                around.push((
                    foot + Vec3::new(c, 0.0, s) * (0.5 + 0.5 * t as f32 * unit(k ^ t)),
                    size * (0.3 + 0.3 * unit(k ^ (t + 40))),
                    unit(k ^ (t + 77)),
                ));
            }
            let [x, y, z] = tints_of(g);
            h.lamps.push(Lamp {
                place: foot + outward * 0.45 + Vec3::Y * (0.75 * size + 0.25),
                colour: [x * 5.0, y * 5.0, z * 5.0],
                radius: 0.2,
                reach: 11.0,
                room: None,
            });
        }
    }
    if g.light == 0 {
        let [wood, iron, head] = torch();
        h.sow(
            vec![
                Part {
                    mesh: wood,
                    matter: Matter {
                        roughness: 0.8,
                        ..Matter::plain([0.13, 0.078, 0.042], [0.1, 0.06, 0.035])
                            .of(Surface::Wood, 0.5)
                    },
                },
                Part {
                    mesh: iron,
                    matter: Matter {
                        roughness: 0.55,
                        metal: 0.8,
                        ..Matter::plain([0.07, 0.065, 0.062], [0.09, 0.07, 0.055])
                    },
                },
                Part {
                    mesh: head,
                    matter: Matter {
                        roughness: 0.95,
                        ..Matter::plain([0.05, 0.035, 0.026], [0.04, 0.03, 0.024])
                    },
                },
            ],
            &handles,
            true,
            90.0,
        );
        h.sow(
            vec![Part {
                mesh: envelope(),
                matter: Matter {
                    kind: Kind::Flame,
                    emission: 1.0,
                    ..Matter::plain([1.0, 0.45, 0.12], [1.0, 0.45, 0.12])
                },
            }],
            &flames,
            false,
            200.0,
        );
        return;
    }
    let glow = tints_of(g);
    for (p, t, e) in around {
        let v = r.clearance(p + Vec3::Y * 0.4);
        if v < 0.05 || !free(p.x, p.z, 0.7) {
            continue;
        }
        let mut y = 1.2;
        while y > -1.1 && r.fine(Vec3::new(p.x, p.y + y, p.z)) > 0.0 {
            y -= 0.02;
        }
        if y < -1.0 || r.gapes(p.x, p.z) {
            continue;
        }
        clusters.push(Spot {
            p: Vec3::new(p.x, p.y + y, p.z),
            turn: e * TAU,
            scale: Vec3::splat(t),
            tone: e,
        });
    }
    for v in 0..3usize {
        let here: Vec<Spot> = clusters
            .iter()
            .enumerate()
            .filter(|(k, _)| k % 3 == v)
            .map(|(_, p)| *p)
            .collect();
        if g.light == 1 {
            let c = glow.map(|x| x * 0.55 + 0.05);
            h.sow(
                vec![Part {
                    mesh: crystals(v as u32),
                    matter: Matter {
                        roughness: 0.12,
                        varnish: 1.0,
                        emission: 1.5,
                        kind: Kind::Glow,
                        ..Matter::plain(c, c)
                    },
                }],
                &here,
                false,
                200.0,
            );
        } else {
            let [feet, caps] = mushrooms(v as u32);
            h.sow(
                vec![
                    Part {
                        mesh: feet,
                        matter: Matter {
                            roughness: 0.6,
                            ..Matter::plain([0.5, 0.46, 0.38], [0.42, 0.4, 0.34])
                        },
                    },
                    Part {
                        mesh: caps,
                        matter: Matter {
                            roughness: 0.35,
                            emission: 2.6,
                            kind: Kind::Glow,
                            ..Matter::plain(glow, glow)
                        },
                    },
                ],
                &here,
                false,
                200.0,
            );
        }
    }
}
fn tints_of(g: &Cave) -> [f32; 3] {
    // Mushrooms have their colour; crystals, the one that stands out against their rock.
    if g.light == 2 {
        [0.2, 0.85, 0.74]
    } else {
        TINTS[g.rock].glow
    }
}

/// The shaft of daylight: the sky at its end, its beam, and what grows below.
fn daylight(r: &Rock, p: [f32; 2], h: &mut Dressing, free: &dyn Fn(f32, f32, f32) -> bool) {
    let g = &r.cave;
    let high = r.vault(p[0], p[1]) + SHAFT.1;
    // The sky: a disc above the opening. (Said to be a sky, so that whoever bakes the light leaves it out: the beam of the shaft already counts it.)
    let mut sky = Mesh::default();
    let c = sky.vertex(
        Vec3::new(p[0], high - 0.4, p[1]),
        Vec3::NEG_Y,
        Vec3::ONE,
        0.0,
    );
    for k in 0..=24 {
        let (s, o) = (k as f32 / 24.0 * TAU).sin_cos();
        sky.vertex(
            Vec3::new(p[0] + 3.2 * o, high - 0.4, p[1] + 3.2 * s),
            Vec3::NEG_Y,
            Vec3::ONE,
            0.0,
        );
        if k > 0 {
            sky.indices.extend([c, c + k, c + k + 1]);
        }
    }
    h.seen(Seen::FromBelow(g.height * 1.12 + 0.5), |h| {
        h.once(
            sky,
            Matter {
                emission: 9.0,
                kind: Kind::Sky,
                ..Matter::plain([0.62, 0.8, 1.0], [0.62, 0.8, 1.0])
            },
            false,
        )
    });
    // Daylight falls a little slantwise.
    let lean = unit(hash(3, 5, g.seed)) * TAU;
    let toward = Vec3::new(lean.cos() * 0.14, -1.0, lean.sin() * 0.14).normalize();
    let source = Vec3::new(p[0], high - 0.7, p[1]) - Vec3::new(toward.x, 0.0, toward.z) * 2.0;
    let low = r.footing(p[0], p[1]);
    h.beams.push(Beam {
        place: source,
        toward,
        colour: [110.0, 104.0, 118.0],
        reach: high - low + 14.0,
        // (An overcast sky shines from all sides: its light has no edge but that of the hole, and that is soft.)
        edge: 0.84,
        radius: 0.8 * SHAFT.0,
    });
    // (Nothing grows on ice.)
    if g.rock == 3 {
        return;
    }
    // On the ground, a mound of green: ferns and grass where daylight comes, fewer toward its edge.
    let on_the_ground =
        Vec3::new(p[0], low, p[1]) + Vec3::new(toward.x, 0.0, toward.z) * (high - low);
    let mut a = Dice::new(u64::from(g.seed) * 331 + 29);
    for k in 0..1700 {
        let (t, d) = (a.draw() * TAU, a.draw().sqrt() * 4.4);
        let (x, z, e) = (
            on_the_ground.x + t.cos() * d,
            on_the_ground.z + t.sin() * d,
            a.draw(),
        );
        let clump = value3([x * 0.7 + 90.0, 0.5, z * 0.7 + 90.0], g.seed ^ 77);
        let y = r.footing(x, z);
        if r.clearance(Vec3::new(x, y + 0.6, z)) < 0.15
            || !free(x, z, 0.6)
            || clump < 0.3 + 0.11 * d
        {
            continue;
        }
        // (Neither under the water, nor on the face of a cliff.)
        if r.water(x, z).is_some()
            || r.gapes(x, z)
            || (y - r.footing(x + 0.35, z))
                .abs()
                .max((y - r.footing(x, z + 0.35)).abs())
                > 0.4
        {
            continue;
        }
        let (plant, kin, size) = if k % 29 == 0 && clump > 0.45 {
            (Plant::Fern, k % 2, 0.3 + 0.3 * e)
        } else if k % 19 == 0 {
            (Plant::Flower, 0, 0.6)
        } else {
            (Plant::Tuft, k % 3, 0.3 + 0.38 * e)
        };
        h.greens.push(Green {
            plant,
            kin: kin as u32,
            spot: Spot {
                p: Vec3::new(x, y - 0.01, z),
                turn: e * 40.0,
                scale: Vec3::splat(size),
                tone: e,
            },
        });
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn cave(light: &str) -> Cave {
        Cave::read(&json!({"id": "g", "seed": 4, "light": light, "rows": ["############", "#....###...#", "#..........#", "#....###...#", "#....###...#", "########..##", "#########P##", "########..##", "############"]})).unwrap()
    }

    /// What the dressing lays is finite, of a bounded weight, turned toward the open, and leaves the way free.
    #[test]
    fn a_cave_is_dressed_without_being_in_the_way() {
        for light in ["torches", "crystals", "mushrooms", "none"] {
            let g = cave(light);
            let r = Rock::new(&g);
            let kept_clear = g.middle(2, 2);
            let h = dress(std::slice::from_ref(&g), &[kept_clear]);
            let n = h.triangles();
            // (Source triangles, of which the clusters draw a level-of-detail
            // fraction — measured 168,788 drawn of 4.7M source on cave.json:
            // the bound rose with the rock's mesh at 0.13 and with every
            // speleothem grown singular instead of four cones instanced.)
            assert!((25_000..4_200_000).contains(&n), "{light}: {n} triangles");
            assert_eq!(h.lamps.is_empty(), light == "none");
            assert!(h.lamps.len() <= FIRES && h.beams.len() == 1 && !h.greens.is_empty());
            assert!(
                [
                    Seen::Always,
                    Seen::FromBelow(g.height * 1.12 + 0.5),
                    Seen::FromAbove(g.height * 1.12 + 0.5)
                ]
                .iter()
                .all(|s| h.stands.iter().any(|l| l.seen == *s))
            );
            for p in &h.parts {
                assert!(
                    p.mesh.vertices.iter().all(|x| x.is_finite())
                        && p.mesh.indices.iter().all(|i| *i < p.mesh.count())
                );
            }
            for l in &h.lamps {
                assert!(
                    r.clearance(l.place) > 0.05,
                    "a light in the rock at {}",
                    l.place
                );
            }
            // Nothing tall where one walks nor where the host puts its things.
            for l in h.stands.iter().filter(|l| l.spots.len() > 1) {
                let m = &h.parts[l.part].mesh;
                let (low, high) = (0..m.count())
                    .fold((f32::INFINITY, f32::NEG_INFINITY), |(b, h), i| {
                        (b.min(m.place(i).y), h.max(m.place(i).y))
                    });
                for p in &l.spots {
                    let (b, t) = (p.p.y + low * p.scale.y, p.p.y + high * p.scale.y);
                    assert!(
                        (p.p.x - kept_clear[0]).hypot(p.p.z - kept_clear[1]) > 0.55 || b > 2.0,
                        "on a thing of the host: {}",
                        p.p
                    );
                    if b < 0.4
                        && t > 0.75
                        && !g.gates.iter().any(|q| {
                            let c = g.passage(q);
                            (c[0] - p.p.x).hypot(c[1] - p.p.z) < 0.1
                        })
                    {
                        assert!(
                            r.clearance(Vec3::new(p.p.x, 1.0, p.p.z)) < 0.75,
                            "{light}: an obstacle at {} ({b} to {t})",
                            p.p
                        );
                    }
                }
            }
        }
    }

    /// With a relief: the water in its bed, the lava at the bottom, lights out of the rock, nothing over the drop, and the cut at the height of the floor it is seen from.
    #[test]
    fn a_relief_is_dressed_at_its_height() {
        for (rock, bottom) in [("limestone", "dark"), ("basalt", "lava")] {
            let g = Cave::read(&json!({"id": "g", "seed": 6, "rock": rock, "pit": bottom, "step": 3,
                "rows": ["#############", "#.....#.....#", "#...........#", "#.....#.....#", "###.#########", "#......######", "#......######", "#......######", "#############"],
                "levels": ["#############", "#22222#2__22#", "#222222==222#", "#22222#2__22#", "###/#########", "#111111######", "#1~~~11######", "#1~~~11######", "#############"]})).unwrap();
            let r = Rock::new(&g);
            let h = dress(std::slice::from_ref(&g), &[]);
            for p in &h.parts {
                assert!(
                    p.mesh.vertices.iter().all(|x| x.is_finite())
                        && p.mesh.indices.iter().all(|i| *i < p.mesh.count())
                );
            }
            for l in &h.lamps {
                assert!(
                    r.clearance(l.place) > 0.05,
                    "{rock}: a light in the rock at {}",
                    l.place
                );
            }
            // The lake: a sheet, below its shore, never above a floor that is lower than it.
            assert_eq!(h.waters.len(), 1);
            let Water { height: y, squares } = &h.waters[0];
            assert!(
                (y - 3.0 + 0.16).abs() < 1e-4 && squares.len() > 60,
                "{y} {}",
                squares.len()
            );
            for q in squares {
                assert!(
                    r.bottom(q[0] + 0.5, q[1] + 0.5) > y - 1.4,
                    "the water floats at {q:?}"
                );
            }
            assert!(
                squares
                    .iter()
                    .filter(|q| r.water(q[0] + 0.5, q[1] + 0.5).is_some())
                    .count()
                    > 50
            );
            // The lava and its lamps, seven metres under the edge.
            let burning = h
                .parts
                .iter()
                .filter(|p| p.matter.kind == Kind::Lava)
                .count();
            assert_eq!(
                (burning, h.lamps.iter().any(|l| l.place.y < 2.0)),
                (usize::from(bottom == "lava"), bottom == "lava")
            );
            // Nothing lies over the drop nor on the lava.
            for l in h.stands.iter().filter(|l| l.spots.len() > 1) {
                for p in &l.spots {
                    assert!(
                        p.p.y > 1.8,
                        "{rock}: a thing at the bottom of the pit, {}",
                        p.p
                    );
                }
            }
            // From one storey to the other, the same eye is under the vault or above it.
            let n = &h.floors[0];
            let (high, low) = (g.middle(2, 2), g.middle(5, 6));
            assert!(
                (n.at(high[0], high[1]).1 - 6.0).abs() < 0.4
                    && n.at(low[0], low[1]).1 < 5.0
                    && n.at(900.0, 0.0).0 > 100.0,
                "{:?} {:?}",
                n.at(high[0], high[1]),
                n.at(low[0], low[1])
            );
        }
    }
    /// Cutting a sheet loses nothing: the two pieces have its area together, each on its own side.
    #[test]
    fn a_sheet_is_cut_without_loss() {
        let g = cave("none");
        let r = Rock::new(&g);
        let s = r.surface(0.5, r.pieces(12.0)[4], true);
        let f = |p: Vec3| p.y - 2.0 - 0.1 * p.x;
        let area = |m: &Shell| {
            m.triangles
                .iter()
                .map(|t| {
                    let [a, b, c] = t.map(|i| m.places[i as usize]);
                    (b - a).cross(c - a).length() / 2.0
                })
                .sum::<f32>()
        };
        let [low, high] = slice_by(&s, f);
        assert!(
            area(&low) > 1.0
                && area(&high) > 1.0
                && (area(&low) + area(&high) - area(&s)).abs() < 1e-2 * area(&s)
        );
        assert!(
            low.places.iter().all(|p| f(*p) < 1e-3) && high.places.iter().all(|p| f(*p) > -1e-3)
        );
    }

    /// The rock is made by pieces, cut finer where it turns and where water runs, and rounded there: it has no hole all the same. Each side of a triangle is gone
    /// along as often one way as the other.
    #[test]
    fn rock_that_is_cut_finer_has_no_hole() {
        let g = cave("torches");
        let h = dress(&[g], &[]);
        let rock = (h.stands.iter())
            .map(|l| (&h.parts[l.part], l.spots[0].p))
            .filter(|(part, _)| !part.mesh.over.is_empty());
        let (mut sides, mut many) = (std::collections::HashMap::<_, i32>::new(), 0);
        for (part, from) in rock {
            // (Each piece is told from its own middle: what is left of that is far less than a tenth of a millimetre.)
            let at = |i: u32| {
                ((part.mesh.place(i) + from) * 5_000.0)
                    .round()
                    .as_ivec3()
                    .to_array()
            };
            for t in part.mesh.indices.as_chunks::<3>().0 {
                many += 1;
                for (a, b) in [(t[0], t[1]), (t[1], t[2]), (t[2], t[0])] {
                    let (a, b) = (at(a), at(b));
                    *sides.entry((a.min(b), a.max(b))).or_default() +=
                        (b < a) as i32 - (a < b) as i32;
                }
            }
        }
        let open = sides.values().filter(|n| **n != 0).count();
        // (A corner that lies just between two tenths of a millimetre may be taken for two.)
        assert!(
            many > 50_000 && open * 5_000 < many,
            "{open} open sides of {many} triangles"
        );
    }
}
