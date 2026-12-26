//! What is known in closed form of lattices and of networks. That they are bit
//! for bit those of the web package is shown by `scripts/check-lattice-parity.mjs`.
use this_3d_json::Value;
use this_3d_lattice::{
    Air, Banks, Common, Config, Contact, Error, Figures, Input, Lattice, LatticeSide, Law,
    LinkSpec, Network, Node, Plane, PointSide, Quantity, Scheme, Side, Spec, Strut, View, rope,
    sheet, stable_step,
};

const G: f64 = 9.81;

#[test]
fn a_rope_hangs_as_long_as_what_is_under_each_link_makes_it() {
    let common = Common {
        dt: 1. / 1000.,
        gravity: [0., -G, 0.],
        spacing: 0.1,
        mass: 0.05,
        stiffness: 800.,
        damping: 4.,
        pinned: vec![0],
        ..Common::default()
    };
    let mut lattice = Lattice::new(rope(&common, 8, [0., 2., 0.], [0., -1., 0.]).unwrap());
    assert!(stable_step(lattice.spec()) > common.dt);
    let first = lattice.account();
    for _ in 0..20_000 {
        lattice.step(&Input::default()).unwrap();
    }
    let mut y = 2.;
    for i in 1..=8 {
        y -= 0.1 + (9 - i) as f64 * 0.05 * G / 800.;
        let at = lattice.positions()[3 * i + 1];
        assert!((at - y).abs() < 1e-9, "node {i} is at {at}, not {y}");
    }
    let hold = lattice.reaction(0, None).unwrap();
    // The pin bears its own node as well.
    assert!((hold[1] - 9. * 0.05 * G).abs() < 1e-7, "{hold:?}");
    assert!((lattice.account() - first).abs() < 1e-11);
}

#[test]
fn every_joule_is_somewhere_while_a_sheet_folds_flaps_tears_and_falls_on_itself() {
    let common = Common {
        dt: 1. / 480.,
        gravity: [0., -G, 0.],
        spacing: 0.05,
        mass: 0.0015,
        stiffness: 60.,
        damping: 0.02,
        break_strain: Some(0.2),
        toughness: Some(0.01),
        bend: 1e-3,
        contact: Some(Contact {
            radius: 0.02,
            friction: 0.3,
        }),
        pinned: vec![0, 8],
        ..Common::default()
    };
    let plane = Plane {
        columns: 9,
        rows: 9,
        ..Plane::default()
    };
    let air = Air {
        density: 1.2,
        pressure: 1.2,
        friction: 0.1,
    };
    let mut spec = sheet(&common, &plane, 30., Some(air)).unwrap();
    for bend in &mut spec.bends {
        bend.yields = Some(0.4);
    }
    let mut lattice = Lattice::new(spec);
    let (first, mut broken) = (lattice.account(), 0);
    for t in 0..2000 {
        let gust = [4. * (f64::from(t) / 40.).sin(), 0., 3.];
        let pins = vec![(0, [0.2 * (f64::from(t) / 90.).sin(), 0., 0.])];
        let input = Input {
            pins,
            wind: Some(gust.to_vec()),
            ..Input::default()
        };
        broken += lattice.step(&input).unwrap().len();
    }
    let ledger = lattice.ledger();
    assert!(ledger.dissipated > 0. && ledger.folded > 0. && ledger.collided != 0.);
    assert!(ledger.wind != 0. && ledger.pins != 0. && broken > 0);
    assert!((lattice.account() - first).abs() < 1e-11);
}

fn momentum() -> Quantity {
    Quantity {
        name: "momentum".to_owned(),
        unit: "kg·m/s".to_owned(),
        components: 3,
    }
}
fn ball(id: &str, mass: f64, x: f64, v: f64) -> Box<dyn Side> {
    Box::new(PointSide {
        id: id.to_owned(),
        mass,
        position: vec![x, 0., 0.],
        velocity: vec![v, 0., 0.],
        period: 0.01,
        own: 0.,
    })
}

