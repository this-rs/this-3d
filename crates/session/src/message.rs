//! What crosses: `{v, k, …}` in JSON, or the same without `v` after two bytes
//! in the compact form. Shapes are checked whole: a field too many is as wrong
//! as one too few.

use crate::compact::{pack, unpack};
use crate::value::Value;

pub const NET_VERSION: u8 = 2;
const COMPACT: u8 = 0xc3;
const TICK: i64 = 0x7fff_ffff;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Codec {
    Json,
    Compact,
}
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Refused {
    Malformed,
    Oversize,
    Version,
}
/// Who a row is about: by name with the tick of its birth, or by its rank in the view it is told against.
#[derive(Clone, Debug, PartialEq)]
pub enum Who {
    Named(String, i64),
    Ranked(usize),
}
/// Where, in millimetres, and which way, in ten-thousandths; against a view, how much of each.
#[derive(Clone, Debug, PartialEq)]
pub struct Row {
    pub who: Who,
    pub place: [i64; 3],
    pub turn: Option<[i64; 4]>,
}
/// What an authority says. Receipts and states are left as they came: they are for one that runs the World itself.
#[derive(Clone, Debug, PartialEq)]
pub enum FromHost {
    Welcome {
        run: String,
        tick: i64,
        first: i64,
        window: i64,
        at: Option<i64>,
    },
    View {
        run: String,
        tick: i64,
        base: Option<i64>,
        rows: Vec<Row>,
        gone: Vec<usize>,
    },
    Refuse {
        reason: String,
    },
    Receipt(Value),
    State(Value),
}

/// The message in the form asked for; nothing if it holds what no message can.
pub fn encode(kind: &str, fields: Vec<(&str, Value)>, codec: Codec) -> Option<Vec<u8>> {
    let mut pairs = vec![("k".to_owned(), Value::Text(kind.to_owned()))];
    pairs.extend(
        fields
            .into_iter()
            .map(|(key, value)| (key.to_owned(), value)),
    );
    match codec {
        Codec::Compact => pack(&Value::Pairs(pairs), &[COMPACT, NET_VERSION]),
        Codec::Json => {
            pairs.insert(0, ("v".to_owned(), Value::Number(f64::from(NET_VERSION))));
            Some(Value::Pairs(pairs).json(false).into_bytes())
        }
    }
}
fn whole(n: i64) -> Value {
    Value::Number(n as f64)
}
/// The greeting: which document this side holds, and which run it already follows.
pub fn hello(document: &str, run: Option<&str>, at: i64, codec: Codec) -> Vec<u8> {
    let mut fields = vec![
        ("document", Value::Text(document.to_owned())),
        ("from", whole(0)),
    ];
    if let Some(run) = run {
        fields.push(("run", Value::Text(run.to_owned())));
    }
    fields.push(("at", whole(at)));
    encode("hello", fields, codec).expect("plain fields")
}
/// A move of `actor` for one tick, at most one long.
pub fn command(
    run: &str,
    actor: &str,
    tick: i64,
    toward: [f64; 2],
    codec: Codec,
) -> Option<Vec<u8>> {
    if !(0..=TICK).contains(&tick)
        || !toward.iter().all(|v| v.is_finite())
        || toward[0].hypot(toward[1]) > 1.0 + 1e-9
    {
        return None;
    }
    let command = vec![
        ("actor".to_owned(), Value::Text(actor.to_owned())),
        ("tick".to_owned(), whole(tick)),
        (
            "move".to_owned(),
            Value::List(toward.map(Value::Number).to_vec()),
        ),
    ];
    encode(
        "cmd",
        vec![
            ("run", Value::Text(run.to_owned())),
            ("command", Value::Pairs(command)),
        ],
        codec,
    )
}
/// The newest view this side holds, against which the next ones may be told.
pub fn seen(run: &str, tick: i64, codec: Codec) -> Vec<u8> {
    encode(
        "seen",
        vec![("run", Value::Text(run.to_owned())), ("tick", whole(tick))],
        codec,
    )
    .expect("plain fields")
}

