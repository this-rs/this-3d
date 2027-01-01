//! What stands on the wood of a twig: the needles of a spruce and a pine, the leaves of a beech. Leaf by leaf, for the eye that is near, and as pictures of the
//! same leaves for one that is not.
//!
//! [`crate::grow()`] makes the wood, to the last bud. What comes out of it on the way starts at a node of the stem, and is as large as it is for how far that node is
//! from the end of the twig. A stretch of wood takes the part of a twig that is as far from the end: so one twig of each species does for all.
//!
//! One texel of a picture is the unit here: 1200 of them make a metre. x is to the side, y along the twig, z up.

use crate::Dice;
use crate::leaf::{self, FRAME, Leaf, Picture};
use glam::{Vec2, Vec3};
use std::f32::consts::TAU;

pub const SCALE: f32 = 1200.0;
/// A picture is that wide and tall, and the twig ends that far up.
pub const WIDE: usize = 448;
pub const TALL: usize = 768;
pub const END: f32 = 684.0;
/// A twig is seen from above around [`CENTRE`]. A spruce is as thick as it is long to the side: around [`BESIDE`] there is the same one from there.
pub const CENTRE: f32 = 160.0;
pub const BESIDE: f32 = 384.0;
/// How far it hangs to its sides, species by species: spruce, beech, pine.
pub const HANG: [f32; 3] = [0.30, 0.22, 0.0];

/// A leaf of a conifer: from there, that way, that long, half as wide as `w`.
#[derive(Clone, Copy, Debug)]
pub struct Needle {
    pub at: Vec3,
    pub to: Vec3,
    /// Which side of its shoot it is on.
    pub out: Vec3,
    pub long: f32,
    pub w: f32,
    /// Where on the main stem the shoot starts that bears it.
    pub node: f32,
    pub tone: f32,
    pub bend: f32,
    pub turn: f32,
}
/// A piece of wood, or a bud.
#[derive(Clone, Copy, Debug)]
pub struct Stick {
    pub ends: [Vec3; 2],
    pub r: [f32; 2],
    pub node: f32,
    pub bud: bool,
}
/// The blade of a broad leaf: from its foot along `to`, `side` to its left, half as wide as it is long to the side.
#[derive(Clone, Copy, Debug)]
pub struct Blade {
    pub at: Vec3,
    pub to: Vec3,
    pub side: Vec3,
    pub long: f32,
    pub half: f32,
    /// How far its tip bends down, how far its halves are folded up, both by its length and width.
    pub bow: f32,
    pub fold: f32,
    pub node: f32,
    pub tone: f32,
    /// Which one of the leaves that were solved it is.
    pub kind: usize,
}
#[derive(Clone, Debug, Default)]
pub struct Twig {
    pub needles: Vec<Needle>,
    pub wood: Vec<Stick>,
    pub blades: Vec<Blade>,
}

/// What is read on a conifer. A shoot of a spruce is a round brush: as wide at its end as at its foot, and blunt. Its needles leave the wood at one angle all along.
/// Spruce: 13 to 31 needles on a centimetre of shoot, a brush 2.2 to 3.1 cm wide, needles about as thick as they are wide (Stenberg 1999, Pokorny 2004). Scots pine:
/// 7.8 pairs on a centimetre, most of them 30 to 50 mm long (Silva Fennica).
struct Habit {
    /// Needles (or pairs of them) by unit of shoot.
    crowd: f32,
    long: (f32, f32),
    /// Between a needle and its shoot.
    lean: f32,
    half: f32,
    /// What a twig grows in one year, and for how many a needle stays.
    year: f32,
    keeps: f32,
    pair: f32,
    wood: (f32, f32),
}
const SPRUCE: Habit = Habit {
    crowd: 1.5,
    long: (19.0, 3.4),
    lean: 0.97,
    half: 0.60,
    year: 92.0,
    keeps: 6.0,
    pair: 0.0,
    wood: (1.65, 1.0),
};
const PINE: Habit = Habit {
    crowd: 0.68,
    long: (52.0, 13.0),
    lean: 0.62,
    half: 0.74,
    year: 150.0,
    keeps: 3.0,
    pair: 0.16,
    wood: (2.9, 1.9),
};

