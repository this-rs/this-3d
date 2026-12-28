//! What someone wears: a top, trousers and shoes, each of a cut and a colour, made to their measures and put on them.

use crate::body::{self, Stand};
use crate::cut::{self, Garment, Measures, Top, Trousers};
use crate::fabric::{self, Dye, Weave, Worn};
use crate::frame::{Follows, joint};
use crate::genes::{Dice, Genes, lisse};
use crate::limbs;
use crate::muscles::Bones;
use crate::person::Mesh;
use crate::rays::{Tree, each, flesh, sky};
use crate::shoe::{self, Shoes};
use crate::skin::Maps;
use glam::{Vec2, Vec3};
use std::collections::HashMap;

/// The tops, the trousers and the shoes there are, by name.
pub const TOPS: [(&str, Top, Weave); 5] = [
    (
        "t-shirt",
        Top {
            ease: 0.13,
            below: 0.105,
            sleeve: 0.40,
            wide: 0.045,
        },
        Weave::Jersey,
    ),
    (
        "loose t-shirt",
        Top {
            ease: 0.22,
            below: 0.13,
            sleeve: 0.48,
            wide: 0.10,
        },
        Weave::Jersey,
    ),
    (
        "long sleeves",
        Top {
            ease: 0.11,
            below: 0.10,
            sleeve: 0.95,
            wide: 0.030,
        },
        Weave::Jersey,
    ),
    (
        "sweater",
        Top {
            ease: 0.18,
            below: 0.08,
            sleeve: 0.965,
            wide: 0.075,
        },
        Weave::Wool,
    ),
    // (Last: whoever draws among the others never finds it.)
    (
        "none",
        Top {
            ease: 0.0,
            below: 0.0,
            sleeve: 0.0,
            wide: 0.0,
        },
        Weave::Jersey,
    ),
];
pub const BOTTOMS: [(&str, Trousers, Weave); 4] = [
    (
        "jeans",
        Trousers {
            ease: 0.055,
            end: 0.415,
            above: 0.034,
        },
        Weave::Denim,
    ),
    (
        "loose jeans",
        Trousers {
            ease: 0.12,
            end: 0.475,
            above: 0.030,
        },
        Weave::Denim,
    ),
    (
        "trousers",
        Trousers {
            ease: 0.09,
            end: 0.42,
            above: 0.034,
        },
        Weave::Twill,
    ),
    (
        "shorts",
        Trousers {
            ease: 0.12,
            end: 0.0,
            above: 0.50,
        },
        Weave::Twill,
    ),
];
pub const SHOES: [(&str, shoe::Last); 2] = [("trainers", shoe::TRAINER), ("boots", shoe::BOOT)];

/// What is worn: which of each, and its colour (in light).
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Attire {
    pub top: (usize, Vec3),
    pub bottom: (usize, Vec3),
    pub shoes: (usize, Vec3),
}

