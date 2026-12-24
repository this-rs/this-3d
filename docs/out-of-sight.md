# What is out of sight

A page tells its graphics processor what is in sight and nothing else: each thing of a
scene is in a sphere, and one whose sphere the eye does not see is left out. So it is for
the lamp that casts shadows, and for a pointer that looks for what is under it. This page
is about what that must not change: the picture.

Three does the sorting. It also measures the spheres, and that is right for what keeps its
shape. Of a mesh that bones carry, or that takes other shapes, it measures the sphere
**once**, in the pose in which it is first drawn. A character that walks away in its clip
is then gone from the picture as soon as the place where it began is, with its shadow, and
no pointer finds it.

`web/src/figure-bounds.js` works that sphere out again at each frame, from the bones and not from
the points. What several bones carry is somewhere between where each of them would have it;
so a sphere that goes round the parts of each bone goes round all of it, however it moves.
The points are read once, for as many figures as share them.

```js
import {boundFigures} from '@this-rs/3d/three';

scene.add(boundFigures(gltf.scene));   // once, for what a host loads or makes by itself
```

The assets of a [catalogue](asset-catalog.md) have it already.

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

`node scripts/out-of-sight-browser.mjs blink gecko webkit`: a scene all around an eye, of 50
meshes: sheets that a bone draws out or a shape bows, blocks, balls overhead, a ring of 96
posts. Twelve ways to look at three moments:

| | |
| --- | --- |
| The 36 pictures, and the same with nothing left out | the same bytes, shadows included |
| Meshes that are told to the graphics processor | 11 to 13 of 50 |
| Every mesh that has a point in sight | is among them |
| Pictures in which something is missing when Three alone does it | 24 of 36 |

A figure of 64 bones costs 9 µs a frame on a Xeon at 2.1 GHz. Its points are read when it is
first drawn, which takes no longer than what Three did then: 16 ms for 6,000 of them, once
for all who share them.

## Limits

- By sight alone: what stands behind a wall is told to the graphics processor, which draws
  no pixel of it.
- A batch is one thing. It is in sight, with all its instances, or it is not:
  `instanceScenery` makes one for each cell of the ground for that reason. A host that moves
  the instances of its own batch has Three measure it again (`computeBoundingSphere`).
- Effects, skies and what follows rays are drawn whatever the eye sees.
- A class of the host's own that extends those of Three is left as it is.
- A material whose own shader moves its points goes where nobody knows.
