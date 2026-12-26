use this_3d::chimie::{Fuel as HearthFuel, Masses, Substance};
use this_3d::combustion::{AIR_OXYGEN, Balance, Error, Fire, Fuel, combustion};

fn close(a: f64, b: f64) {
    assert!(
        (a - b).abs() <= 2e-13 * a.abs().max(b.abs()).max(1.0),
        "{a} vs {b}"
    );
}
fn conserved(b: Balance, before: f64) {
    close(b.burned_kg + b.evaporated_kg + b.remaining_kg, before);
    close(b.oxygen_kg + b.excess_oxygen_kg, b.air_kg * AIR_OXYGEN);
    close(
        b.burned_kg + b.evaporated_kg + b.oxygen_kg,
        b.co2_kg + b.water_kg,
    );
    close(b.released_j, b.net_j + b.drying_j);
    assert!(b.excess_oxygen_kg >= 0.0 && b.remaining_kg >= 0.0 && b.net_j >= 0.0);
}

#[test]
fn one_mole_of_each_dry_fuel() {
    // Molar mass (g), moles of oxygen, carbon dioxide, and water.
    for (fuel, mass, o2, co2, h2o) in [
        (Fuel::Wood, 162.141, 6., 6., 5.),
        (Fuel::Charcoal, 12.011, 1., 1., 0.),
        (Fuel::Ethanol, 46.069, 3., 2., 3.),
        (Fuel::Methane, 16.043, 2., 1., 2.),
        (Fuel::Propane, 44.097, 5., 3., 4.),
        (Fuel::Wax, 352.691, 38., 25., 26.),
    ] {
        let b = combustion(fuel, mass / 1000., 0., None).unwrap();
        close(b.oxygen_kg * 1000., o2 * 31.998);
        close(b.co2_kg * 1000., co2 * 44.009);
        close(b.water_kg * 1000., h2o * 18.015);
        assert_eq!(b.excess_oxygen_kg, 0.);
        assert!(!b.air_limited);
        conserved(b, mass / 1000.);
    }
}

#[test]
fn dry_solids_keep_the_original_hearth_stoichiometry_and_calorific_values() {
    for (fuel, old) in [
        (Fuel::Wood, HearthFuel::Bois),
        (Fuel::Charcoal, HearthFuel::Charbon),
    ] {
        let mass = 1.5;
        let reference = old
            .combustion()
            .react(&Masses::default().with(old.substance(), mass))
            .unwrap();
        let b = combustion(fuel, mass, 0., None).unwrap();
        // Chimie's combustion air_drawn counts only reacting gas.
        close(b.oxygen_kg, reference.air_drawn);
        close(b.co2_kg, reference.made.get(Substance::Co2));
        close(b.water_kg, reference.made.get(Substance::Vapeur));
        close(b.released_j, mass * old.calorific() * 1e6);
    }
}

#[test]
fn wet_wood_short_of_air_leaves_a_proportionally_wet_reserve() {
    let full = combustion(Fuel::Wood, 1., 0.2, None).unwrap();
    let half = combustion(Fuel::Wood, 1., 0.2, Some(full.air_kg / 2.)).unwrap();
    assert!(half.air_limited);
    close(half.remaining_kg, 0.5);
    close(half.burned_kg, 0.4);
    close(half.evaporated_kg, 0.1);
    close(half.drying_j, 259_140.);
    close(half.net_j, 6_140_860.);
    conserved(half, 1.);
    let surplus = combustion(Fuel::Wood, 1., 0.2, Some(full.air_kg * 3.)).unwrap();
    close(surplus.excess_oxygen_kg, full.oxygen_kg * 2.);
    close(surplus.net_j, full.net_j);
    conserved(surplus, 1.);
}

#[test]
fn a_metered_flame_does_not_store_air_or_reignite_automatically() {
    let mut f = Fire::new(Fuel::Methane, 0.05, 0.).unwrap();
    assert!(!f.lit());
    assert_eq!(f.step(2., 1., 100.).unwrap().power_w, 0.);
    assert!(f.ignite());
    let bounded = f
        .step(1., 1., 0.01 * Fuel::Methane.properties().air_kg_per_kg)
        .unwrap();
    assert!(bounded.lit && bounded.balance.air_limited);
    close(bounded.power_w, 500_000.);
    close(f.remaining_kg(), 0.04);
    assert!(!f.step(1., 1., 0.).unwrap().lit);
    assert_eq!(f.step(1., 1., 1.).unwrap().power_w, 0.);
    assert!(f.ignite());
    let last = f.step(2., 1., 1.).unwrap();
    close(last.power_w, 1e6);
    assert!(!last.lit);
    assert!(!f.ignite());
    assert_eq!(f.remaining_kg(), 0.);
    assert!(f.totals().air_limited);
    conserved(f.totals(), 0.05);
}

#[test]
fn exact_supply_at_sixty_hz_does_not_flicker_or_require_an_extra_tick() {
    for fuel in Fuel::ALL {
        let rate = 0.001;
        let mut f = Fire::new(fuel, rate, 0.).unwrap();
        f.ignite();
        for tick in 1..=60 {
            let frame = f
                .step(1. / 60., rate, rate * fuel.properties().air_kg_per_kg)
                .unwrap();
            assert_eq!(frame.lit, tick < 60);
            assert!(!frame.balance.air_limited);
        }
        let totals = f.totals();
        close(totals.burned_kg, rate);
        assert_eq!(totals.remaining_kg, 0.);
        conserved(totals, rate);
    }
}

#[test]
fn invalid_inputs_and_numeric_underflow_cannot_partly_advance_a_fire() {
    assert_eq!(Fire::new(Fuel::Wood, 0., 0.), Err(Error::InvalidMass));
    assert_eq!(Fire::new(Fuel::Wax, 1., 0.1), Err(Error::InvalidMoisture));
    assert_eq!(
        combustion(Fuel::Wood, 1., 0., Some(f64::NAN)),
        Err(Error::InvalidAir)
    );
    let mut f = Fire::new(Fuel::Charcoal, 1., 0.8).unwrap();
    f.ignite();
    f.step(0.1, 0.01, 0.2).unwrap();
    let before = f;
    for (dt, feed, air, error) in [
        (0., 0., 0., Error::InvalidTime),
        (1., -0.1, 0., Error::InvalidFeed),
        (1., 0., f64::INFINITY, Error::InvalidAir),
        (f64::from_bits(1), 1., 1., Error::NumericalRange),
    ] {
        assert_eq!(f.step(dt, feed, air), Err(error));
        assert_eq!(before, f);
    }
}
