import {deepEqual, equal, ok, throws} from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {Box3, CubeTexture, DataTexture, Frustum, Matrix4, OrthographicCamera, PerspectiveCamera} from 'three';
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

test('offscreen water culling preserves every visible cell, wave and contact through camera changes', t => {
  const {effects, dispose} = scene({id: 'lake', kind: 'water', size: [80, 48], segments: 40, waveHeight: 1.2});
  t.after(dispose);
  const sheet = effects.objects.get('lake');
  sheet.position.set(1, 3, -5);
  sheet.rotation.set(.1, -.4, .05);
  const passes = [];
  effects.object.traverse(child => { if (child.isMesh) passes.push(child.geometry); });
  equal(passes.length, 2);
  equal(passes[0], passes[1]);
  const [g] = passes, all = g.index.array.slice();
  for (const camera of [new PerspectiveCamera(50, 1.5, .1, 80), new OrthographicCamera(-8, 8, 5, -5, .1, 80)]) {
    camera.position.set(2, 8, 3);
    camera.lookAt(0, 0, -6);
    effects.update(2, camera);
    const sea = waterData(effects), point = effects.sampleWater('lake', 28, 17);
    effects.update(2, camera, {cullWater: true});
    ok(g.drawRange.count > 0 && g.drawRange.count < all.length * .65);
    const indices = g.index.array.slice(0, g.drawRange.count);
    const crest = sea.waves.reduce((sum, q) => sum + Math.abs(q[2]), 0);
    const frustum = new Frustum().setFromProjectionMatrix(new Matrix4()
      .multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse).multiply(sheet.matrixWorld));
    const box = new Box3(), kept = new Set();
    for (let k = 0; k < indices.length; k += 6) kept.add(indices[k]);
    for (let k = 0; k < all.length; k += 6) {
      box.min.fromBufferAttribute(g.attributes.position, all[k]).y = -crest;
      box.max.fromBufferAttribute(g.attributes.position, all[k + 4]).y = crest;
      if (frustum.intersectsBox(box)) ok(kept.has(all[k]), 'a crest or trough might enter this cell');
    }
    const version = g.index.version;
    effects.update(3, camera, {cullWater: true});
    equal(g.index.version, version);
    camera.lookAt(2, 20, 3);
    effects.update(2, camera, {cullWater: true});
    equal(g.drawRange.count, 0);
    deepEqual(effects.sampleWater('lake', 28, 17), point);
    deepEqual(waterData(effects), sea);
    effects.update(2, camera);
    equal(g.drawRange.count, Infinity);
    deepEqual(g.index.array, all);
  }
});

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

test('the optional glint tracks a unit light direction and leaves waves and authored sky intact', t => {
  const {effects, camera, dispose} = scene({id: 'lake', kind: 'water', horizonColor: '#884421'});
  t.after(dispose);
  effects.update(2, camera);
  const before = waterData(effects), point = effects.sampleWater('lake', 1, 0);
  let uniforms;
  effects.object.traverse(child => {
    if (child.material?.defines?.FX_WATER_LIGHT) uniforms = child.material.uniforms;
  });
  equal(uniforms.uWaterLight.value.w, -1);
  effects.setWaterLight([.6, .8, 0], [.35, .22, .10], .18);
  deepEqual(uniforms.uWaterDirection.value.toArray(), [.6, .8, 0]);
  deepEqual(uniforms.uWaterLight.value.toArray(), [.35, .22, .10, .18]);
  throws(() => effects.setWaterLight([2, 0, 0], [1, 1, 1]), TypeError);
  throws(() => effects.setWaterLight([1, 0, 0], [1, NaN, 1]), TypeError);
  throws(() => effects.setWaterLight([1, 0, 0], [1, 1, 1], -1), TypeError);
  deepEqual(uniforms.uWaterLight.value.toArray(), [.35, .22, .10, .18]);
  deepEqual(waterData(effects), before);
  deepEqual(effects.sampleWater('lake', 1, 0), point);
  effects.setWaterLight(null);
  equal(uniforms.uWaterLight.value.w, -1);
});

