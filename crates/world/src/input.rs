//! A host-owned, fixed-tick admission queue for typed gameplay inputs.
//!
//! No transport or identity verification. The host resolves a sender to its
//! granted lease and validates the payload before submitting it.

use crate::sync::{EntityId, MAX_TICK};
use alloc::collections::BTreeMap;
use alloc::vec::Vec;

/// Maximum simultaneously controlled entities in a single run.
pub const MAX_LEASES: usize = 128;
/// Maximum ticks ahead of the last committed fixed step.
pub const MAX_LEAD_TICKS: u64 = 32;

/// A host-assigned binding, not a credential. Clients must not supply a
/// claimed lease in place of the host's own sender-to-lease lookup.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct InputLease {
    world: u64,
    entity: EntityId,
    incarnation: u32,
    generation: u64,
    through: u64,
}

impl InputLease {
    pub fn world(&self) -> u64 {
        self.world
    }

    pub fn entity(&self) -> EntityId {
        self.entity
    }

    pub fn incarnation(&self) -> u32 {
        self.incarnation
    }

    /// The inclusive last target tick for this lease.
    pub fn through(&self) -> u64 {
        self.through
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum QueueError {
    TickOutOfRange,
    LeadOutOfRange,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum GrantError {
    /// The lease would not cover a future tick, or would exceed MAX_TICK.
    InvalidExpiry,
    LeaseLimit,
    GenerationExhausted,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum InputAdmission {
    Queued,
    OtherWorld,
    /// The host has revoked/replaced the lease, or it has expired.
    InactiveLease,
    InvalidTick,
    Stale,
    TooFarAhead,
    BeyondLease,
    /// A replay or a distinct second payload for this slot; first input wins.
    Occupied,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ScheduledInput<T> {
    pub lease: InputLease,
    pub payload: T,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct TickReceipt<T> {
    pub world: u64,
    pub tick: u64,
    /// Only accepted inputs, sorted by entity ID. Missing input is not repeated.
    pub inputs: Vec<ScheduledInput<T>>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum AdvanceError<E> {
    TickLimit,
    WrongTick { expected: u64, supplied: u64 },
    Host(E),
}

/// One authoritative run. The caller chooses a fresh world ID when starting
/// another run and owns its fixed-step clock and payload/lease policy.
///
/// One active lease per entity and one pending input per entity/tick.
/// At most MAX_LEASES * MAX_LEAD_TICKS pending inputs. This bounds entries,
/// not the memory footprint of caller-owned typed payloads.
#[derive(Debug)]
pub struct InputQueue<T> {
    world: u64,
    tick: u64,
    lead: u64,
    generation: u64,
    leases: BTreeMap<EntityId, InputLease>,
    pending: BTreeMap<u64, BTreeMap<EntityId, ScheduledInput<T>>>,
}

impl<T> InputQueue<T> {
    pub fn new(world: u64, last_tick: u64, lead: u64) -> Result<Self, QueueError> {
        if last_tick > MAX_TICK {
            return Err(QueueError::TickOutOfRange);
        }
        if !(1..=MAX_LEAD_TICKS).contains(&lead) {
            return Err(QueueError::LeadOutOfRange);
        }
        Ok(Self {
            world,
            tick: last_tick,
            lead,
            generation: 0,
            leases: BTreeMap::new(),
            pending: BTreeMap::new(),
        })
    }

    pub fn tick(&self) -> u64 {
        self.tick
    }

    /// The host must supply a live, authoritative identity and incarnation.
    /// Always replaces any previous lease for this ID and discards its pending
    /// inputs, even when regranting the same incarnation.
    pub fn grant(
        &mut self,
        entity: EntityId,
        incarnation: u32,
        through: u64,
    ) -> Result<InputLease, GrantError> {
        if through <= self.tick || through > MAX_TICK {
            return Err(GrantError::InvalidExpiry);
        }
        if self.leases.len() == MAX_LEASES && !self.leases.contains_key(&entity) {
            return Err(GrantError::LeaseLimit);
        }
        let generation = self
            .generation
            .checked_add(1)
            .ok_or(GrantError::GenerationExhausted)?;
        let lease = InputLease {
            world: self.world,
            entity,
            incarnation,
            generation,
            through,
        };
        if self.leases.insert(entity, lease).is_some() {
            self.discard_pending(entity);
        }
        self.generation = generation;
        Ok(lease)
    }

    /// Revokes only the matching active lease, not its replacement.
    pub fn revoke(&mut self, lease: InputLease) -> bool {
        if self.leases.get(&lease.entity) != Some(&lease) {
            return false;
        }
        self.leases.remove(&lease.entity);
        self.discard_pending(lease.entity);
        true
    }

    fn discard_pending(&mut self, entity: EntityId) {
        self.pending.retain(|_, inputs| {
            inputs.remove(&entity);
            !inputs.is_empty()
        });
    }

    /// First arrival accepted for the slot wins. Transport delivery order can
    /// change which conflicting payload wins; record the actual tick receipts
    /// to replay rather than re-arbitrating the packets.
    pub fn submit(&mut self, lease: InputLease, target: u64, payload: T) -> InputAdmission {
        if lease.world != self.world {
            return InputAdmission::OtherWorld;
        }
        if self.leases.get(&lease.entity) != Some(&lease) {
            return InputAdmission::InactiveLease;
        }
        if target > MAX_TICK {
            return InputAdmission::InvalidTick;
        }
        if target <= self.tick {
            return InputAdmission::Stale;
        }
        if target - self.tick > self.lead {
            return InputAdmission::TooFarAhead;
        }
        if target > lease.through {
            return InputAdmission::BeyondLease;
        }
        let entry = self.pending.entry(target).or_default().entry(lease.entity);
        match entry {
            alloc::collections::btree_map::Entry::Occupied(_) => InputAdmission::Occupied,
            alloc::collections::btree_map::Entry::Vacant(slot) => {
                slot.insert(ScheduledInput { lease, payload });
                InputAdmission::Queued
            }
        }
    }

    /// Offer exactly the next tick to the host. A refusal preserves the queue,
    /// tick and leases; the host step must preserve its own world on error.
    /// Only an accepted host step returns a receipt and consumes its inputs.
    pub fn advance<E>(
        &mut self,
        tick: u64,
        step: impl FnOnce(&[&ScheduledInput<T>]) -> Result<(), E>,
    ) -> Result<TickReceipt<T>, AdvanceError<E>> {
        if self.tick == MAX_TICK {
            return Err(AdvanceError::TickLimit);
        }
        let expected = self.tick + 1;
        if tick != expected {
            return Err(AdvanceError::WrongTick {
                expected,
                supplied: tick,
            });
        }
        let batch: Vec<_> = self
            .pending
            .get(&tick)
            .into_iter()
            .flat_map(BTreeMap::values)
            .collect();
        step(&batch).map_err(AdvanceError::Host)?;
        self.tick = tick;
        self.leases.retain(|_, lease| lease.through > tick);
        let inputs = self
            .pending
            .remove(&tick)
            .map(|by_entity| by_entity.into_values().collect())
            .unwrap_or_default();
        Ok(TickReceipt {
            world: self.world,
            tick,
            inputs,
        })
    }
}
