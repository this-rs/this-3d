//! A film of liquid on a tilted plane, to second order in space and in time: it
//! runs down, spreads, meets what is dry at an angle of its own, runs into
//! holes and round islands. The twin of `web/src/film.js`, operation for
//! operation.
//!
//! `P = g cos θ (h + b) − σ ∇²(h + b) − Π(h)`, `q = M(h) (g sin θ x̂ − ∇P)`,
//! `M(h) = (h³/3 + λ h²)/ν`.

use crate::math::{cosine, least, most, sine};
use crate::shapes::{self, Cut, Grid, Point, Rim, Shape, cut_grid, thinning};
use std::f64::consts::{FRAC_1_SQRT_2, FRAC_PI_2};
use std::fmt::Display;
use std::ops::Range;
use this_3d_json::Value;
use this_3d_lattice::read::{
    Error, count, digest, finite, list, number, object, only, state_codec, text, written_by,
};

pub const FILM_FORMAT: &str = "this.film/1";
pub const MAX_FILM_CELLS: usize = 65536;
pub const MAX_FILM_STEPS: usize = 20000;
pub(crate) const GAMMA: f64 = 1. - FRAC_1_SQRT_2;
const NEWTON: usize = 12;
const SWEEPS: usize = 40;

fn fail(message: impl Display) -> Error {
    Error(format!("film: {message}"))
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
/// How steep a line through three is, between the two on its sides.
pub(crate) fn limited(a: f64, b: f64) -> f64 {
    if a * b > 0. {
        let middle = (a + b) / 2.;
        let steepest = 2. * if a.abs() < b.abs() { a } else { b };
        if middle.abs() < steepest.abs() {
            middle
        } else {
            steepest
        }
    } else {
        0.
    }
}

/// Where the film ends: it is at ease anywhere at the thickness of its `precursor`, and one that is thicker ends at `angle`.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Contact {
    /// Radians, up to one.
    pub angle: f64,
    /// Metres.
    pub precursor: f64,
}
#[derive(Clone, Debug, PartialEq)]
pub struct Spec {
    pub nx: usize,
    pub ny: usize,
    /// Metres down the plane and across it.
    pub length: f64,
    pub width: f64,
    pub slope: f64,
    pub gravity: f64,
    /// m²/s.
    pub viscosity: f64,
    /// Surface tension over density, m³/s².
    pub tension: f64,
    pub contact: Option<Contact>,
    /// Metres.
    pub slip: f64,
    /// Metres of ground under each cell.
    pub bed: Option<Vec<f64>>,
    /// m³/s through the uphill edge.
    pub inflow: f64,
    pub outlet: Option<[f64; 2]>,
    pub holes: Vec<Shape>,
    pub islands: Vec<Shape>,
    pub tolerance: f64,
    /// Metres in each cell at first, `i + nx * j`.
    pub thickness: Vec<f64>,
}
impl Spec {
    /// A level plane with nothing on it.
    pub fn new(nx: usize, ny: usize, length: f64, width: f64, viscosity: f64) -> Spec {
        Spec {
            nx,
            ny,
            length,
            width,
            slope: 0.,
            gravity: 9.81,
            viscosity,
            tension: 0.,
            contact: None,
            slip: 0.,
            bed: None,
            inflow: 0.,
            outlet: None,
            holes: Vec::new(),
            islands: Vec::new(),
            tolerance: 1e-3,
            thickness: vec![0.; nx * ny],
        }
    }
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
            "length",
            "width",
            "slope",
            "gravity",
            "viscosity",
            "thickness",
            "tension",
            "contact",
            "slip",
            "bed",
            "inflow",
            "outlet",
            "holes",
            "islands",
            "tolerance",
        ];
        only(source, &keys, "film", fail)?;
        if source.get("format").and_then(Value::text) != Some(FILM_FORMAT) {
            return refuse(format_args!("expected format {FILM_FORMAT}"));
        }
        let told = |v: Option<&Value>| number(v, f64::MIN, f64::MAX).unwrap_or(f64::NAN);
        let or = |key: &str, other: f64| match source.get(key) {
            None => other,
            given => told(given),
        };
        let cells = |key: &str| {
            let whole = source.get(key).and_then(|v| v.whole(1, 1024));
            whole.unwrap_or(0) as usize
        };
        let (nx, ny) = (cells("nx"), cells("ny"));
        need(nx >= 4 && ny >= 1 && nx * ny <= MAX_FILM_CELLS, "grid")?;
        let each = |given: &Value| match given {
            Value::Number(all) => vec![*all; nx * ny],
            Value::List(each) => each.iter().map(|v| told(Some(v))).collect(),
            _ => Vec::new(),
        };
        let mut spec = Spec {
            slope: told(source.get("slope")),
            gravity: or("gravity", 9.81),
            tension: or("tension", 0.),
            slip: or("slip", 0.),
            inflow: or("inflow", 0.),
            tolerance: or("tolerance", 1e-3),
            bed: source.get("bed").map(&each),
            thickness: source
                .get("thickness")
                .map_or_else(|| vec![0.; nx * ny], &each),
            ..Spec::new(
                nx,
                ny,
                told(source.get("length")),
                told(source.get("width")),
                told(source.get("viscosity")),
            )
        };
        spec.check_plane()?;
        if let Some(contact) = source.get("contact") {
            only(contact, &["angle", "precursor"], "contact", fail)?;
            spec.contact = Some(Contact {
                angle: contact.get("angle").map_or(0., |v| told(Some(v))),
                precursor: told(contact.get("precursor")),
            });
        }
        spec.check_wetting()?;
        if let Some(outlet) = source.get("outlet") {
            only(outlet, &["from", "to"], "outlet", fail)?;
            spec.outlet = Some(["from", "to"].map(|key| told(outlet.get(key))));
        }
        spec.check_edges()?;
        let (length, width) = (spec.length, spec.width);
        let shapes = |label: &str| -> Result<Vec<Shape>, Error> {
            let Some(shapes) = source.get(label) else {
                return Ok(Vec::new());
            };
            let Some(shapes) = shapes.list().filter(|list| list.len() <= 64) else {
                return refuse(format_args!("invalid {label}"));
            };
            let each = shapes.iter().enumerate().map(|(i, shape)| {
                let label = format!("{label}[{i}]");
                let Some(shape) = Shape::read(shape) else {
                    return refuse(format_args!("invalid {label}"));
                };
                // Told here, so that the first that is wrong is told first.
                let outline = shape.outline(&label, length, width);
                outline.map_err(|what| fail(format_args!("invalid {what}")))?;
                Ok(shape)
            });
            each.collect()
        };
        spec.holes = shapes("holes")?;
        spec.islands = shapes("islands")?;
        Ok(spec)
    }
    fn check_plane(&self) -> Result<(), Error> {
        let sizes = 1..=1024;
        need(
            sizes.contains(&self.nx)
                && sizes.contains(&self.ny)
                && self.nx >= 4
                && self.nx * self.ny <= MAX_FILM_CELLS,
            "grid",
        )?;
        need(
            finite(self.length, 1e-6, 1e4) && finite(self.width, 1e-6, 1e4),
            "size",
        )?;
        need(finite(self.slope, -FRAC_PI_2, FRAC_PI_2), "slope")?;
        need(
            finite(self.gravity, 0., 100.)
                && finite(self.viscosity, 1e-7, 10.)
                && finite(self.tension, 0., 1.)
                && finite(self.slip, 0., 1.),
            "units",
        )?;
        need(
            finite(self.inflow, 0., 1e3) && finite(self.tolerance, 1e-9, 0.1),
            "inflow or tolerance",
        )
    }
    fn check_wetting(&self) -> Result<(), Error> {
        if let Some(Contact { angle, precursor }) = self.contact {
            need(
                finite(angle, 0., 1.) && finite(precursor, 1e-9, 1e-2) && self.tension > 0.,
                "contact: an angle up to 1 rad, a precursor, and a surface tension",
            )?;
        }
        let bed = |bed: &Vec<f64>| {
            bed.len() == self.nx * self.ny && bed.iter().all(|&v| finite(v, -10., 10.))
        };
        need(self.bed.as_ref().is_none_or(bed), "bed")
    }
    fn check_edges(&self) -> Result<(), Error> {
        let down = sine(self.slope);
        if let Some([from, to]) = self.outlet {
            let on = |v: f64| finite(v, 0., self.width);
            need(
                on(from) && on(to) && to > from && down > 0.,
                "outlet: a stretch of the downhill edge",
            )?;
        }
        need(
            self.inflow == 0. || down > 0.,
            "inflow on an edge that is not uphill",
        )
    }
    fn outlines(&self, label: &str, shapes: &[Shape]) -> Result<Vec<Vec<Point>>, Error> {
        need(shapes.len() <= 64, label)?;
        let each = shapes.iter().enumerate().map(|(i, shape)| {
            let outline = shape.outline(&format!("{label}[{i}]"), self.length, self.width);
            outline.map_err(|what| fail(format_args!("invalid {what}")))
        });
        each.collect()
    }
}

