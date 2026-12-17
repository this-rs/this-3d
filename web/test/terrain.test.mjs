import test from 'node:test';
import {deepEqual, equal, notEqual, ok, rejects, throws} from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {Worker} from 'node:worker_threads';
import RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import {createTerrainTiles, defaultReliefRecipe, terrainTileTransferList} from '@this-rs/3d/terrain';

const bytes = await readFile(new URL('../build/terrain.wasm', import.meta.url));
const terrain = await createTerrainTiles(bytes);

// The recipe, key and digests of crates/world/tests/terrain_tile.rs: the
// constants below are the ones the native suite pins.
const full = {
  seed: 20_261_217, base: 12, amplitude: 240, wavelength: 900, octaves: 7, ridge: 0.6,
  terraceStep: 18, terraceStrength: 0.7, cliffHeight: 45, cliffWavelength: 1300, cliffSharpness: 0.9,
};
const FULL_FINGERPRINT = '2a5adeed5fb4e403';
const DEFAULT_FINGERPRINT = '1e64adbc167beaa2';
const FULL_KEY = '2a5adeed5fb4e403:0000000001352961:1:64:4000000000000000:-3:5';
const FINE_DIGEST = 9_676_054_228_811_187_739n;
const COARSE_DIGEST = 7_843_264_431_106_407_427n;
const request = (x, z, lod = 0) => ({recipe: full, x, z, cells: 64, cellSize: 2, lod});

/** FNV-1a over the bytes of positions, normals, indices and heights, as Rust `TerrainTile::digest`. */
function digest(tile) {
  let hash = 0xcbf29ce484222325n;
  for (const view of [tile.positions, tile.normals, tile.indices, tile.heights])
    for (const byte of new Uint8Array(view.buffer, view.byteOffset, view.byteLength))
      hash = BigInt.asUintN(64, (hash ^ BigInt(byte)) * 0x100000001b3n);
  return hash;
}
const bits = (view, index, width = 3) =>
  [...new Uint32Array(view.buffer, view.byteOffset + 4 * width * index, width)];

test('the module is self-contained and its ABI is checked', async () => {
  deepEqual(WebAssembly.Module.imports(await WebAssembly.compile(bytes)), []);
  await rejects(createTerrainTiles(bytes.buffer), /bytes or a WebAssembly.Module/);
  await rejects(createTerrainTiles(Uint8Array.of(0, 97, 115, 109, 1, 0, 0, 0)), /ABI/);
  const shared = await createTerrainTiles(await WebAssembly.compile(bytes));
  equal(shared.tileKey(request(-3, 5)), FULL_KEY);
  shared.dispose();
  throws(() => shared.tileKey(request(-3, 5)), /disposed/);
});

test('a recipe has the native fingerprint, and it is part of every tile key', () => {
  equal(terrain.recipeFingerprint(full), FULL_FINGERPRINT);
  equal(terrain.recipeFingerprint({}), DEFAULT_FINGERPRINT);
  equal(terrain.recipeFingerprint({...defaultReliefRecipe}), DEFAULT_FINGERPRINT);
  equal(terrain.recipeFingerprint({...full, seed: 20_261_217n}), FULL_FINGERPRINT);
  equal(terrain.tileKey(request(-3, 5)), FULL_KEY);
  equal(terrain.generateTile(request(-3, 5)).key, FULL_KEY);

  // Same seed, one other field changed: another key for the same tile.
  const keys = new Set([FULL_KEY]);
  for (const [name, value] of Object.entries({
    base: 12.5, amplitude: 241, wavelength: 901, octaves: 8, lacunarity: 2.1, gain: 0.55,
    ridge: 0.61, terraceStep: 19, terraceStrength: 0.71, cliffHeight: 46, cliffWavelength: 1301,
    cliffSharpness: 0.91,
  })) {
    const key = terrain.tileKey({...request(-3, 5), recipe: {...full, [name]: value}});
    ok(!keys.has(key), name);
    ok(key.includes(':0000000001352961:'), 'the seed is unchanged');
    keys.add(key);
  }
  notEqual(terrain.recipeFingerprint({...full, seed: 2}), FULL_FINGERPRINT);
  notEqual(terrain.recipeFingerprint({seed: 2n ** 64n - 1n}), terrain.recipeFingerprint({seed: 2n ** 63n}));
  // A level is the level 0 of the tile with larger cells: same data, same key.
  equal(terrain.tileKey(request(-3, 5, 2)), terrain.tileKey({...request(-3, 5), cells: 16, cellSize: 8}));
  notEqual(terrain.tileKey(request(-3, 5, 2)), FULL_KEY);
});

