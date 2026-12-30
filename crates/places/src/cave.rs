//! The shape of a cave.
//!
//! The document only holds its plan (rows of cells, `#` for the rock). From them comes a field: at every
//! point, how far the rock is. Its walls wander, rise and close into a vault; a slope of scree joins them
//! to the floor, flat or in levels (`relief`). Physics and picture each take their mesh from it: what is
//! seen is what is bumped into.
//!
//! Sums, products, quotients and roots only: the same cave on every machine.

pub mod relief;

use crate::everywhere;
use crate::noise::smoothstep;
use glam::Vec3;
use relief::{BRIDGE, Ground, LAKE, Link, PIT, Relief, Survey};
use serde_json::Value;
use std::collections::HashMap;
use std::sync::{Arc, Mutex};

/// How many caves a document holds at most.
pub const CAVES: usize = 4;
/// The cells of a plan, across and along.
pub const CELLS: (usize, usize) = (5, 64);
/// The open cells of a cave: beyond, its rock would weigh too much.
pub const OPEN: usize = 700;
/// The side of a cell, in metres.
pub const CELL: (f64, f64) = (3.0, 8.0);
/// The height under the vault of the largest rooms, in metres.
pub const HEIGHT: (f64, f64) = (3.5, 14.0);
/// The pitch of the survey, on the ground.
const PITCH: f32 = 0.5;
/// The height where a wall begins to close.
const SPRING: f32 = 2.5;
/// The rocks that can be shown, and what lights a cave.
pub const ROCKS: [&str; 4] = ["limestone", "basalt", "sandstone", "ice"];
pub const LIGHTS: [&str; 4] = ["torches", "crystals", "mushrooms", "none"];
/// The radius of a shaft of daylight, and how far it rises above the vault.
pub const SHAFT: (f32, f32) = (1.9, 5.0);
/// A built doorway (`P` in the plan): half the width and the height of its opening, half the thickness of its wall.
pub const GATE: (f32, f32, f32) = (0.85, 2.4, 0.4);
/// How far the rock comes out or draws back at most around its outline.
const RELIEF: f32 = 0.5;

/// A cave, as the document tells it.
#[derive(Debug, Clone, PartialEq)]
pub struct Cave {
    pub id: String,
    /// The cells, row by row: true, open.
    pub plan: Vec<Vec<bool>>,
    pub cell: f32,
    /// The middle of the plan in the world, in x and z.
    pub centre: [f32; 2],
    pub height: f32,
    pub seed: u32,
    /// Their rank in `ROCKS` and `LIGHTS`.
    pub rock: usize,
    pub light: usize,
    /// A shaft of daylight opens above the largest room.
    pub shaft: bool,
    /// The cells that a built doorway closes.
    pub gates: Vec<Gate>,
    /// What one comes for (`T`, then `C`): a light stands there first.
    pub goals: Vec<(usize, usize)>,
    /// Its landings, ramps, bridges, lakes and pits. None: a flat floor, at zero.
    pub relief: Option<Relief>,
}

/// A built doorway: its cell, whether it is crossed from west to east (otherwise from north to south), and by how many cells
/// it is shifted along that way (in a bend, it stands at the edge of its cell).
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Gate {
    pub cell: (usize, usize),
    pub along_x: bool,
    pub shifted: f32,
}

impl Cave {
    pub fn read(v: &Value) -> Result<Self, String> {
        let number = |key: &str, otherwise: f64, (min, max): (f64, f64)| match v.get(key) {
            None => Ok(otherwise),
            Some(x) => x
                .as_f64()
                .filter(|x| (min..=max).contains(x))
                .ok_or_else(|| format!("{key}: a number from {min} to {max}")),
        };
        let id = v["id"]
            .as_str()
            .filter(|i| !i.is_empty())
            .ok_or("id: the name of the cave")?
            .to_owned();
        let rows: Vec<&str> = v["rows"]
            .as_array()
            .map(|r| r.iter().filter_map(Value::as_str).collect())
            .unwrap_or_default();
        let wide = rows.first().map_or(0, |r| r.chars().count());
        let bounds = CELLS.0..=CELLS.1;
        if v["rows"].as_array().is_none_or(|r| r.len() != rows.len())
            || !bounds.contains(&rows.len())
            || !bounds.contains(&wide)
            || rows.iter().any(|r| r.chars().count() != wide)
        {
            return Err(format!(
                "rows: from {} to {} rows of the same length, # for the rock",
                CELLS.0, CELLS.1
            ));
        }
        let plan: Vec<Vec<bool>> = rows
            .iter()
            .map(|r| r.chars().map(|c| c != '#').collect())
            .collect();
        let open_ones = plan.iter().flatten().filter(|o| **o).count();
        if open_ones == 0 || open_ones > OPEN {
            return Err(format!(
                "rows: from 1 to {OPEN} open cells ({open_ones} here)"
            ));
        }
        let border = plan[0]
            .iter()
            .chain(&plan[plan.len() - 1])
            .chain(plan.iter().flat_map(|r| [&r[0], &r[wide - 1]]));
        if border.into_iter().any(|o| *o) {
            return Err("rows: the border of the plan is rock".into());
        }
        let mut gates = Vec::new();
        for (j, r) in rows.iter().enumerate() {
            for (i, _) in r.chars().enumerate().filter(|(_, c)| *c == 'P') {
                let [o, e, n, s] = [
                    plan[j][i - 1],
                    plan[j][i + 1],
                    plan[j - 1][i],
                    plan[j + 1][i],
                ];
                if [o, e, n, s].iter().filter(|o| **o).count() != 2 {
                    return Err(format!(
                        "rows: the doorway P at column {i}, row {j} (from 0) must touch exactly two open cells, one on each side (in a cross); its two other neighbours are rock"
                    ));
                }
                gates.push(Gate {
                    cell: (i, j),
                    along_x: o || e,
                    shifted: if o == e {
                        0.0
                    } else if e {
                        0.36
                    } else {
                        -0.36
                    },
                });
            }
        }
        let at = v["at"]
            .as_array()
            .map_or(Some([0.0, 0.0]), |a| {
                (a.len() == 2)
                    .then(|| Some([a[0].as_f64()?, a[1].as_f64()?]))
                    .flatten()
            })
            .filter(|a| a.iter().all(|x| x.abs() <= 1.0e4))
            .ok_or("at: [x, z] of the middle")?;
        let seed = match v.get("seed") {
            None => 0,
            Some(s) => s
                .as_u64()
                .and_then(|s| u32::try_from(s).ok())
                .ok_or("seed: a whole number, zero or more")?,
        };
        let among = |key: &str, names: &[&str]| match v.get(key) {
            None => Ok(0),
            Some(x) => names
                .iter()
                .position(|n| x.as_str() == Some(n))
                .ok_or_else(|| format!("{key}: {}", names.join(", "))),
        };
        let shaft = match v.get("shaft") {
            None => true,
            Some(b) => b.as_bool().ok_or("shaft: true or false")?,
        };
        let mut goals: Vec<(char, usize, usize)> = rows
            .iter()
            .enumerate()
            .flat_map(|(j, r)| {
                r.chars()
                    .enumerate()
                    .filter(|(_, c)| matches!(c, 'T' | 'C'))
                    .map(move |(i, c)| (c, i, j))
            })
            .collect();
        goals.sort_by_key(|b| (b.0 != 'T', b.1, b.2));
        let cell = number("cell", 4.0, CELL)? as f32;
        let relief = Relief::read(v, &plan, cell)?;
        if let Some(r) = &relief {
            for p in &gates {
                let (i, j) = (p.cell.0 as isize, p.cell.1 as isize);
                let here = r.at(i, j);
                if !matches!(here, Some(Ground::Landing(_)))
                    || [(1, 0), (-1, 0), (0, 1), (0, -1)]
                        .iter()
                        .filter_map(|(a, b)| r.at(i + a, j + b))
                        .any(|v| v != here.unwrap_or(v))
                {
                    return Err(format!(
                        "levels: the doorway P at column {i}, row {j} is on a landing, and its two neighbours at the same height"
                    ));
                }
            }
        }
        Ok(Cave {
            relief,
            goals: goals.into_iter().map(|(_, i, j)| (i, j)).collect(),
            gates,
            rock: among("rock", &ROCKS)?,
            light: among("light", &LIGHTS)?,
            shaft,
            id,
            plan,
            cell,
            centre: at.map(|x| x as f32),
            height: number("height", 6.0, HEIGHT)? as f32,
            seed,
        })
    }

    /// The caves of a document (`decor.caves`); what is not one is left out.
    pub fn all_in(doc: &Value) -> Vec<Self> {
        doc["decor"]["caves"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|g| Self::read(g).ok())
            .take(CAVES)
            .collect()
    }
    pub fn wide(&self) -> usize {
        self.plan[0].len()
    }
    pub fn high(&self) -> usize {
        self.plan.len()
    }
    pub fn is_open(&self, i: isize, j: isize) -> bool {
        i >= 0
            && j >= 0
            && self
                .plan
                .get(j as usize)
                .and_then(|r| r.get(i as usize))
                .copied()
                .unwrap_or(false)
    }
    /// The corner of the plan, where x and z are smallest.
    pub fn corner(&self) -> [f32; 2] {
        [
            self.centre[0] - self.wide() as f32 * self.cell / 2.0,
            self.centre[1] - self.high() as f32 * self.cell / 2.0,
        ]
    }
    /// The middle of a cell, in the world.
    pub fn middle(&self, i: usize, j: usize) -> [f32; 2] {
        let c = self.corner();
        [
            c[0] + (i as f32 + 0.5) * self.cell,
            c[1] + (j as f32 + 0.5) * self.cell,
        ]
    }
}

impl Cave {
    /// Where a built doorway stands, in the world.
    pub fn passage(&self, p: &Gate) -> [f32; 2] {
        let c = self.middle(p.cell.0, p.cell.1);
        let d = p.shifted * self.cell;
        if p.along_x {
            [c[0] + d, c[1]]
        } else {
            [c[0], c[1] + d]
        }
    }
    /// Does one pass from this cell to its neighbour, `b`: (1, 0), (−1, 0), (0, 1) or (0, −1)?
    pub fn link(&self, c: (usize, usize), b: (isize, isize)) -> Link {
        if !self.is_open(c.0 as isize, c.1 as isize)
            || !self.is_open(c.0 as isize + b.0, c.1 as isize + b.1)
        {
            return Link::No;
        }
        self.relief.as_ref().map_or(Link::Sure, |r| r.link(c, b))
    }
    /// The height one walks at in the middle of a cell; none in a pit.
    pub fn floor(&self, i: usize, j: usize) -> Option<f32> {
        self.relief
            .as_ref()
            .map_or(Some(0.0), |r| r.middle(i, j, self.cell))
    }
}

