# Trees that grow

`crates/flora` grows trees, year after year, instead of drawing them. [Nadir](../web/examples/descent/README.md) has eighteen of them.

![A spruce wood in Nadir, seen from the ground](trees-wood.jpg)

## What it works out

Every live bud makes a shoot each spring. How long it is follows from four things that are worked out, and from numbers of the species.

- **Light** (`light.rs`). The leaves are a cloud in cells of 34 cm. What gets to a bud from 22 directions of the sky is what Beer and Lambert leave of it on
  the way, and what the neighbours' crowns do not hide (`Site`: alone, at the edge of a wood, or among others).
- **Water**. The further from the foot, the shorter the shoot: that is what stops a tree from rising.
- **Death**. An axis that gets less than its species can live on dies after a few years, with all that it bears. It stays as dead wood for a while. Nothing says
  that a stem is bare: the one that grows in a wood is, and the one that grows in the open is not.
- **Wood** (`thicken`, `bend`). A stem is as thick as the pipes of the leaves that it feeds (Shinozaki, 1964) and of a part of those that it has lost. It bends as a rod
  does under what each year adds to its load, and the wood of the year keeps that bend. That is why the lower branches of a spruce hang and turn up at their end.

A species is twenty numbers for these rules (`species.rs`: Norway spruce, Scots pine, beech), not a model of its own.

## Checked against

| What | Known answer | Kept within |
| --- | --- | --- |
| A rod under its own weight | `w L⁴ / 8 E I` (Euler and Bernoulli) | 3 % |
| A layer of leaves, straight down and at 53° | `exp(−n / 2 sin h)` (Beer and Lambert) | 4 % |
| Wood | nowhere thinner than the sum of what it bears, nor than its leaves ask for | 0.1 % |
| A stem in the open, and in a wood | leaves from under a quarter of its height on, and from over 38 % | three species |
| A spray | starts on wood that is drawn | 5 cm |
| A tree at the edge of a wood | half as many leaves again on the side of the light | |

## What a page gets

`cargo run --release -p this-3d-flora --example pack -- web/examples/descent/materials/trees.bin` writes the stand of Nadir (2.2 MB, four seconds): the wood as lines with a
radius, down to the twig that bears each spray, and the leaves as sprays on which the page lays its own drawing of a shoot. That drawing is of a twig of 62 cm; of a shorter
one the page shows the end, so that a leaf has its size on any twig. The sprays are shuffled, so that any number of them from the first on is the same
tree with fewer. Each of them, and each point of the wood, carries what gets to it of the light from eight places. A crown shades itself with that at any hour.

A wood is darker than a meadow, and the eye opens in it: Nadir exposes for the shade around the walker, up to 1.7 times.

`cargo run --release -p this-3d-flora --example portrait -- OUT.ppm` draws the whole set side by side, to be looked at beside photographs.

## What it is not

- Three species. The leaves of the beech are drawn with the shoot that Nadir had for broad leaves.
- The numbers are chosen so that sizes and shapes agree with yield tables and photographs. They are not fitted to a measured tree.
- Roots, buttresses, wind, snow load, coppice and hollow stems are not grown. The foot of a stem is widened when it is drawn.
- No competition between the trees of a stand: the neighbours are what a `Site` says.
- Eighteen individuals: one can meet the same tree twice, turned and scaled.
