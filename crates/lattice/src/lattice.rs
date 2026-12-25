//! A bounded lattice of masses and springs: a rope, a sheet, a truss, a cloth.
//! The twin of `web/src/spring-lattice.js`, operation for operation.

use crate::read::{
    Error, count, digest, finite, index, list, number, numbers, object, only, state_codec, text,
};
use crate::read::{triple, triple as vec3};
use std::collections::{HashMap, HashSet};
use this_3d_json::Value;

pub const FORMAT: &str = "this.spring-lattice/1";
pub const MAX_NODES: usize = 4096;
pub const MAX_LINKS: usize = 16384;
pub const MAX_BENDS: usize = 16384;
pub const MAX_FACES: usize = 8192;
pub const MAX_TICK: u32 = 0x7fff_ffff;
/// Positions (m) and speeds (m/s) stay within this, or the step is refused.
pub const LIMIT: f64 = 1e6;
/// Passes over the pairs that touch, in one tick, and the share of an overlap taken back in one.
const PASSES: usize = 4;
const PUSH: f64 = 0.2;

fn fail(message: impl Into<String>) -> Error {
    Error(format!("spring lattice: {}", message.into()))
}
fn refuse<T>(message: impl Into<String>) -> Result<T, Error> {
    Err(fail(message))
}

#[derive(Clone, Debug, PartialEq)]
pub struct Node {
    pub mass: f64,
    pub position: [f64; 3],
    pub velocity: [f64; 3],
    pub pinned: bool,
}
/// Between two nodes. With a toughness it weakens past its `break_strain` instead of breaking there.
#[derive(Clone, Debug, PartialEq)]
pub struct Link {
    pub a: usize,
    pub b: usize,
    pub stiffness: f64,
    pub rest: f64,
    pub damping: f64,
    pub break_strain: Option<f64>,
    pub toughness: Option<f64>,
}
/// Keeps three nodes in line, or at the angle whose chord is `rest`.
#[derive(Clone, Debug, PartialEq)]
pub struct Bend {
    pub a: usize,
    pub b: usize,
    pub c: usize,
    pub stiffness: f64,
    pub rest: f64,
    pub damping: f64,
    pub yields: Option<f64>,
}
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Air {
    pub density: f64,
    pub pressure: f64,
    pub friction: f64,
}
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Contact {
    pub radius: f64,
    pub friction: f64,
}
#[derive(Clone, Debug, PartialEq)]
pub struct Spec {
    pub dt: f64,
    pub gravity: [f64; 3],
    /// Velocity Verlet, or symplectic Euler.
    pub verlet: bool,
    pub nodes: Vec<Node>,
    pub links: Vec<Link>,
    pub bends: Vec<Bend>,
    pub faces: Vec<[usize; 3]>,
    pub air: Option<Air>,
    pub contact: Option<Contact>,
}

fn pair_of(a: usize, b: usize) -> (usize, usize) {
    if a < b { (a, b) } else { (b, a) }
}
fn apart(p: &[f64; 3], q: &[f64; 3]) -> f64 {
    let (x, y, z) = (q[0] - p[0], q[1] - p[1], q[2] - p[2]);
    (x * x + y * y + z * z).sqrt()
}
fn length3(x: f64, y: f64, z: f64) -> f64 {
    (x * x + y * y + z * z).sqrt()
}
/// A field that may be left out: absent is `Ok(None)`, out of bounds is an error.
fn optional(value: Option<&Value>, least: f64, most: f64) -> Result<Option<f64>, ()> {
    match value {
        None => Ok(None),
        some => number(some, least, most).map(Some).ok_or(()),
    }
}

impl Spec {
    /// Reads a document `this.spring-lattice/1`, and refuses what the web package refuses.
    pub fn read(source: &Value) -> Result<Spec, Error> {
        let fields = [
            "format",
            "dt",
            "gravity",
            "integrator",
            "nodes",
            "links",
            "bends",
            "faces",
            "air",
            "contact",
        ];
        only(source, &fields, "lattice", fail)?;
        if source.get("format").and_then(Value::text) != Some(FORMAT) {
            return refuse(format!("expected format {FORMAT}"));
        }
        let Some(dt) = number(source.get("dt"), 1e-6, 0.1) else {
            return refuse("dt must be 1e-6 to 0.1 s");
        };
        let gravity = match source.get("gravity") {
            None => [0.; 3],
            some => vec3(some, LIMIT).ok_or_else(|| fail("invalid gravity"))?,
        };
        let verlet = match source.get("integrator").map(Value::text) {
            None | Some(Some("verlet")) => true,
            Some(Some("euler")) => false,
            _ => return refuse("integrator must be verlet or euler"),
        };
        let rows = |name: &str| -> Option<&[Value]> {
            match source.get(name) {
                None => Some(&[]),
                Some(value) => value.list(),
            }
        };
        let nodes = match source.get("nodes").and_then(Value::list) {
            Some(rows) if (1..=MAX_NODES).contains(&rows.len()) => rows,
            _ => return refuse(format!("expected 1 to {MAX_NODES} nodes")),
        };
        let links = match source.get("links").and_then(Value::list) {
            Some(rows) if rows.len() <= MAX_LINKS => rows,
            _ => return refuse(format!("expected at most {MAX_LINKS} links")),
        };
        let bounded = |name: &str, most: usize| match rows(name) {
            Some(rows) if rows.len() <= most => Ok(rows),
            _ => refuse(format!("expected at most {most} {name}")),
        };
        let bends = bounded("bends", MAX_BENDS)?;
        let faces = bounded("faces", MAX_FACES)?;
        let mut spec = Spec {
            dt,
            gravity,
            verlet,
            nodes: Vec::with_capacity(nodes.len()),
            links: Vec::with_capacity(links.len()),
            bends: Vec::with_capacity(bends.len()),
            faces: Vec::with_capacity(faces.len()),
            air: None,
            contact: None,
        };
        for (i, row) in nodes.iter().enumerate() {
            only(
                row,
                &["mass", "position", "velocity", "pinned"],
                &format!("nodes[{i}]"),
                fail,
            )?;
            let node = (|| {
                Some(Node {
                    mass: number(row.get("mass"), 1e-9, 1e9)?,
                    position: vec3(row.get("position"), LIMIT)?,
                    velocity: match row.get("velocity") {
                        None => [0.; 3],
                        some => vec3(some, LIMIT)?,
                    },
                    pinned: match row.get("pinned") {
                        None => false,
                        Some(Value::Bool(flag)) => *flag,
                        _ => return None,
                    },
                })
            })();
            spec.nodes
                .push(node.ok_or_else(|| fail(format!("invalid nodes[{i}]")))?);
        }
        let n = spec.nodes.len();
        let mut seen = HashSet::new();
        for (i, row) in links.iter().enumerate() {
            let label = format!("links[{i}]");
            let keys = [
                "a",
                "b",
                "stiffness",
                "rest",
                "damping",
                "breakStrain",
                "toughness",
            ];
            only(row, &keys, &label, fail)?;
            let (a, b) = match (index(row.get("a"), n), index(row.get("b"), n)) {
                (Some(a), Some(b)) if a != b && seen.insert(pair_of(a, b)) => (a, b),
                _ => return refuse(format!("{label} must join two distinct nodes once")),
            };
            let link = (|| {
                let rest = match row.get("rest") {
                    None => {
                        let far = apart(&spec.nodes[a].position, &spec.nodes[b].position);
                        finite(far, 1e-9, LIMIT).then_some(far)?
                    }
                    some => number(some, 1e-9, LIMIT)?,
                };
                Some(Link {
                    a,
                    b,
                    stiffness: number(row.get("stiffness"), 0., 1e12)?,
                    rest,
                    damping: optional(row.get("damping"), 0., 1e9).ok()?.unwrap_or(0.),
                    break_strain: optional(row.get("breakStrain"), 1e-9, 1e3).ok()?,
                    toughness: optional(row.get("toughness"), 1e-12, 1e15).ok()?,
                })
            })()
            .ok_or_else(|| fail(format!("invalid {label}")))?;
            if link.toughness.is_some() && (link.break_strain.is_none() || link.stiffness <= 0.) {
                return refuse(format!(
                    "{label} needs a breakStrain and a stiffness to soften from"
                ));
            }
            spec.links.push(link);
        }
        for (i, row) in bends.iter().enumerate() {
            let label = format!("bends[{i}]");
            let keys = ["a", "b", "c", "stiffness", "rest", "damping", "yield"];
            only(row, &keys, &label, fail)?;
            let (a, b, c) = match (
                index(row.get("a"), n),
                index(row.get("b"), n),
                index(row.get("c"), n),
            ) {
                (Some(a), Some(b), Some(c)) if a != b && b != c && a != c => (a, b, c),
                _ => return refuse(format!("{label} must join three distinct nodes")),
            };
            let bend = (|| {
                Some(Bend {
                    a,
                    b,
                    c,
                    stiffness: number(row.get("stiffness"), 0., 1e12)?,
                    rest: optional(row.get("rest"), 0., 2.).ok()?.unwrap_or(0.),
                    damping: optional(row.get("damping"), 0., 1e9).ok()?.unwrap_or(0.),
                    yields: optional(row.get("yield"), 1e-9, 2.).ok()?,
                })
            })();
            spec.bends
                .push(bend.ok_or_else(|| fail(format!("invalid {label}")))?);
        }
        for (i, row) in faces.iter().enumerate() {
            let face = row.list().filter(|face| face.len() == 3).and_then(|face| {
                let [a, b, c] = [0, 1, 2].map(|k| index(Some(&face[k]), n));
                Some([a?, b?, c?]).filter(|[a, b, c]| a != b && b != c && a != c)
            });
            spec.faces.push(
                face.ok_or_else(|| fail(format!("faces[{i}] must be three distinct nodes")))?,
            );
        }
        if let Some(air) = source.get("air") {
            only(air, &["density", "pressure", "friction"], "air", fail)?;
            let read = (|| {
                Some(Air {
                    density: number(air.get("density"), 0., 1e4)?,
                    pressure: optional(air.get("pressure"), 0., 100.).ok()?.unwrap_or(1.2),
                    friction: optional(air.get("friction"), 0., 100.).ok()?.unwrap_or(0.),
                })
            })();
            spec.air = Some(read.ok_or_else(|| fail("invalid air"))?);
        }
        if let Some(contact) = source.get("contact") {
            only(contact, &["radius", "friction"], "contact", fail)?;
            let read = (|| {
                Some(Contact {
                    radius: number(contact.get("radius"), 1e-9, 1e3)?,
                    friction: optional(contact.get("friction"), 0., 100.)
                        .ok()?
                        .unwrap_or(0.),
                })
            })();
            spec.contact = Some(read.ok_or_else(|| fail("invalid contact"))?);
        }
        Ok(spec)
    }

