//! Reads a JSON array of cases on stdin and prints what comes of them: the Rust
//! side of `scripts/check-liquid-parity.mjs`.
use std::any::Any;
use std::io::{self, Read};
use this_3d_json::Value;
use this_3d_lattice::{Config, LinkSpec, Network, Quantity, Scheme};
use this_3d_liquid::coupon::{self, Coupon};
use this_3d_liquid::film::{self, Film};
use this_3d_liquid::liquids::{FilmSide, MediumSide, Soaking};
use this_3d_liquid::math::{cosine, exponential, logarithm, power, sine};
use this_3d_liquid::medium::{self, Conditions, Each, FACINGS, Facing, Medium, Under};
use this_3d_liquid::scene::{Field, Liquid, film_transmission, film_volume};
use this_3d_liquid::sides::LIQUID;
use this_3d_liquid::thin_film::{self, ThinFilm};
use this_3d_liquid::tray::{Draws, FineTray, Tray};

fn object(pairs: Vec<(&str, Value)>) -> Value {
    Value::Pairs(
        pairs
            .into_iter()
            .map(|(key, value)| (key.to_owned(), value))
            .collect(),
    )
}
fn text(value: &str) -> Value {
    Value::Text(value.to_owned())
}
fn numbers(values: impl IntoIterator<Item = f64>) -> Value {
    Value::List(values.into_iter().map(Value::Number).collect())
}
fn number(value: Option<&Value>) -> f64 {
    match value {
        Some(Value::Number(n)) => *n,
        _ => panic!("expected a number"),
    }
}
fn or(value: Option<&Value>, other: f64) -> f64 {
    value.map_or(other, |value| number(Some(value)))
}
fn whole(value: Option<&Value>) -> usize {
    number(value) as usize
}
fn rows(value: Option<&Value>) -> &[Value] {
    value.and_then(Value::list).unwrap_or(&[])
}
fn vector(value: Option<&Value>) -> Vec<f64> {
    rows(value).iter().map(|v| number(Some(v))).collect()
}
fn fixed<const N: usize>(value: Option<&Value>) -> [f64; N] {
    vector(value).try_into().expect("as many numbers as asked")
}
fn word<'a>(value: &'a Value, key: &str) -> &'a str {
    value.get(key).and_then(Value::text).unwrap_or("")
}
fn refused(error: impl std::fmt::Display) -> Value {
    object(vec![("refused", text(&error.to_string()))])
}

fn sums(case: &Value) -> Value {
    let told = rows(case.get("of")).iter().map(|pair| {
        let [x, y] = fixed(Some(pair));
        numbers([
            exponential(y),
            logarithm(x),
            power(x, y),
            sine(y),
            cosine(y),
        ])
    });
    Value::List(told.collect())
}

fn soak(case: &Value, producer: &str) -> Value {
    let made = coupon::Spec::read(case.get("spec").expect("a spec")).and_then(Coupon::new);
    let mut coupon = match made {
        Ok(coupon) => coupon,
        Err(error) => return refused(error),
    };
    let script = rows(case.get("script"));
    let mut told = Vec::new();
    for (at, row) in script.iter().enumerate() {
        if at == script.len() / 2 {
            let saved = coupon.checkpoint(producer);
            let mut other = Coupon::new(coupon.spec().clone()).expect("the same");
            other.restore(&saved, producer).expect("its own");
            coupon = other;
        }
        let dt = number(row.get("dt"));
        let demand = match coupon.demand(dt) {
            Ok(demand) => demand,
            Err(error) => {
                told.push(refused(error));
                continue;
            }
        };
        let share = vector(row.get("share"));
        let supplied: Vec<f64> = demand.iter().zip(&share).map(|(v, s)| v * s).collect();
        told.push(match coupon.advance(dt, &supplied) {
            Ok(receipt) => numbers([
                receipt.time,
                receipt.absorbed,
                receipt.substeps as f64,
                receipt.ledger.stored,
                receipt.ledger.received,
                receipt.ledger.capacity,
                receipt.ledger.residual,
            ]),
            Err(error) => refused(error),
        });
    }
    object(vec![
        ("told", Value::List(told)),
        ("held", numbers(coupon.held())),
        ("end", coupon.checkpoint(producer)),
    ])
}

