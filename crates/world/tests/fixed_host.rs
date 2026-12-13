#[path = "../examples/support/two_clients.rs"]
mod two_clients;

use this_3d_world::host::{FixedHost, HostGrantError, HostStepError};
use this_3d_world::input::{AdvanceError, InputAdmission as A};
use this_3d_world::replication::AuthorityError;
use this_3d_world::sync::{EntityId, EntityPose, Snapshot, SyncError};

#[test]
fn two_independent_clients_converge_and_receipts_replay_after_reconnect() {
    check_report(two_clients::run());
}

#[test]
fn two_loopback_connections_converge_and_replay_the_same_transcript() {
    check_report(two_clients::run_loopback());
}

fn check_report(report: two_clients::Evidence) {
    assert_eq!(report.frames, [[1, 0], [2, 1], [2, 2], [2, 2], [1, 3]]);
    assert_eq!(
        report.batches,
        [
            vec!["amber"],
            vec!["amber", "blue"],
            vec!["amber", "blue"],
            vec![],
            vec!["amber", "blue"],
        ]
    );
    assert_eq!(report.stale_poses, 1);
    assert_eq!(report.unbound_inputs, 1);
    assert_eq!(report.occupied_slots, 1);
    assert_eq!(report.reconnect_full_at, 3);
    assert!(report.converged);
    assert!(report.replay_exact);
    assert_eq!(report.shown_positions, [[0.1, 0.3], [0.1, 0.3]]);
}

#[test]
fn failed_stage_or_pose_publication_preserves_state_and_input_for_retry() {
    let body = EntityId::new("runner").unwrap();
    let poses = |x, incarnation| {
        vec![EntityPose {
            id: body,
            incarnation,
            position: [x, 0.0, 0.0],
            rotation: [0.0, 0.0, 0.0, 1.0],
        }]
    };
    let initial = Snapshot::new(0, 0, poses(0.0, 1)).unwrap();
    let mut host = FixedHost::new(0_i32, initial.clone(), 2, 3).unwrap();
    let missing = EntityId::new("unknown").unwrap();
    assert_eq!(
        host.grant(missing, 3),
        Err(HostGrantError::UnknownEntity(missing))
    );
    let lease = host.grant(body, 3).unwrap();
    assert_eq!(host.submit(lease, 1, 3), A::Queued);
    assert_eq!(host.submit(lease, 3, 900), A::Queued);

    assert_eq!(
        host.step(1, |_, _| Err("model rejects")),
        Err(AdvanceError::Host(HostStepError::Simulation(
            "model rejects"
        )))
    );
    assert_eq!(
        host.step(1, |_, _| Ok::<_, ()>((900, poses(f64::NAN, 1)))),
        Err(AdvanceError::Host(HostStepError::Publication(
            AuthorityError::State(SyncError::InvalidPose)
        )))
    );
    assert_eq!(host.model(), &0);
    assert_eq!(host.snapshot(), &initial);
    assert_eq!(host.submit(lease, 1, 99), A::Occupied);

    let r = host
        .step(1, |model, inputs| {
            let next = *model + inputs[0].payload;
            Ok::<_, ()>((next, poses(f64::from(next), 1)))
        })
        .unwrap();
    assert_eq!(r.inputs[0].payload, 3);
    assert_eq!(host.model(), &3);

    host.step(2, |model, _| Ok::<_, ()>((*model, poses(3.0, 2))))
        .unwrap();
    assert_eq!(host.submit(lease, 3, 99), A::InactiveLease);
    let next = host.grant(body, 3).unwrap();
    assert_eq!(next.incarnation(), 2);
    assert_eq!(host.submit(next, 3, 5), A::Queued);
    let r = host
        .step(3, |model, inputs| {
            let next = *model + inputs[0].payload;
            Ok::<_, ()>((next, poses(f64::from(next), 2)))
        })
        .unwrap();
    assert_eq!(r.inputs.len(), 1);
    assert_eq!(r.inputs[0].payload, 5);
    assert_eq!(host.model(), &8);
}
