//! What native twins read as the web package does: numbers within bounds,
//! objects with known fields, and the hash that names what a checkpoint
//! belongs to.

use std::fmt;
use this_3d_json::Value;

/// A refusal, in the words the web package uses.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Error(pub String);
impl fmt::Display for Error {
    fn fmt(&self, out: &mut fmt::Formatter<'_>) -> fmt::Result {
        out.write_str(&self.0)
    }
}
impl std::error::Error for Error {}

/// A hash of a text, for a checkpoint to name what it belongs to; not a security digest.
pub fn digest(text: &str) -> String {
    let (mut a, mut b) = (0x811c_9dc5_u32, 0x9747_b28c_u32);
    for unit in text.encode_utf16() {
        let c = u32::from(unit);
        a = (a ^ c).wrapping_mul(0x0100_0193);
        b = (b ^ c).wrapping_mul(0x5bd1_e995);
        b ^= b >> 13;
    }
    format!("{a:08x}{b:08x}")
}

/// What `numericStateCodec` writes for a format whose state is plain numbers.
pub fn state_codec(format: &str) -> String {
    format!("this-3d.numeric-state/1:{format}")
}
/// Whether a checkpoint is of this format, and written by the build that `producer` names.
pub fn written_by(saved: &Value, format: &str, producer: &str) -> bool {
    let named = |key: &str| saved.get(key).and_then(Value::text);
    named("format") == Some(format)
        && named("producer") == Some(producer)
        && named("stateCodec") == Some(&state_codec(format))
}
/// A number as `String` writes it.
pub fn written(value: f64) -> String {
    if value.is_nan() {
        "NaN".to_owned()
    } else if value.is_infinite() {
        (if value > 0. { "Infinity" } else { "-Infinity" }).to_owned()
    } else {
        Value::Number(value).json(false)
    }
}

pub fn finite(value: f64, least: f64, most: f64) -> bool {
    value.is_finite() && value >= least && value <= most
}
pub fn number(value: Option<&Value>, least: f64, most: f64) -> Option<f64> {
    match value {
        Some(Value::Number(n)) if finite(*n, least, most) => Some(*n),
        _ => None,
    }
}
pub fn index(value: Option<&Value>, length: usize) -> Option<usize> {
    value
        .and_then(|v| v.whole(0, length as i64 - 1))
        .map(|v| v as usize)
}
pub fn triple(value: Option<&Value>, limit: f64) -> Option<[f64; 3]> {
    let list = value?.list()?;
    if list.len() != 3 {
        return None;
    }
    let mut out = [0.; 3];
    for (slot, item) in out.iter_mut().zip(list) {
        *slot = number(Some(item), -limit, limit)?;
    }
    Some(out)
}
pub fn numbers(value: Option<&Value>, length: usize, least: f64, most: f64) -> Option<Vec<f64>> {
    let list = value?.list()?;
    if list.len() != length {
        return None;
    }
    list.iter()
        .map(|item| number(Some(item), least, most))
        .collect()
}
/// The pairs of an object whose every field is known.
pub fn only<'a>(
    value: &'a Value,
    keys: &[&str],
    label: &str,
    fail: impl Fn(String) -> Error,
) -> Result<&'a [(String, Value)], Error> {
    let Value::Pairs(pairs) = value else {
        return Err(fail(format!("expected {label}")));
    };
    match pairs.iter().find(|(key, _)| !keys.contains(&key.as_str())) {
        Some((key, _)) => Err(fail(format!("unknown field {label}.{key}"))),
        None => Ok(pairs),
    }
}

pub fn object(pairs: Vec<(&str, Value)>) -> Value {
    Value::Pairs(
        pairs
            .into_iter()
            .map(|(key, value)| (key.to_owned(), value))
            .collect(),
    )
}
pub fn list(values: impl IntoIterator<Item = f64>) -> Value {
    Value::List(values.into_iter().map(Value::Number).collect())
}
pub fn count(value: usize) -> Value {
    Value::Number(value as f64)
}
pub fn text(value: &str) -> Value {
    Value::Text(value.to_owned())
}
