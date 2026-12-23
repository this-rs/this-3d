//! A porous body that liquid goes through in every direction: it drinks, lets
//! it sink and spread, holds it back, gives it back and dries. The twin of
//! `web/src/porous-medium.js`, operation for operation.
//!
//! `φ ∂S/∂t = ∇·((K k(S)/μ) (∇p − ρ g))`, `p = −x(S)` where it is not full.

use crate::closures::{Closure, KNOTS, Table, tabulate};
use crate::film::GAMMA;
use crate::math::{least, most};
use crate::shapes::{Grid, Point, Shape, cover_grid};
use std::fmt::Display;
use this_3d_json::Value;
use this_3d_lattice::read::{
    Error, count, digest, finite, list, number, numbers, object, only, state_codec, text,
    written_by,
};

pub const MEDIUM_FORMAT: &str = "this.porous-medium/1";
pub const MAX_MEDIUM_CELLS: usize = 65536;
pub const MAX_MEDIUM_STEPS: usize = 20000;
const NEWTON: usize = 24;
const SWEEPS: usize = 400;
const DRY: f64 = -1e30;

fn fail(message: impl Display) -> Error {
    Error(format!("porous medium: {message}"))
}
fn refuse<T>(message: impl Display) -> Result<T, Error> {
    Err(fail(message))
}
fn need(condition: bool, what: impl Display) -> Result<(), Error> {
    if condition {
        Ok(())
    } else {
        refuse(format_args!("invalid {what}"))
    }
}

#[derive(Clone, Debug, PartialEq)]
pub struct Spec {
    /// Cells along the plane and across it, in metres each; what of them the body covers, all of them if it is not told.
    pub nx: usize,
    pub ny: usize,
    pub dx: f64,
    pub dy: f64,
    pub footprint: Option<Shape>,
    /// Metres, in so many layers from the ground up.
    pub thickness: f64,
    pub layers: usize,
    pub porosity: f64,
    /// m², along each of x, y and z.
    pub permeability: [f64; 3],
    pub closure: Closure,
    /// How it holds what it has, if more tightly than it drew it in.
    pub drying: Option<Closure>,
    /// Pa·s, kg/m³ and 1/Pa of the liquid.
    pub viscosity: f64,
    pub density: f64,
    pub compressibility: f64,
    /// m/s² in the frame of the body.
    pub gravity: [f64; 3],
    pub saturation: Saturation,
    /// Whether it has been full, and has come to what it holds by losing some.
    pub drained: bool,
    pub tolerance: f64,
}
/// How full its pores are at first: all alike, or cell by cell, column after column and from the ground up.
#[derive(Clone, Debug, PartialEq)]
pub enum Saturation {
    All(f64),
    Each(Vec<f64>),
}
impl Spec {
    /// Reads the document that the web package reads.
    ///
    /// # Errors
    ///
    /// When it is not one, in the words of the web package.
    pub fn read(source: &Value) -> Result<Spec, Error> {
        let keys = [
            "format",
            "nx",
            "ny",
            "dx",
            "dy",
            "footprint",
            "thickness",
            "layers",
            "porosity",
            "permeability",
            "closure",
            "drying",
            "viscosity",
            "density",
            "compressibility",
            "gravity",
            "saturation",
            "drained",
            "tolerance",
        ];
        only(source, &keys, "medium", fail)?;
        if source.get("format").and_then(Value::text) != Some(MEDIUM_FORMAT) {
            return refuse(format_args!("expected format {MEDIUM_FORMAT}"));
        }
        let told = |v: Option<&Value>| number(v, f64::MIN, f64::MAX).unwrap_or(f64::NAN);
        let of = |key: &str| told(source.get(key));
        let or = |key: &str, other: f64| match source.get(key) {
            None => other,
            given => told(given),
        };
        let cells = |key: &str| {
            let whole = source.get(key).and_then(|v| v.whole(1, 1024));
            whole.unwrap_or(0) as usize
        };
        let three = |given: Option<&Value>| match given.and_then(Value::list) {
            Some([x, y, z]) => [x, y, z].map(|v| told(Some(v))),
            _ => [f64::NAN; 3],
        };
        let mut spec = Spec {
            nx: cells("nx"),
            ny: cells("ny"),
            dx: of("dx"),
            dy: of("dy"),
            footprint: None,
            thickness: of("thickness"),
            layers: cells("layers"),
            porosity: of("porosity"),
            permeability: match source.get("permeability") {
                Some(Value::Number(all)) => [*all; 3],
                other => three(other),
            },
            closure: Closure::Gardner { suction: 1. },
            drying: None,
            viscosity: of("viscosity"),
            density: or("density", 1000.),
            compressibility: or("compressibility", 4.6e-10),
            gravity: if source.get("gravity").is_some() {
                three(source.get("gravity"))
            } else {
                [0.; 3]
            },
            saturation: match source.get("saturation") {
                None => Saturation::All(0.),
                Some(Value::List(each)) => {
                    Saturation::Each(each.iter().map(|v| told(Some(v))).collect())
                }
                all => Saturation::All(told(all)),
            },
            drained: source.get("drained") == Some(&Value::Bool(true)),
            tolerance: or("tolerance", 0.01),
        };
        spec.check_numbers()?;
        let flag = source.get("drained");
        need(
            flag.is_none_or(|flag| matches!(flag, Value::Bool(_))) && spec.check_tolerance(),
            "drained or tolerance",
        )?;
        if let Some(footprint) = source.get("footprint") {
            let Some(shape) = Shape::read(footprint) else {
                return need(false, "footprint").map(|()| spec);
            };
            spec.footprint = Some(shape);
            spec.outline()?;
        }
        let closure = |key: &str| {
            Closure::read(source.get(key)).map_err(|what| fail(format_args!("invalid {what}")))
        };
        spec.closure = closure("closure")?;
        if source.get("drying").is_some() {
            spec.drying = Some(closure("drying")?);
        }
        Ok(spec)
    }
    fn check_tolerance(&self) -> bool {
        finite(self.tolerance, 1e-6, 0.5)
    }
    fn check_numbers(&self) -> Result<(), Error> {
        let sizes = 1..=1024;
        need(
            [self.nx, self.ny, self.layers]
                .iter()
                .all(|n| sizes.contains(n))
                && self.layers <= 256,
            "grid",
        )?;
        need(
            finite(self.dx, 1e-6, 1e4)
                && finite(self.dy, 1e-6, 1e4)
                && finite(self.thickness, 1e-6, 1e3),
            "size",
        )?;
        need(
            finite(self.porosity, 1e-4, 1.)
                && finite(self.viscosity, 1e-6, 1e3)
                && finite(self.density, 0., 3e4)
                && finite(self.compressibility, 1e-14, 1e-6),
            "porosity or liquid",
        )?;
        need(
            self.permeability.iter().all(|&v| finite(v, 0., 1e-6)),
            "permeability: m², one value or one along each of x, y and z",
        )?;
        need(
            self.gravity.iter().all(|&v| finite(v, -1e3, 1e3)),
            "gravity",
        )
    }
    fn outline(&self) -> Result<Vec<Point>, Error> {
        let (length, width) = (self.nx as f64 * self.dx, self.ny as f64 * self.dy);
        match &self.footprint {
            None => Ok(vec![[0., 0.], [length, 0.], [length, width], [0., width]]),
            Some(shape) => {
                let outline = shape.outline("footprint", length, width);
                outline.map_err(|what| fail(format_args!("invalid {what}")))
            }
        }
    }
}

