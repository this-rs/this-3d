//! A film and a coupon as sides of a network, and the law that joins them: the
//! twins of `thinFilmSide`, `porousCouponSide`, `capillaryUptake` and
//! `couponFootprint` of `web/src/coupling-sides.js`.

use crate::coupon::{self, Coupon};
use crate::math::{least, most};
use crate::thin_film::{self, ThinFilm};
use std::any::Any;
use std::rc::Rc;
use this_3d_json::Value;
use this_3d_lattice::read::{Error, digest, finite, list, written};
use this_3d_lattice::{Banks, Figures, Law, Side, SideState, View};

/// What passes between liquids: a quantity in m³.
pub const LIQUID: &str = "liquid volume";

pub(crate) fn fail(message: impl std::fmt::Display) -> Error {
    Error(format!("coupling side: {message}"))
}
fn one(quantity: &str, value: f64) -> Figures {
    vec![(quantity.to_owned(), vec![value])]
}
fn wrong_period(period: f64) -> bool {
    !finite(period, 1e-6, 60.)
}

/// A thin film: m³ for each of its cells. What goes through its own edges it takes from outside the network.
pub struct ThinFilmSide {
    id: String,
    period: f64,
    film: ThinFilm,
    first: Rc<thin_film::State>,
    latest: Rc<thin_film::State>,
}
/// What a law reads of a thin film.
pub struct ThinFilmView {
    pub nx: usize,
    pub ny: usize,
    pub dx: f64,
    pub dy: f64,
    pub cell_area: f64,
    pub period: f64,
    pub film: Rc<thin_film::State>,
}
impl ThinFilmSide {
    /// # Errors
    ///
    /// When the film is not one, or `period` is not 1e-6 to 60 s.
    pub fn new(id: &str, spec: thin_film::Spec, period: f64) -> Result<ThinFilmSide, Error> {
        if wrong_period(period) {
            return Err(fail("invalid film side options"));
        }
        let film = ThinFilm::new(spec)?;
        let first = Rc::new(film.state().clone());
        Ok(ThinFilmSide {
            id: id.to_owned(),
            period,
            film,
            latest: first.clone(),
            first,
        })
    }
    fn of(state: &SideState) -> Rc<thin_film::State> {
        let state = state.clone().downcast::<thin_film::State>();
        state.expect("a state of a thin film")
    }
    fn hold(&mut self, state: &Rc<thin_film::State>) {
        if !Rc::ptr_eq(state, &self.latest) {
            self.film.set(state);
            self.latest = state.clone();
        }
    }
}
impl Side for ThinFilmSide {
    fn id(&self) -> &str {
        &self.id
    }
    fn observes(&self) -> &str {
        "m"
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
        digest(&format!("{}:{}", self.film.config(), written(self.period)))
    }
    fn initial(&mut self) -> SideState {
        self.first.clone()
    }
    fn view(&mut self, state: &SideState, _given: Option<&dyn Any>) -> View {
        let (spec, dx, dy) = (self.film.spec(), self.film.dx(), self.film.dy());
        Rc::new(ThinFilmView {
            nx: spec.nx,
            ny: spec.ny,
            dx,
            dy,
            cell_area: dx * dy,
            period: self.period,
            film: ThinFilmSide::of(state),
        })
    }
    fn advance(
        &mut self,
        state: &SideState,
        received: &Banks,
        _given: Option<&dyn Any>,
    ) -> Result<SideState, Error> {
        let mut exchange = Vec::new();
        for (cell, &by) in received.get(LIQUID).iter().enumerate() {
            if by != 0. {
                exchange.push((cell, by));
            }
        }
        self.hold(&ThinFilmSide::of(state));
        self.film.advance(self.period, &exchange)?;
        self.latest = Rc::new(self.film.state().clone());
        Ok(self.latest.clone())
    }
    fn amounts(&mut self, state: &SideState) -> Option<(Figures, Figures)> {
        let state = ThinFilmSide::of(state);
        let mut sum = 0.;
        for h in &state.thickness {
            sum += h;
        }
        let held = sum * (self.film.dx() * self.film.dy());
        Some((one(LIQUID, held), one(LIQUID, state.entered - state.left)))
    }
    fn encode(&mut self, state: &SideState) -> Value {
        self.hold(&ThinFilmSide::of(state));
        self.film.checkpoint()
    }
    fn decode(&mut self, saved: &Value) -> Result<SideState, Error> {
        Ok(Rc::new(self.film.read_checkpoint(saved)?))
    }
}

