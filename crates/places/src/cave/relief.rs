//! The relief of a cave: the height of its floor, cell by cell.
//!
//! A second drawing (`levels`), of the size of the plan. A digit: a landing, that many steps (`step`) high.
//! `/`: a ramp, that joins the two landings at its ends without a break. `=`: a bridge of rock above a drop or
//! water. `~`: a lake, where one keeps one's footing. `_`: a pit. Two neighbouring landings without a ramp make a
//! cliff: one falls from it, and does not climb it.

use super::{Cave, PITCH, distances, noise, spread};
use crate::noise::smoothstep;
use glam::Vec3;
use serde_json::Value;

/// The height of a step, in metres.
pub const STEP: (f64, f64) = (1.0, 4.0);
/// The steepest slope of a ramp (its tangent): thirty-eight degrees.
pub const SLOPE: f32 = 0.8;
/// The depth of a lake in its middle, and how much lower than its shore its water is.
pub const LAKE: (f32, f32) = (0.95, 0.16);
/// The depth of a pit under its edge, and that of its lava when it has some.
pub const PIT: (f32, f32) = (13.0, 7.0);
/// Half the width of a bridge, and its thickness in the middle.
pub const BRIDGE: (f32, f32) = (1.05, 0.75);
/// What is at the bottom of the pits.
pub const BOTTOMS: [&str; 2] = ["dark", "lava"];
/// The pitch of the survey of the floor.
pub(crate) const FINE_PITCH: f32 = 0.25;

/// A side of a cell: toward larger x, smaller x, larger z, smaller z.
type Side = (isize, isize);
/// Cells one after the other, and the sides where the run is left at its two ends.
type Run = (Vec<Side>, Side, Side);
const SIDES: [Side; 4] = [(1, 0), (-1, 0), (0, 1), (0, -1)];

/// What the floor of an open cell is made of; heights are in metres.
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Ground {
    Landing(f32),
    /// It comes in by this side at this height, and goes out by that one at that height.
    Ramp {
        start: Side,
        low: f32,
        toward: Side,
        high: f32,
    },
    /// Its height, whether it runs from west to is, where it begins and ends along its axis (in the world, `centre` aside), and whether it goes over a lake.
    Bridge {
        high: f32,
        along_x: bool,
        ends: [f32; 2],
        lake: bool,
    },
    /// The height of its shore.
    Lake(f32),
    /// The height of its edge.
    Pit(f32),
}

#[derive(Debug, Clone, PartialEq)]
pub struct Relief {
    pub cells: Vec<Vec<Option<Ground>>>,
    pub step: f32,
    pub lava: bool,
}

