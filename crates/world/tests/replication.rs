use this_3d_world::replication::{
    AuthorityError, Cursor, MAX_HISTORY_FRAMES, MAX_LIFETIME_IDS, StateAuthority,
};
use this_3d_world::sync::{
    EntityId, EntityPose, MAX_ENTITIES, MAX_TICK, Packet, Receipt, Snapshot, StateClient, SyncError,
};

fn pose(id: &str, incarnation: u32, x: f64) -> EntityPose {
    EntityPose {
        id: EntityId::new(id).unwrap(),
        incarnation,
        position: [x, 0.0, 0.0],
        rotation: [0.0, 0.0, 0.0, 1.0],
    }
}

fn scene(tick: u64) -> Vec<EntityPose> {
    let mut poses = vec![pose("old", 0, tick as f64)];
    if tick == 0 {
        poses.push(pose("removed", 0, 80.0));
    }
    if tick < 2 {
        poses.push(pose("reused", 4, -90.0));
    } else if tick >= 3 {
        poses.push(pose("reused", 5, 90.0));
    }
    poses
}

#[test]
fn same_authority_serves_independent_baselines_under_delay_loss_and_reordering() {
    let mut authority = StateAuthority::new(Snapshot::new(54, 0, scene(0)).unwrap(), 4).unwrap();
    let mut fast = StateClient::new();
    let mut delayed = StateClient::new();
    let mut disconnected = StateClient::new();
    let initial = authority.packet_for(None).unwrap().unwrap();
    for client in [&mut fast, &mut delayed, &mut disconnected] {
        assert_eq!(client.receive(initial.clone()).unwrap(), Receipt::Applied);
    }
    let mut in_flight = Vec::new();
    for tick in 1..=8 {
        authority.commit(tick, scene(tick)).unwrap();
        let packet = authority.packet_for(fast.cursor()).unwrap().unwrap();
        assert_eq!(fast.receive(packet).unwrap(), Receipt::Applied);
        assert!(authority.packet_for(fast.cursor()).unwrap().is_none());
        assert_eq!(fast.snapshot().unwrap().entities(), scene(tick));
        match tick {
            // Fixed virtual network: lose tick 1, keep ticks 2 and 3 in flight,
            // then deliver 3 before 2 and duplicate it.
            2 | 3 => in_flight.push(authority.packet_for(delayed.cursor()).unwrap().unwrap()),
            4 => {
                let latest = in_flight.pop().unwrap();
                let Packet::Delta(ref d) = latest else {
                    panic!("baseline 0 was retained")
                };
                assert_eq!((d.base_tick(), d.tick()), (0, 3));
                assert_eq!(delayed.receive(latest.clone()).unwrap(), Receipt::Applied);
                assert_eq!(delayed.snapshot().unwrap().entities(), scene(3));
                assert_eq!(
                    delayed.sample(1.5).unwrap(),
                    vec![
                        pose("old", 0, 1.5),
                        pose("removed", 0, 80.0),
                        pose("reused", 4, -90.0)
                    ]
                );
                assert_eq!(
                    delayed.receive(in_flight.pop().unwrap()).unwrap(),
                    Receipt::Stale
                );
                assert_eq!(delayed.receive(latest).unwrap(), Receipt::Stale);
            }
            5 => {
                let catchup = authority.packet_for(delayed.cursor()).unwrap().unwrap();
                let Packet::Delta(ref d) = catchup else {
                    panic!("baseline 3 was retained")
                };
                assert_eq!((d.base_tick(), d.tick()), (3, 5));
                assert_eq!(delayed.receive(catchup).unwrap(), Receipt::Applied);
                assert_eq!(delayed.snapshot().unwrap().entities(), scene(5));
            }
            8 => {
                let recover = authority
                    .packet_for(disconnected.cursor())
                    .unwrap()
                    .unwrap();
                assert!(matches!(recover, Packet::Snapshot(_)));
                assert_eq!(disconnected.receive(recover).unwrap(), Receipt::Applied);
                assert_eq!(disconnected.snapshot(), fast.snapshot());
                assert_eq!(authority.oldest_tick(), 5);
            }
            _ => {}
        }
    }
}