fn mix(a: f32, b: f32, t: f32) -> f32 {
    a + (b - a) * t
}

struct Shoot {
    line: Vec<Vec3>,
    long: f32,
    node: Option<f32>,
    old: f32,
}
impl Shoot {
    fn at(&self, t: f32) -> (Vec3, Vec3) {
        let s = t * (self.line.len() - 1) as f32;
        let k = (s as usize).min(self.line.len() - 2);
        let d = self.line[k + 1] - self.line[k];
        (self.line[k] + d * (s - k as f32), d.normalize())
    }
}

/// The twig of a family of [`crate::stand`]: spruce, beech or pine.
pub fn twig(family: usize) -> Twig {
    let dice = &mut Dice::new(90187 + family as u64);
    match family {
        1 => leafy(dice),
        _ => needled(
            if family == 0 { &SPRUCE } else { &PINE },
            family == 0,
            HANG[family],
            dice,
        ),
    }
}

fn needled(habit: &Habit, spruce: bool, hang: f32, dice: &mut Dice) -> Twig {
    let mut out = Twig::default();
    // A shoot is bent forward: it leaves at `from` to its bearer and ends closer to the direction of that one. It hangs, the more so the further it is out.
    let shoot =
        |foot: Vec3, heading: f32, long: f32, turns: (f32, f32), tilt: f32, node: f32, old: f32| {
            let steps = ((long / 24.0).round() as usize).max(2);
            let step = long / steps as f32;
            let mut p = foot;
            let mut line = vec![p];
            for i in 0..steps {
                let a = heading + mix(turns.0, turns.1, (i as f32 + 0.5) / steps as f32);
                p.x += a.sin() * tilt.cos() * step;
                p.y += a.cos() * tilt.cos() * step;
                p.z = -hang * p.x.abs() + tilt.sin() * step * (i + 1) as f32;
                line.push(p);
            }
            Shoot {
                line,
                long,
                node: Some(node),
                old,
            }
        };
    let mut shoots = vec![Shoot {
        line: vec![Vec3::Y, Vec3::Y * END],
        long: END - 1.0,
        node: None,
        old: 0.0,
    }];
    if spruce {
        // A pair of strong laterals under the bud of each year, weaker ones between, and side shoots on what is three years old.
        let (mut k, mut n) = (1.0, 0);
        while END - habit.year * k > 24.0 {
            let strong = (54.0f32 + 40.0 * (k - 1.0)).min(168.0);
            for (behind, share) in [
                (0.0, 1.0),
                (0.02, 1.0),
                (0.30, 0.60),
                (0.44, 0.66),
                (0.62, 0.56),
                (0.78, 0.62),
            ] {
                let y = END - habit.year * (k + behind) + 3.5 * dice.sign();
                if y < 10.0 {
                    continue;
                }
                // In turn to its left and to its right.
                let side = if n % 2 == 0 { 1.0 } else { -1.0 };
                n += 1;
                let from = 1.12 + 0.09 * dice.sign();
                let long = strong * share * dice.between(0.84, 1.16);
                let long = long.min((CENTRE - 15.0) / (from - 0.12).sin()).max(20.0);
                let lateral = shoot(
                    Vec3::Y * y,
                    0.0,
                    long,
                    (side * from, side * (from - 0.30)),
                    0.21 * dice.sign(),
                    y,
                    k - 1.0,
                );
                if long > 76.0 {
                    for t in [0.34, 0.52, 0.70] {
                        if dice.draw() < 0.84 {
                            let (p, d) = lateral.at(t);
                            let on = dice.sign().signum();
                            let long = long * (0.42 - 0.24 * t) * dice.between(0.8, 1.2);
                            shoots.push(shoot(
                                p,
                                d.x.atan2(d.y),
                                long,
                                (on * 0.92, on * 0.62),
                                0.18 * dice.sign(),
                                y,
                                (k - 2.0).max(0.0),
                            ));
                        }
                    }
                }
                shoots.push(lateral);
            }
            k += 1.0;
        }
    }
    for (which, s) in shoots.iter().enumerate() {
        let main = which == 0;
        let n = (s.long * habit.crowd).round() as usize;
        let (phase, tone) = (TAU * dice.draw(), dice.between(0.33, 0.46));
        for i in 0..n {
            let t = (i as f32 + dice.draw()) / n as f32;
            let back = if main {
                (1.0 - t) * s.long / habit.year
            } else {
                s.old * 0.5 + 1.0 - t
            };
            // What is old has lost its needles, a few each year at first.
            if dice.draw() > 1.25 - back / habit.keeps * 0.62 || !main && t * s.long < 3.0 {
                continue;
            }
            let (at, d) = s.at(t);
            // Around the shoot by the golden angle, and from below to its sides.
            let round = phase + i as f32 * 2.39996 + 0.25 * dice.sign();
            let mut up = round.sin();
            let across = if round.cos() < 0.0 { -1.0 } else { 1.0 };
            if spruce && up < -0.25 {
                up = -0.25 - 0.45 * (dice.draw() * (up + 0.25).abs());
            }
            let aside = across * (1.0 - up * up).sqrt();
            let flat = d.truncate().length().max(1e-6);
            let u = Vec3::new(d.y / flat, -d.x / flat, 0.0);
            let v = u.cross(d);
            // Those above lie closer to the shoot. The last ones close over the bud.
            let last = (1.0 - (1.0 - t) * s.long / 16.0).max(0.0);
            let lean = (habit.lean + 0.12 * dice.sign() - 0.20 * up.max(0.0)) * (1.0 - 0.55 * last);
            let long = (habit.long.0 + habit.long.1 * dice.sign()) * (1.0 - 0.12 * last);
            let go = d * lean.cos() + (u * aside - v * up) * lean.sin();
            // Those of the year are paler than the older ones.
            let tone = tone + 0.05 * dice.sign() + 0.06 * t + if back < 0.9 { 0.09 } else { 0.0 };
            for side in if habit.pair > 0.0 {
                &[-1.0f32, 1.0][..]
            } else {
                &[0.0][..]
            } {
                out.needles.push(Needle {
                    at,
                    to: (go + habit.pair * side * (u * up + v * aside)).normalize(),
                    out: u * aside - v * up,
                    long: if *side == 0.0 {
                        long
                    } else {
                        long * (1.0 + 0.06 * dice.sign())
                    },
                    w: habit.half * dice.between(0.88, 1.12),
                    node: s.node.unwrap_or(at.y),
                    tone: tone + 0.03 * side,
                    bend: -aside * long * 0.10,
                    turn: TAU * dice.draw(),
                });
            }
        }
        let thin = if main { 1.0 } else { 0.72 };
        // The twig itself is cut where a stretch of it can end.
        let line: Vec<Vec3> = if main {
            (0..39)
                .map(|i| Vec3::Y * mix(1.0, END, i as f32 / 38.0))
                .collect()
        } else {
            s.line.clone()
        };
        let m = (line.len() - 1) as f32;
        for (i, p) in line.windows(2).enumerate() {
            let r = [i, i + 1].map(|i| thin * mix(habit.wood.0, habit.wood.1, i as f32 / m));
            out.wood.push(Stick {
                ends: [p[0], p[1]],
                r,
                node: s.node.unwrap_or(0.5 * (p[0].y + p[1].y)),
                bud: false,
            });
        }
        // The buds of next year, in their brown scales.
        if main || s.long > 40.0 {
            let (p, d) = s.at(1.0);
            let (long, thick) = if spruce { (6.0, 1.75) } else { (13.0, 3.2) };
            for (a, b, w, r) in [(0.0, 0.42, 0.55, 1.0), (0.42, 1.0, 1.0, 0.12)] {
                out.wood.push(Stick {
                    ends: [p + d * long * a, p + d * long * b],
                    r: [thick * w, thick * r],
                    node: s.node.unwrap_or(p.y - 1.0),
                    bud: true,
                });
            }
        }
    }
    out
}

