# Importing a GLB drawn in another unit, with another up axis or left-handed

glTF is metres, +Y up and right-handed. A file exported from a tool set
otherwise is still a valid GLB, a hundred times too large, lying on its side
or the reflection of what was drawn.
`@this-rs/3d/glb-import` is the offline step where the host says what the
file was drawn in, once, before admission.

```js
import {importGlb} from '@this-rs/3d/glb-import';

const {bytes, report} = importGlb(sourceBytes, {unit: 'cm', up: 'z'});
// report: {format: 'this.glb-import/1', unit: 'cm', up: 'z', scale: 0.01, changed: true, roots: 1, matrix: [...]}
const catalog = await createAssetCatalog([{id: 'bracket', bytes, sha256: sha256(bytes), license, provenance}]);
```

Bytes in, bytes out: no file, no network, no decoding of meshes or images.

## What it does

- Units: `m`, `cm`, `mm`, `in`, `ft`. Up axis: `x`, `y` or `z`. For a
  left-handed source, `mirror`: the source axis that runs the other way.
- The scene's roots are placed under one new node, `this.import`, whose
  matrix is a uniform scale, the mirror when one is declared, and the
  rotation that brings the source up to Y: Z up sends source Y to −Z, X up
  sends it to −X. **Nothing is resampled**: vertices, inverse bind matrices
  and animation tracks keep their own numbers, and the binary chunk is
  carried byte for byte.
- `extras["this.import"]` records what was declared: `{format, unit, up}`,
  and `mirror` when there is one. A file that carries it is refused a second
  time.
- `{unit: 'm', up: 'y'}` returns the very bytes it was given.
- The same input gives the same bytes. The result has another hash than the
  source: it is another asset revision, approved on its own.

## A left-handed source

A program with a left-handed frame that writes its own numbers into a GLB
writes the reflection of the object: text reads backwards, a right hand is a
left one. No rotation undoes that; one axis has to run the other way. Any of
the three does, and which one decides where the object faces:

| Source | Declare | Its front afterwards |
| --- | --- | --- |
| Unity, Direct3D: Y up, Z forward | `{mirror: 'x'}` | +Z, the front of glTF |
| Unreal: centimetres, Z up, X forward | `{unit: 'cm', up: 'z', mirror: 'y'}` | +X |

The matrix then has a negative determinant. glTF gives that a meaning, and
Three follows it: what was the front of a triangle in the source stays its
front, so a one-sided material still shows its right side. An exporter that
already converts to glTF's frame, as the usual ones do, needs no mirror: the
sign that one is needed is an object that is its own reflection.

## Refused

Before anything is parsed further: not a `Uint8Array`, under 20 bytes or over
64 MiB, not binary glTF 2, a declared length that is not the length given, a
JSON chunk over 8 MiB or longer than the file, anything but one binary chunk
after it, invalid UTF-8 or JSON, `asset.version` other than `2.0`.

Then, because this profile does not guess: no scene or several scenes, roots
that are missing, repeated or out of range, an unknown unit or axis.

The import does not approve anything. An external buffer or image, a
required extension, an accessor count or a buffer length that promises more
than the file holds are all carried through unchanged and refused by
`createAssetCatalog`, before any decode or upload.

## Verified

`cd web && node --test test/glb-import.test.mjs` (6 tests):

- a triangle drawn in centimetres with Z up, under a node moved 10 cm: its
  known vertex (110, 20, 250) cm is at (1.10, 2.50, −0.20) m, three ways: by
  hand from the output file alone; through catalog admission and the built
  Three scene; through a cooked level pack, placed by its node. Without the
  import the same file is read at (110, 20, 250) m;
- identity is the same bytes, a conversion is deterministic, keeps other
  `extras` and is refused twice; a file with no binary chunk converts;
- each unit with each axis up and each mirror: the images of the three source
  axes, a uniform scale, no shear, and a determinant that is negative when,
  and only when, a mirror is declared;
- a tripod with arms of one, two and three metres to its right, up and to its
  front, told by three left-handed programs: after the import its arms and
  the front of its triangles are where they were drawn, and without it the
  arms are the other hand (a triple product of −6 for 6);
- a skinned, animated asset under four conversions, two of them mirrored: at
  four ticks of its clip, every position is the conversion of the source's
  position, to 10⁻⁶ m;
- 20 malformed, truncated, oversized, multi-scene or mislabelled inputs
  refused; an external buffer, an external image, a required extension, an
  accessor count bomb and a buffer length bomb refused at admission after
  import, next to a control that is admitted.

In Chrome, Firefox and WebKitGTK (`node scripts/level-pack-browser.mjs blink
gecko webkit`): a plate drawn 100 cm wide and 100 cm tall with Z up,
imported, cooked into a pack and drawn at one centimetre per pixel covers
exactly 100 × 100 pixels, standing on the ground; the unconverted file in the
same pack does not. A one-sided sign from a left-handed program shows its
flag on the right and nothing from behind; read as right-handed, the same
file shows it on the left.

## Limits

- One scene per file. Cameras and lights inside the GLB are not looked at.
- The conversion is a node, not a rewrite: a tool that reads the raw vertex
  data still sees centimetres.
- One axis can be mirrored, and all three must run at the same scale.
- Nothing detects the unit, the up axis or the hand of a file: the host
  declares them.
