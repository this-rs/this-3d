# Offline level pack v1

A small Node-only host authoring tool. Cook existing `this.world/1` documents
and a host-approved in-memory GLB catalog into one canonical UTF-8 pack:

```js
import {writeLevelPack, loadPackedLevel} from '@this-rs/3d/level-pack';
import {createWorld} from '@this-rs/3d/world';
import {readFile} from 'node:fs/promises';

await writeLevelPack('level.json', [{id: 'yard', document}], {assetCatalog});
const level = await loadPackedLevel(await readFile('level.json', 'utf8'), 'yard');
const world = await createWorld(level.document, {assetCatalog: level.assetCatalog});
// Optional: give this same document.scene and catalog to a rendering adapter.
// Dispose the world when finished.
```

Try `node web/examples/level-pack.mjs /tmp/this-level-pack-demo.json` with the web
package's dependencies installed. The fixture supplies original triangle bytes
and a small authored training yard, relay and independent lane. No network,
automatic filesystem scan, runtime compiler, or game-specific dependency.

## Contract

- Cook trusted, size-bounded, plain JSON source data and approved catalog
  objects; do not pass accessors, proxies or executable values. The host
  approves bytes, hashes, licences and provenance before cooking. Every World
  is constructed and disposed for admission, including collider validation.
- Canonical JSON sorts object keys, assets and levels, keeps authored array
  order, preserves negative zero, rejects non-finite numbers, and ends in a
  single LF. This is the `this.level-pack/1` format, not a standard canonical
  JSON, compression, cryptographic signature or trust policy.
- Each level fingerprint covers its authored content and its exact referenced
  asset IDs/digests/licences/provenance. An unchanged level and dependency
  closure keep their fingerprint. The pack carries each referenced ID once;
  unused assets are excluded. The cooker validates all levels each time, not
  an incremental compilation cache.
- Load verifies canonical bytes, the selected fingerprint and dependency
  closure, the selected GLB hashes and SceneV2 admission. Construct World
  separately for physics admission. Loading one level does not qualify every
  other level, and the hashes detect disagreement, not malicious authorship.
- Bounds: 8 levels, 8 MiB total canonical documents, 16 MiB unique embedded
  GLBs, 32 MiB UTF-8 pack (256 textures in the shared-texture format); the original schema and catalog limits still apply.
  Validate or limit external input size before decoding it in the host.
- `writeLevelPack` validates before staging and renames a complete sibling
  candidate atomically on filesystems supporting replacement by rename.
  It does not promise fsync/crash durability, concurrent-writer coordination,
  or browser availability. A failed admission leaves an existing pack intact.

### Incremental World admission in one Node process

Hosts that recook repeatedly can keep one
`createIncrementalLevelPackCooker()` from `@this-rs/3d/level-pack`. Call
`await cooker.cook(levels, {assetCatalog})` or
`await cooker.write(path, levels, {assetCatalog})`. The report contains
`text` (the unchanged v1 pack format), plus sorted `validated` and `reused`
level IDs. Only the last successful transaction's level fingerprints are
retained (at most eight). A failed cook or file replacement does not advance
that admission baseline; overlapping operations on the same instance reject.
Create a new instance for a cold admission baseline.

Every invocation still validates SceneV2 and hashes the canonical document
and approved GLB closure (including provenance). Only identical fingerprints
skip constructing a headless World. The file is still repacked in full and
`write` atomically replaces it, even on a no-op. This is not a persistent
build cache, selective GLB decoding, or support for external texture paths.

## Loading in a browser

Cooking and writing need Node. Reading does not:
`@this-rs/3d/level-pack/load` exports the same `loadPackedLevel` with
nothing that only Node has (Web Crypto for the digests, no file, no
`Buffer`). `@this-rs/3d/level-pack` re-exports that one function, so every
check a pack goes through in the Node tests is the code a browser runs.

```js
import {loadPackedLevel} from '@this-rs/3d/level-pack/load';
import {mountSceneV2WithAssets} from '@this-rs/3d/scene-v2';

const level = await loadPackedLevel(packText, 'gallery', {format});   // the host fetched the text
const view = await mountSceneV2WithAssets(canvas, level.document.scene, {assetCatalog: level.assetCatalog});
```

The page is handed the pack's text; it reads no URL and no path of its own.

`node scripts/level-pack-browser.mjs blink gecko webkit` cooks two packs in
Node (an asset [imported](glb-import.md) from centimetres and Z up, one from
a left-handed program, two assets sharing one embedded picture, and a plate
with animated morphs, as it was written and as gltfpack
[packed it](glb-expand.md)) and has real browsers load and draw them. Chrome
158, Firefox 162 and WebKitGTK 2.52.6 give the same pixels:

- the level digest computed in the browser is the one Node finds, and only
  the closure of the chosen level is decoded;
- one texture record serves both assets: each shows its exact colour over
  100 × 100 and 200 × 100 pixels, at its own place;
- the shared picture is decoded once and uploaded once, counted on the WebGL
  context itself, for two assets that each hold it twice. Every texture
  object is deleted with the view and the bitmap closed. An asset that is
  loaded after the first frame uploads nothing either;
