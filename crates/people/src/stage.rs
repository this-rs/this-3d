//! A person light enough to stand in a scene: a tenth of the triangles, eight expressions for speech and blinking, hair as cards, brows and stubble as paint. What `glb` writes of it asks nothing of a
//! reader but core glTF: no extension, PNG pictures, triangles only — what the asset catalogue of `this-3d` accepts, within its bounds.

use crate::eyes::{self, Ball};
use crate::fibre::Grown;
use crate::frame::Follows;
use crate::genes::{Dice, lisse};
use crate::hair::{Kind, Strand};
use crate::less::fewer;
use crate::locks::{Long, NODES};
use crate::person::{Mesh, Moved, Person};
use crate::rays::Tree;
use crate::skin::{Maps, to_picture};
use glam::{Vec2, Vec3};
use image::{Rgb, RgbImage, Rgba, RgbaImage};
use std::collections::HashMap;

/// One of the eight expressions that a person of a scene keeps: the shapes that make it, and what of the sixty calls for it.
pub struct Group {
    /// (As a scene of `this-3d` takes a name: small letters.)
    pub name: &'static str,
    /// The expressions whose shapes are added, each so much, when this one is done fully.
    pub shape: &'static [(&'static str, f32)],
    /// How much of this one each of the expressions asks for.
    pub from: &'static [(&'static str, f32)],
}

/// The eight: what speech needs to be read on lips, the blink, and enough of brows and corners of the mouth for the feelings to be told apart.
pub const GROUPS: [Group; 8] = [
    Group {
        name: "jaw-open",
        shape: &[("jawOpen", 1.0)],
        from: &[("jawOpen", 1.0)],
    },
    Group {
        name: "mouth-close",
        shape: &[("mouthClose", 1.0)],
        from: &[
            ("mouthClose", 1.0),
            ("mouthPress_L", 0.25),
            ("mouthPress_R", 0.25),
        ],
    },
    Group {
        name: "mouth-round",
        shape: &[("mouthFunnel", 0.6), ("mouthPucker", 0.6)],
        from: &[("mouthFunnel", 0.6), ("mouthPucker", 0.7)],
    },
    Group {
        name: "mouth-smile",
        shape: &[("mouthSmile_L", 1.0), ("mouthSmile_R", 1.0)],
        from: &[
            ("mouthSmile_L", 0.5),
            ("mouthSmile_R", 0.5),
            ("mouthStretch_L", 0.35),
            ("mouthStretch_R", 0.35),
            ("mouthDimple_L", 0.2),
            ("mouthDimple_R", 0.2),
        ],
    },
    Group {
        name: "mouth-frown",
        shape: &[("mouthFrown_L", 1.0), ("mouthFrown_R", 1.0)],
        from: &[
            ("mouthFrown_L", 0.5),
            ("mouthFrown_R", 0.5),
            ("mouthShrugLower", 0.5),
        ],
    },
    Group {
        name: "eye-blink",
        shape: &[("eyeBlink_L", 1.0), ("eyeBlink_R", 1.0)],
        from: &[
            ("eyeBlink_L", 0.5),
            ("eyeBlink_R", 0.5),
            ("eyeSquint_L", 0.06),
            ("eyeSquint_R", 0.06),
        ],
    },
    Group {
        name: "brow-up",
        shape: &[
            ("browInnerUp_L", 1.0),
            ("browInnerUp_R", 1.0),
            ("browOuterUp_L", 1.0),
            ("browOuterUp_R", 1.0),
        ],
        from: &[
            ("browInnerUp_L", 0.3),
            ("browInnerUp_R", 0.3),
            ("browOuterUp_L", 0.2),
            ("browOuterUp_R", 0.2),
        ],
    },
    Group {
        name: "brow-down",
        shape: &[
            ("browDown_L", 1.0),
            ("browDown_R", 1.0),
            ("noseSneer_L", 0.5),
            ("noseSneer_R", 0.5),
        ],
        from: &[
            ("browDown_L", 0.5),
            ("browDown_R", 0.5),
            ("noseSneer_L", 0.25),
            ("noseSneer_R", 0.25),
        ],
    },
];

/// Triangles aimed at, part by part.
struct Aims {
    face: usize,
    scalp: usize,
    mouth: usize,
    skin: usize,
    cloth: usize,
    shoes: usize,
}
const SCENE: Aims = Aims {
    face: 16_000,
    scalp: 7_000,
    mouth: 5_000,
    skin: 14_000,
    cloth: 10_000,
    shoes: 3_000,
};
const LEAD: Aims = Aims {
    face: 44_000,
    scalp: 12_000,
    mouth: 8_000,
    skin: 46_000,
    cloth: 28_000,
    shoes: 6_000,
};
/// Tufts of short hair, of beard, and locks of long hair that are drawn, at most.
const TUFTS: usize = 4_500;
const BEARD: usize = 1_200;
const LOCKS: usize = 1_800;
/// Under this length (metres) a hair is painted on the skin and nothing else: nobody sees it stand.
const STUBBLE: f32 = 0.005;
/// And a beard under this one.
const SHORT: f32 = 0.014;
/// What was hair and is down is finer than this: a card is a tuft, and there are none left there. (It is painted.)
const DOWNY: f32 = 0.000_045;
/// The places of a lock that its card goes through, from its root to its tip.
const THROUGH: [f32; 9] = [0.0, 0.043, 0.13, 0.26, 0.39, 0.52, 0.70, 0.87, 1.0];

/// Where each of these expressions is among those of the person, with its share.
fn among(names: &[String], of: &[(&str, f32)]) -> Vec<(usize, f32)> {
    of.iter()
        .filter_map(|(n, w)| names.iter().position(|x| x == n).map(|k| (k, *w)))
        .collect()
}

/// What each of the eight adds to each vertex of a mesh, for all of its vertices.
pub(crate) fn grouped(m: &Mesh, names: &[String]) -> Vec<Vec<Vec3>> {
    GROUPS
        .iter()
        .map(|g| {
            let mut all = vec![Vec3::ZERO; m.places.len()];
            for (k, share) in among(names, g.shape) {
                if let Some(s) = m.shapes.get(k) {
                    for (i, d) in s.at.iter().zip(&s.places) {
                        all[*i as usize] += *d * share;
                    }
                }
            }
            all
        })
        .collect()
}

/// How much of each of the eight at each time, from how much of each expression.
pub(crate) fn parts(weights: &[Vec<f32>], names: &[String]) -> Vec<f32> {
    let from: Vec<Vec<(usize, f32)>> = GROUPS.iter().map(|g| among(names, g.from)).collect();
    weights
        .iter()
        .flat_map(|now| {
            from.iter().map(move |g| {
                g.iter()
                    .map(|(k, share)| now[*k] * share)
                    .sum::<f32>()
                    .clamp(0.0, 1.0)
            })
        })
        .collect()
}

/// `m` over only the vertices that `indices` name: which of before each one is.
fn only(m: &Mesh, indices: &[u32]) -> (Mesh, Vec<usize>) {
    let mut new = vec![u32::MAX; m.places.len()];
    let mut old = Vec::new();
    let indices: Vec<u32> = indices
        .iter()
        .map(|i| {
            if new[*i as usize] == u32::MAX {
                new[*i as usize] = old.len() as u32;
                old.push(*i as usize);
            }
            new[*i as usize]
        })
        .collect();
    fn pick<T: Copy>(v: &[T], old: &[usize]) -> Vec<T> {
        if v.is_empty() {
            Vec::new()
        } else {
            old.iter().map(|i| v[*i]).collect()
        }
    }
    let shapes = m
        .shapes
        .iter()
        .map(|s| {
            let mut kept = Moved::default();
            for (k, i) in s.at.iter().enumerate() {
                if new[*i as usize] != u32::MAX {
                    kept.at.push(new[*i as usize]);
                    kept.places.push(s.places[k]);
                    kept.normals.push(s.normals[k]);
                }
            }
            kept
        })
        .collect();
    (
        Mesh {
            places: pick(&m.places, &old),
            normals: pick(&m.normals, &old),
            uv: pick(&m.uv, &old),
            colours: pick(&m.colours, &old),
            kinds: pick(&m.kinds, &old),
            follows: pick(&m.follows, &old),
            indices,
            shapes,
        },
        old,
    )
}

