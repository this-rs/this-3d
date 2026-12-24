// Sand in an installed package: poured into a box, and a crate and a wheel on it in a World, kept and brought back.
import assert from 'node:assert/strict';
import {createCouplingNetwork} from '@this-rs/3d/coupling-network';
import {createGranularLayer, type GranularExchange, type GranularLayer, type GranularLayerCheckpoint, type GranularLayerOptions, type GranularStep} from '@this-rs/3d/granular';
import {LATTICE_QUANTITIES, worldSide} from '@this-rs/3d/lattice-world';
import {bodiesOnGround, createSoftGround, groundSide, type SoftGround, type SoftGroundBody, type SoftGroundConfig} from '@this-rs/3d/soft-ground';
import {createWorld, type WorldDocument} from '@this-rs/3d/world';

const options: GranularLayerOptions = {nx: 30, nz: 30, dx: .05, depth: 0, friction: .6, open: ['+x']}, box: GranularLayer = createGranularLayer(options), spout: GranularExchange[] = [{cell: 15 * 30 + 15, volume: 2e-5}];
let last: GranularStep | undefined; for (let tick = 0; tick < 300; tick++) last = box.advance(1 / 60, {exchange: spout});
assert.ok(last !== undefined && last.substeps > 0 && Math.abs(box.volume() + box.left()['+x'] - 6e-3) < 1e-12);
const kept: GranularLayerCheckpoint = box.checkpoint(), again = createGranularLayer({...options, snapshot: kept}); again.advance(1 / 60); box.advance(1 / 60); assert.deepEqual(again.state().depth, box.state().depth);

const document: WorldDocument = {format: 'this.world/1', scene: {version: '2', nodes: [{id: 'crate', position: [.6, .5, .6], primitive: {kind: 'box', width: .3, height: .3, depth: .3}}, {id: 'wheel', position: [1.2, .6, .6], quaternion: [Math.SQRT1_2, 0, 0, Math.SQRT1_2], primitive: {kind: 'cylinder', radius: .2, height: .1}}]},
  simulation: {bodies: [{id: 'crate', mode: 'dynamic', shape: {kind: 'box', halfExtents: [.15, .15, .15]}, density: 600, canSleep: false}, {id: 'wheel', mode: 'dynamic', shape: {kind: 'cylinder', radius: .2, halfHeight: .05}, density: 600, canSleep: false, velocity: [1, 0, 0]}]}};
const sand: SoftGroundConfig = {nx: 60, nz: 24, dx: .05, depth: .3, friction: .6, density: 1500, bearing: 35, grip: .5, packing: .3, steps: 4, targets: ['bodies']};
const world = await createWorld(document), ground: SoftGround = createSoftGround(world, sand), filled = ground.volume();
let crate: SoftGroundBody | undefined; for (let tick = 0; tick < 120; tick++) crate = ground.step().bodies['crate'];
assert.ok(crate !== undefined && Math.abs(crate.force[1]! / (600 * .027 * 9.81) - 1) < 1e-3 && crate.depth > 0);
assert.ok(Math.abs(ground.volume() + ground.packed() - filled) < 1e-10);
const snapshot = structuredClone(world.checkpoint()), checkpoint = JSON.parse(JSON.stringify(ground.checkpoint())) as ReturnType<typeof ground.checkpoint>, other = await createWorld(document, {snapshot}), beside = createSoftGround(other, sand, {checkpoint});
for (let tick = 0; tick < 30; tick++) { ground.step(); beside.step(); }
assert.deepEqual(other.pose('wheel'), world.pose('wheel')); assert.deepEqual(beside.state(), ground.state());

// The same two sides, in a network of one's own.
const {bearing, grip, steps, targets, ...layer} = sand, third = await createWorld(document), sides = [groundSide(layer), worldSide(third, {pace: 4})];
assert.equal(sides.length, 2); assert.ok(createCouplingNetwork({dt: 1 / 240, scheme: 'foreseen', quantities: LATTICE_QUANTITIES, sides, links: [{between: ['ground', 'world'], quantities: LATTICE_QUANTITIES.map(({name}) => name), law: bodiesOnGround({bearing: 35, grip: .5})}]}).advance(0) !== undefined);
if (false) {
  // @ts-expect-error a side is one of four
  createGranularLayer({...options, open: ['up']});
  // @ts-expect-error one friction holds for all the ground under bodies
  createSoftGround(world, {...sand, friction: [.6, .5]});
}
for (const each of [ground, beside]) each.dispose(); for (const each of [world, other, third]) each.dispose();
console.log(`Installed sand: ${(1e3 * box.volume()).toFixed(1)} L poured, a crate ${(1e3 * crate.depth).toFixed(0)} mm deep, brought back to the last bit.`);
