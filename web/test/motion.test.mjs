import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {engineMotion, loadEngineMotion, MOTION_STEP} from '../src/motion.js';

const bytes = await readFile(new URL('../build/this_3d.wasm', import.meta.url));
const wasm = await loadEngineMotion(() => bytes);
const js = engineMotion;
const rad = angle => angle * Math.PI / 180;
const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-10, `${actual} vs ${expected}`);

test('the built Rust module instantiates in isolation and exposes the expected ABI', async () => {
  const module = await WebAssembly.compile(bytes);
  assert.deepEqual(WebAssembly.Module.imports(module), []);
  const {exports} = await WebAssembly.instantiate(module);
  assert.equal(exports.motion_abi(), 1);
  assert.equal(exports.pose_capacity(), 128);
  assert.equal(wasm.backend, 'wasm');
  assert.equal(js.backend, 'js');
  assert.equal((await loadEngineMotion(() => new Response(bytes))).backend, 'wasm');
});

test('both backends interpolate translation and take the short turn across the yaw seam', () => {
  const prev = Float64Array.of(1, -2, 3, rad(179), 3, 2, 1, rad(-179));
  const curr = Float64Array.of(5, 6, -1, rad(-179), 5, -2, 3, rad(179));
  for (const engine of [js, wasm]) {
    const out = new Float64Array(8);
    assert.equal(engine.interpolate(prev, curr, .5, out), out);
    assert.deepEqual([...out.slice(0, 3)], [3, 2, 1]);
    near(out[3], Math.PI);
    near(out[7], -Math.PI);
    assert.deepEqual(engine.interpolate(prev, curr, -.25, out), prev);
    assert.deepEqual(engine.interpolate(prev, curr, 1.5, out), curr);
  }
});

test('batched interpolation spans native banks and leaves unused actors and inputs intact', () => {
  const count = 377, size = count * 4 + 4;
  const a = Float64Array.from({length: size}, (_, i) => Math.sin(i * .03) * 41);
  const b = Float64Array.from({length: size}, (_, i) => Math.cos(i * .05) * 39);
  a[8] = NaN; b[17] = Infinity; a[32] = b[32] = NaN;
  const before = a.slice(), after = b.slice();
  for (const alpha of [0, 1 / 3, .5, .97, 1, Infinity]) {
    const expected = js.interpolate(a, b, alpha, new Float64Array(size).fill(999), count);
    const actual = wasm.interpolate(a, b, alpha, new Float64Array(size).fill(999), count);
    assert.deepEqual(actual, expected);
    assert.equal(actual[8], b[8]);
    assert.equal(actual[17], a[17]);
    assert.equal(actual[32], 0);
    assert.deepEqual(actual.subarray(count * 4), Float64Array.of(999, 999, 999, 999));
  }
  assert.deepEqual(a, before);
  assert.deepEqual(b, after);
  assert.throws(() => wasm.interpolate(a,b,0,new Float64Array(2),1), RangeError);
  assert.throws(() => js.interpolate(a,b,0,new Float64Array(4),-1), RangeError);
});

test('the 60 Hz clock delivers 60 fixed ticks per second across display refresh rates', () => {
  for (const rate of [30, 60, 90, 120, 144, 240]) {
    let remainder = 0, steps = 0;
    for (let frame = 0; frame < rate; frame++) {
      const tick = wasm.fixedFrame(remainder, 1 / rate);
      assert.deepEqual(tick, js.fixedFrame(remainder, 1 / rate));
      steps += tick.steps;
      remainder = tick.remainder;
      assert.ok(tick.alpha >= 0 && tick.alpha < 1);
    }
    assert.equal(steps, 60, `${rate} Hz`);
    near(remainder, 0);
  }
});

test('a suspended tab drops excess wall time and preserves the pending fractional pose', () => {
  for (const engine of [js, wasm]) {
    const half = engine.fixedFrame(0, MOTION_STEP / 2);
    assert.equal(half.steps, 0);
    near(half.alpha, .5);
    const resume = engine.fixedFrame(half.remainder, 90);
    assert.equal(resume.steps, 5);
    near(resume.alpha, .5);
    assert.equal(engine.fixedFrame(resume.remainder, 0).steps, 0);
    assert.deepEqual(engine.fixedFrame(NaN, Infinity), {steps: 0, remainder: 0, alpha: 0});
  }
});

test('when the asset is missing, invalid or unavailable, the same API stays usable', async () => {
  for (const loader of [
    () => { throw new Error('offline'); },
    () => new Response('missing', {status: 404}),
    () => Uint8Array.of(0x12),
    // A valid empty module has no motion ABI.
    () => Uint8Array.of(0, 97, 115, 109, 1, 0, 0, 0),
  ]) {
    const engine = await loadEngineMotion(loader);
    assert.equal(engine.backend, 'js');
    assert.deepEqual(engine.fixedFrame(0, MOTION_STEP), {steps: 1, remainder: 0, alpha: 0});
  }
});

if (process.env.THIS_3D_REFERENCE_WASM) {
  test('matches the original deployed Metagochi WASM on a seeded workload', async () => {
    const original = await loadEngineMotion(() => readFile(process.env.THIS_3D_REFERENCE_WASM));
    assert.equal(original.backend, 'wasm');
    const count = 377;
    const a = Float64Array.from({length: count * 4}, (_, i) => Math.sin(i * 19) * 63);
    const b = Float64Array.from(a, (v, i) => v * Math.cos(i * 11));
    let remainder = 0;
    for (let frame = 0; frame < 300; ++frame) {
      const elapsed = frame === 170 ? 90 : Math.abs(Math.sin(frame * 2)) / 28;
      const tick = wasm.fixedFrame(remainder, elapsed);
      assert.deepEqual(tick, original.fixedFrame(remainder, elapsed));
      const out = () => new Float64Array(a.length);
      assert.deepEqual(wasm.interpolate(a, b, tick.alpha, out()),
        original.interpolate(a, b, tick.alpha, out()));
      remainder = tick.remainder;
    }
  });
}
