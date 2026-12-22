// The walkable surface against three judges that know nothing of it: the exact
// shortest route of a disc among polygons, the physical world, and an actor
// that walks.
import {deepEqual, equal, ok, throws} from 'node:assert/strict';
import test from 'node:test';
import {planPath, steerAlong} from '@this-rs/3d/navigation';
import {buildNavmesh, findPath, nearestOnNavmesh, validateRoute} from '@this-rs/3d/navmesh';
import {createWorld} from '@this-rs/3d/world';
import {discRoute} from '../support/disc-route-oracle.mjs';
import {block, flatMap, levelMap, mapDocument, seeded, solid} from '../support/navigation-maps.mjs';

const RADIUS = .25, HALF = .2, agent = {radius: RADIUS, halfHeight: HALF}, maxStep = .2;
const across = path => path.slice(1).reduce((sum, {position: [x, , z]}, k) => sum + Math.hypot(x - path[k].position[0], z - path[k].position[2]), 0);
const mean = values => values.reduce((a, b) => a + b, 0) / values.length;
const walkerAt = (document, position, {radius = RADIUS, speed = 2} = {}) => {
  const copy = structuredClone(document);
  copy.scene.nodes.push({id: 'walker', position, primitive: {kind: 'capsule', radius, halfHeight: HALF}});
  copy.simulation.actors = [{id: 'walker', radius, speed}];
  return copy;
};
/** An actor on the route, for real: how far it strays, and whether it gets there. */
async function walk(document, route, {speed = 2} = {}) {
  const world = await createWorld(walkerAt(document, route.path[0].position, {speed}), {journalLimit: 0});
  let target = 1, off = 0, done = false, length = 0, last = world.pose('walker').position;
  for (const limit = 120 + route.length / speed * 90; world.tick < limit && !done;) {
    const at = world.pose('walker').position, steer = steerAlong(route.path, at, {target, reach: .06});
    length += Math.hypot(at[0] - last[0], at[2] - last[2]);
    last = at;
    ({target, done} = steer);
    off = Math.max(off, steer.offPath);
    if (!done) world.step([world.actor('walker').intent(steer.move, world.tick)]);
  }
  world.dispose();
  return {done, off, length, at: last};
}

test('on the same flat maps the surface gives the exact shortest route, the grid one 30 % longer', async t => {
  const cell = .5, width = 17, surface = [], squares = [], verdicts = {};
  let seen = 0, missed = 0;
  for (let seed = 1; seed <= 250; seed++) {
    const random = seeded(seed), map = flatMap(random), pick = () => [0, 0].map(() => Math.floor(random() * width));
    const from = pick(), to = pick(), at = ([i, j]) => [i * cell, 0, j * cell], [a, b] = [at(from), at(to)];
    const exact = discRoute(map.obstacles, [a[0], a[2]], [b[0], b[2]], map.bounds);
    const mine = findPath(buildNavmesh(map.document, {agent, maxStep}), {start: a, goal: b, snap: 0});
    // Same answer: a route, no route, or an end where the agent cannot stand.
    equal(mine.status.replace(/off-mesh-.*/, 'blocked'), exact.status, 'seed ' + seed);
    verdicts[exact.status] = (verdicts[exact.status] ?? 0) + 1;
    if (exact.status !== 'found' || !exact.length) continue;
    surface.push(mine.length / exact.length);
    ok(Math.abs(across(mine.path) - mine.length) < 1e-9 && mine.cost === mine.length);
    if (seed > 80) continue;
    const world = await createWorld(map.document), grid = planPath(world, {grid: {origin: [0, 0], cell, width, depth: width}, agent, maxStep, start: from, startHeight: 0, goal: to});
    world.dispose();
    if (grid.status === 'found') { seen++; squares.push(across(grid.path) / exact.length); } else missed++;
  }
  ok(Math.min(...surface) > 1 - 1e-9 && Math.max(...surface) < 1.0006, `never shorter than the exact route, at most 0.06 % longer: ${Math.max(...surface)}`);
  ok(Math.min(...squares) > 1 - 1e-6 && mean(squares) > 1.2 && Math.max(...squares) > 1.4);
  t.diagnostic(`${JSON.stringify(verdicts)}; length over the exact one: surface ${mean(surface).toFixed(5)} (at most ${Math.max(...surface).toFixed(5)}), grid of 0.5 m ${mean(squares).toFixed(3)} (at most ${Math.max(...squares).toFixed(3)}); the grid misses ${missed} of ${seen + missed} routes`);
});