/// Which way a face of a body looks.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Facing {
    Top,
    Bottom,
    Rim,
}
pub const FACINGS: [Facing; 3] = [Facing::Top, Facing::Bottom, Facing::Rim];
impl Facing {
    pub fn name(self) -> &'static str {
        ["top", "bottom", "rim"][self as usize]
    }
}
/// One face that looks out.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Face {
    /// The cell of the grid that it is of, and the layer.
    pub column: usize,
    pub layer: usize,
    pub area: f64,
    /// Of a rim: the way out, its middle, and the cell beyond it.
    pub out: Point,
    pub at: Point,
    pub over: Option<usize>,
}
/// One number for each face of a side, the same for all of them, or none. What is no number is not told.
#[derive(Clone, Debug, Default, PartialEq)]
pub enum Each {
    #[default]
    None,
    All(f64),
    List(Vec<f64>),
}
impl Each {
    fn at(&self, i: usize) -> f64 {
        match self {
            Each::None => f64::NAN,
            Each::All(v) => *v,
            Each::List(list) => list[i],
        }
    }
    fn is_told(&self) -> bool {
        !matches!(self, Each::None)
    }
}
/// What one side is under: liquid at a `pressure`, in Pa, against a `share` of each face; or `given`, in m³, instead. What
/// is not wet is `open`, and lets out what stands above the pressure of the room, or it is shut; and the air takes `drying`,
/// in m/s, from it.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Under {
    pub pressure: Each,
    pub share: Each,
    pub open: Option<bool>,
    pub drying: Each,
    pub given: Each,
}
/// What each side is under: top, bottom and rim.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Conditions(pub [Option<Under>; 3]);
impl Conditions {
    pub fn of(side: Facing, under: Under) -> Conditions {
        let mut all = Conditions::default();
        all.0[side as usize] = Some(under);
        all
    }
}

/// What a body is between two steps.
#[derive(Clone, Debug, PartialEq)]
pub struct State {
    pub amount: Vec<f64>,
    pub place: Vec<f64>,
    pub under: Vec<f64>,
    pub tick: u32,
    pub time: f64,
    pub pace: f64,
    pub initial: f64,
    /// m³ through the top, the bottom and the rim.
    pub received: [f64; 3],
    pub dried: f64,
}
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Ledger {
    pub held: f64,
    pub received: f64,
    pub dried: f64,
    pub capacity: f64,
    pub residual: f64,
}
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Receipt {
    pub tick: u32,
    pub time: f64,
    pub steps: usize,
    pub came: [f64; 3],
    pub air: f64,
    pub ledger: Ledger,
}
/// What would come in through each face, side by side, and what the air would take.
#[derive(Clone, Debug)]
pub struct Proposal {
    pub seconds: f64,
    pub steps: usize,
    pub taken: [Vec<f64>; 3],
    pub dried: [Vec<f64>; 3],
    start: u32,
    amount: Vec<f64>,
    place: Vec<f64>,
    under: Vec<f64>,
    pace: f64,
}

/// All that does not change.
struct Plan {
    nz: usize,
    n: usize,
    columns: usize,
    faces: usize,
    dz: f64,
    /// Which cell of the grid each column stands on, and how many m² it has.
    at: Vec<usize>,
    ground: Vec<f64>,
    pore: Vec<f64>,
    /// West, east, south, north.
    beside: [Vec<Option<usize>>; 4],
    through: [Vec<f64>; 4],
    falls: [Vec<f64>; 4],
    upward: Vec<f64>,
    fall_z: f64,
    outer: Vec<Face>,
    face_cell: Vec<usize>,
    face_through: Vec<f64>,
    face_fall: Vec<f64>,
    first: [usize; 3],
    count: [usize; 3],
    table: Table,
    closure: Closure,
    drying: Option<Closure>,
    weighs: bool,
    compressibility: f64,
    tolerance: f64,
    capacity: f64,
    /// What the fastest passage carries in a second.
    fastest: f64,
}
/// By how much more tightly a cell holds than it draws in, and how that changes.
#[derive(Clone, Copy, Default)]
struct Grip {
    tighter: f64,
    tightens: f64,
}
/// What goes for a passage of one, and how it changes with either side.
#[derive(Clone, Copy)]
struct Goes {
    gone: f64,
    by_i: f64,
    by_j: f64,
}
/// What each cell is like, faces after cells.
struct Look {
    f: Vec<f64>,
    p: Vec<f64>,
    c: Vec<f64>,
    l: Vec<f64>,
    df: Vec<f64>,
    dc: Vec<f64>,
    dl: Vec<f64>,
    a: Vec<f64>,
    da: Vec<f64>,
    s: Vec<f64>,
}
/// The matrix of one stage, a row for each cell; and what goes through each face.
struct Matrix {
    own: Vec<f64>,
    below: Vec<f64>,
    above: Vec<f64>,
    sides: [Vec<f64>; 4],
    pivot: Vec<f64>,
    rate: Vec<f64>,
    passed: Vec<f64>,
    dried: Vec<f64>,
}
#[derive(Clone, Copy, PartialEq)]
enum Kind {
    Sealed,
    Wet,
    Given,
}
struct Faces {
    kind: Vec<Kind>,
    value: Vec<f64>,
    wetted: Vec<f64>,
    open: Vec<bool>,
    air: Vec<f64>,
}
/// Where each cell is on its curve: s, and how far below the pressure at which it fills it is. Since the step began at
/// `from`, it empties below that, once the pressure has gone down by `slack`; it fills above; between, it holds.
struct Way {
    s: Vec<f64>,
    low: Vec<f64>,
    from: Vec<f64>,
    slack: Vec<f64>,
}