impl Attire {
    /// What someone took out of their wardrobe.
    pub fn drawn(seed: u64) -> Self {
        let mut d = Dice(seed ^ 0xC10_7E5);
        let one = |d: &mut Dice, of: &[Vec3]| {
            of[(d.one() * of.len() as f32) as usize % of.len()] * d.within(0.85, 1.15)
        };
        let v = Vec3::new;
        let tops = [
            v(0.72, 0.71, 0.68),
            v(0.72, 0.71, 0.68),
            v(0.022, 0.023, 0.026),
            v(0.022, 0.023, 0.026),
            v(0.025, 0.036, 0.075),
            v(0.20, 0.205, 0.215),
            v(0.085, 0.10, 0.052),
            v(0.19, 0.035, 0.032),
            v(0.36, 0.28, 0.18),
            v(0.10, 0.17, 0.26),
            v(0.032, 0.075, 0.062),
            v(0.46, 0.27, 0.075),
        ];
        let bottoms = [
            v(0.034, 0.055, 0.112),
            v(0.050, 0.085, 0.165),
            v(0.016, 0.018, 0.024),
            v(0.095, 0.145, 0.235),
        ];
        let plain = [
            v(0.21, 0.155, 0.095),
            v(0.030, 0.032, 0.036),
            v(0.075, 0.08, 0.052),
            v(0.055, 0.062, 0.078),
        ];
        let top = [0, 0, 0, 1, 2, 2, 3][(d.one() * 7.0) as usize % 7];
        let bottom = [0, 0, 1, 2, 2][(d.one() * 5.0) as usize % 5];
        let shoes = usize::from(d.one() < 0.3);
        Self {
            top: (top, one(&mut d, &tops)),
            bottom: (
                bottom,
                one(&mut d, if bottom < 2 { &bottoms } else { &plain }),
            ),
            shoes: (
                shoes,
                if shoes == 1 {
                    one(
                        &mut d,
                        &[
                            v(0.13, 0.062, 0.030),
                            v(0.024, 0.021, 0.020),
                            v(0.20, 0.115, 0.062),
                        ],
                    )
                } else {
                    one(
                        &mut d,
                        &[
                            v(0.70, 0.69, 0.66),
                            v(0.70, 0.69, 0.66),
                            v(0.028, 0.029, 0.032),
                            v(0.20, 0.21, 0.225),
                            v(0.045, 0.06, 0.10),
                        ],
                    )
                },
            ),
        }
    }
}

/// A body dressed: the skin that is seen of it, what it wears, its joints, and how high its head's frame is over the ground.
#[derive(Clone)]
pub struct Dressed {
    pub skin: (Mesh, Vec<Follows>, Maps),
    pub worn: Vec<Worn>,
    pub joints: Vec<Vec3>,
    pub lift: f32,
}

/// Which points of `p` something hides whichever way one looks at them: rays along the normal and aslant all meet it.
fn hidden(over: &Tree, p: &[Vec3], n: &[Vec3], far: f32) -> Vec<bool> {
    each(p.len(), |i| {
        let (p, n) = (p[i], n[i]);
        let t = n.any_orthonormal_vector();
        let b = n.cross(t);
        [
            (Vec3::ZERO, 0.0),
            (t, 0.9),
            (-t, 0.9),
            (b, 0.9),
            (-b, 0.9),
            (t + b, 1.6),
            (t - b, 1.6),
            (b - t, 1.6),
            (-t - b, 1.6),
            (Vec3::Y, 1.2),
        ]
        .iter()
        .all(|(a, k)| {
            over.hit(p + n * 0.000_4, (n + *a * *k).normalize_or(n), far)
                .is_some()
        })
    })
}
fn triangles(p: &[Vec3], t: &[[u32; 3]]) -> Vec<[Vec3; 3]> {
    t.iter().map(|t| t.map(|i| p[i as usize])).collect()
}

