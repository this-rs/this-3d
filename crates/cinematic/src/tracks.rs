//! Headless sampling for the authored this.cinematic/1 tracks, in seconds.
use crate::{CinematicError, validate_cinematic};
use serde_json::{Value, json};

#[derive(Debug)]
pub struct CinematicSequence {
    document: Value,
    duration: f64,
}

fn number(value: &Value) -> f64 {
    value.as_f64().expect("validated numeric channel")
}

fn mix(a: f64, b: f64, u: f64) -> f64 {
    match u {
        0.0 => a,
        1.0 => b,
        _ => a + (b - a) * u,
    }
}

fn spline(a: f64, b: f64, c: f64, d: f64, u: f64) -> f64 {
    0.5 * (2.0 * b
        + (c - a) * u
        + (2.0 * a - 5.0 * b + 4.0 * c - d) * u * u
        + (3.0 * b - a - 3.0 * c + d) * u * u * u)
}

fn progress(a: &Value, b: &Value, t: f64) -> f64 {
    if b["cut"] == true {
        return 0.0;
    }
    let u = (t - number(&a["at"])) / (number(&b["at"]) - number(&a["at"]));
    let v = 1.0 - u;
    match b["ease"].as_str() {
        Some("step") => 0.0,
        Some("easeIn") => u * u * u,
        Some("easeOut") => 1.0 - v * v * v,
        Some("easeInOut") if u < 0.5 => 4.0 * u * u * u,
        Some("easeInOut") => 1.0 - 4.0 * v * v * v,
        _ => u,
    }
}

#[derive(Default)]
struct Neighbors<'a> {
    before: Option<&'a Value>,
    at: Option<&'a Value>,
    next: Option<&'a Value>,
    after: Option<&'a Value>,
}
fn locate<'a>(keys: &'a [Value], t: f64, name: Option<&str>) -> Neighbors<'a> {
    let mut result = Neighbors::default();
    for key in keys {
        if name.is_some_and(|n| key.get(n).is_none()) {
            continue;
        }
        if number(&key["at"]) <= t {
            result.before = result.at;
            result.at = Some(key);
        } else if result.next.is_none() {
            result.next = Some(key);
        } else {
            result.after = Some(key);
            break;
        }
    }
    result
}
fn jump(key: &Value) -> bool {
    key["cut"] == true || key["ease"] == "step"
}

fn vec3(v: &Value) -> [f64; 3] {
    if let Some(value) = v.as_f64() {
        return [value; 3];
    } // scalar scale
    std::array::from_fn(|i| number(&v[i]))
}
fn mix3(a: &Value, b: &Value, u: f64) -> [f64; 3] {
    let a = vec3(a);
    if u == 0.0 {
        return a;
    }
    let b = vec3(b);
    std::array::from_fn(|i| mix(a[i], b[i], u))
}

fn channel(keys: &[Value], t: f64, name: &str, curved: bool) -> Option<Value> {
    let n = locate(keys, t, Some(name));
    match (n.at, n.next) {
        (None, None) => None,
        (Some(k), None) | (None, Some(k)) => Some(if name == "scale" {
            json!(vec3(&k[name]))
        } else {
            k[name].clone()
        }),
        (Some(from), Some(to)) => {
            let u = progress(from, to, t);
            if name != "scale" && from[name].is_number() {
                return Some(json!(mix(number(&from[name]), number(&to[name]), u)));
            }
            if u == 0.0 || !curved {
                return Some(json!(mix3(&from[name], &to[name], u)));
            }
            let p1 = vec3(&from[name]);
            let p2 = vec3(&to[name]);
            let p0 = n
                .before
                .filter(|_| !jump(from))
                .map_or(p1, |k| vec3(&k[name]));
            let p3 = n.after.filter(|k| !jump(k)).map_or(p2, |k| vec3(&k[name]));
            Some(json!(std::array::from_fn::<_, 3, _>(|i| spline(
                p0[i], p1[i], p2[i], p3[i], u
            ))))
        }
    }
}

fn camera(track: &Value, keys: &[Value], t: f64) -> Value {
    let n = locate(keys, t, None);
    let from = n.at.or(n.next).expect("validated camera keys");
    let to = n.at.and(n.next).unwrap_or(from);
    let u = if std::ptr::eq(from, to) {
        0.0
    } else {
        progress(from, to, t)
    };
    let point = |name: &str| {
        from.get(name)
            .map_or(Value::Null, |a| json!(mix3(a, &to[name], u)))
    };
    let node = |name: &str| {
        from.get(name).map_or(Value::Null, |a| {
            let zero = json!([0, 0, 0]);
            let b = &to[name];
            json!({"node":a["node"],"offset":mix3(
            a.get("offset").unwrap_or(&zero), b.get("offset").unwrap_or(&zero),u)})
        })
    };
    let position = if track["path"] == "catmullRom" && u != 0.0 && from.get("position").is_some() {
        channel(keys, t, "position", true).unwrap_or(Value::Null)
    } else {
        point("position")
    };
    let shot = keys
        .iter()
        .skip(1)
        .take_while(|k| number(&k["at"]) <= t)
        .filter(|k| k["cut"] == true)
        .count();
    json!({"position":position,"follow":node("follow"),"target":point("target"),
        "lookAt":node("lookAt"),"shot":shot,
        "fov":from.get("fov").map(|v|mix(number(v),number(&to["fov"]),u))})
}

