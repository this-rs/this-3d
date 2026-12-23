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
- **It looks the way the surface slopes.** `filmSceneNode` gives the mesh normals:
  on top, across the slope that the thickness has there, from the cells on both
  sides or the one there is where the film ends; underneath, straight down; on a
  wall, straight out, on points of its own. `filmVolumeMesh(film, {normals: true})`
  returns them. Light is bent by these: the slope of a wave of 20 cells is off by
  1.6 %.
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
| Rust tracer (`this-3d-optics`): native, or WebAssembly — what a Leptos `SceneView` draws in its Rust mode | follows each ray: Fresnel at each face, Snell, absorption along the true chord, until a hundred-thousandth of it is left or thirteen faces have been met | `crates/optics` |
| Three (`mountSceneV2`), which is what a Leptos `SceneView` mounts in its Three mode | rasterises the same triangles; with `{light: 'followed'}` or `'traced'`, follows the light through each pixel of them; without, transmission with **one** thickness for the whole mesh | `web/src/scene-v2.js`, `web/src/clear-bodies.js`, `web/src/rays-three.js` |

They agree on **where the surface is**. With either they draw the same colour
as well, and gather the same light behind the film: see
[clear-bodies.md](clear-bodies.md).

## What is verified

The reference: the flooded, weightless tray of the [recipe](tray-recipe.md)
after 45 s — the film is 2 mm deep everywhere but over the coupon, which drank
exactly 1 mm — over a bed that glows white, under a ceiling that glows orange,
seen by an orthographic camera at 0°, 50° and 75° from the plane's normal.

```sh
cd web && node --test test/film-scene.test.mjs                      # 6 tests
node web/examples/film-optics/generate.mjs --check                   # the stored scenes are the simulated field
cargo test -p this-3d-optics --test film_reference                   # 3 tests: the tracer against closed forms
cd web && CHROME_PATH=… node scripts/film-optics-browser.cjs         # WebGL against the tracer: where the surface is
cd web && node scripts/liquid-light-browser.mjs                      # and its colour, pixel by pixel
cd web && node --test test/film-optics-wasm.test.mjs                 # the WebAssembly tracer against the native image
```

| Property | Reference | Measured |
| --- | --- | --- |
| The mesh is the field | thickness of the same tick; volume under the two triangles of each wet quad; every edge walked once each way | top vertices equal the cell thickness exactly, eight times along the film's advance; enclosed volume within 1e-12; closed with a hole, with a dry corner, at the front |
| Fresnel | `((n−1)/(n+1))²` at 0°; Brewster `½((n²−1)/(n²+1))²`; reciprocity; total reflection beyond the critical angle | 1e-15; R = 0.02037 at 0°, 0.03367 at 50°, 0.21238 at 75° for n = 1.333 |
| Snell | `n sin t = sin i` | 1e-15; 2 mm seen at 50° is a 2.444 mm path, not the 3.111 mm of a straight ray |
| Beer–Lambert | one attenuation distance leaves the attenuation colour; twice the thickness, its square | 1e-15 |
| Energy | a clear film transmits `(1−R)/(1+R)` and reflects the rest | sum = 1 within 1e-15 at 0°, 50°, 75° |
| The tracer on the simulated film | at nine probes (three incidences × over the coupon, upstream, downstream): reflected ceiling + transmitted bed, worked out in the Rust test from Snell, Fresnel and Beer–Lambert | within 1.5e-5 of the form, every round trip in the film counted; depth of the film's top within 2 µm |
| Each effect seen separately (50°) | no film: the bed exactly. Index 1: straight chord, no reflection. No absorption: `(1−R)/(1+R)`. Dark ceiling: transmission alone. A wrong form (straight chord with the true Fresnel term) | each within 2e-5 of its own closed form, and at least 0.01 away from the reference image |
| Thickness is seen | 1 mm over the coupon, 2 mm beside | red channel 0.525 against 0.279 at 0°, 0.471 against 0.234 at 50°, 0.642 against 0.470 at 75° |
| WebGL against the tracer, real browser | silhouette; camera-axis depth of every interior pixel | no pixel changes hands. Depth: within 0.6 µm on the three frames under llvmpipe (Chrome 158); under SwiftShader (Chrome 159, the CI) 0.4 µm head-on, 0.14 mm at 50°, 0.46 mm at 75°, where an eighth of a pixel of slope is worth 0.6 mm and 1.9 mm |
| The thickness a rasteriser shows | from the film's top to the bed under it, at the nine probes | llvmpipe: 0.99997 to 1.00001 mm where 1 mm was simulated, 1.99998 to 2.00006 mm where 2 mm was. SwiftShader: the same head-on; at a slant 0.94 to 1.04 mm and 1.95 to 2.03 mm. Threshold: 0.02 mm head-on, plus a sixteenth of a pixel of slope (0.2 mm at 50°, 0.25 mm at 75°) |
| The engine's mount draws the liquid | the picture with and without the film | changes on at least 90 % of the film's pixels, on none away from it |
| **Its colour, Three against the tracer**, light followed, on every pixel of the film | the tracer's picture, in sRGB bytes | at most 0.5 at 0°, 1.7 at 50°, 2.5 at 75°; half of them within 0.14, 0.11 and 0.31. With one thickness: up to 33, 26 and 71 |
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

- Without `light: 'followed'` or `'traced'`, Three still draws one `thickness` for the
  whole mesh and a refraction in screen space: the thickness-dependent colour is
  then the tracer's alone.
- The tracer lets go of a ray that is worth a hundred-thousandth of what the eye
  sees, and of any after thirteen faces. No waves below the grid, no foam, no interference, no
  polarisation. Waves, rough faces and caustics have their own references, in
  [clear-bodies.md](clear-bodies.md).
- The optical references of this page are for a flat film. Where the thickness
  varies within a quad the mesh is two flat triangles; nothing is claimed at the
  step between the two plateaus of the reference, nor at the film's walls.
- The volume stops half a cell short of each edge of the plane, as
  `surface()` does.
- A document holds 512 KiB at most for the tracer: a film of 64 × 32 cells with its
  normals takes 315 KB, one of 96 × 48 is refused.
- The figures above are from software rasterisers (llvmpipe, SwiftShader); the film
  with its light followed was also drawn by the processor of an Apple M1, in three
  browsers, to the [same figures](clear-bodies.md#what-is-verified).
- In a Leptos page the film is stepped by Rust and drawn by both renderers
  ([native-liquids.md](native-liquids.md)). The opt-in `Backend::RustGpu` draws it too,
  but for the light that it gathers: it refuses `shadow.caustics`.
