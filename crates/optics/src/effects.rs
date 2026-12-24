//! Admission of the optional root `effects` list of a scene v2 document.
//! The JS twin is web/src/scene-effects-schema.js; both run against
//! tests/fixtures/effects-cases.json. What each effect is comes after, in
//! [`crate::authored`].
use serde_json::Value;
use std::collections::BTreeSet;

type Result<T> = std::result::Result<T, String>;

const MAX_EFFECTS: usize = 64;
const MAX_PARTICLES_PER_EFFECT: f64 = 20000.;
const MAX_PARTICLES_TOTAL: f64 = 100_000.;

/// Value shape of one effect field.
#[derive(Clone, Copy)]
enum T {
    Num(f64, f64),
    Int(f64, f64),
    Vec(usize, f64, f64),
    Color,
    Enum(&'static [&'static str]),
    Text(usize),
    NumList(f64, f64),
    ColorList,
}
use T::*;

const POS: T = Vec(3, -1000., 1000.);
const BLEND: T = Enum(&["additive", "normal"]);
const COMMON: &[&str] = &["id", "kind", "enabled", "attach", "seed"];

fn fields(kind: &str) -> Option<&'static [(&'static str, T)]> {
    Some(match kind {
        "particles" => &[
            ("position", POS),
            ("emitter", Enum(&["point", "box", "sphere", "cone"])),
            ("extent", Vec(3, 0., 100.)),
            ("radius", Num(0., 100.)),
            ("angle", Num(0., 90.)),
            ("direction", Vec(3, -1., 1.)),
            ("rate", Num(0.1, 20000.)),
            ("lifetime", Num(0.05, 60.)),
            ("speed", Vec(2, 0., 100.)),
            ("gravity", Vec(3, -100., 100.)),
            ("sizeOverLife", NumList(0., 100.)),
            ("alphaOverLife", NumList(0., 1.)),
            ("colorOverLife", ColorList),
            ("sprite", Enum(&["disc", "star", "smoke"])),
            ("blend", BLEND),
            ("priority", Num(-1000., 1000.)),
        ],
        "decals" => &[
            ("position", POS),
            ("normal", Vec(3, -1., 1.)),
            ("size", Vec(2, 0.01, 100.)),
            ("rotation", Num(-360., 360.)),
            ("pattern", Enum(&["ring", "cross", "splat", "soft"])),
            ("color", Color),
            ("opacity", Num(0., 1.)),
            ("blend", BLEND),
        ],
        "trails" => &[
            ("segments", Int(2., 256.)),
            ("duration", Num(0.05, 30.)),
            ("width", Num(0.001, 10.)),
            ("color", Color),
            ("opacity", Num(0., 1.)),
            ("blend", BLEND),
        ],
        "billboards" => &[
            ("position", POS),
            ("text", Text(64)),
            ("icon", Enum(&["disc", "star", "ring", "cross", "arrow"])),
            ("size", Num(0.01, 100.)),
            ("color", Color),
            ("opacity", Num(0., 1.)),
            ("blend", BLEND),
        ],
        "water" => &[
            ("position", POS),
            ("size", Vec(2, 0.1, 1000.)),
            ("segments", Int(1., 256.)),
            ("waveHeight", Num(0., 10.)),
            ("waveLength", Num(0.1, 100.)),
            ("waveSpeed", Num(0., 20.)),
            ("windDirection", Num(-360., 360.)),
            ("color", Color),
            ("absorptionColor", Color),
            ("depth", Num(0.01, 100.)),
            ("opacity", Num(0., 1.)),
            ("foam", Num(0., 1.)),
            ("skyColor", Color),
            ("horizonColor", Color),
        ],
        "volume" => &[
            ("position", POS),
            ("size", Vec(3, 0.01, 1000.)),
            ("density", Num(0., 10.)),
            ("color", Color),
            ("noise", Num(0., 1.)),
            ("shafts", Num(0., 1.)),
            ("lightDirection", Vec(3, -1000., 1000.)),
        ],
        "glow" => &[
            ("color", Color),
            ("intensity", Num(0., 16.)),
            ("power", Num(0.5, 8.)),
            ("scale", Num(1., 2.)),
        ],
        _ => return None,
    })
}

