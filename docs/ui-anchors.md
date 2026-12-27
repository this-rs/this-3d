# UI anchors and focus

`@this-rs/3d/ui-anchors` is an optional presentation port with no DOM,
renderer or world access. It answers two questions a host UI has: where on
screen is this world point, and which target has focus. `@this-rs/3d/ui-mirror`
turns the answer into the elements that a screen reader reads; the host owns
their styling.

```js
import {createFocusRing, projectAnchors} from '@this-rs/3d/ui-anchors';

const projected = projectAnchors(
  [{id: 'door', position: world.pose('door').position, label: 'Open the door', role: 'button'}],
  {viewProjection, rect});               // projection × view, column-major; drawing area in client CSS pixels
const ring = createFocusRing();
ring.update(projected);                  // focus on an anchor that left the view is dropped
ring.apply(inputSample);                 // 'ui.next', 'ui.left', 'ui.activate', … from input-actions
ring.pointer({x: event.clientX, y: event.clientY});   // tap or click
ring.describe();                         // roles, names and order, for the mirror below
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
- **By name.** `ring.choose(id, {activate})` focuses a target that something
  else than a key or a finger has picked, such as a screen reader, with cause
  `direct`; `activate: false` only focuses it.
- **A box** says whether it is ticked: `checked` on an anchor of role
  `checkbox`, and on no other. The port never ticks it: the host does, when
  it has seen the activation.
- **Loss.** When the focused anchor leaves the view or is disabled, focus is
  dropped with cause `unavailable`; it is never moved to a neighbour. While
  the window has lost focus (`sample.focused === false`) nothing is applied.
- Every call returns the events it caused, in order; `snapshot()` and
  `restore()` carry the focused identifier.

## The mirror

```js
import {createAnchorMirror} from '@this-rs/3d/ui-mirror';

const mirror = createAnchorMirror(document.getElementById('stage'), {
  label: 'The board',
  onChoose(id, event, cause) { cause === 'pointer' ? ring.pointer({x: event.clientX, y: event.clientY}) : ring.choose(id); },
  onFocus(id) { ring.choose(id, {activate: false}); },
});
mirror.update(ring.describe());          // after every change of the ring
```

It makes a `<button>`, `<a>` or `<input type="checkbox">` for each target, a
live region for each `status` and a `<span>` for each `label`, over the stage
at the place of the anchor. Style them, or leave them transparent over the
canvas; do not hide them.

What a reader needs of it is not what one would write first. Each of these
was found with one running, and is held by a controlled defect:

- **An element lasts as long as its anchor.** Remade at each change, as a
  first version did, a status is never announced and the target in focus is
  read again from the start.
- **The stage is an `application` and the targets are in a `toolbar`.** Alone,
  the first leaves Orca reading a page: it keeps the arrows and the letters to
  itself and the game never sees them.
- **Tab stops once.** The way in is the target in focus, else the first; from
  there Tab is the ring's. With `wrap: false` it leaves at the last target.
- **Selection by identity and selection by point are different.** The mirror
  passes `cause` as a third argument to `onChoose`. A `PointerEvent` with
  nonempty `pointerType` uses coordinates; an empty type selects the named
  target directly (also the conservative policy for an unidentified device),
  even when the event has coordinates and positive
  `detail` (observed for a real Gecko accessibility action). Legacy
  `MouseEvent` clicks without `pointerType` use positive `detail` as a
  fallback. This describes the event, not necessarily its human origin:
  a reader may synthesize a mouse event after bringing the target into
  focus, as in Blink. The direct focus already reported by the mirror is
  kept, and a single activation follows. Do not infer the origin from
  `detail` alone. Existing two-argument callbacks remain callable without
  changes; use the optional third argument when the host needs this distinction.
- **Focus that is lost goes to the stage**, which says its name, not to the
  top of the page.

## Verified

`cd web && node --test test/ui-anchors.test.mjs` (7 tests):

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
a real Chrome: the mirror gives each role and name in the browser's own
accessibility tree, with the disabled button exposed as disabled and the box
as ticked or not; every target is on screen where announced, at least 24 CSS
pixels a side, and topmost at its centre; real key presses and real touches
produce the history the headless ring produces, DOM focus ends where the ring
says, and an element is the same one from beginning to end.

### With a screen reader

`node scripts/screen-reader.mjs` goes through the same eleven targets with
Orca 46.1 in three browser engines, with real keys on a real display. What is
checked is what the reader says, and that the history of the ring is the one
it has without a reader: no key kept, none taken twice.

| Asked | Chrome 158 (Blink) | Firefox 162 (Gecko) | WebKitGTK 2.52.6 |
| --- | --- | --- | --- |
| Tab into the board, arrows, Tab on to the box | name and role of each target | same | same |
| place in the order, "2 of 11" | said | said | **not said** |
| Return on the box, ticked by the host | "checked" | "checked" | "checked" |
| a status changes | "Score: 41", once | same | **not said** |
| a letter that the game uses | reaches the game | same | **kept by the reader** until Orca+Z |
| Tab at the last target, Shift+Tab back | leaves, comes back to it | same | same |
| the target in focus goes away | "The board", the stage | same | same |
| the reader's own default action | focuses and activates | same | same |

The three gaps of WebKitGTK are in the script as they are here: the day one of
them is closed, it fails and says which.

## Limits

- One reader, Orca, on Linux. NVDA, JAWS, VoiceOver and TalkBack were not run,
  and no blind person tried it. Safari is not WebKitGTK.
- No occlusion, no text layout, no scrolling, no hover, no drag.
- Directional navigation is a nearest-target rule, not a platform's own.
- A description that is not mirrored helps nobody.
