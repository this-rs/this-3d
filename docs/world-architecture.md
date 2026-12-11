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
- Snapshots are for trusted, same-build restores and bind to the exact world
  document. For longer retention store the versioned document, concrete engine
  revision and ordered accepted command batches; the bounded journal is only
  a convenience. Consume receipts as they arrive for long runs.
- Obrain is the substrate of **the embodied agent adapter**, not a dependency
  of every world. It is bound and scoped before the first turn. The character
  grows memories, hypotheses and habits within that scope; it cannot change
  world facts, the substrate's schema or its own authority. This PR does not
  add that adapter or call a model. Baseline scripted controllers precede LLM
  comparisons so physics, memory and inference can be evaluated independently.
- Neither replay nor an observational wall test proves scientific realism or
  cross-platform determinism. The lab example checks properties of this
  particular scene across seeds, not learning or intelligence.
