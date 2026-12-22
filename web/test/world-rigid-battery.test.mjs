// Rigid mechanics as the World runs them, against closed forms: a slope, a
// stack, a body faster than a wall is thick, forces a host applies. Where the
// remainders come from is worked out in rigid-remainders.test.mjs.
// Loaded hinges and braking have their own witness: world-hinge-motor.test.mjs.
import test from 'node:test';
import {deepEqual, equal, ok} from 'node:assert/strict';
import {createWorld} from '@this-rs/3d/world';
import {PhysicsWorld} from '@this-rs/3d/physics';
import {DT, G, THICK, WALL, dot, free, incline, shot, slope, stack, stepped} from '../support/rigid-scenes.mjs';

const near = (actual, expected, tolerance, what = '') =>
  ok(Math.abs(actual - expected) <= tolerance, `${what} ${actual} ≠ ${expected} (±${tolerance})`);
const {angle: THETA, along: ALONG, up: UP, lift: LIFT} = incline(20), HALF = .15, DENSITY = 500, TOWER = 6, CUBE = .25;
/** Where the block is along the ramp, and how far above its surface the block's base is. */
function onSlope(world, origin) {
  const p = world.pose('block').position, moved = [p[0] - origin[0], p[1] - origin[1], p[2] - origin[2]];
  return {slid: dot(moved, ALONG), gap: p[0] * UP[0] + (p[1] - LIFT) * UP[1] - HALF, aside: moved[2]};
}
test('on a slope: a block held by friction stays, a block that slides follows g(sin θ − μ cos θ), and the energy that is missing is the integrator\'s',async t=>{
  const report = [];
  // tan 20° = 0.364: friction 0.6 holds the block.
  const held = await createWorld(slope(.6));
  t.after(() => held.dispose());
  const start = held.pose('block').position;
  let settled;
  for (let tick = 1; tick <= 240; tick++) {
    held.step([]);
    if (tick === 30) settled = onSlope(held, start);
  }
  const rest = onSlope(held, start);
  ok(Math.abs(rest.slid) < 5e-4 && Math.abs(rest.slid - settled.slid) < 1e-6, `creep ${rest.slid} m, and none after it settled`);
  ok(rest.gap > -2e-4 && rest.gap <= 0, `it sinks ${-rest.gap} m into the ramp`);
  deepEqual(held.rigidBodyKinematics('block').linearVelocity, [0, 0, 0]);
  report.push({mu: .6, creepMetres: rest.slid, penetrationMetres: -rest.gap});
  for (const mu of [.2, 0]) {
    const world = await createWorld(slope(mu));
    t.after(() => world.dispose());
    const origin = world.pose('block').position, a = G * (Math.sin(THETA) - mu * Math.cos(THETA));
    let deepest = 0;
    const started = performance.now();
    for (let tick = 1; tick <= 60; tick++) { world.step([]); deepest = Math.min(deepest, onSlope(world, origin).gap); }
    const cost = (performance.now() - started) / 60, state = onSlope(world, origin), motion = world.rigidBodyKinematics('block');
    const speed = dot(motion.linearVelocity, ALONG), exact = a / 2, law = stepped(a, 60);
    // After one second. Without friction the block is on the stepped law to a hundredth of a millimetre;
    // with friction it is within one percent of it, and the remainder is reported below.
    near(state.slid, law, mu ? law * .01 : 1e-5, `μ=${mu}: slid`);
    near(speed, a, mu ? a * .005 : 1e-5, `μ=${mu}: speed`);
    ok(Math.abs(state.aside) < 1e-4 && Math.abs(dot(motion.linearVelocity, UP)) < 1e-3, 'it goes down the slope, not across it and not off it');
    ok(deepest > -2e-4, `μ=${mu}: sinks ${-deepest} m`);
    // Energy per kilogram: height lost, motion gained, work of Coulomb friction over the distance slid.
    const lost = G * state.slid * Math.sin(THETA), gained = speed * speed / 2, friction = mu * G * Math.cos(THETA) * state.slid;
    const missing = (lost - gained - friction) / lost, owed = (1 - mu / Math.tan(THETA)) / 240;
    // A body that has moved a·h²·N(N+1)/2 at the speed a·h·N lacks one part in N of the energy, less what friction took.
    near(missing, owed, mu ? 3e-4 : 3e-5, `μ=${mu}: share of the potential energy that is missing`);
    report.push({mu, slidMetres: state.slid, lawMetres: exact, steppedLawMetres: law, remainderMetres: state.slid - law, speed, lawSpeed: a, penetrationMetres: -deepest,
      missingEnergyFraction: missing, msPerTick: Number(cost.toFixed(3))});
  }
  // The measures see a wrong sign: uphill, or friction that pushes, is far outside them.
  const [, slipping] = report, wrongSign = -slipping.lawMetres, aiding = G * (Math.sin(THETA) + .2 * Math.cos(THETA)) / 2;
  ok(Math.abs(slipping.slidMetres - wrongSign) > 1 && slipping.slidMetres < aiding * .8);
  t.diagnostic(JSON.stringify(report));
});

