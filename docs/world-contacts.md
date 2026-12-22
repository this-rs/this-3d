# What touches what, and what the solver did about it

Two reads of a running world, both without effect on it:

- `world.touching({margin})`: every pair of solids no further apart than the
  margin at the committed poses, with its distance. Geometry alone.
- `world.contacts({of, maxContacts})`: what the solver did with each contact
  during the last step, with its points, normals and impulses. For a world
  created with `{contacts: true}`.

```js
const world = await createWorld(document, {contacts: true});
world.step();
world.touching({margin: .002}).pairs;   // [{a: {kind: 'body', id: 'crate'}, b: {kind: 'terrain', id: 'ground'}, distance: -2.8e-4}]
const {solved, contacts} = world.contacts({of: 'crate'});
contacts[0];   // {a, b, impulse: [0, -.41, 0], exact: true, points: [{position, normal, distance, impulse}, …]}
```

A side is `{kind: 'body' | 'actor', id}`, with the `part` of a compound body
for `contacts`, or `{kind: 'terrain', id: 'ground'}` whether the ground is flat
or a relief. Sensors are not solids. Both lists are ordered by name, so two runs
that are the same tell the same text.

## Pairs

One pass for the whole world: a sweep along x over the bounds, then the
distance of the pairs whose bounds meet. Every shape counts, compound bodies
part by part, actors as their capsule, a relief by its nearest triangle. A
`distance` is negative inside one another. Two solids that cannot move are
never a pair.

The distance is computed here, in double precision
(`web/src/convex-distance.js`), because the backend's own query stops early on
curved shapes. 4,000 random places a pair, up to 2 cm apart
(`node scripts/measure-contacts.mjs`):

| Backend's `contactCollider` | Off by more than 0.1 mm | by more than 1 mm | Worst |
|---|---|---|---|
| capsule, capsule | 24.9 % | 13.7 % | 8.3 mm |
| capsule, box | 27.5 % | 10.7 % | 11.3 mm |
| capsule, cylinder | 24.5 % | 6.3 % | 8.1 mm |
| capsule, hull | 29.6 % | 13.0 % | 9.5 mm |
| capsule, triangle | 33.3 % | 14.6 % | 13.8 mm |
| box, cylinder | 64.4 % | 45.5 % | 24.7 mm |
| cylinder, cylinder | 47.7 % | 23.3 % | 8.2 mm |
| cylinder, hull | 68.7 % | 50.7 % | 11.2 mm |
| cylinder, triangle | 72.7 % | 54.8 % | 13.3 mm |

It is exact with a sphere and between flat-faced shapes; three places in
80,000 it did not find at all. Ours is proven place by place
(`test/convex-distance.test.mjs`): the two points it gives are in their shapes
and that far apart, and the plane between them is that far from both, so the
distance can be neither more nor less. The doubt left is under 10⁻¹² m, under
2·10⁻⁷ m with a cylinder. One distance takes 14 µs on average over all kinds.

Inside one another, two spheres, capsules or boxes have a depth of their own,
the shortest way out; with a cylinder or a hull it is the backend's.

## Contacts

A row is one pair of colliders the solver was given.

- **`points`**: where they met, on the surface of `a` at its committed pose;
  the unit normal, from `a` to `b`; the distance; and, between two convex
  shapes, the impulse of each point in N·s.
- **`impulse`**: what `b` received along the normals, and `a` the opposite.
  Divided by the step it is a force: the four points of a crate at rest carry
  its weight.
- **`exact`**: false when the total can count a point the solver left out (see
  below), and when nothing is known.
- **`asleep`**: both sides were asleep or fixed. The solver did not run for
  them and nothing was applied; the row says so instead of repeating the last
  impulse.
- **`solved: false`** with no rows, rather than some of them: before the first
  step, and after restoring a checkpoint taken at a tick that ended with a
  birth or a departure. The backend has moved on by then.

After any other restore the rows are those of the step before the checkpoint:
the same points and the same impulses between convex shapes, to the bit;
against a mesh the total is no longer known and is `null`.

### What the backend does not say

Found by checking Newton's second law body by body, tick by tick:

- **Friction is not told.** The backend's tangent impulses read 0 for every
  contact, sliding or not. Its effect is there: a sliding crate loses µ m g dt
  a step, with the µ of the document. What is missing in `impulse` is that, and
  the momentum of a body gives it back. Two coefficients combine by their mean,
  and the implicit ground has one of 0.95: a body of friction 0 brakes on it.
- **A total can count a point that was left out.** When a pair has more points
  than the solver takes, it keeps four; the others keep the impulse of an
  earlier step in the backend's memory, and its totals add them. Between convex
  shapes the points that were really used are found again, by repeating the
  backend's own choice, and the total is that of those. Against a mesh only the
  total is told: `exact` is false whenever a point could have been left out.
- **Point by point only between convex shapes.** Against a mesh the backend
  gives the total through its contact events and no share for each point.

## Measured

`cd web && node --test test/world-contacts.test.mjs test/world-touching.test.mjs
test/convex-distance.test.mjs`

- **At rest** the vertical impulses under a body are its weight times the step:
  on another body, on the flat ground, on a relief.
- **Every impulse is told.** Each body's change of momentum at each tick is its
  weight and its contacts, by `measure-contacts.mjs` over 43,200 readings each:

| 72 bodies, ten seconds | Rows | In doubt | Exact rows, worst | In doubt, off by more than 1 mN·s |
|---|---|---|---|---|
| heap on convex tiles, no friction | 53,683 | none | 1.5·10⁻⁷ N·s | – |
| heap on a wide slab, a mesh, no friction | 54,252 | 2,360 | 1.6·10⁻⁷ N·s | 1,052, by up to 0.24 N·s |
| apart on the ground, friction 0.6, vertical only | 40,968 | 1,328 | 1.1·10⁻⁷ N·s | none |

- **A bounce** gives m(1 + e)v.
- **Ahead of a fast body** the solver acts at a distance: the row is there one
  step before the surfaces meet, with its positive `distance`.
- **Reading changes nothing**: with the account kept and read every tick, or
  not at all, the same state at every tick to the last bit. The bytes of a
  checkpoint do differ: they carry the flags that ask the backend for its
  forces. Worlds restored from either go on alike.
- **The sweep against one query per body**: the same pairs in a falling heap of
  spheres, boxes and capsules. 256 bodies in 2.2 to 2.5 ms, where the queries
  took 16 when each looked at every solid, and take about 2 since they do not;
  they do not tell distances, nor find cylinders, hulls or parts.
- **Cost of the account**: a step of 256 awake bodies goes from 1.12 to
  1.39 ms; reading every row takes 5.2 ms ([profile](world-tools.md#cost)).

`node scripts/check-controlled-defects.mjs --issue 325` holds each of these to
a defect that must break it.

## Limits

- **The last step only.** Rows are read after a step and replaced by the next.
- **A total of 4,096 rows a read**, 1,024 by default; `truncated` says when.
- **Rust.** The native runner does not tell contacts yet.
- **The choice of four points** is that of Rapier 0.21 (parry 0.31) repeated in
  single precision. A new version of the backend may choose otherwise; the
  momentum test is there to say so.
