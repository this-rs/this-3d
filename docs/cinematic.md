# Camera cinematics

`@this-rs/3d/cinematic` compiles a bounded, versioned JSON sequence of
perspective camera shots. It runs without a browser, Three.js, a world or
a clock. The host chooses how to start, pause, skip or advance a sequence
and how to return control to the player. A replay, a scrub and a fresh
process sampling the same document and tick use the same camera calculation;
no previous samples or simulation ticks are required.

```js
import {createCinematic} from '@this-rs/3d/cinematic';
const sequence = createCinematic({
  version: 1, duration: 120,
  shots: [
    {id: 'wide', end: 72, fadeOut: 6, keys: [
      {at: 0, position: [5,3,7], target: [0,1,0], fov: 50, ease: 'smooth'},
      {at: 72, position: [2,3,6], target: [0,1,0], fov: 42},
    ]},
    {id: 'close', end: 120, fadeIn: 6, keys: [
      {at: 0, position: [-2,1.8,4], target: [0,1,0], fov: 35},
    ]},
  ],
});
const {position, rotation, fov, blackout} = sequence.sample(72);
// For a Three.js PerspectiveCamera without a transformed parent:
camera.position.fromArray(position);
camera.quaternion.fromArray(rotation);
camera.fov = fov;
camera.updateProjectionMatrix();
// The host may apply blackout [0,1] to an overlay independently of rendering.
```

- Shot ranges are contiguous. Each `end` is an absolute integer tick; a cut belongs
  to the incoming shot. Sampling at `duration` returns the last shot's final frame.
- Keys use local integer ticks and begin at zero. After the last key the
  camera holds. Sampling accepts fractional ticks for rendering between world ticks.
- Keys look at their target with an optional up vector. Between keys, position and
  vertical FOV interpolate linearly or with smoothstep; orientation uses shortest-arc
  quaternion interpolation. This does not track a moving target or interpolate target
  positions, and does not guarantee velocity continuity across linear keys.
- Fades are to/from black, not image cross-dissolves. A fade-out followed by a fade-in
  hides a cut. No path, URL, script, entity mutation or wall-clock callback is part of
  the document. Bounds: at most 128 shots, 128 keys per shot and 2,048 total.
- Use an exclusive presentation camera during playback; disable orbit/auto-fit for
  that camera. Physics, controls, scene state and checkpoints are separate.
  The timeline does not yet include skeletal tracks, dialogue/audio, sequenced
  effects, authored scene edits, a Rust implementation, or an editor.

From `web/`, serve the directory and open `/examples/cinematic/` to play,
pause, scrub or replay a two-shot WebGL sequence. The example uses its own
presentation clock at 60 ticks per second; a game can sample using its own clock instead.
