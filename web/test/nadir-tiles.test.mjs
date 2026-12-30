import {test} from 'node:test';
import {deepEqual, equal, notEqual, ok, throws} from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createGeneration} from '../src/generation.js';
import {createTerrainTiles} from '../src/terrain.js';
import {worldFrame} from '../examples/descent/world.js';

const wasm = await WebAssembly.compile(await readFile(new URL('../build/generation.wasm', import.meta.url)));
const request = {recipe: {source: 'nadir'}, x: -1, z: -1, cells: 64, cellSize: .5,
  coarseView: true, heightOrder: 'column-major'};

test('checked tiles replay the landing field from Nadir including submerged and polar charts', async () => {
  const solver = await createGeneration(wasm), raw = await createTerrainTiles(wasm);
  const keys = new Set();
  for (const [latitude, longitude] of [[0, 0], [31, 20], [-50, -45], [56, 84], [-89.99, 169.731]]) {
    const site = worldFrame(latitude, longitude), datum = Math.max(0, site.height(0, 0));
    const input = {...request, recipe: {source: 'nadir', latitude, longitude}};
    const {receipt, ...tile} = solver.generateTile(input);
    equal(receipt.samples, 4225);
    equal(receipt.triangles, 8192);
    equal(receipt.key, solver.tileKey(input));
    deepEqual(tile, raw.generateTile(input));
    keys.add(tile.key);
    for (let i = 0; i < receipt.samples; i++) {
      const x = tile.positions[3*i], z = tile.positions[3*i+2];
      const y = Math.fround(site.height(x, z) - datum);
      equal(tile.positions[3*i+1], y);
      equal(tile.heights[(i%65)*65+Math.floor(i/65)], y);
    }
  }
  equal(keys.size, 5);
  solver.dispose();
  raw.dispose();
});

test('terrain sources can be interleaved, rejected, and revisited without changing seams', async () => {
  const solver = await createGeneration(wasm);
  const west = solver.generateTile(request);
  const flat = solver.generateTile({...request, recipe: {base: 1, amplitude: 0}});
  notEqual(flat.key, west.key);
  equal(flat.maxHeight, 1);
  for (const invalid of [{latitude: NaN}, {longitude: 181}, {latitude: -91}, {longitude: Infinity}])
    throws(() => solver.generateTile({...request, recipe: {source: 'nadir', ...invalid}}), RangeError);
  throws(() => solver.recipeFingerprint({source: 'nadir', latitude: 92}), /latitude.*-90.*90/);
  throws(() => solver.recipeFingerprint({source: 'nadir', seed: 1}), TypeError);
  throws(() => solver.recipeFingerprint({source: 'nadir', latitude: '23'}), TypeError);
  const east = solver.generateTile({...request, x: 0});
  deepEqual(west, solver.generateTile(request));
  const coarse = solver.generateTile({...request, lod: 1});
  for (let j = 0; j < 65; j++) {
    for (const key of ['positions', 'normals']) {
      const a = 3 * (65*j + 64), b = 3 * 65*j;
      deepEqual(west[key].slice(a, a+3), east[key].slice(b, b+3));
    }
    if (j % 2 === 0) equal(west.heights[j], coarse.heights[j/2]);
  }
  ok(west.coarseError > 0);
  solver.dispose();
});
