//! The shape of vaulted halls.
//!
//! The document only holds what matters (rooms, the height of their floor, the corridors that join them).
//! From them comes all the rest: the bays of each room, its pillars, the curve of its vaults, the flights of
//! stairs, the gates. Physics takes its solids from it (`solids`, `vaults`), the picture lays its stones on
//! it: what is seen is what is bumped into.
//!
//! A square room of three metres is a crossing: its vault is that of the corridors that meet there.

use serde_json::Value;

/// The clear width of a corridor.
pub const PASSAGE: f32 = 3.0;
/// A step: its height at most, and its tread.
pub const STEP: f32 = 0.18;
pub const TREAD: f32 = 0.3;
/// How many sets of halls a document holds, and how many rooms and corridors a set, at most.
pub const HALLS: usize = 2;
pub const ROOMS: usize = 64;
pub const CORRIDORS: usize = 96;
/// The stones that can be shown, and what gives light.
pub const STONES: [&str; 4] = ["granite", "limestone", "sandstone", "basalt"];
pub const LIGHTS: [&str; 2] = ["torches", "none"];
/// The vault of a corridor: where it springs, and how far it rises.
pub const BARREL: (f32, f32) = (1.95, 1.65);
/// The wall that a gate goes through: half the width and the height of its opening, half its thickness.
pub const GATE: (f32, f32, f32) = (0.85, 2.4, 0.4);
/// The width of the voussoirs around the opening of a corridor in the wall of a room.
pub const VOUSSOIRS: f32 = 0.34;
/// The dais of a room: half the side of its highest step, and how many steps lead to it.
pub const DAIS: (f32, usize) = (1.3, 3);
/// The pedestal of a room: half the side of its shaft (thin enough to reach what is on it), its height.
pub const PEDESTAL: (f32, f32) = (0.15, 0.55);
/// Room to turn on either side of a gate, and at the end of a flight.
const GATE_LANDING: f32 = 1.3;
const LANDING: f32 = 0.5;
/// How far from a wall one goes along a room without bumping into anything: between what furnishes it and its pillars.
pub const WALK: f32 = 2.2;
/// The thickness of rock around the halls.
pub const MARGIN: f32 = 2.5;

/// What stands in the middle of a room.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Middle {
    Bare,
    Arrival,
    Dais,
    Pedestal,
}

/// An arch from its spring to its crown: pointed when it rises more than it is wide, flattened otherwise.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Arch {
    pub half: f32,
    pub rise: f32,
}
impl Arch {
    /// The height above the spring, at this distance from the axis.
    pub fn at(&self, x: f32) -> f32 {
        let (a, h, x) = (self.half, self.rise, x.abs());
        if x >= a {
            return 0.0;
        }
        if h >= a {
            let r = (h * h + a * a) / (2.0 * a);
            let d = x + r - a;
            (r * r - d * d).max(0.0).sqrt()
        } else {
            h * (1.0 - (x / a) * (x / a)).sqrt()
        }
    }
    /// How far from the axis it is at this height above its spring; zero higher than its crown.
    pub fn wide(&self, y: f32) -> f32 {
        let (a, h) = (self.half, self.rise);
        if y <= 0.0 {
            return a;
        }
        if y >= h {
            return 0.0;
        }
        if h >= a {
            let r = (h * h + a * a) / (2.0 * a);
            ((r * r - y * y).max(0.0).sqrt() - (r - a)).max(0.0)
        } else {
            a * (1.0 - (y / h) * (y / h)).sqrt()
        }
    }
    /// The point at `t` (0: the spring, on the positive side; 1: the crown), and the normal that looks below.
    fn point(&self, t: f32) -> ([f32; 2], [f32; 2]) {
        let (a, h) = (self.half, self.rise);
        if h >= a {
            let r = (h * h + a * a) / (2.0 * a);
            let (s, c) = (t * ((r - a) / r).acos()).sin_cos();
            ([c * r - (r - a), s * r], [-c, -s])
        } else {
            let (s, c) = (t * std::f32::consts::FRAC_PI_2).sin_cos();
            let n = [-c / a, -s / h];
            let l = (n[0] * n[0] + n[1] * n[1]).sqrt();
            ([c * a, s * h], [n[0] / l, n[1] / l])
        }
    }
    /// Its half arch in `n` equal lengths: `n` + 1 points and their normals, from the spring (positive side) to the crown.
    pub fn evenly(&self, n: usize) -> Vec<([f32; 2], [f32; 2])> {
        const FINE: usize = 96;
        let p: Vec<[f32; 2]> = (0..=FINE)
            .map(|k| self.point(k as f32 / FINE as f32).0)
            .collect();
        let mut l = vec![0.0f32];
        for w in p.windows(2) {
            l.push(
                l[l.len() - 1] + ((w[1][0] - w[0][0]).powi(2) + (w[1][1] - w[0][1]).powi(2)).sqrt(),
            );
        }
        (0..=n)
            .map(|k| {
                let aim = l[FINE] * k as f32 / n as f32;
                let i = l.partition_point(|x| *x < aim).clamp(1, FINE);
                self.point(
                    (i as f32 - 1.0
                        + ((aim - l[i - 1]) / (l[i] - l[i - 1]).max(1e-6)).clamp(0.0, 1.0))
                        / FINE as f32,
                )
            })
            .collect()
    }
    /// The length of the half arch.
    pub fn length(&self) -> f32 {
        self.evenly(48)
            .windows(2)
            .map(|w| ((w[1].0[0] - w[0].0[0]).powi(2) + (w[1].0[1] - w[0].0[1]).powi(2)).sqrt())
            .sum()
    }
}

