// One indexed batch, one shadow light. Count both draws at WebGL and compare
// the canvas against the same view rendered with automatic shadow updates.
import assert from 'node:assert/strict';
import {field} from '../examples/load-budget/corpus.mjs';
import {openStage} from './support/stage.mjs';

const scene = {
  version: '2', camera: {position: [0, 6, 9], target: [0, 0, 0], near: .05},
  lights: [{kind: 'ambient', intensity: .4},
    {kind: 'directional', direction: [-1, -1, -.4], intensity: 2, castsShadow: true, shadowExtent: 6, shadow: {mapSize: 512}}],
  materials: [{id: 'red', baseColor: [.8, .1, .05]}],
  nodes: [
    {id: 'floor', primitive: {kind: 'plane', width: 20, depth: 20}, position: [0, -.9, 0], receivesShadow: true},
    {id: 'balls', primitive: {kind: 'sphere', radius: .65}, material: 'red', castsShadow: true,
      instances: [-2, 0, 2].map(x => ({position: [x, 0, 0]}))},
  ],
};
const delta = (a, b) => a.pixels.reduce((sum, value, i) => sum + Math.abs(value - b.pixels[i]), 0) / a.pixels.length;
const stage = await openStage('blink');
const mount = options => stage.call('mount', scene, 128, 128, {quality: 'high', measureInstances: true, ...options});
const move = () => stage.call('move', 'balls', .5);
const capture = () => stage.call('capture');
try {
  const before = await stage.call('live');
  const fixed = await mount(), far = await mount({instanceLod: true});
  const full = fixed.draws[0], reduced = far.draws[0], meanError = delta(fixed, far);
  assert.deepEqual(fixed.draws, [full, full]);
  assert.deepEqual(far.draws, [reduced, reduced]);
  assert.ok(reduced > 0 && reduced < full / 4, 'expected fewer triangles in both passes');
  assert.ok(meanError < .25, 'mean absolute RGB byte difference ' + meanError);
  await move();
  const moved = await capture();
  assert.deepEqual(moved.draws, far.draws);
  assert.ok(delta(moved, far) > 1, 'moving the batch must change the picture');

  const first = await mount({instanceLod: true, shadowUpdates: 'manual'});
  assert.deepEqual(first.draws, far.draws);
  assert.equal(delta(first, far), 0);
  const cached = await capture();
  assert.deepEqual(cached.draws, [reduced]);
  assert.equal(delta(cached, far), 0);
  await move();
  const stale = await capture();
  assert.deepEqual(stale.draws, [reduced]);
  assert.ok(delta(stale, moved) > 0, 'the old shadow must still be visible');
  await stage.call('invalidateShadows');
  const refreshed = await capture();
  assert.deepEqual(refreshed.draws, far.draws);
  assert.equal(delta(refreshed, moved), 0);

  assert.deepEqual(await stage.call('loseAndRestore'), {during: true, after: false});
  const restored = await capture();
  assert.deepEqual(restored.draws, far.draws);
  assert.equal(delta(restored, moved), 0);
  assert.deepEqual((await capture()).draws, [reduced]);
  await stage.call('change', {camera: {position: [.5, .45, .675]}});
  assert.deepEqual((await capture()).draws, [full, full], 'a change of detail also refreshes the shadow');
  assert.deepEqual((await capture()).draws, [full]);
  await stage.call('dispose');
  assert.deepEqual(await stage.call('live'), before);
  console.log(JSON.stringify({version: stage.version, full, reduced, meanError}));

  // Large enough to be expensive on a software rasterizer. Exercise the
  // actual load-budget scene without changing any of its reference profiles.
  if (process.argv.includes('--field')) {
    const source = field(4096);
    const draw = options => stage.call('mount', source, 1920, 1080, {quality: 'high', measureInstances: true, ...options});
    const total = frame => frame.draws.reduce((sum, triangles) => sum + triangles, 0);
    const reference = await draw(), adaptive = await draw({instanceLod: true, shadowUpdates: 'manual'});
    const steady = await capture();
    assert.equal(reference.draws.length, 8);
    assert.equal(adaptive.draws.length, 8);
    assert.equal(steady.draws.length, 4);
    assert.ok(total(adaptive) < total(reference) / 10);
    assert.equal(total(steady) * 2, total(adaptive));
    assert.equal(delta(steady, adaptive), 0);
    const error = delta(reference, adaptive);
    assert.ok(error < 1, 'mean absolute RGB byte difference ' + error);
    console.log(JSON.stringify({renderer: reference.renderer, instances: 4096, reference: total(reference),
      adaptive: total(adaptive), cached: total(steady), meanError: error}));
    await stage.call('dispose');
    assert.deepEqual(await stage.call('live'), before);
  }
} finally { await stage.close(); }
