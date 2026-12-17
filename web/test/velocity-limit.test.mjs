// The speed a host may ask of a body: refused beyond the backend ceiling,
// never clamped; and what holds a fast body at that ceiling.
import test from 'node:test';
import {deepEqual, equal, ok, throws} from 'node:assert/strict';
import {LINEAR_VELOCITY_LIMIT, PhysicsWorld} from '@this-rs/3d';

const sphere = {kind: 'sphere', radius: 0.05};
const weightless = () => PhysicsWorld.create({gravity: {x: 0, y: 0, z: 0}});
const refusal = {name: 'RangeError', message: 'body `velocity` must be [x, y, z] in m/s with a speed of at most 400 m/s'};

test('a velocity beyond the limit is refused with the limit, and nothing is created', async t => {
  equal(LINEAR_VELOCITY_LIMIT, 400);
  const physics = await weightless(); t.after(() => physics.dispose());
  for (const velocity of [[400.001, 0, 0], [0, -401, 0], [300, 300, 0], [231, 231, 231], [1e9, 0, 0], [NaN, 0, 0], [0, 0], 'fast']) {
    throws(() => physics.addRigidBody('refused', {position: [0, 5, 0], velocity, shape: sphere}), refusal, JSON.stringify(velocity));
  }
  equal(physics.getRigidPose('refused'), undefined);
  // The limit is on the speed: one axis may carry all of it.
  for (const [n, velocity] of [[400, 0, 0], [0, -400, 0], [230, 230, 230], [150, 0, 0], [0, 0, 0]].entries()) {
    physics.addRigidBody('ok' + n, {position: [0, 5 + n, 0], velocity, shape: sphere});
  }
});

test('an accepted velocity is the one the body moves at, up to the limit', async t => {
  const physics = await weightless(); t.after(() => physics.dispose());
  for (const [n, speed] of [100, 150, 200, 300, 400].entries()) {
    physics.addRigidBody('b' + speed, {position: [0, 5 + n, 0], velocity: [speed, 0, 0], shape: sphere});
  }
  physics.step();
  for (const speed of [100, 150, 200, 300, 400]) {
    const x = physics.getRigidPose('b' + speed).position[0];
    ok(Math.abs(x * 60 - speed) < 1e-3 * speed, `${speed} m/s moved ${x * 60} m/s`);
  }
});

test('setRigidVelocity applies the same rule to a live body', async t => {
  const physics = await weightless(); t.after(() => physics.dispose());
  const body = physics.addRigidBody('ball', {position: [0, 5, 0], shape: sphere});
  physics.addRigidBody('wall', {position: [50, 5, 0], fixed: true, shape: {kind: 'box', halfExtents: [1, 1, 1]}});
  physics.setRigidVelocity('ball', [0, 0, -400]);
  deepEqual([body.linvel().x, body.linvel().y, body.linvel().z], [0, 0, -400]);
  throws(() => physics.setRigidVelocity('ball', [0, 0, -400.5]), refusal);
  throws(() => physics.setRigidVelocity('ball', [283, 283, 0]), refusal);
  // A refusal leaves the velocity as it was.
  equal(body.linvel().z, -400);
  throws(() => physics.setRigidVelocity('wall', [1, 0, 0]), /Unknown or non-dynamic body: wall/);
  throws(() => physics.setRigidVelocity('nobody', [1, 0, 0]), /Unknown or non-dynamic body: nobody/);
});

test('at the limit a small body is held by a 2 cm fixed wall, a mesh wall and a terrain tile', async t => {
  for (const speed of [100, 200, 400]) for (const thickness of [0.1, 0.02]) for (const half of [2, 6]) {
    const physics = await weightless(); t.after(() => physics.dispose());
    // Half extents above 3 m make the fixed box a triangle mesh.
    physics.addRigidBody('wall', {position: [0, 5, 0], fixed: true, shape: {kind: 'box', halfExtents: [thickness / 2, half, half]}});
    physics.addRigidBody('shot', {position: [-6.013, 5.1, 0.07], velocity: [speed, 0, 0], shape: sphere});
    for (let n = 0; n < 60; n++) physics.step();
    const x = physics.getRigidPose('shot').position[0];
    ok(x < -thickness / 2, `${speed} m/s through ${thickness} m (half ${half}): x = ${x}`);
  }
  for (const speed of [100, 200, 400]) {
    const far = {vertices: new Float32Array([0, -9000, 0, 1, -9000, 0, 0, -9000, 1]), triangles: new Uint32Array([0, 1, 2])};
    const physics = await PhysicsWorld.create({terrain: far, groundHeight: () => -1e9, gravity: {x: 0, y: 0, z: 0}}); t.after(() => physics.dispose());
    physics.addTerrainTile('tile', {heights: new Float32Array(81), cells: 8, size: 8, origin: [-4, 0, -4]});
    physics.addRigidBody('shot', {position: [0.37, 6, 0.21], velocity: [0, -speed, 0], shape: sphere});
    for (let n = 0; n < 60; n++) physics.step();
    const y = physics.getRigidPose('shot').position[1];
    ok(y > 0, `${speed} m/s onto a tile: y = ${y}`);
  }
});