/// What each point follows, as places: how far apart two are is how far a bend takes them from one another. (A spine bends little at each of its joints.)
fn bends(follows: &[Follows]) -> Vec<Vec<Vec3>> {
    const LEVER: f32 = 0.05;
    let mut all = vec![vec![Vec3::ZERO; follows.len()]; crate::frame::JOINTS.len().div_ceil(3)];
    for (i, f) in follows.iter().enumerate() {
        for (j, w) in f.iter() {
            // (And the bones inside a limb, each from the next.)
            let j = crate::frame::limb(j);
            let much = if crate::frame::JOINTS[j].0.starts_with("spine") {
                0.3
            } else {
                1.0
            };
            all[j / 3][i][j % 3] += w * LEVER * much;
        }
    }
    all.retain(|m| m.iter().any(|v| *v != Vec3::ZERO));
    all
}

/// The same with about `aim` triangles; which point each of those that are left was. (`follows`: what it bends with. Its triangles stay small where it does: large ones make a facet of a fold. `opened`: where its points are when no part of a body lies on another: which
/// of them are needed is seen there, not under an arm that hangs, where one side of a fold is as near to the other as to itself.)
fn less(
    m: &mut Mesh,
    names: &[String],
    follows: &[Follows],
    opened: Option<&[Vec3]>,
    aim: usize,
) -> Vec<usize> {
    let moves = if m.shapes.is_empty() {
        bends(follows)
    } else {
        grouped(m, names)
    };
    let indices = fewer(opened.unwrap_or(&m.places), &m.indices, &moves, aim);
    let (kept, old) = only(m, &indices);
    *m = kept;
    old
}

/// An eye of half the points, that hides what the fine one hid.
fn eye(centre: Vec3, fine: &Ball) -> Ball {
    let mut b = eyes::ball_of(centre, 48, 34);
    b.seen = b
        .places
        .iter()
        .map(|p| {
            let near = (0..fine.places.len())
                .min_by(|a, c| {
                    fine.places[*a]
                        .distance_squared(*p)
                        .total_cmp(&fine.places[*c].distance_squared(*p))
                })
                .unwrap_or(0);
            fine.seen[near]
        })
        .collect();
    b
}

fn to_light(c: u8) -> f32 {
    let c = f32::from(c) / 255.0;
    if c <= 0.040_45 {
        c / 12.92
    } else {
        ((c + 0.055) / 1.055).powf(2.4)
    }
}

/// A picture of half the side.
fn halved(m: &RgbImage) -> RgbImage {
    RgbImage::from_fn(m.width() / 2, m.height() / 2, |x, y| {
        let mut s = [2u32; 3];
        for (i, j) in [(0, 0), (1, 0), (0, 1), (1, 1)] {
            for (s, c) in s.iter_mut().zip(m.get_pixel(2 * x + i, 2 * y + j).0) {
                *s += u32::from(c);
            }
        }
        Rgb(s.map(|v| (v / 4) as u8))
    })
}

/// Filter tangent-space vectors, not their displayed colours. A normal
/// map is a direction and the reduced map must remain a unit direction.
fn half_normals(m: &RgbImage) -> RgbImage {
    RgbImage::from_fn(m.width() / 2, m.height() / 2, |x, y| {
        let n = [(0, 0), (1, 0), (0, 1), (1, 1)]
            .into_iter()
            .fold(Vec3::ZERO, |a, (i, j)| {
                a + Vec3::from_array(
                    m.get_pixel(2 * x + i, 2 * y + j)
                        .0
                        .map(|v| f32::from(v) * (2.0 / 255.0) - 1.0),
                )
            })
            .normalize_or(Vec3::Z);
        Rgb(n
            .to_array()
            .map(|v| ((v * 0.5 + 0.5).clamp(0.0, 1.0) * 255.0).round() as u8))
    })
}

/// The scene profile must allow three independently allocated characters
/// within the scene's existing 12 Mi texture-pixel guard. Preserve facial,
/// hair, body and fabric colour detail; reduce only the finest fabric normal
/// maps when the actual scene allocation requires it. Portrait and lead
/// keep their original maps.
fn scene_material_budget(p: &mut Person) {
    const LIMIT: u64 = 4 * 1024 * 1024;
    let pixels = |m: &RgbImage| u64::from(m.width()) * u64::from(m.height());
    let set = |m: &Maps| pixels(&m.colour) + pixels(&m.normal) + pixels(&m.sheet);
    let mut total = u64::from(SHEET).pow(2) + p.skins.iter().map(|(_, m, _)| set(m)).sum::<u64>();
    if let Some(b) = &mut p.body {
        total += set(&b.skin.2)
            + b.worn
                .iter()
                .filter_map(|w| w.maps.as_ref())
                .map(set)
                .sum::<u64>();
        while total > LIMIT {
            let Some(m) = b
                .worn
                .iter_mut()
                .filter_map(|w| w.maps.as_mut())
                .filter(|m| m.normal.width() > 256 && m.normal.height() > 256)
                .max_by_key(|m| pixels(&m.normal))
            else {
                break;
            };
            let old = pixels(&m.normal);
            m.normal = half_normals(&m.normal);
            total -= old - pixels(&m.normal);
        }
    }
}

/// What hides light and how rough a skin is, for a reader that lets no light through it: as smooth as the close file says it, it would shine like plastic.
fn matter(sheet: &RgbImage) -> RgbImage {
    let mut m = halved(sheet);
    for p in m.pixels_mut() {
        p.0[1] = (255.0 * (0.36 + 0.5 * f32::from(p.0[1]) / 255.0)) as u8;
        // (Nor is it a metal: the factor says so, and the picture too.)
        p.0[2] = 0;
    }
    m
}

/// Where a skin sees little of the outside — a nostril, the corner of an eye, behind an ear — it is darker, even under a lamp whose shadow is too coarse to tell.
fn hollow(maps: &mut Maps) {
    let k = maps.colour.width() / maps.sheet.width();
    for (x, y, p) in maps.colour.enumerate_pixels_mut() {
        let seen = f32::from(maps.sheet.get_pixel(x / k, y / k).0[0]) / 255.0;
        let dark = 0.3 + 0.7 * lisse(0.02, 0.5, seen);
        // (Light that has bounced in flesh is red.)
        let by = [dark.powf(0.75), dark, dark];
        for (c, b) in p.0.iter_mut().zip(by) {
            *c = (to_picture(to_light(*c) * b).clamp(0.0, 1.0) * 255.0).round() as u8;
        }
    }
}

/// A hair that a skin carries with it: its points, from the root, and how wide it is at each (parts of its width).
fn blade(s: &Strand, small: bool) -> Vec<(Vec3, f32)> {
    let up = s.towards.y > 0.0;
    if s.kind == Kind::Brow {
        // (It leaves the skin, and lies down on it.)
        return [0.0, 0.3, 0.65, 1.0]
            .map(|t: f32| {
                let at = s.root + s.towards * (s.length * t) - s.normal * (s.length * 0.19 * t * t);
                (at, (1.0 - 0.8 * t * t).max(0.2))
            })
            .to_vec();
    }
    if small {
        let curl = if up { Vec3::Y } else { Vec3::NEG_Y } * s.length;
        let long = if up { 0.62 } else { 0.55 };
        return [(0.0f32, 1.0), (0.4, 0.9), (0.75, 0.6), (1.0, 0.2)]
            .map(|(t, wide)| {
                (
                    s.root + (s.towards * s.length * (t * 0.85) + curl * 0.42 * t * t) * long,
                    wide,
                )
            })
            .to_vec();
    }
    // Out over the eye first, then up: most of its bend is in its middle.
    let (long, bend) = if up {
        (s.length * 0.86, 0.95)
    } else {
        (s.length * 0.70, -0.45)
    };
    const PARTS: usize = 7;
    let out = Vec3::new(s.towards.x, 0.0, s.towards.z).normalize_or(Vec3::Z);
    let from = s.towards.y.clamp(-1.0, 1.0).asin() * if up { 0.25 } else { 0.7 };
    let mut at = s.root;
    (0..=PARTS)
        .map(|k| {
            let t = k as f32 / PARTS as f32;
            if k > 0 {
                let turn = from + bend * lisse(0.0, 0.85, t - 0.5 / PARTS as f32);
                at += (out * turn.cos() + Vec3::Y * turn.sin()) * (long / PARTS as f32);
            }
            (at, 1.0 - 0.85 * t.powf(1.7))
        })
        .collect()
}

