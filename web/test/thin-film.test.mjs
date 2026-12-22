import {deepEqual, equal, ok, throws} from 'node:assert/strict';
import test from 'node:test';
import {validateSceneV2} from '../src/scene-schema.js';
import {createThinFilm2D, THIN_FILM_FORMAT} from '@this-rs/3d/thin-film';

const g = 9.81, nu = 1e-4, half = Math.asin(.5); // 30 degrees: sin = 0.5
const run = (film, seconds, step) => {
  let receipt;
  for (let k = 0; k < Math.round(seconds / step); k++) receipt = film.advance(step);
  return receipt;
};
const balanced = (receipt, film) => Math.abs(receipt.residual) <= 1e-11 * (film.checkpoint().initial + receipt.entered);

test('a fed film settles at the Nusselt thickness and gives back exactly what it receives', () => {
  const Q = 2e-6, W = .2;
  const film = createThinFilm2D({nx: 40, ny: 5, length: 1, width: W, slope: half, viscosity: nu,
    thickness: 1e-3, inflow: Q, outlet: {from: 0, to: W}});
  const receipt = run(film, 100, .25);
  // q = g sin(slope) h^3 / (3 nu) per unit width, so h = cbrt(3 nu Q / (W g sin(slope))).
  const nusselt = Math.cbrt(3 * nu * Q / (W * g * .5));
  ok(Math.abs(nusselt - 8.488430835e-4) < 1e-13);
  for (const h of film.thickness()) ok(Math.abs(h - nusselt) <= 1e-12 * nusselt, String(h));
  ok(Math.abs(receipt.outflow / .25 - Q) <= 1e-12 * Q);
  ok(Math.abs(receipt.inflow / .25 - Q) <= 1e-12 * Q);
  ok(balanced(receipt, film));
  ok(Math.abs(receipt.volume - nusselt * W) <= 1e-12 * nusselt * W);
  equal(receipt.tick, 400);
  equal(film.time, 100);
});

test('a draining film on a vertical wall converges to the Jeffreys profile and volume', t => {
  // With cos(slope) = 0 the model is the kinematic wave alone, whose exact
  // solution from a uniform film h0 is h = min(h0, sqrt(nu x / (g t))).
  const L = 1, W = .2, h0 = 2e-3, time = 10, errors = [], volumes = [];
  const exactVolume = W * (2 / 3) * L ** 1.5 * Math.sqrt(nu / (g * time));
  for (const nx of [50, 100, 200]) {
    const film = createThinFilm2D({nx, ny: 1, length: L, width: W, slope: Math.PI / 2, viscosity: nu,
      thickness: h0, outlet: {from: 0, to: W}});
    const receipt = run(film, time, .1), h = film.thickness();
    let error = 0, reference = 0;
    for (let i = 0; i < nx; i++) {
      const exact = Math.min(h0, Math.sqrt(nu * (i + .5) * L / nx / (g * time)));
      error += Math.abs(h[i] - exact);
      reference += exact;
    }
    errors.push(error / reference);
    volumes.push(Math.abs(receipt.volume - exactVolume) / exactVolume);
    // What left is what is missing.
    ok(balanced(receipt, film));
    ok(Math.abs(receipt.left - (h0 * L * W - receipt.volume)) <= 1e-15);
    equal(receipt.entered, 0);
  }
  const orders = [Math.log2(errors[0] / errors[1]), Math.log2(errors[1] / errors[2])];
  t.diagnostic(`L1 error ${errors.map(e => (100 * e).toFixed(2) + '%').join(', ')}; observed orders ${orders.map(o => o.toFixed(2)).join(', ')}; ` +
    `volume error ${volumes.map(e => (100 * e).toFixed(2) + '%').join(', ')}`);
  ok(errors[2] < .011 && volumes[2] < .011, String(errors));
  ok(orders.every(order => order > .75 && order < 1.1), String(orders));
  ok(orders[1] > orders[0], 'the order rises towards one as the wall singularity is resolved');

  // On a 30 degree plane the pressure term the Jeffreys profile ignores is
  // present: the solution stays within 1.5% of it, which is not a convergence claim.
  const inclined = createThinFilm2D({nx: 200, ny: 1, length: L, width: W, slope: half, viscosity: nu, thickness: h0, outlet: {from: 0, to: W}});
  const receipt = run(inclined, time, .1);
  const jeffreys = W * (2 / 3) * L ** 1.5 * Math.sqrt(nu / (g * .5 * time));
  ok(Math.abs(receipt.volume - jeffreys) / jeffreys < .015);
});

