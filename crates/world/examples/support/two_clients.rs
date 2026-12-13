//! A deterministic miniature host and two independent in-process clients.

#[path = "loopback.rs"]
mod loopback;

use loopback::Loopback;
use std::collections::BTreeMap;
use this_3d_world::host::FixedHost;
use this_3d_world::input::{InputAdmission, InputLease, ScheduledInput};
use this_3d_world::sync::{EntityId, EntityPose, Packet, Receipt, Snapshot, StateClient};

const RUN: u64 = 70;
const END: u64 = 5;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Move {
    Left,
    Right,
}

#[derive(Clone, Debug)]
struct Arena {
    x: [i32; 2],
}

impl Arena {
    fn poses(&self) -> Vec<EntityPose> {
        ["amber", "blue"]
            .into_iter()
            .zip(self.x)
            .map(|(name, x)| EntityPose {
                id: id(name),
                incarnation: 1,
                position: [f64::from(x) / 10.0, 0.0, 0.0],
                rotation: [0.0, 0.0, 0.0, 1.0],
            })
            .collect()
    }

    fn stage(&self, inputs: &[&ScheduledInput<Move>]) -> Result<(Self, Vec<EntityPose>), ()> {
        let mut next = self.clone();
        for input in inputs {
            let lane = usize::from(input.lease.entity() == id("blue"));
            let dx = match input.payload {
                Move::Left => -1,
                Move::Right => 1,
            };
            next.x[lane] = (next.x[lane] + dx).clamp(0, [2, 5][lane]);
        }
        let poses = next.poses();
        Ok((next, poses))
    }
}

fn id(value: &str) -> EntityId {
    EntityId::new(value).unwrap()
}

struct Link<T>(BTreeMap<u64, Vec<T>>);

impl<T> Link<T> {
    fn new() -> Self {
        Self(BTreeMap::new())
    }

    fn send(&mut self, delivery: u64, message: T) {
        self.0.entry(delivery).or_default().push(message);
    }

    fn receive(&mut self, now: u64) -> Vec<T> {
        self.0.remove(&now).unwrap_or_default()
    }
}

struct Client {
    peer: u8,
    view: StateClient,
}

impl Client {
    fn new(peer: u8) -> Self {
        Self {
            peer,
            view: StateClient::new(),
        }
    }

    // Only intent and tick cross the in-process link, never an identity grant.
    fn send(&self, link: &mut Link<(u8, u64, Move)>, arrival: u64, target: u64, movement: Move) {
        link.send(arrival, (self.peer, target, movement));
    }
}

#[derive(Debug, PartialEq)]
pub struct Evidence {
    pub frames: Vec<[i32; 2]>,
    pub batches: Vec<Vec<&'static str>>,
    pub stale_poses: usize,
    pub unbound_inputs: usize,
    pub occupied_slots: usize,
    pub reconnect_full_at: u64,
    pub converged: bool,
    pub replay_exact: bool,
    pub shown_positions: [[f64; 2]; 2],
}

pub fn run() -> Evidence {
    run_via(None)
}

pub fn run_loopback() -> Evidence {
    run_via(Some(Loopback::new().unwrap()))
}

