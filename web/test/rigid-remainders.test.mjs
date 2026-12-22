// What the solver owes, worked out. A pile rests on springs, one per contact,
// whose stiffness the solver sets by a frequency; a block that starts to slide
// lacks part of one sub-step of friction, once; a body too slow for half a
// second is put to sleep. Each law is held over loads, sizes, slopes and the
// solver's own parameters, changed one at a time.
import test from 'node:test';
import {ok, rejects} from 'node:assert/strict';
import {createWorld} from '@this-rs/3d/world';
import {PhysicsWorld} from '@this-rs/3d/physics';
import {DT, G, SUBSTEPS, dot, incline, slope, stack, stepped} from '../support/rigid-scenes.mjs';

const near = (actual, expected, tolerance, what = '') => ok(Math.abs(actual - expected) <= tolerance, `${what} ${actual} ≠ ${expected} (±${tolerance})`);
/** The same document in the physics layer alone, where the solver can be set. */
async function physicsOf(document, {iterations, sweeps, frequency, step} = {}) {
  const [x, y, z] = document.simulation.gravity ?? [0, -G, 0], physics = await PhysicsWorld.create({gravity: {x, y, z}}), solver = physics.world.integrationParameters;
  if (iterations) solver.numSolverIterations = iterations;
  if (sweeps) solver.numInternalPgsIterations = sweeps;
  if (frequency) solver.contact_natural_frequency = frequency;
  if (step) physics.world.timestep = step;
  const nodes = new Map(document.scene.nodes.map(node => [node.id, node]));
  for (const {id, mode, ...body} of document.simulation.bodies) {
    const {position, rotation} = nodes.get(id), turn = rotation && [0, 0, Math.sin(rotation[2] * Math.PI / 360), Math.cos(rotation[2] * Math.PI / 360)];
    physics.addRigidBody(id, {position, ...(turn ? {rotation: turn} : {}), ...body, fixed: mode === 'fixed'});
  }
  return physics;
}

// A contact under a load is a spring of the frequency f: it gives way by load/(m·(2πf)²), m the mass that
// answers at the contact points. For a cube that is its mass on a fixed body and half of it on another cube.
// Contacts with a fixed body are set twice as stiff in frequency.
const BETWEEN = 30, ON_FIXED = 60, spring = f => 1 / (2 * Math.PI * f) ** 2;
const depths = (cubes, g = G, f = BETWEEN) => Array.from({length: cubes}, (_, k) => k ? 2 * (cubes - k) * g * spring(f) : cubes * g * spring(ON_FIXED));
async function pile(cubes, {awake = true, seconds = 10, half = .25, step = DT, ...options} = {}) {
  const {density, gravity, ...solver} = options, physics = await physicsOf(stack(cubes, {half, ...(density ? {density} : {}), ...(gravity ? {gravity} : {})}), {...solver, step});
  const bodies = Array.from({length: cubes}, (_, k) => physics.props.get('cube' + k).body);
  for (let k = 0; k < seconds / step; k++) { if (awake) for (const body of bodies) body.wakeUp(); physics.step(); }
  return bodies.map((body, k) => (k ? bodies[k - 1].translation().y + half : 2) - (body.translation().y - half));
}