#[derive(Debug, Clone, PartialEq)]
pub struct Room {
    pub centre: [f32; 2],
    pub half: [f32; 2],
    /// The height of its floor.
    pub y: f32,
    pub middle: Middle,
    /// Its bays, in x and in z: an odd number, its middle stays free.
    pub bays: [usize; 2],
    /// Where its vault springs and how far it rises, above its floor.
    pub spring: f32,
    pub rise: f32,
}
impl Room {
    pub(crate) fn new(
        centre: [f32; 2],
        half: [f32; 2],
        y: f32,
        middle: Middle,
        explicit_bays: Option<[usize; 2]>,
    ) -> Self {
        let n = |d: f32| match 2.0 * d {
            l if l < 12.0 => 1,
            l if l < 21.0 => 3,
            l if l < 33.0 => 5,
            _ => 7,
        };
        let bays = explicit_bays.unwrap_or_else(|| [n(half[0]), n(half[1])]);
        let mut s = Room {
            centre,
            half,
            y,
            middle,
            bays,
            spring: 0.0,
            rise: 0.0,
        };
        if s.crossing() {
            (s.spring, s.rise) = BARREL;
            return s;
        }
        let [bx, bz] = s.bay();
        s.spring = match bays[0].max(bays[1]) {
            1 if bx.max(bz) < 9.0 => 2.5,
            1 => 3.1,
            3 => 4.0,
            _ => 4.8,
        };
        s.rise = (0.55 * bx.max(bz)).min(3.7).max(0.55 * bx.min(bz));
        s
    }
    /// A crossing of corridors, without walls of its own.
    pub fn crossing(&self) -> bool {
        self.half.iter().all(|d| (d - PASSAGE / 2.0).abs() < 1e-3)
    }
    pub fn min(&self, axis: usize) -> f32 {
        self.centre[axis] - self.half[axis]
    }
    pub fn max(&self, axis: usize) -> f32 {
        self.centre[axis] + self.half[axis]
    }
    /// The sides of a bay.
    pub fn bay(&self) -> [f32; 2] {
        [0, 1].map(|k| 2.0 * self.half[k] / self.bays[k] as f32)
    }
    /// The arches of its vault: the one seen across x, then across z.
    pub fn arches(&self) -> [Arch; 2] {
        self.bay().map(|b| Arch {
            half: b / 2.0,
            rise: self.rise,
        })
    }
    pub fn inside(&self, x: f32, z: f32) -> bool {
        (x - self.centre[0]).abs() <= self.half[0] && (z - self.centre[1]).abs() <= self.half[1]
    }
    /// The height of the vault above its floor: the higher of the two that cross in its bay.
    pub fn vault(&self, x: f32, z: f32) -> f32 {
        let (b, arches) = (self.bay(), self.arches());
        let local = |v: f32, k: usize| {
            let t = ((v - self.min(k)) / b[k]).clamp(0.0, self.bays[k] as f32 - 1e-4);
            (t - t.floor() - 0.5) * b[k]
        };
        self.spring + arches[0].at(local(x, 0)).max(arches[1].at(local(z, 1)))
    }
    /// Where its arches meet, walls included: x, z, and whether it is a pillar (otherwise, against a wall).
    pub fn supports(&self) -> Vec<([f32; 2], bool)> {
        let b = self.bay();
        let [nx, nz] = self.bays;
        (0..=nz)
            .flat_map(|j| (0..=nx).map(move |i| (i, j)))
            .map(|(i, j)| {
                (
                    [self.min(0) + i as f32 * b[0], self.min(1) + j as f32 * b[1]],
                    i > 0 && j > 0 && i < nx && j < nz,
                )
            })
            .collect()
    }
    /// The radius of its pillars.
    pub fn pillar(&self) -> f32 {
        if self.bays[0].max(self.bays[1]) > 3 {
            0.52
        } else {
            0.4
        }
    }
    /// Half the clear width of its middle aisle, from one end to the other.
    pub fn aisle(&self, axis: usize) -> f32 {
        let t = 1 - axis;
        if self.bays[0] > 1 && self.bays[1] > 1 {
            self.bay()[t] / 2.0 - self.pillar() - 0.15
        } else {
            self.half[t]
        }
    }
}

/// A flight of stairs: where it begins and ends along the corridor, its heights, its steps.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Flight {
    pub start: f32,
    pub end: f32,
    pub low: f32,
    pub high: f32,
    pub steps: usize,
}

#[derive(Debug, Clone, PartialEq)]
pub struct Corridor {
    /// The room to the west (or the north), the other one.
    pub ends: [usize; 2],
    /// Whether it runs from west to east; otherwise, from north to south.
    pub along_x: bool,
    pub across: f32,
    pub start: f32,
    pub end: f32,
    /// The heights of its two ends.
    pub y: [f32; 2],
    pub flight: Option<Flight>,
    /// Where its gate is along it.
    pub gate: Option<f32>,
}
impl Corridor {
    pub fn point(&self, long: f32, across: f32) -> [f32; 2] {
        if self.along_x {
            [long, self.across + across]
        } else {
            [self.across + across, long]
        }
    }
    /// The height of the floor at this place: its landings, the slope of its flight.
    pub fn floor(&self, long: f32) -> f32 {
        let Some(v) = &self.flight else {
            return self.y[0];
        };
        self.y[0] + (self.y[1] - self.y[0]) * ((long - v.start) / (v.end - v.start)).clamp(0.0, 1.0)
    }
    fn local(&self, x: f32, z: f32) -> (f32, f32) {
        if self.along_x {
            (x, z - self.across)
        } else {
            (z, x - self.across)
        }
    }
    pub fn inside(&self, x: f32, z: f32) -> bool {
        let (l, t) = self.local(x, z);
        l >= self.start && l <= self.end && t.abs() <= PASSAGE / 2.0
    }
    /// [x min, z min, x max, z max].
    pub fn frame(&self) -> [f32; 4] {
        let (p, q) = (
            self.point(self.start, -PASSAGE / 2.0),
            self.point(self.end, PASSAGE / 2.0),
        );
        [p[0], p[1], q[0], q[1]]
    }
    /// Its vault.
    pub fn arch() -> Arch {
        Arch {
            half: PASSAGE / 2.0,
            rise: BARREL.1,
        }
    }
}

/// How many steps fit in a corridor of this length, with or without a gate.
pub fn max_steps(length: f32, gate: bool) -> usize {
    ((length
        - 2.0 * LANDING
        - if gate {
            2.0 * GATE_LANDING - LANDING
        } else {
            0.0
        })
        / TREAD
        + 1e-3)
        .max(0.0) as usize
}

#[derive(Debug, Clone, PartialEq)]
pub struct Halls {
    pub id: String,
    pub seed: u32,
    pub rooms: Vec<Room>,
    pub corridors: Vec<Corridor>,
    /// Their rank in `STONES` and `LIGHTS`.
    pub stone: usize,
    pub light: usize,
    pub furnishings: Vec<Furnishing>,
}

