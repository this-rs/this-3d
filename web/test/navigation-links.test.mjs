// A walker performs what a route declares and does not describe: it jumps a
// void and waits for a door, in a physical world, on routes of both planners.
import {deepEqual, equal, ok, throws} from 'node:assert/strict';
import test from 'node:test';
import {followPath, jumpReach, planPath} from '@this-rs/3d/navigation';
import {buildNavmesh, findPath} from '@this-rs/3d/navmesh';
import {createWorld} from '@this-rs/3d/world';

const RADIUS = .25, HALF = .2, SPEED = 3, JUMP = 4;
const box = (id, min, max, more = {}) => ({node: {id, position: min.map((v, i) => (v + max[i]) / 2),
  primitive: {kind: 'box', width: max[0] - min[0], height: max[1] - min[1], depth: max[2] - min[2]}},
body: {id, mode: 'fixed', shape: {kind: 'box', halfExtents: min.map((v, i) => (max[i] - v) / 2)}, ...more}});
// West bank, a void 1.4 m wide and 3 m deep, east bank 0.1 m higher, and a wall
// across it whose only opening is shut by a leaf hinged on its south jamb.
const solids = [
  box('west', [0, 0, 0], [4, 3, 4]), box('east', [5.4, 0, 0], [12, 3.1, 4]),
  box('wall-s', [8, 3.1, 0], [8.2, 5.1, 1.4]), box('wall-n', [8, 3.1, 2.5], [8.2, 5.1, 4]),
  box('leaf', [8.07, 3.15, 1.47], [8.13, 5, 2.43], {mode: 'dynamic'}),
];
const source = {format: 'this.world/1', scene: {version: '2', nodes: [...solids.map(solid => solid.node),
  {id: 'walker', position: [1, 3, 2], primitive: {kind: 'capsule', radius: RADIUS, halfHeight: HALF}}]},
simulation: {actors: [{id: 'walker', radius: RADIUS, speed: SPEED, jumpSpeed: JUMP}], bodies: solids.map(solid => solid.body),
  joints: [{kind: 'revolute', a: 'wall-s', b: 'leaf', anchorA: [0, -.025, .74], anchorB: [0, 0, -.51], axisA: [0, 1, 0], axisB: [0, 1, 0], options: {limits: [0, 1.7]}}]}};
const goal = [11, 3.1, 2];

const planners = {
  // Cells of 0.5 m; the void and the door each have a link the grid rules do not give.
  grid(world) {
    const links = [{from: [7, 4], to: [11, 4], cost: 3, toHeight: 3.1, kind: 'jump'}, {from: [15, 4], to: [18, 4], cost: 2, toHeight: 3.1, kind: 'door'}];
    const route = planPath(world, {grid: {origin: [0, 0], cell: .5, width: 25, depth: 9}, agent: {radius: RADIUS, halfHeight: HALF}, maxStep: .25, maxDrop: .25,
      start: [2, 4], startHeight: 3, goal: [22, 4], links});
    return {status: route.status, path: route.path, links};
  },
  // The leaf, where it is now, belongs to the mesh: shut, it cuts the surface in two.
  mesh(world) {
    const mesh = buildNavmesh(source, {agent: {radius: RADIUS + .03, halfHeight: HALF}, maxStep: .25, world, include: ['leaf']});
    const links = [{from: [3.8, 3, 2], to: [5.8, 3.1, 2], cost: 3, kind: 'jump'}, {from: [7.6, 3.1, 1.95], to: [8.8, 3.1, 1.95], cost: 2, kind: 'door'}];
    const route = findPath(mesh, {start: [1, 3, 2], goal, links: links.map(({kind, ...link}) => link)});
    return {status: route.status, path: route.path, links};
  },
};
async function course(planner, {doorman = true, jumps = true, limit = 900} = {}) {
  const world = await createWorld(source), route = planners[planner](world), log = {world, route, statuses: [], jumps: 0};
  if (route.status !== 'found') return log;
  let receipt, state, opening = false;
  while (world.tick < limit) {
    const grounded = receipt?.events[0].grounded ?? true;
    const next = followPath(world, route.path, {actor: 'walker', radius: RADIUS, halfHeight: HALF, speed: SPEED, jumpSpeed: JUMP, links: route.links, grounded}, state);
    state = next.state;
    if (log.statuses.at(-1)?.[0] !== next.status) log.statuses.push([next.status, world.tick, next.blockedBy]);
    log.jumps += Number(!!next.jump);
    if (['arrived', 'missed', 'cannot-jump'].includes(next.status)) break;
    // The doorman pushes the leaf open when the walker waits, and holds it until it is through.
    opening = doorman && (next.status === 'waiting' || (opening && world.pose('walker').position[0] < 9));
    receipt = world.step([world.actor('walker').intent(next.move, world.tick, next.jump && jumps ? {jump: true} : {})],
      {wrenches: opening ? [{body: 'leaf', atTick: world.tick, torque: [0, .06, 0]}] : []});
  }
  log.end = world.pose('walker').position;
  return log;
}

