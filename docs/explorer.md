# Embed Nadir

Give the container a width and height. Serve the package tree with its
example assets and import map intact, or set `url` to a standalone copy
of the [Nadir player](../web/examples/descent/README.md).

```js
import {createExplorer} from '@this-rs/3d/explorer';

const world = createExplorer(document.querySelector('#planet'), {
  lat: 46.5, lon: 7.9, view: 'orbit', title: 'Alpine terrain'
});
world.navigate({view: 'flight', progress: .25});
world.navigate({view: 'ground'});
```

By default the player opens at 0° north, 0° east in orbit. Latitude and
longitude are degrees in [−90, 90] and [−180, 180]. Positive values point
north and east. A relative `url` resolves against the host document.

`navigate` changes the URL fragment in the same `world.frame`. Missing
fields keep their last requested values. Commands issued before the frame
loads are combined into one destination. Call `world.destroy()` to remove
that frame and its player.

## Retarget during a descent

Use `view: 'flight'` for a paused approach. `progress` defaults to 0.25
and ranges from 0.00000001 to 0.99999999. The endpoints have their own
views, `orbit` and `ground`. A secondary-button drag with the wheel keeps
the pointer captured. Escape cancels the current grab. Each chart transition
retains the active canvas, its context and the requested zoom.

Hosts with their own lens can use `panLanding(offset, input)` from the same
entry. Supply the previous east/south offset in metres (initially `{}`),
the pixel delta `dx, dy`, CSS viewport height `height`, `focal` equal to
cotangent of half the vertical field of view, and `radius` and `clearance`
in metres. Optional `yaw, pitch` are radians. The result gives the new
`x, z` offset and the `up` component for the stereographic direction.
The offset stays in the current chart until the host rebases it.

## Address a region without opening a renderer

```js
import {planetCell} from '@this-rs/3d/explorer';

const anchor = {lat: 4, lon: 122};
const region = planetCell(anchor, 10);
const block = planetCell(anchor, 18);
```

The two stereographic charts match the forest planting coordinates. Level 0
contains one square per chart. Level 25 has a pitch of one projected metre.
Ground distances vary with latitude and longitude. Each child belongs to
the parent at half its column and row, rounded down, on the same chart.
At the common rim the front chart owns the point. Both ways of writing
the antimeridian and all longitudes at a pole give one key.

Use the anchor of a feature and a fixed ownership level for saved changes.
The camera can choose a coarser tile for visibility without renaming that
feature. A key such as `nadir/1/front/15/16384/16384` identifies an area.
Several objects can share the area, so include a world seed, layer, generator
version and stable local object ID when persisting a change.

For future settlements and habitats, this-3d can sample slope, runoff and
climate for a region before subdividing it into parcels. A road crossing
two regions needs one owner and a shared boundary endpoint. Project that
endpoint into each local frame, including across the chart rim. This-game
can stream the visible cells, instantiate nearby colliders and reapply
player edits. The current API only provides addressing. City generation
and ecosystem history remain future work.

## Local application build

Applications that require same-origin workers can build Nadir into their own
static asset directory. Use the same checkout as the rest of the engine.
Compile the terrain once with `bash wasm/build.sh --planet /tmp/planet.wasm`.
Run the following from the engine root with the web dependencies installed.

```js
import {build} from 'esbuild';
import {buildExplorer} from './web/examples/descent/build-player.mjs';
await buildExplorer({build, outdir: 'dist/nadir', planet: '/tmp/planet.wasm'});
```

To offer the resident reflected clouds, also compile their planner with
`bash wasm/build.sh --sky /tmp/sky.wasm` and pass `sky: '/tmp/sky.wasm'`.
They stay off until the page is opened with `?reflets=residents`.

Serve the directory intact and pass `url: './nadir/index.html'` to
`createExplorer`. This build loads the worker and the four local surface
maps from sibling files. Both scripts carry the same validated Rust kernel.
The host can pass esbuild `plugins` to resolve Three from its own installation.
A WebGL 2 hardware context is required. Neither the worker nor the player
streams frames from a server. An app that restricts scripts to its own
origin must also allow WASM compilation for the Rust kernel.
