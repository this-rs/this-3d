import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {COMMANDS, CONTROLS, KINDS, createTrial, inject, judge, read, steps} from '../examples/devices/trial.mjs';

// Worked out by hand on the board: right, right, down, struck, left, up, struck, then struck while going down.
const HISTORY = '+right -right +right -right +down -down +activate -activate +left -left +up -up +activate -activate +down +activate -activate -down';
const FOCUS = 'g00 g01 g11 !g11 g10 g00 !g00 g10 !g10';
const said = state => ({history: state.history.join(' '), focus: state.focus.join(' ')});

test('the trace injected as a finger, a gamepad or a keyboard is one history, and the one worked out by hand', () => {
  for (const kind of KINDS) {
    const state = inject(kind);
    assert.deepEqual([said(state), state.done, state.left], [{history: HISTORY, focus: FOCUS}, true, []], kind);
  }
  assert.equal(inject('gamepad').farthest, 1);
});

test('what was asked is what is left, in any order: five controls, two at once, and a stick that goes all the way and back', () => {
  for (const kind of KINDS) {
    const trial = createTrial(kind), all = [...COMMANDS, 'together', ...(kind === 'gamepad' ? ['stick'] : [])], put = (control, value) => { trial.change(control, value); trial.frame(); };
    assert.deepEqual(trial.state().left, all);
    for (const command of ['down', 'up', 'left', 'activate']) { put(CONTROLS[kind][command], true); assert.ok(trial.state().left.includes(command), 'not before it is let go'); put(CONTROLS[kind][command], false); assert.ok(!trial.state().left.includes(command)); }
    put(CONTROLS[kind].right, true); put(CONTROLS[kind].down, true);
    assert.deepEqual([trial.state().left, trial.state().done], [['right', ...(kind === 'gamepad' ? ['stick'] : [])], false]);
    put(CONTROLS[kind].right, false);
    assert.equal(trial.state().done, false, 'one is still held');
    put(CONTROLS[kind].down, false);
    if (kind !== 'gamepad') { assert.equal(trial.state().done, true); continue; }
    for (const value of [.5, .9, 0]) put('LeftX', value);
    assert.deepEqual(trial.state().left, ['stick'], 'not all the way');
    for (const value of [.4, 1]) put('LeftX', value);
    assert.deepEqual(trial.state().left, ['stick'], 'and not back');
    put('LeftX', .1);
    assert.deepEqual([trial.state().left, trial.state().done], [[], true], 'at rest within the dead zone');
  }
  // One let go and another pressed within the same frame are not two at once.
  const quick = createTrial('touch');
  quick.change('Up', true); quick.frame(); quick.change('Up', false); quick.change('Down', true); quick.frame(); quick.change('Down', false); quick.frame();
  assert.deepEqual([said(quick.state()).history, quick.state().left.includes('together')], ['+up +down -up -down', true]);
  assert.throws(() => createTrial('mouse'), /Unknown device: mouse/);
});

// A cross of three cells of 100 pixels, 10 apart, with corners rounded by 20.
const cross = {cell: 100, gap: 10, radius: 20}, middle = {up: [160, 50], left: [50, 160], activate: [160, 160], right: [270, 160], down: [160, 270]};
test('a record is read by where the finger was, by the place of a button in the standard, by the name of a key', () => {
  const touches = (...record) => read('touch', record, cross);
  for (const [command, [x, y]] of Object.entries(middle)) {
    const control = CONTROLS.touch[command];
    assert.deepEqual(touches([3, 1, x, y], [9, 1]), [[3, control, true], [9, control, false]], command);
    for (const [dx, dy] of [[-49, 0], [49, 0], [0, -49], [0, 49], [-43, -43], [43, 43]]) assert.equal(touches([0, 1, x + dx, y + dy]).length, 1, `${command}, ${dx} ${dy} from its middle`);
    // Past the edge, in the rounded corner or between two zones, nothing is there.
    for (const [dx, dy] of [[-51, 0], [55, 0], [0, 54], [-48, -48], [49, 47]]) assert.deepEqual(touches([0, 1, x + dx, y + dy], [2, 1]), [], `${command}, ${dx} ${dy} from its middle`);
  }
  assert.deepEqual(touches([0, 1, 50, 50], [1, 2, 270, 270]), [], 'the corners of the cross are empty');
  // Two fingers on a zone are one press, from the first that comes to the last that leaves.
  assert.deepEqual(touches([0, 1, 160, 50], [2, 2, 170, 40], [4, 1], [6, 2]), [[0, 'Up', true], [6, 'Up', false]]);
  assert.deepEqual(read('gamepad', [[1, [0], 0, 0], [2, [0, 13], .5, 0], [3, [3, 13], .5, -1], [4, [], 0, 0]]),
    [[1, 'South', true], [2, 'DpadDown', true], [2, 'LeftX', .5], [3, 'South', false], [3, 'LeftY', -1], [4, 'DpadDown', false], [4, 'LeftX', 0], [4, 'LeftY', 0]]);
  assert.deepEqual(read('keyboard', [[0, 'ArrowUp', true], [5, 'ArrowUp', false]]), [[0, 'ArrowUp', true], [5, 'ArrowUp', false]]);
});

