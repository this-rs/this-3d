import test from 'node:test';
import {deepEqual, equal, ok} from 'node:assert/strict';
import {PhysicsWorld} from '@this-rs/3d/physics';
import {createWorld} from '@this-rs/3d/world';

const pivot = [0, 2, 0];
const stop = [0, 3, 0];
const initial = [1, 2, 0];
const rad = .125;
const torque = 5;
const expectedAngle = Math.PI / 2 - 2 * Math.asin(rad);
const sphere = radius => ({kind: 'sphere', radius});
const joint = {kind: 'revolute', a: 'base', b: 'arm', anchorA: [0, 0, 0],
  anchorB: [-1, 0, 0], axisA: [0, 0, 1], axisB: [0, 0, 1]};
const near = (x, y, tol) => ok(Math.abs(x - y) <= tol, `${x} ≉ ${y} (±${tol})`);
const gap = ([x, y, z]) => Math.hypot(x - stop[0], y - stop[1], z - stop[2]) - 2 * rad;
const angle = ([x, y]) => Math.atan2(y - pivot[1], x - pivot[0]);

function source(mode) {
  return {
    format: 'this.world/1',
    scene: {version: '2', nodes: [
      {id: 'base', position: pivot, primitive: sphere(.05)},
      {id: 'arm', position: initial, primitive: sphere(rad)},
      ...(mode === 'absent' ? [] : [{id: 'stop', position: stop, primitive: sphere(rad)}]),
    ]},
    simulation: {gravity: [0, 0, 0], bodies: [
      {id: 'base', mode: 'fixed', shape: sphere(.05), collisionGroups: [1, 0]},
      {id: 'arm', mode: 'dynamic', shape: sphere(rad), density: 120, friction: 0, restitution: 0},
      ...(mode === 'absent' ? [] : [{id: 'stop', mode: 'fixed', shape: sphere(rad), friction: 0,
        restitution: 0, ...(mode === 'sensor' ? {sensor: true} : {})}]),
    ], joints: [joint]},
  };
}

function observe(world, receipt) {
  const pose = world.pose('arm');
  const stopHits = radius => world.overlapSphere({center: pose.position, radius,
    mode: 'fixed', excludeBodyIds: ['base']}).hits.map(hit => hit.id);
  return {receipt, pose, velocity: world.rigidBodyKinematics('arm').angularVelocity[2],
    gap: gap(pose.position), angle: angle(pose.position), nearStop: stopHits(rad + .05),
    overlap: stopHits(rad)};
}

