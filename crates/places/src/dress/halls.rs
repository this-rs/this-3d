//! The dressing of vaulted halls. Their shape is that of [`crate::halls`], that physics bumps into as well; the
//! mason ([`crate::mason`]) covers it stone by stone: walls in courses, openings with voussoirs, vaults on crossed
//! ribs, pillars with shafts, paving, worn steps. Then they are lit and furnished.
//!
//! What is higher than the cut goes away when the halls are seen from above, where the rock is black.

use super::cave::{block, doorway, envelope, torch};
use super::props::{CHANDELIER, banner, barrel, brazier, chandelier, crate_};
use super::{Beam, Dressing, Kind, Lamp, Levels, Matter, Part, Seen, Spot, Surface, of_fire};
use crate::age::{Aged, PITCH, Past};
use crate::everywhere;
use crate::halls::{
    Arch, BARREL, Corridor, DAIS, GATE, Halls, Middle, PASSAGE, PEDESTAL, Room, TREAD, VOUSSOIRS,
    What,
};
use crate::mason::{Cutting, Line, Mason, Ring, beds};
use crate::noise::{Dice, hash, unit, value3};
use crate::shapes::{Mesh, STRIDE, tube};
use glam::Vec3;
use std::f32::consts::TAU;

/// The height above the floor where the walls are cut when they are seen from above.
const CUT: f32 = 2.7;
/// The top of the plinth, and how far it comes out.
const PLINTH: (f32, f32) = (0.52, 0.05);
/// How far a wall goes behind the one it meets, and a floor under its walls: neither is quite straight, and the void would show between them.
const LAP: f32 = 0.06;
/// How far, from the edge of a room, its stones are shown with their edges.
const NEAR: f32 = 11.0;
/// How high a torch is held on the wall, and how many of them a set of halls lights at most.
const TORCH: f32 = 1.75;
const FIRES: usize = 120;

/// A stone for each name of `halls::STONES`: the colour of the walls, then how dressed stone and the floor differ from it.
struct Tints {
    wall: [f32; 3],
    dressed: Vec3,
    floor: Vec3,
    roughness: f32,
}
const TINTS: [Tints; 4] = [
    Tints {
        wall: [0.225, 0.22, 0.215],
        dressed: Vec3::new(1.22, 1.2, 1.16),
        floor: Vec3::new(0.84, 0.82, 0.8),
        roughness: 0.84,
    },
    Tints {
        wall: [0.35, 0.312, 0.262],
        dressed: Vec3::new(1.16, 1.15, 1.13),
        floor: Vec3::new(0.7, 0.72, 0.75),
        roughness: 0.86,
    },
    Tints {
        wall: [0.38, 0.235, 0.145],
        dressed: Vec3::new(1.12, 1.18, 1.25),
        floor: Vec3::new(0.78, 0.84, 0.92),
        roughness: 0.9,
    },
    Tints {
        wall: [0.098, 0.098, 0.105],
        dressed: Vec3::new(2.1, 2.0, 1.85),
        floor: Vec3::new(1.15, 1.12, 1.08),
        roughness: 0.74,
    },
];

/// The profiles that the ribs follow (beside, in front), from left to right.
const RIB: [[f32; 2]; 9] = [
    [-0.13, -0.04],
    [-0.126, 0.056],
    [-0.072, 0.08],
    [-0.053, 0.14],
    [0.0, 0.188],
    [0.053, 0.14],
    [0.072, 0.08],
    [0.126, 0.056],
    [0.13, -0.04],
];
const TRANSVERSE: [[f32; 2]; 10] = [
    [-0.21, -0.04],
    [-0.203, 0.08],
    [-0.152, 0.098],
    [-0.138, 0.135],
    [-0.103, 0.17],
    [0.103, 0.17],
    [0.138, 0.135],
    [0.152, 0.098],
    [0.203, 0.08],
    [0.21, -0.04],
];
const WALL_RIB: [[f32; 2]; 7] = [
    [-0.12, -0.02],
    [-0.115, 0.05],
    [-0.07, 0.085],
    [0.0, 0.095],
    [0.07, 0.085],
    [0.115, 0.05],
    [0.12, -0.02],
];
/// What frames an opening: from the inside of the opening to the face of the wall.
const OPENING: [[f32; 2]; 11] = [
    [-0.015, -0.14],
    [-0.015, 0.0],
    [0.0, 0.032],
    [0.045, 0.07],
    [0.09, 0.052],
    [0.115, 0.05],
    [0.145, 0.082],
    [0.23, 0.09],
    [0.29, 0.082],
    [VOUSSOIRS, 0.035],
    [VOUSSOIRS + 0.005, -0.03],
];
/// The string course where the vault of a corridor springs.
const STRING_COURSE: [[f32; 2]; 11] = [
    [-0.12, -0.02],
    [-0.115, 0.012],
    [-0.075, 0.03],
    [-0.06, 0.026],
    [-0.052, 0.05],
    [-0.02, 0.068],
    [-0.012, 0.075],
    [0.03, 0.075],
    [0.034, 0.07],
    [0.075, 0.012],
    [0.08, -0.02],
];

/// What frames an oculus: from the inside of the shaft to the web, its two edges go up and are lost in the masonry.
const OCULUS: [[f32; 2]; 13] = [
    [-0.21, -0.5],
    [-0.21, 0.02],
    [-0.19, 0.06],
    [-0.15, 0.075],
    [-0.13, 0.11],
    [-0.09, 0.135],
    [0.08, 0.135],
    [0.115, 0.11],
    [0.13, 0.075],
    [0.17, 0.06],
    [0.2, 0.03],
    [0.205, 0.0],
    [0.205, -0.55],
];
/// The radius where this frame runs, and the height of the shaft above it.
const SHAFT: (f32, f32) = (0.99, 1.5);

/// An arch laid out: its point and its normal at each length from its spring.
struct Curve {
    p: Vec<([f32; 2], [f32; 2])>,
    l: f32,
    rise: f32,
}
impl Curve {
    fn new(a: Arch) -> Self {
        Curve {
            p: a.evenly(48),
            l: a.length(),
            rise: a.rise,
        }
    }
    fn at(&self, l: f32) -> ([f32; 2], [f32; 2]) {
        // Both half webs (and their actual recessed mortar edges) meet
        // at one canonical crown. Pointed arches have different limiting
        // face normals on the two halves; offsetting their joint outlines
        // along those normals pulls them apart by millimetres. Use the
        // common crown point and bisector only at the shared edge, not
        // on the sculpted stone faces, and keep the physical shaft cut.
        if l >= self.l {
            return ([0.0, self.rise], [0.0, -1.0]);
        }
        let t = (l / self.l).clamp(0.0, 1.0) * (self.p.len() - 1) as f32;
        let i = (t as usize).min(self.p.len() - 2);
        let (f, a, b) = (t - i as f32, self.p[i], self.p[i + 1]);
        let m = |x: [f32; 2], y: [f32; 2]| [x[0] + (y[0] - x[0]) * f, x[1] + (y[1] - x[1]) * f];
        (m(a.0, b.0), m(a.1, b.1))
    }
    /// The length where the arch reaches this height.
    fn at_height(&self, y: f32) -> f32 {
        let i = self
            .p
            .partition_point(|p| p.0[1] < y)
            .clamp(1, self.p.len() - 1);
        let (a, b) = (self.p[i - 1].0[1], self.p[i].0[1]);
        (i as f32 - 1.0 + ((y - a) / (b - a).max(1e-6)).clamp(0.0, 1.0)) / (self.p.len() - 1) as f32
            * self.l
    }
}

/// A point of the plan, `long` on this axis and `across` on the other, at this height.
fn spot_at(axis: usize, long: f32, y: f32, across: f32) -> Vec3 {
    if axis == 0 {
        Vec3::new(long, y, across)
    } else {
        Vec3::new(across, y, long)
    }
}

/// Conform the actual mortar border at a shared crown to the union of
/// both webs' existing edge vertices, before weathering moves them. Along
/// a straight crown two different sets of collinear vertices would meet
/// before ageing; afterwards a nonlinear wear field bends their chords
/// differently. Split only actual edges of these webs, at the exact
/// opposing vertices; nothing spans an aperture or a missing stone.
fn conform_crown(mesh: &mut Mesh, since: (u32, usize), axis: usize, on: impl Fn(Vec3) -> bool) {
    let mut shared: Vec<_> = (since.0..mesh.count())
        .map(|i| mesh.place(i))
        .filter(|&p| on(p))
        .collect();
    shared.sort_by(|a, b| a[axis].total_cmp(&b[axis]));
    shared.dedup_by(|a, b| a[axis] == b[axis]);
    if shared.len() < 3 {
        return;
    }
    let old = mesh.indices.split_off(since.1);
    for &tri in old.as_chunks::<3>().0 {
        let edge = (0..3).find_map(|k| {
            let a = mesh.place(tri[k]);
            let b = mesh.place(tri[(k + 1) % 3]);
            (on(a) && on(b) && a[axis] != b[axis]).then_some((k, a, b))
        });
        let Some((k, a, b)) = edge else {
            mesh.indices.extend(tri);
            continue;
        };
        let (lo, hi) = (a[axis].min(b[axis]), a[axis].max(b[axis]));
        let start = shared.partition_point(|p| p[axis] <= lo);
        let end = shared.partition_point(|p| p[axis] < hi);
        if start >= end {
            mesh.indices.extend(tri);
            continue;
        }
        let u = tri[k];
        let v = tri[(k + 1) % 3];
        let opposite = tri[(k + 2) % 3];
        let (u0, v0) = (u as usize * STRIDE, v as usize * STRIDE);
        let mut previous = u;
        for i in 0..end - start {
            let p = shared[if a[axis] < b[axis] {
                start + i
            } else {
                end - i - 1
            }];
            let t = (p[axis] - a[axis]) / (b[axis] - a[axis]);
            let mut attributes: [f32; STRIDE] = std::array::from_fn(|j| {
                let a = mesh.vertices[u0 + j];
                let b = mesh.vertices[v0 + j];
                a + (b - a) * t
            });
            attributes[..3].copy_from_slice(&p.to_array());
            let n = Vec3::from_slice(&attributes[3..6]).normalize_or(Vec3::NEG_Y);
            attributes[3..6].copy_from_slice(&n.to_array());
            let next = mesh.count();
            mesh.vertices.extend(attributes);
            mesh.indices.extend([previous, next, opposite]);
            previous = next;
        }
        mesh.indices.extend([previous, v, opposite]);
    }
}

/// A torch: where the wall is, and which way it comes out.
#[derive(Debug, Clone, Copy)]
struct Fire {
    p: Vec3,
    outward: Vec3,
}
impl Fire {
    fn flame(&self) -> Vec3 {
        self.p + self.outward * 0.52 + Vec3::Y * 0.36
    }
}

struct Cuttings {
    wall: Cutting,
    vault: Cutting,
    flag: Cutting,
    dressed: Vec3,
}

struct Site<'a> {
    b: &'a Halls,
    t: &'a Tints,
    w: Cuttings,
}

/// A wall of a room: from one end to the other along this axis, at `across`, turned toward `way`, its foot at `y`. Above the spring, a lunette
/// under each arch of the vault (their middles); the openings of the corridors (theirs).
struct Wall {
    axis: usize,
    along: [f32; 2],
    across: f32,
    way: f32,
    y: f32,
    spring: f32,
    arch: Arch,
    middles: Vec<f32>,
    openings: Vec<f32>,
    /// Whether a wall of the room has an opening, and what its courses are drawn with.
    pierced: bool,
    same: Dice,
}

