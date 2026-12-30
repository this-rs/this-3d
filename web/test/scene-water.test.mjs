import {deepEqual, equal, ok, throws} from 'node:assert/strict';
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

function waterData(effects) {
  let water;
  effects.layers({sea(_frame, data) { water = data; }});
  return water;
}

test('physics steps can sample before and between frames without changing the displayed waves', () => {
  for (const {water, x, z, time} of rows) {
    const {effects, camera, dispose} = scene(water);
    const at = t => effects.sampleWaterAt('lake', x, z, t);
    const early = at(time);
    equal(effects.sampleWater('lake', x, z), null);
    effects.update(time, camera);
    const displayed = waterData(effects);
    deepEqual(effects.sampleWater('lake', x, z), early);
    const next = time + 1 / 60, predicted = at(next);
    deepEqual(at(next), predicted);
    deepEqual(at(time), early);
    equal(at(Infinity), null);
    equal(at(NaN), null);
    equal(effects.sampleWaterAt('lake', 15, z, time), null);
    equal(effects.sampleWaterAt('absent', x, z, time), null);
    deepEqual(waterData(effects), displayed);
    equal(effects.moment, time);
    effects.update(next, camera);
    deepEqual(effects.sampleWater('lake', x, z), predicted);
    effects.object.visible = false;
    equal(at(time), null);
    deepEqual(effects.sampleWater('lake', x, z), predicted);
    effects.object.visible = true;
    dispose();
    equal(at(time), null);
  }
});

test('a moving sky updates reflections without changing the waves or authored colours', () => {
  const {effects, camera, dispose} = scene({id: 'lake', kind: 'water', horizonColor: '#ff0000'});
  effects.update(2, camera);
  const before = waterData(effects);
  effects.setWaterSky([.01, .02, .06], [0, 0, 0]);
  deepEqual(waterData(effects), {...before, sky: [.01, .02, .06], horizon: [1, 0, 0]});
  throws(() => effects.setWaterSky([1, 1, 1], [1, NaN, 0]), TypeError);
  deepEqual(waterData(effects).sky, [.01, .02, .06]);
  dispose();
});

test('an initially uniform sky can acquire a different horizon at dusk', t => {
  const doc = JSON.parse(readFileSync(new URL('../examples/scene-water/scene.json', import.meta.url), 'utf8'));
  doc.environment.sky.mode = 'color';
  const {effects, camera, dispose} = buildSceneV2(doc);
  t.after(dispose);
  effects.update(2, camera);
  effects.setWaterSky([.01, .02, .06], [.22, .08, .03]);
  const {sky, horizon} = waterData(effects);
  deepEqual(sky, [.01, .02, .06]);
  deepEqual(horizon, [.22, .08, .03]);
});

test('water follows the scene sky and takes independent overrides in linear light', () => {
  const doc = JSON.parse(readFileSync(new URL('../examples/scene-water/scene.json', import.meta.url), 'utf8'));
  const read = () => {
    const {effects, camera, dispose, objects} = buildSceneV2(doc);
    const {position} = objects.get('buoy');
    const sample = effects.sampleWaterAt('lake', position.x, position.z, 2);
    position.y = sample.height;
    effects.update(2, camera);
    deepEqual(effects.sampleWater('lake', position.x, position.z), sample);
    const water = waterData(effects);
    dispose();
    return [water.sky, water.horizon];
  };
  const {sky} = doc.environment;
  deepEqual(read(), [sky.zenith, sky.horizon]);
  doc.effects[0].skyColor = '#000000';
  deepEqual(read(), [[0, 0, 0], sky.horizon]);
  sky.mode = 'color';
  deepEqual(read(), [[0, 0, 0], sky.zenith]);
  delete doc.effects[0].skyColor;
  doc.effects[0].horizonColor = '#000000';
  deepEqual(read(), [sky.zenith, [0, 0, 0]]);
  delete doc.effects[0].horizonColor;
  doc.environment.sky = {mode: 'procedural', sunDirection: [1, .2, 0]};
  const day = read();
  ok(day.flat().every(Number.isFinite));
  doc.environment.sky.sunDirection = [0, -1, 0];
  const night = read();
  ok(night.flat().every(Number.isFinite));
  ok(day[1][0] > night[1][0]);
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
