// What it costs to build a walkable surface, to find and check a route on it,
// and to search the same places on a grid, on the machine that runs this,
// named in the report. `--budget` compares it with the thresholds written below
// before the run they judge: over one of them, the exit code is 1.
import {planPath} from '@this-rs/3d/navigation';
import {buildNavmesh, findPath, validateRoute} from '@this-rs/3d/navmesh';
import {createWorld} from '@this-rs/3d/world';
import {durations, machine, rounded, timed} from '../support/machine.mjs';
import {levelMap, seeded} from '../support/navigation-maps.mjs';

// Median milliseconds, fixed on 2026-12-22 for the profile "GitHub-hosted
// ubuntu-latest, Node 24" before it ever ran this: about five times what a
// two-core virtual machine (Node 22) had taken.
const BUDGET = {4: {build: 170, route: 6, check: 5}, 8: {build: 430, route: 17, check: 20}, 12: {build: 860, route: 17, check: 100}};
const agent = {radius: .25, halfHeight: .2}, maxStep = .2, profile = machine(), rows = [];
for (const side of [4, 8, 12]) {
  const map = levelMap(seeded(12), {side}), world = await createWorld(map.document), random = seeded(side), cell = side === 12 ? .5 : .25, width = Math.min(64, Math.floor(map.size / cell));
  const pick = () => {
    for (;;) {
      const at = [0, 0].map(() => Math.floor(random() * width)), [x, z] = at.map(v => .11 + v * cell), hit = world.raycast({origin: [x, 3, z], direction: [0, -1, 0], maxDistance: 5});
      if (hit) return {at, ground: [x, hit.position[1], z]};
    }
  };
  const build = [], route = [], check = [], grid = [], found = {surface: 0, grid: 0};
  let mesh;
  for (let k = 0; k < 15; k++) mesh = timed(build, () => buildNavmesh(map.document, {agent, maxStep, world}));
  for (let k = 0; k < 205; k++) {
    const [a, b] = [pick(), pick()], way = timed(route, () => findPath(mesh, {start: a.ground, goal: b.ground}));
    if (way.status === 'found') { found.surface++; timed(check, () => validateRoute(world, mesh, way)); }
    if (k < 45) found.grid += Number(timed(grid, () => planPath(world, {grid: {origin: [.11, .11], cell, width, depth: width}, agent, maxStep, start: a.at, startHeight: a.ground[1], goal: b.at})).status === 'found');
  }
  rows.push({metres: map.size, bodies: map.document.simulation.bodies.length, cells: mesh.cells.length, corners: mesh.corners.length, megabytes: rounded(JSON.stringify(mesh).length / 1e6), build: durations(build), route: durations(route), check: durations(check), grid: {cells: width * width, ...durations(grid)}, found, side});
  world.dispose();
}
console.log(JSON.stringify({profile, rows}, null, 1));
if (process.argv.includes('--budget')) {
  const over = rows.flatMap(row => Object.entries(BUDGET[row.side]).filter(([kind, limit]) => row[kind].p50 > limit).map(([kind, limit]) => `${row.metres} m: ${kind} ${row[kind].p50} ms, ${limit} allowed`));
  if (over.length) { console.error('Navigation budget exceeded: ' + over.join('; ')); process.exit(1); }
  console.log('Navigation budget: OK');
}