/// What a room of the halls gives: its stones under the cut, those above.
struct Piece {
    low: Mesh,
    high: Mesh,
    far: [Mesh; 2],
}

impl Site<'_> {
    /// The openings of a wall of this room: where, along it.
    fn openings(&self, s: usize, axis: usize, high: bool) -> Vec<f32> {
        self.b
            .corridors
            .iter()
            .filter(|c| usize::from(!c.along_x) == 1 - axis && c.ends[usize::from(!high)] == s)
            .map(|c| c.across)
            .collect()
    }
    /// Lays a wall of this room, stone by stone.
    fn wall(
        &self,
        m: &mut Mason,
        &Wall {
            axis,
            along: [start, end],
            across,
            way,
            y,
            spring,
            arch,
            ref middles,
            ref openings,
            pierced,
            ref same,
        }: &Wall,
    ) {
        let n = spot_at(axis, 0.0, 0.0, way);
        let nu = self.w.wall;
        let seed = self.b.seed;
        let face = move |l: f32, h: f32| {
            let p = spot_at(axis, l, y + h, across);
            // No old wall is quite straight.
            let warp = 0.05 * (value3((p * 0.3).to_array(), seed ^ 0x3C) - 0.5);
            let plinth = if spring > BARREL.0 + 0.01 {
                PLINTH.1 * (1.0 - ((h - PLINTH.0) / 0.07).clamp(0.0, 1.0))
            } else {
                0.0
            };
            (p + n * (warp + plinth), n)
        };
        let opens = Arch {
            half: PASSAGE / 2.0 + 0.2,
            rise: BARREL.1 + 0.2,
        };
        let wide = |h: f32| {
            if h < BARREL.0 {
                opens.half
            } else {
                opens.wide(h - BARREL.0)
            }
        };
        // (The courses of a room go on around it: its walls draw the same ones.)
        let mut same = same.clone();
        let vertex = BARREL.0 + opens.rise;
        let above = if pierced { vertex } else { CUT };
        let mut lines = beds(
            &mut same,
            -0.1,
            spring,
            &[PLINTH.0, PLINTH.0 + 0.07, CUT, above],
            0.34,
        );
        lines.extend(
            beds(&mut same, spring, spring + arch.rise, &[CUT, above], 0.34)
                .into_iter()
                .skip(1),
        );
        m.corner = Some(axis == 0);
        for w in lines.windows(2) {
            let (h0, h1) = (w[0], w[1]);
            m.up_high = h0 > CUT - 0.01;
            let lunettes: Vec<[f32; 4]> = if h1 < spring + 1e-3 {
                vec![[start, start, end, end]]
            } else {
                middles
                    .iter()
                    .map(|c| {
                        let (g, d) = (arch.wide(h0 - spring), arch.wide(h1 - spring));
                        [c - g, c - d, c + g, c + d]
                    })
                    .collect()
            };
            for [g0, g1, d0, d1] in lunettes {
                let mut left = [g0, g1];
                let (l0, l1) = (wide(h0 + 1e-3), wide(h1 - 1e-3));
                let mut holes: Vec<f32> = openings
                    .iter()
                    .copied()
                    .filter(|c| l0 > 0.0 && c + l0 > g0 && c - l0 < d0)
                    .collect();
                holes.sort_by(f32::total_cmp);
                for c in holes {
                    let right = [(c - l0).max(left[0]), (c - l1).max(left[1])];
                    m.course([h0, h1], left, right);
                    left = [(c + l0).min(d0), (c + l1).min(d1)];
                }
                m.course([h0, h1], left, [d0, d1]);
            }
        }
        m.lay(&face, &nu);
        m.corner = None;
        m.up_high = false;
    }
    /// A paved floor: its limits along this axis, then across.
    fn paving(&self, m: &mut Mason, axis: usize, [start, a]: [f32; 2], [t0, t1]: [f32; 2], y: f32) {
        let face = move |l: f32, t: f32| (spot_at(axis, l, y, t), Vec3::Y);
        m.pave(&face, [start, t0], [a, t1], &self.w.flag);
    }
    /// The vault of a room: its webs in courses, its ribs, its transverse arches, its bosses.
    fn vault(&self, m: &mut Mason, s: &Room, slender: f32, oculus: bool) {
        let (arches, b, high) = (s.arches(), s.bay(), s.y + s.spring);
        let curves = arches.map(Curve::new);
        let scaled = |p: &[[f32; 2]]| {
            p.iter()
                .map(|q| [q[0] * slender, q[1] * slender])
                .collect::<Vec<_>>()
        };
        let (rib, transverse, wall_rib) = (scaled(&RIB), scaled(&TRANSVERSE), scaled(&WALL_RIB));
        for j in 0..s.bays[1] {
            for i in 0..s.bays[0] {
                let c = [
                    s.min(0) + (i as f32 + 0.5) * b[0],
                    s.min(1) + (j as f32 + 0.5) * b[1],
                ];
                let pierced = oculus && 2 * i + 1 == s.bays[0] && 2 * j + 1 == s.bays[1];
                let marks = [
                    m.low.mark(),
                    m.high.mark(),
                    m.far[0].mark(),
                    m.far[1].mark(),
                ];
                for k in 0..2usize {
                    let (o, curve) = (1 - k, &curves[k]);
                    for way in [-1.0f32, 1.0] {
                        for end in [-1.0f32, 1.0] {
                            let face = |l: f32, r: f32| {
                                let ([x, h], [nx, nh]) = curve.at(r);
                                (
                                    spot_at(k, c[k] + way * x, high + h, l),
                                    spot_at(k, way * nx, nh, 0.0),
                                )
                            };
                            let cut = curve.at_height((CUT - s.spring).max(0.0));
                            for w in beds(&mut m.a, 0.0, curve.l, &[cut], 0.35).windows(2) {
                                m.up_high = w[0] > cut - 0.01;
                                let limits = |r: f32| {
                                    let [x, h] = curve.at(r).0;
                                    let mut v = arches[o].wide(h);
                                    // (A web stops at the edge of the oculus.)
                                    if pierced {
                                        v = v.max((SHAFT.0 * SHAFT.0 - x * x).max(0.0).sqrt());
                                    }
                                    [c[o] + end * v, c[o] + end * b[o] / 2.0]
                                };
                                let (p, q) = (limits(w[0]), limits(w[1]));
                                let (g, d) = if end > 0.0 {
                                    ([p[0], q[0]], [p[1], q[1]])
                                } else {
                                    ([p[1], q[1]], [p[0], q[0]])
                                };
                                m.course([w[0], w[1]], g, d);
                            }
                            m.lay(&face, &self.w.vault);
                        }
                    }
                }
                // Every web uses the same canonical crown offset. Its
                // independently bonded border subdivisions must agree too,
                // otherwise physical ageing reopens their common line.
                for k in 0..2usize {
                    let o = 1 - k;
                    let (axis, along) = (2 * k, 2 * o);
                    let [far_low, far_high] = &mut m.far;
                    for (n, mesh) in [&mut m.low, &mut m.high, far_low, far_high]
                        .into_iter()
                        .enumerate()
                    {
                        let depth = if n < 2 { self.w.vault.joint } else { 0.0 };
                        let crown = high + s.rise + depth;
                        conform_crown(mesh, marks[n], along, |p| {
                            p[axis] == c[k] && p.y == crown && (p[along] - c[o]).abs() <= b[o] / 2.0
                        });
                    }
                }
                m.up_high = true;
                // The ribs, from a corner of the bay to its boss.
                for sx in [-1.0f32, 1.0] {
                    for sz in [-1.0f32, 1.0] {
                        let p: Vec<Vec3> = arches[0]
                            .evenly(28)
                            .iter()
                            .map(|(q, _)| {
                                Vec3::new(
                                    c[0] + sx * q[0],
                                    high + q[1],
                                    c[1] + sz * arches[1].wide(q[1]),
                                )
                            })
                            .filter(|p| !pierced || (p.x - c[0]).hypot(p.z - c[1]) > SHAFT.0)
                            .collect();
                        let inside = Vec3::new(-sx * b[0], 0.0, -sz * b[1]).normalize();
                        let n = p.len();
                        m.follow(
                            &Line::new((0..n).map(|i| {
                                let t = (p[(i + 1).min(n - 1)] - p[i.saturating_sub(1)])
                                    .normalize_or(Vec3::Y);
                                let v = (inside * t.y
                                    - Vec3::Y * Vec3::new(t.x, 0.0, t.z).length())
                                .normalize_or(inside);
                                (p[i], t.cross(v).normalize_or(Vec3::X), v)
                            })),
                            0.46,
                            &rib,
                            0.012,
                            self.w.dressed,
                        );
                    }
                }
                if pierced {
                    // The oculus: its ring of voussoirs, and the shaft of stone that goes up to daylight.
                    let y = high + s.rise - 0.2;
                    let around = |r: f32, t: f32, y: f32| {
                        let (sin, cos) = t.sin_cos();
                        Vec3::new(c[0] + r * cos, y, c[1] + r * sin)
                    };
                    m.follow(
                        &Line::new((0..=48).map(|k| {
                            let t = k as f32 / 48.0 * TAU;
                            (
                                around(SHAFT.0, t, y),
                                Vec3::new(t.cos(), 0.0, t.sin()),
                                Vec3::NEG_Y,
                            )
                        })),
                        0.42,
                        &OCULUS,
                        0.012,
                        self.w.dressed,
                    );
                    let r = SHAFT.0 - 0.21;
                    // (All around, one comes back to the very point where one began.)
                    let cutting = Cutting {
                        turns: TAU * r / 48.0,
                        ..self.w.vault
                    };
                    let round = 48.0 * cutting.turns;
                    let face = |a: f32, h: f32| {
                        let a = if a >= round { 0.0 } else { a };
                        (
                            around(r, a / r, y + h),
                            Vec3::new(-(a / r).cos(), 0.0, -(a / r).sin()),
                        )
                    };
                    for w in beds(&mut m.a, 0.3, SHAFT.1, &[], 0.3).windows(2) {
                        m.course([w[0], w[1]], [0.0; 2], [round; 2]);
                    }
                    m.lay(&face, &cutting);
                } else if !s.crossing() {
                    m.turn(
                        Vec3::new(c[0], high + s.rise, c[1]),
                        0.27,
                        32,
                        &|t| 1.0 + 0.07 * (t * 8.0).cos(),
                        &[&[
                            Ring(-0.26, 0.02, 0.0),
                            Ring(-0.262, 0.2, 0.0),
                            Ring(-0.235, 0.34, 0.0),
                            Ring(-0.215, 0.36, 0.0),
                            Ring(-0.222, 0.6, 0.0),
                            Ring(-0.2, 0.82, 0.0),
                            Ring(-0.165, 0.86, 0.0),
                            Ring(-0.15, 0.98, 0.0),
                            Ring(-0.08, 1.02, 0.0),
                            Ring(0.03, 1.0, 0.0),
                        ]],
                        self.w.dressed,
                    );
                }
            }
        }
        // The transverse arches from one pillar to the next, the wall ribs against the walls.
        for k in 0..2usize {
            let o = 1 - k;
            for i in 0..=s.bays[k] {
                let at_the_wall = i == 0 || i == s.bays[k];
                let plan = s.min(k) + i as f32 * b[k];
                for j in 0..s.bays[o] {
                    let c = s.min(o) + (j as f32 + 0.5) * b[o];
                    for way in [-1.0f32, 1.0] {
                        let l = Line::new(arches[o].evenly(24).iter().map(|(q, n)| {
                            (
                                spot_at(o, c + way * q[0], high + q[1], plan),
                                spot_at(o, 0.0, 0.0, 1.0),
                                spot_at(o, way * n[0], n[1], 0.0),
                            )
                        }));
                        m.follow(
                            &l,
                            0.46,
                            if at_the_wall { &wall_rib } else { &transverse },
                            0.012,
                            self.w.dressed,
                        );
                    }
                }
            }
        }
        m.up_high = false;
    }
    /// A pillar, from its plinth to its abacus. `radius`: the one that physics bumps into; `four`: with shafts.
    fn pillar(&self, m: &mut Mason, p: Vec3, radius: f32, spring: f32, four: bool) {
        let quatrefoil = |t: f32| {
            let q = TAU / 4.0;
            let d = (t + q / 2.0).rem_euclid(q) - q / 2.0;
            let (e, r) = (0.6f32, 0.4f32);
            let lobe = r * r - e * e * d.sin() * d.sin();
            // (A fillet in the grooves: light turns there instead of breaking.)
            let (l, c) = (
                if lobe > 0.0 {
                    e * d.cos() + lobe.sqrt()
                } else {
                    0.0
                },
                0.755f32,
            );
            0.5 * (l + c + ((l - c) * (l - c) + 0.006).sqrt())
        };
        let plan: &dyn Fn(f32) -> f32 = if four { &quatrefoil } else { &|_| 1.0 };
        let sides = if four { 48 } else { 24 };
        let capital = spring - if four { 0.62 } else { 0.5 };
        let plinth: [&[Ring]; 2] = [
            &[
                Ring(-0.05, 1.24, 1.0),
                Ring(0.17, 1.24, 1.0),
                Ring(0.2, 1.19, 1.0),
                Ring(0.205, 1.12, 1.0),
                Ring(0.206, 0.4, 1.0),
            ],
            &[
                Ring(0.2, 1.12, 0.3),
                Ring(0.215, 1.17, 0.0),
                Ring(0.25, 1.19, 0.0),
                Ring(0.28, 1.13, 0.0),
                Ring(0.295, 1.05, 0.0),
                Ring(0.325, 1.04, 0.0),
                Ring(0.345, 1.08, 0.0),
                Ring(0.37, 1.08, 0.0),
                Ring(0.39, 1.02, 0.0),
                Ring(0.4, 0.97, 0.0),
            ],
        ];
        m.turn(p, radius, sides, plan, &plinth, self.w.dressed);
        for w in beds(&mut m.a, 0.4, capital, &[CUT], 0.62).windows(2) {
            m.up_high = w[0] > CUT - 0.01;
            m.turn(
                p,
                radius,
                sides,
                plan,
                &[&[
                    Ring(w[0], 0.965, 0.0),
                    Ring(w[0] + 0.014, 1.0, 0.0),
                    Ring((w[0] + w[1]) / 2.0, 1.0, 0.0),
                    Ring(w[1] - 0.014, 1.0, 0.0),
                    Ring(w[1], 0.965, 0.0),
                ]],
                self.w.dressed,
            );
        }
        m.up_high = capital > CUT - 0.3;
        self.capital(
            m,
            p + Vec3::Y * capital,
            radius,
            spring - capital,
            sides,
            plan,
        );
        m.up_high = false;
    }
    /// A capital with crockets of this height, its foot at `p`.
    fn capital(
        &self,
        m: &mut Mason,
        p: Vec3,
        radius: f32,
        h: f32,
        sides: u32,
        plan: &dyn Fn(f32) -> f32,
    ) {
        let y = |t: f32| t * h;
        m.turn(
            p,
            radius,
            sides,
            plan,
            &[
                &[
                    Ring(y(0.0), 0.97, 0.0),
                    Ring(y(0.02), 1.06, 0.0),
                    Ring(y(0.055), 1.1, 0.0),
                    Ring(y(0.09), 1.06, 0.0),
                    Ring(y(0.11), 0.99, 0.0),
                    Ring(y(0.3), 1.0, 0.1),
                    Ring(y(0.5), 1.07, 0.4),
                    Ring(y(0.66), 1.2, 0.8),
                    Ring(y(0.72), 1.27, 1.0),
                ],
                &[
                    Ring(y(0.72), 1.3, 1.0),
                    Ring(y(0.735), 1.4, 1.0),
                    Ring(y(0.86), 1.42, 1.0),
                    Ring(y(0.89), 1.37, 1.0),
                    Ring(y(0.93), 1.34, 1.0),
                    Ring(y(1.0), 1.33, 1.0),
                    Ring(y(1.001), 0.2, 1.0),
                ],
            ],
            self.w.dressed,
        );
        let mesh = if m.up_high { &mut m.high } else { &mut m.low };
        for k in 0..8 {
            // A leaf goes up under each angle of the abacus and curls.
            let (s, c) = ((k as f32 + 0.5) / 8.0 * TAU).sin_cos();
            let q = |r: f32, t: f32, e: f32| {
                (
                    p + Vec3::new(c, 0.0, s) * (radius * r) + Vec3::Y * y(t),
                    radius * e,
                )
            };
            let tone = self.w.dressed.x * (0.86 + 0.16 * (k % 3) as f32 / 2.0);
            tube(
                mesh,
                &[
                    q(0.86, 0.12, 0.15),
                    q(0.96, 0.32, 0.14),
                    q(1.08, 0.5, 0.115),
                    q(1.24, 0.62, 0.095),
                    q(1.36, 0.6, 0.1),
                    q(1.38, 0.52, 0.095),
                    q(1.31, 0.49, 0.05),
                    q(1.3, 0.5, 0.004),
                ],
                7,
                &|t, _| tone * (0.7 + 0.35 * t),
            );
        }
    }
    /// A corbel that the ribs spring from where there is no pillar.
    fn corbel(&self, m: &mut Mason, p: Vec3, r: f32) {
        m.turn(
            p,
            r,
            24,
            &|_| 1.0,
            &[
                &[
                    Ring(-2.3 * r, 0.02, 0.0),
                    Ring(-2.2 * r, 0.26, 0.0),
                    Ring(-2.02 * r, 0.32, 0.0),
                    Ring(-1.94 * r, 0.24, 0.0),
                    Ring(-1.7 * r, 0.36, 0.0),
                    Ring(-1.2 * r, 0.66, 0.2),
                    Ring(-0.75 * r, 0.9, 0.7),
                    Ring(-0.62 * r, 0.96, 1.0),
                ],
                &[
                    Ring(-0.62 * r, 1.0, 1.0),
                    Ring(-0.58 * r, 1.1, 1.0),
                    Ring(-0.15 * r, 1.12, 1.0),
                    Ring(0.0, 1.04, 1.0),
                    Ring(0.001, 0.1, 1.0),
                ],
            ],
            self.w.dressed,
        );
    }

    /// Does daylight fall through the vault of this room? Always on a dais, often in a large room, seldom elsewhere.
    fn oculus(&self, i: usize) -> bool {
        self.b.has_oculus(i)
    }
    /// Where the chandeliers of a large room hang: every other bay, never under the oculus.
    fn chandeliers(&self, i: usize) -> Vec<Vec3> {
        let s = &self.b.rooms[i];
        let ([nx, nz], b) = (s.bays, s.bay());
        if self.b.light != 0 || s.crossing() || nx.max(nz) < 5 || nx.min(nz) < 3 {
            return Vec::new();
        }
        let y = s.y + (s.spring + s.rise - 1.6).clamp(3.1, 3.9);
        (0..nz)
            .flat_map(|j| (0..nx).map(move |i| (i, j)))
            .filter(|(i, j)| {
                (i + j) % 2 == (nx / 2 + nz / 2 + 1) % 2
                    && *i > 0
                    && *j > 0
                    && *i + 1 < nx
                    && *j + 1 < nz
            })
            .map(|(i, j)| {
                Vec3::new(
                    s.min(0) + (i as f32 + 0.5) * b[0],
                    y,
                    s.min(1) + (j as f32 + 0.5) * b[1],
                )
            })
            .collect()
    }
    /// A tomb: its base, its chest with panels, its slab where a cross stands out.
    fn tomb(&self, m: &mut Mason, p: Vec3, axis: usize) {
        let t = self.w.dressed;
        let mut block = |l: f32, y: f32, w: f32, dl: f32, dy: f32, dw: f32, r: f32| {
            m.block(p + spot_at(axis, l, y, w), spot_at(axis, dl, dy, dw), r, t)
        };
        for s in [-1.0f32, 1.0] {
            block(s * 0.54, 0.055, 0.0, 0.537, 0.065, 0.5, 0.02);
        }
        for s in [-1.0f32, 1.0] {
            block(s * 0.485, 0.4, 0.0, 0.483, 0.3, 0.375, 0.012);
        }
        for s in [-1.0f32, 1.0] {
            // Pilasters and a plinth: what is left between them is a sunk panel.
            for k in 0..5 {
                block(
                    (k as f32 - 2.0) * 0.46,
                    0.4,
                    s * 0.392,
                    0.055,
                    0.29,
                    0.03,
                    0.01,
                );
            }
            block(0.0, 0.155, s * 0.398, 0.98, 0.045, 0.035, 0.012);
            block(0.0, 0.655, s * 0.398, 0.98, 0.04, 0.035, 0.012);
            block(s * 0.98, 0.4, 0.0, 0.03, 0.29, 0.37, 0.01);
        }
        block(0.0, 0.755, 0.0, 1.06, 0.062, 0.47, 0.024);
        block(0.0, 0.84, 0.0, 0.99, 0.028, 0.4, 0.02);
        block(-0.05, 0.88, 0.0, 0.8, 0.024, 0.045, 0.012);
        block(-0.45, 0.88, 0.0, 0.045, 0.0235, 0.24, 0.012);
    }

    fn room(&self, i: usize, m: &mut Mason) {
        let s = &self.b.rooms[i];
        let long = usize::from(s.half[1] > s.half[0]);
        self.paving(
            m,
            long,
            [s.min(long) - LAP, s.max(long) + LAP],
            [s.min(1 - long) - LAP, s.max(1 - long) + LAP],
            s.y,
        );
        let (b, arches) = (s.bay(), s.arches());
        let same = m.a.clone();
        let pierced = (0..2)
            .flat_map(|axis| [false, true].map(|high| self.openings(i, axis, high)))
            .any(|l| !l.is_empty());
        for axis in 0..2usize {
            for high in [false, true] {
                let (t, way) = if high {
                    (s.max(1 - axis), -1.0)
                } else {
                    (s.min(1 - axis), 1.0)
                };
                let openings = self.openings(i, axis, high);
                if s.crossing() && !openings.is_empty() {
                    continue;
                }
                let middles: Vec<f32> = (0..s.bays[axis])
                    .map(|k| s.min(axis) + (k as f32 + 0.5) * b[axis])
                    .collect();
                let wall = Wall {
                    axis,
                    along: [s.min(axis) - LAP, s.max(axis) + LAP],
                    across: t,
                    way,
                    y: s.y,
                    spring: s.spring,
                    arch: arches[axis],
                    middles,
                    openings,
                    pierced,
                    same: same.clone(),
                };
                self.wall(m, &wall);
                for c in wall.openings {
                    // What frames the opening, voussoir by voussoir.
                    let half: Vec<([f32; 2], [f32; 2])> = Corridor::arch().evenly(20);
                    let mut l: Vec<(Vec3, Vec3, Vec3)> = Vec::new();
                    let v = spot_at(axis, 0.0, 0.0, way);
                    let mut add = |x: f32, h: f32, ux: f32, uy: f32| {
                        l.push((
                            spot_at(axis, c + x, s.y + h, t),
                            spot_at(axis, ux, uy, 0.0),
                            v,
                        ))
                    };
                    add(-PASSAGE / 2.0, -0.05, -1.0, 0.0);
                    for (p, n) in &half {
                        add(-p[0], BARREL.0 + p[1], n[0], -n[1]);
                    }
                    for (p, n) in half.iter().rev() {
                        add(p[0], BARREL.0 + p[1], -n[0], -n[1]);
                    }
                    add(PASSAGE / 2.0, -0.05, 1.0, 0.0);
                    m.cut = s.y + CUT;
                    m.follow(&Line::new(l), 0.4, &OPENING, 0.014, self.w.dressed);
                    m.cut = f32::INFINITY;
                }
            }
        }
        self.vault(m, s, if s.crossing() { 0.62 } else { 1.0 }, self.oculus(i));
        for t in self
            .b
            .furnishings
            .iter()
            .filter(|t| t.room == i && t.what == What::Tomb)
        {
            self.tomb(
                m,
                Vec3::from_array(t.foot),
                usize::from(t.half[2] > t.half[0]),
            );
        }
        let spring = Vec3::Y * (s.y + s.spring);
        for (p, pillar) in s.supports() {
            let q = Vec3::new(p[0], 0.0, p[1]);
            if s.crossing() {
                m.up_high = false;
                self.corbel(m, q + spring, 0.17);
                continue;
            }
            if pillar {
                self.pillar(m, q + Vec3::Y * s.y, s.pillar(), s.spring, true);
            } else if self.b.engaged(s, p) {
                self.pillar(m, q + Vec3::Y * s.y, 0.2, s.spring, false);
            } else {
                m.up_high = s.spring > CUT + 0.3;
                self.corbel(m, q + spring, 0.3);
                m.up_high = false;
            }
        }
        match s.middle {
            Middle::Dais => {
                // Three steps of blocks, each laid on the one before.
                let (c, mut low) = (Vec3::new(s.centre[0], s.y, s.centre[1]), 0.0);
                for (k, (half, h)) in s.steps_up().into_iter().enumerate() {
                    let final_one = k + 1 == DAIS.1;
                    let wide = if final_one { half } else { TREAD * 1.2 + 0.12 };
                    let rows = if final_one { 4 } else { 1 };
                    for axis in 0..2usize {
                        for way in [-1.0f32, 1.0] {
                            if final_one && axis == 1 {
                                continue;
                            }
                            for r in 0..rows / if final_one { 2 } else { 1 } {
                                let e = wide / if final_one { 2.0 } else { 1.0 };
                                let t = way * (half - e * (r as f32 + 0.5));
                                let until = if axis == 0 { half } else { half - wide };
                                let n = (2.0 * until / 0.72).round().max(2.0) as usize;
                                let l = beds(&mut m.a, -until, until, &[], 2.0 * until / n as f32);
                                for w in l.windows(2) {
                                    m.block(
                                        c + spot_at(
                                            axis,
                                            (w[0] + w[1]) / 2.0,
                                            (low + h) / 2.0 - 0.02,
                                            t,
                                        ),
                                        spot_at(
                                            axis,
                                            (w[1] - w[0]) / 2.0 - 0.003,
                                            (h - low) / 2.0 + 0.02,
                                            e / 2.0 - 0.003,
                                        ),
                                        0.022,
                                        self.w.dressed,
                                    );
                                }
                            }
                        }
                    }
                    low = h;
                }
            }
            Middle::Pedestal => {
                let (c, r, h) = (
                    Vec3::new(s.centre[0], s.y, s.centre[1]),
                    PEDESTAL.0,
                    PEDESTAL.1,
                );
                m.block(
                    c + Vec3::Y * 0.035,
                    Vec3::new(r + 0.09, 0.045, r + 0.09),
                    0.012,
                    self.w.dressed,
                );
                m.turn(
                    c,
                    r,
                    32,
                    &|_| 1.0,
                    &[&[
                        Ring(0.08, 1.1, 0.0),
                        Ring(0.1, 1.22, 0.0),
                        Ring(0.125, 1.1, 0.0),
                        Ring(0.14, 0.85, 0.0),
                        Ring(0.17, 0.72, 0.0),
                        Ring(0.24, 0.94, 0.0),
                        Ring(0.3, 1.0, 0.0),
                        Ring(0.37, 0.8, 0.0),
                        Ring(0.42, 0.66, 0.0),
                        Ring(0.435, 0.78, 0.0),
                        Ring(0.45, 0.78, 0.0),
                        Ring(0.46, 0.9, 0.0),
                        Ring(h - 0.07, 1.05, 0.0),
                    ]],
                    self.w.dressed,
                );
                m.block(
                    c + Vec3::Y * (h - 0.035),
                    Vec3::new(r + 0.05, 0.035, r + 0.05),
                    0.01,
                    self.w.dressed,
                );
            }
            _ => {}
        }
    }

    fn corridor(&self, i: usize, m: &mut Mason) {
        let c = &self.b.corridors[i];
        let (axis, half) = (usize::from(!c.along_x), PASSAGE / 2.0);
        let landings: Vec<[f32; 2]> = match &c.flight {
            None => vec![[c.start, c.end]],
            Some(v) => vec![[c.start, v.start], [v.end, c.end]],
        };
        for p in &landings {
            self.paving(
                m,
                axis,
                *p,
                [c.across - half, c.across + half],
                c.floor((p[0] + p[1]) / 2.0),
            );
        }
        let slope = c.flight.map(|v| (c.y[1] - c.y[0]) / (v.end - v.start));
        // The steps: their middle has been hollowed by feet.
        if let Some(v) = &c.flight {
            let (climbs, h) = (c.y[1] > c.y[0], (v.high - v.low) / v.steps as f32);
            for k in 0..=v.steps {
                // (The slope that is climbed goes through the middle of each step.)
                let y = if k == v.steps {
                    v.high
                } else {
                    v.low + (k as f32 + 0.5) * h
                };
                let (nez, way) = if climbs {
                    (v.start + k as f32 * TREAD, 1.0f32)
                } else {
                    (v.end - k as f32 * TREAD, -1.0)
                };
                let below = if k == 0 || k == v.steps { h / 2.0 } else { h } + 0.05;
                let tread = if k == v.steps { 0.06 } else { TREAD + 0.02 };
                let line = Line::new((0..=16).map(|q| {
                    let t = half * (q as f32 / 8.0 - 1.0);
                    let wear = 0.026
                        * (-(t / 0.62) * (t / 0.62)).exp()
                        * if k == v.steps { 0.4 } else { 1.0 };
                    (
                        spot_at(axis, nez, y - wear, c.across + t),
                        spot_at(axis, way, 0.0, 0.0),
                        Vec3::Y,
                    )
                }));
                m.follow(
                    &line,
                    0.95,
                    &[
                        [0.022, -below],
                        [0.022, -0.055],
                        [-0.006, -0.045],
                        [-0.012, -0.022],
                        [0.0, -0.005],
                        [0.03, 0.0],
                        [tread * 0.5, 0.0],
                        [tread, 0.0],
                    ],
                    0.009,
                    self.w.flag.tone * 1.12,
                );
            }
        }
        // The walls: level courses, that the flight cuts at the foot as well as at the spring of the vault.
        let (low, high) = (c.y[0].min(c.y[1]), c.y[0].max(c.y[1]));
        const UNDER: f32 = 0.16;
        let lines = beds(
            &mut m.a,
            low - UNDER,
            high + BARREL.0,
            &[high - UNDER, low + BARREL.0],
            0.33,
        );
        for way in [-1.0f32, 1.0] {
            let n = spot_at(axis, 0.0, 0.0, -way);
            let seed = self.b.seed;
            let face = |l: f32, y: f32| {
                let p = spot_at(axis, l, y, c.across + way * half);
                (
                    p + n * 0.04 * (value3((p * 0.3).to_array(), seed ^ 0x3C) - 0.5),
                    n,
                )
            };
            let bound = |y: f32| -> Option<[f32; 2]> {
                let Some((v, k)) = c.flight.as_ref().zip(slope) else {
                    return Some([c.start, c.end]);
                };
                let l = |y: f32| v.start + (y - c.y[0]) / k;
                // On the low side, the floor goes under the course; on the high side, the vault goes over it.
                let under = if y + UNDER >= high {
                    None
                } else {
                    Some(l(y + UNDER))
                };
                let over = if y - BARREL.0 <= low {
                    None
                } else {
                    Some(l(y - BARREL.0))
                };
                let (g, d) = if k > 0.0 {
                    (over.unwrap_or(c.start), under.unwrap_or(c.end))
                } else {
                    (under.unwrap_or(c.start), over.unwrap_or(c.end))
                };
                (g < d).then_some([g, d])
            };
            for w in lines.windows(2) {
                if let (Some(p), Some(q)) = (bound(w[0] + 1e-3), bound(w[1] - 1e-3)) {
                    m.course([w[0], w[1]], [p[0], q[0]], [p[1], q[1]]);
                }
            }
            m.lay(&face, &self.w.wall);
        }
        // The vault, the string course where it springs, its arches.
        let curve = Curve::new(Corridor::arch());
        let cut = curve.at_height(CUT - BARREL.0);
        let mut bends = vec![c.start];
        if let Some(v) = &c.flight {
            bends.extend([v.start, v.end]);
        }
        bends.push(c.end);
        for way in [-1.0f32, 1.0] {
            let face = |l: f32, r: f32| {
                let ([x, h], [nx, nh]) = curve.at(r);
                (
                    spot_at(axis, l, c.floor(l) + BARREL.0 + h, c.across + way * x),
                    spot_at(axis, 0.0, nh, way * nx),
                )
            };
            let courses = beds(&mut m.a, 0.0, curve.l, &[cut], 0.31);
            for t in bends.windows(2) {
                for w in courses.windows(2) {
                    m.up_high = w[0] > cut - 0.01;
                    m.course([w[0], w[1]], [t[0]; 2], [t[1]; 2]);
                }
                m.lay(&face, &self.w.vault);
                m.up_high = false;
                let l = Line::new([t[0], (t[0] + t[1]) / 2.0, t[1]].map(|l| {
                    (
                        spot_at(axis, l, c.floor(l) + BARREL.0, c.across + way * half),
                        Vec3::Y,
                        spot_at(axis, 0.0, 0.0, -way),
                    )
                }));
                m.follow(&l, 0.8, &STRING_COURSE, 0.008, self.w.dressed);
            }
        }
        let mut arches: Vec<f32> = Vec::new();
        for t in bends.windows(2) {
            let n = ((t[1] - t[0]) / 3.1).round().max(1.0) as usize;
            arches.extend(
                (0..=n)
                    .map(|k| t[0] + (t[1] - t[0]) * k as f32 / n as f32)
                    .filter(|l| {
                        *l > c.start + 0.9
                            && *l < c.end - 0.9
                            && c.gate.is_none_or(|p| (p - l).abs() > GATE.2 + 0.55)
                    }),
            );
        }
        arches.dedup_by(|a, b| (*a - *b).abs() < 1.2);
        for l in arches {
            let y = c.floor(l) + BARREL.0;
            for way in [-1.0f32, 1.0] {
                m.up_high = true;
                let line = Line::new(Corridor::arch().evenly(16).iter().map(|(q, n)| {
                    (
                        spot_at(axis, l, y + q[1], c.across + way * q[0]),
                        spot_at(axis, 1.0, 0.0, 0.0),
                        spot_at(axis, 0.0, n[1], way * n[0]),
                    )
                }));
                m.follow(
                    &line,
                    0.46,
                    &TRANSVERSE.map(|q| [q[0] * 0.78, q[1] * 0.8]),
                    0.012,
                    self.w.dressed,
                );
                m.up_high = false;
                self.corbel(m, spot_at(axis, l, y + 0.03, c.across + way * half), 0.17);
            }
        }
        if let Some(p) = c.gate {
            // The wall that the gate goes through: its frame is laid apart; above it, it goes up to the vault.
            let y = c.floor(p);
            let arch = Corridor::arch();
            for way in [-1.0f32, 1.0] {
                let n = spot_at(axis, way, 0.0, 0.0);
                let face =
                    |t: f32, h: f32| (spot_at(axis, p + way * GATE.2, y + h, c.across + t), n);
                for w in beds(
                    &mut m.a,
                    -0.05,
                    BARREL.0 + BARREL.1,
                    &[GATE.1 + 0.2, CUT, BARREL.0],
                    0.32,
                )
                .windows(2)
                {
                    m.up_high = w[0] > CUT - 0.01;
                    let l = |h: f32| {
                        if h < BARREL.0 {
                            half
                        } else {
                            arch.wide(h - BARREL.0)
                        }
                    };
                    let (l0, l1) = (l(w[0]), l(w[1]));
                    if w[0] < GATE.1 + 0.1 {
                        let v = GATE.0 + 0.35;
                        m.course([w[0], w[1]], [-l0, -l1], [-v; 2]);
                        m.course([w[0], w[1]], [v; 2], [l0, l1]);
                    } else {
                        m.course([w[0], w[1]], [-l0, -l1], [l0, l1]);
                    }
                }
                m.lay(&face, &self.w.wall);
                m.up_high = false;
            }
        }
    }

    /// Where the torches are held: one for each bay of wall without an opening, then along the corridors.
    fn fires(&self) -> Vec<Vec<Fire>> {
        let b = self.b;
        let mut a = Dice::new(u64::from(b.seed) * 7919 + 3);
        let mut all: Vec<Vec<Fire>> = Vec::new();
        for (i, s) in b.rooms.iter().enumerate() {
            let mut here: Vec<Fire> = Vec::new();
            for axis in 0..2usize {
                for high in [false, true] {
                    if s.crossing() {
                        continue;
                    }
                    let (t, way) = if high {
                        (s.max(1 - axis), -1.0)
                    } else {
                        (s.min(1 - axis), 1.0)
                    };
                    let (openings, wide) = (self.openings(i, axis, high), s.bay()[axis]);
                    for k in 0..s.bays[axis] {
                        let m = s.min(axis) + (k as f32 + 0.5) * wide;
                        let turning = if a.draw() < 0.5 { 1.0 } else { -1.0 };
                        let free = |l: f32| {
                            l > s.min(axis) + 0.8
                                && l < s.max(axis) - 0.8
                                && openings
                                    .iter()
                                    .all(|c| (c - l).abs() > PASSAGE / 2.0 + VOUSSOIRS + 0.3)
                                && (0..=s.bays[axis])
                                    .all(|j| (s.min(axis) + j as f32 * wide - l).abs() > 0.5)
                        };
                        let Some(l) = [0.0, 0.18, 0.3, 0.4]
                            .into_iter()
                            .flat_map(|d| [d * turning, -d * turning])
                            .map(|d| m + d * wide)
                            .find(|l| free(*l))
                        else {
                            continue;
                        };
                        let p = spot_at(axis, l, s.y + TORCH, t);
                        if here.iter().all(|f| {
                            f.p.distance(p) > if s.middle == Middle::Dais { 10.0 } else { 7.6 }
                        }) {
                            here.push(Fire {
                                p,
                                outward: spot_at(axis, 0.0, 0.0, way),
                            });
                        }
                    }
                }
            }
            all.push(here);
        }
        for c in &b.corridors {
            let (axis, long) = (usize::from(!c.along_x), c.end - c.start);
            let n = if long < 4.0 {
                0
            } else {
                (long / 9.0).round().max(1.0) as usize
            };
            let mut side = if a.draw() < 0.5 { 1.0f32 } else { -1.0 };
            all.push(
                (0..n)
                    .filter_map(|k| {
                        let mut l = c.start + long * (k as f32 + 0.5) / n as f32;
                        if let Some(p) = c.gate.filter(|p| (p - l).abs() < 1.5) {
                            l = p + if p - c.start > c.end - p { -1.7 } else { 1.7 };
                        }
                        if l < c.start + 0.7 || l > c.end - 0.7 {
                            return None;
                        }
                        side = -side;
                        Some(Fire {
                            p: spot_at(
                                axis,
                                l,
                                c.floor(l) + TORCH - 0.05,
                                c.across + side * PASSAGE / 2.0,
                            ),
                            outward: spot_at(axis, 0.0, 0.0, -side),
                        })
                    })
                    .collect(),
            );
        }
        all
    }
}

