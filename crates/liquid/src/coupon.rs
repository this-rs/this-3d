//! A rigid porous coupon that takes liquid through one face, as columns that do
//! not know each other: the twin of `web/src/porous-coupon.js`, operation for
//! operation. Nothing leaves it. Three closures, each a stated assumption about
//! one material: a sharp front (Washburn, Green and Ampt), a constant
//! diffusivity, and Brooks and Corey's.

use crate::math::{least, most, power};
use std::fmt::Display;
use this_3d_json::Value;
use this_3d_lattice::read::{
    Error, count, digest, finite, list, number, object, only, state_codec, text, written,
    written_by,
};

pub const POROUS_FORMAT: &str = "this.porous-coupon/1";
pub const MAX_COLUMNS: usize = 4096;
pub const MAX_LAYERS: usize = 256;
pub const MAX_POROUS_SUBSTEPS: usize = 20000;
const MAX_POROUS_TICK: u32 = 0x7fff_ffff;

fn fail(message: impl Display) -> Error {
    Error(format!("porous coupon: {message}"))
}
fn refuse<T>(message: impl Display) -> Result<T, Error> {
    Err(fail(message))
}

/// What a dry material draws in with, and how it lets it through.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Closure {
    /// A sharp wet front under a constant suction, in Pa.
    Front { suction: f64 },
    /// A saturation with a constant diffusivity.
    Linear { suction: f64, layers: usize },
    BrooksCorey {
        entry: f64,
        lambda: f64,
        layers: usize,
    },
}
impl Closure {
    fn value(self) -> Value {
        match self {
            Closure::Front { suction } => object(vec![
                ("kind", text("front")),
                ("suction", Value::Number(suction)),
            ]),
            Closure::Linear { suction, layers } => object(vec![
                ("kind", text("linear")),
                ("suction", Value::Number(suction)),
                ("layers", count(layers)),
            ]),
            Closure::BrooksCorey {
                entry,
                lambda,
                layers,
            } => object(vec![
                ("kind", text("brooks-corey")),
                ("entry", Value::Number(entry)),
                ("lambda", Value::Number(lambda)),
                ("layers", count(layers)),
            ]),
        }
    }
    /// How many layers a column is told in; none for a front.
    pub fn layers(self) -> Option<usize> {
        match self {
            Closure::Front { .. } => None,
            Closure::Linear { layers, .. } | Closure::BrooksCorey { layers, .. } => Some(layers),
        }
    }
}