fn in_range(v: &Value, lo: f64, hi: f64) -> bool {
    v.as_f64().is_some_and(|n| (lo..=hi).contains(&n))
}
fn is_color(v: &Value) -> bool {
    match v {
        Value::String(s) => {
            let c = s.strip_prefix('#').unwrap_or(s);
            matches!(c.len(), 3 | 6) && c.bytes().all(|b| b.is_ascii_hexdigit())
        }
        Value::Array(a) => a.len() == 3 && a.iter().all(|x| in_range(x, 0., 1.)),
        _ => false,
    }
}
fn is_valid(t: T, v: &Value) -> bool {
    match t {
        Num(lo, hi) => in_range(v, lo, hi),
        Int(lo, hi) => v
            .as_f64()
            .is_some_and(|n| n.fract() == 0. && (lo..=hi).contains(&n)),
        Vec(n, lo, hi) => v
            .as_array()
            .is_some_and(|a| a.len() == n && a.iter().all(|x| in_range(x, lo, hi))),
        Color => is_color(v),
        Enum(options) => v.as_str().is_some_and(|s| options.contains(&s)),
        Text(max) => v
            .as_str()
            .is_some_and(|s| !s.trim().is_empty() && s.chars().count() <= max),
        NumList(lo, hi) => v
            .as_array()
            .is_some_and(|a| (2..=8).contains(&a.len()) && a.iter().all(|x| in_range(x, lo, hi))),
        ColorList => v
            .as_array()
            .is_some_and(|a| (2..=8).contains(&a.len()) && a.iter().all(is_color)),
    }
}
fn nonzero(v: &Value) -> bool {
    v.as_array()
        .is_some_and(|a| a.iter().filter_map(Value::as_f64).any(|x| x != 0.))
}
fn budget(e: &Value) -> f64 {
    (e["rate"].as_f64().unwrap_or(0.) * e["lifetime"].as_f64().unwrap_or(0.)).ceil()
}
fn check(ok: bool, path: &str, why: &str) -> Result<()> {
    ok.then_some(()).ok_or_else(|| format!("{path}: {why}"))
}

fn effect(e: &Value, i: usize, nodes: &BTreeSet<&str>) -> Result<()> {
    let p = format!("effects[{i}]");
    let map = e
        .as_object()
        .ok_or_else(|| format!("{p}: expected object"))?;
    let kind = e["kind"].as_str().unwrap_or_default();
    let table = fields(kind).ok_or_else(|| format!("{p}.kind: unsupported effect kind"))?;
    for name in map.keys() {
        check(
            COMMON.contains(&name.as_str()) || table.iter().any(|(k, _)| k == name),
            &format!("{p}.{name}"),
            "unsupported field",
        )?;
    }
    check(
        e["id"].as_str().is_some_and(valid_id),
        &format!("{p}.id"),
        "invalid id",
    )?;
    if let Some(v) = map.get("enabled") {
        check(v.is_boolean(), &format!("{p}.enabled"), "invalid value")?;
    }
    if let Some(v) = map.get("seed") {
        check(
            is_valid(Int(0., 4_294_967_295.), v),
            &format!("{p}.seed"),
            "expected uint32",
        )?;
    }
    if let Some(v) = map.get("attach") {
        check(
            v.as_str().is_some_and(|s| nodes.contains(s)),
            &format!("{p}.attach"),
            "unknown node",
        )?;
    }
    let required: &[&str] = match kind {
        "particles" => &["rate", "lifetime"],
        "trails" | "glow" => &["attach"],
        // A decal is a quad: without its extent there is nothing to build.
        "decals" => &["size"],
        _ => &[],
    };
    for k in required {
        check(map.contains_key(*k), &format!("{p}.{k}"), "required")?;
    }
    for (name, t) in table {
        if let Some(v) = map.get(*name) {
            check(is_valid(*t, v), &format!("{p}.{name}"), "invalid value")?;
        }
    }
    match kind {
        "particles" => {
            check(
                budget(e) <= MAX_PARTICLES_PER_EFFECT,
                &p,
                "particle budget exceeded",
            )?;
            if let Some(s) = map.get("speed") {
                check(
                    s[0].as_f64() <= s[1].as_f64(),
                    &format!("{p}.speed"),
                    "expected [min,max]",
                )?;
            }
            if let Some(d) = map.get("direction") {
                check(
                    nonzero(d),
                    &format!("{p}.direction"),
                    "expected nonzero direction",
                )?;
            }
        }
        "decals" => {
            if let Some(n) = map.get("normal") {
                check(
                    nonzero(n),
                    &format!("{p}.normal"),
                    "expected nonzero normal",
                )?;
            }
        }
        "billboards" => check(
            map.contains_key("text") != map.contains_key("icon"),
            &p,
            "expected exactly one of text or icon",
        )?,
        _ => {}
    }
    Ok(())
}
fn valid_id(id: &str) -> bool {
    id.len() <= 64
        && id.split(['-', '.']).all(|w| {
            !w.is_empty()
                && w.bytes()
                    .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit())
        })
}

