// A wheel on the ground, against the laws of a wheel: how much of a torque
// passes, how far a locked one slides, what side force it holds, both at once,
// a kerb, a joint between two slabs. What a vehicle could rest on, and what it
// could not: this comes before any vehicle.
import test from 'node:test';
import {ok} from 'node:assert/strict';
import {PhysicsWorld} from '@this-rs/3d/physics';
import {DT, G} from '../support/rigid-scenes.mjs';

const near = (actual, expected, tolerance, what = '') => ok(Math.abs(actual - expected) <= tolerance, `${what} ${actual} ≠ ${expected} (±${tolerance})`);
const R = .3, MU = .8, ACROSS = [Math.SQRT1_2, 0, 0, Math.SQRT1_2], GRIP = MU * G;
// Three things that look like a wheel, their axle along z. The capsule is a tyre with round shoulders.
const SHAPES = {ball: {shape: {kind: 'sphere', radius: R}}, tyre: {shape: {kind: 'capsule', radius: R, halfHeight: .1}, rotation: ACROSS}, cylinder: {shape: {kind: 'cylinder', radius: R, halfHeight: .1}, rotation: ACROSS}};
/** A wheel on ground made of `slabs`; `axle` keeps it upright: it turns about z and nothing else. */
async function wheel(t, kind, {speed = 0, slabs = [{at: [0, 1.5, 0], half: [100, .5, 20]}], from = 0, axle = true, spin = true} = {}) {
  const physics = await PhysicsWorld.create({gravity: {x: 0, y: -G, z: 0}});
  t.after(() => physics.dispose?.());
  slabs.forEach(({at, half}, k) => physics.addRigidBody('slab' + k, {position: at, shape: {kind: 'box', halfExtents: half}, fixed: true, friction: MU}));
  const body = physics.addRigidBody('wheel', {position: [from, 2 + R, 0], ...SHAPES[kind], density: 300, friction: MU, velocity: [speed, 0, 0], canSleep: false});
  if (axle) body.setEnabledRotations(false, false, spin, true);
  if (speed && spin) body.setAngvel({x: 0, y: 0, z: -speed / R}, true);
  // About its axle, which is y in the shape's own frame.
  const mass = body.mass(), inertia = body.principalInertia().y;
  return {body, mass, inertia, run(ticks, push) {
    for (let k = 0; k < ticks; k++) { body.resetForces(true); body.resetTorques(true); push?.(k); physics.step(); }
    const v = body.linvel(), p = body.translation(), w = body.angvel();
    return {speed: v.x, aside: v.z, spin: -w.z, x: p.x, z: p.z, height: p.y - 2 - R};
  }};
}
const WHEELS = ['ball', 'tyre'];

test('a torque on the axle drives the wheel as far as friction lets it, then spins it', async t => {
  const rows = [];
  for (const kind of WHEELS) for (const share of [.3, .7, .95, 1.1, 1.4]) {
    // Without slipping the ground gives T·m·R/(m·R² + I), at most μ·m·g.
    const {body, mass, inertia, run} = await wheel(t, kind), limit = GRIP * (mass * R * R + inertia) / R, torque = share * limit, ticks = 40;
    const {speed, spin} = run(ticks, () => body.addTorque({x: 0, y: 0, z: -torque}, true)), seconds = ticks * DT;
    const law = share < 1 ? torque * R / (mass * R * R + inertia) : GRIP, turning = share < 1 ? law / R : (torque - mass * GRIP * R) / inertia;
    near(speed, law * seconds, .025 * law * seconds, `${kind} ${share}: speed`);
    near(spin, turning * seconds, .06 * turning * seconds, `${kind} ${share}: spin`);
    if (share > 1) ok(spin * R - speed > .15 * speed, 'it spins');
    rows.push({kind, share, speed: +speed.toFixed(3), law: +(law * seconds).toFixed(3), slip: +(spin * R - speed).toFixed(3)});
  }
  t.diagnostic(JSON.stringify(rows));
});

test('a locked wheel stops in v²/2μg, and friction is the same in every direction', async t => {
  const rows = [];
  for (const kind of WHEELS) for (const speed of [3, 8, 15]) {
    const {run} = await wheel(t, kind, {speed, spin: false});
    let state, ticks = 0;
    do { state = run(1); ticks++; } while (state.speed > 1e-3 && ticks < 300);
    near(state.x, speed ** 2 / (2 * GRIP), .012 * speed ** 2 / (2 * GRIP), `${kind} from ${speed} m/s: metres`);
    near(ticks * DT, speed / GRIP, 2 * DT, 'seconds');
    rows.push({kind, speed, metres: +state.x.toFixed(3), law: +(speed ** 2 / (2 * GRIP)).toFixed(3)});
  }
  for (const kind of WHEELS) for (const degrees of [0, 30, 45, 60, 90]) for (const share of [.98, 1.02, 1.5]) {
    const {body, mass, run} = await wheel(t, kind, {spin: false}), force = share * GRIP * mass, [c, s] = [Math.cos(degrees * Math.PI / 180), Math.sin(degrees * Math.PI / 180)];
    const {speed, aside} = run(60, () => body.addForce({x: force * c, y: 0, z: force * s}, true));
    near(speed * c + aside * s, Math.max(0, share - 1) * GRIP, 1e-3, `${kind} pushed at ${degrees}° with ${share}`);
    near(aside * c - speed * s, 0, 1e-3, 'and only that way');
  }
  t.diagnostic(JSON.stringify(rows));
});