impl Plan {
    fn grip(&self, s: f64) -> Grip {
        let table = &self.table;
        if s <= 0. {
            return Grip {
                tighter: -DRY,
                tightens: 0.,
            };
        }
        if s >= table.end {
            return Grip {
                tighter: most(0., table.g[KNOTS]),
                tightens: 0.,
            };
        }
        let place = s / table.step;
        let i = (KNOTS - 1).min(place.floor() as usize);
        if i >= table.low {
            let (a, b) = (table.g[i], table.g[i + 1]);
            return Grip {
                tightens: (b - a) / table.step,
                tighter: most(0., a + (place - i as f64) * (b - a)),
            };
        }
        let drying = self.drying.as_ref().expect("one that holds");
        let of = |s: f64| {
            let share = self.share_at(s);
            if share > 0. {
                let more =
                    drying.suction(share, 1. - share) - self.closure.suction(share, 1. - share);
                least(-DRY, most(0., more))
            } else {
                -DRY
            }
        };
        Grip {
            tighter: of(s),
            tightens: (of(s * (1. + 1e-6)) - of(s * (1. - 1e-6))) / (2e-6 * s),
        }
    }
    fn share_at(&self, s: f64) -> f64 {
        let table = &self.table;
        let place = s / table.step;
        let i = (KNOTS - 1).min(place.floor() as usize);
        let t = place - i as f64;
        let (a, b) = (table.s[i], table.s[i + 1]);
        let (p, q) = (
            table.slope_s[i] * table.step,
            table.slope_s[i + 1] * table.step,
        );
        most(
            0.,
            a + t * (p + t * (3. * (b - a) - 2. * p - q + t * (2. * (a - b) + p + q))),
        )
    }
    fn held(&self, values: &[f64]) -> f64 {
        let mut sum = 0.;
        for (pore, v) in self.pore.iter().zip(values) {
            sum += pore * v;
        }
        sum
    }
}
impl Look {
    fn new(long: usize) -> Look {
        let each = || vec![0.; long];
        Look {
            f: each(),
            p: each(),
            c: each(),
            l: each(),
            df: each(),
            dc: each(),
            dl: each(),
            a: each(),
            da: each(),
            s: each(),
        }
    }
    /// What the cell `c` is like at `s`; `moves`: and how that changes with it.
    fn look(&mut self, plan: &Plan, c: usize, s: f64, moves: bool, way: f64) {
        let table = &plan.table;
        let (end, unit, full, entry, step) =
            (table.end, table.unit, table.full, table.entry, table.step);
        // Just full, it is at a corner: which side counts depends on the way it has to go.
        if s > end || (s == end && way >= 0.) {
            let over = (s - end) * unit;
            self.s[c] = 1.;
            self.a[c] = 1. + plan.compressibility * over;
            self.da[c] = if moves {
                plan.compressibility * unit
            } else {
                0.
            };
            self.f[c] = full + over;
            self.df[c] = if moves { unit } else { 0. };
            self.c[c] = 1.;
            self.dc[c] = 0.;
            self.p[c] = over - entry;
            return;
        }
        let place = s / step;
        let i = (KNOTS - 1).min(place.floor() as usize);
        let t = place - i as f64;
        let cubic = |value: &[f64], slope: &[f64]| {
            let (a, b) = (value[i], value[i + 1]);
            let (p, q) = (slope[i] * step, slope[i + 1] * step);
            (a, p, 3. * (b - a) - 2. * p - q, 2. * (a - b) + p + q)
        };
        let (a, p, u, v) = cubic(&table.s, &table.slope_s);
        let share = most(0., a + t * (p + t * (u + t * v)));
        self.s[c] = share;
        self.a[c] = share;
        self.da[c] = if moves {
            (p + t * (2. * u + 3. * t * v)) / step
        } else {
            0.
        };
        let (a, p, u, v) = cubic(&table.t, &table.slope_t);
        self.f[c] = most(0., a + t * (p + t * (u + t * v)));
        self.df[c] = if moves {
            (p + t * (2. * u + 3. * t * v)) / step
        } else {
            0.
        };
        self.c[c] = table.k[i] + t * (table.k[i + 1] - table.k[i]);
        self.dc[c] = if moves {
            (table.k[i + 1] - table.k[i]) / step
        } else {
            0.
        };
        if !plan.weighs {
            return;
        }
        self.p[c] = if i >= table.low {
            let (a, p, u, v) = cubic(&table.x, &table.slope_x);
            -(a + t * (p + t * (u + t * v)))
        } else if share > 0. {
            most(DRY, -plan.closure.suction(share, 1. - share))
        } else {
            DRY
        };
    }
    /// What goes from i to j for a passage of one, `fall` being the pressure gained on the way.
    fn pass(&self, plan: &Plan, i: usize, j: usize, fall: f64) -> Goes {
        let drive = self.f[i] - self.f[j];
        if !plan.weighs {
            return Goes {
                gone: drive,
                by_i: self.df[i],
                by_j: -self.df[j],
            };
        }
        let apart = self.p[i] - self.p[j];
        // The mean of k between the two, over the pressure: what is at rest under its weight stays so.
        let (m, mi, mj) = if apart.abs() > 1e-7 * (self.p[i].abs() + self.p[j].abs()) {
            let m = drive / apart;
            (
                m,
                if self.c[i] > 0. {
                    self.df[i] * (1. - m / self.c[i]) / apart
                } else {
                    0.
                },
                if self.c[j] > 0. {
                    -self.df[j] * (1. - m / self.c[j]) / apart
                } else {
                    0.
                },
            )
        } else {
            (
                (self.c[i] + self.c[j]) / 2.,
                self.dc[i] / 2.,
                self.dc[j] / 2.,
            )
        };
        let held = self.l[i] - self.l[j];
        let up = if fall > 0. { i } else { j };
        let mut goes = Goes {
            gone: m * held,
            by_i: mi * held + m * self.dl[i],
            by_j: mj * held - m * self.dl[j],
        };
        if (fall * (m - self.c[up])).abs() > drive.abs() {
            // Where a cell is higher than the material can hold a column of liquid, what is above sinks by its own k alone.
            goes.gone += self.c[up] * fall;
            if up == i {
                goes.by_i += self.dc[i] * fall;
            } else {
                goes.by_j += self.dc[j] * fall;
            }
        } else {
            goes.gone += drive + m * fall;
            goes.by_i += self.df[i] + mi * fall;
            goes.by_j += mj * fall - self.df[j];
        }
        goes
    }
    fn settle(&mut self, plan: &Plan, way: &Way, missed: Option<&[f64]>) {
        for c in 0..plan.n {
            let goes = missed.map_or(0., |missed| missed[c]);
            let (s, from, slack, low) = (way.s[c], way.from[c], way.slack[c], way.low[c]);
            if plan.drying.is_none() || slack == 0. || s > from {
                self.look(plan, c, s, true, goes);
                self.l[c] = 0.;
                self.dl[c] = 0.;
                continue;
            }
            if s < from {
                self.look(plan, c, s, true, goes);
                let grip = plan.grip(s);
                self.l[c] = -grip.tighter;
                self.dl[c] = -grip.tightens;
                continue;
            }
            let empties = low == -slack && goes < 0.;
            let fills = low == 0. && goes > 0.;
            self.look(plan, c, s, empties || fills, goes);
            self.l[c] = low;
            self.dl[c] = if fills { 0. } else { plan.table.unit };
            if empties {
                self.dl[c] = -plan.grip(s).tightens;
            }
        }
    }
}
impl Matrix {
    fn new(n: usize, faces: usize) -> Matrix {
        let each = || vec![0.; n];
        Matrix {
            own: each(),
            below: each(),
            above: each(),
            sides: std::array::from_fn(|_| each()),
            pivot: each(),
            rate: each(),
            passed: vec![0.; faces],
            dried: vec![0.; faces],
        }
    }
    /// How fast each cell fills, in its pores a second, and with `h` the matrix of 1 − h ∂/∂s.
    fn flows(&mut self, plan: &Plan, look: &Look, faces: &Faces, h: f64) {
        let &Plan { nz, n, columns, .. } = plan;
        self.rate.fill(0.);
        self.own.copy_from_slice(&look.da[..n]);
        self.below.fill(0.);
        self.above.fill(0.);
        for side in &mut self.sides {
            side.fill(0.);
        }
        for m in 0..columns {
            let base = m * nz;
            let (t, w) = (plan.upward[m], 1. / plan.pore[base]);
            let g = h * w;
            for a in base..base + nz - 1 {
                let b = a + 1;
                let goes = look.pass(plan, a, b, plan.fall_z);
                let (q, qa, qb) = (t * goes.gone, t * goes.by_i, t * goes.by_j);
                self.rate[a] -= q * w;
                self.rate[b] += q * w;
                self.own[a] += g * qa;
                self.above[a] += g * qb;
                self.own[b] -= g * qb;
                self.below[b] -= g * qa;
            }
            for side in [1, 3] {
                let Some(near) = plan.beside[side][m] else {
                    continue;
                };
                let (t, fall) = (plan.through[side][m], plan.falls[side][m]);
                let v = 1. / plan.pore[near * nz];
                for k in 0..nz {
                    let (a, b) = (base + k, near * nz + k);
                    let goes = look.pass(plan, a, b, fall);
                    let (q, qa, qb) = (t * goes.gone, t * goes.by_i, t * goes.by_j);
                    self.rate[a] -= q * w;
                    self.rate[b] += q * v;
                    self.own[a] += g * qa;
                    self.sides[side][a] += g * qb;
                    self.own[b] -= h * v * qb;
                    self.sides[side - 1][b] -= h * v * qa;
                }
            }
        }
        let room = n + plan.faces;
        for f in 0..plan.faces {
            let c = plan.face_cell[f];
            let wet = if faces.kind[f] == Kind::Wet {
                faces.wetted[f]
            } else {
                0.
            };
            let (through, fall) = (plan.face_through[f], plan.face_fall[f]);
            let (mut q, mut qc, mut lost) = (0., 0., 0.);
            if faces.kind[f] == Kind::Given {
                q = faces.value[f];
            }
            if wet > 0. {
                let goes = look.pass(plan, n + f, c, fall);
                q = through * wet * goes.gone;
                qc = through * wet * goes.by_j;
            }
            if faces.open[f] && wet < 1. {
                // What is open lets out what stands above the pressure of the room, and nothing in.
                let goes = look.pass(plan, room + f, c, fall);
                let t = through * (1. - wet);
                if goes.gone < 0. {
                    q += t * goes.gone;
                    qc += t * goes.by_j;
                }
            }
            if faces.air[f] > 0. && wet < 1. {
                // The air takes what it can, or what the material still brings to a face that is dry.
                let (t, top) = (through * (1. - wet), faces.air[f] * (1. - wet));
                lost = t * look.f[c];
                if lost > top {
                    lost = top;
                } else {
                    qc -= t * look.df[c];
                }
            }
            self.passed[f] = q;
            self.dried[f] = lost;
            self.rate[c] += (q - lost) / plan.pore[c];
            self.own[c] -= h / plan.pore[c] * qc;
        }
    }
    fn times(&self, plan: &Plan, x: &[f64], out: &mut [f64]) {
        let nz = plan.nz;
        for m in 0..plan.columns {
            let base = m * nz;
            for k in 0..nz {
                let c = base + k;
                let mut sum = self.own[c] * x[c];
                if k > 0 {
                    sum += self.below[c] * x[c - 1];
                }
                if k + 1 < nz {
                    sum += self.above[c] * x[c + 1];
                }
                out[c] = sum;
            }
            for (row, beside) in self.sides.iter().zip(&plan.beside) {
                if let Some(near) = beside[m] {
                    for k in 0..nz {
                        out[base + k] += row[base + k] * x[near * nz + k];
                    }
                }
            }
        }
    }
    /// An incomplete elimination: exact for a column on its own.
    fn eliminate(&mut self, plan: &Plan) {
        let nz = plan.nz;
        for m in 0..plan.columns {
            let base = m * nz;
            let (west, south) = (plan.beside[0][m], plan.beside[2][m]);
            for k in 0..nz {
                let c = base + k;
                let mut p = self.own[c];
                if k > 0 {
                    p -= self.below[c] * self.above[c - 1] * self.pivot[c - 1];
                }
                if let Some(west) = west {
                    let a = west * nz + k;
                    p -= self.sides[0][c] * self.sides[1][a] * self.pivot[a];
                }
                if let Some(south) = south {
                    let a = south * nz + k;
                    p -= self.sides[2][c] * self.sides[3][a] * self.pivot[a];
                }
                self.pivot[c] = 1.
                    / if p > 1e-12 * self.own[c] {
                        p
                    } else if self.own[c] > 0. {
                        1e-12 * self.own[c]
                    } else {
                        1.
                    };
            }
        }
    }
    fn sweep(&self, plan: &Plan, r: &[f64], x: &mut [f64]) {
        let nz = plan.nz;
        for m in 0..plan.columns {
            let base = m * nz;
            let (west, south) = (plan.beside[0][m], plan.beside[2][m]);
            for k in 0..nz {
                let c = base + k;
                let mut v = r[c];
                if k > 0 {
                    v -= self.below[c] * x[c - 1];
                }
                if let Some(west) = west {
                    v -= self.sides[0][c] * x[west * nz + k];
                }
                if let Some(south) = south {
                    v -= self.sides[2][c] * x[south * nz + k];
                }
                x[c] = v * self.pivot[c];
            }
        }
        for m in (0..plan.columns).rev() {
            let base = m * nz;
            let (east, north) = (plan.beside[1][m], plan.beside[3][m]);
            for k in (0..nz).rev() {
                let c = base + k;
                let mut v = 0.;
                if k + 1 < nz {
                    v += self.above[c] * x[c + 1];
                }
                if let Some(east) = east {
                    v += self.sides[1][c] * x[east * nz + k];
                }
                if let Some(north) = north {
                    v += self.sides[3][c] * x[north * nz + k];
                }
                x[c] -= v * self.pivot[c];
            }
        }
    }
    /// By van der Vorst's method. `r` is used up.
    fn solve(
        &mut self,
        plan: &Plan,
        r: &mut [f64],
        d: &mut [f64],
        enough: f64,
        [q, p, v, s, w, y, z]: &mut [Vec<f64>; 7],
    ) -> bool {
        let n = plan.n;
        self.eliminate(plan);
        d.fill(0.);
        q.copy_from_slice(r);
        p.fill(0.);
        v.fill(0.);
        let (mut rho, mut alpha, mut omega) = (1., 1., 1.);
        for _ in 0..SWEEPS {
            let next = dot(q, r);
            if next == 0. {
                return greatest(r) <= enough;
            }
            let beta = next / rho * (alpha / omega);
            rho = next;
            for c in 0..n {
                p[c] = r[c] + beta * (p[c] - omega * v[c]);
            }
            self.sweep(plan, p, y);
            self.times(plan, y, v);
            let under = dot(q, v);
            if under == 0. {
                return false;
            }
            alpha = rho / under;
            for c in 0..n {
                s[c] = r[c] - alpha * v[c];
                d[c] += alpha * y[c];
            }
            if greatest(s) <= enough {
                return true;
            }
            self.sweep(plan, s, z);
            self.times(plan, z, w);
            let long = dot(w, w);
            if long == 0. {
                return true;
            }
            omega = dot(w, s) / long;
            for c in 0..n {
                d[c] += omega * z[c];
                r[c] = s[c] - omega * w[c];
            }
            if greatest(r) <= enough {
                return true;
            }
            if omega == 0. || !omega.is_finite() {
                return false;
            }
        }
        false
    }
}
fn dot(a: &[f64], b: &[f64]) -> f64 {
    let mut sum = 0.;
    for (a, b) in a.iter().zip(b) {
        sum += a * b;
    }
    sum
}
fn greatest(a: &[f64]) -> f64 {
    a.iter().fold(0., |top, v| most(top, v.abs()))
}
impl Way {
    /// Whether some cell is at a corner of its curve, and has to go the way that was not looked at.
    fn turns(&self, plan: &Plan, missed: &[f64]) -> bool {
        missed.iter().enumerate().any(|(c, &missed)| {
            if missed == 0. {
                return false;
            }
            if self.s[c] == plan.table.end && missed < 0. {
                return true;
            }
            plan.drying.is_some()
                && self.slack[c] > 0.
                && self.s[c] == self.from[c]
                && ((self.low[c] == -self.slack[c] && missed < 0.)
                    || (self.low[c] == 0. && missed > 0.))
        })
    }
    /// Along the curve by `d`, no further than its next corner.
    fn go(&mut self, plan: &Plan, c: usize, d: f64) {
        let (was, end) = (self.s[c], plan.table.end);
        let (from, slack) = (self.from[c], self.slack[c]);
        let holds = plan.drying.is_some() && slack > 0.;
        if holds
            && was == from
            && !(self.low[c] == -slack && d < 0.)
            && !(self.low[c] == 0. && d > 0.)
        {
            self.low[c] = most(-slack, least(0., self.low[c] + d * plan.table.unit));
            return;
        }
        let mut to = most(0., was + d);
        if (was < end && to > end) || (was > end && to < end) {
            to = end;
        }
        if holds {
            if was < from && to >= from {
                to = from;
                self.low[c] = -slack;
            }
            if was > from && to <= from {
                to = from;
                self.low[c] = 0.;
            }
        }
        self.s[c] = to;
    }
    fn remember(&mut self, plan: &Plan) {
        for c in 0..self.s.len() {
            self.from[c] = self.s[c];
            if plan.drying.is_some() {
                let tighter = if self.s[c] > 0. {
                    plan.grip(self.s[c]).tighter
                } else {
                    0.
                };
                self.slack[c] = tighter;
                self.low[c] = if tighter == 0. {
                    0.
                } else {
                    most(-tighter, self.low[c])
                };
            }
        }
    }
}

