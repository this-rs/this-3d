//! One turn of a character through the real `this-harness` loop.
//!
//! The harness is given two narrow tools and nothing else: `npc_observe`
//! returns the turn context the host built (plain JSON), `npc_decide` hands
//! back an answer. Both cross a line-delimited JSON bridge on stdio to the
//! host process, which owns the world, the cast and the memory. Neither a
//! world handle, nor a database, nor a query ever reaches this process.
//!
//! With the default `scripted` transport the "model" is the rule below: a
//! deterministic stand-in that reads only the context. With `--features llm`
//! and `--transport provider` the same loop and the same tools are driven by
//! a model behind `this-llm-providers`.
use async_trait::async_trait;
use futures::channel::oneshot;
use serde::Deserialize;
use serde_json::{Value, json};
use std::cell::{Cell, RefCell};
use std::io::{self, BufRead, Read, Write};
use std::rc::Rc;
use std::sync::mpsc::{self, SyncSender};
use std::time::Instant;
use this_harness::{
    Cancel, Declaration, Delta, Effect, Event, Failure, Finish, Harness, Limits, Message, Outcome,
    Reply, Request, Running, Stop, ToolCall, ToolSpec, Toolbox, Transport,
};

const MAX_LINE: usize = 256 * 1024;
const MAX_CALLS: usize = 4;
const PIN: &str = "9362a7d379be98c0f3e7652addbbec98980a3e79";
const SHUT: &str = "The east gate is shut.";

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
        return Err("line over the bridge limit".into());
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
        return Err("missing, truncated or oversized reply".into());
    }
    serde_json::from_slice(&line).map_err(|e| format!("invalid reply envelope: {e}"))
}

/// One thread owns stdin and stdout for the whole run: one request, one reply.
fn make_worker() -> Result<SyncSender<Job>, String> {
    let (sender, jobs) = mpsc::sync_channel::<Job>(1);
    std::thread::Builder::new()
        .name("npc-stdio".into())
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
    calls: RefCell<Vec<String>>,
    decision: RefCell<Option<Value>>,
    error: RefCell<Option<String>>,
    issued: Cell<u64>,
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
}

/// The two tools, bridged to the host. Nothing else is reachable from a turn.
struct Bridge {
    shared: Rc<Shared>,
    sender: SyncSender<Job>,
}

#[async_trait(?Send)]
impl Toolbox for Bridge {
    fn specs(&self) -> Vec<ToolSpec> {
        vec![
            ToolSpec {
                name: "npc_observe".into(),
                description: "What your character knows now: its ticket, what it sees and hears, its brief and its memory. Call it once, first.".into(),
                parameters: json!({"type": "object", "properties": {}, "additionalProperties": false}),
                parallel_safe: false,
            },
            ToolSpec {
                name: "npc_decide".into(),
                description: "Answer the turn, once. `ticket` is the ticket of npc_observe, unchanged. `intent` is one of {\"move\":[x,z],\"ticks\":n}, {\"say\":{\"to\":name,\"text\":words}} or {} to wait. `notes` are at most four {\"class\":\"memory\"|\"hypothesis\",\"text\":...,\"source\":id}; a source must be the id of a record of this turn's memory.".into(),
                parameters: json!({"type": "object", "properties": {
                    "ticket": {"type": "object"},
                    "intent": {"type": "object"},
                    "notes": {"type": "array", "items": {"type": "object"}, "maxItems": 4}},
                    "required": ["ticket", "intent"], "additionalProperties": false}),
                parallel_safe: false,
            },
        ]
    }

    fn declarations(&self) -> Vec<Declaration> {
        vec![
            Declaration::new("npc_observe", Effect::Read),
            Declaration::new("npc_decide", Effect::Write),
        ]
    }

