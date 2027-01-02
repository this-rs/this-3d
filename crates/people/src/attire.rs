//! What someone wears: a top, trousers and shoes, each of a cut and a colour, made to their measures and put on them.

use crate::atlas::Covered;
use crate::body::{self, Stand};
use crate::close;
use crate::cut::{self, Garment, Measures, Top, Trousers};
use crate::fabric::{self, Dye, Weave, Worn};
use crate::feet;
use crate::frame::{Bone, Follows, joint};
use crate::genes::{Dice, Genes, lisse};
use crate::limbs;
use crate::live::Live;
use crate::muscles::Bones;
use crate::person::Mesh;
use crate::rays::{Tree, each, flesh, sky};
use crate::shoe::{self, Shoes};
use crate::skin::Maps;
use glam::{Quat, Vec2, Vec3};
use std::collections::HashMap;

/// What is not cut and sewn, but close to the skin. (`close`)
const CLOSE: Top = Top {
    ease: 0.0,
    below: 0.0,
    sleeve: 0.0,
    wide: 0.0,
};
/// The tops, the trousers and the shoes there are, by name.
pub const TOPS: [(&str, Top, Weave); 7] = [
    (
        "t-shirt",
        Top {
            ease: 0.13,
            below: 0.105,
            sleeve: 0.375,
            wide: 0.045,
        },
        Weave::Jersey,
    ),
    (
        "loose t-shirt",
        Top {
            ease: 0.22,
            below: 0.115,
            sleeve: 0.42,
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
    ("none", CLOSE, Weave::Jersey),
    ("sports top", CLOSE, Weave::Jersey),
    ("tank top", CLOSE, Weave::Jersey),
];
pub const BOTTOMS: [(&str, Trousers, Weave); 7] = [
    (
        "jeans",
        Trousers {
            ease: 0.045,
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
            ease: 0.07,
            end: 0.0,
            above: 0.50,
        },
        Weave::Twill,
    ),
    (
        "briefs",
        Trousers {
            ease: 0.0,
            end: 0.0,
            above: 0.0,
        },
        Weave::Jersey,
    ),
    ("leggings", SNUG, Weave::Jersey),
    ("cycling shorts", SNUG, Weave::Jersey),
];
/// (What is worn against the skin has no pattern to be cut by: see `close`.)
const SNUG: Trousers = Trousers {
    ease: 0.0,
    end: 0.0,
    above: 0.0,
};
pub const SHOES: [(&str, shoe::Last); 3] = [
    ("trainers", shoe::TRAINER),
    ("boots", shoe::BOOT),
    ("none", shoe::TRAINER),
];

/// How many of each are for the street: those that are drawn by lot, the first of each list.
pub const DRAWN: [usize; 3] = [4, 3, 2];

/// What is worn: which of each, and its colour (in light).
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Attire {
    pub top: (usize, Vec3),
    pub bottom: (usize, Vec3),
    pub shoes: (usize, Vec3),
    /// It is to be taken off, or put on: arms hang as far from the body as the widest of clothes need, whatever these are, for all of them to go on the same shoulders.
    pub apart: bool,
}

impl Attire {
    /// What is worn against the skin has colours of its own: dark ones, mostly.
    pub fn dyed(&mut self, seed: u64) {
        if self.bottom.0 >= BOTTOMS.len() - 2 {
            const OF: [[f32; 3]; 6] = [
                [0.018, 0.019, 0.022],
                [0.018, 0.019, 0.022],
                [0.060, 0.063, 0.070],
                [0.018, 0.026, 0.052],
                [0.060, 0.020, 0.036],
                [0.026, 0.045, 0.040],
            ];
            let mut d = Dice(seed ^ 0x1E66);
            self.bottom.1 = Vec3::from(OF[(d.one() * 6.0) as usize % 6]) * d.within(0.9, 1.15);
        }
    }
    /// How far from a body its arms have to hang for what falls around it (metres): from its ribs, then from its hips.
    pub fn room(&self) -> [f32; 2] {
        if self.apart {
            let widest = |v: &[f32]| v.iter().copied().fold(0.0, f32::max);
            let top = 0.012 + 0.12 * widest(&TOPS.map(|t| t.1.ease));
            return [
                top,
                top.max(0.017 + 0.22 * widest(&BOTTOMS.map(|b| b.1.ease))),
            ];
        }
        let (_, top, _) = TOPS[self.top.0];
        let bottom = BOTTOMS[self.bottom.0].1.ease;
        let falls = !matches!(TOPS[self.top.0].0, "none" | "sports top" | "tank top");
        let of_top = if falls { 0.012 + 0.12 * top.ease } else { 0.0 };
        let of_bottom = if bottom > 0.0 {
            0.017 + 0.22 * bottom
        } else {
            0.0
        };
        [of_top, of_top.max(of_bottom)]
    }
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
            apart: false,
        }
    }
}

/// A body dressed: the skin that is seen of it, what it wears, its joints, and how high its head's frame is over the ground.
#[derive(Clone)]
pub struct Dressed {
    /// Where it becomes its head (see `body::seam`).
    pub line: body::Line,
    pub skin: (Mesh, Vec<Follows>, Maps),
    pub worn: Vec<Worn>,
    pub joints: Vec<Vec3>,
    pub lift: f32,
    /// What its flesh does when it moves, on a few points of it; and what each of those follows.
    pub live: Live,
    /// Where its points go when it draws the muscles of its arms tight.
    pub tense: crate::live::Way,
    pub bears: Vec<Follows>,
    /// Which of those points each point of its skin goes with (`live::link`).
    pub links: Vec<[u16; 4]>,
    /// The hair that grows on it, where nothing is worn.
    pub down: Vec<crate::down::Down>,
    /// How far inside the edge of what is worn close each point of its skin is (under 0: outside it), and all the triangles of that skin, those that are hidden too.
    pub close: (Vec<f32>, Vec<[u32; 3]>),
}

/// What trousers and shoes do to one another where they meet: laces are tucked in, or left where nothing falls on them; and a hem lies over what is left, a tongue, an edge.
fn tucked(shoes: &mut Shoes, over: &mut Garment) {
    let cloth = &mut over.cloth;
    // Each lace whole: one that something falls on is not seen, or half of it would come out.
    let mut of: Vec<u32> = (0..shoes.places.len() as u32).collect();
    fn root(of: &mut [u32], mut i: u32) -> u32 {
        while of[i as usize] != i {
            of[i as usize] = of[of[i as usize] as usize];
            i = of[i as usize];
        }
        i
    }
    for t in &shoes.triangles {
        let a = root(&mut of, t[0]);
        for i in &t[1..] {
            let b = root(&mut of, *i);
            of[b as usize] = a;
        }
    }
    let is_lace: Vec<bool> = shoes.parts.iter().map(|p| *p == shoe::Part::Lace).collect();
    let touched = each(shoes.places.len(), |i| {
        is_lace[i]
            && cloth
                .places
                .iter()
                .any(|q| q.distance_squared(shoes.places[i]) < 0.014 * 0.014)
    });
    let mut tucks: HashMap<u32, bool> = HashMap::new();
    for i in 0..shoes.places.len() {
        if is_lace[i] {
            *tucks.entry(root(&mut of, i as u32)).or_default() |= touched[i];
        }
    }
    let roots: Vec<u32> = (0..shoes.places.len() as u32)
        .map(|i| root(&mut of, i))
        .collect();
    shoes
        .triangles
        .retain(|t| !(is_lace[t[0] as usize] && tucks[&roots[t[0] as usize]]));
    // What is left of them is under the cloth, by three millimetres.
    let mut left = vec![false; shoes.places.len()];
    for i in shoes.triangles.iter().flatten() {
        left[*i as usize] = true;
    }
    let below: Vec<Vec3> = shoes
        .places
        .iter()
        .zip(&left)
        .filter(|(_, l)| **l)
        .map(|(p, _)| *p)
        .collect();
    let high = below.iter().map(|p| p.y).fold(f32::MIN, f32::max) + 0.03;
    clear(&mut cloth.places, &cloth.triangles, &below, 0.003, |p| {
        p.y < high
    });
}

/// A cloth goes out until it is that far (`least`) over these points, as one: where one of its threads is pushed, those beside it go too, and the same way.
fn clear(
    cloth: &mut [Vec3],
    triangles: &[[u32; 3]],
    below: &[Vec3],
    least: f32,
    who: impl Fn(Vec3) -> bool + Sync,
) {
    let cell = |p: Vec3| (p / 0.03).floor().as_ivec3();
    let mut at: HashMap<glam::IVec3, Vec<Vec3>> = HashMap::new();
    for q in below {
        at.entry(cell(*q)).or_default().push(*q);
    }
    let mut around: Vec<Vec<u32>> = vec![Vec::new(); cloth.len()];
    for t in triangles {
        for k in 0..3 {
            around[t[k] as usize].extend([t[(k + 1) % 3], t[(k + 2) % 3]]);
        }
    }
    let mut way = body::normals(cloth, triangles);
    for _ in 0..4 {
        way = each(way.len(), |i| {
            around[i]
                .iter()
                .map(|j| way[*j as usize])
                .fold(way[i], |a, b| a + b)
                .normalize_or(way[i])
        });
    }
    let need = each(cloth.len(), |i| {
        let (p, n) = (cloth[i], way[i]);
        if !who(p) {
            return 0.0;
        }
        let c = cell(p);
        let mut most = 0.0f32;
        for k in 0..27 {
            let near = c + glam::IVec3::new(k % 3 - 1, k / 3 % 3 - 1, k / 9 - 1);
            for q in at.get(&near).into_iter().flatten() {
                let d = *q - p;
                let high = d.dot(n);
                if high < 0.022 && d.length_squared() - high * high < 0.010 * 0.010 {
                    most = most.max(high + least);
                }
            }
        }
        most
    });
    let mut push = need.clone();
    for _ in 0..5 {
        push = each(push.len(), |i| {
            let sum: f32 = around[i].iter().map(|j| push[*j as usize]).sum();
            ((push[i] + sum) / (1.0 + around[i].len() as f32)).max(need[i])
        });
    }
    for ((p, n), x) in cloth.iter_mut().zip(&way).zip(&push) {
        *p += *n * *x;
    }
}

