# Game engine and scientific simulation roadmap

Status: proposed delivery and acceptance plan, not a feature catalogue or a
claim of parity with a specific engine. Baseline: `eed705d9`. Track engine
contracts in [#15](https://github.com/this-rs/this-3d/issues/15), assets in
[#6](https://github.com/this-rs/this-3d/issues/6), and physics and coupling in
[#14](https://github.com/this-rs/this-3d/issues/14). Keep implementation PRs
separate and report which gate was actually executed.
[What is left of the issues](engine-backlog-qualification.md), and
[what the engine does](capabilities.md), with the proof of each and its limits.

The shared kernel owns time, state, geometry, simulation and replay contracts.
Editor UI, build farms, platform renderers, network services, game rules,
AI/memory and scientific model orchestration are consumers or optional
packages. A fixed timestep and same-build replay are not a promise of
bitwise determinism across backends, platforms, or versions.

## G1. Authoring and content

**Baseline:** data-only SceneV2 and World, trusted local GLB catalog, skins
and clips, explicit collision proxies, visual model LOD and resource budgets.
See the [world architecture](world-architecture.md) and
[asset witness](../web/examples/asset-witness/README.md).

1. Add validated scene edits with grouped undo/redo and stale-edit handling.
   Then build a separate editor for selection, actor placement, terrain
   editing and vegetation brushes. Gate: each edit round-trips through the
   runtime schema; failed edits preserve the previous scene and history.
2. Build an ordered asset database with stable IDs, immutable revisions,
   explicit dependencies and content hashes. Add incremental reimport and
   deterministic platform cooking. Gate: a one-source change rebuilds only
   its dependants; no-op rebuilds are byte-identical; a failed cook keeps the
   previous pack usable.
3. Ship format importers as offline, host-controlled adapters. Expand GLB
   first (including morph targets), then qualify FBX and USD individually.
   Proprietary formats require approved, independently tested adapters.
   Compare rigs, weights, clips, morphs, units and material fallbacks against
   golden fixtures; unsupported content fails with a useful diagnostic.
   The runtime still does not fetch arbitrary scene-supplied URLs.

**First vertical slice:** edit one level, build a versioned pack and load the
same level in a headless runtime and a browser viewer. Compare accepted tick
receipts and replay; report install size and peak resource use.

## G2. Rendering

**Baseline:** Three.js adapter, batching/instancing, asset LOD, and separate
Rust/Leptos render and optics experiments, with bounded evidence by method
and platform. See [hybrid optics](hybrid-optics.md).

1. Stabilise versioned render snapshots, material inputs and feature tiers.
   Deliver a bounded material graph compiler and post passes (TAA, SSAO,
   bloom, tone mapping and skin shading) one at a time. Gate with reference
   images for still and moving cameras, disocclusion and material fallback.
2. Qualify virtual shadow paging, virtualised geometry/cluster streaming and
   dynamic global illumination as separate projects. Each needs a supported
   fallback. Measure image error, GPU time and memory on named hardware with
   ordinary and worst-case scenes. Report CPU allocation and GPU residency
   separately. Do not equate asset LOD with virtualised geometry or use
   catalogue polygon count as proof of sustained rendered detail.

## G3. Mechanics and cinematic effects

**Baseline:** Rapier rigid bodies and joints, read-only queries, forces and
contacts in bounded domains; structural load checks are not fracture.
Reduced fluid models are not a general free-surface solver.

1. Add a backend-neutral tick-tagged debug stream and viewer for colliders,
   contacts, joints and constraint errors. Compare debug snapshots with
   authoritative state; enabling the viewer must not change receipts.
2. Qualify energy/work diagnostics first. Then stage authored fragments,
   bounded fracture thresholds and connectivity loss, with separate mass,
   momentum, energy-residual and repeatable-break tests.
3. Treat rivers, oceans and spray separately: verify water transport and
   coupling first (arrival, amplitude, wetting and reaction to a displaced
   body); add large-water rendering and cosmetic spray without calling them
   physical evidence.
4. Qualify cloth, then hair/fur, vehicles and spatial force fields as
   independent optional systems. Start with named fixtures: hanging cloth,
   strand sag, straight-line braking and integrated force on a known mass.
   Bound time and memory, document stability and error envelopes, and record
   whether each system affects authoritative state or is visual only.

## G4. Networking

**Baseline:** state snapshots/deltas with incarnation and stale-packet handling
in `crates/world`. The [pose authority](replication-authority.md) selects
client-relative deltas from bounded committed history and falls back to a
snapshot after a lost baseline. The [input queue](input-sequencing.md) admits
host-bound leases at fixed ticks and emits replayable committed batches.
The [fixed-step host](fixed-step-host.md) composes both paths and has a
two-client acceptance example with in-process and localhost-only routes.
Still no general wire codec, runtime transport or production multiplayer
stack.

1. Provide a host-owned authoritative reference over a replaceable transport.
   Define visible, versioned wire snapshots and typed commands/RPC and
   replicated state; do not send opaque local physics checkpoints.
2. Add prediction, reconciliation and interpolation for owned versus remote
   entities, then enable physics re-simulation and lag compensation only
   inside explicit history limits. Qualify with recorded delay, jitter, loss,
   duplicates and reordering; show bounded error, rejection of stale or
   unauthorized actions, and convergence after reconnect. Keep authentication
   and transport deployment with the host.

## G5. Gameplay services

**Baseline:** World already exposes versioned scenes, timed intents, replay
and scoped queries; this is not a full gameplay framework.

1. Finish entity lifecycle: stable IDs, create/activate/despawn, typed events
   and tick-bound host edits. Test identity reuse, failed edits, snapshot and
   replay. Add a portable scripting interface and a consumer runtime for
   graphs or managed scripts. Hot reload only at a tick boundary, with
   validation, resource limits and a rollback path if state cannot migrate.
2. Build navigation/navmesh and pathfinding with blocked-route and dynamic
   obstacle fixtures. Build skeletal blending, state machines and IK with
   clip-transition, root-motion and foot contact references. Keep decisions
   and character memory outside the engine.
3. Layer spatial audio and an optional UI adapter on shared event/scene
   contracts. Use listener/occlusion cases and focus, keyboard, touch and
   accessibility flows. The engine is not the product's UI.

## S1. Reusable co-simulation contract

**Baseline:** the [coupled world](coupled-world.md) already stages a specific
reaction/diffusion + rigid body scenario and publishes after World accepts
the tick. The [still-basin characterization](still-basin-3d.md) shows why
calling independent pressure and transport steps in sequence is not an
atomic integrator. The [planar stage](../experimental/planar-liquid-momentum/README.md)
is transactional but does not advance geometry, fractions or physical time.

1. Define typed ports with units, ownership, spatial support, time step,
   admissible state and transfer direction. Compose clocks using integer
   ticks/substeps, with explicit event and exchange boundaries. Journal
   transfers, accepted state, conservation residuals and provenance. Stage
   all state, clocks and random streams before a shared commit.
2. First qualify two unequal volumes exchanging an inert tracer: one analytic
   solution, forward and reverse gradients, fixed-time refinement, exact
   replay in the supported build, and late rejection of an otherwise valid
   partial step. Add a second synthetic test exchanging work between a field
   and a compliant body on different meshes; check local and global balance
   and independently compute the response.
3. Compare sequential, parallel and hierarchical scheduling only after the
   same fixtures work; quantify splitting error, stiffness and transfer
   error. Treat [FMI Co-Simulation](https://fmi-standard.org/docs/3.0.2/) as
   an optional adapter contract, not a solver. A participant unable to
   checkpoint and restore must not join an iterative atomic configuration.

## S2. Scientific model families

- **Chemistry:** begin with benign reversible reaction kinetics and known
  equilibria; validate dimensions, positivity, conserved quantities and
  convergence. The existing `chimie` ruleset is not a general kinetic
  solver. Qualify a bounded, offline
  [SBML Core](https://sbml.org/documents/specifications/sbml-level-3/version-2/)
  subset on synthetic examples before claiming interoperability.
- **Molecular models:** plan optional versioned adapters, not a rewrite of
  classical MD, learned potentials or QM/MM in the engine. First gate a
  nonreactive reference for units, force/energy consistency and agreement with
  an independent reference. Learned potentials require an explicit domain and
  out-of-domain refusal; quantum/classical exchange is a distinct model
  qualification, not an automatic capability of the engine.
- **Cell and tissue-scale methods:** qualify generic stochastic particle and
  agent interfaces with abstract diffusion/reaction networks and synthetic
  elastic networks, not biological efficacy. Check ensemble statistics,
  seed/restart policy, increasing problem-size budgets and mesh refinement
  under known loads. Cell or tissue model calibration, data, and scientific
  interpretation belong to independently validated downstream work.
- **Cross-scale validation:** first demonstrate a reversible synthetic
  field-to-mechanics experiment with causal controls (disconnect or reverse
  the coupling), then compare coarse/fine transfer and error budgets. A
  language interchange or a successful render does not validate any model.

## Release gate

Before combining branches, name the exact consumer, reference, commit,
tolerance and failure witness. Record code/schema/backend versions and test
the integrated tree. Do not label an engine area complete based on CI alone,
or extrapolate an inert fixture into a scientific or real-time claim.
