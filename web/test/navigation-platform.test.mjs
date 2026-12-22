// A route on something that moves: told from the ferry, it stays true and is
// walked while the ferry crosses.
import {deepEqual, equal, ok, throws} from 'node:assert/strict';
import test from 'node:test';
import {frameOf, planPath, steerAlong, validatePath} from '@this-rs/3d/navigation';
import {buildNavmesh, findPath, validateRoute} from '@this-rs/3d/navmesh';
import {createWorld} from '@this-rs/3d/world';

const RADIUS = .25, HALF = .2, SPEED = 2.4;
// Ferry and cabin are built at an angle to the world: their fore and aft are not its x.
const HEADING = .5, turned = [0, Math.sin(HEADING / 2), 0, Math.cos(HEADING / 2)];
const box = (id, centre, [width, height, depth], more = {}) => ({node: {id, position: centre, ...(more.mode ? {} : {quaternion: turned}), primitive: {kind: 'box', width, height, depth}},
  body: {id, mode: 'kinematic', shape: {kind: 'box', halfExtents: [width / 2, height / 2, depth / 2]}, ...more}});
// A deck of 7 m by 5 m, 2 m above the water, with a cabin across most of it. Both follow the same course: 1.5 m/s
// and a swell of 0.3 m. A buoy stands where the deck will pass, under it.
const course = [[0, 0], [90, 0], [240, 3.75], [390, 7.5], [540, 11.25]].map(([tick, x], k) => ({tick, offset: [x, k % 2 ? 0 : .3 * (k > 0), x * .4]}));
const along = (id, [x, y, z]) => ({id, keys: course.map(({tick, offset}) => ({tick, position: [x + offset[0], y + offset[1], z + offset[2]]}))});
const aboard = ([x, y, z]) => [Math.cos(HEADING) * x + Math.sin(HEADING) * z, y, Math.cos(HEADING) * z - Math.sin(HEADING) * x];
const cabin = aboard([0, 2.75, -.6]);
const parts = [box('ferry', [0, 1.9, 0], [7, .2, 5]), box('cabin', cabin, [1, 1.5, 3.8]), box('buoy', [9, .4, 3], [.5, .8, .5], {mode: 'fixed'})];
const source = {format: 'this.world/1', scene: {version: '2', nodes: [...parts.map(part => part.node),
  {id: 'walker', position: aboard([-3, 2, -1.5]), primitive: {kind: 'capsule', radius: RADIUS, halfHeight: HALF}}]},
simulation: {actors: [{id: 'walker', radius: RADIUS, speed: SPEED}], bodies: parts.map(part => part.body),
  paths: [along('ferry', [0, 1.9, 0]), along('cabin', cabin)]}};
// Told from the ferry: from one side of the cabin to the other, round its south end.
const start = [-3, .1, -1.5], goal = [3, .1, -1.5];
const grid = {origin: [-3, -2], cell: .5, width: 13, depth: 9}, rules = {grid, agent: {radius: RADIUS, halfHeight: HALF}, maxStep: .2, frame: 'ferry'};

const planners = {
  grid(world) {
    const query = {...rules, start: [0, 1], startHeight: .1, goal: [12, 1]}, route = planPath(world, query);
    return {route, check: () => validatePath(world, query, route.path)};
  },
  mesh(world) {
    const mesh = buildNavmesh(source, {agent: {radius: RADIUS + .03, halfHeight: HALF}, maxStep: .2, world, frame: 'ferry', include: ['cabin']});
    const route = findPath(mesh, {start, goal});
    // Only what travels together: the buoy is none of it.
    deepEqual([...new Set(mesh.cells.map(cell => cell.body))].sort(), ['cabin', 'ferry']);
    return {mesh, route, check: () => validateRoute(world, mesh, route)};
  },
};
const local = (world, id) => frameOf(world.pose('ferry')).to(world.pose(id).position);

for (const planner of Object.keys(planners)) test(`a route of the ${planner} told from a ferry stays valid and is walked while it crosses`, async t => {
  const world = await createWorld(source);
  t.after(() => world.dispose());
  for (let k = 0; k < 100; k++) world.step();
  // Planned while it already moves.
  const {route, check} = planners[planner](world);
  equal(route.status, 'found');
  const from = world.pose('ferry').position, tick = world.tick;
  let target = 1, checks = 0, worst = 0, swell = [Infinity, -Infinity], done;
  while (world.tick < 540 && !done) {
    if (world.tick % 5 === 0) { const verdict = check(); checks++; ok(verdict.valid, `tick ${world.tick}: ${JSON.stringify(verdict)}`); }
    const steer = steerAlong(route.path, world.pose('walker').position, {target, reach: .08, frame: world.pose('ferry')});
    target = steer.target;
    worst = Math.max(worst, steer.offPath);
    done = steer.done;
    if (!done) world.step([world.actor('walker').intent(steer.move, world.tick)]);
    const height = world.pose('ferry').position[1];
    swell = [Math.min(swell[0], height), Math.max(swell[1], height)];
  }
  ok(done, 'arrived');
  const [x, y, z] = local(world, 'walker'), gone = world.pose('ferry').position.map((v, k) => v - from[k]);
  ok(Math.hypot(x - 3, z + 1.5) < .1 && Math.abs(y - .1 - .02 - HALF - RADIUS) < 1e-3, `at its goal on the deck: ${[x, y, z]}`);
  ok(Math.hypot(gone[0], gone[2]) > 3 && swell[1] - swell[0] > .2, 'which moved meanwhile: ' + gone);
  ok(worst < .1, 'never far from the route: ' + worst);
  t.diagnostic(`${planner}: ${world.tick - tick} ticks, ${checks} checks, ferry gone ${Math.hypot(gone[0], gone[2]).toFixed(1)} m and ${(swell[1] - swell[0]).toFixed(2)} m up, at most ${(worst * 100).toFixed(1)} cm off the route`);

  // The run replays from its commands.
  const cold = await createWorld(source);
  t.after(() => cold.dispose());
  for (const row of world.journal()) deepEqual(cold.step(row.commands), row);
  deepEqual(cold.checkpoint(), world.checkpoint());
});

