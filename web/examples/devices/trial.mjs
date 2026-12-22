// A real device against an injected trace. A person plays what they like, in
// the order they like. What the device did is written down as the browser
// told it, before the engine has a say: where a finger came down, which
// buttons of a pad were pressed, which key. Read again here, by a reading of
// its own, and injected as a trace, it must give what the device gave: which
// actions, in which order, and where the focus went.
import {axesToMove, createInputActionSampler} from '@this-rs/3d/input-actions';
import {createFocusRing, projectAnchors} from '@this-rs/3d/ui-anchors';

export const CONTROLS = {
  touch: {left: 'Left', right: 'Right', up: 'Up', down: 'Down', activate: 'Select'},
  gamepad: {left: 'DpadLeft', right: 'DpadRight', up: 'DpadUp', down: 'DpadDown', activate: 'South'},
  keyboard: {left: 'ArrowLeft', right: 'ArrowRight', up: 'ArrowUp', down: 'ArrowDown', activate: 'Enter'},
};
export const KINDS = Object.keys(CONTROLS), COMMANDS = Object.keys(CONTROLS.touch);
// A trace to play when nobody does: one control at a time, then two together, the first held while the second is struck.
export const STEPS = [['right'], ['right'], ['down'], ['activate'], ['left'], ['up'], ['activate'], ['down', 'activate']];
const bindings = [...KINDS.flatMap(kind => Object.entries(CONTROLS[kind]).map(([command, control]) => ({kind, control, action: 'ui.' + command}))),
  {kind: 'gamepad', control: 'LeftX', axis: 'move.x'}, {kind: 'gamepad', control: 'LeftY', axis: 'move.z'}];
// Nine places in front of a camera at six metres: the projection of a 50° view, written out.
const f = 1 / Math.tan(25 * Math.PI / 180), viewProjection = [f, 0, 0, 0, 0, f, 0, 0, 0, 0, -1.002002, -1, 0, 0, 5.811812, 6];
export const PLACES = [0, 1, 2].flatMap(row => [0, 1, 2].map(column => ({id: `g${row}${column}`, position: [column - 1, 1 - row, 0], label: `Cell ${row + 1}, ${column + 1}`, role: 'button'})));

/** Takes normalized events, a frame at a time. `left` says what has not been tried yet; a gamepad has a stick to try too. */
export function createTrial(kind) {
  if (!KINDS.includes(kind)) throw new TypeError('Unknown device: ' + kind);
  const sampler = createInputActionSampler(bindings, {pulses: true, deadzone: .2}), ring = createFocusRing();
  const rect = {left: 0, top: 0, width: 600, height: 600}, history = [], focus = [], held = new Set(), tried = new Set();
  let tick = 0, pending = [], farthest = 0, pushed = false, rest = true;
  ring.update(projectAnchors(PLACES, {viewProjection, rect}));
  return {
    kind,
    /** One control of the device changed: down or not, or how far for a stick. */
    change(control, value, device = 'one') {
      pending.push({kind, device, control, epoch: sampler.epoch, ...(typeof value === 'boolean' ? {type: 'digital', down: value} : {type: 'analog', value})});
    },
    /** One frame of the page, however long. */
    frame() {
      const sample = sampler.sample(++tick, pending.splice(0));
      // One let go and another pressed within a frame come out together, the pressed one first: that is not two at once.
      for (const action of sample.pressed) { history.push('+' + action.slice(3)); held.add(action.slice(3)); }
      for (const action of sample.released) { history.push('-' + action.slice(3)); held.delete(action.slice(3)); tried.add(action.slice(3)); }
      if (held.size > 1) tried.add('together');
      focus.push(...ring.apply(sample).map(event => event.type === 'focus' ? event.to : '!' + event.id));
      const [x] = axesToMove(sample.axes, 'move.x', 'move.z');
      farthest = Math.max(farthest, x); rest = x === 0; pushed ||= x > .95;
      if (pushed && rest) tried.add('stick');
      return sample;
    },
    get frames() { return tick; },
    get focused() { return ring.focused; },
    state() {
      const left = [...COMMANDS, 'together', ...(kind === 'gamepad' ? ['stick'] : [])].filter(task => !tried.has(task));
      return {kind, left, done: !left.length && !held.size && rest, history: [...history], focus: [...focus], ...(kind === 'gamepad' ? {farthest} : {})};
    },
  };
}
/** Plays a trace: changes `[frame, control, value]`, each given to the frame it belongs to. */
export function inject(kind, trace = steps(kind)) {
  const trial = createTrial(kind), last = trace.at(-1)?.[0] ?? -1;
  for (let frame = 0, k = 0; frame <= last; frame++) { for (; trace[k]?.[0] === frame; k++) trial.change(trace[k][1], trace[k][2]); trial.frame(); }
  return trial.state();
}
/** The steps above as a trace: each control struck on one frame and let go on another, the stick in five. */
export function steps(kind) {
  const trace = [], put = (control, value) => trace.push([trace.length, control, value]);
  for (const step of STEPS) { for (const command of step) put(CONTROLS[kind][command], true); for (const command of [...step].reverse()) put(CONTROLS[kind][command], false); }
  if (kind === 'gamepad') for (const value of [.1, .6, 1, .4, .05]) put('LeftX', value);
  return trace;
}

