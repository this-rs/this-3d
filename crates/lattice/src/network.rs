//! Several solvers that exchange several conserved quantities, and publish
//! together or not at all: the twin of `web/src/coupling-network.js`. With two
//! sides, one quantity and the explicit scheme it is the port of
//! `web/src/coupling-port.js`.

use crate::lattice::state_codec;
use crate::read::{Error, count, digest, finite, list, object, only, text};
use std::any::Any;
use std::rc::Rc;
use this_3d_json::Value;

pub const NETWORK_FORMAT: &str = "this.coupling-network/1";
/// All told about the origin, whoever holds it.
pub const NETWORK_UNITS: [&str; 6] = ["kg·m/s", "kg", "m³", "J", "mol", "kg·m²/s"];
const MAX_SIDES: usize = 16;
const MAX_LINKS: usize = 64;
const MAX_QUANTITIES: usize = 8;
const MAX_STRIDE: usize = 64;
const MAX_WINDOW: usize = 256;
const MAX_CHANNELS: usize = 65536;
const MAX_TICK: f64 = 2_147_483_647.;
/// How far a sum may sit from what the account says, as a share of the amounts that entered it.
const LEDGER_SHARE: f64 = 1e-9;
/// How many earlier tries the next one is mixed from, and by how much more than was asked the last of them may miss
/// when they get no nearer.
const MEMORY: usize = 6;
const GRAIN: f64 = 1e4;
const DUST: f64 = 1. / (1_u64 << 50) as f64;
const SPECK: f64 = 1e-3;
const PROBE: f64 = 1024.;

fn fail(message: impl Into<String>) -> Error {
    Error(format!("coupling network: {}", message.into()))
}
fn refuse<T>(message: impl Into<String>) -> Result<T, Error> {
    Err(fail(message))
}

/// For each place, `components` numbers side by side.
pub type Bank = Vec<f64>;
/// The banks of the quantities that a side exchanges, or a link passes, by name.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Banks(pub Vec<(String, Bank)>);
impl Banks {
    pub fn get(&self, quantity: &str) -> &[f64] {
        self.0
            .iter()
            .find(|(name, _)| name == quantity)
            .map_or(&[], |(_, bank)| bank)
    }
    /// Panics if the quantity is not passed here.
    pub fn bank(&mut self, quantity: &str) -> &mut Bank {
        let found = self.0.iter_mut().find(|(name, _)| name == quantity);
        &mut found.expect("a quantity that is passed here").1
    }
    fn clear(&mut self) {
        for (_, bank) in &mut self.0 {
            bank.fill(0.);
        }
    }
}
/// For each quantity that a side accounts for, one number for each component.
pub type Figures = Vec<(String, Vec<f64>)>;
/// A side's own value: never written to once it is handed over.
pub type SideState = Rc<dyn Any>;
/// What a law reads of a side.
pub type View = Rc<dyn Any>;

/// One solver in a network. From any state it is handed it gives the same answer, whatever it keeps for itself.
pub trait Side {
    fn id(&self) -> &str;
    fn observes(&self) -> &str;
    /// Seconds of one own step: a whole number of fine ticks.
    fn period(&self) -> f64;
    fn exchanges(&self) -> Vec<(String, usize)>;
    fn resolution(&self) -> Vec<(String, f64)>;
    fn identity(&self) -> String;
    /// It cannot be undone: it steps once in a window, when all the others have agreed.
    fn last(&self) -> bool {
        false
    }
    fn initial(&mut self) -> SideState;
    fn view(&mut self, state: &SideState, given: Option<&dyn Any>) -> View;
    /// What `view` would show `since` seconds on, given all it has been given since; none if it does not say.
    fn foresee(
        &mut self,
        _state: &SideState,
        _received: &Banks,
        _since: f64,
        _given: Option<&dyn Any>,
    ) -> Option<View> {
        None
    }
    fn foresees(&self) -> bool {
        false
    }
    fn advance(
        &mut self,
        state: &SideState,
        received: &Banks,
        given: Option<&dyn Any>,
    ) -> Result<SideState, Error>;
    /// What it holds, and what it has taken from elsewhere than the network; none for a side that gives no account.
    fn amounts(&mut self, _state: &SideState) -> Option<(Figures, Figures)> {
        None
    }
    /// How much its amounts are made of, signs aside; the amounts themselves if it does not say.
    fn scale(&mut self, _state: &SideState) -> Option<Figures> {
        None
    }
    fn encode(&mut self, state: &SideState) -> Value;
    fn decode(&mut self, saved: &Value) -> Result<SideState, Error>;
}

/// What passes between two sides: what one is given the other gives.
pub trait Law {
    fn id(&self) -> String;
    fn reads(&self) -> [String; 2];
    /// Add to `into_a` and `into_b` what each side receives. The sums must cancel, to a billionth of what moved: a law
    /// that adds many shares up in one place, where they may all but cancel, says how much that was, signs aside.
    ///
    /// # Errors
    ///
    /// When it has nothing to say of what it sees.
    fn exchange(
        &self,
        a: &View,
        b: &View,
        dt: f64,
        into_a: &mut Banks,
        into_b: &mut Banks,
        time: f64,
    ) -> Result<Figures, Error>;
}

#[derive(Clone, Debug, PartialEq)]
pub struct Quantity {
    pub name: String,
    pub unit: String,
    pub components: usize,
}
pub struct LinkSpec {
    pub between: [String; 2],
    pub quantities: Vec<String>,
    pub law: Box<dyn Law>,
    /// Read once this side has stepped, before the other does.
    pub after: Option<String>,
}
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Scheme {
    Explicit,
    Foreseen,
    Iterated {
        tolerance: f64,
        most: usize,
        weight: f64,
    },
}
impl Scheme {
    pub const ITERATED: Scheme = Scheme::Iterated {
        tolerance: 1e-12,
        most: 50,
        weight: 0.5,
    };
    fn value(self) -> Value {
        match self {
            Scheme::Explicit => object(vec![("kind", text("explicit"))]),
            Scheme::Foreseen => object(vec![("kind", text("foreseen"))]),
            Scheme::Iterated {
                tolerance,
                most,
                weight,
            } => object(vec![
                ("kind", text("iterated")),
                ("tolerance", Value::Number(tolerance)),
                ("most", count(most)),
                ("weight", Value::Number(weight)),
            ]),
        }
    }
}
pub struct Config {
    pub dt: f64,
    pub quantities: Vec<Quantity>,
    pub sides: Vec<Box<dyn Side>>,
    pub links: Vec<LinkSpec>,
    pub scheme: Scheme,
}

