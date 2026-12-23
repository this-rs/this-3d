# Drawing ropes, sheets and what is left of them

`@this-rs/3d/lattice-skin` (`web/presentation/lattice-skin.js`) turns a
[spring lattice](spring-lattice.md) into one closed surface, in plain numbers. It
knows no renderer: Three.js, a [SceneV2 document](scene-camera.md) and the Leptos view
are fed by it, and Rust finds the same bits.

- **A sheet has two sides and a rim**, `thickness` apart. The faces must all be
  turned the same way; those of `sheetLattice` and `clothLattice` are, and
  `sheetFaces(columns, rows)` lists them for a sheet that has none.
- **A cord is round**, mitred where it turns, with rounded ends. Every link that
  no face goes along is one: the links of a rope, the threads that a tear leaves
  between two shreds.
- **All that holds is drawn, and nothing that is broken.** A face goes with the
  first link along it that breaks. What is left of its other links is drawn as
  threads, until they break too.

```js
import {createLatticeSkin} from '@this-rs/3d/lattice-skin';
import {sheetFaces} from '@this-rs/3d/spring-lattice';

const skin = createLatticeSkin(spec, {faces: sheetFaces(17, 17), thickness: .01});
skin.update(lattice.positions, lattice);          // true when there are other triangles than before
skin.positions; skin.normals; skin.uvs; skin.indices; skin.vertices; skin.low; skin.high;
```

`lattice` is anything that says where the nodes are and what holds: a state, a
checkpoint, what `peek` of a [lattice in a World](lattice-world.md) returns. The
surface depends on that alone, not on what was drawn before. A picture is laid
once over the sheet at rest unless you give `uvs`.

## In Three.js

```js
import {createLatticeView} from '@this-rs/3d/lattice-three';

const view = createLatticeView(spec, {material, faces, thickness: .01, castShadow: true});
scene.add(view.object);
view.tell(lattices.peek('cloth'));   // after each tick
view.show(alpha);                    // before each frame: between the last two ticks
view.dispose();                      // everything it held on the graphics processor
```

One mesh. Its buffers are written over while the triangles stay the same, and
replaced when something breaks. When the zero of the World moves,
`tell(…, {by})` says by how much, so that what is drawn between the two ticks
stays where it is. The material is yours.

### A piece that a body carries

What a World has [taken over](lattice-world.md#torn-off) keeps its look: `places`
says where each bead is in the solid.

```js
const {nodes, links, places, spawn} = lattices.piece('cloth', 1);
const rag = view.part({nodes, links, places});
scene.add(rag.object);                        // then, each frame, where its body is
rag.object.position.set(...world.pose('rag').position); rag.object.quaternion.set(...world.pose('rag').rotation);
rag.dispose();
```

`nodes`, `links` and `places` are plain numbers: keep them with a save, and the
piece can be drawn again.

## In a document

`latticeNode(id, surface, {material, uv, position, quaternion, castsShadow, receivesShadow})`
is a mesh node of SceneV2, for a still picture, for the tracer, for a file. Rust
and Three read it alike.

## In Leptos

`this-3d-leptos` with `features = ["lattice"]` has `<LatticeView>`: the same
surface, found by the native twin and drawn by WebGL 2 straight from Rust. No
Three.js, and no document written and read again at each frame.

```rust
use this_3d_lattice::{Common, Input, Lattice, Skin, SkinOptions, rope};
use this_3d_leptos::{Eye, LatticeView};

let surface = RwSignal::new(skin.surface().clone());
view! { <LatticeView surface=surface eye=Eye::default() width=640u32 height=360u32 label="Rope" /> }
// Before each frame:
lattice.step(&Input::default())?;
skin.follow(&lattice)?;
surface.set(skin.surface().clone());
```

One colour, one light, edges smoothed by the browser (`smooth`). The vertices
are sent each time, the triangles when they change, and the last frame is drawn
again after a lost context. `crates/leptos/examples/lattice.html` is a flag in
the wind that tears.

## Nothing shows through

A cloth is held away from what it lies on by its beads, and drawn between them.
What sticks out between two beads would be seen through it. In the browser check
a cloth falls on a table; every thirty steps the table is painted in a colour
that nothing else has, and looked at from above:

| Radius of a bead, over the length of a link | Pixels of table seen, for 244,738 of cloth |
| --- | --- |
| 0.7, that of the check | 0 |
| 0.5 | 0 |
| 0.3 | 1,050 to 1,820 |

So: a `radius` of half a link. Two beads `d` apart clear a right-angled edge when
theirs is `d / 2√2`, and the diagonal of a square is √2 links. Where three faces
of a box meet it takes 0.54 of a link, in the worst place there is; on a ball or
a slope far less will do.

## What is verified

`cd web && node --test test/lattice-skin.test.mjs`, and in real browsers
`node scripts/lattice-browser.mjs blink gecko webkit`.

| Property | Oracle | Result |
| --- | --- | --- |
| A sheet at rest | Length × width × thickness, by the divergence theorem over the triangles | within 1e-9 m³ of 0.0096; closed: each side of a triangle is shared by one other, turned the other way |
| A cord | Distance from each vertex to the links beside it | the radius, within 3e-7 m, however it turns; so are its ends |
| Torn at random | A list, made another way, of the links that hold | each of those is drawn, none of the broken ones |
| Not a matter of history | A skin made afresh from the state | the same numbers |
| A piece | The surface before the World took it over | the same vertices, within a micrometre; it goes where its body goes |
| Between two ticks, and when the zero moves | By hand | within 2e-5 m |
| Buffers | Counted in WebGL: 630,080 bytes held, then freed | the same |
| A cloth on a table, a curtain that a ball tears, a weight on a rope, in Chrome 158, Firefox 162, WebKitGTK 2.52; 900 steps in Chrome 159, Firefox 162 and Safari 27.2 on an Apple M1 | The run of Node | the same bits: 630 links torn, three shreds |
| Rust | `node scripts/check-lattice-parity.mjs`: 160 skins in a few poses each, 179,188 triangles | the same bits |
| WebGL from Rust, Three.js, and the tracer of `crates/optics` | Which pixels each covers | the same ones: 22,776, 8,459 and 10,415 at three moments of the flag |

Controlled defects: `node scripts/check-controlled-defects.mjs --issue 332`.

What it costs is [with the rest](spring-lattice.md#what-it-costs).

## Limits

- **Two faces that share a side must be turned the same way**, and a side is
  shared by two at most. A Möbius strip is refused.
- **The rim is square**, and a crease is as sharp as the lattice makes it: normals
  are those of the nodes, averaged over the faces around each.
- **What breaks is drawn as broken from one tick to the next.** There is no fray,
  no half-torn face.
- **Until 0.187, Three may draw a geometry one frame late**: in a frame without
  lights that comes after one with shadows, it shows what the mesh was before
  the last `show()` ([#35099](https://github.com/mrdoob/three.js/issues/35099)).
  Frames that all have shadows, or none, are not concerned.
- The Leptos view has one colour and one light. A textured flag is a matter for
  Three.js, or for a document.