/// Cuts each side whose two ends are `near` in two, on the curve that its normals tell; a side is cut the same way for the two triangles that share it, and nothing opens.
fn finer(m: &mut Mesh, follows: &mut Vec<Follows>, near: impl Fn(Vec3) -> bool) {
    let cut: Vec<bool> = m.places.iter().map(|q| near(*q)).collect();
    let mut halves: HashMap<(u32, u32), u32> = HashMap::new();
    let mut out = Vec::with_capacity(m.indices.len() * 2);
    for t in std::mem::take(&mut m.indices).chunks_exact(3) {
        let mut half = |a: u32, b: u32| -> Option<u32> {
            let (i, j) = (a.min(b), a.max(b));
            if !(cut[i as usize] && cut[j as usize]) {
                return None;
            }
            Some(*halves.entry((i, j)).or_insert_with(|| {
                let (i, j) = (i as usize, j as usize);
                let (p, q, n, o) = (m.places[i], m.places[j], m.normals[i], m.normals[j]);
                let middle = (p + q) * 0.5;
                // (Where the two planes that touch its ends would have it, half the way.)
                let lift = |a: Vec3, n: Vec3| n * (a - middle).dot(n);
                m.places.push(middle + (lift(p, n) + lift(q, o)) * 0.25);
                m.normals.push((n + o).normalize_or(n));
                m.uv.push((m.uv[i] + m.uv[j]) * 0.5);
                follows.push(Follows::between([(&follows[i], 0.5), (&follows[j], 0.5)]));
                m.places.len() as u32 - 1
            }))
        };
        let [a, b, c] = [t[0], t[1], t[2]];
        match [half(a, b), half(b, c), half(c, a)] {
            [Some(x), Some(y), Some(z)] => out.extend([a, x, z, x, b, y, z, y, c, x, y, z]),
            [Some(x), None, None] => out.extend([a, x, c, x, b, c]),
            [None, Some(y), None] => out.extend([a, b, y, a, y, c]),
            [None, None, Some(z)] => out.extend([a, b, z, z, b, c]),
            [Some(x), Some(y), None] => out.extend([a, x, c, x, y, c, x, b, y]),
            [None, Some(y), Some(z)] => out.extend([a, b, y, a, y, z, z, y, c]),
            [Some(x), None, Some(z)] => out.extend([a, x, z, x, b, z, z, b, c]),
            [None, None, None] => out.extend([a, b, c]),
        }
    }
    m.indices = out;
}