/// What is known of a vertical line: the distance to the outline, the vault, the floor and how upright its slope is, the foot of the walls.
#[derive(Debug, Clone, Copy)]
struct Here {
    d: f32,
    vault: f32,
    floor: f32,
    straight: f32,
    crest: f32,
    base: f32,
    border: (f32, f32),
}

fn hash(x: i32, y: i32, z: i32, seed: u32) -> f32 {
    let mut h = (x as u32).wrapping_mul(0x9E37_79B1)
        ^ (y as u32).wrapping_mul(0x85EB_CA77)
        ^ (z as u32).wrapping_mul(0x27D4_EB2F)
        ^ seed.wrapping_mul(0xC2B2_AE3D);
    h ^= h >> 15;
    h = h.wrapping_mul(0x2C1B_3C6D);
    h ^= h >> 12;
    h = h.wrapping_mul(0x297A_2D39);
    h ^= h >> 15;
    (h >> 8) as f32 / 16_777_216.0
}
/// A soft noise in space, from −1 to 1, whose patterns are a metre wide.
pub fn noise(p: Vec3, seed: u32) -> f32 {
    let i = p.floor();
    let t = p - i;
    let f = t * t * t * (t * (t * 6.0 - 15.0) + 10.0);
    let (x, y, z) = (i.x as i32, i.y as i32, i.z as i32);
    let c = |a: i32, b: i32, d: i32| hash(x + a, y + b, z + d, seed);
    let line = |b: i32, d: i32| {
        let (u, v) = (c(0, b, d), c(1, b, d));
        u + (v - u) * f.x
    };
    let plan = |d: i32| {
        let (u, v) = (line(0, d), line(1, d));
        u + (v - u) * f.y
    };
    let (u, v) = (plan(0), plan(1));
    (u + (v - u) * f.z) * 2.0 - 1.0
}
/// Broken rock: space is shared into blocks of about a metre, and each has its face, turned its own way.
/// First how far it comes out (from about −0.5 to 0.5), then the distance to the nearest crack.
fn breaks(p: Vec3, seed: u32) -> (f32, f32) {
    let i = p.floor();
    let (mut d1, mut d2, mut face) = (9.0f32, 9.0f32, 0.0);
    for z in -1..=1 {
        for y in -1..=1 {
            for x in -1..=1 {
                let c = i + Vec3::new(x as f32, y as f32, z as f32);
                let h = |k: u32| hash(c.x as i32, c.y as i32, c.z as i32, seed ^ k);
                let e = p
                    - (c + Vec3::new(
                        0.15 + 0.7 * h(0x31),
                        0.15 + 0.7 * h(0x32),
                        0.15 + 0.7 * h(0x33),
                    ));
                let d = e.length_squared();
                if d < d1 {
                    (d2, d1) = (d1, d);
                    face = e.dot(Vec3::new(h(0x34) - 0.5, h(0x35) - 0.5, h(0x36) - 0.5)) * 1.5
                        + (h(0x37) - 0.5) * 0.45;
                } else {
                    d2 = d2.min(d);
                }
            }
        }
    }
    (face, d2.sqrt() - d1.sqrt())
}
/// Gradient noise in space, from about −1 to 1, patterns a metre wide: the
/// same construction the world's terrain relief is made of
/// (`this_3d_world::terrain_relief`, there in two dimensions because a height
/// field cannot close over a cave), carried into three. Value noise, which
/// this rock used before, has no crests: its bumps are round at every size,
/// and a wall of it reads as wax however many octaves are summed. Gradient
/// noise crosses zero with a slope, so folding it makes the sharp crests and
/// gullies the terrain recipe calls `ridge`.
fn gradient_noise(p: Vec3, seed: u32) -> f32 {
    let i = p.floor();
    let t = p - i;
    let f = t * t * t * (t * (t * 6.0 - 15.0) + 10.0);
    let corner = |a: i32, b: i32, d: i32| {
        let (x, y, z) = (i.x as i32 + a, i.y as i32 + b, i.z as i32 + d);
        // A unit-ish gradient from the hash, as the terrain kernel draws its
        // two-dimensional ones: no table, the same bits everywhere.
        let g = Vec3::new(
            hash(x, y, z, seed) * 2.0 - 1.0,
            hash(x, y, z, seed ^ 0x51) * 2.0 - 1.0,
            hash(x, y, z, seed ^ 0xA7) * 2.0 - 1.0,
        )
        .normalize_or(Vec3::X);
        g.dot(t - Vec3::new(a as f32, b as f32, d as f32))
    };
    let line = |b: i32, d: i32| {
        let (u, v) = (corner(0, b, d), corner(1, b, d));
        u + (v - u) * f.x
    };
    let plan = |d: i32| {
        let (u, v) = (line(0, d), line(1, d));
        u + (v - u) * f.y
    };
    let (u, v) = (plan(0), plan(1));
    ((u + (v - u) * f.z) * 1.9).clamp(-1.0, 1.0)
}
/// How far rock draws back at every size at once, from about 0 to 1: the
/// world's relief recipe at cave scale. The recipe the terrain is defined by
/// (`ReliefRecipe`) is read at the sizes a cave has: octaves at lacunarity 2
/// with gain `2^-H`, H = 0.75, the Hurst exponent of natural fracture and
/// dissolution surfaces; every octave folded toward its crests (`ridge`);
/// the sum terraced into beds (`terrace_step`, flat tread then riser, as
/// strata weather); and a cliff mask (`cliff_height`) that lifts whole
/// faces. The cascade stops where the mesh stops seeing (wavelength under
/// twice its pitch would only alias), so the number of octaves is read off
/// the mesh, not chosen. Vertically the pattern is stretched: water runs
/// down, and dissolution flutes follow it.
fn cascade(q: Vec3, seed: u32, mesh: f32) -> f32 {
    const H: f32 = 0.75;
    const RIDGE: f32 = 0.5;
    // (Slantwise, so that no octave follows an axis; down is stretched.)
    let turn = |p: Vec3| Vec3::new(p.x * 0.83 + p.z * 0.55, p.y * 0.55, p.z * 0.83 - p.x * 0.55);
    let (mut sum, mut weight, mut f) = (0.0f32, 1.0f32, 0.3f32);
    while 1.0 / f >= 2.0 * mesh {
        // (Not normalised by the number of octaves: a finer mesh must add
        // roughness at its size, not dilute the sizes already there. Each
        // octave carries its own seed and offset, as the terrain kernel's
        // do, so octaves never share their zeros.)
        let n = gradient_noise(
            turn(q) * f + Vec3::splat(weight * 17.31),
            seed ^ (f * 64.0) as u32,
        );
        let folded = 1.0 - n.abs();
        let ridged = 2.0 * folded * folded - 1.0;
        sum += weight * (n + RIDGE * (ridged - n));
        f *= 2.0;
        weight *= 2f32.powf(-H);
    }
    let mut height = (0.5 + 0.27 * sum).clamp(0.0, 1.0);
    // Beds: the recipe's terraces, at the step strata weather to here. Flat
    // tread over three quarters of a step, then the riser.
    const STEP: f32 = 0.16;
    const STRENGTH: f32 = 0.18;
    let steps = height / STEP;
    let whole = steps.floor();
    let t = steps - whole;
    let riser = smoothstep(0.75, 1.0, t);
    height = STEP * (whole + t + STRENGTH * (riser - t));
    // Faces: the recipe's cliff mask, a broad field that lifts whole
    // stretches of wall out of the sum, sharp as `cliff_sharpness` says.
    let mask = gradient_noise(turn(q) * 0.16, seed ^ 0xC11F);
    height += 0.06 * smoothstep(-0.08, 0.08, mask);
    height.clamp(0.0, 1.0)
}
/// The floor's own relief, sampled from the world's terrain recipe itself:
/// a height field is exactly what a floor and a lake bed are, so there the
/// cave does not imitate the recipe, it calls it. Wavelength, terraces and
/// cliffs at cave scale; from 0 to 1 over the recipe's own bounds.
fn ground_relief(seed: u32) -> this_3d_world::terrain_relief::Relief {
    use this_3d_world::terrain_relief::{Relief, ReliefRecipe};
    Relief::new(ReliefRecipe {
        seed: u64::from(seed) ^ 0xCA7E,
        base: 0.0,
        amplitude: 1.0,
        wavelength: 3.5,
        octaves: 10,
        lacunarity: 2.0,
        gain: 2f64.powf(-0.75),
        ridge: 0.65,
        terrace_step: 0.22,
        terrace_strength: 0.7,
        cliff_height: 0.35,
        cliff_wavelength: 9.0,
        cliff_sharpness: 0.85,
    })
    .expect("the cave ground recipe is inside the world's ranges")
}
/// Dissolution cups: broad hollows parted by sharp crests, as scallops are on a
/// limestone wall (centimetres to metres, steeper down-current). From about 0 at
/// a crest to 1 in a cup; the square root makes the crest a singularity, which
/// is what a receding interface does to its humps.
fn cups(q: Vec3, seed: u32) -> f32 {
    let n = noise(
        Vec3::new(q.x * 0.9 + q.z * 0.44, q.y * 0.5, q.z * 0.9 - q.x * 0.44) * 2.3,
        seed,
    );
    n.abs().sqrt()
}
/// The smaller of two numbers, the angle between them rounded over `k`.
fn rounded(a: f32, b: f32, k: f32) -> f32 {
    let h = (k - (a - b).abs()).max(0.0) / k;
    a.min(b) - h * h * k * 0.25
}
/// A mesh: its places, the normals of its rock (toward the open), its triangles.
#[derive(Debug, Clone, Default)]
pub struct Shell {
    pub places: Vec<Vec3>,
    pub normals: Vec<Vec3>,
    pub triangles: Vec<[u32; 3]>,
}

/// The field of a cave: the distance to the rock.
#[derive(Debug, Clone)]
pub struct Rock {
    pub cave: Cave,
    x0: f32,
    z0: f32,
    l: usize,
    p: usize,
    /// The distance to the outline, positive in the open, at the nodes of the survey.
    outline: Vec<f32>,
    /// The columns, from floor to vault: x, z, radius.
    pub columns: Vec<[f32; 3]>,
    /// The axis of the shaft of daylight.
    pub shaft: Option<[f32; 2]>,
    survey: Option<Survey>,
    /// The world's terrain recipe at cave scale, for the floor and the bed.
    ground: this_3d_world::terrain_relief::Relief,
    /// Pitch of the dressed rock, shared with the probes that place objects on it.
    pub(crate) fine_mesh: f32,
}