    /// The document as it was read, every default told: what its signature is the hash of.
    pub fn value(&self) -> Value {
        let maybe = |value: Option<f64>| value.map_or(Value::Null, Value::Number);
        let mut pairs = vec![
            ("dt", Value::Number(self.dt)),
            ("gravity", list(self.gravity)),
            (
                "integrator",
                text(if self.verlet { "verlet" } else { "euler" }),
            ),
            (
                "nodes",
                Value::List(
                    self.nodes
                        .iter()
                        .map(|node| {
                            object(vec![
                                ("mass", Value::Number(node.mass)),
                                ("position", list(node.position)),
                                ("velocity", list(node.velocity)),
                                ("pinned", Value::Bool(node.pinned)),
                            ])
                        })
                        .collect(),
                ),
            ),
            (
                "links",
                Value::List(
                    self.links
                        .iter()
                        .map(|link| {
                            object(vec![
                                ("a", count(link.a)),
                                ("b", count(link.b)),
                                ("stiffness", Value::Number(link.stiffness)),
                                ("rest", Value::Number(link.rest)),
                                ("damping", Value::Number(link.damping)),
                                ("breakStrain", maybe(link.break_strain)),
                                ("toughness", maybe(link.toughness)),
                            ])
                        })
                        .collect(),
                ),
            ),
        ];
        if !self.bends.is_empty() {
            let rows = self.bends.iter().map(|bend| {
                object(vec![
                    ("a", count(bend.a)),
                    ("b", count(bend.b)),
                    ("c", count(bend.c)),
                    ("stiffness", Value::Number(bend.stiffness)),
                    ("rest", Value::Number(bend.rest)),
                    ("damping", Value::Number(bend.damping)),
                    ("yield", maybe(bend.yields)),
                ])
            });
            pairs.push(("bends", Value::List(rows.collect())));
        }
        if !self.faces.is_empty() {
            let rows = self
                .faces
                .iter()
                .map(|face| list(face.iter().map(|&i| i as f64)));
            pairs.push(("faces", Value::List(rows.collect())));
        }
        if let Some(air) = self.air {
            pairs.push((
                "air",
                object(vec![
                    ("density", Value::Number(air.density)),
                    ("pressure", Value::Number(air.pressure)),
                    ("friction", Value::Number(air.friction)),
                ]),
            ));
        }
        if let Some(contact) = self.contact {
            pairs.push((
                "contact",
                object(vec![
                    ("radius", Value::Number(contact.radius)),
                    ("friction", Value::Number(contact.friction)),
                ]),
            ));
        }
        object(pairs)
    }
}

/// What a tick is given. Forces last the whole tick; impulses come in the middle of it, before the nodes move; a pin
/// gets where it is told at a steady speed; the wind is one velocity, or one for each face; whole pieces may leave.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Input {
    pub forces: Vec<(usize, [f64; 3])>,
    pub impulses: Vec<(usize, [f64; 3])>,
    pub pins: Vec<(usize, [f64; 3])>,
    pub wind: Option<Vec<f64>>,
    pub retire: Vec<usize>,
}
impl Input {
    pub fn read(source: &Value) -> Result<Input, Error> {
        only(
            source,
            &["forces", "impulses", "pins", "wind", "retire"],
            "step",
            fail,
        )?;
        let rows = |name: &str| match source.get(name) {
            None => Ok(&[] as &[Value]),
            Some(value) => value.list().ok_or_else(|| fail("invalid step lists")),
        };
        let read = |name: &str, field: &str, label: &str, message: &str| {
            rows(name)?
                .iter()
                .map(|row| {
                    only(row, &["node", field], label, fail)?;
                    let node = row.get("node").and_then(|v| v.whole(0, MAX_NODES as i64));
                    match (node, triple(row.get(field), LIMIT)) {
                        (Some(node), Some(vector)) => Ok((node as usize, vector)),
                        _ => refuse(message),
                    }
                })
                .collect::<Result<Vec<_>, Error>>()
        };
        let wind = match source.get("wind") {
            None => None,
            Some(value) => Some(
                value
                    .list()
                    .and_then(|list| numbers(Some(value), list.len(), -LIMIT, LIMIT))
                    .ok_or_else(|| fail(WIND))?,
            ),
        };
        Ok(Input {
            forces: read(
                "forces",
                "force",
                "force",
                "a force acts once on a free node",
            )?,
            impulses: read(
                "impulses",
                "impulse",
                "impulse",
                "an impulse acts once on a free node",
            )?,
            pins: read(
                "pins",
                "position",
                "pin",
                "a pin move names a pinned node once",
            )?,
            wind,
            retire: rows("retire")?
                .iter()
                .map(|v| {
                    v.whole(0, MAX_NODES as i64)
                        .map(|v| v as usize)
                        .ok_or_else(|| fail(LEAVES))
                })
                .collect::<Result<_, _>>()?,
        })
    }
}
const WIND: &str = "wind is one velocity, or one for each face of a lattice that has air";
const LEAVES: &str = "a node that leaves is free, there, and named once";

/// Where every joule went or came from, and momentum with it.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Ledger {
    pub external: f64,
    pub pins: f64,
    pub wind: f64,
    pub dissipated: f64,
    pub released: f64,
    pub folded: f64,
    pub collided: f64,
    pub handed: f64,
    pub reframed: f64,
    pub scheme: f64,
    pub impulse: [f64; 3],
    pub forced: [f64; 3],
    pub taken: [f64; 3],
}
impl Ledger {
    fn value(&self) -> Value {
        object(vec![
            ("external", Value::Number(self.external)),
            ("pins", Value::Number(self.pins)),
            ("wind", Value::Number(self.wind)),
            ("dissipated", Value::Number(self.dissipated)),
            ("released", Value::Number(self.released)),
            ("folded", Value::Number(self.folded)),
            ("collided", Value::Number(self.collided)),
            ("handed", Value::Number(self.handed)),
            ("reframed", Value::Number(self.reframed)),
            ("scheme", Value::Number(self.scheme)),
            ("impulse", list(self.impulse)),
            ("forced", list(self.forced)),
            ("taken", list(self.taken)),
        ])
    }
    fn read(source: &Value) -> Option<Ledger> {
        let sum = |name: &str| optional(source.get(name), -1e18, 1e18).ok();
        let vector = |name: &str| match source.get(name) {
            None => Some([0.; 3]),
            some => triple(some, 1e18),
        };
        Some(Ledger {
            external: sum("external")??,
            pins: sum("pins")??,
            wind: sum("wind")?.unwrap_or(0.),
            dissipated: sum("dissipated")??,
            released: sum("released")??,
            folded: sum("folded")?.unwrap_or(0.),
            collided: sum("collided")?.unwrap_or(0.),
            handed: sum("handed")?.unwrap_or(0.),
            reframed: sum("reframed")?.unwrap_or(0.),
            scheme: sum("scheme")?.unwrap_or(0.),
            impulse: triple(source.get("impulse"), 1e18)?,
            forced: vector("forced")?,
            taken: vector("taken")?,
        })
    }
}
pub type Account = f64;
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Energy {
    pub kinetic: f64,
    pub elastic: f64,
    pub potential: f64,
}
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Momentum {
    pub linear: [f64; 3],
    pub angular: [f64; 3],
}
/// The links that broke in a tick, in link order.
pub type Broken = Vec<usize>;

