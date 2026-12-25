//! Conservative shallow water on a reach or a rectangular grid.
//! The discharge components are depth times velocity, in m²/s.
use this_3d_lattice::read::Error;

mod first;
mod motion;
mod second;

pub use motion::{BedMotion, Hydrostatics};

const FILM_DEPTH: f64 = 1e-10;
const MAX_SUBSTEPS: usize = 256;

/// Each law takes a single coefficient or one per cell.
#[derive(Clone, Debug)]
pub enum Friction {
    Manning(Vec<f64>),
    Darcy(Vec<f64>),
    Laminar(Vec<f64>),
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
pub enum Side {
    MinusX,
    PlusX,
    MinusZ,
    PlusZ,
}

#[derive(Clone, Debug)]
pub struct Outlet {
    pub side: Side,
    pub index: usize,
    pub crest: f64,
    pub coefficient: f64,
}

#[derive(Clone, Debug)]
pub struct Grid {
    pub nx: usize,
    pub nz: usize,
    pub dx: f64,
    pub dz: f64,
    pub gravity: f64,
    pub reflect: bool,
    pub allow_dry: bool,
    pub order: u8,
    pub bed: Vec<f64>,
    pub motion: Option<BedMotion>,
    pub outlets: Vec<Outlet>,
    pub pull: [f64; 2],
    pub friction: Option<Friction>,
}

#[derive(Clone, Debug, PartialEq)]
pub struct State {
    pub h: Vec<f64>,
    pub x: Vec<f64>,
    pub z: Vec<f64>,
}

/// Momentum supplied over the last advance divided by fluid density, along x and z.
#[derive(Default, Debug, Clone, PartialEq)]
pub struct Balance {
    pub walls: [f64; 2],
    pub bed: [f64; 2],
    pub film: [f64; 2],
    pub friction: [f64; 2],
    pub pull: [f64; 2],
    pub exchange: [f64; 2],
    /// Cumulative outflow (m³), ordered by side and then by index.
    pub spilt: Vec<f64>,
    pub substeps: usize,
}

impl Grid {
    fn has_bed(&self) -> bool {
        self.bed.iter().any(|b| *b != self.bed[0])
    }
    fn error(&self, field: &str) -> Error {
        let dim = if self.nz == 1 { "" } else { " 2D" };
        Error(format!("Invalid shallow-water{dim} {field}"))
    }
    fn validate_cell(&self, h: f64, x: f64, z: f64) -> Result<(), Error> {
        let dry = self.allow_dry;
        let flat = self.nz == 1;
        let stagnant = if flat { 0.0 } else { FILM_DEPTH };
        let speed_ok = || {
            if flat {
                (x / h).abs() <= 1000.0 && z == 0.0
            } else {
                // Same scaling as Math.hypot with two finite arguments.
                let (u, v) = ((x / h).abs(), (z / h).abs());
                let scale = u.max(v);
                u.is_finite()
                    && v.is_finite()
                    && (scale == 0.
                        || scale * ((u / scale).powi(2) + (v / scale).powi(2)).sqrt() <= 1000.)
            }
        };
        let accepted = if dry {
            (0.0..=1e4).contains(&h)
                && if h <= stagnant {
                    x == 0.0 && z == 0.0
                } else {
                    speed_ok()
                }
        } else {
            (1e-6..=1e4).contains(&h) && speed_ok()
        };
        if accepted {
            Ok(())
        } else {
            Err(self.error(match (flat, dry) {
                (true, true) => "state bounds (nonnegative depth and admissible discharge)",
                (true, false) => "state bounds (wet depth and speed)",
                (false, true) => "nonnegative depth, dry discharge or speed bounds",
                (false, false) => "wet cell or speed bounds",
            }))
        }
    }
}

impl Grid {
    /// A one metre wide reach. Cell widths and depths are in metres.
    pub fn reach(nx: usize, dx: f64) -> Self {
        Self::new(nx, 1, dx, 1.)
    }

    /// Periodic, initially flat bed. A single row denotes a unit-width reach.
    pub fn new(nx: usize, nz: usize, dx: f64, dz: f64) -> Self {
        Self {
            nx,
            nz,
            dx,
            dz,
            gravity: 9.81,
            reflect: false,
            allow_dry: false,
            order: 1,
            bed: vec![],
            motion: None,
            outlets: vec![],
            pull: [0.; 2],
            friction: None,
        }
    }