test('a tile is bit-identical to the native one', () => {
  const fine = terrain.generateTile(request(-3, 5));
  equal(digest(fine), FINE_DIGEST);
  deepEqual([fine.cells, fine.cellSize, fine.size, fine.lod, fine.heightOrder], [64, 2, 128, 0, 'row-major']);
  deepEqual([fine.positions.length, fine.normals.length, fine.indices.length, fine.heights.length],
    [65 * 65 * 3, 65 * 65 * 3, 64 * 64 * 6, 65 * 65]);
  equal('coarseIndices' in fine, false);
  const coarse = terrain.generateTile({...request(40, -17, 2), heightOrder: 'column-major', coarseView: true});
  equal(digest(coarse), COARSE_DIGEST);
  deepEqual([coarse.cells, coarse.cellSize, coarse.size], [16, 8, 128]);
  ok(coarse.coarseIndices.length > 0 && coarse.coarseIndices.length < coarse.indices.length);
  ok(coarse.coarseError > 0 && Number.isFinite(coarse.coarseError));
  // The earlier tile was copied out: generating another one did not touch it.
  equal(digest(fine), FINE_DIGEST);

  let [low, high] = [Infinity, -Infinity];
  for (let n = 0; n < fine.heights.length; n++) {
    equal(fine.heights[n], fine.positions[3 * n + 1]);
    [low, high] = [Math.min(low, fine.heights[n]), Math.max(high, fine.heights[n])];
  }
  deepEqual([fine.minHeight, fine.maxHeight], [low, high]);
  // World-space lattice positions, upward winding, unit normals.
  deepEqual([...fine.positions.slice(0, 3)].map((v, i) => i === 1 || v), [-384, true, 640]);
  deepEqual([fine.positions.at(-3), fine.positions.at(-1)], [-256, 768]);
  // Each cell is split from (i + 1, j) to (i, j + 1), as a Rapier height field splits it.
  deepEqual([...fine.indices.slice(0, 6)], [0, 65, 1, 1, 65, 66]);
  for (let n = 0; n < 65 * 65; n++) {
    const [x, y, z] = fine.normals.subarray(3 * n, 3 * n + 3);
    ok(Math.abs(Math.hypot(x, y, z) - 1) < 1e-6 && y > 0);
  }
});

test('separately generated neighbours share bit-identical borders at every level', () => {
  let compared = 0;
  for (const lod of [0, 1, 3]) {
    const side = 64 / 2 ** lod + 1;
    for (let k = 0; k < 6; k++) {
      const [x, z] = [(k * 37) % 4001 - 2000, (k * 91) % 3001 - 1500];
      // Any order, with unrelated tiles generated in between.
      const south = terrain.generateTile(request(x, z + 1, lod));
      const here = terrain.generateTile(request(x, z, lod));
      terrain.generateTile({...request(k, -k), recipe: {seed: k}});
      const east = terrain.generateTile(request(x + 1, z, lod));
      for (let i = 0; i < side; i++) {
        for (const name of ['positions', 'normals']) {
          deepEqual(bits(here[name], i * side + side - 1), bits(east[name], i * side));
          deepEqual(bits(here[name], (side - 1) * side + i), bits(south[name], i));
        }
        compared += 2;
      }
    }
  }
  equal(compared, 6 * 2 * (65 + 33 + 9));
  // A coarser level keeps level-0 samples: no vertex of it floats off the fine surface.
  const fine = terrain.generateTile(request(-3, 5));
  const coarse = terrain.generateTile(request(-3, 5, 3));
  for (let j = 0; j < 9; j++)
    for (let i = 0; i < 9; i++)
      deepEqual(bits(coarse.positions, j * 9 + i), bits(fine.positions, j * 8 * 65 + i * 8));
});

test('every buffer owns its memory and survives a transfer from a Worker', async () => {
  const tile = terrain.generateTile({...request(-3, 5), coarseView: true});
  const buffers = terrainTileTransferList(tile);
  equal(buffers.length, 5);
  equal(new Set(buffers).size, 5);
  for (const name of ['positions', 'normals', 'indices', 'heights', 'coarseIndices']) {
    equal(tile[name].byteOffset, 0);
    equal(tile[name].byteLength, tile[name].buffer.byteLength);
  }
  equal(terrainTileTransferList(terrain.generateTile(request(0, 0))).length, 4);
  const moved = structuredClone(tile, {transfer: buffers});
  equal(tile.positions.length, 0);
  equal(digest(moved), FINE_DIGEST);

  // As the host of docs/terrain-web.md: a Worker owns the kernel and posts tiles.
  const worker = new Worker(new URL('./fixtures/terrain-worker.mjs', import.meta.url),
    {workerData: {module: await WebAssembly.compile(bytes)}});
  try {
    const next = () => new Promise((resolve, reject) => {
      worker.once('message', resolve);
      worker.once('error', reject);
    });
    equal(await next(), 'ready');
    worker.postMessage(request(-3, 5));
    const posted = await next();
    equal(posted.key, FULL_KEY);
    equal(digest(posted), FINE_DIGEST);
  } finally {
    await worker.terminate();
  }
});