test('a corridor is open when the body fits, wherever it lies between the rows of a grid', async t => {
  const table = [];
  for (const width of [.49, .501, .52, .6, .75, 1]) {
    const row = {width, exact: 0, surface: 0, grid: 0};
    for (let k = 0; k < 8; k++) {
      const z = 4 + (k + .5) / 16, south = z - width / 2, north = z + width / 2;
      const document = mapDocument([block('floor', [0, -1, 0], [8, 0, 8]), block('south', [2, 0, 0], [6, 1, south]), block('north', [2, 0, north], [6, 1, 8])]);
      const wall = (from, to) => ({keep: RADIUS, ring: [[2, from], [6, from], [6, to], [2, to]]});
      row.exact += Number(discRoute([wall(0, south), wall(north, 8)], [1, 4], [7, 4], [0, 0, 8, 8]).status === 'found');
      row.surface += Number(findPath(buildNavmesh(document, {agent, maxStep}), {start: [1, 0, 4], goal: [7, 0, 4]}).status === 'found');
      const world = await createWorld(document);
      row.grid += Number(planPath(world, {grid: {origin: [0, 0], cell: .5, width: 17, depth: 17}, agent, maxStep, start: [2, 8], startHeight: 0, goal: [14, 8]}).status === 'found');
      world.dispose();
    }
    table.push(row);
  }
  deepEqual(table.map(row => [row.width, row.surface]), table.map(row => [row.width, row.exact]));
  deepEqual(table.map(row => row.surface), [0, 8, 8, 8, 8, 8]);
  // The grid sees it when one of its rows, half a metre apart, falls in the width the body leaves.
  deepEqual(table.map(row => row.grid), [0, 0, 0, 2, 4, 8]);
  t.diagnostic(table.map(row => `${row.width} m: surface ${row.surface}/8, grid ${row.grid}/8`).join('; '));

  // One the grid does not see, walked: 54 cm for a body of 50.
  const narrow = mapDocument([block('floor', [0, -1, 0], [8, 0, 8]), block('south', [2, 0, 0], [6, 1, 3.93]), block('north', [2, 0, 4.47], [6, 1, 8])]);
  const route = findPath(buildNavmesh(narrow, {agent: {radius: RADIUS + .015, halfHeight: HALF}, maxStep}), {start: [1, 0, 3], goal: [7, 0, 5]});
  const run = await walk(narrow, route);
  ok(route.status === 'found' && run.done, `through the corridor: ${run.at}`);
});

test('on several levels, with ramps, steps, voids, beams and round things, every route holds in the physical world', async t => {
  let found = 0, none = 0, grids = 0, near = 0, worst = 0;
  for (let seed = 1; seed <= 80; seed++) {
    const map = levelMap(seeded(seed)), world = await createWorld(map.document), mesh = buildNavmesh(map.document, {agent, maxStep, world}), random = seeded(seed * 7919);
    const grid = {origin: [.11, .07], cell: .25, width: 32, depth: 32};
    const pick = () => {
      for (let k = 0; k < 50; k++) {
        const cell = [0, 0].map(() => Math.floor(random() * 32)), [x, z] = cell.map((v, i) => grid.origin[i] + v * .25), hit = world.raycast({origin: [x, 3, z], direction: [0, -1, 0], maxDistance: 5});
        if (hit) return {cell, at: [x, hit.position[1], z]};
      }
    };
    for (let k = 0; k < 6; k++) {
      const [a, b] = [pick(), pick()], route = findPath(mesh, {start: a.at, goal: b.at, snap: 0});
      if (route.status === 'found') {
        found++;
        const verdict = validateRoute(world, mesh, route);
        ok(verdict.valid, `seed ${seed}.${k}: ${JSON.stringify(verdict)}`);
        // Each stretch lies on the one plane of its cell: a step is told on both levels, at a bend too.
        route.trace.forEach(({position: [x, y, z], cell}, n) => {
          const {a: slope, b: tilt, c: level} = mesh.cells[cell], before = route.trace[n - 1]?.position;
          ok(Math.abs(slope * x + tilt * z + level - y) < 1e-9);
          if (before && Math.hypot(before[0] - x, before[2] - z) > 1e-9) ok(Math.abs(slope * before[0] + tilt * before[2] + level - before[1]) < 1e-9, `seed ${seed}.${k}: stretch ${n} starts on another level`);
        });
        // As long one way as the other, to the seam between two tops.
        ok(Math.abs(findPath(mesh, {start: b.at, goal: a.at, snap: 0}).length - route.length) < 1e-3);
      } else { none++; ok(route.expanded === 0, 'refused without a search'); }
      if (seed > 20) continue;
      const squares = planPath(world, {grid, agent, maxStep, start: a.cell, startHeight: a.at[1], goal: b.cell});
      // The grid may arrive on another level than the one the ray saw.
      if (squares.status !== 'found' || Math.abs(squares.path.at(-1).position[1] - b.at[1]) > 1e-3) continue;
      grids++;
      if (route.status === 'found') { ok(route.length <= across(squares.path) + 1e-6); worst = Math.max(worst, across(squares.path) / Math.max(route.length, .5)); continue; }
      // The surface keeps an upright cylinder clear, the grid a capsule: beside something round it may stand a little nearer.
      near++;
      const end = route.status === 'off-mesh-start' ? a.at : b.at;
      ok(route.status !== 'unreachable' && nearestOnNavmesh(mesh, end, .06), `seed ${seed}.${k}: ${route.status}`);
    }
    world.dispose();
  }
  ok(found > 150 && none > 100 && grids > 30 && near <= 2, JSON.stringify({found, none, grids, near}));
  t.diagnostic(`${found} routes hold, ${none} refused; ${grids} routes of the grid are all there, up to ${worst.toFixed(2)} times shorter; ${near} end nearer to a round thing than a cylinder can`);
});