    async fn call(&self, call: &ToolCall) -> Outcome {
        let known = call.name == "npc_observe" || call.name == "npc_decide";
        if !known || self.shared.calls.borrow().len() >= MAX_CALLS {
            let reason = self
                .shared
                .fail("call outside the two tools or over the call limit");
            return Outcome::failed(reason.clone(), reason);
        }
        let id = self.shared.issued.get() + 1;
        self.shared.issued.set(id);
        self.shared.calls.borrow_mut().push(call.name.clone());
        let (response, receive) = oneshot::channel();
        let request = json!({"id": id, "tool": call.name, "args": call.arguments});
        if self.sender.try_send(Job { request, response }).is_err() {
            let reason = self.shared.fail("stdio bridge busy or closed");
            return Outcome::failed(reason.clone(), reason);
        }
        let reply = match receive.await {
            Ok(Ok(reply)) => reply,
            Ok(Err(reason)) => {
                let reason = self.shared.fail(reason);
                return Outcome::failed(reason.clone(), reason);
            }
            Err(_) => {
                let reason = self.shared.fail("bridge reply lost");
                return Outcome::failed(reason.clone(), reason);
            }
        };
        if reply.id != id {
            let reason = self.shared.fail("reply out of sequence");
            return Outcome::failed(reason.clone(), reason);
        }
        match (reply.ok, reply.result, reply.error) {
            (true, Some(value), None) => {
                if call.name == "npc_decide" {
                    *self.shared.decision.borrow_mut() = Some(value.clone());
                }
                Outcome::ok(value.to_string()).with_structured(value)
            }
            // The host refused the answer: the model reads why, and the run stops on it.
            (false, None, Some(reason)) => Outcome::refused(reason.clone(), reason),
            _ => {
                let reason = self.shared.fail("malformed reply envelope");
                Outcome::failed(reason.clone(), reason)
            }
        }
    }
}

fn number(value: &Value, index: usize) -> f64 {
    value.get(index).and_then(Value::as_f64).unwrap_or(f64::NAN)
}

fn rows<'a>(context: &'a Value, class: &str) -> &'a [Value] {
    context
        .pointer(&format!("/memory/{class}"))
        .and_then(Value::as_array)
        .map(Vec::as_slice)
        .unwrap_or(&[])
}

fn seen<'a>(context: &'a Value, id: &str) -> Option<&'a Value> {
    context
        .pointer("/observation/visible")?
        .as_array()?
        .iter()
        .find(|pose| pose["id"] == id)
}

/// Mara's rule, as the scripted stand-in for a model. It reads the context and nothing else,
/// and it is the same rule as `rules.mara` in `web/support/story-fixture.mjs`.
fn mara(context: &Value) -> Value {
    let me = &context["observation"]["self"]["position"];
    let x = number(me, 0);
    let known = rows(context, "memory").iter().any(|row| {
        row.pointer("/data/text")
            .and_then(Value::as_str)
            .is_some_and(|text| text.starts_with("The east gate is shut"))
    });
    if !known {
        let at_gate =
            seen(context, "gate").is_some_and(|gate| number(&gate["position"], 0) - x < 1.0);
        let stopped = at_gate
            .then(|| {
                rows(context, "attested")
                    .iter()
                    .find(|row| row["kind"] == "decision" && row["data"]["reason"] == "blocked")
            })
            .flatten();
        return match stopped {
            None => json!({"intent": {"move": [1, 0], "ticks": 60}}),
            Some(row) => json!({"intent": {"move": [-1, 0], "ticks": 30}, "notes": [
                {"class": "memory", "text": format!("The east gate is shut: I was stopped at it at tick {}.", row["tick"]), "source": row["id"]},
                {"class": "hypothesis", "text": "It may open at dawn."}]}),
        };
    }
    let told = rows(context, "dialogue")
        .iter()
        .any(|row| row["kind"] == "said" && row["data"]["text"] == SHUT);
    let speaks = context["ticket"]["capabilities"]
        .as_array()
        .is_some_and(|list| list.iter().any(|item| item == "speak"));
    if told || !speaks {
        return if x > -3.0 {
            json!({"intent": {"move": [-1, 0], "ticks": 30}})
        } else {
            json!({"intent": {}})
        };
    }
    if seen(context, "porter").is_some() {
        return json!({"intent": {"say": {"to": "noor", "text": SHUT}}});
    }
    let heading = if x > -2.0 {
        json!([-1, 0])
    } else {
        json!([0, 1])
    };
    json!({"intent": {"move": heading, "ticks": 20}})
}

