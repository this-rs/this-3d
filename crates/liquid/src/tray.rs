//! A tilted tray fed along its uphill edge, with an opening in its downhill edge
//! and a porous coupon lying on it: the twin of `web/support/tray-recipe.mjs`;
//! and the same with solvers of the second order, the twin of `trayRecipe` of
//! `web/support/spill-recipe.mjs`. Every drop is on the tray, in the coupon or
//! gone through the opening.

use crate::closures;
use crate::coupon::{self, Closure, Coupon};
use crate::film;
use crate::liquids::{BodyState, FilmSide, FilmState, MediumSide, Soaking};
use crate::math::{cosine, sine};
use crate::medium::{self, Medium};
use crate::shapes::Shape;
use crate::sides::{CapillaryUptake, CouponSide, LIQUID, ThinFilmSide, footprint};
use crate::thin_film::{self, ThinFilm};
use std::f64::consts::PI;
use this_3d_lattice::read::Error;
use this_3d_lattice::{Config, LinkSpec, Network, Quantity, Scheme};

pub const LENGTH: f64 = 0.6;
pub const WIDTH: f64 = 0.3;
/// Ten degrees.
pub const SLOPE: f64 = 10. * PI / 180.;
/// m²/s and kg/m³: a hundred times as thick as water.
pub const KINEMATIC_VISCOSITY: f64 = 1e-4;
pub const DENSITY: f64 = 1200.;
const DEPTH: f64 = 2e-3;
const POROSITY: f64 = 0.5;
const SUCTION: f64 = 3000.;

/// Which closure the coupon has.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Draws {
    Front,
    Linear,
    BrooksCorey,
}
#[derive(Clone, Debug, PartialEq)]
pub struct Tray {
    /// Cells down the tray and across it.
    pub nx: usize,
    pub ny: usize,
    /// Seconds of a tick of the network; the film steps every `film_stride` of them.
    pub dt: f64,
    pub film_stride: usize,
    pub draws: Draws,
    pub layers: usize,
    pub outlet: Option<[f64; 2]>,
    /// Of the coupon, m²: 0 shuts it.
    pub permeability: f64,
    /// Pa: 0 leaves it undriven.
    pub suction: f64,
    pub gravity: f64,
    /// m³/s.
    pub inflow: f64,
    /// Metres of film everywhere at first.
    pub thickness: f64,
    /// Where the coupon lies, in metres, from where to where.
    pub rectangle: [[f64; 2]; 2],
}
impl Default for Tray {
    fn default() -> Self {
        Tray {
            nx: 24,
            ny: 12,
            dt: 0.1,
            film_stride: 1,
            draws: Draws::Front,
            layers: 16,
            outlet: Some([0.1, 0.2]),
            permeability: 1e-12,
            suction: SUCTION,
            gravity: 9.81,
            inflow: 1e-6,
            thickness: 0.,
            rectangle: [[0.25, 0.35], [0.1, 0.2]],
        }
    }
}
/// Where the liquid is, in m³, and what is unaccounted for: round-off only.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Balance {
    pub time: f64,
    pub contained: f64,
    pub absorbed: f64,
    pub exited: f64,
    pub entered: f64,
    pub initial: f64,
    pub error: f64,
}
impl Tray {
    pub fn film(&self) -> thin_film::Spec {
        thin_film::Spec {
            nx: self.nx,
            ny: self.ny,
            length: LENGTH,
            width: WIDTH,
            slope: SLOPE,
            gravity: self.gravity,
            viscosity: KINEMATIC_VISCOSITY,
            inflow: self.inflow,
            outlet: self.outlet,
            thickness: vec![self.thickness; self.nx * self.ny],
        }
    }
    /// The coupon, and which cell of the film each of its columns lies on.
    ///
    /// # Errors
    ///
    /// When it does not lie on the tray.
    pub fn coupon(&self) -> Result<(coupon::Spec, Vec<usize>), Error> {
        let [x, y] = self.rectangle;
        let size = (LENGTH / self.nx as f64, WIDTH / self.ny as f64);
        let (cells, areas) = footprint((self.nx, self.ny), size, x, y)?;
        let (suction, layers) = (self.suction, self.layers);
        let spec = coupon::Spec {
            areas,
            thickness: DEPTH,
            porosity: POROSITY,
            permeability: self.permeability,
            viscosity: KINEMATIC_VISCOSITY * DENSITY,
            closure: match self.draws {
                Draws::Front => Closure::Front { suction },
                Draws::Linear => Closure::Linear { suction, layers },
                Draws::BrooksCorey => Closure::BrooksCorey {
                    entry: suction,
                    lambda: 2.,
                    layers,
                },
            },
        };
        Ok((spec, cells))
    }
    /// The two of them, joined. `producer` names the build whose checkpoints it writes and reads.
    ///
    /// # Errors
    ///
    /// When one of them is refused.
    pub fn network(&self, producer: &str) -> Result<Network, Error> {
        let (spec, cells) = self.coupon()?;
        let film = ThinFilmSide::new("film", self.film(), self.dt * self.film_stride as f64)?;
        let coupon = CouponSide::new("coupon", spec, &cells, self.dt, producer)?;
        Network::new(Config {
            dt: self.dt,
            quantities: vec![Quantity {
                name: LIQUID.to_owned(),
                unit: "m³".to_owned(),
                components: 1,
            }],
            sides: vec![Box::new(film), Box::new(coupon)],
            links: vec![LinkSpec {
                between: ["film".to_owned(), "coupon".to_owned()],
                quantities: vec![LIQUID.to_owned()],
                law: Box::new(CapillaryUptake::default()),
                after: None,
            }],
            scheme: Scheme::Explicit,
        })
    }
    /// Where the liquid is in a network that this tray made.
    ///
    /// # Errors
    ///
    /// When it is another network.
    pub fn balance(&self, network: &Network) -> Result<Balance, Error> {
        let other = || Error("tray: not a network of this tray".to_owned());
        let film = network.peek("film")?;
        let film = film.downcast_ref::<thin_film::State>().ok_or_else(other)?;
        let held = network.peek("coupon")?;
        let held = held.downcast_ref::<coupon::State>().ok_or_else(other)?;
        let (mut tray, mut coupon) = (ThinFilm::new(self.film())?, Coupon::new(self.coupon()?.0)?);
        tray.set(film);
        coupon.set(held);
        let (contained, absorbed) = (tray.ledger().volume, coupon.ledger().stored);
        Ok(Balance {
            time: network.time(),
            contained,
            absorbed,
            exited: film.left,
            entered: film.entered,
            initial: film.initial,
            error: contained + absorbed + film.left - film.entered - film.initial,
        })
    }
}