test('a stack of six cubes stays where it was built: drift, penetration and rest are measured, and nothing creeps afterwards',async t=>{
  const world = await createWorld(stack());
  t.after(() => world.dispose());
  const measure = () => {
    let drift = 0, deepest = 0, speed = 0;
    for (let i = 0; i < TOWER; i++) {
      const p = world.pose('cube' + i).position, below = i ? world.pose('cube' + (i - 1)).position[1] + CUBE : 2;
      drift = Math.max(drift, Math.hypot(p[0], p[2]));
      deepest = Math.min(deepest, p[1] - CUBE - below);
      speed = Math.max(speed, Math.hypot(...world.rigidBodyKinematics('cube' + i).linearVelocity));
    }
    return {drift, penetration: -deepest, speed, top: world.pose('cube' + (TOWER - 1)).position[1]};
  };
  const started = performance.now();
  for (let tick = 0; tick < 300; tick++) world.step([]);
  const cost = (performance.now() - started) / 300, early = measure();
  for (let tick = 0; tick < 300; tick++) world.step([]);
  const late = measure(), built = 2 + CUBE + 2 * CUBE * (TOWER - 1);
  ok(late.drift < 1e-3, `sideways drift ${late.drift} m`);
  ok(late.penetration < 3e-3, `deepest interface ${late.penetration} m`);
  ok(built - late.top < 1e-2 && late.top <= built, `the top is ${built - late.top} m lower than built`);
  equal(late.speed, 0, 'at rest');
  deepEqual(late, early, 'after five seconds it is where it was after ten: no creep');
  t.diagnostic(JSON.stringify({cubes: TOWER, driftMetres: late.drift, deepestInterfaceMetres: late.penetration, topLowerByMetres: built - late.top, msPerTick: Number(cost.toFixed(3))}));
});

test('a body that crosses many wall thicknesses in one tick does not tunnel, and leaves with the restitution it was given',async t=>{
  const rows = [];
  for (const [speed, restitution, radius] of [[20, .5, .05], [80, .5, .05], [80, 1, .01], [200, .25, .05], [80, 0, .05]]) {
    const world = await createWorld(shot(speed, restitution, radius));
    t.after(() => world.dispose());
    const face = WALL - THICK - radius;
    let furthest = -Infinity, out;
    for (let tick = 0; tick < 20; tick++) {
      world.step([]);
      furthest = Math.max(furthest, world.pose('ball').position[0]);
      out = world.rigidBodyKinematics('ball').linearVelocity;
    }
    // The centre never passes where the ball touches the wall.
    ok(furthest <= face + 1e-4, `${speed} m/s: reached ${furthest}, the face is at ${face}`);
    near(furthest, face, 2e-3, 'it does reach the wall:');
    near(out[0], -restitution * speed, speed * 1e-3, `${speed} m/s, restitution ${restitution}: leaves at`);
    ok(Math.abs(out[1]) < 1e-6 && Math.abs(out[2]) < 1e-6, 'straight back');
    rows.push({speed, thicknessesPerTick: Number((speed * DT / (2 * THICK)).toFixed(1)), restitution, furthest, face, leaves: out[0]});
  }
  // Control: the same shot at a wall it does not collide with goes through. The measure above would refuse it.
  const through = await createWorld(shot(80, .5, .05, true));
  t.after(() => through.dispose());
  for (let tick = 0; tick < 20; tick++) through.step([]);
  ok(through.pose('ball').position[0] > WALL + 10, 'without a collision the ball is far behind the wall');
  equal(through.rigidBodyKinematics('ball').linearVelocity[0], 80);
  t.diagnostic(JSON.stringify(rows));
});

