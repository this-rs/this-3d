//! Compose host-only inputs, staged simulation, and authoritative pose publication.

use crate::input::{
    AdvanceError, GrantError, InputAdmission, InputLease, InputQueue, QueueError, ScheduledInput,
    TickReceipt,
};
use crate::replication::{AuthorityError, Cursor, StateAuthority};
use crate::sync::{EntityId, EntityPose, Packet, Snapshot, SyncError};
use alloc::collections::BTreeMap;
use alloc::vec::Vec;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum HostSetupError {
    Queue(QueueError),
    Authority(AuthorityError),
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum HostGrantError {
    UnknownEntity(EntityId),
    Queue(GrantError),
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum HostStepError<E> {
    Simulation(E),
    Publication(AuthorityError),
}

/// An in-process composition boundary, not a simulator, wire protocol or
/// network service. The host owns the model and chooses the simulation step.
/// The caller provides one run identity and a matching state/frame pair.
#[derive(Debug)]
pub struct FixedHost<S, T> {
    model: S,
    inputs: InputQueue<T>,
    poses: StateAuthority,
    leases: BTreeMap<EntityId, InputLease>,
}

impl<S, T> FixedHost<S, T> {
    pub fn new(
        model: S,
        initial: Snapshot,
        history_frames: usize,
        input_lead: u64,
    ) -> Result<Self, HostSetupError> {
        let inputs = InputQueue::new(initial.world(), initial.tick(), input_lead)
            .map_err(HostSetupError::Queue)?;
        let poses =
            StateAuthority::new(initial, history_frames).map_err(HostSetupError::Authority)?;
        Ok(Self {
            model,
            inputs,
            poses,
            leases: BTreeMap::new(),
        })
    }

    pub fn model(&self) -> &S {
        &self.model
    }

    pub fn snapshot(&self) -> &Snapshot {
        self.poses.latest()
    }

    /// The caller decides which sender is allowed to control this entity.
    /// The binding takes its incarnation from the committed authority state,
    /// not from any caller or peer claim.
    pub fn grant(&mut self, id: EntityId, through: u64) -> Result<InputLease, HostGrantError> {
        let incarnation = self
            .snapshot()
            .get(id)
            .ok_or(HostGrantError::UnknownEntity(id))?
            .incarnation;
        let lease = self
            .inputs
            .grant(id, incarnation, through)
            .map_err(HostGrantError::Queue)?;
        self.leases.insert(id, lease);
        Ok(lease)
    }

    pub fn revoke(&mut self, lease: InputLease) -> bool {
        if self.inputs.revoke(lease) {
            self.leases.remove(&lease.entity());
            true
        } else {
            false
        }
    }

    pub fn submit(&mut self, lease: InputLease, target: u64, payload: T) -> InputAdmission {
        self.inputs.submit(lease, target, payload)
    }

    pub fn packet_for(&self, cursor: Option<Cursor>) -> Result<Option<Packet>, SyncError> {
        self.poses.packet_for(cursor)
    }

    /// Stage the next model and complete pose set from the committed model and
    /// accepted input batch. A staging or pose error commits neither model,
    /// inputs, frame nor leases. The staging callback must be side-effect-free,
    /// including any interior state or external effects; the host cannot
    /// undo caller-side writes.
    ///
    /// Removal or a changed incarnation in the next committed snapshot
    /// revokes that entity's old lease and purges its queued future inputs.
    pub fn step<E>(
        &mut self,
        tick: u64,
        stage: impl FnOnce(&S, &[&ScheduledInput<T>]) -> Result<(S, Vec<EntityPose>), E>,
    ) -> Result<TickReceipt<T>, AdvanceError<HostStepError<E>>> {
        let mut staged = None;
        let Self {
            model,
            inputs,
            poses,
            leases,
        } = self;
        let receipt = inputs.advance(tick, |batch| {
            let (next, frame) = stage(model, batch).map_err(HostStepError::Simulation)?;
            poses
                .commit(tick, frame)
                .map_err(HostStepError::Publication)?;
            staged = Some(next);
            Ok(())
        })?;
        *model = staged.expect("stage ran before accepting the input tick");
        leases.retain(|id, lease| {
            let current = poses.latest().get(*id);
            let live = current.is_some_and(|pose| pose.incarnation == lease.incarnation());
            if !live || lease.through() <= tick {
                inputs.revoke(*lease);
                false
            } else {
                true
            }
        });
        Ok(receipt)
    }
}