test('revolute stop: proximity, sensor overlap, and load-bearing response are distinct', async t => {
  const worlds = {};
  for (const mode of ['solid', 'sensor', 'absent']) {
    worlds[mode] = await createWorld(source(mode));
    t.after(() => worlds[mode].dispose());
  }
  const snapshots = {};
  const history = {solid: [], sensor: [], absent: []};
  const drive = world => world.step([], {wrenches: [{body: 'arm', atTick: world.tick,
    torque: [0, 0, torque]}]});
  for (let tick = 1; tick <= 60; tick++) {
    for (const [mode, world] of Object.entries(worlds)) {
      history[mode].push(observe(world, drive(world)));
      if (tick === 43) snapshots[mode] = structuredClone(world.checkpoint());
    }
  }

  const {solid, sensor, absent} = history;
  // Same kinematics with or without a non-load-bearing sensor; no hidden motor.
  for (const [i, row] of sensor.entries()) {
    deepEqual(row.pose, absent[i].pose);
    equal(row.velocity, absent[i].velocity);
    deepEqual(row.overlap, [], 'public solid-volume query intentionally excludes sensors');
  }
  const firstNear = solid.findIndex(row => row.nearStop.includes('stop'));
  const firstResponse = solid.findIndex((row, i) => row.velocity < absent[i].velocity - .5);
  const firstOverlap = solid.findIndex(row => row.overlap.includes('stop'));
  const enter = sensor.findIndex(row => row.receipt.sensorEvents?.some(event =>
    event.sensor === 'stop' && event.body === 'arm' && event.kind === 'enter'));
  const exit = sensor.findIndex(row => row.receipt.sensorEvents?.some(event =>
    event.sensor === 'stop' && event.body === 'arm' && event.kind === 'exit'));
  ok(firstNear >= 0 && firstNear < firstResponse && firstResponse < firstOverlap);
  ok(solid[firstNear].gap > 0 && solid[firstNear].gap < .05);
  equal(enter, firstResponse, 'matched sensor crosses the ideal surface in the same interval');
  ok(sensor[enter - 1].gap > 0 && sensor[enter].gap < 0);
  ok(sensor[exit - 1].gap < 0 && sensor[exit].gap > 0);
  ok(!solid.some(row => row.receipt.sensorEvents?.length));
  ok(absent.at(-1).angle > expectedAngle + .8);

  // The arm center is one metre from its hinge. For two ideal equal spheres
  // their centers are separated by a chord of length 2*rad at contact.
  const final = solid.at(-1);
  near(final.angle, expectedAngle, 5e-4);
  near(final.gap, 0, 5e-4);
  near(final.velocity, 0, 1e-3);
  near(Math.hypot(final.pose.position[0], final.pose.position[1] - pivot[1]), 1, 5e-4);

  for (const [mode, snapshot] of Object.entries(snapshots)) {
    const restored = await createWorld(source(mode), {snapshot});
    t.after(() => restored.dispose());
    for (const row of history[mode].slice(43)) deepEqual(observe(restored, drive(restored)), row);
  }
  t.diagnostic(`sampled proximity/solid response/solid overlap: ${firstNear + 1}/${firstResponse + 1}/${firstOverlap + 1}; sensor enter/exit: ${enter + 1}/${exit + 1}; analytic/settled angle: ${expectedAngle}/${final.angle}`);
});

test('backend witness: first positive solver impulse is not a sensor intersection', async t => {
  for (const sensor of [false, true]) {
    const physics = await PhysicsWorld.create({gravity: {x: 0, y: 0, z: 0}});
    t.after(() => physics.dispose());
    physics.addRigidBody('base', {position: pivot, fixed: true, shape: sphere(.05),
      collisionGroups: [1, 0]});
    const arm = physics.addRigidBody('arm', {
      position: initial, shape: sphere(rad), density: 120, friction: 0, restitution: 0});
    const target = physics.addRigidBody('stop', {
      position: stop, fixed: true, shape: sphere(rad), friction: 0, restitution: 0,
      ...(sensor ? {sensor: true} : {})});
    physics.addRevoluteJoint('base', 'arm', joint.anchorA, joint.anchorB, joint.axisA, joint.axisB);
    const a = arm.collider(0), b = target.collider(0);
    let firstImpulse, firstIntersection;
    for (let i = 1; i <= 60; i++) {
      arm.addTorque({x: 0, y: 0, z: torque}, true);
      physics.step();
      arm.resetTorques(false);
      // Narrow Rapier-specific diagnostic, not part of the high-level World receipt.
      firstIntersection ??= physics.world.intersectionPair(a, b) ? i : undefined;
      let impulse = 0;
      physics.world.contactPair(a, b, manifold => {
        for (let j = 0; j < manifold.numContacts(); j++) impulse += manifold.contactImpulse(j);
      });
      if (impulse > 1e-5) firstImpulse ??= [i, impulse];
    }
    if (sensor) {
      ok(firstIntersection > 0);
      equal(firstImpulse, undefined);
    } else {
      equal(firstIntersection, undefined);
      ok(firstImpulse?.[1] > .1);
      const p = arm.translation();
      near(angle([p.x, p.y]), expectedAngle, 5e-4);
    }
    t.diagnostic(`sensor=${sensor}: first intersection=${firstIntersection}; first tick/positive impulse=${firstImpulse}`);
  }
});
