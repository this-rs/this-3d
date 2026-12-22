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

## One system for a door, an object, a vehicle and a character

The same manifest composes all four. Everything below is optional; a manifest
written before these fields existed is read as it was.

```js
{format: 'this.composition/1', id: 'door', revision: 1,
 parameters: {swing: {type: 'number', default: 1.5, min: .2, max: 3}},
 nodes: [{id: 'post', position: [0, 1, 0], primitive: {kind: 'box', width: .2, height: 2, depth: .2}},
         {id: 'leaf', position: [.8, 1, 0], primitive: {kind: 'box', width: 1, height: 1.9, depth: .08}},
         {id: 'crest', parent: 'post', asset: {id: 'statue', revision: '9f2c…64 hex'}}],
 sockets: [{id: 'handle', parent: 'leaf', position: [.35, 0, .06]}],
 bodies: [{node: 'post', mode: 'fixed', collider: 'exact'}, {node: 'leaf', mode: 'dynamic', collider: 'exact'}],
 joints: [{kind: 'revolute', a: 'post', b: 'leaf', anchorA: [.25, 0, 0], anchorB: [-.55, 0, 0], axisA: [0, 1, 0], axisB: [0, 1, 0],
           options: {limits: [0, {param: 'swing'}]}}],
 actors: [],                                    // a character: [{node: 'body', speed: {param: 'speed'}}]
 modules: [{ref: 'push', version: 1, config: {fz: -6}, ports: {subject: 'leaf'}}]}
```

- **Asset by identity and revision.** A node shows either a primitive or
  `asset: {id, revision}`, the revision being the SHA-256 of the approved
  bytes, as in an [asset catalog](asset-revisions.md). `instantiate(document,
  placements, {assetCatalog})` refuses a missing catalog, a missing asset, and
  a catalog that holds another revision, naming both hashes. No collider is
  ever derived from an asset: `collider: 'exact'` is refused for it.
- **Sockets.** A named frame, local to a node. It is emitted as a hidden node
  (`visible: false`), so it follows its parent through
  [`resolveNodePoses`](entities.md) like any part. A placement may say
  `mount: {instance, socket}`: its roots then hang on that socket instead of
  the world. A mounted instance has no body and no actor, since the world
  admits those on root nodes only, and it is expanded after the instance that
  carries the socket whatever the order of the placements.
- **Actors.** A walker on a local root node that is not a body; its numbers
  may come from parameters.
- **Joints.** A world joint between two bodies of the composition or of its
  pinned parts (`deck`, `front.tyre`). Any number in it may come from a
  parameter. The record gives each joint's index in `simulation.joints`, the
  one `world.jointState` reports under.
- **Ports.** A module reference wires the port names of a logic to local
  nodes, sockets or nested parts; the record holds the qualified IDs. The
  host's [logic registry](world-modules.md) checks their kinds.

The record of an instance gains `sockets`, `assets`, `actors`, `joints`, and
`mount` when it is mounted; a module reference gains `ports` when it wired
any. Giving birth to the reserved bodies of whole instances in one tick, and
retiring them, is in [entities.md](entities.md).

### Verified at run time

`cd web && node --test test/composition-runtime.test.mjs` (5 tests), on a
library of eight manifests in `web/support/prefab-fixture.mjs`:

- **Two of each in one real world.** Two doors, two crates, two carts on four
  pinned wheels each, two walkers, a rover, two lamps mounted on sockets and a
  statue shown from a pinned asset: 36 nodes, 20 bodies, 10 joints, 3 actors.
  The pushed door swings to its 1.5 rad stop while its twin, with no push and
  a 0.4 rad stop, stays shut; one cart rolls on its axles and the other stays;
  each character reaches its own goal. The head socket is 0.45 m above its
  walker to 1e-9, the lamp is on it, and the door handle is where the hinge
  angle reported by the world puts it, to 2 mm.
- **Nothing mutable is shared.** Each instance has its own frozen wiring and
  configuration and its own copy of the initial state; a logic that writes to
  its configuration faults for the instance that tried and is suspended, while
  its twin walks on. Changing the parameters of one instance leaves the nodes,
  the actor, the record and the bound configuration of the other identical.
- **One logic, several objects.** `push` drives a door leaf and a cart deck;
  `seek` drives a walker and, wired to another prefab, a rover with another
  body, radius and speed.
- **Replacement at a tick boundary.** A new revision of the walker asks for
  version 3 of its logic; staged for one instance, it migrates that instance's
  state on the next tick and leaves its twin on version 2. A replacement whose
  migration throws is rolled back and the old logic runs that tick.
- **Born whole or not at all.** See [entities.md](entities.md).
- **Fifty-two refusals with their message**, after which the document, the
  records and a running world are byte for byte what they were: a missing or
  newer pinned part, a cycle, an unknown composition revision, an asset at
  another revision, with no catalog or absent from it, a logic the host does
  not provide or provides at another version, a capability not granted to
  that instance, a port wired to the wrong kind of thing, to nothing or not
  at all, a configuration outside its declared range, a module reference
  written as a path or a URL, a mount on an unknown socket, on an instance
  that is not there, in a ring, or carrying bodies, a joint to something that
  is not a body.
- **From an installed package.** `scripts/fixtures/consumers/tools-consumer.mts`
  does the same in strict TypeScript from `npm pack`: two instances of one
  prefab, the logic reused on another prefab, a birth batch refused late and
  then accepted, and a cold replay.

Thirty-seven controlled defects for this slice are in
`scripts/controlled-defects.json` (`--issue 190`).

## Limits

- **A world document is closed when the world is created.** Nothing here adds
  a new identity to a running world: at run time a host gives birth to what
  an instance reserved, and retires it. Actors and jointed bodies cannot be
  reserved, so a character or a door is in the world from the first tick.
- No per-instance rotation or scale. A mounted instance takes the rotation
  of its socket.
- A mounted instance is visual: it has no body, so it does not collide.
- Two instances are separate data, not separate worlds. They share one
  physics: in the fixture, the walk of one walker costs the other up to a few
  ticks on a box floor (the controller reports it blocked for a tick), never
  its goal. Paths are therefore compared to 0.2 m, not bit for bit.
- Inline meshes are not supported in a manifest: primitives and catalog
  assets only. No migration of a document between two revisions of a
  composition: a new revision is a new instantiation.
- A revision of an asset is checked when the document is instantiated. A
  catalog swapped afterwards is the concern of
  [asset revisions](asset-revisions.md).
- Module references are data; this module does not load, grant or run
  anything. Identity across runs and bodies is in
  [incarnation.md](incarnation.md); the whole recipe is in
  [npc-recipe.md](npc-recipe.md).
