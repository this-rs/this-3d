//! A film and a porous body as sides of a network that pass liquid to each
//! other, and the law that joins them: what lies on a body or beside it soaks
//! in, and comes back out where it is held no longer. The twins of `filmSide`,
//! `mediumSide` and `soaking` of `web/src/liquid-sides.js`.

use crate::film::{self, Film};
use crate::math::{cosine, least, sine};
use crate::medium::{self, Conditions, Each, FACINGS, Face, Facing, Medium, Proposal, Under};
use crate::sides::LIQUID;
use std::any::Any;
use std::cell::RefCell;
use std::rc::Rc;
use this_3d_json::Value;
use this_3d_lattice::read::{Error, digest, finite, list, object, only, text};
use this_3d_lattice::{Banks, Figures, Law, Side, SideState, View};

fn fail(message: impl std::fmt::Display) -> Error {
    Error(format!("liquid side: {message}"))
}
fn one(value: f64) -> Figures {
    vec![(LIQUID.to_owned(), vec![value])]
}

/// What a film hands on, when a law says so: what goes through its opening, or into its holes.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Hands {
    Edge,
    Holes,
}
/// A film: m³ for each of its cells. What it is given is `f64`, the m³/s that come in uphill in this step.
pub struct FilmSide {
    id: String,
    period: f64,
    density: f64,
    hands: Vec<Hands>,
    producer: String,
    film: Film,
    plane: Plane,
    first: Rc<FilmState>,
    latest: Rc<FilmState>,
}
/// A film, and what went through each row of its edge and into each hole in its last step.
#[derive(Clone, Debug, PartialEq)]
pub struct FilmState {
    pub film: film::State,
    pub edge: Vec<f64>,
    pub holes: Vec<f64>,
}
/// How the plane of a film lies, and what runs on it.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Plane {
    pub slope: f64,
    pub gravity: f64,
    pub viscosity: f64,
    pub slip: f64,
    /// The cosine of its slope; and its gravity along it and across it.
    pub upright: f64,
    pub down: f64,
    pub across: f64,
}
/// What a law reads of a film.
pub struct FilmView {
    pub nx: usize,
    pub ny: usize,
    pub dx: f64,
    pub dy: f64,
    pub period: f64,
    pub area: Vec<f64>,
    pub wet: Vec<bool>,
    /// Pa for each metre that it is deep.
    pub weight: f64,
    pub plane: Plane,
    pub state: Rc<FilmState>,
}
impl FilmSide {
    /// `density` in kg/m³. `producer` names the build whose checkpoints it writes and reads.
    ///
    /// # Errors
    ///
    /// When the film is not one, or a number is out of its bounds.
    pub fn new(
        id: &str,
        spec: film::Spec,
        period: f64,
        density: f64,
        hands: &[Hands],
        producer: &str,
    ) -> Result<FilmSide, Error> {
        if !finite(period, 1e-6, 60.) || !finite(density, 1., 25000.) {
            return Err(fail("invalid film side options"));
        }
        let film = Film::new(spec)?;
        let spec = film.spec();
        let upright = cosine(spec.slope);
        let plane = Plane {
            slope: spec.slope,
            gravity: spec.gravity,
            viscosity: spec.viscosity,
            slip: spec.slip,
            upright,
            down: spec.gravity * sine(spec.slope),
            across: spec.gravity * upright,
        };
        let first = Rc::new(FilmState {
            film: film.state().clone(),
            edge: vec![0.; spec.ny],
            holes: vec![0.; spec.holes.len()],
        });
        Ok(FilmSide {
            id: id.to_owned(),
            period,
            density,
            hands: hands.to_vec(),
            producer: producer.to_owned(),
            plane,
            latest: first.clone(),
            first,
            film,
        })
    }
    fn of(state: &SideState) -> Rc<FilmState> {
        let state = state.clone().downcast::<FilmState>();
        state.expect("a state of a film")
    }
    fn hold(&mut self, state: &Rc<FilmState>) {
        if !Rc::ptr_eq(state, &self.latest) {
            self.film.set(&state.film);
            self.latest = state.clone();
        }
    }
    /// What it has had through its edges and so on: for a measure.
    pub fn ledger(&mut self, state: &SideState) -> film::Ledger {
        self.hold(&FilmSide::of(state));
        self.film.ledger()
    }
}
impl Side for FilmSide {
    fn id(&self) -> &str {
        &self.id
    }
    fn observes(&self) -> &str {
        "sheet"
    }
    fn period(&self) -> f64 {
        self.period
    }
    fn exchanges(&self) -> Vec<(String, usize)> {
        let spec = self.film.spec();
        vec![(LIQUID.to_owned(), spec.nx * spec.ny)]
    }
    fn resolution(&self) -> Vec<(String, f64)> {
        let spec = self.film.spec();
        vec![
            ("period".to_owned(), self.period),
            ("nx".to_owned(), spec.nx as f64),
            ("ny".to_owned(), spec.ny as f64),
            ("dx".to_owned(), self.film.dx()),
            ("dy".to_owned(), self.film.dy()),
        ]
    }
    fn identity(&self) -> String {
        let hands = self.hands.iter().map(|hands| match hands {
            Hands::Edge => text("edge"),
            Hands::Holes => text("holes"),
        });
        digest(
            &Value::List(vec![
                text(self.film.signature()),
                Value::Number(self.density),
                Value::Number(self.period),
                Value::List(hands.collect()),
            ])
            .json(false),
        )
    }
    fn initial(&mut self) -> SideState {
        self.first.clone()
    }
    fn view(&mut self, state: &SideState, _given: Option<&dyn Any>) -> View {
        let state = FilmSide::of(state);
        self.hold(&state);
        let spec = self.film.spec();
        Rc::new(FilmView {
            nx: spec.nx,
            ny: spec.ny,
            dx: self.film.dx(),
            dy: self.film.dy(),
            period: self.period,
            area: self.film.room().to_vec(),
            wet: self.film.wet(),
            weight: self.density * self.plane.across,
            plane: self.plane,
            state,
        })
    }
    fn advance(
        &mut self,
        state: &SideState,
        received: &Banks,
        given: Option<&dyn Any>,
    ) -> Result<SideState, Error> {
        let inflow = given.map(|given| *given.downcast_ref::<f64>().expect("m³/s of inflow"));
        let mut exchange = Vec::new();
        for (cell, &by) in received.get(LIQUID).iter().enumerate() {
            if by != 0. {
                exchange.push((cell, by));
            }
        }
        self.hold(&FilmSide::of(state));
        let receipt = self.film.advance(self.period, &exchange, inflow)?;
        self.latest = Rc::new(FilmState {
            film: self.film.state().clone(),
            edge: receipt.edge,
            holes: receipt.holes,
        });
        Ok(self.latest.clone())
    }
    fn amounts(&mut self, state: &SideState) -> Option<(Figures, Figures)> {
        let state = FilmSide::of(state);
        let mut sum = 0.;
        for (room, h) in self.film.room().iter().zip(&state.film.thickness) {
            sum += room * h;
        }
        let kept = |hands: Hands, v: f64| if self.hands.contains(&hands) { 0. } else { v };
        let had = state.film.entered
            - kept(Hands::Edge, state.film.left)
            - kept(Hands::Holes, state.film.fallen);
        Some((one(sum), one(had)))
    }
    fn encode(&mut self, state: &SideState) -> Value {
        let state = FilmSide::of(state);
        self.hold(&state);
        object(vec![
            ("film", self.film.checkpoint(&self.producer)),
            ("edge", list(state.edge.iter().copied())),
            ("holes", list(state.holes.iter().copied())),
        ])
    }
    fn decode(&mut self, saved: &Value) -> Result<SideState, Error> {
        only(saved, &["film", "edge", "holes"], "film state", fail)?;
        let read = |key: &str, count: usize| {
            this_3d_lattice::read::numbers(saved.get(key), count, 0., 1e9)
                .ok_or_else(|| fail("invalid film state"))
        };
        let (edge, holes) = (
            read("edge", self.first.edge.len())?,
            read("holes", self.first.holes.len())?,
        );
        let none = Value::Null;
        let film = self
            .film
            .read_checkpoint(saved.get("film").unwrap_or(&none), &self.producer)?;
        Ok(Rc::new(FilmState { film, edge, holes }))
    }
}

