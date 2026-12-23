//! Reads a JSON array of cases on stdin and prints what comes of them: the
//! Rust side of `scripts/check-lattice-parity.mjs`.
use std::any::Any;
use std::io::{self, Read};
use this_3d_json::Value;
use this_3d_lattice::{
    Air, Common, Config, Contact, Input, Lattice, LatticeSide, LinkSpec, Network, Plane, PointSide,
    Quantity, Scheme, Side, Skin, SkinOptions, Spec, Strut, Surface, cloth, rope, sheet,
    stable_step,
};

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
fn triple(value: Option<&Value>, other: [f64; 3]) -> [f64; 3] {
    value.map_or(other, |value| {
        vector(Some(value)).try_into().expect("three numbers")
    })
}
fn word<'a>(value: &'a Value, key: &str) -> &'a str {
    value.get(key).and_then(Value::text).unwrap_or("")
}
fn refused(error: impl std::fmt::Display) -> Value {
    object(vec![("refused", text(&error.to_string()))])
}

fn figures(lattice: &mut Lattice, wind: Option<&[f64]>) -> Value {
    let (energy, momentum) = (lattice.energy(), lattice.momentum());
    let reactions = (0..lattice.spec().nodes.len())
        .filter(|&i| lattice.spec().nodes[i].pinned)
        .collect::<Vec<_>>();
    let pieces = lattice.components();
    object(vec![
        (
            "energy",
            numbers([energy.kinetic, energy.elastic, energy.potential]),
        ),
        ("account", Value::Number(lattice.account())),
        ("linear", numbers(momentum.linear)),
        ("angular", numbers(momentum.angular)),
        (
            "pieces",
            numbers(
                pieces
                    .into_iter()
                    .map(|piece| piece.map_or(-1., |piece| piece as f64)),
            ),
        ),
        (
            "reactions",
            Value::List(
                reactions
                    .into_iter()
                    .map(|node| match lattice.reaction(node, wind) {
                        Ok(force) => numbers(force),
                        Err(error) => refused(error),
                    })
                    .collect(),
            ),
        ),
    ])
}
/// A lattice through a script: what broke at each tick, what it looks like at the end and halfway, and what it refuses.
fn run(case: &Value, producer: &str) -> Value {
    let spec = match Spec::read(case.get("spec").expect("a spec")) {
        Ok(spec) => spec,
        Err(error) => return refused(error),
    };
    let stable = stable_step(&spec);
    let mut lattice = Lattice::new(spec);
    let mut told = Vec::new();
    let mut half = Value::Null;
    let script = rows(case.get("script"));
    for (at, row) in script.iter().enumerate() {
        if at == script.len() / 2 {
            half = lattice.checkpoint(producer);
            // Put back into another lattice, it goes on as the first would have.
            let mut other = Lattice::new(lattice.spec().clone());
            other
                .restore(&half, producer)
                .expect("a checkpoint of its own");
            lattice = other;
        }
        if let Some(by) = row.get("rebase") {
            // Two numbers are no place: told as a place that is none.
            let by = vector(Some(by)).try_into().unwrap_or([f64::NAN; 3]);
            told.push(match lattice.rebase(by) {
                Ok(()) => Value::Null,
                Err(error) => refused(error),
            });
            continue;
        }
        let source = row.get("input").expect("an input");
        let input = Input::read(source);
        let mut line = Vec::new();
        if row.get("look").is_some() {
            // Nothing is given in a tick that is only looked at, and nobody leaves.
            let Value::Pairs(pairs) = source else {
                panic!("expected an input")
            };
            let kept = pairs
                .iter()
                .filter(|(key, _)| key != "impulses" && key != "retire");
            let looked = Input::read(&Value::Pairs(kept.cloned().collect()))
                .and_then(|input| lattice.ahead(&input));
            line.push(("ahead", looked.map_or_else(refused, numbers)));
        }
        match input.and_then(|input| lattice.step(&input)) {
            Ok(broken) => line.push(("broken", numbers(broken.into_iter().map(|l| l as f64)))),
            Err(error) => line.push(("refused", text(&error.to_string()))),
        }
        if row.get("tell").is_some() {
            let wind = source.get("wind").map(|wind| vector(Some(wind)));
            line.push(("figures", figures(&mut lattice, wind.as_deref())));
        }
        told.push(object(line));
    }
    object(vec![
        ("signature", text(lattice.signature())),
        (
            "stable",
            if stable.is_finite() {
                Value::Number(stable)
            } else {
                Value::Null
            },
        ),
        ("told", Value::List(told)),
        ("half", half),
        ("end", lattice.checkpoint(producer)),
    ])
}