/// What stands in a room, at the foot of its walls: one bumps into it, one climbs on it.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum What {
    Barrel,
    Crate,
    Tomb,
    Brazier,
}
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Furnishing {
    pub what: What,
    /// Its room; the middle of its foot; its half sides (a barrel, a brazier: its radius, twice); how far it is turned.
    pub room: usize,
    pub foot: [f32; 3],
    pub half: [f32; 3],
    pub turn: f32,
}

/// A solid of the halls.
#[derive(Debug, Clone, PartialEq)]
pub enum Solid {
    /// Its middle, its half sides.
    Block([f32; 3], [f32; 3]),
    /// An upright pillar: its middle, its radius, its half height.
    Pillar([f32; 3], f32, f32),
    /// The corners of a convex solid: the slope of a flight.
    Wedge(Vec<[f32; 3]>),
}

impl Halls {
    /// The actual native masonry source's pierced daylight aperture rule.
    pub fn has_oculus(&self, i: usize) -> bool {
        let Some(s) = self.rooms.get(i) else {
            return false;
        };
        let chance = crate::noise::unit(crate::noise::hash(i as i32, 11, self.seed));
        !s.crossing()
            && match s.middle {
                Middle::Dais => true,
                Middle::Pedestal => false,
                _ if s.bays[0].min(s.bays[1]) > 1 => chance < 0.55 || s.bays[0].max(s.bays[1]) > 3,
                _ => chance < 0.12,
            }
    }