// What was written down, read apart from the page that wrote it. A finger is on the zone of the cross that its point is in,
// between its rounded corners; a button of the standard layout has the place the standard gives it; a key has its own name.
const CROSS = {'1,0': 'up', '0,1': 'left', '1,1': 'activate', '2,1': 'right', '1,2': 'down'};
const STANDARD = {0: 'activate', 12: 'up', 13: 'down', 14: 'left', 15: 'right'};
function under({cell, gap, radius}, x, y) {
  const along = value => { const k = Math.floor(value / (cell + gap)), rest = value - k * (cell + gap); return {k, rest, corner: Math.max(radius - rest, rest - (cell - radius), 0)}; };
  const [a, b] = [along(x), along(y)];
  return a.rest < cell && b.rest < cell && Math.hypot(a.corner, b.corner) <= radius ? CROSS[a.k + ',' + b.k] : undefined;
}
/**
 * The trace of a record. Touches: `[frame, finger, x, y]` when one comes down, in pixels from the corner of the cross, and
 * `[frame, finger]` when it leaves. A pad: `[frame, pressed buttons, x, y]`. Keys: `[frame, code, down]`.
 */
export function read(kind, record, cross) {
  const trace = [], fingers = new Map();
  let buttons = [], stick = [0, 0];
  for (const [frame, what, ...more] of record) {
    if (kind === 'keyboard') trace.push([frame, what, more[0]]);
    else if (kind === 'touch') {
      const on = zone => [...fingers.values()].includes(zone), zone = more.length ? under(cross, ...more) : fingers.get(what);
      if (more.length) { if (zone && !on(zone)) trace.push([frame, CONTROLS.touch[zone], true]); if (zone) fingers.set(what, zone); }
      else { fingers.delete(what); if (zone && !on(zone)) trace.push([frame, CONTROLS.touch[zone], false]); }
    } else {
      // As the page goes through a pad: the buttons it knows in one order, then the stick.
      for (const index of [12, 13, 14, 15, 0]) if (what.includes(index) !== buttons.includes(index)) trace.push([frame, CONTROLS.gamepad[STANDARD[index]], what.includes(index)]);
      more.forEach((value, axis) => { if (value !== stick[axis]) trace.push([frame, ['LeftX', 'LeftY'][axis], value]); });
      buttons = what; stick = more;
    }
  }
  return trace;
}
/** Whether what a device gave, as a report tells it, is what its record gives as a trace. */
export function judge({kind, record, cross, history, focus}) {
  const trace = inject(kind, read(kind, record, cross));
  return {same: trace.done && trace.history.join(' ') === history && trace.focus.join(' ') === focus, trace};
}