impl Rock {
    pub fn new(cave: &Cave) -> Self {
        let g = cave.clone();
        let c = g.corner();
        // A cell of margin: the outline never touches the edge of the survey.
        let (x0, z0) = (c[0] - g.cell, c[1] - g.cell);
        let (l, p) = (
            ((g.wide() + 2) as f32 * g.cell / PITCH).ceil() as usize + 1,
            ((g.high() + 2) as f32 * g.cell / PITCH).ceil() as usize + 1,
        );
        // Open or full, then spread three times: the corners of the plan are rounded, a corridor keeps its width.
        let mut o: Vec<f32> = (0..l * p)
            .map(|k| {
                let (x, z) = (
                    (k % l) as f32 * PITCH - g.cell,
                    (k / l) as f32 * PITCH - g.cell,
                );
                f32::from(g.is_open((x / g.cell).floor() as isize, (z / g.cell).floor() as isize))
            })
            .collect();
        let r = ((0.27 * g.cell / PITCH).round() as usize).max(1);
        for _ in 0..3 {
            o = spread(&o, l, p, r);
        }
        // Two open cells that only touch by a corner do not communicate: the rock holds there.
        for j in 0..=g.high() as isize {
            for i in 0..=g.wide() as isize {
                let [a, b, c, d] =
                    [(i - 1, j - 1), (i, j - 1), (i - 1, j), (i, j)].map(|(i, j)| g.is_open(i, j));
                if a != d || b != c || a == b {
                    continue;
                }
                let (cx, cz) = (
                    (i as f32 + 1.0) * g.cell / PITCH,
                    (j as f32 + 1.0) * g.cell / PITCH,
                );
                let wide = 0.62 * g.cell / PITCH;
                for v in (cz - wide).max(0.0) as usize..=((cz + wide) as usize).min(p - 1) {
                    for u in (cx - wide).max(0.0) as usize..=((cx + wide) as usize).min(l - 1) {
                        let t = 1.0
                            - ((u as f32 - cx) * (u as f32 - cx)
                                + (v as f32 - cz) * (v as f32 - cz))
                                / (wide * wide);
                        if t > 0.0 {
                            o[v * l + u] -= 0.45 * t * t;
                        }
                    }
                }
            }
        }
        // The threshold wavers, so that the wall does not follow the grid.
        let ripples = |x: f32, z: f32| {
            let q = Vec3::new(x, 0.0, z);
            0.5 * noise(q / 9.0, g.seed) + 0.35 * noise(q / 4.2, g.seed ^ 0x51)
        };
        let threshold = |k: usize| {
            0.54 + 0.12 * ripples(x0 + (k % l) as f32 * PITCH, z0 + (k / l) as f32 * PITCH)
        };
        let f: Vec<f32> = o
            .iter()
            .enumerate()
            .map(|(k, o)| o - threshold(k))
            .collect();
        let outline = distances(&f, l, p);
        let survey = g
            .relief
            .as_ref()
            .map(|f| Survey::new(&g, f, (x0, z0), (l, p)));
        let ground = ground_relief(g.seed);
        let open = g.plan.iter().flatten().filter(|o| **o).count();
        let fine_mesh = if open as f32 * g.cell * g.cell < 3000.0 {
            0.10
        } else {
            0.16
        };
        let mut r = Rock {
            cave: g,
            x0,
            z0,
            l,
            p,
            outline,
            columns: Vec::new(),
            shaft: None,
            survey,
            ground,
            fine_mesh,
        };
        r.build();
        r
    }
    /// What stands in the large rooms: columns at the corners of four open cells, far from the walls and from the
    /// middle of the cells, where the host puts its things; and the shaft of daylight at the heart of the largest.
    fn build(&mut self) {
        let g = self.cave.clone();
        let c = g.corner();
        let mut corners = Vec::new();
        for j in 1..g.high() as isize {
            for i in 1..g.wide() as isize {
                if [(i - 1, j - 1), (i, j - 1), (i - 1, j), (i, j)]
                    .iter()
                    .all(|(i, j)| g.is_open(*i, *j))
                {
                    let q = [c[0] + i as f32 * g.cell, c[1] + j as f32 * g.cell];
                    corners.push((
                        q,
                        self.wide(q[0], q[1]),
                        hash(i as i32, j as i32, 7, g.seed),
                    ));
                }
            }
        }
        if g.shaft {
            // (The widest; between equals, the luck of the seed.)
            let best = corners
                .iter()
                .max_by(|a, b| (a.1 + 0.4 * a.2).total_cmp(&(b.1 + 0.4 * b.2)));
            self.shaft = best.filter(|q| q.1 > SHAFT.0 + 0.6).map(|q| q.0);
        }
        // (A column only stands on a landing: not on a ramp, on the edge of a drop or in the water.)
        let same = |q: &[f32; 2]| {
            g.relief.as_ref().is_none_or(|r| {
                let (i, j) = (
                    ((q[0] - c[0]) / g.cell).round() as isize,
                    ((q[1] - c[1]) / g.cell).round() as isize,
                );
                let s = r.at(i, j);
                matches!(s, Some(Ground::Landing(_)))
                    && [(-1, 0), (0, -1), (-1, -1)]
                        .iter()
                        .all(|(a, b)| r.at(i + a, j + b) == s)
            })
        };
        for (q, d, h) in corners {
            if !same(&q) {
                continue;
            }
            let far = |o: &[f32; 2], m: f32| {
                (q[0] - o[0]) * (q[0] - o[0]) + (q[1] - o[1]) * (q[1] - o[1]) > m * m
            };
            if d < 0.95 * g.cell
                || h > 0.4
                || self.shaft.is_some_and(|p| !far(&p, 1.6 * g.cell))
                || self
                    .columns
                    .iter()
                    .any(|k| !far(&[k[0], k[1]], 1.9 * g.cell))
            {
                continue;
            }
            self.columns.push([q[0], q[1], g.cell * (0.15 + 0.22 * h)]);
        }
    }

    /// The distance to the outline of the cave seen from above, positive inside.
    pub fn wide(&self, x: f32, z: f32) -> f32 {
        let (u, v) = (
            ((x - self.x0) / PITCH).clamp(0.0, (self.l - 1) as f32 - 1e-3),
            ((z - self.z0) / PITCH).clamp(0.0, (self.p - 1) as f32 - 1e-3),
        );
        let (i, j) = (u as usize, v as usize);
        let (fu, fv) = (u - i as f32, v - j as f32);
        let c = |i: usize, j: usize| self.outline[j * self.l + i];
        let (a, b) = (
            c(i, j) + (c(i + 1, j) - c(i, j)) * fu,
            c(i, j + 1) + (c(i + 1, j + 1) - c(i, j + 1)) * fu,
        );
        a + (b - a) * fv
    }

    /// The height of the vault: low near the walls and in the corridors, high at the heart of the rooms.
    pub fn vault(&self, x: f32, z: f32) -> f32 {
        self.here(x, z).vault
    }
    fn here(&self, x: f32, z: f32) -> Here {
        let g = &self.cave;
        let d = self.wide(x, z);
        let (floor, straight, crest, base) = self
            .survey
            .as_ref()
            .map_or((0.0, 1.0, 0.0, 0.0), |r| r.at(x, z));
        let q = Vec3::new(x, 0.0, z);
        let t = 1.0 - (d / (1.7 * g.cell)).clamp(0.0, 1.0);
        let climbs = SPRING + (g.height - SPRING) * (1.0 - t * t);
        Here {
            d,
            vault: base + climbs + 0.12 * g.height * noise(q / 6.5, g.seed ^ 0xA7) * (1.0 - t),
            floor,
            straight,
            crest,
            base,
            border: self.survey.as_ref().map_or((-9.0, 0.0), |r| r.border(x, z)),
        }
    }
    /// The floor under this point, bridges left out.
    pub fn bottom(&self, x: f32, z: f32) -> f32 {
        self.survey.as_ref().map_or(0.0, |r| r.at(x, z).0)
    }
    /// The height the walls rise from: that of the highest floor around.
    pub fn base(&self, x: f32, z: f32) -> f32 {
        self.survey.as_ref().map_or(0.0, |r| r.at(x, z).3)
    }
    /// The open air of a pit, without a bridge: nobody stands there.
    pub fn gapes(&self, x: f32, z: f32) -> bool {
        self.survey
            .as_ref()
            .is_some_and(|r| r.border(x, z).0 >= 0.0)
            && self.footing(x, z) <= self.bottom(x, z) + 0.5
    }
    /// The surface of the lake above this point, if there is one.
    pub fn water(&self, x: f32, z: f32) -> Option<f32> {
        self.lake_near(x, z, self.bottom(x, z), 0.0)
    }

    // A positive margin includes the dry side of the bank for blending
    // the visual relief only. It never extends the water itself.
    fn lake_near(&self, x: f32, z: f32, floor: f32, margin: f32) -> Option<f32> {
        let c = self.cave.corner();
        let (i, j) = (
            ((x - c[0]) / self.cave.cell).floor() as isize,
            ((z - c[1]) / self.cave.cell).floor() as isize,
        );
        // (The shore wavers: the neighbouring cells are read too.)
        [(0, 0), (1, 0), (-1, 0), (0, 1), (0, -1)]
            .iter()
            .find_map(
                |(a, b)| match self.cave.relief.as_ref()?.at(i + a, j + b)? {
                    Ground::Lake(h)
                    | Ground::Bridge {
                        high: h,
                        lake: true,
                        ..
                    } => Some(h - LAKE.1)
                        .filter(|y| floor < *y + margin && floor > *y - LAKE.0 - 0.1),
                    _ => None,
                },
            )
    }
    /// Where one sets foot: the floor, or the deck of a bridge.
    pub fn footing(&self, x: f32, z: f32) -> f32 {
        let s = self.bottom(x, z);
        self.survey
            .iter()
            .flat_map(|r| &r.bridges)
            .filter(|(c, along_x, half, _)| {
                let (u, w) = if *along_x {
                    (x - c[0], z - c[1])
                } else {
                    (z - c[1], x - c[0])
                };
                u.abs() < half + 1.1 && w.abs() < BRIDGE.0 - 0.1
            })
            .map(|p| p.3)
            .fold(s, f32::max)
    }
    /// The lowest point of its floor.
    pub fn lowest(&self) -> f32 {
        self.survey.as_ref().map_or(0.0, |r| r.low)
    }

