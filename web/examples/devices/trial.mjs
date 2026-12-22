// A real device against an injected trace: the same few steps asked of a
// person, and written down as events for the sampler. What must be the same is
// what comes out: which actions, in which order, and where the focus went.
import {axesToMove, createInputActionSampler} from '@this-rs/3d/input-actions';
import {createFocusRing, projectAnchors} from '@this-rs/3d/ui-anchors';

export const CONTROLS = {
  touch: {left: 'Left', right: 'Right', up: 'Up', down: 'Down', activate: 'Select'},
  gamepad: {left: 'DpadLeft', right: 'DpadRight', up: 'DpadUp', down: 'DpadDown', activate: 'South'},
  keyboard: {left: 'ArrowLeft', right: 'ArrowRight', up: 'ArrowUp', down: 'ArrowDown', activate: 'Enter'},
};
export const KINDS = Object.keys(CONTROLS);
// One control at a time, then two together: the first is held while the second is struck.
export const STEPS = [['right'], ['right'], ['down'], ['activate'], ['left'], ['up'], ['activate'], ['down', 'activate']];
const bindings = [...KINDS.flatMap(kind => Object.entries(CONTROLS[kind]).map(([command, control]) => ({kind, control, action: 'ui.' + command}))),
  {kind: 'gamepad', control: 'LeftX', axis: 'move.x'}, {kind: 'gamepad', control: 'LeftY', axis: 'move.z'}];
// Nine places in front of a camera at six metres: the projection of a 50° view, written out.
const f = 1 / Math.tan(25 * Math.PI / 180), viewProjection = [f, 0, 0, 0, 0, f, 0, 0, 0, 0, -1.002002, -1, 0, 0, 5.811812, 6];
export const PLACES = [0, 1, 2].flatMap(row => [0, 1, 2].map(column => ({id: `g${row}${column}`, position: [column - 1, 1 - row, 0], label: `Cell ${row + 1}, ${column + 1}`, role: 'button'})));
/** What a step looks like once it has been played: each edge, as the sampler tells it. */
const edges = step => [...step.map(command => '+' + command), ...[...step].reverse().map(command => '-' + command)];
export const EXPECTED = STEPS.flatMap(edges);

/** Takes normalized events, a frame at a time. `stick`: ends with the left stick pushed to the right and let go. */
export function createTrial(kind, {stick = kind === 'gamepad'} = {}) {
  if (!KINDS.includes(kind)) throw new TypeError('Unknown device: ' + kind);
  const sampler = createInputActionSampler(bindings, {pulses: true, deadzone: .2}), ring = createFocusRing();
  const rect = {left: 0, top: 0, width: 600, height: 600}, history = [], focus = [];
  let tick = 0, pending = [], farthest = 0, rest = true, moved = false;
  ring.update(projectAnchors(PLACES, {viewProjection, rect}));
  const right = () => history.length <= EXPECTED.length && history.every((edge, k) => edge === EXPECTED[k]);
  return {
    kind,
    /** One control of the device changed: `down`, or `value` for a stick. */
    change(control, value, device = 'one') {
      pending.push({kind, device, control, epoch: sampler.epoch, ...(typeof value === 'boolean' ? {type: 'digital', down: value} : {type: 'analog', value})});
    },
    /** One frame of the page, however long. */
    frame() {
      const sample = sampler.sample(++tick, pending.splice(0));
      for (const [mark, actions] of [['+', sample.pressed], ['-', sample.released]]) for (const action of actions) history.push(mark + action.slice(3));
      focus.push(...ring.apply(sample).map(event => event.type === 'focus' ? event.to : '!' + event.id));
      const [x] = axesToMove(sample.axes, 'move.x', 'move.z');
      if (stick && history.length >= EXPECTED.length) { farthest = Math.max(farthest, x); rest = x === 0; moved ||= x > .95; }
      return sample;
    },
    get focused() { return ring.focused; },
    state() {
      let step = 0, seen = 0;
      while (step < STEPS.length && seen + 2 * STEPS[step].length <= history.length) seen += 2 * STEPS[step++].length;
      const buttons = right() && history.length === EXPECTED.length;
      return {kind, right: right(), step, next: right() ? STEPS[step] : undefined, wantsStick: stick && buttons && !(moved && rest), done: buttons && (!stick || (moved && rest)), history: [...history], focus: [...focus], ...(stick ? {farthest} : {})};
    },
  };
}
/** The same steps as a trace: each control struck on one frame and let go on another, the stick in five. */
export function inject(kind) {
  const trial = createTrial(kind), play = (control, value) => { trial.change(control, value); trial.frame(); };
  for (const step of STEPS) {
    for (const command of step) play(CONTROLS[kind][command], true);
    for (const command of [...step].reverse()) play(CONTROLS[kind][command], false);
  }
  if (kind === 'gamepad') for (const value of [.1, .6, 1, .4, .05]) play('LeftX', value);
  return trial.state();
}