/// All of a lattice that changes, detached: what a checkpoint keeps of it.
#[derive(Clone, Debug, PartialEq)]
pub struct State {
    pub tick: u32,
    pub positions: Vec<f64>,
    pub velocities: Vec<f64>,
    pub intact: Vec<bool>,
    pub gone: Vec<bool>,
    /// How far each link that softens has been stretched; empty if none does.
    pub worn: Vec<f64>,
    /// Where each bend is at rest; empty if none yields.
    pub sets: Vec<f64>,
    /// What each node was given in the middle of the last tick.
    pub held: Vec<f64>,
    pub ledger: Ledger,
}

#[derive(Clone, Debug, Default)]
struct Book {
    conservative: f64,
    dissipated: f64,
    external: f64,
    wind: f64,
    pins: f64,
    collided: f64,
    impulse: [f64; 3],
    forced: [f64; 3],
}
/// A step as it was admitted.
#[derive(Clone, Debug)]
struct Asked {
    input: Input,
    wind: Vec<f64>,
}
struct Looked {
    asked: Asked,
    booked: Book,
    store: f64,
    speeds: Vec<f64>,
    held: Vec<f64>,
}
struct Meeting {
    i: usize,
    j: usize,
    wi: f64,
    wj: f64,
    joint: f64,
    u: [f64; 3],
    least: f64,
    pushed: f64,
    t: [f64; 3],
}

pub struct Lattice {
    spec: Spec,
    signature: String,
    x: Vec<f64>,
    v: Vec<f64>,
    f: Vec<f64>,
    reaction: Vec<f64>,
    steady: Vec<f64>,
    /// Of each link its direction and its two tensions, elastic and viscous.
    lines: Vec<[f64; 5]>,
    /// Of each bend how its angle grows with its two sides, and its two moments.
    turns: Vec<[f64; 8]>,
    gusts: Vec<[f64; 3]>,
    mean: Vec<f64>,
    intact: Vec<bool>,
    gone: Vec<bool>,
    fixed: Vec<bool>,
    held: Vec<f64>,
    // Reused snapshots for a refused step: positions, speeds and impulses.
    rollback: [Vec<f64>; 3],
    halves: Vec<f64>,
    worn: Vec<f64>,
    sets: Vec<f64>,
    along: Vec<[Option<usize>; 2]>,
    around: Vec<[Option<usize>; 3]>,
    rubs: bool,
    breakable: bool,
    softens: bool,
    yields: bool,
    spared: HashSet<u64>,
    pull: [f64; 3],
    hold: [f64; 3],
    free: Option<f64>,
    laid: Option<f64>,
    looked: Option<Looked>,
    ledger: Ledger,
    tick: u32,
}

/// A force on `a`, and its opposite on `b`. What the pinned one gives the free one is momentum from outside the free nodes.
fn between(
    out: &mut [f64],
    outside: &mut [f64; 3],
    fixed: &[bool],
    a: usize,
    b: usize,
    force: [f64; 3],
) {
    for (k, by) in force.into_iter().enumerate() {
        out[3 * a + k] += by;
        out[3 * b + k] -= by;
    }
    if fixed[a] == fixed[b] {
        return;
    }
    let s = if fixed[a] { -1. } else { 1. };
    for (k, by) in force.into_iter().enumerate() {
        outside[k] += s * by;
    }
}
/// A moment on a bend, as forces on its three nodes.
fn swing(
    out: &mut [f64],
    outside: &mut [f64; 3],
    fixed: &[bool],
    bend: &Bend,
    t: &[f64; 8],
    moment: f64,
) {
    let first = [moment * t[0], moment * t[1], moment * t[2]];
    between(out, outside, fixed, bend.a, bend.b, first);
    let second = [moment * t[3], moment * t[4], moment * t[5]];
    between(out, outside, fixed, bend.b, bend.c, second);
}
fn parting(link: &Link, line: &[f64; 5], speeds: &[f64]) -> f64 {
    let (a, b) = (3 * link.a, 3 * link.b);
    (speeds[b] - speeds[a]) * line[0]
        + (speeds[b + 1] - speeds[a + 1]) * line[1]
        + (speeds[b + 2] - speeds[a + 2]) * line[2]
}
/// How fast the angle of a bend grows at these speeds.
fn opening(bend: &Bend, t: &[f64; 8], speeds: &[f64]) -> f64 {
    let (a, b, c) = (3 * bend.a, 3 * bend.b, 3 * bend.c);
    (speeds[b] - speeds[a]) * t[0]
        + (speeds[b + 1] - speeds[a + 1]) * t[1]
        + (speeds[b + 2] - speeds[a + 2]) * t[2]
        + (speeds[c] - speeds[b]) * t[3]
        + (speeds[c + 1] - speeds[b + 1]) * t[4]
        + (speeds[c + 2] - speeds[b + 2]) * t[5]
}

impl Lattice {
    pub fn new(spec: Spec) -> Lattice {
        let (n, links, bends) = (spec.nodes.len(), spec.links.len(), spec.bends.len());
        let at: HashMap<_, _> = spec
            .links
            .iter()
            .enumerate()
            .map(|(l, link)| (pair_of(link.a, link.b), l))
            .collect();
        let find = |a, b| at.get(&pair_of(a, b)).copied();
        let mut lattice = Lattice {
            signature: digest(&spec.value().json(false)),
            x: spec.nodes.iter().flat_map(|node| node.position).collect(),
            // A pinned node has no velocity of its own: it has one only during the tick that moves it.
            v: spec
                .nodes
                .iter()
                .flat_map(|node| if node.pinned { [0.; 3] } else { node.velocity })
                .collect(),
            f: vec![0.; 3 * n],
            reaction: vec![0.; 3 * n],
            steady: vec![0.; 3 * n],
            lines: vec![[0.; 5]; links],
            turns: vec![[0.; 8]; bends],
            gusts: vec![[0.; 3]; spec.faces.len()],
            mean: vec![0.; 3 * n],
            intact: vec![true; links],
            gone: vec![false; n],
            fixed: spec.nodes.iter().map(|node| node.pinned).collect(),
            held: vec![0.; 3 * n],
            rollback: [const { Vec::new() }; 3],
            halves: spec
                .nodes
                .iter()
                .map(|node| if node.pinned { 0. } else { 0.5 / node.mass })
                .collect(),
            worn: vec![0.; links],
            sets: spec.bends.iter().map(|bend| bend.rest).collect(),
            along: spec
                .bends
                .iter()
                .map(|bend| [find(bend.a, bend.b), find(bend.b, bend.c)])
                .collect(),
            around: spec
                .faces
                .iter()
                .map(|&[a, b, c]| [find(a, b), find(b, c), find(a, c)])
                .collect(),
            rubs: spec.air.is_some()
                || spec.links.iter().any(|link| link.damping > 0.)
                || spec.bends.iter().any(|bend| bend.damping > 0.),
            breakable: spec.links.iter().any(|link| link.break_strain.is_some()),
            softens: spec.links.iter().any(|link| link.toughness.is_some()),
            yields: spec.bends.iter().any(|bend| bend.yields.is_some()),
            spared: HashSet::new(),
            pull: [0.; 3],
            hold: [0.; 3],
            free: None,
            laid: None,
            looked: None,
            ledger: Ledger::default(),
            tick: 0,
            spec,
        };
        if let Some(contact) = lattice.spec.contact {
            for link in &lattice.spec.links {
                let (low, high) = pair_of(link.a, link.b);
                lattice.spared.insert((low * n + high) as u64);
            }
            // Nothing moves yet: whoever is within reach was authored so.
            let still = vec![0.; 3 * n];
            for pair in lattice.meetings(contact.radius * 2., &still) {
                lattice.spared.insert(pair);
            }
        }
        lattice
    }

    pub fn spec(&self) -> &Spec {
        &self.spec
    }
    pub fn tick(&self) -> u32 {
        self.tick
    }
    pub fn signature(&self) -> &str {
        &self.signature
    }
    /// Three numbers a node.
    pub fn positions(&self) -> &[f64] {
        &self.x
    }
    pub fn velocities(&self) -> &[f64] {
        &self.v
    }
    pub fn intact(&self) -> &[bool] {
        &self.intact
    }
    /// The nodes that have left, the lowest first.
    #[must_use]
    pub fn gone(&self) -> Vec<usize> {
        (0..self.gone.len()).filter(|&i| self.gone[i]).collect()
    }
    pub fn ledger(&self) -> &Ledger {
        &self.ledger
    }

