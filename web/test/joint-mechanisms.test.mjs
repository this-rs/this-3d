import assert from 'node:assert/strict';
import test from 'node:test';
import {PhysicsWorld} from '@this-rs/3d';

// Stops, motors and the prismatic slider on top of the revolute joint that
// origin/main already has. Bodies go through the public addRigidBody API. The
// fixed anchor sits at z = 0 and the moving bodies 1 m away along z, so that
// their colliders never touch: a joint does not disable contacts by itself.
const DT = 1 / 60, X = [1, 0, 0], Z = [0, 0, 1], NONE = {x: 0, y: 0, z: 0};
const sphere = {kind: 'sphere', radius: .1};

async function rig(t, options) {
  const world = await PhysicsWorld.create(options);
  t.after(() => world.dispose());
  world.addRigidBody('anchor', {position: [0, 10, 0], shape: sphere, fixed: true});
  const bob = (id, position, rotation, canSleep) => world.addRigidBody(id, {position, rotation, shape: sphere, density: 1000, canSleep});
  const run = ticks => { for (let i = 0; i < ticks; i++) world.step(); };
  const angle = id => { const q = world.getRigidPose(id).rotation; return 2 * Math.atan2(q[2], q[3]); };
  return {world, bob, run, angle};
}

test('a revolute motor reaches its speed and limits stop it', async t => {
  const {world, bob, run, angle} = await rig(t, {gravity: NONE});
  const free = bob('free', [0, 10, 1], undefined, false);
  const motor = world.addRevoluteJoint('anchor', 'free', [0, 0, 1], [0, 0, 0], Z, Z, {motor: {velocity: 2, damping: 100}});
  run(60);
  assert.ok(Math.abs(free.angvel().z - 2) < .05, String(free.angvel().z));
  // The returned joint stays live: retarget the motor and it follows.
  motor.configureMotorVelocity(-1, 100);
  run(60);
  assert.ok(Math.abs(free.angvel().z + 1) < .05, String(free.angvel().z));

  bob('stopped', [0, 10, 2]);
  world.addRevoluteJoint('anchor', 'stopped', [0, 0, 2], [0, 0, 0], Z, Z,
    {limits: [-.5, .5], motor: {velocity: 2, damping: .5}, contacts: false});
  run(120);
  const stop = angle('stopped');
  assert.ok(stop > .45 && stop < .55, String(stop));
});

test('a slow motor stalls on a body that may sleep, and keeps going on one that may not', async t => {
  const {world, bob, run} = await rig(t, {gravity: NONE});
  const sleeper = bob('sleeper', [0, 10, 1]), awake = bob('awake', [0, 10, 2], undefined, false);
  for (const [id, z] of [['sleeper', 1], ['awake', 2]])
    world.addRevoluteJoint('anchor', id, [0, 0, z], [0, 0, 0], Z, Z, {motor: {velocity: 1, damping: 100}});
  run(90);
  // Measured on Rapier 0.21: below 2 rad/s for 0.5 s the body sleeps and the motor does not wake it.
  assert.equal(sleeper.isSleeping(), true);
  assert.equal(sleeper.angvel().z, 0);
  assert.equal(awake.isSleeping(), false);
  assert.ok(Math.abs(awake.angvel().z - 1) < .05, String(awake.angvel().z));
});

test('a slider moves only along its axis, at g sin(theta), up to its limit', async t => {
  const {world, bob, run} = await rig(t);
  const theta = Math.PI / 6, body = bob('cart', [0, 10, 1]);
  world.addPrismaticJoint('anchor', 'cart', [0, 0, 1], [0, 0, 0], [Math.cos(theta), -Math.sin(theta), 0], {limits: [-10, 3]});
  run(30);
  const v = body.linvel(), speed = Math.hypot(v.x, v.y), expected = 9.81 * Math.sin(theta) * 30 * DT;
  t.diagnostic(`slider speed ${speed.toFixed(4)} m/s after 0.5 s, g sin(theta) t = ${expected.toFixed(4)}`);
  assert.ok(Math.abs(speed - expected) / expected < .02, String(speed));
  assert.ok(Math.abs(-v.y / v.x - Math.tan(theta)) < 1e-3);
  assert.ok(Math.abs(body.translation().z - 1) < 1e-4);
  run(240);
  const [x, y] = world.getRigidPose('cart').position;
  assert.ok(Math.abs(Math.hypot(x, y - 10) - 3) < .03, String(Math.hypot(x, y - 10)));
  assert.deepEqual(world.getRigidPose('cart').rotation.map(c => Math.round(c * 1e3) / 1e3), [0, 0, 0, 1]);
});