fn shape(case: &Value) -> Value {
    let options = case.get("options").expect("options");
    let common = Common {
        dt: number(options.get("dt")),
        gravity: triple(options.get("gravity"), [0.; 3]),
        verlet: word(options, "integrator") != "euler",
        spacing: number(options.get("spacing")),
        mass: or(options.get("mass"), 1.),
        stiffness: or(options.get("stiffness"), 1.),
        damping: or(options.get("damping"), 0.),
        break_strain: options.get("breakStrain").map(|v| number(Some(v))),
        toughness: options.get("toughness").map(|v| number(Some(v))),
        bend: or(options.get("bend"), 0.),
        contact: options.get("contact").map(|contact| Contact {
            radius: number(contact.get("radius")),
            friction: or(contact.get("friction"), 0.),
        }),
        pinned: vector(options.get("pinned"))
            .into_iter()
            .map(|v| v as usize)
            .collect(),
    };
    let air = options.get("air").map(|air| Air {
        density: number(air.get("density")),
        pressure: or(air.get("pressure"), 1.2),
        friction: or(air.get("friction"), 0.),
    });
    let plane = || Plane {
        columns: whole(options.get("columns")),
        rows: whole(options.get("rows")),
        origin: triple(options.get("origin"), [0.; 3]),
        across: triple(options.get("across"), [1., 0., 0.]),
        along: triple(options.get("along"), [0., 0., 1.]),
    };
    let made = match word(case, "shape") {
        "rope" => rope(
            &common,
            whole(options.get("segments")),
            triple(options.get("from"), [0.; 3]),
            triple(options.get("direction"), [1., 0., 0.]),
        ),
        "sheet" => sheet(&common, &plane(), or(options.get("shear"), 0.), air),
        _ => cloth(
            &common,
            &plane(),
            number(options.get("young")),
            number(options.get("thickness")),
            number(options.get("density")),
            air,
        ),
    };
    match made {
        Ok(spec) => object(vec![
            ("spec", spec.value()),
            ("signature", text(Lattice::new(spec).signature())),
        ]),
        Err(error) => refused(error),
    }
}

fn drawn(surface: &Surface, changed: Option<bool>) -> Value {
    let single = |list: &[f32]| numbers(list.iter().map(|&v| f64::from(v)));
    let mut out = Vec::new();
    if let Some(changed) = changed {
        out.push(("changed", Value::Bool(changed)));
    }
    out.extend([
        ("positions", single(&surface.positions)),
        ("normals", single(&surface.normals)),
        ("uvs", single(&surface.uvs)),
        (
            "indices",
            numbers(surface.indices.iter().map(|&v| f64::from(v))),
        ),
        ("low", numbers(surface.low)),
        ("high", numbers(surface.high)),
    ]);
    object(out)
}
fn whole_list(value: Option<&Value>) -> Vec<usize> {
    vector(value).into_iter().map(|v| v as usize).collect()
}
fn skin(case: &Value) -> Value {
    let spec = Spec::read(case.get("spec").expect("a spec")).expect("a lattice");
    let options = case.get("options").expect("options");
    let faces = options.get("faces").map(|faces| {
        rows(Some(faces))
            .iter()
            .map(|face| {
                whole_list(Some(face))
                    .try_into()
                    .expect("three nodes to a face")
            })
            .collect()
    });
    let mut skin = match Skin::new(
        &spec,
        &SkinOptions {
            faces,
            thickness: options.get("thickness").map(|v| number(Some(v))),
            radius: options.get("radius").map(|v| number(Some(v))),
            sides: options.get("sides").map_or(8, |v| whole(Some(v))),
            uvs: options.get("uvs").map(|uvs| vector(Some(uvs))),
        },
    ) {
        Ok(skin) => skin,
        Err(error) => return refused(error),
    };
    let told = rows(case.get("looks"))
        .iter()
        .map(|look| {
            let intact: Vec<bool> = rows(look.get("intact"))
                .iter()
                .map(|flag| *flag == Value::Bool(true))
                .collect();
            let places = vector(look.get("places"));
            match skin.update(&places, &intact, &whole_list(look.get("gone"))) {
                Ok(changed) => drawn(skin.surface(), Some(changed)),
                Err(error) => refused(error),
            }
        })
        .collect();
    let part = case.get("part").expect("a part");
    let places: Vec<[f64; 3]> = rows(part.get("places"))
        .iter()
        .map(|place| triple(Some(place), [0.; 3]))
        .collect();
    let part = skin
        .part(
            &whole_list(part.get("nodes")),
            &whole_list(part.get("links")),
            &places,
        )
        .expect("a part of it");
    object(vec![
        ("told", Value::List(told)),
        ("part", drawn(&part, None)),
        ("node", text(&part.scene_node("a \"net\"", Some("silk")))),
    ])
}

