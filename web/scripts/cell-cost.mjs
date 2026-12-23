// What an open country costs, on the machine that runs this, named in the
// report: laying a tile, stepping over many, moving the frame, the
// bookkeeping of a wide view, and reading files from the disk. `--budget`
// compares it with the thresholds written below before the run they judge:
// over one of them, the exit code is 1.
import {mkdtemp, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createWorld} from '@this-rs/3d/world';
import {createCellResidency} from '@this-rs/3d/cell-residency';
import {createCellLoader} from '@this-rs/3d/cell-loader/node';
import {decodeTile, encodeTile, tileMesh} from '@this-rs/3d/cell-tiles';
import {SIZE, documentOf, groundOf, heightAt} from '../support/country-fixture.mjs';
import {durations, machine, rounded} from '../support/machine.mjs';

// Median milliseconds, fixed on 2026-12-22 for the profile "GitHub-hosted ubuntu-latest, Node 24" before it ever ran
// this: about five times what a two-core virtual machine (Node 22) had taken.
const BUDGET = {lay32: 2.5, lay64: 4, step: 12, recentre: 25, pump: 6, commit: 1.5, disk: 6};
const profile = machine(), report = {profile}, median = values => durations(values).p50;
const grid = (cells, apron, [ci, cj] = [0, 0]) => { const heights = [], step = SIZE / cells; for (let i = -apron; i <= cells + apron; i++) for (let j = -apron; j <= cells + apron; j++) heights.push(heightAt((ci - .5) * SIZE + i * step, (cj - .5) * SIZE + j * step)); return {cells: [cells, cells], size: [SIZE, SIZE], apron, heights}; };
/** The same ground as triangles: what a tile was before. */
const meshOf = ({cells: [nx, nz], size, apron, heights}) => {
  const vertices = [], triangles = [], row = nz + 1 + 2 * apron;
  for (let i = 0; i <= nx; i++) for (let j = 0; j <= nz; j++) vertices.push((i / nx - .5) * size[0], heights[(i + apron) * row + j + apron], (j / nz - .5) * size[1]);
  for (let i = 0; i < nx; i++) for (let j = 0; j < nz; j++) { const a = i * (nz + 1) + j, b = a + nz + 1; triangles.push(a, a + 1, b, a + 1, b + 1, b); }
  return {kind: 'mesh', vertices, triangles};
};

// 1. Laying a tile: the whole step in which it is born, less a step in which nothing is; and what a checkpoint keeps of it.
report.tiles = [];
for (const [cells, kind] of [[32, 'heights'], [32, 'mesh'], [64, 'heights'], [64, 'mesh'], [128, 'heights'], [128, 'mesh']]) {
  const world = await createWorld(documentOf(), {journalLimit: 0}), tile = grid(cells, 1), surface = kind === 'mesh' ? meshOf(tile) : {...tile, kind, heights: Float32Array.from(tile.heights)};
  const idle = [], births = [];
  for (let n = 0; n < 45; n++) {
    let since = performance.now(); world.step(); idle.push(performance.now() - since);
    since = performance.now(); world.step([], {spawns: [{body: 't' + n, like: 'tile', atTick: world.tick, position: [n * SIZE, 0, 0], surface}]}); births.push(performance.now() - since);
  }
  const heavy = world.checkpoint().physics.bytes.length;
  while (world.admitted().length) world.step([], {despawns: world.admitted().slice(0, 32).map(({id}) => ({body: id, atTick: world.tick}))});
  report.tiles.push({cells, kind, milliseconds: rounded(median(births) - median(idle)), kilobytes: rounded((heavy - world.checkpoint().physics.bytes.length) / 45 / 1024)});
  world.dispose();
}

// 2. Stepping: 240 bodies of every shape rolling over twenty-five tiles, over the same without an apron, and over one sheet.
const crowd = () => Array.from({length: 240}, (_, k) => ({id: 'b' + String(k).padStart(3, '0'), position: [(k % 16 - 7.5) * 6, heightAt((k % 16 - 7.5) * 6, (Math.floor(k / 16) - 7) * 6) + 1.2, (Math.floor(k / 16) - 7) * 6], mode: 'dynamic', velocity: [(k % 5 - 2) * 6, 0, (k % 7 - 3) * 4], radius: .5,
  shape: [{kind: 'sphere', radius: .5}, {kind: 'capsule', radius: .4, halfHeight: .5}, {kind: 'cylinder', radius: .5, halfHeight: .2}, {kind: 'box', halfExtents: [.5, .3, .4]}][k % 4]}));
