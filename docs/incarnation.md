# Incarnation: a character is not its body

`@this-rs/3d/incarnation` separates two things the engine used to hand over
as one. A **body** is an engine handle: an actor ID, or the ID of a dynamic
body with the generation the world holds. A **character** is an identity the
host keeps, bound explicitly to a world, a branch and one body at a time.
Changing the body is a new incarnation of the same character; a body taken by
someone else carries nothing over.

A controller — a rule outside the tick, a player, a model behind a harness —
never receives the world. It is handed a **ticket** and an observation, both
plain data, and answers with an intent. The world keeps stepping meanwhile.

```js
import {createCast} from '@this-rs/3d/incarnation';

const cast = createCast(world, {worldId: 'landing', branch: 'main', maxAgeTicks: 300});
cast.bind({character: 'mara', body: {actor: 'keeper'}, capabilities: ['move', 'speak']});
// {format: 'this.incarnation/1', world, branch, character: 'mara', incarnation: 1,
//  body: {kind: 'actor', id: 'keeper', generation: 0}, capabilities: ['move', 'speak'], boundAt: 0}

const turn = cast.begin('mara');             // {ticket, observation, heard} — JSON, frozen ticket
// … the answer may take seconds and cross a process boundary …
const queued = cast.submit(turn.ticket, {move: [1, 0], ticks: 60});
const {receipt, decisions, events} = cast.step();   // one world step per tick

cast.rebind('mara', {actor: 'relief'});      // incarnation 2: old tickets and the walk in progress are void
```

## Contract

- **Binding.** `bind`, `rebind`, `release`. One body per character, one
  character per body. `incarnation` counts the bodies a character has had on
  this branch; a released character keeps its count. A dynamic body is bound
  with the generation the world holds (`rigidBodyReference`); an actor has
  generation 0, since the world never retires one.
- **Capabilities** are the host's grant per incarnation: `move` and `speak`
  for an actor, `push` for a dynamic body.
- **Ticket.** `{format: 'this.ticket/1', id, world, branch, character,
  incarnation, body, observedAt, capabilities}`. It survives
  `JSON.parse(JSON.stringify(…))`. The cast validates what comes back against
  what it issued, field for field, whatever the order of its keys (another
  language's JSON writes them sorted); a missing, changed or extra field is a
  forgery.
- **Intents.** `{move, ticks?, target?}` (a bounded walk, through
  [`@this-rs/3d/decisions`](world-decision-witness.md) and its drift checks),
  `{say: {to, text}}`, `{push: {force?, torque?, ticks?}}`, or `{}` to do
  nothing.
- **Refusal is an event, never an exception.** `submit` returns `{status:
  'rejected', reason}` with one of: `invalid-ticket`, `foreign-ticket`
  (another world or branch), `unknown-ticket`, `forged-ticket`,
  `already-used`, `superseded`, `stale-incarnation`, `stale-body`, `expired`
  (older than `maxAgeTicks`), `over-budget` (longer than `maxMillis` on the
  host's clock), `not-permitted`, `invalid-intent`, `unknown-listener`,
  `out-of-reach`, or a reason of the decision scheduler (`actor-moved`,
  `target-not-observed`, `target-changed`). A refused ticket is spent.
- **Speech.** `say` is accepted only for a listener whose body was in the
  speaker's observation when the ticket was issued. It is delivered with the
  next step as `{kind: 'said', seq, tick, from, to, text}`; the listener gets
  it once, in `heard`, at its next turn. Speech is not a world command: the
  world is bit for bit the one where nobody spoke.
- **One world step.** `step(manual, options)` carries the host's commands,
  the walks and pushes in progress, and delivers speech. `options.step` routes
  it through a [module host](world-modules.md), so a rule module and a
  ticketed character share the tick. If the world refuses the batch, plans,
  module state and world are as they were.
- **Decision budget.** Nothing in `step` waits for a ticket. The age of an
  answer is counted in ticks, and optionally in milliseconds on a clock the
  host supplies.
- **Checkpoint.** `checkpoint()` is the identity table: `{format, world,
  branch, tick, sequence, tickets, characters}`. Restored on the world of the
  same tick, each character keeps its incarnation **if the world still holds
  that very body**; otherwise it is listed in `missing`, known and unbound.
  Tickets and plans are not saved: after a restart a controller starts a new
  turn, and a ticket from before is `unknown-ticket`.

## Verified

`cd web && node --test test/incarnation.test.mjs` (6 tests):

- **A slow answer on plain data.** The ticket and the observation go through
  JSON; the world advances 40 ticks while the answer is on its way; the walk
  is committed at tick 40 from an observation of tick 0 and ends 30 ticks
  later, one metre on. A cold world replays the journal with no cast.
- **Thirty-eight refusals**, each leaving checkpoint and journal identical: a
  malformed ticket, a ticket of another branch or world, an unknown one, eight
  forgeries (more or fewer capabilities, another character, incarnation, body
  or tick, an extra field in the ticket or in its body), a capability not
  granted (speech, push), fourteen malformed intents,
  a target that was not observed, a superseded ticket (for a walk, a wait and
  a speech), a ticket used twice, a decision over its wall-clock budget, and
  two answers 31 ticks old against a limit of 30 (a walk and a wait). The
  same ticket with its keys sorted is accepted.
- **Another body, the same identity.** A 60-tick walk is in progress and a
  ticket is waiting when the host rebinds: incarnation 2, the waiting ticket
  is `stale-incarnation`, the walk is stopped with that reason at the next
  step and the body left behind stands still. Someone else taking that body
  is a first incarnation. A drone the host gives birth to is bound with the
  generation the world reports; its pushes carry that generation; retired by the host, its plan stops with
  `stale-body`, the waiting ticket is refused, no turn can begin, and the
  same character goes on in an actor as incarnation 2.
- **Speech.** Said to a visible listener: one event, heard once by her only.
  To a body behind the wall: `out-of-reach`. To an incarnation that ended
  before the tick: not delivered. World checkpoint and journal equal a twin
  world where nobody spoke.
- **Restart.** World from its snapshot, cast from its table: same
  incarnations, ticket numbers and speech sequence go on, the ticket and the
  walk that were in flight are gone. A table of another world, branch or tick
  is refused. On a world of the same tick where the drone was never born, its
  character comes back unbound and its next body is incarnation 2.
- **With a module host.** A rule module and a ticketed character command two
  actors in one step; a step the world refuses leaves both untouched; the
  journal replays cold.

Thirty controlled defects are in `scripts/controlled-defects.json`
(`--issue 190`).

## Limits

- **Trusted host, one process.** The cast is ordinary JavaScript. A ticket is
  data, not a capability token: it cannot be forged *into* this cast, but
  nothing here authenticates who submits it. That is the host's transport.
- An actor's generation is always 0: the world neither retires nor gives
  birth to actors, so a character that must come and go needs another actor
  or a dynamic body.
- A body-kind incarnation observes only its own pose, and cannot speak or be
  spoken to.
- Speech is a string between two characters in sight. No hearing range other
  than sight, no broadcast, no overhearing.
- A walk can be stopped by a spurious `blocked` tick on open ground
  ([#340](https://github.com/this-rs/this-3d/issues/340)); the decision event
  says `blocked`, and a controller must look at where it stands before
  concluding there is an obstacle.
- Web/Node only.
