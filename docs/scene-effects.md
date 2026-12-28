# Scene effects (`effects`)

Optional root block of a scene v2 document: a list of at most 64 visual
effects. It is validated by `web/src/scene-effects-schema.js` (called from
`validateSceneV2`) and by `crates/optics/src/effects.rs` (so `Scene::parse`,
used by this-game as validator, accepts it). Both run the same cases from
`crates/optics/tests/fixtures/effects-cases.json`. A page and the Rust tracer
draw them by one law, [below](#what-an-effect-is), and make the same picture of
them: [same-picture.md](same-picture.md#effects).

Common fields: `id` (unique lowercase id), `kind`, `enabled` (default true),
`attach` (node id; the effect then follows that node, in its local space) and
`seed` (uint32). Unknown fields, kinds and non-finite numbers are rejected.

| kind | main fields | notes |
| --- | --- | --- |
| `particles` | `emitter` point/box/sphere/cone, `position`, `extent`, `radius`, `angle`, `direction`, `rate`, `lifetime`, `speed [min,max]`, `gravity`, `sizeOverLife`, `alphaOverLife`, `colorOverLife` (2..8 evenly spaced samples), `sprite` disc/star/smoke, `blend`, `priority` (−1000..1000) | `ceil(rate*lifetime) <= 20000` per effect, 100000 per scene. A square for each, that faces the picture, `sizeOverLife` metres wide, its mark worked out where it is seen. |
| `decals` | `size [w,h]` (required), `position`, `normal`, `rotation`, `pattern` ring/cross/splat/soft, `color`, `opacity`, `blend` | A flat square laid on a surface, seen from both sides. It is not projected onto what is round. |
| `trails` | `attach` (required), `segments`, `duration`, `width`, `color`, `opacity`, `blend` | A ribbon along where the node has been, its flat side to the eye, thinner and fainter with age until `duration`. |
| `billboards` | exactly one of `text` (canvas texture, needs a DOM) or `icon` disc/star/ring/cross/arrow, `size`, `position`, `color`, `opacity` | A square that faces the picture. `text` is drawn by a page alone, and by nothing without a DOM. |
| `water` | `size`, `segments`, `waveHeight`, `waveLength`, `waveSpeed`, `windDirection`, `color`, `absorptionColor`, `depth`, `opacity`, `foam`, `skyColor`, `horizonColor` | A seeded directional spectrum, Fresnel reflection of the scene sky or a custom gradient, Beer-Lambert style absorption over `depth` metres, crest foam. The effect is procedural. Physics solvers `shallow-water*` and `spatial-water-exchange*` run separately. |
| `volume` | `size`, `density`, `color`, `noise`, `shafts`, `lightDirection`, `position` | A box of fog: what of a ray is in it is cut in 24, each piece as thick as a noise says in its middle, and more so where light shafts fall. |
| `glow` | `attach` (required), `color`, `intensity`, `power`, `scale` | Light on a shell around the first mesh of the node, where that turns away from the eye. |

## Water shared by the scene and the host

A host can pass this document to `buildSceneV2` or to the Rust viewport. The
editor can change the water entry and save the ordinary scene again. It owns
the camera, time and rendering loop. No separate water viewer is needed.

```json
{
  "version": "2",
  "camera": {"position": [0, 2.8, 6], "target": [0, 0, 0]},
  "nodes": [{"id": "rock", "primitive": {"kind": "box"}}],
  "effects": [{"id": "lake", "kind": "water", "seed": 11}]
}
```

The standard 20 m square has 64 segments per side. Eight directions share
the wind energy. Their relative speeds follow deep-water gravity dispersion.
The shortest component needs two grid intervals per cycle. The five extra
directions enter smoothly between two and five intervals on the coarser
axis. Coarse grids retain their three original waves. This choice depends
only on the authored mesh and wavelengths. Moving the eye cannot reshuffle
the waves. Keep the ratio of `segments` to `size` when extending the lake.
The same `seed`, `waveLength`, `windDirection`, `waveSpeed` and `waveHeight`
give the same waves at a given resolution and time in both engines.

When a document includes `environment.sky`, water takes its zenith and
the mean of four horizon directions in linear light. This samples the sky
once at scene construction, excluding the solar disc. The gradient
approximates the sky and cannot reflect nearby objects. Set `skyColor` or
`horizonColor` on the water to override either end independently. Scenes
without a sky keep the original blue gradient.

The [editable lake](../web/examples/scene-water/scene.json) places a buoy
at mean water level in the same frame as the lake. To make it follow the
waves, call this function before drawing each frame. The host owns the clock.

```js
const built = buildSceneV2(lakeDocument);
const buoy = built.objects.get('buoy');
function update(seconds) {
  const {x, z} = buoy.position;
  const surface = built.effects?.sampleWaterAt('lake', x, z, seconds);
  if (surface) buoy.position.y = surface.height;
  built.effects?.update(seconds, built.camera);
}
```

For fixed physics steps, `sampleWaterAt` accepts absolute seconds even
before the first frame. It checks current visibility, reuses phases for
contacts in the same step, and leaves rendering time and uniforms intact.
`sampleWater('lake', x, z)` uses the last `update` time and visibility and
returns `null` before that first update. In Rust, `Renderer` and
`ColorRenderer` need a successful render first. Call
`renderer.sample_water("lake", x, z)` for that frame, or
`renderer.sample_water_at("lake", x, z, seconds)` for another time.
`GpuScene` offers the same queries as soon as the scene is built, without
reading pixels back from the GPU.

Use coordinates in the effect's local frame, including when attached to a node.
Height is measured from its own still level, in metres. Velocity is the rate of
change of that height in m/s. The normal interpolates the vertex shading normals.
Both queries use the mesh triangles, including the outer edge. For non-finite
inputs, points outside the mesh and missing or hidden water, the result is
`null` on the web and `None` in Rust. This is a geometric query for placing
objects or measuring immersion. It does not feed impulses into a fluid solver
or determine whether a solid bank hides the water.

## What an effect is

Light, and the share `a` of what is behind that it hides:

- `behind × (1 − a) + light × a`, or `behind + light × a` with `blend: 'additive'` and
  for a `glow`;
- mixed as light, before the curve of tones and all of `post`;
- lit by no lamp, casting no shadow, with no fog over it. A share under 0.003 is
  nothing.

What is nearer is over what is further, whatever comes first in the document and
whatever each of them is. Of two in one place the later one is over the other. The rest
follows from what they are:

- What stands in a mist is seen through as much of it as there is before that. Of two
  mists the one that is entered first is over the other. A mist that its node stretches
  holds as much as it did.
- Water is seen from above, its nearest wave alone, and what is under it through that.
  From below there is nothing of it.
- Particles and signs face the picture. In a mirror or behind glass they face whoever
  looks from there.
- A rim is light on every side of its shell that looks one's way.
- What comes after the picture, focus or occlusion, knows the distance of the surfaces,
  and that of water where there is some before them, not that of any other effect.

That law is one text, `web/src/effects-shader.js`, for the page's materials and for the
rays of [`light: 'traced'`, `mountGpuOptics` and `Backend::RustGpu`](same-picture.md#by-the-law-of-rays).
The tracer has it in Rust (`crates/optics/src/layers.rs`), held to each formula by
itself along one ray (`crates/optics/tests/effects.rs`).

With the materials of Three, the default, a page draws all of the squares of a scene
from one buffer, 48 bytes each and one call for as many as nothing else is between. Two
things cost more than they did: mist needs a copy of the depth of the picture, and water
under which something may be is drawn once more, apart. What that way cannot do:

- a node that lets through (`opacity`, `alphaMode: 'blend'`) and an effect are one before
  the other by how far the middle of each is, as Three has it. So are two mists, or two
  waters, one in another. Of a sign or a spark and a trail that are exactly as far, the
  trail is over it, whichever comes first;
- a decal is taken to lie on a surface, with nothing between the two. On a node that
  lets through it is as far as that node is;
- no metal shows an effect, and no clear body one that is behind it: rays do;
- the rim of something round is that of the triangles that stand for it.

## Fallback of each kind

Every kind has its own fixture over one small lit scene
(`effectCases()` in `web/examples/render-contract/lit.mjs`, stored in
`crates/optics/tests/fixtures/lit-reference-scenes.json`).

| Kind | Three scene, real WebGL | Disabled (`enabled: false`) | Rust tracer |
| --- | --- | --- | --- |
| `particles`, `decals`, `trails`, `billboards` with an `icon`, `water`, `volume`, `glow` | drawn | the scene without it, byte for byte | drawn, by the same law |
| `billboards` with a `text` | drawn | the scene without it | not drawn, reported as `effects[i].text`; the image is the scene without it, exactly |

A kind nobody defined is refused by both validators: there is no silent
fallback. Checked by `node scripts/render-colour-browser.mjs` in a real
browser and `cargo test -p this-3d-optics --test lit_reference`.

## Determinism

Particles are a closed-form function of `(seed, slot, time)`: particle `k`
spawns at `k / rate`, and its random draws come from `hash32(seed, k, channel)`.
`built.effects.update(time, camera)` or `mounted.render(time)` therefore gives
identical results for identical seeds and times, in any call order. Without an
explicit `time`, `render()` uses seconds since mount. Water and volume depend
only on `time` and `seed`. Trails depend on the sequence of node positions fed
to `update`: the tracer has the same from the pictures that it draws one after
the other (`Renderer::set_time`, then `render`), and so has a view without Three.

## One particle budget for a scene

An emitter is bounded on its own (`rate × lifetime`, at most 20,000), and
validation refuses a document whose emitters could hold more than 100,000
particles together. A scene that wants less says so at its root:

```json
{"version": "2", "effectLimits": {"maxParticles": 380}, "effects": [
  {"id": "sparks", "kind": "particles", "rate": 150, "lifetime": 2, "priority": 5},
  {"id": "smoke", "kind": "particles", "rate": 50, "lifetime": 2}]}
```

`buildSceneV2` and `mountSceneV2` then share that many between the emitters
that are enabled. Highest `priority` first (0 unless stated), then by
identifier, each is granted what it asks for until the budget runs out. A
reduced emitter emits more slowly, so its particles still live their whole
life; one that is left with nothing is there and empty. `effects.quota` lists
`{id, requested, granted}`. Never more than `maxParticles` are alive in total,
at any time, and the buffers are of that size. A document that says nothing is
built as it always was.

A host that builds its own emitters calls the same function,
`allocateParticleQuota(emitters, {maxParticles})` from
`@this-rs/3d/scene-effects-sim`. The result is plain data and as stateless as
its source: a time alone gives the state, before or after a restore.

```js
const plan = allocateParticleQuota(
  [{id: 'sparks', sim: normalizeParticles(sparks), priority: 5}, {id: 'smoke', sim: normalizeParticles(smoke)}],
  {maxParticles: 380});              // [{id, requested, granted, sim}]
fillParticles(plan[0].sim, time, positions, colors, sizes);
```

Verified in `web/test/scene-effects.test.mjs`: four emitters asking for 500
under a budget of 380 are granted 300, 80, 0 and 0; over twelve seconds the
total never exceeds 380 while the unbounded scene reaches 500, a reduced
emitter is full in steady state and its oldest particle reaches the end of
its life; the plan read back from JSON gives the same particles at the same
time. A world stepped beside effects that are off, on, or under quota gives
the same receipts, journal and checkpoint. A document with a limit of 380 is
built and counted at 66 times over nine seconds: 380 at most are drawn, where
450 are without it, and the emitter that comes first is the same to the bit.
Ten documents with a limit are accepted or refused alike by the Rust validator
and the JavaScript one. The limit counts particles only: trails, water and
volumes are not in it, and it says nothing of how long a frame takes.

```js
const built = buildSceneV2({version: '2', nodes: [...], effects: [
  {id: 'sparks', kind: 'particles', attach: 'ball', seed: 7, rate: 200, lifetime: 1.5,
   emitter: 'cone', angle: 20, speed: [2, 4], gravity: [0, -9.8, 0], sprite: 'star', blend: 'additive'},
]});
built.effects.update(1.25, built.camera);
```