test('what a device gave is judged by its own record: a lost, doubled, crossed or exchanged action is told', () => {
  const points = {...middle}, record = [], given = createTrial('touch');
  // A hand: some strikes within a frame, some held for long, two fingers at once.
  for (const [k, [command, frames]] of [['left', 0], ['right', 7], ['up', 1], ['activate', 40], ['down', 2], ['right', 0]].entries()) {
    record.push([given.frames, k, ...points[command]]); given.change(CONTROLS.touch[command], true);
    for (let frame = 0; frame < frames; frame++) given.frame();
    if (k === 4) { record.push([given.frames, 90, ...points.activate]); given.change('Select', true); given.frame(); record.push([given.frames, 90]); given.change('Select', false); }
    record.push([given.frames, k]); given.change(CONTROLS.touch[command], false); given.frame(); given.frame();
  }
  const told = {kind: 'touch', cross, record, ...said(given.state())};
  assert.equal(given.state().done, true);
  assert.equal(judge(told).same, true);
  const actions = told.history.split(' ');
  for (const [name, change] of Object.entries({
    'an action lost': {history: actions.slice(2).join(' ')}, 'an action twice': {history: [...actions.slice(0, 2), ...actions].join(' ')},
    'left for right': {history: told.history.replaceAll('left', 'x').replaceAll('right', 'left').replaceAll('x', 'right')},
    'two exchanged': {history: [actions[2], actions[3], actions[0], actions[1], ...actions.slice(4)].join(' ')}, 'another path': {focus: told.focus.replace('g01', 'g10')},
    'a finger elsewhere': {record: [[0, 0, ...points.up], ...record.slice(1)]}, 'a finger that never left': {record: record.slice(0, -1)},
  })) assert.equal(judge({...told, ...change}).same, false, name);
});

test('a real touch screen gave the actions of the trace: thirty-nine presses of a person on an iPhone, injected, take the focus along the same path', () => {
  const told = JSON.parse(readFileSync(new URL('fixtures/device-trial-iphone.json', import.meta.url), 'utf8')), actions = told.history.split(' ');
  // Every event of the screen was the browser's own, and gave one action.
  assert.equal(told.trusted, `${actions.length}/${actions.length}`);
  assert.deepEqual([...new Set(actions)].sort(), COMMANDS.flatMap(command => ['+' + command, '-' + command]).sort(), 'each control, pressed and let go');
  for (let k = 0; k < actions.length; k += 2) assert.deepEqual([actions[k][0], actions[k + 1]], ['+', '-' + actions[k].slice(1)]);
  const state = inject(told.kind, actions.map((action, frame) => [frame, CONTROLS.touch[action.slice(1)], action[0] === '+']));
  assert.deepEqual(said(state), {history: told.history, focus: told.focus});
  assert.equal(state.focus.length, 34);
  assert.deepEqual(state.left, ['together'], 'one finger at a time');
});

test('the trace to play is the one of the steps, a change a frame', () => {
  const trace = steps('gamepad');
  assert.deepEqual(trace.map(([frame]) => frame), trace.map((_, k) => k));
  assert.deepEqual(trace.slice(-7).map(([, control]) => control), ['South', 'DpadDown', ...Array(5).fill('LeftX')]);
});
