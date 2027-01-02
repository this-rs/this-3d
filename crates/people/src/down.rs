//! The hair of a body: what grows on the arms, the legs and the chest of a man, in the pits of his arms, and the down on the arms of a woman. Each hair is one: where it comes out of the skin,
//! which way it lies — along a forearm and towards the side of the little finger, towards the middle of a chest, down a leg —, how it bends, how thick it is.

use crate::frame::{Follows, Frame, joint};
use crate::genes::{Dice, Genes};
use crate::hair::dye;
use crate::limbs::Skin;
use crate::noise::cloud;
use crate::rays::{Tree, each};
use glam::Vec3;

/// One hair. It goes from its root by `towards` (as long as it is), and bends by `bend` more at its end.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Down {
    pub root: Vec3,
    pub towards: Vec3,
    pub bend: Vec3,
    pub wide: f32,
    pub colour: Vec3,
    pub follows: Follows,
    /// Where it is on the ordinary body, and which of the points of a body that lives it goes with (`live::link`).
    pub mean: Vec3,
    pub link: [u16; 4],
}

/// What grows at a place of the ordinary body: how many on a square centimetre, how long and how wide (metres), which way, how curly.
#[derive(Debug, Clone, Copy, Default)]
struct Grows {
    many: f32,
    long: f32,
    wide: f32,
    way: Vec3,
    curl: f32,
}

fn lisse(a: f32, b: f32, x: f32) -> f32 {
    let t = ((x - a) / (b - a)).clamp(0.0, 1.0);
    t * t * (3.0 - 2.0 * t)
}

/// Where the hair of a body grows, on the ordinary one.
struct Fields {
    sides: [Side; 2],
    hip: f32,
}
struct Side {
    s: f32,
    shoulder: Vec3,
    elbow: Vec3,
    wrist: Vec3,
    /// From the wrist to the knuckles, towards the thumb, out of the back of the hand.
    hand: [Vec3; 3],
    long: f32,
    fingers: [[Vec3; 2]; 4],
    knee: Vec3,
    ankle: Vec3,
    hip: Vec3,
    ball: Vec3,
}

