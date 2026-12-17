// A fast body against a thin target: what PhysicsWorld guarantees, and what it
// does not. Speed × thickness × kind of target × CCD flag of both bodies × how
// the speed was given, at several fractions of a step. No delay, no randomness.
// The measurements behind it are in docs/physics-velocity-limit.md.
import test from 'node:test';
import {deepEqual, equal, ok} from 'node:assert/strict';
import {LINEAR_VELOCITY_LIMIT, PhysicsWorld} from '@this-rs/3d';

const weightless = {x: 0, y: 0, z: 0};
const RADIUS = 0.05;
const ball = {kind: 'sphere', radius: RADIUS};
const SPEEDS = [25, 50, 100, 200, LINEAR_VELOCITY_LIMIT];
const THICKNESSES = [0.1, 0.02, 0.002];
// The shot starts between 11 mm and one step of travel away from the near
// face, so that the face is reached at every fraction of a step, the first
// step after the launch included.
const PHASES = [0, 0.3, 0.6, 0.95];
// The near face is never passed by more than this (measured: 2 µm).
const SLOP = 1e-3;

// One shot along +x at a plate centred on the origin of x. Returns how far the
// shot went past the near face at worst (negative: it never reached it), and
// the bodies' final state.
async function shoot(t, {target, thickness, speed, phase, launch = 'create', shotCcd = true, targetCcd = true,
  targetSpeed = 0, targetDensity = 20000, shotDensity = 1, aim = [5.1, 0.07], sleep = false, refresh = false, steps = 24}) {
  const physics = await PhysicsWorld.create({gravity: weightless});
  t.after(() => physics.dispose());
  const kind = target === 'fixed' ? {fixed: true} : target === 'kinematic' ? {kinematic: true}
    : {density: targetDensity, velocity: [-targetSpeed, 0, 0]};
  const wall = physics.addRigidBody('wall', {position: [0, 5, 0], shape: {kind: 'box', halfExtents: [thickness / 2, 2, 2]}, ...kind});
  if (target === 'dynamic' && !targetCcd) wall.enableCcd(false);
  const start = -(thickness / 2 + RADIUS) - 0.011 - phase * (speed + targetSpeed) / 60;
  const spec = {position: [start, ...aim], shape: ball, density: shotDensity};
  let shot;
  if (launch === 'create') shot = physics.addRigidBody('shot', {...spec, velocity: [speed, 0, 0]});
  else {
    shot = physics.addRigidBody('shot', spec);
    for (let n = 0; n < (sleep ? 120 : 1); n++) physics.step();
    equal(shot.isSleeping(), sleep);
    if (launch === 'set') physics.setRigidVelocity('shot', [speed, 0, 0]);
    else shot.setLinvel({x: speed, y: 0, z: 0}, true);
  }
  if (!shotCcd) shot.enableCcd(false);
  // World does this before its first step, so that rays see the new bodies.
  if (refresh) physics.refreshQueries();
  let past = -Infinity;
  for (let n = 0; n < steps; n++) {
    physics.step();
    past = Math.max(past, shot.translation().x - wall.translation().x + thickness / 2 + RADIUS);
  }
  return {past, shot, wall, physics};
}

test('a fast sphere is held by a thin target of every kind, whatever the CCD flags and however it was launched', async t => {
  const targets = [['dynamic', true], ['dynamic', false], ['kinematic', true], ['fixed', true]];
  let cases = 0, worst = -Infinity;
  for (const [target, targetCcd] of targets) for (const thickness of THICKNESSES) for (const speed of SPEEDS)
    for (const shotCcd of [true, false]) for (const launch of ['create', 'set', 'raw']) for (const phase of PHASES) {
      const {past, shot} = await shoot(t, {target, targetCcd, thickness, speed, shotCcd, launch, phase});
      const label = `${target}${targetCcd ? '' : ' (CCD off)'} ${thickness} m, ${speed} m/s, shot CCD ${shotCcd ? 'on' : 'off'}, ${launch}, phase ${phase}`;
      ok(past <= SLOP, `${label}: passed the near face by ${past} m`);
      ok(past >= -SLOP, `${label}: never reached the face (${past} m)`);
      ok(Math.abs(shot.linvel().x) <= 1e-3 * speed, `${label}: still moving at ${shot.linvel().x} m/s`);
      cases++; worst = Math.max(worst, past);
    }
  equal(cases, 4 * 3 * 5 * 2 * 3 * 4);
  t.diagnostic(`${cases} shots, the near face passed by ${(worst * 1e6).toFixed(1)} µm at worst`);
});

