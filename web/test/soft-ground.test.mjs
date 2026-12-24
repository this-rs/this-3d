// Bodies on grains, against what is worked out by hand and what was measured: how deep a crate goes that is let down, or dropped;
// how much a ball is borne; balls let fall (Uehara and others 2003); a wheel (Bekker 1956). And what they do to each other.
import test from 'node:test';
import {deepEqual, equal, ok, throws} from 'node:assert/strict';
import {placeOf, skinOf, through} from '../src/skins.js';
import {drawn, dropped, g, onGround} from '../support/soft-ground-study.mjs';
import {createSoftGround} from '@this-rs/3d/soft-ground';

const near = (value, expected, most, what) => ok(Math.abs(value - expected) <= most, `${what}: ${value} instead of ${expected}, within ${most}`);
const box = (...halfExtents) => ({kind: 'box', halfExtents}), sphere = radius => ({kind: 'sphere', radius}), sand = {nx: 40, nz: 40, dx: .05, depth: .5, friction: .6, density: 1600, bearing: 40}, k = sand.bearing * sand.density * g;

test('a crate that is let down goes as deep as its weight asks; one that is let go goes twice as deep, and both stay', async () => {
  const half = .3, area = 4 * half * half, weight = 500 * 8 * half ** 3 * g, still = weight / (k * area), found = [];
  for (const lowered of [true, false]) {
    // Without anything that rubs on its sides, and with nothing that comes out beside it: the case on paper.
    const {world, ground} = await onGround([{id: 'crate', at: [1, .5 + half, 1], shape: box(half, half, half), density: 500}], {...sand, grip: 0, packing: 1});
    for (let t = 0; t < 420; t++) ground.step([], lowered && t < 360 ? {wrenches: [{body: 'crate', atTick: world.tick, force: [0, weight * (1 - (t + 1) / 360), 0]}]} : {});
    const {position, rotation} = world.pose('crate'), deep = .5 + half - position[1], {bodies} = ground.step(); found.push(deep);
    near(bodies.crate.force[1], weight, 1e-4 * weight, 'what it is borne with'); for (let t = 0; t < 120; t++) ground.step();
    deepEqual(world.pose('crate').position, position, 'not a bit from there'); ok(Math.abs(rotation[3]) > 1 - 1e-7, 'upright'); equal(ground.moving(), false);
    ground.dispose(); world.dispose();
  }
  near(found[0], still, .05 * still, 'let down'); near(found[1], 2 * still, .2 * still, 'let go');
});

test('ground bears less what goes along it: a slab that is drawn sinks until it is borne again', async () => {
  const slab = box(.4, .05, .4), weight = 1500 * .8 * .1 * .8 * g, still = weight / (k * .64), {world, ground} = await onGround([{id: 'slab', at: [.6, .55, 1], shape: slab, density: 1500}], {...sand, nx: 80, grip: .1, packing: 1});
  const low = () => .55 - world.pose('slab').position[1]; for (let t = 0; t < 60; t++) ground.step(); ok(low() < 2 * still, `at rest ${low()}`);
  let deep = 0; for (let t = 0; t < 240; t++) { ground.step([], {wrenches: [{body: 'slab', atTick: world.tick, force: [Math.max(0, Math.min(2 * weight, 4000 * (.6 - world.rigidBodyKinematics('slab').linearVelocity[0]))), 0, 0]}]}); if (t >= 120) deep += low() / 120; }
  // Sideways the ground bears 0.37 of what it does straight down: it has to go 2.7 times as deep.
  ok(deep > 2.3 * still && deep < 3.2 * still, `${deep / still} times as deep as its weight asks at rest`); ground.dispose(); world.dispose();
});