/// Dresses someone. `skin`: the skin of their head, and its triangles; `sides`: how wide the pictures of the body and those of its clothes are; `fine`: whether each lace is drawn.
pub fn dress(
    g: &Genes,
    wears: &Attire,
    s: &Stand,
    skin: (&[Vec3], &[[u32; 3]]),
    sides: [usize; 2],
) -> Dressed {
    let m = Measures::of(s);
    let head: Vec<[u32; 3]> = skin
        .1
        .iter()
        .copied()
        .filter(|t| body::over(skin.0, *t))
        .collect();
    let head = (skin.0, &head[..]);
    let (_, last) = SHOES[wears.shoes.0];
    let shoes = shoe::shoes(s, last);
    let stuff = |w: Weave| match w {
        Weave::Denim => cut::DENIM,
        Weave::Twill => cut::TWILL,
        Weave::Wool => cut::WOOL,
        _ => cut::JERSEY,
    };
    let (name, how, below) = BOTTOMS[wears.bottom.0];
    let how = if name == "shorts" {
        let knee = m.joints[joint("l_lowleg")].y - s.ground;
        Trousers {
            above: knee + 0.035,
            end: 0.52 + 0.05 * g.build.weight,
            ..how
        }
    } else {
        how
    };
    let bottom =
        cut::trousers(&m, how, s.ground, stuff(below)).map(|t| cut::wear(t, s, head, &shoes, &[]));
    let (_, how, above) = TOPS[wears.top.0];
    // (A woman's is cut nearer to her waist.)
    let how = Top {
        ease: how.ease - 0.025 * lisse(0.3, -0.5, g.sex),
        ..how
    };
    let top = (TOPS[wears.top.0].0 != "none")
        .then(|| cut::top(&m, how, stuff(above)))
        .flatten()
        .map(|t| {
            cut::wear(
                t,
                s,
                head,
                &shoes,
                &bottom.as_ref().into_iter().collect::<Vec<_>>(),
            )
        });
    let garments: Vec<(&Garment, Weave, Vec3)> = bottom
        .iter()
        .map(|b| (b, below, wears.bottom.1))
        .chain(top.iter().map(|t| (t, above, wears.top.1)))
        .collect();

    // What each hides of what is under it.
    let cloths: Vec<Vec<[Vec3; 3]>> = garments
        .iter()
        .map(|(c, _, _)| triangles(&c.cloth.places, &c.cloth.triangles))
        .collect();
    let over = Tree::new(
        cloths
            .iter()
            .flatten()
            .copied()
            .chain(triangles(&shoes.places, &shoes.triangles))
            .collect(),
    );
    let mut gone = hidden(&over, &s.places, &s.normals, 0.12);
    // (And what lies against a cloth, far from its ends: a shoulder that shows through its shirt by a hair.)
    for (c, _, _) in &garments {
        let ends: Vec<Vec3> = c
            .free
            .iter()
            .flatten()
            .map(|i| c.cloth.places[*i as usize])
            .collect();
        let deep: Vec<Vec3> = c
            .cloth
            .places
            .iter()
            .copied()
            .filter(|p| ends.iter().all(|e| e.distance_squared(*p) > 0.03 * 0.03))
            .collect();
        let near = each(s.places.len(), |i| {
            !gone[i]
                && deep
                    .iter()
                    .any(|p| p.distance_squared(s.places[i]) < 0.0095 * 0.0095)
        });
        for (g, n) in gone.iter_mut().zip(near) {
            *g |= n;
        }
    }
    // (But what is near an opening shows as soon as one moves: an arm in its sleeve, a side under a hem that lifts.)
    let openings: Vec<Vec3> = garments
        .iter()
        .flat_map(|(c, _, _)| c.free.iter().flatten().map(|i| c.cloth.places[*i as usize]))
        .collect();
    // (Not what a cloth lies on, a hand's breadth from its edge: the top of a back under a collar would come through it.)
    let all: Vec<Vec3> = garments
        .iter()
        .flat_map(|(c, _, _)| c.cloth.places.iter().copied())
        .collect();
    let shows = each(s.places.len(), |i| {
        let p = s.places[i];
        gone[i]
            && openings.iter().any(|e| e.distance_squared(p) < 0.09 * 0.09)
            && !(all.iter().any(|c| c.distance_squared(p) < 0.008 * 0.008)
                && openings
                    .iter()
                    .all(|e| e.distance_squared(p) > 0.025 * 0.025))
    });
    for (g, k) in gone.iter_mut().zip(shows) {
        *g &= !k;
    }
    let shown: Vec<usize> = (0..s.triangles.len())
        .filter(|k| {
            let t = s.triangles[*k];
            body::under(s, t)
                && !t.iter().all(|i| gone[*i as usize])
                && !t.iter().all(|i| s.places[*i as usize].y < s.ground + 0.045)
        })
        .collect();
    // (Where neck and head overlap, one would shade the other: each is lit without it.)
    let but_head = Tree::new(
        cloths
            .iter()
            .flatten()
            .copied()
            .chain(triangles(&shoes.places, &shoes.triangles))
            .chain(
                shown
                    .iter()
                    .map(|k| s.triangles[*k].map(|i| s.places[i as usize])),
            )
            .collect(),
    );
    let all = Tree::new(
        cloths
            .iter()
            .flatten()
            .copied()
            .chain(triangles(&shoes.places, &shoes.triangles))
            .chain(
                shown
                    .iter()
                    .map(|k| s.triangles[*k].map(|i| s.places[i as usize])),
            )
            .chain(triangles(head.0, head.1))
            .collect(),
    );
    let reach = 0.16;

    let mut worn = Vec::new();
    for (k, (c, weave, colour)) in garments.iter().enumerate() {
        let (mut mesh, follows, sewn, own) = fabric::finish(c, s, &m);
        let own = mesh.indices[..own].to_vec();
        // (Under a shirt, the top of trousers is not drawn.)
        if k + 1 < garments.len() {
            let over = Tree::new(cloths[k + 1..].iter().flatten().copied().collect());
            let gone = hidden(&over, &mesh.places, &mesh.normals, 0.10);
            let ends: Vec<Vec3> = garments[k + 1..]
                .iter()
                .flat_map(|(c, _, _)| c.free.iter().flatten().map(|i| c.cloth.places[*i as usize]))
                .collect();
            let near: Vec<bool> = each(mesh.places.len(), |i| {
                gone[i]
                    && ends
                        .iter()
                        .any(|e| e.distance_squared(mesh.places[i]) < 0.12 * 0.12)
            });
            mesh.indices = mesh
                .indices
                .chunks_exact(3)
                .filter(|t| !t.iter().all(|i| gone[*i as usize] && !near[*i as usize]))
                .flatten()
                .copied()
                .collect();
        }
        let seen = each(mesh.places.len(), |i| {
            sky(
                &all,
                mesh.places[i],
                mesh.normals[i],
                72,
                reach,
                i as f32 * 1.7,
            )
            .0
        });
        // Where it rubs: the front of the thighs, the knees, the seat; and every ridge that sticks out.
        let (hip, knee) = (s.joints[joint("l_upleg")].y, s.joints[joint("l_lowleg")].y);
        let faded: Vec<f32> = mesh
            .places
            .iter()
            .zip(&mesh.normals)
            .zip(&seen)
            .map(|((p, n), v)| {
                if c.name == "top" {
                    0.35 + 0.4 * n.y.max(0.0)
                } else {
                    let front = lisse(0.1, 0.9, n.z);
                    let back = lisse(-0.1, -0.9, n.z);
                    let thigh =
                        lisse(hip - 0.02, hip - 0.14, p.y) * lisse(knee - 0.12, knee + 0.06, p.y);
                    let seat =
                        lisse(hip - 0.16, hip - 0.04, p.y) * lisse(hip + 0.12, hip + 0.02, p.y);
                    (0.12
                        + 0.62 * front * thigh
                        + 0.35 * front * (-((p.y - knee) / 0.07).powi(2)).exp()
                        + 0.42 * back * seat
                        + 0.25 * lisse(0.75, 0.98, *v))
                    .min(1.0)
                }
            })
            .collect();
        let mut dice = Dice(g.seed ^ (0xFADE + k as u64));
        let thread = match weave {
            Weave::Denim if colour.max_element() > 0.03 => Vec3::new(0.42, 0.235, 0.085),
            _ => *colour * 1.25 + Vec3::splat(0.006),
        };
        let worn_by = match weave {
            Weave::Denim => dice.within(0.35, 0.95),
            _ => dice.within(0.1, 0.35),
        };
        let maps = fabric::dye(
            &mesh,
            &own,
            &sewn,
            &seen,
            &faded,
            Dye {
                colour: *colour,
                thread,
                weave: *weave,
                worn: worn_by,
                seed: (g.seed as u32)
                    .wrapping_mul(131)
                    .wrapping_add(k as u32 * 1000)
                    & 0xffff,
            },
            sides[1],
        );
        worn.push(Worn {
            name: if c.name == "top" {
                TOPS[wears.top.0].0
            } else {
                BOTTOMS[wears.bottom.0].0
            },
            mesh,
            follows,
            maps: Some(maps),
            weave: *weave,
        });
    }
    worn.push(shod(&shoes, wears, &all, reach));

    // The skin that is left to see.
    let (mut mesh, mut who, mut ranks) = (Mesh::default(), Vec::new(), HashMap::new());
    for k in &shown {
        for c in 0..3 {
            let (i, u) = (s.triangles[*k][c], s.on[*k][c]);
            let r = *ranks.entry((i, u)).or_insert_with(|| {
                mesh.places.push(s.places[i as usize]);
                mesh.normals.push(s.normals[i as usize]);
                mesh.uv.push(s.uv[u as usize]);
                who.push(i as usize);
                who.len() as u32 - 1
            });
            mesh.indices.push(r);
        }
    }
    let mut used = vec![false; s.places.len()];
    for i in &who {
        used[*i] = true;
    }
    let own = Tree::new(triangles(&s.places, &s.triangles));
    let light: Vec<Vec2> = each(s.places.len(), |i| {
        if used[i] {
            Vec2::new(
                sky(
                    if s.neck[i] > 0.0 { &but_head } else { &all },
                    s.places[i],
                    s.normals[i],
                    72,
                    reach,
                    i as f32 * 1.7,
                )
                .0,
                flesh(&own, s.places[i], s.normals[i], 0.02) / 0.02,
            )
        } else {
            Vec2::ZERO
        }
    });
    let (seen, deep): (Vec<f32>, Vec<f32>) = light.iter().map(|v| (v.x, v.y)).unzip();
    let maps = limbs::paint(g, s, &shown, &seen, &deep, sides[0]);
    let mut follows: Vec<Follows> = who.iter().map(|i| s.follows[*i]).collect();
    // (A body has a point every centimetre and a half: too few for a collarbone.)
    let bones = Bones::of(g, &s.joints, &s.places);
    let near =
        |q: Vec3| q.y > bones.inner.y - 0.10 && q.y < 0.0 && q.x.abs() < bones.outer.x + 0.06;
    for _ in 0..2 {
        finer(&mut mesh, &mut follows, near);
    }
    let Mesh {
        places, normals, ..
    } = &mut mesh;
    bones.under(places, normals);
    let ground = shoes.solid.0.iter().map(|p| p.y).fold(s.ground, f32::min);
    Dressed {
        skin: (mesh, follows, maps),
        worn,
        joints: s.joints.clone(),
        lift: -ground,
    }
}

