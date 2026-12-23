//! Ground laid before whoever moves and taken up behind, from files read in
//! threads of their own, in a frame that follows; and beside it the cells that
//! a view would show, with their levels. The twin of `createCellStreams` in
//! `web/support/cell-publication.js`, for a host that is no page.
use super::host::{Orders, Spawn};
use super::residency::{Bytes, Cell, Due, Failure, Profile, Request, Residency, Told};
use super::tiles::{Tile, decode};
use super::*;
use std::collections::VecDeque;
use std::path::PathBuf;
use std::sync::mpsc::{Receiver, Sender, channel};
use std::sync::{Arc, Mutex};
use std::thread::JoinHandle;

/// Births, and removals, that a world takes in one tick.
const BATCH: usize = 32;
const READERS: usize = 2;
const MAX_FOLLOWED: usize = 64;
const MAX_BEYOND: f64 = 8192.;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Recentre {
    beyond: f64,
}
/// From this tick on, the source of a cell is another: `<name>_<revision>`.
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Change {
    #[serde(rename = "atTick")]
    at_tick: u32,
    cell: Cell,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Spec {
    cell_size: f64,
    /// The streamed body of the document that every piece of ground is a copy of.
    like: String,
    /// The bodies and actors that need ground. The view looks from the first.
    follow: Vec<String>,
    recentre: Option<Recentre>,
    /// Ticks between a request and its answer. One that comes later is waited
    /// for, so that a run does not depend on the machine.
    latency: u32,
    view_latency: Option<u32>,
    ground: Profile,
    view: Option<Profile>,
    #[serde(default)]
    changes: Vec<Change>,
}

impl Spec {
    pub fn followed(&self) -> &[String] {
        &self.follow
    }
}

struct Job {
    path: PathBuf,
    answer: Sender<Result<Tile, String>>,
}
/// Threads that read and decode, one file at a time each.
struct Library {
    dir: PathBuf,
    jobs: Option<Sender<Job>>,
    readers: Vec<JoinHandle<()>>,
}
impl Library {
    fn open(dir: &std::path::Path) -> Self {
        let (jobs, queue) = channel::<Job>();
        let queue = Arc::new(Mutex::new(queue));
        let read = |queue: Arc<Mutex<Receiver<Job>>>| {
            move || {
                loop {
                    let job = queue.lock().map(|queue| queue.recv());
                    let Ok(Ok(Job { path, answer })) = job else {
                        return;
                    };
                    let name = path.file_name().unwrap_or_default().to_string_lossy();
                    let tile = std::fs::read(&path)
                        .map_err(|error| format!("cell file {name}: {}", error.kind()))
                        .and_then(|bytes| decode(&bytes));
                    // Nobody waits for one that was given up.
                    let _ = answer.send(tile);
                }
            }
        };
        let readers = (0..READERS)
            .map(|_| std::thread::spawn(read(queue.clone())))
            .collect();
        Self {
            dir: dir.into(),
            jobs: Some(jobs),
            readers,
        }
    }
    fn read(&self, request: Request) -> Receiver<Result<Tile, String>> {
        let Request {
            cell: [i, j],
            level,
            revision,
            ..
        } = request;
        let version = match revision {
            0 => String::new(),
            _ => format!("_{revision}"),
        };
        let path = self.dir.join(format!("{i}_{j}_{level}{version}.t3d"));
        let (answer, tile) = channel();
        if let Some(jobs) = &self.jobs {
            // Without a reader left, the answer is that there is none.
            let _ = jobs.send(Job { path, answer });
        }
        tile
    }
}
impl Drop for Library {
    fn drop(&mut self) {
        self.jobs = None;
        for reader in self.readers.drain(..) {
            let _ = reader.join();
        }
    }
}

struct Waiting {
    at: u32,
    request: Request,
    tile: Receiver<Result<Tile, String>>,
}
/// One of the two: what it holds, and what it waits for.
struct Stream<R> {
    residency: Residency<R>,
    latency: u32,
    publish: usize,
    waiting: VecDeque<Waiting>,
}
impl<R> Stream<R> {
    fn new(profile: &Profile, cell_size: f64, latency: u32, publish: usize) -> Result<Self, Error> {
        Ok(Self {
            residency: Residency::new(profile, cell_size)?,
            latency,
            publish: profile.max_publishing.unwrap_or(publish),
            waiting: VecDeque::new(),
        })
    }
    fn ask(&mut self, now: u32, library: &Library) {
        let mut dropped = Vec::new();
        for request in self.residency.pump(&mut dropped) {
            let tile = library.read(request);
            let at = now + self.latency;
            self.waiting.push_back(Waiting { at, request, tile });
        }
        self.waiting
            .retain(|row| !dropped.contains(&row.request.token));
    }
    /// Everything that is due by now, in the order in which it was asked for.
    fn answer(&mut self, now: u32, made: impl Fn(Request, Tile) -> (R, Bytes)) {
        let (due, later) = std::mem::take(&mut self.waiting)
            .into_iter()
            .partition(|row| row.at <= now);
        self.waiting = later;
        let due: VecDeque<Waiting> = due;
        for Waiting { request, tile, .. } in due {
            let tile = tile
                .recv()
                .unwrap_or_else(|_| Err("cell file: nobody reads".into()));
            self.residency
                .arrive(request, tile.map(|tile| made(request, tile)));
        }
    }
}

/// A piece of ground, under the name of its cell and of its revision.
struct Ground {
    body: String,
    /// Until it is laid: the world has its own then.
    surface: Option<Surface>,
}
pub struct Streams<'a> {
    spec: &'a Spec,
    library: Library,
    ground: Stream<Ground>,
    view: Option<Stream<()>>,
    due: Option<(Due, Option<Due>)>,
}