/// The hairs that go with a face — its lashes, and, on someone the eye comes near, its brows —: each goes where the triangle that holds it goes, in every expression.
fn lashes(p: &Person, small: bool) -> Mesh {
    let mut m = Mesh {
        shapes: vec![Moved::default(); p.names.len()],
        ..Mesh::default()
    };
    for (skin, _, strands) in &p.skins {
        let ways: Vec<HashMap<u32, Vec3>> = skin
            .shapes
            .iter()
            .map(|s| s.at.iter().copied().zip(s.places.iter().copied()).collect())
            .collect();
        for (k, s) in strands
            .iter()
            .filter(|s| s.kind == Kind::Lash || (s.kind == Kind::Brow && !small))
            .enumerate()
            .filter(|(k, s)| {
                s.kind == Kind::Brow
                    || k % 5
                        < match (small, s.towards.y > 0.0) {
                            (true, true) => 4,
                            (true, false) => 2,
                            (false, true) => 5,
                            (false, false) => 3,
                        }
            })
        {
            let side = s.towards.cross(s.normal).normalize_or(Vec3::X) * s.wide * 0.5;
            let first = m.places.len() as u32;
            let line = blade(s, small);
            // (Its normals say which way it is wide: one that draws it thinner than a point can be keeps it that wide.)
            for (j, (at, wide)) in line.iter().enumerate() {
                m.places.extend([*at - side * *wide, *at + side * *wide]);
                let across = side.normalize_or(Vec3::X);
                m.normals.extend([-across, across]);
                if j > 0 {
                    let a = first + 2 * j as u32 - 2;
                    m.indices.extend([a, a + 1, a + 2, a + 1, a + 3, a + 2]);
                }
            }
            let many = 2 * line.len() as u32;
            let c = s.colour;
            // (All of the picture is solid there. Which hair it is, by chance, and how far along it: for one that draws a part of them from afar.)
            let rank = (k as f32 * 0.618_034).fract();
            for i in 0..many {
                let along = (i / 2) as f32 / (line.len() - 1) as f32;
                m.uv.push(Vec2::new(0.945 + 0.05 * rank, 0.05 + 0.9 * along));
                m.colours.push([c.x, c.y, c.z, 1.0]);
                m.follows.push([0.0, 0.0, 1.0]);
            }
            let near: Vec<u32> = (0..skin.places.len() as u32)
                .filter(|i| skin.places[*i as usize].distance_squared(s.root) < 0.001_6f32.powi(2))
                .collect();
            let t = s.on as usize * 3;
            for (way, to) in ways.iter().zip(&mut m.shapes) {
                let d = skin.indices[t..t + 3]
                    .iter()
                    .chain(&near)
                    .map(|i| way.get(i).copied().unwrap_or_default())
                    .max_by(|a, b| a.length_squared().total_cmp(&b.length_squared()))
                    .unwrap_or_default();
                if d != Vec3::ZERO {
                    for i in 0..many {
                        to.at.push(first + i);
                        to.places.push(d);
                        to.normals.push(Vec3::ZERO);
                    }
                }
            }
        }
    }
    m
}

/// Paints every hair on the skin that bears it, as wide as it is: brows, stubble and roots are read from their colour, not from their shape.
pub fn plant(mesh: &Mesh, maps: &mut Maps, strands: &[Strand], locks: &[Long], brows: f32) {
    let side = maps.colour.width() as usize;
    let mut light: Vec<[f32; 3]> = maps.colour.pixels().map(|p| p.0.map(to_light)).collect();
    let mut draw = |on: u32, root: Vec3, tip: Vec3, wide: f32, colour: Vec3, much: f32| {
        let Some(t) = mesh.indices.get(on as usize * 3..on as usize * 3 + 3) else {
            return;
        };
        let [a, b, c] = [t[0], t[1], t[2]].map(|i| i as usize);
        let (e, f) = (
            mesh.places[b] - mesh.places[a],
            mesh.places[c] - mesh.places[a],
        );
        let (ee, ef, ff) = (e.dot(e), e.dot(f), f.dot(f));
        let det = ee * ff - ef * ef;
        if det <= 1e-18 {
            return;
        }
        let (ue, uf) = (mesh.uv[b] - mesh.uv[a], mesh.uv[c] - mesh.uv[a]);
        // (A way along the skin, on its picture.)
        let flat = |v: Vec3| {
            let (x, y) = (v.dot(e), v.dot(f));
            (ue * ((x * ff - y * ef) / det) + uf * ((y * ee - x * ef) / det)) * side as f32
        };
        let from = mesh.uv[a] * side as f32 + flat(root - mesh.places[a]);
        let along = flat(tip - root);
        let far = (tip - root).length().max(1e-6);
        // (Pixels to a metre; a picture stretched beyond reason is left alone.)
        let scale = (ue.perp_dot(uf).abs() / det.sqrt()).sqrt() * side as f32;
        let along = along.clamp_length_max(1.6 * scale * far);
        let thick = wide * scale;
        let half = (thick * 0.5).max(0.5);
        let strength = (thick / (2.0 * half)).min(1.0) * much;
        let to = from + along;
        let (low, high) = (from.min(to) - half - 1.0, from.max(to) + half + 1.0);
        let last = side as f32 - 1.0;
        for y in low.y.clamp(0.0, last) as usize..=high.y.clamp(0.0, last) as usize {
            for x in low.x.clamp(0.0, last) as usize..=high.x.clamp(0.0, last) as usize {
                let q = Vec2::new(x as f32 + 0.5, y as f32 + 0.5) - from;
                let t = (q.dot(along) / along.length_squared().max(1e-9)).clamp(0.0, 1.0);
                let near = (half + 0.5 - (q - along * t).length()).clamp(0.0, 1.0);
                let k = near * strength * (1.0 - 0.55 * t * t);
                if k > 0.0 {
                    for (l, c) in light[y * side + x].iter_mut().zip(colour.to_array()) {
                        *l += (c - *l) * k;
                    }
                }
            }
        }
    };
    for s in strands
        .iter()
        .filter(|s| matches!(s.kind, Kind::Head | Kind::Beard | Kind::Brow))
    {
        draw(
            s.on,
            s.root,
            s.root + s.towards * s.length.min(0.009),
            s.wide,
            s.colour,
            if s.kind == Kind::Brow { brows } else { 1.0 },
        );
    }
    for l in locks {
        draw(
            l.on,
            l.nodes[0],
            l.nodes[1],
            // (Where hair parts, one sees between it: the skin there has the shade of more hairs than are told.)
            l.wide * if brows < 1.0 { 3.4 } else { 1.6 },
            l.colour * 0.8,
            1.0,
        );
    }
    for (p, l) in maps.colour.pixels_mut().zip(&light) {
        p.0 = l.map(|c| (to_picture(c).clamp(0.0, 1.0) * 255.0).round() as u8);
    }
}

/// What hair hides of the sky from a skin that it lies over or stands beside: that part of the light is not there.
fn under_hair(mesh: &Mesh, maps: &mut Maps, thick: &Thick, skull: Vec3) {
    let open = crate::rays::each(mesh.places.len(), |i| {
        thick.open(mesh.places[i], skull, Some(mesh.normals[i]))
    });
    let side = maps.sheet.width() as usize;
    let flat = crate::skin::Flat::laid(
        &mut mesh.indices.as_chunks::<3>().0.iter().map(|t| {
            let t = [t[0], t[1], t[2]];
            (t, t.map(|i| mesh.uv[i as usize]))
        }),
        side,
    );
    for (i, p) in maps.sheet.pixels_mut().enumerate() {
        if flat.covered(i) {
            p.0[0] = (f32::from(p.0[0]) * flat.read(i, &open).clamp(0.0, 1.0)).round() as u8;
        }
    }
}

