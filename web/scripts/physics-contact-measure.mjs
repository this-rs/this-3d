// Measurements behind docs/physics-velocity-limit.md and
// docs/physics-contact-events.md. Run from web/: node scripts/physics-contact-measure.mjs
import {LINEAR_VELOCITY_LIMIT, PhysicsWorld} from '@this-rs/3d';

const weightless = {x: 0, y: 0, z: 0};
const FAR = {vertices: new Float32Array([0, -9000, 0, 1, -9000, 0, 0, -9000, 1]), triangles: new Uint32Array([0, 1, 2])};
const median = values => values.toSorted((a, b) => a - b)[Math.floor(values.length / 2)];

// 1. What the backend does with a speed above the limit, written straight to a body.
{
  const physics = await PhysicsWorld.create({gravity: weightless});
  const rows = [];
  for (const [n, asked] of [100, 300, 400, 401, 800, 1600].entries()) {
    const body = physics.addRigidBody('free' + n, {position: [0, 5 + n, 0], shape: {kind: 'sphere', radius: 0.05}});
    body.setLinvel({x: asked, y: 0, z: 0}, true);
    physics.step();
    rows.push({'asked (m/s)': asked, 'moved (m/s)': +(body.translation().x * 60).toFixed(2), 'linvel after the step': +body.linvel().x.toFixed(2)});
  }
  const spin = physics.addRigidBody('spin', {position: [0, 20, 0], shape: {kind: 'sphere', radius: 0.05}});
  spin.setAngvel({x: 500, y: 0, z: 0}, true); physics.step();
  console.log('# Speed written to the Rapier body, bypassing validation'); console.table(rows);
  console.log('angular velocity 500 rad/s asked ->', +spin.angvel().x.toFixed(3), 'rad/s after one step');
  physics.dispose();
}

// 2. Tunnelling of a 5 cm sphere through a thin target.
async function shot({target, thickness, speed, ccd, targetCcd = true}) {
  const tile = target === 'terrain tile';
  const physics = await PhysicsWorld.create(tile ? {terrain: FAR, groundHeight: () => -1e9, gravity: weightless} : {gravity: weightless});
  const wall = {kind: 'box', halfExtents: [thickness / 2, target === 'fixed mesh' ? 6 : 2, target === 'fixed mesh' ? 6 : 2]};
  if (tile) physics.addTerrainTile('tile', {heights: new Float32Array(81), cells: 8, size: 8, origin: [-4, 0, -4]});
  else if (target.startsWith('fixed')) physics.addRigidBody('wall', {position: [0, 5, 0], fixed: true, shape: wall});
  else if (target === 'kinematic') physics.addRigidBody('wall', {position: [0, 5, 0], kinematic: true, shape: wall});
  else physics.addRigidBody('wall', {position: [0, 5, 0], density: 20000, shape: wall}).enableCcd(targetCcd);
  const body = physics.addRigidBody('shot', {position: tile ? [0.37, 6, 0.21] : [-6.013, 5.1, 0.07], shape: {kind: 'sphere', radius: 0.05}});
  body.enableCcd(ccd);
  physics.step();
  body.setLinvel(tile ? {x: 0, y: -speed, z: 0} : {x: speed, y: 0, z: 0}, true);
  let through = false;
  for (let n = 0; n < 60 && !through; n++) {
    physics.step();
    if (!physics.getRigidPose('shot')) through = true;
    else { const [x, y] = physics.getRigidPose('shot').position; through = tile ? y < -0.05 : x > thickness / 2; }
  }
  physics.dispose();
  return through ? 'THROUGH' : 'held';
}
{
  const rows = [];
  const targets = [['fixed box', true], ['fixed mesh', true], ['terrain tile', true], ['kinematic', true], ['dynamic', true], ['dynamic', false]];
  for (const [target, targetCcd] of targets) for (const thickness of target === 'terrain tile' ? [0] : [0.1, 0.02]) for (const ccd of [true, false]) {
    const row = {target: target === 'dynamic' ? `dynamic (its CCD ${targetCcd ? 'on' : 'off'})` : target, 'thickness (m)': thickness, 'shot CCD': ccd ? 'on' : 'off'};
    for (const speed of [25, 50, 100, 200, LINEAR_VELOCITY_LIMIT]) row[speed + ' m/s'] = await shot({target, thickness, speed, ccd, targetCcd});
    rows.push(row);
  }
  console.log('\n# Sphere of radius 0.05 m against a thin target, 60 Hz'); console.table(rows);
}