    /// The distance to the rock at this point, positive in the open. (Exact near it, only large far away.)
    pub fn clearance(&self, q: Vec3) -> f32 {
        let here = self.here(q.x, q.z);
        if here.d < -2.0 {
            return here.d;
        }
        self.clearance_here(q, &here)
    }
    /// The same, its vertical line already read.
    fn clearance_here(&self, q: Vec3, here: &Here) -> f32 {
        let v = self.without_bridge(q, here);
        let g = self.cave.seed;
        self.survey
            .iter()
            .flat_map(|r| &r.bridges)
            .fold(v, |v, (c, along_x, half, high)| {
                // A bridge: a straight slab on top, an arch below, thicker at its abutments.
                let (u, w) = if *along_x {
                    (q.x - c[0], q.z - c[1])
                } else {
                    (q.z - c[1], q.x - c[0])
                };
                if u.abs() > half + 1.9
                    || w.abs() > BRIDGE.0 + 1.6
                    || q.y > high + 1.5
                    || q.y < high - 5.0
                {
                    return v;
                }
                let t = (u / half) * (u / half);
                let eaten = 0.16 * noise(q * Vec3::new(0.9, 0.7, 0.9), g ^ 0x71)
                    + 0.1 * noise(q * 2.1, g ^ 0x72);
                let below = high - BRIDGE.1 - 1.9 * t * t;
                // (Its edge rounds downward; its top stays flat where one walks.)
                let border = w.abs() - BRIDGE.0 + 0.35 * smoothstep(0.1, 1.6, high - q.y) + eaten;
                let flag = -rounded(-border, -(below - q.y - eaten), 0.5);
                v.min((-rounded(-flag, high - q.y, 0.12)).max(u.abs() - half - 1.2))
            })
    }
    fn without_bridge(&self, q: Vec3, here: &Here) -> f32 {
        let g = self.cave.seed;
        let Here {
            d,
            vault,
            floor,
            straight,
            crest,
            base,
            border: (border, rim),
        } = *here;
        // Above the floor, along its slope; and how much of a cliff it is.
        let foot = ((q.y - floor) * straight).max(q.y - crest);
        let cliff = smoothstep(0.28, 0.5, 1.0 - straight);
        // (A wall rises from the base; under it, at the edge of a pit, it goes straight down.)
        let y = q.y - base;
        let near =
            |c: &[f32], r: f32| (q.x - c[0]) * (q.x - c[0]) + (q.z - c[1]) * (q.z - c[1]) < r * r;
        let at_the_gate = self
            .cave
            .gates
            .iter()
            .any(|p| near(&self.cave.passage(p), self.cave.cell + 1.0));
        // (In a pit, the walls come forward as they go down.)
        let sump = border > -0.6 && border < 2.6 && q.y < rim;
        if !at_the_gate
            && !sump
            && !self.columns.iter().any(|c| near(c, c[2] + 4.0))
            && !self.shaft.is_some_and(|c| near(&c, SHAFT.0 + 4.0))
        {
            // The relief moves the rock by a metre at most: farther from it, it changes nothing.
            let bulk = rounded(d, (vault - q.y) * 0.85, 1.8);
            if bulk > 2.0 && (cliff <= 0.0 || foot.abs() > 1.2) {
                return bulk.min(foot);
            }
            if bulk < -1.5 {
                return bulk;
            }
        }
        // Bumps, edges, and beds that are nearly flat: the rock was laid in layers.
        // Gradient noise, as the world's relief is made: value noise here
        // made every shoulder round, at the largest size as at the smallest.
        let bumps = 0.62 * gradient_noise(q * Vec3::new(0.3, 0.36, 0.3), g ^ 0x11)
            + 0.26 * gradient_noise(q * 0.85, g ^ 0x12);
        let edges = 0.5 - gradient_noise(q * Vec3::new(0.55, 0.4, 0.55), g ^ 0x13).abs();
        let layer = q.y * 0.9 + 0.8 * noise(q * Vec3::new(0.12, 0.0, 0.12), g ^ 0x14);
        let bed = {
            let t = layer - layer.floor();
            (if t < 0.75 { t / 0.75 } else { (1.0 - t) / 0.25 }) - 0.5
        };
        // (Far from the wall and the vault, their details change nothing here: they are left out.)
        let blocks = if d < 1.6 || y > SPRING - 1.0 || cliff > 0.0 {
            // (Space is twisted before it is broken: shoulders, not tiles.)
            let t = q + 0.9
                * Vec3::new(
                    noise(q * 0.4, g ^ 0x2A),
                    0.6 * noise(q * 0.4, g ^ 0x2B),
                    noise(q * 0.4, g ^ 0x2C),
                );
            let (face, crack) = breaks(t * Vec3::new(0.52, 0.8, 0.52), g ^ 0x17);
            // (The faces nearly meet where they break: a step, not a flake that floats.)
            face * (0.3 + 0.7 * smoothstep(0.0, 0.2, crack))
        } else {
            0.0
        };
        let relief = RELIEF * (0.7 * bumps + 0.3 * edges + 0.3 * bed + 1.2 * blocks);
        // (At head height the wall stays back; higher up, it may overhang.)
        let wall_at = d + relief - 0.25 * RELIEF * smoothstep(1.5, 3.5, y);
        let ceiling = (vault - q.y) * 0.85 + 1.1 * relief;
        let mut hollow = rounded(wall_at, ceiling, 1.8);
        for c in &self.columns {
            let r = ((q.x - c[0]) * (q.x - c[0]) + (q.z - c[1]) * (q.z - c[1])).sqrt();
            if r > c[2] + 4.0 {
                continue;
            }
            // A stalactite and a stalagmite that have met: a thin waist, a wide foot and a wide head.
            let t = ((q.y - floor) / (vault - floor).max(1.0)).clamp(0.0, 1.0) * 2.0 - 1.1;
            hollow = rounded(
                hollow,
                r - c[2] * (0.75 + 0.8 * t * t)
                    + 0.22 * bumps
                    + 0.16 * noise(q * Vec3::new(1.5, 0.3, 1.5), g ^ 0x16)
                    + 0.07 * noise(q * Vec3::new(4.2, 0.6, 4.2), g ^ 0x18),
                1.1,
            );
        }
        if let Some(p) = self.shaft {
            // The shaft goes through the vault: its open air is added to theirs.
            let r = ((q.x - p[0]) * (q.x - p[0]) + (q.z - p[1]) * (q.z - p[1])).sqrt();
            let v = vault;
            if r < SHAFT.0 + 4.0 && q.y > v - 4.0 {
                let hole = (SHAFT.0 - r + 1.3 * relief)
                    .min(v + SHAFT.1 - q.y)
                    .min(q.y - v + 3.0);
                hollow = -rounded(-hollow, -hole, 1.4);
            }
        }
        let mut threshold = 1.0f32;
        for gate in &self.cave.gates {
            let c = self.cave.passage(gate);
            let (u, w) = if gate.along_x {
                (q.x - c[0], q.z - c[1])
            } else {
                (q.z - c[1], q.x - c[0])
            };
            if u.abs() > 2.5 || w.abs() > self.cave.cell {
                continue;
            }
            // (No scree in the doorway: its floor is flat from one jamb to the other.)
            threshold = threshold.min(smoothstep(GATE.2 + 0.2, GATE.2 + 1.6, u.abs()));
            // A wall across the corridor, with an opening through it.
            let wall = (u.abs() - GATE.2).max((GATE.0 - w.abs()).min(GATE.1 - (q.y - floor)));
            hollow = hollow.min(wall + 0.06 * bumps);
        }
        // The floor: flat, except at the foot of the walls where scree piles up.
        let scree = 0.35 + 0.6 * (0.5 + 0.5 * noise(q * Vec3::new(0.22, 0.0, 0.22), g ^ 0x15));
        // (A cliff is of the same rock as the walls: its blocks come out and draw back too.)
        // (They only hollow it: nothing sticks out of the landing, and no deeper than eighty centimetres under the floor.)
        let foot = if cliff > 0.0 {
            (foot + cliff * 0.75 * relief.max(-0.04))
                .min(q.y - floor + 0.8)
                .max(q.y - crest)
        } else {
            foot
        };
        let v = rounded(hollow, foot, (scree * threshold).max(0.02));
        if !sump {
            return v;
        }
        // The walls of a pit: beds and blocks that come out over the drop, the more so the lower; its edge stays where it is.
        let hollows = (rim - 0.25 - q.y).max(0.0);
        let comes_out =
            smoothstep(0.0, 2.2, hollows) * (0.75 + 1.5 * relief).max(0.0) + 0.05 * hollows;
        rounded(
            v,
            border - comes_out.min(1.5),
            0.3 * smoothstep(0.0, 1.0, hollows) + 0.02,
        )
    }
    /// The same rock, seen from near: edges and hollows of a few centimetres, always behind what is bumped into.
    pub fn fine(&self, q: Vec3) -> f32 {
        self.fine_with_pitch(q, self.fine_mesh)
    }
    fn fine_with_pitch(&self, q: Vec3, mesh: f32) -> f32 {
        let here = self.here(q.x, q.z);
        if here.d < -2.0 {
            return here.d;
        }
        self.fine_at(q, self.clearance_here(q, &here), &here, mesh)
    }
    fn fine_at(&self, q: Vec3, v: f32, here: &Here, mesh: f32) -> f32 {
        if v.abs() > 1.2 {
            return v;
        }
        let g = self.cave.seed;
        // (A column is calcite that has flowed, not broken rock: its breaks fade.)
        let flowed = self
            .columns
            .iter()
            .map(|c| {
                ((q.x - c[0]) * (q.x - c[0]) + (q.z - c[1]) * (q.z - c[1])).sqrt() / (c[2] * 2.1)
            })
            .fold(3.0, f32::min);
        // On the bank, fade all dry relief down to the physical shoreline.
        // Leave the first 25 cm of air clear for the mesh samples, then
        // restore the wall detail. The bed has its own depth mask below.
        let lake = self.lake_near(q.x, q.z, here.floor, LAKE.1);
        let dry = lake.map_or(1.0, |y| {
            smoothstep(0.0, LAKE.1, here.floor - y).max(smoothstep(0.25, 0.5, q.y - y))
        });
        let high = smoothstep(0.02, 0.5, q.y - here.floor)
            .max(smoothstep(0.28, 0.5, 1.0 - here.straight))
            .max(0.35)
            * dry
            * (0.12 + 0.88 * smoothstep(1.05, 1.5, flowed));
        // (A bridge is thin: the rock hardly draws back there, or it would have holes.)
        let bridge = self
            .survey
            .iter()
            .flat_map(|r| &r.bridges)
            .any(|(c, along_x, half, high)| {
                let (u, w) = if *along_x {
                    (q.x - c[0], q.z - c[1])
                } else {
                    (q.z - c[1], q.x - c[0])
                };
                u.abs() < half + 1.2
                    && w.abs() < BRIDGE.0 + 0.6
                    && q.y > high - 3.2
                    && q.y < high + 0.4
            });
        let high = if bridge { high * 0.22 } else { high };
        // (Space is twisted before it is broken: no crack is straight, no block looks like its neighbour.)
        let q0 = q
            + 0.3
                * Vec3::new(
                    noise(q * 1.1, g ^ 0x25),
                    noise(q * 1.1, g ^ 0x26),
                    noise(q * 1.1, g ^ 0x27),
                )
            + 0.55 * Vec3::new(noise(q * 0.35, g ^ 0x28), 0.0, noise(q * 0.35, g ^ 0x29));
        let (face, crack) = breaks(q0 * Vec3::new(1.15, 1.75, 1.15), g ^ 0x21);
        // (Slantwise, so that the blocks follow no axis.)
        let (small, _) = breaks(
            Vec3::new(
                q.x * 0.8 + q.y * 0.5,
                q.y * 1.5 - q.z * 0.6,
                q.z * 0.8 - q.x * 0.4,
            ) * 2.1,
            g ^ 0x24,
        );
        // (Fractures again, a size down: blocks within blocks.)
        let (finer, fine_crack) = breaks(q0 * Vec3::new(2.6, 3.4, 2.6), g ^ 0x2D);
        // Beds do not melt into one another: each keeps a ledge where the
        // softer layer under it was taken away, a step of a few centimetres
        // that runs, wavers and breaks off. Without the step the strata are
        // only a tint on a smooth wall.
        let layer = q.y * 2.6
            + 0.9 * noise(q * Vec3::new(0.16, 0.0, 0.16), g ^ 0x30)
            + 0.25 * noise(q * Vec3::new(0.7, 0.0, 0.7), g ^ 0x31);
        let bed = layer - layer.floor();
        let ledge = 0.045 * smoothstep(0.62, 0.86, bed) + 0.03 * (1.0 - smoothstep(0.0, 0.16, bed));
        // A fracture is a groove, not a change of tint: water has widened
        // the crack itself, at two sizes.
        let groove = 0.035 * (-crack / 0.045).exp() + 0.02 * (-fine_crack / 0.03).exp();
        // The floor and the lake bed take the world's terrain relief itself,
        // sampled where they lie: terraces, ridges and cliff faces at cave
        // scale, not a flat landing with noise on it. It only ever draws
        // the rock back, so footing is untouched; under the lake it fades
        // in with depth, so the shoreline the sheet was laid on does not
        // move, and the bed deepens into the relief the water defined.
        let (lo, hi) = self.ground.bounds();
        let ground = ((self.ground.sample(f64::from(q.x), f64::from(q.z)) - lo) / (hi - lo)) as f32;
        let upright = smoothstep(0.5, 0.85, here.straight);
        let floor_w = upright * (1.0 - smoothstep(0.02, 0.6, q.y - here.floor));
        // Cap the sample depth at the physical bed. A sample just below
        // dry ground must not bring the underwater displacement ashore.
        let bed_w = lake.map_or(0.0, |y| {
            upright * smoothstep(0.0, 0.5, y - q.y.max(here.floor))
        });
        v + ground * (0.34 * floor_w * dry + 0.4 * bed_w)
            + high
                * (0.16 * (0.5 + face * (0.35 + 0.65 * smoothstep(0.0, 0.15, crack)))
                + 0.06 * (0.5 + small)
                + 0.035 * (0.5 + finer * (0.35 + 0.65 * smoothstep(0.0, 0.12, fine_crack)))
                + groove
                + ledge
                // (Every size at once, down to what the mesh can carry, and the
                // cups dissolution leaves, at two sizes: this is the part that
                // was missing, and the walls read as wax without it.)
                + 0.3 * cascade(q, g ^ 0x2E, mesh)
                + 0.12 * cups(q, g ^ 0x2F)
                + 0.05 * cups(q * 2.7, g ^ 0x32)
                + 0.03 * (1.0 + noise(q * 2.1, g ^ 0x22)))
            + dry * 0.012 * (1.0 + noise(q * 1.3, g ^ 0x23))
    }
    /// Where the open is: the normal of the rock. `fine`: of the one that is seen from near.
    pub fn normal(&self, q: Vec3, e: f32, fine: bool) -> Vec3 {
        self.normal_at(q, e, fine, self.fine_mesh)
    }
    // The difference step and the pitch that selects the field's octaves
    // are distinct. A custom shell must use its own pitch for both sides.
    fn normal_at(&self, q: Vec3, e: f32, fine: bool, mesh: f32) -> Vec3 {
        let v = |d: Vec3| {
            if fine {
                self.fine_with_pitch(q + d, mesh) - self.fine_with_pitch(q - d, mesh)
            } else {
                self.clearance(q + d) - self.clearance(q - d)
            }
        };
        Vec3::new(v(Vec3::X * e), v(Vec3::Y * e), v(Vec3::Z * e)).normalize_or(Vec3::Y)
    }