/// Re-impose the actual corneal contact on the decimated eyelid at full
/// blink. The native producer keeps its vertices outside the globe, but
/// a planar triangle between them may cut through the curved surface.
/// Solve non-negative local vertex displacements along the viewing axis;
/// each barycentric contact is a linear inequality in their Z offsets.
/// This affects only the two Scene blink POSITION morphs, not rest,
/// eye geometry, other expressions, materials or raster visibility.
fn blink_contact(m: &mut Mesh, names: &[String], centre: Vec3, name: &str) -> Result<(), String> {
    let Some(k) = names.iter().position(|n| n == name) else {
        return Err(format!("missing {name}"));
    };
    let shape = &mut m.shapes[k];
    let mut posed = m.places.clone();
    for (&i, &d) in shape.at.iter().zip(&shape.places) {
        posed[i as usize] += d;
    }
    // UV twins must stay joined in the resulting expression. The exact
    // deformed coordinates are the group identity, not proximity bins.
    let mut rank = HashMap::new();
    let mut group = Vec::with_capacity(posed.len());
    for v in &posed {
        let n = rank.len();
        let key = v.to_array().map(|x| (x + 0.0).to_bits());
        group.push(*rank.entry(key).or_insert(n));
    }
    let mut lift = vec![0.0f32; rank.len()];
    // The tiny clearance absorbs the chord approximation. We certify the
    // actual exported ray witness independently; samples here are not a
    // continuous proof of arbitrary surfaces.
    const MARGIN: f32 = 0.00015;
    const MAX_LIFT: f32 = 0.003;
    for t in m.indices.as_chunks::<3>().0 {
        let [a, b, c] = t.map(|i| posed[i as usize]);
        let low = a.min(b).min(c) - centre;
        let high = a.max(b).max(c) - centre;
        if low.x > 0.012 || high.x < -0.012 || low.y > 0.012 || high.y < -0.012 || high.z <= 0.0 {
            continue;
        }
        let side = a.distance(b).max(b.distance(c)).max(c.distance(a));
        let n = (side / 0.00035).ceil().clamp(1.0, 48.0) as u32;
        let ids = t.map(|i| group[i as usize]);
        for i in 0..=n {
            for j in 0..=n - i {
                let v = i as f32 / n as f32;
                let w = j as f32 / n as f32;
                let u = (1.0 - v - w).max(0.0);
                let norm = u + v + w;
                let [u, v, w] = [u, v, w].map(|x| x / norm);
                let q = a * u + b * v + c * w;
                let d = q - centre;
                if d.z <= 0.0 || d.x.hypot(d.y) >= 0.012 {
                    continue;
                }
                let mut weights = [u, v, w];
                // Merge equal UV-twin variables within a triangle.
                for k in 0..3 {
                    for l in k + 1..3 {
                        if ids[k] == ids[l] {
                            weights[k] += weights[l];
                            weights[l] = 0.0;
                        }
                    }
                }
                let already = ids
                    .iter()
                    .zip(weights)
                    .map(|(&id, weight)| lift[id] * weight)
                    .sum::<f32>();
                let current = q + Vec3::Z * already;
                if eyes::inside(centre, current) <= -MARGIN {
                    continue;
                }
                // Analytic eye contact is monotone along +Z in front of the
                // globe. Refuse an unrealisable correction rather than
                // moving an unrelated surface several millimetres.
                if eyes::inside(centre, q + Vec3::Z * MAX_LIFT) > -MARGIN {
                    return Err(format!(
                        "{name}: eyelid contact displacement exceeds {MAX_LIFT} m"
                    ));
                }
                let (mut lo, mut hi) = (already, MAX_LIFT);
                for _ in 0..18 {
                    let mid = (lo + hi) * 0.5;
                    if eyes::inside(centre, q + Vec3::Z * mid) > -MARGIN {
                        lo = mid;
                    } else {
                        hi = mid;
                    }
                }
                let norm = weights.iter().map(|w| w * w).sum::<f32>();
                if norm <= 0.0 {
                    continue;
                }
                // Orthogonal projection onto the contact half-space. All
                // coefficients and increments are nonnegative, so subsequent
                // constraints cannot re-open a previous one.
                let extra = (hi - already).max(0.0) / norm;
                for (&id, weight) in ids.iter().zip(weights) {
                    lift[id] += extra * weight;
                    if !lift[id].is_finite() || lift[id] > MAX_LIFT {
                        return Err(format!("{name}: eyelid correction exceeds {MAX_LIFT} m"));
                    }
                }
            }
        }
    }
    let mut known = vec![false; posed.len()];
    for (&i, d) in shape.at.iter().zip(&mut shape.places) {
        known[i as usize] = true;
        d.z += lift[group[i as usize]];
    }
    for (i, &id) in group.iter().enumerate() {
        if !known[i] && lift[id] > 0.0 {
            shape.at.push(i as u32);
            shape.places.push(Vec3::Z * lift[id]);
            shape.normals.push(Vec3::ZERO);
        }
    }
    // Existing Scene glTF includes POSITION morphs only. Source normals
    // and the native full-resolution expression are deliberately unchanged.
    Ok(())
}

/// The same person, of few triangles.
pub(crate) fn lighter(p: &Person, form: crate::glb::Form) -> Result<(Person, Mesh), String> {
    lighter_impl(p, form, false)
}

/// Diagnostic Lead export only: complete the original hair and material
/// prepass on its native source support, without reducing either head skin.
/// A paired exporter can then consume a separate conforming render mesh.
pub(crate) fn lighter_full_head(p: &Person) -> Result<(Person, Mesh), String> {
    lighter_impl(p, crate::glb::Form::Lead, true)
}

fn lighter_impl(
    p: &Person,
    form: crate::glb::Form,
    full_head: bool,
) -> Result<(Person, Mesh), String> {
    let small = form == crate::glb::Form::Scene;
    let aims = if small { SCENE } else { LEAD };
    let mut p = p.clone();
    let names = p.names.clone();
    // (The hair first, while each still knows the triangle it grows on.)
    let lashes = lashes(&p, small);
    let sets = if small {
        Sets::new()
    } else {
        standing(&p, None)
    };
    let shade = (!sets.is_empty()).then(|| (thickness(&sets), skull(&p)));
    for (k, (mesh, maps, strands)) in p.skins.iter_mut().enumerate() {
        // (Brows that are there hair by hair leave but their shade on the skin.)
        plant(
            mesh,
            maps,
            strands,
            &p.locks[k],
            if small { 1.0 } else { 0.42 },
        );
        hollow(maps);
        if small {
            maps.normal = halved(&maps.normal);
        }
        maps.sheet = matter(&maps.sheet);
        if let Some((thick, skull)) = &shade {
            under_hair(mesh, maps, thick, *skull);
        }
    }
    if let Some(b) = &mut p.body {
        let m = &mut b.skin.2;
        if small {
            (m.colour, m.normal) = (halved(&m.colour), halved(&m.normal));
            // (Three of them hold in a scene, their pictures too: what a cloth is woven of is not seen from where a crowd is.)
            for maps in b.worn.iter_mut().filter_map(|w| w.maps.as_mut()) {
                maps.normal = halved(&maps.normal);
            }
        }
        m.sheet = matter(&m.sheet);
        if let Some((thick, skull)) = &shade {
            under_hair(&b.skin.0, m, thick, *skull);
        }
    }
    if small {
        scene_material_budget(&mut p);
    }
    if !full_head {
        less(&mut p.skins[0].0, &names, &[], None, aims.face);
        if small {
            blink_contact(&mut p.skins[0].0, &names, p.eyes[0].0, "eyeBlink_L")?;
            blink_contact(&mut p.skins[0].0, &names, p.eyes[1].0, "eyeBlink_R")?;
        }
        less(&mut p.skins[1].0, &names, &[], None, aims.scalp);
    }
    less(&mut p.mouth, &names, &[], None, aims.mouth);
    for (centre, b) in &mut p.eyes {
        *b = eye(*centre, b);
    }
    if let Some(b) = &mut p.body {
        let open = crate::attire::opened(b, &b.skin.0.places, &b.links);
        let worn: Vec<Option<Vec<Vec3>>> = b
            .worn
            .iter()
            .map(|w| {
                crate::close::NAMES
                    .contains(&w.name)
                    .then(|| crate::attire::opened(b, &w.mesh.places, &w.links))
            })
            .collect();
        let old = less(&mut b.skin.0, &names, &b.skin.1, Some(&open), aims.skin);
        b.skin.1 = old.iter().map(|i| b.skin.1[*i]).collect();
        b.links = old.iter().map(|i| b.links[*i]).collect();
        for (w, open) in b.worn.iter_mut().zip(&worn) {
            let old = less(
                &mut w.mesh,
                &names,
                &w.follows,
                open.as_deref(),
                if w.maps.is_some() {
                    aims.cloth
                } else {
                    aims.shoes
                },
            );
            w.follows = old.iter().map(|i| w.follows[*i]).collect();
            w.links = old.iter().map(|i| w.links[*i]).collect();
            if !w.holds.is_empty() {
                w.holds = old.iter().map(|i| w.holds[*i]).collect();
            }
        }
    }
    Ok((p, lashes))
}