test('a solid is as large by the pieces of its skin as by the columns that go through it, however it is turned', () => {
  const shapes = [[box(.5, .2, .3), .24], [sphere(.4), 4 / 3 * Math.PI * .064], [{kind: 'capsule', radius: .2, halfHeight: .3}, Math.PI * .04 * .6 + 4 / 3 * Math.PI * .008], [{kind: 'cylinder', radius: .3, halfHeight: .2}, Math.PI * .09 * .4], [{kind: 'convexHull', points: [[.5, 0, 0], [-.5, 0, 0], [0, .5, 0], [0, -.5, 0], [0, 0, .5], [0, 0, -.5]]}, 1 / 6]];
  for (const [shape, volume] of shapes) for (const turn of [[0, 0, 0, 1], [.3, .5, -.2, .7]]) {
    const size = Math.hypot(...turn), place = placeOf({shape, position: [.1, 2, -.2], rotation: turn.map(v => v / size)}), {places, ways, areas} = skinOf(shape), step = .0125; let columns = 0, pieces = 0; const out = [0, 0, 0];
    for (let x = place.low[0] + step / 2; x < place.high[0]; x += step) for (let z = place.low[2] + step / 2; z < place.high[2]; z += step) { const met = through(place, x, z); if (met) { columns += (met[1] - met[0]) * step * step; ok(met[0] >= place.low[1] - 1e-9 && met[1] <= place.high[1] + 1e-9); } }
    for (let e = 0; e < areas.length; e++) for (let c = 0; c < 3; c++) { pieces += areas[e] * places[3 * e + c] * ways[3 * e + c] / 3; out[c] += areas[e] * ways[3 * e + c]; }
    near(columns, volume, .01 * volume, shape.kind + ' by columns'); near(pieces, volume, .01 * volume, shape.kind + ' by pieces'); ok(Math.hypot(...out) < 1e-12, shape.kind + ' is closed');
  }
});

test('what bears a ball is what the grains would weigh that are in its place, so many times (Kang and others 2018)', async () => {
  const radius = .15;
  for (const [density, share] of [[600, .1], [4000, .3], [20000, .7]]) {
    const {world, ground} = await onGround([{id: 'ball', at: [1, .5 + radius, 1], shape: sphere(radius), density}], {...sand, grip: 0, packing: 1}), weight = density * 4 / 3 * Math.PI * radius ** 3 * g;
    for (let t = 0; t < 420; t++) ground.step([], t < 360 ? {wrenches: [{body: 'ball', atTick: world.tick, force: [0, weight * (1 - (t + 1) / 360), 0]}]} : {});
    const deep = .5 + radius - world.pose('ball').position[1]; near(k * Math.PI * deep * deep * (radius - deep / 3), weight, .06 * weight, `borne ${deep / radius} of its radius deep`);
    ok(deep / radius > share, `${deep / radius} of its radius`); ground.dispose(); world.dispose();
  }
});

test('balls let fall go as deep as in the laboratory, four sizes and three heights of them, and nothing was fitted', async () => {
  let sum = 0, count = 0;
  for (const [across, density] of [[.05, 2200], [.05, 7800], [.2, 1140], [.2, 7800]]) for (const height of [.05, .2, .8]) {
    const {depth, measured} = await dropped({across, density, height}); sum += Math.log(depth / measured); count++;
    ok(Math.abs(depth / measured - 1) < .22, `${across} m across, ${density} kg/m³, from ${height} m: ${depth} instead of ${measured}`);
  }
  ok(Math.abs(sum / count) < .1, `on average ${Math.exp(sum / count)} of the measured depth`);
});

test('a wheel that is drawn along sinks and holds back as a rigid wheel does on paper, and the ground keeps its volume', async () => {
  const [light, heavy] = [await drawn({density: 500}), await drawn({density: 2000})];
  for (const {sunk, expected, pull, holds, volume} of [light, heavy]) { near(sunk, expected, .15 * expected, 'sunk'); near(pull / holds, (sunk / expected) ** 2, .15 * (sunk / expected) ** 2, 'what holds it back, for how deep it is'); near(volume, 1.8 * 1, 1e-9, 'volume and what was packed'); }
  near(heavy.sunk / light.sunk, 4 ** (2 / 3), .08 * 4 ** (2 / 3), 'four times as heavy');
  // Sand that does not pack goes before it and beside it: it rides on it.
  const {sunk, volume} = await drawn({density: 500, packing: 0}); ok(sunk < .7 * light.sunk); near(volume, 1.8, 1e-9, 'volume');
});

