use this_3d::anchor_transfer::{Balance, Port, Refusal, Scratch, Transfer, stage};

fn port(anchor: u32, channel: u16) -> Port {
    Port { anchor, channel }
}

fn base() -> [Balance; 3] {
    [80, 20, 0]
        .map(|amount| Balance {
            port: port(0, 0),
            amount,
            capacity: 100,
        })
        .into_iter()
        .enumerate()
        .map(|(i, b)| Balance {
            port: port(i as u32, 1),
            ..b
        })
        .collect::<Vec<_>>()
        .try_into()
        .unwrap()
}

fn movement(from: u32, to: u32, amount: u64) -> Transfer {
    Transfer {
        from: port(from, 1),
        to: port(to, 1),
        amount,
    }
}

#[test]
fn reversible_passive_edges_are_exact_and_order_independent() {
    let mut left = base();
    let mut right = base();
    let mut tmp = [Scratch::default(); 3];
    let edges = [movement(0, 1, 30), movement(1, 2, 20)];
    stage(5, 5, &mut left, &edges, &mut tmp).unwrap().commit();
    stage(5, 5, &mut right, &[edges[1], edges[0]], &mut tmp)
        .unwrap()
        .commit();
    assert_eq!(left, right);
    assert_eq!(left.map(|b| b.amount), [50, 30, 20]);
    stage(
        6,
        6,
        &mut left,
        &[movement(2, 1, 20), movement(1, 0, 30)],
        &mut tmp,
    )
    .unwrap()
    .commit();
    assert_eq!(left, base());
}

#[test]
fn downstream_cannot_spend_credit_from_this_tick_and_rejection_is_atomic() {
    let mut b = base();
    let mut tmp = [Scratch::default(); 3];
    assert!(matches!(
        stage(
            5,
            5,
            &mut b,
            &[movement(0, 1, 30), movement(1, 2, 21)],
            &mut tmp
        ),
        Err(Refusal::Insufficient)
    ));
    assert_eq!(b, base());
    let candidate = stage(5, 5, &mut b, &[movement(0, 1, 12)], &mut tmp).unwrap();
    assert_eq!(candidate.observed_tick(), 5);
    assert_eq!(candidate.projected(port(1, 1)), Some(32));
    drop(candidate); // rejected physics / no receipt
    assert_eq!(b, base());
}

#[test]
fn invalid_tick_link_port_capacity_and_large_sum_are_refused() {
    let mut b = base();
    let mut tmp = [Scratch::default(); 3];
    assert!(matches!(
        stage(5, 4, &mut b, &[], &mut tmp),
        Err(Refusal::Tick)
    ));
    assert!(matches!(
        stage(
            5,
            5,
            &mut b,
            &[Transfer {
                to: port(1, 2),
                ..movement(0, 1, 1)
            }],
            &mut tmp
        ),
        Err(Refusal::InvalidLink)
    ));
    assert!(matches!(
        stage(5, 5, &mut b, &[movement(0, 99, 1)], &mut tmp),
        Err(Refusal::UnknownPort)
    ));
    b[1].capacity = 21;
    assert!(matches!(
        stage(5, 5, &mut b, &[movement(0, 1, 2)], &mut tmp),
        Err(Refusal::Capacity)
    ));
    assert!(matches!(
        stage(
            5,
            5,
            &mut b,
            &[movement(0, 1, u64::MAX), movement(0, 1, u64::MAX)],
            &mut tmp
        ),
        Err(Refusal::Insufficient)
    ));
    assert_eq!(b.map(|x| x.amount), [80, 20, 0]);
}
