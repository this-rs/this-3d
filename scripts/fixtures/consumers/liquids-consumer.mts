// Liquids in an installed package: a film that runs down a tray round a porous disc and into a hole, a basin at its foot
// with a porous floor, every drop somewhere, kept and brought back.
import assert from 'node:assert/strict';
import {createCouplingNetwork, type CouplingNetwork} from '@this-rs/3d/coupling-network';
import {createFilm, FILM_FORMAT, type Film, type FilmLedger, type FilmReceipt, type FilmSpec} from '@this-rs/3d/film';
import {alongEdge, filmSide, LIQUID, mediumSide, shore, soaking} from '@this-rs/3d/liquid-sides';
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
console.log(`Installed liquids: ${(1e6 * inDisc.held).toFixed(2)} mL in the disc, ${(1e6 * on.fallen).toFixed(1)} mL through the hole, ${(1e6 * (inPool.volume + inGround.held)).toFixed(1)} mL at the foot; unaccounted for: ${drops.toExponential(1)} m³.`);
