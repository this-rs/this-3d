# What is out of sight

A page tells its graphics processor what is in sight and nothing else: each thing of a
scene is in a sphere, and one whose sphere the eye does not see is left out. So it is for
the lamp that casts shadows, and for a pointer that looks for what is under it. This page
is about what that must not change: the picture.

Three does the sorting. It also measures the spheres, and it does it right for what keeps
its shape and is not turned inside something longer one way than the other. Twice its
sphere is too small, and a part of the picture is missing, with its shadow, where no pointer
finds it either:

- Of a mesh that bones carry, or that takes other shapes, it measures the sphere **once**, in
  the pose in which it is first drawn. A character that walks away in its clip is gone as soon
  as the place where it began is out of sight.
- It carries a sphere to where a node is by the **longest side** of its matrix. Turned by half
  a right angle inside a node twice as long as it is high, a corner that is 1 away goes 2 away,
  and the sphere that Three has round it is 1.58 wide.

`web/src/figure-bounds.js` works the first sphere out again at each frame, from the bones and not
from the points. What several bones carry is somewhere between where each of them would have
it; so a sphere that goes round the parts of each bone goes round all of it, however it moves.
The points are read once, for as many figures as share them. The second one it widens by what
the longest side does not tell, where there is any.

```js
import {boundMeshes} from '@this-rs/3d/three';

scene.add(boundMeshes(gltf.scene));   // once, for what a host loads or makes by itself
```

The nodes of a scene, the assets of a [catalogue](asset-catalog.md) and the batches of
`instanceScenery` have it already.

## Checked

`cd web && node --test test/figure-bounds.test.mjs`, against the points one by one, where
Three has each of them:

- 120 figures drawn at random, of one to twelve bones under one another, turned, stretched
  and taking up to four shapes at once, each in four poses: no point is out of its sphere.
  The sphere is 1.2 times as wide as it could be at the least, 3 times when its bones are
  stretched along one axis.
- One whose clip takes it six metres away is drawn, shaded and found there, and no longer
  where it was; so is a copy of it, and so it is between two frames, when its node was
  moved and nothing drawn yet.
- One whose points are in centimetres, as many exporters write them, is framed at its size.
- 240 meshes, alone or many in one or taking another shape, under one to four nodes that stretch
  and turn one another: no point is out of its sphere, which is 1.3 times as wide as it could be.
  The sphere that Three has leaves a point out for 43 of the 160 whose shape does not change.
- The corner of the example above is seen, shaded and found: of a node of a scene, of many in
  one node, and of a batch.

`node scripts/out-of-sight-browser.mjs blink gecko webkit`: a scene all around an eye, of 86
meshes: sheets that a bone draws out or a shape bows, blocks, balls overhead, slabs and pins
that are turned on a bar three times as long as it was, a ring of 96 posts. Twelve ways to
look at three moments:

| | |
| --- | --- |
| The 36 pictures, and the same with nothing left out | the same bytes, shadows included |
| Meshes that are told to the graphics processor | 19 to 21 of 86 |
| Every mesh that has a point in sight | is among them |
| Pictures in which a sheet is missing when Three alone does it | 24 of 36 |
| Ways to look in which it cuts a corner off a slab or a pin | 12 of 12 |

A figure of 64 bones costs 9 µs a frame on a Xeon at 2.1 GHz. Its points are read when it is
first drawn, which takes no longer than what Three did then: 16 ms for 6,000 of them, once
for all who share them. For what neither bones nor shapes change, 23 ns a mesh and a frame.

## Limits

- By sight alone: what stands behind a wall is told to the graphics processor, which draws
  no pixel of it.
- A batch is one thing. It is in sight, with all its instances, or it is not:
  `instanceScenery` makes one for each cell of the ground for that reason. A host that moves
  the instances of its own batch has Three measure it again (`computeBoundingSphere`).
- Effects, skies and what follows rays are drawn whatever the eye sees.
- A class of the host's own that extends those of Three is left as it is.
- A material whose own shader moves its points goes where nobody knows.