/// A coupon whose column `i` lies on cell `cells[i]` of a film: m³ for each column.
pub struct CouponSide {
    id: String,
    period: f64,
    producer: String,
    cells: Rc<[usize]>,
    coupon: Coupon,
    first: Rc<coupon::State>,
    latest: Rc<coupon::State>,
}
/// What a law reads of a coupon: what each column would take in one of its periods from a face kept wet.
pub struct CouponView {
    pub cells: Rc<[usize]>,
    pub period: f64,
    pub demand: Vec<f64>,
}
impl CouponSide {
    /// `producer` names the build whose checkpoints it writes and reads.
    ///
    /// # Errors
    ///
    /// When the coupon is not one, or its columns do not each lie on a cell of their own.
    pub fn new(
        id: &str,
        spec: coupon::Spec,
        cells: &[usize],
        period: f64,
        producer: &str,
    ) -> Result<CouponSide, Error> {
        if wrong_period(period) {
            return Err(fail("invalid coupon side options"));
        }
        let coupon = Coupon::new(spec)?;
        let mut apart = cells.to_vec();
        apart.sort_unstable();
        apart.dedup();
        if cells.len() != coupon.columns() || apart.len() != cells.len() {
            return Err(fail("one distinct film cell per column"));
        }
        let first = Rc::new(coupon.state().clone());
        Ok(CouponSide {
            id: id.to_owned(),
            period,
            producer: producer.to_owned(),
            cells: cells.into(),
            coupon,
            latest: first.clone(),
            first,
        })
    }
    fn of(state: &SideState) -> Rc<coupon::State> {
        let state = state.clone().downcast::<coupon::State>();
        state.expect("a state of a coupon")
    }
    fn hold(&mut self, state: &Rc<coupon::State>) {
        if !Rc::ptr_eq(state, &self.latest) {
            self.coupon.set(state);
            self.latest = state.clone();
        }
    }
}
impl Side for CouponSide {
    fn id(&self) -> &str {
        &self.id
    }
    fn observes(&self) -> &str {
        "m³"
    }
    fn period(&self) -> f64 {
        self.period
    }
    fn exchanges(&self) -> Vec<(String, usize)> {
        vec![(LIQUID.to_owned(), self.coupon.columns())]
    }
    fn resolution(&self) -> Vec<(String, f64)> {
        let layers = self.coupon.spec().closure.layers().unwrap_or(1);
        vec![
            ("period".to_owned(), self.period),
            ("columns".to_owned(), self.coupon.columns() as f64),
            ("layers".to_owned(), layers as f64),
        ]
    }
    fn identity(&self) -> String {
        let cells = list(self.cells.iter().map(|&cell| cell as f64)).json(false);
        format!(
            "{}:{}:{}",
            self.coupon.signature(),
            digest(&cells),
            written(self.period)
        )
    }
    fn initial(&mut self) -> SideState {
        self.first.clone()
    }
    fn view(&mut self, state: &SideState, _given: Option<&dyn Any>) -> View {
        self.hold(&CouponSide::of(state));
        // One that asks for too much shows no demand: the refusal comes with its step.
        let demand = self.coupon.demand(self.period);
        Rc::new(CouponView {
            cells: self.cells.clone(),
            period: self.period,
            demand: demand.unwrap_or_else(|_| vec![0.; self.cells.len()]),
        })
    }
    fn advance(
        &mut self,
        state: &SideState,
        received: &Banks,
        _given: Option<&dyn Any>,
    ) -> Result<SideState, Error> {
        self.hold(&CouponSide::of(state));
        self.coupon.advance(self.period, received.get(LIQUID))?;
        self.latest = Rc::new(self.coupon.state().clone());
        Ok(self.latest.clone())
    }
    fn amounts(&mut self, state: &SideState) -> Option<(Figures, Figures)> {
        self.hold(&CouponSide::of(state));
        Some((one(LIQUID, self.coupon.ledger().stored), one(LIQUID, 0.)))
    }
    fn encode(&mut self, state: &SideState) -> Value {
        self.hold(&CouponSide::of(state));
        self.coupon.checkpoint(&self.producer)
    }
    fn decode(&mut self, saved: &Value) -> Result<SideState, Error> {
        // Read into the working coupon, which then holds that and nothing older.
        self.coupon.restore(saved, &self.producer)?;
        self.latest = Rc::new(self.coupon.state().clone());
        Ok(self.latest.clone())
    }
}

