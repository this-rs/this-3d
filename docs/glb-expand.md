# Taking a GLB that was packed for the network

`gltfpack` and the tools that write the same extensions make a smaller file
to send, and one that `createAssetCatalog` refuses: its buffer views are
compressed streams, its vertices are small integers, its texture coordinates
are stretched by the material. `@this-rs/3d/glb-expand` is the
offline step that gives the plain file back, once, before admission.

```js
import {expandGlb} from '@this-rs/3d/glb-expand';

const {bytes, report} = await expandGlb(packedBytes);
// report: {format: 'this.glb-expand/1', changed: true, streams: 4, rewritten: 3,
//          removed: ['EXT_meshopt_compression', 'KHR_mesh_quantization', 'KHR_texture_transform']}
const catalog = await createAssetCatalog([{id: 'wave', bytes, sha256: sha256(bytes), license, provenance}]);
```

Bytes in, bytes out: no file, no network. What a pack carries and a browser
draws is the plain GLB, approved by its own digest and judged by the same
admission as any other.

## What it does

| Extension | What becomes of it |
| --- | --- |
| `EXT_meshopt_compression`, `KHR_meshopt_compression` | each stream is decoded into a plain buffer view: vertices, triangles and index sequences, with every filter of the format |
| `KHR_mesh_quantization` | positions, normals, tangents, texture coordinates and morph targets become 32-bit floats; normals and tangents are given their unit length back |
| `KHR_texture_transform` | offset and scale are written into the texture coordinates |

- Normalized animation outputs, which core glTF allows and admission does
  not, become floats too; rotations are given their unit length back.
- The nodes are not touched. The tool puts the size of a rounded mesh in the
  node above it, and it stays there.
- Everything that is no longer used is left out: fallback buffers, packed
  views, integer accessors.
- `extras["this.expand"]` records the format, the extensions removed and the
  SHA-256 of the packed file. The approved asset says which bytes it came from.
- A file that uses none of these extensions is returned as the very bytes it was.
- The same input gives the same bytes.

It comes before [`importGlb`](glb-import.md) when a file needs both.

## Refused before anything is decoded

Every size a file declares is held to `decodedBytes`, 48 MiB unless a caller
lowers it, and added up before the first stream is read: an element count of
two thousand million, or several streams that are each acceptable and not
together. So are a stream outside the file, a size that is not the one of its
buffer view, an element width, mode or filter the codec does not have, an
unknown extension on a buffer view, and a first buffer that is not the one of
the file. The container is checked as [the import](glb-import.md) checks it.

Then: a stream the decoder finds malformed, an accessor that reaches past its
view, a texture transform with a rotation, and two textures of a material
that stretch the same coordinates in two ways, which vertices cannot hold.

Nothing comes back from a refusal, and nothing here approves anything. An
extension that is not in the table is carried through, and refused at
admission like the external files, the bounds and the budgets of any GLB.

## What it saves

The plain file first, then what compresses it. `node web/scripts/compression-cost.mjs`,
sizes in kB, times in milliseconds on one core of an Intel Xeon at 2.10 GHz under Node 22;
14 bits for a position and 8 for a normal, by both tools:

| | Relief, 12,544 triangles | Relief, 50,176 triangles | Cloth of eight bones, a clip and a texture, 6,144 |
| --- | --- | --- | --- |
| **Plain** | 227 | 904 | 208 |
| gzip, brotli, as a server sends it | 178, 143 | 713, 569 | 40.6, 15.9 |
| meshopt (`gltfpack -cc`) | 52.9 | 193 | 30.4 |
| the same, sent through gzip | 29.6 | 115 | 6.3 |
| Draco | 20.6 | 62.9 | – |
| *Undone:* gzip, brotli | 1.0, 2.4 | 3.5, 8.9 | 0.5, 0.8 |
| *Undone:* meshopt, by `expandGlb`, plain file and all | 3.9 | 14 | 3.9 |
| *Undone:* Draco, its arrays alone | 4.2 | 16 | – |
| *Admitted,* whatever it came in | 0.7 | 2.1 | 2.4 |

What was chosen from there:

- **A pack carries the plain file.** What the approver signs is what is drawn, and its
  digest does not depend on a codec.
- **A download can still be small.** The same packed file gives the same plain bytes in
  Node, Chrome, Firefox and WebKit (`node scripts/level-pack-browser.mjs`): a host may send
  the packed one, an eighth of the plain or less once it is through gzip, undo it in the page and
  admit what comes out under the digest that was approved. The decoder is the one that Three
  ships, served from where the page is.
- **No Draco.** It takes another third or half off a still model, for the time that meshopt takes. It
  is a second decoder to ship, it puts the vertices in an order of its own, and it knows nothing
  of clips, skins and morphs. The day that a page downloads tens of megabytes of
  still models it is worth another look.

## Verified

`cd web && node --test test/glb-expand.test.mjs` (6 tests):

- a wave packed by gltfpack 1.3.0, with the codec of each name and once with
  floating-point vertices, mounted from a cooked pack: each of its 153
  vertices, its normals, its texture coordinates and its 256 triangles
  against the formula they were made from. The largest gaps are half a step
  of the rounding asked of the tool: 0.061 mm over two metres at 14 bits,
  0.64° for a normal of 8 bits;
- a plate with two animated morphs and a skinned sheet with a clip that
  drives a joint and a morph, packed by the same tool: a known vertex at ten
  ticks of two clips, and at five, against its formula;
- a mesh whose every view is a stream, made with the encoder of the codec:
  each mode, each filter, both widths of index, under both names. The numbers
  that went in come out, and the reference decoder of the format, written
  apart from the one Three ships, gives the same file but for roundings;
- the marks, the determinism, a second pass that changes nothing, an import
  after it;
- 28 files refused with not one stream decoded; 18 more refused later;
- each byte of a packed file changed in turn: a refusal in words, or a file
  that admission judges, never another error.

In real browsers, `node scripts/level-pack-browser.mjs blink gecko webkit`
draws the breathing plate twice in one pack, as it was written and as
gltfpack packed it: the same parallelogram at each of 14 ticks.

## Limits

- One decoder, the one that ships with Three (`three/addons/libs`), which
  needs WebAssembly. `three` is therefore needed where files are expanded.
- The rounding of the tool stays: expanding does not bring back what it lost.
- The codec has no checksum. A changed byte can be another vertex; it is the
  digest of the approved bytes that tells.
- Draco, KTX2, WebP, FBX and USD have no adapter: such a file is refused at
  admission.
- A pack carries the plain file: [what that costs](#what-it-saves).
