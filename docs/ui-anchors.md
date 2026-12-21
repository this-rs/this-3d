# UI anchors and focus

`@this-rs/3d/ui-anchors` is an optional presentation port with no DOM,
renderer or world access. It answers two questions a host UI has: where on
screen is this world point, and which target has focus. The host owns the
elements, the styling and the screen reader; it mirrors what this port says.

```js
import {createFocusRing, projectAnchors} from '@this-rs/3d/ui-anchors';

const projected = projectAnchors(
  [{id: 'door', position: world.pose('door').position, label: 'Open the door', role: 'button'}],
  {viewProjection, rect});               // projection × view, column-major; drawing area in client CSS pixels
const ring = createFocusRing();
ring.update(projected);                  // focus on an anchor that left the view is dropped
ring.apply(inputSample);                 // 'ui.next', 'ui.left', 'ui.activate', … from input-actions
ring.pointer({x: event.clientX, y: event.clientY});   // tap or click
ring.describe();                         // roles, names and order to mirror into the accessible UI
```

## Rules

- **Anchors.** At most 256. Every anchor needs a `label` of 1 to 120
  characters; one without a name is refused. Roles: `button`, `link` and
  `checkbox` can be focused and activated, `status` and `label` are announced
  only. A target is 44 × 44 CSS pixels unless stated, and never less than
  24 × 24; a smaller one is refused.
- **Projection.** `state` is `visible`, `behind` (the camera) or `outside`
  (the frustum); only a visible anchor has a position and can be focused.
  Occlusion is not looked at.
- **Focus order** is `order`, then identifier. `next` and `previous` wrap
  unless `wrap: false`. Directions go to the nearest target strictly in that
  direction, an offset across the axis counting double; at an edge nothing
  moves. With nothing focused, any move focuses the first target.
- **Activation** needs a focused target. A tap focuses and activates the
  target under it, the nearest to the camera when several overlap.
- **Loss.** When the focused anchor leaves the view or is disabled, focus is
  dropped with cause `unavailable`; it is never moved to a neighbour. While
  the window has lost focus (`sample.focused === false`) nothing is applied.
- Every call returns the events it caused, in order; `snapshot()` and
  `restore()` carry the focused identifier.

## Verified

`cd web && node --test test/ui-anchors.test.mjs` (6 tests):

- positions equal those of the Three adapter's own `projectScenePoint` for
  120 random points under a perspective and an orthographic camera, on screen
  or not;
- one script played on keyboard, gamepad and touch through
  `createInputActionSampler` gives the same action samples, the same focus
  history and the same activations, equal to a history worked out by hand on
  a 3 × 3 grid;
- taps: focus and activation of the target under the finger, one pixel past a
  target does nothing, overlapping targets resolve to the nearest;
- loss: behind the camera, disabled, window blurred while a key is held;
- description: role, name and place of every focusable anchor; unnamed,
  undersized, duplicate and malformed anchors refused;
- anchors following two actors of a real world for 80 ticks, with focus and
  activation running: receipts, journal and checkpoint equal those of a world
  with no UI.

`CHROME_PATH=… node scripts/ui-anchors-browser.cjs` runs the same anchors in
a real Chrome: the description mirrored into `<button>`, `<a>` and
`<input type="checkbox">` gives each role and name in the browser's own
accessibility tree, with the disabled button exposed as disabled; every
target is on screen where announced, at least 24 CSS pixels a side, and
topmost at its centre; real key presses and real touches produce the history
the headless ring produces, and DOM focus ends where the ring says.

## Limits

- The browser check is Chrome only, and reads the accessibility tree; no
  screen reader was run and no person tested it.
- No occlusion, no text layout, no scrolling, no hover, no drag.
- Directional navigation is a nearest-target rule, not a platform's own.
- The port does not create elements: an unmirrored description helps nobody.
