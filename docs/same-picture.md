# The same picture from both engines

A document of the scene format can be drawn by Three in a page and by
the Rust tracer, natively or in WebAssembly. This page says where the two pictures
are the same, by how much, and where they are not yet. What the tracer leaves out of
a document it names, field by field: see
[Accepted but not rendered](scene-materials.md#accepted-but-not-rendered).

## Where it stands

| What a document says | The two pictures |
| --- | --- |
| Camera, place, solids, meshes, instances, hierarchy | the same surfaces at the same depth: [render-contract.md](render-contract.md) |
| `baseColor`, `roughness`, `emissive`, `ior`, `metallic`, and every lamp | the same within a byte: [below](#surfaces) and [the law](render-contract.md#matter-and-light). A metal of the tracer mirrors the scene besides, which Three's does not |
| Textures, reliefs, projections, colours of a mesh, varnish, cloth, holes, veils | the same within a byte: [below](#surfaces) |
| A liquid or a thin glass with its light followed (`light: 'followed'`), its caustics | the same within a few bytes: [clear-bodies.md](clear-bodies.md) |
| Thick bodies of glass, one clear body behind another | not everywhere: [its limits](clear-bodies.md#limits) |
| The shadow of a clear body without `caustics` | tinted by the tracer, black in Three |
| `environment`, `post`, `effects`, `shadow.softness` | drawn by Three alone; the tracer names them |

It holds from Three r186 on. Before, Three drew by [another law](render-contract.md#engines-and-machines).

## Surfaces

Everything that a document can say of a surface, in thirteen small scenes
(`web/examples/same-picture/scenes.mjs`); a field added to the format without a
place in them fails a test.

| Scenes | What shows |
| --- | --- |
| `patterns` | the ten procedural patterns and one with holes, at one texel a pixel, beyond the edge of the tile too |
| `matters` | textures of roughness, metal, emission and relief, each by itself and with a colour; which channel each reads; colours of a mesh; a varnish over a relief; a cloth |
| `wrapped`, `embossed` | the six solids that wear one texture, ahead and from above: which way it goes round each, where it starts, which way its relief leans |
| `projected` | `mapping: 'triplanar'` with a colour, a relief and a roughness, on solids that are turned and stretched, on instances and on a mesh without coordinates |
| `layered` | varnish smooth and rough, over a relief or not, cloth, and one over the other, on balls and sheets, under three kinds of lamp |
| `painted` | colours at the corners of a sheet, with a texture and a relief, from both sides |
| `cut`, `cut-shade` | holes that let the light of a lamp through, by coordinates and by projection, their shadows seen from above, and a veil that hides half of what is behind it |

Each is drawn at 48 × 36 pixels by the tracer
(`crates/optics/tests/same_picture.rs`), and by real browsers through
`mountSceneV2` (`node web/scripts/same-picture-browser.mjs blink gecko webkit`). **No
pixel is set aside.** Where a small step to the side shows something else, the edge
of a texel or of a shadow, the tracer says how far that goes within an eighth of a
pixel, half a pixel for a shadow, and WebGL has to be within it. Where two faces meet,
a browser blends what each of them is at the centre of the pixel: there it has 24
bytes, for all but one edge in a hundred.

| sRGB bytes, of 255 | Pixels | Held to | Measured, Chrome, Firefox and WebKit over llvmpipe | SwiftShader |
| --- | --- | --- | --- | --- |
| Inside a face, all scenes | 17,496 | 2 | 1.1 at most | 1.5 at most |
| the middle one, on the surfaces | | 0.5 | 0.38 to 0.44 | 0.38 to 0.44 |
| Where faces meet | 4,968 | 24, one in 100 beyond | 8 at most | 8, and two of them 44 |

Half a byte is the rounding of a byte.

**The textures are the same bytes.** The Rust tracer makes the 128 × 128 texels that
the page hands to its graphics processor by its own code: 21 patterns read as colours,
as numbers and as slopes have the same sums over their 65,536 bytes.

35 controlled defects are kept with this page (`node
scripts/check-controlled-defects.mjs --issue 364`): a relief that leans the other way,
a hole that stops the light, a varnish that takes nothing, a veil mixed as the screen
shows it.

## What had to change

- **The tracer samples textures.** It took each for its mean, and left reliefs,
  projections, varnish, cloth, colours of a mesh and holes out. A surface is now seen
  through its skin at the point that a ray meets, in shadows and mirrors too.
- **A highlight is as wide as the pixel that shows it.** Three makes a curved surface
  rougher by what it turns from a pixel to the one that a graphics processor shades
  with it. The tracer does the same, for the surfaces that the eye sees first.
- **What a bounce loses** is read in the same table by both: the tracer had fits, half
  a hundredth off on rough metals.
- **Veils are mixed in light.** On a canvas, WebGL mixes a half-hidden colour as the
  screen shows it, and with a finish as light: two pictures of one document. While
  something that lets through shows, `mountSceneV2` goes through light, with a finish
  or without. A scene of opaque things is drawn straight on the canvas, as before.
- **A projected material casts the shadow of its holes.** Three looked them up by
  texture coordinates, where they are not.

## Limits

- `quality: 'standard'`, whose textures are read at the nearest texel. `high` filters
  them, and draws rounder solids; the tracer does not filter.
- Round solids are polyhedra in Three. Patterns on them are wide here: a fine one is
  up to a hundredth of the radius aside.
- The widening of highlights is for what is seen first. In a mirror or through glass a
  highlight is as narrow as the surface makes it.
- `Backend::RustGpu`, the tracer's shader, reads no texture: each is its mean there,
  and what lies over a surface is left out; `unrendered()` says so.
