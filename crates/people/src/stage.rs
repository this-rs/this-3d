//! A person light enough to stand in a scene: a tenth of the triangles, eight expressions for speech and blinking, hair as cards, brows and stubble as paint. What `glb` writes of it asks nothing of a
//! reader but core glTF: no extension, PNG pictures, triangles only — what the asset catalogue of `this-3d` accepts, within its bounds.

use crate::eyes::{self, Ball};
use crate::genes::{Dice, lisse};
use crate::hair::{Kind, Strand};
use crate::less::fewer;
use crate::locks::{Long, NODES};
use crate::person::{Mesh, Moved, Person};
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
const FACE: usize = 16_000;
const SCALP: usize = 7_000;
const MOUTH: usize = 5_000;
const SKIN: usize = 6_000;
const CLOTH: usize = 8_000;
const SHOES: usize = 3_000;
/// Tufts of short hair, of beard, and locks of long hair that are drawn, at most.
const TUFTS: usize = 4_500;
const BEARD: usize = 1_200;
const LOCKS: usize = 1_300;
/// Under this length (metres) a hair is painted on the skin and nothing else: nobody sees it stand.
const STUBBLE: f32 = 0.005;
/// And a beard under this one.
const SHORT: f32 = 0.014;
/// The points of a lock that its card goes through.
const THROUGH: [usize; 9] = [0, 1, 2, 4, 6, 8, 10, 12, NODES - 1];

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
            follows: pick(&m.follows, &old),
            indices,
            shapes,
        },
        old,
    )
}