/// Hair as triangles, rigid on the head.
#[derive(Default)]
pub(crate) struct Ribbons {
    pub places: Vec<Vec3>,
    pub normals: Vec<Vec3>,
    pub uv: Vec<Vec2>,
    pub colours: Vec<[f32; 4]>,
    pub indices: Vec<u32>,
}

impl Ribbons {
    fn point(&mut self, place: Vec3, normal: Vec3, colour: Vec3) -> u32 {
        self.places.push(place);
        self.normals.push(normal);
        self.colours.push([colour.x, colour.y, colour.z, 1.0]);
        self.places.len() as u32 - 1
    }
}

/// Whether this point is under the garment, or on it. (Over the edge of a collar, it is not yet.)
fn under(at: Vec3, m: &Mesh) -> bool {
    (0..m.places.len())
        .map(|i| (m.places[i].distance_squared(at), i))
        .min_by(|a, b| a.0.total_cmp(&b.0))
        .is_some_and(|(d, i)| {
            d < 0.05f32.powi(2)
                && (at - m.places[i]).dot(m.normals[i]) < 0.002
                && at.y < m.places[i].y + 0.004
        })
}

/// The side of the picture of hair, its columns, each a lock of its own, and the width that they take; past them it is solid, for what is one hair.
const SHEET: u32 = 1024;
const COLUMNS: u32 = 5;
const COLUMN: u32 = 192;
/// From this one on, tufts: fewer hairs, each on its own.
const TUFT: u32 = 3;

/// Locks as a picture, from their roots (above) to their tips: hairs side by side, full in the middle, apart at the edges and at the end.
pub(crate) fn sheet() -> RgbaImage {
    let side = SHEET as usize;
    let mut m = vec![[0.55f32, 0.0]; side * side];
    let mut d = Dice(0x4A1C);
    for column in 0..COLUMNS as usize {
        let (left, wide) = ((column * COLUMN as usize) as f32, COLUMN as f32);
        let tuft = column as u32 >= TUFT;
        for k in 0..if tuft { 15 } else { 66 } {
            // (Those of the middle are many and go to the end; those of the edges are few and stop before.)
            let off = d.both() * d.one().powf(if tuft { 0.1 } else { 0.4 });
            let (from, to) = if tuft {
                (off * 0.34, off * 0.44 + 0.1 * d.both())
            } else {
                (off * 0.45, off * d.within(0.15, 0.5) + 0.06 * d.both())
            };
            let ends = d.within(0.76, 1.0) * (1.0 - 0.2 * off * off);
            let starts = if tuft { 0.0 } else { 0.10 * d.one() };
            let (wave, phase, half) = (
                d.within(0.0, 0.03),
                d.within(0.0, std::f32::consts::TAU),
                if tuft {
                    d.within(3.2, 5.2)
                } else {
                    d.within(0.8, 1.9)
                },
            );
            let shade = if tuft {
                d.within(0.6, 1.0)
            } else {
                d.within(0.3, 1.0) * if k < 24 { 0.6 } else { 1.0 }
            };
            for y in 0..side {
                let t = y as f32 / (side - 1) as f32;
                if t > ends {
                    break;
                }
                if t < starts {
                    continue;
                }
                let x = 0.5 + from + (to - from) * t + wave * (phase + 5.0 * t).sin();
                let (x, half) = (
                    left + x * wide,
                    half * (1.0 - 0.75 * lisse(0.6 * ends, ends, t)),
                );
                for i in (x - half - 1.0).max(left + 1.0) as usize
                    ..=(x + half + 1.0).min(left + wide - 2.0) as usize
                {
                    let far = (i as f32 + 0.5 - x).abs();
                    let k = (half + 0.5 - far).clamp(0.0, 1.0);
                    let p = &mut m[y * side + i];
                    // (Round: darker at its sides.)
                    p[0] += (shade * (1.0 - 0.35 * (far / half.max(0.5)).min(1.0)) - p[0]) * k;
                    p[1] = p[1].max(k);
                }
            }
        }
    }
    RgbaImage::from_fn(SHEET, SHEET, |x, y| {
        if x >= COLUMNS * COLUMN {
            return Rgba([255; 4]);
        }
        let [c, a] = m[(y * SHEET + x) as usize];
        let c = (to_picture(c).clamp(0.0, 1.0) * 255.0) as u8;
        Rgba([c, c, c, (a * 255.0) as u8])
    })
}

impl Ribbons {
    /// A card through these points, `half` wide each side, turned outwards; `column` of the picture, down to `until` (1: its tips).
    fn card(&mut self, line: &[(Vec3, Vec3, Vec3)], half: f32, column: u32, until: f32) {
        let mut before: Option<[u32; 2]> = None;
        for (k, (at, normal, colour)) in line.iter().enumerate() {
            let next = line[(k + 1).min(line.len() - 1)].0 - line[k.saturating_sub(1)].0;
            let side = next.cross(*normal).normalize_or(Vec3::X) * half;
            let v = until * k as f32 / (line.len() - 1) as f32;
            let now = [-1.0f32, 1.0].map(|s| {
                // (Rounded across: a flat card would light up all at once.)
                let turned = (*normal + side.normalize_or_zero() * s * 0.55).normalize_or(*normal);
                self.uv.push(Vec2::new(
                    ((column % COLUMNS) as f32 + 0.5 + 0.47 * s) * COLUMN as f32 / SHEET as f32,
                    0.004 + 0.99 * v,
                ));
                self.point(*at + side * s, turned, *colour)
            });
            if let Some([a, b]) = before {
                let p = |i: u32| self.places[i as usize];
                let out = (p(b) - p(a)).cross(p(now[0]) - p(a)).dot(*normal) >= 0.0;
                self.indices.extend(if out {
                    [a, b, now[0], b, now[1], now[0]]
                } else {
                    [a, now[0], b, b, now[0], now[1]]
                });
            }
            before = Some(now);
        }
    }
}

/// Hairs themselves, for a reader that draws them one by one: `points` each, from the root, as parts of a box, with how much of the sky each point sees; and, of each hair, its colour (by its square root)
/// and its width (in parts of three tenths of a millimetre). Any first part of them is a fair sample of all: a reader that needs fewer takes the first ones, wider. Each stands for `for_` of them.
pub(crate) struct Hairs {
    pub points: usize,
    pub nodes: Vec<[u16; 4]>,
    pub colours: Vec<[u8; 4]>,
    /// Of each, two that grow beside it and go the same way (itself, where there is none): between the three, those that are not told.
    pub beside: Vec<[u16; 2]>,
    /// Of each point, how much it goes with the chest, with the shoulder of its side and with that arm, for the hair that lies there (what is left goes with the head); then nothing.
    pub borne: Vec<[u8; 4]>,
    pub low: Vec3,
    pub size: f32,
    pub stands_for: f32,
    pub root_anchors: Option<Vec<crate::hair_anchor::RootAnchor>>,
}
/// How many hairs a scene has at most, long and short; how many points each has.
const HAIRS: [(usize, usize); 2] = [(24_000, 20), (60_000, 6)];
/// What hair that goes round and round has altogether, in points, and how many a hair of it has at most.
const ROUND: (usize, usize) = (864_000, 72);
/// How many hairs of a head a scene is told, and how many points of each, when it was grown with so many: four or five to a turn. (With fewer its turns are cut short, and it looks half as
/// long as it is; a wave, that hardly leaves its way, needs three.) Those that need more of them are fewer.
fn told(grown: usize, curl: f32) -> (usize, usize) {
    if grown == NODES {
        return HAIRS[0];
    }
    let share = 0.58 + 0.22 * lisse(0.25, 0.55, curl);
    let points = ((grown - 1) as f32 * share).ceil() as usize + 1;
    let points = points.clamp(HAIRS[0].1, ROUND.1);
    ((ROUND.0 / points).min(HAIRS[0].0), points)
}
/// How wide a cell is, of the grid that tells how much hair there is (metres).
const CELL: f32 = 0.006;

