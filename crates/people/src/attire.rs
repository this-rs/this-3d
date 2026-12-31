//! What someone wears: a top, trousers and shoes, each of a cut and a colour, made to their measures and put on them.

use crate::atlas::Covered;
use crate::body::{self, Stand};
use crate::close;
use crate::cut::{self, Garment, Measures, Top, Trousers};
use crate::fabric::{self, Dye, Weave, Worn};
use crate::feet;
use crate::frame::{Follows, joint};
use crate::genes::{Dice, Genes, lisse};
use crate::limbs;
use crate::live::Live;
use crate::muscles::Bones;
use crate::person::Mesh;
use crate::rays::{Tree, each, flesh, sky};
use crate::shoe::{self, Shoes};
use crate::skin::Maps;
use glam::{Vec2, Vec3};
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
    ("none", CLOSE, Weave::Jersey),
    ("sports top", CLOSE, Weave::Jersey),
    ("tank top", CLOSE, Weave::Jersey),
];
pub const BOTTOMS: [(&str, Trousers, Weave); 7] = [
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

/// What is worn: which of each, and its colour (in light).
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Attire {
    pub top: (usize, Vec3),
    pub bottom: (usize, Vec3),
    pub shoes: (usize, Vec3),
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
    /// What its flesh does when it moves, on a few points of it; and what each of those follows.
    pub live: Live,
    pub bears: Vec<Follows>,
    /// Which of those points each point of its skin goes with (`live::link`).
    pub links: Vec<[u16; 4]>,
    /// How far inside the edge of what is worn close each point of its skin is (under 0: outside it), and all the triangles of that skin, those that are hidden too.
    pub close: (Vec<f32>, Vec<[u32; 3]>),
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
            let n = crate::frame::JOINTS[j].0;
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

/// Cuts each side whose two ends are `near` in two, on the curve that its normals tell; a side is cut the same way for the two triangles that share it, and nothing opens.
fn finer(
    m: &mut Mesh,
    follows: &mut Vec<Follows>,
    mean: &mut Vec<Vec3>,
    neck: &mut Vec<f32>,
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
    let barefoot = SHOES[wears.shoes.0].0 == "none";
    let bottom = (!matches!(name, "briefs" | "leggings" | "cycling shorts"))
        .then(|| cut::trousers(&m, how, s.ground, stuff(below)))
        .flatten()
        .map(|t| cut::wear(t, s, &shoes, &[]));
    let (_, how, above) = TOPS[wears.top.0];
    // (A woman's is cut nearer to her waist.)
    let how = Top {
        ease: how.ease - 0.025 * lisse(0.3, -0.5, g.sex),
        ..how
    };
    let top = (!matches!(TOPS[wears.top.0].0, "none" | "sports top" | "tank top"))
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
    let over = Tree::new(
        cloths
            .iter()
            .flatten()
            .copied()
            .chain(shod_in.iter().copied())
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
                    .any(|p| p.distance_squared(s.places[i]) < 0.016 * 0.016)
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
            && openings.iter().any(|e| e.distance_squared(p) < 0.06 * 0.06)
            && !(all.iter().any(|c| c.distance_squared(p) < 0.016 * 0.016)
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

    let mut worn = Vec::new();
    for (k, (c, weave, colour)) in garments.iter().enumerate() {
        let fabric::Finished {
            mut mesh,
            follows,
            sewn,
            own,
            render,
        } = fabric::finish_retained(c, s, &m);
        let native_cloth = crate::cloth_state::Record::from_garment(c, render);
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
    for turn in 0..if barefoot { 3 } else { 2 } {
        finer(&mut mesh, &mut follows, &mut mean, &mut neck, |q| {
            if turn < 2 {
                q.x.abs() < 0.53
            } else {
                feet::fore(q)
            }
        });
    }
    // (Told on the ordinary body, arms out, before its feet have toes: there a chest is not beside an arm, nor a toe nearer to the sole than to the top of a foot.)
    let links = crate::flesh::links(s.mean, &s.triangles, &s.follows, (&mean, &follows), 0.05);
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
    for (i, q) in mesh.places.iter_mut().enumerate() {
        *q += mesh.normals[i] * (high[i] + covered.marks(mean[i], looks[i])) * body::faded(neck[i]);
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
    body::joined(&mut mesh.places, skin.0, &near, 0.0);
    let round = welded(&mesh.places, &mean, &mesh.indices);
    let seen = mesh.places.clone();
    body::joined(&mut mesh.places, skin.0, &near, body::DEEP);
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
    // What each of its points sees, and how deep its flesh is.
    let fine: Vec<[u32; 3]> = mesh
        .indices
        .as_chunks::<3>()
        .0
        .iter()
        .map(|t| [t[0], t[1], t[2]])
        .collect();
    let own = Tree::new(triangles(&mesh.places, &fine));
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
    let mut close = (
        vec![f32::MIN; mean.len()],
        mesh.indices
            .as_chunks::<3>()
            .0
            .iter()
            .map(|t| [t[0], t[1], t[2]])
            .collect(),
    );
    let (mut hides, mut press) = (vec![false; mesh.indices.len() / 3], vec![0.0; mean.len()]);
    let mut flesh = mesh.clone();
    for (q, d) in flesh.places.iter_mut().zip(&under) {
        *q += *d;
    }
    for (piece, colour, over) in [(bottom, wears.bottom.1, None), (top, wears.top.1, bottom)] {
        let Some(piece) = piece else { continue };
        let put = close::put(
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
        for (h, x) in press.iter_mut().zip(put.press) {
            *h += x;
        }
        for (h, x) in close.0.iter_mut().zip(put.far) {
            *h = h.max(x);
        }
        worn.push(Worn {
            name: piece.name(),
            mesh: put.mesh,
            follows: put.follows,
            maps: Some(put.maps),
            weave: Weave::Jersey,
            native_cloth: None,
            fitted_cloth: Some(put.fitted),
        });
    }
    for ((q, n), x) in mesh.places.iter_mut().zip(&mesh.normals).zip(&press) {
        *q += *n * *x;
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
    let ground = if barefoot {
        s.places.iter().map(|p| p.y).fold(f32::MAX, f32::min)
    } else {
        shoes.solid.0.iter().map(|p| p.y).fold(s.ground, f32::min)
    };
    Dressed {
        skin: (mesh, follows, maps),
        worn,
        joints: s.joints.clone(),
        lift: -ground,
        live: s.live(),
        bears: s.follows.clone(),
        links,
        close,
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
