# Runtime capability audit: engine versus game product

Baseline: `5179b76`. Code and existing qualification inspected; this audit
is not a new benchmark, parity claim or attempt to infer features from
file names or graph rank. Links #165–#180 refer to engine issues.
The game product, account/launcher and application logic belong to
[this-game](https://github.com/this-rs/this-game); the core engine stays neutral.

| Area | Observed on the baseline | Next engine proof / product boundary |
| --- | --- | --- |
| Loop and events | Fixed 60 Hz headless World, typed inputs and receipts, spawn of reserved spheres and despawn tombstones ([world](world-architecture.md)). | #169/#179: generic components, assemblies, ordered versioned events and replay of a stale/refused transaction. Game lifecycle and rules consume one engine clock; no second physics loop. |
| AI and arbitration | Actor views, expiring decisions, capsule movement and bounded spatial queries ([decisions](world-decision-witness.md)). Schooling is an example, not a behaviour framework. | #176: path by interchangeable backend, blocked/reopened corridor and planner budget. State/behaviour selection, narrative and LLM belong above the engine. |
| Skeletal animation | Admitted clips, tick sampling, morph tracks and two-clip crossfade ([adapter](../web/src/asset-animation.js)). | #171: pose/clip composition, blend spaces, IK and measured root-motion/physics agreement. Compare a sampled pose with an independent fixture; reject bad bindings. |
| Spatial audio | No general audio runtime found. | #180: optional listener/source/occlusion port, synthetic positional/attenuation oracle; game owns mix and content, audio readout must not alter physics. |
| HUD and 2D UI | Projected labels, camera and picking ([Scene V2](../web/src/scene-v2.js)); not a HUD toolkit. | #180: interpolation-aware anchors, action mapping and read-only view ports. HUD, menus and inventory remain game/product logic. |
| Multiplayer | Bounded authority/replication snapshots, deltas and reconnect cursors ([replication](replication-authority.md)); two clients on controlled loopback. | #174: delayed/lost/reordered two-client session, expiry, versioned wire and correction. No opaque physics checkpoints on the wire. Login/salons/matchmaking in this-game. |
| Massive terrain | World chunks/residency budgets, terrain editing, staged host replacement and shared Three/Leptos visual LOD with 2:1 seam ([LOD](terrain-view-lod.md)). | #173/#179: true asynchronous streaming with failure recovery and fixed residency budgets; #172/#170: layer materials/occlusion with appropriate non-visible and false-cull controls. LOD is not streaming. |
| GI and shadows | Bounded directional shadow mapping in Three, optical sampling and transmissive rendering. [Hybrid optics](hybrid-optics.md) separates methods. | #172: measured quality gates for other shadow modes and indirect light. Do not equate refraction, PBR and diffuse global illumination, or compare unlike methods as if pixel-identical. |
| Destruction | Rigid bodies, joints, scripted despawn and independent material/structure witnesses. | #175/#177: reversible test with breakable link, reject incorrect threshold, check receipts/identity/momentum and state replay; no generic fracture inferred from despawn. |
| Navigation | Rays/sweeps, overlap, motion support and observation. No general navigation mesh/path service found. | #176: versioned path queries on an admitted isolated grid first, dynamic obstacle invalidation, clearance and bounded reachability; do not make a behaviour policy choose engine invariants. |
| Save/load | Trusted same-producer [checkpoint and replay](checkpoint-producer.md), portable diagnostics with bounded conformance. | #167/#169: explicit versioned descriptors and failure diagnosis. this-game keeps a compatible installed runtime, project and campaign versions; upgrading must not silently overwrite an unplayable save. |
| Particles | No general emitter/simulation/render suite found. | #180/#172/#178: deterministic seed/profile and instance budget/visibility first; visual emitters do not write authoritative entities. Gameplay impacts get typed commands separately. |

First vertical gate: one externally authored level with versioned assets,
two instances of one assembly, one accepted and one rejected tick event,
same-build cold and checkpoint replay, observable scene projection, then
two real consumers without a duplicated clock. Prove geometry / collision /
entity lifecycle (#168/#166/#169), then make the consumer surface expose
streaming, nav, replication and save compatibility limits rather than
assuming parity across all backends.

## Maintenance boundaries

- **Fluids.** The plate paths are prescribed/staged vertical boundary
  workloads; the spatial water exchange transfers horizontal momentum with
  a Rapier body. Dimension alone does not determine the laws, source stencil,
  contact or conservation. The interval, single rectangle and paired plates
  share the same internal grid-coverage kernel: separate each axis and cross
  only nonzero weights while preserving z-major order. The water and load
  staging remain separate, as do the analytical/flux oracles. This source
  change rotates the checkpoint producer; previous web checkpoints remain
  intentionally incompatible even when numerical payloads match.
- **Optics.** Rust is CPU/WASM tracer; the JS GPU path and Rust GPU host already
  share [the shader](../web/src/optics-shader.js). Three scene adaptation,
  raster depth and ray tracing are distinct responsibilities. First unify
  compatible input and evidence reports, not the physical methods.
- **Fixtures.** Unit/runtime tests should not import runnable example
  internals accidentally. Actual example/installed-consumer tests may
  intentionally exercise them. Shared data needs a neutral explicit home
  and a check for package layout, not removal of useful integration coverage.
- **Graph.** A generated checkpoint record and a handwritten barrel may be
  structurally central. Record origin and entry-point role separately; the
  analyst view should state filtered node/edge types, not erase build edges.
  Resolve homonyms by provenance rather than cleaning PageRank manually.
- **Legacy material module.** `src/chimie.rs` documents historical origin
  in Obrain Demo; it is an isolated no-std port, not a coupled
  general chemistry solver. Extraction, if warranted, needs separate
  dependency and compatibility review rather than moving it during a fluid
  or optics refactor.