/// The same tray with solvers of the second order: a porous slab flush with it, 10 cm by 10 and 2 mm deep, that liquid goes
/// through in every direction. `nx` cells down it, half as many across.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct FineTray {
    pub nx: usize,
    pub layers: usize,
    /// Seconds of a tick.
    pub dt: f64,
}
impl Default for FineTray {
    fn default() -> Self {
        FineTray {
            nx: 24,
            layers: 8,
            dt: 0.1,
        }
    }
}
impl FineTray {
    pub fn film(&self) -> film::Spec {
        film::Spec {
            slope: SLOPE,
            inflow: 1e-6,
            outlet: Some([0.1, 0.2]),
            ..film::Spec::new(self.nx, self.nx / 2, LENGTH, WIDTH, KINEMATIC_VISCOSITY)
        }
    }
    pub fn slab(&self) -> medium::Spec {
        let (nx, ny) = (self.nx, self.nx / 2);
        medium::Spec {
            nx,
            ny,
            dx: LENGTH / nx as f64,
            dy: WIDTH / ny as f64,
            footprint: Some(Shape::Polygon(vec![
                [0.25, 0.1],
                [0.35, 0.1],
                [0.35, 0.2],
                [0.25, 0.2],
            ])),
            thickness: DEPTH,
            layers: self.layers,
            porosity: POROSITY,
            permeability: [1e-12; 3],
            closure: closures::Closure::brooks_corey(SUCTION, 2.),
            drying: None,
            viscosity: KINEMATIC_VISCOSITY * DENSITY,
            density: DENSITY,
            compressibility: 4.6e-10,
            gravity: [9.81 * sine(SLOPE), 0., -9.81 * cosine(SLOPE)],
            saturation: medium::Saturation::All(0.),
            drained: false,
            tolerance: 0.01,
        }
    }
    /// The two of them, joined. `producer` names the build whose checkpoints it writes and reads.
    ///
    /// # Errors
    ///
    /// When one of them is refused.
    pub fn network(&self, producer: &str) -> Result<Network, Error> {
        let film = FilmSide::new("film", self.film(), self.dt, DENSITY, &[], producer)?;
        let body = MediumSide::new("body", self.slab(), self.dt, producer)?;
        Network::new(Config {
            dt: self.dt,
            quantities: vec![Quantity {
                name: LIQUID.to_owned(),
                unit: "m³".to_owned(),
                components: 1,
            }],
            sides: vec![Box::new(film), Box::new(body)],
            links: vec![LinkSpec {
                between: ["film".to_owned(), "body".to_owned()],
                quantities: vec![LIQUID.to_owned()],
                law: Box::new(Soaking::default()),
                after: None,
            }],
            scheme: Scheme::Explicit,
        })
    }
    /// Where the liquid is in a network that this tray made.
    ///
    /// # Errors
    ///
    /// When it is another network.
    pub fn balance(&self, network: &Network) -> Result<Balance, Error> {
        let other = || Error("tray: not a network of this tray".to_owned());
        let film = network.peek("film")?;
        let film = &film.downcast_ref::<FilmState>().ok_or_else(other)?.film;
        let held = network.peek("body")?;
        let held = &held.downcast_ref::<BodyState>().ok_or_else(other)?.body;
        let (mut tray, mut slab) = (film::Film::new(self.film())?, Medium::new(self.slab())?);
        tray.set(film);
        slab.set(held);
        let (contained, absorbed) = (tray.ledger().volume, slab.ledger().held);
        Ok(Balance {
            time: network.time(),
            contained,
            absorbed,
            exited: film.left,
            entered: film.entered,
            initial: film.initial,
            error: contained + absorbed + film.left - film.entered - film.initial,
        })
    }
}