test('the depth of a pile is a spring under each load: 2·(cubes above)·g/(2π·30)² between cubes, less on the ground, whatever their mass, their size or the step', async t => {
  const rows = [], check = async (name, cubes, options, law, tolerance) => {
    const measured = await pile(cubes, options), worst = Math.max(...measured.map((depth, k) => Math.abs(depth - law[k]) / law[k]));
    ok(worst < tolerance, `${name}: ${measured.map(depth => (depth * 1000).toFixed(4))} mm for ${law.map(depth => (depth * 1000).toFixed(4))}`);
    rows.push({name, cubes, deepest: +(Math.max(...measured) * 1000).toFixed(3), law: +(Math.max(...law) * 1000).toFixed(3), worst: +(worst * 100).toFixed(2)});
  };
  for (const cubes of [1, 2, 3, 6, 10]) await check('height', cubes, {}, depths(cubes), .025);
  await check('ten times the mass', 6, {density: 4000}, depths(6), .01);
  await check('twice the size', 6, {half: .5}, depths(6), .01);
  await check('twice the weight', 6, {gravity: 2 * G}, depths(6, 2 * G), .01);
  await check('twice the frequency', 6, {frequency: 60}, depths(6, G, 60), .01);
  await check('half the frequency', 6, {frequency: 15}, depths(6, G, 15), .01);
  await check('a quarter of the step', 6, {step: DT / 4, seconds: 6}, depths(6), .03);
  // The law sees a wrong stiffness: one frequency for every contact, or the mass of one cube between two.
  const six = await pile(6);
  ok(Math.abs(six[0] - 6 * G * spring(BETWEEN)) > six[0] && Math.abs(six[1] - 5 * G * spring(BETWEEN)) > .4 * six[1]);
  // Left alone a pile falls asleep a little before it gets there, and stays there.
  const asleep = await pile(6, {awake: false}), short = asleep.map((depth, k) => 1 - depth / depths(6)[k]);
  ok(Math.min(...short) > 0 && Math.max(...short) < .16, `asleep ${short.map(share => (share * 100).toFixed(1))} % short of the law`);
  t.diagnostic(JSON.stringify({rows, asleepShortPercent: short.map(share => +(share * 100).toFixed(1))}));
});

/** How much faster than the law a block slides after `ticks`, and how much further it is. */
async function start(document, degrees, mu, marks, options = {}) {
  const {along} = incline(degrees), physics = await physicsOf(document, options), {body} = physics.props.get('block'), from = body.translation(), a = G * (Math.sin(degrees * Math.PI / 180) - mu * Math.cos(degrees * Math.PI / 180)), out = [];
  for (let tick = 1; tick <= Math.max(...marks); tick++) {
    physics.step();
    if (!marks.includes(tick)) continue;
    const v = body.linvel(), p = body.translation();
    out.push({surplus: dot([v.x, v.y, v.z], along) - a * tick * DT, ahead: dot([p.x - from.x, p.y - from.y, p.z - from.z], along) - stepped(a, tick)});
  }
  return out;
}
test('a block that starts to slide lacks part of one sub-step of friction, once: never more, and what a converged solver lacks is in closed form', async t => {
  const h = DT / SUBSTEPS, rows = [];
  for (const [shape, half] of Object.entries({cube: [.15, .15, .15], long: [.3, .15, .15], slab: [.3, .1, .2]})) for (const degrees of [10, 20, 30]) for (const share of [.2, .5, .8]) {
    const angle = degrees * Math.PI / 180, mu = share * Math.tan(angle), document = slope(mu, {degrees, half, length: 12, from: -9, lift: 8});
    const [first, , last] = await start(document, degrees, mu, [1, 30, 60]), [converged] = await start(document, degrees, mu, [30], {sweeps: 16});
    // Its whole weight is not on its foot yet: friction stops the foot, which takes g sin θ/κ, where κ = 1 + m·height²/I is how much easier
    // a foot is to stop than a body, and less than the μ g cos θ it owes. A solver that repeats its sweeps lacks exactly that.
    const inertia = (half[0] ** 2 + half[1] ** 2) / 3, kappa = 1 + half[1] ** 2 / inertia, whole = mu * G * Math.cos(angle) * h;
    const law = Math.max(0, mu * Math.cos(angle) - Math.sin(angle) / kappa) * G * h;
    near(converged.surplus, law, Math.max(3e-5, .1 * whole), `${shape} ${degrees}° ${share}: converged`);
    ok(first.surplus > -1e-5 && first.surplus < whole, `${shape} ${degrees}° ${share}: ${first.surplus} of ${whole} m/s`);
    // All of it in the first tick. From there on the acceleration is the law's to a few parts in a hundred thousand.
    const drift = Math.abs(last.surplus - first.surplus) / (59 * DT) / (G * Math.sin(angle));
    ok(drift < 6e-5, `${shape} ${degrees}° ${share}: then ${drift} of the pull of the slope`);
    ok(last.ahead < whole + 5e-4, `${last.ahead} m ahead after one second`);
    rows.push({shape, degrees, share, mmPerSecond: +(first.surplus * 1000).toFixed(2), ofOneSubstep: +(first.surplus / whole).toFixed(2), converged: +(converged.surplus * 1000).toFixed(2), law: +(law * 1000).toFixed(2)});
  }
  // Four times as many sub-steps, a quarter of the surplus. Ten times the mass changes nothing. A block that already slides lacks nothing.
  const [base] = await start(slope(.2), 20, .2, [30]), [fine] = await start(slope(.2), 20, .2, [30], {iterations: 16}), [heavy] = await start(slope(.2, {density: 5000}), 20, .2, [30]);
  const moving = slope(.2), push = incline(20).along; moving.simulation.bodies[1].velocity = push;
  const {body} = (await physicsOf(moving)).props.get('block');
  ok(fine.surplus < base.surplus / 3 && Math.abs(heavy.surplus - base.surplus) < 1e-5 && base.surplus > 3e-3);
  ok(body.linvel().x > .9);
  const [slid] = await start(moving, 20, .2, [30]);
  near(slid.surplus - 1, 0, 1e-4, 'already sliding at 1 m/s');
  t.diagnostic(JSON.stringify(rows));
});