struct Row {
    side: Box<dyn Side>,
    id: String,
    stride: usize,
    channels: Vec<(String, usize)>,
    last: bool,
    verified: bool,
    card: Value,
}
struct Joined {
    ends: [usize; 2],
    law: Box<dyn Law>,
    after: Option<usize>,
    names: String,
    card: Value,
}
/// Where a step sets out from, what it is given, when, and the share of what the laws say after it.
type Step<'a> = (&'a [SideState], &'a [(&'a str, &'a dyn Any)], f64, f64);
/// All that laws gave, one number after the other, a share of it.
fn pour(into: &[[Banks; 2]], share: f64) -> Vec<f64> {
    into.iter()
        .flatten()
        .flat_map(|banks| &banks.0)
        .flat_map(|(_, bank)| bank.iter().map(|v| 0. + share * v))
        .collect()
}
/// For each side or link, for each quantity, one number for each component.
type Sums = Vec<Figures>;
#[derive(Clone)]
struct Tally {
    sum: Vec<f64>,
    gross: Vec<f64>,
}
struct Books {
    received: Sums,
    gross: Sums,
    passed: Sums,
}
struct Known {
    state: SideState,
    amount: Figures,
    supplied: Figures,
    scale: Figures,
}

/// What a window has passed on, and what each account missed.
#[derive(Clone, Debug, PartialEq)]
pub struct Receipt {
    pub tick: f64,
    /// For each link, what its second side received.
    pub passed: Vec<Figures>,
    /// For each side; none for one that gives no account.
    pub residual: Vec<Option<Figures>>,
    /// Of an iterated network: how many tries, and by how much, relative, the last one missed.
    pub iterations: usize,
    pub miss: f64,
}

pub struct Network {
    dt: f64,
    scheme: Scheme,
    quantities: Vec<Quantity>,
    rows: Vec<Row>,
    links: Vec<Joined>,
    window: usize,
    last: Option<usize>,
    signature: String,
    manifest: Value,
    pending: Vec<Banks>,
    into: Vec<[Banks; 2]>,
    committed: Vec<SideState>,
    known: Vec<Option<Known>>,
    tick: f64,
    passed: Sums,
    residual: Sums,
    worst: Sums,
    iterations: f64,
}

fn gcd(a: usize, b: usize) -> usize {
    if b == 0 { a } else { gcd(b, a % b) }
}
fn name(value: &str, label: &str) -> Result<(), Error> {
    let length = value.encode_utf16().count();
    if (1..=96).contains(&length) {
        Ok(())
    } else {
        refuse(format!("invalid {label}"))
    }
}
fn figure<'a>(figures: &'a Figures, quantity: &str) -> Option<&'a Vec<f64>> {
    figures
        .iter()
        .find(|(name, _)| name == quantity)
        .map(|(_, list)| list)
}
fn figures_value(figures: &Figures) -> Value {
    Value::Pairs(
        figures
            .iter()
            .map(|(name, values)| (name.clone(), list(values.iter().copied())))
            .collect(),
    )
}