    fn holds(&self, k: usize) -> bool {
        let [p, q] = self.along[k];
        p.is_none_or(|l| self.intact[l])
            && q.is_none_or(|l| self.intact[l])
            && !self.gone[self.spec.bends[k].b]
    }
    fn spans(&self, k: usize) -> bool {
        self.around[k]
            .iter()
            .all(|l| l.is_none_or(|l| self.intact[l]))
            && !self.gone[self.spec.faces[k][0]]
    }
    /// Of a link that softens: its stiffness once it has been stretched by `most`.
    fn stiffness_of(&self, l: usize, most: f64) -> f64 {
        let link = &self.spec.links[l];
        let (Some(strain), Some(toughness)) = (link.break_strain, link.toughness) else {
            return link.stiffness;
        };
        let onset = strain * link.rest;
        // Never a number that is none: `most` is a stretch.
        if most <= onset {
            return link.stiffness;
        }
        let end = 2. * toughness / (link.stiffness * onset);
        if most >= end {
            0.
        } else {
            link.stiffness * onset * (end - most) / (most * (end - onset))
        }
    }
    fn strength(&self, l: usize) -> f64 {
        if self.worn[l] == 0. {
            self.spec.links[l].stiffness
        } else {
            self.stiffness_of(l, self.worn[l])
        }
    }

    /// Forces at the present positions that neither speed nor the caller enters, and what is in store there.
    fn lay(&mut self) -> f64 {
        if let Some(store) = self.laid {
            return store;
        }
        let mut store = 0.;
        self.hold = [0.; 3];
        let g = self.spec.gravity;
        for i in 0..self.gone.len() {
            let m = if self.gone[i] {
                0.
            } else {
                self.spec.nodes[i].mass
            };
            let (fx, fy, fz) = (m * g[0], m * g[1], m * g[2]);
            self.steady[3 * i] = fx;
            self.steady[3 * i + 1] = fy;
            self.steady[3 * i + 2] = fz;
            store -= fx * self.x[3 * i] + fy * self.x[3 * i + 1] + fz * self.x[3 * i + 2];
        }
        for l in 0..self.spec.links.len() {
            let link = &self.spec.links[l];
            let (i, j) = (3 * link.a, 3 * link.b);
            let (dx, dy, dz) = (
                self.x[j] - self.x[i],
                self.x[j + 1] - self.x[i + 1],
                self.x[j + 2] - self.x[i + 2],
            );
            let length = if self.intact[l] {
                length3(dx, dy, dz)
            } else {
                0.
            };
            if length == 0. {
                self.lines[l] = [0.; 5];
                continue;
            }
            let (ux, uy, uz) = (dx / length, dy / length, dz / length);
            let stretch = length - link.rest;
            let elastic = self.strength(l) * stretch;
            self.lines[l] = [ux, uy, uz, elastic, self.lines[l][4]];
            let force = [elastic * ux, elastic * uy, elastic * uz];
            between(
                &mut self.steady,
                &mut self.hold,
                &self.fixed,
                link.a,
                link.b,
                force,
            );
            store += 0.5 * elastic * stretch;
        }
        for k in 0..self.spec.bends.len() {
            store += self.bend(k);
        }
        self.laid = Some(store);
        store
    }
    fn bend(&mut self, k: usize) -> f64 {
        let (stiffness, rest) = (self.spec.bends[k].stiffness, self.sets[k]);
        self.turns[k] = [0.; 8];
        if !self.holds(k) {
            return 0.;
        }
        let bend = &self.spec.bends[k];
        let (a, b, c) = (3 * bend.a, 3 * bend.b, 3 * bend.c);
        let x = &self.x;
        let (ex, ey, ez) = (x[b] - x[a], x[b + 1] - x[a + 1], x[b + 2] - x[a + 2]);
        let (gx, gy, gz) = (x[c] - x[b], x[c + 1] - x[b + 1], x[c + 2] - x[b + 2]);
        let (le, lg) = (length3(ex, ey, ez), length3(gx, gy, gz));
        if le == 0. || lg == 0. {
            return 0.;
        }
        let (px, py, pz) = (ex / le, ey / le, ez / le);
        let (rx, ry, rz) = (gx / lg, gy / lg, gz / lg);
        let (cx, cy, cz) = (rx - px, ry - py, rz - pz);
        let q = length3(cx, cy, cz);
        if q == 0. {
            return 0.5 * stiffness * rest * rest;
        }
        let (ux, uy, uz) = (cx / q, cy / q, cz / q);
        let pu = px * ux + py * uy + pz * uz;
        let ru = rx * ux + ry * uy + rz * uz;
        let elastic = stiffness * (q - rest);
        self.turns[k] = [
            -(ux - px * pu) / le,
            -(uy - py * pu) / le,
            -(uz - pz * pu) / le,
            (ux - rx * ru) / lg,
            (uy - ry * ru) / lg,
            (uz - rz * ru) / lg,
            elastic,
            0.,
        ];
        swing(
            &mut self.steady,
            &mut self.hold,
            &self.fixed,
            bend,
            &self.turns[k],
            elastic,
        );
        0.5 * elastic * (q - rest)
    }
    /// All the forces, with those of the caller, and what dampers and the air do at these speeds.
    fn rub(&mut self, speeds: &[f64], wind: &[f64], external: &[(usize, [f64; 3])]) {
        self.f.copy_from_slice(&self.steady);
        for (node, force) in external {
            for (k, by) in force.iter().enumerate() {
                self.f[3 * node + k] += by;
            }
        }
        self.pull = self.hold;
        if self.rubs {
            for (link, line) in self.spec.links.iter().zip(&mut self.lines) {
                if link.damping > 0. {
                    let viscous = link.damping * parting(link, line, speeds);
                    line[4] = viscous;
                    let force = [viscous * line[0], viscous * line[1], viscous * line[2]];
                    between(
                        &mut self.f,
                        &mut self.pull,
                        &self.fixed,
                        link.a,
                        link.b,
                        force,
                    );
                }
            }
            for (bend, turn) in self.spec.bends.iter().zip(&mut self.turns) {
                if bend.damping > 0. {
                    let viscous = bend.damping * opening(bend, turn, speeds);
                    turn[7] = viscous;
                    swing(
                        &mut self.f,
                        &mut self.pull,
                        &self.fixed,
                        bend,
                        turn,
                        viscous,
                    );
                }
            }
            if let Some(air) = self.spec.air {
                for k in 0..self.spec.faces.len() {
                    self.blow(k, &air, speeds, wind);
                }
            }
        }
        for i in 0..self.fixed.len() {
            if self.fixed[i] {
                for k in 3 * i..3 * i + 3 {
                    self.reaction[k] = 0. - self.f[k];
                }
            }
        }
    }
    fn blow(&mut self, k: usize, air: &Air, speeds: &[f64], wind: &[f64]) {
        self.gusts[k] = [0.; 3];
        if !self.spans(k) {
            return;
        }
        let face = self.spec.faces[k];
        let [a, b, c] = face.map(|i| 3 * i);
        let x = &self.x;
        let (ex, ey, ez) = (x[b] - x[a], x[b + 1] - x[a + 1], x[b + 2] - x[a + 2]);
        let (gx, gy, gz) = (x[c] - x[a], x[c + 1] - x[a + 1], x[c + 2] - x[a + 2]);
        let (nx, ny, nz) = (ey * gz - ez * gy, ez * gx - ex * gz, ex * gy - ey * gx);
        let twice = length3(nx, ny, nz);
        if twice == 0. {
            return;
        }
        let each = if wind.len() == 3 { 0 } else { 3 * k };
        let meets =
            |c_: usize| wind[each + c_] - (speeds[a + c_] + speeds[b + c_] + speeds[c + c_]) / 3.;
        let (wx, wy, wz) = (meets(0), meets(1), meets(2));
        let (ux, uy, uz) = (nx / twice, ny / twice, nz / twice);
        let across = wx * ux + wy * uy + wz * uz;
        let (tx, ty, tz) = (wx - across * ux, wy - across * uy, wz - across * uz);
        let quarter = air.density * twice / 4.;
        let push = quarter * air.pressure * across * across.abs();
        let drag = quarter * air.friction * length3(tx, ty, tz);
        let gust = [
            (push * ux + drag * tx) / 3.,
            (push * uy + drag * ty) / 3.,
            (push * uz + drag * tz) / 3.,
        ];
        self.gusts[k] = gust;
        for i in face {
            for (c, by) in gust.into_iter().enumerate() {
                self.f[3 * i + c] += by;
                if !self.fixed[i] {
                    self.pull[c] += by;
                }
            }
        }
    }
    /// The speeds that dampers and the air feel, `h` seconds of the last forces on.
    fn felt(&mut self, h: f64) -> Vec<f64> {
        let mut mean = std::mem::take(&mut self.mean);
        for i in 0..self.gone.len() {
            let still = self.fixed[i] || self.gone[i];
            let w = if still {
                0.
            } else {
                h / self.spec.nodes[i].mass
            };
            let half = self.halves[i];
            for (k, mean) in mean.iter_mut().enumerate().skip(3 * i).take(3) {
                *mean = if h == 0. {
                    self.v[k] + self.held[k] * half
                } else {
                    self.v[k] + self.f[k] * w + self.held[k] * half
                };
            }
        }
        mean
    }
    fn free_mass(&mut self) -> f64 {
        if let Some(mass) = self.free {
            return mass;
        }
        let mut sum = 0.;
        for (node, gone) in self.spec.nodes.iter().zip(&self.gone) {
            if !(node.pinned || *gone) {
                sum += node.mass;
            }
        }
        self.free = Some(sum);
        sum
    }
    /// The forces act for `h` seconds, and what each kind of them does is counted.
    fn kick(&mut self, h: f64, external: &[(usize, [f64; 3])], booked: &mut Book) {
        let n = self.gone.len();
        for i in 0..n {
            if self.fixed[i] {
                self.mean[3 * i..3 * i + 3].copy_from_slice(&self.v[3 * i..3 * i + 3]);
                continue;
            }
            let w = if self.gone[i] {
                0.
            } else {
                h / self.spec.nodes[i].mass
            };
            for k in 3 * i..3 * i + 3 {
                let by = self.f[k] * w;
                self.mean[k] = self.v[k] + by / 2.;
                self.v[k] += by;
            }
        }
        let mean = &self.mean;
        let (mut elastic, mut viscous, mut given, mut blown, mut held) = (0., 0., 0., 0., 0.);
        for (l, link) in self.spec.links.iter().enumerate() {
            if self.intact[l] {
                let longer = parting(link, &self.lines[l], mean);
                elastic -= self.lines[l][3] * longer;
                viscous -= self.lines[l][4] * longer;
            }
        }
        for (bend, turn) in self.spec.bends.iter().zip(&self.turns) {
            let wider = opening(bend, turn, mean);
            elastic -= turn[6] * wider;
            viscous -= turn[7] * wider;
        }
        let g = self.spec.gravity;
        for i in 0..n {
            if self.gone[i] {
                continue;
            }
            let m = self.spec.nodes[i].mass;
            elastic += m * (g[0] * mean[3 * i] + g[1] * mean[3 * i + 1] + g[2] * mean[3 * i + 2]);
            if self.fixed[i] {
                held += self.reaction[3 * i] * mean[3 * i]
                    + self.reaction[3 * i + 1] * mean[3 * i + 1]
                    + self.reaction[3 * i + 2] * mean[3 * i + 2];
            }
        }
        for (node, force) in external {
            given += force[0] * mean[3 * node]
                + force[1] * mean[3 * node + 1]
                + force[2] * mean[3 * node + 2];
            for (sum, by) in booked.forced.iter_mut().zip(force) {
                *sum += by * h;
            }
        }
        for (gust, face) in self.gusts.iter().zip(&self.spec.faces) {
            let [a, b, c] = face.map(|i| 3 * i);
            blown += gust[0] * (mean[a] + mean[b] + mean[c])
                + gust[1] * (mean[a + 1] + mean[b + 1] + mean[c + 1])
                + gust[2] * (mean[a + 2] + mean[b + 2] + mean[c + 2]);
        }
        booked.conservative += elastic * h;
        booked.dissipated -= viscous * h;
        booked.external += given * h;
        booked.wind += blown * h;
        booked.pins += held * h;
        let free = self.free_mass();
        for (k, g) in g.iter().enumerate() {
            booked.impulse[k] += (self.pull[k] + free * g) * h;
        }
    }

