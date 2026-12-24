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
