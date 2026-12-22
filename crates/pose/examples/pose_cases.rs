//! Reads a JSON array of cases on stdin and prints what comes of them: the
//! Rust side of `scripts/check-pose-parity.mjs`.
use std::io::{self, Read};
use this_3d_json::Value;
use this_3d_pose::{
    BonePose, Entry, Layer, Pose, PoseClip, PoseError, PoseGraph, Rig, RootKey, RootTrack,
    Sample1D, blend_poses, blend_space_1d, resolve_rig_pose, root_motion_delta, sample_pose_clip,
    sample_root_track, slerp_rotation, without_root_motion,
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
fn numbers(values: &[f64]) -> Value {
    Value::List(values.iter().map(|v| Value::Number(*v)).collect())
}
fn count(value: usize) -> Value {
    Value::Number(value as f64)
}

fn number(value: &Value) -> f64 {
    match value {
        Value::Number(n) => *n,
        _ => panic!("expected a number"),
    }
}
fn array<const N: usize>(value: &Value) -> [f64; N] {
    let list = value.list().expect("a list");
    std::array::from_fn(|i| number(&list[i]))
}
fn pairs(value: Option<&Value>) -> &[(String, Value)] {
    match value {
        Some(Value::Pairs(pairs)) => pairs,
        _ => &[],
    }
}
fn weights(value: Option<&Value>) -> Vec<(String, f64)> {
    pairs(value)
        .iter()
        .map(|(name, value)| (name.clone(), number(value)))
        .collect()
}
fn pose(value: &Value) -> Pose {
    Pose(
        pairs(Some(value))
            .iter()
            .map(|(name, bone)| {
                let bone = BonePose {
                    rotation: bone.get("rotation").map(array),
                    position: bone.get("position").map(array),
                    scale: bone.get("scale").map(array),
                };
                (name.clone(), bone)
            })
            .collect(),
    )
}
fn told(pose: &Pose) -> Value {
    Value::Pairs(
        pose.0
            .iter()
            .map(|(name, bone)| {
                let mut out = Vec::new();
                if let Some(q) = &bone.rotation {
                    out.push(("rotation", numbers(q)));
                }
                if let Some(v) = &bone.position {
                    out.push(("position", numbers(v)));
                }
                if let Some(v) = &bone.scale {
                    out.push(("scale", numbers(v)));
                }
                (name.clone(), object(out))
            })
            .collect(),
    )
}
fn weighed(morphs: &[(String, f64)]) -> Value {
    Value::Pairs(
        morphs
            .iter()
            .map(|(name, weight)| (name.clone(), Value::Number(*weight)))
            .collect(),
    )
}

/// What a graph does over a script of `{parameters, events}`, one entry a tick.
fn graph(case: &Value) -> Result<Value, PoseError> {
    let graph = PoseGraph::admit(case.get("document").expect("a document"))?;
    let mut state = graph.initial();
    let mut previous: Option<Pose> = None;
    let mut ticks = Vec::new();
    let mut journal = Vec::new();
    let empty = Vec::new();
    let script = case.get("script").and_then(Value::list).unwrap_or(&empty);
    let stop = case.get("stop").map(|tick| number(tick) as usize);
    for step in std::iter::once(&Value::Null).chain(script) {
        let given = weights(step.get("parameters"));
        let parameters: Vec<_> = given.iter().map(|(name, v)| (name.as_str(), *v)).collect();
        let events: Vec<_> = step
            .get("events")
            .and_then(Value::list)
            .unwrap_or(&[])
            .iter()
            .filter_map(Value::text)
            .collect();
        if *step != Value::Null {
            state = graph.advance(&state, &parameters, &events)?;
            journal.push(Entry {
                tick: state.tick(),
                parameters: Some(given.clone()),
                events: events.iter().map(|name| (*name).to_owned()).collect(),
            });
        }
        // On one tick the state goes through its text, as over a save.
        if stop == Some(ticks.len()) {
            state = graph.decode(&graph.encode(&state)?)?;
        }
        let posed = graph.pose(&state, &parameters, previous.as_ref())?;
        let transition = posed.transition.map_or(Value::Null, |fade| {
            object(vec![
                ("from", fade.from.as_deref().map_or(Value::Null, text)),
                ("progress", Value::Number(fade.progress)),
            ])
        });
        ticks.push(object(vec![
            ("kept", text(&graph.encode(&state)?)),
            ("pose", told(&posed.pose)),
            ("morphs", weighed(&posed.morphs)),
            ("state", text(&posed.state)),
            ("elapsed", count(posed.elapsed as usize)),
            ("transition", transition),
        ]));
        if case.get("previous") == Some(&Value::Bool(true)) {
            previous = Some(posed.pose);
        }
    }
    let again = graph.replay(&journal, state.tick())?;
    Ok(object(vec![
        ("signature", text(graph.signature())),
        ("document", text(&graph.document())),
        ("ticks", Value::List(ticks)),
        ("replayed", Value::Bool(again == state)),
    ]))
}

fn layer(value: &Value) -> Layer {
    Layer {
        pose: value.get("pose").map(pose).unwrap_or_default(),
        weight: value.get("weight").map(number),
        mask: value.get("mask").map(|mask| weights(Some(mask))),
        reference: value.get("reference").map(pose),
    }
}
fn track(value: &Value) -> RootTrack {
    RootTrack {
        keys: value
            .get("keys")
            .and_then(Value::list)
            .unwrap_or(&[])
            .iter()
            .map(|key| RootKey {
                tick: number(key.get("tick").expect("a tick")) as u32,
                position: array(key.get("position").expect("a position")),
            })
            .collect(),
        looping: value.get("loop") == Some(&Value::Bool(true)),
    }
}

fn solve(case: &Value) -> Result<Value, PoseError> {
    let field = |key: &str| case.get(key).unwrap_or_else(|| panic!("no {key}"));
    match case.get("kind").and_then(Value::text) {
        Some("graph") => graph(case),
        Some("decode") => {
            let graph = PoseGraph::admit(field("document"))?;
            let state = graph.decode(field("text").text().expect("a text"))?;
            Ok(text(&graph.encode(&state)?))
        }
        Some("clip") => {
            let rig = Rig::read(field("rig"))?;
            let clip = PoseClip::read(field("clip"), &rig)?;
            let (pose, morphs) = sample_pose_clip(&rig, &clip, number(field("elapsed")) as u32)?;
            Ok(object(vec![
                ("pose", told(&pose)),
                ("morphs", weighed(&morphs)),
            ]))
        }
        Some("resolve") => {
            let rig = Rig::read(field("rig"))?;
            resolve_rig_pose(&rig, &pose(field("pose"))).map(|pose| told(&pose))
        }
        Some("blend") => {
            let layers: Vec<_> = field("layers")
                .list()
                .expect("layers")
                .iter()
                .map(layer)
                .collect();
            let previous = case.get("previous").map(pose);
            blend_poses(&pose(field("base")), &layers, previous.as_ref()).map(|pose| told(&pose))
        }
        Some("slerp") => slerp_rotation(
            array(field("from")),
            array(field("to")),
            number(field("weight")),
        )
        .map(|q| numbers(&q)),
        Some("space") => {
            let samples: Vec<_> = field("samples")
                .list()
                .expect("samples")
                .iter()
                .map(|sample| Sample1D {
                    at: number(sample.get("at").expect("a place")),
                    pose: pose(sample.get("pose").expect("a pose")),
                })
                .collect();
            let out = blend_space_1d(&samples, number(field("value")))?;
            Ok(object(vec![
                ("pose", told(&out.pose)),
                ("lower", count(out.lower)),
                ("upper", count(out.upper)),
                ("weight", Value::Number(out.weight)),
            ]))
        }
        Some("root") => {
            let track = track(field("track"));
            let (from, to) = (number(field("from")) as u32, number(field("to")) as u32);
            let delta = root_motion_delta(&track, from, to)?;
            let at = sample_root_track(&track, to)?;
            let still = without_root_motion(&pose(field("pose")), "hips", &track)?;
            Ok(object(vec![
                ("delta", numbers(&delta)),
                ("cycles", count(at.cycles as usize)),
                ("local", count(at.local as usize)),
                ("inClip", numbers(&at.in_clip)),
                ("position", numbers(&at.position)),
                ("still", told(&still)),
            ]))
        }
        other => panic!("unknown case {other:?}"),
    }
}

fn main() {
    let mut input = String::new();
    io::stdin().read_to_string(&mut input).expect("a text");
    let cases: Value = serde_json::from_str(&input).expect("cases");
    let out = cases
        .list()
        .expect("a list of cases")
        .iter()
        .map(|case| {
            solve(case).unwrap_or_else(|error| object(vec![("error", text(&error.to_string()))]))
        })
        .collect();
    println!("{}", Value::List(out).json(false));
}
