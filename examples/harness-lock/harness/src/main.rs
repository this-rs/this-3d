use async_trait::async_trait;
use futures::{channel::oneshot, executor::block_on};
use serde::Deserialize;
use serde_json::{Value, json};
use std::cell::{Cell, RefCell};
use std::io::{self, BufRead, Read, Write};
use std::rc::Rc;
use std::sync::mpsc::{self, SyncSender};
use this_harness::{
    Cancel, Declaration, Delta, Effect, Event, Failure, Finish, Harness, Limits, Message, Outcome,
    Reply, Request, Running, Stop, ToolCall, ToolSpec, Toolbox, Transport,
};

const TOOLS: [&str; 5] = [
    "world_preview",
    "world_commit",
    "world_replay",
    "lab_compare",
    "lab_compare",
];
const MAX_LINE: usize = 64 * 1024;
const NEGATIVE_REASON: &str = "negative-side-force";
const PIN: &str = "9362a7d379be98c0f3e7652addbbec98980a3e79";

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct HostReply {
    id: u64,
    ok: bool,
    result: Option<Value>,
    error: Option<String>,
}

struct Job {
    request: Value,
    response: oneshot::Sender<Result<HostReply, String>>,
}

fn output(writer: &mut impl Write, value: &Value) -> Result<(), String> {
    let line = serde_json::to_vec(value).map_err(|e| e.to_string())?;
    if line.len() >= MAX_LINE {
        return Err("sortie NDJSON hors limite".into());
    }
    writer.write_all(&line).map_err(|e| e.to_string())?;
    writer.write_all(b"\n").map_err(|e| e.to_string())?;
    writer.flush().map_err(|e| e.to_string())
}

fn input(reader: &mut impl BufRead) -> Result<HostReply, String> {
    let mut line = Vec::new();
    reader
        .take(MAX_LINE as u64 + 1)
        .read_until(b'\n', &mut line)
        .map_err(|e| e.to_string())?;
    if line.len() > MAX_LINE || line.pop() != Some(b'\n') {
        return Err("réponse NDJSON manquante, tronquée ou hors limite".into());
    }
    serde_json::from_slice(&line).map_err(|e| format!("enveloppe de réponse invalide: {e}"))
}

fn make_worker() -> Result<SyncSender<Job>, String> {
    let (sender, jobs) = mpsc::sync_channel::<Job>(1);
    std::thread::Builder::new()
        .name("fixture-stdio".into())
        .spawn(move || {
            let mut reader = io::stdin().lock();
            let mut writer = io::stdout().lock();
            for job in jobs {
                let response = output(&mut writer, &job.request).and_then(|_| input(&mut reader));
                let stop = response.is_err();
                if job.response.send(response).is_err() || stop {
                    break;
                }
            }
        })
        .map_err(|e| e.to_string())?;
    Ok(sender)
}

#[derive(Default)]
struct Shared {
    replies: RefCell<Vec<HostReply>>,
    issued: Cell<usize>,
    error: RefCell<Option<String>>,
}

impl Shared {
    fn fail(&self, reason: impl Into<String>) -> String {
        let reason = reason.into();
        let mut saved = self.error.borrow_mut();
        if saved.is_none() {
            *saved = Some(reason.clone());
        }
        reason
    }

    fn args(&self, stage: usize) -> Result<Value, String> {
        Ok(match stage {
            0 => json!({"baseRevision":0,"id":"ecluse","behavior":"raise-on-sensor"}),
            1 => {
                let responses = self.replies.borrow();
                let proposal = responses
                    .first()
                    .and_then(|reply| reply.result.as_ref())
                    .and_then(|result| result.get("proposal"))
                    .and_then(Value::as_str)
                    .filter(|s| !s.is_empty() && s.len() <= 256)
                    .ok_or("proposition absente ou invalide")?;
                json!({"baseRevision":0,"proposal":proposal})
            }
            2 => {
                let responses = self.replies.borrow();
                let result = responses[1].result.as_ref().ok_or("validation absente")?;
                json!({"revision":result["revision"],"documentHash":result["documentHash"]})
            }
            3 => json!({"revision":1,"baseline":"midpoint","candidate":"integrated"}),
            4 => json!({"revision":1,"baseline":"midpoint","candidate":"invalid-negative"}),
            _ => return Err("appel au-delà de la fixture".into()),
        })
    }
}

fn call_id(index: usize) -> String {
    format!("fixture-{}", index + 1)
}

struct Scripted {
    shared: Rc<Shared>,
}