test('the target may move too: closing speeds up to twice the limit, and a target that flees', async t => {
  for (const thickness of THICKNESSES) for (const [speed, targetSpeed] of [[400, 400], [25, 400], [400, 25], [0, 400], [0, 25], [100, -50], [400, -390]])
    for (const phase of PHASES) {
      const {past} = await shoot(t, {target: 'dynamic', thickness, speed, targetSpeed, phase});
      ok(past <= SLOP && past >= -SLOP, `${thickness} m, shot ${speed} m/s, target ${targetSpeed} m/s towards it, phase ${phase}: ${past} m`);
    }
});

test('a light target is pushed, not crossed, and the momentum of the pair is kept', async t => {
  // 1.05 kg shot at the centre of a 1.6 kg plate, both frictionless enough
  // not to spin: an off-centre hit turns the plate and is not measured here.
  for (const speed of SPEEDS) for (const phase of PHASES) {
    const {past, shot, wall} = await shoot(t, {target: 'dynamic', thickness: 0.1, speed, phase, targetDensity: 1, shotDensity: 2000, aim: [5, 0]});
    ok(past <= SLOP, `${speed} m/s, phase ${phase}: passed the near face by ${past} m`);
    const before = shot.mass() * speed, after = shot.mass() * shot.linvel().x + wall.mass() * wall.linvel().x;
    ok(Math.abs(after - before) <= 1e-3 * before, `${speed} m/s: momentum ${after} vs ${before}`);
    ok(wall.linvel().x > 0.3 * speed, `${speed} m/s: the plate leaves at ${wall.linvel().x} m/s`);
  }
});

test('a speed gained from gravity is swept like a speed that was written', async t => {
  for (const [height, thickness] of [[5, 0.02], [40, 0.02], [200, 0.002]]) {
    const physics = await PhysicsWorld.create({radius: 1e6}); t.after(() => physics.dispose());
    // A dynamic plate lying on two fixed legs, one metre above the floor.
    const plate = physics.addRigidBody('plate', {position: [0, 1 + thickness / 2, 0], shape: {kind: 'box', halfExtents: [2, thickness / 2, 2]}, density: 2000});
    for (const [id, x] of [['a', -1.9], ['b', 1.9]]) physics.addRigidBody(id, {position: [x, 0.5, 0], fixed: true, shape: {kind: 'box', halfExtents: [0.1, 0.5, 2]}});
    for (let n = 0; n < 120; n++) physics.step();
    const drop = physics.addRigidBody('drop', {position: [0.1, height, 0.07], shape: ball});
    let top = 0;
    for (let n = 0; n < 600; n++) {
      physics.step();
      top = Math.max(top, -drop.linvel().y);
      ok(drop.translation().y > plate.translation().y, `dropped from ${height} m: under the ${thickness} m plate at step ${n}`);
    }
    ok(top > Math.sqrt(2 * 9.81 * (height - 1.2)) * 0.9, `it did fall fast: ${top} m/s`);
    ok(Math.abs(drop.translation().y - (1 + thickness + RADIUS)) < 0.01, `it rests on the plate: y = ${drop.translation().y}`);
  }
});

