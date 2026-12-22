//! A value of JSON as JavaScript holds it: every number is a double, and the
//! keys of an object are in the order JavaScript gives them. What a native
//! twin reads and writes this way is the same text, character for character.

use serde::de::{Deserialize, Deserializer, Error, MapAccess, SeqAccess, Visitor};
use std::fmt::{self, Write};

#[derive(Clone, Debug, PartialEq)]
pub enum Value {
    Null,
    Bool(bool),
    Number(f64),
    Text(String),
    List(Vec<Value>),
    Pairs(Vec<(String, Value)>),
}

impl Value {
    /// An object whose keys are in the order JavaScript gives them: those it takes for an index first, by value,
    /// then the others as they come.
    pub fn object(mut pairs: Vec<(String, Value)>) -> Value {
        if pairs.iter().any(|(key, _)| index(key).is_some()) {
            pairs.sort_by_key(|(key, _)| index(key).unwrap_or(u32::MAX));
        }
        Value::Pairs(pairs)
    }
    pub fn get(&self, key: &str) -> Option<&Value> {
        match self {
            Value::Pairs(pairs) => pairs
                .iter()
                .find(|(name, _)| name == key)
                .map(|(_, value)| value),
            _ => None,
        }
    }
    pub fn text(&self) -> Option<&str> {
        match self {
            Value::Text(text) => Some(text),
            _ => None,
        }
    }
    pub fn list(&self) -> Option<&[Value]> {
        match self {
            Value::List(items) => Some(items),
            _ => None,
        }
    }
    /// The number, if it is whole and lies within `least..=most`.
    pub fn whole(&self, least: i64, most: i64) -> Option<i64> {
        match self {
            Value::Number(n) if n.fract() == 0.0 && *n >= least as f64 && *n <= most as f64 => {
                Some(*n as i64)
            }
            _ => None,
        }
    }
    /// What `JSON.stringify` writes; with `sorted`, the keys of every object in order.
    pub fn json(&self, sorted: bool) -> String {
        let mut out = String::new();
        self.write(&mut out, sorted);
        out
    }
    fn write(&self, out: &mut String, sorted: bool) {
        match self {
            Value::Null => out.push_str("null"),
            Value::Bool(flag) => out.push_str(if *flag { "true" } else { "false" }),
            Value::Number(n) => number(*n, out),
            Value::Text(text) => quote(text, out),
            Value::List(items) => {
                out.push('[');
                for (k, item) in items.iter().enumerate() {
                    if k > 0 {
                        out.push(',');
                    }
                    item.write(out, sorted);
                }
                out.push(']');
            }
            Value::Pairs(pairs) => {
                let mut order: Vec<&(String, Value)> = pairs.iter().collect();
                if sorted {
                    // As JavaScript sorts: by UTF-16 units.
                    order.sort_by(|a, b| a.0.encode_utf16().cmp(b.0.encode_utf16()));
                }
                out.push('{');
                for (k, (key, item)) in order.into_iter().enumerate() {
                    if k > 0 {
                        out.push(',');
                    }
                    quote(key, out);
                    out.push(':');
                    item.write(out, sorted);
                }
                out.push('}');
            }
        }
    }
}

fn quote(text: &str, out: &mut String) {
    out.push_str(&serde_json::to_string(text).expect("a string is always written"));
}

/// ECMAScript's `Number::toString`: the shortest digits that read back the same.
fn number(n: f64, out: &mut String) {
    if n == 0.0 {
        out.push('0');
        return;
    }
    // Between two that are as short and as near, the even one: Rust's own formatting takes the greater.
    let shortest = serde_json::to_string(&n.abs()).expect("a finite number");
    let (mantissa, exponent) = shortest.split_once('e').unwrap_or((&shortest, "0"));
    let (before, after) = mantissa.split_once('.').unwrap_or((mantissa, ""));
    let all = format!("{before}{after}");
    let leading = all.len() - all.trim_start_matches('0').len();
    let digits = all.trim_matches('0');
    let point =
        exponent.parse::<i32>().expect("an exponent") + before.len() as i32 - leading as i32;
    let count = digits.len() as i32;
    if n < 0.0 {
        out.push('-');
    }
    if count <= point && point <= 21 {
        out.push_str(digits);
        out.extend(std::iter::repeat_n('0', (point - count) as usize));
    } else if 0 < point && point <= 21 {
        let _ = write!(
            out,
            "{}.{}",
            &digits[..point as usize],
            &digits[point as usize..]
        );
    } else if -6 < point && point <= 0 {
        out.push_str("0.");
        out.extend(std::iter::repeat_n('0', -point as usize));
        out.push_str(digits);
    } else {
        let sign = if point > 0 { '+' } else { '-' };
        let rest = if count > 1 {
            format!(".{}", &digits[1..])
        } else {
            String::new()
        };
        let _ = write!(out, "{}{rest}e{sign}{}", &digits[..1], (point - 1).abs());
    }
}

