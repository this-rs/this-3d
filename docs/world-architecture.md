# World, game and experiment are different layers

The scene is the presentation of a world, not its authority. `this.world/1`
is a single, versioned JSON document: `scene` is the render graph and
`simulation` binds entities, colliders, walker actors, authored trajectories,
terrain and joints by ID. The headless world does not load Three.js. This is
a real Rapier execution path, not a document-only proposal.

| Layer | Responsibility | First acceptance |
|---|---|---|
| World | Inputs, stable IDs, physical state, observations, receipts | A walker hits a wall, a platform follows a timeline, and replay from a checkpoint matches uninterrupted execution |
| Game host | Input bindings, UI, sound, content and rules | One small level, playable by a person with the same input API as a controller; no multiplayer by default |
| Embodiment adapter | Bind one actor to this-harness, its allowed actions and Obrain | First turn knows its body and persistent memory; only the actor that observed a closed route remembers it after restart |
| Lab | Versioned trials, seeds, paired interventions and observable metrics | Run an unchanged baseline against a sensor-ablation arm, export measurements and explain any failed seeds |

## Interfaces and boundaries

- `world.actor(id)` is a host-side capability. Only its observations and
  bounded intents should be exposed to a remote controller. The application
  still authenticates the caller and binds the ID. Do not send the full World,
  scene document, checkpoints, receipts or pose map to an actor. Current
  observations are line-of-sight and range tests, not a complete sensor stack.
- A step consumes a list of movement commands issued for that tick. The host
  decides whether to revalidate an asynchronous intention or drop it; stale
  commands are rejected before the tick changes. Character positions denote
  feet in the authoring file and capsule centers in runtime poses.
- Use `@this-rs/3d/decisions` for live, slow controllers: an actor-bound
  observation ticket can return after later ticks within a bounded age and
  after checking actor drift and any referenced target. Accepted movement
  commits at the current tick; a separate receipt keeps the original observation
  tick. Plans expire, stop at obstruction and yield to manual control. Pending
  tickets are not durable; a restart requires fresh perception. In headless
  synchronous experiments, simply await the policy before calling the next step
  instead. Neither mode performs a live model call itself.
- Despawn receipts are typed and survive a same-build restore as tombstones,
  including the entity ID, last position, tick and reason. A removed body
  is not a missing or unknown body.
- Snapshots are for trusted restores with a matching [engine checkpoint producer](checkpoint-producer.md)
  and the exact world document. Old opaque formats are rejected; there is no
  silent migration. For longer retention store the versioned document, concrete
  engine revision and ordered accepted command batches; the bounded journal is
  only a convenience. Consume receipts as they arrive for long runs.
- Obrain is the substrate of **the embodied agent adapter**, not a dependency
  of every world. It is bound and scoped before the first turn. The character
  grows memories, hypotheses and habits within that scope; it cannot change
  world facts, the substrate's schema or its own authority. This PR does not
  add that adapter or call a model. Baseline scripted controllers precede LLM
  comparisons so physics, memory and inference can be evaluated independently.
- Neither replay nor an observational wall test proves scientific realism or
  cross-platform determinism. The lab example checks properties of this
  particular scene across seeds, not learning or intelligence.

## The lab is a comparison, not a showcase

`@this-rs/3d/lab` runs controller factories against fixed seeds, with paired
control and intervention arms over the same source. The policy sees its actor
observation; a host measurement can inspect the unmasked final observation in
both arms. A stored trace can be checked without calling the controller again,
with the first differing tick reported. This is intentionally sequential and
bounded; parallel workers and richer statistical summaries can be added after
a measured workload justifies them. External controllers can be nondeterministic:
keep their actual accepted commands and model identity, not just their prompt.

First paired example uses the exact JSON of the playable browser level. Hide only
the target sensor result from the treatment
controller. Both instances use identical initialization and rule, then measure
physical distance to the target after a fixed horizon. The rule intentionally reacts to the masked value. The distance verifies that
its command was executed by physics, not that the policy discovered a strategy.
A negative control ignores the sensor; both arms then have the same trace.
This is a pipeline and replay smoke test, not a result about an independently
designed controller or evidence that a creature learned anything.

## Next acceptance: a world that its inhabitants can remember

1. **Boot without discovery.** Provision the actor's Obrain identity and
   authorized source namespace before starting this-harness. The agent can
   remember from turn one, but never administer the database or enumerate
   other actors through the adapter. A missing memory binding is an explicit
   failure, not a silent empty-memory fallback.
2. **Evidence before beliefs.** A stable observed-event ID is bound to the
   world, actor and tick. The adapter only records a percept or a committed
   outcome under that identity. Agent-authored hypotheses and habits are
   stored separately and may cite those events. They cannot change world
   facts or grant the actor actions its body does not have.
3. **Observe, decide, commit.** Start asynchronous turns on a meaningful
   event, not at simulation frequency. Validate the actor and observation
   revision before accepting the model's intention. Profile calls and tick
   time separately. An experiment replays recorded actions, not the LLM.
4. **Transfer and correction.** Run two actors with the same model but
   different views. Only one sees a route close; it must remember the detour
   after a process restart. Reopen the route and observe correction linked
   to the original evidence. Compare against memory-disabled and sight-masked
   conditions. No shared omniscient context or fixture leaks.

That is the bridge from playable worlds to an embodied AI lab, not a claim
that this PR invokes this-harness, Obrain or a hosted model.
