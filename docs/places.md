# Places: vaulted halls and caves, from a few numbers

`this-3d-places` makes the inside of a place: halls under ribbed vaults, whose every stone is cut and laid, and caves whose rock closes into a vault. A document of a few
lines is enough, the same document always gives the same place, and the place has **one shape**: what physics bumps into, what a way is looked for in, and what is seen are
drawn from the same numbers.

```rust
use this_3d_places::{dress, halls::Halls};

let halls = Halls::read(&serde_json::json!({
    "id": "crypt", "seed": 7, "stone": "limestone",
    "rooms": [[0, 0, 9, 9, 0, 1], [21, 0, 23, 15, -1.44, 0]],   // x, z, width, depth, height of the floor, what stands in the middle
    "corridors": [[0, 1, 0, 0]]                                  // from room 0 to room 1, across at 0, without a gate
}))?;
let solids = halls.solids();                                     // for a physics engine
let seen = dress::halls::dress(&[halls], &[]);                   // for whoever draws
```

It is a library, and **experimental**. Nothing of it enters a world unasked: see [what it is not yet](#what-it-is-not-yet).

## The documents

A refusal says which number is wrong and what would do, so that a model that writes documents can mend them.

**Halls** (`halls::Halls::read`):

| Key | What it takes |
|---|---|
| `id`, `seed` | a name; a whole number: which stones, which furnishings, where the torches are |
| `stone` | `"granite"`, `"limestone"`, `"sandstone"`, `"basalt"` |
| `light` | `"torches"` or `"none"` |
| `rooms` | up to 64 `[x, z, width, depth, y, middle]`, 3 to 46 m a side, half a metre of rock between two. `middle`: 0 nothing, 1 where one arrives, 2 a dais, 3 a pedestal. A room of 3 × 3 m is a crossing of corridors |
| `corridors` | up to 96 `[a, b, across, gate]`: straight, 3 m wide, from room `a` to room `b`. Steps of 18 cm join two floors of different heights when they fit; `gate` 1 builds a wall with an opening of 1.7 × 2.4 m |

The bays, the height of the vaults, the pillars, the flights and the furnishings follow from these. A room is raised until its vault goes over the openings its corridors make.

**A cave** (`cave::Cave::read`): `rows` is a plan in cells, `#` for the rock, `P` for a built doorway, anything else for the open; `cell` (3 to 8 m), `height`, `at`, `seed`,
`rock` (`"limestone"`, `"basalt"`, `"sandstone"`, `"ice"`), `light` (`"torches"`, `"crystals"`, `"mushrooms"`, `"none"`), `shaft` (daylight falls through the vault of the
largest room). A second drawing of the same size, `levels`, gives it a relief: a digit for each landing (`step` metres apart), `/` a ramp, `=` a bridge, `~` a lake, `_` a pit
whose bottom is `"dark"` or `"lava"` (`pit`).

`Cave::link` says whether one goes from a cell to the next: surely, perhaps (by jumping), or not; `Rock::reached` says the same of the rock itself. A game that locks a door can
check one against the other.

## How it is made

- **A cave is a field.** The plan is spread then cut: corners round, a corridor keeps its width, two cells that only touch by a corner stay apart. To that distance come a
  vault, bumps, beds, broken blocks, columns, scree at the foot of the walls. Its surface is taken at 50 cm for physics, and at 24 to 30 cm for the picture, where a finer
  relief is added that never comes in front of what is bumped into. The surface is closed, floor included. Sums, products, quotients and roots only.
- **Halls are masonry.** `mason` knows three gestures. `course` and `lay` cover any surface they are told with stones cut one by one: an outline at the bottom of the
  joint, whose every point is shared with the neighbours (the stones of a surface are all decided before the first is laid), and a face with worn edges, chipped here and there. `follow` pushes a profile along a line, stone by stone: ribs, voussoirs, string courses, steps hollowed by
  feet. `turn` raises pillars and capitals. Each stone exists a second time without its edges, for afar and for shadows.
- **What is told and not drawn.** `dress::Dressing` holds parts, the spots where each is repeated, lamps with the room they burn in, beams of daylight, lakes, and what
  daylight would make grow (`greens`). A stand says from how far it is seen, and whether it goes away when the place is looked at from above (`Seen`). A matter names a surface
  (`Surface::CutStone`, `Rock`, `Wood`…) and a kind (`Kind::Flame`, `Lava`, `Sky`, `Cloth`…): pictures, fire and water are the engine's.

## Into other hands

`glb::write` gives a GLB: meshes with the tint of each stone in `COLOR_0`, a node for each copy, lamps and beams as `KHR_lights_punctual`. What glTF cannot say is in `extras`.

```sh
cargo run --release -p this-3d-places --example place -- crates/places/examples/halls.json halls.glb           # from inside; --above for a plan that is read
cargo run --release -p this-3d-places --example drawn -- crates/places/examples/halls.json folder 13 0.2 0 24 -0.2 2
(cd crates/clusters-gpu && cargo run --release --example frames -- folder/scene.json folder/seen)              # the native renderer of this repository
```

The second cooks the place into [clusters](virtual-geometry.md) and writes the scene that the native renderer draws, with the shadows of its lamps and the light that goes on from
wall to wall. (Give `folder` as a whole path, since the third command runs elsewhere.)

A game (this-game) composes them: a solver invents the plan, places keys and gates, checks that every key is found before its gate, and plays the
result to the end; the shape, the stones and the lights are these.

## What it costs

On two cores without a graphics card: halls of 5 to 24 rooms are laid in 0.1 to 1.3 s, 1 to 5.7 million triangles from near and 34 to 186 MB of vertices; a cave of 26 × 18
cells in 5 to 6 s, 1.2 million triangles. The surface that physics takes of a cave: 0.2 s for 91 open cells, 1.1 s for 534.

## What it is not yet

- **Not judged beside photographs.** The bar for what the engine creates by itself is that a stranger does not tell it from a photograph. This does not clear it. The stones of a
  vault and a pillar hold from near; barrels, crates and chandeliers do not, a tomb is plain, and the rock of a cave depends on the picture laid over it.
- **No picture of its own.** Without a photograph of stone, a wall has a colour and tints, no grain. The clusters of this repository leave out the tints at the vertices too:
  drawn through them, a hall is all of one tone, and the rock of a cave looks like clay.
- **Flames, lava and water are named, not drawn**: only their light is there.
- **One storey**: no room under another, no gallery that crosses one. No round room, no fallen wall, no water in the halls.
- No rate of frames has been measured on a real card.