fn exchange(value: Option<&Value>) -> Vec<(usize, f64)> {
    let each = rows(value).iter();
    each.map(|row| (whole(row.get("cell")), number(row.get("volume"))))
        .collect()
}
fn thin(case: &Value) -> Value {
    let made = thin_film::Spec::read(case.get("spec").expect("a spec")).and_then(ThinFilm::new);
    let mut film = match made {
        Ok(film) => film,
        Err(error) => return refused(error),
    };
    let script = rows(case.get("script"));
    let mut told = Vec::new();
    for (at, row) in script.iter().enumerate() {
        if at == script.len() / 2 {
            let mut other = ThinFilm::new(film.spec().clone()).expect("the same");
            other.set(&film.read_checkpoint(&film.checkpoint()).expect("its own"));
            film = other;
        }
        let passed = exchange(row.get("exchange"));
        told.push(match film.advance(number(row.get("dt")), &passed) {
            Ok(receipt) => numbers([
                receipt.time,
                receipt.substeps as f64,
                receipt.inflow,
                receipt.outflow,
                receipt.exchange,
                receipt.ledger.volume,
                receipt.ledger.residual,
            ]),
            Err(error) => refused(error),
        });
    }
    object(vec![
        ("told", Value::List(told)),
        ("end", film.checkpoint()),
    ])
}

fn film(case: &Value, producer: &str) -> Value {
    let made = film::Spec::read(case.get("spec").expect("a spec")).and_then(Film::new);
    let mut film = match made {
        Ok(film) => film,
        Err(error) => return refused(error),
    };
    let script = rows(case.get("script"));
    let mut told = Vec::new();
    for (at, row) in script.iter().enumerate() {
        if at == script.len() / 2 {
            let mut other = Film::new(film.spec().clone()).expect("the same");
            let saved = film.checkpoint(producer);
            other.set(&film.read_checkpoint(&saved, producer).expect("its own"));
            film = other;
        }
        let passed = exchange(row.get("exchange"));
        let inflow = row.get("inflow").map(|v| number(Some(v)));
        told.push(match film.advance(number(row.get("dt")), &passed, inflow) {
            Ok(receipt) => object(vec![
                (
                    "all",
                    numbers([
                        receipt.time,
                        receipt.steps as f64,
                        receipt.inflow,
                        receipt.outflow,
                        receipt.fall,
                        receipt.exchange,
                        receipt.ledger.volume,
                        receipt.ledger.residual,
                    ]),
                ),
                ("edge", numbers(receipt.edge)),
                ("holes", numbers(receipt.holes)),
            ]),
            Err(error) => refused(error),
        });
    }
    let surface = film.surface();
    object(vec![
        ("told", Value::List(told)),
        ("room", numbers(film.room().iter().copied())),
        (
            "wet",
            numbers(film.wet().into_iter().map(|wet| f64::from(u8::from(wet)))),
        ),
        ("positions", numbers(surface.positions)),
        (
            "indices",
            numbers(surface.indices.into_iter().map(|i| i as f64)),
        ),
        ("end", film.checkpoint(producer)),
    ])
}

fn each(value: Option<&Value>) -> Each {
    match value {
        None => Each::None,
        Some(Value::List(list)) => Each::List(
            list.iter()
                .map(|v| match v {
                    Value::Number(n) => *n,
                    _ => f64::NAN,
                })
                .collect(),
        ),
        some => Each::All(number(some)),
    }
}
fn conditions(value: Option<&Value>) -> Conditions {
    let mut all = Conditions::default();
    for side in FACINGS {
        all.0[side as usize] = value.and_then(|v| v.get(side.name())).map(|what| Under {
            pressure: each(what.get("pressure")),
            share: each(what.get("share")),
            open: what.get("open").map(|open| *open == Value::Bool(true)),
            drying: each(what.get("drying")),
            given: each(what.get("given")),
        });
    }
    all
}
fn face_list(medium: &Medium, side: Facing) -> Value {
    let faces = medium.faces(side).iter().map(|face| {
        let mut all = vec![face.column as f64, face.layer as f64, face.area];
        if side == Facing::Rim {
            all.push(face.over.map_or(-1., |over| over as f64));
            all.extend(face.out);
            all.extend(face.at);
        }
        numbers(all)
    });
    Value::List(faces.collect())
}
fn body(case: &Value, producer: &str) -> Value {
    let made = medium::Spec::read(case.get("spec").expect("a spec")).and_then(Medium::new);
    let mut body = match made {
        Ok(body) => body,
        Err(error) => return refused(error),
    };
    let script = rows(case.get("script"));
    let mut told = Vec::new();
    for (at, row) in script.iter().enumerate() {
        if at == script.len() / 2 {
            let mut other = Medium::new(body.spec().clone()).expect("the same");
            let saved = body.checkpoint(producer);
            other.set(&body.read_checkpoint(&saved, producer).expect("its own"));
            body = other;
        }
        let seconds = number(row.get("dt"));
        let proposal = match body.propose(seconds, &conditions(row.get("under"))) {
            Ok(proposal) => proposal,
            Err(error) => {
                told.push(refused(error));
                continue;
            }
        };
        let (taken, dried) = (proposal.taken.clone(), proposal.dried.clone());
        let receipt = body.commit(proposal).expect("just proposed");
        told.push(object(vec![
            (
                "all",
                numbers([
                    receipt.time,
                    receipt.steps as f64,
                    receipt.came[0],
                    receipt.came[1],
                    receipt.came[2],
                    receipt.air,
                    receipt.ledger.held,
                    receipt.ledger.residual,
                ]),
            ),
            ("taken", Value::List(taken.map(numbers).to_vec())),
            ("dried", Value::List(dried.map(numbers).to_vec())),
        ]));
    }
    let pressure = body.pressure().into_iter();
    object(vec![
        ("told", Value::List(told)),
        ("ground", numbers(body.ground().1.iter().copied())),
        (
            "faces",
            Value::List(FACINGS.map(|side| face_list(&body, side)).to_vec()),
        ),
        (
            "pressure",
            numbers(pressure.map(|p| if p.is_finite() { p } else { -1e300 })),
        ),
        ("end", body.checkpoint(producer)),
    ])
}

