// What streams say that they take, against what the process takes: run with
// `node --expose-gc`. Tiles of the open country as ground and as a view, filled
// once, then ten times elsewhere. Prints one line of JSON.
import {getHeapSpaceStatistics} from 'node:v8';
import {MeshBasicMaterial, Scene} from 'three';
import {createWorld} from '@this-rs/3d/world';
import {createCellStreams} from '@this-rs/3d/cell-publication';
import {createTileStage} from '@this-rs/3d/cell-three';
import {watchWasmMemory} from '@this-rs/3d/world-profile';
import {decodeTile, groundBytes, tileMesh} from './cell-tiles.js';
import {SIZE, documentOf, groundOf, tileFile} from './country-fixture.mjs';

const wasm = watchWasmMemory(), flush = () => new Promise(done => setImmediate(done)), {cells = 32} = JSON.parse(process.argv[2] ?? '{}');
const settle = async () => { for (let i = 0; i < 5; i++) { globalThis.gc(); await new Promise(done => setTimeout(done, 20)); } };
// Objects, and not the code that made them nor its text, which go by megabytes when nobody expects it: large objects are
// all of that kind here.
const objects = () => getHeapSpaceStatistics().filter(({space_name: name}) => /^(new|old)_space$/.test(name)).reduce((sum, {space_used_size: size}) => sum + size, 0);
const read = async () => { await settle(); return {arrays: process.memoryUsage().arrayBuffers, heap: objects()}; };
// Forty files stand for all: what is measured is what is kept of each, not where it is.
const files = Array.from({length: 40}, (_, k) => [0, 1, 2].map(level => tileFile([k, 0], level, {cells, steps: [1, 2, 4]})));
const fileOf = ([i, j], level = 0) => files[Math.abs(i * 7 + j) % 40][level];
const world = await createWorld(documentOf(), {journalLimit: 0}), stage = createTileStage({parent: new Scene(), material: new MeshBasicMaterial()});
const open = () => createCellStreams({cellSize: SIZE, recentre: {beyond: 2000},
  ground: {loadRadius: 10, keepRadius: 10, maxResident: 441, maxLoading: 64, maxPublishing: 32, prepare(cell) { const tile = decodeTile(fileOf(cell)); return {spawn: groundOf(cell, tile), bytes: {ram: groundBytes(tile)}, dispose() {}}; }},
  view: {...stage, levels: [4, 9, 14], keepRadius: 14, maxResident: 841, maxLoading: 64, maxReplacing: 64, maxPublishing: 128, prepare(cell, {level}) { const {heights, ...tile} = decodeTile(fileOf(cell, level)); return stage.visual(cell, {tile, mesh: tileMesh({...tile, heights})}, {level}); }}});
const visit = async (streams, at) => { streams.focus(at); for (let quiet = 0; quiet < 3;) { const {ground, view} = streams.pump(); await flush(); await flush(); const {ground: g, view: v} = streams.step(world); quiet = ground.loading + view.loading + g.added.length + v.added.length + g.removed.length + v.removed.length ? 0 : quiet + 1; } };
const leave = streams => { streams.close(); while (world.admitted().length) world.step([], {despawns: world.admitted().slice(0, 32).map(({id}) => ({body: id, atTick: world.tick}))}); };

// The engine's memory only grows: what the first filling adds to it is what that filling takes there. The rest is
// counted at the second, once all code is compiled and what is made once is made.
const cold = wasm.bytes(), first = open();
await visit(first, [0, 0]);
const engine = wasm.bytes() - cold;
leave(first);
const before = await read(), streams = open(), visits = [];
for (let n = 0; n <= 10; n++) {
  await visit(streams, [n * 40 * SIZE, 0]);
  if (n % 5) continue;
  const {ground, view} = streams.stats(), now = await read(), taken = {arrays: now.arrays - before.arrays, heap: now.heap - before.heap, engine};
  visits.push({tiles: [ground.resident, view.resident], told: {ground: ground.bytes.ram.resident, view: view.bytes.ram.resident, gpu: view.bytes.gpu.resident}, taken, grown: wasm.bytes() - cold - engine});
}
leave(streams);
const after = await read();
console.log(JSON.stringify({cells, visits, left: {arrays: after.arrays - before.arrays, heap: after.heap - before.heap}}));