test('a cart stands on its four wheels, and goes when they are turned', async () => {
  const lying = [Math.SQRT1_2, 0, 0, Math.SQRT1_2], wheels = [['fl', .4, .36], ['fr', .4, -.36], ['rl', -.4, .36], ['rr', -.4, -.36]], cart = async torque => {
    const bodies = [{id: 'body', at: [1.2, .82, 1], shape: box(.55, .1, .25), density: 400, collisionGroups: [1, 2]}, ...wheels.map(([id, x, z]) => ({id, at: [1.2 + x, .7, 1 + z], turned: lying, shape: {kind: 'cylinder', radius: .2, halfHeight: .06}, density: 400, collisionGroups: [1, 2]}))];
    const {world, ground} = await onGround(bodies, {...sand, nx: 100, grip: .6}, {joints: wheels.map(([id, x, z]) => ({kind: 'revolute', a: 'body', b: id, anchorA: [x, -.12, z], anchorB: [0, 0, 0], axisA: [0, 0, 1], axisB: [0, 1, 0], ...(torque ? {options: {motor: {velocity: -4, damping: 50, maxForce: torque}}} : {})}))});
    let last; for (let t = 0; t < 300; t++) last = ground.step(); const told = {x: world.pose('body').position[0], v: world.rigidBodyKinematics('body').linearVelocity, forces: wheels.map(([id]) => last.bodies[id].force)}; ground.dispose(); world.dispose(); return told;
  };
  const stands = await cart(0), goes = await cart(30), weight = 400 * g * (1.1 * .2 * .5 + 4 * Math.PI * .04 * .12);
  near(stands.forces.reduce((sum, f) => sum + f[1], 0), weight, .002 * weight, 'its weight'); for (const f of stands.forces) near(f[1], weight / 4, .01 * weight, 'a quarter on each'); near(stands.x, 1.2, 1e-4, 'where it was put'); ok(Math.hypot(...stands.v) < 1e-4);
  ok(goes.x > 2.8 && goes.v[0] > .3 && goes.v[0] < .8, `it goes: ${goes.x} m, ${goes.v[0]} m/s, slower than its wheels turn`);
});

test('what slides against a crate pushes it on; behind a wall it does not', async () => {
  const nx = 80, nz = 16, dx = .05, slope = Math.tan(35 * Math.PI / 180), bedElevation = Array.from({length: nx * nz}, (_, c) => Math.max(0, 2.2 - (c % nx + .5) * dx) * slope), depth = Array.from({length: nx * nz}, (_, c) => (c % nx) * dx < 1 ? .4 : .01), run = async fixed => {
    const {world, ground} = await onGround([{id: 'crate', at: [2.6, .16, .4], shape: box(.15, .15, .15), density: 200}, ...(fixed ? [{id: 'wall', at: [2.35, .5, .4], shape: box(.05, .5, .4), mode: 'fixed'}] : [])], {nx, nz, dx, depth, bedElevation, friction: .45, grip: .4});
    const volume = ground.volume(); let hardest = 0; for (let t = 0; t < 300; t++) { const {bodies} = ground.step(); hardest = Math.max(hardest, bodies.crate?.force[0] ?? 0); }
    near(ground.volume(), volume, 1e-10, 'volume'); const told = {x: world.pose('crate').position[0], hardest, behind: ground.state().depth.reduce((sum, h, c) => sum + (c % nx > 49 ? h : 0), 0) / (nz * 30)}; ground.dispose(); world.dispose(); return told;
  };
  const free = await run(false), held = await run(true);
  ok(free.x > 2.75 && free.hardest > 30, `pushed to ${free.x} m, with ${free.hardest} N at most`); near(held.x, 2.6, 1e-3, 'behind the wall'); ok(held.behind < 1.2 * .01 && free.behind > 3 * held.behind, 'nothing goes through the wall');
});

test('a blade that is driven along heaps up what is before it, and leaves a floor behind', async () => {
  const {world, ground} = await onGround([{id: 'blade', at: [.4, .4, 1], shape: box(.03, .2, .6), mode: 'kinematic'}], {...sand, nx: 60, depth: .3}, {paths: [{id: 'blade', keys: [{tick: 0, position: [.4, .4, 1]}, {tick: 60, position: [.4, .4, 1]}, {tick: 240, position: [1.9, .4, 1]}]}]});
  const volume = ground.volume(); for (let t = 0; t < 420; t++) ground.step();
  const {depth} = ground.state(), at = (x, z) => depth[Math.floor(z / .05) * 60 + Math.floor(x / .05)]; near(ground.volume(), volume, 1e-10, 'volume');
  near(at(1.2, 1), .2, .02, 'the floor that it cut'); ok(at(1.97, 1) > .37, `before it ${at(1.97, 1)} m`); ok(at(1.2, 1.7) > .3, 'and some to its sides'); equal(ground.moving(), false);
  ground.dispose(); world.dispose();
});

