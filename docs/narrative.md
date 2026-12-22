# Narrative: who a character is, and what it remembers

`@this-rs/3d/narrative` holds the two things about a character that are not
in the world: what the **story** says it is and knows, and what it
**remembers**. Both belong to the host. Nothing here calls a model, and the
engine runs without this module, without a store, and without Obrain.

```js
import {createStory, createMemoryHost, createObrainMemoryStore, createLayeredMemoryStore, createNarrativeHost} from '@this-rs/3d/narrative';
import {createCast} from '@this-rs/3d/incarnation';

const story = createStory({format: 'this.story/1', id: 'ferry', revision: 3,
  chapters: [{id: 'dusk', facts: [{id: 'gate-road', text: 'The road east goes through the gate.'}]}],
  characters: [{id: 'mara', profile: {version: 2, name: 'Mara', role: 'gate keeper'}, knows: ['gate-road']}]});
// db is an @obrain-db/js database the host opened; omit `store` and memory is `absent`.
const memory = createMemoryHost({world: 'landing', campaign: 'dusk-run', branch: 'main',
  store: createObrainMemoryStore(db), characters: ['mara', 'noor']});
const host = createNarrativeHost({cast, story, memory, chapter: 'dusk', contextBytes: 8192});

const context = await host.turn('mara');            // everything she may know, as JSON within the byte budget
const decision = host.decide(context.ticket, {intent: {move: [1, 0], ticks: 60},
  notes: [{class: 'memory', text: 'The east gate is shut.', source: context.memory.attested[0].id}]});
host.step();                                        // once per tick; never waits for a store
await host.flush();                                 // publish the outboxes, outside the simulation loop
```

## The story is game data

`createStory` validates a versioned story: chapters of canonical facts, and
per character a versioned profile and the facts it knows. `brief(character,
{through})` is what a controller is told: the profile and the facts this
character knows in the chapters up to `through`. A profile has five fields
and no free one.

## Memory: one space, four classes, one anchor per record

- **Space.** `this.memory/1/<world>/<campaign>/<branch>/<character>`,
  provisioned when the host starts, for the listed characters only. `open` of
  anyone else throws: there is no default space. The store is never handed
  out, and a turn context names no other space.
- **Classes that never mix.**

  | Class | Kinds | Written by | From |
  | --- | --- | --- | --- |
  | `attested` | `percept`, `decision`, `body` | the host | an observation, an accepted decision (with its intent and how it ended), a body taken |
  | `dialogue` | `said`, `heard` | the host | accepted speech; the text is what was said, not that it is true |
  | `memory` | `note` | a controller | its own summary; may cite a record |
  | `hypothesis` | `note` | a controller | its own guess |

  A controller can only write notes, only with an accepted decision, and a
  note is never promoted. A note may cite a `source`: the ID of an attested or
  dialogue record **of the context of that very turn**. An invented source
  refuses the whole answer (`unsourced-note`). In later contexts the note
  comes with `source: {id, class, kind, tick}` if the space still holds the
  record, `{id, missing: true}` if not.
- **Anchor.** A record's ID is `<space>/<incarnation>/<tick>/<kind>/<ordinal>`.
  Writing the same event again stores nothing (`kept`); another fact under
  the same anchor is refused, in the outbox and by the store. Records are
  ordered by a fixed-width key of tick, incarnation, kind and ordinal, unique
  in a space, so that two incarnations recording in the same tick never tie.
- **Outbox.** Records are queued in the tick that produced them, in a bounded
  outbox (256 by default; a full one throws, it never drops). `flush`
  publishes it later. Recall returns store and outbox together, an unpublished
  record being marked `durable: false`.
- **Recall** is per class, newest first, through the tick of the turn's
  observation: a world taken back to an earlier tick on the same branch is not
  handed its own future.
- **Status.** `bound`; `absent` when no store was provisioned (turns run and
  say so); `lost` when the store failed (the outbox keeps what was not sent,
  the error is in every answer); `resumed` when an outbox came back from a
  checkpoint and is not published yet.
- **Store.** Three methods, `put`, `get`, `recent`. `createMemoryStore()` is
  in the process; `createObrainMemoryStore(db)` uses an `@obrain-db/js`
  database the host opened, through two fixed queries filtered on the space
  (`CharacterMemory` nodes), with a checkpoint before each write is reported.
  No schema is discovered and no query comes from a controller.
- **Segments.** `createLayeredMemoryStore({earlier, current})` reads several
  stores as one and writes only the last. It is for a base a later session
  can reopen for reading but not for writing: each session writes its own
  segment over the closed ones. A record an earlier segment holds is kept
  there, never copied; another fact under its anchor is refused, whichever
  segment holds it. With no `current`, a write fails and memory is `lost`.