/// What a tool returned, as the harness delivered it to the transport in the real thread.
fn delivered(request: &Request, id: &str) -> Option<String> {
    request
        .thread()
        .into_iter()
        .find_map(|message| match message {
            Message::Tool { id: tool, content } if tool == id => Some(content),
            _ => None,
        })
}

/// The first JSON value in a tool result.
fn value_in(content: &str) -> Option<Value> {
    let start = content.find('{')?;
    serde_json::Deserializer::from_str(&content[start..])
        .into_iter::<Value>()
        .next()?
        .ok()
}

/// The deterministic transport: observe, apply the rule, decide, conclude.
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
        if cancel.is_cancelled() {
            return Err(Failure::aborted());
        }
        let fail = |reason: &str| Failure::unreachable(self.shared.fail(reason));
        let names: Vec<_> = request
            .tools()
            .iter()
            .map(|tool| tool.name.as_str())
            .collect();
        if names != ["npc_observe", "npc_decide"] {
            return Err(fail("the tool surface is not the two tools of a turn"));
        }
        let call = |id: &str, name: &str, arguments: Value| Reply {
            calls: vec![ToolCall {
                id: id.into(),
                name: name.into(),
                arguments,
            }],
            finish: Finish::Tools,
            ..Reply::default()
        };
        let Some(observed) = delivered(request, "npc-1") else {
            return Ok(call("npc-1", "npc_observe", json!({})));
        };
        let Some(context) = value_in(&observed).filter(|value| value["format"] == "this.turn/1")
        else {
            return Err(fail("the observation is not a turn context"));
        };
        // Answered once, accepted or refused: a ticket is not answered twice.
        let Some(answered) = delivered(request, "npc-2") else {
            let mut answer = mara(&context);
            answer["ticket"] = context["ticket"].clone();
            return Ok(call("npc-2", "npc_decide", answer));
        };
        let text = match value_in(&answered) {
            Some(decision) => format!(
                "Decision {}.",
                decision["status"].as_str().unwrap_or("unknown")
            ),
            None => "The host refused the decision.".to_string(),
        };
        delta(&text);
        Ok(Reply {
            text,
            finish: Finish::Stop,
            ..Reply::default()
        })
    }
}

#[cfg(feature = "llm")]
mod model {
    //! The separate model trial: the same harness, the same two tools, a provider client.
    use super::*;
    use this_harness::providers::ProviderTransport;
    use this_llm::{CredentialRef, Preset};
    use this_llm_providers::{Clock, Hub, MemoryStore, ProviderConfig, ProviderId, Secrets};

    struct Day;
    impl Clock for Day {
        fn day(&self) -> u64 {
            0
        }
    }

    pub fn transport(args: &[String]) -> Result<Rc<dyn Transport>, String> {
        let value = |flag: &str| {
            args.iter()
                .position(|a| a == flag)
                .and_then(|i| args.get(i + 1))
                .cloned()
        };
        let preset = match value("--preset").as_deref() {
            Some("ollama") => Preset::Ollama,
            Some("lmstudio") => Preset::LmStudio,
            Some("llamacpp") => Preset::LlamaCpp,
            Some("vllm") => Preset::Vllm,
            Some("openai") => Preset::OpenAi,
            Some("openrouter") => Preset::OpenRouter,
            Some("deepseek") => Preset::DeepSeek,
            Some("compatible") => Preset::OpenAiCompatible,
            other => {
                return Err(format!(
                    "--preset is one of ollama, lmstudio, llamacpp, vllm, openai, openrouter, deepseek, compatible; got {other:?}"
                ));
            }
        };
        let model = value("--model").ok_or("--model is required with --transport provider")?;
        // The key is named, never passed: the client reads that variable of the host itself.
        let credential = value("--key-env").map_or(CredentialRef::None, CredentialRef::Env);
        let mut config = ProviderConfig::new(
            ProviderId::new("npc-trial").map_err(|e| format!("{e:?}"))?,
            "NPC trial",
            preset,
            credential,
        );
        config.model = Some(model);
        if let Some(url) = value("--base-url") {
            config.base_url = url;
        }
        let hub = Hub::open(MemoryStore::default(), Secrets::env_only(), Day)
            .map_err(|e| format!("{e:?}"))?;
        hub.upsert(config.clone()).map_err(|e| format!("{e:?}"))?;
        hub.set_active(Some(&config.id))
            .map_err(|e| format!("{e:?}"))?;
        Ok(Rc::new(ProviderTransport::new(
            hub.client(&config.id).map_err(|e| format!("{e:?}"))?,
        )))
    }
}

