# Trees that grow

`crates/flora` grows trees, year after year, instead of drawing them: their wood, their leaves with the veins in them, their bark, their roots, and what lies under
them. Every engine can have them as triangles or as a glTF file.

![The foot of a spruce at the lake of Nadir, its roots under moss, and what has fallen around it](trees-wood.jpg)

## How it grows

Every live bud makes a shoot each spring. How long it is follows from four things that are worked out, and from numbers of the species.

- **Light** (`light.rs`). The leaves are a cloud in cells of 34 cm. What gets to a bud from 22 directions of the sky is what Beer and Lambert leave of it on
  the way, and what the neighbours' crowns do not hide (`Site`: alone, at the edge of a wood, or among others).
- **Water**. The further from the foot, the shorter the shoot: that is what stops a tree from rising.
- **Death**. An axis that gets less than its species can live on dies after a few years, with all that it bears. It stays as dead wood for a while. Nothing says
  that a stem is bare: the one that grows in a wood is, and the one that grows in the open is not.
- **Wood** (`thicken`, `bend`). A stem is as thick as the pipes of the leaves that it feeds (Shinozaki, 1964) and of a part of those that it has lost. It bends as a rod
  does under what each year adds to its load, and the wood of the year keeps that bend. That is why the lower branches of a spruce hang and turn up at their end.