#[derive(Debug, Serialize)]
struct Added {
    cell: Cell,
    revision: u32,
    #[serde(skip_serializing_if = "Option::is_none")]
    level: Option<usize>,
}
#[derive(Debug, Serialize)]
struct Failed {
    cell: Cell,
    revision: u32,
    reason: String,
}
#[derive(Debug, Serialize)]
struct Published {
    added: Vec<Added>,
    removed: Vec<Cell>,
    failed: Vec<Failed>,
}
#[derive(Debug, Serialize)]
pub struct Streamed {
    ground: Published,
    #[serde(skip_serializing_if = "Option::is_none")]
    view: Option<Published>,
}
fn told(told: Told, levels: bool) -> Published {
    let failed = |Failure {
                      cell,
                      revision,
                      reason,
                  }| Failed {
        cell,
        revision,
        reason,
    };
    Published {
        added: told
            .added
            .into_iter()
            .map(|(cell, revision, level)| Added {
                cell,
                revision,
                level: levels.then_some(level),
            })
            .collect(),
        removed: told.removed,
        failed: told.failed.into_iter().map(failed).collect(),
    }
}
fn name(request: Request) -> String {
    let part = |v: i32| match v {
        0.. => v.to_string(),
        _ => format!("n{}", v.unsigned_abs()),
    };
    let [i, j] = request.cell.map(part);
    match request.revision {
        0 => format!("cell-{i}-{j}"),
        revision => format!("cell-{i}-{j}-r{revision}"),
    }
}

