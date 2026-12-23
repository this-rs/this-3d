//! What a tick of the tray costs here, and of what it is made of:
//! `cargo run --release -p this-3d-liquid --example liquid_cost`. The same as
//! `web/scripts/liquid-cost.mjs`.
use std::time::Instant;
use this_3d_lattice::Network;
use this_3d_liquid::film::Film;
use this_3d_liquid::medium::{Conditions, Each, Facing, Medium, Under};
use this_3d_liquid::scene::{Field, film_volume};
use this_3d_liquid::tray::{self, FineTray, Tray};

/// The middle one of `count` times that `work` took, and the one that 95 % of them are under, in µs.
fn took(count: usize, mut work: impl FnMut()) -> (f64, f64) {
    let mut each: Vec<f64> = (0..count)
        .map(|_| {
            let start = Instant::now();
            work();
            start.elapsed().as_secs_f64() * 1e6
        })
        .collect();
    each.sort_by(f64::total_cmp);
    (each[count / 2], each[count * 95 / 100])
}
fn tick(network: &mut Network) {
    network
        .advance(network.tick(), &[], 1)
        .expect("a tick of the tray");
}
fn main() {
    let mut rows = Vec::new();
    let mut row = |what: &str, size: &str, (median, p95): (f64, f64)| {
        rows.push(format!(
            "{{\"what\":\"{what}\",\"size\":\"{size}\",\"median\":{median:.1},\"p95\":{p95:.1}}}"
        ));
    };
    // The tray as it was first built, and with solvers of the second order, from 100 s on: wet all over, and drinking.
    for nx in [24, 48] {
        let tray = Tray {
            nx,
            ny: nx / 2,
            ..Tray::default()
        };
        let mut network = tray.network("cost").expect("a tray");
        while network.time() < 100. {
            tick(&mut network);
        }
        row(
            "first order, tray",
            &format!("{nx}x{}", nx / 2),
            took(400, || tick(&mut network)),
        );
    }
    for nx in [24, 48] {
        let fine = FineTray {
            nx,
            layers: nx / 3,
            ..FineTray::default()
        };
        let mut network = fine.network("cost").expect("a tray");
        while network.time() < 100. {
            tick(&mut network);
        }
        let size = format!("{nx}x{}x{}", nx / 2, nx / 3);
        let count = 200;
        row("tray", &size, took(count, || tick(&mut network)));
        // Each by itself: the film at the same thickness, the slab under a millimetre of liquid.
        let mut film = Film::new(fine.film()).expect("a film");
        for _ in 0..200 {
            film.advance(0.5, &[], None).expect("a step");
        }
        row(
            "film",
            &size,
            took(count, || {
                film.advance(0.1, &[], None).expect("a step");
            }),
        );
        let mut slab = Medium::new(fine.slab()).expect("a slab");
        let wet = Conditions::of(
            Facing::Top,
            Under {
                pressure: Each::All(10.),
                ..Under::default()
            },
        );
        row(
            "porous slab",
            &size,
            took(count, || {
                slab.advance(0.1, &wet).expect("a step");
            }),
        );
        let thickness = film.state().thickness.clone();
        let field = Field {
            nx,
            ny: nx / 2,
            dx: tray::LENGTH / nx as f64,
            dy: tray::WIDTH / (nx / 2) as f64,
            thickness: &thickness,
            tick: None,
        };
        row(
            "mesh of the film",
            &size,
            took(count, || {
                film_volume(field, 1e-6, true)
                    .expect("a field")
                    .expect("a film");
            }),
        );
    }
    println!("{{\"unit\":\"µs\",\"rows\":[{}]}}", rows.join(","));
}
