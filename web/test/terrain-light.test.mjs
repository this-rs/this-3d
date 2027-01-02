import test from 'node:test';
import {deepEqual, equal, ok, throws} from 'node:assert/strict';
import {bakeTerrainLight,bakeTerrainNormals} from '../src/terrain-light.js';

const overhead = {x: 0, y: 1, z: 0};
const grid = {height: () => 0, sun: overhead, size: 9, step: 1};
function texel({data, size}, x = 0, z = 0) {
  const offset = 4 * ((size * size - 1) / 2 + x + size * z);
  return [...data.subarray(offset, offset + 4)];
}

test('terrain light samples the height field once and leaves flat ground unoccluded', () => {
  let calls = 0;
  const {data, axis} = bakeTerrainLight({...grid, height: () => { calls++; return -25; }});
  equal(calls, grid.size ** 2);
  deepEqual(axis, [1 / grid.size, 0]);
  for (let k = 0; k < data.length; k += 4) {
    deepEqual([...data.subarray(k, k + 4)], [255, 255, 0, 255]);
  }
});

test('direct visibility follows the azimuth, preserves penumbra and fades out of shadow', () => {
  const wall = bakeTerrainLight({...grid, sun: {x: 0, y: 2, z: 2}, step: 2,
    centerX: 16, centerZ: -8, shadowMin: -2, shadowMax: 0,
    height: (x, z) => z === -6 && x === 14 ? 5 : 0});
  deepEqual(wall.axis, [0, 1 / 18]);
  // One texel in the +cross direction lies at x = 14. +along points towards +Z.
  deepEqual([1, 0, -1, -2].map(x => texel(wall, x, 1)[0]), [255, 0, 128, 255]);
  equal(texel(wall, 0, 0)[0], 255, 'a neighboring row must not inherit the horizon');
});

test('a single scan gives the same direct field as testing all intervening peaks', () => {
  const size = 14, step = 3, sun = {x: 4, y: 1.5, z: -3};
  const height = (x, z) => 10 * Math.cos(x * .2) + 3 * Math.sin(z * .6);
  const {data} = bakeTerrainLight({height, sun, size, step, shadowMin: -3, shadowMax: 1});
  const sample = (i, j) => {
    const u = (i + .5 - size / 2) * step, v = (j + .5 - size / 2) * step;
    return height(.8 * u + .6 * v, -.6 * u + .8 * v);
  };
  for (let j = 0; j < size; j++) {
    for (let i = 0; i < size; i++) {
      let horizon = -Infinity;
      for (let k = i + 1; k < size; k++) {
        horizon = Math.max(horizon, sample(k, j) - (k - i) * step * sun.y / 5);
      }
      const t = Math.max(0, Math.min(1, (sample(i, j) - horizon + 3) / 4));
      equal(data[4 * (j * size + i)], Math.round(255 * t * t * (3 - 2 * t)));
    }
  }
});

test('indirect light accounts for the projected area of each newly visible horizon arc', () => {
  const peak = distance => bakeTerrainLight({...grid,
    height: (x, z) => z === 0 && (x === 1 || x === 4) ? (x === 1 ? 1 : distance) : 0});
  // One of eight sectors has a flat-topped blocker at 45 degrees. Its
  // projected weight is sin²(45°) / 8 = 1/16, illuminated from overhead.
  deepEqual(texel(peak(0)), [255, 239, 16, 255]);
  deepEqual(texel(peak(4)), texel(peak(0)), 'a second peak hidden behind the first contributes nothing');
  const bowl = bakeTerrainLight({...grid, height: Math.hypot});
  ok(Math.abs(texel(bowl)[1] - 127.5) <= .5, 'a 45 degree horizon hides half of the sky');
  for (let k = 0; k < bowl.data.length; k += 4) {
    ok(bowl.data[k + 1] + bowl.data[k + 2] <= 255);
  }
});

test('a shadowed surface obscures sky without bouncing sunlight', () => {
  const field = bakeTerrainLight({...grid, sun: {x: 1, y: .5, z: 0},
    height: (x, z) => z === 0 && (x === 1 || x === 3) ? x : 0});
  equal(texel(field, 1)[0], 0);
  // The farther caster shades the first peak without rising above its horizon.
  deepEqual(texel(field).slice(1), [239, 0, 255]);
});

test('the terrain light baker rejects invalid domains before producing a map', () => {
  for (const change of [{size: 1}, {size: 2.5}, {step: 0}, {shadowMin: 1}, {centerZ: Infinity},
    {height: () => NaN}, {height: () => 1e40}, {sun: {x: 0, y: 0, z: 0}}, {sun: {x: 1, y: -1, z: 1}}]) {
    throws(() => bakeTerrainLight({...grid, ...change}), RangeError);
  }
  throws(() => bakeTerrainLight({...grid, height: 0}), TypeError);
});

test('filtered terrain normals have constant slope on a plane, including outer pixels',()=>{
  const a=bakeTerrainNormals({height:(x,z)=>2*x-z,size:5,step:3});
  const expected=Uint8Array.of(24,180,180,128);
  for(let i=0;i<a.length;i+=4)deepEqual(a.slice(i,i+4),expected);
  const b=bakeTerrainNormals({height:(x,z)=>x*x+z*z,size:3,step:1});
  ok(b[4*4+3]<128);
  throws(()=>bakeTerrainNormals({height:()=>NaN,size:3,step:1}),RangeError);
});