test('a rolling wheel holds a side force up to its grip, creeping by half a tick of it, and drive and side force share one circle', async t => {
  const rows = [];
  for (const kind of WHEELS) {
    for (const share of [.5, .9, .98, 1.02, 1.2]) {
      const {body, mass, run} = await wheel(t, kind, {speed: 3}), {aside, speed} = run(60, () => body.addForce({x: 0, y: 0, z: share * GRIP * mass}, true));
      // What it creeps: friction answers the push of a tick at the next one, so half a tick of it is left.
      const creep = share * GRIP * DT / 2;
      near(aside, share < 1 ? creep : (share - 1) * GRIP + creep, share < 1 ? .03 * creep : .02, `${kind}, side force ${share}`);
      near(speed, 3, .01 * 3);
      rows.push({kind, share, aside: +aside.toFixed(4), creep: +creep.toFixed(4)});
    }
    for (const [drive, side] of [[.6, .6], [.3, .9], [.9, .9], [.4, 1]]) {
      const {body, mass, inertia, run} = await wheel(t, kind, {speed: 3}), torque = drive * GRIP * (mass * R * R + inertia) / R, inside = Math.hypot(drive, side) < 1;
      const {speed, spin, aside} = run(40, () => { body.addTorque({x: 0, y: 0, z: -torque}, true); body.addForce({x: 0, y: 0, z: side * GRIP * mass}, true); });
      // Inside the circle it neither slips nor slides; outside it does, though neither alone would make it.
      const slip = spin * R - speed, held = aside < 1.3 * GRIP * DT / 2 && slip < .05 * speed;
      ok(held === inside, `${kind}: drive ${drive}, side ${side}: slip ${slip}, aside ${aside}`);
      rows.push({kind, drive, side, inside, slip: +slip.toFixed(3), aside: +aside.toFixed(3)});
    }
  }
  t.diagnostic(JSON.stringify(rows));
});

test('a kerb is climbed when the push at the axle beats the weight about its edge, and a joint between slabs costs a rolling wheel its speed', async t => {
  const rows = [];
  for (const kind of WHEELS) for (const kerb of [.03, .1]) for (const push of [.95, 1.05]) {
    // About the edge: F·(R − h) against m·g·√(2Rh − h²).
    const arm = Math.sqrt(2 * R * kerb - kerb * kerb), need = arm / (R - kerb);
    const {body, mass, run} = await wheel(t, kind, {from: -.001 - arm, slabs: [{at: [-3, 1.5, 0], half: [3, .5, 3]}, {at: [3, 1.5 + kerb / 2, 0], half: [3, .5 + kerb / 2, 3]}]});
    let top = -1;
    for (let k = 0; k < 150 && top < .8 * kerb; k++) top = run(1, () => body.addForce({x: push * need * mass * G * Math.min(1, k / 60), y: 0, z: 0}, true)).height;
    ok((top > .8 * kerb) === push > 1, `${kind}, kerb ${kerb} m, push ${push}: ${top} m up`);
    rows.push({kind, kerb, push, climbed: top > .8 * kerb});
  }
  // One slab, or twelve flush with one another: the wheel has sunk a millimetre or two and meets the side of the next.
  const kept = {};
  for (const [ground, slabs] of [['one slab', undefined], ['slabs of 1 m', Array.from({length: 14}, (_, k) => ({at: [k, 1.5, 0], half: [.5, .5, 3]}))]]) kept[ground] = (await wheel(t, 'tyre', {speed: 3, slabs})).run(180).speed / 3;
  ok(kept['one slab'] > .99 && kept['slabs of 1 m'] < .97, JSON.stringify(kept));
  t.diagnostic(JSON.stringify({rows, keptAfterThreeSeconds: kept}));
});

test('left to roll, a ball keeps its speed from a crawl up, a tyre from half a metre per second; a cylinder on its side is not a wheel', async t => {
  const after = {}, speeds = [.1, .25, .5, 1, 2, 4];
  for (const kind of [...WHEELS, 'cylinder']) after[kind] = await Promise.all(speeds.map(async speed => +(await wheel(t, kind, {speed, axle: false, from: -90, slabs: [{at: [0, 1.5, 0], half: [100, .5, 3]}]})).run(120).speed.toFixed(3)));
  speeds.forEach((speed, k) => {
    near(after.ball[k], speed, .006 * speed, 'ball');
    // At a crawl the tyre's line of contact is kept from tick to tick and pulls it along: up to 9 cm/s more.
    if (speed >= .5) near(after.tyre[k], speed, .006 * speed, 'tyre'); else ok(after.tyre[k] >= speed - .01 && after.tyre[k] < speed + .1, `tyre at ${speed}: ${after.tyre[k]}`);
  });
  ok(after.cylinder.filter((speed, k) => Math.abs(speed / speeds[k] - 1) > .15).length >= 4 && after.cylinder.some(speed => speed < 0), JSON.stringify(after));
  t.diagnostic(JSON.stringify({speeds, afterTwoSeconds: after}));
});