- at fourteen ticks of two clips, the plate is the parallelogram its two
  weights say, to a pixel;
- a changed base64 character, a trailing space, a renamed level, another
  format or an unknown level are refused in the browser;
- every request the page makes is recorded: code and nothing else.

## Animated morphs

`POSITION_MORPH_LEVEL_PACK_FORMAT` with a catalog of the
`three-position-morph` profile carries named `POSITION` morph targets (at
most eight a mesh) and clips that animate their weights, `LINEAR` or `STEP`,
along with the joints. A weight goes from nothing to all of a target: a clip
that goes beyond is refused, as is one that gives another number of weights
than the mesh has targets. Every weight counts as a key in the budget.
`createAssetAnimator` samples them at the tick it is given, forwards or back.

`cd web && node --test test/level-pack-rig.test.mjs`: a corner that two
targets move, through a cooked pack, at ten ticks of a linear and of a
stepped clip, against the formula of its keys; two instances that share
nothing; a World that is not touched.

## Shared embedded textures (opt-in format)

`SHARED_TEXTURE_LEVEL_PACK_FORMAT` (`this.level-pack/shared-texture/1`) is a
second storage layout for the same approved GLBs. Pass it as `format` to
`cookLevelPack`, `writeLevelPack`, the incremental cooker and
`loadPackedLevel`. The default format and its bytes are unchanged.

```js
import {createIncrementalLevelPackCooker, loadPackedLevel,
  SHARED_TEXTURE_LEVEL_PACK_FORMAT as format} from '@this-rs/3d/level-pack';

const cooker = createIncrementalLevelPackCooker();
const {text, validated, reused, resources} = await cooker.cook(levels, {assetCatalog, format});
// resources.assets   {cooked: ['crate'], kept: ['barrel', 'lamp']}
// resources.textures [{sha256, bytes, width, height, assets: ['barrel', 'crate']}, …]
// resources.bytes    {assets: 31232, stored: 14004}
const level = await loadPackedLevel(text, 'yard', {format});
// level.textures     [{sha256, bytes, assets: ['crate']}]
```

- **One record per distinct PNG.** The cooker finds the byte range of every
  image embedded in each GLB and stores the asset as an ordered list of
  parts: literal bytes, or a reference to a texture by SHA-256. A PNG used by
  several assets, or named twice inside one, is carried once in a `textures`
  table sorted by hash. Assets keep their own ID, hash, licence and
  provenance; a texture has no licence of its own.
- **Exact bytes.** Loading concatenates the parts and hands the result to the
  asset catalog, which checks the approved hash as before. The cooker proves
  the same reassembly for every asset it splits before anything is published.
  Scenes, worlds and renderers receive the same GLB bytes as with the default
  format.
- **Targeted rebuild.** The incremental cooker keeps the split of each asset
  from the last successful cook, keyed by content hash. `resources.assets`
  lists what was split again and what was kept. A new PNG moves exactly the
  assets that embed it and the levels that show them; an asset edited
  without touching its image leaves the texture table byte-identical. The
  text always equals a cold cook of the same sources. A failed cook or file
  replacement does not advance the baseline.
- **Selective decode.** Loading one level decodes only the textures its
  assets reference, once each, and reports them in `level.textures`.
- **Refusals on load.** Texture bytes that do not match their recorded hash
  (`texture digest mismatch`), a missing texture, a texture swapped
  consistently under a new hash (`asset hash mismatch`), an empty part list,
  more than 33 parts, an empty literal or two adjacent literals, unknown
  fields, an unsorted table, and a pack of the other format. Each part is
  counted against the 16 MiB budget of the selected closure before the asset
  bytes are put together, so a small pack naming one texture many times is
  refused without being expanded.

Verified by `cd web && node --test test/level-pack-shared-texture.test.mjs`
(5 tests) on four quads over two noise PNGs: `planks` in crate, barrel and
sign, `glow` in lamp and sign; plus one asset naming the same image bytes
twice. Nineteen injected defects each make a test fail, among them a cache
keyed by asset ID, a failed attempt leaking into the baseline, an unchecked
texture hash, an unenforced reference budget, a range one byte short, a
repeated range not skipped and a texture decoded for an unrelated level.

Limits of this layout:

- A layout of the storage. Each GLB is still decoded on its own at mount,
  but for its pictures: the ones that several assets of a scene embed are
  decoded and uploaded once, whatever the format of the pack. That is by the
  digest of the picture, within one scene; two scenes do not share.
- Whole-image identity: PNGs that differ by one byte are two textures. No
  re-encoding, resizing, compression or mip generation.
- Images are the only typed resource extracted. Meshes, skins, clips and
  materials stay inside their GLB.
- Strict default asset profile only; not combined with the POSITION-morph
  format.
- The split cache is process-local, holds the last successful cook (bounded
  by the 16 MiB asset budget) and is never seeded from a pack read from disk.
- Cooking and writing are Node only; reading is not.