/// A beech: one leaf on each side in turn. The last ones point ahead, those behind them to the side.
fn leafy(dice: &mut Dice) -> Twig {
    let mut out = Twig::default();
    for i in 0..38 {
        let [a, b] = [i, i + 1].map(|i| mix(1.0, END, i as f32 / 38.0));
        out.wood.push(Stick {
            ends: [Vec3::Y * a, Vec3::Y * b],
            r: [mix(2.0, 0.9, a / END), mix(2.0, 0.9, b / END)],
            node: 0.5 * (a + b),
            bud: false,
        });
    }
    let (mut back, mut side) = (3.0f32, 1.0);
    while back < END - 6.0 {
        let y = END - back;
        let a = -side * (0.28 + 0.68 * (back / 75.0).min(1.0) + 0.08 * dice.sign());
        let long = dice.between(88.0, 114.0) * mix(0.78, 1.0, (back / 40.0).min(1.0));
        // It lies as the twig does, to its side and a little down, and is turned a little.
        let flat = Vec3::new(-a.sin(), a.cos(), 0.0);
        let pitch = -(HANG[1] * flat.x.abs()).atan() + 0.24 * dice.sign();
        let to = flat * pitch.cos() + Vec3::Z * pitch.sin();
        let left = Vec3::Z.cross(to).normalize();
        let roll = 0.34 * dice.sign();
        let across = left * roll.cos() + to.cross(left) * roll.sin();
        let foot = Vec3::Y * y;
        let stalk = 0.13 * long;
        let at = foot + to * stalk - Vec3::Z * 0.2;
        out.wood.push(Stick {
            ends: [foot, at],
            r: [1.15, 0.75],
            node: y,
            bud: false,
        });
        out.blades.push(Blade {
            at,
            to,
            side: across,
            long: long - stalk,
            half: 0.5 * leaf::BEECH.ratio * (long - stalk) * dice.between(0.92, 1.06),
            bow: dice.between(0.02, 0.20),
            fold: dice.between(0.08, 0.34),
            node: y,
            tone: dice.between(0.36, 0.58) + 0.20 * (1.0 - (back / 90.0).min(1.0)),
            kind: out.blades.len() % KINDS,
        });
        back += 8.0 + 30.0 * (back / 90.0).min(1.0) + 7.0 * dice.draw();
        side = -side;
    }
    out
}