// 3. Cost of a step. `count` spheres at rest on the floor, or floating apart.
async function cost({count, resting, ccd = true, events = false, steps = 300}) {
  const physics = await PhysicsWorld.create({gravity: resting ? {x: 0, y: -9.81, z: 0} : weightless, radius: 1e6,
    terrain: {vertices: new Float32Array([-200, 0, -200, 200, 0, -200, 200, 0, 200, -200, 0, 200]), triangles: new Uint32Array([0, 2, 1, 0, 3, 2])}});
  const side = Math.ceil(Math.sqrt(count));
  for (let n = 0; n < count; n++) {
    const body = physics.addRigidBody('b' + n, {position: [(n % side - side / 2) * 0.6, resting ? 0.2 : 5, (Math.floor(n / side) - side / 2) * 0.6],
      shape: {kind: 'sphere', radius: 0.2}, ...(events ? {contactEvents: true} : {})});
    body.enableCcd(ccd);
  }
  let seen = 0;
  const one = () => { const start = performance.now(); physics.step(); if (events) seen += physics.drainContactEvents().events.length; return performance.now() - start; };
  const first = one();
  for (let n = 0; n < 120; n++) one();
  const begun = seen; seen = 0;
  const times = []; for (let n = 0; n < steps; n++) times.push(one());
  physics.dispose();
  return {first, median: median(times), begun, later: seen};
}
{
  const rows = [];
  for (const [label, count, resting] of [['0 contacts (1000 bodies apart)', 1000, false], ['100 contacts', 100, true], ['1000 contacts', 1000, true]]) {
    let off, on, firstOff = Infinity, firstOn = Infinity;
    for (let run = 0; run < 5; run++) {
      off = await cost({count, resting}); on = await cost({count, resting, events: true});
      firstOff = Math.min(firstOff, off.first); firstOn = Math.min(firstOn, on.first);
    }
    rows.push({scene: label, 'events off (ms/step)': +off.median.toFixed(3), 'events on (ms/step)': +on.median.toFixed(3),
      'first step off (ms)': +firstOff.toFixed(2), 'first step on (ms)': +firstOn.toFixed(2), 'begin events': on.begun, 'events at rest': on.later});
  }
  console.log('\n# Cost of contact events: median of 300 steps at rest, and the first step (all contacts begin), best of 5'); console.table(rows);
  const ccd = [];
  for (const [label, count, resting] of [['1000 bodies apart', 1000, false], ['1000 bodies at rest', 1000, true]]) {
    const on = await cost({count, resting, ccd: true}), off = await cost({count, resting, ccd: false});
    ccd.push({scene: label, 'CCD on (ms/step)': +on.median.toFixed(3), 'CCD off (ms/step)': +off.median.toFixed(3)});
  }
  // Falling fast: CCD has motion to clamp.
  for (const enabled of [true, false]) {
    const physics = await PhysicsWorld.create({radius: 1e6});
    for (let n = 0; n < 1000; n++) physics.addRigidBody('b' + n, {position: [(n % 32 - 16) * 0.6, 40 + (n % 7), (Math.floor(n / 32) - 16) * 0.6], velocity: [0, -100, 0], shape: {kind: 'sphere', radius: 0.2}}).enableCcd(enabled);
    const times = []; for (let n = 0; n < 40; n++) { const start = performance.now(); physics.step(); times.push(performance.now() - start); }
    ccd.push({scene: `1000 bodies hitting the floor at 100 m/s, CCD ${enabled ? 'on' : 'off'}`, 'worst step (ms)': +Math.max(...times).toFixed(2), 'median (ms/step)': +median(times).toFixed(3)});
    physics.dispose();
  }
  console.log('\n# Cost of continuous collision detection'); console.table(ccd);
}

// 4. Cost of sweeping fast bodies: 1000 awake spheres, weightless, flying
// apart in parallel lanes. Slow ones are only read; fast ones are swept.
{
  const rows = [];
  for (const [label, speed] of [['asleep', 0], ['awake, 1 m/s (not swept)', 1], ['awake, 100 m/s (swept)', 100]]) {
    let best = Infinity;
    for (let run = 0; run < 5; run++) {
      const physics = await PhysicsWorld.create({gravity: weightless, radius: 1e9});
      const bodies = [];
      for (let n = 0; n < 1000; n++) bodies.push(physics.addRigidBody('b' + n, {position: [(n % 32 - 16) * 0.6, 5 + Math.floor(n / 32) * 0.6, 0], velocity: [0, 0, speed], shape: {kind: 'sphere', radius: 0.2}}));
      for (let n = 0; n < 60; n++) physics.step();
      const times = []; for (let n = 0; n < 120; n++) { const start = performance.now(); physics.step(); times.push(performance.now() - start); }
      if (run === 0) rows.push({scene: '1000 bodies ' + label, asleep: bodies.filter(body => body.isSleeping()).length, swept: bodies.filter(body => body.softCcdPrediction() > 0).length});
      best = Math.min(best, median(times));
      physics.dispose();
    }
    rows.at(-1)['median (ms/step), best of 5'] = +best.toFixed(3);
  }
  console.log('\n# Cost of sweeping fast bodies'); console.table(rows);
}
