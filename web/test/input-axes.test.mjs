import {deepEqual, equal, ok, throws} from 'node:assert/strict';
import test from 'node:test';
import {axesToMove, createInputActionSampler} from '@this-rs/3d/input-actions';
import {createWorld} from '@this-rs/3d/world';
import {MOTION_STEP} from '@this-rs/3d/motion';

const bindings = [
  {kind: 'keyboard', control: 'KeyD', axis: 'move.x'}, {kind: 'keyboard', control: 'KeyA', axis: 'move.x', scale: -1},
  {kind: 'keyboard', control: 'KeyS', axis: 'move.z'}, {kind: 'keyboard', control: 'KeyW', axis: 'move.z', scale: -1},
  {kind: 'gamepad', control: 'LeftX', axis: 'move.x'}, {kind: 'gamepad', control: 'LeftY', axis: 'move.z'},
  {kind: 'touch', control: 'StickX', axis: 'move.x'}, {kind: 'touch', control: 'StickY', axis: 'move.z'},
  {kind: 'keyboard', control: 'Space', action: 'jump'}, {kind: 'gamepad', control: 'South', action: 'jump'},
  {kind: 'touch', control: 'Jump', action: 'jump'},
];
const key = (control, down, epoch = 0) => ({type: 'digital', kind: 'keyboard', device: 'main', control, down, epoch});
const stick = (control, value, epoch = 0, device = 'p1') => ({type: 'analog', kind: 'gamepad', device, control, value, epoch});
const thumb = (control, value, epoch = 0) => ({type: 'analog', kind: 'touch', device: 'hud', control, value, epoch});
const button = (kind, control, down, epoch = 0) => ({type: 'digital', kind, device: kind === 'gamepad' ? 'p1' : 'hud', control, down, epoch});
const focus = focused => ({type: 'focus', focused});
const near = (a, b, tolerance = 1e-12) => ok(Math.abs(a - b) <= tolerance, `${a} vs ${b}`);
// The same intent expressed on each device family: right, then right and
// forward with a jump, then stop.
const families = {
  keyboard: [[key('KeyD', true)], [], [key('KeyW', true), key('Space', true)], [key('Space', false)], [key('KeyD', false), key('KeyW', false)], []],
  gamepad: [[stick('LeftX', 1)], [], [stick('LeftY', -1), button('gamepad', 'South', true)], [button('gamepad', 'South', false)],
    [stick('LeftX', 0), stick('LeftY', 0)], []],
  touch: [[thumb('StickX', 1)], [], [thumb('StickY', -1), button('touch', 'Jump', true)], [button('touch', 'Jump', false)],
    [thumb('StickX', 0), thumb('StickY', 0)], []],
};
const play = (trace, options) => {
  const sampler = createInputActionSampler(bindings, options);
  return trace.map((events, i) => sampler.sample(i + 1, events));
};

test('keyboard, gamepad and touch traces give identical logical axes and actions', () => {
  const [keyboard, gamepad, touch] = ['keyboard', 'gamepad', 'touch'].map(name => play(families[name], {deadzone: .2}));
  deepEqual(keyboard, gamepad);
  deepEqual(gamepad, touch);
  deepEqual(keyboard.map(({axes, held, pressed, released}) => [axes['move.x'], axes['move.z'], held, pressed, released]), [
    [1, 0, [], [], []], [1, 0, [], [], []], [1, -1, ['jump'], ['jump'], []], [1, -1, [], [], ['jump']], [0, 0, [], [], []], [0, 0, [], [], []],
  ]);
  deepEqual(Object.keys(keyboard[0].axes), ['move.x', 'move.z'], 'every declared axis is listed, in name order');
  // A sampler with no axis binding keeps the earlier receipt shape.
  const digitalOnly = createInputActionSampler([{kind: 'keyboard', control: 'Space', action: 'jump'}]).sample(1, []);
  equal(Object.hasOwn(digitalOnly, 'axes'), false);
});

