//! The compact form of a value: the same table of tags and words as
//! `web/src/compact.js`, whose first lines say what each tag means.

use crate::value::Value;
use std::collections::HashMap;

const WORDS: [&str; 79] = [
    "v",
    "k",
    "run",
    "tick",
    "document",
    "from",
    "to",
    "first",
    "window",
    "reason",
    "command",
    "before",
    "receipt",
    "key",
    "state",
    "rows",
    "gone",
    "base",
    "at",
    "hello",
    "welcome",
    "cmd",
    "need",
    "rcpt",
    "view",
    "seen",
    "refuse",
    "version",
    "evicted",
    "oversize",
    "actor",
    "move",
    "jump",
    "observedAt",
    "commands",
    "events",
    "despawned",
    "id",
    "position",
    "rotation",
    "velocity",
    "spin",
    "fall",
    "blocked",
    "grounded",
    "ceilingHit",
    "launched",
    "unsupported",
    "disabled",
    "below-world",
    "outside-world",
    "host-request",
    "wrenches",
    "body",
    "atTick",
    "force",
    "torque",
    "generation",
    "spawns",
    "spawned",
    "despawns",
    "like",
    "sensorEvents",
    "sensor",
    "kind",
    "enter",
    "exit",
    "transit",
    "motors",
    "joint",
    "work",
    "boxResizes",
    "halfExtents",
    "format",
    "actors",
    "bodies",
    "born",
    "boxes",
    "this.visible/1",
];
const MAX_DEPTH: usize = 16;
const MAX_SIZE: u64 = 1 << 20;
const TENS: [f64; 4] = [10.0, 100.0, 1_000.0, 10_000.0];

struct Writer<'a> {
    bytes: Vec<u8>,
    met: HashMap<&'a str, usize>,
}

impl<'a> Writer<'a> {
    fn count(&mut self, mut n: u64) {
        while n >= 128 {
            self.bytes.push((n % 128 + 128) as u8);
            n /= 128;
        }
        self.bytes.push(n as u8);
    }
    fn whole(&mut self, n: f64) {
        self.count(if n >= 0.0 {
            n as u64 * 2
        } else {
            (-n) as u64 * 2 - 1
        });
    }
    fn text(&mut self, text: &'a str) {
        if let Some(rank) = WORDS.iter().position(|word| *word == text) {
            self.bytes.push(if rank < 64 {
                0x80 + rank as u8
            } else {
                0x70 + (rank - 64) as u8
            });
        } else if let Some(&rank) = self.met.get(text) {
            self.bytes.push(0xd1);
            self.count(rank as u64);
        } else {
            self.met.insert(text, self.met.len());
            self.bytes.push(0xd0);
            self.count(text.len() as u64);
            self.bytes.extend_from_slice(text.as_bytes());
        }
    }
    fn number(&mut self, n: f64) {
        if n.fract() == 0.0 && n.abs() < 2f64.powi(51) && !(n == 0.0 && n.is_sign_negative()) {
            if (0.0..64.0).contains(&n) {
                return self.bytes.push(n as u8);
            }
            if (-16.0..0.0).contains(&n) {
                return self.bytes.push(0x3f + (-n) as u8);
            }
            self.bytes.push(0xd5);
            return self.whole(n);
        }
        if f64::from(n as f32) == n {
            self.bytes.push(0xd6);
            return self.bytes.extend_from_slice(&(n as f32).to_le_bytes());
        }
        // What a person wrote with a few decimals.
        for (digits, ten) in TENS.iter().enumerate() {
            // As Math.round: halves go up.
            let whole = (n * ten + 0.5).floor();
            if whole.abs() < 1_048_576.0 && whole / ten == n {
                self.bytes.push(0xd8 + digits as u8);
                return self.whole(whole);
            }
        }
        self.bytes.push(0xd7);
        self.bytes.extend_from_slice(&n.to_le_bytes());
    }
    fn write(&mut self, value: &'a Value, depth: usize) -> Option<()> {
        if depth > MAX_DEPTH {
            return None;
        }
        match value {
            Value::Null => self.bytes.push(0xd2),
            Value::Bool(flag) => self.bytes.push(if *flag { 0xd3 } else { 0xd4 }),
            Value::Number(n) if n.is_finite() => self.number(*n),
            Value::Number(_) => return None,
            Value::Text(text) => self.text(text),
            Value::List(items) => {
                self.size(0x50, 0xdc, items.len());
                for item in items {
                    self.write(item, depth + 1)?;
                }
            }
            Value::Pairs(pairs) => {
                self.size(0x60, 0xdd, pairs.len());
                for (key, item) in pairs {
                    self.text(key);
                    self.write(item, depth + 1)?;
                }
            }
        }
        Some(())
    }
    fn size(&mut self, short: u8, long: u8, size: usize) {
        if size < 16 {
            self.bytes.push(short + size as u8);
        } else {
            self.bytes.push(long);
            self.count(size as u64);
        }
    }
}