#[test]
fn invalid_commits_are_atomic_even_after_eviction() {
    let id = EntityId::new("piece").unwrap();
    let initial = Snapshot::new(9, 0, vec![pose("piece", 4, 1.0)]).unwrap();
    let mut authority = StateAuthority::new(initial, 1).unwrap();
    authority.commit(1, vec![]).unwrap();
    assert_eq!(authority.oldest_tick(), 1);
    let cursor = Some(Cursor { world: 9, tick: 0 });
    let before = authority.packet_for(cursor).unwrap();
    for wrong in [0, 1, 3] {
        assert_eq!(
            authority.commit(wrong, vec![]),
            Err(AuthorityError::UnexpectedTick {
                expected: 2,
                received: wrong
            })
        );
        assert_eq!(authority.packet_for(cursor).unwrap(), before);
    }
    for incarnation in [3, 4] {
        assert_eq!(
            authority.commit(
                2,
                vec![pose("new", 1, 0.0), pose("piece", incarnation, 0.0)]
            ),
            Err(AuthorityError::OldIncarnation(id))
        );
        assert_eq!(authority.packet_for(cursor).unwrap(), before);
    }
    assert_eq!(
        authority.commit(2, vec![pose("piece", 5, 0.0), pose("piece", 6, 1.0)]),
        Err(AuthorityError::State(SyncError::DuplicateId))
    );
    assert_eq!(
        authority.commit(2, vec![pose("piece", 5, f64::NAN)]),
        Err(AuthorityError::State(SyncError::InvalidPose))
    );
    assert_eq!(authority.packet_for(cursor).unwrap(), before);
    assert_eq!(
        authority
            .commit(2, vec![pose("new", 0, 0.0), pose("piece", 5, 2.0)])
            .unwrap()
            .tick(),
        2
    );
    assert!(matches!(
        authority
            .packet_for(Some(Cursor {
                world: 9,
                tick: u64::MAX
            }))
            .unwrap(),
        Some(Packet::Snapshot(_))
    ));
    assert!(matches!(
        authority
            .packet_for(Some(Cursor { world: 10, tick: 2 }))
            .unwrap(),
        Some(Packet::Snapshot(_))
    ));
}

#[test]
fn limits_do_not_partially_advance() {
    let s = Snapshot::new(3, MAX_TICK, vec![]).unwrap();
    for n in [0, MAX_HISTORY_FRAMES + 1] {
        assert!(matches!(
            StateAuthority::new(s.clone(), n),
            Err(AuthorityError::HistoryLimit)
        ));
    }
    let mut at_end = StateAuthority::new(s, MAX_HISTORY_FRAMES).unwrap();
    assert_eq!(
        at_end.commit(MAX_TICK, vec![]),
        Err(AuthorityError::TickLimit)
    );
    assert_eq!(at_end.latest().tick(), MAX_TICK);

    let mut a = StateAuthority::new(Snapshot::new(3, 0, vec![]).unwrap(), 2).unwrap();
    for page in 0..MAX_LIFETIME_IDS / MAX_ENTITIES {
        let entries = (page * MAX_ENTITIES..(page + 1) * MAX_ENTITIES)
            .map(|i| pose(&format!("id-{i}"), 0, 0.0))
            .collect();
        a.commit(page as u64 + 1, entries).unwrap();
    }
    let tick = a.latest().tick();
    assert_eq!(
        a.commit(tick + 1, vec![pose("id-0", 1, 0.0), pose("other", 0, 0.0)]),
        Err(AuthorityError::IdentityBudget)
    );
    assert_eq!(a.latest().tick(), tick);
    assert_eq!(
        a.commit(tick + 1, vec![pose("id-0", 1, 0.0)])
            .unwrap()
            .tick(),
        tick + 1
    );
}

#[test]
fn same_tick_in_a_different_run_is_not_an_acknowledged_baseline() {
    let point = |x| vec![pose("piece", 0, x)];
    let a = StateAuthority::new(Snapshot::new(1, 21, point(-7.0)).unwrap(), 2).unwrap();
    let mut b = StateAuthority::new(Snapshot::new(2, 20, point(-1.0)).unwrap(), 2).unwrap();
    b.commit(21, point(5.0)).unwrap();

    let mut client = StateClient::new();
    client
        .receive(a.packet_for(None).unwrap().unwrap())
        .unwrap();
    assert_eq!(client.cursor(), Some(Cursor { world: 1, tick: 21 }));
    let before = client.snapshot().unwrap().clone();
    let fresh = b.packet_for(client.cursor()).unwrap().unwrap();
    assert!(matches!(fresh, Packet::Snapshot(_)));
    assert_eq!(client.receive(fresh.clone()).unwrap(), Receipt::OtherWorld);
    assert_eq!(client.snapshot(), Some(&before));

    client.reset();
    assert_eq!(client.receive(fresh).unwrap(), Receipt::Applied);
    assert_eq!(client.snapshot(), Some(b.latest()));
    assert_eq!(client.cursor(), Some(Cursor { world: 2, tick: 21 }));
    assert!(b.packet_for(client.cursor()).unwrap().is_none());

    let previous = Some(Cursor { world: 2, tick: 20 });
    let stale = b.packet_for(previous).unwrap().unwrap();
    assert!(matches!(stale, Packet::Delta(_)));
    assert_eq!(client.receive(stale).unwrap(), Receipt::Stale);
    assert_eq!(client.cursor(), Some(Cursor { world: 2, tick: 21 }));
}