    fn prepare(&mut self) -> Result<usize, Error> {
        let reach = self.nz == 1;
        if reach {
            if !(3..=4096).contains(&self.nx) {
                return Err(self.error("cell count"));
            }
            if !(0.001..=1e4).contains(&self.dx) || self.dz != 1. {
                return Err(self.error("cellWidth"));
            }
            if !(0.001..=100.).contains(&self.gravity) {
                return Err(self.error("gravity"));
            }
        } else {
            if !(3..=256).contains(&self.nx)
                || !(3..=256).contains(&self.nz)
                || self.nx * self.nz > 16384
            {
                return Err(self.error("grid"));
            }
            if !(0.001..=1e4).contains(&self.dx)
                || !(0.001..=1e4).contains(&self.dz)
                || !(0.001..=100.).contains(&self.gravity)
            {
                return Err(self.error("units"));
            }
        }
        let count = self.nx * self.nz;
        if !matches!(self.order, 1 | 2) {
            return Err(self.error("order"));
        }
        if self.order != 2 && self.friction.is_some() {
            return Err(self.error("friction without the second-order scheme"));
        }
        if self.motion.is_some() && self.order != 1 {
            return Err(self.error("bedMotion with the second-order scheme"));
        }
        if self.pull.iter().any(|a| !(-100.0..=100.).contains(a))
            || (self.order == 1 && self.pull != [0.; 2])
            || (reach && self.pull[1] != 0.)
        {
            return Err(self.error("pull"));
        }
        if let Some(rub) = &mut self.friction {
            let (values, limit) = match rub {
                Friction::Manning(v) => (v, 1.),
                Friction::Darcy(v) => (v, 100.),
                Friction::Laminar(v) => (v, 10.),
            };
            if values.len() == 1 {
                values.resize(count, values[0]);
            }
            if values.len() != count || values.iter().any(|v| !(0.0..=limit).contains(v)) {
                return Err(self.error("friction"));
            }
        }
        if self.outlets.len() > 64 {
            return Err(self.error("outlet count"));
        }
        for port in &self.outlets {
            let len = match port.side {
                Side::MinusX | Side::PlusX => self.nz,
                Side::MinusZ | Side::PlusZ => self.nx,
            };
            if reach
                || !self.reflect
                || !self.allow_dry
                || port.index >= len
                || !(-1e4..=1e4).contains(&port.crest)
                || !(0.0..=1.).contains(&port.coefficient)
            {
                return Err(self.error("outlet face"));
            }
        }
        let key = |port: &Outlet| (port.side, port.index);
        self.outlets.sort_unstable_by_key(key);
        if self.outlets.windows(2).any(|p| key(&p[0]) == key(&p[1])) {
            return Err(self.error("duplicate outlet face"));
        }
        if self.bed.is_empty() {
            self.bed.resize(count, 0.);
        }
        if self.bed.len() != count {
            return Err(self.error("bedElevation"));
        }
        if self.bed.iter().any(|b| !(-1e4..=1e4).contains(b)) {
            return Err(self.error("bed elevation bounds"));
        }
        if let Some(motion) = &self.motion {
            motion.validate(self)?;
        }
        Ok(count)
    }
}

/// Horizontal impulses (N·s) for one instant of a reach, applied before volume transfers.
#[derive(Clone, Copy, Debug)]
pub struct Impulses<'a> {
    pub at_time: f64,
    pub density: f64,
    pub cells: &'a [(usize, f64)],
}

#[derive(Clone, Debug)]
pub struct Water {
    grid: Grid,
    state: State,
    time: f64,
    drained: Vec<f64>,
    work: f64,
    initial_energy: f64,
}

impl Water {
    /// Cells are row-major, with x varying fastest. Empty discharge vectors mean rest.
    pub fn new(mut grid: Grid, mut state: State) -> Result<Self, Error> {
        let n = grid.prepare()?;
        if state.h.len() != n {
            return Err(grid.error("depth"));
        }
        if state.x.is_empty() {
            state.x.resize(n, 0.);
        }
        if state.z.is_empty() {
            state.z.resize(n, 0.);
        }
        if state.x.len() != n {
            return Err(grid.error(if grid.nz == 1 {
                "discharge"
            } else {
                "dischargeX"
            }));
        }
        if state.z.len() != n {
            return Err(grid.error("dischargeZ"));
        }
        for i in 0..n {
            grid.validate_cell(state.h[i], state.x[i], state.z[i])?;
        }
        let drained = vec![0.; grid.outlets.len()];
        let mut water = Self {
            grid,
            state,
            time: 0.,
            drained,
            work: 0.,
            initial_energy: 0.,
        };
        if let Some(load) = water.hydrostatics() {
            water.initial_energy = load.kinetic_energy + load.potential_energy;
        }
        Ok(water)
    }

    pub fn grid(&self) -> &Grid {
        &self.grid
    }
    pub fn state(&self) -> &State {
        &self.state
    }
    pub fn time(&self) -> f64 {
        self.time
    }
    /// Cumulative outflow in cubic metres, in the order of the prepared grid's outlets.
    pub fn outlet_volumes(&self) -> &[f64] {
        &self.drained
    }