test('an actor walks the longest route of each map to its end', async t => {
  const runs = [];
  for (let seed = 1; seed <= 26; seed++) {
    const {document} = levelMap(seeded(seed)), mesh = buildNavmesh(document, {agent: {radius: RADIUS + .03, halfHeight: HALF}, maxStep}), random = seeded(seed * 104729);
    const pick = () => {
      const cell = mesh.cells[Math.floor(random() * mesh.cells.length)], share = cell.ring.map(() => random()), total = share.reduce((a, b) => a + b, 0);
      const [x, z] = [0, 1].map(axis => cell.ring.reduce((sum, p, k) => sum + p[axis] * share[k] / total, 0));
      return [x, cell.a * x + cell.b * z + cell.c, z];
    };
    let route;
    for (let k = 0; k < 30; k++) {
      const next = findPath(mesh, {start: pick(), goal: pick()});
      if (next.status === 'found' && !(next.length <= route?.length)) route = next;
    }
    if (!route) continue;
    const run = await walk(document, route);
    ok(run.done, `seed ${seed}: stopped at ${run.at}`);
    ok(run.off < .2, `seed ${seed}: ${run.off} m off`);
    // It walks what was announced, but for the last centimetres and the bends it cuts.
    ok(run.length < route.length * 1.005 && run.length > route.length - .1 - .02 * route.path.length, `seed ${seed}: ${run.length} of ${route.length}`);
    runs.push({length: route.length, off: run.off});
  }
  ok(runs.length > 20);
  t.diagnostic(`${runs.length} routes of ${mean(runs.map(run => run.length)).toFixed(1)} m on average, at most ${(100 * Math.max(...runs.map(run => run.off))).toFixed(1)} cm off`);
});

