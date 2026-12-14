//! Admission of `this.cinematic/1` documents, independent of JS.
//!
//! This is the validator only: a native host can refuse a document before any
//! JS runs. Paths and messages match `web/src/cinematic.js` word for word; both
//! sides run `web/test/support/cinematic-cases.json`.
use serde_json::{Map, Value};
use std::collections::{BTreeMap, BTreeSet};

const FORMAT: &str = "this.cinematic/1";
const MAX_BYTES: usize = 524_288;
const MAX_DURATION: f64 = 600.;
const MAX_TRACKS: usize = 32;
const MAX_ENTRIES: usize = 256;
const MAX_KEYS: usize = 2048;
const MAX_ERRORS: usize = 32;
const EASES: [&str; 5] = ["linear", "easeIn", "easeOut", "easeInOut", "step"];
const TYPES: [&str; 7] = [
    "camera",
    "node",
    "light",
    "clip",
    "events",
    "fade",
    "letterbox",
];
const PATHS: [&str; 2] = ["linear", "catmullRom"];
const VEC: &str = "expected [x, y, z] with finite numbers in -1000..1000";
const NODE_ID: &str =
    "expected a node id (lowercase letters, digits, \"-\" and \".\", at most 64 characters)";
const BOOL: &str = "expected true or false";
const COLOR: &str = "expected [r, g, b] with numbers in 0..1";

type Object = Map<String, Value>;

fn num(v: Option<&Value>, lo: f64, hi: f64) -> bool {
    v.and_then(Value::as_f64)
        .is_some_and(|n| n >= lo && n <= hi)
}
fn vec3(v: Option<&Value>, lo: f64, hi: f64) -> bool {
    v.and_then(Value::as_array)
        .is_some_and(|a| a.len() == 3 && a.iter().all(|n| num(Some(n), lo, hi)))
}
fn utf16(s: &str) -> usize {
    s.encode_utf16().count()
}
fn id(v: Option<&Value>) -> Option<&str> {
    v.and_then(Value::as_str).filter(|s| {
        utf16(s) <= 64
            && s.split(['-', '.']).all(|word| {
                !word.is_empty()
                    && word
                        .bytes()
                        .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit())
            })
    })
}
fn simple(key: &str) -> bool {
    (1..=32).contains(&key.len())
        && key
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || c == b'_' || c == b'-')
}
fn one_of(list: &[&str]) -> String {
    format!("expected one of {}", list.join(", "))
}
// The set JavaScript's String.prototype.trim removes.
fn blank(s: &str) -> bool {
    s.chars()
        .all(|c| (c.is_whitespace() && c != '\u{85}') || c == '\u{feff}')
}
fn data_fits(value: &Value) -> bool {
    fn visit(v: &Value, depth: usize, values: &mut usize) -> bool {
        *values += 1;
        if *values > 64 {
            return false;
        }
        match v {
            Value::Null | Value::Bool(_) | Value::Number(_) => true,
            Value::String(s) => utf16(s) <= 256,
            _ if depth >= 4 => false,
            Value::Array(a) => a.iter().all(|x| visit(x, depth + 1, values)),
            Value::Object(o) => o
                .iter()
                .all(|(k, x)| utf16(k) <= 64 && visit(x, depth + 1, values)),
        }
    }
    visit(value, 0, &mut 0)
}

#[derive(Clone, Copy, PartialEq)]
enum Order {
    Strict,
    Cut,
    Loose,
}

struct Checker {
    errors: Vec<String>,
    duration: f64,
    budget: usize,
    /// Node id to "is an asset node", when a scene was supplied.
    nodes: Option<BTreeMap<String, bool>>,
    lights: usize,
}

