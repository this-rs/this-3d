//! What each effect of an admitted document is, with what it does not say: the
//! defaults are those of a page (`web/src/scene-effects.js`).
use crate::air::Sky;
use crate::layers::{Effect, Kind, Mark, Mist, Sea, light};
use crate::particles::{Emitter, Source, rand, share};
use crate::scene::Object;
use glam::{DAffine3, DQuat, DVec3 as V};
use serde_json::Value;
use std::f64::consts::{PI, TAU};

/// What an effect is attached to: where the node is, whether it shows, and what it draws first.
pub(crate) struct Host<'a> {
    pub frame: DAffine3,
    pub visible: bool,
    pub first: Option<&'a Object>,
}

fn number(e: &Value, key: &str, usual: f64) -> f64 {
    e[key].as_f64().unwrap_or(usual)
}
fn triple(e: &Value, key: &str, usual: V) -> V {
    let Some(list) = e[key].as_array() else {
        return usual;
    };
    V::from_array(std::array::from_fn(|k| list[k].as_f64().unwrap_or(0.)))
}
fn pair(e: &Value, key: &str, usual: [f64; 2]) -> [f64; 2] {
    let Some(list) = e[key].as_array() else {
        return usual;
    };
    std::array::from_fn(|k| list[k].as_f64().unwrap_or(0.))
}
fn list(e: &Value, key: &str, usual: &[f64]) -> Vec<f64> {
    let numbers = |v: &Vec<Value>| v.iter().filter_map(Value::as_f64).collect();
    e[key].as_array().map_or_else(|| usual.to_vec(), numbers)
}
/// A colour as a screen shows it.
fn shown(v: &Value) -> V {
    let Some(text) = v.as_str() else {
        return V::from_array(std::array::from_fn(|k| v[k].as_f64().unwrap_or(1.)));
    };
    let hex: Vec<u32> = text
        .trim_start_matches('#')
        .chars()
        .filter_map(|c| c.to_digit(16))
        .collect();
    let short = hex.len() == 3;
    V::from_array(std::array::from_fn(|k| {
        let (a, b) = if short {
            (hex[k], hex[k])
        } else {
            (hex[2 * k], hex[2 * k + 1])
        };
        f64::from(16 * a + b) / 255.
    }))
}
fn color(e: &Value, key: &str, usual: &str) -> V {
    let usual = Value::from(usual);
    light(shown(e.get(key).unwrap_or(&usual)))
}
fn mark(e: &Value, key: &str, usual: &str) -> Mark {
    match e[key].as_str().unwrap_or(usual) {
        "star" => Mark::Star,
        "smoke" => Mark::Smoke,
        "ring" => Mark::Ring,
        "cross" => Mark::Cross,
        "arrow" => Mark::Arrow,
        "splat" => Mark::Splat,
        "soft" => Mark::Soft,
        _ => Mark::Disc,
    }
}
fn emitter(e: &Value) -> Emitter {
    let (rate, lifetime) = (number(e, "rate", 1.), number(e, "lifetime", 1.));
    let colors = e["colorOverLife"].as_array();
    Emitter {
        seed: number(e, "seed", 0.) as u32,
        rate,
        lifetime,
        count: (rate * lifetime).ceil() as u32,
        position: triple(e, "position", V::ZERO),
        source: match e["emitter"].as_str() {
            Some("box") => Source::Box(triple(e, "extent", V::ONE)),
            Some("sphere") => Source::Sphere(number(e, "radius", 1.)),
            Some("cone") => Source::Cone((number(e, "angle", 25.) * PI / 180.).cos()),
            _ => Source::Point,
        },
        direction: triple(e, "direction", V::Y).normalize(),
        speed: pair(e, "speed", [1., 1.]),
        gravity: triple(e, "gravity", V::ZERO),
        sizes: list(e, "sizeOverLife", &[0.1, 0.1]),
        alphas: list(e, "alphaOverLife", &[1., 0.]),
        colors: colors.map_or_else(|| vec![V::ONE; 2], |list| list.iter().map(shown).collect()),
    }
}
// Wave vector, amplitude and phase in the same order as scene-water.js.
// Cache the rate here, shared by every contact and ray through this water.
// Keep the mean-square elevation of the original three directions.
fn waves(
    seed: u32,
    tall: f64,
    long: f64,
    wind: f64,
    size: [f64; 2],
    segments: u32,
    speed: f64,
) -> Vec<[f64; 5]> {
    const MODES: [(f64, f64, f64); 8] = [
        (0.861, -0.29, 9.4),
        (1047. / 1000., 0.67, 8.7),
        (1.217, 0.16, 7.9),
        (1.413, -0.77, 7.),
        (1.673, 0.98, 6.1),
        (1.946, -0.14, 5.25),
        (2.391, -1.12, 4.3),
        (3.071, 0.34, 3.8),
    ];
    let samples = f64::from(segments) * long * (1.217 / 3.071) / size[0].max(size[1]);
    let spread = |i| (rand(seed, i, 1) - 0.5) * 1.2;
    let phase = |i| rand(seed, i, 2) * TAU;
    let wave = |angle: f64, k: f64, height: f64, rank: u32| {
        let (x, z) = (angle.cos() * k, angle.sin() * k);
        let rate = speed * (9.81 * x.hypot(z)).sqrt();
        [x, z, height, phase(rank), rate]
    };
    if samples <= 2. || tall == 0. {
        return (0..3)
            .map(|rank| {
                let i = f64::from(rank);
                let angle = wind + spread(rank);
                let k = TAU / (long * (1. - 0.28 * i));
                let height = tall * (1. - 0.3 * i) / (1. + i);
                wave(angle, k, height, rank)
            })
            .collect();
    }
    let u = ((samples - 2.) / 3.).min(1.);
    let mix = u * u * (3. - 2. * u);
    let energy = 1. + 0.35_f64.powi(2) + (0.4_f64 / 3.).powi(2);
    let gain = (energy / MODES.iter().map(|m| m.2 * m.2).sum::<f64>()).sqrt();
    let mut waves = Vec::with_capacity(MODES.len());
    for (rank, (frequency, offset, weight)) in MODES.into_iter().enumerate() {
        let i = rank as f64;
        let (base, ratio) = if rank < 3 {
            ((1. - 0.3 * i) / (1. + i), 1. / (1. - 0.28 * i))
        } else {
            (0., frequency / 1.217)
        };
        let angle = wind + spread(rank as u32) * (1. - 0.8 * mix) + offset * mix;
        let k = TAU / long * (ratio * (1. - mix) + frequency / 1.217 * mix);
        let height = base * (1. - mix) + weight * gain * mix;
        waves.push(wave(angle, k, height, rank as u32));
    }
    let scale = tall * (energy / waves.iter().map(|w| w[2] * w[2]).sum::<f64>()).sqrt();
    for wave in &mut waves {
        wave[2] *= scale;
    }
    waves
}
fn sea(e: &Value, above: Option<&Sky>) -> Sea {
    let (seed, tall) = (number(e, "seed", 0.) as u32, number(e, "waveHeight", 0.2));
    let (long, wind) = (
        number(e, "waveLength", 4.),
        number(e, "windDirection", 0.) * PI / 180.,
    );
    let size = pair(e, "size", [20., 20.]);
    let segments = number(e, "segments", 64.) as u32;
    let speed = number(e, "waveSpeed", 1.);
    // Sample the scene sky without the sun's disc. See reflectedSky on the page.
    let sky = match above {
        Some(s) if e.get("skyColor").is_none() => s.even(V::Y),
        _ => color(e, "skyColor", "#8fb8e8"),
    };
    let horizon = match above {
        Some(s) if e.get("horizonColor").is_none() => {
            (s.even(V::X) + s.even(-V::X) + s.even(V::Z) + s.even(-V::Z)) * 0.25
        }
        _ => color(e, "horizonColor", "#dbe9f5"),
    };
    Sea {
        size,
        segments,
        waves: waves(seed, tall, long, wind, size, segments, speed),
        color: color(e, "color", "#1e6f8f"),
        deep: color(e, "absorptionColor", "#0a3a4a"),
        sky,
        horizon,
        depth: number(e, "depth", 2.),
        opacity: number(e, "opacity", 0.85),
        foam: number(e, "foam", 0.4),
        tall,
    }
}
/// The kinds of the effects of an admitted document that a ray may go through.
#[cfg(feature = "gpu")]
pub(crate) fn kinds(doc: &Value) -> std::collections::BTreeSet<String> {
    let list = doc["effects"].as_array().map_or(&[][..], Vec::as_slice);
    let through = |e: &&Value| e["enabled"] != false && e.get("text").is_none();
    list.iter()
        .filter(through)
        .filter_map(|e| Some(e["kind"].as_str()?.to_owned()))
        .collect()
}
/// The effects of an admitted document that show, in its order. `host` says what a node is.
pub(crate) fn read<'a>(doc: &Value, sky: &Sky, host: impl Fn(&str) -> Host<'a>) -> Vec<Effect> {
    let Some(list) = doc.get("effects").and_then(Value::as_array) else {
        return Vec::new();
    };
    let above = doc["environment"]["sky"].is_object().then_some(sky);
    let mut effects = Vec::new();
    for e in list.iter().filter(|e| e["enabled"] != false) {
        let node = e["attach"].as_str().map(&host);
        let place = node.as_ref().map_or(DAffine3::IDENTITY, |node| node.frame);
        let at = triple(e, "position", V::ZERO);
        let moved = place * DAffine3::from_translation(at);
        let seed = number(e, "seed", 0.);
        let trails = e["kind"] == "trails";
        // A trail is where its node was, whether that one shows or not.
        let shows = trails || node.as_ref().is_none_or(|node| node.visible);
        let (usual, adds) = match e["kind"].as_str() {
            Some("trails") => ("#ffffff", e["blend"] != "normal"),
            Some("glow") => ("#66ccff", true),
            _ => ("#ffffff", e["blend"] == "additive"),
        };
        let (frame, kind) = match e["kind"].as_str() {
            Some("particles") => (
                place,
                Kind::Particles {
                    emitter: emitter(e),
                    mark: mark(e, "sprite", "disc"),
                },
            ),
            Some("decals") => {
                let n = triple(e, "normal", V::Y).normalize();
                let turned = DQuat::from_rotation_z(number(e, "rotation", 0.) * PI / 180.);
                let laid = facing(n) * turned;
                let [w, h] = pair(e, "size", [1., 1.]);
                let kind = Kind::Decal {
                    half: [w / 2., h / 2.],
                    mark: mark(e, "pattern", "soft"),
                    seed: seed % 1024. / 1024.,
                };
                (
                    place * DAffine3::from_rotation_translation(laid, at + n * 0.003),
                    kind,
                )
            }
            // What it says is a picture that a host has to draw.
            Some("billboards") if e.get("text").is_some() => continue,
            Some("billboards") => {
                let half = number(e, "size", 1.) / 2.;
                (
                    moved,
                    Kind::Sign {
                        half: [half; 2],
                        mark: mark(e, "icon", "disc"),
                    },
                )
            }
            Some("trails") => {
                let kind = Kind::Trail {
                    segments: number(e, "segments", 32.) as usize,
                    duration: number(e, "duration", 1.),
                    width: number(e, "width", 0.1),
                    node: place.translation,
                };
                (DAffine3::IDENTITY, kind)
            }
            Some("water") => (moved, Kind::Water(sea(e, above))),
            Some("volume") => {
                let mist = Mist {
                    half: triple(e, "size", V::splat(4.)) / 2.,
                    color: color(e, "color", "#ffffff"),
                    dense: number(e, "density", 0.5),
                    noise: number(e, "noise", 0.5),
                    shafts: number(e, "shafts", 0.),
                    light: triple(e, "lightDirection", V::NEG_Y).normalize_or_zero(),
                    seed: seed % 1024.,
                };
                (moved, Kind::Mist(mist))
            }
            _ => {
                let Some(first) = node.and_then(|node| node.first) else {
                    continue;
                };
                let shell = first
                    .clone()
                    .around(place.translation, number(e, "scale", 1.08));
                (
                    place,
                    Kind::Rim {
                        shell: Box::new(shell),
                        strength: number(e, "intensity", 1.),
                        power: number(e, "power", 2.),
                    },
                )
            }
        };
        let effect = Effect {
            id: e["id"].as_str().unwrap_or_default().into(),
            kind,
            frame,
            color: color(e, "color", usual),
            opacity: number(e, "opacity", 1.),
            adds,
        };
        effects.push((effect, shows));
    }
    if let Some(budget) = doc["effectLimits"]["maxParticles"].as_u64() {
        let first = |id: &str| {
            list.iter()
                .find(|e| e["id"] == id)
                .map_or(0., |e| number(e, "priority", 0.))
        };
        let mut emitters: Vec<_> = effects
            .iter_mut()
            .filter_map(|(effect, _)| match &mut effect.kind {
                Kind::Particles { emitter, .. } => {
                    Some((effect.id.as_str(), first(&effect.id), emitter))
                }
                _ => None,
            })
            .collect();
        share(&mut emitters, budget as u32);
    }
    // What its node hides has had its share of that all the same.
    effects
        .into_iter()
        .filter_map(|(effect, shows)| shows.then_some(effect))
        .collect()
}
/// The turn that takes the third axis there, by the shortest way, as Three has it.
fn facing(n: V) -> DQuat {
    let r = n.z + 1.;
    let q = if r < 1e-8 {
        DQuat::from_xyzw(0., -1., 0., 0.)
    } else {
        DQuat::from_xyzw(-n.y, n.x, 0., r)
    };
    q.normalize()
}
