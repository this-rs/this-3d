# Scene primitives: one contract for drawing, authoring and collision

`@this-rs/3d/scene-primitives` states, without a renderer, what each of the
seven SceneV2 primitives is. Renderers, the editor and the world are tested
against it; it never derives a collider from a mesh.

```js
import {PRIMITIVE_CONTRACT, primitiveHalfExtents, primitiveCollider, describeNodeRoles} from '@this-rs/3d/scene-primitives';

primitiveHalfExtents({kind: 'capsule', radius: 0.3, halfHeight: 0.6});   // [0.3, 0.9, 0.3]
primitiveCollider({kind: 'cylinder', radius: 0.5, height: 1.6});         // {kind:'cylinder', radius:0.5, halfHeight:0.8}
primitiveCollider({kind: 'sphere'}, [1, 1.5, 1]);                        // null: no sphere is an ellipsoid
describeNodeRoles(worldDocument);                                        // one row per scene node
```

## Vocabulary

Dimensions are local metres within 0.01–100. Every primitive is centred on
its node origin, so its bounds are symmetric and the node pose is the pivot
pose.

| Kind | Fields (default) | Axes | Half extents | Exact collider |
| --- | --- | --- | --- | --- |
| `box` | `width`, `height`, `depth` (1) | X, Y, Z | w/2, h/2, d/2 | `box`, any scale |
| `sphere` | `radius` (0.5) | all | r | `sphere`, uniform scale only |
| `cylinder` | `radius` (0.5), `height` (1) | Y | r, height/2, r | `cylinder` with `halfHeight = height/2`, equal X and Z scale |
| `capsule` | `radius` (0.5), `halfHeight` (0.5) | Y | r, halfHeight + r, r | `capsule`, uniform scale only |
| `plane` | `width`, `depth` (1) | XZ, normal +Y | w/2, 0, d/2 | none |
| `quad` | `width`, `height` (1) | XY, normal +Z | w/2, h/2, 0 | none |
| `arrow` | `length` (1), `radius` (0.035 × length) | Y | 2.6 r, length/2, 2.6 r | none |

A capsule's `halfHeight` is its cylindrical part only; a cylinder's `height`
is its full height. Confusing the two is the mistake the tests inject.

## Visual, physical or proxy

`describeNodeRoles(document)` reads a world document and gives each scene
node one role:

| Role | Meaning |
| --- | --- |
| `visual` | no body: the node is drawn and nothing collides with it |
| `physical` | its body's collider is exactly the drawn primitive, scale included |
| `proxy` | its body declares another collider; `differences` lists the fields |
| `sensor` | its body is a sensor volume |
| `actor` | it is an actor, moved by the controller capsule |

A body on a mesh or asset node is always a `proxy`, and so is a sphere or
capsule under a distorting scale: `exact` is `null` and nothing is inferred.
A box under `scale: 2` whose collider was left at the unscaled size is a
`proxy` with the three half extents that differ.

## Coverage, measured

One hand-written fixture,
`crates/optics/tests/fixtures/primitive-contract.json`, holds each kind
with explicit and with default dimensions: authored half extents and the exact
collider. Every renderer is measured against it.

| Kind | Three 0.187.0 (`scene-v2`) | Ray tracers: Rust (`this-3d-optics` 0.1.0, used by Leptos) and WebGL shader | Rapier collider 0.21.0 |
| --- | --- | --- | --- |
| box | extents, pivot, rotated axes, UV 0..1 | extents, straight and turned | extents along rotated axes |
| sphere | same; U overshoots 0..1 by half a segment at the poles | same | same |
| cylinder | same, UV 0..1 | same | same |
| capsule | same; U overshoots like the sphere | same, whole outline, surface and normals | same |
| plane | extents, every normal +Y, UV 0..1 | same; invisible edge-on | no collider |
| quad | extents, every normal +Z, UV 0..1 | same; invisible edge-on | no collider |
| arrow | extents with the head | same, whole outline, surface and normals | no collider |

- **Three**: geometry bounds within 2 µm of the contract at both quality
  levels, bounds symmetric about the pivot, a corner carried by the node
  matrix to the analytically rotated position.
- **Three in a real browser**: `web/scripts/primitive-display-browser.cjs`
  draws every case through WebGL in Chrome (158 on a software rasteriser
  here and on CI), straight and turned so that no axis stays in place, and
  measures the silhouette through the same three orthographic views at 1 cm
  per pixel: all 28 are within one pixel of the contract, arrow head and
  capsule caps included. A flat shape seen edge-on draws nothing.
