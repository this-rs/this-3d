//! Portable render poses for an authoritative simulation: snapshots, deltas and
//! two-frame client interpolation. These are not physics checkpoints.
//!
//! [`Snapshot`] and [`Delta`] can only be built through validating constructors,
//! so a decoder (none is provided here) cannot hand a malformed packet to the
//! client. Ticks count [`this_3d::MOTION_STEP`] (60 Hz) steps.

use alloc::collections::{BTreeMap, BTreeSet};
use alloc::vec::Vec;
use core::cmp::Ordering;
use core::fmt;
use this_3d::{Frame, POSE_STRIDE, interpolate_poses};

pub const MAX_ENTITIES: usize = 4096;
pub const MAX_ID_LEN: usize = 64;
/// Largest tick an `f64` render clock represents exactly.
pub const MAX_TICK: u64 = (1 << 53) - 1;
const MAX_POSITION: f64 = 1.0e9;
const UNIT_TOLERANCE: f64 = 1.0e-4;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum SyncError {
    InvalidId,
    InvalidPose,
    InvalidTick,
    /// More than [`MAX_ENTITIES`] entries.
    Budget,
    /// The same ID appears twice in a packet, or is both upserted and removed.
    DuplicateId,
    /// A delta removes an ID (or incarnation) the baseline does not hold.
    UnknownRemoval,
    /// An upsert carries an older incarnation than the baseline.
    OldIncarnation,
    /// The delta was built on another world or tick.
    BaselineMismatch,
}

impl fmt::Display for SyncError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(match self {
            Self::InvalidId => "invalid state ID",
            Self::InvalidPose => "invalid pose",
            Self::InvalidTick => "invalid tick",
            Self::Budget => "state entity budget exceeded",
            Self::DuplicateId => "duplicate or conflicting state ID",
            Self::UnknownRemoval => "delta removes an unknown entity",
            Self::OldIncarnation => "delta carries an old incarnation",
            Self::BaselineMismatch => "delta baseline mismatch; a snapshot is required",
        })
    }
}

impl core::error::Error for SyncError {}

/// Stable ID: 1–64 ASCII bytes matching `[a-z0-9]+([-.][a-z0-9]+)*`, stored
/// inline. Never a physics or renderer handle.
#[derive(Clone, Copy, PartialEq, Eq, Hash)]
pub struct EntityId {
    len: u8,
    bytes: [u8; MAX_ID_LEN],
}

impl EntityId {
    pub fn new(value: &str) -> Result<Self, SyncError> {
        let raw = value.as_bytes();
        let valid = raw.len() <= MAX_ID_LEN
            && raw.split(|b| matches!(b, b'-' | b'.')).all(|part| {
                !part.is_empty()
                    && part
                        .iter()
                        .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit())
            });
        if !valid {
            return Err(SyncError::InvalidId);
        }
        let mut bytes = [0; MAX_ID_LEN];
        bytes[..raw.len()].copy_from_slice(raw);
        Ok(Self {
            len: raw.len() as u8,
            bytes,
        })
    }

    pub fn as_str(&self) -> &str {
        // Only ASCII is ever stored.
        core::str::from_utf8(&self.bytes[..usize::from(self.len)]).unwrap_or_default()
    }
}

impl Ord for EntityId {
    fn cmp(&self, other: &Self) -> Ordering {
        self.as_str().cmp(other.as_str())
    }
}

impl PartialOrd for EntityId {
    fn partial_cmp(&self, other: &Self) -> Option<Ordering> {
        Some(self.cmp(other))
    }
}

impl fmt::Debug for EntityId {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        self.as_str().fmt(f)
    }
}

/// Position in metres (Y up) and unit quaternion `[x, y, z, w]`.
///
/// The authority raises `incarnation` each time it reuses an ID for a new
/// object; the client then never interpolates between the two.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct EntityPose {
    pub id: EntityId,
    pub incarnation: u32,
    pub position: [f64; 3],
    pub rotation: [f64; 4],
}