#[async_trait(?Send)]
impl Transport for Scripted {
    async fn stream(
        &self,
        request: &Request,
        cancel: &Cancel,
        delta: Delta,
    ) -> Result<Reply, Failure> {
        let fail = |reason: &str| Failure::unreachable(self.shared.fail(reason));
        if cancel.is_cancelled() {
            return Err(Failure::aborted());
        }
        if self.shared.error.borrow().is_some() {
            return Err(Failure::unreachable(
                "fixture arrêtée après un refus imprévu",
            ));
        }
        let stage = self.shared.issued.get();
        if self.shared.replies.borrow().len() != stage {
            return Err(fail("un outil annoncé n'a pas rendu son résultat"));
        }
        if request.tools().len() != 4
            || !TOOLS
                .iter()
                .all(|n| request.tools().iter().any(|t| t.name == *n))
        {
            return Err(fail("surface d'outils distincte de la fixture"));
        }
        if stage != 0 {
            let id = call_id(stage - 1);
            let thread = request.thread();
            let delivered = thread
                .iter()
                .find_map(|m| match m {
                    Message::Tool {
                        id: delivered_id,
                        content,
                    } if *delivered_id == id => Some(content),
                    _ => None,
                })
                .ok_or_else(|| fail("le résultat précédent manque dans le tour réel du harnais"))?;
            let replies = self.shared.replies.borrow();
            let previous = &replies[stage - 1];
            let body = if previous.ok {
                summary(stage - 1, previous).to_string()
            } else {
                previous.error.as_ref().unwrap().clone()
            };
            if !delivered.contains(&body) {
                return Err(fail("le résultat précédent n'a pas été livré au transport"));
            }
        }
        if stage == TOOLS.len() {
            let text = "Le scénario scripté a reçu quatre résultats et un refus attendu.";
            delta(text);
            return Ok(Reply {
                text: text.into(),
                finish: Finish::Stop,
                ..Reply::default()
            });
        }
        let args = self
            .shared
            .args(stage)
            .map_err(|s| Failure::unreachable(self.shared.fail(s)))?;
        self.shared.issued.set(stage + 1);
        Ok(Reply {
            calls: vec![ToolCall {
                id: call_id(stage),
                name: TOOLS[stage].into(),
                arguments: args,
            }],
            finish: Finish::Tools,
            ..Reply::default()
        })
    }
}

struct Bridge {
    shared: Rc<Shared>,
    sender: SyncSender<Job>,
}

impl Bridge {
    fn failed(&self, reason: impl Into<String>) -> Outcome {
        let reason = self.shared.fail(reason);
        Outcome::failed(reason.clone(), reason)
    }
}

fn summary(stage: usize, reply: &HostReply) -> Value {
    let v = reply
        .result
        .as_ref()
        .expect("positive result was validated");
    match stage {
        0 => json!({"proposal": v["proposal"]}),
        1 => json!({"revision": v["revision"],"documentHash": v["documentHash"]}),
        2 => v.clone(),
        3 => json!({"acceptance":{"accepted": v["acceptance"]["accepted"]}}),
        _ => unreachable!("negative results do not carry a positive summary"),
    }
}

fn hash(value: &Value) -> bool {
    value.as_str().is_some_and(|s| {
        s.len() == 64
            && s.bytes()
                .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
    })
}

fn validate_reply(stage: usize, reply: &HostReply, arguments: &Value) -> Result<(), String> {
    if reply.id != stage as u64 + 1 {
        return Err("identifiant de réponse hors séquence".into());
    }
    if stage == 4 {
        return if !reply.ok
            && reply.result.is_none()
            && reply.error.as_deref() == Some(NEGATIVE_REASON)
        {
            Ok(())
        } else {
            Err("le scénario négatif n'a pas rendu le refus attendu".into())
        };
    }
    if !reply.ok || reply.error.is_some() {
        return Err(format!(
            "outil attendu réussi mais refusé: {}",
            reply.error.as_deref().unwrap_or("sans motif")
        ));
    }
    let result = reply.result.as_ref().ok_or("résultat positif absent")?;
    let correct = match stage {
        0 => result["proposal"]
            .as_str()
            .is_some_and(|s| !s.is_empty() && s.len() <= 256),
        1 => result["revision"].as_u64() == Some(1) && hash(&result["documentHash"]),
        2 => {
            let ticks = match (result.get("triggerTick"), result.get("passageTick")) {
                (Some(Value::Null), Some(Value::Null)) => true,
                (Some(a), Some(b)) => {
                    matches!((a.as_u64(),b.as_u64()),(Some(t),Some(p)) if t > 0 && t < p && p <= 150)
                }
                _ => false,
            };
            result.as_object().is_some_and(|r| r.len() == 6)
                && result["revision"] == arguments["revision"]
                && result["documentHash"] == arguments["documentHash"]
                && hash(&result["receiptDigest"])
                && ticks
                && result.get("controlPassage") == Some(&Value::Null)
        }
        3 => result.pointer("/acceptance/accepted") == Some(&Value::Bool(true)),
        _ => false,
    };
    if correct {
        Ok(())
    } else {
        Err("résultat positif distinct du contrat de la fixture".into())
    }
}

#[async_trait(?Send)]
impl Toolbox for Bridge {
    fn specs(&self) -> Vec<ToolSpec> {
        [
            (
                "world_preview",
                "Prévisualisation locale de la fixture, sans écriture.",
            ),
            (
                "world_commit",
                "Valider la seule proposition admissible de la fixture.",
            ),
            (
                "world_replay",
                "Rejouer une révision validée et obtenir le reçu physique.",
            ),
            (
                "lab_compare",
                "Comparer les deux méthodes sur une copie de la fixture.",
            ),
        ]
        .into_iter()
        .map(|(name, description)| ToolSpec {
            name: name.into(),
            description: description.into(),
            parameters: json!({"type":"object"}),
            parallel_safe: false,
        })
        .collect()
    }