impl Network {
    pub fn new(config: Config) -> Result<Network, Error> {
        let Config {
            dt,
            quantities,
            sides,
            links,
            scheme,
        } = config;
        if let Scheme::Iterated {
            tolerance,
            most,
            weight,
        } = scheme
            && (!finite(tolerance, 1e-15, 0.1)
                || !(1..=1000).contains(&most)
                || !finite(weight, 0.5, 1.))
        {
            return refuse("invalid iterated scheme");
        }
        if !finite(dt, 1e-6, 1.) {
            return refuse("dt must be 1e-6 to 1 s");
        }
        if !(1..=MAX_QUANTITIES).contains(&quantities.len()) {
            return refuse(format!("expected 1 to {MAX_QUANTITIES} quantities"));
        }
        for (at, quantity) in quantities.iter().enumerate() {
            name(&quantity.name, "quantity.name")?;
            if !NETWORK_UNITS.contains(&quantity.unit.as_str()) {
                return refuse(format!("unknown exchange unit {}", quantity.unit));
            }
            if !(1..=6).contains(&quantity.components)
                || quantities[..at]
                    .iter()
                    .any(|other| other.name == quantity.name)
            {
                return refuse(format!("invalid quantity {}", quantity.name));
            }
        }
        if !(2..=MAX_SIDES).contains(&sides.len()) {
            return refuse(format!("expected 2 to {MAX_SIDES} sides"));
        }
        let rows = sides
            .into_iter()
            .enumerate()
            .map(|(at, side)| Row::read(side, dt, &quantities, at))
            .collect::<Result<Vec<_>, _>>()?;
        if (1..rows.len()).any(|s| rows[..s].iter().any(|row| row.id == rows[s].id)) {
            return refuse("the sides need distinct ids");
        }
        if !(1..=MAX_LINKS).contains(&links.len()) {
            return refuse(format!("expected 1 to {MAX_LINKS} links"));
        }
        let mut into = Vec::new();
        let mut joined = Vec::new();
        for (at, link) in links.into_iter().enumerate() {
            let (link, names) = Joined::read(link, &rows, &quantities, at)?;
            into.push([0, 1].map(|k| rows[link.ends[k]].banks(&names, &quantities)));
            joined.push(link);
        }
        let window = rows
            .iter()
            .fold(1, |all, row| all / gcd(all, row.stride) * row.stride);
        if window > MAX_WINDOW {
            return refuse(format!(
                "the periods meet only every {window} fine ticks; at most {MAX_WINDOW}"
            ));
        }
        let mut finals = (0..rows.len()).filter(|&s| rows[s].last);
        let last = finals.next();
        if finals.next().is_some() {
            return refuse("only one side can be the last");
        }
        if let Some(s) = last {
            if rows[s].stride != window {
                return refuse(format!(
                    "{} cannot be undone: it steps once in a window",
                    rows[s].id
                ));
            }
            for link in &joined {
                if link.after.is_some_and(|k| link.ends[k] == s) {
                    return refuse(format!(
                        "nobody can wait for {}, which comes last",
                        rows[s].id
                    ));
                }
            }
        }
        if let Scheme::Iterated { .. } = scheme {
            if let Some(s) = last {
                return refuse(format!(
                    "{} cannot be undone, and an iteration tries more than once",
                    rows[s].id
                ));
            }
            if window != 1 {
                return refuse("an iterated network steps all its sides together");
            }
            if joined.iter().any(|link| link.after.is_some()) {
                return refuse(
                    "an iterated exchange is read before and after the step of both sides",
                );
            }
        }
        let manifest = object(vec![
            ("format", text(NETWORK_FORMAT)),
            ("dt", Value::Number(dt)),
            ("window", count(window)),
            ("scheme", scheme.value()),
            (
                "quantities",
                Value::List(
                    quantities
                        .iter()
                        .map(|quantity| {
                            object(vec![
                                ("name", text(&quantity.name)),
                                ("unit", text(&quantity.unit)),
                                ("components", count(quantity.components)),
                            ])
                        })
                        .collect(),
                ),
            ),
            (
                "sides",
                Value::List(rows.iter().map(|row| row.card.clone()).collect()),
            ),
            (
                "links",
                Value::List(joined.iter().map(|link| link.card.clone()).collect()),
            ),
        ]);
        let mut rows = rows;
        let committed = rows.iter_mut().map(|row| row.side.initial()).collect();
        let pending = rows.iter().map(|row| row.all(&quantities)).collect();
        let zeros = |names: &[&str]| -> Figures {
            names
                .iter()
                .map(|name| {
                    let quantity = quantities.iter().find(|q| q.name == *name);
                    (
                        (*name).to_owned(),
                        vec![0.; quantity.map_or(1, |q| q.components)],
                    )
                })
                .collect()
        };
        let of_sides: Sums = rows
            .iter()
            .map(|row| {
                zeros(
                    &row.channels
                        .iter()
                        .map(|(name, _)| name.as_str())
                        .collect::<Vec<_>>(),
                )
            })
            .collect();
        let passed = into
            .iter()
            .map(|[bank, _]| {
                zeros(
                    &bank
                        .0
                        .iter()
                        .map(|(name, _)| name.as_str())
                        .collect::<Vec<_>>(),
                )
            })
            .collect();
        Ok(Network {
            dt,
            scheme,
            known: rows.iter().map(|_| None).collect(),
            rows,
            links: joined,
            window,
            last,
            signature: digest(&manifest.json(false)),
            manifest,
            pending,
            into,
            committed,
            tick: 0.,
            passed,
            residual: of_sides.clone(),
            worst: of_sides,
            iterations: 0.,
            quantities,
        })
    }

    pub fn manifest(&self) -> &Value {
        &self.manifest
    }
    pub fn signature(&self) -> &str {
        &self.signature
    }
    /// Whole windows since the start.
    pub fn tick(&self) -> f64 {
        self.tick
    }
    /// Seconds since the start.
    pub fn time(&self) -> f64 {
        self.tick * self.window as f64 * self.dt
    }
    fn find(&self, id: &str) -> Result<usize, Error> {
        let found = self.rows.iter().position(|row| row.id == id);
        found.ok_or_else(|| fail(format!("unknown side {id}")))
    }
    /// One side's committed state.
    pub fn peek(&self, id: &str) -> Result<SideState, Error> {
        Ok(self.committed[self.find(id)?].clone())
    }
    /// One side's committed state in its own encoding.
    pub fn side(&mut self, id: &str) -> Result<Value, Error> {
        let s = self.find(id)?;
        Ok(self.rows[s].side.encode(&self.committed[s]))
    }
    /// What each link has passed from its first side to its second since the start.
    pub fn passed(&self) -> &[Figures] {
        &self.passed
    }
    /// The most that each account has missed in one window.
    pub fn worst(&self) -> &[Figures] {
        &self.worst
    }

