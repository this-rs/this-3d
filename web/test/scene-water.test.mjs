import {deepEqual, equal, ok} from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {buildSceneV2} from '@this-rs/3d/scene-v2';
import {wavesOf} from '../src/scene-water.js';

const rows = JSON.parse(readFileSync(new URL('../../crates/optics/tests/fixtures/water-samples.json', import.meta.url), 'utf8'));
const scene = water => buildSceneV2({version: '2', nodes: [{id: 'rock', primitive: {kind: 'box'}}], effects: [water]});

test('sample the displayed triangles on either side of the diagonal, including edges, in the same frame as Rust', () => {
  for (const {water, x, z, time, height, normal, verticalVelocity} of rows) {
    const {effects, camera, dispose} = scene(water);
    const sample = t => { effects.update(t, camera); return effects.sampleWater('lake', x, z); };
    equal(effects.sampleWater('lake', 0, 0), null);
    const p = sample(time);
    ok(Math.abs(p.height - height) < 1e-10);
    ok(Math.abs(p.verticalVelocity - verticalVelocity) < 1e-10);
    normal.forEach((v, i) => ok(Math.abs(v - p.normal[i]) < 1e-10));
    const h = 1e-5;
    ok(Math.abs((sample(time + h).height - sample(time - h).height) / (2 * h) - verticalVelocity) < 1e-7);
    camera.position.set(13, 30, -11);
    deepEqual(sample(time), p);
    equal(effects.sampleWater('lake', 15, 0), null);
    equal(effects.sampleWater('lake', NaN, 0), null);
    equal(effects.sampleWater('absent', x, z), null);
    effects.objects.get('lake').visible = false;
    equal(sample(time), null);
    dispose();
    equal(effects.sampleWater('lake', x, z), null);
  }
});

// Phase-averaged height autocorrelation at the same offset once, twice
// and three times. Search a full half-disc, not just the wind axis.
function repeat(waves) {
  const energy = waves.reduce((sum, [, , h]) => sum + h * h, 0);
  let peak = -1;
  for (let i = -48; i <= 48; i++) for (let j = 0; j <= 48; j++) {
    const x = i / 4, z = j / 4, distance = Math.hypot(x, z);
    if (distance < 3 || distance > 12) continue;
    let score = 0;
    for (const [kx, kz, h] of waves) {
      const t = kx * x + kz * z;
      score += h * h * (Math.cos(t) + Math.cos(2 * t) + Math.cos(3 * t)) / (3 * energy);
    }
    peak = Math.max(peak, score);
  }
  return {energy, peak};
}

test('spreading the wind reduces repeated fronts without flattening the lake', () => {
  for (const seed of [0, 1, 2, 3, 11, 721, 1234567]) {
    const base = repeat(wavesOf({seed, segments: 8}));
    const resolved = repeat(wavesOf({seed}));
    ok(Math.abs(resolved.energy - base.energy) < 1e-14);
    ok(resolved.peak < .75 * base.peak);
  }
});

test('the shortest new wave has to fit on the mesh and the transition is continuous', () => {
  const length = 2 * 20 * 3.071 / (64 * 1.217);
  const a = wavesOf({waveLength: length - 1e-7}), b = wavesOf({waveLength: length + 1e-7});
  equal(a.length, 3);
  equal(b.length, 8);
  a.forEach((wave, i) => wave.forEach((value, k) => ok(Math.abs(value - b[i][k]) < 1e-5)));
  ok(b.slice(3).every(wave => wave[2] < 1e-12));
});