test('deadzone, scale, summing and clamping follow the stated arithmetic', () => {
  const sampler = createInputActionSampler(bindings, {deadzone: .2});
  let tick = 0;
  const x = events => sampler.sample(++tick, events).axes['move.x'];
  equal(x([stick('LeftX', .1)]), 0, 'inside the deadzone');
  equal(x([stick('LeftX', .2)]), 0, 'on its edge');
  near(x([stick('LeftX', .6)]), .5);
  near(x([stick('LeftX', -.6)]), -.5);
  near(x([stick('LeftX', -1)]), -1);
  // Two sticks add; the sum is clamped.
  near(x([stick('LeftX', .6), stick('LeftX', .4, 0, 'p2')]), .75);
  equal(x([stick('LeftX', 1), stick('LeftX', 1, 0, 'p2')]), 1);
  // A key adds a full unit with its sign; opposite keys cancel.
  equal(x([stick('LeftX', 0), stick('LeftX', 0, 0, 'p2'), key('KeyA', true)]), -1);
  equal(x([key('KeyD', true)]), 0);
  equal(x([key('KeyA', false)]), 1);
  near(x([key('KeyD', false), stick('LeftX', -.6)]), -.5);
  // The value of a tick does not depend on the order of its events.
  const ordered = events => createInputActionSampler(bindings, {deadzone: .2}).sample(1, events).axes;
  const batch = [stick('LeftX', .7), stick('LeftX', -.3, 0, 'p2'), thumb('StickX', .33), key('KeyD', true), stick('LeftY', .45)];
  deepEqual(ordered(batch), ordered([...batch].reverse()));
  // A controlled defect in the oracle: without the deadzone rescale, 0.6 would read 0.6.
  ok(Math.abs(createInputActionSampler(bindings, {deadzone: .2}).sample(1, [stick('LeftX', .6)]).axes['move.x'] - .6) > .05);
  equal(createInputActionSampler(bindings).sample(1, [stick('LeftX', .6)]).axes['move.x'], .6, 'no deadzone by default');
});

test('focus loss and rebinding start a new epoch: held input is released and old events are ignored', () => {
  const sampler = createInputActionSampler(bindings);
  deepEqual(sampler.sample(1, [key('KeyD', true), key('Space', true), stick('LeftY', .5)]).axes, {'move.x': 1, 'move.z': .5});
  const blurred = sampler.sample(2, [focus(false), key('KeyD', true), stick('LeftX', 1, 1)]);
  deepEqual([blurred.axes, blurred.held, blurred.released, blurred.ignored, blurred.epoch], [{'move.x': 0, 'move.z': 0}, [], ['jump'], 2, 1]);
  const back = sampler.sample(3, [focus(true), stick('LeftX', 1, 1), stick('LeftX', -1, 2)]);
  deepEqual([back.axes['move.x'], back.ignored, back.epoch], [-1, 1, 2]);
  sampler.sample(4, [key('Space', true, 2)]);
  // Rebind: arrows instead of WASD, jump moved to Enter.
  const remapped = [
    {kind: 'keyboard', control: 'ArrowRight', axis: 'move.x'}, {kind: 'keyboard', control: 'ArrowLeft', axis: 'move.x', scale: -1},
    {kind: 'keyboard', control: 'Enter', action: 'jump'}, {kind: 'keyboard', control: 'Space', action: 'dash'},
  ];
  equal(sampler.rebind(remapped), 3);
  equal(sampler.epoch, 3);
  const after = sampler.sample(5, [key('Space', false, 2), key('KeyD', true, 3), key('ArrowRight', true, 3), key('ArrowLeft', true, 2)]);
  deepEqual(after, {tick: 5, epoch: 3, focused: true, held: [], pressed: [], released: ['jump'], ignored: 3, axes: {'move.x': 1}});
  // Space is still physically down but now means something else: it must be pressed again.
  deepEqual(sampler.sample(6, []).held, []);
  deepEqual(sampler.sample(7, [key('Space', true, 3)]).pressed, ['dash']);
  // An invalid set changes nothing at all.
  const control = createInputActionSampler(remapped);
  control.sample(7, [key('ArrowRight', true), key('Space', true)]);
  for (const bad of [null, [{kind: 'keyboard', control: 'KeyQ'}], [{kind: 'keyboard', control: 'KeyQ', action: 'a', axis: 'b'}],
    [{kind: 'mouse', control: 'Left', action: 'fire'}], [{kind: 'keyboard', control: 'KeyQ', axis: 'x', scale: 0}],
    [{kind: 'keyboard', control: 'KeyQ', axis: 'x', scale: 2}], [{kind: 'keyboard', control: 'KeyQ', action: 'a', scale: 1}],
    [...remapped, remapped[0]], Array.from({length: 257}, (_, i) => ({kind: 'keyboard', control: 'K' + i, action: 'a'}))]) {
    throws(() => sampler.rebind(bad), /binding|bindings/);
    throws(() => createInputActionSampler(bad), /binding|bindings/);
  }
  equal(sampler.epoch, 3);
  const {epoch: left, ...rest} = sampler.sample(8, [key('ArrowRight', false, 3)]);
  const {epoch: right, ...expected} = control.sample(8, [key('ArrowRight', false)]);
  deepEqual(rest, expected);
  deepEqual([left, right], [3, 0]);
});