    fn components(&self, quantity: &str) -> usize {
        self.quantities
            .iter()
            .find(|q| q.name == quantity)
            .map_or(1, |q| q.components)
    }
    /// What each of the two sides of a link gets, all channels together, and how much moved to make it up.
    fn tally(&self, index: usize) -> Result<[Vec<(String, Tally)>; 2], Error> {
        let mut out = [Vec::new(), Vec::new()];
        for (k, banks) in self.into[index].iter().enumerate() {
            for (quantity, bank) in &banks.0 {
                let components = self.components(quantity);
                let mut tally = Tally {
                    sum: vec![0.; components],
                    gross: vec![0.; components],
                };
                for c in 0..components {
                    let (mut all, mut size) = (0., 0.);
                    for amount in bank.iter().skip(c).step_by(components) {
                        all += amount;
                        size += amount.abs();
                    }
                    if !size.is_finite() {
                        return refuse("the law gave a non-finite amount");
                    }
                    tally.sum[c] = all;
                    tally.gross[c] = size;
                }
                out[k].push((quantity.clone(), tally));
            }
        }
        Ok(out)
    }
    /// One evaluation of a law: what each of the two gets in this fine tick, whose sums cancel.
    fn ask(
        &mut self,
        index: usize,
        views: [View; 2],
        time: f64,
    ) -> Result<[Vec<(String, Tally)>; 2], Error> {
        let [a, b] = &mut self.into[index];
        a.clear();
        b.clear();
        let moved = self.links[index]
            .law
            .exchange(&views[0], &views[1], self.dt, a, b, time)?;
        let mut sums = self.tally(index)?;
        // Shares that nearly cancel leave a sum no more exact than they are.
        for (quantity, list) in &moved {
            if !sums[0].iter().any(|(name, _)| name == quantity) {
                return refuse(format!("unknown field what a law adds up.{quantity}"));
            }
            if list.len() != self.components(quantity) || !list.iter().all(|v| finite(*v, 0., 1e18))
            {
                return refuse(format!(
                    "a law adds up a finite amount of {quantity} for each component, signs aside"
                ));
            }
            for (_, tally) in sums
                .iter_mut()
                .flatten()
                .filter(|(name, _)| name == quantity)
            {
                for (gross, &by) in tally.gross.iter_mut().zip(list) {
                    *gross = gross.max(by);
                }
            }
        }
        for ((quantity, one), (_, other)) in sums[0].iter().zip(&sums[1]) {
            for c in 0..one.sum.len() {
                let off = (one.sum[c] + other.sum[c]).abs();
                if off > LEDGER_SHARE * (one.gross[c] + other.gross[c]) {
                    return refuse(format!(
                        "the exchange is not conservative: {quantity} between {}",
                        self.links[index].names
                    ));
                }
            }
        }
        Ok(sums)
    }
    fn book(&self, books: &mut Books, index: usize, sums: &[Vec<(String, Tally)>; 2]) {
        for (k, bank) in sums.iter().enumerate() {
            let s = self.links[index].ends[k];
            for (quantity, tally) in bank {
                let add = |sums: &mut Figures, from: &[f64]| {
                    let slot = sums.iter_mut().find(|(name, _)| name == quantity);
                    for (sum, by) in slot.expect("a quantity of its own").1.iter_mut().zip(from) {
                        *sum += by;
                    }
                };
                add(&mut books.received[s], &tally.sum);
                add(&mut books.gross[s], &tally.gross);
                if k == 1 {
                    add(&mut books.passed[index], &tally.sum);
                }
            }
        }
    }
    fn zeros(sums: &Sums) -> Sums {
        sums.iter()
            .map(|row| {
                row.iter()
                    .map(|(name, list)| (name.clone(), vec![0.; list.len()]))
                    .collect()
            })
            .collect()
    }
    fn open_books(&self) -> Books {
        Books {
            received: Network::zeros(&self.residual),
            gross: Network::zeros(&self.residual),
            passed: Network::zeros(&self.passed),
        }
    }
    /// Of the quantities that a side exchanges, those it tells of, in the order it exchanges them.
    fn figures(&self, s: usize, told: Figures, what: &str) -> Result<Figures, Error> {
        let mut out = Vec::new();
        for (quantity, _) in &self.rows[s].channels {
            if let Some(list) = figure(&told, quantity) {
                if list.len() != self.components(quantity)
                    || !list.iter().all(|v| finite(*v, -1e18, 1e18))
                {
                    return refuse(format!(
                        "{}.{what}() is not a finite amount of {quantity}",
                        self.rows[s].id
                    ));
                }
                out.push((quantity.clone(), list.clone()));
            }
        }
        Ok(out)
    }
    fn account_of(&mut self, s: usize, state: &SideState) -> Result<Known, Error> {
        let told = self.rows[s].side.amounts(state);
        let (amount, supplied) = told.expect("a side that gives an account");
        let amount = self.figures(s, amount, "amount")?;
        let supplied = self.figures(s, supplied, "supplied")?;
        let scale = match self.rows[s].side.scale(state) {
            Some(scale) => self.figures(s, scale, "scale")?,
            None => amount.clone(),
        };
        Ok(Known {
            state: state.clone(),
            amount,
            supplied,
            scale,
        })
    }
    /// What a side holds changed by what it received and by what it says it took from elsewhere.
    fn settle(
        &mut self,
        s: usize,
        from: &SideState,
        state: &SideState,
        books: &Books,
        missed: &mut Sums,
        strict: bool,
    ) -> Result<(), Error> {
        if !self.rows[s].verified {
            return Ok(());
        }
        let was = match self.known[s].take() {
            Some(known) if Rc::ptr_eq(&known.state, from) => known,
            _ => self.account_of(s, from)?,
        };
        let is = self.account_of(s, state)?;
        for (quantity, before) in &was.amount {
            let of = |figures: &Figures| figure(figures, quantity).cloned().unwrap_or_default();
            let (after, had, has) = (of(&is.amount), of(&was.supplied), of(&is.supplied));
            let (old, new) = (of(&was.scale), of(&is.scale));
            let (received, gross) = (of(&books.received[s]), of(&books.gross[s]));
            for c in 0..before.len() {
                let outside = has[c] - had[c];
                let left = after[c] - before[c] - received[c] - outside;
                let slot = missed[s].iter_mut().find(|(name, _)| name == quantity);
                slot.expect("a quantity of its own").1[c] = left;
                let scale = old[c].abs() + new[c].abs() + gross[c] + outside.abs();
                if strict && left.abs() > LEDGER_SHARE * scale {
                    let id = &self.rows[s].id;
                    return refuse(format!("the account of {id} does not close: {quantity}"));
                }
            }
        }
        self.known[s] = Some(is);
        Ok(())
    }

