import test from 'node:test';
import {deepEqual, equal, ok, rejects, throws} from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {BufferAttribute, Data3DTexture, FloatType, RedFormat} from 'three';
import {createFluid3D} from '@this-rs/3d/fluid3d';

const bytes = await readFile(new URL('../build/fluid3d.wasm', import.meta.url));
const kernel = await WebAssembly.compile(bytes);
const size = [4,5,6], config = {size, spacing: .5}, n = 120;
const options = {maxVelocityCorrection: 1e-6};

test('a periodic flow transports a slab into a reusable Three.js volume texture', async () => {
  const u = new Float64Array(5*5*6).fill(.5);
  const fraction = Float64Array.from({length: n}, (_, i) => Number(i % 4 === 3));
  const flow = await createFluid3D(bytes, {...config, u, fraction});
  u.fill(0);
  fraction.fill(0);
  const velocity = new BufferAttribute(new Float32Array(3*n), 3);
  const texture = new Data3DTexture(new Float32Array(n), ...size);
  texture.type = FloatType;
  texture.format = RedFormat;
  const report = flow.advance(.25, options);
  equal(report.transportedDivergenceRms, 0);
  equal(flow.copyCellVelocities(velocity.array), velocity.array);
  equal(flow.copyFraction(texture.image.data), texture.image.data);
  for (let i = 0; i < n; i++) {
    equal(texture.image.data[i], [.25,0,0,.75][i%4]);
    deepEqual([velocity.getX(i), velocity.getY(i), velocity.getZ(i)], [.5,0,0]);
  }
  texture.dispose();
});

test('each component averages the two faces on its own staggered axis', async () => {
  const values = n => Float64Array.from({length: n}, (_, i) => i);
  const u = values(150), v = values(144), w = values(140);
  for (let j = 0; j < 30; j++) u[j*5] = u[j*5+4] = 0;
  for (let k = 0; k < 6; k++) for (let i = 0; i < 4; i++) v[k*24+i] = v[k*24+i+20] = 0;
  w.fill(0,0,20);
  w.fill(0,120);
  const flow = await createFluid3D(kernel, {...config, u,v,w, boundary: ['free','no-slip/free','no-slip']});
  const out = flow.copyCellVelocities(new Float64Array(3*n));
  for (let k = 0; k < 6; k++) for (let j = 0; j < 5; j++) for (let i = 0; i < 4; i++) {
    const cell = i+4*j+20*k, a = i+5*j+25*k, b = i+4*j+24*k;
    equal(out[3*cell], (u[a]+u[a+1])/2);
    equal(out[3*cell+1], (v[b]+v[b+4])/2);
    equal(out[3*cell+2], (w[cell]+w[cell+20])/2);
  }
  throws(() => flow.copyFraction(new Float32Array(n)), /missing fraction/);
  throws(() => flow.copyCellVelocities(new Float32Array(n)), /output buffer/);
  const report = flow.advance(.00001);
  ok(report.iterations > 0 && report.projectedDivergenceRms < 1e-8);
});

test('failed pressure solve, CFL and flux correction are atomic through the JS binding', async () => {
  const u = new Float64Array(150);
  u[1] = 1;
  const spec = {...config, u, fraction: new Float64Array(n).fill(.5)};
  const flow = await createFluid3D(kernel, spec), other = await createFluid3D(kernel, spec);
  const original = flow.state();
  throws(() => flow.advance(.1), /maxVelocityCorrection/);
  throws(() => flow.advance(10, options), /CFL/);
  throws(() => flow.advance(.01, {...options, maxIterations: 1}), /converge/);
  throws(() => flow.advance(.01, {maxVelocityCorrection: 0}), /correction/);
  throws(() => flow.advance(.01, {get viscosity() { flow.advance(.01, options); }}), /reentrant/);
  deepEqual(flow.state(), original);
  flow.state().u.fill(2);
  deepEqual(flow.advance(.01, options), other.advance(.01, options));
  deepEqual(flow.state(), other.state());
  flow.advance(.01, options);
  equal(other.state().time, .01);
});

test('grid admission, mirrored faces, wall normals and fraction bounds', async () => {
  deepEqual(WebAssembly.Module.imports(kernel), []);
  const u = new Float64Array(150);
  u[0] = 1;
  await rejects(createFluid3D(kernel, {...config, u}), /boundary/);
  u[4] = 1;
  await rejects(createFluid3D(kernel, {...config, u, boundary: ['free','free','periodic']}), /boundary/);
  await rejects(createFluid3D(kernel, {...config, size: [32,32,33]}), /budget/);
  await rejects(createFluid3D(kernel, {...config, fraction: new Float64Array(n).fill(1.1)}), /fraction/);
  await rejects(createFluid3D(kernel, {...config, w: [1]}), /w/);
  await rejects(createFluid3D(kernel, {...config, viscosity: 1}), /options/);
  const full = await createFluid3D(kernel, {size: [32,32,32], spacing: 1});
  equal(full.advance(.01).iterations, 0);
  throws(() => full.advance(.01, {maxIterations: 2**32+1}), /options/);
  throws(() => full.advance(-1), /time step/);
});
