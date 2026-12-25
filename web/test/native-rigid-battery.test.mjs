// The scenes of the rigid battery in the native runner: held against the same
// closed forms, and against the World tick by tick. Announced before it ran:
// at most 0.1 mm and half a thousandth of a turn quaternion apart.
import test from 'node:test';
import {deepEqual, equal, ok, throws} from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createWorld} from '@this-rs/3d/world';
import {DT, G, WALL, THICK, bounce, dot, free, incline, meeting, rolling, shot, slope, stack, stepped} from '../support/rigid-scenes.mjs';

const RUNNER = process.env.THIS_3D_NATIVE_RUNNER, skip = !RUNNER && 'needs THIS_3D_NATIVE_RUNNER';
const APART = 1e-4, TURNED = 5e-4;
const near = (actual, expected, tolerance, what = '') => ok(Math.abs(actual - expected) <= tolerance, `${what} ${actual} ≠ ${expected} (±${tolerance})`);
const input = (world, ticks, wrenches = []) => JSON.stringify({format: 'this-3d.native-conformance/1', ticks, world, ...(wrenches.length ? {wrenches} : {})});
const native = (world, ticks, wrenches) => JSON.parse(execFileSync(RUNNER, [], {input: input(world, ticks, wrenches), encoding: 'utf8', maxBuffer: 2 ** 28}));
const at = (trace, tick, id) => trace.frames[tick - 1].poses.find(pose => pose?.id === id);
/** Speed from two poses, which is all a trace gives. */
const speed = (trace, tick, id) => at(trace, tick, id).position.map((v, k) => (v - at(trace, tick - 1, id).position[k]) / DT);

const push = Array.from({length: 30}, (_, atTick) => ({body: 'probe', atTick, force: [12, -7, 3], torque: [0, .5, 0]}));
const along = (trace, document, degrees, tick) => dot(at(trace, tick, document.scene.nodes[1].id).position.map((v, k) => v - document.scene.nodes[1].position[k]), incline(degrees).along);
const SCENES = {
  'a block held by friction': {world: slope(.6), ticks: 240, law: (trace, world) => ok(Math.abs(along(trace, world, 20, 240)) < 5e-4)},
  'a block that slides under friction': {world: slope(.2), ticks: 60, law: (trace, world) => near(along(trace, world, 20, 60), stepped(G * (Math.sin(incline(20).angle) - .2 * Math.cos(incline(20).angle)), 60), 5e-3)},
  'a block that slides without friction': {world: slope(0), ticks: 60, law: (trace, world) => near(along(trace, world, 20, 60), stepped(G * Math.sin(incline(20).angle), 60), 1e-5)},
  'a stack of six': {world: stack(), ticks: 600, law: trace => {
    // The same springs: 2·(cubes above)·g/(2π·30)² between cubes, a little less for falling asleep on the way.
    for (let k = 1; k < 6; k++) { const depth = at(trace, 600, 'cube' + (k - 1)).position[1] + .5 - at(trace, 600, 'cube' + k).position[1], law = 2 * (6 - k) * G / (60 * Math.PI) ** 2; ok(depth > .84 * law && depth < law, `${depth} of ${law}`); }
  }},
  'a shot at 80 m/s': {world: shot(80, .5, .05), ticks: 20, law: trace => {
    ok(Math.max(...trace.frames.map(frame => frame.poses[1].position[0])) < WALL - THICK - .05 + 1e-4);
    near(speed(trace, 20, 'ball')[0], -40, .05);
  }},
  'a free fall': {world: free(-G), ticks: 60, law: trace => near(50 - at(trace, 60, 'probe').position[1], stepped(G, 60), 2e-5)},
  'a force and a torque for half a second': {world: free(0), ticks: 60, wrenches: push, law: trace => {
    const mass = 1000 * 4 / 3 * Math.PI * .2 ** 3;
    push[0].force.forEach((force, k) => near(speed(trace, 60, 'probe')[k], force * 30 * DT / mass, 1e-3));
  }},
  'a ball that rolls': {world: rolling(.6), ticks: 60, law: (trace, world) => near(along(trace, world, 20, 60), stepped(5 / 7 * G * Math.sin(incline(20).angle), 60), .005)},
  'a ball that slips': {world: rolling(.1, {degrees: 30}), ticks: 60, law: (trace, world) => near(along(trace, world, 30, 60), stepped(G * (Math.sin(incline(30).angle) - .1 * Math.cos(incline(30).angle)), 60), .008)},
  'a bounce at 45°': {world: bounce({mu: .3}), ticks: 60, law: trace => near(speed(trace, 60, 'ball')[1], .5 * 5 * Math.SQRT1_2, 1e-3)},
  'a bounce at 75°': {world: bounce({mu: .6, degrees: 75, restitution: 1}), ticks: 60, law: trace => near(speed(trace, 60, 'ball')[1], 5 * Math.cos(75 * Math.PI / 180), 1e-3)},
  'two balls head on': {world: meeting({ratio: 3}), ticks: 40, law: trace => { near(speed(trace, 40, 'a')[0], -2.625, 1e-3); near(speed(trace, 40, 'b')[0], -.125, 1e-3); }},
  'two balls off centre': {world: meeting({ratio: 3, aside: .1}), ticks: 40, law: trace => near(speed(trace, 40, 'a')[0] + 3 * speed(trace, 40, 'b')[0], -3, 3e-3)},
};

