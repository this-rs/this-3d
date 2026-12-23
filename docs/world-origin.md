# A frame that moves: a world of any size, in single precision

The physics keeps places in single precision, and a slow body loses its pace
a few hundred metres from the origin already
([how far a world may reach](world-position-range.md)). So the frame of a
world can be put elsewhere while it runs, near whoever moves:

```js
world.step(intents, {origin: [12_000, 0, -3_400]});   // whole metres, from where the document has its own
world.origin;                                         // [12000, 0, -3400]
world.pose('rover').position;                         // told from there
```

Nothing moves. Every place that the world tells or is told is from then on
counted from the new origin: poses, queries, events, births, commands.
`position[k] + world.origin[k]` is a place of the document.

[`createCellStreams`](cell-publication.md) does it by itself, with
`recentre: {beyond: 256}`: once whoever is followed is farther than that from
the frame, the frame goes to them.

## Contract

- **An origin is three whole numbers of metres**, within ten million of where
  the document has its zero (`ORIGIN_LIMIT`). Anything else is refused with
  the whole step.
- **It comes first.** What is asked for in the same step is told from the new
  origin: a birth, a grid, a goal. The receipt says `origin` when it was asked
  for, and in every later tick until the frame is back where it began.
- **What moves by itself** goes by the difference between the two origins,
  with its speeds. What sleeps goes on sleeping. Joints, contacts, sensors and
  carried bodies notice nothing: no zone sees anyone come or go.
- **What does not move by itself** stands where it was told, computed again
  from the document or from its birth: after a thousand moves of the frame it
  is, to the bit, where one move would have put it.
- **It is an input.** The journal has it, a replay does it again, a prediction
  replays it, and a checkpoint or a visible state carries it.
- **Bounds stay local.** A dynamic body may be born within 1,000 m of the
  frame, a fixed one within 32,768 m.
- **`simulation.belowWorld`**, the height under which what falls leaves the
  world (−4 m unless the document says), is a height of the document, wherever
  the frame is.

Who reads a world together with its document follows by itself:
[navigation grids and routes](world-navigation.md) and
[walkable surfaces](world-navmesh.md) are given and answered in the terms of
the document; [`resolveNodePoses`](entities.md) tells every node from the
frame, as poses are; a [session](world-session.md) tells its viewers
places of the document, so that nobody jumps on their screen;
`SceneMotion.shift(by)` moves what a view interpolates between.

The layer below has the same act: `PhysicsWorld.rebase(origin, placeOf?)`.

## Why it is exact

A whole number of metres is subtracted from numbers in single precision. As
long as the result is not finer than the numbers it comes from, nothing is
lost, and coming back gives the same bits. What did lose something is what the
backend remembers in the terms of the world:

- **Contacts that it reuses.** For two solids that hardly moved one past the
  other, Rapier keeps last step's contacts, and with them the place in the
  world of those on what does not move. After a move of the frame a door
  pressed against its stop was pushed 34 times too hard for a step (19.5
  instead of 0.57 N·s). Every collider of a moving body is therefore given
  again to its body, which has its contacts found anew.
- **Sleep.** Refreshing the queries wakes bodies. Those that slept are put
  back to sleep.

## Measured

`cd web && node --test test/world-origin.test.mjs`, and
`test/cell-streams.test.mjs` for the last two rows.

| Question | Answer |
|---|---|
| The same scene, crates, a hinge, a rider, a walker, a zone, in worlds that begin up to 9,999,360 m apart, over 240 ticks and two moves of the frame | the same 247,935 numbers, to the bit |
| An actor runs 3 km over tiles, its frame following every 128 m | never in the air; the ground under it is told within 4 µm of its heights, at the end as at the start |
| A free body at 1 cm/s for ten seconds, 64 km out, its frame near it | 0.996 of its way; at 1 km from its frame, 1.46 times its way |
| A stack at rest, a pendulum, a crate on a lift, a body in a zone | nothing moves, no event, and the stack goes on sleeping |
| A checkpoint, a journal, a visible state, taken before and after | the same world, to the byte |
| A ball driven 3.1 km at 32 m/s over 392 tiles laid ahead, its frame moved twelve times | the same place at each of 6,300 ticks, to the bit, as over all the tiles at once |
| The same journey in the native runner | the same numbers, to the bit |

What a move costs, beside the step it comes with (`node scripts/cell-cost.mjs`,
Intel Xeon at 2.10 GHz, Node 22):

| Bodies that move | Tiles | |
|---|---|---|
| 1 | 25 | 0.08 ms |
| 240 | 25 | 2.9 ms |
| 240 | 400 | 3.5 ms |

## Limits

- **One frame for a world.** Two players ten kilometres apart in one world
  cannot both be near it: whoever is a kilometre from the frame has the
  precision of that distance. They need a world each, or to be slow nowhere.
- **When to move it is the host's choice**, and part of what happens: two runs
  whose frames move at different ticks are two runs. They part by the rounding
  of single precision, as they would for any other input.
- **A body born by its document** a kilometre out is still refused by the
  document: its scene is bounded at ±1,000 m. What is farther is
  [published](cell-publication.md) by a host.
- **Rendering is not moved for you.** Put what you draw where the world says
  it is; what stays where the document has it goes in a group at
  `-world.origin`.
