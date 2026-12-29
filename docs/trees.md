# Trees that grow

`crates/flora` grows trees, year after year, instead of drawing them. [Nadir](../web/examples/descent/README.md) has eighteen of them.

![Under the first whorls of a spruce in Nadir, at eye level](trees-wood.jpg)

## What it works out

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

A species is twenty-one numbers for these rules (`species.rs`: Norway spruce, Scots pine, beech), not a model of its own.

## Checked against

| What | Known answer | Kept within |
| --- | --- | --- |
| A rod under its own weight | `w L⁴ / 8 E I` (Euler and Bernoulli) | 3 % |
| A layer of leaves, straight down and at 53° | `exp(−n / 2 sin h)` (Beer and Lambert) | 4 % |
| Wood | nowhere thinner than the sum of what it bears, nor than its leaves ask for | 0.1 % |
| A stem in the open, and in a wood | leaves from under a quarter of its height on, and from over 38 % | three species |
| A tree at the edge of a wood | half as many leaves again on the side of the light | |
| A joint that gives way to all of it | `r₀ d₀ = r₁ d₁ + r₂ d₂`, the two at 90° | 0.1 % |
| How thick a branch is, and how far it turns its bearer | a rank correlation of 0.44 in 29 tropical trees | 0.35 to 0.42 in the stand of Nadir, 0 without joints |
| A shoot of a spruce | 13 to 31 needles on a centimetre, a brush 22 to 31 mm wide as far as it goes (Stenberg 1999, Pokorny 2004) | inside |
| A shoot of a pine | 7.8 pairs on a centimetre, most of 30 to 50 mm (Silva Fennica) | 7 to 8.8 |
| Every branch, and every stretch of a leafy twig | starts inside the wood that bears it | 8 mm |
| Thirty-six trees on a slope, one every three metres | no branch through a trunk or a limb of another tree, none in the ground | none |

## Leaves are the end of the wood

The trunk goes on into its limbs, these into twigs, and a twig to its last bud (`mesh.rs`). What stands on the twig is drawn once for each species (`twigs.js`): the
leaves of a beech, one on each side in turn, each on its stalk, which goes on as the middle vein; the side shoots of a spruce; the paired needles of a pine. A drawing
is 57 cm of twig, seen from its end. A stretch of wood takes the part of it that is as far from the end, so that a leaf has its size on any twig, and the cuts go
between two leaves. Within two metres of the eye the leaves are geometry, from the same nodes.

A twig of a conifer is worked out needle by needle, in space (`needles.js`): ten thousand of them on that of a spruce. A shoot is a round brush, as wide at its end as at
its foot, and not a feather. The geometry near the eye is these needles, and so are the two pictures of them, from above and from the side: a spruce twig is as thick as
its shoots hang low, and is not a flat card from where one stands. Its
needles begin at the bark of what bears it (`inWood` in `tree-mesh.js`).

Where a limb comes out of a trunk both have one skin (`join` in `tree-mesh.js`): the first rings of the limb lie on the smooth minimum of the two distances, and take
the bark of the trunk with them.

## Trees that stand among others

A tree is grown alone, and then planted in many places. `clearance.js` looks at each place: a branch that would meet the trunk or an arm-thick limb of a neighbour, or
the slope, is not there, and neither is what it bears. Of two that meet, the thinner one gives way. In the wood by the lake that takes a tenth of the branches; in the
spruce wood of the picture, one in two hundred.

## One place for each

Whatever takes a piece of the ground is in one plan of it (`ground-plan.js`): trunks with the outline of their roots, the same function that the bark is drawn from,
and rocks. All that is planted or laid asks that plan, and of two that want one place the lighter gives way.

| | |
|---|---|
| Two trees nearer than 4.8 % of their heights together | the lower one is not there. Each is judged by its neighbours alone, so that the answer is the same from any landing, in any order and any year |
| A rock on a trunk, on the path or in another rock | is pushed to the nearest free place |
| Turf and dead leaves in a trunk | are pushed to its foot, where they are close together |
| A flower or a fern beside a trunk | is as small as the room it has, and is not there with too little |
| A nest in a trunk or a rock | is not there |
| Somebody who walks | meets the bark that is drawn. Before, he met a round post of 1.9 % of the height, up to half as thick as the foot |

`descent-ground-plan.test.mjs` takes everything that stands around three landings, two by two, and finds nothing in anything else: 11 998 trees near and 120 326 beyond,
787 stones, 123 341 tufts and 31 029 stems and leaves of flowers in the wood at (4, 122).

## What a page gets

`cargo run --release -p this-3d-flora --example pack -- web/examples/descent/materials/trees.bin` writes the stand of Nadir (3.9 MB, five seconds): the wood as lines
with a radius, the stretches of leafy twigs, and which axis bears which. The stretches are shuffled, so that any number of them from the first on is the same tree with
fewer. Each of them, and each point of the wood, carries what gets to it of the light from eight places. A crown shades itself with that at any hour.

A wood is darker than a meadow, and the eye opens in it: Nadir exposes for the shade around the walker, up to 1.7 times.

`cargo run --release -p this-3d-flora --example portrait -- OUT.ppm` draws the whole set side by side, to be looked at beside photographs.

## What it is not

- Three species, and eighteen individuals: one can meet the same tree twice, turned and scaled.
- The numbers are chosen so that sizes and shapes agree with yield tables and photographs. They are not fitted to a measured tree.
- Trees do not grow together: the neighbours are what a `Site` says, and what does not fit is taken away afterwards. Branches thinner than an arm may cross those of
  another tree. The picture of a tree beyond 64 m is that of the whole tree.
- The needles of a spruce are of one autumn: there is no pale flush in May.
- Where two beeches stand a metre apart, one of them can lose most of its crown: one in the 322 around the lake is left with a stem.
- Roots, buttresses, snow load, coppice and hollow stems are not grown. The foot of a stem is widened when it is drawn. The wind of the storms leans a whole tree,
  wood and leaves together, from three metres of the eye on. No branch sways by itself, and no tree has grown away from the wind.
- A leaf of the beech is twelve triangles, and bark has no relief at its edge.