test('the heights and the triangles are one surface inside every cell, across seams, at every level', async () => {
  await RAPIER.init();
  const down = {x: 0, y: -1, z: 0};
  let state = 20261217;
  const random = () => (state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 2 ** 32;
  for (let lod = 0; lod <= 6; lod++) {
    // Three tiles around the corner (-256, 640): two seams and the point where they meet.
    const tiles = [[-3, 5], [-2, 5], [-3, 4]].map(([x, z]) => terrain.generateTile({...request(x, z, lod), heightOrder: 'column-major'}));
    const {cells, cellSize, size} = tiles[0];
    const fields = new RAPIER.World({x: 0, y: 0, z: 0}), meshes = new RAPIER.World({x: 0, y: 0, z: 0});
    for (const tile of tiles) {
      fields.createCollider(RAPIER.ColliderDesc.heightfield(cells, cells, tile.heights, {x: size, y: 1, z: size})
        .setTranslation((tile.x + 0.5) * size, 0, (tile.z + 0.5) * size));
      meshes.createCollider(RAPIER.ColliderDesc.trimesh(tile.positions, tile.indices));
    }
    fields.step(); meshes.step();
    const height = (world, x, z) => {
      const hit = world.castRay(new RAPIER.Ray({x, y: 1000, z}, down), 2000, true);
      return hit ? 1000 - hit.timeOfImpact : null;
    };
    // The middle of a cell on the other diagonal, from the four corners: what a
    // mesh split the other way would show there.
    const corner = (tile, i, j) => tile.heights[i * (cells + 1) + j];
    let worst = 0, apart = 0, probes = 0;
    for (let n = 0; n < 2500; n++) {
      // Inside the L the three tiles cover, away from its outer border.
      let [x, z] = [-384 + random() * 256, 512 + random() * 256];
      if (x > -256 && z < 640) continue;
      const kind = n % 5;
      if (kind === 0) x = -256;                                      // on the seam between -3,5 and -2,5
      else if (kind === 1) z = 640;                                  // on the seam between -3,5 and -3,4
      else if (kind === 2) [x, z] = [x, z].map(v => (Math.floor(v / cellSize) + 0.5) * cellSize); // a cell centre
      else if (kind === 3) x = Math.round(x / cellSize) * cellSize;  // on a lattice line
      // Keep off the outer border of the L, where a vertical ray may graze past the last triangle.
      if (x <= -383.5 || x >= -128.5 || z <= 512.5 || z >= 767.5 || (x >= -256 && z <= 640)) continue;
      const [field, mesh] = [height(fields, x, z), height(meshes, x, z)];
      ok(field !== null && mesh !== null, `lod ${lod}: a hole at ${x}, ${z}`);
      worst = Math.max(worst, Math.abs(field - mesh));
      probes++;
      if (kind === 2 && x < -256 && z > 640) {
        const [i, j] = [Math.floor((x + 384) / cellSize), Math.floor((z - 640) / cellSize)];
        apart = Math.max(apart, Math.abs((corner(tiles[0], i, j) + corner(tiles[0], i + 1, j + 1)) / 2 - field));
      }
    }
    ok(probes > 900, `lod ${lod}: ${probes} probes`);
    ok(worst < 1e-3, `lod ${lod}: the mesh and the height field are ${worst} m apart`);
    ok(apart > 0.05, `lod ${lod}: the probes can tell the two diagonals apart (${apart} m)`);
    fields.free(); meshes.free();
  }
});

test('a tile becomes a Three geometry without a copy', () => {
  const tile = terrain.generateTile(request(-3, 5, 1));
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(tile.positions, 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(tile.normals, 3));
  geometry.setIndex(new THREE.BufferAttribute(tile.indices, 1));
  equal(geometry.getAttribute('position').array, tile.positions);
  equal(geometry.getAttribute('position').count, 33 * 33);
  equal(geometry.getIndex().count, 32 * 32 * 6);
  geometry.computeBoundingBox();
  const [x0, z0] = [tile.x * tile.size, tile.z * tile.size];
  deepEqual(geometry.boundingBox.min.toArray(), [x0, tile.minHeight, z0]);
  deepEqual(geometry.boundingBox.max.toArray(), [x0 + tile.size, tile.maxHeight, z0 + tile.size]);
  // The winding faces +y: a ray from above hits the front of the mesh.
  const mesh = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial());
  const from = new THREE.Vector3(x0 + 50.5, 1000, z0 + 70.25);
  const hits = new THREE.Raycaster(from, new THREE.Vector3(0, -1, 0)).intersectObject(mesh);
  equal(hits.length, 1);
  ok(hits[0].point.y >= tile.minHeight && hits[0].point.y <= tile.maxHeight);
});