fn less(m: &mut Mesh, names: &[String], aim: usize) -> Vec<usize> {
    let moves = if m.shapes.is_empty() {
        Vec::new()
    } else {
        grouped(m, names)
    };
    let indices = fewer(&m.places, &m.indices, &moves, aim);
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

/// The lashes, on the lids: each goes where the triangle that holds it goes, in every expression.
fn lashes(p: &Person) -> Mesh {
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
        for s in strands
            .iter()
            .filter(|s| s.kind == Kind::Lash)
            .enumerate()
            .filter(|(k, _)| k % 5 < 3)
            .map(|(_, s)| s)
        {
            let side = s.towards.cross(s.normal).normalize_or(Vec3::X) * s.wide * 0.5;
            let up = s.towards.y > 0.0;
            let curl = if up { Vec3::Y } else { Vec3::NEG_Y } * s.length;
            let long = if up { 0.62 } else { 0.55 };
            let at =
                |t: f32| s.root + (s.towards * s.length * (t * 0.85) + curl * 0.42 * t * t) * long;
            let first = m.places.len() as u32;
            m.places.extend([
                at(0.0) - side,
                at(0.0) + side,
                at(0.5) - side * 0.75,
                at(0.5) + side * 0.75,
                at(1.0),
            ]);
            m.indices
                .extend([0, 1, 2, 1, 3, 2, 2, 3, 4].map(|i| first + i));
            let c = s.colour;
            for _ in 0..5 {
                m.normals.push(Vec3::Z);
                m.uv.push(SOLID);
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
                    for i in 0..5 {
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
pub fn plant(mesh: &Mesh, maps: &mut Maps, strands: &[Strand], locks: &[Long]) {
    let side = maps.colour.width() as usize;
    let mut light: Vec<[f32; 3]> = maps.colour.pixels().map(|p| p.0.map(to_light)).collect();
    let mut draw = |on: u32, root: Vec3, tip: Vec3, wide: f32, colour: Vec3| {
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
        let strength = (thick / (2.0 * half)).min(1.0);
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
        );
    }
    for l in locks {
        draw(l.on, l.nodes[0], l.nodes[1], l.wide * 1.6, l.colour * 0.8);
    }
    for (p, l) in maps.colour.pixels_mut().zip(&light) {
        p.0 = l.map(|c| (to_picture(c).clamp(0.0, 1.0) * 255.0).round() as u8);
    }
}

/// The same person, of few triangles.
pub(crate) fn lighter(p: &Person) -> (Person, Mesh) {
    let mut p = p.clone();
    let names = p.names.clone();
    // (The hair first, while each still knows the triangle it grows on.)
    let lashes = lashes(&p);
    for (k, (mesh, maps, strands)) in p.skins.iter_mut().enumerate() {
        plant(mesh, maps, strands, &p.locks[k]);
        hollow(maps);
        maps.normal = halved(&maps.normal);
        maps.sheet = matter(&maps.sheet);
    }
    if let Some(b) = &mut p.body {
        let m = &mut b.skin.2;
        (m.colour, m.normal, m.sheet) = (halved(&m.colour), halved(&m.normal), matter(&m.sheet));
    }
    less(&mut p.skins[0].0, &names, FACE);
    less(&mut p.skins[1].0, &names, SCALP);
    less(&mut p.mouth, &names, MOUTH);
    for (centre, b) in &mut p.eyes {
        *b = eye(*centre, b);
    }
    if let Some(b) = &mut p.body {
        let old = less(&mut b.skin.0, &names, SKIN);
        b.skin.1 = old.iter().map(|i| b.skin.1[*i]).collect();
        for w in &mut b.worn {
            let old = less(
                &mut w.mesh,
                &names,
                if w.maps.is_some() { CLOTH } else { SHOES },
            );
            w.follows = old.iter().map(|i| w.follows[*i]).collect();
        }
    }
    (p, lashes)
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
const SHEET: u32 = 512;
const COLUMNS: u32 = 5;
const COLUMN: u32 = 96;
/// From this one on, tufts: fewer hairs, each on its own.
const TUFT: u32 = 3;
const SOLID: Vec2 = Vec2::new(0.97, 0.5);

/// Locks as a picture, from their roots (above) to their tips: hairs side by side, full in the middle, apart at the edges and at the end.
pub(crate) fn sheet() -> RgbaImage {
    let side = SHEET as usize;
    let mut m = vec![[0.55f32, 0.0]; side * side];
    let mut d = Dice(0x4A1C);
    for column in 0..COLUMNS as usize {
        let (left, wide) = ((column * COLUMN as usize) as f32, COLUMN as f32);
        let tuft = column as u32 >= TUFT;
        for k in 0..if tuft { 15 } else { 74 } {
            // (Those of the middle are many and go to the end; those of the edges are few and stop before.)
            let off = d.both() * d.one().powf(if tuft { 0.1 } else { 0.4 });
            let (from, to) = if tuft {
                (off * 0.34, off * 0.44 + 0.1 * d.both())
            } else {
                (off * 0.45, off * d.within(0.15, 0.5) + 0.06 * d.both())
            };
            let ends = d.within(0.76, 1.0) * (1.0 - 0.2 * off * off);
            let starts = if tuft { 0.0 } else { 0.07 * d.one() };
            let (wave, phase, half) = (
                d.within(0.0, 0.03),
                d.within(0.0, std::f32::consts::TAU),
                if tuft {
                    d.within(1.6, 2.6)
                } else {
                    d.within(0.7, 1.9)
                },
            );
            let shade = if tuft {
                d.within(0.6, 1.0)
            } else {
                d.within(0.3, 1.0) * if k < 30 { 0.6 } else { 1.0 }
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
        let all: Vec<_> = of(kind).filter(|s| s.length >= least).collect();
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
    for (i, l) in locks.into_iter().step_by(every).enumerate() {
        let mut line = Vec::new();
        for k in THROUGH {
            // (What goes under the clothes, which are thicker than the skin that the lock was let fall on, is not drawn.)
            if k > 2 && (l.nodes[k].y < edge || garment.is_some_and(|m| under(l.nodes[k], m))) {
                break;
            }
            let way = (l.nodes[(k + 1).min(NODES - 1)] - l.nodes[k.saturating_sub(1)])
                .normalize_or(Vec3::NEG_Y);
            let out = l.nodes[k] - skull;
            let normal = (out - way * out.dot(way)).normalize_or(Vec3::Z);
            let t = k as f32 / (NODES - 1) as f32;
            // (Each card at its own height, as hair lies on hair.)
            let lift = 0.0012 + 0.0009 * (i % 4) as f32;
            line.push((
                l.nodes[k] + normal * lift * (t * 6.0).min(1.0),
                normal,
                l.colour * (0.45 + 0.55 * (t * 4.0).min(1.0)),
            ));
        }
        // (One that goes into a collar is cut there: it has no tips.)
        let until = if line.len() < THROUGH.len() { 0.9 } else { 1.0 };
        r.card(&line, 0.0065, i as u32 % TUFT, until);
    }
    r
}