impl Fields {
    fn new() -> Self {
        let f = Frame::shipped();
        let sides = [("l_", 1.0f32), ("r_", -1.0)].map(|(side, s)| {
            let at = |n: &str| f.joints[joint(&format!("{side}{n}"))];
            let (wrist, middle) = (at("wrist"), at("middle1"));
            let along = (middle - wrist).normalize();
            let v = at("index1") - at("pinky1");
            let first = (v - along * v.dot(along)).normalize();
            let back = along.cross(first);
            Side {
                s,
                shoulder: at("uparm"),
                elbow: at("lowarm"),
                wrist,
                hand: [along, first, if back.y > 0.0 { back } else { -back }],
                long: (middle - wrist).length(),
                fingers: ["index", "middle", "ring", "pinky"]
                    .map(|n| [at(&format!("{n}1")), at(&format!("{n}2"))]),
                knee: at("lowleg"),
                ankle: at("foot"),
                hip: at("upleg"),
                ball: at("ball"),
            }
        });
        Self {
            hip: sides[0].hip.y,
            sides,
        }
    }
    fn at(&self, p: Vec3, n: Vec3) -> Grows {
        let side = &self.sides[usize::from(p.x < 0.0)];
        let s = side.s;
        let across = p.x.abs();
        let flat = |v: Vec3| (v - n * v.dot(n)).normalize_or(Vec3::NEG_Y);
        let [along, first, back] = side.hand;
        let on_hand = (p - side.wrist).dot(along) / side.long;
        if across > 0.40 && on_hand > 0.05 {
            // A hand: on its back, towards the little finger; and on the first bone of its fingers.
            if n.dot(back) < 0.2 {
                return Grows::default();
            }
            let to = (p - side.wrist).dot(first) / 0.040;
            let mut many = 3.5 * lisse(0.1, -0.7, to) * lisse(0.95, 0.6, on_hand);
            for [a, b] in side.fingers {
                let e = b - a;
                let t = (p - a).dot(e) / e.length_squared();
                if (0.25..0.80).contains(&t) && (p - a - e * t).length() < 0.013 {
                    many = 9.0 * lisse(0.45, 0.85, n.dot(back));
                }
            }
            return Grows {
                many,
                long: 0.0075,
                wide: 0.000_040,
                way: flat(along - first * 0.8),
                curl: 0.3,
            };
        }
        let arm = side.elbow - side.shoulder;
        let up = (p - side.shoulder).dot(arm) / arm.length_squared();
        // Under an arm: long and curly; and many, for the skin there is folded, and spreads as the arm rises.
        let pit = side.shoulder + Vec3::new(0.005 * s, -0.103, 0.012);
        let near = (p - pit) * Vec3::new(1.0, 0.8, 0.9);
        let under = (-(near.length() / 0.032).powi(2)).exp() * lisse(0.3, -0.3, n.y);
        if under > 0.08 {
            return Grows {
                many: 85.0 * lisse(0.08, 0.6, under),
                long: 0.034,
                wide: 0.000_062,
                way: flat(Vec3::new(0.35 * s, -1.0, 0.25)),
                curl: 1.0,
            };
        }
        if across > side.shoulder.x.abs() && up > 0.12 {
            let low = side.wrist - side.elbow;
            let t = (p - side.elbow).dot(low) / low.length_squared();
            if t < 0.0 {
                // An upper arm: few, on its outside.
                return Grows {
                    many: 3.2 * lisse(0.25, 0.75, up) * lisse(-0.4, 0.5, n.y - 0.3 * n.z),
                    long: 0.008,
                    wide: 0.000_030,
                    way: flat(arm.normalize() - Vec3::Z * 0.5),
                    curl: 0.3,
                };
            }
            // A forearm: its two bones are crossed as it is held out palm down, and what is its back looks behind at the elbow.
            let way = low.normalize();
            let o = (p - side.elbow) - way * (p - side.elbow).dot(way);
            let (u, v) = (
                (back - way * back.dot(way)).normalize(),
                (first - way * first.dot(way)).normalize(),
            );
            let turn = {
                let a = o.dot(v).atan2(o.dot(u)).to_degrees() + 90.0 * (1.0 - t);
                (a + 180.0).rem_euclid(360.0) - 180.0
            };
            let r = o.normalize_or(u);
            // (Around it, towards the thumb.)
            let around = way.cross(r) * way.cross(u).dot(v).signum();
            let inside = lisse(95.0, 150.0, turn.abs());
            // (They part on the side of the thumb, and meet on the other.)
            let sweep =
                if turn > 75.0 { 1.0 } else { -1.0 } * lisse(0.0, 30.0, (turn - 75.0).abs());
            return Grows {
                many: 17.0 * (1.0 - 0.93 * inside) * lisse(-0.02, 0.16, t) * lisse(1.05, 0.90, t),
                long: 0.0135 - 0.004 * inside,
                wide: 0.000_047,
                way: flat(way + around * (0.95 * sweep)),
                curl: 0.35,
            };
        }
        if p.y > self.hip + 0.05 {
            if n.z < 0.1 || across > side.shoulder.x.abs() {
                return Grows::default();
            }
            // A chest: over the breastbone and around the nipples, towards the middle; a line down to the navel and under it.
            let chest = lisse(1.16, 1.22, p.y) * lisse(1.40, 1.35, p.y);
            let over = 0.75 * lisse(0.075, 0.015, across) + 0.55 * lisse(0.150, 0.085, across);
            let belly = lisse(1.24, 1.16, p.y);
            let line = (-(across / 0.017).powi(2)).exp() * 0.9
                + 0.32 * lisse(0.10, 0.03, across) * lisse(1.10, 1.02, p.y);
            return Grows {
                many: 12.0 * (chest * over.min(1.0) + belly * line),
                long: 0.017 * chest + 0.013 * belly,
                wide: 0.000_052,
                way: flat(Vec3::new(-0.9 * s * lisse(0.0, 0.04, across), -0.75, 0.0)),
                curl: 0.8,
            };
        }
        // A leg: down it, and a little outwards over the shin.
        if p.y < side.ankle.y + 0.025 {
            let top = lisse(0.4, 0.8, n.y);
            let t = (p.z - side.ankle.z) / (side.ball.z - side.ankle.z);
            return Grows {
                many: 1.6 * top * lisse(0.3, 0.6, t) * lisse(1.5, 1.2, t),
                long: 0.007,
                wide: 0.000_040,
                way: flat(Vec3::Z + Vec3::X * 0.5 * s),
                curl: 0.3,
            };
        }
        let calf = lisse(side.knee.y + 0.02, side.knee.y - 0.05, p.y);
        let inner = lisse(0.1, -0.8, n.x * s);
        let cap = (-(p.distance(side.knee + Vec3::new(0.0, 0.0, 0.055)) / 0.045).powi(2)).exp();
        let thigh = (1.0 - calf) * lisse(side.hip.y - 0.02, side.knee.y + 0.05, p.y);
        Grows {
            many: (12.5
                * calf
                * (1.0 - 0.45 * inner)
                * lisse(side.ankle.y + 0.03, side.ankle.y + 0.11, p.y)
                + 6.5 * thigh * (1.0 - 0.7 * inner))
                * (1.0 - 0.8 * cap),
            long: 0.017,
            wide: 0.000_050,
            way: flat(Vec3::new(0.45 * s * lisse(-0.2, 0.8, n.z), -1.0, -0.35)),
            curl: 0.5,
        }
    }
}