/// What a body is at, and what has last been proposed to it.
struct Working {
    body: Medium,
    latest: Rc<BodyState>,
    proposed: Option<(Rc<BodyState>, usize, Proposal)>,
}
/// A porous body, and the m³ that it has had from outside the network.
#[derive(Clone, Debug, PartialEq)]
pub struct BodyState {
    pub body: medium::State,
    pub outside: f64,
}
impl Working {
    fn hold(&mut self, state: &Rc<BodyState>) {
        if !Rc::ptr_eq(state, &self.latest) {
            self.body.set(&state.body);
            self.latest = state.clone();
            self.proposed = None;
        }
    }
}
/// A porous body: m³ for each of its faces, those on top first, then those under it, then its rim. What no law passes it
/// takes from outside: what it is given is the [`Conditions`] that its faces are under besides.
pub struct MediumSide {
    id: String,
    period: f64,
    producer: String,
    start: [usize; 3],
    channels: usize,
    faces: Rc<[Vec<Face>; 3]>,
    first: Rc<BodyState>,
    working: Rc<RefCell<Working>>,
}
/// What a law reads of a porous body; and what it can ask it.
pub struct MediumView {
    pub nx: usize,
    pub ny: usize,
    pub dx: f64,
    pub dy: f64,
    pub dz: f64,
    pub period: f64,
    /// Where the faces of each side begin among its channels, and what they are.
    pub start: [usize; 3],
    pub faces: Rc<[Vec<Face>; 3]>,
    state: Rc<BodyState>,
    given: Option<Conditions>,
    /// Which conditions these are: what was proposed under others is not what will be done.
    token: usize,
    working: Rc<RefCell<Working>>,
}
/// What a law says a side is under, and what the weather adds to it.
fn under(said: &Conditions, given: Option<&Conditions>) -> Conditions {
    let mut all = Conditions::default();
    for side in FACINGS {
        let own = said.0[side as usize].as_ref();
        let more = given.and_then(|given| given.0[side as usize].as_ref());
        all.0[side as usize] = match (own, more) {
            (None, more) => more.cloned(),
            (Some(own), more) => {
                let mut both = more.cloned().unwrap_or_default();
                for (into, from) in [
                    (&mut both.pressure, &own.pressure),
                    (&mut both.share, &own.share),
                    (&mut both.drying, &own.drying),
                    (&mut both.given, &own.given),
                ] {
                    if *from != Each::None {
                        into.clone_from(from);
                    }
                }
                if own.open.is_some() {
                    both.open = own.open;
                }
                if own.pressure != Each::None || own.given != Each::None {
                    both.open = Some(own.open.unwrap_or(false));
                }
                Some(both)
            }
        };
    }
    all
}
fn token(given: Option<&dyn Any>) -> usize {
    given.map_or(0, |given| std::ptr::from_ref(given).cast::<()>().addr())
}
fn conditions_of(given: Option<&dyn Any>) -> Option<Conditions> {
    given.map(|given| {
        let given = given.downcast_ref::<Conditions>();
        given.expect("what the faces of a body are under").clone()
    })
}
impl MediumView {
    /// What would come in through each face over one of its steps, under that; and what the air would take.
    ///
    /// # Errors
    ///
    /// When it cannot be.
    pub fn asks(&self, said: &Conditions) -> Result<[Vec<f64>; 3], Error> {
        let mut working = self.working.borrow_mut();
        working.hold(&self.state);
        let proposal = working
            .body
            .propose(self.period, &under(said, self.given.as_ref()))?;
        let taken = proposal.taken.clone();
        working.proposed = Some((self.state.clone(), self.token, proposal));
        Ok(taken)
    }
}
impl MediumSide {
    /// `producer` names the build whose checkpoints it writes and reads.
    ///
    /// # Errors
    ///
    /// When the body is not one, or `period` is out of its bounds.
    pub fn new(
        id: &str,
        spec: medium::Spec,
        period: f64,
        producer: &str,
    ) -> Result<MediumSide, Error> {
        if !finite(period, 1e-6, 60.) {
            return Err(fail("invalid medium side options"));
        }
        let body = Medium::new(spec)?;
        let faces = FACINGS.map(|side| body.faces(side).to_vec());
        let start = [0, faces[0].len(), faces[0].len() + faces[1].len()];
        let first = Rc::new(BodyState {
            body: body.state().clone(),
            outside: 0.,
        });
        Ok(MediumSide {
            id: id.to_owned(),
            period,
            producer: producer.to_owned(),
            channels: start[2] + faces[2].len(),
            start,
            faces: Rc::new(faces),
            working: Rc::new(RefCell::new(Working {
                body,
                latest: first.clone(),
                proposed: None,
            })),
            first,
        })
    }
    fn of(state: &SideState) -> Rc<BodyState> {
        let state = state.clone().downcast::<BodyState>();
        state.expect("a state of a porous body")
    }
    pub fn ledger(&mut self, state: &SideState) -> medium::Ledger {
        let mut working = self.working.borrow_mut();
        working.hold(&MediumSide::of(state));
        working.body.ledger()
    }
}
impl Side for MediumSide {
    fn id(&self) -> &str {
        &self.id
    }
    fn observes(&self) -> &str {
        "body"
    }
    fn period(&self) -> f64 {
        self.period
    }
    fn exchanges(&self) -> Vec<(String, usize)> {
        vec![(LIQUID.to_owned(), self.channels)]
    }
    fn resolution(&self) -> Vec<(String, f64)> {
        let working = self.working.borrow();
        vec![
            ("period".to_owned(), self.period),
            ("columns".to_owned(), working.body.columns() as f64),
            ("layers".to_owned(), working.body.spec().layers as f64),
        ]
    }
    fn identity(&self) -> String {
        let working = self.working.borrow();
        let own = [text(working.body.signature()), Value::Number(self.period)];
        digest(&Value::List(own.to_vec()).json(false))
    }
    fn initial(&mut self) -> SideState {
        self.first.clone()
    }
    fn view(&mut self, state: &SideState, given: Option<&dyn Any>) -> View {
        let working = self.working.borrow();
        let spec = working.body.spec();
        Rc::new(MediumView {
            nx: spec.nx,
            ny: spec.ny,
            dx: spec.dx,
            dy: spec.dy,
            dz: working.body.dz(),
            period: self.period,
            start: self.start,
            faces: self.faces.clone(),
            state: MediumSide::of(state),
            given: conditions_of(given),
            token: token(given),
            working: self.working.clone(),
        })
    }
    fn advance(
        &mut self,
        state: &SideState,
        received: &Banks,
        given: Option<&dyn Any>,
    ) -> Result<SideState, Error> {
        let state = MediumSide::of(state);
        let received = received.get(LIQUID);
        let mut working = self.working.borrow_mut();
        working.hold(&state);
        let mut told = 0.;
        for v in received {
            told += v;
        }
        let own = |side: usize| {
            let from = self.start[side];
            &received[from..from + self.faces[side].len()]
        };
        // What it was given is what it asked for: then what it proposed is what it does. Otherwise it takes what it is given.
        let proposed = working.proposed.take().filter(|(of, token_, proposal)| {
            Rc::ptr_eq(of, &state)
                && *token_ == token(given)
                && (0..3).all(|side| proposal.taken[side] == own(side))
        });
        let proposal = if let Some((_, _, proposal)) = proposed {
            proposal
        } else {
            let more = conditions_of(given);
            let mut said = Conditions::default();
            for side in FACINGS {
                let own = own(side as usize);
                if own.iter().any(|&v| v != 0.) {
                    let besides = more
                        .as_ref()
                        .is_some_and(|more| more.0[side as usize].is_some());
                    let each = own
                        .iter()
                        .map(|&v| if v == 0. && besides { f64::NAN } else { v });
                    said.0[side as usize] = Some(Under {
                        given: Each::List(each.collect()),
                        ..Under::default()
                    });
                }
            }
            working
                .body
                .propose(self.period, &under(&said, more.as_ref()))?
        };
        let receipt = working.body.commit(proposal)?;
        let [top, bottom, rim] = receipt.came;
        let next = Rc::new(BodyState {
            body: working.body.state().clone(),
            outside: state.outside + (top + bottom + rim - told - receipt.air),
        });
        working.latest = next.clone();
        Ok(next)
    }
    fn amounts(&mut self, state: &SideState) -> Option<(Figures, Figures)> {
        let state = MediumSide::of(state);
        let mut working = self.working.borrow_mut();
        working.hold(&state);
        Some((one(working.body.ledger().held), one(state.outside)))
    }
    fn encode(&mut self, state: &SideState) -> Value {
        let state = MediumSide::of(state);
        let mut working = self.working.borrow_mut();
        working.hold(&state);
        object(vec![
            ("body", working.body.checkpoint(&self.producer)),
            ("outside", Value::Number(state.outside)),
        ])
    }
    fn decode(&mut self, saved: &Value) -> Result<SideState, Error> {
        only(saved, &["body", "outside"], "body state", fail)?;
        let outside = this_3d_lattice::read::number(saved.get("outside"), -1e12, 1e12);
        let outside = outside.ok_or_else(|| fail("invalid body state"))?;
        let none = Value::Null;
        let working = self.working.borrow();
        let body = working
            .body
            .read_checkpoint(saved.get("body").unwrap_or(&none), &self.producer)?;
        Ok(Rc::new(BodyState { body, outside }))
    }
}