    /// Step by step: each law sees each side where it is, or, foreseen, where it has got to since its last step.
    fn run(
        &mut self,
        from: &[SideState],
        books: &mut Books,
        given: &[(&str, &dyn Any)],
        start: f64,
    ) -> Result<Vec<SideState>, Error> {
        let mut staged = from.to_vec();
        let sides = self.rows.len();
        let mut made: Vec<Option<View>> = vec![None; sides];
        let mut touched = vec![false; sides];
        for bank in &mut self.pending {
            bank.clear();
        }
        for fine in 0..self.window {
            let time = start + fine as f64 * self.dt;
            if self.scheme == Scheme::Foreseen {
                for (row, made) in self.rows.iter().zip(&mut made) {
                    if row.side.foresees() {
                        *made = None;
                    }
                }
            }
            for index in 0..self.links.len() {
                if self.links[index].after.is_none() {
                    self.pass(
                        index,
                        fine,
                        time,
                        &staged,
                        &mut made,
                        &mut touched,
                        books,
                        given,
                    )?;
                }
            }
            for s in 0..sides {
                if !(fine + 1).is_multiple_of(self.rows[s].stride) || self.rows[s].last {
                    continue;
                }
                let hand = given_to(given, &self.rows[s].id);
                staged[s] = self.rows[s]
                    .side
                    .advance(&staged[s], &self.pending[s], hand)?;
                made[s] = None;
                touched[s] = false;
                self.pending[s].clear();
                for index in 0..self.links.len() {
                    let link = &self.links[index];
                    if link.after.is_some_and(|k| link.ends[k] == s) {
                        self.pass(
                            index,
                            fine,
                            time,
                            &staged,
                            &mut made,
                            &mut touched,
                            books,
                            given,
                        )?;
                    }
                }
            }
        }
        Ok(staged)
    }
    #[allow(clippy::too_many_arguments)]
    fn pass(
        &mut self,
        index: usize,
        fine: usize,
        time: f64,
        staged: &[SideState],
        made: &mut [Option<View>],
        touched: &mut [bool],
        books: &mut Books,
        given: &[(&str, &dyn Any)],
    ) -> Result<(), Error> {
        let ends = self.links[index].ends;
        for s in ends {
            if made[s].is_some() {
                continue;
            }
            let row = &mut self.rows[s];
            let (since, hand) = (fine % row.stride, given_to(given, &row.id));
            let seen = if self.scheme == Scheme::Foreseen
                && row.side.foresees()
                && (since > 0 || touched[s])
            {
                let since = since as f64 * self.dt;
                row.side.foresee(&staged[s], &self.pending[s], since, hand)
            } else {
                None
            };
            made[s] = Some(seen.unwrap_or_else(|| row.side.view(&staged[s], hand)));
        }
        let view = |s: usize| made[s].clone().expect("just made");
        let sums = self.ask(index, [view(ends[0]), view(ends[1])], time)?;
        self.book(books, index, &sums);
        for (k, s) in ends.into_iter().enumerate() {
            // A side that has already gone gives what it gave: it is booked, and nothing more happens to it.
            if self.links[index].after == Some(k) {
                continue;
            }
            for (quantity, more) in &self.into[index][k].0 {
                for (sum, by) in self.pending[s].bank(quantity).iter_mut().zip(more) {
                    *sum += by;
                }
            }
            if self.scheme == Scheme::Foreseen && self.rows[s].side.foresees() {
                touched[s] = true;
                made[s] = None;
            }
        }
        Ok(())
    }
    fn evaluate(
        &mut self,
        states: &[SideState],
        time: f64,
        given: &[(&str, &dyn Any)],
    ) -> Result<(), Error> {
        let mut made: Vec<Option<View>> = vec![None; states.len()];
        for index in 0..self.links.len() {
            let views = self.links[index].ends.map(|s| {
                let row = &mut self.rows[s];
                made[s]
                    .get_or_insert_with(|| row.side.view(&states[s], given_to(given, &row.id)))
                    .clone()
            });
            self.ask(index, views, time)?;
        }
        Ok(())
    }
    /// All together: the exchange is a share of what the laws say before the step and the rest of what they say after
    /// it, found by trying, each try mixed from the last few.
    #[allow(clippy::type_complexity)]
    fn iterate(
        &mut self,
        from: &[SideState],
        books: &mut Books,
        given: &[(&str, &dyn Any)],
        start: f64,
    ) -> Result<(Vec<SideState>, usize, f64), Error> {
        let Scheme::Iterated {
            tolerance,
            most,
            weight,
        } = self.scheme
        else {
            unreachable!("only an iterated network iterates")
        };
        self.evaluate(from, start, given)?;
        let first = pour(&self.into, 1.);
        let dust = self.dust(from, tolerance)?;
        // One pushed one way and the other the other: together, they would see nothing of each other.
        let sizes = self.into.iter().map(|ends| {
            let size = |banks: &Banks| banks.0.iter().map(|(_, bank)| bank.len()).sum::<usize>();
            [size(&ends[0]), size(&ends[1])]
        });
        let ways = sizes.flat_map(|[a, b]| {
            let one = std::iter::repeat_n(PROBE, a);
            one.chain(std::iter::repeat_n(-PROBE, b))
        });
        let nudge: Vec<f64> = ways.zip(&dust).map(|(way, dust)| way * dust).collect();
        let mut guess = first.clone();
        let (mut tries, mut best, mut idle) = (0, f64::INFINITY, 0);
        let (mut guesses, mut misses): (Vec<Vec<f64>>, Vec<Vec<f64>>) = (Vec::new(), Vec::new());
        let step = (from, given, start, weight);
        let (staged, miss) = loop {
            let (staged, short, miss) = self.attempt(&guess, &first, step)?;
            tries += 1;
            if miss < best / 2. {
                best = miss;
                idle = 0;
            } else {
                idle += 1;
            }
            if miss <= tolerance || (idle >= 3 && miss <= GRAIN * tolerance) {
                break (staged, miss);
            }
            let mut rounding = short.iter().zip(&dust).all(|(v, dust)| v.abs() <= *dust);
            if !rounding && idle >= 3 {
                // Where no law gives anything, a pinned node, nobody can be nudged.
                let nudged: Vec<f64> = guess
                    .iter()
                    .zip(&short)
                    .zip(&nudge)
                    .map(|((v, short), by)| if *v == 0. && *short == 0. { *v } else { v + by })
                    .collect();
                let (_, other, _) = self.attempt(&nudged, &first, step)?;
                let (mut left, mut made) = (0., 0.);
                for ((short, other), dust) in short.iter().zip(&other).zip(&dust) {
                    if *dust > 0. {
                        let (a, b) = (short / dust, (other - short) / dust);
                        left += a * a;
                        made += b * b;
                    }
                }
                rounding = f64::sqrt(left) <= 4. / PROBE * f64::sqrt(made);
            }
            if rounding {
                break (staged, 0.);
            }
            if tries >= most || miss.is_nan() {
                // As `toExponential` writes it: with the sign of its exponent.
                let off = format!("{miss:.1e}")
                    .replace('e', "e+")
                    .replace("e+-", "e-")
                    .replace("inf", "Infinity");
                return refuse(format!(
                    "no exchange is found in {tries} tries: it is still {off} off"
                ));
            }
            guesses.push(guess);
            misses.push(short);
            if guesses.len() > MEMORY + 1 {
                guesses.remove(0);
                misses.remove(0);
            }
            guess = mixed(&guesses, &misses);
        };
        // What was exchanged is what the sides were given, to the last digit: it is that which is booked.
        let mut at = 0;
        for (_, bank) in self
            .into
            .iter_mut()
            .flatten()
            .flat_map(|banks| &mut banks.0)
        {
            let length = bank.len();
            bank.copy_from_slice(&guess[at..at + length]);
            at += length;
        }
        for index in 0..self.links.len() {
            let sums = self.tally(index)?;
            self.book(books, index, &sums);
        }
        Ok((staged, tries, miss))
    }