    /// The pairs of nodes that could be nearer than `reach` by the end of the tick, the lowest first.
    fn meetings(&self, reach: f64, speeds: &[f64]) -> Vec<u64> {
        let (n, dt, places) = (self.gone.len(), self.spec.dt, &self.x);
        let (mut fastest, mut many, mut s) = (0_f64, 0_f64, [0.; 3]);
        for i in 0..n {
            if !self.gone[i] {
                many += 1.;
                for k in 0..3 {
                    s[k] += speeds[3 * i + k];
                }
            }
        }
        if many != 0. {
            s = s.map(|v| v / many);
        }
        let mut fast = vec![0.; n];
        for i in 0..n {
            if !self.gone[i] {
                let [a, b, c] = [0, 1, 2].map(|k| speeds[3 * i + k] - s[k]);
                fast[i] = length3(a, b, c) * dt;
                if fast[i] > fastest {
                    fastest = fast[i];
                }
            }
        }
        let size = reach + 2. * fastest;
        let mut slots = 64_usize;
        while slots < 2 * n {
            slots *= 2;
        }
        let (mut cells, mut next) = (vec![[0.; 3]; n], vec![usize::MAX; n]);
        let mut first = vec![usize::MAX; slots];
        let slot_of = |a: f64, b: f64, c: f64| {
            let mix = |v: f64, by: i32| (v as i64 as i32).wrapping_mul(by);
            (mix(a, 73_856_093) ^ mix(b, 19_349_663) ^ mix(c, 83_492_791)) as u32 as usize
                & (slots - 1)
        };
        let mut out = Vec::new();
        for i in 0..n {
            if self.gone[i] {
                continue;
            }
            let cell = [0, 1, 2].map(|k| (places[3 * i + k] / size).floor());
            cells[i] = cell;
            for p in [cell[0] - 1., cell[0], cell[0] + 1.] {
                for q in [cell[1] - 1., cell[1], cell[1] + 1.] {
                    for r in [cell[2] - 1., cell[2], cell[2] + 1.] {
                        let mut j = first[slot_of(p, q, r)];
                        while j != usize::MAX {
                            if cells[j] == [p, q, r] {
                                let [dx, dy, dz] =
                                    [0, 1, 2].map(|k| places[3 * i + k] - places[3 * j + k]);
                                let most = reach + fast[i] + fast[j];
                                let pair = (j * n + i) as u64;
                                if dx * dx + dy * dy + dz * dz < most * most
                                    && !self.spared.contains(&pair)
                                {
                                    out.push(pair);
                                }
                            }
                            j = next[j];
                        }
                    }
                }
            }
            let slot = slot_of(cell[0], cell[1], cell[2]);
            next[i] = first[slot];
            first[slot] = i;
        }
        out.sort_unstable();
        out
    }
    /// Nodes as beads: two that would meet within the tick are kept from it, without a bounce, and rub.
    fn collide(&mut self, contact: Contact, booked: &mut Book) {
        let (n, dt) = (self.gone.len(), self.spec.dt);
        let mut rows = Vec::new();
        for pair in self.meetings(contact.radius * 2., &self.v) {
            let (i, j) = ((pair / n as u64) as usize, (pair % n as u64) as usize);
            let weigh = |i: usize| {
                if self.fixed[i] {
                    0.
                } else {
                    1. / self.spec.nodes[i].mass
                }
            };
            let (wi, wj) = (weigh(i), weigh(j));
            let [dx, dy, dz] = [0, 1, 2].map(|k| self.x[3 * j + k] - self.x[3 * i + k]);
            let far = length3(dx, dy, dz);
            if wi + wj == 0. || far == 0. {
                continue;
            }
            let gap = far - 2. * contact.radius;
            rows.push(Meeting {
                i,
                j,
                wi,
                wj,
                joint: 1. / (wi + wj),
                u: [dx / far, dy / far, dz / far],
                least: if gap > 0. {
                    -gap / dt
                } else {
                    -PUSH * gap / dt
                },
                pushed: 0.,
                t: [0.; 3],
            });
        }
        if rows.is_empty() {
            return;
        }
        let before = self.v.clone();
        let v = &mut self.v;
        let give = |v: &mut [f64], row: &Meeting, by: [f64; 3]| {
            for (k, by) in by.into_iter().enumerate() {
                v[3 * row.i + k] -= row.wi * by;
                v[3 * row.j + k] += row.wj * by;
            }
        };
        for _ in 0..PASSES {
            for row in &mut rows {
                let u = row.u;
                let slip = |v: &[f64]| [0, 1, 2].map(|k| v[3 * row.j + k] - v[3 * row.i + k]);
                let r = slip(v);
                let along = r[0] * u[0] + r[1] * u[1] + r[2] * u[2];
                let pushed = js_max(0., row.pushed + row.joint * (row.least - along));
                let more = pushed - row.pushed;
                row.pushed = pushed;
                give(v, row, [more * u[0], more * u[1], more * u[2]]);
                if contact.friction == 0. {
                    continue;
                }
                if pushed == 0. {
                    // Another contact may have taken the load since the last
                    // pass. Release this contact's tangential impulse too.
                    if more < 0. {
                        give(v, row, row.t.map(|v| -v));
                        row.t = [0.; 3];
                    }
                    continue;
                }
                let slip = |v: &[f64]| [0, 1, 2].map(|k| v[3 * row.j + k] - v[3 * row.i + k]);
                let r = slip(v);
                let along = r[0] * u[0] + r[1] * u[1] + r[2] * u[2];
                let mut t = [0, 1, 2].map(|k| row.t[k] - row.joint * (r[k] - along * u[k]));
                let size = length3(t[0], t[1], t[2]);
                let most = contact.friction * pushed;
                if size > most {
                    let s = most / size;
                    t = t.map(|v| v * s);
                }
                give(v, row, [t[0] - row.t[0], t[1] - row.t[1], t[2] - row.t[2]]);
                row.t = t;
            }
        }
        // A pin that pushes others does work.
        for row in &rows {
            if row.wi == 0. || row.wj == 0. {
                let (p, sign) = if row.wi == 0. {
                    (row.i, 1.)
                } else {
                    (row.j, -1.)
                };
                let work = sign
                    * ((row.pushed * row.u[0] + row.t[0]) * v[3 * p]
                        + (row.pushed * row.u[1] + row.t[1]) * v[3 * p + 1]
                        + (row.pushed * row.u[2] + row.t[2]) * v[3 * p + 2]);
                booked.pins += work;
                booked.collided += work;
            }
        }
        for i in 0..n {
            if self.fixed[i] || self.gone[i] {
                continue;
            }
            let mass = self.spec.nodes[i].mass;
            for k in 0..3 {
                let o = 3 * i + k;
                let by = v[o] - before[o];
                if by != 0. {
                    booked.collided -= mass * by * (v[o] + before[o]) / 2.;
                    booked.impulse[k] += mass * by;
                    self.held[o] += mass * by;
                }
            }
        }
    }

