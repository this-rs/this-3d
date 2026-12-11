# this-3d

Small 3D runtime extracted from Metagochi V199. The Rust crate has no dependencies
or renderer. It provides fixed-step timing (60 Hz, at most five catch-up ticks)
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
No crates.io release is configured.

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

## Node or browser bundler

```sh
cd web
npm ci
npm test              # builds the WASM adapter; needs the rustup target below
npm run example       # an independent scene, no browser or game server
```

Use `@this-rs/3d/motion` or `@this-rs/3d/scene` if you don't need Rapier; the
main entry also exports `PhysicsWorld` and `advanceFrame`. The latter accepts
one `{id, dx, dy, dz}` per actor and advances exactly one shared step. Construct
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

## Scene v2 renderer (web)

`@this-rs/3d/scene-v2` accepts a deliberately strict, data-only subset of the
[PO scene v2 contract](https://github.com/this-rs/project-orchestrator-frontend/blob/68e9354b6a56e8f6779e78f644a3e99b2b3b517a/docs/architecture/3d-general/01-scene-contract.md):
inline indexed meshes, a parent graph, quaternion/Euler transforms, physical
materials, procedural base-color textures, perspective/orthographic cameras,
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
headless validation scene. Regions, navigation, game-specific rules and
live agent/memory adapters are separate work.

## Installing from Git (no npm registry release)

The generated root package points at the same web source as the development
package in `web/`, without vendoring. Pin a commit from this repository:

```sh
npm install 'git+https://github.com/this-rs/this-3d.git#<reviewed-commit>'
```

Install Three.js in the host for rendering (compatible range
`>=0.183.2 <0.188.0`; headless consumers need no Three.js). In the v2 scene,
use a concise `primitive` (box, sphere, cylinder, plane or arrow) or an
inline indexed `mesh`. A plane lies in XZ; an arrow points along +Y.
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
visual subtree with its own materials. `objects.get(nodeId)` is the authoritative
transform root; `assets.get(nodeId)` gives the separate visual root and decoded
clips for an optional host animator. The existing primitive/inline-mesh
`buildSceneV2` and `mountSceneV2` remain synchronous. For a browser without a
bundler, add a `three/addons/` import-map prefix for asset loading only.

A scene may reference up to 32 assets, charging each instance to aggregate
byte, vertex, triangle, decoded-attribute and texture-pixel limits. See the
[skinned asset browser witness](web/examples/asset-witness/README.md) for a
concrete scene with a texture, a bone clip and a separate compound collider.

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

The optional `@this-rs/3d/shallow-water` entry evolves an independent
wet 1D channel with periodic or reflecting ends and conservative finite volumes. See the
[solver and validation notes](docs/shallow-water-1d.md). It is not
coupled to rigid bodies; use the prescribed-fluid sampler separately
for hydrostatic forces in a fixed medium.

The separate `@this-rs/3d/hydrostatic-plate` entry couples one vertical bed
patch to one strictly wet, reflecting cell through staggered hydrostatic
pressure and displacement. It is not a general fluid/rigid-body solver. For
restore, keep the original authored options (including initial `depth` and
`discharge`), and pass the retained state as `snapshot`. Prefer structured
clone; for JSON, explicitly encode its water typed arrays as arrays and
rehydrate them. See the [plate model and checkpoint notes](docs/hydrostatic-plate-1d.md).

## Chimie

Le module `chimie` est pur et ne depend pas d’une allocation ; il n’est pas encore couple au monde. `BURN_RATE` est un parametre arbitraire, pas une constante physique validee.

La parite testee avec `scripts/chimie-parity.mjs` porte sur les cas echantillonnes seulement ; ce n’est pas une parite exhaustive. Si un gaz reactif est deja present, Rust le conserve dans la charge alors que la reference JS l’en retire ; les seuils de residus solides different egalement (1e-12 contre 1e-9 kg).