/// What a film is between two steps.
#[derive(Clone, Debug, PartialEq)]
pub struct State {
    pub thickness: Vec<f64>,
    pub tick: u32,
    pub time: f64,
    /// How long its next step of its own would be.
    pub pace: f64,
    /// m³ through its edges, into its holes, exchanged, and at first.
    pub entered: f64,
    pub left: f64,
    pub fallen: f64,
    pub exchanged: f64,
    pub initial: f64,
}
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Ledger {
    pub volume: f64,
    pub entered: f64,
    pub left: f64,
    pub exchanged: f64,
    pub fallen: f64,
    pub residual: f64,
}
#[derive(Clone, Debug, PartialEq)]
pub struct Receipt {
    pub tick: u32,
    pub time: f64,
    pub steps: usize,
    pub inflow: f64,
    pub outflow: f64,
    pub fall: f64,
    pub exchange: f64,
    /// m³ out of each row of the downhill edge, and into each hole.
    pub edge: Vec<f64>,
    pub holes: Vec<f64>,
    pub ledger: Ledger,
}
/// The surface, in the frame of the plane.
#[derive(Clone, Debug, PartialEq)]
pub struct Surface {
    pub tick: u32,
    pub positions: Vec<f64>,
    pub indices: Vec<usize>,
}