/// How many leaves are solved for a twig: no two that are next to each other are the same.
pub const KINDS: usize = 2;
pub fn leaves() -> [Leaf; KINDS] {
    [3, 8].map(|seed| leaf::grow(leaf::BEECH, seed))
}

impl Blade {
    /// A place on it: `x` from one side of its picture to the other (−1 to 1), `t` from its foot to its tip.
    pub fn place(&self, x: f32, t: f32) -> Vec3 {
        let up = self.to.cross(self.side) * -1.0;
        let up = if up.z < 0.0 { -up } else { up };
        // Folded along its midrib, open again to its tip, and wavy from rib to rib at its edge.
        let lift = self.fold * x.abs() * self.half * (1.0 - 0.5 * t)
            + 0.05 * self.half * x * (9.0 * t + self.node).sin();
        self.at
            + self.to * self.long * t
            + self.side * (x * FRAME * self.half)
            + up * (lift - self.bow * self.long * t * t)
    }
    pub fn normal(&self, x: f32, t: f32) -> Vec3 {
        let e = 0.02;
        // In the crease it is as both halves are together.
        let across = (self.place(x + e, t) - self.place(x - e, t)).normalize();
        let along = (self.place(x, t + e) - self.place(x, t - e)).normalize();
        let n = across.cross(along).normalize();
        if n.z < 0.0 { -n } else { n }
    }
}

/// A twig as triangles, in metres from its end: that is at 0, and the rest of it is at y < 0.
#[derive(Clone, Debug, Default)]
pub struct Shape {
    pub at: Vec<Vec3>,
    /// Where on the main stem that stands which the point is of: below 0.
    pub node: Vec<f32>,
    /// What it is (−1 wood, 0 a needle, 1 and up a broad leaf, by its kind), where on it (across, −1 to 1, and along, 0 to 1), and the tone of its tissue.
    pub organ: Vec<[f32; 4]>,
    /// Which way a broad leaf looks there.
    pub normal: Vec<Vec3>,
    pub index: Vec<u32>,
}