/// The rock that is cut, seen from above: light against the walls, black farther away.
fn cap_of(b: &Halls) -> Mesh {
    let mut m = Mesh::default();
    let open: Vec<[f32; 4]> = b
        .rooms
        .iter()
        .map(|s| [s.min(0), s.min(1), s.max(0), s.max(1)])
        .chain(b.corridors.iter().map(Corridor::frame))
        .collect();
    let far = |x: f32, z: f32| {
        open.iter()
            .map(|c| {
                (c[0] - x)
                    .max(x - c[2])
                    .max(0.0)
                    .hypot((c[1] - z).max(z - c[3]).max(0.0))
            })
            .fold(f32::INFINITY, f32::min)
    };
    for r in b.rock() {
        // (It goes a little over the facing: no gap between the two.)
        let r = [r[0] - 0.02, r[1] - 0.02, r[2] + 0.02, r[3] + 0.02];
        let (nx, nz) = (
            ((r[2] - r[0]) / 1.2).ceil() as u32,
            ((r[3] - r[1]) / 1.2).ceil() as u32,
        );
        let base = m.count();
        for j in 0..=nz {
            for i in 0..=nx {
                let (x, z) = (
                    r[0] + (r[2] - r[0]) * i as f32 / nx as f32,
                    r[1] + (r[3] - r[1]) * j as f32 / nz as f32,
                );
                m.vertex(
                    Vec3::new(x, b.level(x, z) + CUT, z),
                    Vec3::Y,
                    Vec3::splat(0.5 * (-0.9 * far(x, z)).exp()),
                    0.0,
                );
            }
        }
        for j in 0..nz {
            for i in 0..nx {
                let k = base + j * (nx + 1) + i;
                m.indices
                    .extend([k, k + nx + 1, k + nx + 2, k, k + nx + 2, k + 1]);
            }
        }
    }
    for s in b.rooms.iter().filter(|s| !s.crossing()) {
        for (p, pillar) in s.supports() {
            if !pillar && !b.engaged(s, p) {
                continue;
            }
            let (r, k) = (if pillar { s.pillar() } else { 0.2 }, m.count());
            for i in 0..=16 {
                let (s_, c) = (i as f32 / 16.0 * TAU).sin_cos();
                let r = if i == 16 { 0.0 } else { r };
                m.vertex(
                    Vec3::new(p[0] + c * r, s.y + CUT + 0.002, p[1] + s_ * r),
                    Vec3::Y,
                    Vec3::splat(0.3),
                    0.0,
                );
            }
            for i in 0..16 {
                m.indices.extend([k + 16, k + (i + 1) % 16, k + i]);
            }
        }
    }
    m
}

