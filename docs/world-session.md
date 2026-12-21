# Sessions over a transport the host owns

`@this-rs/3d/session` puts [input scheduling and prediction](world-prediction.md)
behind messages. The engine defines what the messages are and what each side
does with them; the host carries bytes however it likes.

```js
// authority
const host = createSessionHost(world, {actors: ['alpha', 'beta'], run: 'run-7', document: await documentDigest(source)});
const connection = host.connect('peer-1', {actor: 'alpha', send: bytes => socket.write(frame(bytes))});
onFrame(bytes => connection.receive(bytes));   // returns what was done with it
host.step();                                   // steps the world, sends the receipt to every live peer

// client, around a predicted client
const session = createSessionClient({client, document, send: bytes => socket.write(frame(bytes))});
onFrame(bytes => session.receive(bytes, now));
session.input([1, 0]);                         // predicts and sends the command
session.tick(now);                             // once per local tick: greet, ask again, probe
```

Who a connection is, and which actor it may drive, is the host's decision:
`connect(id, {actor})` binds it, and a command for any other actor is
`foreign`. Authentication, encryption, framing and rate limiting of the
transport stay outside.

## Messages

UTF-8 JSON, one object per message, always `{"v": 1, "k": kind, …}`. Nothing
else is defined, and unknown fields are refused, so there is no room for a
world checkpoint: only commands and tick receipts cross.

| Kind | Direction | Content | Bound |
| --- | --- | --- | --- |
| `hello` | client → host | document digest, last confirmed tick, run if known | 256 B |
| `welcome` | host → client | run, host tick, oldest retained tick, window | 256 B |
| `cmd` | client → host | run, `{actor, tick, move, jump?}` | 256 B |
| `need` | client → host | run, `from`..`to` receipts to send again | 128 B |
| `rcpt` | host → client | run, the tick receipt | `maxReceiptBytes` (65,536 by default) |
| `refuse` | host → client | `version`, `document`, `run`, `evicted` or `oversize` | 128 B |

`decodeMessage` never throws: it answers `malformed`, `oversize` or
`version`. A message of another version is reported as such before its kind
is looked at, and the host replies `refuse: version`.

Sequence numbers are the ticks themselves: a command names the tick it is
for, a receipt the tick it closes. Order, duplicates and gaps are read from
them.

## Run, history, resuming

- **Run.** The host names each start of the authority. A greeting that
  carries another run, or a confirmed tick the authority has not reached, is
  refused with `run`; so is a command stamped with another run, which is
  never queued. A client ignores receipts of a run it was not welcomed into.
  After `refuse` the session is over: start a new client.
- **History.** The host keeps the encoded receipts of the last `history`
  ticks (256 by default, at most 4,096). One request is answered with at most
  `window` receipts, and one peer gets at most `resendsPerTick` per tick.
- **Resuming.** After `timeout` ticks without a message the client is
  `silent` and greets again every `retry` ticks. Prediction stops one
  `window` ahead of confirmation. When the link returns, the host welcomes
  it and the client asks for the receipts it lacks, a window at a time. If
  its confirmed tick is older than the history, it is refused with
  `evicted`: there is no other way in, because no checkpoint is shipped.
- **A receipt over `maxReceiptBytes`** is not skipped: the tick has happened,
  so live peers are told `oversize` and closed.
- A transport whose `send` throws closes that peer only.

## Fault injection

`recordInjections({seed, latency, jitter, loss, duplicate, outages})` gives
named links and writes down the fate of every message in send order:
`-1` lost, `d` delivered after `d` ticks, `[d1, d2]` delivered twice.
Unequal delays reorder. `replayInjections(trace)` gives the same links from
the trace alone, with no random source; running past its end throws.

```js
const net = recordInjections({seed: 0xc0ffee, latency: 2, jitter: 3, loss: .12, duplicate: .1,
  outages: [{channel: 'beta', from: 150, to: 200}]});
const up = net.link('beta:up');      // up.send(now, bytes); up.deliver(now)
const trace = net.trace();           // {format: 'this.net-trace/1', channels: {...}}
```

