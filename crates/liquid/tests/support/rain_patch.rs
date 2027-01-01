//! Shared synthetic patch fixture; calls the real native coupled network.
use this_3d_lattice::{Config, LinkSpec, Network, Quantity, Scheme};
use this_3d_liquid::{
    film::Film,
    liquids::{BodyState, FilmSide, FilmState, MediumSide, Soaking},
    medium::Medium,
    sides::LIQUID,
    tray::FineTray,
};

#[derive(Clone, Debug)]
pub struct Measurement {
    pub film_m3: f64,
    pub held_m3: f64,
    pub left_m3: f64,
    pub fallen_m3: f64,
    pub dried_m3: f64,
    pub capacity_m3: f64,
    pub film_residual_m3: f64,
    pub pore_residual_m3: f64,
    pub entered_m3: f64,
    pub cells: usize,
    pub ticks: usize,
}

impl Measurement {
    pub fn accounted(&self) -> f64 {
        self.film_m3 + self.held_m3 + self.left_m3 + self.fallen_m3 + self.dried_m3
    }
}

/// Same metric patch at every resolution (0.30–0.35 m × 0.15–0.20 m).
/// Inputs describe a virtual effective continuum, not calibrated People.
pub fn native_patch(
    captured: f64,
    permeability: f64,
    nx: usize,
    layers: usize,
    ticks: usize,
) -> Result<Measurement, String> {
    if !captured.is_finite()
        || captured <= 0.0
        || !permeability.is_finite()
        || permeability < 0.0
        || ![12, 24, 48].contains(&nx)
        || !(4..=16).contains(&layers)
        || !(1..=50).contains(&ticks)
    {
        return Err("unqualified fixture input".into());
    }
    let failure = |e: this_3d_lattice::read::Error| e.to_string();
    let tray = FineTray {
        nx,
        layers,
        dt: 0.01,
    };
    let mut spec = tray.film();
    spec.inflow = 0.0;
    spec.outlet = None;
    spec.viscosity = 1e-6;
    spec.tension = 7.2e-5;
    let area = spec.length * spec.width / (spec.nx * spec.ny) as f64;
    let patch = (spec.ny / 2..spec.ny * 2 / 3)
        .flat_map(|y| (spec.nx / 2..spec.nx * 7 / 12).map(move |x| (x, y)))
        .map(|(x, y)| x + y * spec.nx)
        .collect::<Vec<_>>();
    let depth = captured / (area * patch.len() as f64);
    for cell in patch {
        spec.thickness[cell] = depth;
    }

    let mut porous = tray.slab();
    porous.density = 1000.0;
    porous.viscosity = 0.001;
    porous.permeability = [permeability; 3];
    let mut network = Network::new(Config {
        dt: tray.dt,
        quantities: vec![Quantity {
            name: LIQUID.to_owned(),
            unit: "m³".to_owned(),
            components: 1,
        }],
        sides: vec![
            Box::new(
                FilmSide::new("film", spec.clone(), tray.dt, 1000.0, &[], "rain-fixture")
                    .map_err(failure)?,
            ),
            Box::new(
                MediumSide::new("body", porous.clone(), tray.dt, "rain-fixture")
                    .map_err(failure)?,
            ),
        ],
        links: vec![LinkSpec {
            between: ["film".to_owned(), "body".to_owned()],
            quantities: vec![LIQUID.to_owned()],
            law: Box::new(Soaking::default()),
            after: None,
        }],
        scheme: Scheme::Explicit,
    })
    .map_err(failure)?;
    for _ in 0..ticks {
        network.advance(network.tick(), &[], 1).map_err(failure)?;
    }
    let film_state = network.peek("film").map_err(failure)?;
    let body_state = network.peek("body").map_err(failure)?;
    let film_state = film_state
        .downcast_ref::<FilmState>()
        .ok_or("wrong film state")?;
    let body_state = body_state
        .downcast_ref::<BodyState>()
        .ok_or("wrong body state")?;
    let cells = spec.nx * spec.ny * layers;
    let mut film = Film::new(spec).map_err(failure)?;
    let mut body = Medium::new(porous).map_err(failure)?;
    film.set(&film_state.film);
    body.set(&body_state.body);
    let f = film.ledger();
    let b = body.ledger();
    Ok(Measurement {
        film_m3: f.volume,
        held_m3: b.held,
        left_m3: f.left,
        fallen_m3: f.fallen,
        dried_m3: b.dried,
        capacity_m3: b.capacity,
        film_residual_m3: f.residual,
        pore_residual_m3: b.residual,
        entered_m3: f.entered,
        cells,
        ticks,
    })
}
