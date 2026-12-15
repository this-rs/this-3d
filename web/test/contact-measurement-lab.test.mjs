import {strict as assert} from 'node:assert';
import {test} from 'node:test';
import {PhysicsWorld} from '../src/physics.js';
import {createWorld, WORLD_FORMAT} from '../src/world.js';

const plate = {kind: 'box', halfExtents: [.001, .3, .4]};
const radius = .025;
const near = (actual, expected, tolerance) => assert.ok(
  Math.abs(actual - expected) <= tolerance, `${actual} ≠ ${expected} (±${tolerance})`,
);

async function sweepPlate(z) {
  // A 2 mm collider is legal; use a mesh for the visual because authored
  // visual box primitives have a separate 10 mm minimum dimension.
  const scene = {version: '2', nodes: [{id: 'plate', position: [.4, .22, z], mesh: {
    positions: [-.001,-.3,-.4, -.001,.3,-.4, -.001,.3,.4, -.001,-.3,.4],
    indices: [0,1,2, 0,2,3],
  }}]};
  const world = await createWorld({format: WORLD_FORMAT, scene,
    simulation: {bodies: [{id: 'plate', mode: 'fixed', shape: plate}]}});
  const from = [.24, .22, .1], to = [.56, .22, .1];
  try {
    assert.equal(world.overlapSphere({center: from, radius}).hits.length, 0);
    assert.equal(world.overlapSphere({center: to, radius}).hits.length, 0);
    return world.sweepSphere({center: from, radius, direction: [1,0,0], maxDistance: .32});
  } finally { world.dispose(); }
}

test('a 2 mm plate interrupts a sweep with both endpoints clear', async () => {
  const hit = await sweepPlate(.1);
  assert.equal(hit?.id, 'plate');
  assert.equal(hit.initialOverlap, false);
  near(hit.distance, .4 - .001 - radius - .24, 1e-5);
  assert.ok(Math.hypot(hit.normal[0] + 1, hit.normal[1], hit.normal[2]) < 1e-4);
  assert.deepEqual(await sweepPlate(.1), hit);
  assert.equal(await sweepPlate(1.6), undefined);
});

async function contactWitness({dt, speed = 0, sign = 1, sensor = false, push = 0}) {
  const physics = await PhysicsWorld.create({gravity: {x: 0, y: 0, z: 0}});
  try {
    physics.world.timestep = dt;
    const target = physics.addRigidBody('plate', {
      position: [sign * .4,1,0], shape: plate, fixed: true, friction: 0,
      ...(sensor ? {sensor: true} : {}),
    });
    const probe = physics.addRigidBody('probe', {
      position: [sign * (push ? .349 : .24),1,0], shape: {kind: 'sphere', radius: .05},
      density: 1000, velocity: [sign * speed,0,0], friction: 0,
    });
    const a = probe.collider(0), b = target.collider(0), mass = probe.mass();
    near(mass, 1000 * (4/3) * Math.PI * .05**3, 1e-7);
    if (push) probe.addForce({x: sign * push, y: 0, z: 0}, true);
    const settle = push ? Math.round(1/dt) : 0;
    for (let i = 0; i < settle; i++) physics.step();
    const before = probe.linvel().x;
    const steps = Math.round((push ? 1 : .3)/dt);
    let impulse = 0, overlap = false;
    for (let i = 0; i < steps; i++) {
      physics.step();
      overlap ||= physics.world.intersectionPair(a, b);
      physics.world.contactPair(a, b, (m, flipped) => {
        for (let j = 0; j < m.numContacts(); j++) {
          impulse -= m.contactImpulse(j) * (flipped ? -1 : 1) * m.normal().x;
        }
      });
    }
    const after = probe.linvel().x;
    return {impulse, deltaMomentum: mass * (after-before), overlap, mass, after, duration: steps*dt};
  } finally { physics.dispose(); }
}

test('signed solver impulse closes the collision momentum balance', async () => {
  for (const dt of [1/60, 1/120]) {
    for (const [speed, sign] of [[2,1], [4,1], [8,1], [4,-1]]) {
      const row = await contactWitness({dt, speed, sign});
      near(row.impulse, -sign * speed * row.mass, 1e-6);
      near(row.impulse, row.deltaMomentum, 1e-6);
      near(row.after, 0, 1e-6);
    }
  }
  const sensor = await contactWitness({dt: 1/60, speed: 4, sensor: true});
  assert.equal(sensor.overlap, true);
  assert.equal(sensor.impulse, 0);
  assert.equal(sensor.deltaMomentum, 0);
});

test('mean support force, unlike impulse per step, is stable under timestep change', async () => {
  for (const dt of [1/60, 1/120]) {
    const row = await contactWitness({dt, push: 1.2});
    near(row.impulse / row.duration, -1.2, 1e-5);
    near(row.impulse + 1.2 * row.duration, row.deltaMomentum, 1e-5);
  }
});

// Lab-only 1D viscoelastic coupons, not material presets or a tissue solver.
const soft = {k: 300, c: 30, depth: .03};
const rigid = {k: 3000, c: 150, depth: .02};

function layerRamp({k, c, depth}, seconds, steps) {
  const peak = 1.2, dt = seconds / steps;
  const rate = (t, x) => (peak * t / seconds - k*x) / c;
  let x = 0;
  for (let i = 0; i < steps; i++) {
    // Midpoint method; the oracle below is the analytic ramp response.
    const t = i*dt;
    x += dt * rate(t+dt/2, x+dt/2*rate(t, x));
  }
  return {x, strainRate: rate(seconds, x)/depth};
}
function exactRamp({k,c}, seconds) {
  const tau = c/k;
  return (1.2/k) * (1 + tau/seconds * Math.expm1(-seconds/tau));
}
test('equal peak force cannot recover the rate or depth of deformation', () => {
  for (const layer of [soft, rigid]) for (const t of [.06, 1.2]) {
    const exact = exactRamp(layer, t);
    const coarse = Math.abs(layerRamp(layer, t, 64).x - exact);
    const fine = Math.abs(layerRamp(layer, t, 256).x - exact);
    assert.ok(fine < coarse/8);
    assert.ok(fine < 1e-8);
  }
  const fast = layerRamp(soft, .06, 256), slow = layerRamp(soft, 1.2, 256);
  assert.ok(fast.x < slow.x);
  assert.ok(fast.strainRate > 8 * slow.strainRate);
  // Same soft outer layer; the support under it changes total displacement.
  // Ideal 1D layers in series carry the same force, so displacements add.
  const softSupport = fast.x + layerRamp(soft, .06, 256).x;
  const stifferSupport = fast.x + layerRamp(rigid, .06, 256).x;
  assert.ok(softSupport > 1.5 * stifferSupport);
});
