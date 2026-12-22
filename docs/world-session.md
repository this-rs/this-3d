# Sessions over a transport the host owns

`@this-rs/3d/session` puts [input scheduling and prediction](world-prediction.md)
behind messages. The engine defines what the messages are and what each side
does with them; the host carries bytes however it likes.

```js
// authority
const host = createSessionHost(await createWorld(source), {
  actors: ['alpha', 'beta'], run: 'run-7', document: await documentDigest(source),
  rebuild: visible => createWorld(source, {visible}),        // lets it publish its state
  areas: {cell: 8, reach: 1}, entities: () => idsInThisWorld, // lets it serve viewers
});
const connection = host.connect('peer-1', {actor: 'alpha', send: bytes => socket.write(frame(bytes))});
onFrame(bytes => connection.receive(bytes));   // returns what was done with it
host.step();                                   // steps the world, sends the receipt to every live peer
if (host.tick % 300 === 0) await host.keyframe(); // for those who come later

// a client that runs the world too, around a predicted client
const session = createSessionClient({client, document, codec: 'compact', repeats: 2, send: bytes => socket.write(frame(bytes))});
onFrame(bytes => session.receive(bytes, now));
session.input([1, 0]);                         // predicts and sends the command
session.tick(now);                             // once per local tick: greet, ask again, probe

// a client that is told what lies around it, and runs nothing: connect(id, {actor, view: true, send})
const viewer = createViewClient({document, send});
viewer.command({actor: 'beta', tick: hostTick + 6, move: [0, 1]});
viewer.entities();                             // [{id, generation, position, rotation}, …]
```

Who a connection is, and which actor it may drive, is the host's decision:
`connect(id, {actor})` binds it, and a command for any other actor is
`foreign`. Authentication, encryption, framing and rate limiting of the
transport stay outside.

## Messages

One object per message, `{"v": 2, "k": kind, …}` in UTF-8 JSON, or the same in
its compact form. Nothing else is defined, and unknown fields are refused, so
there is no room for a world checkpoint: commands, tick receipts, and states in
plain numbers cross.

