// A controller walks planned routes over one course: a void to go around, an
// opening too narrow for the body, a ramp, steps up and down, and an obstacle
// that moves onto the route after it was planned.
import test from 'node:test';
import {deepEqual, equal, ok} from 'node:assert/strict';
import {createWorld} from '@this-rs/3d/world';
import {planPath, steerAlong, validatePath} from '@this-rs/3d/navigation';

const DT = 1 / 60, SPEED = 2, RADIUS = .25, HALF = .2;
const box = (id, min, max, mode = 'fixed') => ({node: {id, position: min.map((v, i) => (v + max[i]) / 2),
  primitive: {kind: 'box', width: max[0] - min[0], height: max[1] - min[1], depth: max[2] - min[2]}},
body: {id, mode, shape: {kind: 'box', halfExtents: min.map((v, i) => (max[i] - v) / 2)}}});
// A 15° ramp whose top runs from (5.2536, 0) up to the deck edge (6, 0.2), for z in 2..5.
const angle = 15 * Math.PI / 180, rampHalf = [.2 / Math.sin(angle) / 2, .1, 1.5], rampFoot = 6 - .2 / Math.tan(angle);
const ramp = {node: {id: 'ramp', position: [rampFoot + rampHalf[0] * Math.cos(angle) + rampHalf[1] * Math.sin(angle),
  rampHalf[0] * Math.sin(angle) - rampHalf[1] * Math.cos(angle), 3.5], quaternion: [0, 0, Math.sin(angle / 2), Math.cos(angle / 2)],
primitive: {kind: 'box', width: 2 * rampHalf[0], height: .2, depth: 3}}, body: {id: 'ramp', mode: 'fixed', shape: {kind: 'box', halfExtents: rampHalf}}};
const solids = [
  box('west', [-1, -1, -1], [2, 0, 5]),
  box('neck', [2, -1, -1], [3, 0, 1]),            // the only ground across the void x 2..3
  box('east', [3, -1, -1], [12, 0, 5]),
  box('wall-a', [4.4, 0, -1], [4.6, 2, .3]),      // a 0.4 m opening at z 0.3..0.7: narrower than the body
  box('wall-b', [4.4, 0, .7], [4.6, 2, 2.9]),     // a 1.2 m opening at z 2.9..4.1
  box('wall-c', [4.4, 0, 4.1], [4.6, 2, 5]),
  box('deck', [6, 0, -1], [7, .2, 5]),            // reached by the ramp, left by a 0.2 m step down
  ramp,
  box('dais', [8, 0, -1], [8.5, .15, 5]),         // a 0.15 m step up, then down
  box('block', [8.85, 0, -.4], [9.65, 1, .8], 'kinematic'),
];
// The block waits out of the way, then slides onto the straight line to the goal and stays.
const BLOCK_STARTS = 150, BLOCK_STOPS = 210;
const source = {format: 'this.world/1', seed: 3, scene: {version: '2', nodes: [...solids.map(solid => solid.node),
  {id: 'walker', position: [.5, 0, 2.5], primitive: {kind: 'capsule', radius: RADIUS, halfHeight: HALF}}]},
simulation: {actors: [{id: 'walker', radius: RADIUS, speed: SPEED}], bodies: solids.map(solid => solid.body),
  paths: [{id: 'block', keys: [{tick: 0, position: [9.25, .5, .2]}, {tick: BLOCK_STARTS, position: [9.25, .5, .2]},
    {tick: BLOCK_STOPS, position: [9.25, .5, 3.5]}, {tick: 5000, position: [9.25, .5, 3.5]}]}]}};
const grid = {origin: [0, 0], cell: .5, width: 21, depth: 9}, goal = [20, 7];
const rules = {grid, agent: {radius: RADIUS, halfHeight: HALF}, maxStep: .25, maxDrop: .3, maxSlope: .6, skin: .02};
const cellOf = ([x, , z]) => [Math.round(x / grid.cell), Math.round(z / grid.cell)];

