// What liquids cost, on the machine that runs this, named in the report: a
// tick of the tray and of what it is made of, of a basin, of a liquid resolved
// in every direction, and the meshes that a renderer is handed. `--budget`
// compares it with the thresholds written below before the run they judge:
// over one of them, the exit code is 1. The tray natively:
//   cargo run --release -p this-3d-liquid --example liquid_cost
import {createFilm} from '@this-rs/3d/film';
import {filmVolumeMesh} from '@this-rs/3d/film-scene';
import {createPorousMedium} from '@this-rs/3d/porous-medium';
import {createShallowWater2D} from '@this-rs/3d/shallow-water-2d';
import {breaker} from '../support/free-surface-study.mjs';
import {durations, machine} from '../support/machine.mjs';
import {SPILL, tankRecipe, trayRecipe as fine} from '../support/spill-recipe.mjs';
import {trayRecipe as first} from '../support/tray-recipe.mjs';

// Median milliseconds, fixed on 2026-12-23 for the profile "GitHub-hosted ubuntu-latest, Node 24" before it ever ran
// this: about four times what a two-core virtual machine (Node 22) had taken.
const BUDGET = {'first order, tray 24x12': .5, 'tray 24x12x8': 2, 'tray 48x24x16': 25, 'basin 64x64': 13, 'free surface 64x64': 100, 'tank 6x6x12': 180, 'mesh of the film 48x24': 1};
const rows = [];
/** Median and 95th centile of what `work` takes, in milliseconds; the first `warm` also compile. */
function row(what, count, warm, work) {
  const took = [];
  for (let k = 0; k < count; k++) { const started = performance.now(); work(k); took.push(performance.now() - started); }
  rows.push({what, milliseconds: durations(took, warm)});
}
// From 100 s on: wet all over, and drinking.
for (const nx of [24, 48]) {
  const {port} = first({nx, ny: nx / 2});
  while (port.time < 100) port.advance(port.tick);
  row(`first order, tray ${nx}x${nx / 2}`, 400, 100, () => port.advance(port.tick));
}
for (const nx of [24, 48]) {
  const net = fine({nx}), size = `${nx}x${nx / 2}x${nx / 3}`;
  while (net.time < 100) net.advance(net.tick);
  row('tray ' + size, 200, 20, () => net.advance(net.tick));
  const film = createFilm({format: 'this.film/1', nx, ny: nx / 2, length: SPILL.length, width: SPILL.width, slope: SPILL.slope, viscosity: SPILL.nu, inflow: SPILL.feed, outlet: {from: .1, to: .2}});
  for (let k = 0; k < 200; k++) film.advance(.5);
  row('film ' + size, 200, 20, () => film.advance(.1));
  const slab = createPorousMedium({format: 'this.porous-medium/1', nx, ny: nx / 2, dx: SPILL.length / nx, dy: 2 * SPILL.width / nx, footprint: {points: [[.25, .1], [.35, .1], [.35, .2], [.25, .2]]}, thickness: 2e-3, layers: nx / 3, porosity: .5, permeability: 1e-12,
    viscosity: SPILL.nu * SPILL.density, density: SPILL.density, gravity: [1.7034887, 0, -9.6609637], closure: {kind: 'brooks-corey', entry: 3000, lambda: 2}});
  row('porous slab ' + size, 200, 20, () => slab.advance(.1, {top: {pressure: 10}}));
  row(`mesh of the film ${nx}x${nx / 2}`, 300, 100, () => filmVolumeMesh(film, {normals: true}));
}
{
  const nx = 64, depth = Array.from({length: nx * nx}, (_, c) => .2 + .02 * Math.cos(c % nx / 8) * Math.cos(Math.floor(c / nx) / 8));
  const basin = createShallowWater2D({nx, nz: nx, dx: .05, dz: .05, boundary: 'reflecting', depth, order: 2});
  row(`basin ${nx}x${nx}`, 200, 40, () => basin.advance(1 / 60));
}
for (const n of [64, 128]) {
  const wave = breaker(n, {tension: .072});
  wave.advance(.5);
  let steps = 0;
  row(`free surface ${n}x${n}`, 60, 10, () => { steps += wave.advance(.004).steps; });
  rows.at(-1).steps = steps;
}
{
  const n = 32, cells = Array.from({length: n ** 3}, (_, c) => c % n < 12 && Math.floor(c / n) % n < 19 && c < 16 * n * n ? 1 : 0);
  const {createFreeSurface} = await import('@this-rs/3d/free-surface');
  const block = createFreeSurface({format: 'this.free-surface/1', nx: n, ny: n, nz: n, cell: 1 / n, slip: true, liquid: {density: 1000, viscosity: 1e-3}, tension: .072, fill: cells});
  block.advance(.15);
  row(`free surface ${n}x${n}x${n}`, 12, 2, () => block.advance(.004));
  row(`its skin ${n}x${n}x${n}`, 20, 5, () => block.surface({closed: true}));
}
{
  const net = tankRecipe({}), given = {given: {tray: {inflow: 4e-5}}};
  while (net.time < 2) net.advance(net.tick, given);
  row('tank 6x6x12', 40, 5, () => net.advance(net.tick, given));
}
console.log(JSON.stringify({machine: machine(), unit: 'ms', rows}, null, 1));
if (process.argv.includes('--budget')) {
  const over = Object.entries(BUDGET).filter(([what, most]) => !(rows.find(own => own.what === what)?.milliseconds.p50 <= most));
  for (const [what, most] of over) console.error(`${what}: ${rows.find(own => own.what === what)?.milliseconds.p50} ms, over ${most}`);
  if (over.length) process.exit(1);
  console.log('Liquid cost: within its budget.');
}