test('the rigid battery in the native runner follows the closed forms, and the World to a tenth of a millimetre', {skip}, async t => {
  const report = {};
  for (const [name, {world, ticks, wrenches = [], law}] of Object.entries(SCENES)) {
    const trace = native(world, ticks, wrenches), web = await createWorld(world, {journalLimit: 0});
    let apart = 0, turned = 0;
    for (let tick = 0; tick < ticks; tick++) {
      web.step([], {wrenches: wrenches.filter(wrench => wrench.atTick === tick)});
      for (const {id, position, rotation} of trace.frames[tick].poses) {
        const here = web.pose(id);
        apart = Math.max(apart, Math.hypot(...position.map((v, k) => v - here.position[k])));
        turned = Math.max(turned, Math.min(...[1, -1].map(sign => Math.hypot(...rotation.map((v, k) => v - sign * here.rotation[k])))));
      }
    }
    web.dispose();
    law(trace, world);
    ok(apart <= APART && turned <= TURNED, `${name}: ${apart} m, ${turned}`);
    report[name] = {micrometres: +(apart * 1e6).toFixed(2), rotation: +turned.toExponential(1)};
  }
  t.diagnostic(JSON.stringify(report));
});

test('the native runner takes the forces and the ground the World takes, and no others', {skip}, async () => {
  // A force is felt for the step it was asked at, and gone after it.
  const once = native(free(0), 3, [{body: 'probe', atTick: 1, force: [1, 0, 0]}]), gained = speed(once, 3, 'probe')[0];
  equal(at(once, 1, 'probe').position[0], 0);
  near(gained, DT / (1000 * 4 / 3 * Math.PI * .2 ** 3), 1e-5);
  const refused = (world, wrenches, extra = {}) => throws(() => execFileSync(RUNNER, [], {input: JSON.stringify({...JSON.parse(input(world, 3, wrenches)), ...extra}), stdio: 'pipe'}));
  refused(free(0), [{body: 'nobody', atTick: 0, force: [1, 0, 0]}]);
  refused(free(0), [{body: 'probe', atTick: 3, force: [1, 0, 0]}]);
  refused(free(0), [{body: 'probe', atTick: 0, force: [2e6, 0, 0]}]);
  refused(free(0), [{body: 'probe', atTick: 0, force: [1, 0, 0]}, {body: 'probe', atTick: 0, force: [1, 0, 0]}]);
  refused(slope(.2), [{body: 'ramp', atTick: 0, force: [1, 0, 0]}]);
  // A ramp of ten metres is a mesh, as in the World: a ray meets it at the same place.
  const down = {origin: [0, 9, 0], direction: [0, -1, 0], maxDistance: 9}, ramp = await createWorld(slope(.2));
  try {
    const {rays: [{hit}]} = JSON.parse(execFileSync(RUNNER, [], {input: JSON.stringify({...JSON.parse(input(slope(.2), 3, [])), rays: [{id: 'down', tick: 0, ...down}]}), encoding: 'utf8'}));
    deepEqual(hit, ramp.raycast(down));
  } finally { ramp.dispose(); }
  // `canSleep: false` means the same thing on both sides.
  const drifting = meeting({speeds: [.08, .08]});
  near(speed(native(drifting, 60), 60, 'a')[0], .08, 1e-4);
  for (const body of drifting.simulation.bodies) delete body.canSleep;
  equal(speed(native(drifting, 60), 60, 'a')[0], 0);
  for (const body of drifting.simulation.bodies) body.canSleep = true;
  refused(drifting, []);
});

test('precision shares poses tick by tick across contact, free flight, rotation and damping', {skip}, async t=>{
  const spinning=free(0);
  Object.assign(spinning.simulation.bodies[0],{spin:[0,0,10],angularDamping:.6,linearDamping:1.2,velocity:[2,0,0],canSleep:false});
  const scenes=[[spinning,60],[free(-G),60],[stack(10),300],[slope(.2),60],[rolling(.6),60],
    [shot(200,.25,.05),12],[meeting({ratio:3}),40],[bounce({mu:.3}),60]];
  let poses=0, maxDistance=0, maxChord=0;
  for (const [doc,ticks] of scenes) {
    doc.simulation.solver='precision';
    const trace=native(doc,ticks), web=await createWorld(doc,{journalLimit:0});
    try {
      equal(trace.frames.length,ticks);
      for (const frame of trace.frames) {
        web.step();
        equal(frame.poses.length,doc.scene.nodes.length);
        for (const {id,position,rotation} of frame.poses) {
          const value=web.pose(id);
          const distance=Math.hypot(...position.map((v,k)=>v-value.position[k]));
          const chord=Math.min(...[1,-1].map(s=>Math.hypot(...rotation.map((v,k)=>v-s*value.rotation[k]))));
          ok(distance<=APART && chord<=TURNED, id+' on tick '+frame.tick+': '+distance+' m, '+chord);
          maxDistance=Math.max(maxDistance,distance);
          maxChord=Math.max(maxChord,chord);
          poses++;
        }
      }
    } finally {web.dispose();}
  }
  t.diagnostic(JSON.stringify({scenes:scenes.length,poses,maxDistance,maxChord}));
});