    /// Apply (cell, cubic metres) pairs, then advance. A refused operation leaves
    /// the cells, clock and outlet ledger at their last committed values.
    pub fn advance(&mut self, seconds: f64, exchange: &[(usize, f64)]) -> Result<Balance, Error> {
        self.step(seconds, exchange, None)
    }

    pub fn advance_with_impulses(
        &mut self,
        seconds: f64,
        exchange: &[(usize, f64)],
        impulses: Impulses<'_>,
    ) -> Result<Balance, Error> {
        self.step(seconds, exchange, Some(impulses))
    }

    fn step(
        &mut self,
        seconds: f64,
        exchange: &[(usize, f64)],
        impulses: Option<Impulses<'_>>,
    ) -> Result<Balance, Error> {
        let g = &self.grid;
        let end = self.time + seconds;
        if !(1e-9..=60.).contains(&seconds)
            || (g.nz != 1 && (end <= self.time || end > 9_007_199_254_740_991.))
        {
            return Err(g.error("duration"));
        }
        if !end.is_finite() || end <= self.time {
            return Err(g.error("clock"));
        }
        if g.motion.is_some() && (!exchange.is_empty() || impulses.is_some()) {
            return Err(g.error("bedMotion cannot be combined with a horizontal impulse"));
        }
        let mut next = self.state.clone();
        let mut work = self.work;
        if let Some(input) = impulses {
            if g.nz != 1 {
                return Err(g.error("advance options"));
            }
            if input.at_time != self.time {
                return Err(g.error("impulse time (stale or invalid)"));
            }
            if !(1.0..=25_000.).contains(&input.density) {
                return Err(g.error("impulse density"));
            }
            if input.cells.is_empty() || input.cells.len() > g.nx {
                return Err(g.error("cell impulse count"));
            }
            let mut seen = vec![false; g.nx];
            for &(i, impulse) in input.cells {
                if i >= g.nx || seen[i] {
                    return Err(g.error("cell impulse index"));
                }
                if !(-1e9..=1e9).contains(&impulse) {
                    return Err(g.error("cell impulse magnitude"));
                }
                if next.h[i] < 1e-6 {
                    return Err(g.error("cell impulse requires a wet cell"));
                }
                next.x[i] += impulse / (input.density * g.dx);
                g.validate_cell(next.h[i], next.x[i], 0.)?;
                seen[i] = true;
            }
        }
        let mut result = Balance::default();
        if !exchange.is_empty() {
            result.exchange = g.exchange(&mut next, exchange)?;
        }
        // Preserve the addition order of each web scheme. The first books a
        // face at every substep, the second books the integrated flux once.
        if g.order == 1 {
            result.spilt = self.drained.clone();
            first::advance(g, &mut next, self.time, seconds, &mut result, &mut work)?;
        } else {
            result.spilt = vec![0.; self.drained.len()];
            second::advance(g, &mut next, seconds, &mut result)?;
            for (vol, previous) in result.spilt.iter_mut().zip(&self.drained) {
                *vol += previous;
            }
        }
        if !result.spilt.iter().sum::<f64>().is_finite() {
            return Err(g.error("total outlet volume"));
        }
        self.time = end;
        self.work = work;
        self.state = next;
        self.drained.clone_from(&result.spilt);
        Ok(result)
    }
}

impl Grid {
    fn exchange(&self, s: &mut State, rows: &[(usize, f64)]) -> Result<[f64; 2], Error> {
        if rows.len() > s.h.len() {
            return Err(self.error("exchange"));
        }
        let area = self.dx * self.dz;
        let mut seen = vec![false; s.h.len()];
        let mut brought = [0.; 2];
        for &(i, v) in rows {
            if i >= s.h.len() || seen[i] || !v.is_finite() {
                return Err(self.error("exchange"));
            }
            seen[i] = true;
            let had = s.h[i];
            let has = had + v / area;
            if has < -4. * f64::EPSILON * had || has > 1e4 {
                return Err(self.error(&format!(
                    "exchange: cell {i} has not got that much water, or room for it"
                )));
            }
            s.h[i] = has.max(0.);
            if v < 0. {
                let left = if s.h[i] > FILM_DEPTH {
                    s.h[i] / had
                } else {
                    0.
                };
                brought[0] -= area * s.x[i] * (1. - left);
                brought[1] -= area * s.z[i] * (1. - left);
                s.x[i] *= left;
                s.z[i] *= left;
            }
        }
        for &(i, _) in rows {
            self.validate_cell(s.h[i], s.x[i], s.z[i])?;
        }
        Ok(brought)
    }
}