#[derive(Clone, Debug, PartialEq)]
pub struct Spec {
    /// The wetted face of each column, m².
    pub areas: Vec<f64>,
    pub thickness: f64,
    pub porosity: f64,
    /// m².
    pub permeability: f64,
    /// Pa·s.
    pub viscosity: f64,
    pub closure: Closure,
}
fn known<'a>(value: &'a Value, keys: &[&str], label: &str) -> Result<&'a [(String, Value)], Error> {
    only(value, keys, label, fail)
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
            "areas",
            "thickness",
            "porosity",
            "permeability",
            "viscosity",
            "closure",
        ];
        known(source, &keys, "coupon")?;
        if source.get("format").and_then(Value::text) != Some(POROUS_FORMAT) {
            return refuse(format!("expected format {POROUS_FORMAT}"));
        }
        // What is no number is out of every bound.
        let of = |source: &Value, key: &str| {
            number(source.get(key), f64::MIN, f64::MAX).unwrap_or(f64::NAN)
        };
        let areas = source.get("areas").and_then(Value::list).unwrap_or(&[]);
        let mut spec = Spec {
            areas: areas
                .iter()
                .map(|area| number(Some(area), f64::MIN, f64::MAX).unwrap_or(f64::NAN))
                .collect(),
            thickness: of(source, "thickness"),
            porosity: of(source, "porosity"),
            permeability: of(source, "permeability"),
            viscosity: of(source, "viscosity"),
            closure: Closure::Front { suction: 0. },
        };
        spec.check()?;
        let Some(closure @ Value::Pairs(_)) = source.get("closure") else {
            return refuse("expected a closure");
        };
        let layers = |closure: &Value| {
            let layers = closure.get("layers").and_then(|v| v.whole(0, 1 << 20));
            layers.unwrap_or(0) as usize
        };
        spec.closure = match closure.get("kind").and_then(Value::text) {
            Some("front") => {
                known(closure, &["kind", "suction"], "closure")?;
                Closure::Front {
                    suction: of(closure, "suction"),
                }
            }
            Some("linear") => {
                known(closure, &["kind", "suction", "layers"], "closure")?;
                Closure::Linear {
                    suction: of(closure, "suction"),
                    layers: layers(closure),
                }
            }
            Some("brooks-corey") => {
                known(closure, &["kind", "entry", "lambda", "layers"], "closure")?;
                Closure::BrooksCorey {
                    entry: of(closure, "entry"),
                    lambda: of(closure, "lambda"),
                    layers: layers(closure),
                }
            }
            _ => return refuse("closure.kind must be front, linear or brooks-corey"),
        };
        spec.check()?;
        Ok(spec)
    }
    fn check(&self) -> Result<(), Error> {
        let columns = 1..=MAX_COLUMNS;
        if !columns.contains(&self.areas.len())
            || !self.areas.iter().all(|&area| finite(area, 1e-12, 1e6))
        {
            return refuse(format!(
                "areas: 1 to {MAX_COLUMNS} wetted faces of 1e-12 to 1e6 m²"
            ));
        }
        if !finite(self.thickness, 1e-6, 10.) {
            return refuse("thickness must be 1e-6 to 10 m");
        }
        if !finite(self.porosity, 1e-4, 0.999) {
            return refuse("porosity must be 1e-4 to 0.999");
        }
        if !finite(self.permeability, 0., 1e-6) {
            return refuse("permeability must be 0 to 1e-6 m²");
        }
        if !finite(self.viscosity, 1e-6, 1e3) {
            return refuse("dynamic viscosity must be 1e-6 to 1e3 Pa·s");
        }
        let several = |layers: usize| (2..=MAX_LAYERS).contains(&layers);
        match self.closure {
            Closure::Front { suction } if !finite(suction, 0., 1e9) => {
                refuse("suction must be 0 to 1e9 Pa")
            }
            Closure::Linear { suction, layers }
                if !finite(suction, 0., 1e9) || !several(layers) =>
            {
                refuse(format!(
                    "linear closure: suction 0 to 1e9 Pa, 2 to {MAX_LAYERS} layers"
                ))
            }
            Closure::BrooksCorey {
                entry,
                lambda,
                layers,
            } if !finite(entry, 0., 1e9) || !finite(lambda, 0.1, 20.) || !several(layers) => {
                refuse(format!(
                    "Brooks-Corey closure: entry 0 to 1e9 Pa, lambda 0.1 to 20, 2 to {MAX_LAYERS} layers"
                ))
            }
            _ => Ok(()),
        }
    }
    /// How fast it goes in, m²/s, and the power of the saturation that goes with.
    fn pace(&self) -> (f64, f64) {
        let own = self.viscosity * self.porosity;
        match self.closure {
            Closure::Front { suction } | Closure::Linear { suction, .. } => {
                (self.permeability * suction / own, 0.)
            }
            Closure::BrooksCorey { entry, lambda, .. } => (
                self.permeability * entry / (self.viscosity * self.porosity * lambda),
                2. + 1. / lambda,
            ),
        }
    }
}

/// What a coupon holds, as it is between two steps.
#[derive(Clone, Debug, PartialEq)]
pub struct State {
    /// The depth that is wet, in metres, for a front; else the saturation of each layer from the wet face inward,
    /// column after column.
    pub field: Vec<f64>,
    /// m³ that each column has been handed.
    pub received: Vec<f64>,
    pub tick: u32,
    pub time: f64,
}
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Ledger {
    /// m³ held, received, and what the pores can hold in all.
    pub stored: f64,
    pub received: f64,
    pub capacity: f64,
    /// Round-off only.
    pub residual: f64,
}
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Receipt {
    pub tick: u32,
    pub time: f64,
    pub absorbed: f64,
    pub substeps: usize,
    pub ledger: Ledger,
}
struct Asked {
    dt: f64,
    next: Vec<f64>,
    demand: Vec<f64>,
    substeps: usize,
}