pub struct Medium {
    spec: Spec,
    signature: String,
    plan: Plan,
    look: Look,
    matrix: Matrix,
    faces: Faces,
    vectors: [Vec<f64>; 7],
    missed: Vec<f64>,
    change: Vec<f64>,
    /// How many times what the fastest passage carries the pressures there are now make of it.
    loud: f64,
    state: State,
}
impl Medium {
    /// # Errors
    ///
    /// When a number of the document is out of its bounds, or the body is nowhere.
    pub fn new(spec: Spec) -> Result<Medium, Error> {
        spec.check_numbers()?;
        need(spec.check_tolerance(), "drained or tolerance")?;
        let outline = spec.outline()?;
        for closure in [Some(&spec.closure), spec.drying.as_ref()]
            .into_iter()
            .flatten()
        {
            let good = closure.check();
            good.map_err(|what| fail(format_args!("invalid {what}")))?;
        }
        let signature = digest(
            &Value::List(vec![
                count(spec.nx),
                count(spec.ny),
                Value::Number(spec.dx),
                Value::Number(spec.dy),
                spec.footprint.as_ref().map_or(Value::Null, Shape::value),
                Value::Number(spec.thickness),
                count(spec.layers),
                Value::Number(spec.porosity),
                Value::Number(spec.viscosity),
                Value::Number(spec.density),
                Value::Number(spec.compressibility),
                list(spec.gravity),
                Value::Number(spec.tolerance),
                list(spec.permeability),
                spec.closure.value(),
                spec.drying.map_or(Value::Null, |drying| drying.value()),
            ])
            .json(false),
        );
        let plan = Plan::new(&spec, &outline)?;
        let (n, faces) = (plan.n, plan.faces);
        let mut state = State {
            amount: Vec::with_capacity(n),
            place: Vec::with_capacity(n),
            under: vec![0.; n],
            tick: 0,
            time: 0.,
            pace: 0.,
            initial: 0.,
            received: [0.; 3],
            dried: 0.,
        };
        if let Saturation::Each(each) = &spec.saturation {
            need(each.len() == n, "saturation")?;
        }
        for c in 0..n {
            let share = match &spec.saturation {
                Saturation::All(share) => *share,
                Saturation::Each(each) => each[c],
            };
            need(finite(share, 0., 1.), "saturation")?;
            let place = plan.table.where_holds(share);
            state.amount.push(share);
            state.place.push(place);
            if plan.drying.is_some() && spec.drained && share > 0. {
                state.under[c] = -plan.grip(place).tighter;
            }
        }
        state.initial = plan.held(&state.amount);
        let each = || vec![0.; n];
        Ok(Medium {
            signature,
            look: Look::new(n + 2 * faces),
            matrix: Matrix::new(n, faces),
            faces: Faces {
                kind: vec![Kind::Sealed; faces],
                value: vec![0.; faces],
                wetted: vec![0.; faces],
                open: vec![false; faces],
                air: vec![0.; faces],
            },
            vectors: std::array::from_fn(|_| each()),
            missed: each(),
            change: each(),
            loud: 1.,
            state,
            plan,
            spec,
        })
    }
    pub fn spec(&self) -> &Spec {
        &self.spec
    }
    pub fn signature(&self) -> &str {
        &self.signature
    }
    pub fn columns(&self) -> usize {
        self.plan.columns
    }
    pub fn dz(&self) -> f64 {
        self.plan.dz
    }
    pub fn state(&self) -> &State {
        &self.state
    }
    /// Puts back a state that this body, or its like, has been in.
    pub fn set(&mut self, state: &State) {
        self.state.clone_from(state);
    }
    /// The cells of the grid that it covers, in the order of its columns, and the m² that each has.
    pub fn ground(&self) -> (&[usize], &[f64]) {
        (&self.plan.at, &self.plan.ground)
    }
    /// The faces of one side, in the order of what a proposal has.
    pub fn faces(&self, side: Facing) -> &[Face] {
        let from = self.plan.first[side as usize];
        &self.plan.outer[from..from + self.plan.count[side as usize]]
    }
    /// The liquid against a face at pressure p, as a cell: on the same curve as the one behind it.
    fn facing(&mut self, i: usize, c: usize, p: f64) {
        let (plan, look) = (&self.plan, &mut self.look);
        let (entry, full) = (plan.table.entry, plan.table.full);
        if p >= -entry {
            look.f[i] = full + p + entry;
            look.c[i] = 1.;
            look.p[i] = p;
            look.l[i] = 0.;
            return;
        }
        let mut share = plan.closure.holds(-p);
        let mut low = 0.;
        if let Some(drying) = &plan.drying {
            let has = least(1., self.state.amount[c]);
            if share < has {
                let lets = drying.holds(-p);
                share = if lets < has { lets } else { has };
                low = p + plan.closure.suction(share, 1. - share);
            }
        }
        look.look(plan, i, plan.table.where_holds(share), false, 0.);
        look.p[i] = if share > 0. {
            most(DRY, -plan.closure.suction(share, 1. - share))
        } else {
            DRY
        };
        look.l[i] = low;
    }
    fn condition(&mut self, conditions: &Conditions, seconds: f64) -> Result<(), Error> {
        let faces = &mut self.faces;
        faces.kind.fill(Kind::Sealed);
        faces.value.fill(0.);
        faces.wetted.fill(0.);
        faces.open.fill(false);
        faces.air.fill(0.);
        let n = self.plan.n;
        let room = n + self.plan.faces;
        for side in FACINGS {
            let Some(what) = &conditions.0[side as usize] else {
                continue;
            };
            let (name, many) = (side.name(), self.plan.count[side as usize]);
            for (field, each) in [
                ("pressure", &what.pressure),
                ("share", &what.share),
                ("drying", &what.drying),
                ("given", &what.given),
            ] {
                if let Each::List(list) = each {
                    need(
                        list.len() == many,
                        format_args!("{name}.{field}: one for each face"),
                    )?;
                }
            }
            let read = |each: &Each, i: usize, field: &str, low: f64, high: f64| {
                let x = each.at(i);
                need(
                    x.is_nan() || finite(x, low, high),
                    format_args!("{name}.{field}"),
                )?;
                Ok(x)
            };
            for i in 0..many {
                let f = self.plan.first[side as usize] + i;
                let c = self.plan.face_cell[f];
                let p = read(&what.pressure, i, "pressure", -1e9, 1e9)?;
                let v = read(&what.given, i, "given", -1e6, 1e6)?;
                let e = read(&what.drying, i, "drying", 0., 1.)?;
                need(
                    p.is_nan() || v.is_nan(),
                    format_args!("{name}: what is given, or what it is under"),
                )?;
                if !v.is_nan() {
                    self.faces.kind[f] = Kind::Given;
                    self.faces.value[f] = v / seconds;
                } else if !p.is_nan() {
                    let part = read(&what.share, i, "share", 0., 1.)?;
                    self.faces.kind[f] = Kind::Wet;
                    self.faces.wetted[f] = if part.is_nan() { 1. } else { part };
                    self.facing(n + f, c, p);
                }
                if what.open == Some(true) && self.faces.kind[f] != Kind::Given {
                    self.faces.open[f] = true;
                    self.facing(room + f, c, 0.);
                }
                if e > 0. {
                    self.faces.air[f] = e * self.plan.outer[f].area;
                }
            }
        }
        Ok(())
    }
    /// `A(s) = base + h rate(s)`. Leaves the rate.
    fn stage(&mut self, way: &mut Way, base: &[f64], h: f64, was: &[f64]) -> bool {
        let n = self.plan.n;
        let mut before = f64::INFINITY;
        self.look.settle(&self.plan, way, None);
        for turn in 0..NEWTON {
            self.matrix.flows(&self.plan, &self.look, &self.faces, h);
            let (mut wrong, mut moved) = (0., 0.);
            self.loud = 1.;
            let unit = self.plan.table.unit;
            for &f in &self.look.f {
                if f > self.loud * unit {
                    self.loud = f / unit;
                }
            }
            for c in 0..n {
                let a = self.look.a[c];
                self.missed[c] = base[c] + h * self.matrix.rate[c] - a;
                wrong = most(wrong, self.missed[c].abs());
                moved = most(moved, (a - was[c]).abs());
            }
            if !wrong.is_finite() {
                return false;
            }
            if wrong <= least(1e-6, 1e-3 * moved)
                || wrong <= 4e-16 * (4. + h * self.plan.fastest * self.loud)
            {
                return true;
            }
            if turn > 8 && wrong > before * 0.95 {
                return false;
            }
            before = wrong;
            if way.turns(&self.plan, &self.missed) {
                self.look.settle(&self.plan, way, Some(&self.missed));
                self.matrix.flows(&self.plan, &self.look, &self.faces, h);
            }
            let found = self.matrix.solve(
                &self.plan,
                &mut self.missed,
                &mut self.change,
                0.01 * wrong,
                &mut self.vectors,
            );
            if !found && turn > 1 {
                return false;
            }
            for c in 0..n {
                way.go(&self.plan, c, self.change[c]);
            }
            self.look.settle(&self.plan, way, None);
        }
        false
    }
    /// What would come in through each face over `seconds` under what it is under. Changes nothing.
    ///
    /// # Errors
    ///
    /// When it cannot be.
    pub fn propose(&mut self, seconds: f64, conditions: &Conditions) -> Result<Proposal, Error> {
        if !finite(seconds, 1e-9, 1e8) {
            return refuse("a step lasts 1e-9 to 1e8 s");
        }
        self.condition(conditions, seconds)?;
        let (n, faces, capacity) = (self.plan.n, self.plan.faces, self.plan.capacity);
        // What nobody can take or bring is refused before it is tried.
        let (mut told, mut other) = (0., false);
        for f in 0..faces {
            if self.faces.kind[f] == Kind::Given {
                told += self.faces.value[f] * seconds;
            }
            other |=
                self.faces.kind[f] == Kind::Wet || self.faces.open[f] || self.faces.air[f] > 0.;
        }
        let holds = self.plan.held(&self.state.amount);
        if !other && (holds + told > capacity * (1. + 1e-9) || holds + told < -1e-12 * capacity) {
            return refuse("it has not got that much liquid, or room for it");
        }
        let mut a = self.state.amount.clone();
        let (mut elapsed, mut steps) = (0., 0);
        let mut next = self.state.pace;
        let mut now = Way {
            s: self.state.place.clone(),
            low: self.state.under.clone(),
            from: self.state.place.clone(),
            slack: vec![0.; n],
        };
        let (mut taken, mut gave) = (vec![0.; faces], vec![0.; faces]);
        let mut base = vec![0.; n];
        let tolerance = self.plan.tolerance;
        now.remember(&self.plan);
        while elapsed < seconds {
            steps += 1;
            if steps > MAX_MEDIUM_STEPS {
                return refuse(format_args!(
                    "a step needs more than {MAX_MEDIUM_STEPS} smaller ones"
                ));
            }
            let remaining = seconds - elapsed;
            let dt = if next > 0. {
                least(remaining, next)
            } else {
                remaining
            };
            let kept = (now.s.clone(), now.low.clone());
            let mut good = self.stage(&mut now, &a, GAMMA * dt, &a);
            let (mut gap, mut moved) = (0., 0.);
            let mut b = vec![0.; n];
            let (k1, p1, e1) = (
                self.matrix.rate.clone(),
                self.matrix.passed.clone(),
                self.matrix.dried.clone(),
            );
            if good {
                for c in 0..n {
                    base[c] = a[c] + (1. - GAMMA) * dt * k1[c];
                }
                good = self.stage(&mut now, &base, GAMMA * dt, &a);
            }
            if good {
                let (rate, pore) = (&self.matrix.rate, &self.plan.pore);
                for c in 0..n {
                    b[c] = base[c] + GAMMA * dt * rate[c];
                    gap += pore[c] * GAMMA * dt * (rate[c] - k1[c]).abs();
                    moved += pore[c] * (b[c] - a[c]).abs();
                }
                // Nothing is told better than its last digits.
                moved += capacity * (1e-9 + 1e-15 * dt * self.plan.fastest * self.loud / tolerance);
                if gap > 4. * tolerance * moved && dt > 1e-12 * seconds {
                    good = false;
                }
            }
            if !good {
                (now.s, now.low) = kept;
                next = dt
                    / if gap > 0. {
                        least(10., most(2., gap / (tolerance * moved)))
                    } else {
                        4.
                    };
                if next > 1e-14 * seconds {
                    continue;
                }
                return refuse("no step is short enough");
            }
            for f in 0..faces {
                taken[f] += (1. - GAMMA) * dt * p1[f] + GAMMA * dt * self.matrix.passed[f];
                gave[f] += (1. - GAMMA) * dt * e1[f] + GAMMA * dt * self.matrix.dried[f];
            }
            a = b;
            elapsed = if dt == remaining {
                seconds
            } else {
                elapsed + dt
            };
            if self.plan.drying.is_some() {
                for c in 0..n {
                    if now.s[c] < now.from[c] {
                        now.low[c] = self.look.l[c];
                    } else if now.s[c] > now.from[c] {
                        now.low[c] = 0.;
                    }
                }
            }
            now.remember(&self.plan);
            let factor = if gap > 0. {
                0.8 * tolerance * moved / gap
            } else {
                4.
            };
            let wanted = dt * least(4., most(0.3, factor));
            next = if dt == remaining && next > dt {
                most(wanted, next)
            } else {
                wanted
            };
        }
        let named = |list: &[f64]| {
            FACINGS.map(|side| {
                let from = self.plan.first[side as usize];
                list[from..from + self.plan.count[side as usize]].to_vec()
            })
        };
        let (mut taken, dried) = (named(&taken), named(&gave));
        // To the last digit what was given.
        for (what, taken) in conditions.0.iter().zip(&mut taken) {
            if let Some(what) = what
                && what.given.is_told()
            {
                for (i, taken) in taken.iter_mut().enumerate() {
                    let v = what.given.at(i);
                    if !v.is_nan() {
                        *taken = v;
                    }
                }
            }
        }
        Ok(Proposal {
            seconds,
            steps,
            taken,
            dried,
            start: self.state.tick,
            amount: a,
            place: now.s,
            under: now.low,
            pace: next,
        })
    }
    /// Lets what was proposed be.
    ///
    /// # Errors
    ///
    /// When the body has changed since.
    pub fn commit(&mut self, proposal: Proposal) -> Result<Receipt, Error> {
        if self.state.tick != proposal.start {
            return refuse("this is no longer what is proposed");
        }
        let Proposal {
            seconds,
            steps,
            taken,
            dried,
            ..
        } = proposal;
        let state = &mut self.state;
        state.amount = proposal.amount;
        state.place = proposal.place;
        state.under = proposal.under;
        state.pace = proposal.pace;
        state.tick += 1;
        state.time += seconds;
        let mut came = [0.; 3];
        let mut air = 0.;
        for side in 0..3 {
            let sum = taken[side].iter().fold(0., |sum, v| sum + v);
            came[side] = sum;
            state.received[side] += sum;
            for v in &dried[side] {
                air += v;
            }
        }
        state.dried += air;
        Ok(Receipt {
            tick: state.tick,
            time: state.time,
            steps,
            came,
            air,
            ledger: self.ledger(),
        })
    }
    /// One step of `seconds` under what each side is under.
    ///
    /// # Errors
    ///
    /// When it cannot, and then nothing has changed.
    pub fn advance(&mut self, seconds: f64, conditions: &Conditions) -> Result<Receipt, Error> {
        let proposal = self.propose(seconds, conditions)?;
        self.commit(proposal)
    }
    /// Of each cell, column after column and from the ground up: the share of its pores that is full.
    pub fn saturation(&self) -> Vec<f64> {
        let each = self.state.amount.iter();
        each.map(|&v| least(1., most(0., v))).collect()
    }
    /// Pa over the pressure of the room; −∞ where it is dry.
    pub fn pressure(&mut self) -> Vec<f64> {
        let (plan, look) = (&self.plan, &mut self.look);
        let table = &plan.table;
        (self.state.place.iter().zip(&self.state.under).enumerate())
            .map(|(c, (&s, &under))| {
                if s >= table.end {
                    return (s - table.end) * table.unit - table.entry + under;
                }
                look.look(plan, c, s, false, 0.);
                let share = look.s[c];
                if share > 0. {
                    let own = if plan.weighs {
                        look.p[c]
                    } else {
                        -plan.closure.suction(share, 1. - share)
                    };
                    own + under
                } else {
                    f64::NEG_INFINITY
                }
            })
            .collect()
    }
    pub fn ledger(&self) -> Ledger {
        let State {
            received: [top, bottom, rim],
            dried,
            initial,
            ..
        } = self.state;
        let held = self.plan.held(&self.state.amount);
        Ledger {
            held,
            received: top + bottom + rim,
            dried,
            capacity: self.plan.capacity,
            residual: held - (initial + (top + bottom + rim - dried)),
        }
    }
    /// The checkpoint that the web package writes, for the build that `producer` names.
    pub fn checkpoint(&self, producer: &str) -> Value {
        let state = &self.state;
        let [top, bottom, rim] = state.received;
        object(vec![
            ("format", text(MEDIUM_FORMAT)),
            ("producer", text(producer)),
            ("stateCodec", text(&state_codec(MEDIUM_FORMAT))),
            ("medium", text(&self.signature)),
            ("tick", Value::Number(f64::from(state.tick))),
            ("time", Value::Number(state.time)),
            ("pace", Value::Number(state.pace)),
            ("initial", Value::Number(state.initial)),
            (
                "received",
                object(vec![
                    ("top", Value::Number(top)),
                    ("bottom", Value::Number(bottom)),
                    ("rim", Value::Number(rim)),
                    ("dried", Value::Number(state.dried)),
                ]),
            ),
            ("amount", list(state.amount.iter().copied())),
            ("where", list(state.place.iter().copied())),
            ("under", list(state.under.iter().copied())),
        ])
    }
    /// Reads a checkpoint of this same body, written by the build that `producer` names.
    ///
    /// # Errors
    ///
    /// When it is of another one, or damaged.
    pub fn read_checkpoint(&self, saved: &Value, producer: &str) -> Result<State, Error> {
        let keys = [
            "format",
            "producer",
            "stateCodec",
            "medium",
            "tick",
            "time",
            "pace",
            "initial",
            "received",
            "amount",
            "where",
            "under",
        ];
        only(saved, &keys, "checkpoint", fail)?;
        if !written_by(saved, MEDIUM_FORMAT, producer) {
            return refuse("this checkpoint was written by another build");
        }
        if saved.get("medium").and_then(Value::text) != Some(&self.signature) {
            return refuse("this checkpoint belongs to another body");
        }
        let n = self.plan.n;
        let read = || {
            let received = saved.get("received")?;
            let sides = ["top", "bottom", "rim", "dried"];
            only(received, &sides, "checkpoint.received", fail).ok()?;
            let of = |key: &str| number(received.get(key), -1e12, 1e12);
            Some(State {
                tick: saved.get("tick")?.whole(0, i64::from(u32::MAX))? as u32,
                time: number(saved.get("time"), 0., 1e15)?,
                pace: number(saved.get("pace"), 0., 1e9)?,
                initial: number(saved.get("initial"), 0., 1e12)?,
                received: [of("top")?, of("bottom")?, of("rim")?],
                dried: of("dried")?,
                amount: numbers(saved.get("amount"), n, -1e-9, 2.)?,
                place: numbers(saved.get("where"), n, 0., 1e12)?,
                under: numbers(saved.get("under"), n, DRY, 0.)?,
            })
        };
        read().ok_or_else(|| fail("invalid checkpoint"))
    }
}