// The whole controller: validate the rest of the route now and then, plan again when it fails, steer.
async function walk({validate = true, budget = 900} = {}) {
  const world = await createWorld(source);
  const feetOf = () => { const pose = world.pose('walker'); return [pose.position[0], pose.position[1] - offset, pose.position[2]]; };
  // Where the world reports an actor standing on the ground at height 0.
  for (let k = 0; k < 20; k++) world.step();
  const offset = world.pose('walker').position[1];
  const log = {world, replans: [], maxOffPath: 0, probes: {rays: 0, overlaps: 0, sweeps: 0}, routes: [], arrived: undefined, validations: 0};
  const count = result => { for (const key of Object.keys(log.probes)) log.probes[key] += result[key]; return result; };
  const plan = () => {
    const feet = feetOf(), route = count(planPath(world, {...rules, start: cellOf(feet), startHeight: feet[1], goal}));
    log.routes.push({tick: world.tick, status: route.status, cost: route.cost, cells: route.path?.map(step => step.cell)});
    return route;
  };
  let route = plan(), target = 1;
  while (world.tick < budget && route.status === 'found') {
    if (validate && world.tick % 6 === 0) {
      log.validations++;
      const rest = route.path.slice(Math.max(0, target - 1));
      const check = count(validatePath(world, {...rules, startHeight: rest[0].position[1]}, rest));
      if (!check.valid) {
        log.replans.push({tick: world.tick, reason: check.reason, at: rest[check.failedAt].cell});
        route = plan();
        target = 1;
        continue;
      }
    }
    const feet = feetOf(), steer = steerAlong(route.path, feet, {target});
    target = steer.target;
    log.maxOffPath = Math.max(log.maxOffPath, steer.offPath);
    if (steer.done) { log.arrived = world.tick; break; }
    world.step([world.actor('walker').intent(steer.move, world.tick)]);
  }
  log.feet = feetOf();
  return log;
}

test('a controller walks the course: around the void, past the narrow opening, up the ramp, over the steps, around an obstacle that arrives later', async t => {
  const run = await walk();
  t.after(() => run.world.dispose());
  const [first] = run.routes, cells = run.routes.flatMap(route => route.cells ?? []);
  equal(first.status, 'found');
  const through = (x, lo, hi) => cells.filter(cell => cell[0] === x).every(cell => cell[1] >= lo && cell[1] <= hi);
  // Void: x = 2.5 is crossed on the neck only (z ≤ 1), although start and goal are at z = 2.5 and 3.5.
  ok(through(5, 0, 2) && cells.some(cell => cell[0] === 5), 'the void is crossed on the neck');
  // Narrow opening at z 0.3..0.7 refused, wide opening at z 2.9..4.1 taken, although the narrow one is on the way.
  ok(through(9, 7, 7), 'only the wide opening: ' + JSON.stringify(cells.filter(cell => cell[0] === 9)));
  // Ramp: the deck is entered at z ≥ 2, where the ramp is.
  ok(through(12, 4, 8), 'the deck is reached by the ramp');
  // The straight line to the goal passes x = 9.25 at z = 3.5; the first route takes it, the block is not there yet.
  ok(first.cells.some(cell => (cell[0] === 18 || cell[0] === 19) && cell[1] === 7));

  // The obstacle arrives while the walker is on its way: the rest of the route is refused, and replanned around it.
  ok(run.replans.length >= 1, 'replanned');
  const [replan] = run.replans;
  ok(replan.tick >= 150 && replan.tick <= 216, 'noticed while the block was arriving: tick ' + replan.tick);
  equal(replan.reason, 'blocked');
  const detour = run.routes.at(-1).cells;
  ok(!detour.some(cell => (cell[0] === 18 || cell[0] === 19) && cell[1] >= 5 && cell[1] <= 8), 'the last route avoids the block: ' + JSON.stringify(detour));

  // Arrival and error.
  ok(run.arrived !== undefined, 'arrived');
  ok(Math.hypot(run.feet[0] - 10, run.feet[2] - 3.5) <= .15 && Math.abs(run.feet[1]) < .02, 'at the goal: ' + run.feet);
  ok(run.maxOffPath < .25, 'never more than a quarter of a metre off the route: ' + run.maxOffPath);
  // Latency: against walking the planned strides at full speed, without stopping.
  const ticks = run.arrived - 20, direct = first.cost / (SPEED * DT);
  t.diagnostic(`arrived at tick ${run.arrived}: ${ticks} ticks walking, ${direct.toFixed(0)} for the first route at full speed; ` +
    `${run.replans.length} replan(s) at tick ${run.replans.map(entry => entry.tick)}; max off-route ${(100 * run.maxOffPath).toFixed(1)} cm; ` +
    `${run.validations} validations; probes ${JSON.stringify(run.probes)}`);
  ok(ticks < 1.35 * direct + 60 && ticks > .95 * direct, `latency: ${ticks} against ${direct}`);

  // The commands replay: a cold world fed the journal gives the same receipts and the same place.
  const cold = await createWorld(source);
  t.after(() => cold.dispose());
  for (const row of run.world.journal()) deepEqual(cold.step(row.commands), row);
  deepEqual(cold.pose('walker'), run.world.pose('walker'));
  deepEqual(cold.checkpoint(), run.world.checkpoint());
});

test('without revalidation the same controller walks into the obstacle and does not arrive', async t => {
  const run = await walk({validate: false, budget: 700});
  t.after(() => run.world.dispose());
  equal(run.replans.length, 0);
  equal(run.arrived, undefined, 'the stale route ends against the block');
  ok(run.feet[0] < 9, 'stopped west of the block: ' + run.feet);
});