test('a level pool is exactly at rest, and a closed rectangle keeps every drop', () => {
  const nx = 80, L = .2, W = .1, slope = .2, tan = Math.tan(slope), dx = L / nx;
  // A wedge whose free surface is horizontal: dh/dx = tan(slope) where wet.
  const wedge = Float64Array.from({length: nx}, (_, i) => Math.max(0, ((i + .5) * dx - .15) * tan));
  const pool = createThinFilm2D({nx, ny: 1, length: L, width: W, slope, viscosity: nu, thickness: wedge});
  const still = run(pool, 2, .1);
  deepEqual(pool.thickness(), wedge);
  deepEqual([still.inflow, still.outflow, still.residual], [0, 0, 0]);
  // The same wedge on the opposite slope is not at rest.
  const tipped = createThinFilm2D({nx, ny: 1, length: L, width: W, slope: -slope, viscosity: nu, thickness: wedge});
  run(tipped, 2, .1);
  ok(tipped.thickness().some((h, i) => Math.abs(h - wedge[i]) > 1e-4));

  // A uniform film in a closed rectangle runs down and pools against the wall.
  const film = createThinFilm2D({nx, ny: 1, length: L, width: W, slope, viscosity: nu, thickness: 5e-4});
  const initial = 5e-4 * L * W;
  let worst = 0, receipt;
  for (let k = 0; k < 150; k++) {
    receipt = film.advance(1);
    worst = Math.max(worst, Math.abs(receipt.residual));
    deepEqual([receipt.entered, receipt.left], [0, 0]);
  }
  ok(worst <= 1e-12 * initial, String(worst));
  ok(Math.abs(receipt.volume - initial) <= 1e-12 * initial);
  const h = film.thickness();
  ok(h[0] < 5e-5 && h[nx - 1] > 4e-3, 'the top has drained and the bottom is a pool');
  // In the pool the surface is level to better than 1%.
  for (let i = nx - 6; i < nx - 1; i++) ok(Math.abs((h[i + 1] - h[i]) / dx / tan - 1) < .01, 'cell ' + i);
});

test('no gravity, no motion; a reversed slope gives the mirror image; uphill ports are refused', () => {
  const nx = 40, ny = 6, bump = (i, j) => 1e-3 + 5e-4 * Math.exp(-((i - 12) ** 2 + (j - 2) ** 2) / 8);
  const field = flip => Float64Array.from({length: nx * ny}, (_, c) => bump(flip ? nx - 1 - c % nx : c % nx, Math.floor(c / nx)));
  const make = (slope, gravity, flip) => createThinFilm2D({nx, ny, length: .4, width: .06, slope, gravity, viscosity: nu, thickness: field(flip)});
  const weightless = make(.3, 0, false), receipt = run(weightless, 5, .5);
  deepEqual(weightless.thickness(), field(false));
  deepEqual([receipt.inflow, receipt.outflow, receipt.residual, receipt.substeps], [0, 0, 0, 1]);

  const down = make(.3, g, false), up = make(-.3, g, true);
  run(down, 5, .5);
  run(up, 5, .5);
  const a = down.thickness(), b = up.thickness();
  ok(a.some((h, c) => Math.abs(h - field(false)[c]) > 1e-4), 'the film moved');
  for (let c = 0; c < nx * ny; c++) equal(a[c], b[Math.floor(c / nx) * nx + nx - 1 - c % nx], 'cell ' + c);
  // The bump travels downhill: the centre of volume along x increases.
  const centre = h => h.reduce((sum, value, c) => sum + value * (c % nx), 0) / h.reduce((sum, value) => sum + value, 0);
  ok(centre(a) > centre(field(false)) + .5);

  const options = {nx: 8, ny: 4, length: 1, width: .4, viscosity: nu, thickness: 1e-3};
  throws(() => createThinFilm2D({...options, slope: -.3, outlet: {from: 0, to: .4}}), /outlet on an edge that is not downhill/);
  throws(() => createThinFilm2D({...options, slope: 0, outlet: {from: 0, to: .4}}), /outlet on an edge that is not downhill/);
  throws(() => createThinFilm2D({...options, slope: -.3, inflow: 1e-6}), /inflow on an edge that is not uphill/);
});

