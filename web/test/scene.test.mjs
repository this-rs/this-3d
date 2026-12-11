import assert from 'node:assert/strict';
import test from 'node:test';
import {advanceFrame, engineMotion, MOTION_STEP, PhysicsWorld, SceneMotion} from '@this-rs/3d';

test('a 120 Hz consumer samples fresh poses without extra physics steps', async t => {
  const world = await PhysicsWorld.create();
  t.after(() => world.dispose());
  const actor = {id: 0};
  world.addActor(actor.id, 0, 0, 0.4, 0.1);
  const scene = new SceneMotion({pose: a => ({...world.getPosition(a.id), yaw: 0})});
  scene.capture([actor], 0);
  let remainder = 0, previous, repeated = 0;
  for (let frame = 1; frame <= 120; frame++) {
    const next = engineMotion.fixedFrame(remainder, 1 / 120);
    remainder = next.remainder;
    for (let i = 0; i < next.steps; i++) {
      advanceFrame(world, [{id: actor.id, dx: .016, dy: -.002, dz: 0}]);
      scene.capture([actor], world.tickCount * MOTION_STEP);
    }
    const display = scene.sample(next.alpha)[0];
    // Rapier's character controller now and then loses the horizontal part of one
    // tick, on any kind of floor, which repeats at most two 120 Hz samples.
    if (frame > 2) {
      assert.ok(display >= previous);
      repeated += Number(display === previous);
    }
    previous = display;
  }
  assert.equal(world.tickCount, 60);
  assert.ok(repeated <= 4, 'repeated samples: ' + repeated);
  assert.ok(world.getPosition(0).x > 0.9);
});

test('replacement actors do not interpolate from the former occupant', () => {
  const scene = new SceneMotion();
  const first = {x: 1, y: 2, z: 3, yaw: Math.PI};
  const next = {x: 9, y: 8, z: 7, yaw: 1};
  scene.capture([first], 0);
  scene.capture([next], 1);
  assert.deepEqual([...scene.sample(0).subarray(0, 4)], [9, 8, 7, 1]);
  assert.equal(scene.renderTime(0.5), 0.5);
});

test('custom ground, collisions and checkpoint replay use real Rapier', async t => {
  const terrain = {vertices: Float32Array.of(-10, 2, -10, -10, 2, 10, 10, 2, 10, 10, 2, -10),
    triangles: Uint32Array.of(0, 1, 2, 0, 2, 3)};
  const options = {terrain, groundHeight: () => 2};
  const world = await PhysicsWorld.create(options);
  t.after(() => world.dispose());
  world.addActor(0, 0, 0, .5);
  world.addObstacle('wall', 1.65, 2.6, 0, .1, .6, 1);
  world.makeBall('ball', -2, 4, 0);
  advanceFrame(world);
  assert.ok(Math.abs(world.footContact(0, 0, 0).height - 2) < 1e-5);
  const copy = await PhysicsWorld.restore(structuredClone(world.checkpoint()), options);
  t.after(() => copy.dispose());
  const command = {id: 0, dx: .04, dy: -.02, dz: 0};
  let blocked = false;
  assert.throws(() => advanceFrame(world, [command, command]), RangeError);
  assert.equal(world.tickCount, 1);
  for (let frame = 0; frame < 60; frame++) {
    const actual = advanceFrame(world, [command]);
    assert.deepEqual(advanceFrame(copy, [command]), actual);
    blocked ||= actual.movements[0].blocked;
  }
  assert.ok(blocked);
  assert.ok(world.getPosition(0).x < 1.3);
});
