# Consumer persistence audit — 2026-12-17

## Observed revisions and impact

- this-game main `afe74a55a5cca4bf6f93be02036af4a2b94ec528` pins
  `825e5d98675d2355158ae6db18d1e118df4faeeb` in five Cargo manifests and
  four workspace locks; Web build resolves its engine revision from Cargo.
- [#267](https://github.com/this-rs/this-3d/pull/267) merged at
  `5fa44e15f8387ae6ce28ee5dfcadb4643d83c220` (36 commits ahead of the game
  pin). Its predecessor was `c1ac415dd744f048db17ebbc0d0a5ea6ee938dc0`.
- Engine audit baseline: `44fee1c339e2963d02903ebf88b568bf6f545392` (#271).
  All four source fingerprints verified using their own producer script.
  The opaque binding decoder and Rapier Web lock entry are unchanged across
  them, but #267 corrects broad-phase swept collision bounds.
- Checkpoint producer hashes every JS/WASM source under web/src, including
  unrelated helpers. Format version remaining unchanged is NOT proof that
  physics remains identical; producer mismatch is NOT proof of lost data.

## Persistence boundaries

| Owner / consumer | What is committed today | Impact / action |
| --- | --- | --- |
| this-3d PhysicsWorld and World | Opaque binary, stable IDs, actor velocities, birth/removal history, source | Explicit staged migration; strict continuation unchanged |
| Coupled world | World plus fields, source and field kernel digest | Migrate inner World; retain field digest, options, clocks |
| Reciprocal drag & spatial-water-exchange 1D | World plus numeric model state and configuration | Restore via respective owner, preserving fluid and momentum |
| Shallow water, hydrostatic plate (1D, 2D, pair) | Numeric arrays, clocks, configuration, work/volume ledgers | Numeric codec separate from backend lock |
| Spatial-water-exchange 2D | World and independent fluid checkpoint | Verify both leaves and common producer; preserve clocks |
| Desktop lab (`lab/src/simulation.js`, `lab/src/main.js`) | Freeze and journal maps in memory, JSON-encoded binary, commands, observations | Explicit migration separate from replay; no durable file/database store implemented |
| this-game (`runtime/src/jeu.js`, `routines.js`, `main.js`, `docs/game-loop.md`) | `this-game/1` authored project, in-memory rule/NPC/clock/RNG state; localStorage graphics settings | No durable opaque Rapier checkpoint found. Repin all consumers to #267; preserve project document. Future save must include domain state separately |
| Atelier (reviewed `071d541520f5a200a0bab2120054b65aa3c17e62`, `docs/scenes-3d.md`, `src/scenes_memoire.rs`) | Durable scene revisions as structured JSON in conversational memory; native scene view reconstructs its state | Not a Web Rapier binary checkpoint; don't force-refresh scene format for #267 |
| Native engine example bounded reader / harness-lock | Authored JSON and trace/receipt journal; not shared opaque Web snapshot | Maintain separate native state contract; cross-language data exchange uses semantic document/journal |

Scope: inspected the engine and game sources and manifests, and screened 76
connected manifests across this, atelier and this-examples for direct engine
dependencies. No exhaustive global statement about private repositories,
out-of-repository deployments, backups or Metagochi is possible. Metagochi
source was not available via the repository connector. Native Rust Rapier and
the Web npm binary do not have a supported interchangeable checkpoint ABI.
No actual durable save or live consumer data was modified by this patch.

## Measured compatibility, not assumed determinism

Historical fixture generation uses original revisions and verifies their
producer hashes. A moving sphere approaches a thin dynamic plate; snapshot
at tick 2 contains the same poses and x velocity (25 m/s). Original
825e5d986 and c1ac415dd continue through the plate at tick 4
(x = +0.1666666865348816 m); the migrated continuation under the corrected
engine stops on the original side (x = -0.0599999874830246 m).
The later two fixtures show exact observed parity in this case only.
Migration preserves source, IDs, tick and state without restamping opaque
bytes or claiming an old trajectory. A strict reopen of the migrated
checkpoint matches direct opt-in restoration at each tested step.

Additional fixtures cover direct PhysicsWorld, reciprocal drag, spatial
water exchange 1D/2D, five independent numeric models, and lab history.
Negative cases include unknown producer/codec/format, changed source,
bad owner content, incompatible output, mixed leaf producers, incomplete
journals and replay witness mismatch. Field coupling adds a historical
inner World with real compatible current field state; its WASM build is
required for the CI test. The durable storage protocol and rollback duties
are described in [checkpoint-producer.md](checkpoint-producer.md).

Local validation used Node 24 and exact Rapier Web 0.21.0 package; Cargo
and generated field/terrain WASM binaries were unavailable. Do not mark
the full native or browser build validated on this basis.