/// Everything that grows on this skin, on these of its triangles, out of what is worn on it (`worn`). In an order that says nothing: the first of them are strewn all over.
pub fn grow(
    g: &Genes,
    s: &Skin,
    normals: &[Vec3],
    follows: &[Follows],
    shown: &(dyn Fn(usize) -> bool + Sync),
    worn: &Tree,
) -> Vec<Down> {
    let man = lisse(-0.2, 0.4, g.sex);
    let much = g.hair.body;
    if much <= 0.0 {
        return Vec::new();
    }
    let fields = Fields::new();
    let grey = 0.6 * g.hair.grey;
    let tone = dye(g.hair.brown * 0.92, g.hair.red);
    // (Down is as fair as the hair of a child.)
    let down = dye(g.hair.brown * 0.55, g.hair.red);
    let own = (g.seed as u32).wrapping_mul(613) & 0xffff;
    let all = each(s.triangles.len(), |k| {
        let t = s.triangles[k].map(|i| i as usize);
        if !shown(k) {
            return Vec::new();
        }
        let [a, b, c] = t.map(|i| s.places[i]);
        let area = (b - a).cross(c - a).length() * 0.5 * 10_000.0;
        let m = t.map(|i| s.mean[i]);
        let mut d = Dice(g.seed ^ 0xD0_4E ^ (k as u64).wrapping_mul(0x9E37_79B9));
        d.bits();
        let middle = (m[0] + m[1] + m[2]) / 3.0;
        let look = t
            .iter()
            .map(|i| s.looks[*i])
            .sum::<Vec3>()
            .normalize_or(Vec3::Y);
        let g_ = fields.at(middle, look);
        // (No two square inches bear as many.)
        let patch = (1.0 + 0.45 * cloud(middle, 0.022, own) + 0.25 * cloud(middle, 0.007, own + 1))
            .max(0.1);
        // (A man who has little of it has it on his legs and his forearms; a woman's is down, on her forearms, and shaved under the arms.)
        let many = g_.many
            * patch
            * if man > 0.5 {
                if g_.long > 0.03 {
                    // (Under his arms every man has some, whatever his chest has.)
                    0.65 + 0.45 * much
                } else if g_.curl >= 0.8 {
                    lisse(0.15, 0.85, much) * 1.15
                } else {
                    0.35 + 0.75 * much
                }
            } else if g_.long > 0.03 || middle.y < 1.0 || middle.x.abs() < 0.25 {
                0.0
            } else {
                0.9 * much
            };
        let expected = many * area;
        let count = expected as usize + usize::from(d.one() < expected.fract());
        // A way on the ordinary body, on this one.
        let (e, f) = (m[1] - m[0], m[2] - m[0]);
        let (ee, ef, ff) = (e.dot(e), e.dot(f), f.dot(f));
        let det = ee * ff - ef * ef;
        if count == 0 || det < 1e-18 {
            return Vec::new();
        }
        (0..count)
            .filter_map(|_| {
                let (mut u, mut v) = (d.one(), d.one());
                if u + v > 1.0 {
                    (u, v) = (1.0 - u, 1.0 - v);
                }
                let w = [1.0 - u - v, u, v];
                let of = |x: &[Vec3]| x[t[0]] * w[0] + x[t[1]] * w[1] + x[t[2]] * w[2];
                let n = of(normals).normalize_or(Vec3::Y);
                let (root, at) = (of(s.places), of(s.mean));
                // (Each goes its own way, the more so where it is curly.)
                let way = g_.way;
                let (x, y) = (way.dot(e), way.dot(f));
                let way = (b - a) * ((x * ff - y * ef) / det) + (c - a) * ((y * ee - x * ef) / det);
                let way = (way - n * way.dot(n)).normalize_or(n.any_orthonormal_vector());
                let aside = n.cross(way);
                let turn = (0.30 + 0.45 * g_.curl) * d.normal().clamp(-2.0, 2.0)
                    + 0.35 * cloud(root, 0.03, own + 2);
                let way = way * turn.cos() + aside * turn.sin();
                let rises = d.within(0.30, 0.75) * (0.8 + 0.4 * g_.curl);
                let fine = man < 0.5;
                let long =
                    g_.long * d.within(0.40, 1.15) * if fine { 0.50 } else { 0.75 + 0.35 * much };
                let covered = if middle.x.abs() > 0.30 { 0.022 } else { 0.07 };
                if worn.hit(root + n * 0.000_4, n, covered).is_some() {
                    return None;
                }
                let colour = if d.one() < grey {
                    Vec3::splat(0.55)
                } else {
                    (if fine { down } else { tone }) * d.within(0.75, 1.35)
                };
                let towards = (way + n * rises).normalize() * long;
                // (It bends back over the skin, and to a side.)
                let bend = (-n * rises * d.within(0.45, 0.95)
                    + n.cross(way) * (0.12 + 0.55 * g_.curl) * d.normal().clamp(-1.8, 1.8))
                    * long;
                Some(Down {
                    root: root - n * 0.000_25,
                    towards,
                    bend,
                    wide: g_.wide * d.within(0.75, 1.2) * if fine { 0.55 } else { 1.0 },
                    colour,
                    follows: Follows::between([
                        (&follows[t[0]], w[0]),
                        (&follows[t[1]], w[1]),
                        (&follows[t[2]], w[2]),
                    ]),
                    mean: at,
                    link: [crate::live::NONE, 0, 0, 0],
                })
            })
            .collect::<Vec<_>>()
    });
    let mut all: Vec<Down> = all.into_iter().flatten().collect();
    // (Strewn: whoever draws a part of them has a part of each place.)
    let mut d = Dice(g.seed ^ 0x57E4);
    for i in (1..all.len()).rev() {
        all.swap(i, (d.bits() % (i as u64 + 1)) as usize);
    }
    all
}