report.steps = [];
for (const [name, tiles] of [['one sheet of triangles', [{like: 'tile', surface: meshOf({...grid(32, 0), cells: [160, 160], size: [5 * SIZE, 5 * SIZE], heights: (() => { const heights = []; for (let i = 0; i <= 160; i++) for (let j = 0; j <= 160; j++) heights.push(heightAt((i / 160 - .5) * 5 * SIZE, (j / 160 - .5) * 5 * SIZE)); return heights; })()})}]],
  ['25 tiles', null], ['25 tiles with an apron', null]]) {
  const world = await createWorld(documentOf(crowd()), {journalLimit: 0}), apron = name.endsWith('apron') ? 1 : 0, steps = [];
  world.step([], {spawns: tiles ? tiles.map(spawn => ({...spawn, body: 'ground', atTick: 0, position: [0, 0, 0]})) : Array.from({length: 25}, (_, k) => [k % 5 - 2, Math.floor(k / 5) - 2]).map(cell => ({...groundOf(cell, grid(32, apron, cell)), atTick: 0}))});
  for (let n = 0; n < 240; n++) { const since = performance.now(); world.step(); steps.push(performance.now() - since); }
  report.steps.push({name, ...durations(steps), left: [...Array(240)].filter((_, k) => world.pose('b' + String(k).padStart(3, '0'))).length});
  world.dispose();
}

// 3. Moving the frame: the step that does it, less one that does not.
report.recentring = [];
for (const [bodies, tiles] of [[1, 25], [240, 25], [240, 400]]) {
  const world = await createWorld(documentOf(crowd().slice(0, bodies)), {journalLimit: 0}), idle = [], moved = [];
  for (let n = 0; n < tiles; n += 25) world.step([], {spawns: Array.from({length: 25}, (_, k) => [k % 5 - 2 + n, Math.floor(k / 5) - 2]).map(cell => ({...groundOf(cell, grid(32, 1, cell)), atTick: world.tick}))});
  for (let n = 0; n < 45; n++) {
    let since = performance.now(); world.step(); idle.push(performance.now() - since);
    since = performance.now(); world.step([], {origin: n % 2 ? [0, 0, 0] : [300, 0, -200]}); moved.push(performance.now() - since);
  }
  report.recentring.push({bodies, tiles, milliseconds: rounded(median(moved) - median(idle))});
  world.dispose();
}

// 4. The bookkeeping of the widest view there may be, one cell further at each turn, with everything that this asks for.
{
  const residency = createCellResidency({cellSize: 10, levels: [2, 6, 12, 24], keepRadius: 25, maxResident: 2700, maxLoading: 64, maxReplacing: 64, maxBytes: {gpu: 5e7}, prepare: (_, {level}) => ({bytes: {gpu: [50_000, 12_000, 3000, 800][level]}, dispose() {}})});
  const pumps = [], still = [], commits = [];
  let tick = 0;
  for (let n = 0; n < 60; n++) { residency.pump(); await residency.settled(); residency.commit(tick++); }
  for (let n = 1; n <= 60; n++) {
    residency.focus([n * 10, 0]);
    let since = performance.now(); residency.pump(); pumps.push(performance.now() - since);
    since = performance.now(); residency.pump(); still.push(performance.now() - since);
    await residency.settled();
    since = performance.now(); residency.commit(tick++); commits.push(performance.now() - since);
    for (let k = 0; k < 3; k++) { residency.pump(); await residency.settled(); residency.commit(tick++); }
  }
  report.bookkeeping = {cells: residency.resident().length, pump: durations(pumps), again: durations(still), commit: durations(commits)};
  residency.close();
}

// 5. Files: 64 of each size from the disk, one after the other, in a worker thread; and the work done there.
report.files = [];
const folder = await mkdtemp(join(tmpdir(), 'cells-'));
try {
  for (const cells of [32, 64, 128]) {
    const tiles = Array.from({length: 64}, (_, k) => encodeTile(grid(cells, 1, [k, 0]))), work = {decode: [], mesh: []};
    await Promise.all(tiles.map((bytes, k) => writeFile(join(folder, cells + '-' + k), bytes)));
    const loader = createCellLoader({urlOf: ([k]) => pathToFileURL(join(folder, cells + '-' + k))}), waits = [];
    for (let k = 0; k < 64; k++) { const since = performance.now(), {took} = await loader.load([k, 0], {heights: true, mesh: true}); waits.push(performance.now() - since); work.decode.push(took.decode); work.mesh.push(took.mesh); }
    loader.close();
    const [some] = tiles, whole = decodeTile(some);
    report.files.push({cells, bytes: Math.round(tiles.reduce((sum, {length}) => sum + length, 0) / 64), floats: whole.heights.byteLength, vertices: tileMesh(whole).positions.byteLength / 12, wait: durations(waits), decode: median(work.decode), mesh: median(work.mesh)});
  }
} finally { await rm(folder, {recursive: true, force: true}); }

console.log(JSON.stringify(report, null, 1));
if (process.argv.includes('--budget')) {
  const seen = {lay32: report.tiles[0].milliseconds, lay64: report.tiles[2].milliseconds, step: report.steps[2].p50, recentre: report.recentring[2].milliseconds, pump: report.bookkeeping.pump.p50, commit: report.bookkeeping.commit.p50, disk: report.files[0].wait.p50};
  const over = Object.entries(BUDGET).filter(([name, limit]) => !(seen[name] <= limit)).map(([name, limit]) => `${name}: ${seen[name]} ms for ${limit}`);
  if (over.length) { console.error('Cell budget exceeded: ' + over.join('; ')); process.exit(1); }
  console.log('Cell budget: OK');
}