impl Checker {
    fn fail(&mut self, path: &str, message: &str) -> bool {
        if self.errors.len() < MAX_ERRORS {
            self.errors.push(format!("{path}: {message}"));
        }
        false
    }
    fn record<'a>(
        &mut self,
        v: Option<&'a Value>,
        allowed: &[&str],
        path: &str,
    ) -> Option<&'a Object> {
        let Some(fields) = v.and_then(Value::as_object) else {
            self.fail(path, "expected an object");
            return None;
        };
        let mut unknown: Vec<&str> = fields
            .keys()
            .map(String::as_str)
            .filter(|k| !allowed.contains(k))
            .collect();
        unknown.sort_unstable();
        for key in unknown {
            let name = if simple(key) { key } else { "?" };
            self.fail(
                &format!("{path}.{name}"),
                &format!("unsupported field; allowed: {}", allowed.join(", ")),
            );
        }
        Some(fields)
    }
    fn optional(
        &mut self,
        v: Option<&Value>,
        ok: impl Fn(&Value) -> bool,
        path: &str,
        message: &str,
    ) -> bool {
        v.is_none_or(|v| ok(v) || self.fail(path, message))
    }
    fn node_ref(&mut self, v: Option<&Value>, path: &str, asset: bool) -> Option<String> {
        let Some(name) = id(v) else {
            self.fail(path, NODE_ID);
            return None;
        };
        if let Some(nodes) = &self.nodes {
            match nodes.get(name) {
                None => {
                    self.fail(
                        path,
                        &format!("unknown node \"{name}\"; use the id of a node of the scene"),
                    );
                    return None;
                }
                Some(false) if asset => {
                    self.fail(
                        path,
                        &format!(
                            "node \"{name}\" is not an asset node; only asset nodes carry animation clips"
                        ),
                    );
                    return None;
                }
                _ => {}
            }
        }
        Some(name.to_owned())
    }
    fn any_of(&mut self, key: &Object, kp: &str, channels: &[&str]) {
        if !channels.iter().any(|c| key.contains_key(*c)) {
            self.fail(
                kp,
                &format!("expected at least one of {}", channels.join(", ")),
            );
        }
    }
    /// A camera position or target is either a fixed point or a scene node.
    fn source(&mut self, key: &Object, kp: &str, point: &str, node: &str) -> Option<String> {
        if key.contains_key(point) == key.contains_key(node) {
            self.fail(kp, &format!("expected exactly one of {point} or {node}"));
            return None;
        }
        if key.contains_key(point) {
            if vec3(key.get(point), -1000., 1000.) {
                return Some("point".to_owned());
            }
            self.fail(&format!("{kp}.{point}"), VEC);
            return None;
        }
        let rp = format!("{kp}.{node}");
        let reference = self.record(key.get(node), &["node", "offset"], &rp)?;
        let known = self.node_ref(reference.get("node"), &format!("{rp}.node"), false);
        let placed = self.optional(
            reference.get("offset"),
            |v| vec3(Some(v), -1000., 1000.),
            &format!("{rp}.offset"),
            VEC,
        );
        known.filter(|_| placed).map(|name| format!("node:{name}"))
    }
    #[allow(clippy::too_many_arguments)]
    fn entries(
        &mut self,
        track: &Object,
        field: &str,
        path: &str,
        fields: &[&str],
        order: Order,
        each: &mut dyn FnMut(&mut Self, &Object, &str, bool),
    ) {
        let list = match track.get(field).and_then(Value::as_array) {
            Some(list) if (1..=MAX_ENTRIES).contains(&list.len()) => list,
            _ => {
                self.fail(
                    &format!("{path}.{field}"),
                    "expected an array of 1 to 256 entries",
                );
                return;
            }
        };
        self.budget += list.len();
        let (mut last, mut tied, mut previous) = (None::<f64>, false, false);
        for (i, value) in list.iter().enumerate() {
            let kp = format!("{path}.{field}[{i}]");
            let Some(key) = self.record(Some(value), fields, &kp) else {
                previous = false;
                continue;
            };
            if !num(key.get("at"), 0., self.duration) {
                self.fail(
                    &format!("{kp}.at"),
                    "expected a time in seconds from 0 to duration",
                );
            } else {
                let at = key["at"].as_f64().unwrap();
                if let Some(last) = last {
                    let shared = at == last;
                    let cut = key.get("cut") == Some(&Value::Bool(true));
                    let ok = at > last
                        || (shared
                            && (order == Order::Loose || (order == Order::Cut && cut && !tied)));
                    if !ok {
                        self.fail(
                            &format!("{kp}.at"),
                            match order {
                                Order::Loose => "must not be earlier than the previous event",
                                Order::Cut => {
                                    "must be later than the previous key (one key with cut: true may share its time)"
                                }
                                Order::Strict => "must be later than the previous key",
                            },
                        );
                    }
                    tied = shared;
                }
                last = Some(at);
            }
            if fields.contains(&"ease") {
                self.optional(
                    key.get("ease"),
                    |v| v.as_str().is_some_and(|s| EASES.contains(&s)),
                    &format!("{kp}.ease"),
                    &one_of(&EASES),
                );
            }
            each(self, key, &kp, previous);
            previous = true;
        }
    }

    fn track(&mut self, index: usize, value: &Value, seen: &mut Seen) {
        let path = format!("tracks[{index}]");
        let Some(track) = value.as_object() else {
            self.fail(&path, "expected an object");
            return;
        };
        let Some(kind) = track
            .get("type")
            .and_then(Value::as_str)
            .filter(|t| TYPES.contains(t))
        else {
            self.fail(&format!("{path}.type"), &one_of(&TYPES));
            return;
        };
        if matches!(kind, "camera" | "fade" | "letterbox") && !seen.single.insert(kind.to_owned()) {
            self.fail(&path, &format!("duplicate {kind} track; keep a single one"));
        }
        let whole = Some(value);
        let path_field = |c: &mut Self| {
            c.optional(
                track.get("path"),
                |v| v.as_str().is_some_and(|s| PATHS.contains(&s)),
                &format!("{path}.path"),
                &one_of(&PATHS),
            );
        };
        match kind {
            "camera" => {
                self.record(whole, &["type", "path", "keys"], &path);
                path_field(self);
                let mut with_fov = None::<bool>;
                let mut sources: Option<[Option<String>; 2]> = None;
                let fields = [
                    "at", "position", "follow", "target", "lookAt", "fov", "ease", "cut",
                ];
                self.entries(track, "keys", &path, &fields, Order::Cut, &mut |c, key, kp, previous| {
                    c.optional(key.get("cut"), Value::is_boolean, &format!("{kp}.cut"), BOOL);
                    let now = [
                        c.source(key, kp, "position", "follow"),
                        c.source(key, kp, "target", "lookAt"),
                    ];
                    if now.iter().all(|s| s.as_deref() == Some("point")) {
                        let axis = |name: &str, i: usize| key[name][i].as_f64();
                        if (0..3).all(|i| axis("position", i) == axis("target", i)) {
                            c.fail(&format!("{kp}.target"), "must differ from position");
                        }
                    }
                    c.optional(
                        key.get("fov"),
                        |v| num(Some(v), 1., 120.),
                        &format!("{kp}.fov"),
                        "expected degrees from 1 to 120",
                    );
                    let has_fov = key.contains_key("fov");
                    match with_fov {
                        None => with_fov = Some(has_fov),
                        Some(expected) if expected != has_fov => {
                            c.fail(&format!("{kp}.fov"), "set fov on every camera key or on none");
                        }
                        _ => {}
                    }
                    let jump = key.get("cut") == Some(&Value::Bool(true))
                        || key.get("ease").and_then(Value::as_str) == Some("step");
                    if let (true, Some(before), false) = (previous, &sources, jump) {
                        for (s, names) in [["position", "follow"], ["target", "lookAt"]]
                            .iter()
                            .enumerate()
                        {
                            if now[s].is_some() && before[s].is_some() && now[s] != before[s] {
                                c.fail(
                                    kp,
                                    &format!(
                                        "{0} source differs from the previous key; add cut: true to switch between {0} and {1} or between nodes",
                                        names[0], names[1]
                                    ),
                                );
                            }
                        }
                    }
                    sources = Some(now);
                });
            }
            "node" => {
                self.record(whole, &["type", "node", "path", "keys"], &path);
                let at = format!("{path}.node");
                if let Some(name) = self.node_ref(track.get("node"), &at, false)
                    && !seen.nodes.insert(name.clone())
                {
                    self.fail(
                            &at,
                            &format!(
                                "node \"{name}\" already has a node track; merge the keys into one track"
                            ),
                        );
                }
                path_field(self);
                let fields = ["at", "position", "rotation", "scale", "visible", "ease"];
                self.entries(
                    track,
                    "keys",
                    &path,
                    &fields,
                    Order::Strict,
                    &mut |c, key, kp, _| {
                        c.any_of(key, kp, &["position", "rotation", "scale", "visible"]);
                        c.optional(
                            key.get("position"),
                            |v| vec3(Some(v), -1000., 1000.),
                            &format!("{kp}.position"),
                            VEC,
                        );
                        c.optional(
                            key.get("rotation"),
                            |v| vec3(Some(v), -3600., 3600.),
                            &format!("{kp}.rotation"),
                            "expected [x, y, z] Euler degrees in -3600..3600",
                        );
                        c.optional(
                            key.get("scale"),
                            |v| num(Some(v), 0.0001, 100.) || vec3(Some(v), 0.0001, 100.),
                            &format!("{kp}.scale"),
                            "expected a number or [x, y, z] in 0.0001..100",
                        );
                        c.optional(
                            key.get("visible"),
                            Value::is_boolean,
                            &format!("{kp}.visible"),
                            BOOL,
                        );
                    },
                );
            }
            "light" => {
                self.record(whole, &["type", "light", "keys"], &path);
                let at = format!("{path}.light");
                let light = track
                    .get("light")
                    .and_then(Value::as_f64)
                    .filter(|n| n.fract() == 0. && (0. ..=15.).contains(n));
                match light {
                    None => {
                        self.fail(
                            &at,
                            "expected a light index from 0 to 15 (position in the scene lights array)",
                        );
                    }
                    Some(light) => {
                        let light = light as usize;
                        if self.nodes.is_some() && light >= self.lights {
                            let count = self.lights;
                            self.fail(
                                &at,
                                &format!("light index out of range; the scene has {count} lights"),
                            );
                        }
                        if !seen.lights.insert(light) {
                            self.fail(
                                &at,
                                "this light already has a light track; merge the keys into one track",
                            );
                        }
                    }
                }
                let fields = ["at", "intensity", "color", "ease"];
                self.entries(
                    track,
                    "keys",
                    &path,
                    &fields,
                    Order::Strict,
                    &mut |c, key, kp, _| {
                        c.any_of(key, kp, &["intensity", "color"]);
                        c.optional(
                            key.get("intensity"),
                            |v| num(Some(v), 0., 100.),
                            &format!("{kp}.intensity"),
                            "expected a number from 0 to 100",
                        );
                        c.optional(
                            key.get("color"),
                            |v| vec3(Some(v), 0., 1.),
                            &format!("{kp}.color"),
                            COLOR,
                        );
                    },
                );
            }
            "clip" => {
                self.record(whole, &["type", "node", "keys"], &path);
                let at = format!("{path}.node");
                if let Some(name) = self.node_ref(track.get("node"), &at, true)
                    && !seen.clips.insert(name.clone())
                {
                    self.fail(
                            &at,
                            &format!(
                                "node \"{name}\" already has a clip track; merge the keys into one track"
                            ),
                        );
                }
                let fields = ["at", "clip", "speed", "loop", "stop"];
                self.entries(
                    track,
                    "keys",
                    &path,
                    &fields,
                    Order::Strict,
                    &mut |c, key, kp, _| {
                        if let Some(stop) = key.get("stop") {
                            if stop != &Value::Bool(true) {
                                c.fail(&format!("{kp}.stop"), "expected true");
                            }
                            if ["clip", "speed", "loop"]
                                .iter()
                                .any(|k| key.contains_key(*k))
                            {
                                c.fail(kp, "a stop key takes only at and stop");
                            }
                            return;
                        }
                        let named = key
                            .get("clip")
                            .and_then(Value::as_str)
                            .is_some_and(|s| !blank(s) && utf16(s) <= 120);
                        if !named {
                            c.fail(
                                &format!("{kp}.clip"),
                                "expected a clip name of 1 to 120 characters (or stop: true)",
                            );
                        }
                        c.optional(
                            key.get("speed"),
                            |v| num(Some(v), 0., 16.) && v.as_f64() != Some(0.),
                            &format!("{kp}.speed"),
                            "expected a number greater than 0 and at most 16",
                        );
                        c.optional(
                            key.get("loop"),
                            Value::is_boolean,
                            &format!("{kp}.loop"),
                            BOOL,
                        );
                    },
                );
            }
            "events" => {
                self.record(whole, &["type", "events"], &path);
                let fields = ["at", "name", "data"];
                self.entries(track, "events", &path, &fields, Order::Loose, &mut |c, key, kp, _| {
                    if id(key.get("name")).is_none() {
                        c.fail(
                            &format!("{kp}.name"),
                            "expected an event name like \"subtitle.show\" (lowercase letters, digits, \"-\" and \".\", at most 64 characters)",
                        );
                    }
                    c.optional(
                        key.get("data"),
                        data_fits,
                        &format!("{kp}.data"),
                        "expected plain JSON data (at most 64 values, depth 4, strings of at most 256 characters)",
                    );
                });
            }
            _ => {
                let fade = kind == "fade";
                if fade {
                    self.record(whole, &["type", "color", "keys"], &path);
                    self.optional(
                        track.get("color"),
                        |v| vec3(Some(v), 0., 1.),
                        &format!("{path}.color"),
                        COLOR,
                    );
                } else {
                    self.record(whole, &["type", "keys"], &path);
                }
                let fields = ["at", "value", "ease"];
                self.entries(track, "keys", &path, &fields, Order::Strict, &mut |c, key, kp, _| {
                    if !num(key.get("value"), 0., if fade { 1. } else { 0.5 }) {
                        c.fail(
                            &format!("{kp}.value"),
                            if fade {
                                "expected a number from 0 to 1"
                            } else {
                                "expected a number from 0 to 0.5 (fraction of the viewport height covered by each bar)"
                            },
                        );
                    }
                });
            }
        }
    }
}

