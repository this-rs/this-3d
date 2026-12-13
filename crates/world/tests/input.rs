use this_3d_world::input::{
    AdvanceError, GrantError, InputAdmission as A, InputQueue, MAX_LEAD_TICKS, MAX_LEASES,
    QueueError,
};
use this_3d_world::replication::StateAuthority;
use this_3d_world::sync::{EntityId, EntityPose, MAX_TICK, Receipt, Snapshot, StateClient};

fn id(value: &str) -> EntityId {
    EntityId::new(value).unwrap()
}

fn poses(x: [i32; 2]) -> Vec<EntityPose> {
    ["alpha", "beta"]
        .into_iter()
        .zip(x)
        .map(|(name, x)| EntityPose {
            id: id(name),
            incarnation: 4,
            position: [f64::from(x), 0.0, 0.0],
            rotation: [0.0, 0.0, 0.0, 1.0],
        })
        .collect()
}

#[test]
fn delayed_inputs_reorder_into_fixed_ticks_and_replay_through_pose_authority() {
    // Beta's tick-2 payload arrives first. Alpha's tick-1 payload is lost.
    // Tick-2 alpha is the only input delayed, but arrives before that tick.
    // The divergent duplicate cannot replace the original accepted beta input.
    for reverse in [false, true] {
        let mut queue = InputQueue::new(1, 0, 3).unwrap();
        let a = queue.grant(id("alpha"), 4, 4).unwrap();
        let b = queue.grant(id("beta"), 4, 4).unwrap();
        let frames = [[0, 0], [0, 2], [3, 5], [3, 5], [3, 6]];
        let mut host = [0, 0];
        let mut authority =
            StateAuthority::new(Snapshot::new(1, 0, poses(host)).unwrap(), 3).unwrap();
        let mut client = StateClient::new();
        client
            .receive(authority.packet_for(None).unwrap().unwrap())
            .unwrap();
        let mut journal = Vec::new();

        if reverse {
            assert_eq!(queue.submit(a, 2, 3), A::Queued);
        }
        assert_eq!(queue.submit(b, 2, 3), A::Queued);
        assert_eq!(queue.submit(b, 2, 90), A::Occupied);
        assert_eq!(queue.submit(b, 1, 2), A::Queued);
        assert_eq!(queue.submit(a, 4, 99), A::TooFarAhead);

        for tick in 1..=4 {
            if tick == 2 {
                assert_eq!(queue.submit(a, 1, 91), A::Stale);
                assert_eq!(
                    queue.submit(a, 2, 3),
                    if reverse { A::Occupied } else { A::Queued }
                );
                assert_eq!(
                    queue.advance(2, |batch| {
                        assert_eq!(batch[0].lease, a);
                        assert_eq!(batch[1].lease, b);
                        Err("fixture refusal")
                    }),
                    Err(AdvanceError::Host("fixture refusal"))
                );
                assert_eq!(queue.tick(), 1);
            }
            if tick == 4 {
                assert_eq!(queue.submit(b, 4, 1), A::Queued);
            }
            let receipt = queue
                .advance(tick, |batch| {
                    for input in batch {
                        let i = usize::from(input.lease.entity() == id("beta"));
                        host[i] += input.payload;
                    }
                    Ok::<_, ()>(())
                })
                .unwrap();
            assert_eq!(receipt.tick, tick);
            assert_eq!(host, frames[tick as usize]);
            authority.commit(tick, poses(host)).unwrap();
            // The client deliberately skips pose updates at ticks 1 and 3.
            if tick % 2 == 0 {
                let packet = authority.packet_for(client.cursor()).unwrap().unwrap();
                assert_eq!(client.receive(packet).unwrap(), Receipt::Applied);
                assert_eq!(
                    client.snapshot().unwrap().entities(),
                    poses(frames[tick as usize])
                );
            }
            journal.push(
                receipt
                    .inputs
                    .into_iter()
                    .map(|input| (input.lease.entity(), input.payload))
                    .collect::<Vec<_>>(),
            );
        }
        assert_eq!(
            journal,
            vec![
                vec![(id("beta"), 2)],
                vec![(id("alpha"), 3), (id("beta"), 3)],
                vec![],
                vec![(id("beta"), 1)],
            ]
        );
        let mut replay = [0, 0];
        for (i, accepted) in journal.iter().enumerate() {
            for &(id, payload) in accepted {
                let body = usize::from(id.as_str() == "beta");
                replay[body] += payload;
            }
            assert_eq!(replay, frames[i + 1]);
        }
    }
}

