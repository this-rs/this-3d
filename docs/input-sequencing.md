# Host-owned fixed-tick input sequencing

The Rust `this_3d_world::input::InputQueue<T>` admits typed inputs before a
host's authoritative simulation step. It does not expose a wire API or let
peers move objects directly. It complements `StateAuthority`, which publishes
render poses only after the actual simulation committed.

1. For a fresh run, give the queue its unique world ID, last committed tick,
   and an admission window of 1–32 ticks ahead (at the engine's 60 Hz clock).
2. The host resolves a sender to an admitted entity and its current incarnation,
   validates the game payload, and grants that entity a lease through an
   inclusive expiry tick. The binding is not a credential; never reconstruct
   it from peer claims. A reconnect or handoff grants a fresh lease, even for
   the same entity/incarnation. Replacing or revoking a lease drops its
   pending inputs. The host revokes or replaces on despawn and reassignment.
3. `submit` takes the host's lease, target tick and payload. The first accepted
   input for an entity/tick wins. Later retries and different same-slot
   payloads report `Occupied`. Stale, too-distant, wrong-run, expired and
   revoked submissions do not alter an accepted input or tick.
4. `advance` calls the host once for the exact next tick with the pending
   inputs sorted by entity ID. Missing input is absent, never repeated. If
   the host refuses the step, the queue keeps the tick, inputs and leases so
   the host can retry; the host must also leave its own simulation unchanged
   on failure. Only after success does the queue emit its owned receipt.
   The host may then publish the accepted sim state via the pose authority.

The clock, simulation, identity policy, payload constraints, prediction and
transport remain host responsibilities. Use a fresh world ID when rebuilding
the queue: generation counters are local and leases are not persistent. Up to
128 live leases and 32 future ticks mean at most 4,096 pending input entries,
not a bound on application memory or allotted network traffic. Expired
leases release their slots after the joined tick commits. The successful
receipt is the canonical ordered input log; competing inputs for a single
slot are resolved by arrival order, so replay the receipt, not the original
packets. No resimulation, rollback of host effects, latency compensation or
automatic lease persistence is supplied.

## Acceptance

Run `cargo test --locked -p this-3d-world --test input`. The same two game
entities receive a fixed virtual loss/delay/duplication schedule with two
arrival orders for distinct slots. The test compares typed committed receipts,
recomputes outputs from the receipt log, and propagates the committed poses
through independent pose authority and client state. Additional controls cover
handoff, late/out-of-window inputs, host refusal and saturation. No sockets,
live users, browser runtime, or gameplay physics qualification is required.

## Local digital action sampling

The optional headless JavaScript subpath `@this-rs/3d/input-actions` is upstream
of the host's queue. It maps host-normalized keyboard, gamepad and touch digital
controls to logical actions, without polling devices or touching the world.
The host supplies stable per-device IDs, delivers events in order, and calls
`sample(tick, events)` once per increasing tick. Digital events carry the focus
epoch captured at collection (initially 0). The host supplies focus changes
explicitly; every actual focus transition increments the epoch and drops all
held inputs. Unfocused, stale-epoch and unbound reports are ignored. Device
disconnects must be normalized by the host to releases, or to a focus reset.

Each receipt has sorted held actions and net pressed/released edges relative
to the previous sample. Two held controls can own the same action, and a
same-tick handoff does not falsely release it. Repeats are idempotent. A pulse
pressed and released entirely inside one tick is not retained, unless the
sampler is made with `{pulses: true}`: it is then told as pressed and released
in the same receipt, and held in none. A menu wants that; a screen reader and a
light tap both strike a key for less than a frame.
Malformed events or budget overflow reject the entire sample with its tick
still available. A sampler holds at most 256 bindings, 256 events per tick and
256 live device/control slots, digital and analog together. No browser
bindings, input accessibility UI, host queue integration or transfer of state
across sessions is implied.

### Rebinding

`sampler.rebind(bindings)` replaces the whole table at once and returns the
new epoch. It is an epoch boundary like a focus change: every held control is
released at the next sample, events stamped with the earlier epoch are
ignored, and a control that is still physically down must be pressed again
before it counts under its new meaning. The new table is validated in full
first; an invalid one leaves bindings, epoch and held input unchanged.

### Axes

A binding carries either an `action` or an `axis`, with an optional `scale`
in [−1, 1] (not zero, default 1):

```js
const sampler = createInputActionSampler([
  {kind: 'keyboard', control: 'KeyD', axis: 'move.x'},
  {kind: 'keyboard', control: 'KeyA', axis: 'move.x', scale: -1},
  {kind: 'gamepad', control: 'LeftX', axis: 'move.x'},
  {kind: 'gamepad', control: 'LeftY', axis: 'move.z'},
], {deadzone: 0.2});
const {axes} = sampler.sample(tick, [{type: 'analog', kind: 'gamepad', device: 'p1', control: 'LeftX', value: 0.6, epoch: 0}]);
world.step([world.actor(id).intent(axesToMove(axes, 'move.x', 'move.z'), world.tick)]);
```

- An `analog` event carries a deflection in [−1, 1]. A digital control bound
  to an axis counts as 1 while down. An analog event on a control bound to
  an action is ignored: there is no threshold here.
- The deadzone applies to each analog control: a deflection at or inside it
  reads zero and the rest is rescaled so that full deflection still reads 1
  (`0.6` with a `0.2` deadzone reads `0.5`).
- An axis is the sum of its live controls times their scales, clamped to
  [−1, 1], so opposite keys cancel and a key plus a stick saturates. The sum
  does not depend on the order of events within a tick.
- A receipt lists every declared axis in name order under `axes`. A sampler
  with no axis binding returns the earlier receipt shape, without `axes`.
- `axesToMove(axes, x, z)` clamps two axes to the unit disc, which is the
  shape of a world actor intent; an unnormalized diagonal is refused by the
  world.

`cd web && node --test test/input-axes.test.mjs` plays one intent as a
keyboard, a gamepad and a touch trace: the three give identical receipts,
identical world receipts and checkpoints for a driven actor, and the actor
ends at the analytic position (40 ticks straight, 40 on the normalized
diagonal) to 0.1 mm. It also covers the deadzone arithmetic, summing and
clamping, focus loss, rebinding with an invalid table, the shared 256-slot
budget, and an unfocused sampler leaving a world identical to an idle one.
Ten injected defects in the sampler each make these tests fail.

Not covered: response curves, per-control deadzones, radial deadzones across
two axes, chords and sequences, hold or tap timing, analog-to-action
thresholds, device hot-plug policy, and any native device API.

### With a real device

`web/examples/devices/` is a page that asks for eight steps, one at a time —
two directions, a strike, two directions, a strike, then two controls together
— on a touch screen, a gamepad (which ends with the left stick pushed all the
way) or a keyboard. It takes the browser's own events and nothing made by a
script, and compares the actions, their order and the focus that follows them
with the same steps injected as a trace (`trial.mjs`). A report can be copied
at the end. `node scripts/devices-browser.cjs` tries the page with Chrome's own
touches, two fingers included, its keys, and a made-up gamepad.
