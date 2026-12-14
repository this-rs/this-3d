# Cinematics

`this.cinematic/1` is an authored, deterministic sequence of camera shots and
scene actions: an opening, a zone reveal, a pickup, a victory. It is plain
JSON. There is no function, no script and no field that loads anything.

The engine validates a document, samples it at a time the host supplies, and
reports named events. It does **not** play sound, draw text, decode video,
read a clock, run physics or decide when a cinematic starts. Those belong to
the host. Use `@this-rs/3d/cinematic` (headless, no Three.js) and, to drive a
scene built by `buildSceneV2`, `@this-rs/3d/cinematic/three`.

The same package entry also exports `createCinematic`, a separate [camera-only
contract](cinematic.md) using integer authored ticks and `{version: 1, shots}`.
The track sequencer described here uses seconds and `{format, tracks}`.
The documents are not interchangeable. The renderer-neutral
`this-3d-cinematic` Rust crate supports both formats. The public validator
names in `this-3d-optics` remain available for existing consumers.

For tracks, `CinematicSequence::from_json(document, scene)` admits the authored
JSON, and `.sample(seconds)` emits the same JSON shape as `sampleCinematic`.
`.events_between(from, to, inclusive_start)` enumerates events without
dispatching them. CI compares the actual example and shared fixtures, including
cuts, symbolic targets, position curves, clips, and exact event boundaries.
Rust does not yet include the stateful JavaScript player, event callbacks, the
Three binding, or a Leptos rendering adapter. The caller owns playback and
resolves symbolic target positions against its world.


```js
import {createCinematicPlayer, validateCinematic} from '@this-rs/3d/cinematic';
import {createCinematicBinding} from '@this-rs/3d/cinematic/three';

const doc = validateCinematic(json, {scene});          // throws: "tracks[2].keys[1].position: expected …"
const binding = createCinematicBinding(doc, view);      // view = buildSceneV2(scene) or mountSceneV2(…)
const player = createCinematicPlayer(doc, {
  onEvent: (event, {skipped}) => host.handle(event.name, event.data, skipped),
  onEnd: ({reason}) => { player.restore(); host.resumeGame(reason); },
  capture: binding.capture, restore: binding.restore,
});
player.play();
// In the host's fixed step, tick counted from play():
binding.apply(player.advanceTo(tick * MOTION_STEP));
```

## A complete document

Times are seconds from the start. Distances are metres, angles are degrees,
colours are `[r, g, b]` in 0..1, as in SceneV2 arrays. Every `node` is the
`id` of a SceneV2 node.

```json
{
  "format": "this.cinematic/1",
  "title": "Opening",
  "duration": 9,
  "skippable": true,
  "tracks": [
    {"type": "camera", "path": "catmullRom", "keys": [
      {"at": 0, "position": [9, 6, 12], "target": [0, 1.5, 0], "fov": 50},
      {"at": 2, "position": [3, 4, 10], "target": [0, 1.5, 0], "fov": 46, "ease": "easeInOut"},
      {"at": 4, "position": [-3, 2, 6], "target": [0, 1.6, 0], "fov": 40, "ease": "easeOut"},
      {"at": 4, "cut": true, "follow": {"node": "walker", "offset": [1.4, 1.5, 3.8]},
        "lookAt": {"node": "lintel", "offset": [0, -2, 0]}, "fov": 55},
      {"at": 9, "follow": {"node": "walker", "offset": [0.6, 1.1, 3]},
        "lookAt": {"node": "lintel", "offset": [0, -2, 0]}, "fov": 55, "ease": "easeInOut"}
    ]},
    {"type": "node", "node": "walker", "keys": [
      {"at": 4, "position": [0, 0.9, 7]},
      {"at": 9, "position": [0, 0.9, 1.2], "ease": "easeInOut"}
    ]},
    {"type": "node", "node": "gate", "keys": [
      {"at": 5, "position": [0, 1.5, 0], "visible": true},
      {"at": 7, "position": [0, -1.6, 0], "ease": "easeInOut"},
      {"at": 7.2, "visible": false}
    ]},
    {"type": "light", "light": 2, "keys": [
      {"at": 4.5, "intensity": 0},
      {"at": 6, "intensity": 5, "ease": "easeOut"}
    ]},
    {"type": "clip", "node": "walker", "keys": [
      {"at": 4, "clip": "Walk", "loop": true},
      {"at": 9, "stop": true}
    ]},
    {"type": "events", "events": [
      {"at": 0, "name": "music.start", "data": {"track": "opening"}},
      {"at": 0.5, "name": "subtitle.show", "data": {"text": "The gate has been closed for a hundred years."}},
      {"at": 3.6, "name": "subtitle.hide"},
      {"at": 5, "name": "sfx.gate-open"},
      {"at": 9, "name": "gameplay.resume"}
    ]},
    {"type": "fade", "keys": [{"at": 0, "value": 1}, {"at": 1.2, "value": 0, "ease": "easeOut"}]},
    {"type": "letterbox", "keys": [{"at": 0, "value": 0.12}, {"at": 8, "value": 0.12}, {"at": 9, "value": 0, "ease": "easeIn"}]}
  ]
}
```