/// How much hair there is around a head, cell by cell of a grid: how much of the light it stops, on a metre through it.
struct Thick {
    cell: f32,
    low: Vec3,
    side: glam::IVec3,
    much: Vec<f32>,
}
impl Thick {
    /// The eight cells whose middles are around a place, and how much each counts there. (Told from one cell to the next, a layer of hair that is thinner than a cell has rings on it.)
    fn cells(&self, q: Vec3) -> Option<[(usize, f32); 8]> {
        let c = (q - self.low) / self.cell + 0.5;
        let (at, f) = (c.floor(), c.fract());
        (at.cmpge(Vec3::ZERO).all() && at.cmplt(self.side.as_vec3() - 1.0).all()).then(|| {
            let at = at.as_ivec3();
            std::array::from_fn(|k| {
                let (x, y, z) = ((k & 1) as i32, (k >> 1 & 1) as i32, (k >> 2) as i32);
                let of = |n: i32, f: f32| if n == 1 { f } else { 1.0 - f };
                (
                    (at.x + x + self.side.x * (at.y + y + self.side.y * (at.z + z))) as usize,
                    of(x, f.x) * of(y, f.y) * of(z, f.z),
                )
            })
        })
    }
    /// How much of the sky is seen from a place through it, and past a head that is at `skull`.
    fn open(&self, q: Vec3, skull: Vec3, looks: Option<Vec3>) -> f32 {
        let out = looks.unwrap_or_else(|| (q - skull).normalize_or(Vec3::Y));
        let near_head = if looks.is_some() {
            1.0
        } else {
            lisse(0.17, 0.12, q.distance(skull))
        };
        let (mut open, mut sum) = (0.0f32, 0.0f32);
        for i in 0..27 {
            if i == 13 {
                continue;
            }
            let way = Vec3::new(
                (i % 3 - 1) as f32,
                (i / 3 % 3 - 1) as f32,
                (i / 9 - 1) as f32,
            )
            .normalize();
            let faces = way.dot(out);
            // (More light comes from above; and a skin sees only what is before it.)
            let share = (1.0 + 0.75 * way.y) * looks.map_or(1.0, |_| faces.max(0.0));
            if share <= 0.0 {
                continue;
            }
            sum += share;
            let mut deep = 0.0f32;
            for k in 0..14 {
                if let Some(c) = self.cells(q + way * (self.cell * (0.7 + k as f32 * 1.2))) {
                    deep += c.iter().map(|(c, w)| self.much[*c] * w).sum::<f32>() * self.cell * 1.2;
                }
            }
            open += share * (-deep).exp() * (1.0 - near_head * lisse(0.0, -0.35, faces));
        }
        open / sum.max(1e-6)
    }
}

/// Some hairs of one length: how many points each has, how many each stands for, their colour and width, and all their points.
type Sets = Vec<(
    usize,
    f32,
    Vec<(Vec3, f32)>,
    Vec<Vec3>,
    Option<Vec<crate::hair_anchor::RootAnchor>>,
)>;