/// Reads a message of an authority, and says in which form it came.
pub fn decode(bytes: &[u8], most: usize) -> Result<(FromHost, Codec), Refused> {
    if bytes.len() > most {
        return Err(Refused::Oversize);
    }
    let (value, codec) = if bytes.first() == Some(&COMPACT) {
        // The version is read first: another one may write its values in another way.
        match bytes.get(1) {
            Some(&NET_VERSION) if bytes.len() > 2 => (
                unpack(&bytes[2..]).ok_or(Refused::Malformed)?,
                Codec::Compact,
            ),
            Some(_) if bytes.len() > 2 => return Err(Refused::Version),
            _ => return Err(Refused::Malformed),
        }
    } else {
        let value: Value = serde_json::from_slice(bytes).map_err(|_| Refused::Malformed)?;
        match value.get("v").and_then(|v| v.whole(0, TICK)) {
            Some(version) if version == i64::from(NET_VERSION) => (value, Codec::Json),
            Some(_) if value.get("k").and_then(Value::text).is_some() => {
                return Err(Refused::Version);
            }
            _ => return Err(Refused::Malformed),
        }
    };
    read(value, codec == Codec::Compact)
        .map(|message| (message, codec))
        .ok_or(Refused::Malformed)
}

fn read(value: Value, compact: bool) -> Option<FromHost> {
    let Value::Pairs(pairs) = &value else {
        return None;
    };
    let only = |keys: &[&str]| {
        pairs
            .iter()
            .all(|(key, _)| key == "k" || (key == "v" && !compact) || keys.contains(&key.as_str()))
    };
    let whole = |key: &str, least: i64| value.get(key).map(|v| v.whole(least, TICK));
    // Absent is one thing, wrong is another.
    let maybe = |key: &str, least: i64| match whole(key, least) {
        None => Some(None),
        Some(Some(n)) => Some(Some(n)),
        Some(None) => None,
    };
    let run = || {
        value
            .get("run")
            .and_then(Value::text)
            .filter(|run| is_run(run))
            .map(str::to_owned)
    };
    match value.get("k")?.text()? {
        "welcome" if only(&["run", "tick", "first", "window", "at"]) => Some(FromHost::Welcome {
            run: run()?,
            tick: whole("tick", 0)??,
            first: whole("first", 1)??,
            window: whole("window", 1)?.filter(|n| *n <= 256)?,
            at: maybe("at", 0)?,
        }),
        "refuse" if only(&["reason"]) => {
            let reason = value.get("reason")?.text()?;
            ["version", "document", "run", "evicted", "oversize"]
                .contains(&reason)
                .then(|| FromHost::Refuse {
                    reason: reason.to_owned(),
                })
        }
        "view" if only(&["run", "tick", "base", "rows", "gone"]) => {
            let tick = whole("tick", 0)??;
            let rows = value
                .get("rows")?
                .list()?
                .iter()
                .map(row)
                .collect::<Option<Vec<_>>>()?;
            let gone = match value.get("gone") {
                None => Vec::new(),
                Some(ranks) => ranks
                    .list()?
                    .iter()
                    .map(|rank| rank.whole(0, TICK).map(|n| n as usize))
                    .collect::<Option<Vec<_>>>()?,
            };
            Some(FromHost::View {
                run: run()?,
                tick,
                base: maybe("base", 0)?,
                rows,
                gone,
            })
            .filter(|view| !matches!(view, FromHost::View { base: Some(base), .. } if *base > tick))
        }
        "rcpt" if only(&["run", "receipt", "key", "at"]) => {
            run().map(|_| FromHost::Receipt(value.clone()))
        }
        "state" if only(&["run", "document", "state"]) => {
            run().map(|_| FromHost::State(value.clone()))
        }
        _ => None,
    }
}
fn is_run(run: &str) -> bool {
    (1..=64).contains(&run.len())
        && run
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"_.-".contains(&b))
}
fn row(value: &Value) -> Option<Row> {
    let items = value.list()?;
    let numbers = |from: usize| {
        items[from..]
            .iter()
            .map(|v| v.whole(-TICK, TICK))
            .collect::<Option<Vec<_>>>()
    };
    let (who, rest) = match items.first()? {
        Value::Text(name)
            if !name.is_empty() && name.len() <= 64 && matches!(items.len(), 5 | 9) =>
        {
            (
                Who::Named(name.clone(), items[1].whole(0, TICK)?),
                numbers(2)?,
            )
        }
        first @ Value::Number(_) if matches!(items.len(), 4 | 8) => {
            (Who::Ranked(first.whole(0, TICK)? as usize), numbers(1)?)
        }
        _ => return None,
    };
    let turn = (rest.len() == 7).then(|| [rest[3], rest[4], rest[5], rest[6]]);
    Some(Row {
        who,
        place: [rest[0], rest[1], rest[2]],
        turn,
    })
}
