// Liquids in an installed package: a film that runs down a tray round a porous disc and into a hole, a basin at its foot
// with a porous floor, or a tank resolved in every direction, every drop somewhere, kept and brought back.
import assert from 'node:assert/strict';
import {createCouplingNetwork, type CouplingNetwork} from '@this-rs/3d/coupling-network';
import {createFilm, FILM_FORMAT, type Film, type FilmLedger, type FilmReceipt, type FilmSpec} from '@this-rs/3d/film';
import {createFreeSurface, FREE_SURFACE_FORMAT, type FreePiece, type FreeReceipt, type FreeSurfaceSpec} from '@this-rs/3d/free-surface';
import {extractScalarSurface, type ScalarSurfaceGrid, type ScalarSurfaceMesh} from '@this-rs/3d/scalar-surface';
import {alongEdge, alongWall, filmSide, LIQUID, mediumSide, shore, soaking, tankSide} from '@this-rs/3d/liquid-sides';
import {createPorousMedium, MEDIUM_FORMAT, type MediumLedger, type MediumReceipt, type MediumSpec} from '@this-rs/3d/porous-medium';
import {basinSide, type Basin} from '@this-rs/3d/water-sides';

const slope = .2, density = 1200, viscosity = 1e-4, period = .1, length = .6, width = .3, nx = 24, ny = 12;
const disc = {x: .3, y: .15, radius: .04} as const, hole = {x: .45, y: .08, radius: .01} as const;
const tray: FilmSpec = {format: FILM_FORMAT, nx, ny, length, width, slope, viscosity, tension: 5e-5, contact: {angle: .3, precursor: 2e-4}, islands: [disc], holes: [hole], thickness: 1e-3};
const drinks: MediumSpec = {format: MEDIUM_FORMAT, nx, ny, dx: length / nx, dy: width / ny, footprint: disc, thickness: 3e-3, layers: 3, porosity: .5, permeability: 4e-11, viscosity: viscosity * density, density,
  gravity: [9.81 * Math.sin(slope), 0, -9.81 * Math.cos(slope)], closure: {kind: 'brooks-corey', entry: 1500, lambda: 2}};
const pool: Basin = {nx: 4, nz: 12, dx: .03, dz: .025, boundary: 'reflecting', allowDry: true, depth: Array<number>(48).fill(0), order: 2};
const ground: MediumSpec = {format: MEDIUM_FORMAT, nx: 4, ny: 12, dx: .03, dy: .025, thickness: .01, layers: 3, porosity: .4, permeability: 2e-11, viscosity: viscosity * density, density,
  gravity: [0, 0, -9.81], closure: {kind: 'van-genuchten', suction: 1200, n: 2.5}};

// Each by itself.
const film: Film = createFilm(tray), ran: FilmReceipt = film.advance(.2, {exchange: [{cell: 30, volume: 1e-9}]});
assert.ok(ran.fall > 0 && Math.abs(ran.residual) < 1e-15 && ran.holes.length === 1);
const body = createPorousMedium(drinks), soaked: MediumReceipt = body.advance(1, {top: {pressure: 0}});
assert.ok(soaked.came.top > 0 && Math.abs(soaked.residual) < 1e-15);
assert.throws(() => createFilm({...tray, islands: [disc, {...disc, x: .31}]}), RangeError);
// @ts-expect-error An opening goes from one place to another.
assert.throws(() => createFilm({...tray, outlet: {start: 0, to: .1}}), RangeError);

// All of them, one tick for all.
const build = (checkpoint?: ReturnType<CouplingNetwork['checkpoint']>): CouplingNetwork => createCouplingNetwork({dt: period, quantities: [{name: LIQUID, unit: 'm³'}],
  sides: [filmSide(tray, {id: 'tray', period, density}), mediumSide(drinks, {id: 'disc', period}), basinSide(pool, {id: 'pool', period, density, momentum: false, volume: LIQUID}), mediumSide(ground, {id: 'ground', period})],
  links: [
    {between: ['tray', 'disc'], quantity: LIQUID, law: soaking({top: false, rim: true})},
    {between: ['tray', 'pool'], quantity: LIQUID, law: shore({height: .01, pairs: alongEdge({ny, width}, {nx: 4, nz: 12, dx: .03, dz: .025})})},
    {between: ['pool', 'ground'], quantity: LIQUID, law: soaking({from: 'basin'})},
  ]}, checkpoint ? {checkpoint} : {});
const net = build();
for (let tick = 0; tick < 100; tick++) net.advance(net.tick, {given: {tray: {inflow: 1e-6}, disc: {top: {drying: 1e-7}}}});
const measured = (network: CouplingNetwork) => Object.fromEntries(network.report().sides.map(({id, measure}) => [id, measure]));
const now = measured(net), on = now['tray'] as FilmLedger, inDisc = now['disc'] as MediumLedger, inPool = now['pool'] as {volume: number}, inGround = now['ground'] as MediumLedger;
const brought = createFilm(tray).ledger().volume, drops = brought + on.entered - on.fallen - inDisc.dried - inGround.dried - on.volume - inDisc.held - inPool.volume - inGround.held;
assert.ok(on.fallen > 1e-6 && inDisc.held > 1e-7 && inPool.volume + inGround.held > 1e-6 && Math.abs(drops) < 1e-15, JSON.stringify(now));