impl EntityPose {
    fn validate(&self) -> Result<(), SyncError> {
        let within = |v: &f64, limit: f64| v.is_finite() && libm::fabs(*v) <= limit;
        if self.position.iter().all(|v| within(v, MAX_POSITION))
            && self.rotation.iter().all(|v| within(v, 1.0))
            && libm::fabs(norm(self.rotation) - 1.0) <= UNIT_TOLERANCE
        {
            Ok(())
        } else {
            Err(SyncError::InvalidPose)
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Removal {
    pub id: EntityId,
    pub incarnation: u32,
}

/// Validate poses and put them in canonical ID order.
fn canonical(mut poses: Vec<EntityPose>) -> Result<Vec<EntityPose>, SyncError> {
    if poses.len() > MAX_ENTITIES {
        return Err(SyncError::Budget);
    }
    poses.iter().try_for_each(EntityPose::validate)?;
    poses.sort_unstable_by_key(|p| p.id);
    if poses.windows(2).any(|w| w[0].id == w[1].id) {
        return Err(SyncError::DuplicateId);
    }
    Ok(poses)
}

/// The complete authoritative state of one world at one tick.
#[derive(Clone, Debug, PartialEq)]
pub struct Snapshot {
    world: u64,
    tick: u64,
    entities: Vec<EntityPose>,
}

impl Snapshot {
    /// `world` identifies one run of one world; the authority must change it
    /// whenever ticks restart.
    pub fn new(world: u64, tick: u64, entities: Vec<EntityPose>) -> Result<Self, SyncError> {
        if tick > MAX_TICK {
            return Err(SyncError::InvalidTick);
        }
        Ok(Self {
            world,
            tick,
            entities: canonical(entities)?,
        })
    }

    pub fn world(&self) -> u64 {
        self.world
    }

    pub fn tick(&self) -> u64 {
        self.tick
    }

    /// Sorted by ID.
    pub fn entities(&self) -> &[EntityPose] {
        &self.entities
    }

    pub fn get(&self, id: EntityId) -> Option<&EntityPose> {
        self.entities
            .binary_search_by(|p| p.id.cmp(&id))
            .ok()
            .map(|i| &self.entities[i])
    }

    /// Reconcile a delta. Pure and atomic: `self` is never modified.
    pub fn apply(&self, delta: &Delta) -> Result<Self, SyncError> {
        if delta.world != self.world || delta.base_tick != self.tick {
            return Err(SyncError::BaselineMismatch);
        }
        let mut entities: BTreeMap<_, _> = self.entities.iter().map(|p| (p.id, *p)).collect();
        for removal in &delta.removed {
            match entities.remove(&removal.id) {
                Some(p) if p.incarnation == removal.incarnation => {}
                _ => return Err(SyncError::UnknownRemoval),
            }
        }
        for pose in &delta.upserts {
            if let Some(old) = entities.insert(pose.id, *pose)
                && pose.incarnation < old.incarnation
            {
                return Err(SyncError::OldIncarnation);
            }
        }
        if entities.len() > MAX_ENTITIES {
            return Err(SyncError::Budget);
        }
        Ok(Self {
            world: self.world,
            tick: delta.tick,
            entities: entities.into_values().collect(),
        })
    }
}

/// Complete poses of changed or born entities, plus explicit removals, relative
/// to the snapshot at exactly `base_tick`.
#[derive(Clone, Debug, PartialEq)]
pub struct Delta {
    world: u64,
    base_tick: u64,
    tick: u64,
    upserts: Vec<EntityPose>,
    removed: Vec<Removal>,
}

impl Delta {
    pub fn new(
        world: u64,
        base_tick: u64,
        tick: u64,
        upserts: Vec<EntityPose>,
        mut removed: Vec<Removal>,
    ) -> Result<Self, SyncError> {
        if tick > MAX_TICK || tick <= base_tick {
            return Err(SyncError::InvalidTick);
        }
        if removed.len() > MAX_ENTITIES {
            return Err(SyncError::Budget);
        }
        let upserts = canonical(upserts)?;
        let mut seen: BTreeSet<_> = upserts.iter().map(|p| p.id).collect();
        if !removed.iter().all(|r| seen.insert(r.id)) {
            return Err(SyncError::DuplicateId);
        }
        removed.sort_unstable_by_key(|r| r.id);
        Ok(Self {
            world,
            base_tick,
            tick,
            upserts,
            removed,
        })
    }

    /// The delta that turns `before` into `after`.
    pub fn between(before: &Snapshot, after: &Snapshot) -> Result<Self, SyncError> {
        if before.world != after.world {
            return Err(SyncError::BaselineMismatch);
        }
        if after.tick <= before.tick {
            return Err(SyncError::InvalidTick);
        }
        let upserts = after
            .entities
            .iter()
            .filter(|p| before.get(p.id) != Some(p))
            .copied()
            .collect();
        let removed = before
            .entities
            .iter()
            .filter(|p| after.get(p.id).is_none())
            .map(|p| Removal {
                id: p.id,
                incarnation: p.incarnation,
            })
            .collect();
        Self::new(before.world, before.tick, after.tick, upserts, removed)
    }

    pub fn world(&self) -> u64 {
        self.world
    }

    pub fn base_tick(&self) -> u64 {
        self.base_tick
    }

    pub fn tick(&self) -> u64 {
        self.tick
    }

    pub fn upserts(&self) -> &[EntityPose] {
        &self.upserts
    }

    pub fn removed(&self) -> &[Removal] {
        &self.removed
    }
}

#[derive(Clone, Debug, PartialEq)]
pub enum Packet {
    Snapshot(Snapshot),
    Delta(Delta),
}

/// What [`StateClient::receive`] did. Only `Applied` changes the client.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Receipt {
    Applied,
    /// Duplicate or older than the current frame: drop it.
    Stale,
    /// A delta arrived before any snapshot.
    SnapshotRequired,
    /// A delta was lost or reordered: ask for a snapshot.
    BaseMismatch,
    /// Another world run: call [`StateClient::reset`] if the switch is intended.
    OtherWorld,
}

/// Render time in ticks from the authoritative tick and the local fixed-step
/// remainder given by [`this_3d::fixed_frame`].
pub fn render_tick(tick: u64, frame: Frame) -> f64 {
    tick as f64 + frame.alpha()
}

/// Two authoritative frames. The host chooses a render tick; no extrapolation.
#[derive(Debug, Default)]
pub struct StateClient {
    /// `(previous, current)`.
    frames: Option<(Snapshot, Snapshot)>,
}

impl StateClient {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn snapshot(&self) -> Option<&Snapshot> {
        self.frames.as_ref().map(|(_, current)| current)
    }

    pub fn reset(&mut self) {
        self.frames = None;
    }

    /// Atomic: an error or any receipt other than `Applied` changes nothing.
    pub fn receive(&mut self, packet: Packet) -> Result<Receipt, SyncError> {
        let (world, tick) = match &packet {
            Packet::Snapshot(s) => (s.world, s.tick),
            Packet::Delta(d) => (d.world, d.tick),
        };
        if let Some(current) = self.snapshot() {
            if world != current.world {
                return Ok(Receipt::OtherWorld);
            }
            if tick <= current.tick {
                return Ok(Receipt::Stale);
            }
        }
        let next = match packet {
            Packet::Snapshot(snapshot) => snapshot,
            Packet::Delta(delta) => match self.snapshot() {
                None => return Ok(Receipt::SnapshotRequired),
                Some(current) if current.tick != delta.base_tick => {
                    return Ok(Receipt::BaseMismatch);
                }
                Some(current) => current.apply(&delta)?,
            },
        };
        self.frames = Some(match self.frames.take() {
            Some((_, current)) => (current, next),
            None => (next.clone(), next),
        });
        Ok(Receipt::Applied)
    }

    /// Poses at `at` ticks, clamped to the two frames. Births and removals take
    /// effect at the newer tick.
    pub fn sample(&self, at: f64) -> Result<Vec<EntityPose>, SyncError> {
        if !at.is_finite() {
            return Err(SyncError::InvalidTick);
        }
        let Some((a, b)) = &self.frames else {
            return Ok(Vec::new());
        };
        if at >= b.tick as f64 {
            return Ok(b.entities.clone());
        }
        if at <= a.tick as f64 {
            return Ok(a.entities.clone());
        }
        let t = (at - a.tick as f64) / (b.tick - a.tick) as f64;
        Ok(a.entities
            .iter()
            .map(|p| match b.get(p.id) {
                Some(q) if q.incarnation == p.incarnation => EntityPose {
                    position: lerp(p.position, q.position, t),
                    rotation: slerp(p.rotation, q.rotation, t),
                    ..*p
                },
                _ => *p,
            })
            .collect())
    }
}

fn lerp(a: [f64; 3], b: [f64; 3], t: f64) -> [f64; 3] {
    let pack = |v: [f64; 3]| -> [f64; POSE_STRIDE] { [v[0], v[1], v[2], 0.0] };
    let mut out = [0.0; POSE_STRIDE];
    interpolate_poses(&pack(a), &pack(b), t, &mut out);
    [out[0], out[1], out[2]]
}

fn norm(q: [f64; 4]) -> f64 {
    libm::sqrt(q.iter().map(|v| v * v).sum())
}

fn normalize(q: [f64; 4]) -> [f64; 4] {
    let length = norm(q);
    q.map(|v| v / length)
}

/// Shortest-arc interpolation of two near-unit quaternions.
fn slerp(from: [f64; 4], to: [f64; 4], t: f64) -> [f64; 4] {
    let (a, mut b) = (normalize(from), normalize(to));
    let mut dot: f64 = a.iter().zip(&b).map(|(x, y)| x * y).sum();
    if dot < 0.0 {
        b = b.map(|v| -v);
        dot = -dot;
    }
    let (mut u, mut v) = (1.0 - t, t);
    // Nearly equal: normalized lerp avoids dividing by a vanishing sine.
    if dot < 0.9995 {
        let angle = libm::acos(dot);
        let sine = libm::sin(angle);
        u = libm::sin((1.0 - t) * angle) / sine;
        v = libm::sin(t * angle) / sine;
    }
    normalize(core::array::from_fn(|i| u * a[i] + v * b[i]))
}