| Kind | Direction | Content | Bound |
| --- | --- | --- | --- |
| `hello` | client → host | document digest, last confirmed tick, run if known, `at` | 256 B |
| `welcome` | host → client | run, host tick, oldest retained tick, window, `at` | 256 B |
| `cmd` | client → host | run, `{actor, tick, move, jump?}`, and up to four `before` it | 512 B |
| `need` | client → host | run, `from`..`to` receipts to send again, `at` | 128 B |
| `rcpt` | host → client | run, the tick receipt; `key` after a published state; `at` when it answers a `need` | `maxReceiptBytes` (65,536 by default) |
| `state` | host → client | run, document digest, a [visible state](#coming-in-late) | `maxStateBytes` (1 MiB by default) |
| `view` | host → client | run, tick, what changed around the viewer since `base` | `maxReceiptBytes` |
| `seen` | client → host | run, tick of the newest view it holds | 128 B |
| `refuse` | host → client | `version`, `document`, `run`, `evicted` or `oversize` | 128 B |

`at` is the clock of the one who asks, said back by the answer: a round trip is
measured on every request, and the answer to a second one is not taken for
that to the first.

`decodeMessage` never throws: it answers `malformed`, `oversize` or
`version`. A message of another version is reported as such before its kind
is looked at, and the host replies `refuse: version`.

Sequence numbers are the ticks themselves: a command names the tick it is
for, a receipt the tick it closes. Order, duplicates and gaps are read from
them.

**Compact form.** The first byte is `c3`, which no JSON text starts with, the
second the version. The rest is the value itself: one byte says what follows,
frequent words and small integers are that byte, a string met twice is its rank,
a number is kept to the bit (as a whole, a decimal of at most four digits, a
32-bit or a 64-bit float). The table stands at the top of `web/src/compact.js`.
A peer is answered in the form it writes. On the same 240 ticks of two walkers:

| Message | JSON | Compact |
| --- | --- | --- |
| command | 83 B | 30 B |
| receipt, two actors | 419 B | 106 B |
| state, two actors and a crate | 586 B | 203 B |
| request for receipts | 52 B | 21 B |
| greeting (a digest is most of it) | 106 B | 74 B |

## Run, history, resuming

- **Run.** The host names each start of the authority. A greeting that
  carries another run, or a confirmed tick the authority has not reached, is
  refused with `run`; so is a command stamped with another run, which is
  never queued. A client ignores receipts of a run it was not welcomed into.
  After `refuse` the session is over: start a new client.
- **History.** The host keeps the receipts of the last `history`
  ticks (256 by default, at most 4,096). One request is answered with at most
  `window` receipts, and one peer gets at most `resendsPerTick` per tick.
- **Resuming.** After `timeout` ticks without a message the client is
  `silent` and greets again, less and less often. Prediction stops one
  `window` ahead of confirmation. When the link returns, the host welcomes
  it and the client asks for the receipts it lacks, a window at a time. Receipts
  that arrive further ahead than its window are kept, up to `buffer`, and not
  asked for again.
- **A receipt over `maxReceiptBytes`** is not skipped: the tick has happened,
  so live peers are told `oversize` and closed.
- A transport whose `send` throws closes that peer only.

## Coming in late

`world.visible()` is the state of a world as anyone can read it: where every
actor and moving body is and how it moves, what was born, what is gone, by ID
and in plain numbers (`this.visible/1`). `createWorld(source, {visible})` builds
a world from it. Every world built from one state is the same to the bit; the
world that told it is not quite, for what its solver remembers of the last
contacts is not in it.

So the authority goes through its own state. `await host.keyframe()` publishes
it, and rebuilds the world of the host from it (`host.world` is then another
one). The next receipt carries the digest of that state: those who follow
compute theirs, go on only if it is the same, and rebuild likewise. A client
whose confirmed tick is older than the history is sent the last published state,
if the receipts since are still there, then a welcome; it ends on the checkpoint
of the authority like the others. Without such a state it is refused, `evicted`.

What is not a way in: a state of another document or of another run, one that
does not hold exactly what the document says a world holds (`state`), and one
that is not the state the authority went on from, be it by a millimetre or by a
tick (`desynchronized`, at the first receipt).

**What it costs.** Rebuilding forgets the grip of resting contacts: a crate at
rest wanders by less than 2 µm at each state, a pile of three by up to 9 µm. A
few states a minute are not seen; one at every tick would slide things by
centimetres. All bodies are awake after it. The time it takes is
[below](#cost).

## What lies around

With `areas`, a connection made with `view: true` is not sent the receipts. At
each tick it is told of the entities in the cells around that of its actor, or
of the place `connection.look([x, z])` gives, and of nothing else: by name when
they come into sight, then by how much they moved, in millimetres and
ten-thousandths of a quaternion. What it already sees is still told a quarter
of a cell (`keep`) further, so that one who walks along an edge does not blink.
Differences are told against the newest view the client has said it holds
(`seen`); a lost view costs nothing, and after 64 ticks without a word it is
told everything again.

It converges because it never adds up what it cannot check: **every view is the
state of the authority at its tick**, whatever was lost before. Sixteen walkers
and sixteen crates over links that lose 12%, repeat 10% and disorder: 3,745
views, each compared with the places of all entities at its tick. Everything
within reach is there, nothing beyond is, no coordinate is off by more than half
a millimetre.

Bytes sent by the authority at each tick, to all its peers, every walker
commanding, one walker and one crate every 16 m, cells of 8 m:

| Walkers | Everything to everyone, JSON | Compact | What is around, JSON | Compact |
| --- | --- | --- | --- | --- |
| 2 | 956 | 260 | 171 | 62 |
| 16 | 51,763 | 14,235 | 1,617 | 637 |
| 64 | 816,963 | 225,284 | 7,417 | 3,050 |
| 128 | 3,264,732 | 903,529 | 14,698 | 6,053 |

The first two grow with the square, the last two with the walkers: 47 bytes to
each at every tick, 2.8 kB/s at 60 Hz. Where 48 walkers stand within the same
cells, all concern all: 13,344 bytes against 125,136, which is what shorter rows
save and nothing more.

## A link that loses

Without `retry` and `patience`, both follow the link: a receipt that is missing
is given as long as late ones have taken, a request that is not answered is made
again after a round trip and four times its spread (doubling), or as soon as a later one is
answered, and where the measured loss would hold everything back for more than a
tenth of the time, the first requests are made two ticks apart. Against the
fixed delay that was the rule before (`retry: 4, patience: 3`), on the same draws, six runs of
2,000 ticks each, 10% of messages repeated:

| Link, each way | Loss | Sent again per lost receipt | Ticks behind, mean | 95% |
| --- | --- | --- | --- | --- |
| 0–1 tick | 2% | 1.21 → 1.20 | 1.3 → 1.2 | 4.2 → 2.2 |
| 2–5 | 2% | 2.67 → 1.35 | 4.8 → 4.9 | 11.5 → 11.8 |
| 8–12 | 2% | 7.88 → 1.44 | 14.8 → 15.8 | 31 → 33 |
| 1–10 | 2% | 18.66 → 1.59 | 8.4 → 9.8 | 16 → 22 |
| 0–1 | 12% | 1.26 → 1.26 | 3.6 → 2.7 | 10 → 8.2 |
| 2–5 | 12% | 2.34 → 2.25 | 9.8 → 10.0 | 18 → 20 |
| 8–12 | 12% | 5.65 → 2.87 | 27.7 → 29.3 | 38 → 44 |
| 1–10 | 12% | 4.92 → 2.54 | 13.7 → 18.7 | 24 → 36 |

On the link of the recorded trace below (2–5 ticks, 12%) the fixed delay was
already about right. Elsewhere it asked for what was only late. What the client
pays for asking less is to be at most five ticks further behind, on the most
uneven link.

A lost command is told again with the next ones: with `repeats: 2`, 2.1% of the
commands do not reach the world in time instead of 13.6%, for twice the bytes
upwards. The host counts it once.

## Other peers

`node web/scripts/session-peers.mjs` runs one authority in Node at 60 ticks a
second and three peers outside it, over the loopback:

- a page of a real Chrome that predicts its walker, over a WebSocket, compact;
- a second page that comes in at tick 330 of a run whose history is 128 ticks,
  by the state of tick 270, in JSON;
- a native client in Rust (`crates/session`, `session-peer`) over TCP, which
  drives a walker and is told what lies around it.

After 630 ticks and six published states, both pages end on the checkpoint of
the authority, to the bit, and the native client holds every entity around its
walker where the authority has it, to the half millimetre.

`this-3d-session` is the native side of the protocol: both forms of a message,
the digest of a document, and a client of the views. The two implementations of
the compact form are run against each other on 3,000 random values and 1,500
strings of noise: same text, same bytes, same refusals.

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

`cd web && node --test test/session*.test.mjs test/compact.test.mjs test/world-visible.test.mjs`
(31 tests, about a minute). One authority, two predicting clients with a real
Rapier world each, a crate both can push.

**Under a recorded trace** (2 to 5 ticks each way, 12% loss, 10% duplication,
and 50 ticks during which nothing reaches or leaves beta; 240 ticks of input,
1,538 messages of which 257 lost and 139 duplicated; requests at a fixed delay).
Replayed from its JSON text, the session is the same message for message: same
statistics, same predicted position at every tick, same final checkpoint, every
fate used. The trace's SHA-256 is pinned, and delivering a single receipt that
was lost changes the session.

| Quantity | alpha | beta (outage) |
| --- | --- | --- |
| Largest error of the predicted own position | 0.40 m | 0.33 m |
| Bound: what one window of full-speed motion can undo on each side | 2.13 m | 2.13 m |
| Same inputs with no reconciliation, largest / at the end | 0.57 m / 0.19 m | 0.66 m / 0.27 m |
| Commands sent / lost | 245 / 28 | 232 / 53 |
| Receipts lost on first sending / sent again | 34 / 94 | 76 / 146 |
| Rollbacks / ticks re-simulated | 69 / 439 | 74 / 455 |
| Inputs refused at the window | 2 | 51 |

After traffic stops each client's confirmed checkpoint equals the host's and
its predicted poses equal the authoritative ones; the uncorrected controls do
not come back. 56 commands arrived after their tick and 38 twice; every
command the authority applied was applied at the tick it named. The journal
replayed with no network gives the same checkpoint.

**Sizes**, JSON. Largest command 88 bytes, request 61, greeting 131, welcome 78,
receipt 439 for two actors. A checkpoint of this world is 10,673 bytes.
Per peer and tick: about 113 bytes up, 532 bytes down including resends.

**Resuming.** An 80-tick outage (window 32): silent after 31 ticks, input
refused at the window, then 78 or more receipts replayed in window-sized
requests and both clients equal the authority. With `history: 64` and no
published state the same outage ends in `refused: evicted` and nothing further
is applied.

**Coming in.** A client that connects at tick 500 of a run whose history is 64
ticks, over links that lose 12%, enters by the state of tick 480 (714 bytes in
JSON, 225 compact, where a checkpoint is 10,654), plays 167 ticks, and ends on
the checkpoint of the authority after eight more published states; so does the
one that was there from the start.

## Cost

`node web/scripts/session-cost.mjs --budget`, which CI runs. One crate per
walker, every walker commanding, on the runner named in its report:
GitHub-hosted ubuntu26, Intel Xeon Platinum 8370C at 2.8 GHz, 4 cores, 15.6 GB,
Node 24.24. Milliseconds, median and, for the rollback, the 95th in a hundred:

| Walkers | Tick | Rollback of 8 ticks | Published state, told and rebuilt | Host step with a view for each |
| --- | --- | --- | --- | --- |
| 2 | 0.16 | 1.1 (2.0) | 0.5 | 0.2 |
| 16 | 0.43 | 3.4 (5.7) | 1.3 | 0.7 |
| 64 | 1.2 | 10.2 (14.9) | 3.3 | 2.3 |
| 128 | 3.0 | 23.8 (27.7) | 6.0 | 4.6 |

A rollback restores the confirmed world and simulates again the eight ticks of
the lead. It is one whatever the number of receipts that were waiting. Up to
64 walkers it fits in a tick of 16.7 ms; at 128 it does not, on that machine:
one in a tick is a dropped frame, one at every tick is not played. How often it
is needed is [prediction](world-prediction.md#others)'s matter.

Controlled defects are replayed by CI
(`node scripts/check-controlled-defects.mjs --issue 174` and `--issue 313`):
version or size not checked, another run welcomed, obeyed or followed, an evicted
client welcomed, resends unbounded, a foreign actor accepted, a transport error
left uncontained, an oversize receipt skipped, lost receipts never asked for,
a trace overrun ignored, outages not injected, a late command queued, a
misprediction never corrected; a state not compared, a world not rebuilt from
it, a viewer told of the wrong cells or against the wrong view, a round trip
taken from the wrong request, numbers rounded by the compact form.

## Limits

- **A viewer predicts nothing.** It sees its own walker as late as the rest: a
  round trip and the lead of its commands. Prediction needs the receipts, hence
  everything.
- **Areas are square cells of the ground.** Height does not count, nor walls:
  what is near and hidden is told, so views are no protection against one who
  reads the messages. Everything told is told at every tick, at the same
  precision, near or not.
- **A published state is only for those who can read the whole world**, and it
  holds the authority up while it is made: see the cost.
- Requests follow the link, not its bandwidth: nothing slows down when a link
  is full. Losses are independent draws here; bursts were not measured, only a
  clean cut.
- Same build on both sides for those who run the world. Node 22 and 24 and
  Chrome agree to the bit; other browsers were not run. The native client
  follows views; it does not run the World.
- Every peer here is on the loopback. No encryption, no congestion, no
  address that changes.