/// A network through its windows, put back into another half way.
fn through(
    build: &dyn Fn() -> Result<Network, String>,
    given: &[(&str, &dyn Any)],
    turns: usize,
    windows: usize,
    producer: &str,
) -> Value {
    let mut network = match build() {
        Ok(network) => network,
        Err(error) => return refused(error),
    };
    let mut told = Vec::new();
    for turn in 0..turns {
        if turn == turns / 2 {
            let saved = network.checkpoint(producer);
            let mut other = build().expect("the same network");
            other.restore(&saved, producer).expect("its own");
            network = other;
        }
        let tick = network.tick();
        match network.advance(tick, given, windows) {
            Ok(receipt) => {
                let passed = receipt.passed.iter();
                let missed = receipt.residual.iter();
                told.push(object(vec![
                    ("passed", numbers(passed.map(|figures| figures[0].1[0]))),
                    (
                        "residual",
                        numbers(
                            missed.map(|figures| figures.as_ref().expect("an account")[0].1[0]),
                        ),
                    ),
                ]));
            }
            Err(error) => {
                told.push(refused(error));
                break;
            }
        }
    }
    object(vec![
        ("signature", text(network.signature())),
        ("manifest", network.manifest().clone()),
        ("told", Value::List(told)),
        ("end", network.checkpoint(producer)),
    ])
}
fn tray(case: &Value, producer: &str) -> Value {
    let options = case.get("options").expect("options");
    let own = Tray::default();
    let tray = Tray {
        nx: options.get("nx").map_or(own.nx, |v| whole(Some(v))),
        ny: options.get("ny").map_or(own.ny, |v| whole(Some(v))),
        dt: or(options.get("dt"), own.dt),
        film_stride: options.get("filmStride").map_or(1, |v| whole(Some(v))),
        draws: match word(options, "closure") {
            "linear" => Draws::Linear,
            "brooks-corey" => Draws::BrooksCorey,
            _ => Draws::Front,
        },
        layers: options.get("layers").map_or(16, |v| whole(Some(v))),
        outlet: match options.get("outlet") {
            None => own.outlet,
            Some(Value::Bool(open)) => own.outlet.filter(|_| *open),
            Some(ends) => Some(["from", "to"].map(|key| number(ends.get(key)))),
        },
        permeability: or(options.get("permeability"), own.permeability),
        suction: or(options.get("suction"), own.suction),
        gravity: or(options.get("gravity"), own.gravity),
        inflow: or(options.get("inflow"), own.inflow),
        thickness: or(options.get("thickness"), 0.),
        rectangle: options.get("rectangle").map_or(own.rectangle, |place| {
            ["x", "y"].map(|key| fixed(place.get(key)))
        }),
    };
    let build = || tray.network(producer).map_err(|error| error.to_string());
    through(
        &build,
        &[],
        whole(case.get("turns")),
        whole(case.get("windows")),
        producer,
    )
}