    /// `{id, seed, stone, light, rooms: [[x, z, w, d, y, middle]…], corridors: [[a, b, across, gate]…]}`.
    pub fn read(v: &Value) -> Result<Self, String> {
        let id = v["id"]
            .as_str()
            .filter(|i| !i.is_empty())
            .ok_or("id: the name of the halls")?
            .to_owned();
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
        let numbers = |key: &str, n: usize, max: usize| -> Result<Vec<Vec<f32>>, String> {
            let l = v[key]
                .as_array()
                .filter(|l| l.len() <= max)
                .ok_or_else(|| format!("{key}: a list, {max} at most"))?;
            l.iter()
                .enumerate()
                .map(|(i, r)| {
                    r.as_array()
                        .filter(|r| r.len() == n)
                        .and_then(|r| {
                            r.iter()
                                .map(|x| x.as_f64().filter(|x| x.abs() <= 1.0e4).map(|x| x as f32))
                                .collect()
                        })
                        .ok_or_else(|| format!("{key}[{i}]: {n} numbers"))
                })
                .collect()
        };
        let specs = numbers("rooms", 6, ROOMS)?;
        // Explicit solved bay topology is part of the persisted source, not a
        // post-dressing override. Older authored sources retain their exact rule.
        let explicit = match v.get("vault_bays") {
            None => None,
            Some(Value::Array(rows)) if rows.len() == specs.len() => Some(
                rows.iter()
                    .enumerate()
                    .map(|(i, row)| {
                        let a = row
                            .as_array()
                            .filter(|a| a.len() == 2)
                            .ok_or_else(|| format!("vault_bays[{i}]: two odd counts"))?;
                        let axis = |k: usize| {
                            a[k].as_u64()
                                .filter(|n| matches!(*n, 1 | 3 | 5 | 7))
                                .map(|n| n as usize)
                                .ok_or_else(|| format!("vault_bays[{i}]: counts 1,3,5,7"))
                        };
                        Ok::<[usize; 2], String>([axis(0)?, axis(1)?])
                    })
                    .collect::<Result<Vec<_>, _>>()?,
            ),
            Some(_) => return Err("vault_bays: one pair per room".into()),
        };
        let mut rooms = Vec::new();
        for (i, r) in specs.iter().enumerate() {
            if r[2].min(r[3]) < PASSAGE - 1e-3 || r[2].max(r[3]) > 46.0 {
                return Err(format!("rooms[{i}]: from {PASSAGE} to 46 m a side"));
            }
            let middle = match r[5] as i32 {
                0 => Middle::Bare,
                1 => Middle::Arrival,
                2 => Middle::Dais,
                3 => Middle::Pedestal,
                _ => {
                    return Err(format!(
                        "rooms[{i}]: what stands in the middle, from 0 to 3"
                    ));
                }
            };
            rooms.push(Room::new(
                [r[0], r[1]],
                [r[2] / 2.0, r[3] / 2.0],
                r[4],
                middle,
                explicit.as_ref().map(|b| b[i]),
            ));
            if rooms[i].crossing() && rooms[i].bays != [1, 1] {
                return Err(format!("vault_bays[{i}]: corridor crossing must be 1×1"));
            }
            if explicit.is_some()
                && !rooms[i].crossing()
                && rooms[i].bay().iter().any(|b| !(2.5..=9.0).contains(b))
            {
                return Err(format!(
                    "vault_bays[{i}]: explicit native spans from 2.5 to 9 m"
                ));
            }
        }
        if rooms.is_empty() {
            return Err("rooms: one room at least".into());
        }
        for i in 0..rooms.len() {
            for j in 0..i {
                if (0..2).all(|k| {
                    rooms[i].min(k) < rooms[j].max(k) + 0.5
                        && rooms[j].min(k) < rooms[i].max(k) + 0.5
                }) {
                    return Err(format!(
                        "rooms: rooms {j} and {i} touch: half a metre of wall at least between them"
                    ));
                }
            }
        }
        let mut corridors: Vec<Corridor> = Vec::new();
        for (i, r) in numbers("corridors", 4, CORRIDORS)?.iter().enumerate() {
            let which = |x: f32| {
                (x >= 0.0 && x.fract() == 0.0 && (x as usize) < rooms.len())
                    .then_some(x as usize)
                    .ok_or_else(|| format!("corridors[{i}]: the rank of a room"))
            };
            let (mut a, mut b) = (which(r[0])?, which(r[1])?);
            let along_x =
                (rooms[a].max(0) - rooms[b].min(0)).min(rooms[b].max(0) - rooms[a].min(0)) <= 0.0;
            let axis = usize::from(!along_x);
            if rooms[a].centre[axis] > rooms[b].centre[axis] {
                (a, b) = (b, a);
            }
            let (start, until, t) = (rooms[a].max(axis), rooms[b].min(axis), 1 - axis);
            if until - start < 0.5 {
                return Err(format!(
                    "corridors[{i}]: no space between rooms {a} and {b}"
                ));
            }
            for s in [a, b] {
                if (r[2] - rooms[s].centre[t]).abs() > rooms[s].half[t] - PASSAGE / 2.0 + 1e-3 {
                    return Err(format!(
                        "corridors[{i}]: it does not come in front of room {s}"
                    ));
                }
            }
            let y = [rooms[a].y, rooms[b].y];
            let (gate, length) = (r[3] != 0.0, until - start);
            let steps = ((y[1] - y[0]).abs() / STEP - 1e-3).ceil().max(0.0) as usize;
            if steps > max_steps(length, gate) {
                return Err(format!(
                    "corridors[{i}]: {steps} steps do not fit in its {length} m"
                ));
            }
            if gate && length < 2.0 * GATE.2 + 0.4 {
                return Err(format!("corridors[{i}]: too short for a gate"));
            }
            let course = steps as f32 * TREAD;
            // A gate stands on a landing, at the highest end: it is seen from the bottom of the steps.
            let (flight, face) = if steps == 0 {
                (None, (start + until) / 2.0)
            } else if gate {
                let left_over = (length - course - LANDING) / 2.0;
                if y[0] >= y[1] {
                    (Some(start + 2.0 * left_over), start + left_over)
                } else {
                    (Some(start + LANDING), until - left_over)
                }
            } else {
                (Some((start + until - course) / 2.0), 0.0)
            };
            let flight = flight.map(|d| Flight {
                start: d,
                end: d + course,
                low: y[0].min(y[1]),
                high: y[0].max(y[1]),
                steps,
            });
            corridors.push(Corridor {
                ends: [a, b],
                along_x,
                across: r[2],
                start,
                end: until,
                y,
                flight,
                gate: gate.then_some(face),
            });
        }
        // A low room raises its vaults until they go over the openings that its corridors make in it.
        let opening = Arch {
            half: PASSAGE / 2.0 + VOUSSOIRS,
            rise: BARREL.1 + VOUSSOIRS,
        };
        for c in &corridors {
            for k in c.ends {
                let (s, t) = (&mut rooms[k], usize::from(c.along_x));
                if s.crossing() {
                    continue;
                }
                for i in 0..=24 {
                    let x = opening.half * (i as f32 / 12.0 - 1.0);
                    let p = c.across + x;
                    if (p - s.centre[t]).abs() > s.half[t] - 0.02 {
                        continue;
                    }
                    let mut q = s.centre;
                    q[t] = p;
                    q[1 - t] = s.min(1 - t);
                    let missing = BARREL.0 + opening.at(x) + 0.15 - s.vault(q[0], q[1]);
                    if missing > 0.0 {
                        s.spring = ((s.spring + missing) * 20.0).ceil() / 20.0;
                    }
                }
            }
        }
        // A corridor cuts neither a room that is not its own, nor another corridor.
        let crosses = |p: [f32; 4], q: [f32; 4]| {
            p[0] < q[2] - 1e-3 && q[0] < p[2] - 1e-3 && p[1] < q[3] - 1e-3 && q[1] < p[3] - 1e-3
        };
        for (i, c) in corridors.iter().enumerate() {
            if let Some(s) = rooms
                .iter()
                .position(|s| crosses(c.frame(), [s.min(0), s.min(1), s.max(0), s.max(1)]))
            {
                return Err(format!("corridors[{i}]: it cuts room {s}"));
            }
            if let Some(j) = corridors[..i]
                .iter()
                .position(|o| crosses(c.frame(), o.frame()))
            {
                return Err(format!("corridors: corridors {j} and {i} cut each other"));
            }
        }
        let mut b = Halls {
            id,
            seed,
            rooms,
            corridors,
            stone: among("stone", &STONES)?,
            light: among("light", &LIGHTS)?,
            furnishings: Vec::new(),
        };
        b.furnish();
        Ok(b)
    }
    /// Furnishes the rooms: braziers around the dais; elsewhere, against the walls, barrels, crates, a tomb.
    /// Nothing in front of an opening nor against a pillar, and the middle of each room stays free.
    fn furnish(&mut self) {
        let mut h = self.seed ^ 0x6D65_7562;
        let mut chance = move || {
            h = h.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
            (f64::from(h >> 8) / 16_777_216.0) as f32
        };
        let mut furnishings: Vec<Furnishing> = Vec::new();
        for (i, s) in self.rooms.iter().enumerate() {
            if s.crossing() {
                continue;
            }
            if s.middle == Middle::Dais {
                // Four braziers, at the corners of the dais or on either side of its steps: wherever the pillars leave room.
                // (Nor on the way that leads from an opening to the middle of the room.)
                let ways_in: Vec<([f32; 2], [f32; 2])> = self
                    .corridors
                    .iter()
                    .filter(|c| c.ends.contains(&i))
                    .map(|c| {
                        let l = if c.ends[0] == i {
                            c.start - WALK
                        } else {
                            c.end + WALK
                        };
                        (
                            c.point(l, 0.0),
                            c.point(l, s.centre[usize::from(c.along_x)] - c.across),
                        )
                    })
                    .collect();
                let passes = |x: f32, z: f32| {
                    ways_in.iter().all(|(p, q)| {
                        let (low, high) = (
                            [p[0].min(q[0]), p[1].min(q[1])],
                            [p[0].max(q[0]), p[1].max(q[1])],
                        );
                        (low[0] - x)
                            .max(x - high[0])
                            .max(0.0)
                            .hypot((low[1] - z).max(z - high[1]).max(0.0))
                            > 0.7
                    })
                };
                let holds = |(x, z): &(f32, f32)| {
                    [-x, *x].iter().all(|x| {
                        [-z, *z]
                            .iter()
                            .all(|z| passes(s.centre[0] + x, s.centre[1] + z))
                    }) && s.half[0] - x > 0.7
                        && s.half[1] - z > 0.7
                        && s.supports().iter().all(|(p, _)| {
                            [-x, *x].iter().all(|x| {
                                [-z, *z].iter().all(|z| {
                                    (s.centre[0] + x - p[0]).hypot(s.centre[1] + z - p[1])
                                        > s.pillar() + 0.42
                                })
                            })
                        })
                };
                if let Some((x, z)) = [
                    (2.75, 2.75),
                    (1.55, 2.55),
                    (2.55, 1.55),
                    (1.4, 2.75),
                    (2.75, 1.4),
                ]
                .into_iter()
                .find(holds)
                .filter(|_| self.light == 0)
                {
                    for (u, v) in [(-x, -z), (x, -z), (-x, z), (x, z)] {
                        furnishings.push(Furnishing {
                            what: What::Brazier,
                            room: i,
                            foot: [s.centre[0] + u, s.y, s.centre[1] + v],
                            half: [0.27, 0.45, 0.27],
                            turn: 0.0,
                        });
                    }
                }
                continue;
            }
            for axis in 0..2usize {
                for high in [false, true] {
                    let (t, way) = if high {
                        (s.max(1 - axis), -1.0f32)
                    } else {
                        (s.min(1 - axis), 1.0)
                    };
                    let openings: Vec<f32> = self
                        .corridors
                        .iter()
                        .filter(|c| {
                            usize::from(!c.along_x) == 1 - axis && c.ends[usize::from(!high)] == i
                        })
                        .map(|c| c.across)
                        .collect();
                    let b = s.bay()[axis];
                    for k in 0..s.bays[axis] {
                        let lot = chance();
                        let (middle, side) = (
                            s.min(axis) + (k as f32 + 0.5) * b,
                            if chance() < 0.5 { -1.0f32 } else { 1.0 },
                        );
                        let free = |l: f32, half: f32| {
                            l - half > s.min(axis) + 0.35
                                && l + half < s.max(axis) - 0.35
                                && openings.iter().all(|c| {
                                    (c - l).abs() > PASSAGE / 2.0 + VOUSSOIRS + 0.35 + half
                                })
                                && (0..=s.bays[axis])
                                    .all(|j| (s.min(axis) + j as f32 * b - l).abs() > half + 0.4)
                        };
                        let spot_at = |l: f32, d: f32| {
                            if axis == 0 {
                                [l, s.y, t + way * d]
                            } else {
                                [t + way * d, s.y, l]
                            }
                        };
                        let far = |p: [f32; 3], m: f32, already: &[Furnishing]| {
                            already
                                .iter()
                                .filter(|q| q.room == i)
                                .all(|q| (q.foot[0] - p[0]).hypot(q.foot[2] - p[2]) > m)
                        };
                        if lot < 0.2 && s.bays[0].max(s.bays[1]) > 1 {
                            // A tomb, in the middle of its bay, its head to the wall or along it.
                            if free(middle, 1.15) && far(spot_at(middle, 0.75), 2.6, &furnishings) {
                                furnishings.push(Furnishing {
                                    what: What::Tomb,
                                    room: i,
                                    foot: spot_at(middle, 0.72),
                                    half: if axis == 0 {
                                        [1.08, 0.46, 0.5]
                                    } else {
                                        [0.5, 0.46, 1.08]
                                    },
                                    turn: 0.0,
                                });
                            }
                        } else if lot < 0.55 {
                            let l = middle + side * (b / 2.0 - 1.35).max(0.0);
                            if !free(l, 0.8) || !far(spot_at(l, 0.5), 2.2, &furnishings) {
                                continue;
                            }
                            if lot < 0.4 {
                                // Barrels, one in front of the others.
                                let how_many = 1 + (chance() * 3.0) as usize;
                                for (dl, d) in [(-0.36, 0.42), (0.37, 0.45), (0.02, 1.06)]
                                    .into_iter()
                                    .take(how_many)
                                {
                                    furnishings.push(Furnishing {
                                        what: What::Barrel,
                                        room: i,
                                        foot: spot_at(l + dl, d + 0.03 * chance()),
                                        half: [0.33, 0.46, 0.33],
                                        turn: std::f32::consts::TAU * chance(),
                                    });
                                }
                            } else {
                                // Crates, sometimes one on the other.
                                let (c, d) = (0.4, 0.33);
                                furnishings.push(Furnishing {
                                    what: What::Crate,
                                    room: i,
                                    foot: spot_at(l - 0.4, 0.55),
                                    half: [c; 3],
                                    turn: 0.16 * (chance() - 0.5),
                                });
                                if chance() < 0.6 {
                                    furnishings.push(Furnishing {
                                        what: What::Crate,
                                        room: i,
                                        foot: spot_at(l + 0.42, 0.5),
                                        half: [d; 3],
                                        turn: 0.5 * (chance() - 0.5),
                                    });
                                }
                                if chance() < 0.5 {
                                    let mut p = spot_at(l - 0.42, 0.55);
                                    p[1] += 2.0 * c;
                                    furnishings.push(Furnishing {
                                        what: What::Crate,
                                        room: i,
                                        foot: p,
                                        half: [d; 3],
                                        turn: 0.9 * (chance() - 0.5),
                                    });
                                }
                            }
                        }
                    }
                }
            }
        }
        self.furnishings = furnishings;
    }
    /// The halls of a document (`decor.dungeons`); what is not a set of halls is left out.
    pub fn all_in(doc: &Value) -> Vec<Self> {
        doc["decor"]["dungeons"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|d| Self::read(d).ok())
            .take(HALLS)
            .collect()
    }