    /// The extent of the survey: the smallest x and z, then the largest.
    pub fn frame(&self) -> [f32; 4] {
        [
            self.x0,
            self.z0,
            self.x0 + (self.l - 1) as f32 * PITCH,
            self.z0 + (self.p - 1) as f32 * PITCH,
        ]
    }

    /// Higher than anything open in the cave.
    pub fn summit(&self) -> f32 {
        self.survey.as_ref().map_or(0.0, |r| r.high)
            + self.cave.height * 1.12
            + RELIEF
            + if self.shaft.is_some() { SHAFT.1 } else { 0.0 }
    }

    /// The surface of the rock, by cells of this side, in this frame; `fine`: the one that is seen, otherwise the one that is bumped into. Two
    /// frames side by side, whose edges lie on the same cells, meet without a crack.
    pub fn surface(&self, mesh: f32, frame: [f32; 4], fine: bool) -> Shell {
        let (bottom, top) = self.survey.as_ref().map_or((0.0, 0.0), |r| r.extent(frame));
        let (low, high) = (
            bottom - 1.0,
            top + self.summit() - self.survey.as_ref().map_or(0.0, |r| r.high) + 0.8,
        );
        // A grid that starts from zero: the same for all the pieces.
        let rank = |v: f32| (v / mesh).round() as i32;
        let (i0, i1, j0, j1, k0, k1) = (
            rank(frame[0]),
            rank(frame[2]),
            rank(frame[1]),
            rank(frame[3]),
            rank(low),
            rank(high),
        );
        let (nx, nz, ny) = (
            (i1 - i0 + 2) as usize,
            (j1 - j0 + 2) as usize,
            (k1 - k0 + 2) as usize,
        );
        // (One more cell before: the faces of the first edge have their four vertices.)
        let place = |i: usize, k: usize, j: usize| {
            Vec3::new(
                (i0 - 1 + i as i32) as f32,
                (k0 - 1 + k as i32) as f32,
                (j0 - 1 + j as i32) as f32,
            ) * mesh
        };
        let rg = |i: usize, k: usize, j: usize| (j * nx + i) * ny + k;
        let mut v = vec![-1.0f32; nx * nz * ny];
        for j in 0..nz {
            for i in 0..nx {
                let p = place(i, 0, j);
                // (Far into the rock, or very high: nothing to see.)
                let here = self.here(p.x, p.z);
                if here.d < -1.6 {
                    continue;
                }
                let roof = if self
                    .shaft
                    .is_some_and(|c| (p.x - c[0]).abs().max((p.z - c[1]).abs()) < SHAFT.0 + 2.0)
                {
                    high
                } else {
                    here.vault + 2.0
                };
                for k in 0..ny {
                    let q = place(i, k, j);
                    if q.y < roof && q.y > here.floor - 1.5 {
                        let r = self.clearance_here(q, &here);
                        v[rg(i, k, j)] = if fine {
                            self.fine_at(q, r, &here, mesh)
                        } else {
                            r
                        };
                    }
                }
            }
        }
        // One vertex for each cell that the surface goes through, in the middle of its crossings.
        let mut m = Shell::default();
        let mut vertex = vec![u32::MAX; v.len()];
        let corners = [
            (0, 0, 0),
            (1, 0, 0),
            (0, 1, 0),
            (1, 1, 0),
            (0, 0, 1),
            (1, 0, 1),
            (0, 1, 1),
            (1, 1, 1),
        ];
        let edges = [
            (0, 1),
            (2, 3),
            (4, 5),
            (6, 7),
            (0, 2),
            (1, 3),
            (4, 6),
            (5, 7),
            (0, 4),
            (1, 5),
            (2, 6),
            (3, 7),
        ];
        for j in 0..nz - 1 {
            for i in 0..nx - 1 {
                for k in 0..ny - 1 {
                    let c = corners.map(|(a, b, d)| v[rg(i + a, k + b, j + d)]);
                    let inside = c.iter().filter(|x| **x > 0.0).count();
                    if inside == 0 || inside == 8 {
                        continue;
                    }
                    let (mut s, mut n) = (Vec3::ZERO, 0.0);
                    for (a, b) in edges {
                        if (c[a] > 0.0) == (c[b] > 0.0) {
                            continue;
                        }
                        let (pa, pb) = (corners[a], corners[b]);
                        let t = c[a] / (c[a] - c[b]);
                        let (pa, pb) = (
                            Vec3::new(pa.0 as f32, pa.1 as f32, pa.2 as f32),
                            Vec3::new(pb.0 as f32, pb.1 as f32, pb.2 as f32),
                        );
                        s += pa + (pb - pa) * t;
                        n += 1.0;
                    }
                    vertex[rg(i, k, j)] = m.places.len() as u32;
                    m.places.push(place(i, k, j) + s / n * mesh);
                }
            }
        }
        // One face for each edge of the grid that the surface goes through, between the four cells around it.
        for j in 1..nz - 1 {
            for i in 1..nx - 1 {
                for k in 1..ny - 1 {
                    let here = v[rg(i, k, j)] > 0.0;
                    for axis in 0..3 {
                        let (other_axis, turned) = match axis {
                            0 => (
                                rg(i + 1, k, j),
                                [
                                    rg(i, k - 1, j - 1),
                                    rg(i, k, j - 1),
                                    rg(i, k, j),
                                    rg(i, k - 1, j),
                                ],
                            ),
                            1 => (
                                rg(i, k + 1, j),
                                [
                                    rg(i - 1, k, j - 1),
                                    rg(i - 1, k, j),
                                    rg(i, k, j),
                                    rg(i, k, j - 1),
                                ],
                            ),
                            _ => (
                                rg(i, k, j + 1),
                                [
                                    rg(i - 1, k - 1, j),
                                    rg(i, k - 1, j),
                                    rg(i, k, j),
                                    rg(i - 1, k, j),
                                ],
                            ),
                        };
                        if here == (v[other_axis] > 0.0) {
                            continue;
                        }
                        let q = turned.map(|t| vertex[t]);
                        if q.contains(&u32::MAX) {
                            continue;
                        }
                        // (The faces look at the open.)
                        let q = if here { [q[0], q[3], q[2], q[1]] } else { q };
                        m.triangles.extend([[q[0], q[1], q[2]], [q[0], q[2], q[3]]]);
                    }
                }
            }
        }
        m.normals = m
            .places
            .iter()
            .map(|p| self.normal_at(*p, if fine { 0.3 * mesh } else { 0.5 * mesh }, fine, mesh))
            .collect();
        m.compact()
    }