/// Dresses these halls. `avoid`: where the host puts something (x, z).
pub fn dress(sets: &[Halls], avoid: &[[f32; 2]]) -> Dressing {
    let mut h = Dressing::default();
    for b in sets {
        one(
            b,
            avoid,
            &mut h,
            false,
            crate::age::CurrentMoisture::LegacyEquilibrium,
        );
    }
    h
}

/// Architecture with explicit furniture ownership supplied by its caller.
/// Real masonry, ageing, and roof apertures are retained; legacy historical
/// decoration and sky card are not part of this fit-out.
pub fn authored_architecture(b: &Halls) -> Dressing {
    authored_architecture_with_moisture(b, crate::age::CurrentMoisture::LegacyEquilibrium)
}
/// Authored fit-outs may declare a current moisture state while retaining the
/// same historical source geometry and deposits.
pub fn authored_architecture_with_moisture(
    b: &Halls,
    current: crate::age::CurrentMoisture,
) -> Dressing {
    let mut b = b.clone();
    b.furnishings.clear();
    b.light = 1;
    let mut h = Dressing::default();
    one(&b, &[], &mut h, true, current);
    h
}
fn one(
    b: &Halls,
    avoid: &[[f32; 2]],
    h: &mut Dressing,
    authored: bool,
    current: crate::age::CurrentMoisture,
) {
    let t = &TINTS[b.stone];
    let w = Cuttings {
        wall: Cutting {
            long: [0.42, 0.95],
            joint: 0.008,
            edge: 0.008,
            bump: 0.004,
            tone: Vec3::ONE,
            tall: 7.0,
            turns: 0.0,
        },
        vault: Cutting {
            long: [0.42, 0.86],
            joint: 0.004,
            edge: 0.0045,
            bump: 0.002,
            tone: Vec3::ONE.lerp(t.dressed, 0.4) * 0.96,
            tall: 0.0,
            turns: 0.0,
        },
        flag: Cutting {
            long: [0.62, 1.35],
            joint: 0.003,
            edge: 0.004,
            bump: 0.0015,
            tone: t.floor,
            tall: 0.0,
            turns: 0.0,
        },
        dressed: t.dressed,
    };
    let ch = Site { b, t, w };
    let fires = if b.light == 0 {
        ch.fires()
    } else {
        vec![Vec::new(); b.rooms.len() + b.corridors.len()]
    };
    let pieces: Vec<usize> = (0..b.rooms.len() + b.corridors.len()).collect();
    let made = everywhere(&pieces, |i| {
        let i = *i;
        let n = b.rooms.len();
        let floor = |p: Vec3| {
            if i < n {
                b.rooms[i].y
            } else {
                let c = &b.corridors[i - n];
                c.floor(if c.along_x { p.x } else { p.z })
            }
        };
        let mut m = Mason::new(u64::from(b.seed) * 131 + i as u64);
        if i < n {
            ch.room(i, &mut m);
        } else {
            ch.corridor(i - n, &mut m);
        }
        // Then centuries go over it.
        let mut past = Past {
            seed: b.seed ^ i as u32,
            fires: fires[i].iter().map(Fire::flame).collect(),
            doors: Vec::new(),
            open: None,
            floor: &floor,
            leaks: 0.2,
            rock: false,
            // (Its walls stand in the ground.)
            wet: &|p, n| f32::from(u8::from(n.y.abs() < 0.7 && p.y - floor(p) < 1.2 * PITCH)),
            // (Stone that has stood for centuries sends back about half of what it did.)
            clean: Vec3::new(0.56, 0.545, 0.52),
        };
        if i < n {
            let s = &b.rooms[i];
            past.doors.extend(b.corridors.iter().flat_map(|c| {
                let ends = [(c.ends[0], c.start), (c.ends[1], c.end)];
                ends.into_iter()
                    .filter(|(room, _)| *room == i)
                    .map(|(_, l)| c.point(l, 0.0))
            }));
            past.doors.push(s.centre);
            past.open = ch.oculus(i).then_some((s.centre, SHAFT.0));
        } else {
            let c = &b.corridors[i - n];
            past.doors.extend([c.start, c.end].map(|l| c.point(l, 0.0)));
        }
        let aged = Aged::new_with_current_moisture(&[&m.low, &m.high], &past, PITCH, current);
        aged.lay_on(&mut m.low, true);
        aged.lay_on(&mut m.high, true);
        m.far.iter_mut().for_each(|far| aged.lay_on(far, false));
        Piece {
            low: m.low,
            high: m.high,
            far: m.far,
        }
    });
    let stone = Matter {
        roughness: ch.t.roughness,
        ..Matter::plain(t.wall, t.wall)
            .of(Surface::CutStone, 1.5)
            .from(b.stone)
    };
    let mut highs = Vec::new();
    for m in made {
        // (The stones without their edges cast the shadow, from near as well: no difference is seen.)
        let [low, high] = m.far;
        h.once_between(m.low, stone, false, [0.0, NEAR]);
        h.once_between(low, stone, true, [NEAR, 400.0]);
        highs.push((m.high, high));
    }
    let threshold = b
        .rooms
        .iter()
        .map(|s| s.spring + s.rise)
        .fold(4.0, f32::max)
        + 0.6;
    let under = Seen::FromBelow(threshold);
    h.seen(under, |h| {
        for (near, far) in highs {
            h.once_between(near, stone, false, [0.0, NEAR]);
            h.once_between(far, stone, true, [NEAR, 400.0]);
        }
    });
    // (Without the picture of a rock, that would have its own stains; said to be of metal: where it is black, it gives nothing back at all.)
    h.seen(Seen::FromAbove(threshold), |h| {
        h.once(
            cap_of(b),
            Matter {
                roughness: 0.95,
                metal: 1.0,
                ..Matter::plain(t.wall, t.wall)
            },
            false,
        )
    });

    // The gates: their frame, the same as in a cave.
    let gates: Vec<Spot> = b
        .corridors
        .iter()
        .filter_map(|c| {
            c.gate.map(|p| {
                let q = c.point(p, 0.0);
                Spot {
                    p: Vec3::new(q[0], c.floor(p), q[1]),
                    turn: if c.along_x { TAU / 4.0 } else { 0.0 },
                    scale: Vec3::ONE,
                    tone: 0.5,
                }
            })
        })
        .collect();
    let dressed = (Vec3::from_array(t.wall) * t.dressed).to_array();
    h.sow(
        vec![Part {
            mesh: doorway(b.seed),
            matter: Matter {
                roughness: t.roughness,
                ..Matter::plain(dressed, dressed)
                    .of(Surface::CutStone, 1.5)
                    .from(b.stone)
            },
        }],
        &gates,
        true,
        200.0,
    );
    light_up(b, &fires, h);
    furnish(&ch, &fires, avoid, h, stone, under, authored);
    h.floors.push(Levels::of(b.frame(), |x, z| b.level(x, z)));
}