fn skull(p: &Person) -> Vec3 {
    (p.eyes[0].0 + p.eyes[1].0) * 0.5 + Vec3::new(0.0, 0.015, -0.07)
}
/// Those that stand off the skin.
fn standing(p: &Person, roots: Option<&[Vec<crate::hair_anchor::RootAnchor>; 2]>) -> Sets {
    let long: Vec<_> = p.locks.iter().flatten().collect();
    let short: Vec<_> = p
        .skins
        .iter()
        .flat_map(|(_, _, s)| s)
        .filter(|s| match s.kind {
            Kind::Head => s.length >= STUBBLE,
            Kind::Beard => s.length >= SHORT,
            _ => false,
        })
        .collect();
    let mut d = Dice(p.genes.seed ^ 0x5714);
    let mut some = |of: usize, most: usize| -> Vec<usize> {
        let mut all: Vec<usize> = (0..of).collect();
        for i in 0..of.min(most) {
            let j = i + (d.one() * (of - i) as f32) as usize;
            all.swap(i, j.min(of - 1));
        }
        all.truncate(most);
        all
    };
    let mut sets = Sets::new();
    if !long.is_empty() {
        let (most, points) = told(long[0].nodes.len(), p.genes.hair.curl);
        let kept = some(long.len(), most);
        let mut at: Vec<Vec3> = kept
            .iter()
            .flat_map(|i| (0..points).map(|k| long[*i].place(k as f32 / (points - 1) as f32)))
            .collect();
        let through = over_cloth(p, &mut at, points);
        // (Of one colour each: that of its middle.)
        let own = Grown::of(&p.genes);
        let of = kept
            .iter()
            .zip(&through)
            .filter(|(_, t)| !**t)
            .map(|(i, _)| (long[*i].at(&own, 0.4).colour, long[*i].wide))
            .collect::<Vec<_>>();
        // (The few that cannot but go through it are left out.)
        let at: Vec<Vec3> = at
            .chunks_exact(points)
            .zip(&through)
            .filter(|(_, t)| !**t)
            .flat_map(|(l, _)| l.to_vec())
            .collect();
        let anchors = roots.map(|roots| {
            // The owner validates counts before any export transforms.
            let source: Vec<_> = roots.iter().flatten().copied().collect();
            kept.iter()
                .zip(&through)
                .filter(|(_, t)| !**t)
                .map(|(&i, _)| source[i])
                .collect()
        });
        sets.push((
            points,
            long.len() as f32 / of.len().max(1) as f32,
            of,
            at,
            anchors,
        ));
    }
    if !short.is_empty() {
        let (most, points) = HAIRS[1];
        let kept = some(short.len(), most);
        let at = kept
            .iter()
            .flat_map(|i| {
                let s = short[*i];
                // (It bends back towards the skin as it goes.)
                let flat = (s.towards - s.normal * s.towards.dot(s.normal)).normalize_or(s.towards);
                let mut at = s.root;
                (0..points).map(move |k| {
                    let t = k as f32 / (points - 1) as f32;
                    if k > 0 {
                        // (A head is round: what lies on it turns with it, and a little more, for its weight.)
                        let round = s.normal * (1.02 * t * s.length / 0.095);
                        at += (s.towards.lerp(flat, 0.62 * t) - round).normalize_or(flat)
                            * s.length
                            / (points - 1) as f32;
                    }
                    at
                })
            })
            .collect();
        let of = kept
            .iter()
            .map(|i| (short[*i].colour, short[*i].wide))
            .collect();
        sets.push((points, short.len() as f32 / kept.len() as f32, of, at, None));
    }
    sets
}
fn thickness(sets: &Sets) -> Thick {
    // (Short hair is a layer of a few millimetres: a cell as large would tell the ones on it as deep as those in it.)
    let cell = if sets.iter().any(|s| s.0 > HAIRS[1].1) {
        CELL
    } else {
        0.4 * CELL
    };
    let all = || sets.iter().flat_map(|s| s.3.iter().copied());
    let low = all().fold(Vec3::MAX, Vec3::min) - 0.001;
    let high = all().fold(Vec3::MIN, Vec3::max) + 0.001;
    let side = ((high - low) / cell).ceil().as_ivec3() + 2;
    let mut thick = Thick {
        cell,
        low,
        side,
        much: vec![0.0; (side.x * side.y * side.z) as usize],
    };
    for (points, stands, of, at, _) in sets {
        for ((_, wide), line) in of.iter().zip(at.chunks_exact(*points)) {
            for w in line.windows(2) {
                let long = w[0].distance(w[1]);
                let parts = (long / (0.6 * cell)).ceil().max(1.0);
                for i in 0..parts as usize {
                    // (Seen from all sides, a thread hides π/4 of its width times its length.)
                    let own = 0.785 * wide * stands * long / parts / cell.powi(3);
                    for (c, w) in thick
                        .cells(w[0].lerp(w[1], (i as f32 + 0.5) / parts))
                        .into_iter()
                        .flatten()
                    {
                        thick.much[c] += own * w;
                    }
                }
            }
        }
    }
    thick
}
/// What bears each point of each hair: the head, as far as it hangs from it; and what it lies on — a chest, a shoulder, an arm — that it goes with when these move.
fn borne(p: &Person, at: &[Vec3], points: usize) -> Vec<[u8; 4]> {
    const SIDE: f32 = 0.015;
    let of = |q: Vec3| (q / SIDE).floor().as_ivec3();
    let up = p.eyes[0].0.y;
    // (Of each joint: the head's, the chest's, a shoulder's, an arm's.)
    let whose: Vec<usize> = crate::frame::JOINTS
        .iter()
        .map(
            |(name, _)| match name.split_once('_').map_or(*name, |n| n.1) {
                "head" | "neck" => 0,
                "clavicle" => 2,
                n if n.starts_with("uparm") || n.starts_with("lowarm") || n == "wrist" => 3,
                _ => 1,
            },
        )
        .collect();
    let mut under: HashMap<glam::IVec3, Vec<(Vec3, [f32; 4])>> = HashMap::new();
    for (mesh, follows) in p.body.iter().flat_map(|b| {
        b.worn
            .iter()
            .map(|w| (&w.mesh, &w.follows))
            .chain([(&b.skin.0, &b.skin.1)])
    }) {
        for (q, f) in mesh.places.iter().zip(follows) {
            if q.y > up - 0.85 && q.x.abs() < 0.34 {
                let mut w = [0.0f32; 4];
                for (j, m) in f.iter() {
                    w[whose[j]] += m;
                }
                under.entry(of(*q)).or_default().push((*q, w));
            }
        }
    }
    let mut on: Vec<[f32; 4]> = crate::rays::each(at.len(), |i| {
        let q = at[i];
        // (Free, it hangs between the head it grows from and the back it falls along.)
        let falls = 0.75 * lisse(up - 0.13, up - 0.24, q.y);
        let free = [1.0 - falls, falls, 0.0, 0.0];
        let c = of(q);
        let near = (0..27)
            .filter_map(|k| under.get(&(c + glam::IVec3::new(k % 3 - 1, k / 3 % 3 - 1, k / 9 - 1))))
            .flatten()
            .map(|(p, w)| (p.distance_squared(q), w))
            .min_by(|a, b| a.0.total_cmp(&b.0));
        let Some((far, w)) = near else { return free };
        let much = lisse(0.015, 0.006, far.sqrt()) * lisse(up - 0.10, up - 0.18, q.y);
        std::array::from_fn(|k| free[k] + (w[k] - free[k]) * much)
    });
    // (Along each hair, little by little.)
    for line in on.chunks_exact_mut(points) {
        for _ in 0..3 {
            let was = line.to_vec();
            for k in 1..points - 1 {
                line[k] = std::array::from_fn(|c| {
                    0.5 * was[k][c] + 0.25 * (was[k - 1][c] + was[k + 1][c])
                });
            }
        }
    }
    on.iter()
        .map(|w| {
            let part = |x: f32| (x.clamp(0.0, 1.0) * 255.0).round() as u8;
            [part(w[1]), part(w[2]), part(w[3]), 0]
        })
        .collect()
}
/// Of each hair, two others that grow within a few millimetres of it, on two sides of it, and go where it goes.
fn beside(at: &[Vec3], points: usize) -> Vec<[u16; 2]> {
    const SIDE: f32 = 0.004;
    let many = at.len() / points;
    let root = |i: usize| at[i * points];
    let of = |q: Vec3| (q / SIDE).floor().as_ivec3();
    let mut near: HashMap<glam::IVec3, Vec<u16>> = HashMap::new();
    for i in 0..many.min(65_536) {
        near.entry(of(root(i))).or_default().push(i as u16);
    }
    crate::rays::each(many, |i| {
        let own = i.min(65_535) as u16;
        let c = of(root(i));
        // (How far from it one is: where they leave, and more so where they go.)
        let mut all: Vec<(f32, u16)> = (0..27)
            .filter_map(|k| near.get(&(c + glam::IVec3::new(k % 3 - 1, k / 3 % 3 - 1, k / 9 - 1))))
            .flatten()
            .filter(|j| usize::from(**j) != i)
            .filter_map(|j| {
                let apart =
                    |k: usize| at[i * points + k].distance(at[usize::from(*j) * points + k]);
                let (leaves, goes, ends) = (apart(0), apart(points / 2), apart(points - 1));
                (leaves < 0.005 && goes < 0.012 && ends < 0.022)
                    .then_some((leaves + 0.35 * goes + 0.15 * ends, *j))
            })
            .collect();
        all.sort_by(|a, b| a.0.total_cmp(&b.0));
        let Some((_, first)) = all.first().copied() else {
            return [own, own];
        };
        let way = (root(usize::from(first)) - root(i)).normalize_or_zero();
        // (On another side of it than the first.)
        let second = all
            .iter()
            .skip(1)
            .find(|(_, j)| {
                (root(usize::from(*j)) - root(i))
                    .normalize_or_zero()
                    .dot(way)
                    < 0.3
            })
            .map_or(own, |x| x.1);
        [first, second]
    })
}
/// Everything that is hair and stands off the skin, one by one.
pub(crate) fn hairs(
    p: &Person,
    roots: Option<&[Vec<crate::hair_anchor::RootAnchor>; 2]>,
) -> Vec<Hairs> {
    let sets = standing(p, roots);
    if sets.is_empty() {
        return Vec::new();
    }
    let (thick, skull) = (thickness(&sets), skull(p));
    let (low, size) = (thick.low, thick.side.max_element() as f32 * thick.cell);
    sets.iter()
        .map(|(points, stands_for, of, at, anchors)| Hairs {
            points: *points,
            nodes: crate::rays::each(at.len(), |i| {
                let q = at[i];
                let c = ((q - low) / size * 65535.0).round();
                [
                    c.x as u16,
                    c.y as u16,
                    c.z as u16,
                    (thick.open(q, skull, None) * 65535.0).round() as u16,
                ]
            }),
            colours: of
                .iter()
                .map(|(c, wide)| {
                    [c.x.sqrt(), c.y.sqrt(), c.z.sqrt(), wide / 0.0003]
                        .map(|x| (x.clamp(0.0, 1.0) * 255.0).round() as u8)
                })
                .collect(),
            beside: beside(at, *points),
            borne: borne(p, at, *points),
            low,
            size,
            stands_for: *stands_for,
            root_anchors: anchors.clone(),
        })
        .collect()
}
/// Hair lies on what is worn and on the skin beside it, not in them; and where it meets them it bends, it does not break.
/// Says which of them go through it all the same.
fn over_cloth(p: &Person, at: &mut [Vec3], points: usize) -> Vec<bool> {
    const SIDE: f32 = 0.02;
    let of = |q: Vec3| (q / SIDE).floor().as_ivec3();
    let mut under: HashMap<glam::IVec3, Vec<(Vec3, Vec3)>> = HashMap::new();
    for m in p
        .body
        .iter()
        .flat_map(|b| b.worn.iter().map(|w| &w.mesh).chain([&b.skin.0]))
    {
        for (q, n) in m.places.iter().zip(&m.normals) {
            if q.y > -0.75 && q.x.abs() < 0.30 {
                under.entry(of(*q)).or_default().push((*q, *n));
            }
        }
    }
    if under.is_empty() {
        return vec![false; at.len() / points];
    }
    let lifted = |at: &[Vec3]| -> Vec<Vec3> {
        crate::rays::each(at.len(), |i| {
            if i % points < 2 {
                return Vec3::ZERO;
            }
            let q = at[i];
            let c = of(q);
            let mut best = (f32::MAX, Vec3::ZERO);
            for k in 0..27 {
                for (p, n) in under
                    .get(&(c + glam::IVec3::new(k % 3 - 1, k / 3 % 3 - 1, k / 9 - 1)))
                    .into_iter()
                    .flatten()
                {
                    let d = p.distance_squared(q);
                    if d < best.0 {
                        best = (d, *n * (0.0042 - (q - *p).dot(*n)).clamp(0.0, 0.03));
                    }
                }
            }
            best.1
        })
    };
    for turn in 0..3 {
        // (What comes before a place where it is lifted, and after it, is lifted too.)
        let off = lifted(at);
        for (line, off) in at.chunks_exact_mut(points).zip(off.chunks_exact(points)) {
            for k in 2..points {
                let beside = off[k - 1].lerp(off[(k + 1).min(points - 1)], 0.5);
                line[k] += if beside.length_squared() > off[k].length_squared() {
                    off[k].lerp(beside, 0.6)
                } else {
                    off[k]
                };
            }
            if turn == 2 {
                continue;
            }
            let was: Vec<Vec3> = line.to_vec();
            for k in 2..points - 1 {
                let (a, b) = (was[k] - was[k - 1], was[k + 1] - was[k]);
                let sharp = lisse(0.9, 0.2, a.normalize_or_zero().dot(b.normalize_or_zero()));
                line[k] = was[k].lerp((was[k - 1] + was[k + 1]) * 0.5, 0.8 * sharp);
            }
        }
    }
    // Then each is followed from its root: where it would go in, it goes along the cloth, and all that comes after goes with it.
    let cloth: Vec<[Vec3; 3]> = p
        .body
        .iter()
        .flat_map(|b| &b.worn)
        .flat_map(|w| {
            w.mesh
                .indices
                .as_chunks::<3>()
                .0
                .iter()
                .map(|t| t.map(|i| w.mesh.places[i as usize]))
        })
        .filter(|t| t.iter().any(|q| q.y > -0.80 && q.x.abs() < 0.32))
        .collect();
    let cloth = Tree::new(cloth);
    let meets = |a: Vec3, b: Vec3| -> Option<Vec3> {
        let l = a.distance(b);
        (l > 1e-6).then_some(())?;
        cloth
            .hit(a, (b - a) / l, l + 0.001)
            .map(|d| a + (b - a) * (d / l))
    };
    let faces = |q: Vec3| -> Vec3 {
        let c = of(q);
        let mut best = (f32::MAX, Vec3::Y);
        for k in 0..27 {
            for (p, n) in under
                .get(&(c + glam::IVec3::new(k % 3 - 1, k / 3 % 3 - 1, k / 9 - 1)))
                .into_iter()
                .flatten()
            {
                let d = p.distance_squared(q);
                if d < best.0 {
                    best = (d, *n);
                }
            }
        }
        best.1
    };
    let lines: Vec<(Vec<Vec3>, bool)> = crate::rays::each(at.len() / points, |i| {
        let mut line = at[i * points..(i + 1) * points].to_vec();
        for k in 1..points {
            for _ in 0..5 {
                let Some(on) = meets(line[k - 1], line[k]) else {
                    break;
                };
                // (Back to the side it comes from.)
                let n = faces(on);
                let n = if n.dot(line[k - 1] - on) < 0.0 { -n } else { n };
                let out = n * (0.0035 - (line[k] - on).dot(n)).max(0.001);
                for (j, q) in line.iter_mut().enumerate().skip(k) {
                    *q += out * (1.0 - (j - k) as f32 / points as f32);
                }
            }
        }
        let through = line.windows(2).any(|w| meets(w[0], w[1]).is_some());
        (line, through)
    });
    let mut through = Vec::with_capacity(lines.len());
    for (to, (line, t)) in at.chunks_exact_mut(points).zip(lines) {
        to.copy_from_slice(&line);
        through.push(t);
    }
    through
}