/// A cloth that falls does not know that it meets itself: under an arm, behind a knee, a fold can go through the one beside it, and show its lining. There it is drawn smooth, until
/// what is before each of its points is out of it, and what is behind, in it.
fn unfolded(c: &mut Garment) {
    let many = c.cloth.places.len();
    let mut around: Vec<Vec<u32>> = vec![Vec::new(); many];
    for t in &c.cloth.triangles {
        for k in 0..3 {
            around[t[k] as usize].extend([t[(k + 1) % 3], t[(k + 2) % 3]]);
        }
    }
    let mut ends = vec![false; many];
    for i in c.free.iter().flatten() {
        ends[*i as usize] = true;
    }
    for _ in 0..12 {
        let within = Within::new(c);
        let p = &c.cloth.places;
        let wrong = each(c.cloth.triangles.len(), |k| {
            let [a, b, d] = c.cloth.triangles[k].map(|i| p[i as usize]);
            let (m, n) = ((a + b + d) / 3.0, (b - a).cross(d - a).normalize_or_zero());
            within.has(m + n * 0.001) || !within.has(m - n * 0.001)
        });
        // (By an end, there is an opening, and what closes it is not the cloth.)
        let mut turns = vec![false; many];
        for (t, w) in c.cloth.triangles.iter().zip(wrong) {
            if w && !t.iter().any(|i| ends[*i as usize]) {
                for i in t {
                    turns[*i as usize] = true;
                }
            }
        }
        if !turns.iter().any(|t| *t) {
            break;
        }
        for _ in 0..2 {
            let was = turns.clone();
            for (t, a) in turns.iter_mut().zip(&around) {
                *t |= a.iter().any(|j| was[*j as usize]);
            }
        }
        for _ in 0..6 {
            let was = c.cloth.places.clone();
            for (i, a) in around.iter().enumerate() {
                if turns[i] && !ends[i] && !a.is_empty() {
                    let m = a.iter().map(|j| was[*j as usize]).sum::<Vec3>() / a.len() as f32;
                    c.cloth.places[i] = was[i].lerp(m, 0.7);
                }
            }
        }
    }
}

/// A shoe goes out where it is in the ankle it is on, as one: its lining, its padding and its leather, the less the further from there.
fn yields(shoe: &mut Mesh, skin: &Mesh, on: &Tree, ground: f32) {
    let near: Vec<usize> = (0..skin.places.len())
        .filter(|i| skin.places[*i].y < ground + 0.24 && skin.places[*i].y > ground + 0.03)
        .collect();
    let faces = |p: Vec3| -> Option<Vec3> {
        near.iter()
            .map(|i| (skin.places[*i].distance_squared(p), *i))
            .min_by(|a, b| a.0.total_cmp(&b.0))
            .filter(|(d, _)| *d < 0.02 * 0.02)
            .map(|(_, i)| skin.normals[i])
    };
    // How far in it each point is, and which way is out.
    let need = each(shoe.places.len(), |i| {
        let p = shoe.places[i];
        if p.y < ground + 0.04 {
            return (Vec3::ZERO, 0.0);
        }
        let Some(n) = faces(p) else {
            return (Vec3::ZERO, 0.0);
        };
        let lacks = on
            .hit(p - n * 0.002, n, 0.016)
            .map_or(0.0, |t| (t - 0.002 + 0.0012).max(0.0));
        (n, lacks)
    });
    let inside: Vec<(Vec3, f32)> = need
        .iter()
        .zip(&shoe.places)
        .filter(|(n, _)| n.1 > 0.0)
        .map(|((_, d), p)| (*p, *d))
        .collect();
    let to = each(shoe.places.len(), |i| {
        let p = shoe.places[i];
        let most = inside
            .iter()
            .map(|(q, d)| d * (-q.distance_squared(p) / (0.014 * 0.014)).exp())
            .fold(0.0f32, f32::max);
        if most < 1e-5 {
            return p;
        }
        let n = if need[i].0 == Vec3::ZERO {
            shoe.normals[i]
        } else {
            need[i].0
        };
        p + n * most
    });
    shoe.places.copy_from_slice(&to);
}