test('moving water uses a borrowed upper-hemisphere texture and per-sheet colour overrides', t => {
  const {effects, camera, dispose} = scene({id: 'lake', kind: 'water', horizonColor: '#884421', windDirection: 90});
  const env = new DataTexture(new Uint8Array([0, 0, 255, 255]), 1, 1);
  let released = 0, uniforms;
  env.addEventListener('dispose', () => released++);
  t.after(() => { dispose(); env.dispose(); });
  effects.object.traverse(child => {
    if (child.material?.defines?.FX_WATER_LIGHT) uniforms = child.material.uniforms;
  });
  effects.update(2, camera);
  const before = waterData(effects), point = effects.sampleWater('lake', 1, 0);
  equal(uniforms.uWaterHasEnvironment.value, false);
  deepEqual(uniforms.uWaterOverrides.value.toArray(), [0, 1]);
  ok(Math.abs(uniforms.uWaterWind.value.x) < 1e-8);
  equal(uniforms.uWaterWind.value.y, 1);
  effects.setWaterLight([0, 1, 0], [.35, .22, .10]);
  effects.setWaterEnvironment(env);
  equal(uniforms.uWaterHasEnvironment.value, true);
  throws(() => effects.setWaterEnvironment(new CubeTexture()), TypeError);
  throws(() => effects.setWaterEnvironment({}), TypeError);
  equal(uniforms.uWaterEnvironment.value, env);
  deepEqual(waterData(effects), before);
  deepEqual(effects.sampleWater('lake', 1, 0), point);
  effects.setWaterEnvironment(null);
  equal(uniforms.uWaterHasEnvironment.value, false);
  equal(uniforms.uWaterEnvironment.value, null);
  effects.setWaterEnvironment(env);
  dispose();
  equal(uniforms.uWaterEnvironment.value, null);
  equal(released, 0);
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

test('whitewater history backtraces the same prescribed train at every wind angle', t => {
  for (const windDirection of [-104, 0, 58, 90]) {
    const spec = {id: 'bay', kind: 'water', waveLength: 18, waveSpeed: .74, waveHeight: 1, windDirection, foam: .85};
    const {effects, camera, dispose} = scene(spec);
    t.after(dispose);
    let u;
    effects.object.traverse(child => {
      if (child.material?.defines?.FX_WATER_LIGHT) u = child.material.uniforms;
    });
    const k = 2 * Math.PI / spec.waveLength, omega = Math.sqrt(9.81 * k) * spec.waveSpeed;
    const wind = windDirection * Math.PI / 180, velocity = .052 * omega / k;
    const waves = wavesOf(spec), x = -6.5, z = 2.2;
    for (const time of [14.3, 0, 321.2, 14.3]) {
      effects.update(time, camera);
      for (const [j, lag] of [.4, 1.05, 2.1].entries()) {
        const age = lag / omega;
        let direct = 0, rotated = 0;
        for (const [i, [kx, kz, a, phase]] of waves.entries()) {
          const length = Math.hypot(kx, kz);
          const turn = kx * x + kz * z + u.uWaves.value[i].w;
          rotated += length * a * (Math.sin(turn) * u.uBreakCos.value[i].getComponent(j)
            - Math.cos(turn) * u.uBreakSin.value[i].getComponent(j));
          direct += length * a * Math.sin(kx * (x + Math.cos(wind) * velocity * age)
            + kz * (z + Math.sin(wind) * velocity * age) + phase + (time - age) * spec.waveSpeed * Math.sqrt(9.81 * length));
        }
        ok(Math.abs(direct - rotated) < 1e-10);
      }
    }
  }
});

test('Nadir advection and a swimming wake share the moving water chart without editing the mesh', async t => {
  const {connectSeaFlow} = await import('../examples/descent/sea-flow.js');
  const {effects, camera, dispose} = scene({id: 'sea', kind: 'water', size: [80,80], segments: 72});
  t.after(dispose);
  const flow = connectSeaFlow(effects, 'sea', -50, -75);
  const at = t => effects.sampleWaterAt('sea', 1, 0, t);
  const s = at(600), h = .00001;
  ok(Math.hypot(s.driftX, s.driftZ) > .001);
  ok(Math.hypot(s.currentX - s.driftX, s.currentZ - s.driftZ) > .001);
  ok(Math.abs((at(600+h).height - at(600-h).height)/(2*h) - s.verticalVelocity) < 1e-6);
  effects.update(600, camera);
  let u;
  effects.object.traverse(child => {
    if (child.material?.defines?.FX_WATER_LIGHT) u = child.material.uniforms;
  });
  equal(u.uWaterWake.value, null);
  for (let i=0; i<=60; i++) flow.update(599+i/60, i/60, 0, 0, .8, 1, 1);
  deepEqual(effects.sampleWater('sea', 1, 0), s);
  const texture = u.uWaterWake.value;
  ok(texture.image.data.some((value, i) => i%4===0 && Math.abs(value)>.001));
  ok(texture.image.data.some((value, i) => i%4===3 && value>.01));
  let released = 0;
  texture.addEventListener('dispose', () => released++);
  flow.dispose();
  equal(released, 1);
  equal(u.uWaterWake.value, null);
  equal(at(600).driftX, 0);
});
