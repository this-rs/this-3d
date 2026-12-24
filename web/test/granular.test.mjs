// Grains in a layer, against what they do on paper and in the laboratory: a sheet that slides as a block, a dam that breaks on a
// slope (Mangeney, Heinrich and Roche 2000), a heap at its angle of repose, a column that falls apart (Lube and others 2004).
import test from 'node:test';
import {deepEqual, equal, notDeepEqual, ok, throws} from 'node:assert/strict';
import {createGranularLayer} from '@this-rs/3d/granular';
import {closed, collapse, dam, poured} from '../support/granular-study.mjs';

const near = (value, expected, most, what) => ok(Math.abs(value - expected) <= most, `${what}: ${value} instead of ${expected}, within ${most}`);
const slope = degrees => degrees * Math.PI / 180, g = 9.81;

test('a sheet of grains goes down a plane as a block does, and stops as one', () => {
  const theta = slope(30), nx = 200, dx = .05, at = 100, options = friction => ({nx, nz: 1, dx, dz: 1, depth: .02, gravity: g * Math.cos(theta), pull: [g * Math.sin(theta), 0], friction});
  const down = createGranularLayer(options(.4)), a = g * (Math.sin(theta) - .4 * Math.cos(theta));
  for (let k = 1; k <= 30; k++) { down.advance(1 / 60); near(down.state().speedX[at], a * k / 60, 1e-12, `speed after ${k} steps`); }
  // The same sheet at the same speed, on ground that holds more than it weighs: v²/2a further on, and not one bit further.
  const saved = down.checkpoint(), v = saved.speedX[at], held = createGranularLayer(options(.8)), slows = g * (.8 * Math.cos(theta) - Math.sin(theta));
  const rough = createGranularLayer({...options(.8), snapshot: {...held.checkpoint(), depth: Array(nx).fill(.02), speedX: Array.from(saved.speedX, (_, f) => f > 0 && f < nx ? v : 0)}});
  let went = 0, steps = 0; for (; rough.state().speedX[at] > 0; steps++) { went += rough.state().speedX[at] / 600; rough.advance(1 / 600); }
  near(steps / 600, v / slows, 1 / 600, 'time to stop'); near(went, v * v / (2 * slows), v / 600, 'way to stop');
});

test('a dam that breaks on a slope: nearer to the exact solution as the cells get smaller', () => {
  const found = [100, 200, 400, 800].map(cells => dam({cells}).error);
  ok(found[0] < .0125 && found[3] < .0029, `of the depth behind the dam: ${found}`);
  for (let k = 1; k < 4; k++) { const order = Math.log2(found[k - 1] / found[k]); ok(order > .6 && order < 1, `order ${order} between ${100 * 2 ** (k - 1)} and ${100 * 2 ** k} cells`); }
  // Without friction, water: the exact solution is not the same, and the grains are not on it.
  ok(dam({cells: 400, friction: 0, against: .364}).error > .02, 'the witness tells one friction from another');
});

test('what is no steeper than it may be stays where it is, to the last bit, whatever the bed; a little steeper, it goes', () => {
  const n = 48, dx = .1; let seed = 7; const r = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const waves = Array.from({length: 6}, () => [r() * 2 - 1, r() * 2 - 1, r() * 7]), top = (x, z) => waves.reduce((sum, [a, b, c]) => sum + Math.sin(a * x + b * z + c), 0);
  // The steepest place of the surface is at .55, over a bed of holes and steps; thinner than nothing, there is no ground on the bed.
  const cells = Array.from({length: n * n}, (_, c) => [(c % n) * dx * 4, Math.floor(c / n) * dx * 4]), raw = cells.map(([x, z]) => top(x, z)); let steep = 0;
  for (let k = 0; k < n - 1; k++) for (let i = 0; i < n - 1; i++) { const c = k * n + i; steep = Math.max(steep, Math.hypot(raw[c + 1] - raw[c], raw[c + n] - raw[c]) / dx, Math.hypot(raw[c + n + 1] - raw[c + n], raw[c + n] - raw[c]) / dx, Math.hypot(raw[c + 1] - raw[c], raw[c + n + 1] - raw[c + 1]) / dx, Math.hypot(raw[c + n + 1] - raw[c + n], raw[c + n + 1] - raw[c + 1]) / dx); }
  const surface = raw.map(v => 3 + v * .55 / steep), bedElevation = surface.map(v => v - (r() < .2 ? 0 : 2.5 * r())), depth = surface.map((v, c) => v - bedElevation[c]);
  const still = createGranularLayer({nx: n, nz: n, dx, depth, bedElevation, friction: .6}), before = still.state();
  equal(still.advance(1 / 60).substeps, 1); for (let k = 0; k < 300; k++) equal(still.advance(1 / 60).substeps, 0, 'nothing is worked on where nothing moves');
  deepEqual({...still.state(), time: 0}, before); equal(still.moving(), false);
  const loose = createGranularLayer({nx: n, nz: n, dx, depth, bedElevation, friction: .3}); loose.advance(1 / 60);
  notDeepEqual(loose.state().depth, before.depth);
});

