//! Example-only fixed fixture codec. Not a network API or parser guarantee.

use super::{END, Move, RUN, id};
use std::collections::BTreeMap;
use std::io::{self, Read, Write};
use std::net::{Ipv4Addr, TcpListener, TcpStream};
use std::time::Duration;
use this_3d_world::sync::{Delta, EntityPose, Packet, Snapshot};

const MAX_MESSAGE: usize = 16;
const DEADLINE: Duration = Duration::from_secs(2);

pub(super) struct Loopback {
    listener: TcpListener,
    peers: BTreeMap<u8, (TcpStream, TcpStream)>,
}

fn invalid() -> io::Error {
    io::Error::new(io::ErrorKind::InvalidData, "outside the two-client fixture")
}

fn write_message(stream: &mut TcpStream, body: &[u8]) -> io::Result<()> {
    if body.is_empty() || body.len() > MAX_MESSAGE {
        return Err(invalid());
    }
    let mut buffer = [0; MAX_MESSAGE + 1];
    buffer[0] = body.len() as u8;
    buffer[1..=body.len()].copy_from_slice(body);
    stream.write_all(&buffer[..=body.len()])
}

fn read_message(stream: &mut TcpStream) -> io::Result<Vec<u8>> {
    let mut prefix = [0];
    stream.read_exact(&mut prefix)?;
    let len = usize::from(prefix[0]);
    if len == 0 || len > MAX_MESSAGE {
        return Err(invalid());
    }
    let mut body = vec![0; len];
    stream.read_exact(&mut body)?;
    Ok(body)
}

impl Loopback {
    pub(super) fn new() -> io::Result<Self> {
        Ok(Self {
            listener: TcpListener::bind((Ipv4Addr::LOCALHOST, 0))?,
            peers: BTreeMap::new(),
        })
    }

    pub(super) fn connect(&mut self, peer: u8) -> io::Result<()> {
        if self.peers.contains_key(&peer) {
            return Err(invalid());
        }
        let client = TcpStream::connect_timeout(&self.listener.local_addr()?, DEADLINE)?;
        let (host, from) = self.listener.accept()?;
        if from != client.local_addr()? || !from.ip().is_loopback() {
            return Err(invalid());
        }
        for stream in [&client, &host] {
            stream.set_read_timeout(Some(DEADLINE))?;
            stream.set_write_timeout(Some(DEADLINE))?;
        }
        self.peers.insert(peer, (client, host));
        Ok(())
    }

    pub(super) fn input(&mut self, peer: u8, tick: u64, movement: Move) -> io::Result<(u64, Move)> {
        let (client, host) = self.peers.get_mut(&peer).ok_or_else(invalid)?;
        let tick = u8::try_from(tick).map_err(|_| invalid())?;
        let direction = match movement {
            Move::Left => 0,
            Move::Right => 1,
        };
        write_message(client, &[tick, direction])?;
        match read_message(host)?.as_slice() {
            [tick @ 1..=5, 0] => Ok((u64::from(*tick), Move::Left)),
            [tick @ 1..=5, 1] => Ok((u64::from(*tick), Move::Right)),
            _ => Err(invalid()),
        }
    }

    pub(super) fn state(&mut self, peer: u8, packet: &Packet) -> io::Result<Packet> {
        let (client, host) = self.peers.get_mut(&peer).ok_or_else(invalid)?;
        write_message(host, &pack_pose(packet)?)?;
        unpack_pose(&read_message(client)?)
    }
}

fn pack_pose(packet: &Packet) -> io::Result<Vec<u8>> {
    let (kind, world, baseline, tick, poses) = match packet {
        Packet::Snapshot(s) => (0, s.world(), 0, s.tick(), s.entities()),
        Packet::Delta(d) if d.removed().is_empty() => {
            (1, d.world(), d.base_tick(), d.tick(), d.upserts())
        }
        Packet::Delta(_) => return Err(invalid()),
    };
    if world != RUN || baseline > END || tick > END || poses.len() > 2 {
        return Err(invalid());
    }
    let mut body = vec![kind, baseline as u8, tick as u8];
    for pose in poses {
        let index = match pose.id.as_str() {
            "amber" => 0,
            "blue" => 1,
            _ => return Err(invalid()),
        };
        let [x, y, z] = pose.position;
        let cells = (x * 10.0).round() as u8;
        if x != f64::from(cells) / 10.0
            || cells > 5
            || y != 0.0
            || z != 0.0
            || pose.incarnation != 1
            || pose.rotation != [0.0, 0.0, 0.0, 1.0]
        {
            return Err(invalid());
        }
        body.extend([index, cells]);
    }
    Ok(body)
}

fn unpack_pose(body: &[u8]) -> io::Result<Packet> {
    let [kind, baseline, tick, entries @ ..] = body else {
        return Err(invalid());
    };
    if u64::from(*tick) > END || entries.len() > 4 || !entries.len().is_multiple_of(2) {
        return Err(invalid());
    }
    let mut poses = Vec::new();
    for pair in entries.as_chunks::<2>().0 {
        let name = match pair[0] {
            0 => "amber",
            1 => "blue",
            _ => return Err(invalid()),
        };
        if pair[1] > 5 {
            return Err(invalid());
        }
        poses.push(EntityPose {
            id: id(name),
            incarnation: 1,
            position: [f64::from(pair[1]) / 10.0, 0.0, 0.0],
            rotation: [0.0, 0.0, 0.0, 1.0],
        });
    }
    match kind {
        0 if *baseline == 0 && poses.len() == 2 => Snapshot::new(RUN, u64::from(*tick), poses)
            .map(Packet::Snapshot)
            .map_err(|_| invalid()),
        1 => Delta::new(RUN, u64::from(*baseline), u64::from(*tick), poses, vec![])
            .map(Packet::Delta)
            .map_err(|_| invalid()),
        _ => Err(invalid()),
    }
}