impl CinematicSequence {
    /// Admit the same authored track format as the web sequencer. An optional
    /// scene v2 document lets the validator check node/light references.
    pub fn from_json(document: &str, scene: Option<&str>) -> Result<Self, CinematicError> {
        validate_cinematic(document, scene).map_err(CinematicError)?;
        let document: Value =
            serde_json::from_str(document).map_err(|e| CinematicError(e.to_string()))?;
        Ok(Self {
            duration: number(&document["duration"]),
            document,
        })
    }

    pub fn duration(&self) -> f64 {
        self.duration
    }

    /// The same JSON sample shape as `sampleCinematic`, at finite seconds.
    /// No world, renderer, host callback or previous sample is required.
    pub fn sample(&self, seconds: f64) -> Result<Value, CinematicError> {
        if !seconds.is_finite() {
            return Err(CinematicError("expected finite seconds".into()));
        }
        let t = seconds.max(0.0).min(self.duration);
        let mut sample = json!({"time":t,"camera":null,"nodes":[],"lights":[],"clips":[],
            "fade":{"value":0,"color":[0,0,0]},"letterbox":0});
        for track in self.document["tracks"]
            .as_array()
            .expect("validated tracks")
        {
            if track["type"] == "events" {
                continue;
            }
            let keys = track["keys"].as_array().expect("validated keys");
            match track["type"].as_str() {
                Some("camera") => sample["camera"] = camera(track, keys, t),
                Some("node") => {
                    let mut row = json!({"node":track["node"]});
                    for name in ["position", "rotation", "scale"] {
                        if let Some(value) = channel(
                            keys,
                            t,
                            name,
                            name == "position" && track["path"] == "catmullRom",
                        ) {
                            row[name] = value;
                        }
                    }
                    let n = locate(keys, t, Some("visible"));
                    if let Some(key) = n.at.or(n.next) {
                        row["visible"] = key["visible"].clone();
                    }
                    sample["nodes"]
                        .as_array_mut()
                        .expect("output array")
                        .push(row);
                }
                Some("light") => {
                    let mut row = json!({"light":track["light"]});
                    for name in ["intensity", "color"] {
                        if let Some(value) = channel(keys, t, name, false) {
                            row[name] = value;
                        }
                    }
                    sample["lights"]
                        .as_array_mut()
                        .expect("output array")
                        .push(row);
                }
                Some("clip") => {
                    if let Some(key) = locate(keys, t, None).at.filter(|k| k["stop"] != true) {
                        let at = number(&key["at"]);
                        let speed = key["speed"].as_f64().unwrap_or(1.0);
                        sample["clips"]
                            .as_array_mut()
                            .expect("output array")
                            .push(json!({
                                "node":track["node"],"name":key["clip"],"at":at,"time":(t-at)*speed,
                                "speed":speed,"loop":key["loop"].as_bool().unwrap_or(false)
                            }));
                    }
                }
                Some("fade") => {
                    sample["fade"] = json!({"value":channel(keys,t,"value",false),
                    "color":track.get("color").cloned().unwrap_or_else(||json!([0,0,0]))})
                }
                Some("letterbox") => {
                    sample["letterbox"] = channel(keys, t, "value", false).expect("validated value")
                }
                _ => unreachable!("validated track type"),
            }
        }
        Ok(sample)
    }

    /// Time-ordered events in (from, to], with optional inclusion of from.
    /// Ties retain track order then event order. This never dispatches events.
    pub fn events_between(
        &self,
        from: f64,
        to: f64,
        inclusive_start: bool,
    ) -> Result<Vec<Value>, CinematicError> {
        if !from.is_finite() || !to.is_finite() {
            return Err(CinematicError("expected finite seconds".into()));
        }
        let mut events = Vec::new();
        for (index, track) in self.document["tracks"]
            .as_array()
            .expect("validated tracks")
            .iter()
            .enumerate()
        {
            if track["type"] != "events" {
                continue;
            }
            for event in track["events"].as_array().expect("validated events") {
                let t = number(&event["at"]);
                if (t > from || (inclusive_start && t == from)) && t <= to {
                    let mut row = event.clone();
                    row["track"] = json!(index);
                    events.push(row);
                }
            }
        }
        events.sort_by(|a, b| {
            number(&a["at"])
                .partial_cmp(&number(&b["at"]))
                .expect("finite values")
        });
        Ok(events)
    }
}