/// What passes while the film is as it is.
#[derive(Clone)]
struct Passed {
    inflow: f64,
    edge: Vec<f64>,
    holes: Vec<f64>,
}
/// All that does not change.
struct Plan {
    nx: usize,
    ny: usize,
    n: usize,
    dx: f64,
    dy: f64,
    cell: f64,
    down: f64,
    across: f64,
    viscosity: f64,
    tension: f64,
    slip: f64,
    tolerance: f64,
    bed: Option<Vec<f64>>,
    open: Vec<f64>,
    side_x: Vec<f64>,
    side_y: Vec<f64>,
    rims: Vec<Rim>,
    room: Vec<f64>,
    closed: bool,
    /// How much of the last side of each row is open to the run-off.
    mouth: Vec<f64>,
    steep: f64,
    thin: f64,
    floor: f64,
    wide_x: f64,
    wide_y: f64,
    /// Whether it can be fed from uphill.
    fed: bool,
}
impl Plan {
    /// What the ground holds the film with, and how that changes with its thickness.
    fn hold(&self, h: f64) -> f64 {
        let r = self.thin / most(h, self.floor);
        self.steep * r * r * (r - 1.)
    }
    fn held_by(&self, h: f64) -> f64 {
        if h < self.floor {
            return 0.;
        }
        let r = self.thin / h;
        -self.steep * r * r * (3. * r - 2.) / h
    }
    fn mobile(&self, h: f64) -> f64 {
        h * h * (h / 3. + self.slip) / self.viscosity
    }
    fn more_mobile(&self, h: f64) -> f64 {
        h * (h + 2. * self.slip) / self.viscosity
    }
    fn draining(&self, h: f64) -> f64 {
        h * h * h * (h / 12. + self.slip / 3.) / self.viscosity
    }
    /// σ times the curvature of `s`, by what crosses the sides that are open: a wall or an island is met at a right angle.
    fn curve(&self, s: &[f64], out: &mut [f64]) {
        let (nx, ny) = (self.nx, self.ny);
        out.fill(0.);
        for j in 0..ny {
            for i in 1..nx {
                let (f, a) = (j * (nx + 1) + i, j * nx + i - 1);
                let q = self.side_x[f] * self.wide_x * (s[a + 1] - s[a]);
                out[a] += q;
                out[a + 1] -= q;
            }
        }
        for j in 1..ny {
            for i in 0..nx {
                let f = j * nx + i;
                let a = f - nx;
                let q = self.side_y[f] * self.wide_y * (s[f] - s[a]);
                out[a] += q;
                out[f] -= q;
            }
        }
        for c in 0..self.n {
            out[c] = if self.room[c] > 0. {
                self.tension * out[c] / self.room[c]
            } else {
                0.
            };
        }
    }
    fn volume(&self, field: &[f64]) -> f64 {
        let mut sum = 0.;
        for (h, room) in field.iter().zip(&self.room) {
            sum += h * room;
        }
        sum
    }
    fn bed(&self, c: usize) -> f64 {
        self.bed.as_ref().map_or(0., |bed| bed[c])
    }
}
/// What is worked out for the film as it is, and what is worked with.
struct Work {
    p: Vec<f64>,
    drive_x: Vec<f64>,
    drive_y: Vec<f64>,
    give_x: Vec<f64>,
    give_y: Vec<f64>,
    from_x: Vec<usize>,
    from_y: Vec<usize>,
    slope_x: Vec<f64>,
    slope_y: Vec<f64>,
    stiff: Vec<f64>,
    sink: Vec<f64>,
    edge: Vec<f64>,
    k: Vec<f64>,
    surface: Vec<f64>,
    head: Vec<f64>,
    bent: Vec<f64>,
    half: Vec<f64>,
    line: [Vec<f64>; 6],
    /// Between the slowest and the fastest to settle.
    mean: f64,
    feed: f64,
    vectors: [Vec<f64>; 7],
    missed: Vec<f64>,
    change: Vec<f64>,
}
/// Rows or columns, one at a time.
struct Lines<'a> {
    count: usize,
    rows: usize,
    stride: usize,
    leap: usize,
    side: &'a [f64],
    drive: &'a [f64],
    give: &'a [f64],
    from: &'a [usize],
    face_leap: usize,
    face_stride: usize,
    wide: f64,
    on_x: bool,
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
impl Work {
    fn new(plan: &Plan) -> Work {
        let (nx, ny, n) = (plan.nx, plan.ny, plan.n);
        let (x, y, long) = ((nx + 1) * ny, nx * (ny + 1), nx.max(ny) + 4);
        let each = || vec![0.; n];
        Work {
            p: each(),
            drive_x: vec![0.; x],
            drive_y: vec![0.; y],
            give_x: vec![0.; x],
            give_y: vec![0.; y],
            from_x: vec![0; x],
            from_y: vec![0; y],
            slope_x: each(),
            slope_y: each(),
            stiff: each(),
            sink: each(),
            edge: vec![0.; ny],
            k: each(),
            surface: each(),
            head: each(),
            bent: each(),
            half: each(),
            line: std::array::from_fn(|_| vec![0.; long]),
            mean: 0.5,
            feed: 0.,
            vectors: std::array::from_fn(|_| each()),
            missed: each(),
            change: each(),
        }
    }
    /// How fast each cell fills, and what the faces are like.
    fn rates(&mut self, plan: &Plan, h: &[f64], out: &mut [f64], mut passed: Option<&mut Passed>) {
        let &Plan {
            nx,
            ny,
            n,
            dx,
            dy,
            down,
            across,
            tension,
            steep,
            ..
        } = plan;
        if tension > 0. {
            for c in 0..n {
                self.surface[c] = h[c] + plan.bed(c);
            }
            plan.curve(&self.surface, &mut self.k);
        }
        for c in 0..n {
            self.p[c] = across * (h[c] + plan.bed(c))
                - if tension > 0. { self.k[c] } else { 0. }
                - if steep > 0. { plan.hold(h[c]) } else { 0. };
            self.stiff[c] = across - if steep > 0. { plan.held_by(h[c]) } else { 0. };
            out[c] = 0.;
        }
        // Where a film is thicker or thinner along the row, half a cell away.
        let open = &plan.open;
        for j in 0..ny {
            for i in 0..nx {
                let c = j * nx + i;
                // Against a wall, as it is beside it.
                let west = if i == 0 {
                    h[c + 1] - h[c]
                } else if open[c - 1] > 0. {
                    h[c] - h[c - 1]
                } else {
                    0.
                };
                let east = if i == nx - 1 {
                    h[c] - h[c - 1]
                } else if open[c + 1] > 0. {
                    h[c + 1] - h[c]
                } else {
                    0.
                };
                self.slope_x[c] = limited(west, east) / 2.;
                if ny == 1 {
                    continue;
                }
                let south = if j == 0 {
                    h[c + nx] - h[c]
                } else if open[c - nx] > 0. {
                    h[c] - h[c - nx]
                } else {
                    0.
                };
                let north = if j == ny - 1 {
                    h[c] - h[c - nx]
                } else if open[c + nx] > 0. {
                    h[c + nx] - h[c]
                } else {
                    0.
                };
                self.slope_y[c] = limited(south, north) / 2.;
            }
        }
        for j in 0..ny {
            for i in 1..nx {
                let (f, a) = (j * (nx + 1) + i, j * nx + i - 1);
                let b = a + 1;
                let side = plan.side_x[f];
                if side == 0. {
                    self.drive_x[f] = 0.;
                    self.give_x[f] = 0.;
                    continue;
                }
                let d = down - (self.p[b] - self.p[a]) / dx;
                let (c, at) = if d >= 0. {
                    (a, h[a] + self.slope_x[a])
                } else {
                    (b, h[b] - self.slope_x[b])
                };
                let at = most(0., at);
                let m = plan.mobile(at);
                let q = side * dy * m * d;
                self.drive_x[f] = side * dy * m / dx;
                self.give_x[f] = side * dy * plan.more_mobile(at) * d;
                self.from_x[f] = c;
                out[a] -= q;
                out[b] += q;
            }
        }
        for j in 1..ny {
            for i in 0..nx {
                let f = j * nx + i;
                let (a, b) = (f - nx, f);
                let side = plan.side_y[f];
                if side == 0. {
                    self.drive_y[f] = 0.;
                    self.give_y[f] = 0.;
                    continue;
                }
                let d = -(self.p[b] - self.p[a]) / dy;
                let (c, at) = if d >= 0. {
                    (a, h[a] + self.slope_y[a])
                } else {
                    (b, h[b] - self.slope_y[b])
                };
                let at = most(0., at);
                let m = plan.mobile(at);
                let q = side * dx * m * d;
                self.drive_y[f] = side * dx * m / dy;
                self.give_y[f] = side * dx * plan.more_mobile(at) * d;
                self.from_y[f] = c;
                out[a] -= q;
                out[b] += q;
            }
        }
        let mut came = 0.;
        if let Some(passed) = passed.as_deref_mut() {
            passed.edge.fill(0.);
            passed.holes.fill(0.);
        }
        for j in 0..ny {
            let first = j * nx;
            let last = first + nx - 1;
            if self.feed > 0. {
                out[first] += self.feed / ny as f64;
                came += self.feed / ny as f64;
            }
            if plan.mouth[j] > 0. {
                let at = most(0., h[last]);
                let q = plan.mouth[j] * down * plan.mobile(at);
                out[last] -= q;
                if let Some(passed) = passed.as_deref_mut() {
                    passed.edge[j] = q;
                }
                self.edge[j] = plan.mouth[j] * down * plan.more_mobile(at);
            }
        }
        // Over the rim of a hole it thins to nothing, and falls.
        self.sink.fill(0.);
        for rim in &plan.rims {
            let c = rim.cell;
            let at = most(0., h[c]);
            let runs = most(0., down * rim.out[0]);
            let q = rim.length * (across * plan.draining(at) / rim.far + runs * plan.mobile(at));
            out[c] -= q;
            if let Some(passed) = passed.as_deref_mut() {
                passed.holes[rim.shape] += q;
            }
            self.sink[c] +=
                rim.length * (across * plan.mobile(at) / rim.far + runs * plan.more_mobile(at));
        }
        for (rate, room) in out.iter_mut().zip(&plan.room) {
            *rate = if *room > 0. { *rate / room } else { 0. };
        }
        if let Some(passed) = passed {
            passed.inflow = came;
        }
    }
    /// How the rates change with the film, along `v`.
    fn along(&mut self, plan: &Plan, v: &[f64], out: &mut [f64]) {
        let &Plan {
            nx, ny, n, tension, ..
        } = plan;
        if tension > 0. {
            plan.curve(v, &mut self.bent);
        }
        for c in 0..n {
            self.head[c] = self.stiff[c] * v[c] - if tension > 0. { self.bent[c] } else { 0. };
            out[c] = 0.;
        }
        let head = &self.head;
        for j in 0..ny {
            for i in 1..nx {
                let f = j * (nx + 1) + i;
                if plan.side_x[f] == 0. {
                    continue;
                }
                let a = j * nx + i - 1;
                let q =
                    self.give_x[f] * v[self.from_x[f]] - self.drive_x[f] * (head[a + 1] - head[a]);
                out[a] -= q;
                out[a + 1] += q;
            }
        }
        for j in 1..ny {
            for i in 0..nx {
                let f = j * nx + i;
                if plan.side_y[f] == 0. {
                    continue;
                }
                let a = f - nx;
                let q = self.give_y[f] * v[self.from_y[f]] - self.drive_y[f] * (head[f] - head[a]);
                out[a] -= q;
                out[f] += q;
            }
        }
        for j in 0..ny {
            let c = j * nx + nx - 1;
            out[c] -= self.edge[j] * v[c];
        }
        for c in 0..n {
            out[c] = if plan.room[c] > 0. {
                (out[c] - self.sink[c] * v[c]) / plan.room[c]
            } else {
                0.
            };
        }
    }
    /// One row or one column at a time: five unknowns side by side. `share` is what each direction has of the cell itself.
    fn lines(&mut self, plan: &Plan, t: f64, share: f64, r: &[f64], out: &mut [f64], on_x: bool) {
        let &Plan {
            nx, ny, tension, ..
        } = plan;
        let own = if on_x {
            Lines {
                count: nx,
                rows: ny,
                stride: 1,
                leap: nx,
                side: &plan.side_x,
                drive: &self.drive_x,
                give: &self.give_x,
                from: &self.from_x,
                face_leap: nx + 1,
                face_stride: 1,
                wide: plan.wide_x,
                on_x,
            }
        } else {
            Lines {
                count: ny,
                rows: nx,
                stride: nx,
                leap: 1,
                side: &plan.side_y,
                drive: &self.drive_y,
                give: &self.give_y,
                from: &self.from_y,
                face_leap: 1,
                face_stride: nx,
                wide: plan.wide_y,
                on_x,
            }
        };
        let Lines { count, stride, .. } = own;
        let room = &plan.room;
        let [a0, a1, a2, a3, a4, rest] = &mut self.line;
        for l in 0..own.rows {
            let at = l * own.leap;
            for i in 0..count {
                a0[i] = 0.;
                a1[i] = 0.;
                a2[i] = share;
                a3[i] = 0.;
                a4[i] = 0.;
                rest[i] = r[at + i * stride];
            }
            for i in 1..count {
                let f = l * own.face_leap + i * own.face_stride;
                if own.side[f] == 0. {
                    continue;
                }
                let a = i - 1;
                let ca = at + a * stride;
                let cb = ca + stride;
                let (d, g) = (t * own.drive[f], t * own.give[f]);
                let (wa, wb) = (1. / room[ca], 1. / room[cb]);
                // What goes from the first to the second, by what each has: the head of a cell is that of its own film and
                // of the bend it makes with those beside it.
                let mut mine = d * self.stiff[ca];
                let mut other = -d * self.stiff[cb];
                let (mut before, mut after) = (0., 0.);
                if own.from[f] == ca {
                    mine += g;
                } else {
                    other += g;
                }
                if tension > 0. {
                    let ta = d * tension * own.wide * wa;
                    let tb = d * tension * own.wide * wb;
                    let middle = own.side[f];
                    let low = if a > 0 {
                        own.side[f - own.face_stride]
                    } else {
                        0.
                    };
                    let high = if i < count - 1 {
                        own.side[f + own.face_stride]
                    } else {
                        0.
                    };
                    mine += ta * (low + middle) + tb * middle;
                    other -= ta * middle + tb * (middle + high);
                    before = -ta * low;
                    after = tb * high;
                }
                a1[a] += wa * before;
                a2[a] += wa * mine;
                a3[a] += wa * other;
                a4[a] += wa * after;
                a0[i] -= wb * before;
                a1[i] -= wb * mine;
                a2[i] -= wb * other;
                a3[i] -= wb * after;
            }
            if own.on_x {
                for i in 0..count {
                    if self.sink[at + i] > 0. {
                        a2[i] += t * self.sink[at + i] / room[at + i];
                    }
                }
                let last = room[at + count - 1];
                a2[count - 1] += t * self.edge[l] / if last == 0. { 1. } else { last };
            }
            // Elimination, then back.
            for i in 0..count {
                let p = a2[i];
                if i + 1 < count {
                    let m = a1[i + 1] / p;
                    a2[i + 1] -= m * a3[i];
                    a3[i + 1] -= m * a4[i];
                    rest[i + 1] -= m * rest[i];
                }
                if i + 2 < count {
                    let m = a0[i + 2] / p;
                    a1[i + 2] -= m * a3[i];
                    a2[i + 2] -= m * a4[i];
                    rest[i + 2] -= m * rest[i];
                }
            }
            for i in (0..count).rev() {
                let mut value = rest[i];
                if i + 1 < count {
                    value -= a3[i] * rest[i + 1];
                }
                if i + 2 < count {
                    value -= a4[i] * rest[i + 2];
                }
                rest[i] = value / a2[i];
                out[at + i * stride] = rest[i];
            }
        }
    }
    fn sweep(&mut self, plan: &Plan, t: f64, r: &[f64], out: &mut [f64]) {
        if plan.ny == 1 {
            self.lines(plan, t, 1., r, out, true);
        } else {
            let mut half = std::mem::take(&mut self.half);
            let share = 0.5 + self.mean;
            self.lines(plan, t, share, r, &mut half, true);
            self.lines(plan, t, share, &half, out, false);
            self.half = half;
            for v in out.iter_mut() {
                *v *= 2. * self.mean;
            }
        }
        if plan.closed {
            for (v, room) in out.iter_mut().zip(&plan.room) {
                if *room == 0. {
                    *v = 0.;
                }
            }
        }
    }
    /// How fast what differs from one cell to the next settles, a second.
    fn fastest(&self, plan: &Plan) -> f64 {
        let &Plan {
            nx,
            ny,
            cell,
            tension,
            ..
        } = plan;
        let mut top = 0.;
        let of = |drive: f64, a: usize, b: usize, wide: f64| {
            drive
                * (2. * most(self.stiff[a].abs(), self.stiff[b].abs()) + 8. * tension * wide / cell)
                / cell
        };
        for j in 0..ny {
            for i in 1..nx {
                let (f, a) = (j * (nx + 1) + i, j * nx + i - 1);
                if self.drive_x[f] > 0. {
                    top = most(top, of(self.drive_x[f], a, a + 1, plan.wide_x));
                }
            }
        }
        for j in 1..ny {
            for i in 0..nx {
                let f = j * nx + i;
                if self.drive_y[f] > 0. {
                    top = most(top, of(self.drive_y[f], f - nx, f, plan.wide_y));
                }
            }
        }
        top
    }
    /// `out = x − t J x`.
    fn times(&mut self, plan: &Plan, t: f64, x: &[f64], out: &mut [f64]) {
        self.along(plan, x, out);
        for (v, x) in out.iter_mut().zip(x) {
            *v = x - t * *v;
        }
    }
    /// (1 − t J) d = r, by van der Vorst's method, one direction after the other as a guess. `r` is used up.
    fn solve(&mut self, plan: &Plan, t: f64, r: &mut [f64], d: &mut [f64], enough: f64) -> bool {
        // The slowest settles by half of itself in each direction; the fastest, from one cell to the next and back.
        if plan.ny > 1 {
            self.mean = (0.5 * (0.5 + t * self.fastest(plan))).sqrt();
        }
        let mut vectors = std::mem::take(&mut self.vectors);
        let done = self.iterate(plan, t, r, d, enough, &mut vectors);
        self.vectors = vectors;
        done
    }
    fn iterate(
        &mut self,
        plan: &Plan,
        t: f64,
        r: &mut [f64],
        d: &mut [f64],
        enough: f64,
        [q, p, v, s, w, y, z]: &mut [Vec<f64>; 7],
    ) -> bool {
        let n = plan.n;
        d.fill(0.);
        q.copy_from_slice(r);
        p.fill(0.);
        v.fill(0.);
        let (mut rho, mut alpha, mut omega) = (1., 1., 1.);
        for _ in 0..SWEEPS {
            let next = dot(q, r);
            if next == 0. {
                return true;
            }
            let beta = next / rho * (alpha / omega);
            rho = next;
            for c in 0..n {
                p[c] = r[c] + beta * (p[c] - omega * v[c]);
            }
            self.sweep(plan, t, p, y);
            self.times(plan, t, y, v);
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
            self.sweep(plan, t, s, z);
            self.times(plan, t, z, w);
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
    /// `y = from + t f(y)`. Leaves `f(y)` in `rate`.
    #[allow(clippy::too_many_arguments)]
    fn stage(
        &mut self,
        plan: &Plan,
        from: &[f64],
        t: f64,
        y: &mut [f64],
        rate: &mut [f64],
        passed: &mut Passed,
        scale: f64,
    ) -> bool {
        let n = plan.n;
        let mut before = f64::INFINITY;
        for turn in 0..NEWTON {
            self.rates(plan, y, rate, Some(passed));
            for c in 0..n {
                self.missed[c] = from[c] + t * rate[c] - y[c];
            }
            let wrong = greatest(&self.missed);
            if !wrong.is_finite() {
                return false;
            }
            let mut moved = 0.;
            for c in 0..n {
                moved = most(moved, (y[c] - from[c]).abs());
            }
            // A hundredth of what a step may be wrong by, and little of what it changes: so what is at rest stays so. What
            // is left changes no volume, since the last word is that of the fluxes. Nothing is found better than its last
            // digits.
            if wrong <= least(0.01 * plan.tolerance * scale, 0.02 * moved)
                || wrong <= 4e-16 * scale * (4. + 8. * t * self.fastest(plan))
            {
                return true;
            }
            if turn > 4 && wrong > before * 0.9 {
                return false;
            }
            before = wrong;
            let mut missed = std::mem::take(&mut self.missed);
            let mut change = std::mem::take(&mut self.change);
            let found = self.solve(plan, t, &mut missed, &mut change, 0.05 * wrong);
            self.missed = missed;
            self.change = change;
            if !found && turn > 1 {
                return false;
            }
            for c in 0..n {
                y[c] += self.change[c];
            }
        }
        false
    }
}

pub struct Film {
    spec: Spec,
    signature: String,
    plan: Plan,
    work: Work,
    state: State,
}
impl Film {
    /// # Errors
    ///
    /// When a number of the document is out of its bounds, or a shape is where none can be.
    pub fn new(spec: Spec) -> Result<Film, Error> {
        spec.check_plane()?;
        spec.check_wetting()?;
        spec.check_edges()?;
        let holes = spec.outlines("holes", &spec.holes)?;
        let islands = spec.outlines("islands", &spec.islands)?;
        let (nx, ny) = (spec.nx, spec.ny);
        let n = nx * ny;
        need(
            spec.thickness.len() == n && spec.thickness.iter().all(|&h| finite(h, 0., 10.)),
            "thickness",
        )?;
        let (dx, dy) = (spec.length / nx as f64, spec.width / ny as f64);
        let cell = dx * dy;
        let many = holes.len();
        let polygons = |shapes: &[Vec<Point>]| {
            Value::List(shapes.iter().map(|p| shapes::polygon_value(p)).collect())
        };
        let signature = digest(
            &Value::List(vec![
                count(nx),
                count(ny),
                Value::Number(spec.length),
                Value::Number(spec.width),
                Value::Number(spec.slope),
                Value::Number(spec.gravity),
                Value::Number(spec.viscosity),
                Value::Number(spec.tension),
                Value::Number(spec.slip),
                Value::Number(spec.inflow),
                Value::Number(spec.tolerance),
                spec.contact.map_or(Value::Null, |contact| {
                    object(vec![
                        ("angle", Value::Number(contact.angle)),
                        ("precursor", Value::Number(contact.precursor)),
                    ])
                }),
                (spec.bed.as_ref()).map_or(Value::Null, |bed| list(bed.iter().copied())),
                spec.outlet.map_or(Value::Null, |[from, to]| {
                    object(vec![
                        ("from", Value::Number(from)),
                        ("to", Value::Number(to)),
                    ])
                }),
                polygons(&holes),
                polygons(&islands),
            ])
            .json(false),
        );
        let shapes: Vec<Vec<Point>> = holes.into_iter().chain(islands).collect();
        let cut = cut_grid(Grid { nx, ny, dx, dy }, &shapes);
        let Cut {
            open,
            side_x,
            side_y,
            rims,
        } = cut.map_err(|what| fail(format_args!("invalid {what}")))?;
        let rims = rims
            .into_iter()
            .filter(|rim| rim.shape < many)
            .map(|rim| Rim {
                far: thinning(&rim, nx, dx, dy),
                ..rim
            })
            .collect();
        let room: Vec<f64> = open.iter().map(|share| share * cell).collect();
        let mut mouth = vec![0.; ny];
        if let Some([from, to]) = spec.outlet {
            for (j, mouth) in mouth.iter_mut().enumerate() {
                let (low, high) = (j as f64 * dy, (j + 1) as f64 * dy);
                *mouth = most(0., least(to, high) - most(from, low));
            }
        }
        let (down, across) = (
            spec.gravity * sine(spec.slope),
            spec.gravity * cosine(spec.slope),
        );
        let fed = down > 0. && (0..n).all(|c| c % nx > 0 || room[c] > 0.);
        let thin = spec.contact.map_or(0., |contact| contact.precursor);
        let plan = Plan {
            nx,
            ny,
            n,
            dx,
            dy,
            cell,
            down,
            across,
            viscosity: spec.viscosity,
            tension: spec.tension,
            slip: spec.slip,
            tolerance: spec.tolerance,
            bed: spec.bed.clone(),
            closed: open.contains(&0.),
            steep: spec.contact.map_or(0., |Contact { angle, precursor }| {
                spec.tension * angle * angle / precursor
            }),
            thin,
            floor: if spec.contact.is_some() {
                thin / 8.
            } else {
                0.
            },
            wide_x: dy / dx,
            wide_y: dx / dy,
            open,
            side_x,
            side_y,
            rims,
            room,
            mouth,
            fed,
        };
        if spec.inflow > 0. || spec.outlet.is_some() {
            for j in 0..ny {
                need(
                    (spec.inflow == 0. || fed)
                        && (plan.mouth[j] == 0. || plan.room[j * nx + nx - 1] > 0.),
                    "shape over an edge that is fed or open",
                )?;
            }
        }
        let mut thickness = spec.thickness.clone();
        for (h, room) in thickness.iter_mut().zip(&plan.room) {
            if *room == 0. {
                *h = 0.;
            } else if spec.contact.is_some() {
                *h = most(*h, thin);
            }
        }
        let initial = plan.volume(&thickness);
        Ok(Film {
            signature,
            work: Work::new(&plan),
            state: State {
                thickness,
                tick: 0,
                time: 0.,
                pace: 0.,
                entered: 0.,
                left: 0.,
                fallen: 0.,
                exchanged: 0.,
                initial,
            },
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
    pub fn dx(&self) -> f64 {
        self.plan.dx
    }
    pub fn dy(&self) -> f64 {
        self.plan.dy
    }
    pub fn state(&self) -> &State {
        &self.state
    }
    /// Puts back a state that this film, or its like, has been in.
    pub fn set(&mut self, state: &State) {
        self.state.clone_from(state);
    }
    /// m² of each cell that a film can lie on.
    pub fn room(&self) -> &[f64] {
        &self.plan.room
    }
    /// One step of `seconds`: first what each cell is given, or gives when it is less than nothing, in m³; then it runs.
    /// `inflow`, in m³/s, is what comes in uphill instead of what the film was made with.
    ///
    /// # Errors
    ///
    /// When it cannot, and then nothing has changed.
    pub fn advance(
        &mut self,
        seconds: f64,
        exchange: &[(usize, f64)],
        inflow: Option<f64>,
    ) -> Result<Receipt, Error> {
        if !finite(seconds, 1e-9, 3600.) {
            return refuse("a step lasts 1e-9 to 3600 s");
        }
        let plan = &self.plan;
        let work = &mut self.work;
        let (n, ny) = (plan.n, plan.ny);
        let mut h = self.state.thickness.clone();
        let mut received = 0.;
        let inflow = inflow.unwrap_or(self.spec.inflow);
        if !finite(inflow, 0., 1e3) || (inflow > 0. && !plan.fed) {
            return refuse("invalid inflow");
        }
        work.feed = inflow;
        if exchange.len() > n {
            return refuse("invalid exchange");
        }
        let mut seen = vec![false; n];
        for &(c, by) in exchange {
            if c >= n || seen[c] || plan.room[c] == 0. || !finite(by, -1e3, 1e3) {
                return refuse("invalid exchange");
            }
            seen[c] = true;
            let has = h[c] + by / plan.room[c];
            if !(-4. * f64::EPSILON * h[c] - 1e-290..=10.).contains(&has) {
                return refuse(format_args!(
                    "exchange: cell {c} cannot give or hold that volume"
                ));
            }
            h[c] = if has > 0. { has } else { 0. };
            received += by;
        }
        let holes = self.spec.holes.len();
        let record = || Passed {
            inflow: 0.,
            edge: vec![0.; ny],
            holes: vec![0.; holes],
        };
        let (mut first, mut second) = (record(), record());
        let (mut ran, mut fell) = (vec![0.; ny], vec![0.; holes]);
        let (mut k1, mut k2, mut base) = (vec![0.; n], vec![0.; n], vec![0.; n]);
        let (mut elapsed, mut steps, mut came) = (0., 0, 0.);
        let mut next = self.state.pace;
        let mut settled = false;
        let tolerance = plan.tolerance;
        while elapsed < seconds {
            steps += 1;
            if steps > MAX_FILM_STEPS {
                return refuse(format_args!(
                    "a step needs more than {MAX_FILM_STEPS} smaller ones"
                ));
            }
            let top = h.iter().fold(0., |top, &v| most(top, v));
            let scale = most(top, 1e-9);
            let remaining = seconds - elapsed;
            // No wave goes further than a cell in a step, at the pace that things have now.
            work.rates(plan, &h, &mut k1, None);
            let mut wave = 0.;
            for (give, side) in [(&work.give_x, &plan.side_x), (&work.give_y, &plan.side_y)] {
                for (give, side) in give.iter().zip(side) {
                    if *side > 0. {
                        wave = most(wave, give.abs() / (side * plan.cell));
                    }
                }
            }
            let bound = if wave > 0. { 0.9 / wave } else { f64::INFINITY };
            let mut dt = least(
                least(remaining, bound),
                if next > 0. { next } else { bound },
            );
            if !dt.is_finite() {
                dt = remaining;
            }
            let mut y1 = h.clone();
            let mut y2 = vec![0.; n];
            // What went on in the step before most likely goes on.
            if steps > 1 && settled {
                for c in 0..n {
                    y1[c] = most(0., h[c] + GAMMA * dt * k2[c]);
                }
            }
            let mut good = work.stage(plan, &h, GAMMA * dt, &mut y1, &mut k1, &mut first, scale);
            let mut gap = 0.;
            if good {
                for c in 0..n {
                    base[c] = h[c] + (1. - GAMMA) * dt * k1[c];
                    y2[c] = base[c] + GAMMA * dt * k1[c];
                }
                good = work.stage(
                    plan,
                    &base,
                    GAMMA * dt,
                    &mut y2,
                    &mut k2,
                    &mut second,
                    scale,
                );
            }
            if good {
                for c in 0..n {
                    y2[c] = base[c] + GAMMA * dt * k2[c];
                    gap = most(gap, GAMMA * dt * (k2[c] - k1[c]).abs());
                }
                // What is a rounding below nothing is nothing; more than that, and the step was too long.
                for v in &mut y2 {
                    if *v < 0. {
                        if *v > -1e-12 * scale {
                            *v = 0.;
                        } else {
                            good = false;
                            break;
                        }
                    }
                }
                if gap > 4. * tolerance * scale && dt > 1e-9 * seconds {
                    good = false;
                }
            }
            settled = good;
            if !good {
                next = dt / 3.;
                if next > 1e-12 * seconds {
                    continue;
                }
                return refuse("no step is short enough");
            }
            let share = if dt == remaining {
                seconds
            } else {
                elapsed + dt
            };
            if share <= elapsed {
                return refuse("the clock stands still");
            }
            let (a, b) = ((1. - GAMMA) * dt, GAMMA * dt);
            came += a * first.inflow + b * second.inflow;
            for j in 0..ny {
                ran[j] += a * first.edge[j] + b * second.edge[j];
            }
            for k in 0..holes {
                fell[k] += a * first.holes[k] + b * second.holes[k];
            }
            h = y2;
            elapsed = share;
            let factor = if gap > 0. {
                0.8 * (tolerance * scale / gap).sqrt()
            } else {
                3.
            };
            let wanted = dt * least(3., most(0.3, factor));
            // A step cut short by the end of the window says nothing against longer ones.
            next = if dt == remaining && next > dt {
                most(wanted, next)
            } else {
                wanted
            };
        }
        let outflow = ran.iter().fold(0., |sum, v| sum + v);
        let fall = fell.iter().fold(0., |sum, v| sum + v);
        let state = &mut self.state;
        state.thickness = h;
        state.tick += 1;
        state.time += seconds;
        state.entered += came;
        state.left += outflow;
        state.fallen += fall;
        state.exchanged += received;
        state.pace = next;
        Ok(Receipt {
            tick: state.tick,
            time: state.time,
            steps,
            inflow: came,
            outflow,
            fall,
            exchange: received,
            edge: ran,
            holes: fell,
            ledger: self.ledger(),
        })
    }
    pub fn ledger(&self) -> Ledger {
        let state = &self.state;
        let held = self.plan.volume(&state.thickness);
        Ledger {
            volume: held,
            entered: state.entered,
            left: state.left,
            exchanged: state.exchanged,
            fallen: state.fallen,
            residual: held
                - (state.initial + state.entered - state.left - state.fallen + state.exchanged),
        }
    }
    /// Which cells the film has reached. A front is spread over a few cells: it has reached one once that holds half of
    /// what the cells behind it hold.
    pub fn wet(&self) -> Vec<bool> {
        let (h, plan) = (&self.state.thickness, &self.plan);
        let (nx, ny) = (plan.nx, plan.ny);
        let about = |at: usize, by: usize, count: usize| -> Range<usize> {
            at.saturating_sub(by)..count.min(at + by + 1)
        };
        (0..plan.n)
            .map(|c| {
                if h[c] <= plan.thin * 1.5 {
                    return false;
                }
                let (x, y) = (c % nx, c / nx);
                let mut behind = 0.;
                for j in about(y, 2, ny) {
                    for i in about(x, 2, nx) {
                        behind = most(behind, h[j * nx + i]);
                    }
                }
                if h[c] >= 0.5 * behind {
                    return true;
                }
                // Thinner than that, and yet no front if nothing is dry near it: the film leaves a pool, or is drunk.
                !about(y, 3, ny).any(|j| {
                    about(x, 3, nx).any(|i| {
                        let k = j * nx + i;
                        plan.room[k] > 0. && h[k] <= 0.01 * behind
                    })
                })
            })
            .collect()
    }
    /// Where the film is, as a surface in the frame of the plane.
    pub fn surface(&self) -> Surface {
        let (h, plan) = (&self.state.thickness, &self.plan);
        let (nx, ny) = (plan.nx, plan.ny);
        let mut positions = Vec::with_capacity(3 * plan.n);
        let mut indices = Vec::new();
        for j in 0..ny {
            for i in 0..nx {
                let c = j * nx + i;
                positions.extend([
                    (i as f64 + 0.5) * plan.dx,
                    h[c] + plan.bed(c),
                    (j as f64 + 0.5) * plan.dy,
                ]);
            }
        }
        for j in 0..ny - 1 {
            for i in 0..nx - 1 {
                let a = j * nx + i;
                if [a, a + 1, a + nx, a + nx + 1]
                    .iter()
                    .all(|&c| plan.room[c] > 0.)
                {
                    indices.extend([a, a + nx, a + 1, a + 1, a + nx, a + nx + 1]);
                }
            }
        }
        Surface {
            tick: self.state.tick,
            positions,
            indices,
        }
    }
    /// The checkpoint that the web package writes, for the build that `producer` names.
    pub fn checkpoint(&self, producer: &str) -> Value {
        let state = &self.state;
        object(vec![
            ("format", text(FILM_FORMAT)),
            ("producer", text(producer)),
            ("stateCodec", text(&state_codec(FILM_FORMAT))),
            ("film", text(&self.signature)),
            ("tick", Value::Number(f64::from(state.tick))),
            ("time", Value::Number(state.time)),
            ("pace", Value::Number(state.pace)),
            ("entered", Value::Number(state.entered)),
            ("left", Value::Number(state.left)),
            ("exchanged", Value::Number(state.exchanged)),
            ("fallen", Value::Number(state.fallen)),
            ("initial", Value::Number(state.initial)),
            ("thickness", list(state.thickness.iter().copied())),
        ])
    }
    /// Reads a checkpoint of this same film, written by the build that `producer` names.
    ///
    /// # Errors
    ///
    /// When it is of another one, or damaged.
    pub fn read_checkpoint(&self, saved: &Value, producer: &str) -> Result<State, Error> {
        let keys = [
            "format",
            "producer",
            "stateCodec",
            "film",
            "tick",
            "time",
            "pace",
            "entered",
            "left",
            "fallen",
            "exchanged",
            "initial",
            "thickness",
        ];
        only(saved, &keys, "checkpoint", fail)?;
        if !written_by(saved, FILM_FORMAT, producer) {
            return refuse("this checkpoint was written by another build");
        }
        if saved.get("film").and_then(Value::text) != Some(&self.signature) {
            return refuse("this checkpoint belongs to another film");
        }
        let of = |key: &str| number(saved.get(key), 0., 1e12);
        let read = || {
            let thickness =
                this_3d_lattice::read::numbers(saved.get("thickness"), self.plan.n, 0., 10.)?;
            let mut each = thickness.iter().zip(&self.plan.room);
            each.all(|(h, room)| *room > 0. || *h == 0.)
                .then_some(State {
                    tick: saved.get("tick")?.whole(0, i64::from(u32::MAX))? as u32,
                    time: of("time")?,
                    pace: of("pace")?,
                    entered: of("entered")?,
                    left: of("left")?,
                    fallen: of("fallen")?,
                    initial: of("initial")?,
                    exchanged: number(saved.get("exchanged"), -1e12, 1e12)?,
                    thickness: Vec::new(),
                })
                .map(|state| State { thickness, ..state })
        };
        read().ok_or_else(|| fail("invalid checkpoint"))
    }
}
