# The trees of Nadir

[`crates/flora`](../../../docs/trees.md) grows them. This is what the page does with them.

## Leaves are the end of the wood

The trunk goes on into its limbs, these into twigs, and a twig to its last bud. A drawing is 57 cm of twig, seen from its end. A stretch of wood takes the part of it that
is as far from the end, so that a leaf has its size on any twig, and the cuts go between two leaves. Within two metres of the eye the leaves are geometry (`shoots.js`),
from the same nodes, and the veins that are seen on them are those that the solver has found.

A spruce twig is in the pictures twice, from above and from the side: it is as thick as its shoots hang low, and is not a flat card from where one stands.

Where a limb comes out of a trunk both have one skin (`join` in `tree-mesh.js`): the first rings of the limb lie on the smooth minimum of the two distances, and take the
bark of the trunk with them.

## A stem has one surface

`trunk.js` makes a mesh of the stem with its foot and its roots, one for within six metres of the eye and one for further on. Each point has its place on two pictures of
bark and how much there is of the second. The shader moves the surface out by the height of the bark (`relief`), and takes the light, the tone and the cracks from the
same texel (`bark`). Within reach of a hand the cracks have a depth.

Moss is on what is damp: on the foot, higher up on one tree than on the next, on what looks up, and on the side to the north. It has a height too, and the bark goes
under it.

## The ground under them

`createMounds` in `ground-plan.js` is what the trees have made of the ground: it comes up against their roots, and it is uneven around them. That height is in the tread
(`tread.js`) that one walks on, that everything is planted on, and that is drawn within six metres of the eye.

`forest-floor.js` says metre by metre how many leaves and needles have come down. The ground shader lays the pictures of `litter.rs` there, turned another way every half
metre. Where two pieces meet the higher one covers the other, as a leaf covers another leaf.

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

## What it is not

- Branches thinner than an arm may cross those of another tree. The picture of a tree beyond 64 m is that of the whole tree.
- Where two beeches stand a metre apart, one of them can lose most of its crown: one in the 322 around the lake is left with a stem.
- The roots of two neighbours may cross. Their trunks never do.
- The wind of the storms leans a whole tree, wood and leaves together, from three metres of the eye on. No branch sways by itself.
- Beyond six metres the ground is as flat as the terrain under it, with the picture of what lies there.
- How long a frame takes on a real card has not been measured.