test('grains poured slowly at one place stand as the cone of their angle, as wide along the cells as across them', () => {
  const {radius, expected, along, across, volume, given, after, layer, symmetry} = poured({cells: 80});
  near(radius, expected, .01 * expected, 'radius of the heap'); near(along / across, 1, .08, 'along the cells and across them');
  near(volume, given, 1e-12 * given, 'volume'); ok(symmetry < 1e-12, `the same on its eight sides: ${symmetry}`);
  // Friction brings to rest for good, and not for ever by less and less.
  ok(after < 900, `${after} steps until it was still`); const rest = layer.state(); for (let k = 0; k < 60; k++) layer.advance(1 / 60);
  deepEqual(layer.state().depth, rest.depth);
});

test('a column falls apart: its foot goes as far as it is high, at any size, and less high than wide its top does not move', () => {
  const rows = [.25, .5, 1].map(ratio => ({ratio, ...collapse({ratio, cells: 12})}));
  for (const {ratio, spread, top, lost} of rows) {
    ok(Math.abs(lost) < 1e-12, `${lost} of the volume was lost`);
    // The laboratory has 1.24 of its height, whatever the grains. A layer that is told by its depth alone goes a third further (docs/granular.md).
    ok(spread / ratio > 1.24 && spread / ratio < 1.9, `${ratio}: ${spread / ratio} of its height`); if (ratio <= .5) near(top, ratio, 1e-12, 'the top of a low one');
  }
  near(rows[2].spread / rows[1].spread, 2, .2, 'twice as high goes twice as far');
  const large = collapse({ratio: .5, cells: 12, radius: 1}); near(large.spread, rows[1].spread, 1e-9, 'ten times as large, in proportion');
});

test('over an open side grains fall, and are counted; a wall holds them', () => {
  const nx = 40, dx = .05, options = {nx, nz: 6, dx, depth: .6, friction: .5}, table = createGranularLayer({...options, open: ['+x']}), box = createGranularLayer(options), before = table.volume();
  let ticks = 0; while (table.moving() && ticks++ < 2000) table.advance(1 / 60);
  const {depth} = table.state(), left = table.left();
  near(table.volume() + left['+x'], before, 1e-12, 'what is there and what fell'); deepEqual([left['-x'], left['-z'], left['+z']], [0, 0, 0]); ok(left['+x'] > .1 * before);
  // What stays leans towards the edge, nowhere steeper than it may.
  for (let i = 0; i < nx - 1; i++) ok(depth[2 * nx + i] - depth[2 * nx + i + 1] <= .5 * dx * (1 + 1e-6), `cell ${i}`); ok(depth[2 * nx + nx - 1] <= .5 * dx * (1 + 1e-6));
  box.advance(1); deepEqual(box.state().depth, new Float64Array(6 * nx).fill(.6));
});

test('grains go from ice onto stone: each cell has its own friction', () => {
  const nx = 120, dx = .05, theta = slope(20), friction = Array.from({length: nx}, (_, i) => i < 60 ? .1 : .9), layer = createGranularLayer({nx, nz: 1, dx, dz: 1, depth: Array.from({length: nx}, (_, i) => i > 10 && i < 30 ? .04 : 0), gravity: g * Math.cos(theta), pull: [g * Math.sin(theta), 0], friction});
  let ticks = 0; while (layer.moving() && ticks++ < 3000) layer.advance(1 / 60);
  const {depth} = layer.state(); equal(layer.moving(), false);
  ok(depth.slice(0, 55).reduce((a, b) => a + b, 0) < 1e-3 * depth.reduce((a, b) => a + b, 0), 'nothing stays on the ice'); ok(depth.slice(60).reduce((a, b) => a + b, 0) > .9 * .04 * 19, 'it lies on the stone');
});