fn stop_name(stop: &Stop) -> String {
    match stop {
        Stop::Done => "done".into(),
        Stop::Budget => "budget".into(),
        Stop::Refused(reason) => format!("refused: {reason}"),
        Stop::Failed(reason) => format!("failed: {reason}"),
        Stop::Cancelled => "cancelled".into(),
        Stop::Interrupted => "interrupted".into(),
    }
}

fn run() -> Result<(), String> {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let value = |flag: &str| {
        args.iter()
            .position(|a| a == flag)
            .and_then(|i| args.get(i + 1))
            .cloned()
    };
    let character = value("--character").unwrap_or_else(|| "mara".into());
    let mode = value("--transport").unwrap_or_else(|| "scripted".into());
    let shared = Rc::new(Shared::default());
    let transport: Rc<dyn Transport> = match mode.as_str() {
        "scripted" if character == "mara" => Rc::new(Scripted {
            shared: Rc::clone(&shared),
        }),
        "scripted" => return Err("the scripted transport only knows Mara's rule".into()),
        #[cfg(feature = "llm")]
        "provider" => model::transport(&args)?,
        other => {
            return Err(format!(
                "unknown transport {other} (build with --features llm for `provider`)"
            ));
        }
    };
    let turns = Rc::new(Cell::new(0u32));
    let count = Rc::clone(&turns);
    let system = format!(
        "You play {character}, a character in a small simulated world. You act only through two tools. \
         First call npc_observe once: it returns your ticket, what you see and hear, your brief and your memory. \
         Then call npc_decide once with that ticket, unchanged, and one intent. \
         You know nothing but what npc_observe returned. Do not invent facts or sources."
    );
    let harness = Harness::new(
        system,
        Limits {
            max_tours: 6,
            max_relances: 1,
            budget_ms: Some(60_000),
            tool_timeout_ms: Some(10_000),
            max_parallel: Some(1),
            ..Limits::default()
        },
        transport,
        Rc::new(Bridge {
            shared: Rc::clone(&shared),
            sender: make_worker()?,
        }),
        move |event| {
            if let Event::Stopped { turns, .. } = event {
                count.set(turns);
            }
        },
    );
    let started = Instant::now();
    let prompt = "It is your turn. Observe, then decide once.";
    #[cfg(feature = "llm")]
    let result = tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
        .map_err(|e| e.to_string())?
        .block_on(harness.send(prompt));
    #[cfg(not(feature = "llm"))]
    let result = futures::executor::block_on(harness.send(prompt));
    let elapsed = started.elapsed().as_millis() as u64;
    // Drop the only sender so the stdio worker releases stdout after its last reply.
    drop(harness);
    if let Some(reason) = shared.error.borrow().as_ref() {
        return Err(reason.clone());
    }
    let Running::Ran(stop) = result else {
        return Err(format!("the harness did not run the turn: {result:?}"));
    };
    output(
        &mut io::stdout().lock(),
        &json!({"done": true, "transport": mode, "harnessCommit": PIN, "character": character,
            "stop": stop_name(&stop), "turns": turns.get(), "calls": *shared.calls.borrow(),
            "decision": *shared.decision.borrow(), "elapsedMs": elapsed}),
    )
}

fn main() {
    if let Err(reason) = run() {
        eprintln!("npc-harness-fixture: {reason}");
        std::process::exit(1);
    }
}
