import {deepEqual, equal, throws} from 'node:assert/strict';
import test from 'node:test';
import {createInputActionSampler} from '@this-rs/3d/input-actions';

const keys = [
  {kind: 'keyboard', control: 'Space', action: 'jump'},
  {kind: 'gamepad', control: 'South', action: 'jump'},
  {kind: 'touch', control: 'Jump', action: 'jump'},
  {kind: 'keyboard', control: 'KeyA', action: 'aim'},
];
const digital = (kind, device, control, down, epoch) => ({type: 'digital', kind, device, control, down, epoch});
const key = (down, epoch = 0, control = 'Space') => digital('keyboard', 'main', control, down, epoch);
const pad = (down, epoch = 0, device = 'p1') => digital('gamepad', device, 'South', down, epoch);
const touch = (down, epoch = 0) => digital('touch', 'hud', 'Jump', down, epoch);
const focus = focused => ({type: 'focus', focused});
const edgeTrace = (ticks, bindings = keys) => {
  const sampler = createInputActionSampler(bindings);
  return ticks.map((events, i) => sampler.sample(i + 1, events));
};

test('the three input families produce identical sorted logical receipts', () => {
  const from = make => edgeTrace([[make(true)], [make(true)], [make(false)], []]);
  deepEqual(from(key), from(pad));
  deepEqual(from(pad), from(touch));
  deepEqual(from(touch).map(({held, pressed, released}) => [held, pressed, released]), [
    [['jump'], ['jump'], []], [['jump'], [], []], [[], [], ['jump']], [[], [], []],
  ]);
});

test('same-tick handoff and release of only one of multiple sources never emit a false edge', () => {
  const trace = first => edgeTrace([
    first, [key(false), key(false)], [pad(false), touch(true)], [touch(false)],
  ]).map(({held, pressed, released}) => [held, pressed, released]);
  const expected = [[['jump'], ['jump'], []], [['jump'], [], []], [['jump'], [], []], [[], [], ['jump']]];
  deepEqual(trace([key(true), pad(true)]), expected);
  deepEqual(trace([pad(true), key(true)]), expected);
  deepEqual(edgeTrace([[pad(true), pad(true, 0, 'p2')], [pad(false)], [pad(false, 0, 'p2')]])
    .map(x => x.held), [['jump'], ['jump'], []]);
});

test('focus loss releases held actions, ignores both stale presses and releases after restoration', () => {
  const trace = [[key(true)], [focus(false), key(true, 1)], [focus(true), key(true, 1)],
    [pad(true, 2), key(false, 0)], [pad(false, 0)], [pad(false, 2)]];
  const receipts = edgeTrace(trace);
  deepEqual(receipts, edgeTrace(trace));
  deepEqual(receipts.map(x => [x.epoch, x.held, x.pressed, x.released, x.ignored]), [
    [0, ['jump'], ['jump'], [], 0], [1, [], [], ['jump'], 1], [2, [], [], [], 1],
    [2, ['jump'], ['jump'], [], 1], [2, ['jump'], [], [], 1], [2, [], [], ['jump'], 0],
  ]);
  const startBlurred = createInputActionSampler(keys, {initialTick: 8, focused: false});
  equal(startBlurred.sample(9, [key(true)]).ignored, 1);
  deepEqual(startBlurred.sample(10, [focus(true), focus(true), key(true, 1)]).held, ['jump']);
});

test('repeating or mutating outputs cannot affect state; changes are ordered regardless of binding order', () => {
  const make = bindings => createInputActionSampler(bindings);
  const a = make(keys), b = make([...keys].reverse());
  const one = a.sample(1, [key(true), key(true, 0, 'KeyA')]);
  deepEqual(one, b.sample(1, [key(true, 0, 'KeyA'), key(true)]));
  one.held[0] = 'not-an-action';
  deepEqual(a.sample(2, [key(true)]), b.sample(2, []));
  deepEqual(edgeTrace([[touch(true), touch(false)]])[0].pressed, []);
});

test('malformed batches and non-monotonic ticks leave the sampler retryable', () => {
  const sampler = createInputActionSampler(keys);
  sampler.sample(1, [key(true)]);
  for (const tick of [1, 0, -1, 1.5, Infinity, NaN, Number.MAX_SAFE_INTEGER + 1]) {
    throws(() => sampler.sample(tick, []), /tick/);
  }
  throws(() => sampler.sample(2, [focus(false), {...key(false), epoch: NaN}]), /event/);
  throws(() => sampler.sample(2, Array(257).fill(key(true))), /events/);
  deepEqual(sampler.sample(2, []), {tick: 2, epoch: 0, focused: true, held: ['jump'],
    pressed: [], released: [], ignored: 0});
  throws(() => createInputActionSampler([...keys, keys[0]]), /duplicate/);
  throws(() => createInputActionSampler([{kind: 'keyboard', control: 'bad/slot', action: 'x'}]), /binding/);
  throws(() => createInputActionSampler([{kind: 'keyboard', control: 'Space\n', action: 'x'}]), /binding/);
});

test('held source quota refuses atomically and becomes available on real release', () => {
  const sampler = createInputActionSampler(keys);
  sampler.sample(1, Array.from({length: 256}, (_, n) => pad(true, 0, 'p' + n)));
  throws(() => sampler.sample(2, [pad(true, 0, 'overflow')]), /held input budget/);
  const two = sampler.sample(2, [pad(false, 0, 'p0'), pad(true, 0, 'overflow')]);
  deepEqual([two.held, two.pressed, two.released], [['jump'], [], []]);
  deepEqual(sampler.sample(3, [focus(false)]).released, ['jump']);
});