impl Relief {
    /// `levels`, `step`, `pit`. None if the cave is flat.
    pub(crate) fn read(v: &Value, plan: &[Vec<bool>], cell: f32) -> Result<Option<Relief>, String> {
        let step = match v.get("step") {
            None => 2.0,
            Some(x) => x
                .as_f64()
                .filter(|x| (STEP.0..=STEP.1).contains(x))
                .ok_or_else(|| format!("step: a number from {} to {}", STEP.0, STEP.1))?
                as f32,
        };
        let lava = match v.get("pit") {
            None => false,
            Some(x) => {
                BOTTOMS
                    .iter()
                    .position(|f| x.as_str() == Some(f))
                    .ok_or_else(|| format!("pit: {}", BOTTOMS.join(", ")))?
                    == 1
            }
        };
        let Some(l) = v.get("levels").filter(|l| !l.is_null()) else {
            return Ok(None);
        };
        let rows: Vec<Vec<char>> = l
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(Value::as_str)
            .map(|r| r.chars().collect())
            .collect();
        let (h, w) = (plan.len(), plan[0].len());
        if rows.len() != h || rows.iter().any(|r| r.len() != w) {
            return Err(format!("levels: {h} rows of {w} cells, like rows"));
        }
        let here = |i: isize, j: isize| -> Option<char> {
            (i >= 0
                && j >= 0
                && (j as usize) < h
                && (i as usize) < w
                && plan[j as usize][i as usize])
                .then(|| rows[j as usize][i as usize])
        };
        let landing = |i: isize, j: isize| {
            here(i, j)
                .and_then(|c| if c == '.' { Some(0) } else { c.to_digit(10) })
                .map(|n| n as f32 * step)
        };
        let mut cells: Vec<Vec<Option<Ground>>> = vec![vec![None; w]; h];
        let told = |i: isize, j: isize| format!("at column {i}, row {j} (from 0)");
        // A run of cells of one letter, from one end to the other, and the landings it leads to.
        let run = |i: isize, j: isize, letter: char, name: &str| -> Result<Run, String> {
            let around = |c: (isize, isize)| {
                SIDES
                    .iter()
                    .map(|b| (c.0 + b.0, c.1 + b.1))
                    .filter(|v| here(v.0, v.1) == Some(letter))
                    .collect::<Vec<_>>()
            };
            let mut together = vec![(i, j)];
            let mut k = 0;
            while k < together.len() {
                for v in around(together[k]) {
                    if !together.contains(&v) {
                        together.push(v);
                    }
                }
                k += 1;
            }
            let end = together.iter().copied().find(|c| around(*c).len() <= 1);
            let Some(end) = end.filter(|_| together.iter().all(|c| around(*c).len() <= 2)) else {
                return Err(format!(
                    "levels: {name} {} divides or widens: a run of {letter}, one cell wide, goes from one landing to another",
                    told(i, j)
                ));
            };
            let mut chain = vec![end];
            while let Some(v) = around(chain[chain.len() - 1])
                .into_iter()
                .find(|v| !chain.contains(v))
            {
                chain.push(v);
            }
            // Its ways out: straight on first; otherwise the only neighbouring landing.
            let way_out = |c: (isize, isize), back: Option<Side>| -> Option<Side> {
                let straight = back
                    .map(|d| (-d.0, -d.1))
                    .filter(|b| landing(c.0 + b.0, c.1 + b.1).is_some());
                let others: Vec<Side> = SIDES
                    .iter()
                    .copied()
                    .filter(|b| Some(*b) != back && landing(c.0 + b.0, c.1 + b.1).is_some())
                    .collect();
                straight.or(if others.len() == 1 {
                    Some(others[0])
                } else {
                    None
                })
            };
            let n = chain.len();
            let toward = |a: (isize, isize), b: (isize, isize)| (b.0 - a.0, b.1 - a.1);
            let ends = if n == 1 {
                let c = chain[0];
                // A single cell: the axis whose two sides are landings; of two, the one with the greater step.
                let axes: Vec<(f32, Side, Side)> = [((-1, 0), (1, 0)), ((0, -1), (0, 1))]
                    .into_iter()
                    .filter_map(|(a, b): (Side, Side)| {
                        Some((
                            (landing(c.0 + a.0, c.1 + a.1)? - landing(c.0 + b.0, c.1 + b.1)?).abs(),
                            a,
                            b,
                        ))
                    })
                    .collect();
                match axes.as_slice() {
                    [a] => Some((a.1, a.2)),
                    [a, b] if (a.0 - b.0).abs() > 0.01 => Some(if (a.0 > b.0) == (letter == '/') {
                        (a.1, a.2)
                    } else {
                        (b.1, b.2)
                    }),
                    [] => {
                        let l: Vec<Side> = SIDES
                            .iter()
                            .copied()
                            .filter(|b| landing(c.0 + b.0, c.1 + b.1).is_some())
                            .collect();
                        (l.len() == 2).then(|| (l[0], l[1]))
                    }
                    _ => None,
                }
            } else {
                way_out(chain[0], Some(toward(chain[0], chain[1]))).zip(way_out(
                    chain[n - 1],
                    Some(toward(chain[n - 1], chain[n - 2])),
                ))
            };
            let (a, b) = ends.ok_or_else(|| format!("levels: one cannot tell which landings {name} {} joins: a digit at each end, and rock, water or a drop on its sides", told(i, j)))?;
            Ok((chain, a, b))
        };
        for j in 0..h as isize {
            for i in 0..w as isize {
                let Some(c) = here(i, j) else { continue };
                if cells[j as usize][i as usize].is_some() {
                    continue;
                }
                if let Some(n) = landing(i, j) {
                    cells[j as usize][i as usize] = Some(Ground::Landing(n));
                    continue;
                }
                match c {
                    '/' => {
                        let (l, a, b) = run(i, j, '/', "the ramp")?;
                        let (start, toward) = (l[0], l[l.len() - 1]);
                        let (Some(ha), Some(hb)) = (
                            landing(start.0 + a.0, start.1 + a.1),
                            landing(toward.0 + b.0, toward.1 + b.1),
                        ) else {
                            continue;
                        };
                        let n = l.len();
                        if (ha - hb).abs() > SLOPE * cell * n as f32 + 1e-3 {
                            return Err(format!(
                                "levels: the ramp {} climbs {} m in {} m: make it one cell longer, bring the landings closer or reduce step",
                                told(i, j),
                                (ha - hb).abs(),
                                n as f32 * cell
                            ));
                        }
                        for (k, c) in l.iter().enumerate() {
                            let at = |k: usize| ha + (hb - ha) * k as f32 / n as f32;
                            let before = if k == 0 {
                                a
                            } else {
                                (l[k - 1].0 - c.0, l[k - 1].1 - c.1)
                            };
                            let after = if k + 1 == n {
                                b
                            } else {
                                (l[k + 1].0 - c.0, l[k + 1].1 - c.1)
                            };
                            cells[c.1 as usize][c.0 as usize] = Some(Ground::Ramp {
                                start: before,
                                low: at(k),
                                toward: after,
                                high: at(k + 1),
                            });
                        }
                    }
                    '=' => {
                        let (l, a, b) = run(i, j, '=', "the bridge")?;
                        let (start, toward) = (l[0], l[l.len() - 1]);
                        let (Some(ha), Some(hb)) = (
                            landing(start.0 + a.0, start.1 + a.1),
                            landing(toward.0 + b.0, toward.1 + b.1),
                        ) else {
                            continue;
                        };
                        if (a.0, a.1) != (-b.0, -b.1) || (ha - hb).abs() > 0.01 {
                            return Err(format!(
                                "levels: the bridge {} must be straight, between two landings of the same height",
                                told(i, j)
                            ));
                        }
                        let along_x = a.0 != 0;
                        let rank = |c: (isize, isize)| (if along_x { c.0 } else { c.1 }) as f32;
                        let (p, q) = (
                            rank(start).min(rank(toward)),
                            rank(start).max(rank(toward)) + 1.0,
                        );
                        let lake = l.iter().any(|c| {
                            SIDES.iter().any(|b| {
                                (b.0 != 0) != along_x && here(c.0 + b.0, c.1 + b.1) == Some('~')
                            })
                        });
                        for c in l {
                            cells[c.1 as usize][c.0 as usize] = Some(Ground::Bridge {
                                high: ha,
                                along_x,
                                ends: [p * cell, q * cell],
                                lake,
                            });
                        }
                    }
                    // A lake, a pit: all that holds together, and the height of its lowest shore.
                    '~' | '_' => {
                        let (mut stack, mut seen, mut shore) =
                            (vec![(i, j)], vec![(i, j)], f32::INFINITY);
                        while let Some(c) = stack.pop() {
                            for b in SIDES {
                                let v = (c.0 + b.0, c.1 + b.1);
                                if let Some(n) = landing(v.0, v.1) {
                                    shore = shore.min(n);
                                }
                                if here(v.0, v.1) == Some(cell_of(&rows, c)) && !seen.contains(&v) {
                                    seen.push(v);
                                    stack.push(v);
                                }
                            }
                        }
                        if !shore.is_finite() {
                            return Err(format!(
                                "levels: {} {} touches no landing: a digit at its edge gives its height",
                                if c == '~' { "the lake" } else { "the pit" },
                                told(i, j)
                            ));
                        }
                        for v in seen {
                            cells[v.1 as usize][v.0 as usize] = Some(if c == '~' {
                                Ground::Lake(shore)
                            } else {
                                Ground::Pit(shore)
                            });
                        }
                    }
                    c => {
                        return Err(format!(
                            "levels: {c:?} {}; a digit from 0 to 9, / a ramp, = a bridge, ~ a lake, _ a pit",
                            told(i, j)
                        ));
                    }
                }
            }
        }
        let r = Relief { cells, step, lava };
        // (The water of a lake only holds if nothing at its edge is lower than it.)
        for j in 0..h as isize {
            for i in 0..w as isize {
                let (shore, lake) = match r.at(i, j) {
                    Some(Ground::Lake(shore)) => (shore, true),
                    Some(Ground::Bridge {
                        high, lake: true, ..
                    }) => (high, false),
                    _ => continue,
                };
                let leaks = |b: &Side| match r.at(i + b.0, j + b.1) {
                    Some(Ground::Pit(_)) | Some(Ground::Bridge { lake: false, .. }) => true,
                    Some(Ground::Ramp { low, high, .. }) => lake && low.min(high) < shore - 0.05,
                    _ => false,
                };
                if SIDES.iter().any(leaks) {
                    return Err(format!(
                        "levels: the water {} would run out: a lake touches neither a pit nor a ramp that goes lower than its shore",
                        told(i, j)
                    ));
                }
            }
        }
        Ok(Some(r))
    }
    pub fn at(&self, i: isize, j: isize) -> Option<Ground> {
        if i < 0 || j < 0 {
            return None;
        }
        *self.cells.get(j as usize)?.get(i as usize)?
    }

