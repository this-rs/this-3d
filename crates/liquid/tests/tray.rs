//! The tray natively, from a dry plane to the picture of it: every drop
//! somewhere, the coupon as Washburn has it, and the film that a native renderer
//! draws the one that the web package handed to it.
use serde_json::Value as Json;
use this_3d_json::Value;
use this_3d_lattice::Network;
use this_3d_liquid::scene::{Field, Liquid, film_transmission, film_volume};
use this_3d_liquid::thin_film::State as Film;
use this_3d_liquid::tray::{self, Balance, Draws, FineTray, Tray};
use this_3d_optics::Renderer;

const SCENES: &str = include_str!("../../optics/tests/fixtures/film-reference-scenes.json");
const TRACER: &str = include_str!("../../optics/tests/fixtures/film-reference-tracer.json");

fn run(tray: &Tray, seconds: f64) -> (Network, Balance) {
    let mut network = tray.network("test").unwrap();
    while network.time() < seconds - 1e-9 {
        network.advance(network.tick(), &[], 1).unwrap();
    }
    let balance = tray.balance(&network).unwrap();
    (network, balance)
}

#[test]
fn every_drop_is_on_the_tray_in_the_coupon_or_gone() {
    let tray = Tray::default();
    let (network, end) = run(&tray, 200.);
    assert!(end.error.abs() < 1e-15, "{end:?}");
    assert!((end.entered - 2e-4).abs() < 1e-15, "{end:?}");
    assert!(
        end.absorbed > 5e-6 && end.exited > 1e-5 && end.contained > 1e-5,
        "{end:?}"
    );
    for figures in network.worst() {
        assert!(figures[0].1[0].abs() < 1e-16, "{figures:?}");
    }
    // Shut, sealed, or level: each keeps what is its own.
    let shut = run(
        &Tray {
            outlet: None,
            ..tray.clone()
        },
        100.,
    )
    .1;
    assert!(shut.exited == 0. && shut.error.abs() < 1e-15, "{shut:?}");
    let sealed = run(
        &Tray {
            permeability: 0.,
            ..tray.clone()
        },
        100.,
    )
    .1;
    assert!(
        sealed.absorbed == 0. && sealed.error.abs() < 1e-15,
        "{sealed:?}"
    );
    let still = Tray {
        gravity: 0.,
        inflow: 0.,
        outlet: None,
        permeability: 0.,
        thickness: 1e-3,
        ..tray
    };
    assert_eq!(run(&still, 10.).1.contained, still_volume(&still));
}
fn still_volume(tray: &Tray) -> f64 {
    let (dx, dy) = (tray::LENGTH / tray.nx as f64, tray::WIDTH / tray.ny as f64);
    (0..tray.nx * tray.ny).fold(0., |sum, _| sum + tray.thickness) * dx * dy
}

#[test]
fn a_flooded_coupon_drinks_as_washburn_says_and_no_more_than_it_holds() {
    let flooded = Tray {
        inflow: 0.,
        gravity: 0.,
        thickness: 5e-3,
        ..Tray::default()
    };
    let (face, holds) = (0.01, 0.01 * 0.5 * 2e-3);
    for seconds in [5_f64, 20., 30.] {
        let depth = (2. * 1e-12 * 3000. / (1e-4 * 1200. * 0.5) * seconds).sqrt();
        let drunk = run(&flooded, seconds).1.absorbed;
        assert!(
            (drunk / (face * 0.5 * depth) - 1.).abs() < 1e-12,
            "{drunk} after {seconds} s"
        );
    }
    let full = run(&flooded, 60.).1.absorbed;
    assert!((full / holds - 1.).abs() < 1e-12, "{full}");
    // The other closures end as full.
    for draws in [Draws::Linear, Draws::BrooksCorey] {
        let tray = Tray {
            draws,
            layers: 8,
            ..flooded.clone()
        };
        let end = run(&tray, 400.).1;
        assert!(
            end.absorbed > 0.9 * holds && end.absorbed <= holds * (1. + 1e-12),
            "{end:?}"
        );
    }
}

#[test]
fn the_tray_of_the_second_order_drinks_what_the_page_says() {
    // docs/liquid-sides.md: 6.220 mL at 100 s and 27.74 mL gone at 200 s on 24 × 12 × 8, 6.404 and 20.85 on 12 × 6 × 4.
    for (nx, layers, drunk, gone) in [(12, 4, 6.404e-6, 2.085e-5), (24, 8, 6.220e-6, 2.774e-5)] {
        let tray = FineTray {
            nx,
            layers,
            ..FineTray::default()
        };
        let mut network = tray.network("test").unwrap();
        let mut to = |seconds: f64| {
            while network.time() < seconds - 1e-9 {
                network.advance(network.tick(), &[], 1).unwrap();
            }
            tray.balance(&network).unwrap()
        };
        let half = to(100.);
        assert!((half.absorbed - drunk).abs() < 1e-9, "{half:?}");
        let end = to(200.);
        assert!((end.exited - gone).abs() < 1e-8, "{end:?}");
        assert!(end.error.abs() < 1e-15, "{end:?}");
    }
}