/// The number a key stands for when JavaScript takes it for an index.
fn index(key: &str) -> Option<u32> {
    let n = key.parse::<u32>().ok()?;
    (n < u32::MAX && n.to_string() == key).then_some(n)
}

impl<'de> Deserialize<'de> for Value {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        struct Any;
        impl<'de> Visitor<'de> for Any {
            type Value = Value;
            fn expecting(&self, out: &mut fmt::Formatter) -> fmt::Result {
                out.write_str("a value of JSON")
            }
            fn visit_unit<E: Error>(self) -> Result<Value, E> {
                Ok(Value::Null)
            }
            fn visit_bool<E: Error>(self, flag: bool) -> Result<Value, E> {
                Ok(Value::Bool(flag))
            }
            fn visit_i64<E: Error>(self, n: i64) -> Result<Value, E> {
                Ok(Value::Number(n as f64))
            }
            fn visit_u64<E: Error>(self, n: u64) -> Result<Value, E> {
                Ok(Value::Number(n as f64))
            }
            fn visit_f64<E: Error>(self, n: f64) -> Result<Value, E> {
                Ok(Value::Number(n))
            }
            fn visit_str<E: Error>(self, text: &str) -> Result<Value, E> {
                Ok(Value::Text(text.to_owned()))
            }
            fn visit_seq<A: SeqAccess<'de>>(self, mut items: A) -> Result<Value, A::Error> {
                let mut list = Vec::new();
                while let Some(item) = items.next_element()? {
                    list.push(item);
                }
                Ok(Value::List(list))
            }
            fn visit_map<A: MapAccess<'de>>(self, mut entries: A) -> Result<Value, A::Error> {
                let mut pairs: Vec<(String, Value)> = Vec::new();
                while let Some((key, value)) = entries.next_entry::<String, Value>()? {
                    // The last one said wins, where the first one stood: as in JavaScript.
                    match pairs.iter_mut().find(|(name, _)| *name == key) {
                        Some(pair) => pair.1 = value,
                        None => pairs.push((key, value)),
                    }
                }
                Ok(Value::object(pairs))
            }
        }
        deserializer.deserialize_any(Any)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn numbers_are_written_as_javascript_writes_them() {
        for (n, text) in [
            (0.0, "0"),
            (-0.0, "0"),
            (1.0, "1"),
            (-12.5, "-12.5"),
            (0.1, "0.1"),
            (1e21, "1e+21"),
            (1e20, "100000000000000000000"),
            (123456789012345680000.0, "123456789012345680000"),
            (1e-6, "0.000001"),
            (1e-7, "1e-7"),
            (1.25e-9, "1.25e-9"),
            (5e-324, "5e-324"),
            (1.7976931348623157e308, "1.7976931348623157e+308"),
            (0.30000001192092896, "0.30000001192092896"),
            (2_237_460_506_148_636.3, "2237460506148636.2"),
        ] {
            assert_eq!(Value::Number(n).json(false), text);
        }
    }

    #[test]
    fn keys_come_back_in_the_order_javascript_gives_them() {
        // Node 22: JSON.stringify(JSON.parse(text)).
        for (text, written) in [
            (
                r#"{"b":1,"10":2,"9":3,"a":4,"01":5}"#,
                r#"{"9":3,"10":2,"b":1,"a":4,"01":5}"#,
            ),
            (
                r#"{"z":0,"4294967295":1,"4294967294":2,"-1":3,"1.5":4}"#,
                r#"{"4294967294":2,"z":0,"4294967295":1,"-1":3,"1.5":4}"#,
            ),
            (r#"{"a":1,"b":2,"a":3}"#, r#"{"a":3,"b":2}"#),
            (
                r#"[{"1":[{"0":null,"\u001f\n":true}]}]"#,
                r#"[{"1":[{"0":null,"\u001f\n":true}]}]"#,
            ),
        ] {
            let value: Value = serde_json::from_str(text).unwrap();
            assert_eq!(value.json(false), written);
        }
    }
}