    fn declarations(&self) -> Vec<Declaration> {
        vec![
            Declaration::new("world_preview", Effect::Read),
            Declaration::new("world_commit", Effect::Write),
            Declaration::new("world_replay", Effect::Read),
            Declaration::new("lab_compare", Effect::Read),
        ]
    }

    async fn call(&self, call: &ToolCall) -> Outcome {
        let stage = self.shared.replies.borrow().len();
        if self.shared.error.borrow().is_some()
            || stage >= TOOLS.len()
            || self.shared.issued.get() != stage + 1
            || call.name != TOOLS[stage]
            || call.id != call_id(stage)
            || self.shared.args(stage).ok().as_ref() != Some(&call.arguments)
        {
            return self.failed("appel hors surface, arguments ou séquence de la fixture");
        }
        let (response, receive) = oneshot::channel();
        let request = json!({"id":stage + 1,"tool":call.name,"args":call.arguments});
        if self.sender.try_send(Job { request, response }).is_err() {
            return self.failed("pont stdio occupé ou fermé");
        }
        let reply = match receive.await {
            Ok(Ok(reply)) => reply,
            Ok(Err(reason)) => return self.failed(reason),
            Err(_) => return self.failed("réponse du pont stdio perdue"),
        };
        if let Err(reason) = validate_reply(stage, &reply, &call.arguments) {
            return self.failed(reason);
        }
        let outcome = if reply.ok {
            let value = summary(stage, &reply);
            Outcome::ok(value.to_string()).with_structured(value)
        } else {
            let error = reply.error.as_ref().unwrap();
            Outcome::refused(error, error)
        };
        self.shared.replies.borrow_mut().push(reply);
        outcome
    }
}

#[derive(Default)]
struct Evidence {
    uses: Vec<(String, String)>,
    results: Vec<(String, String, bool, bool)>,
    stopped: Option<(Stop, u32)>,
}

fn run() -> Result<(), String> {
    let shared = Rc::new(Shared::default());
    let events = Rc::new(RefCell::new(Evidence::default()));
    let watch = Rc::clone(&events);
    let harness = Harness::new(
        "Fixture isolée écluse; transport déterministe, sans modèle vivant.",
        Limits {
            max_tours: 8,
            max_relances: 2,
            budget_ms: Some(30_000),
            tool_timeout_ms: Some(10_000),
            max_parallel: Some(1),
            ..Limits::default()
        },
        Rc::new(Scripted {
            shared: Rc::clone(&shared),
        }),
        Rc::new(Bridge {
            shared: Rc::clone(&shared),
            sender: make_worker()?,
        }),
        move |event| match event {
            Event::ToolUse { id, tool, .. } => watch.borrow_mut().uses.push((id, tool)),
            Event::ToolResult {
                id,
                tool,
                refused,
                failed,
                ..
            } => {
                watch.borrow_mut().results.push((id, tool, refused, failed));
            }
            Event::Stopped { stop, turns, .. } => watch.borrow_mut().stopped = Some((stop, turns)),
            _ => {}
        },
    );
    let result = block_on(harness.send("Prévisualise et valide l'écluse, rejoue la révision confirmée, compare deux méthodes et vérifie le refus du contrôle négatif."));
    // Drop the only sender so the stdio worker releases stdout after its final response.
    drop(harness);
    if let Some(reason) = shared.error.borrow().as_ref() {
        return Err(reason.clone());
    }
    let events = events.borrow();
    let expected: Vec<_> = TOOLS
        .iter()
        .enumerate()
        .map(|(i, name)| (call_id(i), (*name).to_string()))
        .collect();
    let results: Vec<_> = expected
        .iter()
        .enumerate()
        .map(|(i, (id, name))| (id.clone(), name.clone(), i == 4, false))
        .collect();
    let stop = Stop::Refused(NEGATIVE_REASON.into());
    if result != Running::Ran(stop.clone())
        || events.uses != expected
        || events.results != results
        || shared.replies.borrow().len() != TOOLS.len()
        || shared.issued.get() != TOOLS.len()
        || events.stopped.as_ref().map(|(stop, _)| stop) != Some(&stop)
    {
        return Err(format!(
            "le harnais réel n'a pas terminé les cinq appels attendus: {result:?}"
        ));
    }
    output(
        &mut io::stdout().lock(),
        &json!({
            "done":true, "transport":"scripted", "harnessCommit":PIN,
            "requests":5, "replay":summary(2, &shared.replies.borrow()[2]), "revision":1, "negativeRefused":true,
            "negativeReason":NEGATIVE_REASON,"runStop":"refused", "turns":events.stopped.as_ref().unwrap().1,
        }),
    )
}

fn main() {
    if let Err(reason) = run() {
        eprintln!("lock-harness-fixture: {reason}");
        std::process::exit(1);
    }
}