const again = build(JSON.parse(JSON.stringify(net.checkpoint())) as ReturnType<CouplingNetwork['checkpoint']>);
for (let tick = 0; tick < 5; tick++) { net.advance(net.tick); again.advance(again.tick); }
assert.deepEqual(again.report(), net.report());

// A drop over a pool, by itself; and the tray over a tank, that sinks into its floor.
const pool3: FreeSurfaceSpec = {format: FREE_SURFACE_FORMAT, nx: 12, ny: 12, nz: 12, cell: .005, open: ['+y'], liquid: {density: 1000, viscosity: 1e-3}, tension: .072,
  fill: Array.from({length: 1728}, (_, c) => { const x = c % 12, y = Math.floor(c / 12) % 12, z = Math.floor(c / 144); return y < 4 || (y > 5 && y < 9 && Math.abs(x - 5.5) < 2 && Math.abs(z - 5.5) < 2) ? 1 : 0; })};
const splash = createFreeSurface(pool3), apart: FreePiece[] = splash.pieces(), fell: FreeReceipt = splash.advance(.06);
assert.ok(apart.length === 2 && splash.pieces().filter(piece => !piece.fine).length === 1 && Math.abs(fell.residual) < 1e-18 && splash.surface({closed: true}).indices.length > 0);
// @ts-expect-error A side of the box is named by its axis and its end.
assert.throws(() => createFreeSurface({...pool3, open: ['top']}), RangeError);
const tank: FreeSurfaceSpec = {format: FREE_SURFACE_FORMAT, nx: 4, ny: 4, nz: 6, cell: .05, open: ['+y'], liquid: {density, viscosity: viscosity * density}, fill: Array.from({length: 96}, (_, c) => Math.floor(c / 4) % 4 < 1 ? 1 : 0)};
const bottom: MediumSpec = {...ground, nx: 4, ny: 6, dx: .05, dy: .05};
const over = createCouplingNetwork({dt: period, quantities: [{name: LIQUID, unit: 'm³'}],
  sides: [filmSide({...tray, islands: [], holes: []}, {id: 'tray', period, density}), tankSide(tank, {id: 'tank', period}), mediumSide(bottom, {id: 'floor', period})],
  links: [
    {between: ['tray', 'tank'], quantity: LIQUID, law: shore({side: '-x', pairs: alongWall({ny, width}, {nx: 4, ny: 4, nz: 6, cell: .05}, {side: '-x', high: .16})})},
    {between: ['tank', 'floor'], quantity: LIQUID, law: soaking({from: 'tank'})},
  ]});
const all = (): number => { const at = measured(over); return (at['tray'] as FilmLedger).volume - (at['tray'] as FilmLedger).entered + (at['tank'] as FreeReceipt).volume + (at['floor'] as MediumLedger).held; };
const before = all();
for (let tick = 0; tick < 20; tick++) over.advance(over.tick, {given: {tray: {inflow: 2e-5}}});
const sunk = (measured(over)['floor'] as MediumLedger).held;
assert.ok(sunk > 1e-6 && Math.abs(all() - before) < 1e-15, `${sunk} ${all() - before}`);
console.log(`Installed liquids: ${(1e6 * inDisc.held).toFixed(2)} mL in the disc, ${(1e6 * on.fallen).toFixed(1)} mL through the hole, ${(1e6 * (inPool.volume + inGround.held)).toFixed(1)} mL at the foot; ${(1e6 * sunk).toFixed(1)} mL out of a tank into its floor; unaccounted for: ${drops.toExponential(1)} m³.`);

// A threshold of a sampled scalar field, not a liquid fraction: an open plane through the centre of a 2 m box.
const scalar: ScalarSurfaceGrid = {nx: 4, ny: 4, nz: 4, spacingMetres: .5, originMetres: [-1, -1, -1],
  values: Array.from({length: 64}, (_, i) => i % 4 < 2 ? -2 : 2), valueUnit: '1', threshold: 0, inside: 'above', boundary: 'open'};
const surface: ScalarSurfaceMesh = extractScalarSurface(scalar);
assert.equal(surface.closed, false);
assert.equal(surface.coordinateUnit, 'm');
assert.ok(surface.indices.length > 0);
for (let i = 0; i < surface.positions.length; i += 3) {
  assert.equal(surface.positions[i], 0);
  assert.deepEqual(Array.from(surface.normals.subarray(i, i + 3)), [-1, 0, 0]);
}
assert.throws(() => extractScalarSurface({...scalar, boundary: 'contained'}), RangeError);
console.log('Installed scalar surface: an open plane in metres, with outward normals and a refused contained boundary.');