/// Hair that stands off the skin: cards for tufts and for long locks, a fine curved blade for each lash. What is shorter is painted (`plant`).
pub(crate) fn ribbons(p: &Person) -> Ribbons {
    let mut r = Ribbons::default();
    let skull = (p.eyes[0].0 + p.eyes[1].0) * 0.5 + Vec3::new(0.0, 0.015, -0.07);
    let of = |kind: Kind| {
        p.skins
            .iter()
            .flat_map(|(_, _, s)| s)
            .filter(move |s| s.kind == kind)
    };
    for (kind, most, half) in [(Kind::Head, TUFTS, 0.0024f32), (Kind::Beard, BEARD, 0.002)] {
        let least = if kind == Kind::Head { STUBBLE } else { SHORT };
        let all: Vec<_> = of(kind)
            .filter(|s| s.length >= least && s.wide > DOWNY)
            .collect();
        // (A card is many hairs: it has the colour of all of them, grey ones too, and its picture tells them apart.)
        let mean = all.iter().map(|s| s.colour).sum::<Vec3>() / all.len().max(1) as f32;
        let every = all.len().div_ceil(most).max(1);
        for (k, s) in all.into_iter().step_by(every).enumerate() {
            let own = mean.lerp(s.colour, 0.15) * 1.35;
            let out = (s.root - skull).normalize_or(s.normal);
            let normal = (s.normal + out).normalize_or(s.normal);
            // (It bends back towards the skin as it goes.)
            let flat = (s.towards - s.normal * s.towards.dot(s.normal)).normalize_or(s.towards);
            let middle = s.root + s.towards * s.length * 0.5;
            let tip =
                middle + (s.towards * 0.55 + flat * 0.45).normalize_or(flat) * s.length * 0.55;
            r.card(
                &[
                    (s.root, normal, own * 0.7),
                    (middle, normal, own),
                    (tip, normal, own * 1.15),
                ],
                half,
                TUFT + k as u32 % 2,
                1.0,
            );
        }
    }
    let garment = p
        .body
        .as_ref()
        .and_then(|b| b.worn.iter().rfind(|w| w.maps.is_some()))
        .map(|w| &w.mesh);
    let locks: Vec<_> = p.locks.iter().flatten().collect();
    let every = locks.len().div_ceil(LOCKS).max(1);
    // (The front of a collar: hair that falls lower would have to lie on the cloth, and nothing here lays it there.)
    let edge = garment.map_or(f32::MIN, |m| {
        m.places
            .iter()
            .filter(|q| q.x.abs() < 0.03 && q.z > skull.z)
            .map(|q| q.y)
            .fold(f32::MIN, f32::max)
            - 0.07
    });
    let own = Grown::of(&p.genes);
    for (i, l) in locks.into_iter().step_by(every).enumerate() {
        let mut line = Vec::new();
        let (fibre, long) = (own.at(l.nodes[0]), l.length());
        for (k, t) in THROUGH.into_iter().enumerate() {
            let at = l.way(t);
            // (What goes under the clothes, which are thicker than the skin that the lock was let fall on, is not drawn.)
            if k > 1 && (at.y < edge || garment.is_some_and(|m| under(at, m))) {
                break;
            }
            let way =
                (l.way((t + 0.05).min(1.0)) - l.way((t - 0.05).max(0.0))).normalize_or(Vec3::NEG_Y);
            let out = at - skull;
            let normal = (out - way * out.dot(way)).normalize_or(Vec3::Z);
            // (Each card at its own height, as hair lies on hair.)
            let lift = 0.0012 + 0.0009 * (i % 4) as f32;
            line.push((
                at + normal * lift * (t * 6.0).min(1.0),
                normal,
                fibre.at(t * long).colour * (0.45 + 0.55 * (t * 4.0).min(1.0)),
            ));
        }
        // (One that goes into a collar is cut there: it has no tips.)
        let until = if line.len() < THROUGH.len() { 0.9 } else { 1.0 };
        r.card(&line, 0.0052, i as u32 % TUFT, until);
    }
    r
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::design::Design;

    #[test]
    fn in_a_scene_a_coil_keeps_its_turns() {
        // A wave, a curl, and tight coils a finger long.
        for (curl, top) in [(0.3, 0.3), (0.75, 0.3), (0.95, 0.05)] {
            let sheet = format!(
                r#"{{ "seed": 7, "sex": "woman", "age": 34, "skin": 0.7, "body": false, "picture": 512, "hair": {{ "grey": 0, "gone": 0, "curl": {curl}, "top": {top}, "sides": {top} }} }}"#
            );
            let p = Design::read(&sheet).unwrap().person().unwrap();
            let hair: Vec<_> = p.locks.iter().flatten().collect();
            let grown = hair.iter().map(|l| l.length()).sum::<f32>() / hair.len() as f32;
            let sets = standing(&p, None);
            let (points, _, of, at, _) = &sets[0];
            let told = at
                .chunks_exact(*points)
                .map(|l| l.windows(2).map(|w| w[0].distance(w[1])).sum::<f32>())
                .sum::<f32>()
                / of.len() as f32;
            println!(
                "{curl} {top}: {points} points, {} hairs, {told} m of {grown}",
                of.len()
            );
            // (From point to point, a turn is a little shorter than it is round.)
            assert!(told > 0.84 * grown, "{curl}, {top} m: {told} of {grown}");
            assert!(of.len() > 8_000, "{curl}, {top} m: {} hairs", of.len());
        }
    }
}
