# Scene effects (`effects`)

Optional root block of a scene v2 document: a list of at most 64 visual
effects. It is validated by `web/src/scene-effects-schema.js` (called from
`validateSceneV2`) and by `crates/optics/src/effects.rs` (so `Scene::parse`,
used by this-game as validator, accepts it). Both run the same cases from
`crates/optics/tests/fixtures/effects-cases.json`. The ray tracer ignores
effects: they are a Three.js presentation layer.

Common fields: `id` (unique lowercase id), `kind`, `enabled` (default true),
`attach` (node id; the effect then follows that node, in its local space) and
`seed` (uint32). Unknown fields, kinds and non-finite numbers are rejected.

| kind | main fields | notes |
| --- | --- | --- |
| `particles` | `emitter` point/box/sphere/cone, `position`, `extent`, `radius`, `angle`, `direction`, `rate`, `lifetime`, `speed [min,max]`, `gravity`, `sizeOverLife`, `alphaOverLife`, `colorOverLife` (2..8 evenly spaced samples), `sprite` disc/star/smoke, `blend` | `ceil(rate*lifetime) <= 20000` per effect, 100000 per scene. One `Points` draw call, sprite drawn procedurally in the fragment shader. |
| `decals` | `size [w,h]` (required), `position`, `normal`, `rotation`, `pattern` ring/cross/splat/soft, `color`, `opacity`, `blend` | A flat quad laid on the surface with polygon offset. It is not a projection onto curved geometry. |
| `trails` | `attach` (required), `segments`, `duration`, `width`, `color`, `opacity`, `blend` | Camera-facing ribbon following the node's world position, tapering to zero over `duration`. |
| `billboards` | exactly one of `text` (canvas texture, needs a DOM) or `icon` disc/star/ring/cross/arrow, `size`, `position`, `color`, `opacity` | Always faces the camera. Without a DOM, text billboards draw nothing. |
| `water` | `size`, `segments`, `waveHeight`, `waveLength`, `waveSpeed`, `windDirection`, `color`, `absorptionColor`, `depth`, `opacity`, `foam`, `skyColor`, `horizonColor` | Three seeded sine wave trains, Fresnel reflection of a sky gradient, Beer-Lambert style absorption over `depth` metres, crest foam. Procedural: `shallow-water*` and `spatial-water-exchange*` are physics solvers without a render path and are not wired here. |
| `volume` | `size`, `density`, `color`, `noise`, `shafts`, `lightDirection`, `position` | Ray-marched local fog box (24 steps), optional light shafts. |
| `glow` | `attach` (required), `color`, `intensity`, `power`, `scale` | Additive Fresnel rim shell around the first mesh of the node. |

## Fallback of each kind

Every kind has its own fixture over one small lit scene
(`effectCases()` in `web/examples/render-contract/lit.mjs`, stored in
`crates/optics/tests/fixtures/lit-reference-scenes.json`).

| Kind | Three scene, real WebGL | Disabled (`enabled: false`) | Rust tracer |
| --- | --- | --- | --- |
| `particles`, `decals`, `trails`, `billboards`, `water`, `volume`, `glow` | drawn: 58 to 1,252 of 1,536 pixels change on its fixture | the scene without it, byte for byte | not drawn, reported as `effects (1: kind)`; the image is the scene without it, exactly |

A kind nobody defined is refused by both validators: there is no silent
fallback. Checked by `node scripts/render-colour-browser.cjs` in a real
browser and `cargo test -p this-3d-optics --test lit_reference`.

## Determinism

Particles are a closed-form function of `(seed, slot, time)`: particle `k`
spawns at `k / rate`, and its random draws come from `hash32(seed, k, channel)`.
`built.effects.update(time, camera)` or `mounted.render(time)` therefore gives
identical results for identical seeds and times, in any call order. Without an
explicit `time`, `render()` uses seconds since mount. Water and volume depend
only on `time` and `seed`. Trails depend on the sequence of node positions fed
to `update`.

## One particle budget for a scene

An emitter is bounded on its own (`rate × lifetime`, at most 20,000), and
validation refuses a document whose emitters could hold more than 100,000
particles together. Below that refusal a host can share a smaller budget: `allocateParticleQuota(emitters, {maxParticles})` from
`@this-rs/3d/scene-effects-sim` shares a budget between normalized emitters.
Highest `priority` first, then by identifier, each is granted what it asks
for until the budget runs out. A reduced emitter emits more slowly, so its
particles still live their whole life and never more than `maxParticles` are
alive in total, at any time. The result is plain data and as stateless as its
source: a time alone gives the state, before or after a restore.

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
the same receipts, journal and checkpoint. The budget is not applied by
`buildSceneV2`: a host that wants it calls it.

```js
const built = buildSceneV2({version: '2', nodes: [...], effects: [
  {id: 'sparks', kind: 'particles', attach: 'ball', seed: 7, rate: 200, lifetime: 1.5,
   emitter: 'cone', angle: 20, speed: [2, 4], gravity: [0, -9.8, 0], sprite: 'star', blend: 'additive'},
]});
built.effects.update(1.25, built.camera, {viewportHeight: canvas.height});
```