/// Light seldom gets down to the foot of a needle, between the others: its tissue is written lower there.
const SHADE: f32 = 0.60;
/// Where a leaf is cut into triangles, from its foot to its tip.
const ROWS: [f32; 6] = [0.0, 0.2, 0.42, 0.65, 0.85, 1.0];

impl Twig {
    pub fn shape(&self) -> Shape {
        let mut out = Shape::default();
        let mut point = |p: Vec3, organ: [f32; 4], normal: Vec3, node: f32| {
            out.at.push((p - Vec3::Y * END) / SCALE);
            out.node.push((node.min(END - 0.5) - END) / SCALE);
            out.organ.push(organ);
            out.normal.push(normal);
            out.at.len() as u32 - 1
        };
        let frame = |d: Vec3| {
            let flat = d.truncate().length();
            let u = if flat > 0.05 {
                Vec3::new(d.y / flat, -d.x / flat, 0.0)
            } else {
                Vec3::X
            };
            (u, d.cross(u))
        };
        // A beech shows the wood of its twigs between the leaves: what draws the tree draws that, as round as it is, and here are their stalks.
        let bare = !self.blades.is_empty();
        for w in self.wood.iter().filter(|w| !(bare && w.ends[1].x == 0.0)) {
            let (u, v) = frame((w.ends[1] - w.ends[0]).normalize());
            let mut ring = [[0; 2]; 3];
            for (i, r) in ring.iter_mut().enumerate() {
                let (s, c) = (TAU * i as f32 / 3.0).sin_cos();
                *r = [0, 1].map(|e| {
                    let tone = if w.bud {
                        0.52 + 0.04 * e as f32
                    } else {
                        0.78 + 0.04 * e as f32 + 0.14 * s
                    };
                    point(
                        w.ends[e] + (u * c + v * s) * w.r[e],
                        [-1.0, 0.0, e as f32, tone],
                        Vec3::ZERO,
                        w.node,
                    )
                });
            }
            for i in 0..3 {
                let (a, b) = (ring[i], ring[(i + 1) % 3]);
                out.index.extend([a[0], b[0], a[1], b[0], b[1], a[1]]);
            }
        }
        // A needle is a strip that turns on its way: as wide from everywhere, and not a blade.
        for n in &self.needles {
            let (u, v) = frame(n.to);
            let mut k = [0; 4];
            for (e, (wide, turn)) in [(1.0, n.turn), (0.42, n.turn + 1.05)]
                .into_iter()
                .enumerate()
            {
                for (s, side) in [-1.0f32, 1.0].into_iter().enumerate() {
                    let p = n.at
                        + n.to * n.long * e as f32
                        + (u * turn.cos() + v * turn.sin()) * n.w * wide * side;
                    k[2 * e + s] = point(
                        p,
                        [
                            0.0,
                            side,
                            e as f32,
                            n.tone * mix(SHADE, 1.0, e as f32) + 0.03 * side,
                        ],
                        Vec3::ZERO,
                        n.node,
                    );
                }
            }
            out.index.extend([k[0], k[1], k[2], k[1], k[3], k[2]]);
        }
        for b in &self.blades {
            let first = out.at.len() as u32;
            let mut point = |p: Vec3, organ: [f32; 4], normal: Vec3| {
                out.at.push((p - Vec3::Y * END) / SCALE);
                out.node.push((b.node.min(END - 0.5) - END) / SCALE);
                out.organ.push(organ);
                out.normal.push(normal);
            };
            for t in ROWS {
                for x in [-1.0, 0.0, 1.0] {
                    point(
                        b.place(x, t),
                        [1.0 + b.kind as f32, x, t, b.tone],
                        b.normal(x, t),
                    );
                }
            }
            for r in 0..ROWS.len() as u32 - 1 {
                for c in 0..2 {
                    let k = first + 3 * r + c;
                    out.index.extend([k, k + 1, k + 3, k + 1, k + 4, k + 3]);
                }
            }
        }
        out
    }