test('a force is neither lost nor turned round: impulse, torque and free fall equal the stepped law to rounding',async t=>{
  // Zero gravity, a constant force for thirty ticks, then nothing.
  const world = await createWorld(free(0));
  t.after(() => world.dispose());
  const {mass} = world.rigidBodyKinematics('probe'), force = [12, -7, 3], torque = [0, .5, 0];
  near(mass, 1000 * 4 / 3 * Math.PI * .2 ** 3, 1e-6, 'mass');
  for (let tick = 0; tick < 30; tick++) world.step([], {wrenches: [{body: 'probe', atTick: world.tick, force, torque}]});
  const pushed = world.rigidBodyKinematics('probe'), inertia = .4 * mass * .2 ** 2;
  for (let k = 0; k < 3; k++) near(pushed.linearVelocity[k], force[k] * 30 * DT / mass, 1e-6, 'Δv axis ' + k);
  near(pushed.angularVelocity[1], torque[1] * 30 * DT / inertia, 1e-4, 'Δω');
  for (let tick = 0; tick < 30; tick++) world.step([]);
  deepEqual(world.rigidBodyKinematics('probe').linearVelocity, pushed.linearVelocity, 'and it coasts');
  // The opposite force brings it back to rest.
  for (let tick = 0; tick < 30; tick++) world.step([], {wrenches: [{body: 'probe', atTick: world.tick, force: force.map(f => -f), torque: torque.map(f => -f)}]});
  for (const v of world.rigidBodyKinematics('probe').linearVelocity) near(v, 0, 1e-6, 'back to rest');
  // Free fall for one second: the stepped law exactly, which is g·t·dt/8 further than the continuous one.
  const falling = await createWorld(free(-G));
  t.after(() => falling.dispose());
  const top = falling.pose('probe').position[1];
  for (let tick = 0; tick < 60; tick++) falling.step([]);
  const fell = top - falling.pose('probe').position[1], law = stepped(G, 60);
  near(fell, law, 2e-5, 'fall');
  near(law - G / 2, G * DT / 8, 1e-12, 'the integrator term');
  // Not one step per tick, and not two: those laws are 6 cm and 2 cm away.
  ok(Math.abs(fell - G * DT * DT * 60 * 61 / 2) > .05 && Math.abs(fell - G * (DT / 2) ** 2 * 120 * 121 / 2) > .015);
  near(falling.rigidBodyKinematics('probe').linearVelocity[1], -G, 5e-5, 'speed');
  ok(fell > 4.9 && falling.pose('probe').position[1] < top, 'downwards');
});

test('reading diagnostics changes nothing: the same journal and checkpoint with and without them, and after a restore',async t=>{
  for (const [name, document, ticks] of [['slope', slope(.2), 60], ['stack', stack(), 120], ['shot', shot(80, .5, .05), 20]]) {
    const quiet = await createWorld(document), watched = await createWorld(document);
    t.after(() => { quiet.dispose(); watched.dispose(); });
    const ids = document.simulation.bodies.map(body => body.id);
    let read = 0, middle;
    for (let tick = 0; tick < ticks; tick++) {
      deepEqual(watched.step([]), quiet.step([]), name);
      for (const id of ids) {
        watched.pose(id); watched.rigidBodyKinematics(id); watched.rigidBodyReference(id);
        read += 3;
      }
      watched.raycast({origin: [0, 9, 0], direction: [0, -1, 0], maxDistance: 20});
      watched.overlapSphere({center: [0, 3, 0], radius: 1});
      if (tick === Math.floor(ticks / 2)) middle = watched.checkpoint();
    }
    ok(read > 100);
    deepEqual(watched.journal(), quiet.journal(), name);
    deepEqual(watched.checkpoint(), quiet.checkpoint(), name);
    // From the middle, a restored world steps to the same end.
    const restored = await createWorld(document, {snapshot: middle});
    t.after(() => restored.dispose());
    while (restored.tick < quiet.tick) restored.step([]);
    deepEqual(restored.checkpoint(), quiet.checkpoint(), name + ' restored');
  }
});