    fn admit(&self, input: &Input) -> Result<Asked, Error> {
        let n = self.gone.len();
        let longest = [
            input.forces.len(),
            input.impulses.len(),
            input.pins.len(),
            input.retire.len(),
        ];
        if longest.into_iter().any(|length| length > n) {
            return refuse("invalid step lists");
        }
        let mut leaving = vec![false; n];
        for &node in &input.retire {
            if node >= n || self.gone[node] || leaving[node] || self.fixed[node] {
                return refuse(LEAVES);
            }
            leaving[node] = true;
        }
        if !input.retire.is_empty() {
            for (l, link) in self.spec.links.iter().enumerate() {
                if self.intact[l] && leaving[link.a] != leaving[link.b] {
                    return refuse(format!("a piece leaves whole: link {l} would be cut"));
                }
            }
            let cut = |list: [usize; 3]| {
                leaving[list[0]] != leaving[list[1]] || leaving[list[1]] != leaving[list[2]]
            };
            let bends = self
                .spec
                .bends
                .iter()
                .enumerate()
                .any(|(k, bend)| self.holds(k) && cut([bend.a, bend.b, bend.c]));
            let faces = self
                .spec
                .faces
                .iter()
                .enumerate()
                .any(|(k, face)| self.spans(k) && cut(*face));
            if bends || faces {
                return refuse("a piece leaves whole: a bend or a face would be cut");
            }
        }
        let within = |vector: &[f64; 3]| vector.iter().all(|v| finite(*v, -LIMIT, LIMIT));
        let mut moved = vec![false; n];
        for (node, position) in &input.pins {
            if *node >= n
                || std::mem::replace(&mut moved[*node], true)
                || !self.fixed[*node]
                || !within(position)
            {
                return refuse("a pin move names a pinned node once");
            }
        }
        if let Some(wind) = &input.wind {
            let fits = wind.len() == 3 || wind.len() == 3 * self.spec.faces.len();
            if self.spec.air.is_none() || !fits || !wind.iter().all(|v| finite(*v, -LIMIT, LIMIT)) {
                return refuse(WIND);
            }
        }
        for (rows, message) in [
            (&input.forces, "a force acts once on a free node"),
            (&input.impulses, "an impulse acts once on a free node"),
        ] {
            let mut seen = vec![false; n];
            for (node, vector) in rows {
                if *node >= n
                    || std::mem::replace(&mut seen[*node], true)
                    || self.fixed[*node]
                    || self.gone[*node]
                    || leaving[*node]
                    || !within(vector)
                {
                    return refuse(message);
                }
            }
        }
        Ok(Asked {
            wind: match &input.wind {
                Some(wind) if !wind.is_empty() => wind.clone(),
                _ => vec![0.; 3],
            },
            input: input.clone(),
        })
    }
    /// The first half of a tick, up to where the nodes set out.
    fn set_out(&mut self, asked: &Asked, booked: &mut Book) -> f64 {
        let dt = self.spec.dt;
        for (node, position) in &asked.input.pins {
            for (k, to) in position.iter().enumerate() {
                self.v[3 * node + k] = (to - self.x[3 * node + k]) / dt;
            }
        }
        let store = self.lay();
        if self.rubs {
            let mean = self.felt(0.);
            self.rub(&mean, &asked.wind, &asked.input.forces);
            self.mean = mean;
        } else {
            let v = std::mem::take(&mut self.v);
            self.rub(&v, &asked.wind, &asked.input.forces);
            self.v = v;
        }
        let h = if self.spec.verlet { dt / 2. } else { dt };
        self.kick(h, &asked.input.forces, booked);
        self.held.fill(0.);
        if let Some(contact) = self.spec.contact {
            self.collide(contact, booked);
        }
        store
    }

    /// The velocities at which the nodes are about to set out in a tick with this input, before any impulses; changes nothing.
    pub fn ahead(&mut self, input: &Input) -> Result<Vec<f64>, Error> {
        if !input.retire.is_empty() {
            return refuse("nobody leaves in a tick that is only looked at");
        }
        let asked = self.admit(input)?;
        let (speed, given) = (self.v.clone(), self.held.clone());
        let mut booked = Book::default();
        let store = self.set_out(&asked, &mut booked);
        let speeds = std::mem::replace(&mut self.v, speed);
        self.looked = Some(Looked {
            asked,
            booked,
            store,
            speeds: speeds.clone(),
            held: std::mem::replace(&mut self.held, given),
        });
        Ok(speeds)
    }

