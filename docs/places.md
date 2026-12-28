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

![A hall under its vaults, by torchlight and by daylight](places-halls.jpg)

That is `examples/halls.json` through the native renderer of this repository, with nothing set: neither a picture, nor an exposure, nor a white. `drawn`, below, is the command.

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
- **Stone is worked out** (`matter::quarry`): what the ground made of it (beds, grains, iron, shells and the holes they left), what was done to it (the strokes of a toothed
  axe, or feet for centuries, or how it broke), what time left on it (dust in what is hollow, smoke and water over all). One relief and one body: colour, way of leaning,
  roughness and what light gets into a hollow are read from the same numbers. No stone shows all of the quarry: each is cut out where that is as dark as the stone has to be
  (`matter::cut`), so that no two look alike and nothing comes again. Between them is mortar, nearly level with them and paler, as in a wall that stands.
- **What is told and not drawn.** `dress::Dressing` holds parts, the spots where each is repeated, lamps with the room they burn in, beams of daylight, lakes, and what
  daylight would make grow (`greens`). A stand says from how far it is seen, and whether it goes away when the place is looked at from above (`Seen`). A matter names a surface
  (`Surface::CutStone`, `Rock`, `Wood`…) and a kind (`Kind::Flame`, `Lava`, `Sky`, `Cloth`…): whoever has a picture of its own for a surface puts it there.

### What was read from photographs

Of two scans of rock in the public domain (`rock_face_03` and `rocky_trail`, Poly Haven, CC0), how much the brightness changes with each size, as a part of its mean:

| Size, in texels | 2–4 | 4–8 | 8–16 | 16–32 | 32–64 | 64–128 | 128–256 |
|---|---|---|---|---|---|---|---|
| a rock face | 11.4 % | 11.6 % | 11.1 % | 10.7 % | 10.5 % | 11.4 % | 10.5 % |
| a stony path | 14.3 % | 15.3 % | 14.6 % | 12.7 % | 9.7 % | 6.4 % | 2.9 % |
| limestone here, as first made | 3.3 % | 3.9 % | 3.6 % | 3.4 % | 3.1 % | 3.1 % | 4.5 % |
| limestone here, now | 8.3 % | 6.7 % | 6.4 % | 5.9 % | 5.9 % | 6.7 % | 6.1 % |

**On rock every size counts for as much as any other**, and its slopes are as steep at any size: what looks worked out has less of the small than of the large. That one law did
more than any detail, and `every_size_has_as_much_contrast_as_any_other` holds it. Of a photograph of a vaulted hall of the 14th century (the Salle des Gens d'armes in Paris) came
the rest: joints that are level and pale and no black grooves, stone that sends more than half of the light back, lamps that burn out, daylight that is blue beside them.

## Into other hands

`glb::write` gives a GLB: meshes, a node for each copy, lamps and beams as `KHR_lights_punctual`, and three pictures of 4096 texels for each face of a stone that something shows
(4 m of quarry, a texel to a millimetre), as any reader takes them. In `COLOR_0` is by how much a place is darker than its stone is all over. What glTF cannot say is in `extras`:
a material with `lamp` there gives a light that lamps tell already, and is to light nothing twice. `glb::write_with` takes smaller pictures.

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

A face of the quarry takes 4.9 s at 4096 texels on two cores, and a quarter of that at half as many; the halls of the example 12 s and 74 MB as a GLB, the cave 7 s and 29 MB,
pictures and all.

On two cores without a graphics card: halls of 5 to 24 rooms are laid in 0.1 to 1.3 s, 1 to 5.7 million triangles from near and 34 to 186 MB of vertices; a cave of 26 × 18
cells in 5 to 6 s, 1.2 million triangles. The surface that physics takes of a cave: 0.2 s for 91 open cells, 1.1 s for 534.

## What it is not yet

- **Judged beside photographs by whoever made it, and by no stranger.** The bar for what the engine creates by itself is that a stranger does not tell it from one. Walls, vaults
  and pillars hold beside them, from ten metres and from one:

  ![A wall and a pillar from near](places-wall.jpg)

  The rest does not. Barrels, crates and doors have no wood in them, iron no rust, banners no weave; the floor of a cave is rock all over, without its gravel; and ice has no
  picture at all.
- **A flame stands still**: a tongue of light, too bright to have a colour, as a camera sees it at one moment. **Lava is told and not drawn, and water is a flat sheet.**
- **Daylight falls as from a lamp**: a round spot at the foot of a shaft, where the sky would leave one that fades farther out.
- **The clusters leave out the tints at the vertices**: a stone is as dark as it has to be on the whole, and the soot above a torch does not go across it.
- **One storey**: no room under another, no gallery that crosses one. No round room, no fallen wall, no water in the halls.
- No rate of frames has been measured on a real card.