test('the same route told from the world is refused a moment later, and walking it leads nowhere', async t => {
  const world = await createWorld(source);
  t.after(() => world.dispose());
  for (let k = 0; k < 100; k++) world.step();
  const [x, , z] = world.pose('ferry').position;
  // The same two places, on a grid that stays behind.
  const cellOf = point => [0, 2].map(k => Math.round((point[k] - [x, 0, z][k] + 4) / .5)), {frame: _, ...still} = rules;
  const query = {...still, grid: {origin: [x - 4, z - 4], cell: .5, width: 17, depth: 17}, start: cellOf(world.pose('walker').position), startHeight: 2, goal: cellOf(frameOf(world.pose('ferry')).from(goal))};
  const route = planPath(world, query);
  equal(route.status, 'found');
  equal(validatePath(world, query, route.path).valid, true);
  for (let k = 0; k < 20; k++) world.step();
  equal(validatePath(world, query, route.path).valid, false);
  let target = 1, done = false;
  while (world.tick < 540 && !done) {
    const steer = steerAlong(route.path, world.pose('walker').position, {target, reach: .08});
    target = steer.target; done = steer.done;
    if (!done) world.step([world.actor('walker').intent(steer.move, world.tick)]);
  }
  const [u, , v] = local(world, 'walker');
  ok(!done || Math.hypot(u - 3, v + 1.5) > 1, `not where it meant to go on the deck: ${[u, v]}`);
});

test('a grid told from a body that is turned and far away is the grid of the same body at home', async t => {
  // A screen of 4 cm between two rows of cells: only the way from one to the other meets it.
  const deck = (at, heading) => {
    const q = [0, Math.sin(heading / 2), 0, Math.cos(heading / 2)], place = frameOf({position: at, rotation: q}).from, still = [box('deck', at, [8, .2, 8]), box('screen', place([.5, .6, -1.5]), [.04, 1, 5])];
    for (const part of still) part.node.quaternion = q;
    return {format: 'this.world/1', scene: {version: '2', nodes: still.map(part => part.node)}, simulation: {bodies: still.map(part => part.body)}};
  };
  const query = {grid: {origin: [-3, -3], cell: 1, width: 7, depth: 7}, agent: {radius: RADIUS, halfHeight: HALF}, maxStep: .2, frame: 'deck', start: [1, 1], startHeight: .1, goal: [5, 1]};
  const [home, away] = await Promise.all([deck([0, 0, 0], 0), deck([20, 3, -7], 1.1)].map(document => createWorld(document)));
  t.after(() => { home.dispose(); away.dispose(); });
  const [a, b] = [planPath(home, query), planPath(away, query)];
  ok(a.status === 'found' && a.path.some(step => step.cell[1] >= 5), 'round the screen');
  deepEqual(b.path.map(step => step.cell), a.path.map(step => step.cell));
  ok(Math.abs(a.cost - b.cost) < 1e-5 && validatePath(away, query, b.path).valid);
});

test('a route told from a body is refused when something of the world stands in its way, and only an upright body carries one', async t => {
  // The buoy grows tall: it does not travel with the deck, the mesh does not know it, the check does.
  const tall = structuredClone(source), node = tall.scene.nodes.find(part => part.id === 'buoy');
  Object.assign(node, {position: [2.2, 2, 2.6], primitive: {kind: 'box', width: .3, height: 4, depth: .3}});
  tall.simulation.bodies.find(body => body.id === 'buoy').shape.halfExtents = [.15, 2, .15];
  const world = await createWorld(tall);
  t.after(() => world.dispose());
  const mesh = buildNavmesh(tall, {agent: {radius: RADIUS, halfHeight: HALF}, maxStep: .2, world, frame: 'ferry', include: ['cabin']}), route = findPath(mesh, {start, goal});
  const verdicts = [];
  for (let k = 0; k < 240; k++) { verdicts.push(validateRoute(world, mesh, route)); world.step(); }
  ok(verdicts[0].valid && verdicts.some(verdict => !verdict.valid && verdict.reason === 'blocked'), 'the deck runs into it');
  // Heading: a frame turned a quarter turn about Y sees +X where the world sees −Z.
  const quarter = frameOf({position: [5, 1, 7], rotation: [0, Math.SQRT1_2, 0, Math.SQRT1_2]});
  const near = (a, b) => a.every((value, k) => Math.abs(value - b[k]) < 1e-12);
  ok(near(quarter.from([1, 2, 0]), [5, 3, 6]) && near(quarter.to([5, 3, 6]), [1, 2, 0]) && near(quarter.unturn(quarter.turn([.3, .4])), [.3, .4]));
  throws(() => frameOf({position: [0, 0, 0], rotation: [Math.sin(.1), 0, 0, Math.cos(.1)]}), /upright/);
  throws(() => planPath(world, {...rules, frame: 'nobody', start: [0, 1], startHeight: .1, goal: [12, 1]}), /not in the world/);
  throws(() => buildNavmesh(tall, {agent: {radius: RADIUS, halfHeight: HALF}, maxStep: .2, frame: 'nobody'}), /not a solid body/);
});