#[test]
fn two_balls_on_a_spring_far_too_stiff_for_the_step_keep_momentum_and_energy() {
    // ω dt is 6: an exchange that is only looked at before the step would have it fly apart in a few.
    let stiffness = 36. / (0.01 * 0.01) * 0.75;
    let build = || {
        Network::new(Config {
            dt: 0.01,
            quantities: vec![momentum()],
            sides: vec![ball("a", 1., 0., 1.), ball("b", 3., 0.001, 0.)],
            links: vec![LinkSpec {
                between: ["a".to_owned(), "b".to_owned()],
                quantities: vec!["momentum".to_owned()],
                law: Box::new(Strut {
                    node: None,
                    stiffness,
                    damping: 0.,
                }),
                after: None,
            }],
            scheme: Scheme::ITERATED,
        })
    };
    let mut network = build().unwrap();
    let figures = |network: &mut Network| {
        let read = |side: Value, key: &str| match side.get(key).and_then(Value::list) {
            Some([Value::Number(n), ..]) => *n,
            _ => panic!("a number"),
        };
        let [a, b] = ["a", "b"].map(|id| network.side(id).unwrap());
        let (u, v) = (read(a.clone(), "velocity"), read(b.clone(), "velocity"));
        let long = read(b, "position") - read(a, "position");
        (
            u + 3. * v,
            0.5 * u * u + 1.5 * v * v + 0.5 * stiffness * long * long,
        )
    };
    let (push, energy) = figures(&mut network);
    for _ in 0..5000 {
        let tick = network.tick();
        assert!(network.advance(tick, &[], 1).unwrap().iterations <= 12);
    }
    let (later, left) = figures(&mut network);
    assert!((later - push).abs() < 1e-9, "{later} {push}");
    assert!((left / energy - 1.).abs() < 1e-7, "{left} {energy}");
    let worst = network.worst().iter().flatten().flat_map(|(_, list)| list);
    assert!(worst.copied().fold(0., f64::max) < 1e-12);
    // Kept, and put back into another, it goes on the same; into any other network, it is refused.
    let saved = network.checkpoint("here");
    let mut other = build().unwrap();
    other.restore(&saved, "here").unwrap();
    for _ in 0..50 {
        let tick = network.tick();
        assert_eq!(
            network.advance(tick, &[], 1).unwrap(),
            other.advance(tick, &[], 1).unwrap()
        );
    }
    assert!(other.restore(&saved, "elsewhere").is_err());
    assert!(network.advance(0., &[], 1).is_err());
}

#[test]
fn two_that_have_come_to_agree_go_on() {
    // They drag each other, and go as one: what is left to pass is the last digits of what they have.
    for (damping, weight) in [(3., 0.5), (3e3, 0.5), (3., 1.), (3e6, 1.)] {
        let mut network = Network::new(Config {
            dt: 0.01,
            quantities: vec![momentum()],
            sides: vec![ball("a", 1., 0., 1.), ball("b", 3., 1., -0.5)],
            links: vec![LinkSpec {
                between: ["a".to_owned(), "b".to_owned()],
                quantities: vec!["momentum".to_owned()],
                law: Box::new(Strut {
                    node: None,
                    stiffness: 0.,
                    damping,
                }),
                after: None,
            }],
            scheme: Scheme::Iterated {
                tolerance: 1e-12,
                most: 50,
                weight,
            },
        })
        .unwrap();
        for _ in 0..4000 {
            let tick = network.tick();
            network.advance(tick, &[], 1).unwrap();
        }
        let mut speed = |id: &str| match network.side(id).unwrap().get("velocity") {
            Some(Value::List(list)) => match list[0] {
                Value::Number(speed) => speed,
                _ => panic!("a speed"),
            },
            _ => panic!("a velocity"),
        };
        let (a, b) = (speed("a"), speed("b"));
        assert!(
            (a - b).abs() < 1e-13 && (a + 3. * b + 0.5).abs() < 1e-13,
            "{a} {b}"
        );
    }
}

/// Adds a tenth, two tenths and minus three in one order to one side, and takes them in another from the other.
struct Shares(Figures, f64);
impl Law for Shares {
    fn id(&self) -> String {
        "shares/1".to_owned()
    }
    fn reads(&self) -> [String; 2] {
        ["point".to_owned(), "point".to_owned()]
    }
    fn exchange(
        &self,
        _: &View,
        _: &View,
        _: f64,
        a: &mut Banks,
        b: &mut Banks,
        _: f64,
    ) -> Result<Figures, Error> {
        for share in [0.1, 0.2, -0.3] {
            a.bank("momentum")[0] += share;
        }
        for share in [-0.3, 0.2, 0.1] {
            b.bank("momentum")[0] -= share;
        }
        b.bank("momentum")[0] += self.1;
        Ok(self.0.clone())
    }
}