test('a slider position motor settles on its target', async t => {
  const {world, bob, run} = await rig(t, {gravity: NONE});
  const body = bob('piston', [0, 10, 1]);
  world.addPrismaticJoint('anchor', 'piston', [0, 0, 1], [0, 0, 0], X, {motor: {position: 1.5, stiffness: 200, damping: 60}});
  run(300);
  assert.ok(Math.abs(body.translation().x - 1.5) < .01, String(body.translation().x));
});

test('stops and motors survive a checkpoint', async t => {
  const {world, bob, run, angle} = await rig(t, {gravity: NONE});
  bob('arm', [0, 10, 1]);
  world.addRevoluteJoint('anchor', 'arm', [0, 0, 1], [0, 0, 0], Z, Z, {limits: [-1, 1], motor: {velocity: 3, damping: 50}});
  bob('cart', [0, 10, 2]);
  world.addPrismaticJoint('anchor', 'cart', [0, 0, 2], [0, 0, 0], X, {limits: [0, .5], motor: {velocity: 1, damping: 50}});
  // Slow and sleepless: the activation state must come back with the snapshot too.
  bob('slow', [0, 10, 3], undefined, false);
  world.addRevoluteJoint('anchor', 'slow', [0, 0, 3], [0, 0, 0], Z, Z, {motor: {velocity: .5, damping: 50}});
  run(10);
  const copy = await PhysicsWorld.restore(structuredClone(world.checkpoint()), {gravity: NONE});
  t.after(() => copy.dispose());
  for (let i = 0; i < 90; i++) { world.step(); copy.step(); }
  for (const id of ['arm', 'cart', 'slow']) assert.deepEqual(copy.getRigidPose(id), world.getRigidPose(id));
  assert.ok(angle('arm') > .95 && angle('arm') < 1.05, String(angle('arm')));
  const x = world.getRigidPose('cart').position[0];
  assert.ok(x > .45 && x < .55, String(x));
  const slow = copy.props.get('slow').body;
  assert.equal(slow.isSleeping(), false);
  assert.ok(Math.abs(slow.angvel().z - .5) < .05, String(slow.angvel().z));
});

test('invalid options and misaligned sliders are rejected and leave nothing behind', async t => {
  const {world, bob} = await rig(t);
  bob('bob', [0, 10, 1]);
  // Rolled about the slider axis itself: the axes still align, the frames don't.
  bob('tilted', [0, 10, 2], [Math.sin(.2), 0, 0, Math.cos(.2)]);
  const hinge = extra => () => world.addRevoluteJoint('anchor', 'bob', [0, 0, 1], [0, 0, 0], Z, Z, extra);
  const slide = (b, axis, extra) => () => world.addPrismaticJoint('anchor', b, [0, 0, b === 'tilted' ? 2 : 1], [0, 0, 0], axis, extra);
  const bad = [
    [hinge({limits: [1, -1]}), /limits/], [hinge({limits: [0]}), /limits/], [hinge({stops: [0, 1]}), /options/],
    [hinge({motor: {damping: 1}}), /velocity or a position/], [hinge({motor: {velocity: 1, position: 0, damping: 1}}), /velocity or a position/],
    [hinge({motor: {velocity: 1, damping: -1}}), /motor/], [hinge({motor: {position: 1, damping: 1}}), /motor/],
    [hinge({motor: {velocity: Infinity, damping: 1}}), /motor/], [hinge({contacts: 'no'}), /options/],
    [slide('bob', [0, 0, 0]), /Invalid prismatic joint anchor or axis/], [slide('tilted', X), /share one orientation/],
    [slide('anchor', X), /endpoints/], [slide('bob', X, {limits: [2, 1]}), /limits/],
    [() => world.addPrismaticJoint('anchor', 'bob', [0, 0, 1], [0, 1, 0], X), /Prismatic joint anchors and signed axes must initially align/],
  ];
  for (const [attempt, message] of bad) assert.throws(attempt, {name: 'TypeError', message});
  assert.throws(() => world.addRigidBody('x', {position: [0, 0, 0], shape: sphere, canSleep: 'no'}), TypeError);
  assert.equal(world.world.impulseJoints.len(), 0);
  // The options object is read once: later mutation does not reach the joint.
  const options = {limits: [-1, 1]};
  world.addPrismaticJoint('anchor', 'bob', [0, 0, 1], [0, 0, 0], X, options);
  options.limits[0] = -5;
  assert.equal(world.world.impulseJoints.len(), 1);
});