    /// What is bumped into: the whole rock, by cells of half a metre, floor included: a closed sheet, of which the physics
    /// engine knows on which side the open is. (A thick floor lines it: nothing fast goes through.)
    /// The last cave asked for is kept: starting a game again does not make it again.
    pub fn walls(&self) -> Arc<Shell> {
        static LATEST: Mutex<Vec<(Cave, Arc<Shell>)>> = Mutex::new(Vec::new());
        let kept_ones = || LATEST.lock().unwrap_or_else(|e| e.into_inner());
        if let Some((_, m)) = kept_ones().iter().find(|(g, _)| *g == self.cave) {
            return m.clone();
        }
        let mut m = Shell::default();
        for part in everywhere(&self.pieces(16.0), |c| self.surface(0.5, *c, false)) {
            let base = m.places.len() as u32;
            m.places.extend(part.places);
            m.normals.extend(part.normals);
            m.triangles
                .extend(part.triangles.iter().map(|t| t.map(|i| i + base)));
        }
        let m = Arc::new(m.weld());
        let mut g = kept_ones();
        if g.len() >= CAVES {
            g.remove(0);
        }
        g.push((self.cave.clone(), m.clone()));
        m
    }
    /// Its extent, cut into squares of this side, laid on the same grid.
    pub fn pieces(&self, side: f32) -> Vec<[f32; 4]> {
        let c = self.frame();
        let (i0, i1, j0, j1) = (
            (c[0] / side).floor() as i32,
            (c[2] / side).ceil() as i32,
            (c[1] / side).floor() as i32,
            (c[3] / side).ceil() as i32,
        );
        (j0..j1)
            .flat_map(|j| {
                (i0..i1).map(move |i| {
                    [i as f32, j as f32, (i + 1) as f32, (j + 1) as f32].map(|v| v * side)
                })
            })
            .collect()
    }

    /// Can somebody of this radius go from one point to the other? `shut_ones`: circles (x, z, radius) that are not crossed. They climb
    /// a slope of forty-five degrees, not a cliff; they come down one; a pit does not give them back.
    pub fn reached(
        &self,
        start: [f32; 2],
        radius: f32,
        shut_ones: &[[f32; 3]],
    ) -> impl Fn([f32; 2]) -> bool + use<> {
        let (l, p) = (self.l, self.p);
        let spot = |k: usize| {
            (
                self.x0 + (k % l) as f32 * PITCH,
                self.z0 + (k / l) as f32 * PITCH,
            )
        };
        let floor: Vec<f32> = (0..l * p)
            .map(|k| {
                let (x, z) = spot(k);
                if self.outline[k] > 0.0 {
                    self.footing(x, z)
                } else {
                    0.0
                }
            })
            .collect();
        let free: Vec<bool> = (0..l * p)
            .map(|k| {
                let (x, z) = spot(k);
                self.outline[k] > 0.0
                    && !self.gapes(x, z)
                    && [0.75f32, 1.3]
                        .iter()
                        .all(|y| self.clearance(Vec3::new(x, floor[k] + *y, z)) > radius.min(0.7))
                    && shut_ones
                        .iter()
                        .all(|f| (x - f[0]) * (x - f[0]) + (z - f[1]) * (z - f[1]) > f[2] * f[2])
            })
            .collect();
        let (x0, z0) = (self.x0, self.z0);
        let cell = move |q: [f32; 2]| {
            (((q[1] - z0) / PITCH).round().clamp(0.0, (p - 1) as f32) as usize) * l
                + ((q[0] - x0) / PITCH).round().clamp(0.0, (l - 1) as f32) as usize
        };
        let mut seen = vec![false; l * p];
        let mut stack = vec![cell(start)];
        if !free[stack[0]] {
            stack.clear();
        }
        while let Some(c) = stack.pop() {
            if seen[c] {
                continue;
            }
            seen[c] = true;
            let (i, j) = (c % l, c / l);
            for v in [
                (i > 0).then(|| c - 1),
                (i + 1 < l).then(|| c + 1),
                (j > 0).then(|| c - l),
                (j + 1 < p).then(|| c + l),
            ]
            .into_iter()
            .flatten()
            {
                if free[v] && !seen[v] && floor[v] - floor[c] < PITCH {
                    stack.push(v);
                }
            }
        }
        move |q| seen[cell(q)]
    }
    /// The surface of the lakes, and the lava at the bottom of the pits: one sheet for each height.
    pub fn sheets(&self) -> Vec<Sheet> {
        let Some(r) = &self.cave.relief else {
            return Vec::new();
        };
        let mut sheets = Vec::<Sheet>::new();
        for (j, rank) in r.cells.iter().enumerate() {
            for (i, s) in rank.iter().enumerate() {
                let (high, lava) = match s {
                    Some(Ground::Lake(h)) => (h - LAKE.1, false),
                    Some(Ground::Bridge {
                        high, lake: true, ..
                    }) => (high - LAKE.1, false),
                    Some(Ground::Pit(h)) if r.lava => (h - PIT.1, true),
                    Some(Ground::Bridge { high, .. }) if r.lava => (high - PIT.1, true),
                    _ => continue,
                };
                match sheets
                    .iter_mut()
                    .find(|n| n.lava == lava && (n.high - high).abs() < 1e-3)
                {
                    Some(n) => n.cells.push((i, j)),
                    None => sheets.push(Sheet {
                        high,
                        lava,
                        cells: vec![(i, j)],
                    }),
                }
            }
        }
        sheets
    }
}

/// A stretch of water, or of lava: the height of its surface, and the cells it covers.
#[derive(Debug, Clone, PartialEq)]
pub struct Sheet {
    pub high: f32,
    pub lava: bool,
    pub cells: Vec<(usize, usize)>,
}

impl Shell {
    /// The vertices that two neighbouring pieces have each worked out become one, and those that no face takes go.
    fn weld(mut self) -> Self {
        let mut seen_ones = HashMap::new();
        let beds: Vec<u32> = self
            .places
            .iter()
            .enumerate()
            .map(|(i, p)| {
                *seen_ones
                    .entry(p.to_array().map(f32::to_bits))
                    .or_insert(i as u32)
            })
            .collect();
        for t in &mut self.triangles {
            *t = t.map(|i| beds[i as usize]);
        }
        // (A triangle reduced to a segment closes nothing.)
        self.triangles
            .retain(|t| t[0] != t[1] && t[1] != t[2] && t[2] != t[0]);
        self.compact()
    }
    /// Without the vertices that no face takes.
    fn compact(self) -> Self {
        let mut rank = vec![u32::MAX; self.places.len()];
        let mut m = Shell::default();
        for t in &self.triangles {
            m.triangles.push(t.map(|i| {
                let r = &mut rank[i as usize];
                if *r == u32::MAX {
                    *r = m.places.len() as u32;
                    m.places.push(self.places[i as usize]);
                    m.normals.push(self.normals[i as usize]);
                }
                *r
            }));
        }
        m
    }
}

/// Each value, averaged with its neighbours within `r` nodes, along then across.
fn spread(o: &[f32], l: usize, p: usize, r: usize) -> Vec<f32> {
    let passes = |o: &[f32], n: usize, m: usize, pitch: usize, jump: usize| {
        let mut s = vec![0.0; o.len()];
        for b in 0..m {
            for a in 0..n {
                let (start, a_) = (a.saturating_sub(r), (a + r).min(n - 1));
                let total_of: f32 = (start..=a_).map(|k| o[b * jump + k * pitch]).sum();
                s[b * jump + a * pitch] = total_of / (a_ - start + 1) as f32;
            }
        }
        s
    };
    let lengthwise = passes(o, l, p, 1, l);
    passes(&lengthwise, p, l, l, 1)
}