pub struct Coupon {
    spec: Spec,
    signature: String,
    rate: f64,
    power: f64,
    /// Numbers that a column is told by, and how deep one of them is.
    width: usize,
    dz: f64,
    front: bool,
    state: State,
    asked: Option<Asked>,
}
impl Coupon {
    /// # Errors
    ///
    /// When a number of the document is out of its bounds.
    pub fn new(spec: Spec) -> Result<Coupon, Error> {
        spec.check()?;
        let columns = spec.areas.len();
        let signature = digest(
            &Value::List(vec![
                list(spec.areas.iter().copied()),
                Value::Number(spec.thickness),
                Value::Number(spec.porosity),
                Value::Number(spec.permeability),
                Value::Number(spec.viscosity),
                spec.closure.value(),
            ])
            .json(false),
        );
        let (rate, power) = spec.pace();
        let layers = spec.closure.layers();
        let width = layers.unwrap_or(1);
        Ok(Coupon {
            signature,
            rate,
            power,
            width,
            dz: spec.thickness / width as f64,
            front: layers.is_none(),
            state: State {
                field: vec![0.; columns * width],
                received: vec![0.; columns],
                tick: 0,
                time: 0.,
            },
            asked: None,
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
        self.spec.areas.len()
    }
    pub fn state(&self) -> &State {
        &self.state
    }
    /// Puts back a state that this coupon, or its like, has been in.
    pub fn set(&mut self, state: &State) {
        self.state.clone_from(state);
        self.asked = None;
    }
    fn diffusivity(&self, saturation: f64) -> f64 {
        if self.power == 0. {
            self.rate
        } else {
            self.rate * power(saturation, self.power)
        }
    }
    fn stored(&self, field: &[f64], column: usize) -> f64 {
        let own = self.spec.areas[column] * self.spec.porosity;
        if self.front {
            return own * field[column];
        }
        let mut sum = 0.;
        for value in &field[column * self.width..(column + 1) * self.width] {
            sum += value;
        }
        own * self.dz * sum
    }
    /// One column of saturations over `seconds`, its face kept full (`wet`) or shut.
    fn diffuse(
        &self,
        values: &mut [f64],
        seconds: f64,
        wet: bool,
        substeps: &mut usize,
    ) -> Result<(), Error> {
        if self.rate == 0. {
            return Ok(());
        }
        let (layers, dz) = (self.width, self.dz);
        let mut flux = vec![0.; layers + 1];
        let mut elapsed = 0.;
        while elapsed < seconds {
            *substeps += 1;
            if *substeps > MAX_POROUS_SUBSTEPS {
                return refuse(format!(
                    "a step needs more than {MAX_POROUS_SUBSTEPS} substeps"
                ));
            }
            // No layer may overshoot: the face counts twice, at half a layer from the first centre.
            let dt = least(seconds - elapsed, 0.3 * dz * dz / self.rate);
            flux[0] = if wet {
                0.5 * (self.rate + self.diffusivity(values[0])) * (1. - values[0]) / (0.5 * dz)
            } else {
                0.
            };
            for j in 1..layers {
                let (a, b) = (values[j - 1], values[j]);
                flux[j] = 0.5 * (self.diffusivity(a) + self.diffusivity(b)) * (a - b) / dz;
            }
            flux[layers] = 0.;
            for j in 0..layers {
                let value = values[j] + dt / dz * (flux[j] - flux[j + 1]);
                values[j] = value.clamp(0., 1.);
            }
            elapsed = if dt == seconds - elapsed {
                seconds
            } else {
                elapsed + dt
            };
        }
        Ok(())
    }
    /// What a face kept wet for `dt` would give, and what it would leave: kept until the state changes.
    fn ask(&mut self, dt: f64) -> Result<(), Error> {
        if self.asked.as_ref().is_some_and(|asked| asked.dt == dt) {
            return Ok(());
        }
        let columns = self.columns();
        let mut next = self.state.field.clone();
        let mut demand = vec![0.; columns];
        let mut substeps = 0;
        for column in 0..columns {
            let before = self.stored(&self.state.field, column);
            if self.front {
                let depth = self.state.field[column];
                next[column] = if self.rate == 0. {
                    depth
                } else {
                    least(
                        (depth * depth + 2. * self.rate * dt).sqrt(),
                        self.spec.thickness,
                    )
                };
            } else {
                let own = column * self.width..(column + 1) * self.width;
                self.diffuse(&mut next[own], dt, true, &mut substeps)?;
            }
            // What the column would hold more: to be full is part of it.
            demand[column] = most(0., self.stored(&next, column) - before);
        }
        self.asked = Some(Asked {
            dt,
            next,
            demand,
            substeps,
        });
        Ok(())
    }
    /// m³ that each column would take over `dt` seconds from a face kept wet. Changes nothing.
    ///
    /// # Errors
    ///
    /// When `dt` is out of bounds or asks for too many steps.
    pub fn demand(&mut self, dt: f64) -> Result<Vec<f64>, Error> {
        lasts(dt)?;
        self.ask(dt)?;
        Ok(self.asked.as_ref().expect("just asked").demand.clone())
    }
    /// Takes exactly what each column is handed over `dt` seconds: no more than it demands, never less than nothing.
    ///
    /// # Errors
    ///
    /// When it cannot, and then nothing has changed.
    pub fn advance(&mut self, dt: f64, supplied: &[f64]) -> Result<Receipt, Error> {
        lasts(dt)?;
        if self.state.tick >= MAX_POROUS_TICK {
            return refuse("the clock is exhausted");
        }
        let columns = self.columns();
        if supplied.len() != columns {
            return refuse("one supplied volume per column");
        }
        self.ask(dt)?;
        let asked = self.asked.as_ref().expect("just asked");
        let mut result = self.state.field.clone();
        let mut substeps = asked.substeps;
        for (column, &given) in supplied.iter().enumerate() {
            if !finite(given, 0., 1e6) {
                return refuse(format!(
                    "a coupon gives nothing back: column {column} was handed {} m³",
                    written(given)
                ));
            }
            if given > asked.demand[column] * (1. + 1e-12) {
                return refuse(format!("column {column} was handed more than it can take"));
            }
            let own = column * self.width..(column + 1) * self.width;
            let face = self.spec.areas[column] * self.spec.porosity;
            if given == asked.demand[column] {
                // All it asked for: the column is the one a wet face would have left.
                result[own.clone()].copy_from_slice(&asked.next[own]);
            } else if self.front {
                result[column] =
                    least(self.state.field[column] + given / face, self.spec.thickness);
            } else {
                // Less: the liquid fills the pores from the face inward, then spreads behind a dry face.
                let values = &mut result[own];
                let mut depth = given / (face * self.dz);
                for value in values.iter_mut() {
                    if depth <= 0. {
                        break;
                    }
                    let taken = least(1. - *value, depth);
                    *value += taken;
                    depth -= taken;
                }
                self.diffuse(values, dt, false, &mut substeps)?;
            }
        }
        let mut total = 0.;
        for (received, given) in self.state.received.iter_mut().zip(supplied) {
            *received += given;
            total += given;
        }
        self.state.field = result;
        self.state.tick += 1;
        self.state.time += dt;
        self.asked = None;
        Ok(Receipt {
            tick: self.state.tick,
            time: self.state.time,
            absorbed: total,
            substeps,
            ledger: self.ledger(),
        })
    }
    /// m³ that each column holds.
    pub fn held(&self) -> Vec<f64> {
        (0..self.columns())
            .map(|column| self.stored(&self.state.field, column))
            .collect()
    }
    pub fn ledger(&self) -> Ledger {
        let (mut stored, mut received, mut capacity) = (0., 0., 0.);
        for column in 0..self.columns() {
            stored += self.stored(&self.state.field, column);
            received += self.state.received[column];
            capacity += self.spec.areas[column] * self.spec.porosity * self.spec.thickness;
        }
        Ledger {
            stored,
            received,
            capacity,
            residual: stored - received,
        }
    }
    /// The checkpoint that the web package writes, for the build that `producer` names.
    pub fn checkpoint(&self, producer: &str) -> Value {
        object(vec![
            ("format", text(POROUS_FORMAT)),
            ("producer", text(producer)),
            ("stateCodec", text(&state_codec(POROUS_FORMAT))),
            ("coupon", text(&self.signature)),
            ("tick", Value::Number(f64::from(self.state.tick))),
            ("time", Value::Number(self.state.time)),
            ("field", list(self.state.field.iter().copied())),
            ("received", list(self.state.received.iter().copied())),
        ])
    }
    /// Puts back a checkpoint of this same coupon, written by the build that `producer` names.
    ///
    /// # Errors
    ///
    /// When it is of another one, or damaged: nothing has changed.
    pub fn restore(&mut self, saved: &Value, producer: &str) -> Result<(), Error> {
        let keys = [
            "format",
            "producer",
            "stateCodec",
            "coupon",
            "tick",
            "time",
            "field",
            "received",
        ];
        known(saved, &keys, "checkpoint")?;
        if !written_by(saved, POROUS_FORMAT, producer) {
            return refuse("this checkpoint was written by another build");
        }
        if saved.get("coupon").and_then(Value::text) != Some(&self.signature) {
            return refuse("this checkpoint belongs to another coupon");
        }
        let top = if self.front { self.spec.thickness } else { 1. };
        let columns = self.columns();
        let read = || {
            Some(State {
                field: numbers(saved.get("field"), columns * self.width, top)?,
                received: numbers(saved.get("received"), columns, 1e12)?,
                tick: saved.get("tick")?.whole(0, i64::from(MAX_POROUS_TICK))? as u32,
                time: number(saved.get("time"), 0., 9_007_199_254_740_991.)?,
            })
        };
        self.state = read().ok_or_else(|| fail("invalid checkpoint"))?;
        self.asked = None;
        Ok(())
    }
}
fn numbers(value: Option<&Value>, length: usize, most: f64) -> Option<Vec<f64>> {
    this_3d_lattice::read::numbers(value, length, 0., most)
}
fn lasts(dt: f64) -> Result<(), Error> {
    if finite(dt, 1e-9, 3600.) {
        Ok(())
    } else {
        refuse("a step lasts 1e-9 to 3600 s")
    }
}