    /// One tick, or a refusal that changes nothing.
    pub fn step(&mut self, input: &Input) -> Result<Broken, Error> {
        if self.tick >= MAX_TICK {
            return refuse("the clock is exhausted");
        }
        let asked = self.admit(input)?;
        let dt = self.spec.dt;
        self.rollback[0].clone_from(&self.x);
        self.rollback[1].clone_from(&self.v);
        self.rollback[2].clone_from(&self.held);
        // The same input, but for impulses: all that was found when it was looked at still holds.
        let known = self.looked.take().filter(|known| {
            input.retire.is_empty()
                && known.asked.input.forces == input.forces
                && known.asked.input.pins == input.pins
                && known.asked.wind == asked.wind
        });
        let whole = (!input.retire.is_empty()).then(|| (self.intact.clone(), self.gone.clone()));
        let (mut handed, mut taken) = (0., [0.; 3]);
        if whole.is_some() {
            let all = self.energy();
            for &node in &input.retire {
                for (k, sum) in taken.iter_mut().enumerate() {
                    *sum += self.spec.nodes[node].mass * self.v[3 * node + k];
                }
            }
            for &node in &input.retire {
                self.gone[node] = true;
                self.held[3 * node..3 * node + 3].fill(0.);
            }
            for (intact, link) in self.intact.iter_mut().zip(&self.spec.links) {
                if *intact && self.gone[link.a] {
                    *intact = false;
                }
            }
            self.free = None;
            self.laid = None;
            let left = self.energy();
            handed = all.kinetic + all.elastic + all.potential
                - left.kinetic
                - left.elastic
                - left.potential;
        }
        let mut booked;
        let begun;
        match known {
            Some(known) => {
                self.v = known.speeds;
                self.held = known.held;
                booked = known.booked;
                begun = known.store;
            }
            None => {
                booked = Book::default();
                begun = self.set_out(&asked, &mut booked);
            }
        }
        for (node, impulse) in &input.impulses {
            let w = 1. / self.spec.nodes[*node].mass;
            for (k, part) in impulse.iter().enumerate() {
                let o = 3 * node + k;
                let by = part * w;
                booked.external += part * (self.v[o] + by / 2.);
                self.v[o] += by;
                self.held[o] += part;
            }
        }
        // A mid-tick impulse can create contacts absent from the preview.
        if let Some(contact) = self.spec.contact
            && input.impulses.iter().any(|(_, by)| *by != [0.; 3])
        {
            self.collide(contact, &mut booked);
        }
        for i in 0..self.gone.len() {
            if !(self.fixed[i] || self.gone[i]) {
                for k in 3 * i..3 * i + 3 {
                    self.x[k] += self.v[k] * dt;
                }
            }
        }
        for (node, position) in &input.pins {
            self.x[3 * node..3 * node + 3].copy_from_slice(position);
        }
        self.laid = None;
        // The links that entered the tick carry it to its end: their force at the new positions closes the step.
        let mut kept = None;
        if self.spec.verlet {
            kept = Some(self.lay());
            let v = std::mem::take(&mut self.v);
            self.rub(&v, &asked.wind, &input.forces);
            self.v = v;
            if self.rubs {
                let mean = self.felt(dt / 2.);
                self.rub(&mean, &asked.wind, &input.forces);
                self.mean = mean;
            }
            self.kick(dt / 2., &input.forces, &mut booked);
        }
        let bounded = |list: &[f64]| list.iter().all(|v| v.abs() <= LIMIT);
        if !bounded(&self.x) || !bounded(&self.v) {
            std::mem::swap(&mut self.x, &mut self.rollback[0]);
            std::mem::swap(&mut self.v, &mut self.rollback[1]);
            std::mem::swap(&mut self.held, &mut self.rollback[2]);
            self.laid = None;
            if let Some((intact, gone)) = whole {
                self.intact = intact;
                self.gone = gone;
                self.free = None;
            }
            return refuse("the lattice left its bounds; the step is refused");
        }
        let kept = kept.unwrap_or_else(|| {
            let energy = self.energy();
            energy.elastic + energy.potential
        });
        let ledger = &mut self.ledger;
        ledger.external += booked.external;
        ledger.pins += booked.pins;
        ledger.wind += booked.wind;
        ledger.dissipated += booked.dissipated;
        ledger.collided += booked.collided;
        ledger.handed += handed;
        ledger.scheme += booked.conservative + kept - begun;
        for (k, left) in taken.iter().enumerate() {
            ledger.impulse[k] += booked.impulse[k];
            ledger.forced[k] += booked.forced[k];
            ledger.taken[k] += left;
        }
        for (node, _) in &input.pins {
            self.v[3 * node..3 * node + 3].fill(0.);
        }
        let broken = self.rupture();
        self.fold();
        self.tick += 1;
        Ok(broken)
    }
    /// Judged where the tick ends, in link order.
    fn rupture(&mut self) -> Broken {
        if !self.breakable {
            return Vec::new();
        }
        let standing: Vec<bool> = (0..self.spec.bends.len()).map(|k| self.holds(k)).collect();
        let mut broken = Vec::new();
        for l in 0..self.spec.links.len() {
            let link = &self.spec.links[l];
            let Some(strain) = link.break_strain.filter(|_| self.intact[l]) else {
                continue;
            };
            let stretch = self.stretch_of(l);
            let over = stretch / link.rest > strain;
            if !over {
                continue;
            }
            self.laid = None;
            if link.toughness.is_none() {
                self.ledger.released += self.stored(l);
                self.intact[l] = false;
                broken.push(l);
            } else if stretch > self.worn[l] {
                let held = self.stored(l);
                self.worn[l] = stretch;
                if self.stiffness_of(l, stretch) == 0. {
                    self.ledger.released += held;
                    self.intact[l] = false;
                    broken.push(l);
                } else {
                    self.ledger.released += held - self.stored(l);
                }
            }
        }
        if !broken.is_empty() {
            for (k, stood) in standing.into_iter().enumerate() {
                if stood && !self.holds(k) {
                    self.ledger.released += self.bent(k);
                }
            }
        }
        broken
    }
    /// A bend forced past what it bears keeps the rest of the fold.
    fn fold(&mut self) {
        if !self.yields {
            return;
        }
        for k in 0..self.spec.bends.len() {
            let Some(limit) = self.spec.bends[k].yields.filter(|_| self.holds(k)) else {
                continue;
            };
            let chord = self.chord_of(k);
            let by = chord - self.sets[k];
            if by.abs() > limit {
                self.ledger.folded +=
                    0.5 * self.spec.bends[k].stiffness * (by * by - limit * limit);
                self.sets[k] = if by > 0. {
                    chord - limit
                } else {
                    chord + limit
                };
                self.laid = None;
            }
        }
    }
    fn stretch_of(&self, l: usize) -> f64 {
        let link = &self.spec.links[l];
        let [dx, dy, dz] = [0, 1, 2].map(|k| self.x[3 * link.b + k] - self.x[3 * link.a + k]);
        length3(dx, dy, dz) - link.rest
    }
    fn stored(&self, l: usize) -> f64 {
        let stretch = self.stretch_of(l);
        0.5 * self.strength(l) * stretch * stretch
    }
    fn chord_of(&self, k: usize) -> f64 {
        let bend = &self.spec.bends[k];
        let (a, b, c) = (3 * bend.a, 3 * bend.b, 3 * bend.c);
        let x = &self.x;
        let (ex, ey, ez) = (x[b] - x[a], x[b + 1] - x[a + 1], x[b + 2] - x[a + 2]);
        let (gx, gy, gz) = (x[c] - x[b], x[c + 1] - x[b + 1], x[c + 2] - x[b + 2]);
        let (le, lg) = (length3(ex, ey, ez), length3(gx, gy, gz));
        if le == 0. || lg == 0. {
            return self.sets[k];
        }
        length3(gx / lg - ex / le, gy / lg - ey / le, gz / lg - ez / le)
    }
    fn bent(&self, k: usize) -> f64 {
        let by = self.chord_of(k) - self.sets[k];
        0.5 * self.spec.bends[k].stiffness * by * by
    }

    pub fn energy(&self) -> Energy {
        let (mut kinetic, mut elastic, mut potential) = (0., 0., 0.);
        let g = self.spec.gravity;
        for (i, node) in self.spec.nodes.iter().enumerate() {
            if self.gone[i] {
                continue;
            }
            let (x, v) = (&self.x[3 * i..3 * i + 3], &self.v[3 * i..3 * i + 3]);
            if !node.pinned {
                kinetic += 0.5 * node.mass * (v[0] * v[0] + v[1] * v[1] + v[2] * v[2]);
            }
            potential -= node.mass * (g[0] * x[0] + g[1] * x[1] + g[2] * x[2]);
        }
        for l in 0..self.spec.links.len() {
            if self.intact[l] {
                elastic += self.stored(l);
            }
        }
        for k in 0..self.spec.bends.len() {
            if self.holds(k) {
                elastic += self.bent(k);
            }
        }
        Energy {
            kinetic,
            elastic,
            potential,
        }
    }
    /// What is there now, plus what went, less what came: it changes by rounding only.
    pub fn account(&self) -> Account {
        let (energy, ledger) = (self.energy(), &self.ledger);
        energy.kinetic
            + energy.elastic
            + energy.potential
            + ledger.dissipated
            + ledger.released
            + ledger.folded
            + ledger.collided
            + ledger.handed
            - ledger.external
            - ledger.pins
            - ledger.wind
            - ledger.reframed
            - ledger.scheme
    }
    /// Of the free nodes, about the origin.
    pub fn momentum(&self) -> Momentum {
        let (mut linear, mut angular) = ([0.; 3], [0.; 3]);
        for (i, node) in self.spec.nodes.iter().enumerate() {
            if node.pinned || self.gone[i] {
                continue;
            }
            let x = &self.x[3 * i..3 * i + 3];
            let p = [0, 1, 2].map(|k| node.mass * self.v[3 * i + k]);
            for k in 0..3 {
                linear[k] += p[k];
            }
            angular[0] += x[1] * p[2] - x[2] * p[1];
            angular[1] += x[2] * p[0] - x[0] * p[2];
            angular[2] += x[0] * p[1] - x[1] * p[0];
        }
        Momentum { linear, angular }
    }
    /// The force that a pin supplies to hold its node as things stand, in this wind; none for a free node.
    pub fn reaction(&mut self, node: usize, wind: Option<&[f64]>) -> Result<[f64; 3], Error> {
        if node >= self.gone.len() {
            return refuse("unknown node");
        }
        self.lay();
        let asked = self.admit(&Input {
            wind: wind.map(<[f64]>::to_vec),
            ..Input::default()
        })?;
        let mean = self.felt(0.);
        self.rub(&mean, &asked.wind, &[]);
        self.mean = mean;
        Ok(if self.fixed[node] {
            [0, 1, 2].map(|k| self.reaction[3 * node + k])
        } else {
            [0.; 3]
        })
    }
    /// For each node the piece it belongs to, in order of their lowest node; none once it has left.
    pub fn components(&self) -> Vec<Option<usize>> {
        let n = self.gone.len();
        let mut parent: Vec<usize> = (0..n).collect();
        fn find(parent: &mut [usize], mut i: usize) -> usize {
            while parent[i] != i {
                parent[i] = parent[parent[i]];
                i = parent[i];
            }
            i
        }
        for (link, intact) in self.spec.links.iter().zip(&self.intact) {
            if *intact {
                let (a, b) = (find(&mut parent, link.a), find(&mut parent, link.b));
                parent[a.max(b)] = a.min(b);
            }
        }
        let mut names = HashMap::new();
        (0..n)
            .map(|i| {
                (!self.gone[i]).then(|| {
                    let next = names.len();
                    *names.entry(find(&mut parent, i)).or_insert(next)
                })
            })
            .collect()
    }
    /// Tell every place from another zero, `by` from the present one.
    pub fn rebase(&mut self, by: [f64; 3]) -> Result<(), Error> {
        if !by.iter().all(|v| finite(*v, -LIMIT, LIMIT)) {
            return refuse("invalid rebase");
        }
        let g = self.spec.gravity;
        for i in 0..self.gone.len() {
            for (k, by) in by.iter().enumerate() {
                self.x[3 * i + k] -= by;
            }
            if !self.gone[i] {
                self.ledger.reframed +=
                    self.spec.nodes[i].mass * (g[0] * by[0] + g[1] * by[1] + g[2] * by[2]);
            }
        }
        self.laid = None;
        self.looked = None;
        Ok(())
    }

