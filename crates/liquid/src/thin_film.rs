//! A viscous film of varying thickness on a tilted rectangle, in the
//! lubrication limit, first order in space and in time: the twin of
//! `web/src/thin-film.js`, operation for operation.
//!
//! `q_x = M(h) (sin θ − cos θ ∂h/∂x)`, `q_y = −M(h) cos θ ∂h/∂y`, with
//! `M(h) = g h³/(3 ν)`.

use crate::math::{cosine, least, nearest, sine};
use std::f64::consts::FRAC_PI_2;
use std::fmt::Display;
use this_3d_json::Value;
use this_3d_lattice::read::{Error, count, finite, list, number, object, text};

pub const THIN_FILM_FORMAT: &str = "this-3d.thin-film/1";
const MAX_SUBSTEPS: usize = 20000;

fn wrong<T>(field: impl Display) -> Result<T, Error> {
    Err(Error(format!("Invalid thin film {field}")))
}
fn need(condition: bool, field: impl Display) -> Result<(), Error> {
    if condition { Ok(()) } else { wrong(field) }
}

#[derive(Clone, Debug, PartialEq)]
pub struct Spec {
    pub nx: usize,
    pub ny: usize,
    /// Metres down the plane and across it.
    pub length: f64,
    pub width: f64,
    /// Radians, downhill along x.
    pub slope: f64,
    pub gravity: f64,
    /// m²/s.
    pub viscosity: f64,
    /// m³/s through the uphill edge.
    pub inflow: f64,
    /// What of the downhill edge is open, from where to where, in metres.
    pub outlet: Option<[f64; 2]>,
    /// Metres in each cell at first, `i + nx * j`.
    pub thickness: Vec<f64>,
}
impl Spec {
    /// Reads what the web package reads, but for a snapshot.
    ///
    /// # Errors
    ///
    /// When it is not that.
    pub fn read(source: &Value) -> Result<Spec, Error> {
        let keys = [
            "nx",
            "ny",
            "length",
            "width",
            "slope",
            "gravity",
            "viscosity",
            "thickness",
            "inflow",
            "outlet",
        ];
        let Value::Pairs(pairs) = source else {
            return wrong("options");
        };
        need(
            pairs.iter().all(|(key, _)| keys.contains(&key.as_str())),
            "options",
        )?;
        let of = |key: &str| number(source.get(key), f64::MIN, f64::MAX).unwrap_or(f64::NAN);
        let or = |key: &str, other: f64| {
            if source.get(key).is_some() {
                of(key)
            } else {
                other
            }
        };
        let cells = |key: &str| source.get(key).and_then(|v| v.whole(1, 512)).unwrap_or(0) as usize;
        let (nx, ny) = (cells("nx"), cells("ny"));
        let outlet = match source.get("outlet") {
            None => None,
            Some(outlet @ Value::Pairs(ends))
                if ends.iter().all(|(key, _)| key == "from" || key == "to") =>
            {
                Some(
                    ["from", "to"]
                        .map(|key| number(outlet.get(key), f64::MIN, f64::MAX).unwrap_or(f64::NAN)),
                )
            }
            Some(_) => Some([f64::NAN; 2]),
        };
        let thickness = match source.get("thickness") {
            Some(Value::Number(all)) => vec![*all; nx * ny],
            Some(Value::List(each)) => each
                .iter()
                .map(|v| number(Some(v), f64::MIN, f64::MAX).unwrap_or(f64::NAN))
                .collect(),
            _ => Vec::new(),
        };
        Ok(Spec {
            nx,
            ny,
            length: of("length"),
            width: of("width"),
            slope: of("slope"),
            gravity: or("gravity", 9.81),
            viscosity: of("viscosity"),
            inflow: or("inflow", 0.),
            outlet,
            thickness,
        })
    }
}

