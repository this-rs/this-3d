# NPC recipe: two characters, one obstacle, a restart, another body

This page is the map of [#190](https://github.com/this-rs/this-3d/issues/190):
which public module answers which sentence of the issue, how the recipe is
run, what was measured, and what is not shown. The engine runs without any of
this: no harness, no Obrain, no model and no renderer are dependencies of
`@this-rs/3d`.

## Public modules, and what is only an example

| | Where | For |
| --- | --- | --- |
| Public | [`@this-rs/3d/compositions`](compositions.md) | versioned prefabs: door, object, vehicle, character; pinned parts, assets by revision, sockets, ports |
| Public | [`@this-rs/3d/entities`](entities.md) | instances born whole at a tick, or not at all |
| Public | [`@this-rs/3d/modules`](world-modules.md) | the host's logics, shared between objects through typed ports |
| Public | [`@this-rs/3d/incarnation`](incarnation.md) | character identity ↔ branch ↔ body; tickets; speech |
| Public | [`@this-rs/3d/narrative`](narrative.md) | versioned story; memory spaces; stores (process, Obrain, segments); `turn → decide → step` |
| Example | `web/support/story-fixture.mjs` | the landing, the story, the rules of Mara and Noor |
| Example | `web/examples/npc-story/recipe.mjs` | act one, act two, the negative controls |
| Example | `web/examples/npc-story/run.mjs` | the recipe on a real Obrain base, one process per act |
| Example | `web/examples/npc-story/trial.mjs` | the separate model trial and its report |
| Example | `examples/npc-story/harness/` | one turn of a character through the real `this-harness` loop |

## Where each boundary is

```
 world  ──step/pose/observe──  cast  ──ticket + observation (JSON)──▶  controller
   │                            │    ◀──────── intent (JSON) ────────   rule │ player │ harness + model
   │                            │
   │                      narrative host ── records (anchored) ──▶ outbox ──▶ store
   │                            │                                              process │ Obrain │ segments
   └── journal of receipts ─────┴── replays with none of the above
```

- The **world** imports neither the cast, nor the story, nor a store.
  `web/test/npc-recipe.test.mjs` reads the import graph of `web/src`:
  `narrative.js` imports nothing, `incarnation.js` imports the decision
  scheduler, nothing imports either of them, and no dependency of the package
  names a database, a harness or a model provider.
- A **controller** receives one JSON context and returns one JSON answer. The
  harness process of the example is handed nothing else over its stdio
  bridge: no world handle, no database, no query, no secret.
- The **store** is reached through three methods and, for Obrain, two fixed
  queries. A controller never names a space or a query.
- A **replay** needs only the journal: a cold world reproduces every receipt
  of both acts with no cast, memory, Obrain, model or renderer.

## Run it

```sh
# 1. In CI, on the combination with main: the recipe on a binding double, and the modules it uses.
cd web && node --test test/npc-recipe.test.mjs test/narrative.test.mjs test/incarnation.test.mjs test/composition-runtime.test.mjs
node scripts/check-controlled-defects.mjs --issue 190      # from the repository root

# 2. On a real Obrain base, and 3. through the real harness: see examples/npc-story/README.md.
THIS_3D_OBRAIN_BINDING=/abs/obrain/index.js node web/examples/npc-story/run.mjs \
  --harness "$PWD/examples/npc-story/harness/target/debug/npc-harness-fixture"
```

The CI of this repository builds neither Obrain nor the harness. Steps 2 and
3 were run by hand on the commit that added this page; their output is
quoted below and in [the example's README](../examples/npc-story/README.md).

## What the recipe shows

The scene: a gate shuts the way east. Mara (body `keeper`) wants the east
road; Noor (body `porter`) goes to the shed.

| Sentence of the issue | Shown by |
| --- | --- |
| Two NPCs in one story, only one meets an obstacle; each has its own observation and context | act one: Mara is stopped at the gate; Noor never stands within 5 m of it; each context is built from one body's observation and one memory space |
| Close and reopen a real Obrain base, restore the world | act two runs in another process: the segment act one wrote is reopened, the world restored from its snapshot, the identity table from its checkpoint |
| Change the body under the same authorised identity; only this NPC finds the sourced fact again | Mara is rebound to `relief` (incarnation 2). Her first context holds her note with the attested event it cites, written by incarnation 1. She does not set off east. Noor cannot resolve that source |
| New branch | the tables of `main` are refused on `retry`; started afresh there, Mara's memory is empty and she walks into the gate again; her new note cites an event of the new branch |
| Another actor | Noor's space does not resolve the source; the character who takes the body Mara left inherits nothing |
| Stale body | a ticket from before the restart is `unknown-ticket`; a ticket of incarnation 1 after the rebind is `stale-incarnation` |
| No ACL | a host that provisions no space for Mara cannot take her saved outbox, and gives her `absent` memory: she sets off east |
| Duplicate write | the outbox saved before the store committed is published again after the restart: 0 published, all kept, the count of records in the base unchanged |
| Another NPC knows the fact only if it perceives it or receives an authorised communication | Noor holds nothing about the gate until Mara, within sight, says it; she then has a `dialogue` record and her own `hypothesis`, never an `attested` one |
| The same interface scripted and through a real this-harness turn | every turn of Mara is one `Harness::send`: three model tours, two tool calls. The scripted transport applies the same rule: same answers, same final world, same records as the rule |
| Replay of receipts with no LLM, Obrain or renderer | a cold world replays both acts from the journal; and the recorded answers replayed with no rule and no model give the same world and write nothing new |
| Refusal of a stale command; a decision after a pause | through the harness: an answer 40 ticks late is accepted, one 301 ticks late is `expired` and the harness run stops on that refusal |
| Measure the context budget, the writes and the decision time | below |

## Measured

On a two-core virtual machine, unnamed; observations, not promises. Obrain
Node binding built from `obrain-db/obrain` at `fc29796c`; `this-harness`
pinned at `9362a7d3`.

| | By rule | Through the harness (scripted transport) |
| --- | --- | --- |
| Turns of Mara over both acts | 75, one left unanswered at the save | 75, that is 74 runs of the harness |
| Largest turn context | 3,886 bytes (budget 8,192) | same |
| Records in the base after act two | 299, in 2 segments | 299 |
| Republished after the restart | 0 published, 2 kept | same |
| Decision time seen by the host, max | 3 ms | 38 ms (process start included) |
| Time inside the harness, per turn | — | 5 ms median, 15 ms max |
| One act | 1.1 s and 1.4 s | 2.2 s and 2.4 s |

Nothing here measures how good a decision is: a rule has no quality.

## Not shown

- **A model.** The separate model trial is written, its budget and criteria
  are announced in the example's README, and its procedure runs end to end
  with the scripted transport (`trial.mjs`, 24 turns, the four criteria
  hold). **It has not been run against a model.**
- **One base reopened for writing.** The Obrain Node binding at `fc29796c`
  reopens a base that holds properties for reading only. Each process writes
  its own segment and reads the earlier ones through
  `createLayeredMemoryStore`.
- A harness at the head of `this-rs/this`; only the pinned revision.
- Noor through the harness; only Mara.
- A browser, a renderer, or Atelier: none is involved.
- Search or summarisation in memory: recall is by recency.
- A transaction across world checkpoint and store: there is none, and the
  page on [narrative](narrative.md) says what replaces it.