    /// What the laws say once the sides have stepped with this, less this; and how much of it that is.
    fn attempt(
        &mut self,
        guess: &[f64],
        first: &[f64],
        (from, given, start, weight): Step,
    ) -> Result<(Vec<SideState>, Vec<f64>, f64), Error> {
        for bank in &mut self.pending {
            bank.clear();
        }
        let mut at = 0;
        for (link, banks) in self.links.iter().zip(&self.into) {
            for (k, banks) in banks.iter().enumerate() {
                for (quantity, list) in &banks.0 {
                    let bank = self.pending[link.ends[k]].bank(quantity);
                    for (sum, by) in bank.iter_mut().zip(&guess[at..at + list.len()]) {
                        *sum += by;
                    }
                    at += list.len();
                }
            }
        }
        let staged = self
            .rows
            .iter_mut()
            .zip(&self.pending)
            .zip(from)
            .map(|((row, bank), state)| row.side.advance(state, bank, given_to(given, &row.id)))
            .collect::<Result<Vec<_>, _>>()?;
        self.evaluate(&staged, start + self.dt, given)?;
        let mut found = pour(&self.into, weight);
        // Measured by what the laws say before and after, which may cancel.
        let (mut off, mut size) = (0., 0.);
        for (found, first) in found.iter_mut().zip(first) {
            let was = (1. - weight) * first;
            size += *found * *found + was * was;
            *found += was;
        }
        let short: Vec<f64> = found.iter().zip(guess).map(|(v, g)| v - g).collect();
        for v in &short {
            off += v * v;
        }
        let miss = if off == 0. { 0. } else { (off / size).sqrt() };
        Ok((staged, short, miss))
    }

    /// Two that come to agree pass each other next to nothing, and the last digits of what they hold are more than that:
    /// an exchange is found as well when it misses no more than those. Where the two push back hard it misses more, and
    /// what can be asked is that it be no more than another choice of those digits would make it miss. How much they are,
    /// number by number.
    fn dust(&mut self, from: &[SideState], tolerance: f64) -> Result<Vec<f64>, Error> {
        for (s, state) in from.iter().enumerate() {
            let known = self.known[s].as_ref();
            if self.rows[s].verified && !known.is_some_and(|known| Rc::ptr_eq(&known.state, state))
            {
                self.known[s] = Some(self.account_of(s, state)?);
            }
        }
        let share = DUST.max(SPECK * tolerance);
        let mut out = Vec::new();
        for (link, into) in self.links.iter().zip(&self.into) {
            for (quantity, list) in into.iter().flat_map(|banks| &banks.0) {
                let held: Vec<&Vec<f64>> = link
                    .ends
                    .iter()
                    .filter(|&&s| self.rows[s].verified)
                    .filter_map(|&s| figure(&self.known[s].as_ref()?.scale, quantity))
                    .collect();
                let components = self.components(quantity);
                out.extend((0..list.len()).map(|i| {
                    held.iter()
                        .fold(0., |sum, scale| sum + share * scale[i % components].abs())
                }));
            }
        }
        Ok(out)
    }

    /// One window, or `windows` of them published together, or a refusal that changes nothing.
    pub fn advance(
        &mut self,
        expected: f64,
        given: &[(&str, &dyn Any)],
        windows: usize,
    ) -> Result<Receipt, Error> {
        if expected != self.tick {
            return refuse(format!("stale tick: the network is at {}", self.tick));
        }
        if self.tick >= MAX_TICK - MAX_WINDOW as f64 {
            return refuse("the clock is exhausted");
        }
        for (id, _) in given {
            if self.find(id).is_err() {
                return refuse(format!("unknown field given.{id}"));
            }
        }
        if !(1..=MAX_WINDOW).contains(&windows) {
            return refuse(format!("expected 1 to {MAX_WINDOW} windows"));
        }
        if let Some(s) = self.last.filter(|_| windows > 1) {
            let id = &self.rows[s].id;
            return refuse(format!(
                "{id} cannot be undone: it goes one window at a time"
            ));
        }
        let mut passed = Network::zeros(&self.passed);
        let mut residual = Network::zeros(&self.residual);
        let mut worst = Network::zeros(&self.residual);
        let mut states = self.committed.clone();
        let (mut tries, mut miss) = (0, 0_f64);
        for k in 0..windows {
            let mut books = self.open_books();
            let mut missed = Network::zeros(&self.residual);
            let start = (self.tick + k as f64) * self.window as f64 * self.dt;
            let mut staged = if let Scheme::Iterated { .. } = self.scheme {
                let (staged, more, off) = self.iterate(&states, &mut books, given, start)?;
                tries += more;
                miss = miss.max(off);
                staged
            } else {
                self.run(&states, &mut books, given, start)?
            };
            for s in 0..self.rows.len() {
                if !self.rows[s].last {
                    self.settle(s, &states[s], &staged[s], &books, &mut missed, true)?;
                }
            }
            if let Some(s) = self.last {
                let hand = given_to(given, &self.rows[s].id);
                staged[s] = self.rows[s]
                    .side
                    .advance(&staged[s], &self.pending[s], hand)?;
                self.settle(s, &states[s], &staged[s], &books, &mut missed, false)?;
            }
            states = staged;
            add(&mut passed, &books.passed, |v| v);
            add(&mut residual, &missed, |v| v);
            for ((_, worst), (_, missed)) in worst.iter_mut().flatten().zip(missed.iter().flatten())
            {
                for (most, left) in worst.iter_mut().zip(missed) {
                    *most = most.max(left.abs());
                }
            }
        }
        // One publication: every state, the clock and the ledger.
        self.committed = states;
        self.tick += windows as f64;
        add(&mut self.passed, &passed, |v| v);
        add(&mut self.residual, &residual, |v| v);
        for ((_, most), (_, now)) in self.worst.iter_mut().flatten().zip(worst.iter().flatten()) {
            for (most, now) in most.iter_mut().zip(now) {
                *most = most.max(*now);
            }
        }
        self.iterations += tries as f64;
        Ok(Receipt {
            tick: self.tick,
            passed,
            residual: residual
                .into_iter()
                .zip(&self.rows)
                .map(|(left, row)| row.verified.then_some(left))
                .collect(),
            iterations: tries,
            miss,
        })
    }

