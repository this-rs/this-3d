//! A person light enough to stand in a scene: a tenth of the triangles, eight expressions for speech and blinking, hair as ribbons. What `glb` writes of it asks nothing of a
//! reader but core glTF: no extension, PNG pictures, triangles only — what the asset catalogue of `this-3d` accepts, within its bounds.

use crate::eyes::{self, Ball};
use crate::hair::DOWN;
use crate::less::fewer;
use crate::locks::NODES;
use crate::person::{Mesh, Moved, Person};
use glam::{Vec2, Vec3};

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
            ("eyeSquint_L", 0.18),
            ("eyeSquint_R", 0.18),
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
const FACE: usize = 14_000;
const SCALP: usize = 2_500;
const MOUTH: usize = 5_000;
const SKIN: usize = 6_000;
const CLOTH: usize = 8_000;
const SHOES: usize = 3_000;
/// Hairs and long locks that are drawn, at most.
const HAIRS: usize = 4_000;
const LOCKS: usize = 2_000;
/// The points of a lock that a ribbon goes through.
const THROUGH: [usize; 9] = [0, 1, 3, 5, 7, 9, 11, 13, NODES - 1];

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

/// An eye of a tenth of the points, that hides what the fine one hid.
fn eye(centre: Vec3, fine: &Ball) -> Ball {
    let mut b = eyes::ball_of(centre, 32, 16);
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

/// The same person, of few triangles.
pub(crate) fn lighter(p: &Person) -> Person {
    let mut p = p.clone();
    let names = p.names.clone();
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
    p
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

/// `at`, or, where it is under the garment or within a few millimetres of it, just over it.
fn over(at: Vec3, m: &Mesh) -> Vec3 {
    const CLEAR: f32 = 0.006;
    let near = (0..m.places.len())
        .map(|i| (m.places[i].distance_squared(at), i))
        .min_by(|a, b| a.0.total_cmp(&b.0));
    match near {
        Some((d, i)) if d < 0.04f32.powi(2) => {
            let above = (at - m.places[i]).dot(m.normals[i]);
            if above < CLEAR {
                at + m.normals[i] * (CLEAR - above)
            } else {
                at
            }
        }
        _ => at,
    }
}

/// A ribbon for each long lock that is kept, a sliver for each hair: those that are dropped give their width to those that stay. The down is left out.
pub(crate) fn ribbons(p: &Person) -> Ribbons {
    let mut r = Ribbons::default();
    let strands: Vec<_> = p
        .skins
        .iter()
        .flat_map(|(_, _, s)| s)
        .filter(|s| s.wide > DOWN)
        .collect();
    // (Lashes and brows are the widest, and too few to be thinned.)
    let few = |wide: f32| wide >= 0.000_09;
    let many = strands.iter().filter(|s| !few(s.wide)).count();
    let every = many.div_ceil(HAIRS).max(1);
    let mut count = 0;
    for s in strands {
        // (Stubble made wider would be flakes: it is thinned, and left as fine as it is.)
        let stubble = s.length < 0.008;
        let wider = if few(s.wide) {
            if stubble { 0.6 } else { 1.0 }
        } else {
            count += 1;
            if count % every != 0 {
                continue;
            }
            if stubble {
                0.7
            } else {
                (every as f32).min(4.0)
            }
        };
        let flat = (s.towards - s.normal * s.towards.dot(s.normal)).normalize_or(s.towards);
        let way = s.towards.lerp(flat, 0.3).normalize_or(s.towards);
        let side = way
            .cross(s.normal)
            .normalize_or(way.any_orthonormal_vector())
            * s.wide
            * 1.5
            * wider;
        let normal = (s.normal + way * 0.2).normalize_or(s.normal);
        let a = r.point(s.root - side, normal, s.colour * 0.7);
        let b = r.point(s.root + side, normal, s.colour * 0.7);
        let c = r.point(s.root + way * s.length, normal, s.colour);
        r.indices.extend([a, b, c]);
    }
    let locks: Vec<_> = p.locks.iter().flatten().collect();
    let every = locks.len().div_ceil(LOCKS).max(1);
    // (The middle of the skull: behind the eyes, a little above them.)
    let skull = (p.eyes[0].0 + p.eyes[1].0) * 0.5 + Vec3::new(0.0, 0.015, -0.07);
    let garment = p
        .body
        .as_ref()
        .and_then(|b| b.worn.first())
        .map(|w| &w.mesh);
    for l in locks.into_iter().step_by(every) {
        let wider = (every as f32).min(4.0);
        let mut before: Option<[u32; 2]> = None;
        for k in THROUGH {
            // (Out of the clothes, which are thicker than the skin that the lock was let fall on.)
            let at = garment.map_or(l.nodes[k], |m| over(l.nodes[k], m));
            let way = (l.nodes[(k + 1).min(NODES - 1)] - l.nodes[k.saturating_sub(1)])
                .normalize_or(Vec3::NEG_Y);
            // (Away from the middle of the skull, and straight on the hair.)
            let out = at - skull;
            let normal = (out - way * out.dot(way)).normalize_or(Vec3::Z);
            let t = k as f32 / (NODES - 1) as f32;
            let side =
                way.cross(normal).normalize_or(Vec3::X) * l.wide * wider * (1.0 - 0.55 * t.powi(3));
            let colour = l.colour * (0.35 + 0.65 * (t * 4.0).min(1.0));
            let now = [
                r.point(at - side, normal, colour),
                r.point(at + side, normal, colour),
            ];
            if let Some([a, b]) = before {
                r.indices.extend([a, b, now[0], b, now[1], now[0]]);
            }
            before = Some(now);
        }
    }
    r.uv = vec![Vec2::ZERO; r.places.len()];
    r
}