    /// The height of the floor of a cell at this point of it (`u`, `v` from 0 to 1); for a bridge, what is below it.
    fn height(&self, i: isize, j: isize, u: f32, v: f32, cell: f32) -> f32 {
        match self.at(i, j) {
            None => 0.0,
            Some(Ground::Landing(h)) => h,
            Some(Ground::Ramp {
                start,
                low,
                toward,
                high,
            }) => {
                let far = |b: Side| {
                    match b {
                        (1, _) => 1.0 - u,
                        (-1, _) => u,
                        (_, 1) => 1.0 - v,
                        _ => v,
                    }
                    .clamp(0.0, 1.0)
                };
                let (a, b) = (far(start), far(toward));
                low + (high - low) * if a + b > 1e-4 { a / (a + b) } else { 0.5 }
            }
            Some(Ground::Lake(shore)) => shore - self.depth(i, j, u, v, cell),
            Some(Ground::Pit(border)) => border - PIT.0,
            Some(Ground::Bridge { high, lake, .. }) => {
                if lake {
                    high - self.depth(i, j, u, v, cell)
                } else {
                    high - PIT.0
                }
            }
        }
    }
    /// The water there is in a cell, roughly: enough to put something in it. (The survey follows its true shore.)
    fn depth(&self, i: isize, j: isize, u: f32, v: f32, cell: f32) -> f32 {
        let mut shore = 9.0f32;
        for b in -2..=2isize {
            for a in -2..=2isize {
                if !matches!(
                    self.at(i + a, j + b),
                    Some(Ground::Landing(_) | Ground::Ramp { .. })
                ) {
                    continue;
                }
                let (dx, dz) = (
                    (a as f32 - u).max(u - a as f32 - 1.0).max(0.0) * cell,
                    (b as f32 - v).max(v - b as f32 - 1.0).max(0.0) * cell,
                );
                shore = shore.min((dx * dx + dz * dz).sqrt());
            }
        }
        LAKE.0 * smoothstep(0.0, 2.6, shore + 0.25)
    }
    /// Where one walks in this cell: the middle of its floor, or of its bridge. None in a pit.
    pub fn middle(&self, i: usize, j: usize, cell: f32) -> Option<f32> {
        match self.at(i as isize, j as isize)? {
            Ground::Pit(_) => None,
            Ground::Bridge { high, .. } => Some(high),
            _ => Some(self.height(i as isize, j as isize, 0.5, 0.5, cell)),
        }
    }
}
/// Does one go from a cell to its neighbour?
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Link {
    /// On foot: on the level, by a ramp, a bridge, or letting oneself fall from a cliff.
    Sure,
    /// By jumping, or by the side of a ramp: a game must neither require it nor count on it.
    Maybe,
    No,
}
/// What a jump gains in height, at best.
const JUMP: f32 = 2.3;