/// `value` after the bytes of `head`; nothing if it is too deep or holds what is not a number of JSON.
pub fn pack(value: &Value, head: &[u8]) -> Option<Vec<u8>> {
    let mut writer = Writer {
        bytes: head.to_vec(),
        met: HashMap::new(),
    };
    writer.write(value, 0)?;
    Some(writer.bytes)
}

struct Reader<'a> {
    bytes: &'a [u8],
    at: usize,
    met: Vec<String>,
}

impl Reader<'_> {
    fn next(&mut self) -> Option<u8> {
        let byte = *self.bytes.get(self.at)?;
        self.at += 1;
        Some(byte)
    }
    fn take(&mut self, length: usize) -> Option<&[u8]> {
        let slice = self.bytes.get(self.at..self.at.checked_add(length)?)?;
        self.at += length;
        Some(slice)
    }
    fn count(&mut self) -> Option<u64> {
        let mut n = 0u64;
        for part in 0..8 {
            let byte = self.next()?;
            n += u64::from(byte & 127) << (7 * part);
            if byte < 128 {
                // As far as JavaScript counts without a gap, and with no idle last byte.
                return (n < 1 << 53 && !(byte == 0 && part > 0)).then_some(n);
            }
        }
        None
    }
    fn whole(&mut self) -> Option<f64> {
        let n = self.count()?;
        Some(if n % 2 == 1 {
            -((n / 2 + 1) as f64)
        } else {
            (n / 2) as f64
        })
    }
    fn size(&mut self) -> Option<usize> {
        let n = self.count()?;
        (n <= MAX_SIZE && n <= (self.bytes.len() - self.at) as u64).then_some(n as usize)
    }
    fn text(&mut self, tag: u8) -> Option<String> {
        match tag {
            0x80..=0xbf => WORDS
                .get(usize::from(tag - 0x80))
                .map(|word| (*word).to_owned()),
            0x70..=0x7f => WORDS
                .get(usize::from(tag - 0x70) + 64)
                .map(|word| (*word).to_owned()),
            0xd1 => {
                let rank = self.count()?;
                self.met.get(usize::try_from(rank).ok()?).cloned()
            }
            0xd0 => {
                let length = self.size()?;
                let text = std::str::from_utf8(self.take(length)?).ok()?.to_owned();
                self.met.push(text.clone());
                Some(text)
            }
            _ => None,
        }
    }
    fn list(&mut self, length: usize, depth: usize) -> Option<Value> {
        (0..length)
            .map(|_| self.read(depth + 1))
            .collect::<Option<Vec<_>>>()
            .map(Value::List)
    }
    fn pairs(&mut self, length: usize, depth: usize) -> Option<Value> {
        let mut pairs: Vec<(String, Value)> = Vec::new();
        for _ in 0..length {
            let tag = self.next()?;
            let key = self.text(tag)?;
            if key == "__proto__" || pairs.iter().any(|(name, _)| *name == key) {
                return None;
            }
            pairs.push((key, self.read(depth + 1)?));
        }
        Some(Value::Pairs(pairs))
    }
    fn read(&mut self, depth: usize) -> Option<Value> {
        if depth > MAX_DEPTH {
            return None;
        }
        let tag = self.next()?;
        Some(match tag {
            0x00..=0x3f => Value::Number(f64::from(tag)),
            0x40..=0x4f => Value::Number(-f64::from(tag - 0x3f)),
            0x50..=0x5f => return self.list(usize::from(tag - 0x50), depth),
            0x60..=0x6f => return self.pairs(usize::from(tag - 0x60), depth),
            0x70..=0xbf | 0xd0 | 0xd1 => Value::Text(self.text(tag)?),
            0xd2 => Value::Null,
            0xd3 | 0xd4 => Value::Bool(tag == 0xd3),
            0xd5 => Value::Number(self.whole()?),
            0xd6 => Value::Number(f64::from(f32::from_le_bytes(
                self.take(4)?.try_into().ok()?,
            ))),
            0xd7 => Value::Number(f64::from_le_bytes(self.take(8)?.try_into().ok()?)),
            0xd8..=0xdb => Value::Number(self.whole()? / TENS[usize::from(tag - 0xd8)]),
            0xdc => {
                let length = self.size()?;
                return self.list(length, depth);
            }
            0xdd => {
                let length = self.size()?;
                return self.pairs(length, depth);
            }
            _ => return None,
        })
        .filter(|value| !matches!(value, Value::Number(n) if !n.is_finite()))
    }
}

/// The one value that fills `bytes`, or nothing.
pub fn unpack(bytes: &[u8]) -> Option<Value> {
    let mut reader = Reader {
        bytes,
        at: 0,
        met: Vec::new(),
    };
    let value = reader.read(0)?;
    (reader.at == bytes.len()).then_some(value)
}
