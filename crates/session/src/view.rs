//! A connection that is told what lies around its actor, tick after tick, and
//! nothing about the rest. The same rules as `createViewClient`.

use crate::message::{Codec, FromHost, Refused, Row, Who, command, decode, hello, seen};
use std::collections::BTreeMap;

const UPRIGHT: [i64; 4] = [0, 0, 0, 10_000];
/// Views held at most, as many as the authority goes back.
const KEPT: i64 = 64;
/// Ticks between two greetings that nothing answers, at first.
const LEAST: i64 = 4;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Status {
    Connecting,
    Live,
    Silent,
    Refused,
}
/// What was done with a message.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Verdict {
    Welcome,
    View,
    /// Of a tick already told, or older than what is still held.
    Late,
    /// Told against a view this side does not hold.
    Lacking,
    /// Of a run this side does not follow.
    Run,
    Refused,
    Malformed,
    Oversize,
    Version,
}
/// One thing of the newest view, in metres; `generation` is the tick of its birth.
#[derive(Clone, Debug, PartialEq)]
pub struct Entity {
    pub id: String,
    pub generation: i64,
    pub position: [f64; 3],
    pub rotation: [f64; 4],
}
#[derive(Clone, Copy, Debug, PartialEq)]
struct Held {
    generation: i64,
    place: [i64; 3],
    turn: [i64; 4],
}

pub struct ViewClient {
    document: String,
    codec: Codec,
    timeout: i64,
    most: usize,
    status: Status,
    reason: Option<String>,
    run: Option<String>,
    host_tick: i64,
    heard: i64,
    greeted: Option<i64>,
    greetings: u32,
    views: BTreeMap<i64, BTreeMap<String, Held>>,
}