test('an opening of known section: discharge balance, pooling beside it, and openings the grid cannot hold', () => {
  const Q = 2e-6, W = .24, w = .08, nx = 30, ny = 12;
  const make = outlet => createThinFilm2D({nx, ny, length: .3, width: W, slope: half, viscosity: nu, thickness: 5e-4, inflow: Q, outlet});
  const film = make({from: .08, to: .16}), receipt = run(film, 80, 2), h = film.thickness();
  // Everything that enters leaves through the opening, and nowhere else.
  ok(Math.abs(receipt.outflow / 2 - Q) <= 1e-8 * Q);
  ok(balanced(receipt, film));
  // Free outflow q = g sin h^3 / (3 nu) over the open width: the mean cube
  // of the thickness there is fixed by the discharge.
  let cubes = 0;
  for (let j = 4; j < 8; j++) cubes += h[j * nx + nx - 1] ** 3 / 4;
  ok(Math.abs(cubes / (3 * nu * Q / (g * .5 * w)) - 1) <= 1e-8);
  // Against the closed parts of the edge the liquid pools: several times thicker than in the opening.
  ok(h[nx - 1] > 4 * h[5 * nx + nx - 1] && h[11 * nx + nx - 1] > 4 * h[6 * nx + nx - 1]);
  // Symmetric about the centre line.
  for (let j = 0; j < ny / 2; j++) for (let i = 0; i < nx; i++) ok(Math.abs(h[j * nx + i] - h[(ny - 1 - j) * nx + i]) <= 1e-15);
  // With the whole edge open the same discharge needs a thinner, uniform film.
  const wide = make({from: 0, to: W});
  run(wide, 80, 2);
  const uniform = Math.cbrt(3 * nu * Q / (W * g * .5));
  ok(wide.thickness().every(value => Math.abs(value - uniform) <= 1e-12 * uniform));
  ok(Math.cbrt(cubes) > 1.4 * uniform);
  // Closed: nothing leaves, the volume grows by exactly what entered.
  const closed = make(undefined), kept = run(closed, 20, 2);
  equal(kept.left, 0);
  ok(balanced(kept, closed) && Math.abs(kept.entered - 20 * Q) <= 1e-12 * 20 * Q);
  ok(Math.abs(kept.volume - (5e-4 * .3 * W + 20 * Q)) <= 1e-11 * kept.volume);
  // An opening narrower than a cell, or one whose edges fall inside cells, is refused.
  throws(() => make({from: .1, to: .11}), /outlet narrower than one cell/);
  throws(() => make({from: .08, to: .15}), /outlet edges off the cell boundaries/);
  throws(() => make({from: .16, to: .08}), /outlet/);
  throws(() => make({from: 0, to: .3}), /outlet/);
});