/// The inside of a garment, its openings closed.
struct Within {
    /// What one meets that faces one, and what turns its back, for each of these ways.
    ways: Vec<(Vec3, Tree, Tree)>,
}
impl Within {
    fn new(c: &Garment) -> Self {
        let (p, t) = c.closed(1.0, None);
        let all = triangles(&p, &t);
        // (Seven ways, none along an axis: a seam, or a fold that goes through itself, misleads one or two of them.)
        let ways = (0..7)
            .map(|k| {
                let y = 1.0 - (k as f32 + 0.5) / 3.5;
                let a = k as f32 * 2.399_963 + 0.37;
                let r = (1.0 - y * y).sqrt();
                let way = Vec3::new(r * a.cos(), y, r * a.sin());
                let (back, face): (Vec<_>, Vec<_>) = all
                    .iter()
                    .copied()
                    .partition(|[a, b, c]| (*b - *a).cross(*c - *a).dot(way) > 0.0);
                (way, Tree::new(face), Tree::new(back))
            })
            .collect();
        Self { ways }
    }
    /// Whether a point is in it: whichever way one leaves, one meets the back of the cloth first.
    fn has(&self, p: Vec3) -> bool {
        let mut votes = 0;
        for (way, face, back) in &self.ways {
            if let Some(d) = back.hit(p, *way, 3.0)
                && face.hit(p, *way, d).is_none()
            {
                votes += 1;
            }
        }
        2 * votes > self.ways.len()
    }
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
/// What hides the sky from a point of a body that moves: only what stays by it. A hand hangs beside a thigh, an arm along a chest, in the one pose that a file is made in; what they
/// hide of the light there is for an engine to find, each image. So a trunk sees itself and the legs that leave it; an arm sees itself; a leg, itself and the trunk.
struct Apart([Tree; 5]);
impl Apart {
    /// How much a point is of the trunk, of each arm, of each leg.
    fn of(f: &Follows) -> [f32; 5] {
        let mut w = [0.0; 5];
        for (j, much) in f.iter() {
            let n = crate::frame::JOINTS[crate::frame::limb(j)].0;
            let right = usize::from(n.starts_with("r_"));
            w[match n.get(2..) {
                Some("upleg" | "lowleg" | "foot" | "ball") => 3 + right,
                Some("clavicle") => 0,
                Some(_) if n.starts_with("l_") || n.starts_with("r_") => 1 + right,
                _ => 0,
            }] += much;
        }
        w
    }
    /// (Each triangle with the limb it is on.)
    fn new(all: impl Iterator<Item = (usize, [Vec3; 3])>) -> Self {
        let mut of: [Vec<[Vec3; 3]>; 5] = Default::default();
        for (limb, t) in all {
            of[limb].push(t);
            match limb {
                0 => {
                    of[3].push(t);
                    of[4].push(t);
                }
                3 | 4 => of[0].push(t),
                _ => {}
            }
        }
        Self(of.map(Tree::new))
    }
    fn most(w: [f32; 5]) -> usize {
        (0..5).max_by(|a, b| w[*a].total_cmp(&w[*b])).unwrap_or(0)
    }
    /// The limb of each of these triangles: the one that most of its corners are on.
    fn limbs(t: &[[u32; 3]], follows: &[Follows]) -> Vec<usize> {
        let of: Vec<[f32; 5]> = follows.iter().map(Self::of).collect();
        t.iter()
            .map(|t| {
                Self::most(std::array::from_fn(|k| {
                    t.iter().map(|i| of[*i as usize][k]).sum()
                }))
            })
            .collect()
    }
    fn sky(&self, f: &Follows, p: Vec3, n: Vec3, rays: usize, reach: f32, turn: f32) -> f32 {
        let w = Self::of(f);
        let (mut sum, mut all) = (0.0, 0.0);
        for (tree, w) in self.0.iter().zip(w) {
            if w > 0.03 {
                sum += w * sky(tree, p, n, rays, reach, turn).0;
                all += w;
            }
        }
        sum / all.max(1e-6)
    }
}
fn triangles(p: &[Vec3], t: &[[u32; 3]]) -> Vec<[Vec3; 3]> {
    t.iter().map(|t| t.map(|i| p[i as usize])).collect()
}

/// The normals of these points, those that are the same place of the skin (`key`) counted as one: a picture is cut there, not the skin.
pub(crate) fn welded(p: &[Vec3], key: &[Vec3], indices: &[u32]) -> Vec<Vec3> {
    let one = close::weld(key);
    let mut n = vec![Vec3::ZERO; p.len()];
    for t in indices.as_chunks::<3>().0.iter() {
        let [a, b, c] = [t[0], t[1], t[2]].map(|i| p[i as usize]);
        let f = (b - a).cross(c - a);
        for i in t {
            n[one[*i as usize] as usize] += f;
        }
    }
    one.iter()
        .map(|k| n[*k as usize].normalize_or(Vec3::Y))
        .collect()
}

/// Cuts each side whose two ends are `near` in two, on the curve that its normals tell (`from`: the points of the body that each is between, and its part of each); a side is cut the same way for the two triangles that share it, and nothing opens.
fn finer(
    m: &mut Mesh,
    follows: &mut Vec<Follows>,
    mean: &mut Vec<Vec3>,
    neck: &mut Vec<f32>,
    from: &mut Vec<Vec<(usize, f32)>>,
    near: impl Fn(Vec3) -> bool,
) {
    let cut: Vec<bool> = mean.iter().map(|q| near(*q)).collect();
    let looks = welded(mean, mean, &m.indices);

    let mut halves: HashMap<(u32, u32), u32> = HashMap::new();
    let mut out = Vec::with_capacity(m.indices.len() * 2);
    for t in std::mem::take(&mut m.indices).as_chunks::<3>().0.iter() {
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
                neck.push((neck[i] + neck[j]) * 0.5);
                let (p, q, n, o) = (mean[i], mean[j], looks[i], looks[j]);
                let middle = (p + q) * 0.5;
                mean.push(middle + (n * (p - middle).dot(n) + o * (q - middle).dot(o)) * 0.25);
                follows.push(Follows::between([(&follows[i], 0.5), (&follows[j], 0.5)]));
                let mut of: Vec<(usize, f32)> = from[i].iter().map(|x| (x.0, 0.5 * x.1)).collect();
                for (k, w) in &from[j] {
                    match of.iter_mut().find(|x| x.0 == *k) {
                        Some(x) => x.1 += 0.5 * w,
                        None => of.push((*k, 0.5 * w)),
                    }
                }
                from.push(of);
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
        .filter(|t| body::over(skin.0, *t, &s.line))
        .collect();
    let head = (skin.0, &head[..]);
    let (_, last) = SHOES[wears.shoes.0];
    let mut shoes = shoe::shoes(s, last);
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
    let barefoot = SHOES[wears.shoes.0].0 == "none";
    let mut bottom = (!matches!(name, "briefs" | "leggings" | "cycling shorts"))
        .then(|| cut::trousers(&m, how, s.ground, stuff(below)))
        .flatten()
        .map(|t| cut::wear(t, s, &shoes, &[]));
    if let Some(b) = bottom.as_mut() {
        unfolded(b);
        if !barefoot {
            tucked(&mut shoes, b);
        }
    }
    let (_, how, above) = TOPS[wears.top.0];
    // (A woman's is cut nearer to her waist.)
    let how = Top {
        ease: how.ease - 0.025 * lisse(0.3, -0.5, g.sex),
        ..how
    };
    let mut top = (!matches!(TOPS[wears.top.0].0, "none" | "sports top" | "tank top"))
        .then(|| cut::top(&m, how, stuff(above)))
        .flatten()
        .map(|t| {
            cut::wear(
                t,
                s,
                &shoes,
                &bottom.as_ref().into_iter().collect::<Vec<_>>(),
            )
        });
    if let Some(t) = top.as_mut() {
        unfolded(t);
    }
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
    let shod_in = if barefoot {
        Vec::new()
    } else {
        triangles(&shoes.places, &shoes.triangles)
    };
    // (In its shoe, a foot is hidden by it.)
    let mut gone = hidden(&Tree::new(shod_in.clone()), &s.places, &s.normals, 0.12);
    let openings: Vec<Vec3> = garments
        .iter()
        .flat_map(|(c, _, _)| c.free.iter().flatten().map(|i| c.cloth.places[*i as usize]))
        .collect();
    // What is in a garment, further from its ends than one sees into it, is not drawn: nothing of it can come out, whatever moves. (An arm is in its sleeve; a hand that hangs beside
    // a hip is in nothing.) What is near an end shows as soon as one moves, the more so the looser it is there: it is drawn, and goes under the cloth further down.
    for (c, _, _) in &garments {
        // (One sees an arm in the end of its sleeve, and a trunk in a collar and over a hem: not a flank in the sleeve that hangs beside it.)
        let ends: [Vec<Vec3>; 2] = [false, true].map(|sleeve| {
            c.free
                .iter()
                .filter(|l| {
                    let x: f32 = l.iter().map(|i| c.cloth.places[*i as usize].x).sum();
                    c.name != "top" || (x.abs() / l.len().max(1) as f32 > 0.12) == sleeve
                })
                .flatten()
                .map(|i| c.cloth.places[*i as usize])
                .collect()
        });
        let within = Within::new(c);
        let deep = each(s.places.len(), |i| {
            let p = s.places[i];
            // (What the cloth lies on comes out of it here and there, by a hair: it is asked six millimetres under itself.)
            if gone[i] || !within.has(p - s.normals[i] * 0.006) {
                return false;
            }
            let near = |v: &[Vec3]| {
                v.iter()
                    .map(|q| q.distance_squared(p))
                    .fold(f32::MAX, f32::min)
                    .sqrt()
            };
            let of = Apart::of(&s.follows[i]);
            let arm = of[1] + of[2];
            // (A wide sleeve shows more of its arm.)
            let (end, most) = if arm > 0.6 { (1, 0.075) } else { (0, 0.038) };
            near(&ends[end]) > 0.032 + near(&c.cloth.places).min(most)
        });
        for (g, d) in gone.iter_mut().zip(deep) {
            *g |= d;
        }
    }
    let shown: Vec<usize> = (0..s.triangles.len())
        .filter(|k| {
            let t = s.triangles[*k];
            body::under(s, t)
                && !t.iter().all(|i| gone[*i as usize])
                && (barefoot || !t.iter().all(|i| s.places[*i as usize].y < s.ground + 0.045))
        })
        .collect();
    // (A patch that is on its own, seen through the gap of a sleeve from one place in the world, would only come through the cloth when an arm moves.)
    let shown = {
        let mut of: Vec<u32> = (0..s.places.len() as u32).collect();
        fn root(of: &mut [u32], mut i: u32) -> u32 {
            while of[i as usize] != i {
                of[i as usize] = of[of[i as usize] as usize];
                i = of[i as usize];
            }
            i
        }
        for k in &shown {
            let t = s.triangles[*k].map(|i| root(&mut of, i));
            of[t[1] as usize] = t[0];
            let c = root(&mut of, t[2]);
            of[c as usize] = root(&mut of, t[0]);
        }
        let mut many: HashMap<u32, usize> = HashMap::new();
        let whose: Vec<u32> = shown
            .iter()
            .map(|k| root(&mut of, s.triangles[*k][0]))
            .collect();
        for w in &whose {
            *many.entry(*w).or_default() += 1;
        }
        shown
            .into_iter()
            .zip(whose)
            .filter(|(k, w)| {
                many[w] > 160 || s.triangles[*k].iter().any(|i| s.neck[*i as usize] > 0.3)
            })
            .map(|(k, _)| k)
            .collect::<Vec<usize>>()
    };
    // (A cloth is on the limb that is under it.)
    let under = |t: &[[Vec3; 3]]| -> Vec<(usize, [Vec3; 3])> {
        let middle: Vec<Vec3> = t.iter().map(|[a, b, c]| (*a + *b + *c) / 3.0).collect();
        let near = crate::flesh::links(
            &s.places,
            &s.triangles,
            &s.follows,
            (&middle, &vec![Follows::default(); t.len()]),
            0.10,
        );
        near.iter()
            .zip(t)
            .map(|(l, t)| {
                let limb = if l[0] == crate::live::NONE {
                    0
                } else {
                    Apart::most(Apart::of(&s.follows[l[0] as usize]))
                };
                (limb, *t)
            })
            .collect()
    };
    let others: Vec<(usize, [Vec3; 3])> = cloths
        .iter()
        .flat_map(|c| under(c))
        .chain(under(&shod_in))
        .collect();
    let bones_of = Apart::limbs(&s.triangles, &s.follows);
    let all = Apart::new(
        others
            .iter()
            .copied()
            .chain(shown.iter().map(|k| {
                let t = s.triangles[*k].map(|i| s.places[i as usize]);
                (bones_of[*k], t)
            }))
            .chain(triangles(head.0, head.1).into_iter().map(|t| (0, t))),
    );
    let reach = 0.16;

    let mut worn: Vec<Worn> = Vec::new();
    for (k, (c, weave, colour)) in garments.iter().enumerate() {
        let fabric::Finished {
            mut mesh,
            follows,
            sewn,
            own,
            render,
        } = fabric::finish_retained(
            c,
            s,
            &m,
            // (A shirt that falls over trousers goes with them.)
            worn.last()
                .filter(|_| c.name == "top")
                .map(|w| (&w.mesh.places[..], &w.follows[..])),
        );
        let native_cloth = crate::cloth_state::Record::from_garment(c, render);
        let own = mesh.indices[..own].to_vec();
        // (A hem that lies on a shoe goes with it.)
        let mut follows = follows;
        if c.name != "top" && !barefoot {
            let on = each(mesh.places.len(), |i| {
                shoes
                    .places
                    .iter()
                    .enumerate()
                    .map(|(k, q)| (q.distance_squared(mesh.places[i]), k))
                    .min_by(|a, b| a.0.total_cmp(&b.0))
                    .filter(|(d, _)| *d < 0.014 * 0.014)
                    .map(|(d, k)| (0.85 * lisse(0.014, 0.004, d.sqrt()), k))
            });
            for (f, o) in follows.iter_mut().zip(on) {
                if let Some((much, k)) = o {
                    *f = Follows::between([(&*f, 1.0 - much), (&shoes.follows[k], much)]);
                }
            }
        }
        // (Under a shirt, the top of trousers is not drawn.)
        if k + 1 < garments.len() {
            let over = Tree::new(cloths[k + 1..].iter().flatten().copied().collect());
            let gone = hidden(&over, &mesh.places, &mesh.normals, 0.10);
            let ends: Vec<Vec3> = garments[k + 1..]
                .iter()
                .flat_map(|(c, _, _)| c.free.iter().flatten().map(|i| c.cloth.places[*i as usize]))
                .collect();
            let far: Vec<f32> = each(mesh.places.len(), |i| {
                ends.iter()
                    .map(|e| e.distance_squared(mesh.places[i]))
                    .fold(f32::MAX, f32::min)
                    .sqrt()
            });
            let near: Vec<bool> = gone
                .iter()
                .zip(&far)
                .map(|(g, d)| *g && *d < 0.06)
                .collect();
            // (And what is left of it under a hem goes in, the deeper the further up: a thigh that swings would bring it out.)
            for i in 0..mesh.places.len() {
                if near[i] {
                    let n = mesh.normals[i];
                    mesh.places[i] -= n * (0.012 * lisse(0.003, 0.030, far[i]));
                }
            }
            mesh.indices = mesh
                .indices
                .as_chunks::<3>()
                .0
                .iter()
                .filter(|t| !t.iter().all(|i| gone[*i as usize] && !near[*i as usize]))
                .flatten()
                .copied()
                .collect();
        }
        let seen = each(mesh.places.len(), |i| {
            let (p, n) = (mesh.places[i], mesh.normals[i]);
            all.sky(&follows[i], p, n, 72, reach, i as f32 * 1.7)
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
            under: sewn.iter().map(|s| s.under).collect(),
            links: Vec::new(),
            holds: Vec::new(),
            weave: *weave,
            native_cloth,
            fitted_cloth: None,
        });
    }
    if !barefoot {
        worn.push(shod(&shoes, wears, &all, reach));
    }

    // The skin that is left to see.
    let (mut mesh, mut who, mut ranks) = (Mesh::default(), Vec::new(), HashMap::new());
    // (A body has a point every centimetre and a half: a breast is laid once it has more of them, or the fold under it would be a row of steps.)
    let flat = s.breasts.as_ref().map(|(_, by)| {
        let p: Vec<Vec3> = s.bare.0.iter().zip(by).map(|(q, d)| *q - *d).collect();
        let n = body::normals(&p, &s.triangles);
        (p, n)
    });
    let bare = flat.as_ref().unwrap_or(&s.bare);
    for k in &shown {
        for c in 0..3 {
            let (i, u) = (s.triangles[*k][c], s.on[*k][c]);
            let r = *ranks.entry((i, u)).or_insert_with(|| {
                mesh.places.push(bare.0[i as usize]);
                mesh.normals.push(bare.1[i as usize]);
                mesh.uv.push(s.uv[u as usize]);
                who.push(i as usize);
                who.len() as u32 - 1
            });
            mesh.indices.push(r);
        }
    }
    let mut follows: Vec<Follows> = who.iter().map(|i| s.follows[*i]).collect();
    // (A body has a point every centimetre and a half: too few for a muscle, or for a collarbone. Hands have enough of them; toes need more.)
    let mut mean: Vec<Vec3> = who.iter().map(|i| s.mean[*i]).collect();
    let mut neck: Vec<f32> = who.iter().map(|i| s.neck[*i]).collect();
    let mut from: Vec<Vec<(usize, f32)>> = who.iter().map(|i| vec![(*i, 1.0)]).collect();
    for turn in 0..if barefoot { 3 } else { 2 } {
        let near = |q: Vec3| {
            if turn < 2 {
                q.x.abs() < 0.53
            } else {
                feet::fore(q)
            }
        };
        finer(
            &mut mesh,
            &mut follows,
            &mut mean,
            &mut neck,
            &mut from,
            near,
        );
    }
    // (Each is in a triangle of the body: it goes with its three points.)
    let links: Vec<[u16; 4]> = from
        .iter()
        .map(|of| {
            let of = |k: usize| of.get(k).copied().unwrap_or((of[0].0, 0.0));
            let [a, b, c] = [of(0), of(1), of(2)];
            crate::live::link([a.0, b.0, c.0].map(|i| i as u16), [a.1, b.1])
        })
        .collect();
    let one = close::weld(&mean);
    let mut around: Vec<Vec<u32>> = vec![Vec::new(); mean.len()];
    for t in mesh.indices.as_chunks::<3>().0.iter() {
        let t = [t[0], t[1], t[2]].map(|i| one[i as usize]);
        for k in 0..3 {
            around[t[k] as usize].extend([t[(k + 1) % 3], t[(k + 2) % 3]]);
        }
    }
    for a in &mut around {
        a.sort_unstable();
        a.dedup();
    }
    let looks = welded(&mean, &mean, &mesh.indices);
    let covered = Covered::of(g);
    let mut high = covered.over(&mean, &looks);
    // (Skin is a sheet that is drawn over all this, and the fat under it is soft: it keeps nothing narrower than they are thick.)
    for _ in 0..covered.softens() {
        high = each(high.len(), |i| {
            let a = &around[one[i] as usize];
            if a.is_empty() || feet::fore(mean[i]) {
                return high[i];
            }
            let m = a.iter().map(|j| high[*j as usize]).sum::<f32>() / a.len() as f32;
            (high[i] + m) * 0.5
        });
    }
    if let Some((on, _)) = &s.breasts {
        for i in 0..mean.len() {
            let (by, much) = on.on(mesh.places[i], mean[i], &follows[i]);
            mesh.places[i] += by;
            // (What is under it does not show through it.)
            high[i] *= 1.0 - 0.9 * lisse(0.0, 0.5, much);
        }
        let round = welded(&mesh.places, &mean, &mesh.indices);
        for (n, r) in mesh.normals.iter_mut().zip(round) {
            *n = r.normalize_or(*n);
        }
    }
    // (What its muscles raise is told on the body: here is only what is finer than its triangles are. A muscle that stands a centimetre over the crease of an armpit goes out where the arm
    // does, not where each point of that crease looks.)
    let relief: Vec<Vec3> = s
        .bare
        .1
        .iter()
        .zip(&s.raised)
        .map(|(n, h)| *n * *h)
        .collect();
    for (i, q) in mesh.places.iter_mut().enumerate() {
        let own = (high[i] + covered.marks(mean[i], looks[i])) * body::faded(neck[i]);
        let (told, by) = crate::live::three(links[i]).map_or((0.0, Vec3::ZERO), |of| {
            of.iter().fold((0.0, Vec3::ZERO), |(h, v), (k, w)| {
                (h + s.raised[*k] * w, v + relief[*k] * *w)
            })
        });
        *q += by + mesh.normals[i] * (own - told);
    }
    if barefoot {
        let grown = feet::grown(&mean, &around);
        for i in 0..mean.len() {
            let d = grown[one[i] as usize];
            mesh.places[i] += d * s.size();
            mean[i] += d;
        }
    }
    // (It looks as the skin it goes on with does; only then does its end go under it.)
    let near = body::around_neck(skin.0, skin.1);
    body::joined(&mut mesh.places, skin.0, &near, 0.0, &s.line);
    let round = welded(&mesh.places, &mean, &mesh.indices);
    let seen = mesh.places.clone();
    body::joined(&mut mesh.places, skin.0, &near, body::DEEP, &s.line);
    // (What is worn lies on the one that is seen there.)
    let under: Vec<Vec3> = seen
        .iter()
        .zip(&mesh.places)
        .map(|(a, b)| *a - *b)
        .collect();
    for (i, n) in mesh.normals.iter_mut().enumerate() {
        *n = round[i].normalize_or(*n);
    }
    let bones = Bones::of(g, &s.places);
    let Mesh {
        places, normals, ..
    } = &mut mesh;
    bones.under(places, normals);
    // (Where skin is closed on itself — under an arm that hangs — its triangles look anywhere, and what is told over them would be a rag once it opens: there it is as round over them as
    // it is with its arms out, and turned as its bones have.)
    let (folds, turned) = (s.folds(), s.turned_skin());
    for (i, l) in links.iter().enumerate() {
        let Some(of) = crate::live::three(*l) else {
            continue;
        };
        let shut: f32 = of.iter().map(|(k, w)| folds[*k].0 * w).sum();
        if shut > 0.001 {
            let at: Vec3 = of.iter().map(|(k, w)| s.places[*k] * *w).sum();
            let n: Vec3 = of.iter().map(|(k, w)| folds[*k].1 * *w).sum();
            let flat: Vec3 = of.iter().map(|(k, w)| s.mean[*k] * *w).sum();
            let first = turned[of[0].0];
            let turn = of.iter().fold(Quat::from_array([0.0; 4]), |q, (k, w)| {
                let t = turned[*k];
                q + (if first.dot(t) < 0.0 { -t } else { t }) * *w
            });
            let over = turn.normalize() * (mean[i] - flat) * s.size();
            places[i] = places[i].lerp(at + over, shut);
            normals[i] = normals[i].lerp(n, shut).normalize_or(normals[i]);
        }
    }
    // What each of its points sees, and how deep its flesh is.
    let fine: Vec<[u32; 3]> = mesh
        .indices
        .as_chunks::<3>()
        .0
        .iter()
        .map(|t| [t[0], t[1], t[2]])
        .collect();
    let own = Tree::new(triangles(&mesh.places, &fine));
    // (Between an arm and the ribs that it lies on no one sees it, and one does once the arm is up: there it looks as its flesh does, which is what turns it then. An edge that is only
    // there as it hangs would stay with it.)
    let looks_so = Live {
        places: s.places.iter().map(|q| q.to_array()).collect(),
        triangles: s.triangles.clone(),
        folds: folds
            .iter()
            .enumerate()
            .filter(|(_, f)| f.0 > 0.001)
            .map(|(i, f)| (i as u32, f.1.to_array()))
            .collect(),
        ..Live::default()
    }
    .looks();
    let arms = ["l_uparm", "r_uparm"].map(|n| crate::frame::Frame::shipped().joints[joint(n)]);
    let looks_so: Vec<Option<Vec3>> = links
        .iter()
        .zip(&mean)
        .map(|(l, q)| {
            let of = crate::live::three(*l)?;
            let n: Vec3 = of.iter().map(|(k, w)| Vec3::from(looks_so[*k]) * *w).sum();
            arms.iter()
                .any(|a| a.distance(*q) < 0.33)
                .then(|| n.normalize_or_zero())
        })
        .collect();
    let mut within: Vec<f32> = each(mesh.places.len(), |i| {
        looks_so[i].map_or(0.0, |n| {
            own.hit(mesh.places[i] + n * 0.001, n, 0.05)
                .map_or(0.0, |t| lisse(0.05, 0.02, t))
        })
    });
    for _ in 0..6 {
        within = each(within.len(), |i| {
            let a = &around[one[i] as usize];
            let m = a.iter().map(|j| within[*j as usize]).sum::<f32>() / a.len().max(1) as f32;
            0.5 * (within[one[i] as usize] + m)
        });
    }
    for ((n, is), much) in mesh.normals.iter_mut().zip(&looks_so).zip(&within) {
        if let Some(is) = is {
            *n = n.lerp(*is, *much).normalize_or(*n);
        }
    }
    let skin_of = Apart::limbs(&fine, &follows);
    let bare = || {
        others
            .iter()
            .copied()
            .chain(skin_of.iter().copied().zip(triangles(&mesh.places, &fine)))
    };
    let but_head = Apart::new(bare());
    let all = Apart::new(bare().chain(triangles(head.0, head.1).into_iter().map(|t| (0, t))));
    let light: Vec<Vec2> = each(mesh.places.len(), |i| {
        if one[i] as usize != i {
            return Vec2::ZERO;
        }
        let (p, n) = (mesh.places[i], mesh.normals[i]);
        let over = if neck[i] > 0.0 { &but_head } else { &all };
        Vec2::new(
            over.sky(&follows[i], p + n * 0.000_3, n, 64, reach, i as f32 * 1.7),
            flesh(&own, p, n, 0.02) / 0.02,
        )
    });
    let (seen, deep): (Vec<f32>, Vec<f32>) = one
        .iter()
        .map(|k| (light[*k as usize].x, light[*k as usize].y))
        .unzip();
    let looks = welded(&mean, &mean, &mesh.indices);
    let maps = limbs::paint(
        g,
        &limbs::Skin {
            places: &mesh.places,
            mean: &mean,
            looks: &looks,
            triangles: &fine,
            uv: &mesh.uv,
        },
        &seen,
        &deep,
        sides[0],
    );
    // What is worn close, and what it hides.
    let man = g.sex > 0.0;
    let bottom = match BOTTOMS[wears.bottom.0].0 {
        "briefs" => Some(close::Piece::Briefs { man }),
        "leggings" => Some(close::Piece::Leggings),
        "cycling shorts" => Some(close::Piece::Cyclers),
        _ => None,
    };
    let top = match TOPS[wears.top.0].0 {
        "sports top" => Some(close::Piece::Top {
            under: s
                .breasts
                .as_ref()
                .map_or(1.198, |(on, _)| (on.low - 0.026).min(1.198)),
        }),
        "tank top" => Some(close::Piece::Tank),
        _ => None,
    };
    let mut close: (Vec<f32>, Vec<[u32; 3]>) = (
        vec![f32::MIN; mean.len()],
        mesh.indices
            .as_chunks::<3>()
            .0
            .iter()
            .map(|t| [t[0], t[1], t[2]])
            .collect(),
    );
    let falls = Tree::new(cloths.iter().flatten().copied().collect());
    let mut hides = vec![false; mesh.indices.len() / 3];
    let mut flesh = mesh.clone();
    for (q, d) in flesh.places.iter_mut().zip(&under) {
        *q += *d;
    }
    for (piece, colour, over) in [(bottom, wears.bottom.1, None), (top, wears.top.1, bottom)] {
        let Some(piece) = piece else { continue };
        let mut put = close::put(
            piece,
            colour,
            &close::On {
                skin: &flesh,
                follows: &follows,
                mean: &mean,
                fat: covered.fat,
                over,
                side: sides[1],
                seed: (g.seed as u32).wrapping_mul(131) & 0xffff,
            },
            |f, p, n, i| all.sky(f, p, n, 48, reach, i as f32 * 1.7),
        );
        for (h, x) in hides.iter_mut().zip(put.hides) {
            *h |= x;
        }
        for (h, x) in close.0.iter_mut().zip(put.far) {
            *h = h.max(x);
        }
        // (What of it goes into trousers goes in deeper the further down, and what no one sees there is not drawn: a thigh that swings would bring it out.)
        let mut mesh = put.mesh;
        if !openings.is_empty() {
            let gone = hidden(&falls, &mesh.places, &mesh.normals, 0.08);
            let far: Vec<f32> = each(mesh.places.len(), |i| {
                openings
                    .iter()
                    .map(|e| e.distance_squared(mesh.places[i]))
                    .fold(f32::MAX, f32::min)
                    .sqrt()
            });
            for i in (0..mesh.places.len()).filter(|i| gone[*i]) {
                let n = mesh.normals[i];
                mesh.places[i] -= n * (0.0015 + 0.009 * lisse(0.002, 0.025, far[i]));
            }
            // (And at the belt, both go together.)
            if let Some(b) = worn.first().filter(|w| w.name == BOTTOMS[wears.bottom.0].0) {
                let with = each(mesh.places.len(), |i| {
                    let much = lisse(0.055, 0.012, far[i]);
                    (much > 0.0).then(|| {
                        b.mesh
                            .places
                            .iter()
                            .enumerate()
                            .map(|(k, q)| (q.distance_squared(mesh.places[i]), k))
                            .min_by(|a, b| a.0.total_cmp(&b.0))
                            .filter(|(d, _)| *d < 0.05 * 0.05)
                            .map(|(_, k)| (much, k))
                    })?
                });
                for (f, w) in put.follows.iter_mut().zip(with) {
                    if let Some((much, k)) = w {
                        *f = Follows::between([(&*f, 1.0 - much), (&b.follows[k], much)]);
                    }
                }
            }
            mesh.indices = mesh
                .indices
                .as_chunks::<3>()
                .0
                .iter()
                .filter(|t| {
                    !t.iter()
                        .all(|i| gone[*i as usize] && far[*i as usize] > 0.035)
                })
                .flatten()
                .copied()
                .collect();
        }
        worn.push(Worn {
            name: piece.name(),
            mesh,
            follows: put.follows,
            maps: Some(put.maps),
            under: Vec::new(),
            links: Vec::new(),
            holds: Vec::new(),
            weave: Weave::Jersey,
            native_cloth: None,
            fitted_cloth: Some(put.fitted),
        });
    }
    // What is loose lies over the skin that is left under its ends; the further in, the deeper that is: no one sees it there, and it would come out when a limb moves.
    // (A shoe gives way to the ankle that is in it: it was made around a foot, and that skin has its flesh on.)
    let low = |p: Vec3| !barefoot && p.y < s.ground + 0.22;
    if let Some(w) = worn
        .iter_mut()
        .find(|w| w.name == SHOES[wears.shoes.0].0)
        .filter(|_| !barefoot)
    {
        yields(&mut w.mesh, &mesh, &own, s.ground);
    }
    let shod_in: Vec<[Vec3; 3]> = if barefoot {
        Vec::new()
    } else {
        worn.iter()
            .filter(|w| w.name == SHOES[wears.shoes.0].0)
            .flat_map(|w| {
                let t = w.mesh.indices.as_chunks::<3>().0;
                t.iter().map(|t| t.map(|i| w.mesh.places[i as usize]))
            })
            .collect()
    };
    let loose = Tree::new(cloths.iter().flatten().copied().chain(shod_in).collect());
    // (An ankle goes into its shoe as one: the edge of a shoe is thinner than its skin has points.)
    // (Only what is in a cloth goes under it. A hand that hangs beside trousers has them before its palm, and is in nothing: drawn in for that, its fingers were crumpled.)
    let inside: Vec<Within> = garments.iter().map(|(c, _, _)| Within::new(c)).collect();
    let hand: Vec<bool> = crate::frame::JOINTS
        .iter()
        .map(|(n, _)| {
            ["wrist", "thumb", "index", "middle", "ring", "pinky"]
                .iter()
                .any(|k| n[n.find('_').map_or(0, |i| i + 1)..].starts_with(k))
        })
        .collect();
    let mut sinks = each(mesh.places.len(), |i| {
        let (p, n) = (mesh.places[i], mesh.normals[i]);
        let of_hand: f32 = follows[i]
            .iter()
            .filter(|(j, _)| hand[*j])
            .map(|x| x.1)
            .sum();
        if of_hand > 0.6 {
            return 0.0;
        }
        // (From a centimetre over it, back to it, and eight millimetres into it.)
        let lies = loose.hit(p + n * 0.010, -n, 0.018).map_or(0.0, |t| {
            (if low(p) { 0.0045 } else { 0.003 } - (0.010 - t)).max(0.0)
        });
        // (A shoe is padded: its outside may be over a skin that its lining goes into.)
        let lined = if low(p) {
            loose
                .hit(p + n * 0.000_3, -n, 0.009)
                .map_or(0.0, |t| t + 0.0012)
        } else {
            0.0
        };
        let lies = lies.max(lined);
        // (Not under a shoe: one sees into it, all around an ankle.)
        let covered = falls.hit(p + n * 0.000_5, n, 0.06).is_some()
            && inside.iter().any(|w| w.has(p - n * 0.004));
        let far = openings
            .iter()
            .map(|e| e.distance_squared(p))
            .fold(f32::MAX, f32::min)
            .sqrt();
        let deep = if covered {
            0.006 * lisse(0.010, 0.040, far) + 0.006 * lisse(0.030, 0.060, far)
        } else {
            0.0
        };
        // (Around a neck it is the collar that goes over the skin, later: what is under it there goes on into the skin of a head.)
        let collar = lisse(-0.32, -0.27, p.y) * lisse(0.18, 0.14, p.x.abs());
        lies.max(deep) * (1.0 - collar) * lisse(0.60, 0.10, of_hand)
    });
    for _ in 0..2 {
        sinks = each(sinks.len(), |i| {
            if !low(mesh.places[i]) {
                return sinks[i];
            }
            around[one[i] as usize]
                .iter()
                .map(|j| sinks[*j as usize])
                .fold(sinks[i], f32::max)
        });
    }
    // (And evenly: an ankle that is drawn in here and not there is crumpled.)
    for _ in 0..14 {
        sinks = each(sinks.len(), |i| {
            let i = one[i] as usize;
            let a = &around[i];
            if !low(mesh.places[i]) || a.is_empty() {
                return sinks[i];
            }
            let mean = a.iter().map(|j| sinks[*j as usize]).sum::<f32>() / a.len() as f32;
            0.4 * sinks[i] + 0.6 * mean
        });
    }
    let mut sunk = sinks.clone();
    for _ in 0..3 {
        sunk = each(sunk.len(), |i| {
            let i = one[i] as usize;
            let sum: f32 = around[i].iter().map(|j| sunk[*j as usize]).sum();
            ((sunk[i] + sum) / (1.0 + around[i].len() as f32)).max(sinks[i])
        });
    }
    // (That is under what is worn, where no one sees it: what is seen of a body is the same whatever it wears.)
    for ((q, n), down) in mesh.places.iter_mut().zip(&mesh.normals).zip(&sunk) {
        *q -= *n * *down;
    }
    mesh.indices = mesh
        .indices
        .as_chunks::<3>()
        .0
        .iter()
        .zip(&hides)
        .filter(|(_, h)| !**h)
        .flat_map(|(t, _)| t.to_vec())
        .collect();
    // (What is worn goes with the flesh of the skin that is under it, not with what is nearest as it hangs: by an armpit that is the arm, and a chest came out of its top when it rose.)
    for w in &mut worn {
        let on = crate::flesh::upon(
            &mesh.places,
            &close.1,
            &follows,
            (&w.mesh.places, &w.follows),
            0.10,
        );
        // (That skin ends where the one of the head begins, on the top of the shoulders. What lies further up goes with the body that is under both, not all of it with one edge.)
        let whole = crate::flesh::upon(
            &s.places,
            &s.triangles,
            &s.follows,
            (&w.mesh.places, &w.follows),
            0.10,
        );
        let of = |(t, k): ([u32; 3], Vec3), on: &[Vec3]| {
            on[t[0] as usize] * k.x + on[t[1] as usize] * k.y + on[t[2] as usize] * k.z
        };
        let at: Vec<Vec3> = on
            .iter()
            .zip(&whole)
            .zip(&w.mesh.places)
            .map(|((on, whole), q)| match (on, whole) {
                (Some(on), Some(whole))
                    if of(*on, &mesh.places).distance(*q)
                        > of(*whole, &s.places).distance(*q) + 0.004 =>
                {
                    of(*whole, s.mean)
                }
                (Some(on), _) => of(*on, &mean),
                (None, Some(whole)) => of(*whole, s.mean),
                _ => Vec3::splat(9.0),
            })
            .collect();
        w.links = crate::flesh::links(s.mean, &s.triangles, &s.follows, (&at, &w.follows), 0.05);
    }
    let live = s.live();
    for w in &mut worn {
        w.holds = if close::NAMES.contains(&w.name) {
            vec![1.0; w.links.len()]
        } else if w.maps.is_some() {
            gives(w, &s.joints, &live, &openings);
            holds(w, &s.joints, &live)
        } else {
            Vec::new()
        };
    }
    keeps_over(&mut worn, (&mesh, &follows, &links), &s.joints, &live);
    let mut down = {
        let shown: Vec<[u32; 3]> = mesh
            .indices
            .as_chunks::<3>()
            .0
            .iter()
            .map(|t| [t[0], t[1], t[2]])
            .collect();
        let over = Tree::new(
            worn.iter()
                .flat_map(|w| {
                    let t = w.mesh.indices.as_chunks::<3>().0;
                    t.iter().map(|t| t.map(|i| w.mesh.places[i as usize]))
                })
                .collect(),
        );
        crate::down::grow(
            g,
            &limbs::Skin {
                places: &mesh.places,
                mean: &mean,
                looks: &looks,
                triangles: &shown,
                uv: &mesh.uv,
            },
            &mesh.normals,
            &follows,
            &|k| shown[k].iter().all(|i| close.0[*i as usize] < -0.003),
            &over,
        )
    };
    let (at, own): (Vec<Vec3>, Vec<Follows>) = down.iter().map(|d| (d.mean, d.follows)).unzip();
    let links_of = crate::flesh::links(s.mean, &s.triangles, &s.follows, (&at, &own), 0.05);
    for (d, l) in down.iter_mut().zip(links_of) {
        d.link = l;
    }
    // (What was fitted keeps how it is worn in the end.)
    for w in &mut worn {
        if let Some(fit) = &mut w.fitted_cloth
            && fit.settle(&w.mesh, &w.follows).is_err()
        {
            w.fitted_cloth = None;
        }
    }
    let ground = if barefoot {
        s.places.iter().map(|p| p.y).fold(f32::MAX, f32::min)
    } else {
        shoes.solid.0.iter().map(|p| p.y).fold(s.ground, f32::min)
    };
    Dressed {
        line: s.line,
        skin: (mesh, follows, maps),
        worn,
        joints: s.joints.clone(),
        lift: -ground,
        live,
        tense: s.tense(),
        bears: s.follows.clone(),
        links,
        down,
        close,
    }
}

/// What someone does with a body: a step with one leg and with the other, arms that go with it, that open, that reach.
fn moves() -> Vec<Vec<(usize, Quat)>> {
    let x = Quat::from_rotation_x;
    let z = Quat::from_rotation_z;
    let step = |a: &str, b: &str| {
        let of = |s: &str, n: &str| joint(&format!("{s}_{n}"));
        vec![
            (of(a, "upleg"), x(-0.50)),
            (of(a, "lowleg"), x(0.35)),
            (of(b, "upleg"), x(0.36)),
            (of(b, "lowleg"), x(0.25)),
            (of(a, "uparm"), x(0.36)),
            (of(a, "lowarm"), x(-0.25)),
            (of(b, "uparm"), x(-0.36)),
            (of(b, "lowarm"), x(-0.50)),
        ]
    };
    vec![
        // (And as it stands.)
        Vec::new(),
        step("l", "r"),
        step("r", "l"),
        vec![(joint("l_uparm"), z(0.45)), (joint("r_uparm"), z(-0.45))],
        vec![
            (joint("l_uparm"), x(-0.60)),
            (joint("r_uparm"), x(-0.60)),
            (joint("spine1"), x(0.10)),
        ],
        // (A leg that passes the other is bent at its knee as far as a walk bends it: trousers stay over a boot then too.)
        vec![(joint("l_upleg"), x(-0.06)), (joint("l_lowleg"), x(0.87))],
        vec![(joint("r_upleg"), x(-0.06)), (joint("r_lowleg"), x(0.87))],
        // (From here on, `UP`.)
        vec![
            (joint("l_clavicle"), z(0.30)),
            (joint("r_clavicle"), z(-0.30)),
            (joint("l_uparm"), z(1.40)),
            (joint("r_uparm"), z(-1.40)),
        ],
        vec![
            (joint("l_clavicle"), z(0.48)),
            (joint("r_clavicle"), z(-0.48)),
            (joint("l_uparm"), z(2.10)),
            (joint("r_uparm"), z(-2.10)),
        ],
        vec![(joint("l_uparm"), x(-1.50)), (joint("r_uparm"), x(-1.50))],
    ]
}
/// Which of those have the arms up.
const UP: usize = 7;

/// Where the bones are, how far the flesh has gone before they have it, and how it stands once they do.
type Pose = (Vec<Bone>, Vec<[f32; 6]>, Vec<crate::live::Stands>);
/// Those of someone whose joints have turned so since the file.
fn posed(live: &Live, joints: &[Vec3], more: &[(usize, Quat)]) -> Pose {
    let mut turns: Vec<[f32; 4]> = (0..joints.len())
        .map(|k| {
            more.iter()
                .filter(|t| t.0 == k)
                .fold(Quat::IDENTITY, |q, t| t.1 * q)
                .to_array()
        })
        .collect();
    live.roll(&mut turns);
    let all: Vec<(usize, Quat)> = turns
        .iter()
        .enumerate()
        .map(|(k, q)| (k, Quat::from_array(*q)))
        .collect();
    let bones = crate::frame::turned(joints, &all);
    let gone = live.moved(&turns, &[]);
    let rows: Vec<crate::live::Row> = bones
        .iter()
        .zip(joints)
        .map(|(b, from)| {
            let m = glam::Mat3::from_quat(b.turn).transpose().to_cols_array_2d();
            let by = b.at - b.turn * *from;
            std::array::from_fn(|k| [m[k][0], m[k][1], m[k][2], by[k]])
        })
        .collect();
    let held = live.held(&gone, &rows);
    (bones, gone, held)
}
/// Where these points of a skin, or of what is worn close to it, are once its arms are held out: there no part of a body lies on another.
pub(crate) fn opened(b: &Dressed, places: &[Vec3], links: &[[u16; 4]]) -> Vec<Vec3> {
    let (_, _, held) = posed(&b.live, &b.joints, &moves()[UP]);
    places
        .iter()
        .zip(links)
        .map(|(p, l)| crate::live::on(*l, p.to_array(), &held).map_or(*p, |x| Vec3::from(x.0)))
        .collect()
}

/// The threads of a garment: which point each of its points is (those that are at one place are one), and which pairs of them touch, with how far apart they are.
struct Threads {
    one: Vec<u32>,
    pairs: Vec<(usize, usize, f32)>,
}

impl Threads {
    fn new(m: &Mesh) -> Self {
        let one = close::weld(&m.places);
        let pairs = m
            .indices
            .as_chunks::<3>()
            .0
            .iter()
            .flat_map(|t| {
                let t = t.map(|i| one[i as usize] as usize);
                [(t[0], t[1]), (t[1], t[2]), (t[2], t[0])]
            })
            .filter(|(a, b)| a != b)
            .map(|(a, b)| (a.min(b), a.max(b)))
            .collect::<std::collections::BTreeSet<_>>()
            .into_iter()
            .map(|(a, b)| (a, b, m.places[a].distance(m.places[b])))
            .filter(|e| e.2 > 1e-6)
            .collect();
        Self { one, pairs }
    }
    /// Those that would be torn were its points there, or crushed under a part (`least`) of what they were: at none.
    fn torn(&self, at: &[Option<Vec3>], least: f32, far: &mut [f32]) {
        for (a, b, l) in &self.pairs {
            let (Some(p), Some(q)) = (at[*a], at[*b]) else {
                continue;
            };
            let now = p.distance(q);
            if now > 1.55 * l + 0.002 || now < least * l - 0.001 {
                (far[*a], far[*b]) = (0.0, 0.0);
            }
        }
    }
    /// How far along the cloth each point is from the nearest that is at none (at the most, what it is given).
    fn far(&self, far: &mut [f32]) {
        for i in 0..far.len() {
            far[self.one[i] as usize] = far[self.one[i] as usize].min(far[i]);
        }
        loop {
            let mut goes_on = false;
            for (a, b, l) in &self.pairs {
                for (a, b) in [(*a, *b), (*b, *a)] {
                    if far[a] + l < far[b] - 1e-6 {
                        far[b] = far[a] + l;
                        goes_on = true;
                    }
                }
            }
            if !goes_on {
                break;
            }
        }
        for i in 0..far.len() {
            far[i] = far[self.one[i] as usize];
        }
    }
}

/// A shirt hangs folded under an arm that is down, half of it on the arm and half on the chest. As the arm rises the fold opens, and the cloth that was in it is all that joins the two: were
/// each thread to go with what it lay on, the few between the last of the arm and the first of the chest would be drawn out as strings, and the shirt would open. All the cloth around
/// the fold gives, each thread by as much as the next: what it goes with changes evenly, from one side of it to the other.
fn gives(w: &mut Worn, joints: &[Vec3], live: &Live, ends: &[Vec3]) {
    let threads = Threads::new(&w.mesh);
    const WIDE: f32 = 0.09;
    let mut far = vec![WIDE; w.follows.len()];
    for m in moves().iter().skip(1) {
        let how = posed(live, joints, m);
        let at: Vec<Option<Vec3>> = each(far.len(), |i| {
            let own = (w.mesh.places[i], w.mesh.normals[i]);
            Some(goes((own.0, own.1, &w.follows[i], w.links[i]), 0.0, joints, &how).0)
        });
        threads.torn(&at, 0.0, &mut far);
    }
    threads.far(&mut far);
    let mut rank = vec![usize::MAX; far.len()];
    let mut who: Vec<usize> = Vec::new();
    for i in 0..far.len() {
        if threads.one[i] as usize == i && far[i] < WIDE {
            rank[i] = who.len();
            who.push(i);
        }
    }
    if who.is_empty() {
        return;
    }
    const MANY: usize = crate::frame::JOINTS.len();
    let mut much: Vec<Vec<f32>> = who
        .iter()
        .map(|i| {
            let mut all = vec![0.0; MANY];
            for (j, w) in w.follows[*i].iter() {
                all[j] += w;
            }
            all
        })
        .collect();
    let mut beside: Vec<Vec<u32>> = vec![Vec::new(); who.len()];
    for (a, b, _) in &threads.pairs {
        let (a, b) = (rank[*a], rank[*b]);
        if a != usize::MAX && b != usize::MAX {
            beside[a].push(b as u32);
            beside[b].push(a as u32);
        }
    }
    // (But the end of a sleeve goes round an arm, all of it: half a hem that stayed by the chest would leave it.)
    let gives = each(who.len(), |k| {
        let p = w.mesh.places[who[k]];
        let end = ends
            .iter()
            .map(|e| e.distance_squared(p))
            .fold(f32::MAX, f32::min);
        lisse(WIDE, 0.5 * WIDE, far[who[k]]) * lisse(0.015, 0.060, end.sqrt())
    });
    for _ in 0..120 {
        let now = each(who.len(), |k| {
            let on = gives[k];
            if on <= 0.0 || beside[k].is_empty() {
                return much[k].clone();
            }
            let mut sum = [0.0; MANY];
            for j in &beside[k] {
                for (s, m) in sum.iter_mut().zip(&much[*j as usize]) {
                    *s += m;
                }
            }
            let part = on / beside[k].len() as f32;
            (0..MANY)
                .map(|c| much[k][c] * (1.0 - on) + sum[c] * part)
                .collect()
        });
        much = now;
    }
    for i in 0..far.len() {
        let k = rank[threads.one[i] as usize];
        if k != usize::MAX {
            w.follows[i] = Follows::of(
                (0..MANY)
                    .filter(|j| much[k][*j] > 0.0)
                    .map(|j| (j as u8, much[k][j]))
                    .collect(),
            );
        }
    }
}

/// How far each point of a garment goes with the flesh under it. A shirt that lies on a shoulder rises with it, and its bones alone do not say so: four of them, told on a cloth, do not
/// know that the hollow behind a collarbone fills. But a cloth goes over the folds of a body where its skin goes in: there two threads that touch go with flesh that parts as an arm
/// rises, and what went with it would be torn. So it goes with the flesh wherever that leaves its threads as far from one another as they were, whatever its body does; and less and less
/// towards where it does not.
fn holds(w: &Worn, joints: &[Vec3], live: &Live) -> Vec<f32> {
    let threads = Threads::new(&w.mesh);
    let mut far: Vec<f32> = w
        .links
        .iter()
        .map(|l| f32::from(u8::from(l[0] != crate::live::NONE)) * 0.08)
        .collect();
    for m in moves().iter().skip(1) {
        let how = posed(live, joints, m);
        let at: Vec<Option<Vec3>> = each(w.links.len(), |i| {
            crate::live::on(w.links[i], w.mesh.places[i].to_array(), &how.2).map(|x| x.0.into())
        });
        // (Trousers do not go with the hand that hangs beside them.)
        for (i, held) in at.iter().enumerate() {
            let own = (w.mesh.places[i], w.mesh.normals[i]);
            let borne = goes((own.0, own.1, &w.follows[i], w.links[i]), 0.0, joints, &how).0;
            if held.is_some_and(|q| q.distance(borne) > 0.045) {
                far[i] = 0.0;
            }
        }
        threads.torn(&at, 0.30, &mut far);
    }
    threads.far(&mut far);
    far.into_iter().map(|f| lisse(0.010, 0.055, f)).collect()
}

/// Where a point of something is then, and how it looks. (`much`: how far it goes with the flesh, not with its bones: `Worn::holds`.)
fn goes(
    (p, n, f, l): (Vec3, Vec3, &Follows, [u16; 4]),
    much: f32,
    joints: &[Vec3],
    (bones, gone, held): &Pose,
) -> (Vec3, Vec3) {
    let there = crate::live::on(l, p.to_array(), held);
    let (at, turn) = match there {
        Some((at, q)) if much >= 1.0 => (Vec3::from(at), Quat::from_array(q)),
        _ => {
            let d = crate::live::linked(l, gone);
            let (at, own) =
                crate::frame::carried(p + Vec3::new(d[0], d[1], d[2]), f, joints, bones);
            there.map_or((at, own), |x| {
                (at.lerp(Vec3::from(x.0), much), Quat::from_array(x.1))
            })
        }
    };
    (at, (turn * n).normalize_or(n))
}

/// A cloth was laid over what is under it by one pose, and goes with its bones in others: where, in one of them, it would be in the skin or in the garment that it lies on, it is let
/// out by as much, and what is around it with it.
fn keeps_over(
    worn: &mut [Worn],
    skin: (&Mesh, &[Follows], &[[u16; 4]]),
    joints: &[Vec3],
    live: &Live,
) {
    const SIDE: f32 = 0.02;
    let of = |q: Vec3| (q / SIDE).floor().as_ivec3();
    // (What is worn close first: it is under the rest.)
    let (tight, wide): (Vec<usize>, Vec<usize>) = (0..worn.len())
        .filter(|k| worn[*k].maps.is_some())
        .partition(|k| close::NAMES.contains(&worn[*k].name));
    let near_skin = tight.len();
    let order = [tight, wide].concat();
    // (Where the bones go, and what the flesh does then, as whoever draws them has it.)
    let poses: Vec<Pose> = moves().iter().map(|m| posed(live, joints, m)).collect();
    let goes = |(p, n, f, l): &(Vec3, Vec3, Follows, [u16; 4]), much: f32, how: &Pose| {
        goes((*p, *n, f, *l), much, joints, how)
    };
    for (rank, k) in order.iter().enumerate() {
        // (How far over it stays, and how far out it is let at the most, in metres.)
        let is_loose = rank >= near_skin;
        let (over, reach) = if is_loose {
            (0.003, 0.014)
        } else {
            (0.001_2, 0.007)
        };
        // (The skin that is drawn, what is worn close, and the garments that were put on before.)
        let used: Vec<bool> = {
            let mut u = vec![false; skin.0.places.len()];
            for i in &skin.0.indices {
                u[*i as usize] = true;
            }
            u
        };
        type Point = (Vec3, Vec3, Follows, [u16; 4]);
        let under: Vec<(Point, f32)> = (0..skin.0.places.len())
            .filter(|i| used[*i])
            .map(|i| {
                let p = (skin.0.places[i], skin.0.normals[i], skin.1[i], skin.2[i]);
                (p, 1.0)
            })
            .chain(
                worn.iter()
                    .enumerate()
                    .filter(|(j, w)| {
                        // (And shoes, that trousers fall on.)
                        is_loose
                            && (close::NAMES.contains(&w.name)
                                || order[..rank].contains(j)
                                || w.maps.is_none())
                    })
                    .flat_map(|(_, w)| {
                        (0..w.mesh.places.len())
                            .filter(|i| w.under.get(*i).is_none_or(|u| *u <= 0.0))
                            .map(move |i| {
                                let p = (
                                    w.mesh.places[i],
                                    w.mesh.normals[i],
                                    w.follows[i],
                                    w.links[i],
                                );
                                (p, w.holds.get(i).copied().unwrap_or(0.0))
                            })
                    }),
            )
            .collect();
        let limb: Vec<usize> = under
            .iter()
            .map(|(u, _)| Apart::most(Apart::of(&u.2)))
            .collect();
        let bare = used.iter().filter(|u| **u).count();
        let w = &worn[*k];
        let yoke = joints[joint("l_uparm")].y - 0.06;
        let own: Vec<usize> = w
            .follows
            .iter()
            .map(|f| Apart::most(Apart::of(f)))
            .collect();
        let one = close::weld(&w.mesh.places);
        let mut out = vec![Vec3::ZERO; w.mesh.places.len()];
        for (pose, how) in poses.iter().enumerate() {
            // (Arms are held up only over what fits closely: a shirt that was let out for that would stand off whoever has theirs down. Its sleeve gives half a centimetre, no more: a muscle
            // that works came through the end of it.)
            let up = pose >= UP && is_loose;
            let reach = if up { 0.005 } else { reach };
            let at: Vec<(Vec3, Vec3)> = each(under.len(), |i| goes(&under[i].0, under[i].1, how));
            let mut near: HashMap<glam::IVec3, Vec<u32>> = HashMap::new();
            for (i, (q, _)) in at.iter().enumerate() {
                near.entry(of(*q)).or_default().push(i as u32);
            }
            let lacks = each(w.mesh.places.len(), |i| {
                if one[i] as usize != i
                    || w.under.get(i).is_some_and(|u| *u > 0.0)
                    // (And over the collarbones, that go up with the arms and take the chest beside them.)
                    || up && !matches!(own[i], 1 | 2) && w.mesh.places[i].y < yoke
                {
                    return Vec3::ZERO;
                }
                let point = (
                    w.mesh.places[i],
                    w.mesh.normals[i],
                    w.follows[i],
                    w.links[i],
                );
                let (q, n) = goes(&point, w.holds.get(i).copied().unwrap_or(0.0), how);
                let c = of(q);
                let best = (0..27)
                    .filter_map(|k| {
                        near.get(&(c + glam::IVec3::new(k % 3 - 1, k / 3 % 3 - 1, k / 9 - 1)))
                    })
                    .flatten()
                    .map(|j| *j as usize)
                    // (Of the same limb, or beside it; and that looks the same way.)
                    .filter(|j| {
                        (limb[*j] == own[i] || limb[*j] * own[i] == 0) && at[*j].1.dot(n) > 0.3
                    })
                    .map(|j| (at[j].0.distance_squared(q), j))
                    .min_by(|a, b| a.0.total_cmp(&b.0));
                // (As it stands, an arm hangs against what is worn on the chest: that gives way to it.)
                if pose == 0 && is_loose {
                    let arm = (0..27)
                        .filter_map(|k| {
                            near.get(&(c + glam::IVec3::new(k % 3 - 1, k / 3 % 3 - 1, k / 9 - 1)))
                        })
                        .flatten()
                        .map(|j| *j as usize)
                        .filter(|j| {
                            *j < bare && limb[*j] != 0 && own[i] == 0 && at[*j].1.dot(n) < -0.3
                        })
                        .map(|j| (at[j].0.distance_squared(q), j))
                        .min_by(|a, b| a.0.total_cmp(&b.0));
                    if let Some((far, j)) = arm {
                        let high = (q - at[j].0).dot(at[j].1);
                        if far < 0.012 * 0.012 && high < over {
                            return at[j].1 * (over - high).min(reach);
                        }
                    }
                }
                let Some((far, j)) = best else {
                    return Vec3::ZERO;
                };
                let high = (q - at[j].0).dot(at[j].1);
                if far > 0.018 * 0.018 || !(-0.016..=over).contains(&high) {
                    return Vec3::ZERO;
                }
                w.mesh.normals[i] * (over - high).min(reach)
            });
            for (o, l) in out.iter_mut().zip(lacks) {
                if l.length_squared() > o.length_squared() {
                    *o = l;
                }
            }
        }
        if out.iter().all(|o| *o == Vec3::ZERO) {
            continue;
        }
        // (Cloth goes out as one: what is beside a thread that is let out goes too, less and less.)
        let least = out.clone();
        for _ in 0..8 {
            let mut sum = vec![(Vec3::ZERO, 0.0f32); out.len()];
            for t in w.mesh.indices.as_chunks::<3>().0.iter() {
                let t = [t[0], t[1], t[2]].map(|i| one[i as usize] as usize);
                for c in 0..3 {
                    for (a, b) in [(t[c], t[(c + 1) % 3]), (t[(c + 1) % 3], t[c])] {
                        sum[a].0 += out[b];
                        sum[a].1 += 1.0;
                    }
                }
            }
            for i in 0..out.len() {
                if one[i] as usize != i || sum[i].1 == 0.0 {
                    continue;
                }
                let mean = (out[i] + sum[i].0) / (1.0 + sum[i].1);
                out[i] = if mean.length_squared() > least[i].length_squared() {
                    mean
                } else {
                    least[i]
                };
            }
        }
        let w = &mut worn[*k];
        for i in 0..w.mesh.places.len() {
            w.mesh.places[i] += out[one[i] as usize];
        }
    }
}

/// Shoes as they are drawn: each point its colour, its matter and what it sees of the outside.
fn shod(h: &Shoes, wears: &Attire, all: &Apart, reach: f32) -> Worn {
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
        all.sky(
            &h.follows[i],
            h.places[i],
            h.normals[i],
            72,
            reach,
            i as f32 * 1.7,
        )
    });
    // (Dust gathers low.)
    let floor = h.places.iter().map(|p| p.y).fold(f32::MAX, f32::min);
    let colours = h
        .places
        .iter()
        .zip(&h.parts)
        .zip(&seen)
        .map(|((p, part), v)| {
            let c = colour(*part).0;
            let dirt =
                0.30 * lisse(0.022, 0.0, p.y - floor) + 0.10 * lisse(0.05, 0.02, p.y - floor);
            let c = c.lerp(
                Vec3::new(0.16, 0.135, 0.105),
                dirt * (0.7 + 0.5 * crate::noise::cloud(*p, 0.012, 3)),
            );
            [c.x, c.y, c.z, v.clamp(0.0, 1.0)]
        })
        .collect();
    let mut mesh = Mesh {
        places: h.places.clone(),
        normals: h.normals.clone(),
        uv: h.uv.clone(),
        colours,
        kinds: h.parts.iter().map(|part| colour(*part).1 as u8).collect(),
        indices: h.triangles.iter().flatten().copied().collect(),
        ..Mesh::default()
    };
    // (Between the trim and the lining, between an upper and its sole, a triangle is of one of them.)
    let mut follows = h.follows.clone();
    let told = mesh.apart();
    follows.extend(told.iter().map(|i| h.follows[*i as usize]));
    Worn {
        name: SHOES[wears.shoes.0].0,
        mesh,
        follows,
        maps: None,
        under: Vec::new(),
        links: Vec::new(),
        holds: Vec::new(),
        weave: Weave::Leather,
        native_cloth: None,
        fitted_cloth: None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_hand_leaves_no_shade_on_the_thigh_it_hung_by() {
        let on = |n: &str| Follows {
            who: [joint(n) as u8, 0, 0, 0],
            much: [1.0, 0.0, 0.0, 0.0],
        };
        // A wall two centimetres before a point, of a hand or of a belly.
        let wall = |z: f32| {
            let (a, b) = (Vec3::new(-1.0, -1.0, z), Vec3::new(1.0, -1.0, z));
            [a, b, Vec3::new(0.0, 2.0, z)]
        };
        let sees = |limb: &str, n: &str| {
            let of = Apart::most(Apart::of(&on(limb)));
            Apart::new([(of, wall(0.02))].into_iter()).sky(
                &on(n),
                Vec3::ZERO,
                Vec3::Z,
                64,
                0.16,
                0.0,
            )
        };
        assert!(sees("l_wrist", "l_upleg") > 0.99 && sees("l_uparm", "spine2") > 0.99);
        assert!(sees("l_upleg", "r_upleg") > 0.99 && sees("spine3", "r_uparm") > 0.99);
        // What stays by it does hide the sky.
        assert!(sees("l_index2", "l_wrist") < 0.2 && sees("spine1", "l_upleg") < 0.2);
        assert!(sees("l_upleg", "spine0") < 0.2 && sees("l_clavicle", "spine3") < 0.2);
    }
}