## Restart: two saves, not one transaction

`host.checkpoint()` returns `{cast, memory}`: the identity table and the
outboxes, to save next to a world checkpoint. The store commits on its own
schedule. After a crash between the two, the saved outbox is published again:
what the store already has is `kept`, the rest is `published`, and the report
says `resumed: n`. Nothing here claims a distributed transaction; the outbox
is the bounded journal the publication is replayed from.

## One turn for a rule, a player or a model

`turn(character)` → `{format: 'this.turn/1', ticket, observation, heard,
brief, memory, budget}`. It is JSON. `budget.bytes` is its size; over
`contextBytes`, the oldest remembered records are dropped, longest class
first, and `budget.trimmed` says how many. `decide(ticket, {intent, notes})`
returns the cast's decision event. `metrics()` gives, per character: turns,
context bytes, decisions by outcome, the delay of an answer in ticks and on
the host clock, and records queued, published and kept.

## Verified

`cd web && node --test test/narrative.test.mjs` (8 tests), on the landing of
`web/support/story-fixture.mjs`: a gate shuts the way east; Mara walks into
it, Noor goes to the shed.

- **Story.** Briefs per chapter and per character, copies, twelve refusals.
- **Spaces and anchors**, on the in-process store and on the Obrain adapter
  over a binding double: the same event twice is queued once and stored once;
  a conflicting fact is refused in the outbox, after publication and in the
  store; classes are separate; recall is bounded, ordered and stops at the
  tick asked; another character, branch, campaign or world sees nothing; an
  unprovisioned character has no space.
- **Obrain adapter.** Exactly two query shapes, both filtered and
  parameterised; one checkpoint per write, again on a retry; a row altered in
  the base is refused when read.
- **Segments.** Two closed segments that refuse any write and an open one:
  read as one, newest first, bounded as one; of three records queued, the one
  that is new goes to the open segment and the two that closed segments hold
  are `kept` there; a conflicting fact under an anchor of a closed segment is
  refused; with nothing open, a write is `lost` aloud.
- **Loss and resumption.** With no store: `absent` everywhere. A store that
  fails after two writes: `lost`, three records pending, all five still
  recalled, the unpublished ones marked. The outbox refuses a seventh pending
  record. Saved while the store is down and resumed in a new host, with one
  record the store had in fact committed: `published: 5, kept: 1, resumed: 6`.
  Published a second time from the same save: `published: 0, kept: 6`.
- **A turn.** Context shape, byte count, no other space named; an answer 25
  ticks and 1.2 s late is accepted and measured; seven malformed or unsourced
  answers and one decision overridden by the host leave no record.
- **Two characters, one obstacle.** Mara's note cites the decision that
  stopped her at the gate, and the record is in her space with the intent she
  had; her guess is kept apart. Noor never stood within five metres of the
  gate and holds nothing about it. Told by Mara within sight, she has it as
  `dialogue` and as her own `hypothesis`, never as `attested`. Then the world
  is taken back to tick 100 on the same branch: Mara's context holds nothing
  later than 100. The recorded answers are played again with no rule and no
  model: the store does not grow, every record is `kept`, and the world ends
  bit for bit where it did. Answered differently on the same branch, the
  store refuses the conflicting record and memory is `lost`.
- **Budget.** With 2,200 bytes, older records are dropped and counted, and
  the percept of the turn is the last to go; a character with no space gets
  `absent`.

Forty-seven controlled defects are in `scripts/controlled-defects.json`
(`--issue 190`).

## Limits

- **The host is trusted; so is the store.** Records are checked for shape,
  space, order and anchor when read. A store that returns a well-formed lie
  is believed.
- One writer per database handle. No cross-process lock.
- The Obrain Node binding the recipe was run with (`obrain-db/obrain` at
  `fc29796c`) reopens a base that holds properties for reading, not for
  writing. A campaign that spans processes therefore writes one segment per
  session; a single base reopened for writing is not shown.
- Recall is by recency within a class. No search, no embedding, no summary:
  a fact scrolls out of a small context unless a note keeps it. In the
  fixture a rule that read the attested event directly forgot the gate after
  six newer records; it goes by its cited note instead.
- The same branch must not be played two ways. The store detects it as a
  conflict on the first diverging record; the host must fork a branch.
- A divergent future is detected, not garbage-collected: records later than
  a restored tick stay in the store.
- Notes are text. Nothing checks that a note says what its source says.
- No model was called: see [the NPC recipe](npc-recipe.md) for the scripted
  run, the harness turn and the conditions of the separate model trial.
- Web/Node only.
