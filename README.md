# this-3d

A modular 3D runtime extracted from Metagochi V199. The dependency-free Rust
core provides fixed-step timing (60 Hz, at most five catch-up ticks)
and allocation-free interpolation of packed `x, y, z, yaw` poses. Distances are
metres, Y is up, and yaw is in radians. A browser can load the same Rust math as
a small WASM asset, or use the compatible JavaScript implementation.

`web/` is the package for a JavaScript or TypeScript host. It adds reusable pose
history and headless Rapier physics: capsule movement and resizing, character
contacts, terrain, obstacles and dynamic spheres, plus checkpoints and replay.
It can drive any renderer. The optional `@this-rs/3d/three` entry extracts
Metagochi's spatial batching for static meshes and terrain patches with shared
vertices and normals. Install Three.js 0.187.0 to use that entry; the other
entries do not depend on it. The game renderer, UI and Canvas fallback are not
included.
Project-specific scenery, meshes, procedural development, learned behavior,
Obrain memory, accounts and saves stay with the game. this-descriptor validates
game entities separately; the renderer and physics don't require it.


## Engine scope and next milestones

The simulation and its adapters are separate. A rendering feature is not a
physics feature, and an isolated numerical experiment is not a World feature.

| Area | Available today | Not provided |
| --- | --- | --- |
| Host integration | Headless World, plus optional Three.js and Leptos views. | No shipped Bevy adapter. |
| Terrain | An [open country](docs/cell-publication.md) read from [files](docs/cell-tiles.md): ground laid around whoever moves, seen farther out at several levels without a crack, in [a frame that follows](docs/world-origin.md). Budgeted fixed-resolution chunks in Rust for up to 16 interests. | No caves or overhangs in a tile, no blend between two levels. |
| Mechanics | Rapier advances rigid bodies, contacts and joints with [two precision settings](docs/rigid-mechanics.md#precision-and-damping). [Ropes, sheets and cloth](docs/lattice-world.md) interact with them, catch the wind and tear. The [inspector](docs/world-tools.md#rigid-energy) measures rigid energy. [Static beam calculations](docs/beam-response.md) give reactions, stresses and deflections. | No fracture of a solid, no whole-world energy balance. A negative margin never breaks a body. |
| Fluid physics | [Reduced fluid models](#experimental-fluid-flow) and an [isolated planar momentum stage](experimental/planar-liquid-momentum/README.md) with local impulse and work checks. An isolated [free-surface tank](docs/free-surface.md) handles splashes. | No cross-solver energy ledger. |

**Proposed order of work** (not release commitments):

1. **Energy diagnostics** ([#14](https://github.com/this-rs/this-3d/issues/14)):
   extend the [per-tick rigid energy measurements](docs/world-tools.md#rigid-energy)
   beyond applied forces and motor work. Separate measured dissipation
   from the remaining residual, with conservative, driven and dissipative
   controls and replay checks. Cross-solver accounting remains separate work.
2. **Fracture** ([#14](https://github.com/this-rs/this-3d/issues/14)): only claim
   a supported fracture model after a bounded material test checks the failure
   criterion, fragment mass and momentum, energy accounting and replay.
   The current load checks remain diagnostics.
3. **Bevy interoperability** ([#15](https://github.com/this-rs/this-3d/issues/15)):
   keep any adapter downstream and optional. Start with a snapshot consumer;
   prove it does not introduce a second authoritative clock or simulation.

## Render the same scene in Three.js and Rust

[Compare the two renderers](web/examples/optics/README.md) with a glass lens
and a striped target. From the repository root, run `rustup target add wasm32-unknown-unknown`,
`cargo install wasm-bindgen-cli --version 0.2.130 --locked`,
`npm ci --prefix web --ignore-scripts` and `npm --prefix web run optics`.
Open [the demo](http://127.0.0.1:8031/examples/optics/) and move the index from 1 to 1.52.

The mode selector updates both views. Select **Comparer au CPU Rust** to
inspect differences between methods. Run `npm --prefix web run optics:offline`
to build `web/build/Optique.html` and the timing demo `web/build/Leptos.html`.
The [optics guide](docs/hybrid-optics.md) covers strict pixel comparison using
a shared Rust tracer, an independent WebGL 2 ray shader, high-quality Three.js
rasterization, native CPU tracing, WASM and temporal history. The optional
[Leptos 0.8 view](crates/leptos/README.md) embeds the scene in a this-ui client
and lets the host choose Rust or Three.js.

## Play a coupled simulation

The [vivarium](web/examples/vivarium/README.md) combines a player-controlled
drone, a movable source, reversible reaction and diffusion on a 3D grid and
18 schooling animals. One [document](web/examples/vivarium/scenario.json)
drives the browser and the headless experiments.

```sh
rustup target add wasm32-unknown-unknown
cd web
npm ci --ignore-scripts
npm run vivarium
```

Open [the local scene](http://127.0.0.1:8030/examples/vivarium/). Press Space
to pick up the beacon and use the arrows to move it. The launcher uses
Python 3 to serve the checkout on loopback. Node 22+ and WebGL 2 are required.

| Entry | Responsibility |
| --- | --- |
| [coupled-world](docs/coupled-world.md) | Coordinate World, the Rust WASM field, moving emitters and replay at 60 Hz. |
| [coupling-network](docs/coupling-network.md) | Join solvers that exchange what is conserved: one clock, one publication, every account closed. |
| [free-surface](docs/free-surface.md) | A liquid and the gas over it, resolved in two directions or three: waves that turn over, jets, drops, bubbles; its surface as triangles. [Water Studio](docs/free-surface.md#water-studio) exports a picture or a SceneV2 mesh. |
| [people](docs/people.md) | Any number of persons, each with a face no one has, from a sheet: skin, ears, eyes, teeth, a tongue that articulates, hair; they feel, and speak the text they are given. |
| [granular](docs/granular.md) | Sand that is poured, heaps up and slides, and the bodies of a World that sink into it, roll over it and leave their mark. |
| [places](docs/places.md) | Vaulted halls laid stone by stone, and caves with ramps, bridges, lakes and pits, from a few numbers: one shape for whoever bumps into it and whoever looks at it. A Rust library, experimental. |
| [trees](docs/trees.md) | Trees that grow year after year in the light that they get, from their roots to the veins of a leaf, with their bark and what falls from them: as triangles for any distance, as pictures, or as a glTF file. A Rust library, experimental. |
| [same-picture](docs/same-picture.md) | One document, the same picture from Three and from the Rust tracer: what is held to the byte, and what is not yet. |
| [virtual-geometry](docs/virtual-geometry.md) | Surfaces of many millions of triangles, cut beforehand in Rust and drawn on a graphics processor with no more than a pixel can show, with pictures of any size on them, the shadows of the sun and of hundreds of lamps and the light that goes on from what it falls on, the same in a page and natively. |
| [clear-bodies](docs/clear-bodies.md) | Liquid and glass drawn by following the light through them, and the light they gather behind them, the same in Three as in the Rust tracer. |
| [liquid-costs](docs/liquid-costs.md) | What liquids cost to work out and to draw, on an Apple M1 and a server's Xeon. |
| [this_3d_liquid](docs/native-liquids.md) | The tray natively: film, porous coupon, the law that joins them and the scene of it, bit for bit those of the web package. |
| [liquid-sides](docs/liquid-sides.md) | A [film](docs/film.md) that runs down a plane, [water](docs/shallow-water-2d.md) with waves, a [tank](docs/free-surface.md) that splashes, a [porous body](docs/porous-medium.md) that drinks and drips, passing liquid to each other to the last drop. |
| [grip](docs/world-grip.md) | Pick up, carry and release eligible rigid bodies with a bounded spring. |
| [school](docs/school.md) | Turn neighbours and a local gradient into steering forces. |
| [embodiment](docs/embodiment.md) | Persist scoped observations through Obrain and read them from this-rs. |
| [this_3d::field](src/field.rs) | Run native diffusion and exchange, optionally driven by [3D MAC velocities](src/field/transport.rs). |

## Rust

```rust
use this_3d::{fixed_frame, interpolate_poses};

let frame = fixed_frame(0.0, 1.0 / 120.0);
let mut pose = [0.0; 4];
interpolate_poses(&[0.0; 4], &[2.0, 0.0, 0.0, 0.0], frame.alpha(), &mut pose);
assert_eq!(pose[0], 1.0);
```

Add the pinned dependency to another project's `Cargo.toml`:

```toml
[dependencies]
this-3d = { git = "https://github.com/this-rs/this-3d.git", tag = "v0.1.0" }
```

Cargo resolves the package independently of the `this-rs/this` workspace.
For local development, point the dependency at the root of this checkout instead.
No crates.io release is configured. For the newer world crate, see the
[verified Git installation example](docs/install-from-git.md).

### Native mechanisms vs. structural load checks

| | What the Rust implementation does |
|---|---|
| **Simulated** (`crates/native-world`, Rapier) | Advances rigid bodies at 60 Hz. A revolute joint rotates about one axis; a prismatic joint slides along one axis. Their optional stops and motors constrain the motion. Motorized dynamic endpoints stay awake even when the target speed is low. |
| **Calculated, not simulated** (`this_3d::structures`, dependency-free `no_std`) | `beam_check`: midspan bending stress in a simply supported rectangular beam under self-weight and a central point load. `shear_check`: peak transverse shear stress at its supports. `column_check`: limiting load of a square, pin-ended column, the lesser of compressive capacity and Euler buckling (column self-weight omitted). |

Supply lengths in metres, density in kg/m³, applied loads in N and material
strengths and Young’s modulus in Pa. The load checks report signed margins
(capacity minus demand, Pa or N); a negative margin does **not** bend or break a
body, remove a joint or apply a force. They take loads from the caller, not
from Rapier joint reactions. Motion is not a measurement of material strength
or of motor energy. There is no fracture or cross-solver energy ledger here.

For several loads at arbitrary positions, use
[`beam_response` and `beam_section`](docs/beam-response.md) in Rust or
`beamResponse` and `beamSection` from `@this-rs/3d/structures` on the Web.
Run `node scripts/check-structures-parity.mjs` to compare both implementations.

For the native input contract, see [native mechanisms](docs/native-world-conformance.md#native-only-mechanisms).
The shared Web fixtures still use their original conformance envelope;
running a native motor does not establish parity with the Web backend. The
Wasm motion ABI is unchanged; compiling the Rust code for wasm32 does not
expose a browser mechanism API.

To reproduce the external load checks, point Node at local **read-only**
copies of the original laws. Regular Rust tests need neither checkout.

```sh
THIS_3D_REFERENCE_LAWS=/path/to/obrain-demo/app/world/laws.js \
THIS_3D_REFERENCE_STRUCTURES=/path/to/this-3d-at-221e5ff/web/src/structures.js \
cargo test --locked --offline -p this-3d --test structures_reference -- --ignored --nocapture
```

The first oracle covers bending and column failure modes. It has no shear
law; the shear test compares the prototype separately and the Rust suite
also checks the closed-form support reaction.

## World data (Rust)

`crates/world` (`this-3d-world`) holds what an authoritative server and its
clients share. It is `no_std` + `alloc`, depends only on `libm` and the core
crate, and the core crate stays allocation-free and unchanged.

- `chunks`: terrain chunks generated on demand around a point, in a working set
  bounded by a chunk count. `TerrainChunks::with_byte_limits` also bounds
  resident geometry and the staging peak: all old buffers, only new buffers,
  and one temporary height halo when generating. `GridSpec::chunk_bytes`
  and `GridSpec::halo_bytes` describe the payload charges, not process memory
  or GPU allocation. Out-of-budget updates fail before sampling, without
  evicting current chunks. Already evicted chunks retained by the caller are
  outside the cache budget. Positions, normals and UVs are bit-identical along
  shared borders, negative coordinates included. The count-only constructor
  retains its existing behavior. Use `TerrainChunks::update_windows` to
  admit a deduplicated union of up to 16 interests under one cache budget.
  See the [standalone terrain budget consumer](examples/terrain-budget-consumer)
  and [bounded terrain authoring](docs/terrain-authoring.md).
- `terrain_relief`: a seeded procedural `HeightField` (octaves, ridges,
  terraces, cliffs) described by a plain-data recipe. It is a pure function of
  the point, with no global normalisation, so separately generated chunks
  share bit-identical borders and a recipe gives the same bits natively and
  on `wasm32`. See [procedural relief](docs/terrain-relief.md).
- `terrain_tile`: one tile of a relief in reusable buffers, with a level of
  detail, collider heights and a key that includes the recipe fingerprint.
  `@this-rs/3d/terrain` exposes it to JavaScript: a recipe and a tile
  coordinate give transferable position, normal, index and height buffers,
  bit-identical to the native ones. See [terrain tiles on the web](docs/terrain-web.md).
- `sync`: snapshots and deltas typed by stable `EntityId` plus incarnation,
  built only through validating constructors, applied atomically. Duplicates and
  stale packets are ignored; a lost or reordered delta is reported so the host
  can ask for a snapshot. `StateClient` interpolates two frames (quaternions
  along the short arc) and never extrapolates. Ticks are 60 Hz fixed steps.

**There is no network transport here**: no socket, no wire encoding or decoder,
no authentication, no retransmission, no interest management, no persistence.
The host moves the packets, asks for resynchronisation and decides who may be
trusted. Other limits:

- Server and client get the same terrain only if their `HeightField` returns the
  same values (use `libm`) and they agree on `GridSpec`, seed and generator
  version.
- Chunk positions are `f32` world coordinates; a renderer far from the origin
  needs a floating origin. There is one resolution (no LOD). The single-interest
  update takes one point; `update_windows` admits up to 16 interests under the
  same cache budget.
- The authority must raise the incarnation when it reuses an ID, and change the
  `world` number when ticks restart.
- No Bevy adapter yet, and this is not a physics checkpoint or an MMO.

## Sessions (Rust)

`crates/session` (`this-3d-session`) is the native side of a
[session](docs/world-session.md) whose authority runs `@this-rs/3d/session`: both
forms of its messages, the digest of a world document, and a client that is told
what lies around its actor. `session-peer` follows an authority over TCP.

## Node or browser bundler

```sh
cd web
npm ci
npm test              # builds the WASM adapter; needs the rustup target below
npm run example       # an independent scene, no browser or game server
```

Use `@this-rs/3d/motion` or `@this-rs/3d/scene` if you don't need Rapier; the
main entry also exports `PhysicsWorld` and `advanceFrame`. The latter accepts
one `{id, dx, dy, dz}` per actor and advances exactly one shared step.
`PhysicsWorld` refuses a speed above 400 m/s instead of clamping it
([speed limit](docs/physics-velocity-limit.md)) and reports contacts on request
([contact events](docs/physics-contact-events.md)). Construct
your own terrain with float vertex and unsigned triangle buffers plus a matching
`groundHeight(x, z)` readback, or omit both for a flat 24 × 24 m test floor.
Use `SceneMotion({pose: actor => ({x, y, z, yaw})})` to bridge physics or your own
positions to a renderer. Refer to `examples/scene.mjs` for the integrated path.
Render samples reuse their buffer; consume the first four values per actor before
the next sample. A replacement in an actor slot starts at its own pose.

Build the optional WASM module and serve the generated file yourself:

```sh
rustup target add wasm32-unknown-unknown
./wasm/build.sh ./this_3d.wasm
```

`await loadEngineMotion(() => fetch(assetUrl))` returns the WASM backend if the
asset is available; otherwise it returns the JS backend. Pass the engine to
`new SceneMotion({engine, pose})`. Check `engine.backend` in diagnostics.
There are no automatic network requests or global initialization. A checkpoint
includes Rapier state and body handles, not the host's terrain callbacks. Restore
using the same options and a matching [engine checkpoint producer](docs/checkpoint-producer.md).
Checkpoints are trusted local data; same-runtime replay is tested, but
cross-platform bitwise equality is not claimed.

## Multi-scale generation (web)

[Build and use the generation module](docs/generation-web.md) from
`@this-rs/3d/generation`. One WASM instance serves discrete scale descent,
measured terrain, projected detail and root-aware forest placement.

## Scene v2 renderer (web)

`@this-rs/3d/scene-v2` accepts a deliberately strict, data-only subset of the
[PO scene v2 contract](https://github.com/this-rs/project-orchestrator-frontend/blob/68e9354b6a56e8f6779e78f644a3e99b2b3b517a/docs/architecture/3d-general/01-scene-contract.md):
inline indexed meshes, a parent graph, quaternion/Euler transforms, physical
materials, procedural base-color textures, perspective/orthographic cameras
([contract](docs/scene-camera.md)),
and ambient, directional and point lights. It does not import Rapier, load URLs,
interpret legacy AST/catalogs, or claim full v2 compatibility. Unsupported
payloads fail before a renderer or network request is created.

```js
import {mountSceneV2} from '@this-rs/3d/scene-v2';
const view = mountSceneV2(canvas, sceneJson);
view.resize(canvas.clientWidth, canvas.clientHeight);
view.render();
view.dispose();
```

With the web dependencies installed, serve `web/` locally and open
`/examples/scene-v2/`. For a headless integration or custom renderer use
`buildSceneV2(sceneJson)`; it produces Three.js scene data without touching the DOM.

For dense scenery, `{quality: 'high', instanceLod: true}` adapts the detail of
instanced spheres, cylinders and capsules to their size on screen. If the light
and shadow casters are static, add `shadowUpdates: 'manual'` to reuse the
directional shadow map when the camera moves. Call `view.invalidateShadows()`
after editing a caster or the light. See [instance detail and shadows](docs/scene-materials.md#instance-detail-and-shadows)
for the memory cost, a working example and a WebGL comparison.

## Cinematics (web)

`@this-rs/3d/cinematic` validates, samples and plays `this.cinematic/1`: a
data-only sequence of camera shots, node and light keys, asset clip spans and
named events, with fade and letterbox values for the host to draw. Sampling is
a pure function of the document and a time the host supplies; the engine plays
no sound and draws no text. `@this-rs/3d/cinematic/three` applies samples to a
scene built by `buildSceneV2`.

```js
import {createCinematicPlayer} from '@this-rs/3d/cinematic';
import {createCinematicBinding} from '@this-rs/3d/cinematic/three';
const binding = createCinematicBinding(cinematicJson, view);
const player = createCinematicPlayer(cinematicJson, {onEvent: event => host.handle(event)}, {scene: sceneJson});
player.play();
binding.apply(player.advanceTo(tick / 60));
```

See the [format and host contract](docs/cinematics.md), `/examples/cinematic-sequencer/`
and `node web/examples/cinematic.mjs`.

The [rainy street example](web/examples/rainy-street/README.md) shows a
single traffic timeline from the driver’s seat and from the curb. Run
`npm --prefix web run rain:offline -- "$PWD/rainy-street.html"` after installing
the web dependencies. Three.js renders the scene. The native
`this_3d_liquid::windshield` module simulates the rain on the glass.
Run `node scripts/check-windshield-parity.mjs` to compare both simulations
at the precision of the data uploaded to the GPU.

## Inverse kinematics

`@this-rs/3d/inverse-kinematics` and the `this-3d-kinematics` crate solve the
same three problems on plain positions and rotations: a two-bone chain reaching
a target (a foot on the ground, a hand on an object) with a pole direction and
bend limits, one bone aiming at a point (a head, an eye) with an angle limit,
and a bounded FABRIK chain. They are pure functions with no renderer, no clock
and no state; each takes a weight from 0 (the animated pose) to 1.

```js
import {applyDelta, solveTwoBoneIk, worldDeltaToLocal} from '@this-rs/3d/inverse-kinematics';
// After the clips were evaluated: joint positions and world rotations of the animated pose.
const leg = solveTwoBoneIk({root: hip, mid: knee, tip: foot, target: [x, height(x, z) + ankle, z], pole: [1, 0, 0]});
thigh.quaternion.fromArray(worldDeltaToLocal(pelvisWorld, thighWorld, leg.rootRotation));
shin.quaternion.fromArray(worldDeltaToLocal(applyDelta(leg.rootRotation, thighWorld), shinWorld, leg.midRotation));
```

See [the contract, the degenerate cases and the measurements](docs/inverse-kinematics.md),
`node web/examples/inverse-kinematics.mjs` and
`cargo run -p this-3d-kinematics --example foot_on_slope`.

## Animation graph

`@this-rs/3d/pose-graph` and the `this-3d-pose` crate play the same document on
integer ticks: states that blend clips along one or two axes, gaits matched in
phase, transitions on parameters, events and time, fades that may interrupt one
another. All they remember is one small JSON value that goes in a save, and from
one side to the other. `@this-rs/3d/pose-three` turns the animations of a loaded
asset into such clips; `retargetMotion` carries one to a rig with other bones and
other proportions, and keeps a planted foot planted.

```js
state = advanceGraph(graph, state, {speed}, events);
bound.apply(poseOf(graph, state, {speed}).pose);
```

See [the contract, the measurements and the limits](docs/pose-graph.md).

## Provenance

The Rust math, WASM ABI v1, JS fallback, pose history, capsule logic and Three.js batching originate
from Metagochi V199. Motion regression tests compare backends and can also compare
against the original V199 asset with `THIS_3D_REFERENCE_WASM=/path/to/asset npm test`.
The original game, assets, credentials, data, and deployment files are not included.

## Optional physics, animation and replay

Scene JSON remains independent of the physics engine. Import
`@this-rs/3d/simulation` only for an animated scene; then give each simulated
root mesh an explicit, unscaled collider in world metres. Display geometry
is not automatically treated as collision geometry.

```js
const {createSceneSimulation} = await import('@this-rs/3d/simulation');
const bodies = [{id: 'crystal', shape: {kind: 'sphere', radius: 0.47}, restitution: 0.28}];
const sim = await createSceneSimulation(view, bodies);
const initial = sim.checkpoint();
sim.advance(1 / 120); // elapsed seconds; 60 Hz simulation, interpolated visual transforms
view.render();
sim.dispose();

const replay = await createSceneSimulation(view, bodies, {checkpoint: initial});
replay.step();
replay.sample(1); // exact current tick pose for an external frame renderer
replay.dispose();
```

The Rapier layer supports fixed/dynamic spheres, boxes, capsules, and
spherical joints. The animated adapter currently uses a flat test floor and
root meshes; child-driven bodies and arbitrary mesh colliders are not implied.
The maintained snapshot contract is same-version, trusted local replay.
The browser demo provides Play, Pause and Replay, loading physics on demand.

## Headless world and experiment

`@this-rs/3d/world` executes a single versioned JSON document that includes
the render scene, actors, rigid bodies, joints, terrain and kinematic paths.
A host can use the scene for display, or run the same world without Three.js:

```js
import {createWorld} from '@this-rs/3d/world';
const world = await createWorld(document);
const actor = world.actor('alpha');
const observation = actor.observe();
const receipt = world.step([actor.intent([1, 0], observation.tick)]);
const checkpoint = world.checkpoint();
world.dispose();
```

See [the world architecture](docs/world-architecture.md) and run
`node examples/world-lab.mjs 100` from `web/` for the seeded,
headless validation scene. The [actor memory adapter](docs/embodiment.md)
is optional. Navigation, game rules, inference and account management remain
with the host.

A document may give its fixed bodies [surfaces](docs/world-surfaces.md) that it
declares once, and its actors limbs. The world answers
[queries](docs/world-query-families.md) with [any convex shape or closed
mesh](docs/world-volume-queries.md), standing, on its way or turning, in some
tens of microseconds among a thousand solids. A [native
runner](docs/native-world-conformance.md) reads the same documents and goes the
same way.

[Ropes, sheets and cloth](docs/lattice-world.md) step with it: they lie on what
is there, wrap it, tie bodies together, float in a basin, and what tears off
goes on as a rigid body. A [spring lattice](docs/spring-lattice.md) has its own
checks and a native twin; it is [drawn](docs/lattice-drawing.md) in Three.js, in
Leptos, or as numbers:

```js
const lattices = createLatticeWorld(world, {steps: 8, lattices: [{id: 'cloth', spec: clothLattice(material), radius: .03, friction: .4}]});
lattices.step(intents, {}, {cloth: {wind: [3, 0, 0]}});   // in place of world.step(intents)
```

A world may be as large as you have files for. [Cell
streams](docs/cell-publication.md) lay its [tiles](docs/cell-tiles.md) before
whoever moves and take them up behind, show it from farther at several levels of
detail, hold both to budgets of bytes, and [move the frame](docs/world-origin.md)
so that nothing loses its precision:

```js
const streams = createCellStreams({cellSize: 64, recentre: {beyond: 256}, ground, view});
streams.follow(world, ['rover']); streams.pump(); streams.step(world, intents);   // once a tick
```

[The world tools](docs/world-tools.md) edit such a document by commands, watch
the world it makes, say [what its contacts did](docs/world-contacts.md) and
where a step spends its time. The
[world studio](web/examples/world-studio) puts them on one page.
[Modules](docs/world-modules.md) add behaviour, trusted or in a cell of their
own.

See the [engine roadmap](docs/engine-roadmap.md) for the planned game and
scientific-simulation milestones and their acceptance gates.

## Installing from Git (no npm registry release)

The generated root package points at the same web source as the development
package in `web/`, without vendoring. Pin a commit from this repository:
The [verified Git installation example](docs/install-from-git.md) covers a
full revision and locked installs from separate npm and Cargo projects.

```sh
npm install 'git+https://github.com/this-rs/this-3d.git#<reviewed-commit>'
```

Install Three.js in the host for rendering (compatible range
`>=0.183.2 <0.188.0`; headless consumers need no Three.js). In the v2 scene,
use a concise `primitive` (box, sphere, cylinder, capsule, plane, quad or arrow)
or an inline indexed `mesh`. All seven primitives support transactional
addition and removal in the scene editor. A plane lies in XZ; a quad lies
in XY and faces +Z. A capsule is Y-aligned; `halfHeight` is the half-length
between the cap centres, so total height is `2 * (halfHeight + radius)`.
An arrow points along +Y. Visual shapes do not create physics colliders:
declare a body separately to use the matching Rapier capsule.
`label` is plain text. Supply a position-matched overlay element to show
labels, and choose one directional light with `castsShadow:true` for
node shadow flags to take effect. For an agent-created scene, mount with
`{overlay, autoFrame:true, orbit:true}` and call `view.fit()` to frame again.
Orbit is opt-in because it captures wheel input over the canvas.

Browser acceptance is reproducible with `npm run test:browser` in `web/`
after installing Playwright's Chromium, or with a local Chrome specified in
`CHROME_PATH`. The test interacts at 1024 px and 390 px and checks that
shadow configuration changes pixels, not just flags.

Serve `web/` and open `/examples/world/` for the playable world, or run the
headless lab. There is deliberately no external model or image URL loading.

## Catalog assets in a SceneV2 or world

Use an `asset` ID instead of a `primitive` or `mesh`. The ID refers to a local,
host-created catalog; a document cannot declare the catalog, supply bytes,
or ask for a URL. Unsupported IDs or a missing catalog fail validation.

```js
import {createAssetCatalog} from '@this-rs/3d/assets';
import {validateSceneV2} from '@this-rs/3d/scene-schema'; // no Three.js
import {mountSceneV2WithAssets} from '@this-rs/3d/scene-v2';
import {createWorld} from '@this-rs/3d/world';

const assetCatalog = await createAssetCatalog([
  {id: 'lab-marker', bytes: trustedGlbBytes, sha256: reviewedDigest,
   license: 'CC0-1.0', provenance: 'locally reviewed marker'},
]);
const document = {
  format: 'this.world/1',
  scene: {version: '2', nodes: [{id: 'marker', asset: 'lab-marker', position: [1, 0, 0]}]},
  simulation: {bodies: [{id: 'marker', mode: 'fixed', shape: {kind: 'sphere', radius: .3}}]},
};
validateSceneV2(document.scene, {assetCatalog});
const world = await createWorld(document, {assetCatalog});
const view = await mountSceneV2WithAssets(canvas, document.scene, {assetCatalog, autoFrame: true});
view.resize(640, 480);
view.render();
// When finished:
view.dispose();
world.dispose();
```

Headless validation reads catalog metadata, not visual mesh or texture data.
The world uses only the explicit physics shape; changing a model, its visual
scale, or its animation does not change colliders. Checkpoints pin the digests
of referenced IDs, not unused catalog entries. Pass the catalog as host
configuration when running or replaying a lab trial too.

For asset-aware rendering, `buildSceneV2WithAssets` and
`mountSceneV2WithAssets` are asynchronous. Each asset node gets an independent
visual subtree with its own materials, or in the `material` of the document that
the node names. `objects.get(nodeId)` is the authoritative
transform root; `assets.get(nodeId)` gives the separate visual root and decoded
clips for an optional host animator. The existing primitive/inline-mesh
`buildSceneV2` and `mountSceneV2` remain synchronous. They show assets that were
decoded before, `{assets: await prepareSceneAssets(assetCatalog)}`, for models that
never move by themselves: those share their geometry, whatever the number of nodes
and of scenes. The Rust tracer and its shader draw the same picture of what this
project cooks: see [bodies by reference](docs/same-picture.md#bodies-by-reference). For a browser without a
bundler, add a `three/addons/` import-map prefix for asset loading only.

A scene may reference up to 32 assets, charging each instance to aggregate
byte, vertex, triangle, decoded-attribute and texture-pixel limits. See the
[skinned asset browser witness](web/examples/asset-witness/README.md) for a
concrete scene with a texture, a bone clip and a separate compound collider.

## Static mesh authoring

Subdivide or apply a bounded displacement brush in Rust/WASM, then cook the
static candidate into approved GLB assets. The scene retains references, not
inline geometry; the collider stays independent. See
[the mesh authoring workflow](docs/mesh-authoring.md) for the API, budgets and
browser witness, and [a detailed figure](docs/detailed-figure.md) that goes from 2,006
triangles to 200,832 by strokes, in a page whose world does not stop.
[A figure that moves](docs/moving-figure.md) is stroked while it looks about: its
bones, its shapes and its clips follow its surface.

## Paired experiments

`@this-rs/3d/lab` runs a controller in a headless world, compares two sensor
conditions at matching seeds, captures accepted inputs, and checks their replay.
After installing the web dependencies, run `cd web && node examples/world-ablation.mjs`.
The example is a pipeline smoke test with a deliberately sensor-sensitive
script and a sensor-blind negative control. It does not evaluate learning.

## Physics validation

Run the [headless solid-mechanics baseline](docs/solid-mechanics-baseline.md) to check five fixed physical fixtures and report their numerical errors.

For a reduced one-way hydrostatics and current model, see the [prescribed-fluid sampler](docs/prescribed-fluid.md).

## Experimental fluid flow

The [native water solvers](docs/native-liquids.md#shallow-water-and-viscous-flow)
use the same first- and second-order schemes as the web solvers for reaches
and rectangular basins. The crate also includes viscous channel flow.

For reduced bidirectional backpressure between constant-area reservoirs, see
[the submerged-orifice operator](docs/submerged-reservoir-link.md).

The optional `@this-rs/3d/shallow-water` entry evolves an independent
wet 1D channel with periodic or reflecting ends and conservative finite volumes. See the
[solver and validation notes](docs/shallow-water-1d.md). It is not
coupled to rigid bodies; use the prescribed-fluid sampler separately
for hydrostatic forces in a fixed medium.

The separate `@this-rs/3d/hydrostatic-plate` entry couples one vertical bed
patch to a strictly wet, reflecting reach through staggered hydrostatic
pressure and displacement, either one cell or a physical interval with fractional
edges. It is not a general fluid/rigid-body solver. For
restore, keep the original authored options (including initial `depth` and
`discharge`), and pass the retained state as `snapshot`. Prefer structured
clone; for JSON, explicitly encode its water typed arrays as arrays and
rehydrate them. See the [plate model and checkpoint notes](docs/hydrostatic-plate-1d.md).

## Ocean studio

The [ocean studio](web/examples/ocean-studio/index.html) shows a directional sea
under three skies. Select **Vedette** to follow a motorboat and drag
horizontally to orbit it. Choose **Arrêt progressif** to slow from 8 m/s
to rest on calm water. At four seconds the boat stops. Watch the waves
spread and the propeller wash drain. Rewind to replay the change or use
**Vitesse** to set your own speed. **Crêtes** shows
wind-driven waves. **Déferlement** marks foam production and **Écume**
shows the patches left behind. Compare **Hauts-fonds** with **Fond** to see
the same seabed through the water and exposed. **Sans brume** clears the haze.
With dependencies installed in `web/`, run
`npm --prefix web run ocean:offline -- "$PWD/ocean.html"` to create a standalone copy.

Rust and JavaScript share the [swell model](docs/ocean.md), including
particle motion, surface normals, compression, wind-driven foam and the
steady wake profile. Both reconstruct free gravity waves, a trail of bubbles
and local surface displacement from the boat's speed history. Use the
[free-surface tank](docs/free-surface.md) for liquid impacts and splashes.

## Combustion

[The combustion model](docs/combustion.md) measures oxygen demand, dry fuel
consumption, carbon dioxide, water vapour and energy from a finite stock of
wood, charcoal, ethanol, methane, propane or paraffin. Rust
(`this_3d::combustion`) and JavaScript (`@this-rs/3d/combustion`) use the same
elemental balance. The dry delivery rate and air supply come from the caller.
The [Three.js studio](web/examples/fire-studio/index.html) lets you compare
loads, adjust air or moisture, rotate the view and export a CSV. In the wood
scene, hot gas rises between split logs, the light follows the plume and
the bed of embers sinks as the remaining charge shrinks.

With dependencies installed in `web/`, run
`npm --prefix web run fire:offline -- "$PWD/fire-studio.html"` to make a
standalone file. The flame volume responds to power. Its appearance is
illustrative, and the model does not simulate fire spread or smoke toxicity.

## Chimie

Le module `chimie` est pur et ne depend pas d’une allocation ; il n’est pas encore couple au monde. `BURN_RATE` est un parametre arbitraire, pas une constante physique validee.

La parite testee avec `scripts/chimie-parity.mjs` porte sur les cas echantillonnes seulement ; ce n’est pas une parite exhaustive. Si un gaz reactif est deja present, Rust le conserve dans la charge alors que la reference JS l’en retire ; les seuils de residus solides different egalement (1e-12 contre 1e-9 kg).

## Rust 3D incompressible fluid (`this_3d::fluid3d`)

Use [`@this-rs/3d/fluid3d`](docs/fluid3d-web.md) to run the same Rust kernel
in WebAssembly and copy velocities or a passive volume fraction into Three.js.

A fully filled, constant-density MAC grid with caller-owned `f64` face velocities.
`Grid::new` is periodic. With `Grid::with_boundaries`, each non-periodic axis
has two impermeable, stationary walls; choose free-slip or no-slip separately
at each end. Normal wall faces must be zero; periodic mirror faces must agree.
No-slip uses an odd tangential velocity ghost across the wall, free-slip an even one.

`Grid::step` advances the three momentum components with shared upwind
(donor-cell) fluxes on the staggered control volumes, explicit centred viscosity
and a uniform body acceleration. A CG pressure projection enforces continuity.
Advection and time integration are first order; upwinding damps gradients **even
at zero physical viscosity**. Supply `Physics::nu` in m²/s, acceleration in m/s²,
and a time step in s. Use `step_workspace_len()` for a full step or
`workspace_len()` for projection alone. A combined advective/diffusive bound
rejects unstable steps; on any error the input velocities remain unchanged.

`cargo test --locked --test fluid3d_step -- --nocapture` prints the measured
errors: plane Poiseuille from rest against the continuum parabola, mass-flux
balance and local divergence over 64 physical steps, streamwise impulse from
body forcing and viscous wall shear, and translation of a shear mode.
The mass test integrates face fluxes of a constant-density fluid: it is **not**
a dye-transport test. A separate [passive volume-fraction transport](docs/fraction-transport-3d.md)
reads prescribed MAC velocities. `Grid::step_with_fraction` adds an **opt-in,
atomically staged shared-flux path**: it conservatively balances rounded
projected faces within a caller-set m/s correction budget, publishes exactly
those faces, and advects the passive fraction on them. Ordinary `Grid::step`
does not promise that its RMS-divergence output meets the fraction's local
admission gate. Neither path feeds the fraction back into pressure or momentum.
No dynamic free surface, turbulence closure or compressibility. Experimental
sphere coupling is described below.
This module is independent of the inviscid 2D solver below.

### Experimental fixed-sphere reaction (periodic 3D only)

`Grid::step_with_fixed_sphere` applies a first-order, implicit Brinkman damping
inside a stationary binary sphere mask on each component's own MAC lattice.
It reports the opposite of the removed fluid momentum per second (N) before
projection. The mask is stair-stepped, not a surface reconstruction. No drag
coefficient is input. Finite permeability and splitting cause slip and force
error; the method does not compute torque or predict settling velocity.

Run `cargo run --release --locked --offline --example validate_sphere_drag`
to print the raw periodic reaction, the isolated-sphere estimate, and their
errors versus the [Schiller–Naumann correlation, Eq. 7](https://doi.org/10.3390/computation9040040).
The two isolated-reference checks (Re = 0.05 and 0.20) retain the 10% limit;
successive drag averages must differ by <0.25%. The constant-flux pump imposes
a superficial mean speed, not a force from the reference law.

The solver returns **raw periodic drag**. Only this benchmark applies
[Hasimoto’s simple-cubic Stokes mobility correction](https://doi.org/10.1017/S0022112059000222),
an approximation at nonzero Reynolds number. Mesh, box-size, relaxation-time
and steady-state evidence are in [the sphere-drag validation report](docs/sphere-drag-validation.md).
The two checked Reynolds numbers do not establish an operating range.

## Porous capillary patch (`this_3d::porous`)

A bounded horizontal wetting model transfers liquid from a finite supply into
a rigid, homogeneous patch. It has a separate pore inventory, a viscosity
parameter, and an independent Washburn reference. It is not a leaking outlet
or coupled to the 3D fluid grid yet. See [the porous contract and reference](docs/porous-imbibition.md).

## Rust 2D incompressible fluid (`this_3d::fluid`)

`src/fluid.rs` is a `no_std`, dependency-free staggered-grid (MAC) solver for
two-dimensional incompressible flow, with a one-way aerodynamic force. It follows
the periodic formulation of the JavaScript reference `web/src/fluid.js`
(feat/fluide, not shipped here) and adds solid walls, an atomic step and explicit
SI units. All quantities are `f64`: lengths m, times s, velocities m/s, mass kg,
forces N, dye concentration kg/m² (dissolved mass `Σ dye·h²`, in kg).

Layout: `u(i, j)` is the x-face left of cell `(i, j)` at `(i·h, (j+½)·h)`,
`v(i, j)` the y-face below it at `((i+½)·h, j·h)`, and `dye(i, j)` the cell
centre. Fields are caller-owned slices, sized by `Grid::u_len`, `v_len`,
`cell_count` and `workspace_len`; the crate allocates nothing.

Boundaries, per axis: `Edge::Periodic` wraps, and the duplicate mirror face must
equal its twin (checked). `Edge::Wall` keeps the normal velocity exactly zero,
uses free-slip tangential ghosts, and passes no dye across the wall.

One `Grid::step(fields, workspace, dt, options)` advects the velocity
semi-Lagrangian, projects it with a conjugate-gradient Poisson solve matched to
the boundaries, then advects dye with conservative donor-cell fluxes. Candidate
fields live in the workspace and are copied back only if every check passes:
finite values, CFL, and convergence. Any error leaves all fields unchanged.

- CFL: `dt·(max|u| + max|v|)/h ≤ max_cfl` (default 1). Above this, donor-cell
  nonnegativity is not guaranteed, so the step is rejected.
- Projection: RMS divergence target `tolerance` (1/s, default 1e-8) within
  `max_iterations` (default 500). Otherwise `NotConverged` is returned with the
  residual. The measured post-projection divergence is in `StepReport`.
- Pressure `p` is kinematic, in m²/s², because the update subtracts `∇p` (m/s).

`aerodynamic_force(&Aerodynamics)` returns `F = q·S·(Cd·v̂ + Cl·n̂)` in N, where
`q = ½ρ|v_rel|²`, `v_rel = v_air − v_body`, and `n̂` is `v̂` rotated 90°
counter-clockwise. Coefficients are supplied by the caller and are not fitted.

### Verification (executed)

- `cargo test -p this-3d --lib`: 16 tests. They cover analytic projection of a
  periodic gradient mode, walled projection with closed walls, exact dye shift
  by one cell at CFL 1, dye mass conservation to 1e-10 relative over 40 steps
  across a wall/periodic box, rejection without mutation (CFL, non-convergence,
  bad options, wall penetration, length or finiteness errors), aerodynamic
  values and symmetries, and the local `no_std` square root against `std`.
- Analytic steady modes, which are steady inviscid solutions. Periodic
  `ψ = a·sin(kx)·sin(ky)` on a unit box gives relative error (to `a·k`) of
  12.1 % (16²), 6.5 % (32²) and 3.4 % (64²) after 0.2 s. The error does not depend
  on dt (6.5 % at dt = 0.01 s and 0.0025 s). Walled `ψ = a·sin(πx)·sin(πy)` gives
  0.9 % at 32². These are measured bounds, not convergence-order claims.
- Parity with `web/src/fluid.js` (commit 1a16f9f), executed under Node 24 on a
  non-solenoidal 8×6 periodic case, 5 steps of 0.25 s: the largest difference in
  `u`, `v` and dye is 4.4e-16, with equal CG iteration counts (9 per step), and
  the aerodynamic force agrees to 1e-12. The reference values are in
  `tests/fluid_parity.rs`; the Node harness is not shipped.

### Not modelled

- **Viscosity.** None is set. The bilinear semi-Lagrangian back-trace adds a
  numerical viscosity of order `h·|u|`, which is the decay measured above.
  Physical viscosity, and any sub-grid model, are absent.
- **Turbulence**, and any closure.
- **Free surface and compressibility.** The domain is fully filled. There is no
  water surface, and no density variation.
- **Three dimensions.** This module is strictly 2D; the separate 3D module
  and its validations are described above.
- **Coupling to bodies.** `aerodynamic_force` is one-way: it reads the body
  velocity and returns a force, and nothing feeds back into the grid. No body
  occupies cells.
- **No-slip walls.** Walls are free-slip (zero normal velocity, zero tangential
  stress). No boundary layer is resolved.
- **Shallow water, viscous channel, hydrostatic plate and spatial water exchange**
  remain JavaScript in `web/src/` on this branch. This module does not duplicate
  them in Rust.
- **Time stepping is first order.** Semi-Lagrangian velocity and donor-cell dye
  are both first order in time and space. Accuracy falls with coarse grids and
  large CFL numbers.
- **Dye** is a passive scalar with no chemistry or density feedback.

## Cinematic camera

See [camera cinematics](docs/cinematic.md) for a renderer-neutral timeline and a playable WebGL example.