test('analog input is bounded, validated, and never drives an action', () => {
  const sampler = createInputActionSampler([...bindings, {kind: 'gamepad', control: 'Trigger', action: 'fire'}]);
  const sample = sampler.sample(1, [{type: 'analog', kind: 'gamepad', device: 'p1', control: 'Trigger', value: 1, epoch: 0}]);
  deepEqual([sample.held, sample.ignored], [[], 1]);
  for (const value of [1.01, -2, NaN, Infinity, '1', undefined])
    throws(() => sampler.sample(2, [stick('LeftX', value)]), /invalid input event/);
  throws(() => sampler.sample(2, [{type: 'analog', kind: 'gamepad', device: 'p1', control: 'LeftX', value: 1}]), /invalid input event/);
  for (const deadzone of [-.1, .91, NaN, '0.2']) throws(() => createInputActionSampler(bindings, {deadzone}), RangeError);
  // 256 live controls in total, digital and analog together; a refused tick changes nothing.
  const full = Array.from({length: 200}, (_, i) => stick('LeftX', .001, 0, 'pad' + i))
    .concat(Array.from({length: 56}, (_, i) => ({type: 'digital', kind: 'gamepad', device: 'pad' + i, control: 'South', down: true, epoch: 0})));
  const loaded = sampler.sample(2, full);
  near(loaded.axes['move.x'], .2, 1e-9);
  throws(() => sampler.sample(3, [stick('LeftY', 1, 0, 'extra')]), /held input budget exhausted/);
  const next = sampler.sample(3, [stick('LeftX', 0, 0, 'pad0'), stick('LeftY', 1, 0, 'extra')]);
  near(next.axes['move.x'], .199, 1e-9);equal(next.axes['move.z'], 1);
});

test('two axes become a move inside the unit disc', () => {
  deepEqual(axesToMove({'move.x': .3, 'move.z': -.4}, 'move.x', 'move.z'), [.3, -.4]);
  const [x, z] = axesToMove({'move.x': 1, 'move.z': -1}, 'move.x', 'move.z');
  near(x, Math.SQRT1_2);near(z, -Math.SQRT1_2);near(Math.hypot(x, z), 1);
  deepEqual(axesToMove({'move.x': 1}, 'move.x', 'move.z'), [1, 0]);
  deepEqual(axesToMove({}, 'move.x', 'move.z'), [0, 0]);
  for (const bad of [[null, 'a', 'b'], [{a: 2}, 'a', 'b'], [{a: NaN}, 'a', 'b'], [{}, '', 'b'], [{}, 'a', 7]])
    throws(() => axesToMove(...bad));
});

test('one intent on three device families moves a world actor identically, at the analytic speed', async t => {
  const speed = 3, source = {format: 'this.world/1', scene: {version: '2', nodes: [{id: 'walker', position: [0, 0, 0], primitive: {kind: 'sphere', radius: .35}}]},
    simulation: {actors: [{id: 'walker', speed}]}};
  const run = async trace => {
    const world = await createWorld(source), sampler = createInputActionSampler(bindings, {deadzone: .2});
    t.after(() => world.dispose());
    const receipts = [];
    // Hold each traced tick for 20 world ticks.
    for (let tick = 0; tick < trace.length * 20; tick++) {
      const sample = sampler.sample(tick + 1, tick % 20 === 0 ? trace[tick / 20] : []);
      receipts.push(world.step([world.actor('walker').intent(axesToMove(sample.axes, 'move.x', 'move.z'), world.tick)]));
    }
    return {receipts, position: world.pose('walker').position, checkpoint: world.checkpoint()};
  };
  const [keyboard, gamepad, touch] = [await run(families.keyboard), await run(families.gamepad), await run(families.touch)];
  deepEqual(gamepad.receipts, keyboard.receipts);
  deepEqual(touch.receipts, keyboard.receipts);
  deepEqual(touch.checkpoint, keyboard.checkpoint);
  // 40 ticks straight along +X, then 40 ticks on the normalized diagonal.
  const step = speed * MOTION_STEP, diagonal = 40 * step * Math.SQRT1_2;
  near(keyboard.position[0], 40 * step + diagonal, 1e-4);
  near(keyboard.position[2], -diagonal, 1e-4);
  // Without the unit-disc rule the diagonal is not a legal intent at all.
  const world = await createWorld(source);
  t.after(() => world.dispose());
  throws(() => world.step([world.actor('walker').intent([1, -1], 0)]), TypeError);
  // With the input layer disabled the world is the same as one that never had it.
  const idle = await createWorld(source), silent = await createWorld(source), off = createInputActionSampler(bindings, {focused: false});
  t.after(() => {idle.dispose();silent.dispose();});
  for (let tick = 0; tick < 30; tick++) {
    const sample = off.sample(tick + 1, [key('KeyD', true), stick('LeftX', 1)]);
    deepEqual(sample.axes, {'move.x': 0, 'move.z': 0});
    deepEqual(silent.step([silent.actor('walker').intent(axesToMove(sample.axes, 'move.x', 'move.z'), silent.tick)]).events, idle.step().events);
  }
  deepEqual(silent.pose('walker'), idle.pose('walker'));
});