/// What a film is between two steps.
#[derive(Clone, Debug, PartialEq)]
pub struct State {
    pub thickness: Vec<f64>,
    pub tick: u32,
    pub time: f64,
    /// m³ through its edges, exchanged, and at first.
    pub entered: f64,
    pub left: f64,
    pub exchanged: f64,
    pub initial: f64,
}
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Ledger {
    pub volume: f64,
    pub entered: f64,
    pub left: f64,
    pub exchanged: f64,
    pub residual: f64,
}
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Receipt {
    pub tick: u32,
    pub time: f64,
    pub substeps: usize,
    pub inflow: f64,
    pub outflow: f64,
    pub exchange: f64,
    pub ledger: Ledger,
}

pub struct ThinFilm {
    spec: Spec,
    config: String,
    dx: f64,
    dy: f64,
    sine: f64,
    cosine: f64,
    /// The cells of the downhill edge that are open: from the first to before the last.
    open: std::ops::Range<usize>,
    state: State,
}
fn volume(thickness: &[f64], dx: f64, dy: f64) -> f64 {
    let mut total = 0.;
    for h in thickness {
        total += h;
    }
    total * dx * dy
}
fn cube(x: f64) -> f64 {
    x * x * x
}
impl ThinFilm {
    /// # Errors
    ///
    /// When a number of it is out of its bounds, or an opening is not a run of whole cells.
    pub fn new(spec: Spec) -> Result<ThinFilm, Error> {
        let Spec {
            nx,
            ny,
            length,
            width,
            slope,
            gravity,
            viscosity,
            inflow,
            outlet,
            ref thickness,
        } = spec;
        let cells = 1..=512;
        need(
            cells.contains(&nx) && cells.contains(&ny) && nx >= 4 && nx * ny <= 65536,
            "grid",
        )?;
        need(
            finite(length, 1e-3, 1e4) && finite(width, 1e-3, 1e4),
            "size",
        )?;
        need(finite(slope, -FRAC_PI_2, FRAC_PI_2), "slope")?;
        need(
            finite(gravity, 0., 100.) && finite(viscosity, 1e-7, 10.),
            "units",
        )?;
        need(finite(inflow, 0., 1e3), "inflow")?;
        let (dx, dy) = (length / nx as f64, width / ny as f64);
        let (sine, cosine) = (sine(slope), cosine(slope));
        let (mut first, mut last) = (0., -1.);
        if let Some([from, to]) = outlet {
            need(
                finite(from, 0., width) && finite(to, 0., width) && to > from,
                "outlet",
            )?;
            need(sine > 0., "outlet on an edge that is not downhill")?;
            let (a, b) = (from / dy, to / dy);
            need(b - a >= 1. - 1e-9, "outlet narrower than one cell")?;
            need(
                (a - nearest(a)).abs() <= 1e-9 && (b - nearest(b)).abs() <= 1e-9,
                "outlet edges off the cell boundaries",
            )?;
            first = nearest(a);
            last = nearest(b) - 1.;
        }
        need(
            inflow == 0. || sine > 0.,
            "inflow on an edge that is not uphill",
        )?;
        let config = list([
            nx as f64, ny as f64, length, width, slope, gravity, viscosity, inflow, first, last,
        ])
        .json(false);
        need(thickness.len() == nx * ny, "thickness")?;
        for (i, &h) in thickness.iter().enumerate() {
            need(finite(h, 0., 10.), format_args!("thickness[{i}]"))?;
        }
        let state = State {
            thickness: thickness.clone(),
            tick: 0,
            time: 0.,
            entered: 0.,
            left: 0.,
            exchanged: 0.,
            initial: volume(thickness, dx, dy),
        };
        Ok(ThinFilm {
            config,
            dx,
            dy,
            sine,
            cosine,
            open: first as usize..(last + 1.) as usize,
            state,
            spec,
        })
    }
    pub fn spec(&self) -> &Spec {
        &self.spec
    }
    /// Tells one film from another.
    pub fn config(&self) -> &str {
        &self.config
    }
    pub fn dx(&self) -> f64 {
        self.dx
    }
    pub fn dy(&self) -> f64 {
        self.dy
    }
    pub fn state(&self) -> &State {
        &self.state
    }
    /// Puts back a state that this film, or its like, has been in.
    pub fn set(&mut self, state: &State) {
        self.state.clone_from(state);
    }
    /// One step of `seconds`: first what each cell is given, or gives when it is less than nothing, in m³; then it runs.
    ///
    /// # Errors
    ///
    /// When it cannot, and then nothing has changed.
    pub fn advance(&mut self, seconds: f64, exchange: &[(usize, f64)]) -> Result<Receipt, Error> {
        need(finite(seconds, 1e-9, 3600.), "step")?;
        let (nx, ny) = (self.spec.nx, self.spec.ny);
        let (n, dx, dy) = (nx * ny, self.dx, self.dy);
        let mut h = self.state.thickness.clone();
        let mut received = 0.;
        need(exchange.len() <= n, "exchange")?;
        let mut seen = vec![false; n];
        for (k, &(cell, by)) in exchange.iter().enumerate() {
            need(
                cell < n && !seen[cell] && finite(by, -1e3, 1e3),
                format_args!("exchange[{k}]"),
            )?;
            seen[cell] = true;
            let value = h[cell] + by / (dx * dy);
            // Taking all a cell holds may land a rounding below zero; anything more is a cell asked for what it lacks.
            need(
                value >= -4. * f64::EPSILON * h[cell] - 1e-290 && value <= 10.,
                format_args!("exchange[{k}]: cell {cell} cannot give or hold that volume"),
            )?;
            h[cell] = if value > 0. { value } else { 0. };
            received += by;
        }
        let mobility = self.spec.gravity / (3. * self.spec.viscosity);
        let (sine, cosine) = (self.sine, self.cosine);
        // m³/s through each face, towards +x or +y.
        let (mut fx, mut fy) = (vec![0.; (nx + 1) * ny], vec![0.; nx * (ny + 1)]);
        let mut next = vec![0.; n];
        let (mut elapsed, mut substeps, mut came, mut went) = (0., 0, 0., 0.);
        while elapsed < seconds {
            let mut top = 0.;
            for &v in &h {
                if v > top {
                    top = v;
                }
            }
            // The kinematic wave and the diffusion: under this no cell can give more than 40% of what it holds.
            let wave = 3. * mobility * sine.abs() * top * top;
            let spread = mobility * cosine * cube(top);
            let across = if ny > 1 { 1. / (dy * dy) } else { 0. };
            let rate = wave / dx + 2. * spread * (1. / (dx * dx) + across);
            let mut dt = seconds - elapsed;
            if rate > 0. {
                dt = least(dt, 0.4 / rate);
            }
            substeps += 1;
            need(
                substeps <= MAX_SUBSTEPS,
                format_args!("step: more than {MAX_SUBSTEPS} substeps"),
            )?;
            for j in 0..ny {
                let (row, faces) = (j * nx, j * (nx + 1));
                fx[faces] = self.spec.inflow / ny as f64;
                for i in 1..nx {
                    let (a, b) = (h[row + i - 1], h[row + i]);
                    let drive = sine - cosine * (b - a) / dx;
                    fx[faces + i] = mobility * dy * drive * cube(if drive >= 0. { a } else { b });
                }
                fx[faces + nx] = if self.open.contains(&j) {
                    mobility * dy * sine * cube(h[row + nx - 1])
                } else {
                    0.
                };
            }
            for i in 0..nx {
                fy[i] = 0.;
                fy[ny * nx + i] = 0.;
                for j in 1..ny {
                    let (a, b) = (h[(j - 1) * nx + i], h[j * nx + i]);
                    let drive = -cosine * (b - a) / dy;
                    fy[j * nx + i] = mobility * dx * drive * cube(if drive >= 0. { a } else { b });
                }
            }
            let factor = dt / (dx * dy);
            for j in 0..ny {
                for i in 0..nx {
                    let (c, faces) = (j * nx + i, j * (nx + 1) + i);
                    let value = h[c] + factor * (fx[faces] - fx[faces + 1] + fy[c] - fy[c + nx]);
                    need(
                        value.is_finite() && value > -1e-18,
                        format_args!("thickness in cell {c}"),
                    )?;
                    next[c] = if value > 0. { value } else { 0. };
                    if i == 0 {
                        came += fx[faces] * dt;
                    }
                    if i == nx - 1 {
                        went += fx[faces + 1] * dt;
                    }
                }
            }
            h.copy_from_slice(&next);
            let reached = if dt == seconds - elapsed {
                seconds
            } else {
                elapsed + dt
            };
            need(reached > elapsed, "substep clock")?;
            elapsed = reached;
        }
        let state = &mut self.state;
        state.thickness = h;
        state.tick += 1;
        state.time += seconds;
        state.entered += came;
        state.left += went;
        state.exchanged += received;
        Ok(Receipt {
            tick: state.tick,
            time: state.time,
            substeps,
            inflow: came,
            outflow: went,
            exchange: received,
            ledger: self.ledger(),
        })
    }
    pub fn ledger(&self) -> Ledger {
        let state = &self.state;
        let held = volume(&state.thickness, self.dx, self.dy);
        Ledger {
            volume: held,
            entered: state.entered,
            left: state.left,
            exchanged: state.exchanged,
            residual: held - (state.initial + state.entered - state.left + state.exchanged),
        }
    }
    /// The checkpoint that the web package writes, its thickness as a list.
    pub fn checkpoint(&self) -> Value {
        let state = &self.state;
        object(vec![
            ("format", text(THIN_FILM_FORMAT)),
            ("config", text(&self.config)),
            ("tick", count(state.tick as usize)),
            ("time", Value::Number(state.time)),
            ("entered", Value::Number(state.entered)),
            ("left", Value::Number(state.left)),
            ("exchanged", Value::Number(state.exchanged)),
            ("initial", Value::Number(state.initial)),
            ("thickness", list(state.thickness.iter().copied())),
        ])
    }
    /// Reads a checkpoint of this same film.
    ///
    /// # Errors
    ///
    /// When it is of another one, or damaged.
    pub fn read_checkpoint(&self, saved: &Value) -> Result<State, Error> {
        let named = |key: &str| saved.get(key).and_then(Value::text);
        need(
            named("format") == Some(THIN_FILM_FORMAT) && named("config") == Some(&self.config),
            "checkpoint",
        )?;
        let of = |key: &str, low: f64, high: f64| number(saved.get(key), low, high);
        let ledger = || {
            Some(State {
                tick: saved.get("tick")?.whole(0, i64::from(u32::MAX))? as u32,
                time: of("time", 0., 9_007_199_254_740_991.)?,
                entered: of("entered", 0., 1e12)?,
                left: of("left", 0., 1e12)?,
                initial: of("initial", 0., 1e12)?,
                // One written before films could exchange with anything has exchanged nothing.
                exchanged: if saved.get("exchanged").is_some() {
                    of("exchanged", -1e12, 1e12)?
                } else {
                    0.
                },
                thickness: Vec::new(),
            })
        };
        let Some(mut state) = ledger() else {
            return wrong("checkpoint ledger");
        };
        let each = saved.get("thickness").and_then(Value::list).unwrap_or(&[]);
        need(
            each.len() == self.state.thickness.len(),
            "checkpoint thickness",
        )?;
        for (i, h) in each.iter().enumerate() {
            let h = number(Some(h), 0., 10.);
            need(h.is_some(), format_args!("checkpoint thickness[{i}]"))?;
            state.thickness.push(h.unwrap_or(0.));
        }
        Ok(state)
    }
}
