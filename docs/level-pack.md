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
  GLBs, 32 MiB UTF-8 pack; the original schema and catalog limits still apply.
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