test('steps, slopes, heads and turned hulls: each limit where it is stated', () => {
  const crossing = (solids, options = {}) => findPath(buildNavmesh(mapDocument([block('floor', [0, -1, 0], [6, 0, 2]), ...solids]), {agent, maxStep, ...options}), {start: [.5, 0, 1], goal: [5.5, 0, 1]}).status;
  // A bar across the way: over it, under it, or not at all.
  const bar = (from, to) => [block('bar', [2.8, from, 0], [3.2, to, 2])];
  deepEqual([crossing(bar(0, .2)), crossing(bar(0, .201)), crossing(bar(0, .201), {maxStep: .21})], ['found', 'unreachable', 'found']);
  deepEqual([crossing(bar(.95, 2), {maxSlope: 0}), crossing(bar(.89, 2), {maxSlope: 0})], ['found', 'unreachable']);
  // A bridge of two ramps, whatever the quarter turn it is given: the only way over the void.
  const over = (angle, turn, maxSlope) => {
    const rise = 2 * Math.tan(angle), ramp = (id, x, heading) => solid(id, {kind: 'convexHull', points: [[-1, -1, -1], [1, -1, -1], [-1, 0, -1], [1, rise, -1], [-1, -1, 1], [1, -1, 1], [-1, 0, 1], [1, rise, 1]]},
      [x * Math.cos(turn), 0, -x * Math.sin(turn)], {turn: turn + heading});
    const bank = (id, x) => solid(id, {kind: 'box', halfExtents: [1, .5, 1]}, [x * Math.cos(turn), -.5, -x * Math.sin(turn)], {turn});
    const mesh = buildNavmesh(mapDocument([bank('west', -3), bank('east', 3), ramp('up', -1, 0), ramp('down', 1, Math.PI)]), {agent, maxStep, maxSlope});
    const end = x => [x * Math.cos(turn), 0, -x * Math.sin(turn)], route = findPath(mesh, {start: end(-3), goal: end(3)});
    return route.status === 'found' ? [route.length, Math.max(...route.trace.map(point => point.position[1]))] : route.status;
  };
  for (const turn of [0, Math.PI / 2, Math.PI, -Math.PI / 2, .3]) {
    const [length, top] = over(.5, turn, .51);
    ok(Math.abs(length - 6) < 1e-6 && Math.abs(top - 2 * Math.tan(.5)) < 1e-6, `turned by ${turn}: ${length} m, ${top} m high`);
    equal(over(.5, turn, .49), 'unreachable');
  }
  // A wall that hardly bends, a third of a degree: the way along it bends with it, and is not lost.
  const faint = [[-3, 0], [0, -.01], [3, 0], [3, 1], [-3, 1]], hull = solid('wall', {kind: 'convexHull', points: [0, 1].flatMap(y => faint.map(([x, z]) => [x, y, z]))}, [4, 0, 2]);
  const beside = findPath(buildNavmesh(mapDocument([block('floor', [0, -1, 0], [8, 0, 4]), hull]), {agent, maxStep}), {start: [1, 0, 1.745], goal: [7, 0, 1.745]});
  const exact = discRoute([{keep: RADIUS, ring: faint.map(([x, z]) => [x + 4, z + 2])}], [1, 1.745], [7, 1.745], [0, 0, 8, 4]);
  ok(beside.path.length > 2 && beside.length >= exact.length - 1e-9 && beside.length < exact.length + 1e-4, `${beside.length} m beside the wall, ${exact.length} at best`);
  // Two storeys: the same place in plan, two grounds, and a stair between them.
  const stairs = Array.from({length: 10}, (_, k) => block('stair-' + k, [4 + k * .4, 0, 0], [4.4 + k * .4, (k + 1) * .15, 1.2]));
  const house = buildNavmesh(mapDocument([block('ground', [0, -1, 0], [10, 0, 4]), block('upstairs', [0, 1.3, 1.2], [10, 1.5, 4]), ...stairs]), {agent, maxStep});
  const up = findPath(house, {start: [2, 0, 3], goal: [2, 1.5, 3]});
  equal(up.status, 'found');
  deepEqual([up.path[0].position, up.path.at(-1).position], [[2, 0, 3], [2, 1.5, 3]]);
  ok(up.length > 8, `round by the stair: ${up.length} m`);
  deepEqual([[2, 0, 3], [2, 1.5, 3]].map(point => nearestOnNavmesh(house, point).position[1]), [0, 1.5]);
  equal(nearestOnNavmesh(house, [2, .75, 3]), undefined);
});