/// A film and a body on the same grid, each at its own pace, under what the weather does.
fn soaked(case: &Value, producer: &str) -> Value {
    let told = case.get("network").expect("a network");
    let of = |key: &str| number(told.get(key));
    let build = || -> Result<Network, String> {
        let spec = |key: &str| told.get(key).expect("a spec");
        let side = |error: this_3d_lattice::Error| error.to_string();
        let film = film::Spec::read(spec("film")).map_err(side)?;
        let body = medium::Spec::read(spec("body")).map_err(side)?;
        let film = FilmSide::new("film", film, of("filmPeriod"), of("density"), &[], producer);
        let body = MediumSide::new("body", body, of("bodyPeriod"), producer);
        let flag = |key: &str| told.get(key) == Some(&Value::Bool(true));
        Network::new(Config {
            dt: of("dt"),
            quantities: vec![Quantity {
                name: LIQUID.to_owned(),
                unit: "m³".to_owned(),
                components: 1,
            }],
            sides: vec![Box::new(film.map_err(side)?), Box::new(body.map_err(side)?)],
            links: vec![LinkSpec {
                between: ["film".to_owned(), "body".to_owned()],
                quantities: vec![LIQUID.to_owned()],
                law: Box::new(Soaking {
                    top: flag("top"),
                    rim: flag("rim"),
                }),
                after: None,
            }],
            scheme: Scheme::Explicit,
        })
        .map_err(side)
    };
    let inflow = case.get("inflow").map(|v| number(Some(v)));
    let weather = case.get("weather").map(|v| conditions(Some(v)));
    let mut given: Vec<(&str, &dyn Any)> = Vec::new();
    if let Some(inflow) = &inflow {
        given.push(("film", inflow));
    }
    if let Some(weather) = &weather {
        given.push(("body", weather));
    }
    through(
        &build,
        &given,
        whole(case.get("turns")),
        whole(case.get("windows")),
        producer,
    )
}
fn fine(case: &Value, producer: &str) -> Value {
    let tray = FineTray {
        nx: whole(case.get("nx")),
        layers: whole(case.get("layers")),
        dt: number(case.get("dt")),
    };
    let build = || tray.network(producer).map_err(|error| error.to_string());
    through(&build, &[], whole(case.get("turns")), 1, producer)
}

fn scene(case: &Value) -> Value {
    let field = case.get("field").expect("a field");
    let thickness = vector(field.get("thickness"));
    let volume = film_volume(
        Field {
            nx: whole(field.get("nx")),
            ny: whole(field.get("ny")),
            dx: number(field.get("dx")),
            dy: number(field.get("dy")),
            thickness: &thickness,
            tick: Some(whole(field.get("tick")) as u32),
        },
        number(case.get("wet")),
        true,
    );
    let node = match volume {
        Err(error) => refused(error),
        Ok(None) => Value::Null,
        Ok(Some(volume)) => {
            let slope = number(case.get("slope"));
            match volume.node("film", slope, fixed(case.get("position")), Some("liquid")) {
                Ok(node) => object(vec![
                    ("tick", Value::Number(f64::from(volume.tick.unwrap_or(0)))),
                    ("quads", Value::Number(volume.quads as f64)),
                    ("node", node),
                ]),
                Err(error) => refused(error),
            }
        }
    };
    let light = case.get("light").expect("a light");
    let colour = fixed(light.get("attenuationColor"));
    let (ior, far) = (
        number(light.get("ior")),
        number(light.get("attenuationDistance")),
    );
    let material = Liquid {
        id: "liquid".to_owned(),
        ior,
        attenuation_color: colour,
        attenuation_distance: far,
        ..Liquid::default()
    };
    let through = film_transmission(
        number(light.get("thickness")),
        number(light.get("cosIncidence")),
        ior,
        colour,
        far,
    );
    object(vec![
        ("node", node),
        ("material", material.material().unwrap_or_else(refused)),
        (
            "light",
            through.map_or_else(refused, |told| {
                numbers(
                    [told.reflectance, told.cos_refracted, told.chord]
                        .into_iter()
                        .chain(told.crossing)
                        .chain(told.transmitted)
                        .chain(told.reflected),
                )
            }),
        ),
    ])
}

fn main() {
    let mut source = String::new();
    io::stdin().read_to_string(&mut source).expect("a corpus");
    let corpus: Value = serde_json::from_str(&source).expect("a corpus of cases");
    let producer = word(&corpus, "producer").to_owned();
    let answers = rows(corpus.get("cases"))
        .iter()
        .map(|case| match word(case, "kind") {
            "sums" => sums(case),
            "coupon" => soak(case, &producer),
            "thin" => thin(case),
            "film" => film(case, &producer),
            "body" => body(case, &producer),
            "tray" => tray(case, &producer),
            "soaked" => soaked(case, &producer),
            "fine" => fine(case, &producer),
            "scene" => scene(case),
            other => panic!("no such case: {other}"),
        })
        .collect();
    println!("{}", Value::List(answers).json(false));
}