fn network(case: &Value, producer: &str) -> Value {
    let build = || -> Result<Network, String> {
        let config = case.get("network").expect("a network");
        let mut sides: Vec<Box<dyn Side>> = Vec::new();
        for side in rows(config.get("sides")) {
            let id = word(side, "id");
            if let Some(spec) = side.get("spec") {
                let spec = Spec::read(spec).map_err(|error| error.to_string())?;
                let pace = whole(side.get("pace")) as u32;
                sides.push(Box::new(LatticeSide::new(id, spec, pace, producer)));
            } else {
                sides.push(Box::new(PointSide {
                    id: id.to_owned(),
                    mass: number(side.get("mass")),
                    position: vector(side.get("position")),
                    velocity: vector(side.get("velocity")),
                    period: number(side.get("period")),
                    own: or(side.get("own"), 0.),
                }));
            }
        }
        let links = rows(config.get("links"))
            .iter()
            .map(|link| LinkSpec {
                between: [0, 1].map(|k| {
                    let ends = rows(link.get("between"));
                    ends[k].text().expect("a name").to_owned()
                }),
                quantities: vec!["momentum".to_owned()],
                law: Box::new(Strut {
                    node: link.get("node").map(|v| whole(Some(v))),
                    stiffness: number(link.get("stiffness")),
                    damping: number(link.get("damping")),
                }),
                after: link.get("after").and_then(Value::text).map(str::to_owned),
            })
            .collect();
        let scheme = config.get("scheme").expect("a scheme");
        Network::new(Config {
            dt: number(config.get("dt")),
            quantities: vec![Quantity {
                name: "momentum".to_owned(),
                unit: "kg·m/s".to_owned(),
                components: 3,
            }],
            sides,
            links,
            scheme: match word(scheme, "kind") {
                "explicit" => Scheme::Explicit,
                "foreseen" => Scheme::Foreseen,
                _ => Scheme::Iterated {
                    tolerance: number(scheme.get("tolerance")),
                    most: whole(scheme.get("most")),
                    weight: number(scheme.get("weight")),
                },
            },
        })
        .map_err(|error| error.to_string())
    };
    let mut network = match build() {
        Ok(network) => network,
        Err(error) => return refused(error),
    };
    let given = Input::read(case.get("given").unwrap_or(&Value::Pairs(Vec::new())));
    let given = given.expect("an input");
    let mut told = Vec::new();
    let windows = whole(case.get("windows"));
    for turn in 0..whole(case.get("turns")) {
        if turn == whole(case.get("turns")) / 2 {
            let saved = network.checkpoint(producer);
            let mut other = build().expect("the same network");
            other
                .restore(&saved, producer)
                .expect("a checkpoint of its own");
            network = other;
        }
        let hands: Vec<(&str, &dyn Any)> = match case.get("to").and_then(Value::text) {
            Some(id) => vec![(id, &given as &dyn Any)],
            None => Vec::new(),
        };
        let tick = network.tick();
        match network.advance(tick, &hands, windows) {
            Ok(receipt) => told.push(object(vec![
                (
                    "passed",
                    Value::List(
                        receipt
                            .passed
                            .iter()
                            .map(|figures| numbers(figures[0].1.iter().copied()))
                            .collect(),
                    ),
                ),
                (
                    "residual",
                    Value::List(
                        receipt
                            .residual
                            .iter()
                            .map(|figures| match figures {
                                Some(figures) => numbers(figures[0].1.iter().copied()),
                                None => Value::Null,
                            })
                            .collect(),
                    ),
                ),
                ("iterations", Value::Number(receipt.iterations as f64)),
                ("miss", Value::Number(receipt.miss)),
            ])),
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

fn main() {
    let mut source = String::new();
    io::stdin().read_to_string(&mut source).expect("a corpus");
    let corpus: Value = serde_json::from_str(&source).expect("a corpus of cases");
    let producer = word(&corpus, "producer").to_owned();
    let answers = rows(corpus.get("cases"))
        .iter()
        .map(|case| match word(case, "kind") {
            "lattice" => run(case, &producer),
            "shape" => shape(case),
            "skin" => skin(case),
            _ => network(case, &producer),
        })
        .collect();
    println!("{}", Value::List(answers).json(false));
}
