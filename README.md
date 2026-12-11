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
using the same options and Rapier version. Checkpoints are trusted local data;
same-runtime replay is tested, cross-platform bitwise equality is not claimed.

## Provenance

The Rust math, WASM ABI v1, JS fallback, pose history, capsule logic and Three.js batching originate
from Metagochi V199. Motion regression tests compare backends and can also compare
against the original V199 asset with `THIS_3D_REFERENCE_WASM=/path/to/asset npm test`.
The original game, assets, credentials, data, and deployment files are not included.

### Periodic 2D fluid and aerodynamic force

The dependency-free `@this-rs/3d/fluid` entry point exposes `FluidGrid` and
`aerodynamicForce`. `FluidGrid(width, height, spacing)` stores face-centered
velocities (`u`, `v`, m/s) and cell-centered passive dye (`dye`); all edges are
periodic. `step(dt)` semi-Lagrangian-advects velocity, projects it with a
conjugate-gradient pressure solve, then transports dye with conservative
upwind fluxes. The returned `divergenceRms` is the measured residual: check it,
since a finite iteration budget does not guarantee incompressibility. A dye
CFL `dt * (max(abs(u)) + max(abs(v))) / spacing <= 1` is enforced; an invalid
step throws and leaves the grid unchanged. Large semi-Lagrangian timesteps and
coarse grids are numerically diffusive; the pressure solve may need more than
its default 500 iterations for larger grids.

`aerodynamicForce` uses the caller's air/body velocities, density, reference
area and lift/drag coefficients: `q = 0.5 * density * speed²`, drag `q S Cd`
along relative flow and signed lift `q S Cl` rotated 90° counterclockwise.
There is no automatic coefficient, body shape, angle-of-attack or grid/body
coupling. This is an inviscid 2D approximation, not a 3D Navier–Stokes solver:
no solid walls, viscosity, turbulence, free surface or compressibility.
