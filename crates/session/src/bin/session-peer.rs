//! A peer of a session outside JavaScript, over TCP: frames of four bytes of
//! length, big-endian, then the message; the first frame says who connects.
//!
//! `session-peer follow HOST:PORT DOCUMENT.json ACTOR TICKS [json|compact]`
//! drives ACTOR for TICKS and prints the last view it was told.
//! `session-peer codec` reads frames of compact values and writes each back,
//! as text, then packed again. `session-peer digest DOCUMENT.json` prints the
//! digest of a document.

use std::error::Error;
use std::io::{ErrorKind, Read, Write, stdin, stdout};
use std::net::TcpStream;
use std::time::{Duration, Instant};
use this_3d_session::{Codec, Status, Value, Verdict, ViewClient, document_digest, pack, unpack};

type Outcome<T = ()> = Result<T, Box<dyn Error>>;
const FRAME: usize = 1 << 20;

fn frame(out: &mut impl Write, bytes: &[u8]) -> std::io::Result<()> {
    out.write_all(&(bytes.len() as u32).to_be_bytes())?;
    out.write_all(bytes)
}
/// The frames that are whole in `buffer`, taken out of it.
fn frames(buffer: &mut Vec<u8>) -> Outcome<Vec<Vec<u8>>> {
    let (mut found, mut at) = (Vec::new(), 0);
    while let Some(size) = buffer.get(at..at + 4) {
        let size = u32::from_be_bytes(size.try_into()?) as usize;
        if size > FRAME {
            return Err("a frame longer than any message".into());
        }
        let Some(bytes) = buffer.get(at + 4..at + 4 + size) else {
            break;
        };
        found.push(bytes.to_vec());
        at += 4 + size;
    }
    buffer.drain(..at);
    Ok(found)
}

fn follow(address: &str, document: &str, actor: &str, ticks: i64, codec: Codec) -> Outcome {
    let digest = document_digest(&std::fs::read_to_string(document)?)?;
    let mut client = ViewClient::new(digest, codec, 60);
    let mut socket = TcpStream::connect(address)?;
    socket.set_nodelay(true)?;
    socket.set_read_timeout(Some(Duration::from_millis(4)))?;
    frame(&mut socket, actor.as_bytes())?;
    let (started, mut buffer, mut chunk) = (Instant::now(), Vec::new(), [0u8; 65_536]);
    let (mut views, mut bytes_in, mut commanded) = (0u32, 0usize, 0i64);
    loop {
        // Sixty ticks a second by this side's own clock.
        let now = (started.elapsed().as_micros() * 60 / 1_000_000) as i64;
        if let Some(greeting) = client.tick(now) {
            frame(&mut socket, &greeting)?;
        }
        match socket.read(&mut chunk) {
            Ok(0) => break,
            Ok(size) => buffer.extend_from_slice(&chunk[..size]),
            Err(error) if matches!(error.kind(), ErrorKind::WouldBlock | ErrorKind::TimedOut) => {}
            Err(error) => return Err(error.into()),
        }
        for bytes in frames(&mut buffer)? {
            bytes_in += bytes.len();
            let (verdict, answer) = client.receive(&bytes, now);
            if let Some(answer) = answer {
                frame(&mut socket, &answer)?;
            }
            match verdict {
                Verdict::View => views += 1,
                Verdict::Welcome | Verdict::Late => {}
                other => return Err(format!("{other:?} {:?}", client.reason()).into()),
            }
        }
        // A turn every two seconds, six ticks ahead of what it has heard.
        while client.status() == Status::Live
            && commanded < client.host_tick() + 6
            && commanded < ticks
        {
            commanded = commanded.max(client.host_tick() + 1);
            let angle = commanded as f64 / 120.0 * std::f64::consts::TAU;
            let command = client
                .command(actor, commanded, [angle.cos() * 0.9, angle.sin() * 0.9])
                .ok_or("no command")?;
            frame(&mut socket, &command)?;
            commanded += 1;
        }
        if client.view_tick().is_some_and(|tick| tick >= ticks) {
            break;
        }
        if started.elapsed() > Duration::from_secs(120) {
            return Err("the run did not get there".into());
        }
    }
    let number = |n: f64| Value::Number(n);
    let entities = client.entities().into_iter().map(|row| {
        Value::Pairs(vec![
            ("id".into(), Value::Text(row.id)),
            ("generation".into(), number(row.generation as f64)),
            (
                "position".into(),
                Value::List(row.position.map(Value::Number).to_vec()),
            ),
            (
                "rotation".into(),
                Value::List(row.rotation.map(Value::Number).to_vec()),
            ),
        ])
    });
    let report = Value::Pairs(vec![
        (
            "run".into(),
            Value::Text(client.run().unwrap_or_default().into()),
        ),
        (
            "tick".into(),
            number(client.view_tick().unwrap_or(-1) as f64),
        ),
        ("views".into(), number(f64::from(views))),
        ("bytesIn".into(), number(bytes_in as f64)),
        ("entities".into(), Value::List(entities.collect())),
    ]);
    println!("{}", report.json(false));
    Ok(())
}

fn codec() -> Outcome {
    let (mut buffer, mut out) = (Vec::new(), stdout().lock());
    stdin().read_to_end(&mut buffer)?;
    for bytes in frames(&mut buffer)? {
        match unpack(&bytes) {
            Some(value) => {
                frame(&mut out, value.json(false).as_bytes())?;
                frame(
                    &mut out,
                    &pack(&value, &[]).ok_or("a value that was read is written")?,
                )?;
            }
            None => {
                frame(&mut out, b"refused")?;
                frame(&mut out, b"")?;
            }
        }
    }
    Ok(out.flush()?)
}

fn main() -> Outcome {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let args: Vec<&str> = args.iter().map(String::as_str).collect();
    match args[..] {
        ["codec"] => codec(),
        ["digest", document] => {
            println!("{}", document_digest(&std::fs::read_to_string(document)?)?);
            Ok(())
        }
        ["follow", address, document, actor, ticks, ref rest @ ..] => {
            let codec = match rest {
                [] | ["compact"] => Codec::Compact,
                ["json"] => Codec::Json,
                _ => return Err("codec: json or compact".into()),
            };
            follow(address, document, actor, ticks.parse()?, codec)
        }
        _ => Err("usage: session-peer follow HOST:PORT DOCUMENT.json ACTOR TICKS [json|compact] | codec | digest DOCUMENT.json".into()),
    }
}