## Measured

`cd web && node --test test/session.test.mjs test/session-trace.test.mjs`
(10 tests, about 40 s). One authority, two predicting clients with a real
Rapier world each, a crate both can push.

**Under a recorded trace** (2 to 5 ticks each way, 12% loss, 10% duplication,
and 50 ticks during which nothing reaches or leaves beta; 240 ticks of input,
1,635 messages of which 270 lost and 153 duplicated). Replayed from its JSON
text, the session is the same message for message: same statistics, same
predicted position at every tick, same final checkpoint, every fate used.
The trace's SHA-256 is pinned, and delivering a single receipt that was lost
changes the session.

| Quantity | alpha | beta (outage) |
| --- | --- | --- |
| Largest error of the predicted own position | 0.40 m | 0.71 m |
| Bound: what one window of full-speed motion can undo on each side | 2.13 m | 2.13 m |
| Same inputs with no reconciliation, largest / at the end | 0.57 m / 0.21 m | 1.13 m / 1.13 m |
| Commands sent / lost | 245 / 28 | 244 / 53 |
| Receipts lost on first sending / sent again | 34 / 94 | 78 / 221 |
| Rollbacks / ticks re-simulated | 207 / 2,145 | 280 / 3,047 |
| Inputs refused at the window | 2 | 57 |

After traffic stops each client's confirmed checkpoint equals the host's and
its predicted poses equal the authoritative ones; the uncorrected controls do
not come back. 75 commands arrived after their tick and 38 twice; every
command the authority applied was applied at the tick it named. The journal
replayed with no network gives the same checkpoint.

**Sizes.** Largest command 88 bytes, request 52, greeting 122, welcome 69,
receipt 435 for two actors. A checkpoint of this world is 85,818 characters.
Per peer and tick: about 110 bytes up, 579 bytes down including resends.

**Load**, clean link, every actor commanding every tick:

| Commanding actors | Receipt | Down per peer at 60 Hz | Host step, encode and fan-out (median) |
| --- | --- | --- | --- |
| 2 | 439 B | 26 kB/s | 0.07 ms |
| 16 | 2,831 B | 165 kB/s | 0.8 ms |
| 64 | 11,042 B | 645 kB/s | 3.0 ms |
| 128 (engine limit) | 21,960 B | 1.28 MB/s | 7.8 ms |

A receipt costs about 172 bytes per commanding actor and is sent whole to
every peer, so total traffic grows with the square of the players. The times
are from an unnamed 2-core virtual machine and are observations, not a claim.

**Resuming.** An 80-tick outage (window 32): silent after 31 ticks, input
refused at the window, then 78 or more receipts replayed in window-sized
requests and both clients equal the authority. With `history: 64` the same
outage ends in `refused: evicted` and nothing further is applied.

**Another transport.** The same two sessions over real TCP sockets on
`127.0.0.1`, with a 4-byte length prefix written in the test: both clients
end on the authority's checkpoint.

Sixteen controlled defects are replayed by CI
(`node scripts/check-controlled-defects.mjs --issue 174`): version or size
not checked, another run welcomed, obeyed or followed, an evicted client
welcomed, resends unbounded, a foreign actor accepted, a transport error
left uncontained, an oversize receipt skipped, lost receipts never asked for,
a trace overrun ignored, outages not injected, a late command queued, a
misprediction never corrected.

## Limits

- **No late join beyond the history, no snapshots or deltas, no interest
  management.** Every peer receives every receipt and must have followed the
  run from a tick the host still retains. This is what the square above
  costs.
- **Retry is fixed**, not adapted to the link. With a round trip of 4 to 10
  ticks and `retry: 4`, a lost receipt was sent again 2.8 times on average,
  and alpha once reached the window.
- Lost commands are not sent again: the tick runs without them and the
  misprediction is rolled back.
- JSON text, not a compact binary codec.
- Same build on both sides in every test; no browser run, no native Rust
  peer. The socket test is loopback only and proves the seam, not a
  networked game.
- The cost of a rollback is unchanged from
  [prediction](world-prediction.md): longer than a 60 Hz tick.
