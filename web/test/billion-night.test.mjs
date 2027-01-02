import {test} from 'node:test';
import assert from 'node:assert/strict';
import {nightEnvironment, nightPages} from '../examples/billion/night.js';

test('shadow pages fit both the WebGPU storage binding and complete texture rows', () => {
  const limits = {maxBufferSize: 1 << 28, maxStorageBufferBindingSize: 1 << 27, maxTextureDimension2D: 8192};
  assert.equal(nightPages(limits), 2048);
  assert.equal(nightPages({...limits, maxTextureDimension2D: 4096}), 1024);
  assert.equal(nightPages({...limits, maxStorageBufferBindingSize: (1 << 27) - 1}), 2016);
  assert.equal(nightPages({...limits, maxBufferSize: 1 << 26}), 1024);
  assert.equal(nightPages({...limits, maxTextureDimension2D: 16384, maxStorageBufferBindingSize: 1 << 28}), 2048);
});

test('night uses a filmic shoulder and keeps the horizon brighter than the zenith', () => {
  const {exposure, toneMapping, sky} = nightEnvironment;
  assert.equal(toneMapping, 'agx');
  assert.ok(exposure > 0 && exposure < 1);
  assert.equal(sky.mode, 'gradient');
  assert.ok(sky.zenith.every((light, k) => light > 0 && light < sky.horizon[k]));
});