test('the zero of the World may move under it', async () => {
  const bodies = [{id: 'crate', at: [.8, .9, 1], shape: box(.2, .15, .25), density: 700, velocity: [1.5, 0, .2]}], runs = []; for (const moves of [false, true]) {
    const {world, ground} = await onGround(bodies, sand); for (let t = 0; t < 90; t++) ground.step([], moves && t === 20 ? {origin: [6, 1, -3]} : {});
    runs.push({place: world.pose('crate').position.map((v, k) => v + world.origin[k]), pressed: ground.state().pressed}); ground.dispose(); world.dispose();
  }
  runs[0].place.forEach((v, k) => near(runs[1].place[k], v, 2e-4, 'where the crate is')); runs[0].pressed.forEach((v, c) => near(runs[1].pressed[c], v, 2e-3, 'how deep cell ' + c + ' was pressed'));
});

test('grains close over what goes under them, and it is not borne less for that', async () => {
  const {world, ground} = await onGround([{id: 'shot', at: [1, 1.3, 1], shape: sphere(.06), density: 11300, velocity: [0, -4, 0]}], {...sand, depth: 1.2, bearing: 5});
  for (let t = 0; t < 600; t++) ground.step();
  const {position} = world.pose('shot'), {depth, pressed} = ground.state(), c = 20 * 40 + 20;
  ok(position[1] + .06 < 1.05, `its top is at ${position[1] + .06} m`); ok(depth[c] > position[1] + .06, 'the ground is over it'); ok(pressed[c] < .02); equal(ground.moving(), false);
  ok(Math.abs(world.rigidBodyKinematics('shot').linearVelocity[1]) < 1e-6); ground.dispose(); world.dispose();
});

test('what one gets the other gives; the pair goes on from text to the last bit, and a World that refuses leaves the ground alone', async () => {
  const bodies = [{id: 'crate', at: [.8, .9, 1], shape: box(.2, .15, .25), density: 700, velocity: [1.5, 0, .2]}, {id: 'ball', at: [1.4, .8, .8], shape: sphere(.12), density: 2500}], ground = {...sand, origin: [.1, 0, -.05]}, one = await onGround(bodies, ground);
  for (let t = 0; t < 40; t++) one.ground.step();
  const text = JSON.stringify(one.ground.checkpoint()), snapshot = one.world.checkpoint(), {residual} = one.ground.report().links ? {residual: null} : one.ground.report(); ok(residual !== undefined);
  throws(() => one.ground.step([], {wrenches: [{body: 'nobody', atTick: one.world.tick, force: [1, 0, 0]}]})); throws(() => one.ground.step([], {}, {exchange: [{cell: 3, volume: -9}]}), /has not got that much/); equal(JSON.stringify(one.ground.checkpoint()), text, 'nothing moved');
  const two = await onGround(bodies, ground, {options: {snapshot}, checkpoint: JSON.parse(text)});
  for (let t = 0; t < 60; t++) { const [a, b] = [one, two].map(({ground}) => ground.step()); deepEqual(b.bodies, a.bodies); deepEqual(b.receipt, a.receipt); }
  equal(JSON.stringify(two.ground.checkpoint()), JSON.stringify(one.ground.checkpoint()));
  throws(() => createSoftGround(two.world, {...ground, bearing: 41}, {checkpoint: JSON.parse(text)}));
  for (const {ground, world} of [one, two]) { ground.dispose(); world.dispose(); }
});

test('what no ground can be is refused by name', async () => {
  const {world, ground} = await onGround([{id: 'crate', at: [1, 1, 1], shape: box(.1, .1, .1)}], sand);
  for (const [bad, said] of [[{bearing: 0}, /bearing/], [{grip: -1}, /grip/], [{packing: 2}, /packing/], [{density: 0}, /density/], [{steps: 0}, /1 to 64/], [{origin: [0, 0]}, /origin/], [{targets: ['clouds']}, /targets/], [{friction: Array(1600).fill(.6)}, /one friction/], [{gravity: 9.81}, /unknown field/], [{depth: -1}, /depth/]]) throws(() => createSoftGround(world, {...sand, ...bad}), said);
  ground.dispose(); world.dispose();
});