fn run_via(mut socket: Option<Loopback>) -> Evidence {
    let arena = Arena { x: [0, 0] };
    let initial = Snapshot::new(RUN, 0, arena.poses()).unwrap();
    let mut host = FixedHost::new(arena, initial, 4, 3).unwrap();
    let mut a = Client::new(0);
    let mut b = Client::new(1);
    let mut bindings: BTreeMap<u8, InputLease> = [
        (a.peer, host.grant(id("amber"), END).unwrap()),
        (b.peer, host.grant(id("blue"), END).unwrap()),
    ]
    .into_iter()
    .collect();
    for client in [&mut a, &mut b] {
        let mut packet = host.packet_for(None).unwrap().unwrap();
        if let Some(link) = socket.as_mut() {
            link.connect(client.peer).unwrap();
            packet = link.state(client.peer, &packet).unwrap();
        }
        assert_eq!(client.view.receive(packet).unwrap(), Receipt::Applied);
    }
    let mut up = Link::new();
    let mut down = Link::new();

    b.send(&mut up, 1, 2, Move::Right);
    b.send(&mut up, 1, 2, Move::Left); // Conflicting duplicate.
    // Blue's tick-1 intent is lost. No command is synthesized.
    a.send(&mut up, 1, 1, Move::Right);
    a.send(&mut up, 2, 2, Move::Right);
    a.send(&mut up, 3, 3, Move::Right); // Blocked by the left lane wall.
    b.send(&mut up, 2, 4, Move::Left); // Accepted, but cancelled by handoff.
    b.send(&mut up, 4, 4, Move::Right); // A later old-session delivery.
    a.send(&mut up, 5, 5, Move::Left);

    let mut frames = Vec::new();
    let mut batches = Vec::new();
    let mut journal = Vec::new();
    let mut stale_poses = 0;
    let mut unbound_inputs = 0;
    let mut occupied_slots = 0;
    let mut reconnect_full_at = 0;
    for tick in 1..=END {
        if tick == 3 {
            let old = bindings.remove(&b.peer).unwrap();
            assert!(host.revoke(old));
            b = Client::new(2);
            if let Some(link) = socket.as_mut() {
                link.connect(b.peer).unwrap();
            }
            bindings.insert(b.peer, host.grant(id("blue"), END).unwrap());
            b.send(&mut up, 3, 3, Move::Right);
            b.send(&mut up, 5, 5, Move::Right);
        }
        for (peer, target, movement) in up.receive(tick) {
            let (target, movement) = match socket.as_mut() {
                Some(link) => link.input(peer, target, movement).unwrap(),
                None => (target, movement),
            };
            let Some(&lease) = bindings.get(&peer) else {
                unbound_inputs += 1;
                continue;
            };
            match host.submit(lease, target, movement) {
                InputAdmission::Queued => {}
                InputAdmission::Occupied => occupied_slots += 1,
                otherwise => panic!("unexpected admission: {otherwise:?}"),
            }
        }
        let receipt = host.step(tick, Arena::stage).unwrap();
        frames.push(host.model().x);
        batches.push(
            receipt
                .inputs
                .iter()
                .map(|input| {
                    if input.lease.entity() == id("amber") {
                        "amber"
                    } else {
                        "blue"
                    }
                })
                .collect(),
        );
        journal.push(receipt.inputs);

        match tick {
            1 => {} // Drop amber's first update.
            2 => down.send(
                4,
                (a.peer, host.packet_for(a.view.cursor()).unwrap().unwrap()),
            ),
            _ => down.send(
                tick,
                (a.peer, host.packet_for(a.view.cursor()).unwrap().unwrap()),
            ),
        }
        let blue = host.packet_for(b.view.cursor()).unwrap().unwrap();
        if tick == 3 && matches!(blue, Packet::Snapshot(_)) {
            reconnect_full_at = tick;
        }
        down.send(tick, (b.peer, blue));
        for (peer, packet) in down.receive(tick) {
            let packet = match socket.as_mut() {
                Some(link) => link.state(peer, &packet).unwrap(),
                None => packet,
            };
            let view = if peer == a.peer {
                &mut a.view
            } else {
                &mut b.view
            };
            match view.receive(packet).unwrap() {
                Receipt::Applied => {}
                Receipt::Stale => stale_poses += 1,
                otherwise => panic!("unexpected delivery: {otherwise:?}"),
            }
        }
    }
    let mut replay = Arena { x: [0, 0] };
    let replay_exact = journal.iter().zip(&frames).all(|(inputs, frame)| {
        let batch: Vec<_> = inputs.iter().collect();
        replay = replay.stage(&batch).unwrap().0;
        replay.x == *frame
    });
    let shown_positions = [&a.view, &b.view].map(|view| {
        let presented = view.sample(END as f64).unwrap();
        [presented[0].position[0], presented[1].position[0]]
    });
    Evidence {
        frames,
        batches,
        stale_poses,
        unbound_inputs,
        occupied_slots,
        reconnect_full_at,
        converged: a.view.snapshot() == Some(host.snapshot())
            && b.view.snapshot() == Some(host.snapshot()),
        replay_exact,
        shown_positions,
    }
}