/// Between a film, first, and a body cut out of the same grid, or of one that has each of its cells in the same number of
/// parts. Over each of its columns the liquid stands on its `top`; beside it, against its `rim`, as high as it is deep. The
/// body takes what it draws in under that, or what there is; where nothing is wet it lets out what it cannot hold.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Soaking {
    pub top: bool,
    pub rim: bool,
}
impl Default for Soaking {
    fn default() -> Self {
        Soaking {
            top: true,
            rim: false,
        }
    }
}
impl Law for Soaking {
    fn id(&self) -> String {
        format!("soaking/1/sheet/{}/{}", self.top, self.rim)
    }
    fn reads(&self) -> [String; 2] {
        ["sheet".to_owned(), "body".to_owned()]
    }
    fn exchange(
        &self,
        liquid: &View,
        body: &View,
        dt: f64,
        into_liquid: &mut Banks,
        into_body: &mut Banks,
        _time: f64,
    ) -> Result<Figures, Error> {
        let liquid = liquid.downcast_ref::<FilmView>().expect("a film");
        let body = body.downcast_ref::<MediumView>().expect("a porous body");
        let (nx, cells) = (liquid.nx, liquid.nx * liquid.ny);
        let deep = &liquid.state.film.thickness;
        let fine = (body.nx as f64 / nx as f64 + 0.5).floor() as usize;
        let close = |a: f64, b: f64| (a * fine as f64 / b - 1.).abs() <= 1e-9;
        if !(1..=64).contains(&fine)
            || body.nx != fine * nx
            || body.ny * nx != fine * cells
            || !close(body.dx, liquid.dx)
            || !close(body.dy, liquid.dy)
        {
            return Err(fail("the body is cut out of another grid"));
        }
        let cell_of = |c: usize| c % body.nx / fine + nx * (c / body.nx / fine);
        // How deep the liquid stands on a cell; nothing where it does not.
        let stands = |c: usize| if liquid.wet[c] { deep[c] } else { 0. };
        let mut said = Conditions::default();
        if self.top {
            let pressure = body.faces[Facing::Top as usize].iter().map(|face| {
                let c = cell_of(face.column);
                if stands(c) > 0. {
                    liquid.weight * deep[c]
                } else {
                    f64::NAN
                }
            });
            said.0[Facing::Top as usize] = Some(Under {
                pressure: Each::List(pressure.collect()),
                open: Some(true),
                ..Under::default()
            });
        }
        if self.rim {
            let faces = &body.faces[Facing::Rim as usize];
            let mut share = vec![0.; faces.len()];
            let mut pressure = vec![f64::NAN; faces.len()];
            for (i, face) in faces.iter().enumerate() {
                let stands = face.over.map_or(0., |over| stands(cell_of(over)));
                let high = stands - face.layer as f64 * body.dz;
                // Of a layer that is wet in part, the part that is.
                if high > 0. {
                    share[i] = least(1., high / body.dz);
                    pressure[i] = liquid.weight * (high - least(high, body.dz) / 2.);
                }
            }
            said.0[Facing::Rim as usize] = Some(Under {
                pressure: Each::List(pressure),
                share: Each::List(share),
                open: Some(true),
                ..Under::default()
            });
        }
        let taken = body.asks(&said)?;
        let mut wanted = vec![0.; cells];
        let mut rows = Vec::new();
        for side in [Facing::Top, Facing::Rim] {
            if said.0[side as usize].is_none() {
                continue;
            }
            let faces = &body.faces[side as usize];
            for (i, (&v, face)) in taken[side as usize].iter().zip(faces).enumerate() {
                let under = if side == Facing::Top {
                    Some(face.column)
                } else {
                    face.over
                };
                let Some(c) = under.map(cell_of).filter(|_| v != 0.) else {
                    continue;
                };
                rows.push((body.start[side as usize] + i, c, v));
                if v > 0. {
                    wanted[c] += v;
                }
            }
        }
        let part = dt / body.period;
        let (into, to) = (into_liquid.bank(LIQUID), into_body.bank(LIQUID));
        for (face, c, v) in rows {
            // No more than there is over the cell; of what several faces want of it, each its share.
            let share = if v > 0. {
                least(1., deep[c] * liquid.area[c] / wanted[c])
            } else {
                1.
            };
            let gone = v * share * part;
            to[face] += gone;
            into[c] -= gone;
        }
        Ok(Figures::new())
    }
}