test('a refused step changes nothing, and a checkpoint replays the same receipts', () => {
  const options = {nx: 24, ny: 3, length: .3, width: .06, slope: .2, viscosity: nu, thickness: 2e-3, inflow: 1e-6, outlet: {from: 0, to: .02}};
  const film = createThinFilm2D(options);
  run(film, 3, .5);
  const before = film.checkpoint();
  // A deep, mobile film cannot be carried an hour forward within the substep limit.
  const deep = createThinFilm2D({...options, thickness: .05});
  const untouched = deep.checkpoint();
  throws(() => deep.advance(3600), /more than 20000 substeps/);
  deepEqual(deep.checkpoint(), untouched);
  equal(deep.tick, 0);
  for (const bad of [0, -1, NaN, 1e-12, 1e5, '1']) throws(() => film.advance(bad), /Invalid thin film step/);
  deepEqual(film.checkpoint(), before);

  const twin = createThinFilm2D({...options, snapshot: structuredClone(before)});
  for (let k = 0; k < 6; k++) deepEqual(twin.advance(.5), film.advance(.5));
  deepEqual(twin.checkpoint(), film.checkpoint());
  equal(before.format, THIN_FILM_FORMAT);
  // A checkpoint belongs to one configuration.
  throws(() => createThinFilm2D({...options, viscosity: 2e-4, snapshot: before}), /checkpoint/);
  throws(() => createThinFilm2D({...options, outlet: {from: 0, to: .04}, snapshot: before}), /checkpoint/);
  throws(() => createThinFilm2D({...options, snapshot: {...before, format: 'this-3d.thin-film/0'}}), /checkpoint/);
  throws(() => createThinFilm2D({...options, snapshot: {...before, thickness: before.thickness.slice(1)}}), /checkpoint thickness/);
  // A snapshot is a copy: editing it does not reach the film it was taken from.
  film.checkpoint().thickness.fill(9);
  ok(film.thickness().every(value => value < 1));
  for (const [name, change] of Object.entries({grid: {nx: 3}, 'grid ': {nx: 600}, size: {length: 0}, slope: {slope: 2},
    units: {viscosity: 0}, 'units ': {gravity: -1}, inflow: {inflow: -1}, thickness: {thickness: -1e-3}, options: {depth: 1}})) {
    throws(() => createThinFilm2D({...options, ...change}), new RegExp('Invalid thin film ' + name.trim()), name);
  }
  throws(() => createThinFilm2D({...options, thickness: [1e-3]}), /thickness/);
});

test('the exported surface is the simulated field of the same tick, and reading it changes nothing', () => {
  const options = {nx: 16, ny: 5, length: .32, width: .1, slope: .4, viscosity: nu,
    thickness: Float64Array.from({length: 80}, (_, c) => 1e-3 + 4e-4 * Math.sin(c))};
  const film = createThinFilm2D(options), silent = createThinFilm2D(options);
  for (let k = 0; k < 5; k++) {
    const receipt = film.advance(.2), surface = film.surface(), h = film.thickness();
    equal(surface.tick, receipt.tick);
    equal(surface.positions.length, 3 * 80);
    equal(surface.indices.length, 6 * 15 * 4);
    for (let c = 0; c < 80; c++) {
      deepEqual([surface.positions[3 * c], surface.positions[3 * c + 2]], [(c % 16 + .5) * .02, (Math.floor(c / 16) + .5) * .02]);
      equal(surface.positions[3 * c + 1], h[c]);
    }
    // Reading the surface, twice, leaves the next receipt identical to that of a film never read.
    film.surface();
    deepEqual(receipt, silent.advance(.2));
  }
  const {positions, indices} = film.surface();
  // Every triangle faces away from the plane (+Y), counter-clockwise.
  for (let k = 0; k < indices.length; k += 3) {
    const [a, b, c] = [0, 1, 2].map(m => [0, 1, 2].map(axis => positions[3 * indices[k + m] + axis]));
    const normalY = (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]);
    ok(normalY > 0, 'triangle ' + k / 3);
  }
  // It is a valid inline mesh for a scene node tilted like the plane.
  validateSceneV2({version: '2', nodes: [{id: 'film', rotation: [0, 0, -.4 * 180 / Math.PI],
    mesh: {positions: Array.from(positions), indices}}]});
  // The arrays are the caller's: changing them does not reach the film.
  positions.fill(0);
  ok(film.thickness().every(value => value > 0));
});