impl<'a> Streams<'a> {
    pub fn open(
        spec: &'a Spec,
        dir: Option<&std::path::Path>,
        document: &BTreeMap<&str, &Body>,
        followed: impl Fn(&str) -> bool,
    ) -> Result<Self, Error> {
        let bad = |why: &str| invalid(format!("Invalid native cell streams: {why}"));
        let dir = dir.ok_or_else(|| bad("the runner was given no --cells directory"))?;
        let model = document.get(spec.like.as_str());
        if !model.is_some_and(|body| {
            body.activation == Some(Activation::Streamed)
                && matches!(body.shape, Shape::Surface { .. })
        }) {
            return Err(bad("`like` is no streamed surface of the document"));
        }
        if !(1..=MAX_FOLLOWED).contains(&spec.follow.len())
            || !spec.follow.iter().all(|id| followed(id))
        {
            return Err(bad("nobody to follow"));
        }
        let beyond = spec.recentre.as_ref().map(|recentre| recentre.beyond);
        if beyond.is_some_and(|beyond| !(beyond > 0. && beyond <= MAX_BEYOND)) {
            return Err(bad("recentre"));
        }
        let view_latency = spec.view_latency.unwrap_or(spec.latency);
        let view = spec
            .view
            .as_ref()
            .map(|view| Stream::new(view, spec.cell_size, view_latency, 8));
        Ok(Self {
            spec,
            library: Library::open(dir),
            ground: Stream::new(&spec.ground, spec.cell_size, spec.latency, 16)?,
            view: view.transpose()?,
            due: None,
        })
    }
    /// Before a step: who moves is at `points`, told from the document. Adds what
    /// is due to what the host asks for itself.
    pub fn gather(
        &mut self,
        now: u32,
        points: &[[f64; 2]],
        origin: V,
        order: &mut Orders,
    ) -> Vec<Spawn> {
        let Self {
            library,
            ground,
            view,
            ..
        } = self;
        ground.residency.focus(points);
        if let Some(view) = view {
            view.residency.focus(&points[..1]);
        }
        for change in self.spec.changes.iter().filter(|row| row.at_tick == now) {
            let mut dropped = Vec::new();
            ground.residency.invalidate(change.cell, &mut dropped);
            ground
                .waiting
                .retain(|row| !dropped.contains(&row.request.token));
            if let Some(view) = view {
                view.residency.invalidate(change.cell, &mut dropped);
                view.waiting
                    .retain(|row| !dropped.contains(&row.request.token));
            }
        }
        // Before the first step all that is near is there: nobody is born over nothing.
        let (rounds, by) = if now == 0 { (40, u32::MAX) } else { (1, now) };
        for _ in 0..rounds {
            ground.ask(now, library);
            if let Some(view) = view {
                view.ask(now, library);
            }
            ground.answer(by, |request, tile| {
                let made = Ground {
                    body: name(request),
                    surface: Some(tile.surface()),
                };
                (made, [tile.ground_bytes(), 0])
            });
            if let Some(view) = view {
                view.answer(by, |_, tile| ((), [0, tile.view_bytes()]));
            }
        }
        // The frame of this tick: the one asked for, or a new one near whoever moves
        // once they are too far from it.
        let [x, z] = points[0];
        let beyond = self.spec.recentre.as_ref().map(|recentre| recentre.beyond);
        let far =
            beyond.is_some_and(|most| (x - origin[0]).abs().max((z - origin[2]).abs()) > most);
        if order.origin.is_none() && far {
            order.origin = Some([(x + 0.5).floor(), origin[1], (z + 0.5).floor()]);
        }
        let frame = order.origin.unwrap_or(origin);
        // One tick takes so many births and removals. What the host asks for itself
        // comes first, and ground laid over other ground takes one of each.
        let left = BATCH.saturating_sub(order.despawns.len());
        let publish = ground
            .publish
            .min(BATCH.saturating_sub(order.spawns.len()))
            .min(left / 2);
        let due = ground.residency.due(publish, Some(left - publish));
        let seen = view
            .as_mut()
            .map(|view| view.residency.due(view.publish, None));
        let mut laid = Vec::new();
        let mut gone = Vec::new();
        for cell in &due.removed {
            gone.extend(
                ground
                    .residency
                    .versions(*cell)
                    .0
                    .map(|old| old.body.clone()),
            );
        }
        for cell in &due.added {
            let (old, new) = ground.residency.versions(*cell);
            let Some(new) = new.filter(|new| old.is_none_or(|old| old.body != new.body)) else {
                continue;
            };
            gone.extend(old.map(|old| old.body.clone()));
            let place = [cell[0], 0, cell[1]].map(|v| f64::from(v) * self.spec.cell_size);
            laid.push(Spawn {
                body: new.body.clone(),
                like: Some(self.spec.like.clone()),
                at_tick: now,
                position: Some(host::from(place, frame)),
                rotation: None,
                surface: new.surface.take(),
                velocity: None,
                spin: None,
                solid: None,
            });
        }
        order.retired.extend(gone);
        self.due = Some((due, seen));
        laid
    }
    /// After it: the world has taken what was due.
    pub fn publish(&mut self) -> Option<Streamed> {
        let (ground, seen) = self.due.take()?;
        let view = self.view.as_mut().zip(seen).map(|(view, due)| {
            let levels = self.spec.view.as_ref().is_some_and(Profile::is_levelled);
            told(view.residency.publish(due), levels)
        });
        Some(Streamed {
            ground: told(self.ground.residency.publish(ground), false),
            view,
        })
    }
}