test('refreshQueries() between the launch and the step does not lose the sweep', async t => {
  for (const thickness of THICKNESSES) for (const speed of SPEEDS) for (const launch of ['create', 'set']) for (const phase of PHASES) {
    const {past} = await shoot(t, {target: 'dynamic', thickness, speed, phase, launch, refresh: true});
    ok(past <= SLOP && past >= -SLOP, `${thickness} m, ${speed} m/s, ${launch}, phase ${phase}: ${past} m`);
  }
});

test('a sleeping body launched with setRigidVelocity is held from its first step', async t => {
  for (const thickness of THICKNESSES) for (const speed of SPEEDS) for (const phase of PHASES) {
    const {past} = await shoot(t, {target: 'dynamic', thickness, speed, phase, launch: 'set', sleep: true});
    ok(past <= SLOP && past >= -SLOP, `${thickness} m, ${speed} m/s, phase ${phase}: ${past} m`);
  }
});

test('only a fast body is swept, and a body that stops is no longer', async t => {
  const physics = await PhysicsWorld.create({gravity: weightless}); t.after(() => physics.dispose());
  physics.addRigidBody('wall', {position: [3, 5, 0], shape: {kind: 'box', halfExtents: [0.05, 2, 2]}, density: 20000});
  // Fast: more than a quarter of the thinnest dimension in a step, 1.5 m/s for this sphere.
  const slow = physics.addRigidBody('slow', {position: [0, 5, 1], velocity: [1.4, 0, 0], shape: ball});
  const fast = physics.addRigidBody('fast', {position: [0, 5, -1], velocity: [1.6, 0, 0], shape: ball});
  const plate = physics.addRigidBody('plate', {position: [0, 8, 0], velocity: [0, 0.4, 0], shape: {kind: 'box', halfExtents: [1, 0.01, 1]}});
  const still = physics.addRigidBody('still', {position: [0, 3, 0], shape: ball});
  deepEqual([slow, fast, plate, still].map(body => body.softCcdPrediction() > 0), [false, true, true, false]);
  physics.step();
  deepEqual([slow, fast, plate, still].map(body => body.softCcdPrediction() > 0), [false, true, true, false]);
  physics.setRigidVelocity('slow', [0, 30, 0]);
  equal(slow.softCcdPrediction() > 0, true);
  // The fast sphere reaches the wall and stops there: no longer swept.
  for (let n = 0; n < 240; n++) physics.step();
  ok(Math.abs(fast.translation().x - (3 - 0.05 - RADIUS)) < 0.01, `stopped at the wall: x = ${fast.translation().x}`);
  equal(fast.softCcdPrediction(), 0);
  // Every dynamic body keeps Rapier's own CCD flag, as before.
  ok([slow, fast, plate, still].every(body => body.isCcdEnabled()));
});

test('a shot in flight continues identically from a checkpoint, and twice from the same history', async t => {
  async function scene() {
    const physics = await PhysicsWorld.create({gravity: weightless}); t.after(() => physics.dispose());
    physics.addRigidBody('wall', {position: [0, 5, 0], shape: {kind: 'box', halfExtents: [0.01, 2, 2]}, density: 20000});
    for (let i = 0; i < 6; i++) physics.addRigidBody('shot' + i, {position: [-8 - i, 4 + i * 0.4, i * 0.3 - 0.7], velocity: [150 + 40 * i, 0, 0], shape: ball, density: 400});
    return physics;
  }
  const ids = ['wall', 'shot0', 'shot1', 'shot2', 'shot3', 'shot4', 'shot5'];
  const poses = physics => ids.map(id => physics.getRigidPose(id));
  const direct = await scene(), twin = await scene();
  direct.step(); direct.step(); twin.step(); twin.step();
  const restored = await PhysicsWorld.restore(direct.checkpoint()); t.after(() => restored.dispose());
  for (let tick = 3; tick <= 40; tick++) {
    direct.step(); twin.step(); restored.step();
    deepEqual(poses(twin), poses(direct), `same history at tick ${tick}`);
    deepEqual(poses(restored), poses(direct), `restored at tick ${tick}`);
  }
  deepEqual(restored.checkpoint().bytes, direct.checkpoint().bytes);
  // And the plate was hit, not crossed: 6.4 t against six shots of 0.2 kg.
  const wall = direct.getRigidPose('wall').position[0];
  ok(wall > 1e-3 && wall < 0.05, `the plate was pushed: x = ${wall}`);
  for (const id of ids.slice(1)) {
    const x = direct.getRigidPose(id).position[0];
    ok(x < wall && x > wall - 0.2, `${id} is on the near side of the plate, against it: x = ${x}`);
  }
});