/// Shoes as they are drawn: each point its colour, its matter and what it sees of the outside.
fn shod(h: &Shoes, wears: &Attire, all: &Tree, reach: f32) -> Worn {
    let (boots, c) = (wears.shoes.0 == 1, wears.shoes.1);
    let light = c.element_sum() > 1.2;
    let colour = |p: shoe::Part| match p {
        shoe::Part::Upper => (c, Weave::Leather),
        shoe::Part::Trim => (if light { c * 0.93 } else { c * 0.8 }, Weave::Leather),
        shoe::Part::Sole => (
            if boots {
                Vec3::new(0.030, 0.024, 0.020)
            } else if light || c.element_sum() < 0.2 {
                Vec3::new(0.66, 0.64, 0.59)
            } else {
                Vec3::new(0.52, 0.49, 0.43)
            },
            Weave::Rubber,
        ),
        shoe::Part::Lining => (Vec3::new(0.11, 0.105, 0.10), Weave::Cord),
        shoe::Part::Lace => (
            if boots {
                Vec3::new(0.05, 0.035, 0.022)
            } else if light {
                Vec3::new(0.70, 0.69, 0.66)
            } else {
                Vec3::new(0.60, 0.59, 0.56)
            },
            Weave::Cord,
        ),
    };
    let seen = each(h.places.len(), |i| {
        sky(all, h.places[i], h.normals[i], 72, reach, i as f32 * 1.7).0
    });
    // (Dust gathers low.)
    let floor = h.places.iter().map(|p| p.y).fold(f32::MAX, f32::min);
    let colours = h
        .places
        .iter()
        .zip(&h.parts)
        .zip(&seen)
        .map(|((p, part), v)| {
            let (c, w) = colour(*part);
            let dirt =
                0.30 * lisse(0.022, 0.0, p.y - floor) + 0.10 * lisse(0.05, 0.02, p.y - floor);
            let c = c.lerp(
                Vec3::new(0.16, 0.135, 0.105),
                dirt * (0.7 + 0.5 * crate::noise::cloud(*p, 0.012, 3)),
            );
            [
                c.x,
                c.y,
                c.z,
                w as u8 as f32 + 0.02 + 0.95 * v.clamp(0.0, 1.0),
            ]
        })
        .collect();
    Worn {
        name: SHOES[wears.shoes.0].0,
        mesh: Mesh {
            places: h.places.clone(),
            normals: h.normals.clone(),
            uv: h.uv.clone(),
            colours,
            indices: h.triangles.iter().flatten().copied().collect(),
            ..Mesh::default()
        },
        follows: h.follows.clone(),
        maps: None,
        weave: Weave::Leather,
    }
}