- **Rust tracer**: silhouettes rendered through three orthographic views at
  1 cm per pixel, straight and turned, all 28 within one pixel of the contract.
  For the capsule and the arrow, every pixel of the image is checked in four
  poses, one of them stretched unevenly: each is covered or not as the outline
  of the contract says, to a tenth of a pixel.
- **Surface of the capsule and of the arrow, Rust tracer**: 1,200 random solids
  (size, pose, uneven scale), one random line each. Every crossing is where a
  march over the contract's own formula finds it, to 10⁻⁸ of the size of the
  solid, with its normal. 48,000 rays aimed at the planes where two surfaces
  meet all hit. A line that crosses the shaft and the head separately finds
  its four crossings, and a face seen from its back hides nothing.
- **Glass**: with an index of 1, what is left of the light behind a glass
  capsule or arrow is what its own thickness lets through, to a millionth.
- **WebGL shader** (`@this-rs/3d/optics/gpu` and the Leptos WebGL path): the
  same 28 silhouettes within one pixel, in a real browser; 27,036 pixels of a
  lit white capsule and arrow, straight and turned, within half a byte of the
  light computed from the contract's normals. In the optics demo, at 600 × 400
  with four samples, the shader and the Rust tracer differ on 9 of 240,000
  pixels for a glass capsule and on 4 for an arrow. The kernels of these two
  shapes are compiled only for the scenes that hold one: others run the same
  program as before.
- **Collider**: rays along each rotated local axis reach the contract extent
  within 0.1 mm for the four solids.

The ray tracers draw exact surfaces where Three draws facets: a capsule or an
arrow is up to a facet's sagitta larger in the tracers. Until #304 the Rust
tracer drew a capsule as a cylinder of the same volume, 11% shorter, and an
arrow as its shaft.

## Reproduce

```sh
cd web && npm ci --ignore-scripts && node --test test/scene-primitives.test.mjs
cargo test --locked -p this-3d-optics --test primitive_contract
cd web && node scripts/primitive-display-browser.cjs    # needs Chrome; set CHROME_PATH or install playwright's
node scripts/check-controlled-defects.mjs --issue 168   # fourteen deliberate defects, each must fail its witness
node scripts/check-controlled-defects.mjs --issue 304   # the analytic capsule and arrow
```

**The whole authoring chain, per shape.** For one parametrized case of each
of the seven kinds: the document is validated, the shape is added by an
editor batch and turned by a second one (a rotation that leaves no axis in
place), the snapshot is serialized to text and read back identical, an
editor opened on that text holds the same document, and Three is given the
contract bounds about the pivot, at the authored place, along the turned
axes, with unit or face normals and UVs spanning 0..1. Undoing the turn
restores the previous text and the straight axes; undoing the addition
removes the shape and leaves the earlier ones; redoing both gives the very
same text. A mixed batch refused afterwards (a valid addition with a
non-finite one, a valid move with a non-finite scale) leaves the document
and all fourteen undo steps intact.

**Controlled defects, reproducible.** `scripts/controlled-defects.json`
lists fourteen defects for this lot and the witness each must fail; CI
applies them one by one. Two of them are seen by the browser measurement:
an arrow drawn without its head and a cylinder of half its height. Five change a half-height factor — in the contract
(cylinder, capsule), in the exact collider, in what Three is given, and in
what the physics backend is handed — and are caught by the analytic
fixture or by the comparison with the collider in the world. The others are
an editor that clears redo before validating, publishes before validating,
keeps a single undo step or drops a rotation; a renderer that inverts the
node rotation or lays the quad down; and a coverage table naming a Three
version the tree does not use.

The web test also checks that the validator and the contract accept and
refuse the same primitives, that a real world admits the document whose
roles are described, and that an editor batch containing an unknown field or
a non-finite size is refused whole with its redo history intact, for every
kind. Nine injected defects in the contract (cylinder half height taken for
its height, capsule bounds without caps, quad taken for a plane, scale
ignored, a distorted sphere called exact, a collider invented for an arrow,
unknown fields accepted, a differing proxy called physical, a fixed arrow
radius) each make the web test fail; on the Rust side a doubled height and a
plane given for a quad are measured and refused.

## Not covered

The browser measurements run on a software rasteriser, not on a GPU. No UV or
texture comparison between the renderers. The WebGL shader works in single
precision and refuses a glass arrow, which is not convex. A shadow through a
glass arrow is absorbed from its first to its last crossing, the air between
shaft and head included, as for a glass mesh. No new primitive, no cone or
torus, and no per-backend tessellation budget.