test('a mesh is plain data that says the same thing twice, takes moving bodies on request, and refuses what it cannot mean', async t => {
  const document = mapDocument([block('floor', [0, -1, 0], [8, 0, 4]), block('gate', [3.9, 0, 0], [4.1, 1, 4], {mode: 'kinematic'}), block('trigger', [1, 0, 1], [2, 1, 2], {sensor: true})],
    {paths: [{id: 'gate', keys: [{tick: 0, position: [4, .5, 2]}, {tick: 60, position: [4, .5, 6.5]}]}]});
  const ends = {start: [1, 0, 2], goal: [7, 0, 2]}, world = await createWorld(document);
  t.after(() => world.dispose());
  // The gate moves: left out unless named, then where it is.
  equal(findPath(buildNavmesh(document, {agent, maxStep}), ends).status, 'found');
  equal(findPath(buildNavmesh(document, {agent, maxStep, include: ['gate']}), ends).status, 'unreachable');
  for (let k = 0; k < 60; k++) world.step();
  const mesh = buildNavmesh(document, {agent, maxStep, include: ['gate'], world}), route = findPath(mesh, ends);
  deepEqual([mesh.tick, route.tick, route.status, route.length], [60, 60, 'found', 6]);
  deepEqual(findPath(JSON.parse(JSON.stringify(buildNavmesh(document, {agent, maxStep, include: ['gate'], world}))), ends), route);
  // Without a floor of its own the ground of the world has to be given.
  const bare = mapDocument([block('wall', [2, 0, 1], [3, 1, 9])]);
  equal(findPath(buildNavmesh(bare, {agent, maxStep}), ends).status, 'off-mesh-start');
  equal(findPath(buildNavmesh(bare, {agent, maxStep, ground: [0, 0, 8, 4]}), ends).status, 'found');

  // Links are one way, and taken when they are worth it.
  const island = buildNavmesh(mapDocument([block('here', [0, -1, 0], [3, 0, 3]), block('there', [5, -1, 0], [8, .5, 3])]), {agent, maxStep});
  const over = {start: [1, 0, 1], goal: [7, .5, 1]}, link = {from: [2.5, 0, 1], to: [5.5, .5, 1], cost: 4};
  equal(findPath(island, over).status, 'unreachable');
  const jumped = findPath(island, {...over, links: [link]});
  deepEqual([jumped.status, jumped.length, jumped.cost, jumped.path.map(step => step.link)], ['found', 3, 7, [undefined, undefined, 0, undefined]]);
  equal(findPath(island, {start: over.goal, goal: over.start, links: [link]}).status, 'unreachable');
  deepEqual(findPath(island, {...over, links: [{...link, cost: 6}, link]}).path[2].link, 1);
  equal(findPath(island, {...over, links: [{...link, to: [5.5, 0, 1]}]}).status, 'unreachable', 'nothing to land on at that height');
  equal(findPath(island, {start: [1, 0, 1], goal: [4, 0, 1]}).status, 'off-mesh-goal');
  equal(findPath(buildNavmesh(document, {agent, maxStep, include: ['gate']}), {...ends, maxExpanded: 1}).status, 'unreachable');
  const maze = buildNavmesh(flatMap(seeded(4)).document, {agent, maxStep});
  equal(findPath(maze, {start: [.1, 0, .1], goal: [7.9, 0, 7.9], maxExpanded: 1}).status, 'budget');

  const options = {agent, maxStep};
  for (const wrong of [{}, {agent}, {...options, agent: {radius: 0, halfHeight: .2}}, {...options, maxSlope: 1.5}, {...options, include: ['nobody']}, {...options, include: ['trigger']}, {...options, include: ['gate', 'gate']}, {...options, frame: 'nobody'}, {...options, ground: [0, 0, 0, 1]}, {...options, extra: 1}])
    throws(() => buildNavmesh(document, wrong), /Navmesh|navmesh/, JSON.stringify(wrong));
  throws(() => findPath({cells: []}, ends), /navmesh/);
  throws(() => findPath(mesh, {start: [0, 0], goal: ends.goal}), TypeError);
  throws(() => findPath(mesh, {...ends, links: [{...link, cost: -1}]}), RangeError);
  throws(() => findPath(mesh, {...ends, maxExpanded: 0}), RangeError);
  throws(() => validateRoute(world, mesh, {}), TypeError);
});

test('a route is refused once its ground is gone or something stands in its way', async t => {
  const lift = to => ({id: 'lift', keys: [{tick: 0, position: [4, -.5, 1]}, {tick: 60, position: to}]});
  const document = to => mapDocument([block('west', [0, -1, 0], [3, 0, 2]), block('lift', [3, -1, 0], [5, 0, 2], {mode: 'kinematic'}), block('east', [5, -1, 0], [8, 0, 2]),
    block('cart', [4, 1.5, .5], [4.5, 2.5, 1.5], {mode: 'kinematic'})], {paths: [lift(to), {id: 'cart', keys: [{tick: 0, position: [4.25, 2, 1]}, {tick: 60, position: [4.25, 2, 1]}, {tick: 120, position: [4.25, .6, 1]}]}]});
  const verdicts = async (to, ticks) => {
    const world = await createWorld(document(to)), mesh = buildNavmesh(document(to), {agent, maxStep, include: ['lift'], world}), route = findPath(mesh, {start: [1, 0, 1], goal: [7, 0, 1]}), out = [];
    t.after(() => world.dispose());
    for (const tick of ticks) { while (world.tick < tick) world.step(); const {valid, reason, failedAt} = validateRoute(world, mesh, route); out.push(valid ? 'valid' : reason + ' ' + failedAt); }
    // The part already walked is not looked at again.
    equal(validateRoute(world, mesh, route, {from: route.trace.length - 1}).valid, true);
    return out;
  };
  deepEqual(await verdicts([4, -.5, 1], [0, 60, 120]), ['valid', 'valid', 'blocked 3']);
  deepEqual(await verdicts([4, -1.5, 1], [0, 1, 60]), ['valid', 'ground 3', 'ground 3']);
});