test('under refinement: free fall and a frictionless slope converge at first order; the depth of a stack does not depend on the step',async t=>{
  const ramp = [0, 0, Math.sin(-THETA / 2), Math.cos(-THETA / 2)], rows = [];
  for (const dt of [1 / 60, 1 / 120, 1 / 240]) {
    const steps = Math.round(1 / dt), row = {dt};
    // Free fall.
    const air = await PhysicsWorld.create({gravity: {x: 0, y: -G, z: 0}});
    air.world.timestep = dt;
    const drop = air.addRigidBody('drop', {position: [0, 50, 0], shape: {kind: 'sphere', radius: .2}, density: 1000});
    for (let i = 0; i < steps; i++) air.step();
    row.fall = (50 - drop.translation().y) - G / 2;
    // Slopes, with and without friction.
    for (const mu of [0, .2]) {
      const physics = await PhysicsWorld.create({gravity: {x: 0, y: -G, z: 0}});
      physics.world.timestep = dt;
      const at = (along, up) => [ALONG[0] * along + UP[0] * up, LIFT + ALONG[1] * along + UP[1] * up, 0];
      physics.addRigidBody('ramp', {position: at(0, -.1), rotation: ramp, shape: {kind: 'box', halfExtents: [5, .1, 1]}, fixed: true, friction: mu});
      const block = physics.addRigidBody('block', {position: at(-3, HALF), rotation: ramp, shape: {kind: 'box', halfExtents: [HALF, HALF, HALF]}, density: DENSITY, friction: mu});
      const from = block.translation(), origin = [from.x, from.y, from.z];
      for (let i = 0; i < steps; i++) physics.step();
      const p = block.translation(), slid = dot([p.x - origin[0], p.y - origin[1], p.z - origin[2]], ALONG);
      row[mu ? 'frictionSlope' : 'smoothSlope'] = slid - G * (Math.sin(THETA) - mu * Math.cos(THETA)) / 2;
    }
    // A stack: how deep the worst interface is after two seconds.
    const pile = await PhysicsWorld.create({gravity: {x: 0, y: -G, z: 0}});
    pile.world.timestep = dt;
    pile.addRigidBody('slab', {position: [0, 1.5, 0], shape: {kind: 'box', halfExtents: [3, .5, 3]}, fixed: true});
    const cubes = Array.from({length: TOWER}, (_, i) => pile.addRigidBody('cube' + i, {position: [0, 2 + CUBE + 2 * CUBE * i, 0], shape: {kind: 'box', halfExtents: [CUBE, CUBE, CUBE]}, density: 400}));
    for (let i = 0; i < 2 * steps; i++) pile.step();
    row.stackPenetration = Math.max(...cubes.map((cube, i) => (i ? cubes[i - 1].translation().y + CUBE : 2) - (cube.translation().y - CUBE)));
    rows.push(row);
  }
  // What the integrator owes: a·T·dt/8 for a constant acceleration a over T = 1 s. It halves with the step.
  for (const [key, a] of [['fall', G], ['smoothSlope', G * Math.sin(THETA)]]) {
    rows.forEach(row => near(row[key], a * row.dt / 8, a * row.dt / 8 * (key === 'fall' ? 2e-3 : 2e-2), `${key} at dt ${row.dt}`));
    for (let i = 1; i < rows.length; i++) ok(rows[i - 1][key] / rows[i][key] > 1.95 && rows[i - 1][key] / rows[i][key] < 2.05, `${key} halves: ${rows.map(row => row[key])}`);
  }
  // With friction a sub-step's worth of speed comes on top, and a stack is as deep at any step: rigid-remainders.test.mjs says why.
  for (const row of rows) ok(Math.abs(row.frictionSlope) < .02 && row.stackPenetration > 0 && row.stackPenetration < 4e-3, JSON.stringify(row));
  t.diagnostic(JSON.stringify(rows));
});