    /// The checkpoint that the web package writes, for the build that `producer` names.
    pub fn checkpoint(&mut self, producer: &str) -> Value {
        let sides = self
            .rows
            .iter_mut()
            .zip(&self.committed)
            .map(|(row, state)| row.side.encode(state))
            .collect();
        let sums = |sums: &Sums| Value::List(sums.iter().map(figures_value).collect());
        object(vec![
            ("format", text(NETWORK_FORMAT)),
            ("producer", text(producer)),
            ("stateCodec", text(&state_codec(NETWORK_FORMAT))),
            ("network", text(&self.signature)),
            ("tick", Value::Number(self.tick)),
            ("sides", Value::List(sides)),
            (
                "ledger",
                object(vec![
                    ("passed", sums(&self.passed)),
                    ("residual", sums(&self.residual)),
                    ("worst", sums(&self.worst)),
                    ("iterations", Value::Number(self.iterations)),
                ]),
            ),
        ])
    }
    /// Puts back a checkpoint of this same network, written by the build that `producer` names, or refuses and changes nothing.
    pub fn restore(&mut self, saved: &Value, producer: &str) -> Result<(), Error> {
        let keys = [
            "format",
            "producer",
            "stateCodec",
            "network",
            "tick",
            "sides",
            "ledger",
        ];
        only(saved, &keys, "checkpoint", fail)?;
        let named = |key: &str| saved.get(key).and_then(Value::text);
        if named("format") != Some(NETWORK_FORMAT)
            || named("producer") != Some(producer)
            || named("stateCodec") != Some(&state_codec(NETWORK_FORMAT))
        {
            return refuse("this checkpoint was written by another build");
        }
        if named("network") != Some(&self.signature) {
            return refuse("this checkpoint belongs to another network");
        }
        let tick = saved.get("tick").and_then(|v| v.whole(0, MAX_TICK as i64));
        let sides = saved
            .get("sides")
            .and_then(Value::list)
            .filter(|list| list.len() == self.rows.len());
        let (Some(tick), Some(sides)) = (tick, sides) else {
            return refuse("invalid checkpoint");
        };
        let read = |key: &str, model: &Sums| -> Option<Sums> {
            let rows = saved.get("ledger")?.get(key)?.list()?;
            if rows.len() != model.len() {
                return None;
            }
            rows.iter()
                .zip(model)
                .map(|(row, model)| {
                    let Value::Pairs(pairs) = row else {
                        return None;
                    };
                    if pairs.len() != model.len() {
                        return None;
                    }
                    model
                        .iter()
                        .map(|(name, list)| {
                            crate::read::numbers(row.get(name), list.len(), -1e18, 1e18)
                                .map(|list| (name.clone(), list))
                        })
                        .collect()
                })
                .collect()
        };
        let ledger = (|| {
            let Value::Pairs(pairs) = saved.get("ledger")? else {
                return None;
            };
            let iterations = match saved.get("ledger")?.get("iterations")? {
                Value::Number(n) if finite(*n, -1e18, 1e18) => *n,
                _ => return None,
            };
            (pairs.len() == 4).then_some(())?;
            Some((
                read("passed", &self.passed)?,
                read("residual", &self.residual)?,
                read("worst", &self.worst)?,
                iterations,
            ))
        })();
        let Some((passed, residual, worst, iterations)) = ledger else {
            return refuse("invalid checkpoint ledger");
        };
        let committed = self
            .rows
            .iter_mut()
            .zip(sides)
            .map(|(row, saved)| row.side.decode(saved))
            .collect::<Result<Vec<_>, _>>()?;
        self.committed = committed;
        self.tick = tick as f64;
        self.passed = passed;
        self.residual = residual;
        self.worst = worst;
        self.iterations = iterations;
        Ok(())
    }
}
fn add(sums: &mut Sums, more: &Sums, of: impl Fn(f64) -> f64) {
    for ((_, sums), (_, more)) in sums.iter_mut().flatten().zip(more.iter().flatten()) {
        for (sum, by) in sums.iter_mut().zip(more) {
            *sum += of(*by);
        }
    }
}
fn given_to<'a>(given: &[(&str, &'a dyn Any)], id: &str) -> Option<&'a dyn Any> {
    given
        .iter()
        .find(|(name, _)| *name == id)
        .map(|(_, hand)| *hand)
}

