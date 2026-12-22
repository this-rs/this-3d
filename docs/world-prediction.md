# Input scheduling and client-side prediction

`@this-rs/3d/prediction` adds the two halves that sit either side of a
transport the engine does not own:

- `createInputHost(world, {actors, maxLead})` queues commands addressed to a
  tick and applies them when the authoritative world reaches it.
- `createPredictedClient({createWorld, source, actor, window, others})` predicts
  local input ahead of the authority and reconciles when receipts arrive.

```js
// client
const command = client.input([1, 0]);          // predicts one tick
if (command) send(command);                    // {actor, tick, move}
await client.receive(receiptFromHost);         // any order, duplicates allowed
client.pose('alpha');                          // predicted
for (const tick of client.missing()) askAgain(tick);

// host
host.submit(commandFromClient);                // 'accepted' | 'stale' | 'early' | 'duplicate' | 'unknown'
broadcast(host.step());                        // the tick receipt
resend(host.receipt(tick));                    // from the journal
```

## What crosses the boundary

Commands and tick receipts: plain JSON that a host can inspect, sign or
filter. Their versioned wire form, resends, runs, resuming and coming in late are
in [sessions](world-session.md). No physics checkpoint is ever sent. A client
holds the same world document and reproduces the authority by replaying receipts,
from the beginning of the run or from a visible state the authority went on
from: `client.adopt(state)`, then the receipts that follow.

## Rules

- **A late command is refused.** A command for a tick the host has passed is
  `stale`; it is never applied at a later tick. Commands more than `maxLead`
  ticks ahead are `early`, a second command for the same actor and tick is a
  `duplicate`, and an actor the host was not created for is `unknown`.
- **Receipts are applied in tick order.** Early receipts wait (at most
  `window` of them), duplicates and already-confirmed ticks are counted and
  ignored, and a receipt further than `window` ahead is dropped.
- **Every receipt is checked.** The client replays the receipt's commands on
  its confirmed world and compares the result with the receipt. A difference
  means this build cannot follow that authority: the client becomes
  `desynchronized` and refuses further use. Node and browsers are not assumed
  to agree bit for bit; this is where a disagreement surfaces.
- **Reconciliation.** If the receipt equals what was predicted for that tick,
  nothing else happens. Otherwise the predicted world is rebuilt from the
  confirmed state and local input still pending is replayed over it: once for
  all the receipts that were waiting for one.
- **Bounded lead.** Prediction stops `window` ticks ahead of confirmation:
  `input` returns `undefined` and predicts nothing until receipts arrive.
- **Reconnection** is a replay of the missed receipts from the host journal.
  The journal keeps the world's `journalLimit` receipts (1,024 by default);
  beyond that a client needs a [published state](world-session.md#coming-in-late).

## Others

A client knows its own input and not that of the others. With `others: 'still'`
(the default) they are predicted to stand; with `others: 'repeat'`, to go on
with the last move a receipt gave them. Either way the authority has the last
word. Two walkers, 3 to 4 ticks each way, 1% loss, 300 ticks:

| The other player | Predicted | Predictions made again, of 660 receipts | Ticks simulated again | Shown, on average, away from where it is |
| --- | --- | --- | --- | --- |
| holds a direction for 37 ticks or more | still | 591 | 3,527 | 0.19 m |
| | repeating | 77 | 207 | 0.03 m |
| turns a stick all the time | still | 591 | 3,527 | 0.23 m |
| | repeating | 594 | 3,547 | 0.06 m |

A move that changes at every tick is never quite the last one: as many
predictions are made again, each much nearer.

## Measured

`cd web && node --test test/prediction.test.mjs test/session-links.test.mjs`
(9 tests, about 20 s). A
seeded link model adds 2 to 5 ticks of delay each way, 12% loss and 10%
duplication, which also reorders. One host, two clients, one real Rapier
world each, a shared crate both can push, 360 ticks, others still:

| Quantity | alpha | beta |
| --- | --- | --- |
| Largest error of the predicted own position | 0.20 m | 0.20 m |
| Same inputs with no reconciliation (control) | 0.49 m | 0.54 m |
| Largest lead over confirmation | 17 ticks | 18 ticks |
| Rollbacks / matched receipts | 173 / 21 | 191 / 30 |
| Ticks re-simulated | 1,519 | 1,695 |

106 commands and 107 receipts were lost, 65 messages duplicated, 7 commands
arrived stale and 61 duplicated at the host. After traffic stops, each
client's confirmed checkpoint equals the host's and its predicted poses equal
the authoritative ones exactly; the uncorrected control stays more than 0.2 m
away. The host journal replayed with no network reproduces the same
checkpoint. Largest command: 46 bytes of JSON; largest receipt: 393 bytes.

On a clean link own prediction is exact after the first command, and a
client alone in a world confirms 120 receipts with no rollback.

Nine injected defects (no reconciliation, stale command applied late, stale
receipts re-applied, receipts not verified, pending input not replayed,
unbounded lead, unbounded receipt buffer, receipts applied in arrival order,
duplicate commands accepted) each make the test fail.

## Limits

- **Cost.** A rollback restores a whole world from a checkpoint and simulates
  the lead again. It is measured on a named machine in
  [sessions](world-session.md#cost): it fits in a 60 Hz tick up to 64 walkers
  and as many crates with a lead of 8 ticks, and does not at 128.
- Another player's input is guessed, not known: `repeat` is right until it
  changes, and seen late when it does.
- Actor intents only. Host wrenches, births and removals are replayed from
  receipts but cannot be predicted by a client.
- No smoothing of corrections and no clock synchronisation. The pose
  snapshot/delta producer in [replication-authority](replication-authority.md)
  is a separate, render-only path.
- Same build on both sides in every test: Node and Chrome were run against each
  other, other browsers and a native World were not.