test('a film gives and takes volume cell by cell, counted in its ledger; a cell cannot give what it lacks', () => {
  const options = {nx: 8, ny: 4, length: .8, width: .4, slope: 0, viscosity: 1e-4, thickness: 1e-3};
  const cell = .1 * .1, film = createThinFilm2D(options), quiet = createThinFilm2D(options);
  // A level film with nothing exchanged is the film it always was, whether or not an empty exchange is named.
  deepEqual(film.advance(.5, {exchange: []}), {...quiet.advance(.5)});
  deepEqual(film.advance(.5, {}), quiet.advance(.5));
  deepEqual(film.checkpoint(), quiet.checkpoint());
  equal(film.ledger().exchanged, 0);
  // Take 30 % of one cell and give to another, in a step too short for the film to move much.
  const taken = .3 * 1e-3 * cell, receipt = film.advance(1e-6, {exchange: [{cell: 10, volume: -taken}, {cell: 21, volume: 2 * taken}]});
  ok(Math.abs(receipt.exchange - taken) < 1e-20 && Math.abs(receipt.exchanged - taken) < 1e-20, 'net received: ' + receipt.exchange);
  ok(Math.abs(film.thickness()[10] - .7e-3) < 1e-9 && Math.abs(film.thickness()[21] - 1.6e-3) < 1e-9);
  ok(Math.abs(receipt.volume - (32 * 1e-3 * cell + taken)) < 1e-18 && Math.abs(receipt.residual) < 1e-18, 'the ledger closes: ' + receipt.residual);
  // Taking all a cell holds leaves it dry, exactly.
  const dry = createThinFilm2D({...options, thickness: Array.from({length: 32}, (_, i) => i === 5 ? 3.3e-4 : 0)});
  const all = dry.advance(1e-9, {exchange: [{cell: 5, volume: -3.3e-4 * cell}]});
  deepEqual([...dry.thickness()], Array(32).fill(0));
  ok(Math.abs(all.residual) < 1e-20);
  // Refusals: more than the cell holds, a cell named twice, a cell that is not there, a number that is not one.
  const before = film.checkpoint();
  for (const exchange of [[{cell: 10, volume: -1e-3 * cell}], [{cell: 3, volume: 1e-9}, {cell: 3, volume: 1e-9}], [{cell: 32, volume: 1e-9}], [{cell: 3, volume: NaN}],
    [{cell: 3, volume: 1e-9, to: 4}], [{cell: 3, volume: 1}], 'all', [null]]) throws(() => film.advance(.1, {exchange}), /Invalid thin film exchange/);
  throws(() => film.advance(.1, {withdraw: []}), /Invalid thin film step options/);
  deepEqual(film.checkpoint(), before);
  // The exchange is in the checkpoint; one written before films exchanged anything is read as having exchanged nothing.
  const twin = createThinFilm2D({...options, snapshot: film.checkpoint()});
  deepEqual(twin.advance(.5, {exchange: [{cell: 0, volume: 1e-7}]}), film.advance(.5, {exchange: [{cell: 0, volume: 1e-7}]}));
  deepEqual(twin.checkpoint(), film.checkpoint());
  const {exchanged, ...old} = quiet.checkpoint();
  equal(exchanged, 0);
  equal(createThinFilm2D({...options, snapshot: old}).ledger().exchanged, 0);
  throws(() => createThinFilm2D({...options, snapshot: {...old, exchanged: Infinity}}), /checkpoint ledger/);
});