#[test]
fn replacement_and_expiry_discard_pending_without_affecting_other_entities() {
    let mut q = InputQueue::new(9, 20, 6).unwrap();
    let x = id("same-id");
    let other = q.grant(id("other"), 0, 25).unwrap();
    let old = q.grant(x, 6, 25).unwrap();
    assert_eq!(q.submit(old, 23, 8), A::Queued);
    assert_eq!(q.submit(other, 23, 9), A::Queued);
    assert_eq!(q.grant(x, 7, 20), Err(GrantError::InvalidExpiry));
    assert_eq!(q.submit(old, 23, 8), A::Occupied);
    let next = q.grant(x, 7, 22).unwrap();
    let foreign = InputQueue::<i32>::new(10, 20, 6)
        .unwrap()
        .grant(x, 7, 22)
        .unwrap();
    assert!(!q.revoke(old));
    assert_eq!(q.submit(foreign, 22, 111), A::OtherWorld);
    assert_eq!(q.submit(old, 22, 111), A::InactiveLease);
    assert_eq!(q.submit(next, 23, 111), A::BeyondLease);
    assert_eq!(q.submit(next, 22, 4), A::Queued);
    let step = |_: &[&this_3d_world::input::ScheduledInput<i32>]| Ok::<_, ()>(());
    assert_eq!(
        q.advance(23, step),
        Err(AdvanceError::WrongTick {
            expected: 21,
            supplied: 23
        })
    );
    assert!(q.advance(21, step).unwrap().inputs.is_empty());
    assert_eq!(q.advance(22, step).unwrap().inputs[0].payload, 4);
    assert_eq!(q.submit(next, 23, 4), A::InactiveLease);
    let r = q.advance(23, step).unwrap();
    assert_eq!(r.inputs.len(), 1);
    assert_eq!((r.inputs[0].lease, r.inputs[0].payload), (other, 9));
    assert_eq!(q.submit(other, 24, 5), A::Queued);
    assert!(q.revoke(other));
    assert!(q.advance(24, step).unwrap().inputs.is_empty());
}

#[test]
fn hard_limits_hold_and_tick_exhaustion_invokes_no_host_step() {
    for lead in [0, MAX_LEAD_TICKS + 1] {
        assert!(matches!(
            InputQueue::<i32>::new(0, 0, lead),
            Err(QueueError::LeadOutOfRange)
        ));
    }
    assert!(matches!(
        InputQueue::<i32>::new(0, MAX_TICK + 1, 1),
        Err(QueueError::TickOutOfRange)
    ));
    let mut q = InputQueue::new(2, MAX_TICK - 2, 2).unwrap();
    for i in 0..MAX_LEASES {
        let lease = q.grant(id(&format!("entity-{i}")), 1, MAX_TICK).unwrap();
        assert_eq!(q.submit(lease, MAX_TICK + 1, 1), A::InvalidTick);
        for at in [MAX_TICK - 1, MAX_TICK] {
            assert_eq!(q.submit(lease, at, i), A::Queued);
        }
    }
    assert_eq!(
        q.grant(id("overflow"), 1, MAX_TICK),
        Err(GrantError::LeaseLimit)
    );
    for at in [MAX_TICK - 1, MAX_TICK] {
        let r = q.advance(at, |_| Ok::<_, ()>(())).unwrap();
        assert_eq!(r.inputs.len(), MAX_LEASES);
    }
    assert_eq!(
        q.advance(MAX_TICK, |_| -> Result<(), ()> {
            panic!("already exhausted")
        }),
        Err(AdvanceError::TickLimit)
    );
}