/// Between a film, first, and a coupon that lies on it: each column takes what it asks for, or what the film holds over
/// its cell if that is less. A film thinner than `wetting`, in metres, wets nothing. Nothing goes back.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct CapillaryUptake {
    pub wetting: f64,
}
impl Default for CapillaryUptake {
    fn default() -> Self {
        CapillaryUptake { wetting: 1e-9 }
    }
}
impl Law for CapillaryUptake {
    fn id(&self) -> String {
        format!("capillary-uptake/1/{}", written(self.wetting))
    }
    fn reads(&self) -> [String; 2] {
        ["m".to_owned(), "m³".to_owned()]
    }
    fn exchange(
        &self,
        film: &View,
        coupon: &View,
        dt: f64,
        into_film: &mut Banks,
        into_coupon: &mut Banks,
        _time: f64,
    ) -> Result<Figures, Error> {
        let film = film.downcast_ref::<ThinFilmView>().expect("a thin film");
        let coupon = coupon.downcast_ref::<CouponView>().expect("a coupon");
        let (into_film, into_coupon) = (into_film.bank(LIQUID), into_coupon.bank(LIQUID));
        for (column, &cell) in coupon.cells.iter().enumerate() {
            if cell >= into_film.len() {
                return Err(fail(format!(
                    "column {column} lies on a cell the film does not have"
                )));
            }
            // Each side is read as it last was: over one of its own periods the column asks for its whole demand, and
            // the film can give all its cell holds, so each fine tick moves that share of both.
            let thickness = film.film.thickness[cell];
            if thickness < self.wetting {
                continue;
            }
            let wanted = coupon.demand[column] * dt / coupon.period;
            let held = thickness * film.cell_area * dt / film.period;
            let taken = least(wanted, held);
            if taken > 0. {
                into_coupon[column] += taken;
                into_film[cell] -= taken;
            }
        }
        Ok(Figures::new())
    }
}

/// Which cells of a film lie under a rectangle, from `x[0]` to `x[1]` down the plane and from `y[0]` to `y[1]` across it,
/// in metres; and how many m² of each.
///
/// # Errors
///
/// When the rectangle is not on the plane, or has no surface.
pub fn footprint(
    (nx, ny): (usize, usize),
    (dx, dy): (f64, f64),
    x: [f64; 2],
    y: [f64; 2],
) -> Result<(Vec<usize>, Vec<f64>), Error> {
    let sizes = 1..=65536;
    if !sizes.contains(&nx)
        || !sizes.contains(&ny)
        || !finite(dx, 1e-9, 1e6)
        || !finite(dy, 1e-9, 1e6)
    {
        return Err(fail("invalid grid"));
    }
    let span = |[from, to]: [f64; 2], size: f64| {
        finite(from, 0., size) && finite(to, 0., size) && to > from
    };
    if !span(x, nx as f64 * dx) || !span(y, ny as f64 * dy) {
        return Err(fail("the rectangle must lie on the plane and have an area"));
    }
    let (mut cells, mut areas) = (Vec::new(), Vec::new());
    for j in 0..ny {
        let across = least(y[1], (j + 1) as f64 * dy) - most(y[0], j as f64 * dy);
        // An edge that falls on a cell boundary may overlap the next cell by a rounding: that is not coverage.
        if across > 1e-9 * dy {
            for i in 0..nx {
                let along = least(x[1], (i + 1) as f64 * dx) - most(x[0], i as f64 * dx);
                if along > 1e-9 * dx {
                    cells.push(i + nx * j);
                    areas.push(along * across);
                }
            }
        }
    }
    Ok((cells, areas))
}
