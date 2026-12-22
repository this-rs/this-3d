// What a query of the world costs as the world fills up, at the same density
// of solids, on the machine that runs this, named in the report. `--budget`
// compares it with the thresholds written below before the run they judge:
// over one of them, the exit code is 1.
import {createWorld} from '@this-rs/3d/world';
import {machine, rounded} from '../support/machine.mjs';

// Median microseconds a query, fixed on 2026-12-22 for the profile "GitHub-hosted ubuntu-latest, Node 24" before it
// ever ran this: about five times what a two-core virtual machine (Node 22) had taken. And how much dearer a query may
// be among 1,024 solids than among 16: 64 times is what looking at each of them would cost.
const BUDGET = {ray: 50, overlap: 150, sweep: 170, hull: 450, turn: 800, all: 300, step: 2500}, DEARER = 6;
const half = (x, y, z) => ({kind: 'box', halfExtents: [x, y, z]}), DT = 1 / 60;
const quantile = (values, q) => [...values].sort((a, b) => a - b)[Math.floor(q * values.length)];
function seeded(seed) { let state = seed; return () => { state = state * 1664525 + 1013904223 >>> 0; return state / 2 ** 32; }; }

/** `count` bodies of `parts` colliders, one to a square of 1.2 m: half of them fixed, half resting on the ground. */
function crowd(count, parts) {
  const side = Math.sqrt(count), nodes = [], bodies = [];
  for (let i = 0; i < count; i++) {
    const id = 'b' + String(i).padStart(3, '0'), shape = [half(.25, .25, .25), {kind: 'sphere', radius: .25}, {kind: 'capsule', radius: .15, halfHeight: .1}, {kind: 'cylinder', radius: .25, halfHeight: .25}][i % 4];
    nodes.push({id, position: [(i % side - (side - 1) / 2) * 1.2, .25, (Math.floor(i / side) - (side - 1) / 2) * 1.2], primitive: {kind: 'box', width: .5, height: .5, depth: .5}});
    bodies.push({id, mode: i % 2 ? 'dynamic' : 'fixed', shape: parts === 1 ? shape : {kind: 'compound', parts: Array.from({length: parts}, (_, k) => ({shape: half(.1, .25, .1), position: [k % 2 * .6 - .3, 0, Math.floor(k / 2) * .6 - .3]}))}});
  }
  return {format: 'this.world/1', scene: {version: '2', nodes}, simulation: {bodies}};
}
const hull = {kind: 'convexHull', points: [[.4, 0, 0], [-.4, 0, 0], [0, .4, 0], [0, -.4, 0], [0, 0, .4], [0, 0, -.4]]};
const profile = machine(), rows = [];
for (const [count, parts] of [[16, 1], [64, 1], [256, 1], [256, 4]]) {
  const world = await createWorld(crowd(count, parts), {journalLimit: 0}), random = seeded(7), reach = Math.sqrt(count) * .6;
  const at = () => [(random() * 2 - 1) * reach, .1 + random() * .6, (random() * 2 - 1) * reach], way = () => { const a = random() * 2 * Math.PI; return {direction: [Math.cos(a), 0, Math.sin(a)], maxDistance: 3}; };
  const kinds = {
    ray: () => { const query = {origin: at(), ...way()}; return () => world.raycast(query); },
    overlap: () => { const query = {center: at(), halfExtents: [.4, .3, .4]}; return () => world.overlapBox(query); },
    sweep: () => { const query = {center: at(), radius: .25, halfHeight: .2, ...way()}; return () => world.sweepCapsule(query); },
    ...(world.sweepAll ? {
      hull: () => { const query = {shape: hull, center: at(), ...way()}; return () => world.sweep(query); },
      turn: () => { const query = {shape: hull, center: at(), ...way(), turn: [0, 2, 0]}; return () => world.sweep(query); },
      all: () => { const query = {shape: {kind: 'sphere', radius: .25}, center: at(), ...way()}; return () => world.sweepAll(query); },
    } : {}),
  };
  for (let i = 0; i < 30; i++) world.step();
  const cost = {};
  for (const [kind, make] of Object.entries(kinds)) {
    const batches = [];
    // Forty batches of fifty; the first ten also compile.
    for (let batch = 0; batch < 40; batch++) {
      const asked = Array.from({length: 50}, make), started = performance.now();
      for (const ask of asked) ask();
      batches.push((performance.now() - started) / asked.length * 1000);
    }
    cost[kind] = rounded(quantile(batches.slice(10), .5));
  }
  // The first query after a step reads again where everything that moves is.
  const first = [];
  for (let i = 0; i < 60; i++) { world.step(); const ask = kinds.ray(), started = performance.now(); ask(); first.push((performance.now() - started) * 1000); }
  cost.step = rounded(quantile(first.slice(10), .5));
  rows.push({bodies: count, solids: count * parts, microseconds: cost});
  world.dispose();
}
console.log(JSON.stringify({profile, rows}, null, 1));
if (process.argv.includes('--budget')) {
  const over = rows.flatMap(({solids, microseconds}) => Object.entries(BUDGET).filter(([kind, limit]) => !(microseconds[kind] <= limit)).map(([kind, limit]) => `${kind} among ${solids}: ${microseconds[kind]} µs, ${limit} allowed`));
  const [few, many] = [rows[0], rows.at(-1)].map(row => row.microseconds);
  for (const kind of ['ray', 'overlap', 'sweep', 'hull', 'all']) if (!(many[kind] <= DEARER * few[kind])) over.push(`${kind}: ${rounded(many[kind] / few[kind])} times dearer among ${rows.at(-1).solids} solids than among ${rows[0].solids}, ${DEARER} allowed`);
  if (over.length) { console.error('Query budget exceeded: ' + over.join('; ')); process.exit(1); }
  console.log('Query budget: OK');
}