test('malformed and out-of-range requests are refused with the field to correct', () => {
  const ok0 = request(0, 0);
  const refused = (patch, type, pattern) => {
    throws(() => terrain.generateTile({...ok0, ...patch}), {name: type, message: pattern});
    throws(() => terrain.tileKey({...ok0, ...patch}), {name: type, message: pattern});
  };
  for (const [patch, pattern] of [
    [{cells: 0}, /`cells` must be an integer in 1\.\.=256/],
    [{cells: 257}, /`cells`/],
    [{cells: 64.5}, /`cells` must be a non-negative integer/],
    [{cellSize: 0}, /`cellSize` must be in 0\.001\.\.=10000 metres/],
    [{cellSize: NaN}, /`cellSize`/],
    [{cellSize: 10000.5}, /`cellSize`/],
    [{lod: 9}, /`lod` must be in 0\.\.=8/],
    [{lod: -1}, /`lod` must be a non-negative integer/],
    [{cells: 100, lod: 3}, /`cells` a multiple of 2\^lod/],
    [{cellSize: 5000, lod: 2}, /at most 10000 metres/],
    [{x: 16384}, /`x`\/`z` out of range/],
    [{z: -16383}, /`x`\/`z` out of range/],
    [{x: 0.5}, /`x` must be an integer tile coordinate/],
    [{z: 2 ** 40}, /`z` must be an integer tile coordinate/],
    [{cellSize: 10000, x: 1600}, /within ±1e9 metres/],
    [{cells: 2, coarseView: true}, /`coarseView` needs an even number of at least 4 cells/],
    [{heightOrder: 'rows'}, /`heightOrder`/],
    [{recipe: {...full, gain: 2}}, /`gain` must be a finite number in 0\.\.=1/],
    [{recipe: {...full, octaves: 2.5}}, /`octaves` must be an integer in 1\.\.=12/],
    [{recipe: {...full, octaves: 13}}, /`octaves`/],
    [{recipe: {...full, terraceStep: -1}}, /`terraceStep` must be a finite number in 0\.\.=10000/],
    [{recipe: {...full, cliffWavelength: Infinity}}, /`cliffWavelength`/],
    [{recipe: {...full, base: NaN}}, /`base`/],
    [{recipe: {...full, seed: -1}}, /`seed`/],
    [{recipe: {...full, seed: 1.5}}, /`seed`/],
    [{recipe: {...full, seed: 2n ** 64n}}, /`seed`/],
  ]) refused(patch, 'RangeError', pattern);
  for (const [patch, pattern] of [
    [{recipe: {...full, terrace_step: 18}}, /Unknown relief recipe field `terrace_step`/],
    [{recipe: {...full, gain: '0.5'}}, /`gain` must be a number/],
    [{recipe: null}, /plain relief recipe object/],
    [{cellSize: '2'}, /`cellSize` must be a number/],
    [{coarseView: 1}, /`coarseView` must be a boolean/],
    [{level: 1}, /Unknown terrain tile request field `level`/],
  ]) refused(patch, 'TypeError', pattern);
  throws(() => terrain.generateTile(), TypeError);
  // A refusal leaves the instance usable, and the farthest tiles are served.
  equal(digest(terrain.generateTile(request(-3, 5))), FINE_DIGEST);
  for (const x of [16382, -16382]) equal(terrain.generateTile(request(x, x)).x, x);
});

test('a tile fits its time budget on wasm32', () => {
  // The workloads and the four-times margin of crates/world/tests/terrain_tile_budget.rs;
  // each time includes the copy of every buffer out of the WASM memory.
  const recipe = {octaves: 8, ridge: 0.5, terraceStep: 12, terraceStrength: 0.6, cliffHeight: 30};
  const fine = {recipe, x: -3, z: 5, cells: 128, cellSize: 2, heightOrder: 'column-major'};
  const coarse = {...fine, lod: 2, coarseView: true};
  const best = work => {
    let least = Infinity;
    for (let run = 0; run < 9; run++) {
      const start = performance.now();
      work();
      least = Math.min(least, performance.now() - start);
    }
    return least;
  };
  terrain.generateTile(fine);
  const [fineMs, coarseMs] = [best(() => terrain.generateTile(fine)), best(() => terrain.generateTile(coarse))];
  console.log(`tile budget (wasm32): 128x128 tile ${fineMs.toFixed(3)} ms (target 8 ms), ` +
    `lod 2 with coarse view ${coarseMs.toFixed(3)} ms (target 2 ms)`);
  ok(fineMs <= 4 * 8, `tile took ${fineMs} ms`);
  ok(coarseMs <= 4 * 2, `coarse tile took ${coarseMs} ms`);
});