#[test]
fn shares_that_all_but_cancel_are_judged_by_what_they_were() {
    let told = |name: &str, list: Vec<f64>| vec![(name.to_owned(), list)];
    let pair = |moved: Figures, leak: f64| {
        let mut network = Network::new(Config {
            dt: 0.01,
            quantities: vec![momentum()],
            sides: vec![ball("a", 1., 0., 0.), ball("b", 1., 1., 0.)],
            links: vec![LinkSpec {
                between: ["a".to_owned(), "b".to_owned()],
                quantities: vec!["momentum".to_owned()],
                law: Box::new(Shares(moved, leak)),
                after: None,
            }],
            scheme: Scheme::Explicit,
        })
        .unwrap();
        let done = network.advance(0., &[], 1).map(|_| ());
        done.map_err(|error| error.to_string())
    };
    let why = |moved, leak| pair(moved, leak).unwrap_err();
    assert!(why(Figures::new(), 0.).contains("not conservative"));
    assert_eq!(pair(told("momentum", vec![0.6, 0., 0.]), 0.), Ok(()));
    assert!(why(told("momentum", vec![0.6, 0., 0.]), 1e-8).contains("not conservative"));
    assert!(why(told("momentum", vec![f64::NAN; 3]), 0.).contains("finite amount"));
    assert!(why(told("momentum", vec![0.6]), 0.).contains("finite amount"));
    assert!(why(told("heat", vec![0.6]), 0.).contains("adds up.heat"));
}

#[test]
fn what_is_refused_changes_nothing() {
    let common = Common {
        dt: 1. / 480.,
        spacing: 0.1,
        stiffness: 100.,
        mass: 0.001,
        pinned: vec![0],
        ..Common::default()
    };
    let spec = rope(&common, 4, [0.; 3], [1., 0., 0.]).unwrap();
    let mut lattice = Lattice::new(spec.clone());
    let before = lattice.state();
    let force = |node, force| Input {
        forces: vec![(node, force)],
        ..Input::default()
    };
    // Too far, too hard, on a pin, on nobody, and a piece that would be cut.
    for input in [
        force(1, [0., 0., 9e5]),
        force(0, [0.; 3]),
        force(9, [0.; 3]),
        Input {
            retire: vec![4],
            ..Input::default()
        },
        Input {
            wind: Some(vec![1., 0., 0.]),
            ..Input::default()
        },
    ] {
        assert!(lattice.step(&input).is_err());
        assert_eq!(lattice.state(), before);
    }
    let saved = lattice.checkpoint("here");
    let mut other = Lattice::new(rope(&common, 5, [0.; 3], [1., 0., 0.]).unwrap());
    assert!(other.restore(&saved, "here").is_err());
    let side = LatticeSide::new("net", spec, 1, "here");
    let alone = Network::new(Config {
        dt: 1. / 480.,
        quantities: vec![momentum()],
        sides: vec![Box::new(side)],
        links: Vec::new(),
        scheme: Scheme::Explicit,
    });
    assert!(alone.is_err());
    assert!(Spec::read(&Value::Null).is_err());
}

#[test]
fn bead_contacts_follow_the_impulse_and_release_friction_when_unloaded() {
    let bead = |x, y, vx, vy, pinned| Node {
        mass: 1.,
        position: [x, y, 0.],
        velocity: [vx, vy, 0.],
        pinned,
    };
    let spec = |nodes| Spec {
        dt: 0.01,
        gravity: [0.; 3],
        verlet: true,
        nodes,
        links: vec![],
        bends: vec![],
        faces: vec![],
        air: None,
        contact: Some(Contact {
            radius: 0.05,
            friction: 0.5,
        }),
    };
    let mut lattice = Lattice::new(spec(vec![
        bead(0., 0., 0., 0., false),
        bead(0.2, 0., 0., 0., false),
    ]));
    let input = Input {
        impulses: vec![(0, [30., 0., 0.])],
        ..Input::default()
    };
    assert_eq!(lattice.ahead(&input).unwrap(), [0.; 6]);
    lattice.step(&input).unwrap();
    let x = lattice.positions();
    assert!((x[3] - x[0] - 0.1).abs() < 1e-14);
    assert!((lattice.ledger().collided - 200.).abs() < 1e-12);
    assert!(lattice.account().abs() < 1e-12);

    let mut lattice = Lattice::new(spec(vec![
        bead(0., 0., 10., 4., false),
        bead(0.18, 0., 0., 0., false),
        bead(0.1, 0.08, 0., 0., true),
    ]));
    let energy = lattice.account();
    lattice.step(&Input::default()).unwrap();
    assert_eq!(lattice.velocities()[3..6], [0.; 3]);
    assert!((lattice.account() - energy).abs() < 1e-12);
}