#[derive(Default)]
struct Seen {
    single: BTreeSet<String>,
    nodes: BTreeSet<String>,
    lights: BTreeSet<usize>,
    clips: BTreeSet<String>,
}

/// Every finding as `path: message`, at most 32. Empty means admitted.
///
/// With `scene`, the targeted nodes and lights must exist in that scene v2
/// JSON. The scene itself is not validated here.
pub fn check_cinematic(source: &str, scene: Option<&str>) -> Vec<String> {
    let mut c = Checker {
        errors: Vec::new(),
        duration: MAX_DURATION,
        budget: 0,
        nodes: None,
        lights: 2,
    };
    if let Some(scene) = scene {
        let parsed = (scene.len() <= MAX_BYTES)
            .then(|| serde_json::from_str::<Value>(scene).ok())
            .flatten();
        let Some(nodes) = parsed
            .as_ref()
            .filter(|v| v.is_object())
            .and_then(|v| v["nodes"].as_array())
        else {
            c.fail("scene", "expected a SceneV2 document");
            return c.errors;
        };
        c.nodes = Some(
            nodes
                .iter()
                .filter_map(|n| {
                    let name = n.as_object()?.get("id")?.as_str()?;
                    Some((name.to_owned(), n.get("asset").is_some()))
                })
                .collect(),
        );
        // An omitted light list means the builder's default pair.
        if let Some(lights) = parsed.as_ref().and_then(|v| v["lights"].as_array()) {
            c.lights = lights.len();
        }
    }
    if source.len() > MAX_BYTES {
        c.fail("cinematic", "document exceeds 512 KiB");
        return c.errors;
    }
    let Ok(doc) = serde_json::from_str::<Value>(source) else {
        c.fail("cinematic", "expected a JSON document");
        return c.errors;
    };
    let top = ["format", "title", "duration", "skippable", "tracks"];
    let Some(fields) = c.record(Some(&doc), &top, "cinematic") else {
        return c.errors;
    };
    if fields.get("format").and_then(Value::as_str) != Some(FORMAT) {
        c.fail("format", "expected \"this.cinematic/1\"");
    }
    c.optional(
        fields.get("title"),
        |v| v.as_str().is_some_and(|s| utf16(s) <= 120),
        "title",
        "expected a string of at most 120 characters",
    );
    match fields.get("duration").and_then(Value::as_f64) {
        Some(d) if d > 0. && d <= MAX_DURATION => c.duration = d,
        _ => {
            c.fail(
                "duration",
                "expected a number of seconds greater than 0 and at most 600",
            );
        }
    }
    c.optional(
        fields.get("skippable"),
        Value::is_boolean,
        "skippable",
        BOOL,
    );
    let tracks = match fields.get("tracks").and_then(Value::as_array) {
        Some(tracks) if (1..=MAX_TRACKS).contains(&tracks.len()) => tracks,
        _ => {
            c.fail("tracks", "expected an array of 1 to 32 tracks");
            return c.errors;
        }
    };
    let mut seen = Seen::default();
    for (index, track) in tracks.iter().enumerate() {
        c.track(index, track, &mut seen);
    }
    if c.budget > MAX_KEYS {
        c.fail(
            "tracks",
            "key budget exceeded: at most 2048 keys and events in total",
        );
    }
    c.errors
}

/// Admit a `this.cinematic/1` document or return its first finding.
pub fn validate_cinematic(source: &str, scene: Option<&str>) -> Result<(), String> {
    match check_cinematic(source, scene).into_iter().next() {
        None => Ok(()),
        Some(first) => Err(first),
    }
}