Reading it: shot 0 is a travelling shot that curves through three points
(0–4 s). The fourth key shares the time 4 and has `cut: true`: the picture
jumps to a second shot that rides behind the walker and looks under the
lintel. The walker crosses, the gate sinks then hides, the lamp comes on, five
events tell the host what to play and when to give control back. The picture
fades in from black and keeps cinema bars until the last second.

`web/examples/cinematic-sequencer/` holds this cinematic (without the clip track, since
its walker is a primitive), its scene and a browser preview;
`node web/examples/cinematic.mjs` runs it headless.

## Top level

| Field | Required | Value |
| --- | --- | --- |
| `format` | yes | exactly `"this.cinematic/1"` |
| `duration` | yes | seconds, greater than 0, at most 600 |
| `tracks` | yes | 1 to 32 tracks |
| `title` | no | at most 120 characters |
| `skippable` | no | `true` lets `player.skip()` end it early; default `false` |

Any other field is refused, at every level. A refusal names the allowed ones.

## Rules shared by all keyed tracks

- `keys` holds 1 to 256 keys. Each key has `at`, a time from 0 to `duration`.
  Times must increase strictly (camera cuts and events are the two exceptions
  below). All tracks together hold at most 2048 keys and events.
- `ease` on a key shapes the move that **arrives** at that key from the
  previous one: `linear` (default), `easeIn`, `easeOut`, `easeInOut` (cubic),
  or `step` (hold the previous value, then jump on this key's time).
- Before its first key a track holds its first value; after its last key it
  holds its last value. To start a move later, add a key that repeats the
  starting value at the time the move begins.
- On a key's exact time the sampled value is exactly the key's value.
- At most one `camera`, one `fade` and one `letterbox` track; one `node`
  track per node, one `light` track per light, one `clip` track per node.

## Tracks

### `camera`

`{"type": "camera", "path"?: "linear" | "catmullRom", "keys": [...]}`

Each key is a complete camera pose:

| Field | Value |
| --- | --- |
| `position` **or** `follow` | exactly one. `position`: `[x, y, z]` in -1000..1000. `follow`: `{"node": id, "offset"?: [x, y, z]}`: the node's world position plus a world-space offset (it does not turn with the node) |
| `target` **or** `lookAt` | exactly one. `target`: the point looked at. `lookAt`: `{"node": id, "offset"?: [x, y, z]}` |
| `fov` | vertical degrees, 1..120. Set it on every key of the track or on none (none leaves the camera's own) |
| `ease` | as above |
| `cut` | `true` starts a new shot on this key: no move from the previous key |

- **Cut.** A key with `cut: true` may share the time of the previous key. The
  previous key is then the last frame of the old shot and the cut key the
  first frame of the new one. A cut key with a later time holds the previous
  pose until it. Only one key may share a time.
- **Blending.** Between two keys without a cut, both must use the same
  source: two `position`, or two `follow` on the same node (the offset
  blends); likewise `target`/`lookAt`. To change source or node, put
  `cut: true` (or `ease: "step"`) on the key that changes.
- **Path.** `catmullRom` curves `position` through every key of a shot; it
  never looks across a cut. `linear` (default) goes straight. Targets, offsets
  and fov are always linear, shaped by `ease`.
- `position` and `target` of one key must differ.

### `node`

`{"type": "node", "node": id, "path"?: "linear" | "catmullRom", "keys": [...]}`

A key carries `at`, optional `ease`, and at least one of:

| Field | Value |
| --- | --- |
| `position` | `[x, y, z]` in -1000..1000, parent-local like the SceneV2 node |
| `rotation` | Euler XYZ degrees `[x, y, z]`, each in -3600..3600, blended per component (720 is two turns) |
| `scale` | a number or `[x, y, z]`, 0.0001..100 |
| `visible` | `true` or `false`; changes on the key's time, never blends |

Channels are independent: a key may set only some of them, and each channel
moves between the keys that carry it. A channel no key sets is never written.

### `light`

`{"type": "light", "light": index, "keys": [...]}` where `index` (0..15) is
the position in the SceneV2 `lights` array. A scene without `lights` has the
builder's default pair: 0 ambient, 1 directional. Keys carry at least one of
`intensity` (0..100) and `color` (`[r, g, b]`, 0..1; hex strings are not
accepted here).

### `clip`

`{"type": "clip", "node": assetNodeId, "keys": [...]}` starts and stops
animation clips of an asset node. A key is either
`{"at", "clip": name, "speed"?: 0 < s <= 16, "loop"?: boolean}` (start this
clip, replacing the current one) or `{"at", "stop": true}`. With a scene, the
node must be an `asset` node. Clip names are checked only when the host passes
`clips: {nodeId: [names]}` to the validator. There is no crossfade.

### `events`

`{"type": "events", "events": [{"at", "name", "data"?}]}`. Several events
tracks are allowed, and events may share a time (times must not decrease).
`name` uses lowercase letters, digits, `-` and `.` (`subtitle.show`), at most
64 characters. `data` is optional plain JSON: at most 64 values, 4 levels,
strings of at most 256 characters. The engine never interprets it.

### `fade` and `letterbox`

`{"type": "fade", "color"?: [r, g, b], "keys": [{"at", "value", "ease"?}]}`:
`value` 0 is a clear picture, 1 is fully covered by `color` (default black).

`{"type": "letterbox", "keys": [{"at", "value", "ease"?}]}`: `value` is the
fraction of the viewport height covered by **each** bar, 0..0.5. For a target
aspect `A` on a viewport of aspect `V`, use `max(0, (1 - V / A) / 2)`; 0.12 is
close to 2.39:1 on a 16:9 screen.

Both are numbers the host draws. The engine draws nothing.

## Validation

- `checkCinematic(doc, {scene?, clips?})` returns `{ok, errors}` with every
  finding (at most 32), each `{path, message}`:
  `tracks[0].keys[3]: position source differs from the previous key; add cut: true to switch between position and follow or between nodes`.
- `validateCinematic(doc, options)` throws a `TypeError` whose message is the
  first finding and whose `errors` holds them all. On success it returns a
  detached, frozen copy with every default written out; that copy is itself a
  valid document.
- With `scene` (a SceneV2 document, assumed already admitted by
  `validateSceneV2`), every targeted node must exist, clip tracks must target
  asset nodes and light indices must be in range.
- Native hosts: `this_3d_optics::check_cinematic(json, scene_json)` and
  `validate_cinematic` give the same paths and messages without JS (documents
  up to 512 KiB). This is the validator only. Both sides run
  `web/test/support/cinematic-cases.json`.

## Time contract

- Sampling is a pure function: `sampleCinematic(doc, t)` depends on the
  document and `t` only. Same `t`, same bits; any order, backward included.
  Only `+ - * /` are used, no transcendental function.
- `t` is clamped to `0..duration`. It never comes from a wall clock inside the
  engine. A fixed-step host passes `tick * MOTION_STEP` (see
  [fixed-step host](fixed-step-host.md)); render time may be the interpolated
  time between two steps, since any `t` is valid.
- Prefer `player.advanceTo(tick * step)` to `player.advance(step)`. Both are
  deterministic, but 120 additions of 1/60 give 1.9999999999999978, not 2.
- `eventsBetween(doc, t0, t1)` returns the events with `t0 < at <= t1`, by
  time, then track order, then list order. `{inclusiveStart: true}` adds the
  events exactly at `t0`.

## What a sample contains

```js
{
  time,                       // clamped t
  camera: null | {position, follow, target, lookAt, fov, shot},
  nodes: [{node, position?, rotation?, scale?, visible?}],   // track order, only channels with keys
  lights: [{light, intensity?, color?}],
  clips: [{node, name, at, time, speed, loop}],              // clips playing at t
  fade: {value, color},       // {value: 0, color: [0, 0, 0]} without a fade track
  letterbox,                  // 0 without a letterbox track
}
```

- `camera` has either `position` or `follow` (the other is `null`), and either
  `target` or `lookAt`. `resolveCinematicCamera(sample.camera, id => [x, y, z])`
  turns them into points with the host's world positions.
- `camera.shot` counts the cuts at or before `t`. When it changes between two
  frames, do not blend across them (camera smoothing, temporal accumulation).
- `clips[].time` is `(t - at) * speed`, not wrapped: the host applies the
  clip's own duration (loop or clamp).
- `scale` is always `[x, y, z]`.

## The player

`createCinematicPlayer(doc, hooks, {scene?, clips?})` validates once and keeps
a time and a state: `idle`, `playing`, `paused`, `ended`.

| Call | Effect |
| --- | --- |
| `play()` | starts or resumes; after `ended`, starts again from 0 |
| `advanceTo(time)` / `advance(dt)` | moves forward while playing, delivers the events passed, returns the sample |
| `pause()` | holds the time |
| `seek(time)` | moves anywhere, emits nothing; the events on the new time fire on the next advance |
| `skip()` | only if `skippable` and a run is in progress: jumps to the end and delivers the remaining events with `skipped: true` |
| `stop()` | ends the run and rewinds to 0 |
| `restore()` | calls `hooks.restore` with what `hooks.capture` returned at the start of the run, once |

- `onEvent(event, {skipped})` receives each event once per pass, in order,
  whatever the step size. Events at time 0 fire on the first advance. A
  backward seek starts a new pass over what follows.
- On `skipped: true`, apply what changes the game (`gameplay.resume`, an
  unlocked door) and ignore what was only presentation (subtitles, sounds).
- `onEnd({reason, time})` fires once per run: `completed`, `skipped` or
  `stopped`.
- Hooks may call the player. A `stop`, `seek` or `skip` from `onEvent` cancels
  the remaining events of that step.

## Returning control to the game

A cinematic overwrites the camera, the channels its node and light tracks key,
and the clips it starts. Nothing else. `cinematicTargets(doc)` lists them.

- With Three: `binding.capture()` returns plain data with the exact values of
  those targets and `binding.restore(state)` writes them back and stops the
  clips the binding started. Delete `state.nodes` (or `lights`, `camera`)
  first to keep that part as the cinematic left it, e.g. a gate that stays
  open while the camera returns to the player.
- Headless: `captureCinematicState(doc, {camera, node, light})` reads the same
  targets through the host's readers and `restoreCinematicState(state,
  {camera, node, light, clip})` hands them back to its writers.
- The player calls `capture` when a run starts and keeps the result across
  replays until `restore()`. It never restores by itself: the host decides in
  `onEnd`.

The engine does not pause gameplay, input or physics. A node moved by a node
track and by a rigid body at once has two writers; freeze or hide the game's
side while the cinematic plays.

## The Three binding

`createCinematicBinding(doc, built, {camera?, target?, lights?, animators?, ticksPerSecond?})`
resolves every targeted node and light of the `buildSceneV2` result up front
and throws if one is missing. `apply(sample)` writes nodes, lights and clips,
then the camera: `follow` and `lookAt` read world positions after the node
tracks of the same sample. It does not render and holds no time.

Clip tracks need one animator per asset node, from `createAssetAnimator`:

```js
const animators = new Map([['walker', createAssetAnimator(view.assets.get('walker').root,
  view.assets.get('walker').clips, {approvedNames: ['Walk']})]]);
const binding = createCinematicBinding(doc, view, {animators});
```

The binding plays each clip at local tick `round((t - at) * ticksPerSecond)`
(default 60, the animator's default), so scrubbing back shows the same pose.
A clip node without an animator is left to the host.

## Not included

Sound, music, subtitles and any text; video; crossfades between clips; camera
roll, depth of field, shake and post effects; quaternion keys; material or
texture keys; spawning or removing nodes; triggers (the game decides when to
play); nested or branching cinematics; a graphical editor; sampling in Rust.