    /// Its picture, [`WIDE`] by [`TALL`], four bytes a texel: which way it looks (to the side, along the twig), its tissue, and how much of the texel is covered. All
    /// are as much as is covered, so that any mean of them is right. Low tissue is wood, then come veins, the full-grown leaf, and the pale new one.
    pub fn picture(&self, leaves: &[Picture]) -> Vec<u8> {
        let mut canvas = Canvas(vec![[0.0; 4]; WIDE * TALL]);
        self.paint(&mut canvas, CENTRE, false, leaves);
        if self.blades.is_empty() && self.wood.iter().any(|w| w.ends[1].z.abs() > 4.0) {
            self.paint(&mut canvas, BESIDE, true, leaves);
        }
        canvas.0.iter().flatten().map(|v| v.round() as u8).collect()
    }

    /// Seen along z, or from its side with up to the right, from the back to the front.
    fn paint(&self, canvas: &mut Canvas, middle: f32, beside: bool, leaves: &[Picture]) {
        let project = |p: Vec3| {
            if beside {
                Vec3::new(middle + p.z, p.y, p.x)
            } else {
                Vec3::new(middle + p.x, p.y, p.z)
            }
        };
        enum Part<'a> {
            Line(Line),
            Blade(&'a Blade),
        }
        let mut all: Vec<(f32, Part)> = vec![];
        for n in &self.needles {
            let (a, b) = (project(n.at), project(n.at + n.to * n.long));
            let depth = 0.7 * a.z + 0.3 * b.z + if b.z > a.z { 0.5 } else { -0.5 };
            let facing = 0.72 * Vec2::new(if beside { n.out.z } else { n.out.x }, n.out.y);
            let bend = if beside { 0.0 } else { n.bend };
            all.push((
                depth,
                Part::Line(Line {
                    a,
                    b,
                    r: [n.w, 0.42 * n.w],
                    tone: n.tone,
                    foot: SHADE,
                    bend,
                    roll: 0.9 * n.turn.sin(),
                    facing: Some(facing),
                }),
            ));
        }
        // Half of what stands around a shoot is in front of its wood.
        for w in &self.wood {
            let (a, b) = (project(w.ends[0]), project(w.ends[1]));
            let tone = if w.bud { 0.03 } else { 0.08 };
            all.push((
                0.5 * (a.z + b.z),
                Part::Line(Line {
                    a,
                    b,
                    r: w.r,
                    tone,
                    foot: 0.86,
                    bend: 0.0,
                    roll: 0.0,
                    facing: None,
                }),
            ));
        }
        let small: Vec<Picture> = leaves.iter().map(|l| l.half().half()).collect();
        for b in &self.blades {
            all.push((project(b.place(0.0, 0.5)).z, Part::Blade(b)));
        }
        all.sort_by(|a, b| a.0.total_cmp(&b.0));
        for (_, part) in all {
            match part {
                Part::Line(l) => canvas.line(&l),
                Part::Blade(b) => canvas.blade(b, &small[b.kind], middle),
            }
        }
    }
}