test('grains are given and taken, whole or not at all', () => {
  const layer = createGranularLayer({nx: 20, nz: 20, dx: .1, depth: .2, friction: .6}); layer.advance(1 / 60); equal(layer.moving(), false);
  const volume = layer.volume(), before = layer.checkpoint();
  for (const bad of [[{cell: 3, volume: -.01}], [{cell: 400, volume: 1}], [{cell: 3, volume: 1e-3}, {cell: 3, volume: 1e-3}], [{cell: 3, volume: NaN}], [{cell: 3, volume: 1e-3, colour: 'red'}], 'all']) throws(() => layer.advance(1 / 60, {exchange: bad}), /Invalid granular layer/);
  for (const bad of [0, -1, 61, NaN, '1']) throws(() => layer.advance(bad), /duration/);
  deepEqual(layer.checkpoint(), before, 'a refusal changes nothing');
  layer.advance(1 / 60, {exchange: [{cell: 210, volume: -.0015}, {cell: 90, volume: .004}]});
  near(layer.volume(), volume + .0025, 1e-15, 'volume'); ok(layer.moving());
  for (let k = 0; k < 400 && layer.moving(); k++) layer.advance(1 / 60);
  equal(layer.moving(), false); near(layer.volume(), volume + .0025, 1e-14, 'volume once at rest');
});

test('no grain goes under a lid; what had been on its way there is told; and it comes out from under one', () => {
  const nx = 60, dx = .05, lid = 30, options = {nx, nz: 1, dx, dz: 1, friction: 0, depth: .1}, {lids, layer} = closed({...options, at: lid});
  const saved = {...layer.checkpoint(), speedX: Array.from({length: nx + 1}, (_, f) => f > 0 && f <= lid ? .4 : 0)}, sliding = createGranularLayer({...options, snapshot: saved});
  const {stopped} = sliding.advance(1 / 600, {lids}), {depth} = sliding.state();
  equal(depth[lid], .1, 'nothing went in'); equal(sliding.state().speedX[lid], 0);
  // What moved half a cell on either side of its edge, and what came up behind in a six hundredth of a second.
  near(stopped[2 * lid], .1 * .4 * (dx + .4 / 600 / 2), 1e-6 * .002, 'what was stopped, in m³·m/s'); equal(stopped.filter(v => v !== 0).length, 1);
  const heap = closed({...options, friction: .5, depth: Array.from({length: nx}, (_, i) => i === lid ? .3 : .1), at: lid}); heap.layer.advance(1 / 60, {lids: heap.lids}); heap.layer.advance(1 / 60, {lids: heap.lids});
  ok(heap.layer.state().depth[lid] < .3, 'what is under it goes out where it is too steep');
});

test('a state that was written as text goes on to the last bit; that of another layer is refused', () => {
  const options = {nx: 40, nz: 30, dx: .05, depth: Array.from({length: 1200}, (_, c) => c % 40 < 12 ? .8 : .02), friction: .5, open: ['+x']}, one = createGranularLayer(options);
  for (let k = 0; k < 20; k++) one.advance(1 / 60);
  const text = JSON.stringify(one.checkpoint(), (_, value) => ArrayBuffer.isView(value) ? Array.from(value) : value), two = createGranularLayer({...options, snapshot: JSON.parse(text)});
  for (let k = 0; k < 40; k++) deepEqual(two.advance(1 / 60), one.advance(1 / 60));
  deepEqual(two.checkpoint(), one.checkpoint()); ok(one.moving());
  for (const other of [{friction: .6}, {open: []}, {dx: .06}, {gravity: 9.8}, {pull: [.1, 0]}]) throws(() => createGranularLayer({...options, ...other, snapshot: JSON.parse(text)}), /checkpoint/);
  for (const [name, value] of [['depth', -1], ['speedX', 'fast'], ['left', null], ['awake', [0, 0, 40, 2]], ['closed', 2]]) throws(() => createGranularLayer({...options, snapshot: {...JSON.parse(text), [name]: name === 'awake' || name === 'left' ? value : JSON.parse(text)[name].map(() => value)}}), /checkpoint/);
});

test('what no layer can be is refused by name', () => {
  const good = {nx: 8, nz: 8, dx: .1, depth: .1, friction: .6};
  for (const [bad, said] of [[{nx: 1}, /grid/], [{nz: 0}, /grid/], [{nx: 1000, nz: 1000}, /grid/], [{dx: 0}, /units/], [{gravity: -9.81}, /units/], [{depth: -.1}, /depth/], [{depth: [1, 2]}, /depth/], [{friction: undefined}, /friction/], [{friction: -1}, /friction/], [{bedElevation: Array(64).fill(NaN)}, /bedElevation/], [{pull: [1]}, /pull/], [{open: ['up']}, /open/], [{open: ['+x', '+x']}, /open/], [{colour: 'sand'}, /options/]])
    throws(() => createGranularLayer({...good, ...bad}), said);
  throws(() => createGranularLayer(null), /options/);
});
