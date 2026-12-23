# Surfaces: heights and triangles with a name, that bodies stand on and queries find

A document may declare a surface once, a grid of heights or a sheet of
triangles, and give it to as many fixed bodies as it likes. It holds bodies and
actors up, and every query of the world finds each of its bodies by name. The
ground the world is created with (`simulation.terrain`) is unchanged, and
remains the one target called `ground`.

```js
simulation: {
  surfaces: [
    {id: 'dune', kind: 'heights', cells: [64, 64], size: [80, 80], heights},   // (64 + 1) × (64 + 1) metres, x by x
    {id: 'bridge', kind: 'mesh', vertices, triangles},                         // x, y, z, … and three numbers a triangle
  ],
  bodies: [
    {id: 'north', mode: 'fixed', shape: {kind: 'surface', surface: 'dune'}, friction: .8},
    {id: 'south', mode: 'fixed', shape: {kind: 'surface', surface: 'dune'}},
  ],
}
world.raycast({origin: [3, 40, 9], direction: [0, -1, 0], maxDistance: 80});   // {id: 'north', …}
```

The code is `web/src/surfaces.js`; the native runner reads the same documents
(`crates/native-world/src/surfaces.rs`).

## Contract

- **Where it is.** The body stands where its scene node says, turned as its
  node is; the node has no scale and no instances. Friction, restitution and
  `collisionGroups` belong to the body.
- **A grid of heights** is centred on the node along x and z. `heights` holds
  `(cells x + 1) × (cells z + 1)` metres: every z of the first x, then of the
  next. Each cell is two triangles, cut from its corner of least x and
  greatest z to the opposite one. That is the cut of the physics, and the one
  the queries read. With `apron: n` they go on for `n` more cells on every side:
  the first of its neighbours, for a grid that is [one tile of a wider
  ground](height-fields.md).
- **A sheet of triangles** names its corners by number. Its triangles run
  counter-clockwise seen from the side that holds things off.
- **It has one side for the physics.** What comes from the other side goes
  through and lands on top. A query finds it from both.
- **Its inner edges do not catch** what slides or rolls over them, [at any
  speed](physics-velocity-limit.md#over-the-inner-edges-of-a-sheet). A row of
  boxes has seams that do: a floor for fast bodies is one surface.
- **It is a sheet for a query.** Under it there is nothing; a volume overlaps
  it where it touches a triangle. A closed mesh as the volume of a query also
  holds a surface that lies wholly inside it.
- **It is a body for everything else**: `kind: 'body'`, `mode: 'fixed'`, part
  0, listed by ID among the others, in contacts, touching pairs, exclusions
  and modes. It cannot be a sensor or hold a joint. With
  `activation: 'streamed'` it is laid and taken up while the world runs, itself
  or as copies with [their own ground](world-host-spawn.md#streamed-fixed-bodies).
- **Bounds.** 64 surfaces; 131,072 triangles or 256 × 256 cells each; corners
  and heights within 1,000 m. A triangle without an area in single precision
  is refused, as is a body that names a surface nobody declared. A refusal
  says where in the document it is ([world tools](world-tools.md)).
- **Nothing else to save.** Checkpoints, states told in text, journals and
  replays carry surfaces with the document.
- **The editor** has two commands for them, `setSurface` and `removeSurface`,
  and renames one with the bodies that use it.

## Measured

`cd web && node --test test/world-surfaces.test.mjs`

| Question | Answer |
|---|---|
| Three bodies of one tilted plane, as heights and as a sheet, turned and set apart; 300 places | a ray ends within 20 µm of the closed form, a sphere and a box within 1 µm; a micrometre above it nothing is found, a micrometre into it the body is, by name |
| Rough ground, 7 × 5 cells, four places on each of its 70 triangles | the backend's own ray is within 10 µm of the triangles told here: cut the other way the two would be up to 1.2 m apart |
| A ball, a crate and an actor on it; a ball thrown at it from below | they rest within 2 mm of where they should, the actor 20 mm above it to 0.1 mm; the thrown one goes through and lands on it; the impulse under the crate is its weight to 10⁻⁴ N·s |
| A block sliding 10 m across the edges of 16 × 16 cells at 6 m/s | its height changes by less than 1.5 mm, and it is where its speed takes it to 1 mm |
| Restored from a checkpoint, told in text, replayed from the journal | the same answers; the replay's checkpoint is the same to the byte |

The native runner builds the same colliders and asks the same triangles: in
[its parity](native-world-conformance.md#actors-families-and-surfaces) one
world in four stands on a grid of heights and one in four on a sheet.

## Limits

- **Fixed.** A surface does not move or bend. To change it, lay another over it.
- **Thin.** A body faster than its own size a step is held by the predictive
  contacts of any other body ([speed limit](physics-velocity-limit.md)), not
  by a thickness of the surface.
- **Its cost is that of its triangles** for whoever creates the world: a grid
  of 256 × 256 cells is 131,072 triangles for the queries, indexed when the
  first query comes near it.