/// Validates `doc.effects` and `doc.effectLimits` (absent is fine); `nodes` are the document node IDs.
pub(crate) fn validate(doc: &Value, nodes: &BTreeSet<&str>) -> Result<()> {
    if let Some(limits) = doc.get("effectLimits") {
        let map = limits.as_object().ok_or("effectLimits: expected object")?;
        for name in map.keys() {
            check(
                name == "maxParticles",
                &format!("effectLimits.{name}"),
                "unsupported field",
            )?;
        }
        check(
            is_valid(Int(0., MAX_PARTICLES_TOTAL), &limits["maxParticles"]),
            "effectLimits.maxParticles",
            "expected an integer up to 100000",
        )?;
    }
    let Some(list) = doc.get("effects") else {
        return Ok(());
    };
    let list = list
        .as_array()
        .filter(|a| a.len() <= MAX_EFFECTS)
        .ok_or("effects: expected at most 64 entries")?;
    let (mut ids, mut particles) = (BTreeSet::new(), 0.);
    for (i, e) in list.iter().enumerate() {
        effect(e, i, nodes)?;
        check(
            ids.insert(e["id"].as_str().unwrap_or_default()),
            &format!("effects[{i}].id"),
            "duplicate id",
        )?;
        if e["kind"] == "particles" && e["enabled"] != false {
            particles += budget(e);
        }
    }
    check(
        particles <= MAX_PARTICLES_TOTAL,
        "effects",
        "total particle budget exceeded",
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::scene::Scene;
    use serde_json::json;

    fn cases() -> Value {
        serde_json::from_str(include_str!("../tests/fixtures/effects-cases.json")).unwrap()
    }
    fn doc(cases: &Value, effects: Value) -> String {
        json!({"version": "2", "nodes": cases["nodes"], "effects": effects}).to_string()
    }
    fn limited(cases: &Value, case: &Value) -> String {
        json!({"version": "2", "nodes": cases["nodes"], "effects": case["effects"], "effectLimits": case["effectLimits"]}).to_string()
    }
    #[test]
    fn shared_limits_are_admitted_and_refused_alike() {
        let c = cases();
        for case in c["limits"].as_array().unwrap() {
            assert_eq!(
                Scene::parse(&limited(&c, case)).is_ok(),
                case["valid"].as_bool().unwrap(),
                "{}",
                case["why"]
            );
        }
    }

    #[test]
    fn shared_valid_documents_parse() {
        let c = cases();
        for effects in c["valid"].as_array().unwrap() {
            Scene::parse(&doc(&c, effects.clone())).unwrap_or_else(|e| panic!("{effects}: {e}"));
        }
    }
    #[test]
    fn shared_invalid_documents_are_rejected() {
        let c = cases();
        for case in c["invalid"].as_array().unwrap() {
            let effects = match case["generate"].as_u64() {
                Some(n) => (0..n)
                    .map(|i| json!({"id": format!("v{i}"), "kind": "volume"}))
                    .collect(),
                None => case["effects"].clone(),
            };
            assert!(Scene::parse(&doc(&c, effects)).is_err(), "{}", case["why"]);
        }
    }
    #[test]
    fn a_decal_without_size_is_refused_with_its_path() {
        let c = cases();
        let bare = json!([{"id": "d", "kind": "decals", "position": [0, 0.01, 0]}]);
        let why = Scene::parse(&doc(&c, bare)).err().expect("refused");
        assert_eq!(why, "effects[0].size: required");
        let sized = json!([{"id": "d", "kind": "decals", "size": [2, 1]}]);
        assert!(Scene::parse(&doc(&c, sized)).is_ok());
    }
    #[test]
    fn effects_are_optional_and_unknown_root_keys_still_fail() {
        let c = cases();
        let plain = json!({"version": "2", "nodes": c["nodes"]}).to_string();
        assert!(Scene::parse(&plain).is_ok());
        let odd = json!({"version": "2", "nodes": c["nodes"], "fx": []}).to_string();
        assert!(Scene::parse(&odd).is_err());
    }
}
