# Film scene: the simulated surface handed to the renderers

Natively, bit for bit: [native-liquids.md](native-liquids.md).

`@this-rs/3d/film-scene` (`web/presentation/film-scene.js`) turns the
thickness a [thin film](thin-film.md) simulated into what a renderer draws,
and gives the optics of a film of that thickness in closed form. It is
presentation only: no solver reads it, and building a scene changes no
receipt. This is the rendering part of
[#185](https://github.com/this-rs/this-3d/issues/185).

```js
import {filmMaterial, filmSceneNode, filmTransmission} from '@this-rs/3d/film-scene';

const built = filmSceneNode(film, {slope: 10 * Math.PI / 180, material: 'liquid'});   // null while the film is dry
const scene = {version: '2', nodes: [...tray, built.node],
  materials: [filmMaterial({id: 'liquid', ior: 1.333, attenuationColor: [.25, .55, .9], attenuationDistance: 2e-3})]};
// built.tick is the tick of the film the mesh was read from

filmTransmission({thickness: 2e-3, cosIncidence: Math.cos(50 * Math.PI / 180), ior: 1.333,
  attenuationColor: [.25, .55, .9], attenuationDistance: 2e-3});
// → reflectance of one face, refracted cosine, chord, and what the film transmits and reflects per channel
```

## Contract

- **The volume is the field.** `filmVolumeMesh(film)` is a closed triangle
  mesh in the plane's frame: vertices at cell centres, at the cell's thickness
  on top and on the plane underneath, exactly as `film.surface()` places them.
  A quad of four neighbouring cells is part of the volume when all four hold
  at least `wet` metres (a micrometre by default); where the film ends there
  is a wall, and where it is dry there is no geometry. A dry film is `null`.
- **Closed, facing out.** Every edge is shared by two triangles wound opposite
  ways. A renderer that follows rays therefore crosses the film along its
  true thickness.
- **Same tick.** The mesh carries the tick of the film it was read from.
- **Material.** `filmMaterial` is a SceneV2 transmissive material: index,
  attenuation colour (what is left of each channel after
  `attenuationDistance` metres) and the one `thickness` a rasteriser uses.
- **Closed-form optics.** `refractedCosine` (Snell), `fresnelReflectance`
  (unpolarised Fresnel, 1 beyond the critical angle) and `filmTransmission`
  (a flat film between air and air: Beer–Lambert along the refracted chord,
  all internal reflections summed, no interference).
- **Nothing mechanical.** Reading the field, building nodes, changing optical
  parameters or scribbling on the returned arrays changes no receipt and no
  checkpoint.

## Two renderers, one document

The same SceneV2 document goes to both renderers the engine has:

| Renderer | How it draws the film | Where |
| --- | --- | --- |
| Rust tracer (`this-3d-optics`): native, or WebAssembly — what a Leptos `SceneView` draws in its Rust mode | follows each ray: Fresnel at each face, Snell, absorption along the true chord, six bounces | `crates/optics` |
| Three (`mountSceneV2`), which is what a Leptos `SceneView` mounts in its Three mode | rasterises the same triangles; transmission with **one** thickness for the whole mesh | `web/src/scene-v2.js` |

They agree on **where the surface is**; they do not draw the same colour, and
no test here says they do.

## What is verified

The reference: the flooded, weightless tray of the [recipe](tray-recipe.md)
after 45 s — the film is 2 mm deep everywhere but over the coupon, which drank
exactly 1 mm — over a bed that glows white, under a ceiling that glows orange,
seen by an orthographic camera at 0°, 50° and 75° from the plane's normal.

```sh
cd web && node --test test/film-scene.test.mjs                      # 4 tests
node web/examples/film-optics/generate.mjs --check                   # the stored scenes are the simulated field
cargo test -p this-3d-optics --test film_reference                   # 3 tests: the tracer against closed forms
cd web && CHROME_PATH=… node scripts/film-optics-browser.cjs         # WebGL against the tracer
cd web && node --test test/film-optics-wasm.test.mjs                 # the WebAssembly tracer against the native image
```

| Property | Reference | Measured |
| --- | --- | --- |
| The mesh is the field | thickness of the same tick; volume under the two triangles of each wet quad; every edge walked once each way | top vertices equal the cell thickness exactly, eight times along the film's advance; enclosed volume within 1e-12; closed with a hole, with a dry corner, at the front |
| Fresnel | `((n−1)/(n+1))²` at 0°; Brewster `½((n²−1)/(n²+1))²`; reciprocity; total reflection beyond the critical angle | 1e-15; R = 0.02037 at 0°, 0.03367 at 50°, 0.21238 at 75° for n = 1.333 |
| Snell | `n sin t = sin i` | 1e-15; 2 mm seen at 50° is a 2.444 mm path, not the 3.111 mm of a straight ray |
| Beer–Lambert | one attenuation distance leaves the attenuation colour; twice the thickness, its square | 1e-15 |
| Energy | a clear film transmits `(1−R)/(1+R)` and reflects the rest | sum = 1 within 1e-15 at 0°, 50°, 75° |
| The tracer on the simulated film | at nine probes (three incidences × over the coupon, upstream, downstream): reflected ceiling + transmitted bed, worked out in the Rust test from Snell, Fresnel and Beer–Lambert | within 1.5e-5 of the form with the bounces the tracer follows (three crossings, two returns); those it does not follow are worth under 1.5e-4; depth of the film's top within 2 µm |
| Each effect seen separately (50°) | no film: the bed exactly. Index 1: straight chord, no reflection. No absorption: `(1−R)/(1+R)`. Dark ceiling: transmission alone. A wrong form (straight chord with the true Fresnel term) | each within 2e-5 of its own closed form, and at least 0.01 away from the reference image |
| Thickness is seen | 1 mm over the coupon, 2 mm beside | red channel 0.525 against 0.279 at 0°, 0.471 against 0.234 at 50°, 0.642 against 0.470 at 75° |
| WebGL against the tracer, real browser | silhouette; camera-axis depth of every interior pixel | no pixel changes hands. Depth: within 0.6 µm on the three frames under llvmpipe (Chrome 158); under SwiftShader (Chrome 159, the CI) 0.4 µm head-on, 0.14 mm at 50°, 0.46 mm at 75°, where an eighth of a pixel of slope is worth 0.6 mm and 1.9 mm |
| The thickness a rasteriser shows | from the film's top to the bed under it, at the nine probes | llvmpipe: 0.99997 to 1.00001 mm where 1 mm was simulated, 1.99998 to 2.00006 mm where 2 mm was. SwiftShader: the same head-on; at a slant 0.94 to 1.04 mm and 1.95 to 2.03 mm. Threshold: 0.02 mm head-on, plus a sixteenth of a pixel of slope (0.2 mm at 50°, 0.25 mm at 75°) |
| The engine's mount draws the liquid | the picture with and without the film | changes on at least 90 % of the film's pixels, on none away from it |
| Mechanics untouched | a tray run that reads the film every 4 s with two unlike liquids, against one that never looks | identical receipts and port checkpoint over 1200 windows |

Probe colours (linear RGB), tracer and closed form alike to four digits:

| Incidence | Over the coupon (1 mm) | Beside it (2 mm) |
| --- | --- | --- |
| 0° | 0.5254, 0.7430, 0.9260 | 0.2788, 0.5542, 0.8785 |
| 50° | 0.4714, 0.6973, 0.9010 | 0.2342, 0.4909, 0.8449 |
| 75° | 0.6425, 0.6786, 0.7298 | 0.4696, 0.4984, 0.6758 |

Controlled defects, replayed by
`node scripts/check-controlled-defects.mjs --issue 185`: twelve in this file,
two in the reference generator, three in the tracer (`cargo test`) and two in
the Three mount (real browser).

## Limits

- **Colour is not compared between WebGL and the tracer.** Three draws
  transmission from one `thickness` for the whole mesh and a screen-space
  refraction; the thickness-dependent colour above is the tracer's alone.
- The tracer follows six bounces: at 75° what it leaves out is worth up to
  1.5e-4 of colour. Smooth faces only: no roughness, no waves below the
  grid, no foam, no caustics, no interference, no polarisation.
- The optical references are for a flat film. Where the thickness varies
  within a quad the mesh is two flat triangles; nothing is claimed at the
  step between the two plateaus of the reference, nor at the film's walls.
- The volume stops half a cell short of each edge of the plane, as
  `surface()` does, and carries no normals of its own.
- A real browser, software rasterisers (llvmpipe, SwiftShader). No GPU, no
  named hardware, no speed claimed.
- **No Leptos page was driven with this scene.** A `SceneView` draws with the
  Rust tracer compiled to WebAssembly (`Backend::Rust`) or hands the document
  to a Three mount (`Backend::Three`): those are the two renderers compared
  above on the same document, the tracer both natively and as WebAssembly.
  The component's own switching between them is exercised by
  `crates/leptos/tests/browser.cjs` on its own scene. Its opt-in
  `Backend::RustGpu` draws primitives only and cannot draw this mesh.
