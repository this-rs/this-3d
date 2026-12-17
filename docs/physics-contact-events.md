# Contact events of `PhysicsWorld`

A host can ask `PhysicsWorld` which colliders started and stopped touching
during a step, with the contact point, normal and impulse. It is opt-in per
body, bounded, and deterministic. The replayable `World` is unchanged: its
tick receipts keep their own geometric sensor events
([coupled world](coupled-world.md)).

```js
import {CONTACT_EVENT_LIMIT, PhysicsWorld} from '@this-rs/3d';

const physics = await PhysicsWorld.create();
physics.addRigidBody('crate', {position: [0, 0.5, 0], fixed: true, shape: {kind: 'box', halfExtents: [0.5, 0.5, 0.5]}});
physics.addRigidBody('ball', {position: [0, 3, 0], shape: {kind: 'sphere', radius: 0.2}, contactEvents: true});

for (let n = 0; n < 120; n++) {
  physics.step();
  const {events, dropped} = physics.drainContactEvents();
  if (dropped) throw new Error(`${dropped} contact events lost, more than ${CONTACT_EVENT_LIMIT} in one drain`);
  for (const event of events) console.log(event);
}
// {tick: 38, kind: 'begin', a: {kind: 'body', id: 'crate', part: 0}, b: {kind: 'body', id: 'ball', part: 0},
//  sensor: false, point: [0, 1, 0], normal: [0, 1, 0], impulse: 0.208}
```

## Asking for events

`contactEvents: true` in the spec of `addRigidBody` makes every collider of
that body report. One reporting side is enough: a reporting body reports its
contacts with terrain tiles (`addTerrainTile`), the creation-time floor,
actors, and bodies that do not report. A world where no body reports creates
no event queue and steps exactly as before.

`contactEvents` is `true` or absent; any other value is refused.

## The events

`drainContactEvents()` returns `{events, dropped}` and empties the list.

| Field | Meaning |
|---|---|
| `tick` | `tickCount` after the step that produced the event. |
| `kind` | `'begin'`: the two colliders started touching. `'end'`: they stopped, or one of them was removed. |
| `a`, `b` | The two colliders, `a` being the one created first. |
| `sensor` | `true` when one of the two is a sensor: an entry or an exit, without contact data. |
| `point` | For a solid `begin`: the deepest contact point, world metres. Otherwise `null`. |
| `normal` | For a solid `begin`: unit world normal from `a` towards `b`. Otherwise `null`. |
| `impulse` | For a solid `begin`: magnitude of the contact force the solver applied during that step, times the step, in N·s. `0` when the pair was detected before the solver acted on it. Otherwise `null`. |

A collider is named by the host ID it was created under:

| `kind` | Collider |
|---|---|
| `{kind: 'body', id, part}` | Body added by `addRigidBody`; `part` is 0 for a primitive and the part index of a compound. |
| `{kind: 'actor', id}` | Actor capsule (`addActor`, `attachPetAtFeet`). |
| `{kind: 'terrain', id}` | Terrain tile. Removing a tile ends its contacts. |
| `{kind: 'floor'}` | The floor or terrain mesh given at creation. |
| `{kind: 'other'}` | A collider without a kept ID (`addObstacle`). |

Events are for the beginning and the end of a touch, not for each step of a
lasting contact: a body at rest produces none. `impulse` is therefore the
impact of the first step, not a running force.

### Sensors

A fixed sensor body (`sensor: true`) with `contactEvents: true` reports the
entries and exits of dynamic bodies, kinematic bodies and actors as `begin`
and `end` events with `sensor: true`. A solid reporting body that enters a
sensor that does not report produces the same events.

## Order

Events come oldest step first. Within a step they are sorted by the creation
order of the first collider, then of the second, with ends before begins for
the same pair. The order does not depend on the order in which the backend
found the pairs, and two worlds built the same way give the same list
(`web/test/contact-events.test.mjs`).

## Bound

At most `CONTACT_EVENT_LIMIT` (1024) events are kept between two drains. The
others are not kept and `dropped` says how many: after an overflow the host
no longer knows which pairs touch and must not pretend it does. Draining
after every step makes the bound a bound per step.

## Checkpoints

`contactEvents` is part of the saved state: a restored world reports the
same pairs. Pending events are not saved, so `checkpoint()` throws
`Drain contact events before taking a physics checkpoint` while some are
pending or dropped. Drain after each `step()`, then checkpoint. A world
restored from such a checkpoint gives, at its next step, the same events as
the world that went on (tested with a terrain tile in the scene).

## Limits

- The impulse comes from the backend's contact force of the step. Per-point
  impulses are not exposed: the backend keeps them only for convex pairs,
  not against triangle meshes and height fields, and one figure that holds
  on every ground was preferred.
- A fast body meets a surface through a predictive contact
  ([speed limit](physics-velocity-limit.md)): its `begin` comes in the step
  that brings it to the surface, with the impulse that stopped it. What that
  page lists as not swept (a fast kinematic body, a fast rotation) may still
  pass without a contact, and then without an event.

## Cost

`node scripts/physics-contact-measure.mjs` in `web/`, spheres of radius
0.2 m, Node on one development machine; compare the columns.

| scene | events off | events on |
|---|---|---|
| 1000 bodies, no contact, median step | 0.162 ms | 0.157 ms |
| 100 lasting contacts, median step | 0.048 ms | 0.049 ms |
| 1000 lasting contacts, median step | 0.157 ms | 0.157 ms |
| step where 100 contacts begin | 0.27 ms | 0.65 ms |
| step where 1000 contacts begin | 3.27 ms | 7.19 ms |

Lasting contacts cost nothing measurable (bodies at rest also fall asleep).
The cost is in the step where contacts begin: about 4 µs per event for its
point, normal and impulse.