impl Plan {
    fn new(spec: &Spec, outline: &[Point]) -> Result<Plan, Error> {
        let &Spec {
            nx,
            ny,
            dx,
            dy,
            thickness,
            layers: nz,
            porosity,
            permeability,
            viscosity,
            density,
            gravity,
            ..
        } = spec;
        let dz = thickness / nz as f64;
        let cut = cover_grid(Grid { nx, ny, dx, dy }, outline);
        let table = tabulate(&spec.closure, spec.drying.as_ref());
        // Columns, the faces between them, and those that look out.
        let mut column = vec![None; nx * ny];
        let mut at = Vec::new();
        for (c, &share) in cut.cover.iter().enumerate() {
            if share > 0. {
                column[c] = Some(at.len());
                at.push(c);
            }
        }
        let columns = at.len();
        let n = columns * nz;
        need(
            columns > 0 && n <= MAX_MEDIUM_CELLS,
            format_args!("body: 1 to {MAX_MEDIUM_CELLS} cells"),
        )?;
        let ground: Vec<f64> = at.iter().map(|&c| cut.cover[c] * dx * dy).collect();
        let mut pore = vec![0.; n];
        let mut beside: [Vec<Option<usize>>; 4] = std::array::from_fn(|_| vec![None; columns]);
        let mut through: [Vec<f64>; 4] = std::array::from_fn(|_| vec![0.; columns]);
        let mut falls = through.clone();
        for m in 0..columns {
            pore[m * nz..(m + 1) * nz].fill(porosity * ground[m] * dz);
            let c = at[m];
            let (i, j) = (c % nx, c / nx);
            // West, east, south, north: from the middle of what is covered of one to that of the other.
            for (side, near, share, wide, way) in [
                (
                    0,
                    (i > 0).then(|| c - 1),
                    cut.side_x[j * (nx + 1) + i],
                    dy,
                    0,
                ),
                (
                    1,
                    (i < nx - 1).then_some(c + 1),
                    cut.side_x[j * (nx + 1) + i + 1],
                    dy,
                    0,
                ),
                (2, (j > 0).then(|| c - nx), cut.side_y[j * nx + i], dx, 1),
                (
                    3,
                    (j < ny - 1).then_some(c + nx),
                    cut.side_y[(j + 1) * nx + i],
                    dx,
                    1,
                ),
            ] {
                let Some(near) = near.filter(|_| share != 0.) else {
                    continue;
                };
                let Some(neighbour) = column[near] else {
                    continue;
                };
                let far = most(
                    (cut.middle[2 * near + way] - cut.middle[2 * c + way]).abs(),
                    0.02 * if way == 0 { dx } else { dy },
                );
                beside[side][m] = Some(neighbour);
                through[side][m] = permeability[way] / viscosity * share * wide * dz / far;
                falls[side][m] = density * gravity[way] * far;
            }
        }
        let upward: Vec<f64> = ground
            .iter()
            .map(|area| permeability[2] / viscosity * area / dz)
            .collect();
        let fall_z = density * gravity[2] * dz;
        let (mut outer, mut face_cell) = (Vec::new(), Vec::new());
        let (mut face_through, mut face_fall) = (Vec::new(), Vec::new());
        for (layer, fall) in [(nz - 1, -fall_z / 2.), (0, fall_z / 2.)] {
            for m in 0..columns {
                outer.push(Face {
                    column: at[m],
                    layer,
                    area: ground[m],
                    out: [0.; 2],
                    at: [0.; 2],
                    over: None,
                });
                face_cell.push(m * nz + layer);
                face_through.push(2. * upward[m]);
                face_fall.push(fall);
            }
        }
        for rim in &cut.rims {
            let (out, far) = (rim.out, rim.far);
            for layer in 0..nz {
                outer.push(Face {
                    column: rim.cell,
                    layer,
                    area: rim.length * dz,
                    out,
                    at: rim.at,
                    over: rim.over,
                });
                face_cell.push(column[rim.cell].expect("a rim of what is covered") * nz + layer);
                face_through.push(
                    (permeability[0] * out[0] * out[0] + permeability[1] * out[1] * out[1])
                        / viscosity
                        * rim.length
                        * dz
                        / far,
                );
                face_fall.push(-density * far * (gravity[0] * out[0] + gravity[1] * out[1]));
            }
        }
        let faces = outer.len();
        // What is carried other than by differences of the integral of k: weight, and what is held on to.
        let weighs = spec.drying.is_some() || (density > 0. && gravity.iter().any(|&v| v != 0.));
        if spec.drying.is_some() {
            for i in 1..=KNOTS {
                need(
                    table.g[i] >= -1e-9 * (1. + table.x[i]),
                    "drying: it lets go more easily than it draws in",
                )?;
            }
        }
        let mut capacity = 0.;
        for v in &pore {
            capacity += v;
        }
        let mut fastest = 0.;
        for f in 0..faces {
            fastest = most(fastest, face_through[f] * table.unit / pore[face_cell[f]]);
        }
        for m in 0..columns {
            fastest = most(fastest, 4. * upward[m] * table.unit / pore[m * nz]);
            for through in &through {
                fastest = most(fastest, 4. * through[m] * table.unit / pore[m * nz]);
            }
        }
        Ok(Plan {
            nz,
            n,
            columns,
            faces,
            dz,
            at,
            ground,
            pore,
            beside,
            through,
            falls,
            upward,
            fall_z,
            outer,
            face_cell,
            face_through,
            face_fall,
            first: [0, columns, 2 * columns],
            count: [columns, columns, faces - 2 * columns],
            table,
            closure: spec.closure,
            drying: spec.drying,
            weighs,
            compressibility: spec.compressibility,
            tolerance: spec.tolerance,
            capacity,
            fastest,
        })
    }
}