impl ViewClient {
    /// `document` is the digest of the world document this side holds; `timeout`, the silence in ticks after which it greets again.
    pub fn new(document: String, codec: Codec, timeout: i64) -> Self {
        Self {
            document,
            codec,
            timeout,
            most: 65_536,
            status: Status::Connecting,
            reason: None,
            run: None,
            host_tick: 0,
            heard: 0,
            greeted: None,
            greetings: 0,
            views: BTreeMap::new(),
        }
    }
    pub fn status(&self) -> Status {
        self.status
    }
    pub fn reason(&self) -> Option<&str> {
        self.reason.as_deref()
    }
    pub fn run(&self) -> Option<&str> {
        self.run.as_deref()
    }
    /// Newest tick of the authority this side has heard of.
    pub fn host_tick(&self) -> i64 {
        self.host_tick
    }
    pub fn view_tick(&self) -> Option<i64> {
        self.views.keys().next_back().copied()
    }
    /// The newest view, by identity.
    pub fn entities(&self) -> Vec<Entity> {
        self.views
            .values()
            .next_back()
            .into_iter()
            .flatten()
            .map(|(id, held)| Entity {
                id: id.clone(),
                generation: held.generation,
                position: held.place.map(|v| v as f64 / 1000.0),
                rotation: held.turn.map(|v| v as f64 / 10_000.0),
            })
            .collect()
    }
    /// Once per local tick: what to send, if anything.
    pub fn tick(&mut self, now: i64) -> Option<Vec<u8>> {
        if self.status == Status::Live && now - self.heard > self.timeout {
            self.status = Status::Silent;
        }
        if matches!(self.status, Status::Live | Status::Refused)
            || self.greeted.is_some_and(|at| {
                now - at
                    < (LEAST << self.greetings.saturating_sub(1).min(4))
                        .min(self.timeout.max(LEAST))
            })
        {
            return None;
        }
        self.greeted = Some(now);
        self.greetings += 1;
        Some(hello(&self.document, self.run.as_deref(), now, self.codec))
    }
    /// A move for the actor this connection drives. The tick is the authority's, and what the link takes.
    pub fn command(&self, actor: &str, tick: i64, toward: [f64; 2]) -> Option<Vec<u8>> {
        if self.status != Status::Live {
            return None;
        }
        command(self.run.as_deref()?, actor, tick, toward, self.codec)
    }
    /// What was done with the message, and what to answer.
    pub fn receive(&mut self, bytes: &[u8], now: i64) -> (Verdict, Option<Vec<u8>>) {
        let message = match decode(bytes, self.most) {
            Ok((message, _)) => message,
            Err(Refused::Malformed) => return (Verdict::Malformed, None),
            Err(Refused::Oversize) => return (Verdict::Oversize, None),
            Err(Refused::Version) => return (Verdict::Version, None),
        };
        if self.status == Status::Refused {
            return (Verdict::Refused, None);
        }
        match message {
            FromHost::Refuse { reason } => {
                self.status = Status::Refused;
                self.reason = Some(reason);
                (Verdict::Refused, None)
            }
            FromHost::Welcome { run, tick, .. } => {
                if self.run.as_ref().is_some_and(|known| *known != run) {
                    return (Verdict::Run, None);
                }
                self.run = Some(run);
                self.status = Status::Live;
                self.heard = now;
                self.host_tick = self.host_tick.max(tick);
                self.greetings = 0;
                (Verdict::Welcome, None)
            }
            FromHost::View {
                run,
                tick,
                base,
                rows,
                gone,
            } => {
                if self.run.as_ref() != Some(&run) {
                    return (Verdict::Run, None);
                }
                self.heard = now;
                self.status = Status::Live;
                self.host_tick = self.host_tick.max(tick);
                let verdict = self.apply(tick, base, rows, gone);
                let answer = (verdict == Verdict::View)
                    .then(|| seen(&run, self.view_tick().unwrap_or(tick), self.codec));
                (verdict, answer)
            }
            FromHost::Receipt(_) | FromHost::State(_) => (Verdict::Malformed, None),
        }
    }
    fn apply(&mut self, tick: i64, base: Option<i64>, rows: Vec<Row>, gone: Vec<usize>) -> Verdict {
        let newest = self.view_tick();
        if self.views.contains_key(&tick) || newest.is_some_and(|newest| tick <= newest - KEPT) {
            return Verdict::Late;
        }
        let before = match base {
            None => BTreeMap::new(),
            Some(base) => match self.views.get(&base) {
                Some(view) => view.clone(),
                None if newest.is_some_and(|newest| tick < newest) => return Verdict::Late,
                None => return Verdict::Lacking,
            },
        };
        let order: Vec<&String> = before.keys().collect();
        let ranks = rows.iter().filter_map(|row| match row.who {
            Who::Ranked(rank) => Some(rank),
            Who::Named(..) => None,
        });
        if gone
            .iter()
            .copied()
            .chain(ranks)
            .any(|rank| rank >= order.len())
        {
            return Verdict::Malformed;
        }
        let mut made = before.clone();
        for rank in gone {
            made.remove(order[rank]);
        }
        for Row { who, place, turn } in rows {
            match who {
                Who::Named(id, generation) => {
                    made.insert(
                        id,
                        Held {
                            generation,
                            place,
                            turn: turn.unwrap_or(UPRIGHT),
                        },
                    );
                }
                Who::Ranked(rank) => {
                    let was = before[order[rank]];
                    let sum = |a: i64, b: i64| a.saturating_add(b);
                    made.insert(
                        order[rank].clone(),
                        Held {
                            generation: was.generation,
                            place: std::array::from_fn(|k| sum(was.place[k], place[k])),
                            turn: std::array::from_fn(|k| {
                                sum(was.turn[k], turn.map_or(0, |turn| turn[k]))
                            }),
                        },
                    );
                }
            }
        }
        self.views.insert(tick, made);
        let newest = self.view_tick().unwrap_or(tick);
        // The authority never goes back before a view it was told of.
        self.views
            .retain(|held, _| *held >= base.unwrap_or(0) && *held > newest - KEPT);
        Verdict::View
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::value::Value;

    const DOCUMENT: &str = "5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e";
    fn say(text: &str, codec: Codec) -> Vec<u8> {
        let value: Value = serde_json::from_str(text).unwrap();
        let Value::Pairs(pairs) = value else { panic!() };
        let kind = pairs[0].1.text().unwrap().to_owned();
        crate::message::encode(
            &kind,
            pairs[1..]
                .iter()
                .map(|(key, value)| (key.as_str(), value.clone()))
                .collect(),
            codec,
        )
        .unwrap()
    }

    #[test]
    fn views_are_added_up_against_the_one_they_are_told_against() {
        for codec in [Codec::Json, Codec::Compact] {
            let mut client = ViewClient::new(DOCUMENT.into(), codec, 30);
            assert!(
                client.tick(0).is_some()
                    && client.tick(1).is_none()
                    && client.tick(4).is_some()
                    && client.tick(8).is_none(),
                "greets again, less and less often"
            );
            let mut hear = |text: &str| client.receive(&say(text, codec), 5);
            assert_eq!(
                hear(r#"{"k":"view","run":"r","tick":1,"rows":[]}"#),
                (Verdict::Run, None)
            );
            assert_eq!(
                hear(r#"{"k":"welcome","run":"r","tick":0,"first":1,"window":32}"#).0,
                Verdict::Welcome
            );
            let (verdict, answer) = hear(
                r#"{"k":"view","run":"r","tick":3,"rows":[["a",0,1000,0,0],["b",2,0,0,0,0,3827,0,9239]]}"#,
            );
            assert_eq!(
                (verdict, answer),
                (Verdict::View, Some(seen("r", 3, codec)))
            );
            assert_eq!(
                hear(r#"{"k":"view","run":"r","tick":5,"base":4,"rows":[]}"#).0,
                Verdict::Lacking
            );
            assert_eq!(
                hear(r#"{"k":"view","run":"r","tick":5,"base":3,"rows":[[2,1,1,1]]}"#).0,
                Verdict::Malformed
            );
            assert_eq!(
                hear(r#"{"k":"view","run":"r","tick":5,"base":6,"rows":[]}"#).0,
                Verdict::Malformed
            );
            assert_eq!(hear(r#"{"k":"view","run":"r","tick":5,"base":3,"rows":[[1,500,0,-250,0,-3827,0,761]],"gone":[0]}"#).0, Verdict::View);
            assert_eq!(
                hear(r#"{"k":"view","run":"r","tick":5,"base":3,"rows":[]}"#).0,
                Verdict::Late
            );
            assert_eq!(
                hear(r#"{"k":"view","run":"other","tick":6,"rows":[]}"#).0,
                Verdict::Run
            );
            assert_eq!(
                hear(r#"{"k":"view","run":"r","tick":6,"rows":[],"more":1}"#).0,
                Verdict::Malformed
            );
            assert_eq!(
                client.entities(),
                [Entity {
                    id: "b".into(),
                    generation: 2,
                    position: [0.5, 0.0, -0.25],
                    rotation: [0.0, 0.0, 0.0, 1.0]
                }]
            );
            assert_eq!(
                (client.view_tick(), client.host_tick(), client.status()),
                (Some(5), 5, Status::Live)
            );
            assert!(
                client.command("a", 9, [0.6, 0.8]).is_some()
                    && client.command("a", 9, [1.0, 0.8]).is_none()
            );
            assert!(client.tick(36).is_some(), "greets again after a silence");
            assert_eq!(client.status(), Status::Silent);
            assert_eq!(
                client
                    .receive(&say(r#"{"k":"refuse","reason":"run"}"#, codec), 37)
                    .0,
                Verdict::Refused
            );
            assert_eq!(client.tick(99), None);
            assert_eq!(client.reason(), Some("run"));
        }
    }
}