test('a body slower than 0.1 m/s for half a second is put to sleep: on a slope barely steeper than its friction it never leaves', async t => {
  // It would have reached a·0.5 s: below 0.1 m/s it is asleep, above it goes.
  const rows = [];
  for (const acceleration of [.05, .15, .19, .22, .4]) {
    const degrees = 15, angle = degrees * Math.PI / 180, mu = Math.tan(angle) - acceleration / (G * Math.cos(angle));
    const world = await createWorld(slope(mu, {degrees, half: [.3, .1, .2]}), {journalLimit: 0});
    t.after(() => world.dispose());
    const {along} = incline(degrees), from = world.pose('block').position;
    for (let tick = 0; tick < 120; tick++) world.step();
    const slid = dot(world.pose('block').position.map((v, k) => v - from[k]), along), still = Math.hypot(...world.rigidBodyKinematics('block').linearVelocity) === 0;
    ok(still === acceleration < .2, `${acceleration} m/s²: ${still ? 'asleep' : 'going'} after ${slid} m`);
    // Told never to sleep, the same body goes, however slowly.
    const restless = slope(mu, {degrees, half: [.3, .1, .2]});
    restless.simulation.bodies[1].canSleep = false;
    const awake = await createWorld(restless, {journalLimit: 0});
    t.after(() => awake.dispose());
    for (let tick = 0; tick < 120; tick++) awake.step();
    near(dot(awake.pose('block').position.map((v, k) => v - from[k]), along), stepped(acceleration, 120), .012, 'awake');
    // One that is held stays where it was put; one that goes keeps to the law.
    if (still) ok(slid < acceleration * .6 ** 2 / 2 + 1e-3); else near(slid, stepped(acceleration, 120), .02 * slid);
    rows.push({acceleration, asleep: still, slidMetres: +slid.toFixed(4), lawMetres: +stepped(acceleration, 120).toFixed(4)});
  }
  for (const wrong of [{canSleep: true}, {canSleep: null}, {mode: 'fixed', canSleep: false}]) {
    const document = slope(.2);
    Object.assign(document.simulation.bodies[wrong.mode ? 0 : 1], wrong);
    await rejects(createWorld(document), /canSleep/);
  }
  t.diagnostic(JSON.stringify(rows));
});
