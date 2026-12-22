import assert from 'node:assert/strict';
import test from 'node:test';
import {CONTROLS, EXPECTED, KINDS, STEPS, createTrial, inject} from '../examples/devices/trial.mjs';

// Worked out by hand on the board: right, right, down, struck, left, up, struck, then struck while going down.
const FOCUS = 'g00 g01 g11 !g11 g10 g00 !g00 g10 !g10'.split(' ');
const other = {left: 'right', right: 'left', up: 'down', down: 'up', activate: 'left'};

test('the trace injected as a finger, a gamepad or a keyboard is one history, and the one worked out by hand', () => {
  for (const kind of KINDS) {
    const trace = inject(kind);
    assert.equal(trace.done, true, kind);
    assert.deepEqual(trace.history, EXPECTED, kind);
    assert.deepEqual(trace.focus, FOCUS, kind);
  }
  assert.equal(inject('gamepad').farthest, 1);
});

test('a hand is slow, quick, or both: the same actions come out, and the stick must have gone all the way and back', () => {
  // `rhythm(k)` frames go by after the k-th change: none, for a strike shorter than a frame.
  const play = (kind, rhythm, stick = [.4, .9, 1, .6, 0]) => {
    const trial = createTrial(kind);
    let k = 0;
    const change = (command, down) => { trial.change(CONTROLS[kind][command], down); for (let frame = rhythm(k++); frame > 0; frame--) trial.frame(); };
    for (let frame = 0; frame < 20; frame++) trial.frame();
    for (const step of STEPS) { for (const command of step) change(command, true); for (const command of [...step].reverse()) change(command, false); trial.frame(); }
    if (kind === 'gamepad') for (const value of stick) { trial.change('LeftX', value); trial.frame(); }
    return trial.state();
  };
  for (const kind of KINDS) for (const [name, rhythm] of [['slow', () => 40], ['quick', k => k % 2 ? 1 : 0], ['uneven', k => (k * 7) % 5 + 1]]) {
    const state = play(kind, rhythm);
    assert.deepEqual(state.focus, FOCUS, `${kind}, ${name}`);
    // Two controls struck within one frame come out in one sample: which came first is not told, that both did is.
    assert.deepEqual([...state.history].sort(), [...EXPECTED].sort(), `${kind}, ${name}`);
    if (name !== 'quick') assert.equal(state.done, true, `${kind}, ${name}`);
  }
  for (const stick of [[.5, .9, 0], [.4, 1]]) assert.equal(play('gamepad', () => 2, stick).done, false, 'stick ' + stick);
  assert.equal(play('gamepad', () => 2, [.4, 1, .1]).done, true, 'at rest within the dead zone');
});

test('a wrong step is a wrong history, whatever comes after it', () => {
  for (const kind of KINDS) for (let wrong = 0; wrong < STEPS.length; wrong++) {
    const trial = createTrial(kind);
    for (const [k, step] of STEPS.entries()) {
      const played = k === wrong ? [other[step[0]], ...step.slice(1)] : step;
      for (const command of played) { trial.change(CONTROLS[kind][command], true); trial.frame(); }
      for (const command of [...played].reverse()) { trial.change(CONTROLS[kind][command], false); trial.frame(); }
    }
    const {right, done, next, wantsStick} = trial.state();
    assert.deepEqual([right, done, next, wantsStick], [false, false, undefined, false], `${kind}, step ${wrong + 1}`);
  }
  assert.throws(() => createTrial('mouse'), /Unknown device: mouse/);
});