/// The signed distance to the line where this field is zero, at the pitch of the grid: right beside it by the slope, then from neighbour to neighbour.
fn distances(f: &[f32], l: usize, p: usize) -> Vec<f32> {
    const FAR: f32 = 1.0e6;
    let mut d = vec![FAR; l * p];
    for j in 0..p {
        for i in 0..l {
            let c = j * l + i;
            for v in [
                (i > 0).then(|| c - 1),
                (i + 1 < l).then(|| c + 1),
                (j > 0).then(|| c - l),
                (j + 1 < p).then(|| c + l),
            ]
            .into_iter()
            .flatten()
            {
                if (f[c] > 0.0) != (f[v] > 0.0) {
                    d[c] = d[c].min(PITCH * f[c].abs() / (f[c].abs() + f[v].abs()).max(1e-9));
                }
            }
        }
    }
    // (Two distances in a cross compose: the outline goes slantwise between the nodes.)
    let nearest: Vec<bool> = d.iter().map(|x| *x < FAR).collect();
    for _ in 0..2 {
        for way in 0..4 {
            for jj in 0..p {
                for ii in 0..l {
                    let (i, j) = (
                        if way & 1 == 0 { ii } else { l - 1 - ii },
                        if way & 2 == 0 { jj } else { p - 1 - jj },
                    );
                    let c = j * l + i;
                    if nearest[c] {
                        continue;
                    }
                    let a = (if i > 0 { d[c - 1] } else { FAR }).min(if i + 1 < l {
                        d[c + 1]
                    } else {
                        FAR
                    });
                    let b = (if j > 0 { d[c - l] } else { FAR }).min(if j + 1 < p {
                        d[c + l]
                    } else {
                        FAR
                    });
                    let (a, b) = (a.min(b), a.max(b));
                    let n = if b - a >= PITCH {
                        a + PITCH
                    } else {
                        (a + b + (2.0 * PITCH * PITCH - (a - b) * (a - b)).sqrt()) / 2.0
                    };
                    d[c] = d[c].min(n);
                }
            }
        }
    }
    d.iter()
        .zip(f)
        .map(|(d, f)| if *f > 0.0 { *d } else { -*d })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    const PLAN: [&str; 9] = [
        "################",
        "#....####......#",
        "#....####......#",
        "#..............#",
        "#....####......#",
        "####.#####..####",
        "####.#####..####",
        "####........####",
        "################",
    ];
    fn cave(seed: u32) -> Cave {
        Cave::read(&json!({"id": "g", "rows": PLAN, "seed": seed})).unwrap()
    }

    #[test]
    fn a_plan_is_read_or_says_what_is_wrong() {
        let g = cave(3);
        assert_eq!((g.wide(), g.high(), g.cell, g.seed), (16, 9, 4.0, 3));
        assert_eq!(g.middle(8, 4), [2.0, 0.0]);
        for (v, told) in [
            (json!({"rows": PLAN}), "id"),
            (json!({"id": "g"}), "rows"),
            (
                json!({"id": "g", "rows": ["#####", "#...#", "#..#", "#...#", "#####"]}),
                "same length",
            ),
            (
                json!({"id": "g", "rows": ["#####", "#...#", "#....", "#...#", "#####"]}),
                "border",
            ),
            (
                json!({"id": "g", "rows": ["#####", "#####", "#####", "#####", "#####"]}),
                "open cells",
            ),
            (json!({"id": "g", "rows": PLAN, "cell": 1}), "cell"),
            (json!({"id": "g", "rows": PLAN, "seed": -1}), "seed"),
            (json!({"id": "g", "rows": PLAN, "at": [1]}), "at"),
            (
                json!({"id": "g", "rows": PLAN, "rock": "chalk"}),
                "limestone",
            ),
            (
                json!({"id": "g", "rows": ["#####", "#.P.#", "#...#", "#...#", "#####"]}),
                "exactly two",
            ),
        ] {
            let e = Cave::read(&v).unwrap_err();
            assert!(e.contains(told), "{v} : {e}");
        }
    }

    /// On many seeds: one goes wherever the plan says, never elsewhere, and the floor is flat underfoot.
    #[test]
    fn the_rock_follows_its_plan() {
        for seed in 0..40 {
            let r = Rock::new(&cave(seed));
            let origin = r.cave.middle(1, 1);
            let va = r.reached(origin, 0.4, &[]);
            for j in 0..r.cave.high() {
                for i in 0..r.cave.wide() {
                    let c = r.cave.middle(i, j);
                    assert_eq!(
                        va(c),
                        r.cave.is_open(i as isize, j as isize),
                        "seed {seed}, cell {i},{j}"
                    );
                    if va(c) {
                        // (The floor there is less than four centimetres from zero.)
                        assert!(
                            r.clearance(Vec3::new(c[0], 0.04, c[1])) > 0.0
                                && r.clearance(Vec3::new(c[0], -0.02, c[1])) < 0.0,
                            "seed {seed}, cell {i},{j}: {} {}",
                            r.clearance(Vec3::new(c[0], 0.04, c[1])),
                            r.wide(c[0], c[1])
                        );
                        assert!(
                            r.vault(c[0], c[1]) > 2.6,
                            "seed {seed}: vault {}",
                            r.vault(c[0], c[1])
                        );
                    }
                }
            }
        }
    }

    /// A closed corridor is closed: two areas that only touch by a corner do not communicate.
    #[test]
    fn a_corner_lets_nobody_through() {
        for seed in 0..60 {
            let r = Rock::new(&Cave::read(&json!({"id": "g", "seed": seed, "rows": ["########", "#...####", "#...####", "#...####", "####...#", "####...#", "####...#", "########"]})).unwrap());
            let va = r.reached(r.cave.middle(2, 2), 0.25, &[]);
            assert!(
                va(r.cave.middle(3, 3)) && !va(r.cave.middle(4, 4)) && !va(r.cave.middle(5, 5)),
                "seed {seed}"
            );
            // (Not even a crack: at the corner, the rock is full from floor to vault.)
            let (a, b) = (r.cave.middle(3, 3), r.cave.middle(4, 4));
            for k in 0..12 {
                let y = k as f32 * 0.5;
                assert!(
                    (0..=40).any(|t| {
                        let t = t as f32 / 40.0;
                        r.clearance(Vec3::new(
                            a[0] + (b[0] - a[0]) * t,
                            y,
                            a[1] + (b[1] - a[1]) * t,
                        )) < -0.3
                    }),
                    "seed {seed}, at {y} m"
                );
            }
        }
    }

    /// A built doorway lets one through, and its gate closes it: nothing goes around.
    #[test]
    fn a_built_doorway_is_crossed_and_closes() {
        for seed in 0..40 {
            let r = Rock::new(&Cave::read(&json!({"id": "g", "seed": seed, "rows": ["###########", "#...###...#", "#...P.....#", "#...###...#", "###.#######", "###P#######", "#.....P####", "######....#", "###########"]})).unwrap());
            assert_eq!(
                r.cave
                    .gates
                    .iter()
                    .map(|p| (p.cell, p.along_x, p.shifted))
                    .collect::<Vec<_>>(),
                [
                    ((4, 2), true, 0.0),
                    ((3, 5), false, 0.0),
                    ((6, 6), true, -0.36)
                ]
            );
            let closed = |k: usize| {
                let c = r.cave.passage(&r.cave.gates[k]);
                [c[0], c[1], GATE.0 + 0.35]
            };
            let (a, b, c, d) = (
                r.cave.middle(1, 1),
                r.cave.middle(8, 2),
                r.cave.middle(1, 6),
                r.cave.middle(8, 7),
            );
            for (shut_ones, va_b, va_c, va_d) in [
                (vec![], true, true, true),
                (vec![closed(0)], false, true, true),
                (vec![closed(1)], true, false, false),
                (vec![closed(2)], true, true, false),
                (vec![closed(0), closed(1)], false, false, false),
            ] {
                let va = r.reached(a, 0.36, &shut_ones);
                assert_eq!(
                    (va(a), va(b), va(c), va(d)),
                    (true, va_b, va_c, va_d),
                    "seed {seed}, {shut_ones:?}"
                );
            }
        }
    }

    const RELIEF_PLAN: [&str; 13] = [
        "################",
        "#...#.....######",
        "#.........##...#",
        "#...#.....##...#",
        "#####.....##...#",
        "######.####....#",
        "######.........#",
        "######.####...##",
        "####.....#######",
        "####.....#######",
        "####.....###...#",
        "####...........#",
        "################",
    ];
    const RELIEF_LEVELS: [&str; 13] = [
        "################",
        "#000#11112######",
        "#000/1~~12##333#",
        "#000#1~~12##333#",
        "#####11112##333#",
        "######/####_/__#",
        "######2====22__#",
        "######/####222##",
        "####11111#######",
        "####1_1~1#######",
        "####1_1~1###222#",
        "####11111//2222#",
        "################",
    ];
    fn in_relief(seed: u32, step: f64) -> Cave {
        Cave::read(&json!({"id": "g", "rows": RELIEF_PLAN, "levels": RELIEF_LEVELS, "step": step, "seed": seed})).unwrap()
    }

    #[test]
    fn shell_normals_follow_the_field_at_the_meshed_pitch() {
        let cave = Cave::read(&json!({"id":"g", "seed":6, "shaft":false,
            "rows":["#####","#...#","#...#","#...#","#####"]}))
        .unwrap();
        let rock = Rock::new(&cave);
        // A strip straddling the west wall, including the floor and vault.
        for mesh in [0.10, 0.13, 0.16] {
            let shell = rock.surface(mesh, [-7.0, -0.5, -4.5, 0.5], true);
            assert!(shell.places.len() > 50);
            let sample = |p: Vec3| {
                let here = rock.here(p.x, p.z);
                rock.fine_at(p, rock.clearance(p), &here, mesh)
            };
            for (&p, &n) in shell.places.iter().zip(&shell.normals) {
                if mesh == rock.fine_mesh {
                    assert_eq!(rock.fine(p), sample(p));
                    assert_eq!(rock.normal(p, 0.3 * mesh, true), n);
                }
                let slope = |axis: Vec3| {
                    let d = axis * (0.3 * mesh);
                    sample(p + d) - sample(p - d)
                };
                let expected =
                    Vec3::new(slope(Vec3::X), slope(Vec3::Y), slope(Vec3::Z)).normalize_or(Vec3::Y);
                assert!(
                    n.distance(expected) < 1e-5,
                    "pitch {mesh}, {p}: {n} vs {expected}"
                );
            }
        }
    }

    #[test]
    fn the_near_rock_keeps_the_shoreline_but_models_the_lake_bed() {
        let r = Rock::new(&in_relief(1, 2.0));
        let [x, z] = r.cave.middle(6, 2);
        // Probe the same bank at every mesh pitch. The rock must match
        // the physical field at water level, even on a sloping bank.
        for mesh in [0.10, 0.13, 0.16] {
            let (mut bed, mut shore, mut dry) = (0, 0, 0);
            for i in -80..=80 {
                let x = x + r.cave.cell * i as f32 / 40.0;
                let here = r.here(x, z);
                let displacement = |y| {
                    let q = Vec3::new(x, y, z);
                    let v = r.clearance(q);
                    r.fine_at(q, v, &here, mesh) - v
                };
                if let Some(y) = r.water(x, z) {
                    assert_eq!(displacement(y), 0.0, "x={x}, pitch {mesh}");
                    if y - here.floor < 0.1 {
                        shore += 1;
                    } else if displacement(here.floor) > 0.01 {
                        bed += 1;
                    }
                } else if displacement(here.floor) > 0.01 {
                    dry += 1;
                }
            }
            assert!(bed > 0 && shore > 0 && dry > 0, "{bed} {shore} {dry}");
        }
    }

    /// On many seeds: the rock lets through all that the relief calls sure, and nothing of what it calls impossible.
    #[test]
    fn the_rock_follows_its_relief() {
        for seed in 0..24 {
            for step in [1.5, 2.0, 3.0] {
                let g = in_relief(seed, step);
                let r = Rock::new(&g);
                let cells: Vec<(usize, usize)> = (0..g.high())
                    .flat_map(|j| (0..g.wide()).map(move |i| (i, j)))
                    .filter(|(i, j)| {
                        g.is_open(*i as isize, *j as isize) && g.floor(*i, *j).is_some()
                    })
                    .collect();
                let seen_ones = |start: (usize, usize), allowed: &[Link]| {
                    let (mut v, mut k) = (vec![start], 0);
                    while k < v.len() {
                        let c = v[k];
                        k += 1;
                        for b in [(1isize, 0isize), (-1, 0), (0, 1), (0, -1)] {
                            let d = ((c.0 as isize + b.0) as usize, (c.1 as isize + b.1) as usize);
                            if allowed.contains(&g.link(c, b)) && !v.contains(&d) {
                                v.push(d);
                            }
                        }
                    }
                    v
                };
                for start in [
                    (1, 1),
                    (7, 2),
                    (6, 6),
                    (13, 3),
                    (12, 7),
                    (4, 9),
                    (13, 11),
                    (7, 9),
                ] {
                    let (upon, possible) = (
                        seen_ones(start, &[Link::Sure]),
                        seen_ones(start, &[Link::Sure, Link::Maybe]),
                    );
                    let va = r.reached(g.middle(start.0, start.1), 0.36, &[]);
                    for c in &cells {
                        let here = va(g.middle(c.0, c.1));
                        assert!(
                            !upon.contains(c) || here,
                            "seed {seed}, step {step}: from {start:?}, {c:?} is sure and is not reached"
                        );
                        assert!(
                            possible.contains(c) || !here,
                            "seed {seed}, step {step}: from {start:?}, {c:?} is reached and should not be"
                        );
                    }
                }
                // The floor is where the relief says, and the vault well above it.
                for (i, j) in &cells {
                    let (m, h) = (g.middle(*i, *j), g.floor(*i, *j).unwrap());
                    assert!(
                        (r.footing(m[0], m[1]) - h).abs() < 0.35 * step as f32,
                        "seed {seed}: {i},{j}: {} for {h}",
                        r.footing(m[0], m[1])
                    );
                    assert!(
                        r.vault(m[0], m[1]) - r.footing(m[0], m[1]) > 2.4,
                        "seed {seed}: {i},{j}, vault at {}",
                        r.vault(m[0], m[1]) - r.footing(m[0], m[1])
                    );
                }
            }
        }
    }

    #[test]
    fn a_relief_is_read_or_says_what_is_wrong() {
        let g = in_relief(1, 2.0);
        assert_eq!(
            (
                g.floor(1, 1),
                g.floor(4, 2),
                g.floor(5, 1),
                g.floor(12, 5),
                g.floor(8, 6),
                g.floor(13, 5)
            ),
            (Some(0.0), Some(1.0), Some(2.0), Some(5.0), Some(4.0), None)
        );
        let sheets = Rock::new(&g).sheets();
        assert_eq!(
            sheets
                .iter()
                .map(|n| (n.lava, n.cells.len()))
                .collect::<Vec<_>>(),
            [(false, 6)],
            "two lakes of the same height: one sheet"
        );
        assert!(
            (g.floor(7, 2).unwrap() - (2.0 - 0.9)).abs() < 0.3,
            "{:?}",
            g.floor(7, 2)
        );
        // One comes down a cliff, and does not climb it; the edge of a pit stops the plan.
        assert_eq!(
            (
                g.link((9, 2), (-1, 0)),
                g.link((8, 2), (1, 0)),
                g.link((12, 5), (0, 1)),
                g.link((12, 6), (1, 0)),
                g.link((8, 6), (0, 1))
            ),
            (Link::Sure, Link::Maybe, Link::Sure, Link::No, Link::No)
        );
        let plan = ["#######", "#.....#", "#.....#", "#.....#", "#######"];
        let read = |n: &[&str], step: f64| {
            Cave::read(&json!({"id": "g", "rows": plan, "levels": n, "step": step}))
                .map(|_| ())
                .unwrap_err()
        };
        for (n, step, told) in [
            (vec!["#######", "#00000#"], 2.0, "like rows"),
            (
                vec!["#######", "#00/11#", "#00#11#", "#00#11#", "#######"],
                2.0,
                "'#' at",
            ),
            (
                vec!["#######", "#00/33#", "#00_33#", "#00_33#", "#######"],
                2.0,
                "climbs 6 m in 4 m",
            ),
            (
                vec!["#######", "#00/11#", "#00/11#", "#00_11#", "#######"],
                2.0,
                "which landings",
            ),
            (
                vec!["#######", "#0///1#", "#00/11#", "#00_11#", "#######"],
                2.0,
                "divides",
            ),
            (
                vec!["#######", "#00=11#", "#00_11#", "#00_11#", "#######"],
                2.0,
                "of the same height",
            ),
            (
                vec!["#######", "#~~~~~#", "#~~~~~#", "#~~~~~#", "#######"],
                2.0,
                "no landing",
            ),
            (
                vec!["#######", "#00~_0#", "#00__0#", "#00000#", "#######"],
                2.0,
                "would run out",
            ),
            (
                vec!["#######", "#00x00#", "#00000#", "#00000#", "#######"],
                2.0,
                "'x'",
            ),
            (
                vec!["#######", "#00000#", "#00000#", "#00000#", "#######"],
                9.0,
                "step",
            ),
        ] {
            let e = read(&n, step);
            assert!(e.contains(told), "{n:?} : {e}");
        }
    }

    /// The sheet with a relief is closed too, cliffs, bridges and pits included.
    #[test]
    fn a_rock_with_a_relief_is_closed() {
        for seed in [2, 9] {
            let r = Rock::new(&in_relief(seed, 2.0));
            let m = r.walls();
            let mut borders = HashMap::new();
            for t in &m.triangles {
                for (x, y) in [(t[0], t[1]), (t[1], t[2]), (t[2], t[0])] {
                    *borders.entry((x.min(y), x.max(y))).or_insert(0) += if x < y { 1 } else { -1 };
                }
            }
            assert!(
                borders.values().all(|b| *b == 0),
                "seed {seed}: {} open edges",
                borders.values().filter(|b| **b != 0).count()
            );
            assert!(m.places.iter().any(|p| p.y < -9.0) && r.lowest() < -9.0);
        }
    }

    /// The surface is that of the field, turned toward the open, without a hole; two neighbouring pieces meet.
    #[test]
    fn the_surface_is_closed_and_looks_at_the_open() {
        let r = Rock::new(&cave(7));
        let c = r.frame();
        let whole = r.surface(0.5, c, false);
        assert!(whole.triangles.len() > 5_000, "{}", whole.triangles.len());
        let mut borders = HashMap::new();
        let mut wrong_side = 0;
        for t in &whole.triangles {
            let [a, b, d] = t.map(|i| whole.places[i as usize]);
            let n = (b - a).cross(d - a);
            if n.length() > 1e-5
                && r.clearance((a + b + d) / 3.0 + n.normalize() * 0.3)
                    <= r.clearance((a + b + d) / 3.0 - n.normalize() * 0.3)
            {
                wrong_side += 1;
            }
            for (x, y) in [(t[0], t[1]), (t[1], t[2]), (t[2], t[0])] {
                *borders.entry((x.min(y), x.max(y))).or_insert(0) += if x < y { 1 } else { -1 };
            }
        }
        assert!(
            borders.values().all(|b| *b == 0),
            "{} open edges",
            borders.values().filter(|b| **b != 0).count()
        );
        assert!(
            wrong_side * 50 < whole.triangles.len(),
            "{wrong_side} faces the wrong way out of {}",
            whole.triangles.len()
        );
        // (A broken block makes a step: the surface goes through it halfway up.)
        let far = whole
            .places
            .iter()
            .filter(|p| r.clearance(**p).abs() > 0.45)
            .count();
        assert!(
            far * 200 < whole.places.len()
                && whole.places.iter().all(|p| r.clearance(*p).abs() < 1.0),
            "{far} vertices far from the rock out of {}",
            whole.places.len()
        );
        // (By pieces welded together: the same sheet, closed.)
        let m = r.walls();
        let mut borders = HashMap::new();
        for t in &m.triangles {
            for (x, y) in [(t[0], t[1]), (t[1], t[2]), (t[2], t[0])] {
                *borders.entry((x.min(y), x.max(y))).or_insert(0) += if x < y { 1 } else { -1 };
            }
        }
        assert!(m.triangles.len() == whole.triangles.len() && borders.values().all(|b| *b == 0));
        let middle = (c[0] + c[2]) / 2.0;
        let two = r
            .surface(0.5, [c[0], c[1], middle, c[3]], false)
            .triangles
            .len()
            + r.surface(0.5, [middle, c[1], c[2], c[3]], false)
                .triangles
                .len();
        assert_eq!(two, whole.triangles.len());
    }

    /// The rock keeps its roughness at every size: the mean square step over a
    /// lag grows as the lag to the 2H, H near 0.75, from a hand's breadth to
    /// metres — it does not flatten out at the small end, which is what made
    /// the walls read as wax. And a finer mesh is told more octaves, not the
    /// same ones louder.
    #[test]
    fn the_rock_is_rough_at_every_size() {
        let step = |lag: f32, mesh: f32| {
            let (mut sum, mut n) = (0.0f64, 0);
            for k in 0..4000 {
                let q = Vec3::new(
                    (k % 64) as f32 * 0.37,
                    (k / 64 % 8) as f32 * 0.53,
                    (k / 512) as f32 * 0.71,
                );
                let d = f64::from(
                    cascade(q + Vec3::new(lag, lag * 0.3, lag * 0.6), 7, mesh)
                        - cascade(q, 7, mesh),
                );
                sum += d * d;
                n += 1;
            }
            (sum / f64::from(n)).sqrt()
        };
        let lags = [0.1f32, 0.2, 0.4, 0.8, 1.6];
        let steps: Vec<f64> = lags.iter().map(|l| step(*l, 0.05)).collect();
        // (The slope of log step against log lag is H.)
        let h = (steps[4] / steps[0]).ln() / (lags[4] / lags[0]).ln() as f64;
        assert!(
            (0.45..=1.05).contains(&h),
            "H = {h:.2}, steps {steps:.4?} over lags {lags:?}"
        );
        assert!(
            steps.windows(2).all(|w| w[1] > w[0]),
            "roughness must grow with lag: {steps:.4?}"
        );
        // (At a coarse mesh the small octaves are left out, so a short lag
        // moves less; at a fine mesh they are there.)
        assert!(
            step(0.1, 0.05) > 1.3 * step(0.1, 0.3),
            "fine {} against coarse {}",
            step(0.1, 0.05),
            step(0.1, 0.3)
        );
    }

    /// The floor is the world's terrain relief, and the lake its swell: the
    /// cave calls the same producers the world is defined by, at cave
    /// scale, instead of keeping a relief of its own beside them.
    #[test]
    fn the_ground_and_the_lake_are_the_worlds() {
        let ground = ground_relief(6);
        let (lo, hi) = ground.bounds();
        let mut seen = [f64::INFINITY, f64::NEG_INFINITY];
        for k in 0..2000 {
            let h = ground.sample((k % 50) as f64 * 0.37, (k / 50) as f64 * 0.41);
            assert!((lo..=hi).contains(&h), "{h} outside {lo}..{hi}");
            seen[0] = seen[0].min(h);
            seen[1] = seen[1].max(h);
        }
        // Terraces, ridges and cliffs at this scale move the floor by a
        // good part of the recipe's span, not by a tint.
        assert!(
            seen[1] - seen[0] > 0.4 * (hi - lo),
            "{seen:?} of {lo}..{hi}"
        );
        // The swell at lake scale: a spectrum, so slopes at every size the
        // sheet is told at, and a surface that stays near its level.
        let sea = this_3d::swell::Swell::new(6.0, 0.42, 0.95, 6).unwrap();
        let (mut slope, mut rise) = (0.0f64, 0.0f64);
        for k in 0..2000 {
            let s = sea
                .sample((k % 50) as f64 * 0.23, (k / 50) as f64 * 0.29, 0.0)
                .unwrap();
            slope += (s.normal[0] * s.normal[0] + s.normal[2] * s.normal[2]).sqrt();
            rise = rise.max(s.position[1].abs());
        }
        assert!(slope / 2000.0 > 0.01, "mean slope {}", slope / 2000.0);
        assert!(0.25 * rise < 0.1, "the lake rises {} m", 0.25 * rise);
    }
}