    /// The height of the floor at this place; none in the rock.
    pub fn floor(&self, x: f32, z: f32) -> Option<f32> {
        if let Some(s) = self.rooms.iter().find(|s| s.inside(x, z)) {
            return Some(s.y + s.dais_at(x, z));
        }
        self.corridors
            .iter()
            .find(|c| c.inside(x, z))
            .map(|c| c.floor(c.local(x, z).0))
    }
    /// The height of the vault at this place.
    pub fn ceiling(&self, x: f32, z: f32) -> Option<f32> {
        if let Some(s) = self.rooms.iter().find(|s| s.inside(x, z)) {
            return Some(s.y + s.vault(x, z));
        }
        self.corridors.iter().find(|c| c.inside(x, z)).map(|c| {
            let (l, t) = c.local(x, z);
            c.floor(l) + BARREL.0 + Corridor::arch().at(t)
        })
    }
    /// The height of the nearest floor: where the cut of the rock and the eye that looks at it are counted from.
    pub fn level(&self, x: f32, z: f32) -> f32 {
        let far = |c: [f32; 4]| {
            (c[0] - x)
                .max(x - c[2])
                .max(0.0)
                .hypot((c[1] - z).max(z - c[3]).max(0.0))
        };
        let room = self
            .rooms
            .iter()
            .map(|s| (far([s.min(0), s.min(1), s.max(0), s.max(1)]), s.y));
        let corridor = self
            .corridors
            .iter()
            .map(|c| (far(c.frame()), c.floor(c.local(x, z).0)));
        room.chain(corridor)
            .min_by(|a, b| a.0.total_cmp(&b.0))
            .map_or(0.0, |v| v.1)
    }
    /// Its extent, rock included: [x min, z min, x max, z max].
    pub fn frame(&self) -> [f32; 4] {
        self.rooms.iter().fold(
            [
                f32::INFINITY,
                f32::INFINITY,
                f32::NEG_INFINITY,
                f32::NEG_INFINITY,
            ],
            |c, s| {
                [
                    c[0].min(s.min(0) - MARGIN),
                    c[1].min(s.min(1) - MARGIN),
                    c[2].max(s.max(0) + MARGIN),
                    c[3].max(s.max(1) + MARGIN),
                ]
            },
        )
    }
    /// The lowest of its floors, the highest of its vaults.
    pub fn heights(&self) -> (f32, f32) {
        self.rooms
            .iter()
            .fold((f32::INFINITY, f32::NEG_INFINITY), |(b, h), s| {
                (b.min(s.y), h.max(s.y + s.spring + s.rise))
            })
    }
    /// All that is neither room nor corridor, in rectangles [x min, z min, x max, z max].
    pub fn rock(&self) -> Vec<[f32; 4]> {
        let c = self.frame();
        let open_parts: Vec<[f32; 4]> = self
            .rooms
            .iter()
            .map(|s| [s.min(0), s.min(1), s.max(0), s.max(1)])
            .chain(self.corridors.iter().map(Corridor::frame))
            .collect();
        // The lines where something begins or ends: between two of them, all is the same.
        let lines = |k: usize| {
            let mut l: Vec<f32> = [c[k], c[k + 2]]
                .into_iter()
                .chain(open_parts.iter().flat_map(|v| [v[k], v[k + 2]]))
                .collect();
            l.sort_by(f32::total_cmp);
            l.dedup_by(|a, b| (*a - *b).abs() < 1e-3);
            l
        };
        let (xs, zs) = (lines(0), lines(1));
        let (nx, nz) = (xs.len() - 1, zs.len() - 1);
        let mut taken: Vec<bool> = (0..nx * nz)
            .map(|k| {
                let (x, z) = (
                    (xs[k % nx] + xs[k % nx + 1]) / 2.0,
                    (zs[k / nx] + zs[k / nx + 1]) / 2.0,
                );
                open_parts
                    .iter()
                    .any(|v| x > v[0] && x < v[2] && z > v[1] && z < v[3])
            })
            .collect();
        let mut blocks = Vec::new();
        for k in 0..nx * nz {
            if taken[k] {
                continue;
            }
            let (i, j) = (k % nx, k / nx);
            let l = (i..nx).take_while(|a| !taken[j * nx + a]).count();
            let p = (j..nz)
                .take_while(|b| (i..i + l).all(|a| !taken[b * nx + a]))
                .count();
            for b in j..j + p {
                for a in i..i + l {
                    taken[b * nx + a] = true;
                }
            }
            blocks.push([xs[i], zs[j], xs[i + l], zs[j + p]]);
        }
        blocks
    }
    /// The solids that are bumped into: the floors, the slopes under the steps, the rock, the pillars, the walls that the gates go through.
    pub fn solids(&self) -> Vec<Solid> {
        let (low, high) = self.heights();
        let (bottom, top) = (low - 2.0, high + 1.0);
        let mut v = Vec::new();
        let slab = |c: [f32; 4], y0: f32, y1: f32| {
            Solid::Block(
                [(c[0] + c[2]) / 2.0, (y0 + y1) / 2.0, (c[1] + c[3]) / 2.0],
                [(c[2] - c[0]) / 2.0, (y1 - y0) / 2.0, (c[3] - c[1]) / 2.0],
            )
        };
        for r in self.rock() {
            v.push(slab(r, bottom, top));
        }
        for s in &self.rooms {
            v.push(slab([s.min(0), s.min(1), s.max(0), s.max(1)], bottom, s.y));
            let r = s.pillar();
            if s.crossing() {
                continue;
            }
            for (p, pillar) in s.supports() {
                // (Against a wall, half a pillar; not in a corner, nor in front of an opening, where the arch springs from a corbel.)
                let engaged = !pillar && self.engaged(s, p);
                if pillar || engaged {
                    let h = s.spring / 2.0 + 0.5;
                    v.push(Solid::Pillar(
                        [p[0], s.y + h, p[1]],
                        if pillar { r } else { 0.2 },
                        h,
                    ));
                }
            }
            for (half, h) in s.steps_up() {
                v.push(slab(
                    [
                        s.centre[0] - half,
                        s.centre[1] - half,
                        s.centre[0] + half,
                        s.centre[1] + half,
                    ],
                    s.y - 0.2,
                    s.y + h,
                ));
            }
        }
        for m in &self.furnishings {
            let ([x, y, z], [a, h, b]) = (m.foot, m.half);
            v.push(match m.what {
                What::Barrel | What::Brazier => Solid::Pillar([x, y + h, z], a, h),
                What::Tomb => Solid::Block([x, y + h, z], [a, h, b]),
                What::Crate => {
                    let (s, c) = m.turn.sin_cos();
                    Solid::Wedge(
                        [-a, a]
                            .iter()
                            .flat_map(|u| [-b, b].map(|w| (*u, w)))
                            .flat_map(|(u, w)| {
                                [y, y + 2.0 * h].map(|q| [x + c * u + s * w, q, z - s * u + c * w])
                            })
                            .collect(),
                    )
                }
            });
        }
        for c in &self.corridors {
            let (d, t) = (PASSAGE / 2.0, |a: f32, b: f32, y: f32| {
                let (p, q) = (c.point(a, -PASSAGE / 2.0), c.point(b, PASSAGE / 2.0));
                slab([p[0], p[1], q[0], q[1]], bottom, y)
            });
            match &c.flight {
                None => v.push(t(c.start, c.end, c.y[0])),
                Some(e) => {
                    v.push(t(c.start, e.start, c.y[0]));
                    v.push(t(e.end, c.end, c.y[1]));
                    v.push(Solid::Wedge(
                        [
                            (e.start, c.y[0]),
                            (e.end, c.y[1]),
                            (e.start, bottom),
                            (e.end, bottom),
                        ]
                        .iter()
                        .flat_map(|(l, y)| {
                            [-d, d].map(|w| {
                                let p = c.point(*l, w);
                                [p[0], *y, p[1]]
                            })
                        })
                        .collect(),
                    ));
                }
            }
            if let Some(face) = c.gate {
                let y = c.floor(face);
                let wall = |w0: f32, w1: f32, y0: f32, y1: f32| {
                    let (p, q) = (c.point(face - GATE.2, w0), c.point(face + GATE.2, w1));
                    slab([p[0], p[1], q[0], q[1]], y0, y1)
                };
                v.extend([
                    wall(-d, -GATE.0, y, y + 4.0),
                    wall(GATE.0, d, y, y + 4.0),
                    wall(-GATE.0, GATE.0, y + GATE.1, y + 4.0),
                ]);
            }
        }
        v
    }
    /// Does half a pillar stand against the wall at this support? Not in a corner, nor where a corridor opens.
    pub fn engaged(&self, s: &Room, p: [f32; 2]) -> bool {
        let at_the_wall =
            [0, 1].map(|k| (p[k] - s.min(k)).abs() < 1e-3 || (p[k] - s.max(k)).abs() < 1e-3);
        at_the_wall[0] != at_the_wall[1]
            && self.corridors.iter().all(|c| {
                let k = c.frame();
                let m = 0.5;
                !(p[0] > k[0] - m && p[0] < k[2] + m && p[1] > k[1] - m && p[1] < k[3] + m)
            })
    }
    /// The vaults, as a coarse sheet: what a camera or a head that jumps meets. Points, triangles.
    pub fn vaults(&self) -> (Vec<[f32; 3]>, Vec<[u32; 3]>) {
        let (mut p, mut f) = (Vec::new(), Vec::new());
        let mut sheet = |xs: &[f32], zs: &[f32], y: &dyn Fn(f32, f32) -> f32| {
            let b = p.len() as u32;
            for z in zs {
                for x in xs {
                    p.push([*x, y(*x, *z), *z]);
                }
            }
            let n = xs.len() as u32;
            for j in 0..zs.len() as u32 - 1 {
                for i in 0..n - 1 {
                    let k = b + j * n + i;
                    f.extend([[k, k + 1, k + n + 1], [k, k + n + 1, k + n]]);
                }
            }
        };
        // Closer together near the springs, where the vault goes straight up.
        let half = [-1.0f32, -0.97, -0.88, -0.7, -0.4, 0.0, 0.4, 0.7, 0.88, 0.97];
        for s in &self.rooms {
            let axis = |k: usize| {
                let b = s.bay()[k];
                (0..s.bays[k])
                    .flat_map(|i| half.map(|t| s.min(k) + (i as f32 + 0.5 + t / 2.0) * b))
                    .chain([s.max(k)])
                    .collect::<Vec<f32>>()
            };
            sheet(&axis(0), &axis(1), &|x, z| s.y + s.vault(x, z));
        }
        for c in &self.corridors {
            let stretches: Vec<f32> = match &c.flight {
                None => vec![c.start, c.end],
                Some(v) => vec![c.start, v.start, v.end, c.end],
            };
            let widths: Vec<f32> = half
                .iter()
                .chain([&1.0])
                .map(|t| t * PASSAGE / 2.0)
                .collect();
            let y = |l: f32, t: f32| c.floor(l) + BARREL.0 + Corridor::arch().at(t);
            if c.along_x {
                sheet(
                    &stretches,
                    &widths.iter().map(|t| c.across + t).collect::<Vec<_>>(),
                    &|x, z| y(x, z - c.across),
                );
            } else {
                sheet(
                    &widths.iter().map(|t| c.across + t).collect::<Vec<_>>(),
                    &stretches,
                    &|x, z| y(z, x - c.across),
                );
            }
        }
        (p, f)
    }
}
impl Room {
    /// What stands in its middle, step by step: half the side and the height of each.
    pub fn steps_up(&self) -> Vec<(f32, f32)> {
        match self.middle {
            Middle::Dais => (0..DAIS.1)
                .map(|k| {
                    (
                        DAIS.0 + TREAD * (DAIS.1 - 1 - k) as f32 * 1.2,
                        (k + 1) as f32 * 0.15,
                    )
                })
                .collect(),
            Middle::Pedestal => vec![(PEDESTAL.0, PEDESTAL.1)],
            _ => Vec::new(),
        }
    }
    fn dais_at(&self, x: f32, z: f32) -> f32 {
        if self.middle != Middle::Dais {
            return 0.0;
        }
        let d = (x - self.centre[0]).abs().max((z - self.centre[1]).abs());
        self.steps_up()
            .iter()
            .filter(|(half, _)| d <= *half)
            .map(|m| m.1)
            .fold(0.0, f32::max)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    /// A first room, a large one lower down, a crossing, a room with a dais behind a gate, one with a pedestal.
    pub fn small() -> Value {
        json!({"id": "d", "seed": 3, "rooms": [[0, 0, 9, 9, 0, 1], [21, 0, 23, 15, -1.44, 0], [21, 17, 3, 3, -1.44, 0], [40, 0, 8, 8, -1.44, 2], [6, 17, 8, 7, -0.54, 3]],
            "corridors": [[0, 1, 0, 0], [1, 2, 21, 0], [3, 1, 1, 1], [2, 4, 17, 0]]})
    }

    #[test]
    fn halls_are_read_and_say_what_is_wrong() {
        let b = Halls::read(&small()).unwrap();
        assert_eq!(
            b.rooms
                .iter()
                .map(|s| (s.bays, s.crossing()))
                .collect::<Vec<_>>(),
            [
                ([1, 1], false),
                ([5, 3], false),
                ([1, 1], true),
                ([1, 1], false),
                ([1, 1], false)
            ]
        );
        let c = &b.corridors[0];
        assert!(
            c.along_x
                && c.start == 4.5
                && c.end == 9.5
                && c.flight
                    .is_some_and(|v| v.steps == 8 && (v.end - v.start - 2.4).abs() < 1e-4)
                && c.gate.is_none()
        );
        assert_eq!(
            (b.corridors[2].ends, b.corridors[2].gate),
            ([1, 3], Some(34.25))
        );
        assert_eq!(
            (b.floor(0.0, 0.0), b.floor(30.0, 7.0), b.floor(5.0, 5.0)),
            (Some(0.0), Some(-1.44), None)
        );
        assert!((b.floor(40.0, 0.0).unwrap() + 1.44 - 0.45).abs() < 1e-5);
        for (key, value, told) in [
            ("/rooms/0/2", json!(2), "from 3 to 46"),
            ("/rooms/0/5", json!(7), "in the middle"),
            ("/rooms/1/0", json!(14), "touch"),
            ("/corridors/0/2", json!(4), "in front of room 0"),
            ("/corridors/0/1", json!(9), "the rank of a room"),
            ("/rooms/0/4", json!(4), "do not fit"),
            ("/corridors/1", json!([1, 4, 8, 0]), "corridors"),
            ("/seed", json!(-1), "seed"),
        ] {
            let mut d = small();
            *d.pointer_mut(key).unwrap() = value;
            let e = Halls::read(&d).map(|_| ()).unwrap_err();
            assert!(e.contains(told) || key == "/corridors/1", "{key}: {e}");
        }
        assert!(
            Halls::read(
                &json!({"id": "d", "stone": "or", "rooms": [[0, 0, 9, 9, 0, 0]], "corridors": []})
            )
            .unwrap_err()
            .contains("granite")
        );
    }

    #[test]
    fn an_arch_goes_straight_up_to_its_crown() {
        for arch in [
            Arch {
                half: 1.5,
                rise: 1.65,
            },
            Arch {
                half: 3.0,
                rise: 3.0,
            },
            Arch {
                half: 4.5,
                rise: 3.7,
            },
        ] {
            assert!(
                (arch.at(0.0) - arch.rise).abs() < 1e-3
                    && arch.at(arch.half) == 0.0
                    && (0..20).all(|k| arch.at(k as f32 / 20.0 * arch.half)
                        >= arch.at((k + 1) as f32 / 20.0 * arch.half))
            );
            let p = arch.evenly(9);
            let l: Vec<f32> = p
                .windows(2)
                .map(|w| (w[1].0[0] - w[0].0[0]).hypot(w[1].0[1] - w[0].0[1]))
                .collect();
            assert!(l.iter().all(|x| (x / l[0] - 1.0).abs() < 0.02), "{l:?}");
            assert!(
                (p[0].0[0] - arch.half).abs() < 1e-3
                    && p[0].0[1].abs() < 1e-3
                    && p[9].0[0].abs() < 1e-2
                    && (p[9].0[1] - arch.rise).abs() < 1e-3
            );
            for k in 0..20 {
                let y = k as f32 / 20.0 * arch.rise;
                assert!((arch.at(arch.wide(y)) - y).abs() < 2e-3);
            }
            for (q, n) in &p {
                assert!(
                    (arch.at(q[0]) - q[1]).abs() < 2e-2
                        && (n[0].hypot(n[1]) - 1.0).abs() < 1e-4
                        && n[1] <= 0.0,
                    "{q:?} {n:?}"
                );
            }
        }
    }

    /// What furnishes a room is against its walls, leaves its openings free and does not overlap.
    #[test]
    fn what_furnishes_lets_one_through() {
        let mut seen_ones = [0usize; 4];
        for seed in 0..60 {
            let mut d = small();
            d["seed"] = json!(seed);
            let b = Halls::read(&d).unwrap();
            for (i, m) in b.furnishings.iter().enumerate() {
                seen_ones[m.what as usize] += 1;
                let (s, r) = (&b.rooms[m.room], m.half[0].max(m.half[2]));
                assert!(
                    (0..2)
                        .all(|k| (m.foot[2 * k] - s.centre[k]).abs() + m.half[2 * k]
                            < s.half[k] + 1e-3),
                    "{m:?} leaves its room"
                );
                assert!(
                    b.corridors
                        .iter()
                        .filter(|c| c.ends.contains(&m.room))
                        .all(|c| {
                            let end = if c.ends[0] == m.room { c.start } else { c.end };
                            let q = c.point(end, 0.0);
                            (m.foot[0] - q[0]).hypot(m.foot[2] - q[1]) > 1.6 + r.min(0.5)
                        }),
                    "{m:?} blocks an opening"
                );
                if m.what != What::Brazier {
                    assert!(
                        (0..2).any(|k| s.half[k] - (m.foot[2 * k] - s.centre[k]).abs()
                            + m.half[2 * k]
                            < WALK - 0.4),
                        "{m:?} is on the way"
                    );
                }
                assert!(
                    b.furnishings[..i]
                        .iter()
                        .all(|n| (n.foot[1] - m.foot[1]).abs() > 0.5
                            || (n.foot[0] - m.foot[0]).hypot(n.foot[2] - m.foot[2]) > 0.62),
                    "{m:?} touches another"
                );
            }
        }
        assert!(seen_ones.iter().all(|n| *n > 10), "{seen_ones:?}");
    }

    /// The rock, the rooms and the corridors share the frame, without hole nor overlap.
    #[test]
    fn the_rock_fills_what_is_left() {
        let b = Halls::read(&small()).unwrap();
        let area = |c: &[f32; 4]| (c[2] - c[0]) * (c[3] - c[1]);
        let open_parts: f32 = b
            .rooms
            .iter()
            .map(|s| 4.0 * s.half[0] * s.half[1])
            .sum::<f32>()
            + b.corridors.iter().map(|c| area(&c.frame())).sum::<f32>();
        let r = b.rock();
        assert!((r.iter().map(area).sum::<f32>() + open_parts - area(&b.frame())).abs() < 0.05);
        assert!(
            r.len() < 30
                && r.iter()
                    .all(|c| b.floor((c[0] + c[2]) / 2.0, (c[1] + c[3]) / 2.0).is_none()),
            "{}",
            r.len()
        );
        // The vault goes over heads everywhere, except right against the walls.
        for k in 0..4000 {
            let c = b.frame();
            let (x, z) = (
                c[0] + (c[2] - c[0]) * (k as f32 * 0.618_034).fract(),
                c[1] + (c[3] - c[1]) * k as f32 / 4000.0,
            );
            if let (Some(s), Some(p)) = (b.floor(x, z), b.ceiling(x, z)) {
                assert!(p - s > 1.9, "{x} {z} : {s} {p}");
            }
        }
    }
}