- **Joints** (`settle`). The way to join branches with the least surface has their directions in balance, each as strong as it is thick. With wood as thick as its
  pipes that puts a branch and what goes on past it square to each other: a thin branch leaves sideways and turns nothing, a thick one pushes its bearer away. That
  is why a limb is never straight. Light and gravity then bring it back to its own direction. That real networks go by their surface, trees among them, was shown
  with the mathematics of string theory ([Meng et al., Nature 649, 2026](https://arxiv.org/abs/2509.23431)). Its sharper claim, that a branch under six tenths of its
  bearer does not turn it at all, hardly shows in the trees that were measured, and is not used.

A species is a set of numbers for these rules (`species.rs`: Norway spruce, Scots pine, beech), not a model of its own.


## What it is covered with

All of this is worked out too, and none of it is a photograph.

- **Bark** (`bark.rs`). A stem gets thicker and its bark cannot. It is stretched until it tears, a crack takes the load off what is beside it, and there is a distance
  between cracks for that reason (Federl and Prusinkiewicz, 2004). What is left between them is a plate, and one that is loose falls and shows the layer under it. A
  beech has no such skin. Its first one grows with it, and whatever has marked it is there for ever, as much wider as the stem is thicker since.
- **Leaves** (`leaf.rs`). The tissue between two ribs is a honeycomb of cells that lose water. What flows to them follows Kirchhoff's laws, and a vein is as wide as
  its flow asks for (Bohn and Magnasco, 2007). A leaf is not in the sun everywhere at once, and with a load that moves such a network keeps its loops (Corson, 2010;
  Katifori, Szöllősi and Magnasco, 2010). Between its veins the blade bulges, as a skin does that is held along them.
- **Twigs** (`twig.rs`). Ten thousand needles on that of a spruce, pairs on that of a pine, and on that of a beech each leaf on its stalk, which goes on as its middle
  vein.
- **Roots** (`root.rs`). A root is a beam on a bed that gives. Wood is laid down where it is asked for most, until it is asked for the same everywhere (Mattheck). That
  says how high the ridge of a root goes up a stem, and how soon it is flat. Further out a root forks, turns away from the others, and goes under.
- **The ground** (`litter.rs`, `Foot::heave`). A root that gets thicker pushes the soil up, as a tunnel that is dug lets it down (Peck, 1969). Leaves and needles come
  down one after the other. Each comes to rest at the tilt at which its middle can get no lower, which is on three points that have it between them, and then goes limp.
  Moss grows over it in the same way, one year's shoots over the last's.

## One surface

A stem and its roots have one skin, and what is seen on it is what it is made of.

- A stem is not a cylinder. It has the flutes of its roots, it is uneven between them, and it is thicker under what it bears (`Foot::girth`). The smooth bark of a beech
  shows that most.
- A picture of bark is a height first. Its light, its cracks and its colour come from that height, and whoever draws it near can move the surface out by it.
- The bark fits. Each place has its place on two pictures, those of the two parts of the wood that meet there, and how much there is of each (`Skin::bark`,
  `Skin::blend`). So no picture is drawn out along a root or around a fork. A test refuses a foot where that happens on more than four hundredths of it.

## Further away

A tree that is far cannot have ten thousand twigs, and a few large ones in their place have leaves as long as an arm. So from about forty metres on it has its
own portrait (`far.rs`): its leaves and its twigs as they are from the south and from the east, on two cards that bend with its stem, around that and its limbs,
which stay what they are. The picture is made as that of a twig is. It says which way each leaf looks and how much of the sky it sees, and has no sun in it.

For an ascending stem, the two cards share an adaptive sequence of rows: at every height their intersection stays within 0.10 m horizontally of the original
axis. Each accepted interval checks the radial error at all source vertices in f64. Because the difference between the two lines is affine between successive
source vertices, its norm cannot have a larger value in the interior. The real tip is retained, and any extra height is a vertical continuation from that tip.
There is no minimum row spacing that could hide a sharp bend. A folded (non-ascending) axis is kept as-is; a single-valued separation by height is not defined
for it, and overlapping cards do not have the same silhouette guarantee.

The generic model retains exactly `min(Detail::sprays, number of sprays)` source sprays, without replacement. A zero budget makes no leaves, and a budget
at least as large as the source retains all sprays without random thinning. Card area is scaled as before; small budgets do not certify crown occlusion.

The test `a_tree_that_goes_away` compares the area hidden at each distance against LOD0 from the south and east for stand members 3, 10 and 16.
For all eighteen trees, run `cargo run --locked --release -p this-3d-flora --example qualify_lod`. Its CSV compares area and mask intersection over union
against capped LOD0 at 0°, 45°, 90° and 135°. It uses a 512 × 512 orthographic CPU raster with nearest sampling and alpha > 127.
The crossed cards can miss parts of the silhouette, particularly on the diagonal. The geometric bound above does not constrain the rendered area
or the effect of GPU filtering. Timings exclude growth, twig texture preparation and mask rasterisation. Each portrait time is repeated for all rows
of an individual and each model time for its four angles.

### Seeing a crown obliquely

`Tree::portrait` still gives the original cardinal pair. For a known sight line, use
`tree.portrait_on(family, twig, PortraitAxes::nearest(azimuth))`. The angle is in tree-local radians with screen right
`(cos(azimuth), 0, sin(azimuth))`. The diagonal pair is baked at 45° and 135° from the same wood and sprays.
Both strips contain an explicit central edge through the original adaptive rows. This doubles the card triangles only for
the diagonal geometry. It keeps the same texture dimensions, the same material count and the certified shared edge.

For several instances cache both bakes once per distinct tree. Bind a matched mesh and picture for each instance.
Drawing all four cards together overfills the crown. Each additional raw picture takes 1.25 MiB including openness.
Start with `PortraitAxes::nearest` and update with `axes = axes.follow(azimuth)` to keep the current pair within
2° of a sector boundary. This limits chatter. Crossing the band can still change the silhouette in one frame.
A single GLB keeps one pair. Its optional final argument selects the viewing angle in **degrees** at export time.
Nadir uses its own impostors. Its pack format and browser path are unchanged.

```sh
cargo run --release --locked -p this-3d-flora --example qualify_lod -- --oblique > oblique.csv
cargo run --release --locked -p this-3d-flora --features glb --example tree -- . 7 3 45
```

The first command compares the original and nearest pairs against the same LOD0 mask at twenty angles,
including sector boundaries and intermediate views, for both distant levels. The extra bake time repeats for each tree.
The second writes a fixed diagonal GLB. On an Apple Metal machine, measure the alpha-tested depth pass separately:

```sh
out=$(mktemp -d)
cargo run --release --locked -p this-3d-flora --example portrait_gpu -- "$out/scenes.bin"
swiftc -O scripts/flora-gpu.swift -o "$out/flora-gpu"
"$out/flora-gpu" "$out/scenes.bin" > "$out/metal.json"
```

The 1536 × 768 target fits the projection's six columns and three rows. Each tree gets a 256 × 256 square so a
metre has the same scale along both axes. One indexed draw covers all 18 trees with 18 alpha layers. Each timed command buffer
holds 16 independently cleared passes. The report uses completed Metal GPU timestamps, four warm-up pairs then
30 alternating pairs. It excludes baking, uploads, CPU submission time, shading and presentation. The 0° pair
uses identical inputs as a noise control. The 30°, 45° and 135° pairs compare the cardinal bake with the selected
one. The figures describe this pass only, not the frame cost of a lit forest.

The two masks at 0° must match pixel for pixel. Each mask must cover more than 1% of the target and leave some
background visible. This check is specific to the fixed stand and catches a missing canopy even if the wood still
draws. A CPU check of the 16 inputs at this resolution found 0.35–0.59% coverage for wood alone and 2.88–3.21%
with foliage. The renderer reads the masks during warm-up, outside the timed samples.

For the historical four-angle comparison on `f0517cb5`, use the same `qualify_lod.rs` from `942a7f19` on both
revisions. The twenty-angle example requires the newer `PortraitAxes` API.

## Checked against

| What | Known answer | Kept within |
| --- | --- | --- |
| A rod under its own weight | `w L⁴ / 8 E I` (Euler and Bernoulli) | 3 % |
| A layer of leaves, straight down and at 53° | `exp(−n / 2 sin h)` (Beer and Lambert) | 4 % |
| Wood | nowhere thinner than the sum of what it bears, nor than its leaves ask for | 0.1 % |
| A stem in the open, and in a wood | leaves from under a quarter of its height on, and from over 38 % | three species |
| A tree at the edge of a wood | half as many leaves again on the side of the light | |
| A joint that gives way to all of it | `r₀ d₀ = r₁ d₁ + r₂ d₂`, the two at 90° | 0.1 % |
| How thick a branch is, and how far it turns its bearer | a rank correlation of 0.44 in 29 tropical trees | 0.22 to 0.30 in the spruces of the stand, whose twigs hang, 0.35 to 0.46 in the others, 0 without joints |
| A shoot of a spruce | 13 to 31 needles on a centimetre, a brush 22 to 31 mm wide as far as it goes (Stenberg 1999, Pokorny 2004) | inside |
| A shoot of a pine | 7.8 pairs on a centimetre, most of 30 to 50 mm (Silva Fennica) | 7 to 8.8 |
| Every branch, and every stretch of a leafy twig | starts inside the wood that bears it | 8 mm |
| A square of pipes with one across it | 9/13 between its ends, by hand | 1e-4 |
| The forks of the veins of a leaf | `r₀³ = r₁³ + r₂³` (Murray) | 12 % on average |
| The mesh of a beech leaf | no open end, 1 800 to 3 600 cells | 2 369 |
| The first crack beside another one | no nearer than `−g ln(1 − 1/s)` | inside |
| A beam on a bed, bent at one end | `e^(−x) (cos x + sin x)` (Hetényi, 1946) | 1 % |
| The ridge of a root | asked for the same all along | 10 % |
| How far the bark is, at any place around a foot | changes by one centimetre with each | a factor of 2.2 |
| Bark on a foot | as long and as wide as it was solved, within a factor of two | 96 % of it |
| A tree that goes away | area hidden relative to LOD0, south and east, stand members 3, 10 and 16 | 20 % |
| The cards of a portrait | horizontal error at the same height, ascending stems (all vertices, with affine-segment bound) | 10 cm |
| A leaf that has come down | in nothing, and no lower at any other tilt | 0.1 mm |

## What one gets

```rust
use this_3d_flora::{Site, grow, model::DETAILS, species::beech};

let tree = grow(&beech(44), Site::Among(6.0), 104);   // 44 years, neighbours six metres away
let near = tree.model(1, 104, &DETAILS[0]);           // triangles of its wood and of its leaves, for four distances
```

| | |
| --- | --- |
| `Tree::model` | wood and leaves with normals, places on their pictures and how much sky each point sees: a beech of 44 years has 113 000 triangles beside it, and 12 800 a little further on |
| `Tree::portrait` | its leaves and twigs from two sides, and the two cards for them: with its wood, 130 to 1 400 triangles at forty metres and 40 to 80 on the horizon |
| `bark::grow`, `bark::smooth` | heights, age and open sky of a piece of bark, 55 by 110 cm, that goes on over its edges |
| `twig::twig(..).picture(..)`, `leaf::grow(..).picture(..)` | the picture of a twig and of a leaf: which way it looks, its veins, its edge |
| `Tree::foot` | its roots as lines, their skin, how far a place is from the bark, how high the ground is there |
| `litter::leaves`, `needles`, `moss` | heights and tones of 60 cm of ground, that go on over their sides |
| `glb::write`, with the feature `glb` | all of a tree in one glTF 2.0 file with its pictures |

`cargo run --release -p this-3d-flora --features glb --example tree -- OUT 10 0` writes a beech. `--example look -- OUT` writes what the solvers make as pictures, to be
held beside photographs, and `--example portrait -- OUT.ppm` a whole stand.

`--example pack -- DIR` writes a stand for a page: the wood as lines with a radius, the stretches of leafy twigs, which axis bears which, and beside that the bark, the
leaves, the feet and the ground. Each stretch and each point of the wood carries what gets to it of the light from eight places, so that a crown shades itself at any
hour.

## What it is not

- Three species. The stand that is packed has eighteen individuals: one can meet the same tree twice, turned and scaled.
- The numbers are chosen so that sizes and shapes agree with yield tables and photographs. They are not fitted to a measured tree.
- Trees do not grow together: the neighbours are what a `Site` says.
- The needles of a spruce are of one autumn: there is no pale flush in May.
- Roots are grown as far as something of them is to be seen, and do not know of a stone, of a slope or of the roots of a neighbour.
- Bark is a height over a surface: a plate that stands off has nothing behind it.
- Snow load, coppice, hollow stems and wounds are not there, and no tree has grown away from the wind.
