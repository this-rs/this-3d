use std::f64::consts::FRAC_1_SQRT_2;
use this_3d_world::sync::*;

const W: u64 = 9;
const ONE: [f64; 4] = [0.0, 0.0, 0.0, 1.0];

fn id(value: &str) -> EntityId {
    EntityId::new(value).unwrap()
}
fn turned(name: &str, x: f64, rotation: [f64; 4]) -> EntityPose {
    EntityPose {
        id: id(name),
        incarnation: 0,
        position: [x, 2.0 * x, -x],
        rotation,
    }
}
fn p(name: &str, x: f64) -> EntityPose {
    turned(name, x, ONE)
}
fn born(name: &str, x: f64, incarnation: u32) -> EntityPose {
    EntityPose {
        incarnation,
        ..p(name, x)
    }
}
fn snap(tick: u64, entities: Vec<EntityPose>) -> Snapshot {
    Snapshot::new(W, tick, entities).unwrap()
}
fn between(a: &Snapshot, b: &Snapshot) -> Packet {
    Packet::Delta(Delta::between(a, b).unwrap())
}
fn full(s: &Snapshot) -> Packet {
    Packet::Snapshot(s.clone())
}
fn client(first: &Snapshot) -> StateClient {
    let mut c = StateClient::new();
    assert_eq!(c.receive(full(first)), Ok(Receipt::Applied));
    c
}
fn near(a: f64, b: f64) {
    assert!((a - b).abs() < 1e-10, "{a} vs {b}");
}
fn length(q: [f64; 4]) -> f64 {
    q.iter().map(|v| v * v).sum::<f64>().sqrt()
}

#[test]
fn ids_are_canonical() {
    for ok in ["a", "e-1", "world.actor-12", &"a".repeat(64)] {
        assert_eq!(id(ok).as_str(), ok);
    }
    for bad in [
        "",
        "A",
        "a b",
        "-a",
        "a-",
        "a..b",
        "a/b",
        "é",
        &"a".repeat(65),
    ] {
        assert_eq!(EntityId::new(bad), Err(SyncError::InvalidId), "{bad}");
    }
    assert!(id("a") < id("a-1") && id("a-1") < id("a.1") && id("a.1") < id("a0"));
}

#[test]
fn delta_reconciles_to_the_authoritative_snapshot() {
    let a = snap(5, vec![p("a", 0.0), p("b", 2.0)]);
    let b = snap(8, vec![p("c", 9.0), p("a", 4.0)]);
    let d = Delta::between(&a, &b).unwrap();
    assert_eq!(
        d.removed(),
        [Removal {
            id: id("b"),
            incarnation: 0
        }]
    );
    assert_eq!(d.upserts(), [p("a", 4.0), p("c", 9.0)]);
    assert_eq!(a.apply(&d).unwrap(), b);
    assert_eq!(a.entities(), [p("a", 0.0), p("b", 2.0)]);
    let mut c = client(&a);
    assert_eq!(c.receive(Packet::Delta(d)), Ok(Receipt::Applied));
    assert_eq!(c.snapshot(), Some(&b));
}

#[test]
fn order_is_canonical_and_unchanged_entities_are_not_resent() {
    let a = snap(1, vec![p("z", 1.0), p("a", 0.0)]);
    let b = snap(2, vec![p("a", 0.0), p("z", 1.0)]);
    assert_eq!(a.entities()[0].id, id("a"));
    let d = Delta::between(&a, &b).unwrap();
    assert!(d.upserts().is_empty() && d.removed().is_empty());
    assert_eq!(a.apply(&d).unwrap(), b);
}

#[test]
fn a_delta_cannot_initialise_a_client() {
    let mut c = StateClient::new();
    let packet = between(&snap(0, vec![]), &snap(1, vec![p("a", 0.0)]));
    assert_eq!(c.receive(packet), Ok(Receipt::SnapshotRequired));
    assert_eq!(c.snapshot(), None);
    assert_eq!(c.sample(0.0), Ok(vec![]));
}

#[test]
fn duplicate_and_stale_packets_leave_history_alone() {
    let a = snap(1, vec![p("a", 0.0)]);
    let b = snap(3, vec![p("a", 4.0)]);
    let mut c = client(&a);
    assert_eq!(c.receive(between(&a, &b)), Ok(Receipt::Applied));
    for packet in [full(&a), full(&b), between(&a, &b)] {
        assert_eq!(c.receive(packet), Ok(Receipt::Stale));
    }
    near(c.sample(2.0).unwrap()[0].position[0], 2.0);
    assert_eq!(c.snapshot(), Some(&b));
}