test('the hit of a fast body is one contact event, with the impulse that stopped it', async t => {
  for (const speed of [25, LINEAR_VELOCITY_LIMIT]) {
    const physics = await PhysicsWorld.create({gravity: weightless}); t.after(() => physics.dispose());
    physics.addRigidBody('wall', {position: [0, 5, 0], shape: {kind: 'box', halfExtents: [0.01, 2, 2]}, density: 20000});
    const shot = physics.addRigidBody('shot', {position: [-6.013, 5.1, 0.07], velocity: [speed, 0, 0], shape: ball, density: 2000, contactEvents: true});
    const events = [];
    for (let n = 0; n < 30; n++) { physics.step(); events.push(...physics.drainContactEvents().events); }
    equal(events.length, 1, `${speed} m/s: ${JSON.stringify(events)}`);
    const [hit] = events;
    deepEqual([hit.kind, hit.a, hit.b], ['begin', {kind: 'body', id: 'wall', part: 0}, {kind: 'body', id: 'shot', part: 0}]);
    ok(hit.normal[0] < -0.999, `normal from the plate to the shot: ${hit.normal}`);
    ok(Math.abs(hit.impulse - shot.mass() * speed) <= 0.01 * shot.mass() * speed, `impulse ${hit.impulse} vs ${shot.mass() * speed}`);
  }
});

// Not guaranteed. Each case below is measured to fail today; it is kept so
// that the day one of them holds, the limits in the documentation are revised.
test('known limits: what is not swept still passes through', async t => {
  // 1. A speed written straight to the Rapier body of a sleeping body: it
  //    joins the awake bodies at the next step, one step too late.
  const {past} = await shoot(t, {target: 'dynamic', thickness: 0.02, speed: 100, phase: 0.3, launch: 'raw', sleep: true});
  ok(past > 0.02 + 2 * RADIUS, `raw write on a sleeping body: ${past} m`);

  // 2. A fast kinematic body: only dynamic bodies are swept, and the sphere
  //    it runs into is at rest.
  {
    const physics = await PhysicsWorld.create({gravity: weightless}); t.after(() => physics.dispose());
    const plate = physics.addRigidBody('plate', {position: [-1, 5, 0], kinematic: true, shape: {kind: 'box', halfExtents: [0.01, 2, 2]}});
    const rest = physics.addRigidBody('rest', {position: [0, 5.1, 0.07], shape: ball});
    physics.step();
    for (let n = 0; n < 40; n++) { plate.setNextKinematicTranslation({x: plate.translation().x + 100 / 60, y: 5, z: 0}); physics.step(); }
    ok(rest.translation().x < plate.translation().x, 'the kinematic plate went through the resting sphere');
    equal(rest.linvel().x, 0);
  }

  // 3. Rotation: the sweep follows the linear velocity only. The end of a
  //    bar spinning at the angular cap passes a small sphere without a touch.
  {
    const physics = await PhysicsWorld.create({gravity: weightless}); t.after(() => physics.dispose());
    const bar = physics.addRigidBody('bar', {position: [0, 5, 0], shape: {kind: 'box', halfExtents: [2, 0.01, 0.2]}, density: 20000});
    const rest = physics.addRigidBody('rest', {position: [1.8, 5.3, 0], shape: ball});
    physics.step();
    bar.setAngvel({x: 0, y: 0, z: 47}, true);
    for (let n = 0; n < 30; n++) physics.step();
    deepEqual({...rest.linvel()}, {x: 0, y: 0, z: 0});
  }
});