impl Relief {
    /// From cell `c` to its neighbour on side `b`.
    pub fn link(&self, c: (usize, usize), b: Side) -> Link {
        let (i, j) = (c.0 as isize, c.1 as isize);
        let (Some(here), Some(there)) = (self.at(i, j), self.at(i + b.0, j + b.1)) else {
            return Link::No;
        };
        if matches!(here, Ground::Pit(_)) || matches!(there, Ground::Pit(_)) {
            return Link::No;
        }
        // The height of the floor on the common edge: the lowest, the highest, and whether one goes through it straight.
        let open_edges = |s: Ground, b: Side| match s {
            Ground::Landing(h) | Ground::Lake(h) | Ground::Pit(h) => (h, h, true),
            Ground::Ramp {
                start,
                low,
                toward,
                high,
            } => {
                if b == start {
                    (low, low, true)
                } else if b == toward {
                    (high, high, true)
                } else {
                    (low.min(high), low.max(high), false)
                }
            }
            Ground::Bridge { high, along_x, .. } => (high, high, (b.0 != 0) == along_x),
        };
        let ((a0, a1, fa), (b0, b1, fb)) = (open_edges(here, b), open_edges(there, (-b.0, -b.1)));
        // (The side of a bridge: one jumps off it, one does not climb back.)
        if matches!(there, Ground::Bridge { .. }) && !fb {
            return Link::No;
        }
        if fa && fb && b1 <= a0 + 0.05 {
            return Link::Sure;
        }
        if b0 <= a1 + JUMP {
            Link::Maybe
        } else {
            Link::No
        }
    }
}
fn cell_of(r: &[Vec<char>], c: (isize, isize)) -> char {
    r[c.1 as usize][c.0 as usize]
}

