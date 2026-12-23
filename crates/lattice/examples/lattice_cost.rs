//! What a tick of a sheet costs here: `cargo run --release -p this-3d-lattice --example lattice_cost`.
//! The same sheets as `web/scripts/lattice-cost.mjs`.
use std::time::Instant;
use this_3d_lattice::{Air, Common, Contact, Input, Lattice, Plane, sheet};

fn main() {
    let mut rows = Vec::new();
    for (name, side, bends, air, contact) in [
        ("plain", 8, false, false, false),
        ("plain", 16, false, false, false),
        ("plain", 32, false, false, false),
        ("bends", 32, true, false, false),
        ("air", 32, false, true, false),
        ("contact", 32, false, false, true),
        ("all", 32, true, true, true),
    ] {
        let common = Common {
            dt: 1. / 480.,
            gravity: [0., -9.81, 0.],
            spacing: 0.1,
            mass: 0.02,
            stiffness: 800.,
            damping: 0.6,
            bend: if bends { 0.001 } else { 0. },
            contact: contact.then_some(Contact {
                radius: 0.03,
                friction: 0.3,
            }),
            pinned: vec![0, side - 1],
            ..Common::default()
        };
        let plane = Plane {
            columns: side,
            rows: side,
            along: [0., -1., 0.],
            ..Plane::default()
        };
        let wind = Air {
            density: 1.2,
            pressure: 1.2,
            friction: 0.05,
        };
        let spec = sheet(&common, &plane, 300., air.then_some(wind)).expect("a sheet");
        let mut lattice = Lattice::new(spec);
        let mut took: Vec<f64> = (0..900)
            .map(|_| {
                let start = Instant::now();
                lattice.step(&Input::default()).expect("a step");
                start.elapsed().as_secs_f64() * 1e6
            })
            .skip(300)
            .collect();
        took.sort_by(f64::total_cmp);
        rows.push(format!(
            "{{\"sheet\":\"{side}x{side}\",\"with\":\"{name}\",\"median\":{:.1},\"p95\":{:.1}}}",
            took[took.len() / 2],
            took[took.len() * 95 / 100]
        ));
    }
    println!("{{\"unit\":\"µs a tick\",\"rows\":[{}]}}", rows.join(","));
}
