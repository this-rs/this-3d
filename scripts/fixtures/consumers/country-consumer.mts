// An open country in an installed package: tiles written as files, read back in a worker thread, laid as ground around
// a ball that rolls away from where the world began, seen farther out at two levels, within a budget of memory.
import assert from 'node:assert/strict';
import {mkdtemp, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createCellLoader} from '@this-rs/3d/cell-loader/node';
import {createCellStreams, type CellSpawn, type CellView} from '@this-rs/3d/cell-publication';
import {createCellResidency, type CellIndex} from '@this-rs/3d/cell-residency';
import {decodeTile, encodeTile, groundBytes, skirtOf, tileMesh, type CellMesh} from '@this-rs/3d/cell-tiles';
import {createWorld, ORIGIN_LIMIT, type TickReceipt, type WorldDocument} from '@this-rs/3d/world';

const SIZE = 32, CELLS = 16, height = (x: number, z: number) => 1.5 * Math.sin(x / 19) + Math.cos(z / 23);
const grid = ([i, j]: CellIndex, cells: number, apron: number) => {
  const heights: number[] = [], step = SIZE / cells;
  for (let a = -apron; a <= cells + apron; a++) for (let b = -apron; b <= cells + apron; b++) heights.push(height((i - .5) * SIZE + a * step, (j - .5) * SIZE + b * step));
  return {cells: [cells, cells] as [number, number], size: [SIZE, SIZE] as [number, number], apron, heights};
};
const folder = await mkdtemp(join(tmpdir(), 'country-')), fileOf = ([i, j]: CellIndex, level: number) => join(folder, `${i}_${j}_${level}.t3d`);
const document: WorldDocument = {format: 'this.world/1',
  scene: {version: '2', nodes: [{id: 'tile', primitive: {kind: 'box', width: 1, height: 1, depth: 1}}, {id: 'ball', position: [0, 4, 0], primitive: {kind: 'sphere', radius: .5}}]},
  simulation: {belowWorld: -40, surfaces: [{id: 'flat', kind: 'heights', cells: [1, 1], size: [SIZE, SIZE], heights: [0, 0, 0, 0]}],
    bodies: [{id: 'tile', mode: 'fixed', activation: 'streamed', shape: {kind: 'surface', surface: 'flat'}}, {id: 'ball', mode: 'dynamic', shape: {kind: 'sphere', radius: .5}}]}};
try {
  const cells: CellIndex[] = [];
  for (let i = -3; i <= 9; i++) for (let j = -3; j <= 3; j++) cells.push([i, j]);
  await Promise.all(cells.flatMap(cell => [CELLS, CELLS / 4].map((count, level) => writeFile(fileOf(cell, level), encodeTile({...grid(cell, count, 1), skirt: skirtOf(grid(cell, CELLS, 0), [1, 4])})))));

  const loader = createCellLoader({urlOf: (cell, {level}) => pathToFileURL(fileOf(cell, level)), workers: 1});
  const world = await createWorld(document), stage = new Map<string, {mesh: CellMesh; at: readonly number[]}>();
  const view: CellView<CellMesh> = {
    show: (cell, mesh, at) => { stage.set(String(cell), {mesh, at}); }, swap: (cell, mesh, _old, at) => { stage.set(String(cell), {mesh, at}); },
    hide: cell => { stage.delete(String(cell)); }, move: (cell, mesh, at) => { stage.set(String(cell), {mesh, at}); }};
  const streams = createCellStreams<CellMesh>({cellSize: SIZE, recentre: {beyond: 48},
    ground: {loadRadius: 1, maxResident: 16, async prepare(cell, {signal}) {
      const {tile} = await loader.load(cell, {signal, heights: true});
      if (!tile.heights) throw new Error('no heights');
      const spawn: CellSpawn = {like: 'tile', surface: {kind: 'heights', cells: tile.cells, size: tile.size, apron: tile.apron, heights: tile.heights}};
      return {spawn, bytes: {ram: groundBytes(tile)}, dispose() {}};
    }},
    view: {...view, levels: [1, 3], keepRadius: 3, maxResident: 49, maxLoading: 8, maxReplacing: 4, maxBytes: {gpu: 500_000}, async prepare(cell, {signal, level = 0}) {
      const {mesh} = await loader.load(cell, {signal, level, mesh: true});
      if (!mesh) throw new Error('no mesh');
      return {visual: mesh, bytes: {gpu: mesh.positions.byteLength + mesh.normals.byteLength}, dispose() {}};
    }}});
  let receipt: TickReceipt | undefined, before = [0, 4, 0];
  for (let tick = 0; tick < 900; tick++) {
    streams.follow(world, ['ball']);
    // The ball waits for its ground.
    do { streams.pump(); await streams.settled(); } while (streams.missing().length && !streams.stats().ground.ready);
    const pose = world.pose('ball');
    assert.ok(pose, 'the ball is on the ground');
    const at = pose.position.map((v, k) => v + (world.origin[k] ?? 0)), pull = 3 * (14 - ((at[0] ?? 0) - (before[0] ?? 0)) * 60);
    before = at;
    receipt = streams.step(world, [], {wrenches: [{body: 'ball', atTick: world.tick, force: [Math.max(-20, Math.min(20, pull)), 0, -2 * (at[2] ?? 0)]}]}).receipt;
  }
  const {ground, view: seen} = streams.stats(), [x = 0, y = 0, z = 0] = before;
  assert.ok(x > 150 && Math.abs(y - .5 - height(x, z)) < .3, `the ball is at ${before}`);
  assert.ok(receipt?.origin && receipt.origin[0] > 100 && receipt.origin[0] < ORIGIN_LIMIT, 'the frame has followed');
  assert.ok(ground.failed === 0 && seen && seen.failed === 0 && (seen.bytes.gpu?.peakResident ?? Infinity) <= 500_000);
  for (const [key, {at}] of stage) assert.equal((at[0] ?? NaN) + world.origin[0], Number(key.split(',')[0]) * SIZE);
  assert.equal(stage.size, streams.published().view?.length);
  assert.deepEqual(decodeTile(encodeTile(grid([0, 0], 4, 0))).cells, [4, 4]);
  assert.equal(tileMesh(grid([0, 0], 4, 0)).positions.length, 75);
  streams.close(); loader.close(); world.dispose();
  // The bookkeeping alone, for a host with a world of its own.
  const residency = createCellResidency({cellSize: 10, loadRadius: 0, maxResident: 1, prepare: cell => ({cell, dispose() {}})});
  residency.pump(); await residency.settled();
  assert.deepEqual(residency.commit(0, ({added}) => { assert.deepEqual(added[0]?.resource.cell, [0, 0]); }).added, [{cell: [0, 0], revision: 0}]);
  residency.close();
  console.log(`Installed strict TypeScript country consumer: ${Math.round(x)} m over ground read from ${loader.stats().loaded} tiles, in a frame that followed.`);
} finally { await rm(folder, {recursive: true, force: true}); }