/// The scene that the web package stored for its renderers, made here: the same numbers, to the bit, and so the same
/// picture.
#[test]
fn the_film_a_native_renderer_draws_is_the_one_the_native_tray_simulated() {
    let stored: Value = serde_json::from_str(SCENES).unwrap();
    let flooded = Tray {
        gravity: 0.,
        inflow: 0.,
        thickness: 2e-3,
        ..Tray::default()
    };
    let (network, _) = run(&flooded, 45.);
    let film = network.peek("film").unwrap();
    let film = film.downcast_ref::<Film>().unwrap();
    let told = stored.get("field").unwrap();
    let bits = |v: &Value| match v {
        Value::Number(n) => n.to_bits(),
        _ => panic!("a number"),
    };
    let theirs: Vec<u64> = told
        .get("thickness")
        .unwrap()
        .list()
        .unwrap()
        .iter()
        .map(bits)
        .collect();
    assert_eq!(
        theirs,
        film.thickness
            .iter()
            .map(|h| h.to_bits())
            .collect::<Vec<_>>()
    );
    let field = Field {
        nx: flooded.nx,
        ny: flooded.ny,
        dx: tray::LENGTH / flooded.nx as f64,
        dy: tray::WIDTH / flooded.ny as f64,
        thickness: &film.thickness,
        tick: Some(film.tick),
    };
    let volume = film_volume(field, 1e-6, true).unwrap().unwrap();
    let node = volume.node("c-film", tray::SLOPE, [0.; 3], Some("liquid"));
    let node = node.unwrap().json(false);
    let colour = [0.25, 0.55, 0.9];
    let liquid = Liquid {
        id: "liquid".to_owned(),
        attenuation_color: colour,
        attenuation_distance: 2e-3,
        thickness: 1.5e-3,
        ..Liquid::default()
    };
    let material = liquid.material().unwrap().json(false);

    let tracer: Json = serde_json::from_str(TRACER).unwrap();
    let frames = stored.get("frames").unwrap().list().unwrap();
    assert_eq!(frames.len(), 3);
    for (frame, image) in frames.iter().zip(tracer["frames"].as_array().unwrap()) {
        let mut scene = frame.get("scene").unwrap().clone();
        // Character for character what the web package wrote.
        assert_eq!(
            scene.get("nodes").unwrap().list().unwrap()[2].json(false),
            node
        );
        assert_eq!(
            scene.get("materials").unwrap().list().unwrap()[2].json(false),
            material
        );
        let read = |text: &str| serde_json::from_str::<Value>(text).unwrap();
        if let Value::Pairs(pairs) = &mut scene {
            for (key, own) in [("nodes", &node), ("materials", &material)] {
                let (_, list) = pairs.iter_mut().find(|(name, _)| name == key).unwrap();
                if let Value::List(list) = list {
                    list[2] = read(own);
                }
            }
        }
        let mut renderer = Renderer::default();
        renderer
            .render(&scene.json(false), 96, 48, 0., true)
            .unwrap();
        let seen = renderer.guides().unwrap();
        let ids: Vec<u64> = image["ids"]
            .as_array()
            .unwrap()
            .iter()
            .map(|id| id.as_u64().unwrap())
            .collect();
        assert_eq!(
            seen.ids.iter().map(|&id| u64::from(id)).collect::<Vec<_>>(),
            ids
        );
        // At each probe, what the closed form of the native twin has: the tracer follows six bounces.
        let Some(Value::Number(degrees)) = frame.get("incidence") else {
            panic!("an incidence")
        };
        for probe in frame.get("probes").unwrap().list().unwrap() {
            let at: Vec<usize> = probe
                .get("pixel")
                .unwrap()
                .list()
                .unwrap()
                .iter()
                .map(|v| v.whole(0, 96).unwrap() as usize)
                .collect();
            let Some(Value::Number(thickness)) = probe.get("thickness") else {
                panic!("a thickness")
            };
            let light = film_transmission(
                *thickness,
                degrees.to_radians().cos(),
                liquid.ior,
                colour,
                2e-3,
            )
            .unwrap();
            let shown = seen.color[at[1] * 96 + at[0]];
            for (k, ceiling) in [1.8, 1., 0.4].into_iter().enumerate() {
                let wanted = light.reflected[k] * ceiling + light.transmitted[k];
                assert!(
                    (f64::from(shown[k]) - wanted).abs() < 2e-4,
                    "{degrees}°, channel {k}: {} for {wanted}",
                    shown[k]
                );
            }
        }
    }
}