test('the reach of a jump is the one the engine gives, tick by tick', async t => {
  const flat = {format: 'this.world/1', scene: {version: '2', nodes: [
    ...[box('ground', [-20, -1, -20], [20, 0, 20]), box('ledge', [1, 0, -1], [9, .5, 1]), box('pit', [-9, -2, -1], [-8, -1.5, 1])].map(solid => solid.node),
    {id: 'walker', position: [0, 0, 5], primitive: {kind: 'sphere', radius: RADIUS}}]},
  simulation: {actors: [{id: 'walker', radius: RADIUS, speed: SPEED, jumpSpeed: JUMP}], bodies: [box('ground', [-20, -1, -20], [20, 0, 20]).body]}};
  flat.scene.nodes.splice(1, 2);
  const world = await createWorld(flat);
  t.after(() => world.dispose());
  for (let k = 0; k < 10; k++) world.step();
  const [x0, y0] = world.pose('walker').position;
  let ticks = 0, top = 0, receipt = world.step([world.actor('walker').intent([1, 0], world.tick, {jump: true})]);
  for (ticks = 1; !receipt.events[0].grounded; ticks++) {
    top = Math.max(top, world.pose('walker').position[1] - y0);
    receipt = world.step([world.actor('walker').intent([1, 0], world.tick)]);
  }
  const law = jumpReach({speed: SPEED, jumpSpeed: JUMP});
  equal(law.ticks, ticks);
  ok(Math.abs(law.distance - (world.pose('walker').position[0] - x0)) < 1e-4 && Math.abs(law.top - top) < 1e-4, `${law.distance} m, ${law.top} m high`);
  // Higher landings leave less way, lower ones more; what is out of reach has none.
  ok(jumpReach({speed: SPEED, jumpSpeed: JUMP, rise: .5}).distance < law.distance && jumpReach({speed: SPEED, jumpSpeed: JUMP, rise: -1}).distance > law.distance);
  deepEqual(jumpReach({speed: SPEED, jumpSpeed: JUMP, rise: 1}).ticks, 0);
  throws(() => jumpReach({speed: SPEED, jumpSpeed: 0}), RangeError);
});

for (const planner of Object.keys(planners)) test(`a walker jumps the void, waits for the door and goes through it, on a route of the ${planner}`, async t => {
  const run = await course(planner);
  t.after(() => run.world.dispose());
  equal(run.route.status, 'found');
  deepEqual(run.route.path.filter(step => step.link !== undefined).map(step => step.link), [0, 1]);
  deepEqual(run.statuses.map(row => row[0]), ['walking', 'crossing', 'walking', 'waiting', 'crossing', 'walking', 'arrived']);
  equal(run.statuses[3][2], 'leaf');
  equal(run.jumps, 1);
  ok(Math.hypot(run.end[0] - 11, run.end[2] - 2) < .1, 'at the goal: ' + run.end);
  // Really over the void and really through the opening: both are in the receipts.
  const journal = run.world.journal(), at = tick => journal[tick].events[0];
  const flight = journal.filter(row => row.events[0].position[0] > 4 && row.events[0].position[0] < 5.4);
  ok(flight.length > 20 && flight.every(row => row.events[0].position[1] > 3.4), 'over the void, never in it');
  equal(at(run.statuses[1][1]).jump, 'launched');
  const passing = journal.filter(row => Math.abs(row.events[0].position[0] - 8.1) < .2);
  ok(passing.length && passing.every(row => row.events[0].position[2] > 1.4 && row.events[0].position[2] < 2.5));
  t.diagnostic(`${planner}: ` + run.statuses.map(([status, tick]) => `${status} at ${tick}`).join(', '));

  // The commands of the run alone, on a cold world: the same receipts, place and checkpoint.
  const cold = await createWorld(source);
  t.after(() => cold.dispose());
  for (const row of journal) deepEqual(cold.step(row.commands, row.wrenches ? {wrenches: row.wrenches} : {}), row);
  deepEqual(cold.checkpoint(), run.world.checkpoint());

  // A jump the world is not asked for is noticed at once; without the doorman it waits for ever.
  const falls = await course(planner, {jumps: false});
  t.after(() => falls.world.dispose());
  equal(falls.statuses.at(-1)[0], 'missed');
  ok(falls.end[0] < 4.2, 'still on the west bank: ' + falls.end);
  const shut = await course(planner, {doorman: false, limit: 500});
  t.after(() => shut.world.dispose());
  equal(shut.statuses.at(-1)[0], 'waiting');
  ok(shut.end[0] < 7.9);
});

test('a jump the actor cannot make is refused before the edge, and an unknown link is left to the host', async t => {
  const world = await createWorld(source);
  t.after(() => world.dispose());
  const route = [{position: [1, 3, 2]}, {position: [9, 3.1, 2], link: 0}], walker = {actor: 'walker', radius: RADIUS, speed: SPEED, jumpSpeed: JUMP};
  equal(followPath(world, route, {...walker, links: [{kind: 'jump'}]}).status, 'cannot-jump');
  equal(followPath(world, route, {...walker, jumpSpeed: undefined, links: [{kind: 'jump'}]}).status, 'cannot-jump');
  const ladder = followPath(world, route, {...walker, links: [{}]});
  deepEqual([ladder.status, ladder.link, ladder.move], ['host', 0, [0, 0]]);
  // The host performed it: the walker goes on from the next waypoint.
  equal(followPath(world, route, {...walker, links: [{}]}, {...ladder.state, target: 2}).status, 'arrived');
  throws(() => followPath(world, route, {...walker, links: []}, {target: 1, link: 3, since: 0, from: [0, 0, 0]}), /link/);
  throws(() => followPath(world, route, {...walker, actor: 'nobody'}), /Unknown walker/);
});
