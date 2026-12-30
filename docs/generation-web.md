# Multi-scale generation in a worker

Build the pinned native generator with `bash wasm/build.sh --generation`.
The output is `web/build/generation.wasm`. The build needs the Rust
`wasm32-unknown-unknown` target and Cargo access to the pinned
`this-inert-generator` revision. The module has no imports. The package
exports the JS binding and TypeScript types at `@this-rs/3d/generation`.
Compile trusted bytes once per page, send the module to workers by structured
clone, then instantiate it in each worker. The instance owns mutable scratch
space. Returned arrays and decisions survive subsequent calls or disposal.

```js
import {createGeneration} from '@this-rs/3d/generation';

const generator = await createGeneration(compiledModule);
const plan = generator.descend({
  worth: [10, 4], oneOf: [[0, 1]], apart: [[0, 1]],
  children: [{because: [0], left: 10, question: {
    worth: [1, 3], oneOf: [[0, 1]], apart: [[0, 1]],
  }}],
}, {seed: 7});
if (plan.status !== 'ok' || plan.scales.some(s => s.cut || s.parts !== s.proved))
  throw new Error('Unresolved selection');

const tile = generator.generateTile({
  recipe: {seed: 7}, x: -1, z: 0, cells: 64, cellSize: .5,
  heightOrder: 'column-major', coarseView: true,
});
const coarse = generator.coarseView(tile.coarseError, pixelsPerMetre, 1, .15, wasCoarse);
const indices = coarse ? tile.coarseIndices : tile.indices;
generator.dispose();
```

## What is checked

- `descend` uses the common Rust descent. Each node describes ranks with
  nonnegative scores. `apart` excludes pairs, `oneOf` requires at least one
  member and `needs` specifies conditional alternatives. Selected ranks
  open child questions. A refused child can retract an earlier choice.
  Inspect `status`, the selected `parts`, and each scale's proof, cut and
  deferral counts. `left < enough` intentionally defers a child. Resource
  limits can cut a branch even when the status is `ok`. Limits and result
  types are in [descent.d.ts](../web/src/descent.d.ts).
- `generateTile` calls the native [terrain producer](terrain-web.md).
  The continuous stage independently replays the global lattice, checks
  every height, UV, normal and fine triangle, and returns a key and counts
  in `receipt`. A refusal throws. Changing the displayed index range
  preserves boundary segments and never touches the fine collision field.
- `setTreeForms` accepts Nadir's 18 grown root charts, each 64 by 64
  quantised distances. `solveStand` evaluates up to 32 candidate stems
  against their root footprints and resolves objects on soil, stone or
  wood. An incomplete or inconsistent settlement cannot supply tree data.

## Use in games

The [Nadir game adapter](../web/examples/descent/game-landscape.js)
builds the same planet rings as the explorer. It asks for a ring density,
then the number of crowns that will fit the remaining triangle budget.
The maximum for the horizon and forest together is 62,000, 148,000 or
250,000 triangles, depending on quality. These figures exclude the local
level, shadows, water and meadow. The near stand uses 8, 16 or 24
candidates. Farther trees use the ecological site index and three views
of each grown model. The adapter applies the accepted trees and rotations.
Small items at their roots are returned in the settlement for consumers.
They have no individual mesh or collision in this adapter.

`bakeLandscape` produces transferable buffers. Send them with
`landscapeTransfers(result)`, then supply the result to `gameLandscape`.
Use `gameAssets` from `web/examples/descent/build-game.mjs` as an esbuild
setup hook for the tree projections and the four local Poly Haven scans.
Keep the planetary WASM define from the same checkout. Pass the path to
the generation module as the second argument of `gameAssets` and as
`generation` to `buildExplorer` so both builds share the circulation bake.
The [adaptive ocean](../web/src/ocean-tree.js) asks the descent for
successive refinements of the sampled shoreline and high-gradient
water columns. The pressure solve conserves transport between leaves.
Only the packed tree, corner responses and leaf indices enter the player.
No pressure solve or global texture upload is needed on weather updates.

The two water renderers share the distribution and masking of the
reflecting facets. The explorer transports the wind field across the
visible ocean and integrates unresolved slopes over each pixel. This is
a visual approximation of currents. A reflected lunar track requires
water, suitable alignment, lunar illumination and sufficiently clear sky.
The night display uses a bounded exposure for unresolved glints.
