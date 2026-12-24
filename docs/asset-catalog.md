# The card of an asset

`@this-rs/3d/assets` holds the models that a host approved: GLB bytes under an ID, with
their digest, licence and provenance. Whoever writes a scene says the ID and nothing
else: no address, no path, no loader. This page is about what the catalogue says of
each one, so that it can be placed, budgeted and swapped without being opened.
[Mesh authoring](mesh-authoring.md) says how the bytes are made and admitted.

```js
import {assetLevels, createAssetCatalog, placeAsset} from '@this-rs/3d/assets';

const catalog = await createAssetCatalog([
  {id: 'crate', bytes, sha256, license: 'CC0-1.0', provenance: 'our own',
    collider: {kind: 'box', halfExtents: [.4, .3, .2]},           // what touches the others
    lod: {levels: [{asset: 'crate.far', from: 12}]}},             // what stands for it, from 12 m on
  {id: 'crate.far', bytes: far, sha256: farSha256, license: 'CC0-1.0', provenance: 'our own'},
]);

const {node, body} = placeAsset(catalog, {id: 'box-7', asset: 'crate', position: [2, 1, 0], mode: 'dynamic', density: 300});
document.scene.nodes.push(node);
document.simulation.bodies.push(body);
const world = await createWorld(document, {assetCatalog: catalog});   // with a picture or without
```

## What it says

`catalog.metadata(id)`:

| Measured on the bytes | |
| --- | --- |
| `bounds: {min, max}` | the box around all that shows of it **at rest**, in metres, in its own frame: each point where its nodes, its bones and the shape it rests in put it |
| `motions: [{name, seconds, channels, closes}]` | its clips: how long, and whether each ends where it began, and so loops without a jump |
| `joints`, `still` | how many bones carry it; whether nothing of it ever moves by itself |
| `vertices`, `triangles`, `texturePixels`, `bytes`, `decodedBytes` | what it takes, against the [limits](#limits) of the catalogue |
| `uvs`, `colors` | whether a material of the document can wear a texture or colours on it |

| Declared by who approves it | |
| --- | --- |
| `collider` | a box, ball, capsule, cylinder, compound of them, or a hull for what is fixed: the shapes of a [body](rigid-mechanics.md), in the frame of the asset |
| `lod: {levels: [{asset, from}], hysteresis}` | one to seven other assets of the catalogue, each lighter than the one before, and from how far |

A declaration that cannot hold is refused with the whole catalogue: a shape that is none, a
level that is not there, that is no lighter than what it stands for, or that starts
within the hysteresis of the one before.

`catalog.list()` gives the IDs and the names of the clips, and nothing else: that is what an
agent is shown.

## Placed

`placeAsset` gives a node that shows the asset and a body that touches the others for it. The
body has the solid that was approved, and never the picture: another revision or another
level under the same ID changes what is seen, and not one bit of a world. `mode: 'none'`
is seen and touched by nobody. An asset that was approved without a collider is not
given one.

`assetLevels(catalog, id)` gives the levels with the distances that
[`createAssetLod`](../web/src/asset-lod.d.ts) takes. The view swaps them; the world knows nothing of it.

### From how far

A distance is measured, not wished. `web/examples/level-distances` draws a coarser level in the
place of the finest, from nearer and nearer, in a window of 1280 × 720 that opens by 45
degrees, and counts the pixels of the picture that change by more than 8 of 255. A
level may take over once they are fewer than one in ten thousand, 92 of them. For a statue
the size of a head, 40 cm across, as 50,176 triangles, 12,544 and 3,072:

| Pixels that change, from | 4.5 m | 9 m | 13 m | 18 m | 26 m | 36 m |
| --- | --- | --- | --- | --- | --- | --- |
| 12,544 triangles for 50,176 | 834 | 232 | 130 | **85** | 43 | 21 |
| 3,072 triangles for 50,176 | 3,112 | 816 | 405 | 218 | 106 | **55** |

Chrome 159, Firefox 162 and Safari 27.2 on an Apple M1 say the same to the pixel, and three
engines on a software rasteriser some pixels more or less. Hence the card of that statue:
`levels: [{asset: 'statue.medium', from: 18}, {asset: 'statue.far', from: 36}]`. Another
model, another window or another lens is another measure: what changes goes with the square of
the size of the model on the screen.

What it saves there, for a row of six of them from 2 to 50 m (24 December 2026, `node
scripts/level-distances.mjs blink gecko webkit --gpu`):

| | All at the finest | Each at its level |
| --- | --- | --- |
| Triangles | 301,056 | 131,584 |
| Draw calls | 6 | 6 |
| Graphics processor, Chrome | 1.79 ms | 1.54 ms |
| Telling it the frame: Chrome, Firefox, Safari | 0.22, 0.40, 0.24 ms | 0.19, 0.42, 0.22 ms |
| Bytes of points and triangles | 903 kB | 1,184 kB |

Little time on this chip, whose pixels cost more than its triangles, and more memory, as
the coarser levels are there beside the finest. The finest of far away costs as
much to hold as that of nearby: only [streaming](cell-publication.md) lets go of it.

A [pack of levels](level-pack.md) carries the cards of its assets, and the assets that stand for
them, under the digest of the level: a collider that is changed on the way is refused.

## Checked

`cd web && node --test test/asset-card.test.mjs`

- 25 files drawn at random, of nine nodes under one another, turned and stretched, said by
  parts or by a matrix, one mesh carried by four bones: the box is the one that Three
  finds, to 1e-5, and the clips last as long to the bit.
- A crate that is placed by its ID falls as the one that is written by hand, to the bit, and
  so it does with the picture of another asset.

## Limits

- `bounds` is at rest: what a clip reaches is not measured.
- A collider is not checked against the picture. It is the approver's to say, and may be
  smaller or larger on purpose.
- 128 assets and 32 MB in a catalogue, 8 MB, 120,000 vertices and 160,000 triangles an asset,
  32 clips. The catalogue may be given lower limits, and no higher.