#[test]
fn loss_and_reordering_are_refused_until_a_snapshot_arrives() {
    let a = snap(1, vec![p("a", 0.0)]);
    let b = snap(2, vec![p("a", 2.0)]);
    let c_ = snap(3, vec![p("a", 4.0)]);
    let mut c = client(&a);
    assert_eq!(c.receive(between(&b, &c_)), Ok(Receipt::BaseMismatch));
    assert_eq!(c.snapshot(), Some(&a));
    assert_eq!(c.receive(full(&c_)), Ok(Receipt::Applied));
    assert_eq!(c.receive(between(&a, &b)), Ok(Receipt::Stale));
    assert_eq!(c.snapshot(), Some(&c_));
    assert_eq!(
        a.apply(&Delta::between(&b, &c_).unwrap()),
        Err(SyncError::BaselineMismatch)
    );
}

#[test]
fn another_world_run_needs_an_explicit_reset() {
    let a = snap(100, vec![p("a", 0.0)]);
    let restarted = Snapshot::new(W + 1, 0, vec![p("a", 5.0)]).unwrap();
    let mut c = client(&a);
    assert_eq!(c.receive(full(&restarted)), Ok(Receipt::OtherWorld));
    assert_eq!(c.snapshot(), Some(&a));
    assert!(Delta::between(&a, &restarted).is_err());
    c.reset();
    assert_eq!(c.receive(full(&restarted)), Ok(Receipt::Applied));
}

#[test]
fn malformed_packets_cannot_be_built() {
    use SyncError::*;
    let nan = turned("a", f64::NAN, ONE);
    let far = p("a", 1e12);
    let zero = turned("a", 0.0, [0.0; 4]);
    let long = turned("a", 0.0, [0.0, 0.0, 0.0, 1.001]);
    for bad in [nan, far, zero, long] {
        assert_eq!(
            Snapshot::new(W, 1, vec![p("b", 0.0), bad]),
            Err(InvalidPose)
        );
        assert_eq!(Delta::new(W, 0, 1, vec![bad], vec![]), Err(InvalidPose));
    }
    let twice = vec![p("a", 1.0), p("a", 2.0)];
    assert_eq!(Snapshot::new(W, 1, twice), Err(DuplicateId));
    let gone = Removal {
        id: id("a"),
        incarnation: 0,
    };
    let both = Delta::new(W, 0, 1, vec![p("a", 0.0)], vec![gone]);
    assert_eq!(both, Err(DuplicateId));
    assert_eq!(
        Delta::new(W, 0, 1, vec![], vec![gone, gone]),
        Err(DuplicateId)
    );
    assert_eq!(Delta::new(W, 1, 1, vec![], vec![]), Err(InvalidTick));
    assert_eq!(Snapshot::new(W, MAX_TICK + 1, vec![]), Err(InvalidTick));
    let many: Vec<_> = (0..=MAX_ENTITIES)
        .map(|i| p(&format!("e-{i}"), 0.0))
        .collect();
    assert_eq!(Snapshot::new(W, 0, many), Err(Budget));
}

#[test]
fn a_delta_that_fails_midway_commits_nothing() {
    let a = snap(1, vec![born("a", 0.0, 3), p("b", 0.0)]);
    let mut c = client(&a);
    let removal = |name, incarnation| Removal {
        id: id(name),
        incarnation,
    };
    let cases = [
        (
            vec![p("new", 1.0)],
            vec![removal("b", 0), removal("missing", 0)],
            SyncError::UnknownRemoval,
        ),
        (
            vec![p("b", 9.0)],
            vec![removal("a", 2)],
            SyncError::UnknownRemoval,
        ),
        (
            vec![p("b", 9.0), born("a", 1.0, 2)],
            vec![],
            SyncError::OldIncarnation,
        ),
    ];
    for (upserts, removed, error) in cases {
        let d = Delta::new(W, 1, 2, upserts, removed).unwrap();
        assert_eq!(c.receive(Packet::Delta(d)), Err(error));
        assert_eq!(c.snapshot(), Some(&a));
        near(c.sample(1.0).unwrap()[1].position[0], 0.0);
    }
    let full_world: Vec<_> = (0..MAX_ENTITIES)
        .map(|i| p(&format!("e-{i}"), 0.0))
        .collect();
    let before = snap(0, full_world);
    let extra = Delta::new(W, 0, 1, vec![p("extra", 0.0)], vec![]).unwrap();
    assert_eq!(before.apply(&extra), Err(SyncError::Budget));
}

