# Composition library: versioned prefabs instantiated into a World document

`@this-rs/3d/compositions` turns a closed set of versioned manifests into
instances inside an ordinary `this.world/1` document. It is an authoring
step: plain data in, plain data out. Nothing is executed, no live world is
touched, and the engine needs no prefab concept at run time. The earlier
[assembly recipe](../web/examples/assembly/prepare.mjs) remains as a consumer
example; this is the packaged, general form.

```js
import {COMPOSITION_FORMAT, createCompositionLibrary} from '@this-rs/3d/compositions';

const library = createCompositionLibrary([cart, wheel]);
const {document, instances, roles} = library.instantiate(base, [
  {name: 'north', composition: {id: 'cart', revision: 3}, placement: [0, 0, -6]},
  {name: 'south', composition: {id: 'cart', revision: 3}, placement: [0, 0, 6], parameters: {length: 3, paint: '#aa2200'}},
]);
const world = await createWorld(document);   // real admission, by the host
```

## Manifest

```js
{format: 'this.composition/1', id: 'cart', revision: 3,
 parameters: {length: {type: 'number', default: 2, min: 1, max: 4}, paint: {type: 'color', default: '#335577'},
              load: {type: 'choice', default: 'empty', values: ['empty', 'full']}},
 materials: [{id: 'body', baseColor: {param: 'paint'}}],
 nodes: [{id: 'deck', material: 'body', position: [0, 1, 0], primitive: {kind: 'box', width: {param: 'length'}, height: 0.2, depth: 1}},
         {id: 'flag', parent: 'deck', position: [0, 0.6, 0], primitive: {kind: 'quad', width: 0.3, height: 0.2}}],
 bodies: [{node: 'deck', mode: 'fixed', collider: 'exact', friction: 0.8}],
 uses: [{name: 'front', composition: {id: 'wheel', revision: 1}, placement: [0.8, 0.3, 0], parameters: {radius: 0.3}}],
 modules: [{ref: 'hauler', version: 2, config: {load: {param: 'load'}}}]}
```

- **Identity.** `id` and an integer `revision`. A library holds each
  `id@revision` once.
- **Pinned dependencies.** `uses` names an exact revision. A newer revision
  in the library does not satisfy an older pin; a missing one, a cycle, or
  nesting deeper than four is refused when the library is created.
- **Parameters.** Numbers with a range, choices, colours. A value written
  `{param: 'name'}` takes the instance's value; it must reference a declared
  parameter of the right type. Overrides are validated against the
  declaration, and an override passed down to a nested part is validated
  against the part's own declaration, with the full path in the message.
- **Bodies.** On local root nodes only. `collider: 'exact'` asks for the
  collider that is exactly the resolved primitive
  ([scene primitives](scene-primitives.md)); where none exists, such as a
  quad, the manifest must give an explicit shape. `activation` may reserve
  the body for a host birth or mark it streamed.
- **Logic by reference.** `modules` lists `{ref, version, config}` for the
  host's [module port](world-modules.md). No code lives in a manifest.

## Instantiation

Every local ID is qualified by its instance name and nested use names:
`south.deck`, `south.front.tyre`. Root nodes are placed relative to the
instance placement, children stay local to their parent. The result is the
same whatever the order of the placements, the inputs are never modified,
and each call returns a detached document.

`instances` gives, per instance, the composition revision, the resolved
parameters, the local-to-world ID map, its body IDs and its module references
with resolved configuration. `roles` states for every added node whether it
is visual, physical, a proxy or a sensor. An ID that collides with an
existing node, more than 256 nodes, or a qualified ID over 64 characters is
refused. The host admits the document by constructing a World.

## Verified

`cd web && node --test test/compositions.test.mjs` (3 tests):

- two carts from one manifest, one with defaults and one with four
  overrides, each with two nested wheels pinned at `wheel@1`: IDs, local and
  placed positions, materials, exact colliders, resolved module
  configuration and roles; a real world admits the document and rays find a
  2 m deck on one side, a 3 m deck on the other and a 0.45 m wheel;
- thirty-five refusals with their messages: a newer wheel not satisfying the
  pin, duplicate, cycle, over-deep nesting, twenty-two malformed manifests,
  overrides out of range at top level and in a nested part, unknown
  parameter, unknown revision, duplicate instance, ID collision, and a quad
  asked for an exact collider;
- **the two-copy witness of the entity lot through this API**: a crate prefab
  with a reserved body, a visual child and a sensor pad is instantiated twice
  with different sizes; both are born in one tick, one is pushed, the other
  retired, a stale generation and a rebirth are refused, and a cold world
  replays all 33 receipts to the same checkpoint.

Twelve injected defects (revision ignored in a pin, cycle not detected,
out-of-range override accepted, unknown parameter ignored, child placed in
world space, nested placement not accumulated, exact collider taken from
defaults, collider invented where none is exact, placement order
significant, input document modified, ID collision tolerated, module
configuration not resolved) each make the test fail.

## Limits

Authoring-time only: no live instancing or removal of a composition as a
unit in a running world, no per-instance rotation or scale, no joints
between parts, no assets or meshes (primitives only), no sockets, no
migration between revisions, and no persistence of identity across runs or
bodies. Module references are data; this module does not load, grant or run
anything.
