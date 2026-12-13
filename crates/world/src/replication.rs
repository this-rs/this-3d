//! Transport-independent authority for committed, render-only world poses.
//!
//! The simulation supplies one complete pose set per fixed tick. Clients may
//! name an applied baseline; the authority diffs from that exact retained
//! frame, or sends a fresh full snapshot. This is not a wire codec or a server.

use crate::sync::{
    Delta, EntityId, EntityPose, MAX_TICK, Packet, Snapshot, StateClient, SyncError,
};
use alloc::collections::{BTreeMap, VecDeque};
use alloc::vec::Vec;
use core::fmt;

/// Includes the latest committed frame. Bounds the retained pose payload.
pub const MAX_HISTORY_FRAMES: usize = 32;
/// Distinct IDs seen since this authority started, including departed entities.
pub const MAX_LIFETIME_IDS: usize = 16_384;

/// Identifies a baseline actually applied by a client. The transport must
/// bind a reported cursor to the intended peer; this type is not an attestation.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Cursor {
    pub world: u64,
    pub tick: u64,
}

impl From<&Snapshot> for Cursor {
    fn from(s: &Snapshot) -> Self {
        Self {
            world: s.world(),
            tick: s.tick(),
        }
    }
}

impl StateClient {
    pub fn cursor(&self) -> Option<Cursor> {
        self.snapshot().map(Cursor::from)
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum AuthorityError {
    /// History must retain between 1 and MAX_HISTORY_FRAMES snapshots.
    HistoryLimit,
    /// The run reached the largest supported tick.
    TickLimit,
    /// A duplicate, stale or skipped authority tick.
    UnexpectedTick {
        expected: u64,
        received: u64,
    },
    /// The run exhausted its distinct ID budget, including retired IDs.
    IdentityBudget,
    /// A live incarnation regressed or a retired incarnation was reused.
    OldIncarnation(EntityId),
    State(SyncError),
}

impl fmt::Display for AuthorityError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::HistoryLimit => f.write_str("authority history limit out of range"),
            Self::TickLimit => f.write_str("authority tick limit reached"),
            Self::UnexpectedTick { expected, received } => {
                write!(f, "expected authority tick {expected}, received {received}")
            }
            Self::IdentityBudget => f.write_str("authority lifetime identity budget exceeded"),
            Self::OldIncarnation(id) => write!(f, "old incarnation for {}", id.as_str()),
            Self::State(error) => error.fmt(f),
        }
    }
}

impl core::error::Error for AuthorityError {}

impl From<SyncError> for AuthorityError {
    fn from(error: SyncError) -> Self {
        Self::State(error)
    }
}

/// One authority-owned run; the caller owns the clock, world and sessions.
/// Do not construct a fresh authority with the same world ID after restart:
/// this type neither persists lifetime tombstones nor accepts an external
/// clock reset. Accepted ticks are exactly the next committed fixed tick.
#[derive(Debug)]
pub struct StateAuthority {
    history: VecDeque<Snapshot>,
    history_limit: usize,
    incarnations: BTreeMap<EntityId, u32>,
}

impl StateAuthority {
    pub fn new(initial: Snapshot, history_limit: usize) -> Result<Self, AuthorityError> {
        if !(1..=MAX_HISTORY_FRAMES).contains(&history_limit) {
            return Err(AuthorityError::HistoryLimit);
        }
        let incarnations = initial
            .entities()
            .iter()
            .map(|p| (p.id, p.incarnation))
            .collect();
        let mut history = VecDeque::with_capacity(history_limit);
        history.push_back(initial);
        Ok(Self {
            history,
            history_limit,
            incarnations,
        })
    }

    pub fn latest(&self) -> &Snapshot {
        self.history
            .back()
            .expect("authority history is never empty")
    }

    pub fn oldest_tick(&self) -> u64 {
        self.history
            .front()
            .expect("authority history is never empty")
            .tick()
    }

    /// Commit the next tick's complete pose set. An omitted entity has
    /// departed. Reappearance demands a higher incarnation even after its
    /// last live frame has been evicted; the current live entity may retain
    /// its incarnation or explicitly be replaced with a higher one.
    ///
    /// Validation errors leave the history and incarnation ledger intact.
    pub fn commit(
        &mut self,
        tick: u64,
        entities: Vec<EntityPose>,
    ) -> Result<&Snapshot, AuthorityError> {
        let latest = self.latest();
        let expected = latest
            .tick()
            .checked_add(1)
            .filter(|&t| t <= MAX_TICK)
            .ok_or(AuthorityError::TickLimit)?;
        if tick != expected {
            return Err(AuthorityError::UnexpectedTick {
                expected,
                received: tick,
            });
        }
        let next = Snapshot::new(latest.world(), tick, entities)?;
        let mut new_ids = 0;
        for pose in next.entities() {
            if let Some(&known) = self.incarnations.get(&pose.id) {
                if pose.incarnation < known
                    || (pose.incarnation == known && latest.get(pose.id).is_none())
                {
                    return Err(AuthorityError::OldIncarnation(pose.id));
                }
            } else {
                new_ids += 1;
            }
        }
        if self.incarnations.len() + new_ids > MAX_LIFETIME_IDS {
            return Err(AuthorityError::IdentityBudget);
        }

        for p in next.entities() {
            self.incarnations.insert(p.id, p.incarnation);
        }
        if self.history.len() == self.history_limit {
            self.history.pop_front();
        }
        self.history.push_back(next);
        Ok(self.latest())
    }

    /// No peer state is kept here. Repeated calls are read-only and an ACK
    /// does not advance the simulation or keep an evicted frame alive.
    ///
    /// A matching current baseline needs no packet; a retained older one gets
    /// a direct (possibly coalesced) delta. All other cursors fall back to a
    /// full current snapshot. A client on another world must explicitly reset.
    pub fn packet_for(&self, applied: Option<Cursor>) -> Result<Option<Packet>, SyncError> {
        let latest = self.latest();
        let Some(cursor) = applied.filter(|c| c.world == latest.world()) else {
            return Ok(Some(Packet::Snapshot(latest.clone())));
        };
        if cursor.tick == latest.tick() {
            return Ok(None);
        }
        let base = cursor
            .tick
            .checked_sub(self.oldest_tick())
            .and_then(|offset| usize::try_from(offset).ok())
            .and_then(|slot| self.history.get(slot));
        match base {
            Some(baseline) => Delta::between(baseline, latest).map(|d| Some(Packet::Delta(d))),
            None => Ok(Some(Packet::Snapshot(latest.clone()))),
        }
    }
}