/// The floor surveyed on a fine grid, and what the vault and the walls need of it.
#[derive(Debug, Clone)]
pub(crate) struct Survey {
    x0: f32,
    z0: f32,
    l: usize,
    p: usize,
    floor: Vec<f32>,
    straight: Vec<f32>,
    crest: Vec<f32>,
    /// The distance to the edge of the nearest pit, positive inside, and the height of that edge; empty when there is none.
    border: Vec<f32>,
    rim: Vec<f32>,
    /// The height the vault and the walls rise from, at the pitch of the outline: never under a neighbouring floor.
    bl: usize,
    base: Vec<f32>,
    pub(crate) bridges: Vec<([f32; 2], bool, f32, f32)>,
    pub(crate) low: f32,
    pub(crate) high: f32,
}

impl Survey {
    pub(crate) fn new(
        g: &Cave,
        relief: &Relief,
        (x0, z0): (f32, f32),
        (cl, cp): (usize, usize),
    ) -> Self {
        let f = (PITCH / FINE_PITCH) as usize;
        let (l, p) = ((cl - 1) * f + 1, (cp - 1) * f + 1);
        let c = g.corner();
        // The cell of a point: its own if it is open, otherwise the nearest open one.
        let cell = |x: f32, z: f32| -> Option<(isize, isize, f32, f32)> {
            let (a, b) = ((x - c[0]) / g.cell, (z - c[1]) / g.cell);
            let (i, j) = (a.floor() as isize, b.floor() as isize);
            let mut best: Option<(f32, isize, isize)> = None;
            for dj in -1..=1isize {
                for di in -1..=1isize {
                    if !g.is_open(i + di, j + dj) {
                        continue;
                    }
                    let (dx, dz) = (
                        ((i + di) as f32 - a)
                            .max(a - (i + di) as f32 - 1.0)
                            .max(0.0),
                        ((j + dj) as f32 - b)
                            .max(b - (j + dj) as f32 - 1.0)
                            .max(0.0),
                    );
                    let d = dx * dx + dz * dz;
                    if best.is_none_or(|m| d < m.0) {
                        best = Some((d, i + di, j + dj));
                    }
                }
            }
            best.map(|(_, i, j)| {
                (
                    i,
                    j,
                    (a - i as f32).clamp(0.0, 1.0),
                    (b - j as f32).clamp(0.0, 1.0),
                )
            })
        };
        // (The edge of a landing wavers: a cliff does not follow the grid.)
        let (mut raw, mut water, mut hole, mut rim) = (
            vec![0.0f32; l * p],
            vec![-1.0f32; l * p],
            vec![-1.0f32; l * p],
            vec![-1.0e3f32; l * p],
        );
        for k in 0..l * p {
            let (x, z) = (
                x0 + (k % l) as f32 * FINE_PITCH,
                z0 + (k / l) as f32 * FINE_PITCH,
            );
            let q = Vec3::new(x, 0.0, z);
            let twist = |s: u32| {
                0.42 * noise(q * 0.42, g.seed ^ s) + 0.16 * noise(q * 1.3, g.seed ^ s ^ 0x100)
            };
            // (Not in front of a doorway: its threshold is square.)
            let calm = g
                .gates
                .iter()
                .map(|p| {
                    let m = g.passage(p);
                    smoothstep(
                        1.2,
                        3.0,
                        ((x - m[0]) * (x - m[0]) + (z - m[1]) * (z - m[1])).sqrt(),
                    )
                })
                .fold(1.0, f32::min);
            let (x, z) = (x + calm * twist(0x61), z + calm * twist(0x62));
            let Some((i, j, u, v)) = cell(x, z) else {
                continue;
            };
            raw[k] = relief.height(i, j, u, v, g.cell);
            if matches!(relief.at(i, j), Some(Ground::Ramp { .. })) {
                continue;
            }
            // The floor is the one whose cells weigh the most around: a shore, an edge are rounded instead of following the cells.
            let (a, b) = ((x - c[0]) / g.cell, (z - c[1]) / g.cell);
            let mut votes: Vec<(Ground, f32)> = Vec::with_capacity(4);
            let mut ballot = |s: Ground, p: f32| match votes.iter_mut().find(|v| v.0 == s) {
                Some(v) => v.1 += p,
                None => votes.push((s, p)),
            };
            for dj in -1..=1isize {
                for di in -1..=1isize {
                    let Some(s) = relief.at(i + di, j + dj) else {
                        continue;
                    };
                    let (dx, dz) = ((i + di) as f32 + 0.5 - a, (j + dj) as f32 + 0.5 - b);
                    let t = 1.0 - (dx * dx + dz * dz) / (1.25 * 1.25);
                    if t <= 0.0 {
                        continue;
                    }
                    match s {
                        // (A ramp holds the two landings it joins.)
                        Ground::Ramp { low, high, .. } => {
                            ballot(Ground::Landing(low), t * t);
                            ballot(Ground::Landing(high), t * t);
                        }
                        Ground::Bridge { high, lake, .. } => ballot(
                            if lake {
                                Ground::Lake(high)
                            } else {
                                Ground::Pit(high)
                            },
                            t * t,
                        ),
                        s => ballot(s, t * t),
                    }
                }
            }
            let Some((gains, its_vote)) = votes.iter().copied().max_by(|a, b| a.1.total_cmp(&b.1))
            else {
                continue;
            };
            raw[k] = match gains {
                Ground::Lake(h) | Ground::Landing(h) => h,
                Ground::Pit(h) => h - PIT.0,
                _ => continue,
            };
            // (By how much this floor wins over the others, or gives way to them: zero on its edge.)
            let margin = |is: fn(&Ground) -> bool| {
                let other = |yes: bool| {
                    votes
                        .iter()
                        .filter(|v| is(&v.0) == yes)
                        .map(|v| v.1)
                        .fold(0.0, f32::max)
                };
                (if is(&gains) {
                    its_vote - other(false)
                } else {
                    other(true) - its_vote
                })
                .clamp(-1.0, 1.0)
            };
            water[k] = margin(|s| matches!(s, Ground::Lake(_)));
            hole[k] = margin(|s| matches!(s, Ground::Pit(_)));
            rim[k] = votes
                .iter()
                .filter_map(|v| {
                    if let Ground::Pit(h) = v.0 {
                        Some((h, v.1))
                    } else {
                        None
                    }
                })
                .max_by(|a, b| a.1.total_cmp(&b.1))
                .map_or(-1.0e3, |v| v.0);
        }
        // A lake deepens away from its shore: one walks into it and out of it.
        if water.iter().any(|e| *e > 0.0) {
            for (k, d) in distances(&water, l, p).iter().enumerate() {
                if water[k] > 0.0 {
                    raw[k] -= LAKE.0 * smoothstep(0.0, 2.4, d * FINE_PITCH / PITCH + 0.1);
                }
            }
        }
        let border = if hole.iter().any(|t| *t > 0.0) {
            distances(&hole, l, p)
                .iter()
                .map(|d| d * FINE_PITCH / PITCH)
                .collect()
        } else {
            Vec::new()
        };
        let floor = spread(&raw, l, p, 1);
        let straight = (0..l * p)
            .map(|k| {
                let (i, j) = (k % l, k / l);
                let gx = (floor[j * l + (i + 1).min(l - 1)] - floor[j * l + i.saturating_sub(1)])
                    / (2.0 * FINE_PITCH);
                let gz = (floor[(j + 1).min(p - 1) * l + i] - floor[j.saturating_sub(1) * l + i])
                    / (2.0 * FINE_PITCH);
                1.0 / (1.0 + gx * gx + gz * gz).sqrt()
            })
            .collect();
        // (Above a cliff, the nearest rock is its edge, not its face.)
        let crest = highest(&floor, l, p, 3);
        // The base: the highest floor around, spread. (The radius of the highest is twice that of the spreading:
        // so it is never lower than the floor under it.) A pit, a lake count for their edge.
        let r = (0.5 * g.cell / PITCH).round() as usize;
        let shores: Vec<f32> = (0..cl * cp)
            .map(|k| {
                let (x, z) = (x0 + (k % cl) as f32 * PITCH, z0 + (k / cl) as f32 * PITCH);
                cell(x, z).map_or(f32::NEG_INFINITY, |(i, j, u, v)| match relief.at(i, j) {
                    Some(Ground::Pit(h) | Ground::Lake(h) | Ground::Bridge { high: h, .. }) => h,
                    _ => relief.height(i, j, u, v, g.cell),
                })
            })
            .collect();
        let mut high = highest(&shores, cl, cp, 2 * r + 1);
        // (Far from any floor, that of the nearest base: solid rock does not need it, the spreading does.)
        let hollow = high
            .iter()
            .copied()
            .filter(|x| x.is_finite())
            .fold(f32::INFINITY, f32::min);
        for x in &mut high {
            if !x.is_finite() {
                *x = hollow;
            }
        }
        for _ in 0..2 {
            high = spread(&high, cl, cp, r);
        }
        let mut bridges: Vec<([f32; 2], bool, f32, f32)> = Vec::new();
        for (j, rank) in relief.cells.iter().enumerate() {
            for (i, s) in rank.iter().enumerate() {
                if let Some(Ground::Bridge {
                    high,
                    along_x,
                    ends,
                    ..
                }) = s
                {
                    let (middle, half) = ((ends[0] + ends[1]) / 2.0, (ends[1] - ends[0]) / 2.0);
                    let m = g.middle(i, j);
                    let bridge = (
                        if *along_x {
                            [c[0] + middle, m[1]]
                        } else {
                            [m[0], c[1] + middle]
                        },
                        *along_x,
                        half,
                        *high,
                    );
                    if !bridges.contains(&bridge) {
                        bridges.push(bridge);
                    }
                }
            }
        }
        let (low, top) = (
            floor.iter().copied().fold(f32::INFINITY, f32::min),
            high.iter().copied().fold(f32::NEG_INFINITY, f32::max),
        );
        Survey {
            x0,
            z0,
            l,
            p,
            floor,
            straight,
            crest,
            border,
            rim,
            bl: cl,
            base: high,
            bridges,
            low,
            high: top,
        }
    }
    fn read(v: &[f32], l: usize, p: usize, a: f32, b: f32) -> f32 {
        let (a, b) = (
            a.clamp(0.0, (l - 1) as f32 - 1e-3),
            b.clamp(0.0, (p - 1) as f32 - 1e-3),
        );
        let (i, j) = (a as usize, b as usize);
        let (fa, fb) = (a - i as f32, b - j as f32);
        let c = |i: usize, j: usize| v[j * l + i];
        let (u, w) = (
            c(i, j) + (c(i + 1, j) - c(i, j)) * fa,
            c(i, j + 1) + (c(i + 1, j + 1) - c(i, j + 1)) * fa,
        );
        u + (w - u) * fb
    }
    /// The floor, how upright it is (the cosine of its slope), the nearest crest, and the base of the vault.
    pub(crate) fn at(&self, x: f32, z: f32) -> (f32, f32, f32, f32) {
        let (a, b) = ((x - self.x0) / FINE_PITCH, (z - self.z0) / FINE_PITCH);
        (
            Self::read(&self.floor, self.l, self.p, a, b),
            Self::read(&self.straight, self.l, self.p, a, b),
            Self::read(&self.crest, self.l, self.p, a, b),
            Self::read(
                &self.base,
                self.bl,
                self.base.len() / self.bl,
                (x - self.x0) / PITCH,
                (z - self.z0) / PITCH,
            ),
        )
    }
    /// The distance to the edge of the pit, positive above it, and the height of that edge.
    pub(crate) fn border(&self, x: f32, z: f32) -> (f32, f32) {
        if self.border.is_empty() {
            return (-9.0, 0.0);
        }
        let (a, b) = ((x - self.x0) / FINE_PITCH, (z - self.z0) / FINE_PITCH);
        (
            Self::read(&self.border, self.l, self.p, a, b),
            Self::read(&self.rim, self.l, self.p, a, b),
        )
    }
    /// The lowest and the highest of the floor and of the base in this frame.
    pub(crate) fn extent(&self, c: [f32; 4]) -> (f32, f32) {
        let r = |v: f32, o: f32, pitch: f32, n: usize| {
            ((v - o) / pitch).round().clamp(0.0, (n - 1) as f32) as usize
        };
        let (mut low, mut high) = (f32::INFINITY, f32::NEG_INFINITY);
        for j in
            r(c[1] - 1.0, self.z0, FINE_PITCH, self.p)..=r(c[3] + 1.0, self.z0, FINE_PITCH, self.p)
        {
            for i in r(c[0] - 1.0, self.x0, FINE_PITCH, self.l)
                ..=r(c[2] + 1.0, self.x0, FINE_PITCH, self.l)
            {
                low = low.min(self.floor[j * self.l + i]);
            }
        }
        let bp = self.base.len() / self.bl;
        for j in r(c[1] - 1.0, self.z0, PITCH, bp)..=r(c[3] + 1.0, self.z0, PITCH, bp) {
            for i in r(c[0] - 1.0, self.x0, PITCH, self.bl)..=r(c[2] + 1.0, self.x0, PITCH, self.bl)
            {
                high = high.max(self.base[j * self.bl + i]);
            }
        }
        (low, high)
    }
}

/// At each node, the highest within `r` nodes, along then across.
fn highest(o: &[f32], l: usize, p: usize, r: usize) -> Vec<f32> {
    let passes = |o: &[f32], n: usize, m: usize, pitch: usize, jump: usize| {
        let mut s = vec![0.0; o.len()];
        for b in 0..m {
            for a in 0..n {
                s[b * jump + a * pitch] = (a.saturating_sub(r)..=(a + r).min(n - 1))
                    .map(|k| o[b * jump + k * pitch])
                    .fold(f32::NEG_INFINITY, f32::max);
            }
        }
        s
    };
    passes(&passes(o, l, p, 1, l), p, l, l, 1)
}