#[cfg(test)]
mod tests {
    use super::*;

    /// On the back of a forearm and not inside it, on a shin, under an arm, and nowhere on a palm, a sole or a flank; they lie down a leg and towards a hand.
    #[test]
    fn hair_grows_where_it_does() {
        let f = Frame::shipped();
        let n = crate::body::normals(&f.mean, &f.triangles);
        let fields = Fields::new();
        let skin = |from: Vec3, way: Vec3| {
            let t = Tree::new(
                f.triangles
                    .iter()
                    .map(|t| t.map(|i| f.mean[i as usize]))
                    .collect(),
            );
            let p = from + way * t.hit(from, way, 0.2).expect("a skin there");
            let i = (0..f.mean.len())
                .min_by(|a, b| f.mean[*a].distance(p).total_cmp(&f.mean[*b].distance(p)))
                .unwrap();
            fields.at(f.mean[i], n[i])
        };
        for (i, side) in ["l_", "r_"].iter().enumerate() {
            let at = |n: &str| f.joints[joint(&format!("{side}{n}"))];
            let (elbow, wrist, knee, ankle) = (at("lowarm"), at("wrist"), at("lowleg"), at("foot"));
            let [along, _, back] = fields.sides[i].hand;
            // (Near the wrist its back is up, as that of the hand.)
            let low = elbow.lerp(wrist, 0.8);
            let (over, inside) = (skin(low, back), skin(low, -back));
            assert!(
                over.many > 10.0 && inside.many < 0.25 * over.many,
                "{over:?} {inside:?}"
            );
            assert!(over.way.dot(along) > 0.5, "{over:?}");
            let shin = skin(knee.lerp(ankle, 0.5), Vec3::Z);
            assert!(shin.many > 6.0 && shin.way.y < -0.7, "{shin:?}");
            let palm = skin(wrist.lerp(at("middle1"), 0.6), -back);
            let sole = skin(ankle.lerp(at("ball"), 0.6), Vec3::NEG_Y);
            assert_eq!((palm.many, sole.many), (0.0, 0.0));
            let out = Vec3::new(0.018 * fields.sides[i].s, -0.02, 0.017);
            let pit = skin(at("uparm") + out, Vec3::NEG_Y);
            assert!(pit.many > 15.0 && pit.long > 0.02, "{pit:?}");
        }
        assert!(skin(Vec3::new(0.0, 1.26, 0.0), Vec3::Z).many > 5.0);
        assert_eq!(skin(Vec3::new(0.0, 1.26, 0.0), Vec3::NEG_Z).many, 0.0);
    }
}