#[test]
fn positions_and_quaternions_interpolate_by_stable_id() {
    let mut c = client(&snap(10, vec![p("b", 3.0), p("a", 0.0)]));
    let half = turned("a", 8.0, [0.0, 1.0, 0.0, 0.0]);
    c.receive(full(&snap(14, vec![half, p("b", 7.0)]))).unwrap();
    let s = c.sample(12.0).unwrap();
    assert_eq!(s[0].id, id("a"));
    assert_eq!(s[0].position, [4.0, 8.0, -4.0]);
    near(s[0].rotation[1], FRAC_1_SQRT_2);
    near(s[0].rotation[3], FRAC_1_SQRT_2);
    near(s[1].position[0], 5.0);
    // A quarter of the way along a half turn is 45 degrees, not a lerp.
    let q = c.sample(11.0).unwrap()[0].rotation;
    near(q[1], (std::f64::consts::PI / 8.0).sin());
    near(q[3], (std::f64::consts::PI / 8.0).cos());
}

#[test]
fn quaternions_take_the_short_arc() {
    for target in [[0.0, 0.0, 0.0, -1.0], [0.0, 1e-8, 0.0, 1.0]] {
        let mut c = client(&snap(0, vec![p("a", 0.0)]));
        c.receive(full(&snap(2, vec![turned("a", 2.0, target)])))
            .unwrap();
        let q = c.sample(1.0).unwrap()[0].rotation;
        near(length(q), 1.0);
        assert!(q[3].abs() > 0.999999);
    }
    let yaw = |degrees: f64| {
        let h = degrees.to_radians() / 2.0;
        [0.0, h.sin(), 0.0, h.cos()]
    };
    let mut c = client(&snap(0, vec![turned("a", 0.0, yaw(179.0))]));
    c.receive(full(&snap(2, vec![turned("a", 0.0, yaw(-179.0))])))
        .unwrap();
    let q = c.sample(1.0).unwrap()[0].rotation;
    near(q[1].abs(), 1.0);
    near(q[3], 0.0);
}

#[test]
fn births_removals_and_reused_ids_have_no_ghost_path() {
    let a = snap(0, vec![p("old", 1.0), p("stable", 2.0)]);
    let b = snap(2, vec![p("new", 8.0), p("stable", 4.0)]);
    let mut c = client(&a);
    c.receive(between(&a, &b)).unwrap();
    let ids = |at| -> Vec<EntityId> { c.sample(at).unwrap().iter().map(|p| p.id).collect() };
    assert_eq!(ids(1.0), [id("old"), id("stable")]);
    assert_eq!(ids(2.0), [id("new"), id("stable")]);
    // Same ID, new object: hold the old pose until the newer tick.
    let d = snap(4, vec![born("new", 100.0, 1), p("stable", 6.0)]);
    c.receive(between(&b, &d)).unwrap();
    near(c.sample(3.0).unwrap()[0].position[0], 8.0);
    near(c.sample(3.0).unwrap()[1].position[0], 5.0);
    near(c.sample(4.0).unwrap()[0].position[0], 100.0);
}

#[test]
fn render_time_clamps_and_follows_the_fixed_step_clock() {
    let a = snap(4, vec![p("a", 2.0)]);
    let b = snap(8, vec![p("a", 4.0)]);
    let mut c = client(&a);
    c.receive(full(&b)).unwrap();
    assert_eq!(c.sample(-100.0).unwrap(), a.entities());
    assert_eq!(c.sample(100.0).unwrap(), b.entities());
    assert_eq!(c.sample(f64::NAN), Err(SyncError::InvalidTick));
    let frame = this_3d::fixed_frame(0.0, this_3d::MOTION_STEP * 1.5);
    let at = render_tick(5, frame);
    near(at, 5.5);
    near(c.sample(at).unwrap()[0].position[0], 2.75);
}

#[test]
fn clients_converge_after_loss_duplication_and_snapshot_recovery() {
    let mut state = snap(0, vec![p("a", 0.0)]);
    let mut clients = [client(&state), client(&state)];
    for n in 1..=60u64 {
        let x = n as f64;
        let mut entities = vec![p("a", x)];
        if n % 3 != 0 {
            entities.push(p("b", 2.0 * x));
        }
        let next = snap(n, entities);
        let delta = between(&state, &next);
        clients[0].receive(delta.clone()).unwrap();
        clients[0].receive(delta.clone()).unwrap();
        if n % 4 != 1 {
            clients[1].receive(delta).unwrap();
        }
        if n % 4 == 0 {
            clients[1].receive(full(&next)).unwrap();
            assert_eq!(clients[0].snapshot(), clients[1].snapshot());
        }
        state = next;
    }
    assert_eq!(clients[0].snapshot(), Some(&state));
    assert_eq!(clients[1].snapshot(), Some(&state));
}
