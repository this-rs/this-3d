//! Prescribed virtual rain deposit -> existing native film + porous transfer.
//! Contact is an externally supplied fixture event, not collision detection.
//! Equivalent spherical volume is not a prediction of drop shape or wetting.
use std::collections::BTreeSet;
use std::f64::consts::PI;
use this_3d_lattice::{Config, LinkSpec, Network, Quantity, Scheme};
use this_3d_liquid::{
    film::{self, Film},
    liquids::{BodyState, FilmSide, FilmState, MediumSide, Soaking},
    medium::{self, Medium},
    sides::LIQUID,
    tray::FineTray,
};

fn supplied_volume(radii: &[(u32, f64)], confirmed_contact: bool) -> Option<f64> {
    if !confirmed_contact || radii.is_empty() {
        return None;
    }
    let mut ids = BTreeSet::new();
    let mut volume = 0.0;
    for &(id, radius_m) in radii {
        if !ids.insert(id) || !radius_m.is_finite() || !(0.0..=0.01).contains(&radius_m) || radius_m == 0.0 {
            return None;
        }
        volume += 4.0 * PI / 3.0 * radius_m.powi(3);
    }
    volume.is_finite().then_some(volume)
}

#[test]
fn prescribed_merge_and_native_deposit_conserve_volume() {
    // Analytic independent equivalent-radius identity, not a contact law.
    let r1: f64 = 0.0007;
    let r2: f64 = 0.0009;
    let volume = supplied_volume(&[(1, r1), (2, r2)], true).unwrap();
    let equivalent = (volume * 3.0 / (4.0 * PI)).cbrt();
    assert!((equivalent.powi(3) - r1.powi(3) - r2.powi(3)).abs() < 1e-23);
    assert!(equivalent > r1.max(r2));
    assert!(supplied_volume(&[(1, r1), (1, r2)], true).is_none());
    assert!(supplied_volume(&[(1, r1), (2, r2)], false).is_none());
    assert!(supplied_volume(&[(1, f64::NAN)], true).is_none());

    let mut spec = film::Spec::new(4, 4, 0.04, 0.04, 1e-6);
    spec.gravity = 0.0;
    let mut film = Film::new(spec).unwrap();
    let old = film.state().clone();
    assert!(film.advance(0.001, &[(5, volume), (5, volume)], None).is_err());
    assert_eq!(film.state(), &old);
    assert!(film.advance(0.001, &[(5, -volume)], None).is_err());
    assert_eq!(film.state(), &old);
    let receipt = film.advance(0.001, &[(5, volume)], None).unwrap();
    assert!((receipt.ledger.volume - volume).abs() < 1e-18);
    assert!((receipt.ledger.exchanged - volume).abs() < 1e-18);
    assert!(receipt.ledger.residual.abs() < 1e-18);
}

/// Actual native FilmSide/MediumSide/Soaking network with a prescribed initial
/// patch of captured water. Porous constants are virtual diagnostic inputs,
/// not parameters of Iris's skin, hair, Jersey or cotton.
fn coupled(captured: f64, permeability: f64) -> (f64, f64, f64) {
    let tray = FineTray { nx: 12, layers: 4, dt: 0.01 };
    let mut spec = tray.film();
    spec.inflow = 0.0;
    spec.outlet = None;
    spec.viscosity = 1e-6;
    spec.tension = 7.2e-5; // surface tension over density, near ambient water
    let area = spec.length * spec.width / (spec.nx * spec.ny) as f64;
    let cell = 6 + 3 * spec.nx; // inside the actual porous footprint
    spec.thickness[cell] = captured / area;

    let mut porous = tray.slab();
    porous.density = 1000.0;
    porous.viscosity = 0.001;
    porous.permeability = [permeability; 3];
    let mut network = Network::new(Config {
        dt: tray.dt,
        quantities: vec![Quantity { name: LIQUID.to_owned(), unit: "m³".to_owned(), components: 1 }],
        sides: vec![
            Box::new(FilmSide::new("film", spec.clone(), tray.dt, 1000.0, &[], "rain-fixture").unwrap()),
            Box::new(MediumSide::new("body", porous.clone(), tray.dt, "rain-fixture").unwrap()),
        ],
        links: vec![LinkSpec {
            between: ["film".to_owned(), "body".to_owned()],
            quantities: vec![LIQUID.to_owned()],
            law: Box::new(Soaking::default()),
            after: None,
        }],
        scheme: Scheme::Explicit,
    }).unwrap();
    for _ in 0..50 {
        network.advance(network.tick(), &[], 1).unwrap();
    }
    let film_state = network.peek("film").unwrap();
    let body_state = network.peek("body").unwrap();
    let film_state = film_state.downcast_ref::<FilmState>().unwrap();
    let body_state = body_state.downcast_ref::<BodyState>().unwrap();
    let mut film = Film::new(spec).unwrap();
    let mut body = Medium::new(porous).unwrap();
    film.set(&film_state.film);
    body.set(&body_state.body);
    let f = film.ledger();
    let b = body.ledger();
    let total = f.volume + b.held + f.left + f.fallen + b.dried;
    assert!((total - captured).abs() < 1e-13, "captured {captured:e}, total {total:e}");
    assert!(f.volume >= 0.0 && b.held >= 0.0 && b.held <= b.capacity);
    assert_eq!(f.entered, 0.0);
    assert_eq!(f.left, 0.0);
    assert_eq!(b.dried, 0.0);
    (f.volume, b.held, total)
}

#[test]
fn captured_rain_is_not_created_or_destroyed_by_native_soaking() {
    // Externally stipulated contacts, equal radii. Not a raindrop sampler.
    let droplets = (0..800).map(|id| (id, 0.0008)).collect::<Vec<_>>();
    let volume = supplied_volume(&droplets, true).unwrap();
    let sealed = coupled(volume, 0.0);
    let absorbent = coupled(volume, 1e-12);
    assert_eq!(sealed.1, 0.0);
    assert!(absorbent.1 > 0.0 && absorbent.1 < volume);
    assert!(absorbent.0 < sealed.0);
    println!("prescribed captured m³={volume:e}, impermeable={sealed:?}, porous={absorbent:?}");
}