struct Line {
    a: Vec3,
    b: Vec3,
    r: [f32; 2],
    tone: f32,
    /// How much of its tone there is where it starts.
    foot: f32,
    bend: f32,
    roll: f32,
    /// What it leans to as part of something round.
    facing: Option<Vec2>,
}
struct Canvas(Vec<[f32; 4]>);
impl Canvas {
    fn dot(&mut self, x: i32, y: i32, cover: f32, lean: Vec2, tone: f32) {
        if x < 2 || x >= WIDE as i32 - 2 || y < 0 || y >= TALL as i32 - 2 || cover <= 0.0 {
            return;
        }
        let texel = &mut self.0[y as usize * WIDE + x as usize];
        for (t, v) in
            texel
                .iter_mut()
                .zip([0.5 + 0.5 * lean.x, 0.5 + 0.5 * lean.y, tone.max(0.0), 1.0])
        {
            *t = *t * (1.0 - cover) + 255.0 * cover * v;
        }
    }
    /// Cut across along the axis that it follows most.
    fn line(&mut self, l: &Line) {
        let d = (l.b - l.a).truncate();
        let long = d.length();
        if long < 1.5 {
            return;
        }
        let dir = d / long;
        let steep = dir.y.abs() > dir.x.abs();
        let (axis, cross) = if steep {
            (dir.y, dir.x)
        } else {
            (dir.x, dir.y)
        };
        let (u, v) = if steep {
            (l.a.y, l.a.x)
        } else {
            (l.a.x, l.a.y)
        };
        let bend = l.bend * long / 40.0;
        let n = (long * axis).abs().ceil() as i32;
        for i in 0..=n {
            let p = u.round() as i32 + i * axis.signum() as i32;
            let t = ((p as f32 - u) / (long * axis)).clamp(0.0, 1.0);
            let centre = v + cross * long * t + if steep { -bend } else { bend } * t * t / axis;
            let radius = mix(l.r[0], l.r[1], t);
            let r = (radius + 0.5) / axis.abs();
            for j in (centre - r).ceil() as i32..=(centre + r).floor() as i32 {
                let off = (j as f32 - centre) * axis * if steep { -1.0 } else { 1.0 };
                let cover = (radius + 0.5 - off.abs()).clamp(0.0, 1.0);
                let ridge = 0.68 * off / (radius + 0.4) + l.roll * (t - 0.35);
                let own = Vec2::new(-dir.y, dir.x) * ridge;
                let lean = l.facing.map_or(own, |f| {
                    let n = f + 0.35 * own;
                    n / n.length().max(1.0)
                });
                let (x, y) = if steep { (j, p) } else { (p, j) };
                self.dot(x, y, cover, lean, l.tone * mix(l.foot, 1.0, t));
            }
        }
    }
    /// A leaf as it is seen from above, texel by texel, from the triangles that the near one has.
    fn blade(&mut self, b: &Blade, leaf: &Picture, middle: f32) {
        let mut hit: std::collections::BTreeMap<(i32, i32), (f32, Vec2, f32)> = Default::default();
        // Four by four places in each texel, asked the other way: a net on the leaf that is finer than that.
        let (nx, ny) = (
            (2.0 * b.half * FRAME * 4.0) as usize,
            (b.long * 4.0) as usize,
        );
        for j in 0..ny {
            let t = (j as f32 + 0.5) / ny as f32;
            // The frame of the leaf changes slowly.
            let frames = [-0.5, 0.5].map(|x| {
                let n = b.normal(x, t);
                let along = (b.to - n * n.dot(b.to)).normalize();
                (n, b.side, along)
            });
            for i in 0..nx {
                let x = 2.0 * (i as f32 + 0.5) / nx as f32 - 1.0;
                let p = b.place(x, t);
                let k = leaf.at(x, t);
                if leaf.cover[k] < 0.01 {
                    continue;
                }
                let (n, side, along) = frames[(x > 0.0) as usize];
                let [lx, ly] = leaf.lean[k];
                let up = (1.0 - lx * lx - ly * ly).max(0.0).sqrt();
                let look = n * up + side * lx + along * ly;
                // The piece of a picture that shows it hangs down to its sides already.
                let lean = Vec2::new(look.x - HANG[1] * p.x.signum() * look.z, look.y);
                // A vein is paler, and the midrib is almost wood.
                let tone = (b.tone + 0.10 * t) * (1.0 - 0.50 * leaf.vein[k].min(1.0));
                let w = leaf.cover[k];
                let e = hit
                    .entry(((middle + p.x).round() as i32, p.y.round() as i32))
                    .or_default();
                e.0 += w;
                e.1 += w * lean;
                e.2 += w * tone.max(0.20);
            }
        }
        // So many places are in a texel that is all of the leaf.
        let whole = (nx * ny) as f32 / (2.0 * b.half * FRAME * b.long);
        for ((x, y), (w, lean, tone)) in hit {
            self.dot(x, y, (w / whole * 1.08).min(1.0), lean / w, tone / w);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Everything stands on wood: each needle on the stem or on a shoot, each blade on its stalk, each stalk on the stem.
    #[test]
    fn nothing_floats() {
        for family in 0..3 {
            let twig = twig(family);
            let near = |p: Vec3, s: &Stick| {
                let d = s.ends[1] - s.ends[0];
                let t = ((p - s.ends[0]).dot(d) / d.length_squared()).clamp(0.0, 1.0);
                p.distance(s.ends[0] + d * t)
            };
            let main = |p: Vec3| p.truncate().x.hypot(p.z) < 1e-3 && p.y <= END;
            for (k, n) in twig.needles.iter().enumerate().step_by(7) {
                assert!(
                    main(n.at)
                        || twig
                            .wood
                            .iter()
                            .any(|s| s.node == n.node && near(n.at, s) < 0.01),
                    "needle {k} of {family}"
                );
            }
            for b in &twig.blades {
                assert!(
                    twig.wood
                        .iter()
                        .any(|s| s.node == b.node && s.ends[1] == b.at && main(s.ends[0]))
                );
            }
            for (k, s) in twig.wood.iter().enumerate() {
                let on = |(j, o): (usize, &Stick)| {
                    j != k && o.node == s.node && near(s.ends[0], o) < 0.01
                };
                assert!(
                    main(s.ends[0]) || twig.wood.iter().enumerate().any(on),
                    "wood {k} of {family}"
                );
            }
        }
    }

    /// Spruce: 13 to 31 needles on a centimetre, a brush 2.2 to 3.1 cm wide. Pine: 7.8 pairs on a centimetre of what is young.
    #[test]
    fn as_they_were_measured() {
        let (spruce, pine) = (twig(0), twig(2));
        let long: f32 = spruce
            .wood
            .iter()
            .filter(|w| !w.bud)
            .map(|w| w.ends[0].distance(w.ends[1]))
            .sum();
        let crowd = spruce.needles.len() as f32 / long * 0.01 * SCALE;
        assert!(
            (13.0..31.0).contains(&crowd),
            "{crowd} needles on a centimetre"
        );
        let mut wide: Vec<f32> = (spruce
            .needles
            .iter()
            .filter(|n| n.at.x == 0.0 && n.at.z == 0.0))
        .map(|n| (n.at + n.to * n.long).x.hypot((n.at + n.to * n.long).z) * 2.0 / SCALE)
        .collect();
        wide.sort_by(f32::total_cmp);
        let wide = wide[wide.len() * 9 / 10];
        assert!((0.022..0.031).contains(&wide), "{wide} m across");
        let young = pine
            .needles
            .iter()
            .filter(|n| END - n.at.y < 0.12 * SCALE)
            .count() as f32
            / 2.0
            / 12.0;
        assert!((7.0..8.8).contains(&young), "{young} pairs on a centimetre");
    }

    /// The picture of a beech is of the leaves that stand near the eye, veins and all.
    #[test]
    fn a_picture_of_the_same_leaves() {
        let twig = twig(1);
        let leaves = leaves().map(|l| l.picture(256, 384));
        let picture = twig.picture(&leaves);
        let mut off = 0;
        for b in &twig.blades {
            for (x, t) in [(0.0, 0.5), (0.5, 0.4), (-0.5, 0.4)] {
                let p = b.place(x, t);
                let k = (p.y.round() as usize) * WIDE + (CENTRE + p.x).round() as usize;
                off += (picture[4 * k + 3] < 200) as usize;
            }
        }
        assert_eq!(off, 0);
        let covered =
            picture.chunks(4).filter(|t| t[3] > 128).count() as f32 / (WIDE * TALL) as f32;
        assert!((0.12..0.45).contains(&covered), "{covered}");
        let shape = twig.shape();
        assert_eq!(shape.index.len() / 3, 26 * twig.blades.len());
        assert!(
            shape
                .normal
                .iter()
                .zip(&shape.organ)
                .all(|(n, o)| (o[0] > 0.0) == (n.length() > 0.9))
        );
    }
}
