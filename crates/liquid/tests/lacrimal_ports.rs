//! A test-only contract for synthetic tear-volume routing, not anatomical geometry.
//! The real film owns its liquid; this fixture only routes measured/requested exchanges.
//! No clinical rates, moving cheek, pressure-driven duct flow or biological claim.
use this_3d_liquid::film::{Film, Receipt, Spec};

// SI volume tolerance, chosen before native execution: the initial film holds
// 4e-8 m³, the smallest nonzero imposed input is 1e-12 m³ per tick.
// At 1e-16 m³ the tolerance is 2.5e-9 of the initial volume and <=1e-4 of
// the smallest imposed input, yet above ordinary f64 accumulation roundoff
// in this small fixture. It is not a physiological tolerance.
const TOL: f64 = 1e-16;
const DT: f64 = 0.01;
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Role {
    Gland,
    Film,
    Upper,
    Lower,
    Sac,
    Nose,
    Cheek,
}
const ROLES: [Role; 7] = [
    Role::Gland,
    Role::Film,
    Role::Upper,
    Role::Lower,
    Role::Sac,
    Role::Nose,
    Role::Cheek,
];
const EDGES: [(Role, Role); 7] = [
    (Role::Gland, Role::Film),
    (Role::Film, Role::Upper),
    (Role::Film, Role::Lower),
    (Role::Upper, Role::Sac),
    (Role::Lower, Role::Sac),
    (Role::Sac, Role::Nose),
    (Role::Film, Role::Cheek),
];
#[derive(Clone, Debug)]
struct Port {
    role: Role,
    body: u64,
    eye: u64,
    epoch: u64,
    feature: u64,
    point: [f64; 3],
}
#[derive(Clone, Debug)]
struct Link {
    from: Role,
    to: Role,
    // Source and destination feature IDs from the *same* synthetic fixture.
    from_feature: u64,
    to_feature: u64,
    // Actual authored endpoint coordinates of this synthetic connection.
    // These are not measurements of a human eye or a substitute for lumen meshes.
    ends: [[f64; 3]; 2],
}
#[derive(Clone)]
struct Topology {
    ports: Vec<Port>,
    links: Vec<Link>,
    // The upper/lower cells are prescribed by this fixture, not derived from
    // pupil geometry or a native anatomical attachment. Both must be valid.
    drain_cells: [usize; 2],
}
#[derive(Debug, PartialEq, Eq)]
enum Refusal {
    Missing,
    WrongOwner,
    Epoch,
    Duplicate,
    Disjoint,
    Cell,
    Invalid,
    Native,
    Ledger,
}
impl Topology {
    fn verify(&self, film: &Film, body: u64, eye: u64, epoch: u64) -> Result<(), Refusal> {
        if self.ports.len() != ROLES.len() || self.links.len() != EDGES.len() {
            return Err(Refusal::Missing);
        }
        for (i, p) in self.ports.iter().enumerate() {
            if (p.body, p.eye) != (body, eye) {
                return Err(Refusal::WrongOwner);
            }
            if p.epoch != epoch {
                return Err(Refusal::Epoch);
            }
            if self.ports[..i]
                .iter()
                .any(|q| q.role == p.role || q.feature == p.feature)
            {
                return Err(Refusal::Duplicate);
            }
        }
        let port = |role| {
            self.ports
                .iter()
                .find(|p| p.role == role)
                .ok_or(Refusal::Missing)
        };
        for role in ROLES {
            port(role)?;
        }
        for (from, to) in EDGES {
            let mut matching = self.links.iter().filter(|l| (l.from, l.to) == (from, to));
            let l = matching.next().ok_or(Refusal::Missing)?;
            if matching.next().is_some() {
                return Err(Refusal::Duplicate);
            }
            if (l.from_feature, l.to_feature) != (port(from)?.feature, port(to)?.feature) {
                return Err(Refusal::WrongOwner);
            }
            if l.ends.iter().flatten().any(|x| !x.is_finite())
                || l.ends != [port(from)?.point, port(to)?.point]
                || l.ends[0] == l.ends[1]
            {
                return Err(Refusal::Disjoint);
            }
        }
        if self.drain_cells[0] == self.drain_cells[1]
            || self
                .drain_cells
                .iter()
                .any(|&i| film.room().get(i).is_none_or(|a| *a <= 0.))
        {
            return Err(Refusal::Cell);
        }
        Ok(())
    }
}
#[derive(Clone, Copy, Debug, Default, PartialEq)]
struct Stock {
    upper: f64,
    lower: f64,
    sac: f64,
    nose: f64,
    cheek: f64,
    evaporation: f64,
    gland: f64,
}
impl Stock {
    fn total(self) -> f64 {
        self.upper + self.lower + self.sac + self.nose + self.cheek + self.evaporation
    }
}
#[derive(Clone, Copy)]
struct Ask {
    gland_rate: f64,
    drain: [f64; 2],
    to_sac: [f64; 2],
    to_nose: f64,
    evaporation: f64,
    drain_open: [bool; 2],
    cheek_sink_present: bool,
    cheek_capacity: f64,
}
impl Default for Ask {
    fn default() -> Self {
        Self {
            gland_rate: 0.,
            drain: [0.; 2],
            to_sac: [0.; 2],
            to_nose: 0.,
            evaporation: 0.,
            drain_open: [true; 2],
            cheek_sink_present: true,
            cheek_capacity: 1.,
        }
    }
}
fn near(a: f64, b: f64) -> bool {
    a.is_finite() && b.is_finite() && (a - b).abs() <= TOL
}
fn measured(film: &Film) -> f64 {
    // Independent sum of cell area times thickness, rather than ledger volume.
    film.room()
        .iter()
        .zip(&film.state().thickness)
        .map(|(a, h)| a * h)
        .sum::<f64>()
}
fn verify_receipt(
    film: &Film,
    receipt: &Receipt,
    before: f64,
    expected_inflow: f64,
    expected_exchange: f64,
) -> Result<(), Refusal> {
    if !receipt
        .edge
        .iter()
        .chain(receipt.holes.iter())
        .all(|v| v.is_finite() && *v >= 0.)
        || !near(receipt.edge.iter().sum(), receipt.outflow)
        || !near(receipt.holes.iter().sum(), receipt.fall)
        || receipt.fall != 0.
        || !near(receipt.inflow, expected_inflow)
        || !near(receipt.exchange, expected_exchange)
        || !near(
            receipt.ledger.volume,
            before + expected_inflow - receipt.outflow + expected_exchange,
        )
        || !near(measured(film), receipt.ledger.volume)
    {
        return Err(Refusal::Ledger);
    }
    Ok(())
}
// The requested flows in this test are external stimuli, not a duct solver.
fn tick(
    film: &mut Film,
    stock: &mut Stock,
    topo: &Topology,
    body: u64,
    eye: u64,
    epoch: u64,
    ask: Ask,
) -> Result<f64, Refusal> {
    topo.verify(film, body, eye, epoch)?;
    if !ask.cheek_sink_present {
        return Err(Refusal::Missing);
    }
    let quantities = [
        ask.gland_rate,
        ask.drain[0],
        ask.drain[1],
        ask.to_sac[0],
        ask.to_sac[1],
        ask.to_nose,
        ask.evaporation,
        ask.cheek_capacity,
    ];
    if quantities.iter().any(|v| !v.is_finite() || *v < 0.) {
        return Err(Refusal::Invalid);
    }
    let drain = [
        if ask.drain_open[0] { ask.drain[0] } else { 0. },
        if ask.drain_open[1] { ask.drain[1] } else { 0. },
    ];
    let mut next = *stock;
    next.upper += drain[0] - ask.to_sac[0];
    next.lower += drain[1] - ask.to_sac[1];
    next.sac += ask.to_sac[0] + ask.to_sac[1] - ask.to_nose;
    if [next.upper, next.lower, next.sac]
        .iter()
        .any(|v| !v.is_finite() || *v < 0.)
    {
        return Err(Refusal::Invalid);
    }
    next.nose += ask.to_nose;
    next.evaporation += ask.evaporation;
    let mut exchange = vec![
        (topo.drain_cells[0], -drain[0] - ask.evaporation),
        (topo.drain_cells[1], -drain[1]),
    ];
    exchange.retain(|(_, v)| *v != 0.);
    let before = measured(film);
    let expected_inflow = ask.gland_rate * DT;
    let expected_exchange = -drain.iter().sum::<f64>() - ask.evaporation;
    if !near(before, film.ledger().volume) {
        return Err(Refusal::Ledger);
    }
    let old = film.state().clone();
    let receipt = match film.advance(DT, &exchange, Some(ask.gland_rate)) {
        Ok(r) => r,
        Err(_) => {
            film.set(&old);
            return Err(Refusal::Native);
        }
    };
    let result = (|| {
        verify_receipt(film, &receipt, before, expected_inflow, expected_exchange)?;
        next.cheek += receipt.outflow;
        if next.cheek > ask.cheek_capacity {
            return Err(Refusal::Ledger);
        }
        next.gland += receipt.inflow;
        if !near(
            measured(film) + next.total(),
            before + stock.total() + expected_inflow,
        ) {
            return Err(Refusal::Ledger);
        }
        Ok(receipt.outflow)
    })();
    if result.is_err() {
        film.set(&old);
    } else {
        *stock = next;
    }
    result
}
fn fixture() -> (Film, Topology) {
    // SI synthetic inclined rectangle; not tear thickness or a clinical geometry.
    let mut spec = Spec::new(8, 2, 0.04, 0.01, 1e-6);
    spec.slope = 0.1;
    spec.outlet = Some([0., spec.width]);
    spec.thickness.fill(0.0001);
    let film = Film::new(spec).unwrap();
    let ports = ROLES
        .iter()
        .enumerate()
        .map(|(i, &role)| Port {
            role,
            body: 11,
            eye: 1,
            epoch: 7,
            feature: i as u64 + 1,
            point: [i as f64 * 0.001, 0., 0.],
        })
        .collect::<Vec<_>>();
    let point = |role| {
        [
            ROLES.iter().position(|&r| r == role).unwrap() as f64 * 0.001,
            0.,
            0.,
        ]
    };
    let links = EDGES
        .iter()
        .map(|&(from, to)| {
            let p = |role| ports.iter().find(|p| p.role == role).unwrap().feature;
            let anchors = [point(from), point(to)];
            Link {
                from,
                to,
                from_feature: p(from),
                to_feature: p(to),
                ends: anchors,
            }
        })
        .collect();
    (
        film,
        Topology {
            ports,
            links,
            drain_cells: [1, 9],
        },
    )
}
#[test]
fn native_film_routes_overflow_once_and_preserves_a_blocked_branch() {
    let (mut f, t) = fixture();
    let mut s = Stock::default();
    let start = f.ledger().volume;
    let out = tick(
        &mut f,
        &mut s,
        &t,
        11,
        1,
        7,
        Ask {
            gland_rate: 1e-10,
            drain: [1e-10; 2],
            drain_open: [true, false],
            ..Ask::default()
        },
    )
    .unwrap();
    assert!(out > 0.);
    assert_eq!(s.cheek, out);
    assert_eq!(s.upper, 1e-10);
    assert_eq!(s.lower, 0.);
    println!(
        "first: overflow_m3={out:.17e} upper_m3={:.17e} lower_m3={:.17e} inflow_m3={:.17e}",
        s.upper, s.lower, s.gland
    );
    let previous_cheek = s.cheek;
    let out = tick(
        &mut f,
        &mut s,
        &t,
        11,
        1,
        7,
        Ask {
            drain: [1e-10, 2e-10],
            drain_open: [false, true],
            evaporation: 3e-11,
            ..Ask::default()
        },
    )
    .unwrap();
    assert!(out > 0.);
    assert_eq!(s.upper, 1e-10); // upper now blocked
    assert_eq!(s.lower, 2e-10); // distinct lower branch open
    assert_eq!(s.evaporation, 3e-11);
    assert!(near(s.cheek, previous_cheek + out));
    println!(
        "second: overflow_m3={out:.17e} upper_m3={:.17e} lower_m3={:.17e} evaporation_m3={:.17e}",
        s.upper, s.lower, s.evaporation
    );
    let expected_drain = 3e-10;
    tick(
        &mut f,
        &mut s,
        &t,
        11,
        1,
        7,
        Ask {
            to_sac: [1e-10, 2e-10],
            ..Ask::default()
        },
    )
    .unwrap();
    assert!(near(s.sac, expected_drain));
    assert_eq!(s.upper, 0.);
    assert_eq!(s.lower, 0.);
    tick(
        &mut f,
        &mut s,
        &t,
        11,
        1,
        7,
        Ask {
            to_nose: expected_drain,
            ..Ask::default()
        },
    )
    .unwrap();
    assert!(near(s.nose, expected_drain));
    assert!(near(s.sac, 0.));
    assert!(near(s.gland, 1e-12));
    assert!(near(f.ledger().volume + s.total(), start + 1e-12));
    println!(
        "final: held_m3={:.17e} nose_m3={:.17e} cheek_m3={:.17e} residual_m3={:.17e}",
        f.ledger().volume,
        s.nose,
        s.cheek,
        f.ledger().volume + s.total() - start - 1e-12
    );
}
#[test]
fn refuses_missing_wrong_owner_stale_disjoint_and_aliased_cells() {
    let (mut f, t) = fixture();
    let old = f.state().clone();
    let mut s = Stock::default();
    for (bad, expected) in {
        let mut a = t.clone();
        let _ = a.ports.pop();
        let mut b = t.clone();
        b.ports[0].body = 12;
        let mut c = t.clone();
        c.ports[0].epoch = 6;
        let mut d = t.clone();
        d.links[0].ends[0][0] += 0.001;
        let mut e = t.clone();
        e.drain_cells = [1, 1];
        let mut wrong_eye = t.clone();
        wrong_eye.ports[0].eye = 2;
        let mut duplicate = t.clone();
        duplicate.ports[1].feature = duplicate.ports[0].feature;
        let mut wrong_feature = t.clone();
        wrong_feature.links[0].from_feature = 99;
        let mut nonfinite = t.clone();
        nonfinite.links[0].ends[0][0] = f64::NAN;
        let mut cell_outside = t.clone();
        cell_outside.drain_cells = [1, 16];
        [
            (a, Refusal::Missing),
            (b, Refusal::WrongOwner),
            (c, Refusal::Epoch),
            (d, Refusal::Disjoint),
            (e, Refusal::Cell),
            (wrong_eye, Refusal::WrongOwner),
            (duplicate, Refusal::Duplicate),
            (wrong_feature, Refusal::WrongOwner),
            (nonfinite, Refusal::Disjoint),
            (cell_outside, Refusal::Cell),
        ]
    } {
        assert_eq!(
            tick(&mut f, &mut s, &bad, 11, 1, 7, Ask::default()),
            Err(expected)
        );
        assert_eq!(f.state(), &old);
        assert_eq!(s, Stock::default());
    }
}
#[test]
fn no_destination_and_native_overdraw_are_atomic() {
    let (mut f, t) = fixture();
    let old = f.state().clone();
    let mut s = Stock::default();
    assert_eq!(
        tick(
            &mut f,
            &mut s,
            &t,
            11,
            1,
            7,
            Ask {
                cheek_sink_present: false,
                ..Ask::default()
            }
        ),
        Err(Refusal::Missing)
    );
    assert_eq!(
        tick(
            &mut f,
            &mut s,
            &t,
            11,
            1,
            7,
            Ask {
                drain: [1., 0.],
                ..Ask::default()
            }
        ),
        Err(Refusal::Native)
    );
    assert_eq!(
        tick(
            &mut f,
            &mut s,
            &t,
            11,
            1,
            7,
            Ask {
                cheek_capacity: 0.,
                ..Ask::default()
            }
        ),
        Err(Refusal::Ledger)
    );
    assert_eq!(f.state(), &old);
    assert_eq!(s, Stock::default());
    // Replay the same next successful tick from the snapshot after refusal,
    // compared to an independently constructed fixture.
    let (mut reference, reference_topology) = fixture();
    let mut reference_stock = Stock::default();
    let valid = Ask {
        gland_rate: 1e-10,
        drain: [1e-10, 2e-10],
        ..Ask::default()
    };
    let replayed = tick(&mut f, &mut s, &t, 11, 1, 7, valid).unwrap();
    let fresh = tick(
        &mut reference,
        &mut reference_stock,
        &reference_topology,
        11,
        1,
        7,
        valid,
    )
    .unwrap();
    assert!(replayed > 0.);
    assert_eq!(replayed, fresh);
    assert_eq!(f.state(), reference.state());
    assert_eq!(s, reference_stock);
}
#[test]
fn rejects_mutated_native_receipts_against_prescribed_si_stimulus() {
    let (mut f, t) = fixture();
    let before = measured(&f);
    let expected_inflow = 1e-10 * DT;
    let drain = 1e-10;
    let r = f
        .advance(DT, &[(t.drain_cells[0], -drain)], Some(1e-10))
        .unwrap();
    assert!(r.outflow > 0.);
    assert!(verify_receipt(&f, &r, before, expected_inflow, -drain).is_ok());
    println!(
        "receipt: expected_inflow_m3={expected_inflow:.17e} actual_inflow_m3={:.17e} exchange_m3={:.17e} overflow_m3={:.17e}",
        r.inflow, r.exchange, r.outflow
    );
    let mut missing_inflow = r.clone();
    missing_inflow.inflow = 0.;
    assert_eq!(
        verify_receipt(&f, &missing_inflow, before, expected_inflow, -drain),
        Err(Refusal::Ledger)
    );
    let mut missing_drain = r.clone();
    missing_drain.exchange = 0.;
    assert_eq!(
        verify_receipt(&f, &missing_drain, before, expected_inflow, -drain),
        Err(Refusal::Ledger)
    );
    let mut double_overflow = r;
    double_overflow.outflow *= 2.;
    assert_eq!(
        verify_receipt(&f, &double_overflow, before, expected_inflow, -drain),
        Err(Refusal::Ledger)
    );
}