/// The volume of a room, from one corner to the other: a lamp lights nothing beyond.
fn closed(s: &Room) -> (Vec3, Vec3) {
    (
        Vec3::new(s.min(0), s.y - 0.5, s.min(1)),
        Vec3::new(s.max(0), s.y + s.spring + s.rise + 0.5, s.max(1)),
    )
}

/// The torches on the walls, their fire, their light.
fn light_up(b: &Halls, fires: &[Vec<Fire>], h: &mut Dressing) {
    let rooms: Vec<(Vec3, Vec3)> = b
        .rooms
        .iter()
        .map(closed)
        .chain(b.corridors.iter().map(|c| {
            let k = c.frame();
            (
                Vec3::new(k[0], c.y[0].min(c.y[1]) - 0.5, k[1]),
                Vec3::new(k[2], c.y[0].max(c.y[1]) + BARREL.0 + BARREL.1 + 0.5, k[3]),
            )
        }))
        .collect();
    let (mut handles, mut flames): (Vec<Spot>, Vec<Spot>) = Default::default();
    for (k, (f, room)) in fires
        .iter()
        .zip(&rooms)
        .flat_map(|(l, p)| l.iter().map(move |f| (f, p)))
        .take(FIRES)
        .enumerate()
    {
        let tone = unit(hash(k as i32, 5, b.seed));
        handles.push(Spot {
            p: f.p + f.outward * 0.2,
            turn: f.outward.x.atan2(f.outward.z),
            scale: Vec3::ONE,
            tone,
        });
        flames.push(Spot {
            p: f.flame(),
            turn: 0.0,
            scale: Vec3::new(0.3, 0.5, 0.3),
            tone,
        });
        // (The lamp stands a little in front of the flame: the wall behind it does not burn out. Near enough for the torch not to cast its shadow.)
        h.lamps.push(Lamp {
            place: f.flame() + Vec3::Y * 0.16 + f.outward * 0.28,
            colour: of_fire(6.8),
            radius: 0.1,
            reach: 15.0,
            room: Some(*room),
        });
    }
    let [wood, iron, head] = torch();
    h.sow(
        vec![
            Part {
                mesh: wood,
                matter: Matter {
                    roughness: 0.8,
                    ..Matter::plain([0.13, 0.078, 0.042], [0.1, 0.06, 0.035]).of(Surface::Wood, 0.5)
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
        false,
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
}

/// Cloths by seed: their field, their trim.
const CLOTHS: [[[f32; 3]; 2]; 4] = [
    [[0.2, 0.016, 0.014], [0.34, 0.2, 0.05]],
    [[0.018, 0.035, 0.12], [0.36, 0.34, 0.3]],
    [[0.025, 0.075, 0.032], [0.34, 0.24, 0.07]],
    [[0.07, 0.014, 0.06], [0.36, 0.28, 0.14]],
];

/// What furnishes the rooms, the banners, the rubble at the foot of the walls, the daylight of the oculi, the fires of the braziers.
fn furnish(
    ch: &Site,
    fires: &[Vec<Fire>],
    avoid: &[[f32; 2]],
    h: &mut Dressing,
    stone: Matter,
    under: Seen,
    authored: bool,
) {
    let b = ch.b;
    let mut a = Dice::new(u64::from(b.seed) * 4099 + 71);
    // ——— Daylight ———
    let mut sky = Mesh::default();
    for (i, s) in b.rooms.iter().enumerate().filter(|(i, _)| ch.oculus(*i)) {
        let high = s.y + s.spring + s.rise - 0.2 + SHAFT.1;
        let c = sky.vertex(
            Vec3::new(s.centre[0], high - 0.05, s.centre[1]),
            Vec3::NEG_Y,
            Vec3::ONE,
            0.0,
        );
        for k in 0..=20 {
            let (sin, cos) = (k as f32 / 20.0 * TAU).sin_cos();
            sky.vertex(
                Vec3::new(
                    s.centre[0] + SHAFT.0 * cos,
                    high - 0.05,
                    s.centre[1] + SHAFT.0 * sin,
                ),
                Vec3::NEG_Y,
                Vec3::ONE,
                0.0,
            );
            if k > 0 {
                sky.indices.extend([c, c + k, c + k + 1]);
            }
        }
        let t = unit(hash(i as i32, 13, b.seed)) * TAU;
        let toward = Vec3::new(t.cos() * 0.1, -1.0, t.sin() * 0.1).normalize();
        h.beams.push(Beam {
            place: Vec3::new(s.centre[0], high - 0.3, s.centre[1])
                - Vec3::new(toward.x, 0.0, toward.z),
            toward,
            // (Of the colour that an overcast sky has.)
            colour: [125.0, 121.5, 132.5]
                .map(|c| if s.middle == Middle::Dais { c * 1.7 } else { c }),
            // (A sky that is overcast shines from all sides: what falls through has no edge but that of the hole, and that is soft.)
            reach: high - s.y + 14.0,
            edge: 0.78,
            radius: 0.9 * SHAFT.0,
        });
    }
    // Actual pierced vault looks through to renderer environment; geometry
    // and the source daylight beam stay, without a decorative sky disk.
    if authored {
        return;
    }
    // (Said to be a sky, so that whoever bakes the light leaves it out: the beam of the shaft already counts it.)
    h.seen(under, |h| {
        h.once(
            sky,
            Matter {
                emission: 7.0,
                kind: Kind::Sky,
                ..Matter::plain([0.62, 0.8, 1.0], [0.62, 0.8, 1.0])
            },
            false,
        )
    });
    // ——— The banners: two by two, on either side of a torch ———
    let mut hung: [Vec<Spot>; 3] = Default::default();
    for (i, s) in b.rooms.iter().enumerate() {
        let noble =
            matches!(s.middle, Middle::Dais | Middle::Arrival) || s.bays[0].min(s.bays[1]) > 1;
        if !noble || s.crossing() {
            continue;
        }
        for axis in 0..2usize {
            for high in [false, true] {
                let (t, way) = if high {
                    (s.max(1 - axis), -1.0)
                } else {
                    (s.min(1 - axis), 1.0)
                };
                let (openings, wide) = (ch.openings(i, axis, high), s.bay()[axis]);
                for k in 0..s.bays[axis] {
                    if a.draw() < 0.4 {
                        continue;
                    }
                    let m = s.min(axis) + (k as f32 + 0.5) * wide;
                    let e = (wide / 2.0 - 1.15).min(1.5);
                    let y = s.y + (s.spring - 0.12).min(4.35);
                    for d in [-e, e] {
                        let l = m + d;
                        let q = spot_at(axis, l, y, t);
                        if e < 1.0
                            || openings
                                .iter()
                                .any(|c| (c - l).abs() < PASSAGE / 2.0 + VOUSSOIRS + 0.7)
                            || fires[i]
                                .iter()
                                .any(|f| (f.p.x - q.x).hypot(f.p.z - q.z) < 0.85)
                        {
                            continue;
                        }
                        let n = spot_at(axis, 0.0, 0.0, way);
                        let dressed = if s.spring > 3.6 { 1.0 } else { 0.72 };
                        hung[(a.draw() * 3.0) as usize % 3].push(Spot {
                            p: q + n * 0.05,
                            turn: n.x.atan2(n.z),
                            scale: Vec3::splat(dressed),
                            tone: a.draw(),
                        });
                    }
                }
            }
        }
    }
    let [field, trim] = CLOTHS[hash(7, 7, b.seed) as usize % CLOTHS.len()];
    let cloth = |c: [f32; 3]| Matter {
        roughness: 0.92,
        kind: Kind::Cloth,
        ..Matter::plain(c, c.map(|x| x * 0.8))
    };
    let wood = Matter {
        roughness: 0.78,
        ..Matter::plain([0.135, 0.083, 0.045], [0.095, 0.06, 0.036])
    };
    let iron = Matter {
        roughness: 0.6,
        metal: 0.75,
        ..Matter::plain([0.085, 0.075, 0.07], [0.11, 0.08, 0.06])
    };
    for (v, l) in hung.iter().enumerate() {
        let [f, c, t] = banner(v as u32);
        h.seen(under, |h| {
            h.sow(
                vec![
                    Part {
                        mesh: f,
                        matter: cloth(field),
                    },
                    Part {
                        mesh: c,
                        matter: cloth(trim),
                    },
                    Part {
                        mesh: t,
                        matter: wood,
                    },
                ],
                l,
                false,
                120.0,
            )
        });
    }
    // ——— The chandeliers of the large rooms ———
    let mut candles: Vec<Spot> = Vec::new();
    for (i, s) in b.rooms.iter().enumerate() {
        let l = ch.chandeliers(i);
        let Some(p) = l.first() else { continue };
        let [f, c] = chandelier(s.y + s.spring + s.rise - 0.26 - p.y);
        let spots: Vec<Spot> = l
            .iter()
            .map(|p| Spot {
                p: *p,
                turn: 0.0,
                scale: Vec3::ONE,
                tone: 0.5,
            })
            .collect();
        h.seen(under, |h| {
            h.sow(
                vec![
                    Part {
                        mesh: f,
                        matter: iron,
                    },
                    Part {
                        mesh: c,
                        matter: Matter {
                            roughness: 0.5,
                            ..Matter::plain([0.62, 0.55, 0.42], [0.62, 0.55, 0.42])
                        },
                    },
                ],
                &spots,
                false,
                120.0,
            )
        });
        for p in l {
            for k in 0..CHANDELIER.1 {
                let (sin, cos) = (k as f32 / CHANDELIER.1 as f32 * TAU).sin_cos();
                candles.push(Spot {
                    p: p + Vec3::new(cos * CHANDELIER.0, 0.175, sin * CHANDELIER.0),
                    turn: 0.0,
                    scale: Vec3::new(0.05, 0.11, 0.05),
                    tone: a.draw(),
                });
            }
            h.lamps.push(Lamp {
                place: p + Vec3::Y * 0.42,
                colour: of_fire(3.8),
                // (All of its candles are one lamp, as wide as their ring.)
                radius: CHANDELIER.0,
                reach: 13.0,
                room: Some(closed(s)),
            });
        }
    }
    h.seen(under, |h| {
        h.sow(
            vec![Part {
                mesh: envelope(),
                matter: Matter {
                    kind: Kind::Flame,
                    emission: 1.0,
                    ..Matter::plain([1.0, 0.5, 0.16], [1.0, 0.5, 0.16])
                },
            }],
            &candles,
            false,
            60.0,
        )
    });
    // ——— The barrels, the crates, the braziers ———
    let places = |what: What, v: usize, n: usize| -> Vec<Spot> {
        b.furnishings
            .iter()
            .enumerate()
            .filter(|(_, m)| m.what == what)
            .enumerate()
            .filter(|(k, _)| k % n == v)
            .map(|(_, (i, m))| {
                let scale = if what == What::Crate {
                    Vec3::splat(2.0 * m.half[1])
                } else {
                    Vec3::ONE
                };
                Spot {
                    p: Vec3::from_array(m.foot),
                    turn: m.turn,
                    scale,
                    tone: unit(hash(i as i32, 17, b.seed)),
                }
            })
            .collect()
    };
    for v in 0..3 {
        let [t, c] = barrel(v as u32);
        h.sow(
            vec![
                Part {
                    mesh: t,
                    matter: wood,
                },
                Part {
                    mesh: c,
                    matter: iron,
                },
            ],
            &places(What::Barrel, v, 3),
            true,
            100.0,
        );
        let [t, c] = crate_(v as u32);
        h.sow(
            vec![
                Part {
                    mesh: t,
                    matter: Matter {
                        roughness: 0.84,
                        ..Matter::plain([0.2, 0.135, 0.078], [0.15, 0.1, 0.06])
                    },
                },
                Part {
                    mesh: c,
                    matter: iron,
                },
            ],
            &places(What::Crate, v, 3),
            true,
            100.0,
        );
    }
    let bowls = places(What::Brazier, 0, 1);
    let [bowl, embers] = brazier();
    h.sow(
        vec![Part {
            mesh: bowl,
            matter: iron,
        }],
        &bowls,
        false,
        100.0,
    );
    h.sow(
        vec![Part {
            mesh: embers,
            matter: Matter {
                emission: 3.0,
                kind: Kind::Glow,
                ..Matter::plain([1.0, 0.2, 0.03], [1.0, 0.2, 0.03])
            },
        }],
        &bowls,
        false,
        60.0,
    );
    let fire: Vec<Spot> = bowls
        .iter()
        .map(|p| Spot {
            p: p.p + Vec3::Y * 0.74,
            scale: Vec3::new(0.56, 0.78, 0.56),
            ..*p
        })
        .collect();
    h.sow(
        vec![Part {
            mesh: envelope(),
            matter: Matter {
                kind: Kind::Flame,
                emission: 1.0,
                ..Matter::plain([1.0, 0.45, 0.12], [1.0, 0.45, 0.12])
            },
        }],
        &fire,
        false,
        200.0,
    );
    // ——— The rubble: much in the corners and at the foot of the walls, next to none where one walks ———
    let (mut blocks, mut pebbles): ([Vec<Spot>; 4], [Vec<Spot>; 3]) = Default::default();
    let free = |x: f32, z: f32, m: f32| {
        avoid.iter().all(|e| (e[0] - x).hypot(e[1] - z) > m)
            && b.furnishings.iter().all(|q| {
                (q.foot[0] - x).abs() > q.half[0] + 0.06 || (q.foot[2] - z).abs() > q.half[2] + 0.06
            })
    };
    let ends: Vec<[f32; 2]> = b
        .corridors
        .iter()
        .flat_map(|c| [c.point(c.start, 0.0), c.point(c.end, 0.0)])
        .collect();
    for s in b.rooms.iter() {
        let n = (4.0 * s.half[0] * s.half[1] * 5.0) as usize;
        for _ in 0..n {
            let (x, z) = (
                s.min(0) + 0.05 + a.draw() * (2.0 * s.half[0] - 0.1),
                s.min(1) + 0.05 + a.draw() * (2.0 * s.half[1] - 0.1),
            );
            let (v, t, e) = ((a.draw() * 60.0) as usize, a.draw(), a.draw());
            let (dx, dz) = (
                s.half[0] - (x - s.centre[0]).abs(),
                s.half[1] - (z - s.centre[1]).abs(),
            );
            let (d, corner) = (dx.min(dz), dx.max(dz));
            let clump = value3([x * 0.5, 0.5, z * 0.5], b.seed ^ 0x99);
            if !free(x, z, 0.6)
                || t > (0.02
                    + 0.6 * (-d / 0.22).exp() * (0.4 + clump)
                    + 0.5 * (-corner / 0.5).exp())
            {
                continue;
            }
            let y = s.y;
            if e > 0.86
                && d < 0.4
                && !s.crossing()
                && ends.iter().all(|q| (q[0] - x).hypot(q[1] - z) > 2.1)
            {
                let k = 0.07 + 0.16 * a.draw() * (1.0 - corner.min(1.2) / 1.6);
                blocks[v % 4].push(Spot {
                    p: Vec3::new(x, y + 0.35 * k, z),
                    turn: e * 97.0,
                    scale: Vec3::new(k, k * (0.7 + 0.4 * t), k),
                    tone: 0.5,
                });
            } else {
                let k = 0.012 + 0.05 * e * e * e;
                pebbles[v % 3].push(Spot {
                    p: Vec3::new(x, y + 0.25 * k, z),
                    turn: e * 97.0,
                    scale: Vec3::new(k, k * 0.75, k),
                    tone: 0.5,
                });
            }
        }
    }
    for (v, l) in blocks.iter().enumerate() {
        h.sow(
            vec![Part {
                mesh: block(40 + v as u32, 3),
                matter: stone,
            }],
            l,
            true,
            70.0,
        );
    }
    for (v, l) in pebbles.iter().enumerate() {
        h.sow(
            vec![Part {
                mesh: block(50 + v as u32, 1),
                matter: stone,
            }],
            l,
            false,
            40.0,
        );
    }
    // The light of the braziers.
    for p in &bowls {
        h.lamps.push(Lamp {
            place: p.p + Vec3::Y * 1.35,
            colour: of_fire(4.9),
            radius: 0.2,
            reach: 15.0,
            room: b.rooms.iter().find(|s| s.inside(p.p.x, p.p.z)).map(closed),
        });
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::dress::Stand;
    use crate::shapes::STRIDE;
    use serde_json::json;

    fn sheet_of(light: &str) -> serde_json::Value {
        json!({"id": "d", "seed": 3, "stone": "limestone", "light": light, "rooms": [[0, 0, 9, 9, 0, 1], [21, 0, 23, 15, -1.44, 0], [21, 17, 3, 3, -1.44, 0], [40, 0, 11, 11, -1.44, 2], [6, 17, 8, 7, -0.54, 3]],
            "corridors": [[0, 1, 0, 0], [1, 2, 21, 0], [3, 1, 1, 1], [2, 4, 17, 0]]})
    }
    fn small() -> Halls {
        Halls::read(&sheet_of("torches")).unwrap()
    }
    /// Each vertex of what these stands show, at its place in the world.
    fn vertices(p: &Dressing, keep: impl Fn(&Stand) -> bool) -> Vec<Vec3> {
        p.stands
            .iter()
            .filter(|l| keep(l))
            .flat_map(|l| {
                l.spots.iter().flat_map(move |q| {
                    let (s, c) = q.turn.sin_cos();
                    p.parts[l.part]
                        .mesh
                        .vertices
                        .as_chunks::<STRIDE>()
                        .0
                        .iter()
                        .map(move |v| {
                            let v = Vec3::new(v[0], v[1], v[2]) * q.scale;
                            q.p + Vec3::new(c * v.x + s * v.z, v.y, c * v.z - s * v.x)
                        })
                })
            })
            .collect()
    }

    #[test]
    fn pointed_and_flat_crowns_share_exact_recessed_mortar() {
        for arch in [
            Arch {
                half: 2.5,
                rise: 3.7,
            },
            Arch {
                half: 5.25,
                rise: 3.7,
            },
            Arch {
                half: 3.0,
                rise: 3.3,
            },
        ] {
            let curve = Curve::new(arch);
            let ([x, h], [nx, nh]) = curve.at(curve.l);
            assert_eq!(([x, h], [nx, nh]), ([0.0, arch.rise], [0.0, -1.0]));
            for axis in [0, 1] {
                let mortar = |way: f32, depth: f32| {
                    let p = spot_at(axis, 3.25 + way * x, 4.0 + h, 1.15);
                    let n = spot_at(axis, way * nx, nh, 0.0);
                    (p - n * depth).to_array()
                };
                for depth in [0.0, 0.004] {
                    assert_eq!(mortar(-1.0, depth), mortar(1.0, depth));
                }
            }
        }
    }

    #[test]
    fn crown_conformity_subdivides_existing_edges_without_spanning_apertures() {
        // Two real surface patches meet along identical straight mortar,
        // but the masonry joints cut the two sides at different positions.
        let mut mesh = Mesh::default();
        for [lo, hi] in [[0.0, 2.0], [4.0, 5.0]] {
            let vertex = |mesh: &mut Mesh, x, z| {
                mesh.vertex(Vec3::new(x, 4.0 - x.abs(), z), Vec3::NEG_Y, Vec3::ONE, 0.0)
            };
            let a = vertex(&mut mesh, 0.0, lo);
            let b = vertex(&mut mesh, 0.0, hi);
            let p = vertex(&mut mesh, -1.0, (lo + hi) / 2.0);
            mesh.indices.extend([a, b, p]);
            let (a, m, b) = (
                vertex(&mut mesh, 0.0, lo),
                vertex(&mut mesh, 0.0, (lo + hi) / 2.0),
                vertex(&mut mesh, 0.0, hi),
            );
            let p = vertex(&mut mesh, 1.0, (lo + hi) / 2.0);
            mesh.indices.extend([m, a, p, b, m, p]);
        }
        let area = |m: &Mesh| {
            m.indices
                .as_chunks::<3>()
                .0
                .iter()
                .map(|t| {
                    let [a, b, c] = t.map(|i| m.place(i));
                    (b - a).cross(c - a).length() as f64 / 2.0
                })
                .sum::<f64>()
        };
        let total_before = area(&mesh);
        let old_vertices = mesh.vertices.clone();
        let on = |p: Vec3| p.x == 0.0 && p.y == 4.0;
        conform_crown(&mut mesh, (0, 0), 2, on);
        assert_eq!(&mesh.vertices[..old_vertices.len()], old_vertices);
        assert_eq!(mesh.triangles(), 8);
        assert!((area(&mesh) - total_before).abs() < 1e-8);
        let mut edges = std::collections::BTreeMap::new();
        for t in mesh.indices.as_chunks::<3>().0 {
            let p = t.map(|i| mesh.place(i));
            assert!((p[1] - p[0]).cross(p[2] - p[0]).length() > 0.0);
            for (a, b) in [(p[0], p[1]), (p[1], p[2]), (p[2], p[0])] {
                if on(a) && on(b) {
                    let (lo, hi) = (a.z.min(b.z), a.z.max(b.z));
                    assert!(hi <= 2.0 || lo >= 4.0, "bridged empty aperture");
                    *edges.entry((lo.to_bits(), hi.to_bits())).or_insert(0u32) += 1;
                }
            }
        }
        assert_eq!(edges.len(), 4);
        assert!(edges.values().all(|n| *n == 2), "{edges:?}");
    }

    /// Halls are dressed from one end to the other: finite stones, lights in the open, room to go everywhere.
    #[test]
    fn halls_are_dressed_and_let_one_through() {
        let b = small();
        let h = dress(std::slice::from_ref(&b), &[[0.0, 0.0]]);
        let p = &h;
        assert!(
            p.parts.iter().all(
                |x| !x.mesh.indices.is_empty() && x.mesh.vertices.iter().all(|v| v.is_finite())
            )
        );
        let near: usize = p
            .stands
            .iter()
            .filter(|l| l.range[0] == 0.0)
            .map(|l| p.parts[l.part].mesh.triangles() * l.spots.len())
            .sum();
        let far: usize = p
            .stands
            .iter()
            .filter(|l| l.range[0] > 0.0)
            .map(|l| p.parts[l.part].mesh.triangles())
            .sum();
        assert!(
            (100_000..1_600_000).contains(&near) && far * 6 < near,
            "{near} triangles from near, {far} from afar"
        );
        // Nothing that is seen is in the way of the middle aisle of a room, nor of a corridor.
        for v in vertices(p, |l| l.range[1] > 30.0) {
            if let Some(s) = b.rooms.iter().find(|s| s.inside(v.x, v.z)) {
                let (dx, dz, y) = (
                    (v.x - s.centre[0]).abs(),
                    (v.z - s.centre[1]).abs(),
                    v.y - s.y,
                );
                assert!(
                    !(0.1..2.0).contains(&y)
                        || s.middle != Middle::Bare && dx.max(dz) < 3.3
                        || dx > s.aisle(1).min(s.half[0] - 1.5)
                        || dz > s.aisle(0).min(s.half[1] - 1.5),
                    "{v} is in the way of {s:?}"
                );
            } else if let Some(c) = b.corridors.iter().find(|c| c.inside(v.x, v.z)) {
                let (l, t) = if c.along_x {
                    (v.x, v.z - c.across)
                } else {
                    (v.z, v.x - c.across)
                };
                if c.gate.is_some_and(|p| (p - l).abs() < 0.9) {
                    continue;
                }
                let y = v.y - c.floor(l);
                assert!(
                    t.abs() > PASSAGE / 2.0 - 0.45 || !(0.13..1.65).contains(&y),
                    "{v} is in the way of a corridor ({y} m above the floor)"
                );
            }
        }
        // One light for each torch and each brazier, in the air, with its room; daylight on the dais.
        assert!(
            (8..30).contains(&h.lamps.len())
                && h.beams
                    .iter()
                    .any(|j| (j.place.x - 40.0).hypot(j.place.z) < 1.0),
            "{} lights",
            h.lamps.len()
        );
        for l in &h.lamps {
            let (low, high) = l.room.unwrap();
            assert!(l.place.cmpgt(low).all() && l.place.cmplt(high).all());
            let (floor, ceiling) = (
                b.floor(l.place.x, l.place.z).unwrap(),
                b.ceiling(l.place.x, l.place.z).unwrap(),
            );
            assert!(
                l.place.y > floor + 1.0
                    && l.place.y < ceiling - 0.25
                    && (l.place.x - low.x)
                        .min(high.x - l.place.x)
                        .min(l.place.z - low.z)
                        .min(high.z - l.place.z)
                        > 0.6,
                "{l:?}"
            );
        }
        assert!(
            [Seen::Always, Seen::FromBelow(8.0), Seen::FromAbove(8.0)]
                .iter()
                .all(|s| h
                    .stands
                    .iter()
                    .any(|l| std::mem::discriminant(&l.seen) == std::mem::discriminant(s)))
                && h.floors.len() == 1
        );
        // Without torches, neither fire nor brazier.
        let dark = Halls::read(&sheet_of("none")).unwrap();
        assert!(
            dark.furnishings.iter().all(|m| m.what != What::Brazier)
                && dress(&[dark], &[]).lamps.is_empty()
        );
    }

    /// From inside, nobody sees the void: whatever way one looks, from the middle of a room or of a corridor and from beside its walls, there is
    /// stone, or the sky at the end of a shaft; from near as from afar.
    #[test]
    fn no_void_shows_between_the_stones() {
        let b = small();
        let h = dress(std::slice::from_ref(&b), &[]);
        // The triangles of what holds, by part: a ball around each part leaves most of them aside.
        let solid = |far: bool| -> Vec<(Vec3, f32, Vec<[Vec3; 3]>)> {
            h.stands
                .iter()
                .filter(|l| {
                    l.spots.len() == 1
                        && !matches!(l.seen, Seen::FromAbove(_))
                        && (l.range[1] < 100.0 || far || l.range[0] == 0.0)
                        && (l.range[0] > 0.0) <= far
                        && (l.range[1] > 100.0 || !far)
                })
                .map(|l| {
                    let (m, c) = (&h.parts[l.part].mesh, l.spots[0].p);
                    (
                        c,
                        (0..m.count())
                            .map(|i| m.place(i).length())
                            .fold(0.0, f32::max),
                        m.indices
                            .as_chunks::<3>()
                            .0
                            .iter()
                            .map(|t| t.map(|i| m.place(i) + c))
                            .collect(),
                    )
                })
                .collect()
        };
        let hit = |o: Vec3, d: Vec3, all: &[(Vec3, f32, Vec<[Vec3; 3]>)]| {
            all.iter()
                .filter(|(c, r, _)| {
                    let v = *c - o;
                    (v - d * v.dot(d)).length() < *r
                })
                .any(|(_, _, l)| {
                    l.iter().any(|[p, q, r]| {
                        let (e, f) = (*q - *p, *r - *p);
                        let n = d.cross(f);
                        let k = e.dot(n);
                        if k.abs() < 1e-9 {
                            return false;
                        }
                        let (t, s) = (o - *p, (o - *p).dot(n) / k);
                        if !(-1e-4..=1.0001).contains(&s) {
                            return false;
                        }
                        let w = t.cross(e);
                        let v = d.dot(w) / k;
                        v >= -1e-4 && s + v <= 1.0001 && f.dot(w) / k > 0.0
                    })
                })
        };
        let mut eyes: Vec<Vec3> = Vec::new();
        for s in &b.rooms {
            for (u, v) in [(0.13, 0.07), (0.7, 0.7), (-0.75, 0.6)] {
                eyes.push(Vec3::new(
                    s.centre[0] + u * s.half[0],
                    s.y + 1.7,
                    s.centre[1] + v * s.half[1],
                ));
            }
        }
        for c in &b.corridors {
            let l = (c.start + c.end) / 2.0;
            let p = c.point(l, 0.3);
            eyes.push(Vec3::new(p[0], c.floor(l) + 1.7, p[1]));
        }
        for far in [false, true] {
            let all = solid(far);
            let seen = everywhere(&eyes, |o| {
                let mut a = Dice::new(o.x.to_bits() as u64);
                let mut ways: Vec<Vec3> = (0..500)
                    .map(|_| Vec3::new(a.sign(), a.sign(), a.sign()).normalize_or(Vec3::X))
                    .collect();
                // (The corners more than the rest: two walls meet there.)
                if let Some(s) = b.rooms.iter().find(|s| s.inside(o.x, o.z)) {
                    for (x, z) in [(0, 0), (0, 1), (1, 0), (1, 1)] {
                        for k in 0..30 {
                            let q = Vec3::new(
                                if x == 0 { s.min(0) } else { s.max(0) } + 0.04 * a.sign(),
                                s.y + 0.1 + (s.spring - 0.2) * k as f32 / 29.0,
                                if z == 0 { s.min(1) } else { s.max(1) } + 0.04 * a.sign(),
                            );
                            ways.push((q - *o).normalize());
                        }
                    }
                }
                ways.into_iter()
                    .filter(|d| !hit(*o, *d, &all))
                    .collect::<Vec<_>>()
            });
            let void: Vec<String> = eyes
                .iter()
                .zip(&seen)
                .filter(|(_, l)| !l.is_empty())
                .map(|(o, l)| format!("{o}: {} ways, such as {}", l.len(), l[0]))
                .collect();
            assert!(
                void.is_empty(),
                "{}: the void shows from\n{}",
                if far { "from afar" } else { "from near" },
                void.join("\n")
            );
        }
    }

    /// One walks on the steps that are seen: their top follows the slope that is climbed, within half a step.
    #[test]
    fn the_steps_follow_the_slope() {
        let b = small();
        let h = dress(std::slice::from_ref(&b), &[]);
        let c = &b.corridors[0];
        let v = c.flight.unwrap();
        let mut highs = vec![f32::NEG_INFINITY; 40];
        for p in vertices(&h, |l| {
            l.range[0] == 0.0 && (11.0..30.0).contains(&l.range[1])
        }) {
            let t = (p.x - v.start) / (v.end - v.start);
            if (0.0..1.0).contains(&t) && (p.z - c.across).abs() < 1.0 && p.y < c.floor(p.x) + 1.0 {
                let k = (t * 40.0) as usize;
                highs[k] = highs[k].max(p.y - c.floor(p.x));
            }
        }
        assert!(
            highs.iter().filter(|h| h.is_finite()).count() > 15
                && highs
                    .iter()
                    .filter(|h| h.is_finite())
                    .all(|h| h.abs() < 0.16),
            "{highs:?}"
        );
    }
}
