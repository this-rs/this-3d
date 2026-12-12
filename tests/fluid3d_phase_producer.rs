#[path = "support/phase_ledger.rs"]
mod phase_ledger;
#[path = "support/phase_producer.rs"]
mod phase_producer;
#[path = "support/producer_storage.rs"]
mod producer_storage;
use phase_ledger as cert;
use phase_producer::*;
use producer_storage::Owned;
#[test]
fn private_staged_producer_and_twenty_workspace_rejections() {
    let speeds = [vec![0.; 12], vec![0.; 12], vec![0.; 12]];
    let inputs = cert::Inputs {
        dims: [2; 3],
        periodic: [false; 3],
        speed: [&speeds[0], &speeds[1], &speeds[2]],
        dt: 1.,
        h: 1.,
        max_cfl: 1.,
        theta: None,
        ceilings: [1.; 6],
    };
    let original = [-0., 0.1, 0.2, 0.3, 0.5, 0.7, 1., 1.];
    for short in 0..=20 {
        let mut c = original;
        let mut report = [-17.; 6];
        let mut owned = Owned::new(8);
        owned.truncate(short);
        let mut stats = Stats::default();
        let result = produce(
            inputs,
            &mut c,
            &mut report,
            1e-8,
            owned.workspace(),
            Caps::default(),
            &mut stats,
        );
        if short == 0 {
            assert_eq!(result, Ok(()));
            assert_eq!(report, [0.; 6]);
            assert_eq!(stats.certificate_calls, 1);
        } else {
            assert_eq!(result, Err(Error::Workspace));
            assert_eq!(report, [-17.; 6]);
        }
        assert_eq!(c.map(f64::to_bits), original.map(f64::to_bits));
    }
    let mut c = original;
    let mut report = [-17.; 6];
    let mut owned = Owned::new(8);
    let mut stats = Stats::default();
    let bad = cert::Inputs {
        dims: [usize::MAX, 2, 2],
        ..inputs
    };
    assert_eq!(
        produce(
            bad,
            &mut c,
            &mut report,
            1e-8,
            owned.workspace(),
            Caps::default(),
            &mut stats
        ),
        Err(Error::Shape)
    );
    assert_eq!(c.map(f64::to_bits), original.map(f64::to_bits));
}
#[test]
fn all_late_faults_are_transactional() {
    let speeds = [vec![0.; 12], vec![0.; 12], vec![0.; 12]];
    let inputs = cert::Inputs {
        dims: [2; 3],
        periodic: [false; 3],
        speed: [&speeds[0], &speeds[1], &speeds[2]],
        dt: 1.,
        h: 1.,
        max_cfl: 1.,
        theta: None,
        ceilings: [1.; 6],
    };
    for fault in [
        Fault::Index,
        Fault::Overflow,
        Fault::Primal,
        Fault::Residual,
        Fault::Reconstruction,
        Fault::Late,
    ] {
        let mut c = [0.5; 8];
        let mut report = [-17.; 6];
        let mut owned = Owned::new(8);
        let mut stats = Stats::default();
        assert!(
            produce(
                inputs,
                &mut c,
                &mut report,
                1e-8,
                owned.workspace(),
                Caps {
                    fault,
                    ..Caps::default()
                },
                &mut stats
            )
            .is_err()
        );
        assert_eq!(c, [0.5; 8]);
        assert_eq!(report, [-17.; 6]);
        if matches!(fault, Fault::Late | Fault::Reconstruction) {
            assert_eq!(stats.certificate_calls, 1);
        }
    }
}

#[test]
fn shapes_and_all_no_transport_inputs_are_checked() {
    let speeds = [vec![0.; 12], vec![0.; 12], vec![0.; 12]];
    let base = cert::Inputs {
        dims: [2; 3],
        periodic: [false; 3],
        speed: [&speeds[0], &speeds[1], &speeds[2]],
        dt: 0.,
        h: 1.,
        max_cfl: 1.,
        theta: None,
        ceilings: [1.; 6],
    };
    let theta = [0.; 24];
    for input in [
        cert::Inputs {
            dims: [1, 2, 4],
            ..base
        },
        cert::Inputs {
            dims: [16, 16, 16],
            ..base
        },
        cert::Inputs {
            speed: [&speeds[0][..11], &speeds[1], &speeds[2]],
            ..base
        },
        cert::Inputs { h: 0., ..base },
        cert::Inputs { dt: -1., ..base },
        cert::Inputs {
            dt: f64::NAN,
            ..base
        },
        cert::Inputs {
            max_cfl: 0.,
            ..base
        },
        cert::Inputs {
            max_cfl: 1.1,
            ..base
        },
        cert::Inputs {
            ceilings: [f64::NAN; 6],
            ..base
        },
        cert::Inputs {
            theta: Some(&theta),
            ..base
        },
    ] {
        let mut c = [-0.; 8];
        let mut report = [-17.; 6];
        let mut owned = Owned::new(8);
        let mut stats = Stats::default();
        assert!(
            produce(
                input,
                &mut c,
                &mut report,
                1e-8,
                owned.workspace(),
                Caps::default(),
                &mut stats
            )
            .is_err()
        );
        assert_eq!(c.map(f64::to_bits), [-0_f64; 8].map(f64::to_bits));
        assert_eq!(report, [-17.; 6]);
    }
}