impl Row {
    fn read(
        side: Box<dyn Side>,
        dt: f64,
        quantities: &[Quantity],
        at: usize,
    ) -> Result<Row, Error> {
        let label = format!("sides[{at}]");
        let id = side.id().to_owned();
        name(&id, &format!("{label}.id"))?;
        name(side.observes(), &format!("{label}.observes"))?;
        let period = side.period();
        if !finite(period, 1e-6, 60.) {
            return refuse(format!("invalid {label}.period"));
        }
        // As `Math.round`: a half goes up.
        let stride = (period / dt + 0.5).floor();
        if !(1. ..=MAX_STRIDE as f64).contains(&stride)
            || (stride * dt - period).abs() > 1e-12 * period
        {
            return refuse(format!(
                "{id} must step a whole number of fine ticks, at most {MAX_STRIDE}"
            ));
        }
        let channels = side.exchanges();
        if channels.is_empty() {
            return refuse(format!("invalid {label}.exchanges"));
        }
        for (quantity, count) in &channels {
            if !quantities.iter().any(|q| q.name == *quantity) {
                return refuse(format!("{id} exchanges {quantity}, the network does not"));
            }
            if !(1..=MAX_CHANNELS).contains(count) {
                return refuse(format!("invalid {label}.exchanges.{quantity}"));
            }
        }
        let resolution = side.resolution();
        if resolution.len() > 16 || !resolution.iter().all(|(_, v)| finite(*v, -1e12, 1e12)) {
            return refuse(format!("invalid {label}.resolution"));
        }
        let identity = side.identity();
        name(&identity, &format!("{label}.identity"))?;
        let last = side.last();
        let pairs = |list: Vec<(String, Value)>| Value::Pairs(list);
        let mut card = vec![
            ("id", text(&id)),
            ("observes", text(side.observes())),
            ("period", Value::Number(period)),
            ("stride", Value::Number(stride)),
            (
                "exchanges",
                pairs(
                    channels
                        .iter()
                        .map(|(name, places)| (name.clone(), count(*places)))
                        .collect(),
                ),
            ),
            (
                "resolution",
                pairs(
                    resolution
                        .into_iter()
                        .map(|(name, v)| (name, Value::Number(v)))
                        .collect(),
                ),
            ),
            ("identity", text(&identity)),
        ];
        if last {
            card.push(("last", Value::Bool(true)));
        }
        let mut row = Row {
            verified: false,
            card: object(card),
            stride: stride as usize,
            channels,
            last,
            id,
            side,
        };
        let first = row.side.initial();
        row.verified = row.side.amounts(&first).is_some();
        Ok(row)
    }
    fn banks(&self, names: &[String], quantities: &[Quantity]) -> Banks {
        let bank = |quantity: &String| {
            let places = self.channels.iter().find(|(name, _)| name == quantity);
            let own = quantities.iter().find(|q| q.name == *quantity);
            let length = places.map_or(0, |(_, n)| *n) * own.map_or(1, |q| q.components);
            (quantity.clone(), vec![0.; length])
        };
        Banks(names.iter().map(bank).collect())
    }
    fn all(&self, quantities: &[Quantity]) -> Banks {
        let names: Vec<String> = self.channels.iter().map(|(name, _)| name.clone()).collect();
        self.banks(&names, quantities)
    }
}
impl Joined {
    fn read(
        link: LinkSpec,
        rows: &[Row],
        quantities: &[Quantity],
        at: usize,
    ) -> Result<(Joined, Vec<String>), Error> {
        let label = format!("links[{at}]");
        let [a, b] = &link.between;
        let find = |id: &String| rows.iter().position(|row| row.id == *id);
        let (Some(one), Some(other)) = (find(a), find(b)) else {
            return refuse(format!("{label} joins two sides of the network"));
        };
        if one == other {
            return refuse(format!("{label} joins two sides of the network"));
        }
        let ends = [one, other];
        let names = link.quantities;
        let known = |name: &String| {
            quantities.iter().any(|q| q.name == *name)
                && ends
                    .iter()
                    .all(|&s| rows[s].channels.iter().any(|(own, _)| own == name))
        };
        if names.is_empty()
            || (1..names.len()).any(|k| names[..k].contains(&names[k]))
            || !names.iter().all(known)
        {
            return refuse(format!(
                "{label} passes a quantity that both its sides exchange"
            ));
        }
        let id = link.law.id();
        name(&id, "law.id")?;
        let reads = link.law.reads();
        for (k, read) in reads.iter().enumerate() {
            let shown = rows[ends[k]].side.observes();
            if shown != read {
                return refuse(format!(
                    "incompatible observables: {} shows {shown}, the law reads {read}",
                    link.between[k]
                ));
            }
        }
        let after = match &link.after {
            None => None,
            Some(id) => Some(
                link.between
                    .iter()
                    .position(|side| side == id)
                    .ok_or_else(|| fail(format!("{label}.after names one of its two sides")))?,
            ),
        };
        let texts = |list: &[String]| Value::List(list.iter().map(|v| text(v)).collect());
        let mut card = vec![
            ("between", texts(&link.between)),
            ("quantities", texts(&names)),
            ("law", text(&id)),
            ("reads", texts(&reads)),
        ];
        if let Some(id) = &link.after {
            card.push(("after", text(id)));
        }
        Ok((
            Joined {
                ends,
                law: link.law,
                after,
                names: link.between.join(" and "),
                card: object(card),
            },
            names,
        ))
    }
}

/// The next try (Anderson, 1965): the mix of the last few whose misses, mixed the same way, come nearest to nothing.
fn mixed(guesses: &[Vec<f64>], misses: &[Vec<f64>]) -> Vec<f64> {
    let last = guesses.len() - 1;
    let size = guesses[last].len();
    let mut shares = vec![0.; last + 1];
    shares[last] = 1.;
    if last > 0 {
        let mut basis: Vec<(Vec<f64>, Vec<f64>)> = Vec::new();
        let dot = |a: &[f64], b: &[f64]| {
            let mut on = 0.;
            for (x, y) in a.iter().zip(b) {
                on += x * y;
            }
            on
        };
        for k in (0..last).rev() {
            let mut step: Vec<f64> = misses[last]
                .iter()
                .zip(&misses[k])
                .map(|(v, w)| v - w)
                .collect();
            let mut mix = vec![0.; last + 1];
            mix[last] = 1.;
            mix[k] = -1.;
            let before = dot(&step, &step);
            for (along, parts) in &basis {
                let on = dot(&step, along);
                for (v, by) in step.iter_mut().zip(along) {
                    *v -= on * by;
                }
                for (v, by) in mix.iter_mut().zip(parts) {
                    *v -= on * by;
                }
            }
            let left = dot(&step, &step);
            if left > 1e-20 * before {
                let long = left.sqrt();
                basis.push((
                    step.iter().map(|v| v / long).collect(),
                    mix.iter().map(|v| v / long).collect(),
                ));
            }
        }
        for (along, parts) in &basis {
            let on = dot(&misses[last], along);
            for (share, by) in shares.iter_mut().zip(parts) {
                *share -= on * by;
            }
        }
    }
    let mut next = vec![0.; size];
    for (k, share) in shares.into_iter().enumerate() {
        if share != 0. {
            for (i, next) in next.iter_mut().enumerate() {
                *next += share * (guesses[k][i] + misses[k][i]);
            }
        }
    }
    next
}