    pub fn state(&self) -> State {
        State {
            tick: self.tick,
            positions: self.x.clone(),
            velocities: self.v.clone(),
            intact: self.intact.clone(),
            gone: self.gone.clone(),
            worn: if self.softens {
                self.worn.clone()
            } else {
                Vec::new()
            },
            sets: if self.yields {
                self.sets.clone()
            } else {
                Vec::new()
            },
            held: self.held.clone(),
            ledger: self.ledger.clone(),
        }
    }
    /// Puts back a state that this same lattice had.
    pub fn set(&mut self, state: &State) {
        self.tick = state.tick;
        self.x.clone_from(&state.positions);
        self.v.clone_from(&state.velocities);
        self.intact.clone_from(&state.intact);
        self.gone.clone_from(&state.gone);
        self.held.clone_from(&state.held);
        if self.softens {
            self.worn.clone_from(&state.worn);
        }
        if self.yields {
            self.sets.clone_from(&state.sets);
        }
        self.ledger = state.ledger.clone();
        self.free = None;
        self.laid = None;
        self.looked = None;
    }
    /// The checkpoint that the web package writes, for the build that `producer` names.
    pub fn checkpoint(&self, producer: &str) -> Value {
        let leavers: Vec<f64> = (0..self.gone.len())
            .filter(|&i| self.gone[i])
            .map(|i| i as f64)
            .collect();
        let mut pairs = vec![
            ("format", text(FORMAT)),
            ("producer", text(producer)),
            ("stateCodec", text(&state_codec(FORMAT))),
            ("lattice", text(&self.signature)),
            ("tick", Value::Number(f64::from(self.tick))),
            ("positions", list(self.x.iter().copied())),
            ("velocities", list(self.v.iter().copied())),
            (
                "intact",
                Value::List(self.intact.iter().map(|v| Value::Bool(*v)).collect()),
            ),
        ];
        if !leavers.is_empty() {
            pairs.push(("gone", list(leavers)));
        }
        if self.softens {
            pairs.push(("worn", list(self.worn.iter().copied())));
        }
        if self.yields {
            pairs.push(("sets", list(self.sets.iter().copied())));
        }
        if self.held.iter().any(|v| *v != 0.) {
            pairs.push(("held", list(self.held.iter().copied())));
        }
        pairs.push(("ledger", self.ledger.value()));
        object(pairs)
    }
    /// Puts back a checkpoint of this same lattice, written by the build that `producer` names, or refuses and changes nothing.
    pub fn restore(&mut self, saved: &Value, producer: &str) -> Result<(), Error> {
        let state = self.read_checkpoint(saved, producer)?;
        self.set(&state);
        Ok(())
    }
    pub(crate) fn read_checkpoint(&self, saved: &Value, producer: &str) -> Result<State, Error> {
        let keys = [
            "format",
            "producer",
            "stateCodec",
            "lattice",
            "tick",
            "positions",
            "velocities",
            "intact",
            "gone",
            "worn",
            "sets",
            "held",
            "ledger",
        ];
        only(saved, &keys, "checkpoint", fail)?;
        let named = |key: &str| saved.get(key).and_then(Value::text);
        if named("format") != Some(FORMAT)
            || named("producer") != Some(producer)
            || named("stateCodec") != Some(&state_codec(FORMAT))
        {
            return refuse("this checkpoint was written by another build");
        }
        if named("lattice") != Some(&self.signature) {
            return refuse("this checkpoint belongs to another lattice");
        }
        let (n, links, bends) = (
            self.gone.len(),
            self.spec.links.len(),
            self.spec.bends.len(),
        );
        let read = || -> Option<State> {
            let mut gone = vec![false; n];
            if let Some(list) = saved.get("gone") {
                let mut last = None;
                for item in list.list()? {
                    let node = index(Some(item), n)?;
                    if self.fixed[node] || last.is_some_and(|last| node <= last) {
                        return None;
                    }
                    last = Some(node);
                    gone[node] = true;
                }
            }
            let intact = saved
                .get("intact")?
                .list()
                .filter(|list| list.len() == links)?
                .iter()
                .map(|flag| match flag {
                    Value::Bool(flag) => Some(*flag),
                    _ => None,
                })
                .collect::<Option<Vec<_>>>()?;
            let velocities = numbers(saved.get("velocities"), 3 * n, -1e12, 1e12)?;
            let cut = self
                .spec
                .links
                .iter()
                .zip(&intact)
                .any(|(link, intact)| *intact && (gone[link.a] || gone[link.b]));
            let moving = (0..n)
                .any(|i| self.fixed[i] && velocities[3 * i..3 * i + 3].iter().any(|v| *v != 0.));
            if cut || moving {
                return None;
            }
            let list = |key: &str, wanted: bool, length: usize, least: f64, most: f64| match (
                saved.get(key),
                wanted,
            ) {
                (None, false) => Some(Vec::new()),
                (some, true) => numbers(some, length, least, most),
                _ => None,
            };
            Some(State {
                tick: saved.get("tick")?.whole(0, i64::from(MAX_TICK))? as u32,
                positions: numbers(saved.get("positions"), 3 * n, -1e12, 1e12)?,
                velocities,
                intact,
                gone,
                worn: list("worn", self.softens, links, 0., 1e12)?,
                sets: list("sets", self.yields, bends, 0., 4.)?,
                held: match saved.get("held") {
                    None => vec![0.; 3 * n],
                    some => numbers(some, 3 * n, -1e12, 1e12)?,
                },
                ledger: Ledger::read(saved.get("ledger")?)?,
            })
        };
        read().ok_or_else(|| fail("invalid checkpoint"))
    }
}
/// `Math.max` for two numbers that are numbers: the greater zero is the positive one.
fn js_max(a: f64, b: f64) -> f64 {
    if a > b || (a == b && a.is_sign_positive()) {
        a
    } else {
        b
    }
}

/// The longest step at which a lattice is stable about its rest, counted from above: `2/ω`, less for its dampers.
pub fn stable_step(spec: &Spec) -> f64 {
    let n = spec.nodes.len();
    let (mut rows, mut viscous) = (vec![0.; n], vec![0.; n]);
    for link in &spec.links {
        for i in [link.a, link.b] {
            rows[i] += 2. * link.stiffness;
            viscous[i] += 2. * link.damping;
        }
    }
    for bend in &spec.bends {
        let at = |i: usize| &spec.nodes[i].position;
        let (p, q) = (
            1. / apart(at(bend.a), at(bend.b)),
            1. / apart(at(bend.b), at(bend.c)),
        );
        let all = 2. * (p + q);
        for (i, s) in [(bend.a, p), (bend.b, p + q), (bend.c, q)] {
            rows[i] += bend.stiffness * s * all;
            viscous[i] += bend.damping * s * all;
        }
    }
    let mut least = f64::INFINITY;
    for (i, node) in spec.nodes.iter().enumerate() {
        // `rows` is no less than nothing, and never undefined.
        if node.pinned || rows[i] <= 0. {
            continue;
        }
        let rate = (rows[i] / node.mass).sqrt();
        let share = viscous[i] / node.mass / (2. * rate);
        least = least.min(2. / rate * ((1. + share * share).sqrt() - share));
    }
    least
}
